// Gateway unit tests: EIP-712 mandate sign/verify roundtrips.
import test from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  cartIdFor,
  cartMandateDigest,
  paymentDigest,
  randomNonce,
  signCartMandate,
  signPaymentAuthorization,
  splitSignature,
  verifyCartMandate,
  verifyPaymentAuthorization,
} from "../dist/mandates.js";

const CHAIN_ID = 133;
const RECEIPT = "0x8D96944c9EEB88857A8d66b59324127C83c10a3F";
const USDC = "0xB1EB273021300e14834d7b3a210B8b3Fe8cfCa7B";

test("cart mandate: sign then verify recovers the seller", async () => {
  const sellerKey = generatePrivateKey();
  const seller = privateKeyToAccount(sellerKey);
  const buyer = privateKeyToAccount(generatePrivateKey());
  const now = BigInt(Math.floor(Date.now() / 1000));
  const nonce = randomNonce();
  const cart = {
    seller: seller.address,
    buyer: buyer.address,
    service: "address-report",
    price: 100_000n,
    validAfter: now - 60n,
    validBefore: now + 600n,
    nonce,
    cartId: cartIdFor("address-report", buyer.address, nonce),
  };
  const sig = await signCartMandate(sellerKey, cart, CHAIN_ID, RECEIPT);
  const recovered = await verifyCartMandate(cart, sig, CHAIN_ID, RECEIPT);
  assert.equal(recovered.toLowerCase(), seller.address.toLowerCase());
  // Tampered price must NOT verify to the seller.
  const tampered = { ...cart, price: 1n };
  const recovered2 = await verifyCartMandate(tampered, sig, CHAIN_ID, RECEIPT);
  assert.notEqual(recovered2.toLowerCase(), seller.address.toLowerCase());
  // Digest is deterministic.
  assert.equal(
    cartMandateDigest(cart, CHAIN_ID, RECEIPT),
    cartMandateDigest(cart, CHAIN_ID, RECEIPT),
  );
});

test("payment authorization: sign then verify recovers the buyer; split roundtrip", async () => {
  const buyerKey = generatePrivateKey();
  const buyer = privateKeyToAccount(buyerKey);
  const seller = privateKeyToAccount(generatePrivateKey());
  const now = BigInt(Math.floor(Date.now() / 1000));
  const auth = {
    from: buyer.address,
    to: seller.address,
    value: 100_000n,
    validAfter: now - 60n,
    validBefore: now + 600n,
    nonce: randomNonce(),
  };
  const sig = await signPaymentAuthorization(buyerKey, auth, CHAIN_ID, USDC);
  const recovered = await verifyPaymentAuthorization(auth, sig, CHAIN_ID, USDC);
  assert.equal(recovered.toLowerCase(), buyer.address.toLowerCase());
  const { v, r, s } = splitSignature(sig);
  assert.ok(v === 27 || v === 28);
  assert.equal(r.length, 66);
  assert.equal(s.length, 66);
  assert.equal(paymentDigest(auth, CHAIN_ID, USDC), paymentDigest(auth, CHAIN_ID, USDC));
});
