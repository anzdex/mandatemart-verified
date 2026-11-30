// x402 client for the anvil e2e: reads the 402 terms, signs an EIP-3009
// authorization with the demo buyer key, resends with X-PAYMENT.
import { readFileSync } from "node:fs";
import { signTypedData } from "viem/accounts";

const address = process.argv[2];
const usdc = process.argv[3];
const seller = process.argv[4];
const env = Object.fromEntries(
  readFileSync("../.env", "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("=")),
);
const buyerKey = env.BUYER_PRIVATE_KEY;

const first = await fetch(`http://127.0.0.1:3001/api/x402/report?address=${address}`);
if (first.status !== 402) throw new Error(`expected 402, got ${first.status}`);
const terms = JSON.parse(
  Buffer.from(first.headers.get("PAYMENT-REQUIRED"), "base64").toString("utf8"),
);
console.log("402 terms:", JSON.stringify(terms));

const now = Math.floor(Date.now() / 1000);
const nonce = `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")}`;
const authorization = {
  from: env.BUYER_ADDRESS,
  to: seller,
  value: BigInt(terms.amount),
  validAfter: BigInt(terms.validAfter),
  validBefore: BigInt(terms.validBefore),
  nonce,
};
const signature = await signTypedData({
  privateKey: buyerKey,
  domain: { name: "MandateMart USDC", version: "1", chainId: 133, verifyingContract: usdc },
  types: {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  },
  primaryType: "TransferWithAuthorization",
  message: authorization,
});
const payload = Buffer.from(
  JSON.stringify({
    authorization: {
      ...authorization,
      value: authorization.value.toString(),
      validAfter: authorization.validAfter.toString(),
      validBefore: authorization.validBefore.toString(),
    },
    signature,
  }),
).toString("base64");

const res = await fetch(`http://127.0.0.1:3001/api/x402/report?address=${address}`, {
  headers: { "X-PAYMENT": payload },
});
const body = await res.json();
if (res.status !== 200) throw new Error(`x402 settle failed ${res.status}: ${JSON.stringify(body)}`);
console.log("x402 settled. receipt_id", body.receipt_id, "payment_tx", body.payment_tx_hash);
console.log("report balance", body.report.balanceHsk, "txCount", body.report.transactionCount);
