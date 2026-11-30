// Concordium Agent Registry badge check — read-only verification of a
// CIS-8004 agent badge (or of every badge an account owns).
//
// Uses the hosted Agent Registry MCP service's public REST endpoint:
//   GET https://agent-registry-mcp.concordium.com/v1/badge-check/{badge|account}
//
// No private keys, no transactions, no new dependencies — plain Node fetch.
// Enforcement is OFF by default (CCD_BADGE_ENFORCEMENT=off) so the existing
// HSK mandate flow keeps working unchanged until the registry is live.
// Callers decide what a verdict means: this module never throws for a
// network or service failure, it returns verdict "unknown" instead.
//
// Docs:
//   https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/mcp-service.html
//   https://docs.concordium.com/en/mainnet/technical-reference/agent-registry/concordium-badge.html

export const DEFAULT_BADGE_CHECK_BASE_URL =
  "https://agent-registry-mcp.concordium.com";
export const DEFAULT_BADGE_CHECK_NETWORK = "testnet";
export const DEFAULT_BADGE_CHECK_TIMEOUT_MS = 8_000;
export const DEFAULT_BADGE_CHECK_CACHE_TTL_MS = 60_000;

export type BadgeEnforcement = "off" | "warn" | "enforce";
export type BadgeVerdict = "verified" | "not-verified" | "unknown" | "disabled";

export interface BadgeCheckResult {
  /** Final verdict. "disabled" means enforcement is off and no check ran. */
  verdict: BadgeVerdict;
  /** Raw `badge_valid` from the service, when the response carried one. */
  badgeValid?: boolean;
  /** On-chain agent status, e.g. "Active" / "Revoked", when present. */
  status?: string;
  /** Owner Concordium account (Base58), when present. */
  ownerAccount?: string;
  /** CIS-8004 token id, when the input resolved to a single badge. */
  tokenId?: number;
  /** Issues reported by the service, when present. */
  issues?: string[];
  /** ISO timestamp of this check (or of the cached entry). */
  checkedAt: string;
  /** True when this result came from the in-memory cache. */
  fromCache?: boolean;
  /** Human-readable reason when verdict is "unknown". */
  error?: string;
}

export interface BadgeCheckerOptions {
  /** Base URL of the badge-check service. Default: the hosted MCP service. */
  baseUrl?: string;
  /** Network hint sent as ?network=. Default: "testnet". */
  network?: string;
  /** Per-request timeout in ms. Default: 8000. */
  timeoutMs?: number;
  /** Cache TTL in ms (0 disables the cache). Default: 60000. */
  cacheTtlMs?: number;
  /** Enforcement mode. Default: "off". */
  enforcement?: BadgeEnforcement;
  /** fetch implementation (injected by tests). Default: global fetch. */
  fetchImpl?: typeof fetch;
}

export interface BadgeChecker {
  verifyBadge: (badgeOrAccount: string) => Promise<BadgeCheckResult>;
  enforcement: BadgeEnforcement;
  clearCache: () => void;
}

/** Parse CCD_BADGE_ENFORCEMENT (or any env map). Unknown values fall back to "off". */
export function resolveBadgeEnforcement(
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): BadgeEnforcement {
  const v = String(env.CCD_BADGE_ENFORCEMENT ?? "off").trim().toLowerCase();
  if (v === "warn" || v === "enforce") return v;
  return "off";
}

/** Build checker options from env. Explicit options win over env values. */
export function badgeCheckerOptionsFromEnv(
  overrides: BadgeCheckerOptions = {},
): BadgeCheckerOptions {
  const env = process.env;
  const timeoutMs = Number(env.CCD_BADGE_CHECK_TIMEOUT_MS);
  const cacheTtlMs = Number(env.CCD_BADGE_CHECK_CACHE_TTL_MS);
  return {
    baseUrl: env.CCD_BADGE_CHECK_URL || undefined,
    network: env.CCD_BADGE_CHECK_NETWORK || undefined,
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : undefined,
    cacheTtlMs: Number.isFinite(cacheTtlMs) && cacheTtlMs >= 0 ? cacheTtlMs : undefined,
    enforcement: resolveBadgeEnforcement(env),
    ...overrides,
  };
}

/** A CAIP-19 badge (`ccd:<genesis>/cis-2:<short>`) resolves to its short form. */
export function normalizeBadgeId(badgeOrAccount: string): string {
  const id = badgeOrAccount.trim();
  const m = id.match(/\/cis-2:([A-Za-z0-9]+)$/);
  return m ? m[1] : id;
}

interface CacheEntry {
  result: BadgeCheckResult;
  expiresAt: number;
}

export function createBadgeChecker(options: BadgeCheckerOptions = {}): BadgeChecker {
  const {
    baseUrl = DEFAULT_BADGE_CHECK_BASE_URL,
    network = DEFAULT_BADGE_CHECK_NETWORK,
    timeoutMs = DEFAULT_BADGE_CHECK_TIMEOUT_MS,
    cacheTtlMs = DEFAULT_BADGE_CHECK_CACHE_TTL_MS,
    enforcement = "off",
    fetchImpl = globalThis.fetch,
  } = options;

  const cache = new Map<string, CacheEntry>();

  async function verifyBadge(badgeOrAccount: string): Promise<BadgeCheckResult> {
    const checkedAt = new Date().toISOString();
    if (enforcement === "off") {
      return { verdict: "disabled", checkedAt };
    }
    const id = normalizeBadgeId(badgeOrAccount);
    if (!id) {
      return { verdict: "not-verified", checkedAt, error: "empty badge or account" };
    }
    const cached = cache.get(id);
    if (cached && cached.expiresAt > Date.now()) {
      return { ...cached.result, fromCache: true };
    }
    const url =
      `${baseUrl.replace(/\/$/, "")}/v1/badge-check/${encodeURIComponent(id)}` +
      `?network=${encodeURIComponent(network)}`;
    let res: Response;
    try {
      res = await fetchImpl(url, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      return { verdict: "unknown", checkedAt, error: `badge-check request failed: ${error}` };
    }
    let body: Record<string, unknown>;
    try {
      body = (await res.json()) as Record<string, unknown>;
    } catch {
      return {
        verdict: "unknown",
        checkedAt,
        error: `badge-check returned HTTP ${res.status} with a non-JSON body`,
      };
    }
    if (res.status === 404) {
      return { verdict: "not-verified", checkedAt, error: "no agent found for this badge" };
    }
    if (!res.ok) {
      const msg = typeof body.message === "string" ? body.message : `HTTP ${res.status}`;
      return { verdict: "unknown", checkedAt, error: `badge-check failed: ${msg}` };
    }
    const result = interpretBadgeCheckBody(body, checkedAt);
    if (cacheTtlMs > 0 && result.verdict !== "unknown") {
      cache.set(id, { result, expiresAt: Date.now() + cacheTtlMs });
    }
    return result;
  }

  return {
    verifyBadge,
    enforcement,
    clearCache: () => cache.clear(),
  };
}

/**
 * Interpret one badge-check JSON body. Two shapes exist:
 * - Single badge: `{ badge_valid, on_chain: { status, owner_account }, token_id, issues }`
 * - Account: `{ badges: [ { badge_valid, ... }, ... ] }` — verified if any badge is valid.
 */
export function interpretBadgeCheckBody(
  body: Record<string, unknown>,
  checkedAt: string = new Date().toISOString(),
): BadgeCheckResult {
  const onChain = (body.on_chain ?? {}) as Record<string, unknown>;
  const issues = Array.isArray(body.issues)
    ? (body.issues as unknown[]).map(String)
    : undefined;
  const tokenId =
    typeof body.token_id === "number"
      ? body.token_id
      : typeof body.token_id === "string" && /^\d+$/.test(body.token_id)
        ? Number(body.token_id)
        : undefined;
  const status = typeof onChain.status === "string" ? onChain.status : undefined;
  const ownerAccount =
    typeof onChain.owner_account === "string" ? onChain.owner_account : undefined;

  if (typeof body.badge_valid === "boolean") {
    return {
      verdict: body.badge_valid ? "verified" : "not-verified",
      badgeValid: body.badge_valid,
      status,
      ownerAccount,
      tokenId,
      issues,
      checkedAt,
    };
  }
  if (Array.isArray(body.badges)) {
    const badges = body.badges as Record<string, unknown>[];
    const valid = badges.filter((b) => b.badge_valid === true);
    const best = valid[0] ?? badges[0];
    const bestChain = (best?.on_chain ?? {}) as Record<string, unknown>;
    return {
      verdict: valid.length > 0 ? "verified" : "not-verified",
      badgeValid: valid.length > 0,
      status:
        typeof bestChain.status === "string" ? bestChain.status : undefined,
      ownerAccount:
        typeof body.owner_account === "string" ? body.owner_account : undefined,
      tokenId:
        typeof best?.token_id === "number" ? best.token_id : undefined,
      issues: valid.length > 0 ? undefined : ["no valid badge for this account"],
      checkedAt,
    };
  }
  return {
    verdict: "unknown",
    checkedAt,
    error: "badge-check response had an unexpected shape",
  };
}

/** Convenience: a checker wired from env (CCD_BADGE_ENFORCEMENT etc.). */
export function defaultBadgeChecker(): BadgeChecker {
  return createBadgeChecker(badgeCheckerOptionsFromEnv());
}
