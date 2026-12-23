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

interface NegativeSessionEntry {
  cookie: string;
  expiresAtMs: number;
}

let cachedKeyring: CachedKeyringSession | null = null;
let negativeEntry: NegativeSessionEntry | null = null;

function normalizeCookie(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^POESESSID=/i, "");
  if (!cleaned) return null;
  return POESESSID_VALID_RE.test(cleaned) ? `POESESSID=${cleaned}` : null;
}

/** Clears the cached keyring `POESESSID` and any active 401/403 negative cache entry. */
export function invalidateTrade2SessionCache(): void {
  cachedKeyring = null;
  negativeEntry = null;
}

/**
 * Records that GGG rejected a `POESESSID` (HTTP 401/403) so subsequent requests
 * search anonymously for 10 minutes instead of repeatedly burning a round-trip.
 * Scoped to the rejected cookie value so updating `EXILE_MCP_POESESSID` immediately takes effect.
 */
export function markTrade2SessionInvalid(
  cookieOrToken?: string | null,
  nowMs = Date.now(),
  ttlMs = TRADE2_SESSION_NEGATIVE_TTL_MS,
): void {
  const cookie = cookieOrToken ? normalizeCookie(cookieOrToken) : resolveRawSessionCookie(nowMs);
  if (!cookie) return;
  negativeEntry = {
    cookie,
    expiresAtMs: nowMs + Math.max(0, ttlMs),
  };
}

/** Returns true if the given (or currently configured) `POESESSID` is in the negative cache. */
export function isTrade2SessionMarkedInvalid(cookieOrToken?: string | null, nowMs = Date.now()): boolean {
  if (!negativeEntry) return false;
  if (negativeEntry.expiresAtMs <= nowMs) {
    negativeEntry = null;
    return false;
  }
  const cookie = cookieOrToken ? normalizeCookie(cookieOrToken) : resolveRawSessionCookie(nowMs);
  if (!cookie) return false;
  return negativeEntry.cookie === cookie;
}

function resolveRawSessionCookie(nowMs: number): string | null {
  const envCookie = normalizeCookie(process.env.EXILE_MCP_POESESSID);
  if (envCookie) return envCookie;

  if (cachedKeyring && cachedKeyring.expiresAtMs > nowMs) {
    return cachedKeyring.value;
  }

  let value: string | null = null;
  try {
    value = normalizeCookie(loadPoesessid());
  } catch {
    value = null;
  }
  cachedKeyring = {
    value,
    expiresAtMs: nowMs + TRADE2_SESSION_CACHE_TTL_MS,
  };
  return value;
}

/**
 * Optional signed-in Trade2 session (lifts GGG's anonymous query-complexity limit, which rejects weighted searches).
 * Opt-in via `EXILE_MCP_POESESSID` or OS keyring (`loadPoesessid()`, cached 60s in memory);
 * returns `null` if unset or if recently rejected with 401/403 (10m negative cache).
 * The value is only ever sent as a cookie to Trade2 API URLs, never logged or returned.
 */
export function getTrade2SessionCookie(opts?: { nowImpl?: () => number }): string | null {
  const nowMs = (opts?.nowImpl ?? Date.now)();
  const cookie = resolveRawSessionCookie(nowMs);
  if (!cookie) return null;
  if (negativeEntry) {
    if (negativeEntry.expiresAtMs <= nowMs) {
      negativeEntry = null;
    } else if (negativeEntry.cookie === cookie) {
      return null;
    }
  }
  return cookie;
}
