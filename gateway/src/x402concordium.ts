// x402 leg on Concordium testnet — "exact" scheme, native CCD settlement.
//
// How it differs from the EVM leg (gateway/src/server.ts, /api/x402/report):
// the EVM leg settles an off-chain EIP-3009 signature on-chain. Concordium
// has no EIP-3009: the buyer builds a V1 *sponsored* transaction (a plain
// CCD transfer to the seller, with the facilitator named as sponsor), signs
// it as sender, and sends the partially-signed transaction in the
// X-PAYMENT header. The facilitator verifies it against 9 rules, adds its
// sponsor signature (paying only the gas), submits it, and waits for
// ConcordiumBFT finalization (~10 s). The client never broadcasts.
//
//   GET /api/x402-concordium/report?address=0x...   (no X-PAYMENT)
//     -> 402 + PAYMENT-REQUIRED header (base64 PaymentRequired, x402 v2)
//   GET ... (X-PAYMENT: base64 PaymentPayload { signedTransaction, sender })
//     -> facilitator verify + settle -> 200 + address report
//
// Settlement asset: native CCD (6 decimals, microCCD). PLT stablecoins
// (USDR, EURR, EURQ) DO exist on testnet — CCDExplorer lists them — but
// there is no public PLT faucet: test PLT is issued manually by the token
// issuer on request, so a fresh testnet account cannot obtain any. CCD is
// the only asset a new testnet account can get permissionlessly (wallet
// faucet, 20.000 CCD), so CCD is the honest choice for this leg. See
// concordium/x402-concordium.md for the evidence.
//
// Facilitator modes (env X402_CCD_FACILITATOR):
//   "mock"  (default) — structural verification only, no chain, no keys.
//           Settle returns a clearly-marked mock tx hash; NEVER a real one.
//   "live"  — real self-hosted facilitator: needs CCD_FACILITATOR_ADDRESS +
//           CCD_FACILITATOR_PRIVATE_KEY (the sponsor account; it pays gas
//           only, never the payment amount). See the doc for the float.
//   "off"   — endpoint disabled (503).
// The live facilitator is self-hosted as a library: @x402/concordium ships
// the facilitator *scheme* (verify/settle), not a standalone server binary.
// This module wraps it; no separate facilitator process is needed.
import { randomBytes } from "node:crypto";
import { ExactConcordiumScheme as ServerScheme } from "@x402/concordium/exact/server";
import { ExactConcordiumScheme as FacilitatorScheme } from "@x402/concordium/exact/facilitator";
import {
  CONCORDIUM_TESTNET_CAIP2,
  getConcordiumGrpcUrl,
  getExplorerTxUrl,
  parseGrpcUrl,
  toConcordiumFacilitatorSigner,
} from "@x402/concordium";
import type {
  PaymentPayload,
  PaymentRequired,
  PaymentRequirements,
  SettleResponse,
  VerifyResponse,
} from "@x402/core/types";

/** Concordium testnet, CAIP-2 (genesis hash 4221332d34e1694168c2a0c0b3fd0f27). */
export const CONCORDIUM_TESTNET_NETWORK = CONCORDIUM_TESTNET_CAIP2;
/** x402 protocol version used by @x402/concordium (v2 payloads). */
export const X402_VERSION = 2;
/** Settlement asset for this leg: native CCD. */
export const CCD_ASSET = "CCD";
/** Report price: 0.10 CCD = 100_000 microCCD (mirrors the EVM leg: 0.10 mUSDC). */
export const CCD_REPORT_PRICE_MICROCCD = "100000";
/** Max transaction expiry window enforced by the facilitator (rule 7). */
export const MAX_EXPIRY_OFFSET_SECONDS = 600;

export type FacilitatorMode = "mock" | "live" | "off";

export interface ConcordiumFacilitator {
  mode: FacilitatorMode;
  /** Sponsor account address (base58check) — undefined in mock mode. */
  feePayer?: string;
  verify(payload: PaymentPayload, requirements: PaymentRequirements): Promise<VerifyResponse>;
  settle(payload: PaymentPayload, requirements: PaymentRequirements): Promise<SettleResponse>;
}

/** Build the x402 v2 PaymentRequirements for one report, via the package's server scheme. */
export async function buildPaymentRequirements(
  payTo: string,
  feePayer?: string,
): Promise<PaymentRequirements> {
  const scheme = new ServerScheme();
  const parsed = await scheme.parsePrice(
    { amount: CCD_REPORT_PRICE_MICROCCD, asset: CCD_ASSET },
    CONCORDIUM_TESTNET_NETWORK,
  );
  const requirements: PaymentRequirements = {
    scheme: "exact",
    network: CONCORDIUM_TESTNET_NETWORK,
    asset: parsed.asset,
    amount: parsed.amount,
    payTo,
    maxTimeoutSeconds: MAX_EXPIRY_OFFSET_SECONDS,
    extra: {},
  };
  if (feePayer) {
    return scheme.enhancePaymentRequirements(
      requirements,
      {
        x402Version: X402_VERSION,
        scheme: "exact",
        network: CONCORDIUM_TESTNET_NETWORK,
        extra: { feePayer },
      },
      [],
    );
  }
  return requirements;
}

/** Full 402 body: resource description + the accepted requirements. */
export async function buildPaymentRequired(
  payTo: string,
  resourceUrl: string,
  feePayer?: string,
): Promise<PaymentRequired> {
  const accepts = await buildPaymentRequirements(payTo, feePayer);
  return {
    x402Version: X402_VERSION,
    resource: {
      url: resourceUrl,
      description: `On-chain address report (paid in CCD on Concordium testnet)`,
      mimeType: "application/json",
    },
    accepts: [accepts],
  };
}

/** Explorer link for a real settlement tx hash (mock hashes return null). */
export function explorerTxUrl(txHash: string): string | null {
  if (txHash.startsWith("mock:")) return null;
  return getExplorerTxUrl(CONCORDIUM_TESTNET_NETWORK, txHash) ?? null;
}

// ---------------------------------------------------------------------------
// Mock facilitator: structural checks only. Mirrors the real facilitator's
// 9 rules EXCEPT rule 8 (sender signature is NOT cryptographically verified
// — that needs the sender's on-chain account credentials) and the sponsor
// identity rule (there is no real sponsor in mock mode). Every failure uses
// the real package's invalidReason codes so clients see identical errors.
// ---------------------------------------------------------------------------

const MOCK_TX_PREFIX = "mock:";

interface SignedTxLike {
  version?: unknown;
  header?: {
    sender?: unknown;
    expiry?: unknown;
    sponsor?: { account?: unknown; address?: unknown };
  };
  payload?: { type?: unknown; toAddress?: unknown; amount?: unknown };
  signatures?: { sender?: unknown; sponsor?: unknown };
}

function mockVerify(
  payload: PaymentPayload,
  requirements: PaymentRequirements,
): VerifyResponse {
  const inner = (payload?.payload ?? null) as {
    signedTransaction?: SignedTxLike;
    sender?: unknown;
  } | null;
  if (!inner || typeof inner !== "object") {
    return { isValid: false, invalidReason: "missing_payload" };
  }
  const tx = inner.signedTransaction;
  if (!tx || typeof tx !== "object") {
    return { isValid: false, invalidReason: "invalid_transaction_format" };
  }
  if (tx.version !== 1) {
    return { isValid: false, invalidReason: "invalid_transaction_version" };
  }
  const sender = inner.sender;
  if (typeof sender !== "string" || !sender) {
    return { isValid: false, invalidReason: "missing_sender" };
  }
  if (tx.header?.sender !== sender) {
    return { isValid: false, invalidReason: "sender_header_mismatch" };
  }
  const sponsor =
    tx.header?.sponsor?.account ?? tx.header?.sponsor?.address;
  if (typeof sponsor === "string" && (sponsor === sender || sponsor === requirements.payTo)) {
    return {
      isValid: false,
      invalidReason:
        sponsor === sender ? "sponsor_as_sender" : "sponsor_as_recipient",
    };
  }
  const now = Math.floor(Date.now() / 1000);
  const expiry = Number(tx.header?.expiry);
  if (!Number.isFinite(expiry) || expiry <= now) {
    return { isValid: false, invalidReason: "transaction_expired" };
  }
  if (expiry > now + MAX_EXPIRY_OFFSET_SECONDS) {
    return { isValid: false, invalidReason: "expiry_too_far_in_future" };
  }
  if (tx.payload?.type !== "transfer" && tx.payload?.type !== "transferWithMemo") {
    return { isValid: false, invalidReason: "unexpected_transaction_type" };
  }
  if (requirements.asset !== CCD_ASSET) {
    return { isValid: false, invalidReason: "asset_type_mismatch" };
  }
  if (tx.payload?.toAddress !== requirements.payTo) {
    return { isValid: false, invalidReason: "recipient_mismatch" };
  }
  if (String(tx.payload?.amount) !== requirements.amount) {
    return { isValid: false, invalidReason: "amount_mismatch" };
  }
  if (!tx.signatures?.sender || typeof tx.signatures.sender !== "object") {
    return { isValid: false, invalidReason: "missing_sender_signature" };
  }
  return { isValid: true, payer: sender };
}

export function createMockFacilitator(): ConcordiumFacilitator {
  return {
    mode: "mock",
    verify: async (payload, requirements) => mockVerify(payload, requirements),
    settle: async (payload, requirements) => {
      const v = mockVerify(payload, requirements);
      if (!v.isValid) {
        return {
          success: false,
          errorReason: v.invalidReason,
          transaction: "",
          network: CONCORDIUM_TESTNET_NETWORK,
          payer: v.payer,
        };
      }
      return {
        success: true,
        transaction: `${MOCK_TX_PREFIX}${randomBytes(16).toString("hex")}`,
        network: CONCORDIUM_TESTNET_NETWORK,
        payer: v.payer,
        amount: requirements.amount,
      };
    },
  };
}

// ---------------------------------------------------------------------------
// Live facilitator: self-hosted, wrapping the package's facilitator scheme.
// The sponsor account pays gas only; the payment itself moves sender -> payTo.
// ---------------------------------------------------------------------------

export function createLiveFacilitator(
  sponsorAddress: string,
  sponsorPrivateKey: string,
): ConcordiumFacilitator {
  const [host, port] = parseGrpcUrl(getConcordiumGrpcUrl(CONCORDIUM_TESTNET_NETWORK));
  const signer = toConcordiumFacilitatorSigner(sponsorAddress, sponsorPrivateKey, {
    host,
    port,
    useTls: true,
  });
  const scheme = new FacilitatorScheme({ signer });
  return {
    mode: "live",
    feePayer: sponsorAddress,
    verify: (payload, requirements) => scheme.verify(payload, requirements),
    settle: (payload, requirements) => scheme.settle(payload, requirements),
  };
}

/**
 * Build the facilitator from env. Defaults to "mock" so the endpoint works
 * with no wallet at all. Set X402_CCD_FACILITATOR=live with
 * CCD_FACILITATOR_ADDRESS + CCD_FACILITATOR_PRIVATE_KEY for real settlement,
 * or =off to disable the endpoint.
 */
export function createFacilitatorFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): ConcordiumFacilitator | null {
  const mode = (env.X402_CCD_FACILITATOR || "mock").toLowerCase();
  if (mode === "off") return null;
  if (mode === "live") {
    const address = env.CCD_FACILITATOR_ADDRESS || "";
    const key = env.CCD_FACILITATOR_PRIVATE_KEY || "";
    if (!address || !key) {
      throw new Error(
        "X402_CCD_FACILITATOR=live requires CCD_FACILITATOR_ADDRESS and CCD_FACILITATOR_PRIVATE_KEY",
      );
    }
    return createLiveFacilitator(address, key);
  }
  if (mode !== "mock") {
    throw new Error(`unknown X402_CCD_FACILITATOR mode: ${mode} (want mock|live|off)`);
  }
  return createMockFacilitator();
}

// ---------------------------------------------------------------------------
// HTTP handler (framework-free, mirrors the EVM leg). The caller owns
// address validation and the report builder; this function owns the x402
// Concordium decision flow and returns plain { status, headers, body }.
// ---------------------------------------------------------------------------

export interface X402ConcordiumRequest {
  /** Full resource URL, for the 402 body. */
  resourceUrl: string;
  /** Raw X-PAYMENT header value (base64 PaymentPayload), if present. */
  paymentHeader?: string;
  /** Seller's Concordium account address (base58check). Empty = not configured. */
  payTo: string;
  /** Facilitator to verify/settle with. null = disabled. */
  facilitator: ConcordiumFacilitator | null;
  /** Builds the report once payment settles (same product as the EVM leg). */
  deliverReport: () => Promise<unknown>;
}

export interface X402ConcordiumResult {
  status: number;
  headers?: Record<string, string>;
  body: unknown;
}

export async function processX402ConcordiumRequest(
  req: X402ConcordiumRequest,
): Promise<X402ConcordiumResult> {
  if (!req.payTo) {
    return {
      status: 503,
      body: {
        error: "concordium seller address not configured",
        missing: "CCD_SELLER_ADDRESS",
        hint: "Set CCD_SELLER_ADDRESS to the seller Concordium testnet account (base58check) to enable this endpoint.",
      },
    };
  }
  if (!req.facilitator) {
    return {
      status: 503,
      body: {
        error: "concordium facilitator disabled",
        hint: "Set X402_CCD_FACILITATOR=mock (demo) or =live with CCD_FACILITATOR_ADDRESS + CCD_FACILITATOR_PRIVATE_KEY.",
      },
    };
  }
  const feePayer = req.facilitator.feePayer;
  if (!req.paymentHeader) {
    const paymentRequired = await buildPaymentRequired(req.payTo, req.resourceUrl, feePayer);
    return {
      status: 402,
      headers: {
        "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(paymentRequired)).toString("base64"),
      },
      body: {
        error: "payment required",
        paymentRequired,
        facilitator: { mode: req.facilitator.mode, feePayer: feePayer ?? null },
      },
    };
  }
  let payload: PaymentPayload;
  try {
    payload = JSON.parse(Buffer.from(req.paymentHeader, "base64").toString("utf8"));
  } catch {
    return { status: 400, body: { error: "malformed X-PAYMENT header" } };
  }
  const requirements = await buildPaymentRequirements(req.payTo, feePayer);
  // The facilitator scheme expects payload.accepted (x402 v2) and throws on
  // malformed payloads — map that to 402 instead of a 500.
  let verified;
  try {
    verified = await req.facilitator.verify(payload, requirements);
  } catch (e) {
    return {
      status: 402,
      body: {
        error: "payment verification failed",
        invalidReason: "malformed_payload",
        invalidMessage: e instanceof Error ? e.message : String(e),
      },
    };
  }
  if (!verified.isValid) {
    return {
      status: 402,
      body: {
        error: "payment verification failed",
        invalidReason: verified.invalidReason ?? "unknown",
        invalidMessage: verified.invalidMessage ?? null,
      },
    };
  }
  let settled;
  try {
    settled = await req.facilitator.settle(payload, requirements);
  } catch (e) {
    return {
      status: 402,
      body: {
        error: "payment settlement failed",
        errorReason: "settle_error",
        errorMessage: e instanceof Error ? e.message : String(e),
      },
    };
  }
  if (!settled.success) {
    return {
      status: 402,
      body: {
        error: "payment settlement failed",
        errorReason: settled.errorReason ?? "unknown",
        errorMessage: settled.errorMessage ?? null,
      },
    };
  }
  const report = await req.deliverReport();
  const txUrl = explorerTxUrl(settled.transaction);
  return {
    status: 200,
    body: {
      report,
      payment: {
        mode: req.facilitator.mode,
        mock: settled.transaction.startsWith(MOCK_TX_PREFIX),
        network: CONCORDIUM_TESTNET_NETWORK,
        asset: CCD_ASSET,
        amountMicroCcd: requirements.amount,
        payer: settled.payer ?? verified.payer ?? null,
        txHash: settled.transaction,
        explorerTx: txUrl,
      },
    },
  };
}
