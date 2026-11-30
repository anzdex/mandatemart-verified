// Gateway unit tests: spending policy + HSP adapter modes.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  checkPolicy,
  getSpend,
  recordSpend,
  MAX_PER_DAY,
  MAX_PER_TX,
} from "../dist/policy.js";
import { HspAdapter } from "../dist/hsp.js";

const SELLER = "0xB1EB273021300e14834d7b3a210B8b3Fe8cfCa7B";
const OTHER = "0xcFe4f9aAE2B99E6F7e3299e0702c82781046510c";

const base = {
  service: "address-report",
  price: 100_000n,
  seller: SELLER,
  allowedSellers: new Set([SELLER.toLowerCase()]),
  validBefore: BigInt(Math.floor(Date.now() / 1000) + 600),
  nowSec: BigInt(Math.floor(Date.now() / 1000)),
};

test("policy: happy path ok; caps and allowlist enforced", () => {
  assert.deepEqual(checkPolicy(base), { ok: true });
  assert.equal(checkPolicy({ ...base, price: MAX_PER_TX + 1n }).ok, false);
  assert.equal(checkPolicy({ ...base, price: MAX_PER_TX }).ok, true);
  assert.equal(checkPolicy({ ...base, service: "unknown-service" }).ok, false);
  assert.equal(checkPolicy({ ...base, seller: OTHER }).ok, false);
  assert.equal(
    checkPolicy({ ...base, validBefore: base.nowSec }).ok,
    false,
  );
});

test("policy: daily spend accumulates and is tracked", () => {
  const statePath = join(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "data",
    "spending.json",
  );
  const before = existsSync(statePath) ? readFileSync(statePath, "utf8") : null;
  try {
    const s0 = getSpend();
    recordSpend(100_000n);
    const s1 = getSpend();
    assert.equal(BigInt(s1.spent) - BigInt(s0.spent), 100_000n);
    assert.ok(BigInt(s1.spent) <= MAX_PER_DAY);
  } finally {
    if (before !== null) writeFileSync(statePath, before);
  }
});

test("hsp adapter: local mode without credentials; live mode with them", async () => {
  const local = new HspAdapter("", "", "");
  assert.equal(local.status().mode, "local");
  assert.match(local.status().label, /pending credentials/);
  const q = await local.queryPayment("0xabc");
  assert.equal(q.mode, "local");
  await assert.rejects(() => local.executeViaHsp({}, "0x"), /local mode/);

  const live = new HspAdapter("https://example.invalid", "key", "secret");
  assert.equal(live.status().mode, "live");
  assert.equal(live.status().hasCredentials, true);
});
