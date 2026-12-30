import { lruGet, lruSet, readResponseJsonWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";
import { DEFAULT_EX_PER_DIV, type ResolvedExPerDiv } from "../economy/divineRate.js";
import {
  readTrade2DiskCacheWithMeta,
  TRADE2_EXCHANGE_DISK_TTL_MS,
  writeTrade2DiskCache,
} from "./diskCache.js";
import type { FreshnessSource } from "./freshness.js";
import { fetchTrade2WithRateLimit, TRADE2_API_BASE, type Trade2SearchOptions } from "./search.js";

/** Live Currency Exchange rates for one league, all expressed as "units per 1 divine" or "chaos per 1 exalted". */
export interface ExchangeRates {
  chaosPerDivine: number | null;
  chaosPerExalted: number | null;
  exaltedPerDivine: number | null;
  source: "trade2_exchange" | "partial" | "unavailable";
  fetchedAt: string;
  /** True when served from memory, disk, or stale fallback cache. */
  cached?: boolean;
  /** Storage/origin tier that supplied these rates. */
  cacheSource?: FreshnessSource;
  /** Whole seconds elapsed since `fetchedAt` at read time. */
  ageSec?: number;
}

const RATE_TTL_MS = 5 * 60_000;
const PARTIAL_RATE_TTL_MS = 15_000;
/** Extended TTL for stale exchange-rate fallback during upstream outages/429s (24 hours). */
export const TRADE2_EXCHANGE_STALE_DISK_TTL_MS = 24 * 60 * 60 * 1000;
const TRADE2_EXCHANGE_STALE_DISK_NAMESPACE = "exchange-stale";
const MAX_RATE_CACHE_ENTRIES = 50;
const rateCache = new Map<string, { expiresAt: number; savedAt: number; rates: ExchangeRates }>();
const inFlightPairs = new Map<string, Promise<number | null>>();
const inFlightExchangeRates = new Map<string, Promise<ExchangeRates>>();

function withRateFreshness(
  rates: ExchangeRates,
  savedAt: number,
  now: number,
  cacheSource: FreshnessSource,
): ExchangeRates {
  const clampedSavedAt = Number.isFinite(savedAt) ? Math.min(savedAt, now) : now;
  const ageSec = Math.max(0, Math.floor((now - clampedSavedAt) / 1000));
  const cached = cacheSource === "memory_cache" || cacheSource === "disk_cache" || cacheSource === "stale_cache";
  return {
    chaosPerDivine: rates.chaosPerDivine,
    chaosPerExalted: rates.chaosPerExalted,
    exaltedPerDivine: rates.exaltedPerDivine,
    source: rates.source,
    fetchedAt: new Date(clampedSavedAt).toISOString(),
    cached,
    cacheSource,
    ageSec,
  };
}

export function clearExchangeRateCache(): void {
  rateCache.clear();
  inFlightPairs.clear();
  inFlightExchangeRates.clear();
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

/** Median `have` per 1 `want` across the first offers of a Trade2 exchange response. */
export function exchangeRateFromResponse(json: unknown, have: string, want: string): number | null {
  const result = (json as { result?: Record<string, unknown> } | null)?.result;
  if (!result || typeof result !== "object") return null;
  const ratios: number[] = [];
  for (const entry of Object.values(result).slice(0, 10)) {
    const offers = (
      entry as {
        listing?: {
          offers?: Array<{
            exchange?: { currency?: string; amount?: number };
            item?: { currency?: string; amount?: number };
          }>;
        };
      }
    )?.listing?.offers;
    for (const o of offers ?? []) {
      if (o.exchange?.currency === have && o.item?.currency === want && o.exchange.amount! > 0 && o.item.amount! > 0) {
        ratios.push(o.exchange.amount! / o.item.amount!);
      }
    }
  }
  return median(ratios);
}

async function fetchPair(
  league: string,
  have: string,
  want: string,
  opts: Trade2SearchOptions,
): Promise<number | null> {
  const coalesceKey = `${league.trim().toLowerCase()}:${have}:${want}`;
  const skipCoalesce = Boolean(opts.bypassCache || opts.noCache || opts.signal);
  if (!skipCoalesce) {
    const existing = inFlightPairs.get(coalesceKey);
    if (existing) return existing;
  }

  const run = async (): Promise<number | null> => {
    const fetchImpl = opts.fetchImpl ?? fetch;
    const url = `${TRADE2_API_BASE}/exchange/poe2/${encodeURIComponent(league)}`;
    const res = await fetchTrade2WithRateLimit(
      url,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "user-agent": resolveUserAgent(opts.userAgent),
        },
        body: JSON.stringify({
          query: { status: { option: "online" }, have: [have], want: [want] },
          sort: { have: "asc" },
          engine: "new",
        }),
      },
      "trade-exchange",
      `https://www.pathofexile.com/trade2/exchange/poe2/${encodeURIComponent(league)}`,
      {
        fetchImpl,
        sleepImpl: opts.sleepImpl ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
        nowImpl: opts.nowImpl ?? Date.now,
        maxRetries: opts.maxRetries ?? 1,
        maxWaitMs: opts.maxWaitMs ?? 10_000,
        cacheDir: opts.cacheDir,
        rateLimitStateFile: opts.rateLimitStateFile,
        jitterMs: opts.jitterMs,
        priority: opts.priority,
        signal: opts.signal,
        ipcSocketPath: opts.ipcSocketPath,
      },
    );
    if (!res.ok) return null;
    const json = await readResponseJsonWithCap<unknown>(res, undefined, "Trade2 /exchange");
    return exchangeRateFromResponse(json, have, want);
  };

  if (skipCoalesce) return run();

  const promise = run().finally(() => {
    if (inFlightPairs.get(coalesceKey) === promise) {
      inFlightPairs.delete(coalesceKey);
    }
  });
  inFlightPairs.set(coalesceKey, promise);
  return promise;
}

export interface DirectExPerDivineResult {
  value: number | null;
  savedAt: number | null;
  source: FreshnessSource;
}

/**
 * Fetches direct `exalted` per `divine` ratio from the Trade2 Currency Exchange
 * along with cache origin and fetch timestamp metadata.
 * Never throws.
 */
export async function fetchDirectExPerDivineWithMeta(
  league: string,
  opts: Trade2SearchOptions = {},
): Promise<DirectExPerDivineResult> {
  const nowImpl = opts.nowImpl ?? Date.now;
  const now = nowImpl();
  const diskKey = `${league.trim().toLowerCase()}:exalted:divine`;
  const skipCacheRead = Boolean(opts.bypassCache || opts.noCache);
  const skipCacheWrite = Boolean(opts.noCache);

  if (!skipCacheRead) {
    const diskHit = readTrade2DiskCacheWithMeta<number>("exchange", diskKey, {
      cacheDir: opts.cacheDir,
      nowImpl,
      noCache: opts.noCache,
    });
    if (diskHit && typeof diskHit.value === "number" && Number.isFinite(diskHit.value) && diskHit.value > 0) {
      return { value: diskHit.value, savedAt: diskHit.savedAt, source: "disk_cache" };
    }
  }

  try {
    const value = await fetchPair(league, "exalted", "divine", {
      ...opts,
      cacheDir: opts.cacheDir,
      rateLimitStateFile: opts.rateLimitStateFile,
      jitterMs: opts.jitterMs,
      priority: opts.priority,
      signal: opts.signal,
      ipcSocketPath: opts.ipcSocketPath,
      maxWaitMs: opts.maxWaitMs,
    });
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      if (!skipCacheWrite) {
        const diskTtlMs = opts.cacheTtlMs ?? TRADE2_EXCHANGE_DISK_TTL_MS;
        if (diskTtlMs > 0) {
          writeTrade2DiskCache("exchange", diskKey, value, diskTtlMs, {
            cacheDir: opts.cacheDir,
            nowImpl,
            noCache: opts.noCache,
          });
        }
        writeTrade2DiskCache(TRADE2_EXCHANGE_STALE_DISK_NAMESPACE, diskKey, value, TRADE2_EXCHANGE_STALE_DISK_TTL_MS, {
          cacheDir: opts.cacheDir,
          nowImpl,
          noCache: opts.noCache,
        });
      }
      return { value, savedAt: now, source: "live" };
    }
  } catch {
    // rate limit / network: fall back to stale below
  }

  if (!opts.noCache) {
    const stale = readTrade2DiskCacheWithMeta<number>(TRADE2_EXCHANGE_STALE_DISK_NAMESPACE, diskKey, {
      cacheDir: opts.cacheDir,
      nowImpl: () => now,
      noCache: false,
    });
    if (stale && typeof stale.value === "number" && Number.isFinite(stale.value) && stale.value > 0) {
      return { value: stale.value, savedAt: stale.savedAt, source: "stale_cache" };
    }
  }
  return { value: null, savedAt: null, source: "fallback" };
}

/**
 * Fetches direct `exalted` per `divine` ratio from the Trade2 Currency Exchange.
 * Forwards all options and coalesces concurrent callers via `inFlightPairs`.
 * Returns `null` on upstream error or rate-limit failure; never throws.
 */
export async function fetchDirectExPerDivine(
  league: string,
  opts: Trade2SearchOptions = {},
): Promise<number | null> {
  return (await fetchDirectExPerDivineWithMeta(league, opts)).value;
}

/** Fetches chaos/exalted/divine rates from the Trade2 Currency Exchange; never throws (returns "unavailable"). */
export async function fetchExchangeRates(league: string, opts: Trade2SearchOptions = {}): Promise<ExchangeRates> {
  const nowImpl = opts.nowImpl ?? Date.now;
  const now = nowImpl();
  const diskKey = league.trim().toLowerCase();
  const skipCacheRead = Boolean(opts.bypassCache || opts.noCache);
  const skipCacheWrite = Boolean(opts.noCache);

  if (!skipCacheRead) {
    const hit = lruGet(rateCache, diskKey);
    if (hit && hit.expiresAt > now) {
      return withRateFreshness(hit.rates, hit.savedAt, now, "memory_cache");
    }
    if (hit) rateCache.delete(diskKey);

    const diskHit = readTrade2DiskCacheWithMeta<ExchangeRates>("exchange", diskKey, {
      cacheDir: opts.cacheDir,
      nowImpl,
      noCache: opts.noCache,
    });
    if (diskHit) {
      const savedAt = Number.isFinite(diskHit.savedAt) ? diskHit.savedAt : now;
      const memTtlMs = diskHit.value.source === "partial" ? PARTIAL_RATE_TTL_MS : RATE_TTL_MS;
      lruSet(
        rateCache,
        diskKey,
        { expiresAt: now + memTtlMs, savedAt, rates: diskHit.value },
        MAX_RATE_CACHE_ENTRIES,
      );
      return withRateFreshness(diskHit.value, savedAt, now, "disk_cache");
    }

    if (!opts.signal) {
      const existing = inFlightExchangeRates.get(diskKey);
      if (existing) return existing;
    }
  }

  const run = async (): Promise<ExchangeRates> => {
    let chaosPerDivine: number | null = null;
    let chaosPerExalted: number | null = null;
    try {
      chaosPerDivine = await fetchPair(league, "chaos", "divine", opts);
      chaosPerExalted = await fetchPair(league, "chaos", "exalted", opts);
    } catch {
      // rate limit / network: fall through with whatever we have
    }
    let rates: ExchangeRates = {
      chaosPerDivine,
      chaosPerExalted,
      exaltedPerDivine: chaosPerDivine && chaosPerExalted ? chaosPerDivine / chaosPerExalted : null,
      source:
        chaosPerDivine && chaosPerExalted
          ? "trade2_exchange"
          : chaosPerDivine || chaosPerExalted
            ? "partial"
            : "unavailable",
      fetchedAt: new Date(now).toISOString(),
    };
    let effectiveSavedAt = now;
    let effectiveCacheSource: FreshnessSource = rates.source === "unavailable" ? "fallback" : "live";
    if ((rates.source === "unavailable" || rates.source === "partial") && !opts.noCache) {
      const staleHit = readTrade2DiskCacheWithMeta<ExchangeRates>(TRADE2_EXCHANGE_STALE_DISK_NAMESPACE, diskKey, {
        cacheDir: opts.cacheDir,
        nowImpl,
        noCache: false,
      });
      const stale = staleHit?.value ?? null;
      if (rates.source === "unavailable" && stale && stale.source !== "unavailable") {
        return withRateFreshness(stale, staleHit!.savedAt, now, "stale_cache");
      }
      if (rates.source === "partial" && stale && stale.source === "trade2_exchange") {
        const mergedChaosPerDivine = rates.chaosPerDivine ?? stale.chaosPerDivine;
        const mergedChaosPerExalted = rates.chaosPerExalted ?? stale.chaosPerExalted;
        if (mergedChaosPerDivine && mergedChaosPerExalted) {
          effectiveSavedAt = Math.min(now, staleHit!.savedAt);
          effectiveCacheSource = "stale_cache";
          rates = {
            chaosPerDivine: mergedChaosPerDivine,
            chaosPerExalted: mergedChaosPerExalted,
            exaltedPerDivine: mergedChaosPerDivine / mergedChaosPerExalted,
            source: "partial",
            fetchedAt: new Date(effectiveSavedAt).toISOString(),
          };
        } else {
          return withRateFreshness(stale, staleHit!.savedAt, now, "stale_cache");
        }
      }
    }
    if (!skipCacheWrite && rates.source !== "unavailable") {
      const isPartial = rates.source === "partial";
      const memTtlMs = isPartial ? PARTIAL_RATE_TTL_MS : RATE_TTL_MS;
      lruSet(
        rateCache,
        diskKey,
        { expiresAt: now + memTtlMs, savedAt: effectiveSavedAt, rates },
        MAX_RATE_CACHE_ENTRIES,
      );
      const baseDiskTtlMs = opts.cacheTtlMs ?? TRADE2_EXCHANGE_DISK_TTL_MS;
      const diskTtlMs = isPartial ? Math.min(baseDiskTtlMs, PARTIAL_RATE_TTL_MS) : baseDiskTtlMs;
      if (diskTtlMs > 0) {
        writeTrade2DiskCache("exchange", diskKey, rates, diskTtlMs, {
          cacheDir: opts.cacheDir,
          nowImpl,
          noCache: opts.noCache,
        });
      }
      if (rates.source === "trade2_exchange") {
        writeTrade2DiskCache(TRADE2_EXCHANGE_STALE_DISK_NAMESPACE, diskKey, rates, TRADE2_EXCHANGE_STALE_DISK_TTL_MS, {
          cacheDir: opts.cacheDir,
          nowImpl,
          noCache: opts.noCache,
        });
      } else {
        const existingStale = readTrade2DiskCacheWithMeta<ExchangeRates>(TRADE2_EXCHANGE_STALE_DISK_NAMESPACE, diskKey, {
          cacheDir: opts.cacheDir,
          nowImpl,
          noCache: false,
        });
        if (!existingStale || existingStale.value.source !== "trade2_exchange") {
          writeTrade2DiskCache(TRADE2_EXCHANGE_STALE_DISK_NAMESPACE, diskKey, rates, TRADE2_EXCHANGE_STALE_DISK_TTL_MS, {
            cacheDir: opts.cacheDir,
            nowImpl,
            noCache: opts.noCache,
          });
        }
      }
    }
    return withRateFreshness(rates, effectiveSavedAt, now, effectiveCacheSource);
  };

  if (skipCacheRead || opts.signal) return run();

  const promise = run().finally(() => {
    if (inFlightExchangeRates.get(diskKey) === promise) {
      inFlightExchangeRates.delete(diskKey);
    }
  });
  inFlightExchangeRates.set(diskKey, promise);
  return promise;
}

export const fetchTrade2ExchangeRates = fetchExchangeRates;

export interface LiveExPerDivResolution extends ResolvedExPerDiv {
  rates: ExchangeRates | null;
}

/**
 * Prefer the live Trade2 Currency Exchange Ex:Div rate; fall back to the shared
 * 266 constant when the exchange is unreachable or returns no usable rate.
 */
export async function resolveLiveExPerDiv(
  league: string,
  opts: Trade2SearchOptions = {},
): Promise<LiveExPerDivResolution> {
  let rates: ExchangeRates | null = null;
  try {
    rates = await fetchExchangeRates(league, opts);
  } catch {
    rates = null;
  }
  const live = rates?.exaltedPerDivine;
  if (typeof live === "number" && Number.isFinite(live) && live > 0) {
    return { exPerDiv: Math.round(live * 100) / 100, exPerDivSource: "live_exchange", rates };
  }
  return { exPerDiv: DEFAULT_EX_PER_DIV, exPerDivSource: "fallback", rates };
}
