import { readResponseJsonWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";
import { DEFAULT_POE2_LEAGUE } from "./url.js";
import { readTrade2DiskCache, writeTrade2DiskCache } from "./diskCache.js";
import { fetchTrade2WithRateLimit, TRADE2_API_BASE, type Trade2SearchOptions } from "./search.js";

/** Default TTL for cached `/api/trade2/data/leagues` responses (24 hours). */
export const TRADE2_LEAGUES_TTL_MS = 24 * 60 * 60 * 1000;
/** Extended TTL for stale `/api/trade2/data/leagues` fallback during upstream outages/429s (7 days). */
export const TRADE2_LEAGUES_STALE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TRADE2_LEAGUES_DISK_NAMESPACE = "data-leagues";
const TRADE2_LEAGUES_STALE_DISK_NAMESPACE = "data-leagues-stale";
const TRADE2_LEAGUES_DISK_KEY = "trade2-leagues-v1";

export interface Trade2LeagueEntry {
  id: string;
  realm?: string;
  text?: string;
}

let cachedLeagues: { expiresAtMs: number; leagues: Trade2LeagueEntry[] } | null = null;
let inFlightLeagues: Promise<Trade2LeagueEntry[]> | null = null;

/** Clears the in-memory `/api/trade2/data/leagues` cache. */
export function clearTrade2LeaguesCache(): void {
  cachedLeagues = null;
  inFlightLeagues = null;
}

function defaultLeagueFallback(): Trade2LeagueEntry[] {
  return [{ id: DEFAULT_POE2_LEAGUE, realm: "poe2", text: DEFAULT_POE2_LEAGUE }];
}

/**
 * Fetches PoE2 leagues from `GET /api/trade2/data/leagues` (cached 24h in memory and
 * in the `data/` disk cache namespace, with in-flight coalescing).
 * Falls back to `[DEFAULT_POE2_LEAGUE]` on any upstream or parse error.
 */
export async function fetchTrade2Leagues(opts: Trade2SearchOptions = {}): Promise<Trade2LeagueEntry[]> {
  const nowImpl = opts.nowImpl ?? Date.now;
  const now = nowImpl();
  const skipCache = Boolean(opts.bypassCache || opts.noCache);

  if (!skipCache) {
    if (cachedLeagues && cachedLeagues.expiresAtMs > now) {
      return cachedLeagues.leagues.map((l) => ({ ...l }));
    }
    const diskHit = readTrade2DiskCache<Trade2LeagueEntry[]>(
      TRADE2_LEAGUES_DISK_NAMESPACE,
      TRADE2_LEAGUES_DISK_KEY,
      { cacheDir: opts.cacheDir, nowImpl, noCache: opts.noCache },
    );
    if (Array.isArray(diskHit) && diskHit.length > 0) {
      cachedLeagues = { expiresAtMs: now + TRADE2_LEAGUES_TTL_MS, leagues: diskHit };
      return diskHit.map((l) => ({ ...l }));
    }
    if (inFlightLeagues) {
      const shared = await inFlightLeagues;
      return shared.map((l) => ({ ...l }));
    }
  }

  const readStaleOrDefault = (): Trade2LeagueEntry[] => {
    if (!opts.noCache) {
      const stale = readTrade2DiskCache<Trade2LeagueEntry[]>(
        TRADE2_LEAGUES_STALE_DISK_NAMESPACE,
        TRADE2_LEAGUES_DISK_KEY,
        { cacheDir: opts.cacheDir, nowImpl, noCache: false },
      );
      if (Array.isArray(stale) && stale.length > 0) {
        return stale.map((l) => ({ ...l }));
      }
    }
    return defaultLeagueFallback();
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
      if (!res.ok) return readStaleOrDefault();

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

      if (leagues.length === 0) return readStaleOrDefault();
      const poe2Only = leagues.filter((l) => !l.realm || l.realm.toLowerCase() === "poe2");
      const finalLeagues = poe2Only.length > 0 ? poe2Only : leagues;

      if (!opts.noCache) {
        const writeNow = nowImpl();
        cachedLeagues = { expiresAtMs: writeNow + TRADE2_LEAGUES_TTL_MS, leagues: finalLeagues };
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
      return finalLeagues.map((l) => ({ ...l }));
    } catch {
      return readStaleOrDefault();
    }
  };

  if (skipCache) return run();

  const promise = run().finally(() => {
    if (inFlightLeagues === promise) inFlightLeagues = null;
  });
  inFlightLeagues = promise;
  const result = await promise;
  return result.map((l) => ({ ...l }));
}
