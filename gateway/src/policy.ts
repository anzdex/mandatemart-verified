// Buyer spending policy (AgentSettle's defaults: 0.50/tx, 5.00/day, mUSDC 6dp).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Address } from "viem";

export const MAX_PER_TX = 500_000n; // 0.50 mUSDC
export const MAX_PER_DAY = 5_000_000n; // 5.00 mUSDC
export const ALLOWED_SERVICES = new Set(["address-report"]);

export interface PolicyCheck {
  ok: boolean;
  reason?: string;
}

interface SpendState {
  day: string; // YYYY-MM-DD (UTC)
  spent: string; // bigint as string
}

function statePath(): string {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "data");
  mkdirSync(dir, { recursive: true });
  return join(dir, "spending.json");
}

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function loadState(): SpendState {
  const p = statePath();
  if (!existsSync(p)) return { day: today(), spent: "0" };
  try {
    const s = JSON.parse(readFileSync(p, "utf8")) as SpendState;
    if (s.day !== today()) return { day: today(), spent: "0" };
    return s;
  } catch {
    return { day: today(), spent: "0" };
  }
}

function saveState(s: SpendState): void {
  writeFileSync(statePath(), JSON.stringify(s, null, 2));
}

export function checkPolicy(opts: {
  service: string;
  price: bigint;
  seller: Address;
  allowedSellers: Set<string>;
  validBefore: bigint;
  nowSec: bigint;
}): PolicyCheck {
  if (!ALLOWED_SERVICES.has(opts.service))
    return { ok: false, reason: `service not allowed: ${opts.service}` };
  if (opts.price > MAX_PER_TX)
    return { ok: false, reason: `price exceeds per-tx cap ${MAX_PER_TX}` };
  if (!opts.allowedSellers.has(opts.seller.toLowerCase()))
    return { ok: false, reason: `seller not in allowlist: ${opts.seller}` };
  if (opts.validBefore <= opts.nowSec)
    return { ok: false, reason: "cart mandate expired" };
  const spent = BigInt(loadState().spent);
  if (spent + opts.price > MAX_PER_DAY)
    return { ok: false, reason: "daily spending cap reached" };
  return { ok: true };
}

export function recordSpend(amount: bigint): { day: string; spent: string } {
  const s = loadState();
  const next = { day: s.day, spent: (BigInt(s.spent) + amount).toString() };
  saveState(next);
  return next;
}

export function getSpend(): SpendState {
  return loadState();
}
