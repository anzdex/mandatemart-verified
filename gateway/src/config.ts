// MandateMart gateway config. Loads ../.env (repo root) — never commit it.
// All secrets come from env only. No defaults for private keys.
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export interface Config {
  rpcUrl: string;
  chainId: number;
  explorerApiUrl: string;
  explorerUrl: string;
  port: number;
  mockUsdcAddress: `0x${string}` | "";
  receiptAddress: `0x${string}` | "";
  escrowAddress: `0x${string}` | "";
  relayerKey: `0x${string}` | "";
  buyerKey: `0x${string}` | "";
  sellerKey: `0x${string}` | "";
  hspApiBase: string;
  hspAppKey: string;
  hspAppSecret: string;
  /** Concordium x402 leg: seller account (base58check), "" = not configured. */
  ccdSellerAddress: string;
  /** CIS-8004 badge (token address, Base58Check) of the registered seller agent. */
  ccdSellerBadge: string;
  /** CIS-8004 badge (token address, Base58Check) of the registered buyer agent. */
  ccdBuyerBadge: string;
  /** Facilitator mode for the Concordium leg: "mock" | "live" | "off". */
  ccdFacilitatorMode: "mock" | "live" | "off";
  ccdFacilitatorAddress: string;
  ccdFacilitatorKey: string;
}

function parseEnvFile(path: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function loadConfig(): Config {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const env = {
    ...parseEnvFile(join(root, ".env")),
    ...process.env,
  };
  const deploymentsPath = join(root, "deployments.json");
  let deployments: Record<string, string> = {};
  if (existsSync(deploymentsPath)) {
    try {
      deployments = JSON.parse(readFileSync(deploymentsPath, "utf8"));
    } catch {
      deployments = {};
    }
  }
  const addr = (v: string | undefined): `0x${string}` | "" =>
    v && /^0x[0-9a-fA-F]{40}$/.test(v) ? (v as `0x${string}`) : "";
  const key = (v: string | undefined): `0x${string}` | "" =>
    v && /^0x[0-9a-fA-F]{64}$/.test(v) ? (v as `0x${string}`) : "";
  // Concordium base58check account address (typically 50 chars, no 0/O/I/l).
  const ccdAddr = (v: string | undefined): string =>
    v && /^[1-9A-HJ-NP-Za-km-z]{40,60}$/.test(v) ? v : "";
  // CIS-8004 badge: Base58Check token address (typically ~20 chars).
  const ccdBadge = (v: string | undefined): string =>
    v && /^[1-9A-HJ-NP-Za-km-z]{15,30}$/.test(v) ? v : "";
  const ccdMode = (env.X402_CCD_FACILITATOR || "mock").toLowerCase();
  const facilitatorMode: "mock" | "live" | "off" =
    ccdMode === "live" ? "live" : ccdMode === "off" ? "off" : "mock";

  return {
    rpcUrl: env.HSK_RPC_URL || "https://testnet.hsk.xyz",
    chainId: Number(env.HSK_CHAIN_ID || 133),
    explorerApiUrl:
      env.HSK_EXPLORER_API_URL || "https://testnet-explorer.hskchain.net/api",
    explorerUrl: env.HSK_EXPLORER_URL || "https://testnet-explorer.hskchain.net",
    port: Number(env.PORT || 3000),
    mockUsdcAddress: addr(env.MOCK_USDC_ADDRESS || deployments.MockUSDC),
    receiptAddress: addr(env.MANDATE_RECEIPT_ADDRESS || deployments.MandateReceipt),
    escrowAddress: addr(env.MANDATE_ESCROW_ADDRESS || deployments.MandateEscrow),
    relayerKey: key(env.RELAYER_PRIVATE_KEY || env.DEPLOYER_PRIVATE_KEY),
    buyerKey: key(env.BUYER_PRIVATE_KEY),
    sellerKey: key(env.SELLER_PRIVATE_KEY),
    hspApiBase: env.HSP_API_BASE || "",
    hspAppKey: env.HSP_APP_KEY || "",
    hspAppSecret: env.HSP_APP_SECRET || "",
    ccdSellerAddress: ccdAddr(env.CCD_SELLER_ADDRESS),
    ccdSellerBadge: ccdBadge(env.CCD_SELLER_BADGE),
    ccdBuyerBadge: ccdBadge(env.CCD_BUYER_BADGE),
    ccdFacilitatorMode: facilitatorMode,
    ccdFacilitatorAddress: ccdAddr(env.CCD_FACILITATOR_ADDRESS),
    ccdFacilitatorKey: env.CCD_FACILITATOR_PRIVATE_KEY || "",
  };
}
