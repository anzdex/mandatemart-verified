// EIP-712 mandates for MandateMart (AP2-style, HSP-compatible shapes).
// Cart Mandate: signed by the SELLER offering a service.
// Payment Mandate: EIP-3009 transferWithAuthorization signed by the BUYER.
import {
  type Account,
  type Address,
  type Hex,
  hashTypedData,
  keccak256,
  recoverTypedDataAddress,
  toHex,
} from "viem";
import { signTypedData } from "viem/accounts";

export interface CartMandate {
  seller: Address;
  buyer: Address;
  service: string;
  price: bigint; // mUSDC base units (6 decimals)
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex; // bytes32
  cartId: Hex; // bytes32
}

export interface PaymentAuthorization {
  from: Address;
  to: Address;
  value: bigint;
  validAfter: bigint;
  validBefore: bigint;
  nonce: Hex;
}

export const CART_MANDATE_TYPES = {
  CartMandate: [
    { name: "seller", type: "address" },
    { name: "buyer", type: "address" },
    { name: "service", type: "string" },
    { name: "price", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
    { name: "cartId", type: "bytes32" },
  ],
} as const;

export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
} as const;

export function cartDomain(chainId: number, verifyingContract: Address) {
  return {
    name: "MandateMart",
    version: "1",
    chainId,
    verifyingContract,
  } as const;
}

export function usdcDomain(chainId: number, verifyingContract: Address) {
  return {
    name: "MandateMart USDC",
    version: "1",
    chainId,
    verifyingContract,
  } as const;
}

/// EIP-712 digest of a Cart Mandate (the \x19\x01 hash). Used as the mandate's id hash.
export function cartMandateDigest(
  mandate: CartMandate,
  chainId: number,
  verifyingContract: Address,
): Hex {
  return hashTypedData({
    domain: cartDomain(chainId, verifyingContract),
    types: CART_MANDATE_TYPES,
    primaryType: "CartMandate",
    message: mandate,
  });
}

export function paymentDigest(
  auth: PaymentAuthorization,
  chainId: number,
  verifyingContract: Address,
): Hex {
  return hashTypedData({
    domain: usdcDomain(chainId, verifyingContract),
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: "TransferWithAuthorization",
    message: auth,
  });
}

export async function signCartMandate(
  sellerPrivateKey: Hex,
  mandate: CartMandate,
  chainId: number,
  verifyingContract: Address,
): Promise<Hex> {
  return signTypedData({
    privateKey: sellerPrivateKey,
    domain: cartDomain(chainId, verifyingContract),
    types: CART_MANDATE_TYPES,
    primaryType: "CartMandate",
    message: mandate,
  });
}

export async function verifyCartMandate(
  mandate: CartMandate,
  signature: Hex,
  chainId: number,
  verifyingContract: Address,
): Promise<Address> {
  return recoverTypedDataAddress({
    domain: cartDomain(chainId, verifyingContract),
    types: CART_MANDATE_TYPES,
    primaryType: "CartMandate",
    message: mandate,
    signature,
  });
}

export async function verifyPaymentAuthorization(
  auth: PaymentAuthorization,
  signature: Hex,
  chainId: number,
  verifyingContract: Address,
): Promise<Address> {
  return recoverTypedDataAddress({
    domain: usdcDomain(chainId, verifyingContract),
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: "TransferWithAuthorization",
    message: auth,
    signature,
  });
}

export async function signPaymentAuthorization(
  buyerPrivateKey: Hex,
  auth: PaymentAuthorization,
  chainId: number,
  verifyingContract: Address,
): Promise<Hex> {
  return signTypedData({
    privateKey: buyerPrivateKey,
    domain: usdcDomain(chainId, verifyingContract),
    types: TRANSFER_WITH_AUTHORIZATION_TYPES,
    primaryType: "TransferWithAuthorization",
    message: auth,
  });
}

/// Split a 65-byte signature into v/r/s for the contract call.
export function splitSignature(sig: Hex): { v: number; r: Hex; s: Hex } {
  const b = Buffer.from(sig.slice(2), "hex");
  if (b.length !== 65) throw new Error("bad signature length");
  const r = ("0x" + b.subarray(0, 32).toString("hex")) as Hex;
  const s = ("0x" + b.subarray(32, 64).toString("hex")) as Hex;
  let v = b[64];
  if (v < 27) v += 27;
  return { v, r, s };
}

export function randomNonce(): Hex {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return toHex(bytes);
}

export function cartIdFor(service: string, buyer: Address, nonce: Hex): Hex {
  return keccak256(
    toHex(
      new TextEncoder().encode(`${service}:${buyer.toLowerCase()}:${nonce}`),
    ),
  );
}
