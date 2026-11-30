// Unit tests for the Concordium x402 leg (gateway/src/x402concordium.ts).
// Mock facilitator only — no wallet, no chain, no network.
import test from "node:test";
import assert from "node:assert/strict";
import {
  CCD_ASSET,
  CCD_REPORT_PRICE_MICROCCD,
  CONCORDIUM_TESTNET_NETWORK,
  X402_VERSION,
  buildPaymentRequired,
  buildPaymentRequirements,
  createFacilitatorFromEnv,
  createMockFacilitator,
  explorerTxUrl,
  processX402ConcordiumRequest,
} from "../dist/x402concordium.js";

const SELLER = "4FmiTW2L4RvCsSVTjFAavYvrgnPLGNj43eiwPYmbhNqtAcMbWW";
const BUYER = "3kBx2h5Y2veb4hZvAE2c1Zr6DYJwWbPr9xQJJBPWyFnXHF9UuN";
const SPONSOR = "4Gp8v5v8p5v8p5v8p5v8p5v8p5v8p5v8p5v8p5v8p5v8p5v8p5";

function fakePayload(overrides = {}) {
  const now = Math.floor(Date.now() / 1000);
  const tx = {
    version: 1,
    header: {
      sender: BUYER,
      nonce: 42,
      expiry: now + 300,
      executionEnergyAmount: 300,
      numSignatures: 1,
      sponsor: { account: SPONSOR, numSignatures: 1 },
    },
    payload: {
      type: "transfer",
      toAddress: SELLER,
      amount: CCD_REPORT_PRICE_MICROCCD,
    },
    signatures: {
      sender: { 0: { 0: "ab".repeat(32) } },
      sponsor: {},
    },
  };
  return {
    x402Version: X402_VERSION,
    accepted: overrides.accepted,
    payload: { signedTransaction: { ...tx, ...(overrides.tx ?? {}) }, sender: BUYER },
  };
}

const encodePayment = (payload) =>
  Buffer.from(JSON.stringify(payload)).toString("base64");

test("requirements: exact scheme, testnet CAIP-2, CCD, 0.10 CCD", async () => {
  const reqs = await buildPaymentRequirements(SELLER);
  assert.equal(reqs.scheme, "exact");
  assert.equal(reqs.network, CONCORDIUM_TESTNET_NETWORK);
  assert.equal(reqs.network, "ccd:4221332d34e1694168c2a0c0b3fd0f27");
  assert.equal(reqs.asset, CCD_ASSET);
  assert.equal(reqs.amount, "100000");
  assert.equal(reqs.payTo, SELLER);
  assert.equal(reqs.maxTimeoutSeconds, 600);
  assert.deepEqual(reqs.extra, {});
});

test("requirements: feePayer is injected into extra when given", async () => {
  const reqs = await buildPaymentRequirements(SELLER, SPONSOR);
  assert.equal(reqs.extra.feePayer, SPONSOR);
});

test("payment required: x402 v2 envelope with one accept entry", async () => {
  const pr = await buildPaymentRequired(SELLER, "http://localhost:3000/api/x402-concordium/report");
  assert.equal(pr.x402Version, 2);
  assert.equal(pr.resource.mimeType, "application/json");
  assert.equal(pr.accepts.length, 1);
  assert.equal(pr.accepts[0].payTo, SELLER);
});

test("mock facilitator: valid payload verifies, settles with mock tx", async () => {
  const fac = createMockFacilitator();
  assert.equal(fac.mode, "mock");
  const reqs = await buildPaymentRequirements(SELLER);
  const payload = fakePayload({ accepted: reqs });
  const v = await fac.verify(payload, reqs);
  assert.equal(v.isValid, true);
  assert.equal(v.payer, BUYER);
  const s = await fac.settle(payload, reqs);
  assert.equal(s.success, true);
  assert.match(s.transaction, /^mock:[0-9a-f]+$/);
  assert.equal(s.network, CONCORDIUM_TESTNET_NETWORK);
  assert.equal(s.amount, CCD_REPORT_PRICE_MICROCCD);
  assert.equal(explorerTxUrl(s.transaction), null);
});

test("mock facilitator: wrong amount / recipient / expiry / sender are rejected", async () => {
  const fac = createMockFacilitator();
  const reqs = await buildPaymentRequirements(SELLER);
  const wrongAmount = fakePayload({ accepted: reqs });
  wrongAmount.payload.signedTransaction.payload.amount = "999";
  assert.equal((await fac.verify(wrongAmount, reqs)).invalidReason, "amount_mismatch");

  const wrongRecipient = fakePayload({ accepted: reqs });
  wrongRecipient.payload.signedTransaction.payload.toAddress = BUYER;
  assert.equal((await fac.verify(wrongRecipient, reqs)).invalidReason, "recipient_mismatch");

  const expired = fakePayload({ accepted: reqs });
  expired.payload.signedTransaction.header.expiry = Math.floor(Date.now() / 1000) - 10;
  assert.equal((await fac.verify(expired, reqs)).invalidReason, "transaction_expired");

  const tooFar = fakePayload({ accepted: reqs });
  tooFar.payload.signedTransaction.header.expiry = Math.floor(Date.now() / 1000) + 3600;
  assert.equal((await fac.verify(tooFar, reqs)).invalidReason, "expiry_too_far_in_future");

  const senderMismatch = fakePayload({ accepted: reqs });
  senderMismatch.payload.sender = SELLER;
  assert.equal((await fac.verify(senderMismatch, reqs)).invalidReason, "sender_header_mismatch");

  const noSig = fakePayload({ accepted: reqs });
  delete noSig.payload.signedTransaction.signatures.sender;
  assert.equal((await fac.verify(noSig, reqs)).invalidReason, "missing_sender_signature");

  const noTx = { x402Version: 2, accepted: reqs, payload: {} };
  assert.equal((await fac.verify(noTx, reqs)).invalidReason, "invalid_transaction_format");
});

test("mock facilitator: sponsor must not be sender or recipient (rule 9)", async () => {
  const fac = createMockFacilitator();
  const reqs = await buildPaymentRequirements(SELLER);
  const bad = fakePayload({ accepted: reqs });
  bad.payload.signedTransaction.header.sponsor = { account: BUYER, numSignatures: 1 };
  assert.equal((await fac.verify(bad, reqs)).invalidReason, "sponsor_as_sender");
});

test("handler: no X-PAYMENT -> 402 with decodable PAYMENT-REQUIRED", async () => {
  const res = await processX402ConcordiumRequest({
    resourceUrl: "http://localhost:3000/api/x402-concordium/report?address=0x1234",
    payTo: SELLER,
    facilitator: createMockFacilitator(),
    deliverReport: async () => ({ ok: true }),
  });
  assert.equal(res.status, 402);
  assert.ok(res.headers["PAYMENT-REQUIRED"]);
  const pr = JSON.parse(Buffer.from(res.headers["PAYMENT-REQUIRED"], "base64").toString("utf8"));
  assert.equal(pr.x402Version, 2);
  assert.equal(pr.accepts[0].network, CONCORDIUM_TESTNET_NETWORK);
  assert.equal(pr.accepts[0].amount, CCD_REPORT_PRICE_MICROCCD);
  assert.equal(res.body.facilitator.mode, "mock");
});

test("handler: valid mock payment -> 200 with report + mock settlement", async () => {
  const report = { address: "0xabc", balanceHsk: "1.5" };
  const res = await processX402ConcordiumRequest({
    resourceUrl: "http://localhost:3000/api/x402-concordium/report",
    paymentHeader: encodePayment(fakePayload()),
    payTo: SELLER,
    facilitator: createMockFacilitator(),
    deliverReport: async () => report,
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.report, report);
  assert.equal(res.body.payment.mode, "mock");
  assert.equal(res.body.payment.mock, true);
  assert.equal(res.body.payment.asset, "CCD");
  assert.equal(res.body.payment.amountMicroCcd, CCD_REPORT_PRICE_MICROCCD);
  assert.equal(res.body.payment.explorerTx, null);
  assert.match(res.body.payment.txHash, /^mock:/);
});

test("handler: invalid payment -> 402; malformed header -> 400", async () => {
  const reqs = await buildPaymentRequirements(SELLER);
  const bad = fakePayload({ accepted: reqs });
  bad.payload.signedTransaction.payload.amount = "1";
  const res402 = await processX402ConcordiumRequest({
    resourceUrl: "http://localhost:3000/x",
    paymentHeader: encodePayment(bad),
    payTo: SELLER,
    facilitator: createMockFacilitator(),
    deliverReport: async () => ({}),
  });
  assert.equal(res402.status, 402);
  assert.equal(res402.body.invalidReason, "amount_mismatch");

  const res400 = await processX402ConcordiumRequest({
    resourceUrl: "http://localhost:3000/x",
    paymentHeader: "!!!not-base64-json",
    payTo: SELLER,
    facilitator: createMockFacilitator(),
    deliverReport: async () => ({}),
  });
  assert.equal(res400.status, 400);
});

test("handler: missing seller address -> 503; facilitator off -> 503", async () => {
  const noPayTo = await processX402ConcordiumRequest({
    resourceUrl: "http://localhost:3000/x",
    payTo: "",
    facilitator: createMockFacilitator(),
    deliverReport: async () => ({}),
  });
  assert.equal(noPayTo.status, 503);
  assert.equal(noPayTo.body.missing, "CCD_SELLER_ADDRESS");

  const off = await processX402ConcordiumRequest({
    resourceUrl: "http://localhost:3000/x",
    payTo: SELLER,
    facilitator: null,
    deliverReport: async () => ({}),
  });
  assert.equal(off.status, 503);
});

test("env factory: default is mock, off disables, live without keys throws", () => {
  assert.equal(createFacilitatorFromEnv({}).mode, "mock");
  assert.equal(createFacilitatorFromEnv({ X402_CCD_FACILITATOR: "off" }), null);
  assert.throws(
    () => createFacilitatorFromEnv({ X402_CCD_FACILITATOR: "live" }),
    /CCD_FACILITATOR_ADDRESS/,
  );
  assert.throws(
    () => createFacilitatorFromEnv({ X402_CCD_FACILITATOR: "bogus" }),
    /unknown X402_CCD_FACILITATOR/,
  );
});
