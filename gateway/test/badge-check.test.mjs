// Badge-check unit tests (mock fetch — no network, no wallet).
import test from "node:test";
import assert from "node:assert/strict";
import {
  createBadgeChecker,
  interpretBadgeCheckBody,
  normalizeBadgeId,
  resolveBadgeEnforcement,
  DEFAULT_BADGE_CHECK_BASE_URL,
} from "../dist/badgeCheck.js";

const VALID_BADGE_BODY = {
  token_id: 1567,
  token_address: "JyP9UUMcDCwgk4fy8a9dH",
  on_chain: {
    owner_account: "4AyviNdwpaUvdaRNVenfK1kEFk1vm2oWcZSqyrE6LRbMBBdg9v",
    status: "Active",
  },
  badge_valid: true,
  issues: [],
  network: "testnet",
};

function mockFetch(body, status = 200) {
  let calls = 0;
  const urls = [];
  const impl = async (url) => {
    calls++;
    urls.push(String(url));
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    };
  };
  return { impl, get calls() { return calls; }, urls };
}

test("enforcement off (default): no fetch, verdict disabled", async () => {
  const m = mockFetch(VALID_BADGE_BODY);
  const checker = createBadgeChecker({ fetchImpl: m.impl });
  assert.equal(checker.enforcement, "off");
  const r = await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(r.verdict, "disabled");
  assert.equal(m.calls, 0);
});

test("enforcement warn: valid badge -> verified, hits the hosted endpoint", async () => {
  const m = mockFetch(VALID_BADGE_BODY);
  const checker = createBadgeChecker({ enforcement: "warn", fetchImpl: m.impl });
  const r = await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(r.verdict, "verified");
  assert.equal(r.badgeValid, true);
  assert.equal(r.status, "Active");
  assert.equal(r.tokenId, 1567);
  assert.equal(r.ownerAccount, "4AyviNdwpaUvdaRNVenfK1kEFk1vm2oWcZSqyrE6LRbMBBdg9v");
  assert.equal(m.calls, 1);
  assert.ok(m.urls[0].startsWith(`${DEFAULT_BADGE_CHECK_BASE_URL}/v1/badge-check/JyP9UUMcDCwgk4fy8a9dH`));
  assert.ok(m.urls[0].includes("network=testnet"));
});

test("revoked / badge_valid false -> not-verified", async () => {
  const m = mockFetch({ ...VALID_BADGE_BODY, badge_valid: false, issues: ["status_revoked"] });
  const checker = createBadgeChecker({ enforcement: "enforce", fetchImpl: m.impl });
  const r = await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(r.verdict, "not-verified");
  assert.equal(r.badgeValid, false);
  assert.deepEqual(r.issues, ["status_revoked"]);
});

test("HTTP 404 (no agent at that badge) -> not-verified", async () => {
  const m = mockFetch({ error: "not found" }, 404);
  const checker = createBadgeChecker({ enforcement: "warn", fetchImpl: m.impl });
  const r = await checker.verifyBadge("NoSuchBadge123");
  assert.equal(r.verdict, "not-verified");
});

test("HTTP 500 -> unknown, never throws", async () => {
  const m = mockFetch({ error: "boom" }, 500);
  const checker = createBadgeChecker({ enforcement: "warn", fetchImpl: m.impl });
  const r = await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(r.verdict, "unknown");
  assert.match(r.error, /500/);
});

test("network failure -> unknown, never throws", async () => {
  const failing = async () => { throw new Error("fetch failed"); };
  const checker = createBadgeChecker({ enforcement: "warn", fetchImpl: failing });
  const r = await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(r.verdict, "unknown");
  assert.match(r.error, /fetch failed/);
});

test("abort / timeout -> unknown", async () => {
  const hanging = (_url, opts) =>
    new Promise((_resolve, reject) => {
      opts.signal.addEventListener("abort", () =>
        reject(new DOMException("The operation timed out.", "TimeoutError")),
      );
    });
  const checker = createBadgeChecker({ enforcement: "warn", timeoutMs: 10, fetchImpl: hanging });
  const r = await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(r.verdict, "unknown");
});

test("cache: second call within TTL does not fetch again; clearCache refetches", async () => {
  const m = mockFetch(VALID_BADGE_BODY);
  const checker = createBadgeChecker({ enforcement: "warn", cacheTtlMs: 60_000, fetchImpl: m.impl });
  await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  const second = await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(second.fromCache, true);
  assert.equal(m.calls, 1);
  checker.clearCache();
  await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(m.calls, 2);
});

test("cache expiry: TTL 0 disables the cache", async () => {
  const m = mockFetch(VALID_BADGE_BODY);
  const checker = createBadgeChecker({ enforcement: "warn", cacheTtlMs: 0, fetchImpl: m.impl });
  await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  await checker.verifyBadge("JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(m.calls, 2);
});

test("account shape: verified when any owned badge is valid", () => {
  const r = interpretBadgeCheckBody({
    owner_account: "4AyviNdwpaUvdaRNVenfK1kEFk1vm2oWcZSqyrE6LRbMBBdg9v",
    badges: [
      { token_id: 1, badge_valid: false, on_chain: { status: "Revoked" } },
      { token_id: 2, badge_valid: true, on_chain: { status: "Active" } },
    ],
  });
  assert.equal(r.verdict, "verified");
  assert.equal(r.tokenId, 2);
  assert.equal(r.status, "Active");
});

test("account shape: no valid badge -> not-verified", () => {
  const r = interpretBadgeCheckBody({
    owner_account: "4AyviNdwpaUvdaRNVenfK1kEFk1vm2oWcZSqyrE6LRbMBBdg9v",
    badges: [{ token_id: 1, badge_valid: false, on_chain: { status: "Revoked" } }],
  });
  assert.equal(r.verdict, "not-verified");
});

test("unexpected body shape -> unknown", () => {
  const r = interpretBadgeCheckBody({ hello: "world" });
  assert.equal(r.verdict, "unknown");
});

test("empty badge -> not-verified, no fetch", async () => {
  const m = mockFetch(VALID_BADGE_BODY);
  const checker = createBadgeChecker({ enforcement: "warn", fetchImpl: m.impl });
  const r = await checker.verifyBadge("   ");
  assert.equal(r.verdict, "not-verified");
  assert.equal(m.calls, 0);
});

test("normalizeBadgeId strips CAIP-19 prefix", () => {
  assert.equal(
    normalizeBadgeId("ccd:4221332d34e1694168c2a0c0b3fd0f27/cis-2:JyP9UUMcDCwgk4fy8a9dH"),
    "JyP9UUMcDCwgk4fy8a9dH",
  );
  assert.equal(normalizeBadgeId("JyP9UUMcDCwgk4fy8a9dH"), "JyP9UUMcDCwgk4fy8a9dH");
  assert.equal(normalizeBadgeId("  4AyviNdwpaUvdaRNVenfK1kEFk1vm2oWcZSqyrE6LRbMBBdg9v  "), "4AyviNdwpaUvdaRNVenfK1kEFk1vm2oWcZSqyrE6LRbMBBdg9v");
});

test("resolveBadgeEnforcement: off default, warn/enforce pass, junk -> off", () => {
  assert.equal(resolveBadgeEnforcement({}), "off");
  assert.equal(resolveBadgeEnforcement({ CCD_BADGE_ENFORCEMENT: "warn" }), "warn");
  assert.equal(resolveBadgeEnforcement({ CCD_BADGE_ENFORCEMENT: "enforce" }), "enforce");
  assert.equal(resolveBadgeEnforcement({ CCD_BADGE_ENFORCEMENT: "ENFORCE" }), "enforce");
  assert.equal(resolveBadgeEnforcement({ CCD_BADGE_ENFORCEMENT: "yes please" }), "off");
});
