// Gateway integration test: badge enforcement on POST /a2a/message/send
// (offer.request) + the registered Agent Card on GET /api/agent-card.
// Boots the real HTTP server on an ephemeral port with dummy HSK keys;
// the badge-check HTTP call is stubbed via global fetch (no network).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const VALID_BADGE_BODY = {
  token_id: 1568,
  token_address: "JyP9UVT69EScaBujbyjgS",
  on_chain: {
    owner_account: "3gT8k6wHtpHUn6bE3bh7LTSecTLUvn456Fg9kv7xkT7F3mzELP",
    status: "Active",
  },
  badge_valid: true,
  issues: [],
  network: "testnet",
};
const INVALID_BADGE_BODY = { ...VALID_BADGE_BODY, badge_valid: false, issues: ["revoked"] };

// Stub fetch BEFORE the server (and its badge checker) is created.
// Only badge-check URLs are mocked; everything else passes to real fetch.
const realFetch = globalThis.fetch;
let fetchMode = "valid";
globalThis.fetch = async (url, opts) => {
  if (String(url).includes("agent-registry-mcp.concordium.com")) {
    const body = fetchMode === "valid" ? VALID_BADGE_BODY : INVALID_BADGE_BODY;
    return { ok: true, status: 200, json: async () => body };
  }
  return realFetch(url, opts);
};

// Dummy-but-valid HSK config (offer.request only signs locally — no RPC).
process.env.BUYER_PRIVATE_KEY = "0x" + "11".repeat(32);
process.env.SELLER_PRIVATE_KEY = "0x" + "22".repeat(32);
process.env.RELAYER_PRIVATE_KEY = "0x" + "33".repeat(32);
process.env.MOCK_USDC_ADDRESS = "0x" + "44".repeat(20);
process.env.MANDATE_RECEIPT_ADDRESS = "0x" + "55".repeat(20);
process.env.CCD_BADGE_ENFORCEMENT = "enforce";
process.env.CCD_SELLER_BADGE = "JyP9UVT69EScaBujbyjgS";
process.env.CCD_BUYER_BADGE = "JyP9UWYa5FwYQK9UqjM8L";
process.env.PORT = "0";

const { loadConfig } = await import("../dist/config.js");
const { createGatewayServer } = await import("../dist/server.js");

const cfg = loadConfig();
const server = createGatewayServer(cfg);
await new Promise((resolve) => server.listen(0, resolve));
const port = server.address().port;
const base = `http://localhost:${port}`;

// offer.request writes gateway/data/mandates.json — restore prior state after.
const dataFile = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "data",
  "mandates.json",
);
const hadMandates = fs.existsSync(dataFile) ? fs.readFileSync(dataFile) : null;

test.after(() => {
  server.close();
  globalThis.fetch = realFetch;
  if (hadMandates === null) {
    if (fs.existsSync(dataFile)) fs.unlinkSync(dataFile);
  } else {
    fs.writeFileSync(dataFile, hadMandates);
  }
});

async function offerRequest(params) {
  const res = await fetch(`${base}/a2a/message/send`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "offer.request", params }),
  });
  return res.json();
}

test("enforce + valid badge: offer issued, verdict in result", async () => {
  fetchMode = "valid";
  const body = await offerRequest({
    buyer: "0x8D96944c9EEB88857A8d66b59324127C83c10a3F",
    service: "address-report",
    badge: "JyP9UWYa5FwYQK9UqjM8L",
  });
  assert.equal(body.error, undefined);
  assert.ok(body.result.cart_mandate_id);
  assert.equal(body.result.buyer_badge_check.verdict, "verified");
});

test("enforce + invalid badge: offer rejected with -32001", async () => {
  fetchMode = "invalid";
  const body = await offerRequest({
    buyer: "0x8D96944c9EEB88857A8d66b59324127C83c10a3F",
    service: "address-report",
    // Different badge than the valid test: the checker caches per badge (60s).
    badge: "JyP9UVT69EScaBujbyjgS",
  });
  assert.equal(body.error.code, -32001);
  assert.match(body.error.message, /not verified/);
});

test("enforce + no badge param: offer issued without a check", async () => {
  fetchMode = "invalid"; // would reject if a check ran
  const body = await offerRequest({
    buyer: "0x8D96944c9EEB88857A8d66b59324127C83c10a3F",
    service: "address-report",
  });
  assert.equal(body.error, undefined);
  assert.ok(body.result.cart_mandate_id);
  assert.equal(body.result.buyer_badge_check, undefined);
});

test("GET /api/agent-card serves the registered card with badge", async () => {
  const res = await fetch(`${base}/api/agent-card`);
  const card = await res.json();
  assert.equal(card.name, "MandateMart Seller");
  const ext = (card.capabilities?.extensions ?? []).find((e) =>
    String(e.uri).includes("concordium-badge"),
  );
  assert.ok(ext, "badge extension present");
  assert.match(ext.params.tokenAddress, /JyP9UVT69EScaBujbyjgS/);
  assert.equal(card.registrations?.[0]?.agentId, 1568);
});
