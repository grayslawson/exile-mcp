import { readResponseJsonWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";
import { DEFAULT_POE2_LEAGUE } from "./url.js";
import { readTrade2DiskCache, writeTrade2DiskCache } from "./diskCache.js";
import { fetchTrade2WithRateLimit, TRADE2_API_BASE, Trade2RequestError, type Trade2SearchOptions } from "./search.js";

/** Default TTL for cached `/api/trade2/data/leagues` responses (24 hours). */
export const TRADE2_LEAGUES_TTL_MS = 24 * 60 * 60 * 1000;
/** Extended TTL for stale `/api/trade2/data/leagues` fallback during upstream outages/429s (7 days). */
export const TRADE2_LEAGUES_STALE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Negative-cache TTL after a `/api/trade2/data/leagues` failure so blocked callers do not hammer upstream (60 seconds). */
export const TRADE2_LEAGUES_NEGATIVE_TTL_MS = 60_000;
const POE2SCOUT_LEAGUES_URL = "https://api.poe2scout.com/poe2/Leagues";
const POE2SCOUT_FALLBACK_TIMEOUT_MS = 8_000;
const TRADE2_LEAGUES_DISK_NAMESPACE = "data-leagues";
const TRADE2_LEAGUES_STALE_DISK_NAMESPACE = "data-leagues-stale";
const TRADE2_LEAGUES_DISK_KEY = "trade2-leagues-v1";

export interface Trade2LeagueEntry {
  id: string;
  realm?: string;
  text?: string;
}

let cachedLeagues: { expiresAtMs: number; leagues: Trade2LeagueEntry[] } | null = null;
let negativeFallbackLeagues: { expiresAtMs: number; leagues: Trade2LeagueEntry[] } | null = null;
let inFlightLeagues: Promise<Trade2LeagueEntry[]> | null = null;

/** Clears the in-memory `/api/trade2/data/leagues` cache (including negative fallback cache). */
export function clearTrade2LeaguesCache(): void {
  cachedLeagues = null;
  negativeFallbackLeagues = null;
  inFlightLeagues = null;
}

function defaultLeagueFallback(): Trade2LeagueEntry[] {
  return [{ id: DEFAULT_POE2_LEAGUE, realm: "poe2", text: DEFAULT_POE2_LEAGUE }];
}

function cloneLeagues(leagues: Trade2LeagueEntry[]): Trade2LeagueEntry[] {
  return leagues.map((l) => ({ ...l }));
}

function parsePoe2ScoutLeagues(raw: unknown): Trade2LeagueEntry[] {
  if (!Array.isArray(raw)) return [];
  const entries: Array<{ id: string; isCurrent: boolean }> = [];
  const seen = new Set<string>();
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const obj = row as Record<string, unknown>;
    const value = typeof obj.Value === "string" ? obj.Value.trim() : typeof obj.value === "string" ? obj.value.trim() : "";
    if (!value) continue;
    const key = value.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ id: value, isCurrent: Boolean(obj.IsCurrent ?? obj.isCurrent) });
  }
  if (entries.length === 0) return [];
  const active = entries.filter((e) => e.isCurrent || /^(?:standard|hardcore)$/i.test(e.id));
  const picked = active.length > 0 ? active : entries;
  return picked.map((e) => ({ id: e.id, realm: "poe2", text: e.id }));
}

async function fetchPoe2ScoutLeaguesFallback(opts: Trade2SearchOptions): Promise<Trade2LeagueEntry[]> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") return [];
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("poe2scout leagues fallback timed out")), POE2SCOUT_FALLBACK_TIMEOUT_MS);
  timer.unref?.();
  const onCallerAbort = () => controller.abort(opts.signal?.reason);
  if (opts.signal) {
    if (opts.signal.aborted) {
      clearTimeout(timer);
      return [];
    }
    opts.signal.addEventListener("abort", onCallerAbort, { once: true });
  }
  try {
    const res = await fetchImpl(POE2SCOUT_LEAGUES_URL, {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": resolveUserAgent(opts.userAgent),
      },
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const json = await readResponseJsonWithCap<unknown>(res, undefined, "poe2scout /poe2/Leagues fallback");
    return parsePoe2ScoutLeagues(json);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    if (opts.signal) {
      opts.signal.removeEventListener("abort", onCallerAbort);
    }
  }
}

/**
 * Fetches PoE2 leagues from `GET /api/trade2/data/leagues` (cached 24h in memory and
 * in the `data/` disk cache namespace, with in-flight coalescing).
 * On upstream failures (including HTTP 403 Cloudflare/WAF edge blocks), falls back in order:
 * 1. Stale 7-day disk cache (when caching is enabled)
 * 2. Honest `poe2scout` `/poe2/Leagues` read (only on HTTP 403 when caching is enabled)
 * 3. `[DEFAULT_POE2_LEAGUE]`
 * Fallback results are negative-cached in memory for 60s so callers do not hammer a blocked upstream.
 */
export async function fetchTrade2Leagues(opts: Trade2SearchOptions = {}): Promise<Trade2LeagueEntry[]> {
  const nowImpl = opts.nowImpl ?? Date.now;
  const now = nowImpl();
  const skipCache = Boolean(opts.bypassCache || opts.noCache);

  if (!skipCache) {
    if (cachedLeagues && cachedLeagues.expiresAtMs > now) {
      return cloneLeagues(cachedLeagues.leagues);
    }
    const diskHit = readTrade2DiskCache<Trade2LeagueEntry[]>(
      TRADE2_LEAGUES_DISK_NAMESPACE,
      TRADE2_LEAGUES_DISK_KEY,
      { cacheDir: opts.cacheDir, nowImpl, noCache: opts.noCache },
    );
    if (Array.isArray(diskHit) && diskHit.length > 0) {
      cachedLeagues = { expiresAtMs: now + TRADE2_LEAGUES_TTL_MS, leagues: diskHit };
      return cloneLeagues(diskHit);
    }
    if (negativeFallbackLeagues && negativeFallbackLeagues.expiresAtMs > now) {
      return cloneLeagues(negativeFallbackLeagues.leagues);
    }
    if (inFlightLeagues) {
      const shared = await inFlightLeagues;
      return cloneLeagues(shared);
    }
  }

  const readStaleOrFallback = async (allowScoutFallback: boolean): Promise<Trade2LeagueEntry[]> => {
    let resolved: Trade2LeagueEntry[] | null = null;
    if (!opts.noCache) {
      const stale = readTrade2DiskCache<Trade2LeagueEntry[]>(
        TRADE2_LEAGUES_STALE_DISK_NAMESPACE,
        TRADE2_LEAGUES_DISK_KEY,
        { cacheDir: opts.cacheDir, nowImpl, noCache: false },
      );
      if (Array.isArray(stale) && stale.length > 0) {
        resolved = cloneLeagues(stale);
      } else if (allowScoutFallback) {
        const scoutLeagues = await fetchPoe2ScoutLeaguesFallback(opts);
        if (scoutLeagues.length > 0) {
          resolved = scoutLeagues;
        }
      }
    }
    const result = resolved ?? defaultLeagueFallback();
    if (!opts.noCache && !opts.bypassCache) {
      negativeFallbackLeagues = {
        expiresAtMs: nowImpl() + TRADE2_LEAGUES_NEGATIVE_TTL_MS,
        leagues: cloneLeagues(result),
      };
    }
    return result;
  };

  const run = async (): Promise<Trade2LeagueEntry[]> => {
    try {
      const res = await fetchTrade2WithRateLimit(
        `${TRADE2_API_BASE}/data/leagues`,
        {
          method: "GET",
          headers: {
            accept: "application/json",
            "user-agent": resolveUserAgent(opts.userAgent),
          },
        },
        "trade-data-leagues",
        `${TRADE2_API_BASE}/data/leagues`,
        {
          fetchImpl: opts.fetchImpl ?? globalThis.fetch,
          sleepImpl: opts.sleepImpl ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
          nowImpl,
          maxRetries: opts.maxRetries ?? 1,
          maxWaitMs: opts.maxWaitMs ?? 7_000,
          cacheDir: opts.cacheDir,
          rateLimitStateFile: opts.rateLimitStateFile,
          jitterMs: opts.jitterMs,
          priority: opts.priority,
          signal: opts.signal,
          ipcSocketPath: opts.ipcSocketPath,
        },
      );
      if (!res.ok) return readStaleOrFallback(res.status === 403);

      const json = await readResponseJsonWithCap<{ result?: unknown }>(res, undefined, "Trade2 /data/leagues");
      const rawList = Array.isArray(json?.result) ? json.result : [];
      const leagues: Trade2LeagueEntry[] = [];
      for (const entry of rawList) {
        if (!entry || typeof entry !== "object") continue;
        const obj = entry as Record<string, unknown>;
        if (typeof obj.id !== "string" || !obj.id.trim()) continue;
        leagues.push({
          id: obj.id.trim(),
          ...(typeof obj.realm === "string" ? { realm: obj.realm } : {}),
          ...(typeof obj.text === "string" ? { text: obj.text } : {}),
        });
      }

      if (leagues.length === 0) return readStaleOrFallback(false);
      const poe2Only = leagues.filter((l) => !l.realm || l.realm.toLowerCase() === "poe2");
      const finalLeagues = poe2Only.length > 0 ? poe2Only : leagues;

      if (!opts.noCache) {
        const writeNow = nowImpl();
        cachedLeagues = { expiresAtMs: writeNow + TRADE2_LEAGUES_TTL_MS, leagues: finalLeagues };
        negativeFallbackLeagues = null;
        writeTrade2DiskCache(
          TRADE2_LEAGUES_DISK_NAMESPACE,
          TRADE2_LEAGUES_DISK_KEY,
          finalLeagues,
          opts.cacheTtlMs ?? TRADE2_LEAGUES_TTL_MS,
          { cacheDir: opts.cacheDir, nowImpl, noCache: opts.noCache },
        );
        writeTrade2DiskCache(
          TRADE2_LEAGUES_STALE_DISK_NAMESPACE,
          TRADE2_LEAGUES_DISK_KEY,
          finalLeagues,
          TRADE2_LEAGUES_STALE_TTL_MS,
          { cacheDir: opts.cacheDir, nowImpl, noCache: opts.noCache },
        );
      }
      return cloneLeagues(finalLeagues);
    } catch (err) {
      const is403 =
        err instanceof Trade2RequestError && (err.code === "cloudflare_blocked" || err.status === 403);
      return readStaleOrFallback(is403);
    }
  };

  if (skipCache) return run();

  const promise = run().finally(() => {
    if (inFlightLeagues === promise) inFlightLeagues = null;
  });
  inFlightLeagues = promise;
  const result = await promise;
  return cloneLeagues(result);
}
