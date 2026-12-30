import { loadPoesessid } from "./keyring.js";

/** Default in-memory TTL for cached keyring `POESESSID` lookups (60 seconds). */
export const TRADE2_SESSION_CACHE_TTL_MS = 60_000;
/** Negative cache TTL after GGG rejects a `POESESSID` with HTTP 401/403 (10 minutes). */
export const TRADE2_SESSION_NEGATIVE_TTL_MS = 10 * 60_000;

const POESESSID_VALID_RE = /^[A-Za-z0-9_-]{8,128}$/;

interface CachedKeyringSession {
  value: string | null;
  expiresAtMs: number;
}

let cachedKeyring: CachedKeyringSession | null = null;
const negativeEntries = new Map<string, number>();

export interface Trade2SessionOptions {
  /** Override current clock (`Date.now`) for deterministic testing. */
  nowImpl?: () => number;
  /** Override keyring loader for deterministic testing. */
  loadKeyringImpl?: () => string | null;
}

export interface Trade2SessionStatus {
  source: "env" | "keyring" | "none";
  env_configured: boolean;
  env_marked_invalid: boolean;
  keyring_configured: boolean;
  keyring_marked_invalid: boolean;
  using_keyring_fallback: boolean;
}

function normalizeCookie(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^POESESSID=/i, "");
  if (!cleaned) return null;
  return POESESSID_VALID_RE.test(cleaned) ? `POESESSID=${cleaned}` : null;
}

function pruneExpiredNegativeEntries(nowMs: number): void {
  for (const [cookie, expiresAtMs] of negativeEntries) {
    if (expiresAtMs <= nowMs) {
      negativeEntries.delete(cookie);
    }
  }
}

function isCookieNegativelyCached(cookie: string, nowMs: number): boolean {
  const expiresAtMs = negativeEntries.get(cookie);
  if (expiresAtMs === undefined) return false;
  if (expiresAtMs <= nowMs) {
    negativeEntries.delete(cookie);
    return false;
  }
  return true;
}

function loadKeyringRaw(): string | null {
  // Strip EXILE_MCP_POESESSID so loadPoesessid() actually reads the OS keyring
  // instead of returning a stale/expired env var.
  const keyringEnv: NodeJS.ProcessEnv = { ...process.env };
  delete keyringEnv.EXILE_MCP_POESESSID;
  return loadPoesessid({ env: keyringEnv });
}

function resolveKeyringCookie(nowMs: number, loadKeyringImpl?: () => string | null): string | null {
  if (cachedKeyring && cachedKeyring.expiresAtMs > nowMs) {
    return cachedKeyring.value;
  }

  let value: string | null = null;
  try {
    value = normalizeCookie((loadKeyringImpl ?? loadKeyringRaw)());
  } catch {
    value = null;
  }
  cachedKeyring = {
    value,
    expiresAtMs: nowMs + TRADE2_SESSION_CACHE_TTL_MS,
  };
  return value;
}

function resolveRawSessionCookie(nowMs: number, loadKeyringImpl?: () => string | null): string | null {
  const envCookie = normalizeCookie(process.env.EXILE_MCP_POESESSID);
  if (envCookie) return envCookie;
  return resolveKeyringCookie(nowMs, loadKeyringImpl);
}

/** Clears the cached keyring `POESESSID` and all active 401/403 negative cache entries. */
export function invalidateTrade2SessionCache(): void {
  cachedKeyring = null;
  negativeEntries.clear();
}

/**
 * Records that GGG rejected a `POESESSID` (HTTP 401/403) so subsequent requests
 * stop sending that rejected cookie for 10 minutes instead of repeatedly burning a round-trip.
 * Scoped per normalized cookie value so updating `EXILE_MCP_POESESSID` or falling back to a
 * distinct fresh OS keyring cookie immediately takes effect.
 */
export function markTrade2SessionInvalid(
  cookieOrToken?: string | null,
  nowMs = Date.now(),
  ttlMs = TRADE2_SESSION_NEGATIVE_TTL_MS,
): void {
  pruneExpiredNegativeEntries(nowMs);
  const cookie = cookieOrToken
    ? normalizeCookie(cookieOrToken)
    : (getTrade2SessionCookie({ nowImpl: () => nowMs }) ?? resolveRawSessionCookie(nowMs));
  if (!cookie) return;
  negativeEntries.set(cookie, nowMs + Math.max(0, ttlMs));
}

/** Returns true if the given (or currently configured primary) `POESESSID` is in the negative cache. */
export function isTrade2SessionMarkedInvalid(cookieOrToken?: string | null, nowMs = Date.now()): boolean {
  pruneExpiredNegativeEntries(nowMs);
  if (negativeEntries.size === 0) return false;
  const cookie = cookieOrToken ? normalizeCookie(cookieOrToken) : resolveRawSessionCookie(nowMs);
  if (!cookie) return false;
  return isCookieNegativelyCached(cookie, nowMs);
}

/**
 * Returns safe, non-secret diagnostics describing which `POESESSID` source is active
 * and whether an invalidated `EXILE_MCP_POESESSID` env var fell back to the OS keyring.
 * Never returns any raw cookie value, hash, or prefix.
 */
export function getTrade2SessionStatus(opts?: Trade2SessionOptions): Trade2SessionStatus {
  const nowMs = (opts?.nowImpl ?? Date.now)();
  pruneExpiredNegativeEntries(nowMs);

  const envCookie = normalizeCookie(process.env.EXILE_MCP_POESESSID);
  const envConfigured = envCookie !== null;
  const envMarkedInvalid = envCookie !== null && isCookieNegativelyCached(envCookie, nowMs);

  const keyringCookie = resolveKeyringCookie(nowMs, opts?.loadKeyringImpl);
  const keyringConfigured = keyringCookie !== null;
  const keyringMarkedInvalid = keyringCookie !== null && isCookieNegativelyCached(keyringCookie, nowMs);

  let source: "env" | "keyring" | "none" = "none";
  if (envConfigured && !envMarkedInvalid) {
    source = "env";
  } else if (keyringConfigured && !keyringMarkedInvalid) {
    source = "keyring";
  }

  return {
    source,
    env_configured: envConfigured,
    env_marked_invalid: envMarkedInvalid,
    keyring_configured: keyringConfigured,
    keyring_marked_invalid: keyringMarkedInvalid,
    using_keyring_fallback: source === "keyring" && envMarkedInvalid,
  };
}

/**
 * Optional signed-in Trade2 session (lifts GGG's anonymous query-complexity limit, which rejects weighted searches).
 * Opt-in via `EXILE_MCP_POESESSID` or OS keyring (`loadPoesessid()`, cached 60s in memory);
 * if the env cookie is rejected with 401/403 (10m negative cache), falls back to a distinct
 * non-invalidated OS keyring cookie. Returns `null` if unset or all available cookies are invalidated.
 * The value is only ever sent as a cookie to Trade2 API URLs, never logged or returned.
 */
export function getTrade2SessionCookie(opts?: Trade2SessionOptions): string | null {
  const nowMs = (opts?.nowImpl ?? Date.now)();
  const envCookie = normalizeCookie(process.env.EXILE_MCP_POESESSID);
  if (envCookie && !isCookieNegativelyCached(envCookie, nowMs)) {
    return envCookie;
  }

  const keyringCookie = resolveKeyringCookie(nowMs, opts?.loadKeyringImpl);
  if (keyringCookie && !isCookieNegativelyCached(keyringCookie, nowMs)) {
    return keyringCookie;
  }

  return null;
}
