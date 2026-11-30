// MandateMart Gateway — zero-framework Node HTTP server.
// Endpoints:
//   GET  /                        UI
//   GET  /api/status              chain, contracts, HSP mode, balances
//   GET  /api/agent-card          seller Agent Card (A2A discovery)
//   POST /a2a/message/send        JSON-RPC 2.0: offer.request | report.deliver
//   POST /api/buy                 full mandate flow (cart -> policy -> pay -> receipt -> report)
//   GET  /api/x402/report         x402 flow: no X-PAYMENT -> 402; with X-PAYMENT -> settle + report
//   GET  /api/x402-concordium/status  Concordium x402 leg status (network, asset, price, facilitator)
//   GET  /api/x402-concordium/report  x402 flow on Concordium testnet (exact scheme, native CCD)
//   GET  /api/receipts            ledger (on-chain receipts)
//   GET  /api/receipts/:id
//   GET  /api/mandate/:cartId     HSP-style status query (cart_mandate_id)
//   GET  /api/hsp/status
//   GET  /api/policy
//   POST /api/escrow/fund|release|refund   (stretch: conditional escrow)
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createPublicClient,
  http,
  isAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { hskTestnet } from "./chain.js";
import type { Config } from "./config.js";
import { HspAdapter } from "./hsp.js";
import {
  BuyerAgent,
  Gateway,
  SellerAgent,
  REPORT_PRICE,
  REPORT_SERVICE,
  MAX_PER_DAY,
  MAX_PER_TX,
} from "./agents.js";
import { getSpend, recordSpend } from "./policy.js";
import {
  cartMandateDigest,
  paymentDigest,
  verifyPaymentAuthorization,
  type CartMandate,
  type PaymentAuthorization,
} from "./mandates.js";
import { generateAddressReport } from "./report.js";
import {
  CCD_ASSET,
  CCD_REPORT_PRICE_MICROCCD,
  CONCORDIUM_TESTNET_NETWORK,
  createFacilitatorFromEnv,
  processX402ConcordiumRequest,
  type ConcordiumFacilitator,
} from "./x402concordium.js";
import {
  defaultBadgeChecker,
  type BadgeChecker,
  type BadgeCheckResult,
} from "./badgeCheck.js";

interface MandateRecord {
  cartId: string;
  status: "offered" | "paid" | "delivered";
  cart: CartMandate;
  cartSignature: Hex;
  cartHash: Hex;
  payment?: PaymentAuthorization;
  paymentSignature?: Hex;
  paymentHash?: Hex;
  paymentTxHash?: Hex;
  receiptId?: string;
  receiptTxHash?: Hex;
  updatedAt: string;
}

const MIME: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

export function createGatewayServer(cfg: Config) {
  const hsp = new HspAdapter(cfg.hspApiBase, cfg.hspAppKey, cfg.hspAppSecret);
  // Concordium badge check (checklist §4): env CCD_BADGE_ENFORCEMENT,
  // default off — the HSK flow is unchanged until enforcement is enabled.
  const badgeChecker: BadgeChecker = defaultBadgeChecker();
  const publicClient = createPublicClient({ chain: hskTestnet, transport: http(cfg.rpcUrl) });

  if (!cfg.buyerKey || !cfg.sellerKey || !cfg.relayerKey) {
    throw new Error("BUYER_PRIVATE_KEY / SELLER_PRIVATE_KEY / RELAYER_PRIVATE_KEY required");
  }
  const buyerKey: Hex = cfg.buyerKey;
  const sellerKey: Hex = cfg.sellerKey;
  const relayerKey: Hex = cfg.relayerKey;
  if (!cfg.mockUsdcAddress || !cfg.receiptAddress) {
    throw new Error("MOCK_USDC_ADDRESS / MANDATE_RECEIPT_ADDRESS required (deploy first)");
  }
  const mockUsdcAddress: Address = cfg.mockUsdcAddress;
  const receiptAddress: Address = cfg.receiptAddress;
  const escrowAddress: Address | "" = cfg.escrowAddress;

  const buyerAccount = privateKeyToAccount(buyerKey);
  const sellerAccount = privateKeyToAccount(sellerKey);
  const seller = new SellerAgent(cfg, sellerAccount, sellerKey);
  const gateway = new Gateway(cfg);
  const buyer = new BuyerAgent(cfg, buyerAccount, buyerKey, seller, gateway);

  // Concordium x402 leg: facilitator built once at startup. A misconfigured
  // live mode must NOT take down the HSK gateway — fall back to disabled
  // (the endpoint then answers 503 with the reason) and warn.
  const ccdFacilitator: ConcordiumFacilitator | null = (() => {
    try {
      return createFacilitatorFromEnv({
        X402_CCD_FACILITATOR: cfg.ccdFacilitatorMode,
        CCD_FACILITATOR_ADDRESS: cfg.ccdFacilitatorAddress,
        CCD_FACILITATOR_PRIVATE_KEY: cfg.ccdFacilitatorKey,
      });
    } catch (e) {
      console.warn("concordium facilitator unavailable:", e instanceof Error ? e.message : e);
      return null;
    }
  })();

  const dataDir = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
  mkdirSync(dataDir, { recursive: true });
  const mandatesPath = join(dataDir, "mandates.json");
  const mandates = new Map<string, MandateRecord>();
  // BigInts are stored as decimal strings on disk and revived on load.
  const reviveMandate = (m: MandateRecord): MandateRecord => {
    if (m.cart) {
      m.cart.price = BigInt(m.cart.price as unknown as string);
      m.cart.validAfter = BigInt(m.cart.validAfter as unknown as string);
      m.cart.validBefore = BigInt(m.cart.validBefore as unknown as string);
    }
    if (m.payment) {
      m.payment.value = BigInt(m.payment.value as unknown as string);
      m.payment.validAfter = BigInt(m.payment.validAfter as unknown as string);
      m.payment.validBefore = BigInt(m.payment.validBefore as unknown as string);
    }
    return m;
  };
  if (existsSync(mandatesPath)) {
    try {
      const arr = JSON.parse(readFileSync(mandatesPath, "utf8")) as MandateRecord[];
      for (const m of arr) mandates.set(m.cartId, reviveMandate(m));
    } catch {
      /* start empty */
    }
  }
  const saveMandates = () =>
    writeFileSync(
      mandatesPath,
      JSON.stringify(
        [...mandates.values()],
        (_k, v) => (typeof v === "bigint" ? v.toString() : v),
        2,
      ),
    );

  const uiDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "ui", "public");

  const sendJson = (res: ServerResponse, code: number, obj: unknown) => {
    res.writeHead(code, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2));
  };

  const readBody = (req: IncomingMessage): Promise<unknown> =>
    new Promise((resolve, reject) => {
      let data = "";
      req.on("data", (c) => (data += c));
      req.on("end", () => {
        if (!data) return resolve({});
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
      req.on("error", reject);
    });

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://localhost:${cfg.port}`);
      const path = url.pathname;

      // ---- static UI ----
      if (req.method === "GET" && (path === "/" || !path.startsWith("/api") && !path.startsWith("/a2a"))) {
        const file = path === "/" ? "index.html" : path.slice(1);
        const full = join(uiDir, file);
        if (existsSync(full) && full.startsWith(uiDir)) {
          res.writeHead(200, { "Content-Type": MIME[extname(full)] || "application/octet-stream" });
          res.end(readFileSync(full));
          return;
        }
        sendJson(res, 404, { error: "not found" });
        return;
      }

      // ---- status ----
      if (req.method === "GET" && path === "/api/status") {
        const [block, buyerBal, sellerBal, relayerBal] = await Promise.all([
          publicClient.getBlockNumber(),
          gateway.usdcBalanceOf(buyerAccount.address),
          gateway.usdcBalanceOf(sellerAccount.address),
          publicClient.getBalance({ address: privateKeyToAccount(relayerKey).address }),
        ]);
        sendJson(res, 200, {
          chainId: cfg.chainId,
          rpcUrl: cfg.rpcUrl,
          blockNumber: block.toString(),
          contracts: {
            mockUsdc: mockUsdcAddress,
            mandateReceipt: receiptAddress,
            mandateEscrow: escrowAddress || null,
          },
          explorer: cfg.explorerUrl,
          hsp: hsp.status(),
          balances: {
            buyerMusdc: buyerBal.toString(),
            sellerMusdc: sellerBal.toString(),
            relayerHskWei: relayerBal.toString(),
          },
          policy: {
            maxPerTx: MAX_PER_TX.toString(),
            maxPerDay: MAX_PER_DAY.toString(),
            spentToday: getSpend(),
          },
        });
        return;
      }

      if (req.method === "GET" && path === "/api/agent-card") {
        sendJson(res, 200, seller.agentCard(`http://localhost:${cfg.port}`));
        return;
      }

      if (req.method === "GET" && path === "/api/hsp/status") {
        sendJson(res, 200, hsp.status());
        return;
      }

      if (req.method === "GET" && path === "/api/policy") {
        sendJson(res, 200, {
          maxPerTx: MAX_PER_TX.toString(),
          maxPerDay: MAX_PER_DAY.toString(),
          spentToday: getSpend(),
          service: REPORT_SERVICE,
          price: REPORT_PRICE.toString(),
        });
        return;
      }

      // ---- A2A JSON-RPC ----
      if (req.method === "POST" && path === "/a2a/message/send") {
        const body = (await readBody(req)) as {
          jsonrpc?: string;
          id?: string | number;
          method?: string;
          params?: Record<string, unknown>;
        };
        const id = body.id ?? 1;
        const rpcErr = (code: number, message: string) =>
          sendJson(res, 200, { jsonrpc: "2.0", id, error: { code, message } });
        const rpcOk = (result: unknown) =>
          sendJson(res, 200, { jsonrpc: "2.0", id, result });
        if (body.method === "offer.request") {
          const buyerAddr = String(body.params?.buyer || buyerAccount.address) as Address;
          const service = String(body.params?.service || REPORT_SERVICE);
          if (!isAddress(buyerAddr)) return rpcErr(-32602, "invalid buyer address");
          // Pre-trade badge check (checklist §4b): the only gate before the
          // seller signs a cart mandate. Enforce rejects unverified buyers;
          // warn only records the verdict in the result.
          let badgeCheck: BadgeCheckResult | null = null;
          if (
            badgeChecker.enforcement !== "off" &&
            typeof body.params?.badge === "string"
          ) {
            badgeCheck = await badgeChecker.verifyBadge(
              body.params.badge as string,
            );
            if (
              badgeChecker.enforcement === "enforce" &&
              badgeCheck.verdict !== "verified"
            ) {
              return rpcErr(
                -32001,
                `buyer badge not verified: ${badgeCheck.verdict}`,
              );
            }
          }
          const offer = await seller.createOffer(buyerAddr, service, REPORT_PRICE);
          mandates.set(offer.cart.cartId, {
            cartId: offer.cart.cartId,
            status: "offered",
            cart: offer.cart,
            cartSignature: offer.signature,
            cartHash: offer.cartHash,
            updatedAt: new Date().toISOString(),
          });
          saveMandates();
          return rpcOk({
            cart_mandate: offer.cart,
            cart_mandate_signature: offer.signature,
            cart_mandate_hash: offer.cartHash,
            cart_mandate_id: offer.cart.cartId,
            ...(badgeCheck
              ? {
                  buyer_badge_check: {
                    verdict: badgeCheck.verdict,
                    badgeValid: badgeCheck.badgeValid ?? null,
                    status: badgeCheck.status ?? null,
                  },
                }
              : {}),
          });
        }
        if (body.method === "report.deliver") {
          const address = String(body.params?.address || "") as Address;
          if (!isAddress(address)) return rpcErr(-32602, "invalid address");
          const report = await seller.deliverReport(address);
          return rpcOk({ report });
        }
        return rpcErr(-32601, `unknown method: ${body.method}`);
      }

      // ---- full buy flow ----
      if (req.method === "POST" && path === "/api/buy") {
        const body = (await readBody(req)) as { address?: string; badge?: string };
        const address = String(body.address || "") as Address;
        if (!isAddress(address)) {
          sendJson(res, 400, { error: "invalid address" });
          return;
        }
        // Layer-2 badge check (checklist §4c): badge from the body, or the
        // configured buyer badge for the internal buyer. No badge at all
        // means "not a badge-carrying call" — skip.
        let buyBadgeCheck: BadgeCheckResult | null = null;
        const buyBadge =
          typeof body.badge === "string" && body.badge
            ? body.badge
            : cfg.ccdBuyerBadge || "";
        if (badgeChecker.enforcement !== "off" && buyBadge) {
          buyBadgeCheck = await badgeChecker.verifyBadge(buyBadge);
          if (
            badgeChecker.enforcement === "enforce" &&
            buyBadgeCheck.verdict !== "verified"
          ) {
            sendJson(res, 400, {
              error: "buyer badge not verified",
              verdict: buyBadgeCheck.verdict,
            });
            return;
          }
        }
        const purchase = await buyer.buyReport(address);
        const rec = mandates.get(purchase.offer.cart.cartId) ?? {
          cartId: purchase.offer.cart.cartId,
          status: "offered" as const,
          cart: purchase.offer.cart,
          cartSignature: purchase.offer.signature,
          cartHash: purchase.offer.cartHash,
          updatedAt: new Date().toISOString(),
        };
        rec.status = "delivered";
        rec.payment = purchase.payment;
        rec.paymentSignature = purchase.paymentSignature;
        rec.paymentHash = purchase.paymentHash;
        rec.paymentTxHash = purchase.settlement.paymentTxHash;
        rec.receiptId = purchase.settlement.receiptId.toString();
        rec.receiptTxHash = purchase.settlement.receiptTxHash;
        rec.updatedAt = new Date().toISOString();
        mandates.set(rec.cartId, rec);
        saveMandates();
        sendJson(res, 200, {
          cart_mandate: purchase.offer.cart,
          cart_mandate_signature: purchase.offer.signature,
          cart_mandate_hash: purchase.offer.cartHash,
          cart_mandate_id: purchase.offer.cart.cartId,
          payment_mandate: purchase.payment,
          payment_signature: purchase.paymentSignature,
          payment_mandate_hash: purchase.paymentHash,
          payment_tx_hash: purchase.settlement.paymentTxHash,
          receipt_id: purchase.settlement.receiptId.toString(),
          receipt_tx_hash: purchase.settlement.receiptTxHash,
          report: purchase.report,
          policy: purchase.policy,
          ...(buyBadgeCheck
            ? {
                buyer_badge_check: {
                  verdict: buyBadgeCheck.verdict,
                  badgeValid: buyBadgeCheck.badgeValid ?? null,
                  status: buyBadgeCheck.status ?? null,
                },
              }
            : {}),
          explorer: {
            paymentTx: `${cfg.explorerUrl}/tx/${purchase.settlement.paymentTxHash}`,
            receiptTx: `${cfg.explorerUrl}/tx/${purchase.settlement.receiptTxHash}`,
          },
        });
        return;
      }

      // ---- x402 report ----
      if (req.method === "GET" && path === "/api/x402/report") {
        const address = String(url.searchParams.get("address") || "") as Address;
        if (!isAddress(address)) {
          sendJson(res, 400, { error: "invalid address" });
          return;
        }
        const paymentHeader = req.headers["x-payment"];
        if (!paymentHeader || typeof paymentHeader !== "string") {
          // 402: no payment attached. Return the payment terms.
          const now = Math.floor(Date.now() / 1000);
          const terms = {
            x402Version: 1,
            chainId: `eip155:${cfg.chainId}`,
            amount: REPORT_PRICE.toString(),
            asset: mockUsdcAddress,
            payTo: sellerAccount.address,
            validAfter: String(now - 60),
            validBefore: String(now + 600),
            description: `On-chain address report for ${address}`,
            mimeType: "application/json",
            service: REPORT_SERVICE,
          };
          res.writeHead(402, {
            "Content-Type": "application/json",
            "PAYMENT-REQUIRED": Buffer.from(JSON.stringify(terms)).toString("base64"),
          });
          res.end(JSON.stringify({ error: "payment required", terms }, null, 2));
          return;
        }
        // X-PAYMENT present: { authorization: {...}, signature: "0x..." }
        // JSON carries uint256 fields as strings — normalize to bigint.
        let payload: { authorization: Record<string, unknown>; signature: Hex };
        try {
          payload = JSON.parse(Buffer.from(paymentHeader, "base64").toString("utf8"));
        } catch {
          sendJson(res, 400, { error: "malformed X-PAYMENT header" });
          return;
        }
        const raw = payload.authorization;
        const auth: PaymentAuthorization = {
          from: String(raw.from) as Address,
          to: String(raw.to) as Address,
          value: BigInt(String(raw.value)),
          validAfter: BigInt(String(raw.validAfter)),
          validBefore: BigInt(String(raw.validBefore)),
          nonce: String(raw.nonce) as Hex,
        };
        if (
          auth.to.toLowerCase() !== sellerAccount.address.toLowerCase() ||
          BigInt(auth.value) !== REPORT_PRICE
        ) {
          sendJson(res, 402, { error: "payment terms mismatch" });
          return;
        }
        // Verify the buyer signed this exact authorization (EIP-3009 domain).
        const signer = await verifyPaymentAuthorization(
          auth,
          payload.signature,
          cfg.chainId,
          mockUsdcAddress,
        );
        if (signer.toLowerCase() !== auth.from.toLowerCase()) {
          sendJson(res, 402, { error: "payment signature does not match payer" });
          return;
        }
        // Badge check, layer-2 (checklist §4d): header X-BADGE or ?badge=.
        // x402 already proves control of the payer key; this only adds the
        // Concordium identity proof. No badge supplied means "skip".
        const x402Badge =
          (typeof req.headers["x-badge"] === "string" && req.headers["x-badge"]) ||
          url.searchParams.get("badge") ||
          "";
        if (badgeChecker.enforcement !== "off" && x402Badge) {
          const x402Check = await badgeChecker.verifyBadge(x402Badge);
          if (
            badgeChecker.enforcement === "enforce" &&
            x402Check.verdict !== "verified"
          ) {
            sendJson(res, 402, {
              error: "buyer badge not verified",
              verdict: x402Check.verdict,
            });
            return;
          }
        }
        const cart: CartMandate = {
          seller: sellerAccount.address,
          buyer: auth.from,
          service: REPORT_SERVICE,
          price: auth.value,
          validAfter: auth.validAfter,
          validBefore: auth.validBefore,
          nonce: auth.nonce,
          cartId: auth.nonce, // x402 path has no cart; nonce doubles as the id
        };
        const cartHash = cartMandateDigest(cart, cfg.chainId, receiptAddress);
        const settlement = await gateway.settle(cart, cartHash, auth, payload.signature);
        recordSpend(auth.value);
        const report = await seller.deliverReport(address);
        sendJson(res, 200, {
          report,
          payment_tx_hash: settlement.paymentTxHash,
          receipt_id: settlement.receiptId.toString(),
          receipt_tx_hash: settlement.receiptTxHash,
        });
        return;
      }

      // ---- x402 report, Concordium leg (exact scheme, native CCD) ----
      if (req.method === "GET" && path === "/api/x402-concordium/status") {
        sendJson(res, 200, {
          network: CONCORDIUM_TESTNET_NETWORK,
          asset: CCD_ASSET,
          priceMicroCcd: CCD_REPORT_PRICE_MICROCCD,
          payTo: cfg.ccdSellerAddress || null,
          facilitator: {
            mode: ccdFacilitator?.mode ?? "off",
            feePayer: ccdFacilitator?.feePayer ?? null,
          },
          configured: Boolean(cfg.ccdSellerAddress) && ccdFacilitator !== null,
        });
        return;
      }
      if (req.method === "GET" && path === "/api/x402-concordium/report") {
        const address = String(url.searchParams.get("address") || "") as Address;
        if (!isAddress(address)) {
          sendJson(res, 400, { error: "invalid address" });
          return;
        }
        const paymentHeader = req.headers["x-payment"];
        const result = await processX402ConcordiumRequest({
          resourceUrl: `http://localhost:${cfg.port}${path}?address=${address}`,
          paymentHeader:
            typeof paymentHeader === "string" ? paymentHeader : undefined,
          payTo: cfg.ccdSellerAddress,
          facilitator: ccdFacilitator,
          deliverReport: () =>
            seller.deliverReport(address),
        });
        if (result.headers?.["PAYMENT-REQUIRED"]) {
          res.writeHead(result.status, {
            "Content-Type": "application/json",
            "PAYMENT-REQUIRED": result.headers["PAYMENT-REQUIRED"],
          });
          res.end(JSON.stringify(result.body, null, 2));
          return;
        }
        sendJson(res, result.status, result.body);
        return;
      }

      // ---- receipts ledger ----
      if (req.method === "GET" && path === "/api/receipts") {
        const count = await gateway.receiptCount();
        const out: unknown[] = [];
        for (let i = 1n; i <= count; i++) {
          const r = await gateway.readReceipt(i);
          out.push(serializeReceipt(r));
        }
        sendJson(res, 200, { count: count.toString(), receipts: out });
        return;
      }
      const receiptMatch = path.match(/^\/api\/receipts\/(\d+)$/);
      if (req.method === "GET" && receiptMatch) {
        const r = await gateway.readReceipt(BigInt(receiptMatch[1]));
        sendJson(res, 200, serializeReceipt(r));
        return;
      }

      // ---- HSP-style mandate status query ----
      const mandateMatch = path.match(/^\/api\/mandate\/(0x[0-9a-fA-F]+)$/);
      if (req.method === "GET" && mandateMatch) {
        const rec = mandates.get(mandateMatch[1].toLowerCase()) ??
          [...mandates.values()].find((m) => m.cartId === mandateMatch[1]);
        if (!rec) {
          // Fall back to the live HSP gateway when configured.
          if (hsp.status().mode === "live") {
            sendJson(res, 200, await hsp.queryPayment(mandateMatch[1]));
            return;
          }
          sendJson(res, 404, { error: "unknown cart_mandate_id" });
          return;
        }
        sendJson(res, 200, {
          cart_mandate_id: rec.cartId,
          flow_id: rec.cartId,
          status: rec.status,
          cart_mandate_hash: rec.cartHash,
          payment_mandate_hash: rec.paymentHash ?? null,
          payment_tx_hash: rec.paymentTxHash ?? null,
          receipt_id: rec.receiptId ?? null,
          receipt_tx_hash: rec.receiptTxHash ?? null,
          hsp: hsp.status(),
        });
        return;
      }

      // ---- escrow (stretch) ----
      if (req.method === "POST" && path === "/api/escrow/fund") {
        const body = (await readBody(req)) as {
          mandateHash?: string;
          payee?: string;
          amount?: string;
          deadlineSec?: number;
        };
        sendJson(res, 501, {
          error:
            "escrow funding is wired in the contract but the HTTP endpoint is not enabled in this build (use the contract directly via cast/forge).",
          received: body,
        });
        return;
      }

      sendJson(res, 404, { error: "not found", path });
    } catch (e) {
      console.error("gateway error:", e);
      sendJson(res, 500, { error: e instanceof Error ? e.message : String(e) });
    }
  });

  return server;

  function serializeReceipt(r: {
    id: bigint;
    payer: string;
    payee: string;
    token: string;
    amount: bigint;
    cartMandateHash: string;
    paymentMandateHash: string;
    paymentTxHash: string;
    timestamp: bigint;
  }) {
    return {
      id: r.id.toString(),
      payer: r.payer,
      payee: r.payee,
      token: r.token,
      amount: r.amount.toString(),
      cartMandateHash: r.cartMandateHash,
      paymentMandateHash: r.paymentMandateHash,
      paymentTxHash: r.paymentTxHash,
      timestamp: r.timestamp.toString(),
      explorer: {
        paymentTx: `${cfg.explorerUrl}/tx/${r.paymentTxHash}`,
      },
    };
  }
}

// Referenced by the x402 path to keep the digest helper exercised.
export const _paymentDigest = paymentDigest;
