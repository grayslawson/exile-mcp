import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { resolveDataPath } from "../paths.js";
import { isCloudflareBlock } from "../net/cloudflare.js";
import {
  lruGet,
  lruSet,
  readResponseJsonWithCap,
  readResponseTextWithCap,
} from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";
import {
  matchSocketBoundRune,
  matchSocketBoundRuneMod,
  POE2_RUNES_AND_CORES,
  SOCKET_BOUND_RUNES,
} from "../pob/runes.js";
import {
  getTrade2FetchCacheTtlMs,
  getTrade2SearchCacheTtlMs,
  readTrade2DiskCache,
  readTrade2DiskCacheWithMeta,
  resolveTrade2RateLimitStatePath,
  TRADE2_FETCH_DISK_TTL_MS,
  TRADE2_SEARCH_DISK_TTL_MS,
  writeTrade2DiskCache,
} from "./diskCache.js";
import {
  buildPriceFreshness,
  makeInputFreshness,
  pickOldestInputFreshness,
  refreshInputFreshness,
  type FreshnessSource,
  type InputFreshness,
  type PriceFreshness,
} from "./freshness.js";
import { loadEntitiesPack10 } from "../data/entities.js";
import { loadBasesPack10 } from "../data/gamedata.js";
import { loadBundledModPools } from "../data/pools.js";
import { reportIpcHeaders, requestIpcSlot } from "./ipcBroker.js";
import { buildDirectItemTradeUrl } from "./itemUrl.js";
import {
  acquireTrade2QueueTurn,
  getTrade2QueueStatus,
  resetTrade2QueueState,
  sleepWithAbortSignal,
  type Trade2Priority,
  type Trade2QueueStatus,
} from "./queue.js";
import {
  canonicalizePolicyKey,
  clearGatewayCircuit,
  countTierUsage,
  defaultMinSpacingMsForPolicy,
  effectiveTierCeiling,
  estimateWaitMs,
  getAllTrackedPolicies,
  getOrCreatePolicyCounter,
  getOrCreatePolicyState,
  getPolicyCounterSnapshot,
  getPolicyRateStateSnapshot,
  getTrade2CloudflareCircuit,
  getTrade2GatewayCircuit,
  getTrade2GatewayCircuitUntilMs,
  getTrade2RateLimitCooldownMs,
  MAX_RATE_LIMIT_WAIT_MS,
  nextPolicyRequestSeq,
  openCloudflareCircuit,
  parseRateLimitHeaders,
  parseRetryAfterMs,
  persistPolicyBlockedUntil,
  persistPolicyCircuit,
  POLICY_TRADE_EXCHANGE,
  POLICY_TRADE_FETCH,
  POLICY_TRADE_SEARCH,
  pruneHitRecords,
  recordGatewayExhaustedFailure,
  recordPolicyHit,
  registerPolicyMapping,
  releaseReservedPolicyHit,
  resetRateLimiterState,
  syncPolicyCircuitsFromDisk,
  syncPolicyStateFromDisk,
  trackRateLimitStatePath,
  tryReservePolicyHit,
  updateRateState,
  type RateLimitRuleKind,
  type Trade2QueueMeta,
  type TradeRateLimitPolicyStats,
  type TradeRateLimitTierStats,
} from "./rateLimiter.js";
import {
  getTrade2SessionCookie,
  invalidateTrade2SessionCache,
  isTrade2SessionMarkedInvalid,
  markTrade2SessionInvalid,
} from "./session.js";
import {
  buildTrade2SearchUrl,
  clearTrade2AllocateStatsRegistry,
  clearTrade2DynamicStatsRegistry,
  consolidateTrade2StatBuckets,
  estimateTrade2QueryComplexity,
  extractSkillLevelOptionQuery,
  hasTrade2DynamicStats,
  registerTrade2AllocateStats,
  registerTrade2DynamicStats,
  getTrade2StatCandidates,
  canonicalizeTrade2BaseType,
  resolveTrade2Sort,
  resolveTrade2StatId,
  type ResolvedTrade2Stat,
  type Trade2SearchParams,
  type Trade2SortOption,
  type Trade2StatCandidate,
} from "./url.js";

export const TRADE2_API_BASE = "https://www.pathofexile.com/api/trade2";
const TRADE2_WEB_BASE = "https://www.pathofexile.com/trade2/search/poe2";
const FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_CACHE_TTL_MS = 60_000;
export const TRADE2_STATS_TTL_MS = 24 * 60 * 60 * 1000;
/** Extended TTL for stale `/api/trade2/data/stats` fallback during upstream outages/429s (7 days). */
export const TRADE2_STATS_STALE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const TRADE2_STATS_DISK_NAMESPACE = "data-stats";
const TRADE2_STATS_STALE_DISK_NAMESPACE = "data-stats-stale";
const TRADE2_STATS_DISK_KEY = "trade2-stats-v1";

interface CachedTrade2StatsPayload {
  allocates: Array<{ notable: string; hash: string }>;
  dynamicStats: Array<{ id: string; text: string }>;
  /** Epoch ms when the fresh entry expires (preserves remaining TTL across restarts). */
  expiresAt?: number;
}
const MAX_CACHE_ENTRIES = 100;
const MAX_FETCH_ITEM_CACHE_ENTRIES = 500;
const MAX_FETCH_BATCH_SIZE = 10;
const DEFAULT_MAX_RETRIES = 2;
/** Default per-tool cap (ms) on blocking rate-limit sleeps; beyond this callers get a structured `rate_limited` error instead. */
export const DEFAULT_TOOL_MAX_WAIT_MS = 7_000;
/** After a `/data/stats` load failure, fail fast for this long instead of re-hitting the upstream on every search. */
export const TRADE2_STATS_NEGATIVE_TTL_MS = 60_000;
/** Longer disk TTL for the last successful result of an identical query, used as a stale fallback (`partial: true`). */
export const TRADE2_SEARCH_STALE_DISK_TTL_MS = 30 * 60_000;
const TRADE2_SEARCH_STALE_DISK_NAMESPACE = "search-stale";
/** Default soft timeout (ms) for the live search POST before falling back to a cached partial result. */
export const DEFAULT_SOFT_TIMEOUT_MS = 15_000;
const BASE_BACKOFF_MS = 2_000;
const DEFAULT_DIVINE_IN_EX = DEFAULT_EX_PER_DIV;
const ORIGINAL_DATE_NOW = Date.now;

export {
  getTrade2GatewayCircuitUntilMs,
  getTrade2QueueStatus,
  getTrade2RateLimitCooldownMs,
  getTrade2SessionCookie,
  invalidateTrade2SessionCache,
  isTrade2SessionMarkedInvalid,
  markTrade2SessionInvalid,
  parseRateLimitHeaders,
  POLICY_TRADE_EXCHANGE,
  POLICY_TRADE_FETCH,
  POLICY_TRADE_SEARCH,
};
export type {
  RateLimitRuleKind,
  Trade2Priority,
  Trade2QueueMeta,
  Trade2QueueStatus,
  TradeRateLimitPolicyStats,
  TradeRateLimitTierStats,
};

export type Trade2ErrorKind = "rate_limited" | "cloudflare_blocked" | "http_error";

export interface Trade2StructuredErrorInfo {
  error_code: Trade2ErrorKind;
  status: number;
  retry_after_sec?: number;
  policy?: string;
  fallback_url: string;
  direct_url?: string;
  queue?: Trade2QueueMeta;
}

export class Trade2RequestError extends Error {
  readonly code: Trade2ErrorKind;
  readonly status: number;
  readonly retryAfterSec?: number;
  readonly policy?: string;
  readonly fallbackUrl: string;
  readonly directUrl: string;
  readonly queue?: Trade2QueueMeta;
  readonly details: Trade2StructuredErrorInfo;

  constructor(
    message: string,
    info: {
      code: Trade2ErrorKind;
      status: number;
      retryAfterSec?: number;
      policy?: string;
      fallbackUrl: string;
      directUrl?: string;
      queue?: Trade2QueueMeta;
    },
  ) {
    super(message);
    this.name = "Trade2RequestError";
    this.code = info.code;
    this.status = info.status;
    this.retryAfterSec = info.retryAfterSec;
    this.policy = info.policy;
    this.fallbackUrl = info.fallbackUrl;
    this.directUrl = info.directUrl ?? info.fallbackUrl;
    this.queue = info.queue;
    this.details = {
      error_code: info.code,
      status: info.status,
      ...(info.retryAfterSec !== undefined ? { retry_after_sec: info.retryAfterSec } : {}),
      ...(info.policy ? { policy: info.policy } : {}),
      fallback_url: info.fallbackUrl,
      direct_url: this.directUrl,
      ...(info.queue ? { queue: info.queue } : {}),
    };
  }
}

export class Trade2StatsUnavailableError extends Error {
  readonly code = "stats_unavailable" as const;
  readonly unresolvedStats: string[];
  readonly statsFailure: string;
  readonly status?: number;
  readonly retryAfterSec?: number;
  readonly policy?: string;
  readonly fallbackUrl: string;
  readonly details: {
    error_code: "stats_unavailable";
    unresolved_stats: string[];
    stats_failure: string;
    status?: number;
    retry_after_sec?: number;
    policy?: string;
    fallback_url: string;
  };

  constructor(
    message: string,
    info: {
      unresolvedStats: string[];
      statsFailure: string;
      status?: number;
      retryAfterSec?: number;
      policy?: string;
      fallbackUrl: string;
    },
  ) {
    super(message);
    this.name = "Trade2StatsUnavailableError";
    this.unresolvedStats = [...info.unresolvedStats];
    this.statsFailure = info.statsFailure;
    this.status = info.status;
    this.retryAfterSec = info.retryAfterSec;
    this.policy = info.policy;
    this.fallbackUrl = info.fallbackUrl;
    this.details = {
      error_code: "stats_unavailable",
      unresolved_stats: [...info.unresolvedStats],
      stats_failure: info.statsFailure,
      ...(info.status !== undefined ? { status: info.status } : {}),
      ...(info.retryAfterSec !== undefined ? { retry_after_sec: info.retryAfterSec } : {}),
      ...(info.policy ? { policy: info.policy } : {}),
      fallback_url: info.fallbackUrl,
    };
  }
}

export class Trade2UnresolvedStatsError extends Error {
  readonly code = "unresolved_stats" as const;
  readonly unresolvedStats: string[];
  readonly candidates: Record<string, Trade2StatCandidate[]>;
  readonly fallbackUrl: string;
  readonly details: {
    error_code: "unresolved_stats";
    unresolved_stats: string[];
    candidates: Record<string, Trade2StatCandidate[]>;
    fallback_url: string;
  };

  constructor(
    message: string,
    info: {
      unresolvedStats: string[];
      candidates: Record<string, Trade2StatCandidate[]>;
      fallbackUrl: string;
    },
  ) {
    super(message);
    this.name = "Trade2UnresolvedStatsError";
    this.unresolvedStats = [...info.unresolvedStats];
    this.candidates = info.candidates;
    this.fallbackUrl = info.fallbackUrl;
    this.details = {
      error_code: "unresolved_stats",
      unresolved_stats: [...info.unresolvedStats],
      candidates: info.candidates,
      fallback_url: info.fallbackUrl,
    };
  }
}

export class Trade2SoftTimeoutError extends Error {
  readonly code = "soft_timeout" as const;
  readonly softTimeoutMs: number;
  readonly fallbackUrl: string;
  readonly details: {
    error_code: "soft_timeout";
    soft_timeout_ms: number;
    fallback_url: string;
  };

  constructor(message: string, info: { softTimeoutMs: number; fallbackUrl: string }) {
    super(message);
    this.name = "Trade2SoftTimeoutError";
    this.softTimeoutMs = info.softTimeoutMs;
    this.fallbackUrl = info.fallbackUrl;
    this.details = {
      error_code: "soft_timeout",
      soft_timeout_ms: info.softTimeoutMs,
      fallback_url: info.fallbackUrl,
    };
  }
}

export type Trade2ZeroResultStep = "stat_ranges_soft" | "stat_ranges" | "stat_set" | "base_type";

export interface Trade2ZeroResultRecovery {
  applied?: Trade2ZeroResultStep;
  attempts: Array<{ step: Trade2ZeroResultStep; total: number }>;
  relaxed_total?: number;
  relaxed_query?: Record<string, unknown>;
  relaxed_trade_url?: string;
  closest_base_types?: string[];
  browser_url: string;
  note: string;
}

export interface Trade2LiveSearchParams extends Trade2SearchParams {
  sort?: Trade2SortOption | string;
  limit?: number;
  /** Fetch listings spread evenly across the result list (whole price range under price sorts). */
  spread_sample?: boolean;
  /** Max ms to block on rate-limit cooldowns before returning a structured rate_limited error (default 7000, cap 25000). */
  max_wait_ms?: number;
  /** Drop stat filters that cannot be resolved instead of failing the search (default false). */
  drop_unresolved?: boolean;
  /** Soft timeout (ms) for the live search POST before falling back to a cached partial result. */
  soft_timeout_ms?: number;
  /** Set false to disable the zero-result relaxation ladder (default on). */
  zero_result_recovery?: boolean;
}

export interface Trade2SearchOptions {
  defaultLeague?: string;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  bypassCache?: boolean;
  /** Opt out of reading and writing search and fetch caches (memory + disk). */
  noCache?: boolean;
  cacheTtlMs?: number;
  /** Override per-ID `/fetch` item cache TTL (defaults to 10 min / EXILE_MCP_TRADE_FETCH_CACHE_TTL_MS). */
  fetchCacheTtlMs?: number;
  /** Override persistent Trade2 disk cache directory (also enables disk caching during VITEST). */
  cacheDir?: string;
  /** Override cross-process shared rate-limit state file path (for tests). */
  rateLimitStateFile?: string;
  /** Override proactive pacing jitter in ms (defaults to 50-150ms on real timers, 0 on mocked timers). */
  jitterMs?: number;
  maxRetries?: number;
  maxWaitMs?: number;
  /** Soft timeout (ms) for the live search POST; on timeout a stale cached result is returned with `partial: true` when available. */
  softTimeoutMs?: number;
  /** Zero-result recovery ladder toggle (default true). */
  zeroResultRecovery?: boolean;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
  divineInExalted?: number;
  /** Override bundled `data/` directory (tests). */
  dataPath?: string;
  /** Priority lane in the Trade2 queue scheduler (default `"P0"`). */
  priority?: Trade2Priority;
  /** Optional cancellation signal forwarded to queued tickets, sleeps, and `fetch`. */
  signal?: AbortSignal;
  /** Override IPC broker socket/pipe path (enables IPC during VITEST for explicit tests). */
  ipcSocketPath?: string;
}

export interface Trade2ItemPrice {
  amount: number;
  currency: string;
  type: string | null;
  formatted: string;
}

export interface Trade2SearchItem {
  id: string;
  price: Trade2ItemPrice | null;
  name: string;
  baseType: string;
  rarity?: "normal" | "magic" | "rare" | "unique";
  ilvl: number | null;
  levelReq: number | null;
  dps: number | null;
  pdps: number | null;
  edps: number | null;
  aps?: number | null;
  cold_dps?: number;
  lightning_dps?: number;
  fire_dps?: number;
  chaos_dps?: number;
  q20_pdps?: number;
  q20_dps?: number;
  clean_q20_pdps?: number;
  clean_q20_dps?: number;
  es: number | null;
  evasion: number | null;
  armour: number | null;
  ward?: number | null;
  spirit?: number | null;
  sockets: number;
  freeSockets?: number;
  lockedSockets?: number;
  lockedRuneNames?: string[];
  /** Subset of `lockedRuneNames` that grant 0% direct Physical Damage (e.g. Astrid's Creativity, Serle's Triumph). */
  nonDamageLockedRunes?: string[];
  /** Maximum number of Iron Runes this weapon can actually hold (`freeSockets`, excluding locked sockets). */
  maxIronRuneSockets?: number;
  /** Q20 pDPS ceiling if every remaining free socket (NOT locked sockets) holds a 20% Perfect Iron Rune. */
  max_iron_rune_q20_pdps?: number;
  /** Explicit warning when a weapon has socket-bound non-damage rune(s) occupying sockets. */
  lockedRuneWarning?: string;
  quality: number;
  corrupted: boolean;
  sanctified?: boolean;
  desecrated?: boolean;
  mirrored?: boolean;
  enchantMods?: string[];
  implicits: string[];
  fracturedMods: string[];
  explicitMods: string[];
  craftedMods?: string[];
  desecratedMods: string[];
  runeMods?: string[];
  socketedRunes?: string[];
  /** Granted skills / skill gems filtered out of `socketedItems` (omitted when empty). */
  grantedSkills?: string[];
  indexed: string | null;
  account: string | null;
  /** Secondary single-listing Trade2 ?q= URL (seller/base/key stats). Goes empty (0 results) once sold; prefer `trade_url`. */
  direct_url?: string;
  /** Warning attached when `direct_url` is fragile (e.g. non-ASCII seller account name). */
  direct_url_warning?: string;
  weighted_score?: number;
  score_per_exalted?: number | null;
}

export interface Trade2SearchProvenance {
  engine: "exile-mcp";
  source: "pathofexile.com/api/trade2";
  league: string;
  cached: boolean;
  fetchedAt: string;
  /** Structured input freshness metadata (listing payload age & cache tier). */
  freshness?: PriceFreshness;
}

export interface Trade2SearchResult {
  total: number;
  /** Primary search-level Trade2 link containing fallback listings (use this before per-item `direct_url`). */
  trade_url: string;
  /** Explicit alias of `trade_url` reminding callers to prefer the search-level link over single-listing `direct_url`. */
  primary_url?: string;
  live_url: string | null;
  full_weighted_trade_url?: string;
  league: string;
  sort: Trade2SortOption;
  items: Trade2SearchItem[];
  resolved_stats: ResolvedTrade2Stat[];
  unresolved_stats: string[];
  warnings: string[];
  /** Concise phone-friendly freshness note populated whenever listing data came from cache (e.g. `"listing fetched 2 min ago"`). */
  freshness_note?: string;
  provenance: Trade2SearchProvenance;
  /** True when the live refresh failed or timed out and a stale cached result was returned. */
  partial?: boolean;
  /** Zero-result recovery ladder outcome (relaxed query / count, or closest bases + browser URL). */
  recovery?: Trade2ZeroResultRecovery;
  /** Convenience copies of the winning relaxed query and result count. */
  relaxed_query?: Record<string, unknown>;
  relaxed_total?: number;
}

export interface TradeRateLimitStats {
  requestsSent: number;
  cacheHits: number;
  cacheMisses: number;
  deduped: number;
  dedupHits: number;
  staleHits: number;
  queueWaitMsTotal: number;
  proactiveWaitMs: number;
  retries429: number;
  cloudflareBlocks: number;
  policies: Record<string, TradeRateLimitPolicyStats>;
  queue?: Trade2QueueStatus;
}

const searchCache = new Map<string, { expiresAt: number; savedAt: number; result: Trade2SearchResult }>();
const searchStaleCache = new Map<string, { expiresAt: number; savedAt: number; result: Trade2SearchResult }>();
const inFlightSearches = new Map<string, Promise<Trade2SearchResult>>();
const fetchItemCache = new Map<string, { expiresAt: number; savedAt: number; item: Trade2SearchItem }>();
const inFlightFetchItems = new Map<string, Promise<Trade2SearchItem | null>>();
let inFlightStatsLoad: Promise<void> | null = null;
let trade2StatsCacheExpiresAt = 0;
let trade2StatsNegativeUntilMs = 0;
let trade2StatsNegativeReason = "";

/** Clamp a caller-supplied `max_wait_ms` to [0, 25000]; returns undefined for invalid input. */
export function clampTrade2MaxWaitMs(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.min(MAX_RATE_LIMIT_WAIT_MS, Math.max(0, Math.trunc(n)));
}

/** Clamp a caller-supplied `soft_timeout_ms` to [250, 60000]; returns undefined for invalid input. */
export function clampTrade2SoftTimeoutMs(value: unknown): number | undefined {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() !== "" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return undefined;
  return Math.min(60_000, Math.max(250, Math.trunc(n)));
}

let statsRequestsSent = 0;
let statsCacheHits = 0;
let statsCacheMisses = 0;
let statsDeduped = 0;
let statsStaleHits = 0;
let statsQueueWaitMsTotal = 0;
let statsProactiveWaitMs = 0;
let statsRetries429 = 0;
let statsCloudflareBlocks = 0;

export function clearTrade2SearchCache(): void {
  searchCache.clear();
  searchStaleCache.clear();
  inFlightSearches.clear();
  fetchItemCache.clear();
  inFlightFetchItems.clear();
}

export function clearTrade2StatsCache(): void {
  trade2StatsCacheExpiresAt = 0;
  trade2StatsNegativeUntilMs = 0;
  trade2StatsNegativeReason = "";
  inFlightStatsLoad = null;
  clearTrade2DynamicStatsRegistry();
  clearTrade2AllocateStatsRegistry();
}

export function resetTrade2RateLimitState(): void {
  resetRateLimiterState();
  resetTrade2QueueState();
  statsRequestsSent = 0;
  statsCacheHits = 0;
  statsCacheMisses = 0;
  statsDeduped = 0;
  statsStaleHits = 0;
  statsQueueWaitMsTotal = 0;
  statsProactiveWaitMs = 0;
  statsRetries429 = 0;
  statsCloudflareBlocks = 0;
}

export const resetTradeRateLimitState = resetTrade2RateLimitState;

/** Returns observability counters, per-policy rate-limit tier states, and queue status. */
export function getTradeRateLimitStats(nowMs = Date.now()): TradeRateLimitStats {
  const policies: Record<string, TradeRateLimitPolicyStats> = {};
  for (const policy of getAllTrackedPolicies()) {
    const state = getPolicyRateStateSnapshot(policy);
    const counter = getPolicyCounterSnapshot(policy);
    const est = estimateWaitMs(policy, nowMs);
    const blockedUntilMs = state?.blockedUntilMs ?? 0;
    const cf = getTrade2CloudflareCircuit(policy, nowMs);
    const gw = getTrade2GatewayCircuit(policy, nowMs);
    const circuitUntilMs = cf?.openUntilMs ?? gw?.openUntilMs ?? (blockedUntilMs > nowMs ? blockedUntilMs : 0);
    const tiers: TradeRateLimitTierStats[] = (state?.tiers ?? []).map((tier) => {
      const used = state ? countTierUsage(state, tier, nowMs) : 0;
      const ceiling = effectiveTierCeiling(tier);
      const activePenaltySec =
        tier.activePenaltySec > 0 && tier.observedAtMs + tier.activePenaltySec * 1000 > nowMs
          ? Math.ceil((tier.observedAtMs + tier.activePenaltySec * 1000 - nowMs) / 1000)
          : 0;
      return {
        rule: tier.rule,
        maxHits: tier.maxHits,
        periodSec: tier.periodSec,
        penaltySec: tier.penaltySec,
        used,
        remaining: Math.max(0, ceiling - used),
        activePenaltySec,
      };
    });
    policies[policy] = {
      policy,
      blockedUntilMs,
      cooldownMs: est.waitMs,
      circuit: est.circuit,
      circuitUntilMs,
      hasObservedHeaders: Boolean(state?.hasObservedHeaders),
      requestsSent: counter?.requestsSent ?? 0,
      proactiveWaitMs: counter?.proactiveWaitMs ?? 0,
      retries429: counter?.retries429 ?? 0,
      cloudflareBlocks: counter?.cloudflareBlocks ?? 0,
      tiers,
    };
  }
  return {
    requestsSent: statsRequestsSent,
    cacheHits: statsCacheHits,
    cacheMisses: statsCacheMisses,
    deduped: statsDeduped,
    dedupHits: statsDeduped,
    staleHits: statsStaleHits,
    queueWaitMsTotal: statsQueueWaitMsTotal,
    proactiveWaitMs: statsProactiveWaitMs,
    retries429: statsRetries429,
    cloudflareBlocks: statsCloudflareBlocks,
    policies,
    queue: getTrade2QueueStatus(undefined, nowMs),
  };
}

export const getTrade2RateLimitStats = getTradeRateLimitStats;

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientGatewayStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504 || status === 522;
}

function detectCloudflareBlock(res: Response, bodyText: string): boolean {
  return isCloudflareBlock(res, bodyText);
}

function createAbortErr(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const err = new Error(typeof reason === "string" && reason ? reason : "Trade2 request aborted");
  err.name = "AbortError";
  return err;
}

function isAbortLikeError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  if (err instanceof Error && (err.name === "AbortError" || /aborted/i.test(err.name))) return true;
  return false;
}

function sleepCancelable(
  ms: number,
  sleepImpl: (ms: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (sleepImpl !== defaultSleep) {
    return sleepWithAbortSignal(ms, sleepImpl, signal);
  }
  if (signal?.aborted) {
    return Promise.reject(createAbortErr(signal));
  }
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    timer.unref?.();
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortErr(signal));
    };
    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

function combineAbortSignals(a: AbortSignal | null | undefined, b: AbortSignal | null | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const sources: AbortSignal[] = [];
  if (a) sources.push(a);
  if (b && b !== a) sources.push(b);

  const handlers: Array<{ s: AbortSignal; h: () => void }> = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
    for (const { s, h } of handlers) {
      s.removeEventListener("abort", h);
    }
    handlers.length = 0;
  };

  for (const s of sources) {
    if (s.aborted) {
      controller.abort(s.reason);
      cleanup();
      return { signal: controller.signal, cleanup };
    }
    const h = () => {
      controller.abort(s.reason);
      cleanup();
    };
    s.addEventListener("abort", h, { once: true });
    handlers.push({ s, h });
  }

  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timer = setTimeout(() => {
      const err = new Error(`Trade2 request timed out after ${timeoutMs}ms`);
      err.name = "TimeoutError";
      controller.abort(err);
      cleanup();
    }, timeoutMs);
    timer.unref?.();
  }

  return { signal: controller.signal, cleanup };
}

function checkPolicyCircuitsOrThrow(
  canonicalPolicy: string,
  fallbackUrl: string,
  nowMs: number,
  queueMeta?: Trade2QueueMeta,
): void {
  const cf = getTrade2CloudflareCircuit(canonicalPolicy, nowMs);
  if (cf) {
    const retryAfterSec = Math.max(1, Math.ceil((cf.openUntilMs - nowMs) / 1000));
    throw new Trade2RequestError(
      `PoE2 Trade2 cloudflare_blocked (circuit open after HTTP ${cf.status}; retry after ~${retryAfterSec}s). Automated bypass is not supported; open search directly in browser: ${fallbackUrl}`,
      {
        code: "cloudflare_blocked",
        status: cf.status,
        retryAfterSec,
        policy: canonicalPolicy,
        fallbackUrl,
        directUrl: fallbackUrl,
        queue: queueMeta ? { ...queueMeta, etaMs: cf.openUntilMs - nowMs, circuit: "cloudflare" } : undefined,
      },
    );
  }
  const gw = getTrade2GatewayCircuit(canonicalPolicy, nowMs);
  if (gw) {
    const retryAfterSec = Math.max(1, Math.ceil((gw.openUntilMs - nowMs) / 1000));
    throw new Trade2RequestError(
      `PoE2 Trade2 gateway circuit open after repeated HTTP ${gw.status} upstream errors (retry after ~${retryAfterSec}s). Open search directly in browser: ${fallbackUrl}`,
      {
        code: "http_error",
        status: gw.status,
        retryAfterSec,
        policy: canonicalPolicy,
        fallbackUrl,
        directUrl: fallbackUrl,
        queue: queueMeta ? { ...queueMeta, etaMs: gw.openUntilMs - nowMs, circuit: "gateway" } : undefined,
      },
    );
  }
}

export async function fetchTrade2WithRateLimit(
  url: string,
  init: RequestInit,
  policyKey: string,
  fallbackUrl: string,
  opts: {
    fetchImpl: typeof fetch;
    sleepImpl: (ms: number) => Promise<void>;
    nowImpl: () => number;
    maxRetries: number;
    maxWaitMs: number;
    /** Never send the session cookie (used after GGG rejects it). */
    anonymous?: boolean;
    cacheDir?: string;
    rateLimitStateFile?: string;
    jitterMs?: number;
    priority?: Trade2Priority;
    signal?: AbortSignal;
    ipcSocketPath?: string;
  },
): Promise<Response> {
  const canonicalPolicy = canonicalizePolicyKey(policyKey);
  const statePath = resolveTrade2RateLimitStatePath(opts.cacheDir, opts.rateLimitStateFile);
  const counter = getOrCreatePolicyCounter(canonicalPolicy);
  const lane: Trade2Priority = opts.priority ?? "P0";
  const callerSignal = opts.signal ?? init.signal ?? undefined;
  let frozenClockAdvanceMs = 0;
  const effectiveNow = () => opts.nowImpl() + frozenClockAdvanceMs;
  const doSleep = async (ms: number): Promise<void> => {
    const before = opts.nowImpl();
    await sleepCancelable(ms, opts.sleepImpl, callerSignal);
    const after = opts.nowImpl();
    if (ms > 0 && opts.sleepImpl !== defaultSleep) {
      const elapsed = Math.max(0, after - before);
      if (elapsed < ms) {
        frozenClockAdvanceMs += ms - elapsed;
      }
    }
  };
  const isRealClockAndSleep = opts.nowImpl === ORIGINAL_DATE_NOW && opts.sleepImpl === defaultSleep;
  const minSpacingMs = isRealClockAndSleep ? defaultMinSpacingMsForPolicy(canonicalPolicy) : 0;

  let retryAttempts = 0;
  let bypassSyntheticTierWaitOnce = false;
  let slotWaitIterations = 0;
  const MAX_SLOT_WAIT_ITERATIONS = 16;

  while (retryAttempts <= opts.maxRetries) {
    // 1. Pre-queue disk sync & fast-fail circuits / long rate_limit_penalty BEFORE entering queue or IPC.
    const preNow = effectiveNow();
    if (statePath) {
      trackRateLimitStatePath(statePath);
      syncPolicyStateFromDisk(statePath, preNow);
      syncPolicyCircuitsFromDisk(statePath, preNow);
    }
    const preQueueMeta: Trade2QueueMeta = { position: 0, depth: 0, etaMs: 0, lane, circuit: "none" };
    checkPolicyCircuitsOrThrow(canonicalPolicy, fallbackUrl, preNow, preQueueMeta);

    const preEst = estimateWaitMs(canonicalPolicy, preNow);
    if (preEst.circuit === "rate_limit_penalty" && preEst.waitMs > opts.maxWaitMs) {
      const retryAfterSec = Math.ceil(preEst.waitMs / 1000);
      throw new Trade2RequestError(
        `PoE2 Trade2 rate_limited (rate limit cooldown active; retry after ~${retryAfterSec}s). Wait for the cooldown to expire, reduce concurrent searches, or open search directly in browser: ${fallbackUrl}`,
        {
          code: "rate_limited",
          status: 429,
          retryAfterSec,
          policy: canonicalPolicy,
          fallbackUrl,
          directUrl: fallbackUrl,
          queue: { ...preQueueMeta, etaMs: preEst.waitMs, circuit: "rate_limit_penalty" },
        },
      );
    }

    // 2. Every attempt — including retries — enters the priority queue.
    const queueWaitStart = effectiveNow();
    const ticket = await acquireTrade2QueueTurn({
      policyKey: canonicalPolicy,
      lane,
      nowImpl: effectiveNow,
      signal: callerSignal,
    });
    statsQueueWaitMsTotal += Math.max(0, effectiveNow() - queueWaitStart);

    let reqSeq = 0;
    let res: Response;
    let effectivePolicy = canonicalPolicy;
    let reservedHitTsMs: number | null = null;
    let fetchInvoked = false;
    let observedHeaders = false;
    let sleepBeforeRequeueMs = 0;
    try {
      const slotNow = effectiveNow();
      if (statePath) {
        trackRateLimitStatePath(statePath);
        syncPolicyStateFromDisk(statePath, slotNow);
        syncPolicyCircuitsFromDisk(statePath, slotNow);
      }
      checkPolicyCircuitsOrThrow(canonicalPolicy, fallbackUrl, slotNow, ticket.meta);

      const state = getOrCreatePolicyState(canonicalPolicy);
      pruneHitRecords(state, slotNow);

      // Optional cross-process Brokered-Slot IPC (never sends POESESSID or cookies)
      const ipcReply = await requestIpcSlot({
        policy: canonicalPolicy,
        lane,
        maxWaitMs: opts.maxWaitMs,
        socketPath: opts.ipcSocketPath,
      });
      if (ipcReply && ipcReply.blockedUntilMs > state.blockedUntilMs) {
        state.blockedUntilMs = ipcReply.blockedUntilMs;
      }

      const est = estimateWaitMs(canonicalPolicy, slotNow);
      const ipcReserved = Boolean(ipcReply && ipcReply.ok && ipcReply.waitMs === 0);

      if (ipcReply && ipcReply.waitMs > 0) {
        const waitMs = Math.max(ipcReply.waitMs, est.blockedWaitMs, est.circuitWaitMs);
        if (waitMs > opts.maxWaitMs) {
          const retryAfterSec = Math.ceil(waitMs / 1000);
          throw new Trade2RequestError(
            `PoE2 Trade2 rate_limited (rate limit cooldown active; retry after ~${retryAfterSec}s). Wait for the cooldown to expire, reduce concurrent searches, or open search directly in browser: ${fallbackUrl}`,
            {
              code: "rate_limited",
              status: 429,
              retryAfterSec,
              policy: canonicalPolicy,
              fallbackUrl,
              directUrl: fallbackUrl,
              queue: { ...ticket.meta, etaMs: waitMs, circuit: est.circuit !== "none" ? est.circuit : ipcReply.circuit },
            },
          );
        }
        sleepBeforeRequeueMs = waitMs;
      } else if (bypassSyntheticTierWaitOnce) {
        // After waking from a server-issued 429 Retry-After sleep, honor any active penalty/circuit
        // without re-blocking on the synthetic observedAtMs+window tier estimate from that same 429.
        const blockedWait = Math.max(est.blockedWaitMs, est.circuitWaitMs);
        if (blockedWait > 0) {
          if (blockedWait > opts.maxWaitMs) {
            const retryAfterSec = Math.ceil(blockedWait / 1000);
            throw new Trade2RequestError(
              `PoE2 Trade2 rate_limited (rate limit cooldown active; retry after ~${retryAfterSec}s). Wait for the cooldown to expire, reduce concurrent searches, or open search directly in browser: ${fallbackUrl}`,
              {
                code: "rate_limited",
                status: 429,
                retryAfterSec,
                policy: canonicalPolicy,
                fallbackUrl,
                directUrl: fallbackUrl,
                queue: { ...ticket.meta, etaMs: blockedWait, circuit: est.circuit },
              },
            );
          }
          sleepBeforeRequeueMs = blockedWait;
        } else {
          bypassSyntheticTierWaitOnce = false;
          if (!ipcReserved) {
            recordPolicyHit(canonicalPolicy, slotNow, statePath);
          }
          reservedHitTsMs = ipcReserved ? null : slotNow;
        }
      } else {
        const reservation = tryReservePolicyHit(canonicalPolicy, slotNow, ipcReserved ? null : statePath, {
          minSpacingMs,
        });
        if (!reservation.granted) {
          if (reservation.circuit) {
            checkPolicyCircuitsOrThrow(canonicalPolicy, fallbackUrl, slotNow, ticket.meta);
          }
          let waitMs = reservation.waitMs;
          const jitter =
            opts.jitterMs !== undefined
              ? Math.max(0, Math.trunc(opts.jitterMs))
              : est.tierWaitMs > est.blockedWaitMs && isRealClockAndSleep
                ? 50 + Math.floor(Math.random() * 101)
                : 0;
          waitMs += jitter;

          if (waitMs > opts.maxWaitMs) {
            const retryAfterSec = Math.ceil(waitMs / 1000);
            throw new Trade2RequestError(
              `PoE2 Trade2 rate_limited (rate limit cooldown active; retry after ~${retryAfterSec}s). Wait for the cooldown to expire, reduce concurrent searches, or open search directly in browser: ${fallbackUrl}`,
              {
                code: "rate_limited",
                status: 429,
                retryAfterSec,
                policy: canonicalPolicy,
                fallbackUrl,
                directUrl: fallbackUrl,
                queue: { ...ticket.meta, etaMs: waitMs, circuit: est.circuit },
              },
            );
          }
          sleepBeforeRequeueMs = Math.max(1, waitMs);
        } else {
          reservedHitTsMs = ipcReserved ? null : reservation.hitTsMs;
        }
      }

      // Release BOTH dispatch and complete BEFORE sleeping so:
      //  (a) P0 can preempt a sleeping P3 cleanly (no head-of-line blocking)
      //  (b) probeInFlight is never leaked across a sleep
      //  (c) waking callers ALWAYS re-sync disk state & re-run tryReservePolicyHit
      if (sleepBeforeRequeueMs > 0) {
        ticket.releaseDispatch();
        ticket.releaseComplete({ observedHeaders: false });
        if (++slotWaitIterations > MAX_SLOT_WAIT_ITERATIONS) {
          const retryAfterSec = Math.ceil(sleepBeforeRequeueMs / 1000);
          throw new Trade2RequestError(
            `PoE2 Trade2 rate_limited (rate limit cooldown persisted across retries; retry after ~${retryAfterSec}s). Open search directly in browser: ${fallbackUrl}`,
            {
              code: "rate_limited",
              status: 429,
              retryAfterSec,
              policy: canonicalPolicy,
              fallbackUrl,
              directUrl: fallbackUrl,
              queue: { ...ticket.meta, etaMs: sleepBeforeRequeueMs, circuit: "rate_limit_penalty" },
            },
          );
        }
        statsProactiveWaitMs += sleepBeforeRequeueMs;
        counter.proactiveWaitMs += sleepBeforeRequeueMs;
        await doSleep(sleepBeforeRequeueMs);
        continue;
      }

      // Caller abort right before fetch(): refund reserved slot so nothing leaks.
      if (callerSignal?.aborted) {
        throw createAbortErr(callerSignal);
      }

      reqSeq = nextPolicyRequestSeq(canonicalPolicy);
      ticket.releaseDispatch();

      const cookie =
        !opts.anonymous && url.startsWith(`${TRADE2_API_BASE}/`)
          ? getTrade2SessionCookie({ nowImpl: effectiveNow })
          : null;
      const mergedHeaders = new Headers(init.headers);
      if (cookie) mergedHeaders.set("cookie", cookie);
      const plainHeaders: Record<string, string> = {};
      mergedHeaders.forEach((value, key) => {
        plainHeaders[key] = value;
      });

      const { signal: fetchSignal, cleanup: cleanupSignal } = combineAbortSignals(
        init.signal,
        opts.signal,
        FETCH_TIMEOUT_MS,
      );
      statsRequestsSent++;
      counter.requestsSent++;
      fetchInvoked = true;
      try {
        res = await opts.fetchImpl(url, {
          ...init,
          headers: plainHeaders,
          signal: fetchSignal,
        });
      } finally {
        cleanupSignal();
      }
    } catch (err) {
      if (!fetchInvoked && reservedHitTsMs !== null) {
        releaseReservedPolicyHit(canonicalPolicy, reservedHitTsMs, statePath);
      }
      ticket.releaseComplete({ observedHeaders: false });
      throw err;
    }

    try {
      const headerPolicy = res.headers.get("x-rate-limit-policy")?.trim();
      if (headerPolicy && headerPolicy.toLowerCase() !== "default") {
        registerPolicyMapping(policyKey, headerPolicy);
        if (canonicalPolicy !== policyKey.trim().toLowerCase()) {
          registerPolicyMapping(canonicalPolicy, headerPolicy);
        }
      }
      effectivePolicy =
        headerPolicy &&
        headerPolicy.toLowerCase() !== "default" &&
        (canonicalPolicy === "default" ||
          canonicalPolicy === "trade-data-stats" ||
          canonicalPolicy === "trade-data-leagues")
          ? canonicalizePolicyKey(headerPolicy)
          : canonicalPolicy;

      observedHeaders = Boolean(
        res.headers.get("x-rate-limit-rules") ||
          res.headers.get("x-rate-limit-ip") ||
          res.headers.get("x-rate-limit-account") ||
          res.headers.get("x-rate-limit-policy"),
      );

      if (res.status === 403 || res.status === 429 || res.status === 503) {
        const bodyPreview = await readResponseTextWithCap(res.clone(), 64 * 1024, "Trade2 challenge preview").catch(
          () => "",
        );
        if (detectCloudflareBlock(res, bodyPreview)) {
          statsCloudflareBlocks++;
          counter.cloudflareBlocks++;
          const cfNow = effectiveNow();
          const openUntilMs = openCloudflareCircuit(effectivePolicy, res.status, cfNow);
          persistPolicyCircuit(effectivePolicy, "cloudflare", openUntilMs, statePath);
          const retryAfterSec = Math.max(1, Math.ceil((openUntilMs - cfNow) / 1000));
          throw new Trade2RequestError(
            `PoE2 Trade2 cloudflare_blocked (HTTP ${res.status}): Cloudflare anti-bot challenge blocked automated Trade2 access. Automated bypass is not supported; open search directly in browser: ${fallbackUrl}`,
            {
              code: "cloudflare_blocked",
              status: res.status,
              retryAfterSec,
              policy: effectivePolicy,
              fallbackUrl,
              directUrl: fallbackUrl,
              queue: { ...ticket.meta, etaMs: openUntilMs - cfNow, circuit: "cloudflare" },
            },
          );
        }
      }

      const afterNow = effectiveNow();
      const blockedUntil = updateRateState(
        effectivePolicy,
        res.headers,
        afterNow,
        opts.maxWaitMs,
        res.status,
        statePath,
        reqSeq,
      );

      const updatedState = getPolicyRateStateSnapshot(effectivePolicy);
      if (updatedState) {
        void reportIpcHeaders({
          policy: effectivePolicy,
          status: res.status,
          blockedUntilMs: updatedState.blockedUntilMs,
          tiers: updatedState.tiers,
          hasObservedHeaders: updatedState.hasObservedHeaders,
          updatedAtMs: updatedState.updatedAtMs,
          socketPath: opts.ipcSocketPath,
        });
      }

      // Retry transient upstream gateway errors (502/503/504/522) with jittered exponential backoff;
      // after repeated exhausted attempts, open the gateway circuit for this policy so later calls fail fast.
      if (isTransientGatewayStatus(res.status)) {
        if (retryAttempts < opts.maxRetries) {
          const jitterFactor = opts.jitterMs !== undefined ? 1 : 0.5 + Math.random() * 0.5;
          const waitMs = Math.max(100, Math.round(BASE_BACKOFF_MS * Math.pow(2, retryAttempts) * jitterFactor));
          retryAttempts++;
          ticket.releaseComplete({ observedHeaders });
          await doSleep(waitMs);
          continue;
        }
        const upstreamDetail = await readTrade2ErrorMessage(res);
        const detailPrefix = `HTTP ${res.status}: `;
        const detailOnly = upstreamDetail.startsWith(detailPrefix)
          ? upstreamDetail.slice(detailPrefix.length).trim()
          : "";
        const detailSuffix = detailOnly ? ` — ${detailOnly}` : "";
        const gwOutcome = recordGatewayExhaustedFailure(effectivePolicy, res.status, retryAttempts + 1, afterNow);
        if (gwOutcome.opened) {
          persistPolicyCircuit(effectivePolicy, "gateway", gwOutcome.openUntilMs, statePath);
        }
        const retryAfterSec = gwOutcome.opened
          ? Math.max(1, Math.ceil((gwOutcome.openUntilMs - afterNow) / 1000))
          : undefined;
        throw new Trade2RequestError(
          `PoE2 Trade2 upstream gateway error (HTTP ${res.status} after ${retryAttempts + 1} attempts${detailSuffix}${retryAfterSec ? `; retry after ~${retryAfterSec}s` : ""}). Open search directly in browser: ${fallbackUrl}`,
          {
            code: "http_error",
            status: res.status,
            ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
            policy: effectivePolicy,
            fallbackUrl,
            directUrl: fallbackUrl,
            queue: {
              ...ticket.meta,
              etaMs: gwOutcome.opened ? gwOutcome.openUntilMs - afterNow : 0,
              circuit: gwOutcome.opened ? "gateway" : "none",
            },
          },
        );
      }

      if (res.status !== 429) {
        clearGatewayCircuit(canonicalPolicy);
        if (effectivePolicy !== canonicalPolicy) clearGatewayCircuit(effectivePolicy);
        return res;
      }

      const retryAfterMs = parseRetryAfterMs(res.headers, afterNow);
      const expBackoffMs = BASE_BACKOFF_MS * Math.pow(2, retryAttempts);
      let waitMs: number;
      if (retryAfterMs !== null && retryAfterMs > 0) {
        waitMs = retryAttempts > 0 ? Math.max(retryAfterMs, expBackoffMs) : retryAfterMs;
      } else if (blockedUntil > afterNow) {
        waitMs = retryAttempts > 0 ? Math.max(blockedUntil - afterNow, expBackoffMs) : blockedUntil - afterNow;
      } else {
        waitMs = expBackoffMs;
      }
      waitMs = Math.max(100, waitMs);

      const retryState = getOrCreatePolicyState(effectivePolicy);
      const nextBlockedUntilMs = Math.max(retryState.blockedUntilMs, afterNow + waitMs);
      retryState.blockedUntilMs = nextBlockedUntilMs;
      const retryAfterSecRaw = retryAfterMs !== null ? Math.ceil(retryAfterMs / 1000) : 0;
      const maxActivePenaltySec = (updatedState?.tiers ?? []).reduce(
        (acc, t) => Math.max(acc, t.activePenaltySec ?? 0),
        0,
      );
      const penaltyMs = Math.max(retryAfterMs ?? 0, maxActivePenaltySec * 1000, waitMs);
      const globalIpPauseMs =
        retryAfterSecRaw >= 120 || maxActivePenaltySec >= 120 ? Math.min(penaltyMs, 120_000) : undefined;
      persistPolicyBlockedUntil(
        effectivePolicy,
        nextBlockedUntilMs,
        statePath,
        globalIpPauseMs !== undefined ? { globalIpPauseMs } : undefined,
      );

      if (retryAttempts >= opts.maxRetries || waitMs > opts.maxWaitMs) {
        const retryAfterSec = Math.ceil(waitMs / 1000);
        throw new Trade2RequestError(
          `PoE2 Trade2 rate_limited (rate limit exceeded, HTTP 429; retry after ~${retryAfterSec}s). Wait for the cooldown to expire, reduce concurrent searches, or open search directly in browser: ${fallbackUrl}`,
          {
            code: "rate_limited",
            status: 429,
            retryAfterSec,
            policy: effectivePolicy,
            fallbackUrl,
            directUrl: fallbackUrl,
            queue: { ...ticket.meta, etaMs: waitMs, circuit: "rate_limit_penalty" },
          },
        );
      }

      statsRetries429++;
      counter.retries429++;
      retryAttempts++;
      bypassSyntheticTierWaitOnce = true;
      ticket.releaseComplete({ observedHeaders });
      await doSleep(waitMs);
      continue;
    } finally {
      ticket.releaseComplete({ observedHeaders });
    }
  }

  throw new Trade2RequestError(
    `PoE2 Trade2 rate_limited (request failed after retries). Wait briefly or open search directly in browser: ${fallbackUrl}`,
    { code: "rate_limited", status: 429, policy: canonicalPolicy, fallbackUrl, directUrl: fallbackUrl },
  );
}

function cleanTrade2Markup(raw: string): string {
  return raw
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function formatPriceCurrencyShort(currency: string): string {
  const c = currency.trim().toLowerCase();
  if (c === "exalted" || c === "exalted-orb") return "ex";
  if (c === "divine" || c === "divine-orb") return "div";
  if (c === "chaos" || c === "chaos-orb") return "chaos";
  if (c === "alch" || c === "orb-of-alchemy") return "alch";
  if (c === "annul" || c === "orb-of-annulment") return "annul";
  if (c === "vaal" || c === "vaal-orb") return "vaal";
  if (c === "mirror" || c === "mirror-of-kalandra") return "mirror";
  return c;
}

function extractModText(entry: unknown): {
  text: string;
  bucket: "fractured" | "desecrated" | "implicit" | "enchant" | "explicit" | null;
} | null {
  if (typeof entry === "string") {
    const cleaned = cleanTrade2Markup(entry);
    return cleaned ? { text: cleaned, bucket: null } : null;
  }
  if (!entry || typeof entry !== "object") return null;
  const obj = entry as Record<string, unknown>;
  const rawText =
    typeof obj.description === "string"
      ? obj.description
      : typeof obj.text === "string"
        ? obj.text
        : "";
  const cleaned = cleanTrade2Markup(rawText);
  if (!cleaned) return null;

  const flags = obj.flags && typeof obj.flags === "object" ? (obj.flags as Record<string, unknown>) : undefined;
  const domain = typeof obj.domain === "string" ? obj.domain.toLowerCase() : "";

  if (flags?.fractured === true || domain === "fractured") {
    return { text: cleaned, bucket: "fractured" };
  }
  if (flags?.desecrated === true || domain === "desecrated") {
    return { text: cleaned, bucket: "desecrated" };
  }
  if (flags?.enchant === true || domain === "enchant") {
    return { text: cleaned, bucket: "enchant" };
  }
  if (domain === "implicit") {
    return { text: cleaned, bucket: "implicit" };
  }
  return { text: cleaned, bucket: null };
}

function extractModArray(raw: unknown): Array<{
  text: string;
  bucket: "fractured" | "desecrated" | "implicit" | "enchant" | "explicit" | null;
}> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{
    text: string;
    bucket: "fractured" | "desecrated" | "implicit" | "enchant" | "explicit" | null;
  }> = [];
  for (const entry of raw) {
    const parsed = extractModText(entry);
    if (parsed) out.push(parsed);
  }
  return out;
}

function parseFirstNumber(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return null;
  const m = raw.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

interface RawPropOrReq {
  name?: unknown;
  type?: unknown;
  values?: unknown;
}

function readPropNumber(
  list: unknown,
  match: { type?: number; namePattern?: RegExp },
): number | null {
  if (!Array.isArray(list)) return null;
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const p = entry as RawPropOrReq;
    const typeMatches = match.type !== undefined && p.type === match.type;
    const cleanName = typeof p.name === "string" ? cleanTrade2Markup(p.name) : "";
    const nameMatches = match.namePattern ? match.namePattern.test(cleanName) : false;
    if (!typeMatches && !nameMatches) continue;
    if (!Array.isArray(p.values) || p.values.length === 0) continue;
    const firstTuple = p.values[0];
    const val = Array.isArray(firstTuple) ? firstTuple[0] : firstTuple;
    const parsed = parseFirstNumber(val);
    if (parsed !== null) return parsed;
  }
  return null;
}

function parseRangeAverage(raw: unknown): number | null {
  if (typeof raw !== "string") return null;
  const rangeM = raw.match(/(-?\d+(?:\.\d+)?)\s*[-–]\s*(-?\d+(?:\.\d+)?)/);
  if (rangeM) {
    const a = Number(rangeM[1]);
    const b = Number(rangeM[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) return (a + b) / 2;
  }
  return parseFirstNumber(raw);
}

function parseElementalAndChaosDps(
  properties: unknown,
  extended: Record<string, unknown>,
  aps: number | null,
): { fire_dps?: number; cold_dps?: number; lightning_dps?: number; chaos_dps?: number } {
  let fireAvg = 0;
  let coldAvg = 0;
  let lightningAvg = 0;
  let chaosAvg = 0;

  if (Array.isArray(properties)) {
    for (const entry of properties) {
      if (!entry || typeof entry !== "object") continue;
      const p = entry as RawPropOrReq;
      const cleanName = typeof p.name === "string" ? cleanTrade2Markup(p.name) : "";
      const values = Array.isArray(p.values) ? p.values : [];
      if (/^Elemental Damage$/i.test(cleanName)) {
        for (const tuple of values) {
          if (!Array.isArray(tuple)) continue;
          const avg = parseRangeAverage(tuple[0]);
          const dmgKind = Number(tuple[1]);
          if (avg === null) continue;
          if (dmgKind === 4) fireAvg += avg;
          else if (dmgKind === 5) coldAvg += avg;
          else if (dmgKind === 6) lightningAvg += avg;
        }
      } else if (/^Fire Damage$/i.test(cleanName)) {
        const avg = parseRangeAverage(Array.isArray(values[0]) ? values[0][0] : values[0]);
        if (avg !== null) fireAvg += avg;
      } else if (/^Cold Damage$/i.test(cleanName)) {
        const avg = parseRangeAverage(Array.isArray(values[0]) ? values[0][0] : values[0]);
        if (avg !== null) coldAvg += avg;
      } else if (/^Lightning Damage$/i.test(cleanName)) {
        const avg = parseRangeAverage(Array.isArray(values[0]) ? values[0][0] : values[0]);
        if (avg !== null) lightningAvg += avg;
      } else if (/^Chaos Damage$/i.test(cleanName)) {
        const avg = parseRangeAverage(Array.isArray(values[0]) ? values[0][0] : values[0]);
        if (avg !== null) chaosAvg += avg;
      }
    }
  }

  const effectiveAps = aps && aps > 0 ? aps : null;
  const round1 = (v: number) => Math.round(v * 10) / 10;
  const fire_dps = finiteOrNull(extended.fdps) ?? (effectiveAps && fireAvg > 0 ? round1(fireAvg * effectiveAps) : undefined);
  const cold_dps = finiteOrNull(extended.cdps) ?? (effectiveAps && coldAvg > 0 ? round1(coldAvg * effectiveAps) : undefined);
  const lightning_dps = finiteOrNull(extended.ldps) ?? (effectiveAps && lightningAvg > 0 ? round1(lightningAvg * effectiveAps) : undefined);
  const chaos_dps = finiteOrNull(extended.chaos_dps) ?? (effectiveAps && chaosAvg > 0 ? round1(chaosAvg * effectiveAps) : undefined);

  return {
    ...(fire_dps !== undefined && fire_dps !== null ? { fire_dps } : {}),
    ...(cold_dps !== undefined && cold_dps !== null ? { cold_dps } : {}),
    ...(lightning_dps !== undefined && lightning_dps !== null ? { lightning_dps } : {}),
    ...(chaos_dps !== undefined && chaos_dps !== null ? { chaos_dps } : {}),
  };
}

const SOCKET_BOUND_RUNE_MOD_PATTERNS: ReadonlyArray<{ pattern: RegExp; name: string }> = [
  { pattern: /\badditional\s+Crafted\s+Modifier\b/i, name: "Astrid's Creativity" },
  { pattern: /\+1\s+Suffix\s+Modifier\s+allowed/i, name: "Serle's Triumph" },
  { pattern: /Destroys all Augment Sockets/i, name: "Cadigan's Epiphany" },
  { pattern: /Maximum Quality is 40%/i, name: "Legacy of Serle's Grit" },
];

const IRON_RUNE_PHYS_PCT: Readonly<Record<string, number>> = {
  "lesser iron rune": 14,
  "iron rune": 16,
  "greater iron rune": 18,
  "perfect iron rune": 20,
};

function isNonDamageLockedRuneName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (matchSocketBoundRune(name) !== null) return true;
  for (const bound of SOCKET_BOUND_RUNES) {
    if (lower.startsWith(bound.toLowerCase())) return true;
  }
  return false;
}

/** Normalize seller account strings for Trade2 `?q=` direct links (NFC, strip zero-width/control/lone surrogates). */
export function sanitizeDirectAccountForUrl(raw: string | null | undefined): {
  normalized: string | null;
  hasNonAscii: boolean;
} {
  if (typeof raw !== "string") return { normalized: null, hasNonAscii: false };
  const cleaned = raw
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/[\u200B-\u200D\uFEFF\u0000-\u001F\u007F]/g, "")
    .normalize("NFC")
    .trim();
  if (!cleaned) return { normalized: null, hasNonAscii: false };
  return { normalized: cleaned, hasNonAscii: /[^\x00-\x7F]/.test(cleaned) };
}

/** Escape non-ASCII code units inside a JSON string to ASCII `\uXXXX` escapes so `?q=` stays strictly ASCII-safe. */
function escapeJsonNonAscii(json: string): string {
  return json.replace(/[^\x00-\x7F]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function buildSafeDirectItemTradeUrl(
  item: Trade2SearchItem,
  league: string,
  status: NonNullable<Trade2SearchParams["status"]>,
  fallbackTradeUrl: string,
  rarityOverride?: string,
): { url: string; hasNonAsciiAccount: boolean; warning?: string } {
  const { normalized: cleanAccount, hasNonAscii } = sanitizeDirectAccountForUrl(item.account);
  let rawUrl: string;
  try {
    rawUrl = buildDirectItemTradeUrl(
      {
        ...item,
        account: cleanAccount,
        ...(item.rarity === undefined && rarityOverride ? { rarity: rarityOverride } : {}),
      },
      league,
      status,
    );
  } catch {
    return {
      url: fallbackTradeUrl,
      hasNonAsciiAccount: hasNonAscii,
      warning: `Could not build single-listing direct_url for ${item.name || item.baseType}; fell back to search-level trade_url.`,
    };
  }

  let safeUrl = rawUrl;
  const qIdx = rawUrl.indexOf("?q=");
  if (qIdx >= 0) {
    try {
      const base = rawUrl.slice(0, qIdx);
      const rawQ = rawUrl.slice(qIdx + 3);
      const decodedJson = decodeURIComponent(rawQ);
      // Verify JSON is valid and re-encode non-ASCII chars as \uXXXX for strict ASCII URL safety.
      JSON.parse(decodedJson);
      const asciiJson = escapeJsonNonAscii(decodedJson);
      safeUrl = `${base}?q=${encodeURIComponent(asciiJson)}`;
      new URL(safeUrl);
    } catch {
      return {
        url: fallbackTradeUrl,
        hasNonAsciiAccount: hasNonAscii,
        warning: `Single-listing direct_url encoding failed for ${item.name || item.baseType}; fell back to search-level trade_url.`,
      };
    }
  }

  const warning = hasNonAscii
    ? `Seller account "${cleanAccount}" contains non-ASCII characters; Trade2 ?q= direct_url links frequently break or return 0 results for non-ASCII accounts. Open trade_url first.`
    : undefined;
  return { url: safeUrl, hasNonAsciiAccount: hasNonAscii, ...(warning ? { warning } : {}) };
}

const SOCKETABLE_AUGMENT_RE = /\b(?:Rune|Soul Core|Talisman|Idol|Augment)\b/i;
const GEM_COLOUR_RE = /^[SDIGA]$/;
const GEM_PROPERTY_NAME_RE =
  /^(?:level|mana cost|life cost|cost|cast time|attack speed|attack time|cooldown time|skill|spell|attack|damage effectiveness|reservation|spirit reservation|uses|reload time)$/i;

let cachedKnownAugmentNames: Set<string> | null = null;

function getKnownSocketableAugmentNames(): Set<string> {
  if (cachedKnownAugmentNames) return cachedKnownAugmentNames;
  const names = new Set<string>([
    ...POE2_RUNES_AND_CORES.map((r) => r.name.toLowerCase()),
    ...[...SOCKET_BOUND_RUNES].map((name) => name.toLowerCase()),
  ]);
  try {
    const catalogPath = resolveDataPath("live-catalog-1.0.json");
    if (existsSync(catalogPath)) {
      const raw = JSON.parse(readFileSync(catalogPath, "utf8")) as {
        categories?: Record<string, unknown>;
      };
      for (const cat of ["runes", "ultimatum", "idol"] as const) {
        const list = raw.categories?.[cat];
        if (!Array.isArray(list)) continue;
        for (const entry of list) {
          if (typeof entry === "string" && entry.trim()) {
            names.add(entry.trim().toLowerCase());
          }
        }
      }
    }
  } catch {
    // Fall back to bundled rune constants when live-catalog-1.0.json is unavailable.
  }
  cachedKnownAugmentNames = names;
  return names;
}

function isKnownSocketableAugmentName(name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  if (SOCKETABLE_AUGMENT_RE.test(trimmed)) return true;
  return getKnownSocketableAugmentNames().has(trimmed.toLowerCase());
}

function hasGemLikeProperty(props: unknown): boolean {
  if (!Array.isArray(props)) return false;
  for (const prop of props) {
    if (!prop || typeof prop !== "object") continue;
    const rawName = (prop as Record<string, unknown>).name;
    if (typeof rawName !== "string") continue;
    const cleaned = cleanTrade2Markup(rawName).replace(/:$/, "").trim();
    if (cleaned && GEM_PROPERTY_NAME_RE.test(cleaned)) return true;
  }
  return false;
}

function firstNonEmptyString(...values: unknown[]): string {
  for (const v of values) {
    if (typeof v === "string") {
      const trimmed = v.trim();
      if (trimmed) return trimmed;
    }
  }
  return "";
}

/**
 * Returns true when a GGG PoE2 Trade2 `socketedItems` entry is a granted skill or
 * skill/support gem (e.g. "Blood Pool" on a 0-socket Khanda) rather than a socketed
 * augment (Rune, Soul Core, Idol, Talisman, socket-bound augment).
 */
function isGrantedSkillOrGemEntry(
  sObj: Record<string, unknown>,
  displayName: string,
  parentSockets: number,
): boolean {
  const isExplicitAugment =
    sObj.isRune === true || sObj.socketable === true || sObj.frameType === 5;
  const rawClass = cleanTrade2Markup(
    firstNonEmptyString(sObj.class, sObj.category),
  ).trim();
  const knownAugment =
    isKnownSocketableAugmentName(displayName) ||
    isKnownSocketableAugmentName(cleanTrade2Markup(firstNonEmptyString(sObj.typeLine))) ||
    isKnownSocketableAugmentName(cleanTrade2Markup(firstNonEmptyString(sObj.name))) ||
    SOCKETABLE_AUGMENT_RE.test(rawClass);

  // Strong gem/skill markers take priority even if a skill name happens to contain "Rune"/"Idol".
  if (sObj.support === true) return true;
  if (sObj.frameType === 4) return true;
  if (Array.isArray(sObj.gemEffects) && sObj.gemEffects.length > 0) return true;
  if (typeof sObj.colour === "string" && GEM_COLOUR_RE.test(sObj.colour.trim())) return true;
  if (/\b(?:gem|skill)\b/i.test(rawClass) && !isExplicitAugment) return true;
  if (hasGemLikeProperty(sObj.properties)) return true;

  // Explicit rune/socketable/currency items aren't disqualified by secDescrText alone.
  if (isExplicitAugment) return false;
  if (typeof sObj.secDescrText === "string" && sObj.secDescrText.trim().length > 0) return true;
  if (sObj.support === false && !knownAugment) return true;

  // A 0-socket item cannot hold a non-augment socketed item (e.g. minimal granted-skill entry).
  if (parentSockets === 0 && !knownAugment) return true;

  return false;
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function pushUnique(target: string[], value: string): void {
  if (!target.includes(value)) target.push(value);
}

export function normalizeTrade2Item(rawEntry: unknown): Trade2SearchItem | null {
  if (!rawEntry || typeof rawEntry !== "object") return null;
  const entry = rawEntry as Record<string, unknown>;
  const item = entry.item && typeof entry.item === "object" ? (entry.item as Record<string, unknown>) : null;
  if (!item) return null;

  const listing = entry.listing && typeof entry.listing === "object" ? (entry.listing as Record<string, unknown>) : {};
  const rawPrice =
    listing.price && typeof listing.price === "object" ? (listing.price as Record<string, unknown>) : null;

  let price: Trade2ItemPrice | null = null;
  if (rawPrice && typeof rawPrice.amount === "number" && Number.isFinite(rawPrice.amount) && typeof rawPrice.currency === "string") {
    const currency = rawPrice.currency.trim();
    const short = formatPriceCurrencyShort(currency);
    const amount = rawPrice.amount;
    price = {
      amount,
      currency,
      type: typeof rawPrice.type === "string" ? rawPrice.type : null,
      formatted: `${amount} ${short}`,
    };
  }

  const extended =
    item.extended && typeof item.extended === "object" ? (item.extended as Record<string, unknown>) : {};

  const enchantMods: string[] = [];
  const implicits: string[] = [];
  const fracturedMods: string[] = [];
  const explicitMods: string[] = [];
  const craftedMods: string[] = [];
  const desecratedMods: string[] = [];
  const sockets = Array.isArray(item.sockets) ? item.sockets.length : 0;
  const runeMods: string[] = [];
  const socketedRunes: string[] = [];
  const grantedSkills: string[] = [];

  // An item can carry the same line twice (Mageblood's duplicate legacies), so keep every occurrence.
  for (const [target, raw] of [
    [enchantMods, item.enchantMods],
    [implicits, item.implicitMods],
    [fracturedMods, item.fracturedMods],
    [desecratedMods, item.desecratedMods],
    [craftedMods, item.craftedMods],
  ] as const) {
    for (const m of extractModArray(raw)) target.push(m.text);
  }
  for (const m of extractModArray(item.runeMods)) {
    pushUnique(runeMods, m.text);
  }
  if (Array.isArray(item.socketedItems)) {
    for (const sock of item.socketedItems) {
      if (!sock || typeof sock !== "object") continue;
      const sObj = sock as Record<string, unknown>;
      const rName = cleanTrade2Markup(
        firstNonEmptyString(sObj.baseType, sObj.typeLine, sObj.name),
      );
      if (isGrantedSkillOrGemEntry(sObj, rName, sockets)) {
        if (rName) pushUnique(grantedSkills, rName);
        continue;
      }
      if (rName) socketedRunes.push(rName);
      for (const rm of extractModArray(sObj.explicitMods)) {
        pushUnique(runeMods, rm.text);
      }
      for (const rm of extractModArray(sObj.runeMods)) {
        pushUnique(runeMods, rm.text);
      }
    }
  }
  // explicitMods can repeat a line already in the fractured/desecrated/enchant arrays: take the larger count, not the sum.
  const explicit = extractModArray(item.explicitMods);
  for (const m of explicit) {
    if (m.bucket !== "fractured" && m.bucket !== "desecrated" && m.bucket !== "enchant") explicitMods.push(m.text);
  }
  for (const [bucket, target] of [["fractured", fracturedMods], ["desecrated", desecratedMods], ["enchant", enchantMods]] as const) {
    const inBucket = explicit.filter((m) => m.bucket === bucket).map((m) => m.text);
    for (const text of new Set(inBucket)) {
      const missing = inBucket.filter((t) => t === text).length - target.filter((t) => t === text).length;
      for (let k = 0; k < missing; k++) target.push(text);
    }
  }

  const rawName = typeof item.name === "string" ? item.name.trim() : "";
  const rawTypeLine = typeof item.typeLine === "string" ? item.typeLine.trim() : "";
  const rawBaseType = typeof item.baseType === "string" ? item.baseType.trim() : "";

  const name = rawName || rawTypeLine || rawBaseType || "";
  const baseType = rawBaseType || rawTypeLine || rawName || "";
  const rawRarity = typeof item.rarity === "string" ? item.rarity.trim().toLowerCase() : "";
  const frameType = typeof item.frameType === "number" ? item.frameType : null;
  const rarity: Trade2SearchItem["rarity"] =
    rawRarity === "unique" || frameType === 3
      ? "unique"
      : rawRarity === "rare" || frameType === 2
        ? "rare"
        : rawRarity === "magic" || frameType === 1
          ? "magic"
          : rawRarity === "normal" || frameType === 0
            ? "normal"
            : undefined;

  const accountObj =
    listing.account && typeof listing.account === "object" ? (listing.account as Record<string, unknown>) : null;

  const quality =
    readPropNumber(item.properties, { type: 6, namePattern: /^(?:\[)?quality(?:\])?:?$/i }) ??
    readPropNumber(item.properties, { type: 6, namePattern: /\bquality\b/i }) ??
    finiteOrNull(extended.quality) ??
    0;
  const levelReq = readPropNumber(item.requirements, { type: 62, namePattern: /^level$/i });
  const aps =
    finiteOrNull(extended.aps) ??
    readPropNumber(item.properties, { type: 13, namePattern: /\battacks per second\b/i });

  const es = finiteOrNull(extended.es) ?? readPropNumber(item.properties, { type: 18, namePattern: /\benergy shield\b/i });
  const evasion = finiteOrNull(extended.ev) ?? readPropNumber(item.properties, { type: 17, namePattern: /\bevasion\b/i });
  const armour = finiteOrNull(extended.ar) ?? readPropNumber(item.properties, { type: 16, namePattern: /\barmour\b/i });
  const ward = finiteOrNull(extended.ward) ?? readPropNumber(item.properties, { namePattern: /\bward\b/i });
  const spirit = finiteOrNull(extended.spirit) ?? readPropNumber(item.properties, { namePattern: /\bspirit\b/i });

  const lockedRuneNames: string[] = [];
  let lockedSockets = 0;
  for (const rName of socketedRunes) {
    const matchedBound = matchSocketBoundRune(rName);
    if (matchedBound) {
      lockedSockets++;
      lockedRuneNames.push(matchedBound);
    }
  }
  for (const rMod of runeMods) {
    const boundName =
      matchSocketBoundRuneMod(rMod) ??
      matchSocketBoundRuneMod(`${rMod} (rune)`) ??
      SOCKET_BOUND_RUNE_MOD_PATTERNS.find(({ pattern }) => pattern.test(rMod))?.name ??
      null;
    if (!boundName) continue;
    const boundLower = boundName.toLowerCase();
    if (
      lockedRuneNames.some(
        (n) => n.toLowerCase().includes(boundLower) || matchSocketBoundRune(n) === boundName,
      )
    ) {
      continue;
    }
    pushUnique(lockedRuneNames, boundName);
    if (sockets === 0 || lockedSockets < sockets) {
      lockedSockets++;
    }
  }
  if (
    craftedMods.length >= 2 &&
    !lockedRuneNames.some((n) => /astrid/i.test(n))
  ) {
    lockedRuneNames.push("Astrid's Creativity (2 crafted mods)");
    // Only infer an extra locked socket when socketedItems wasn't fully populated for all sockets.
    if (socketedRunes.length < sockets || (sockets === 0 && lockedSockets === 0)) {
      lockedSockets++;
    }
  }
  if (lockedSockets === 0 && runeMods.some((rMod) => /^socket-bound$/i.test(rMod.trim()))) {
    const fallbackBoundName = socketedRunes[0] || "Socket-bound rune";
    pushUnique(lockedRuneNames, fallbackBoundName);
    lockedSockets = 1;
  }
  const freeSockets = sockets > 0 ? Math.max(0, sockets - lockedSockets) : 0;
  const nonDamageLockedRunes = lockedRuneNames.filter(isNonDamageLockedRuneName);

  const corrupted = Boolean(item.corrupted);
  const sanctified = item.sanctified === true;
  const desecrated = item.desecrated === true || desecratedMods.length > 0;
  const mirrored = item.mirrored === true;

  const pdps = finiteOrNull(extended.pdps);
  const dps = finiteOrNull(extended.dps);
  const edps = finiteOrNull(extended.edps);
  const eleDpsBreakdown = parseElementalAndChaosDps(item.properties, extended, aps);
  let q20Pdps: number | undefined;
  let q20Dps: number | undefined;
  let cleanQ20Pdps: number | undefined;
  let cleanQ20Dps: number | undefined;
  let maxIronRuneSockets: number | undefined;
  let maxIronRuneQ20Pdps: number | undefined;
  let lockedRuneWarning: string | undefined;

  if (pdps !== null && pdps > 0) {
    if (!corrupted && !sanctified && !mirrored && quality >= 0 && quality < 20) {
      const q20PdpsRaw = pdps * (1.2 / (1 + quality / 100));
      q20Pdps = Math.round(q20PdpsRaw * 10) / 10;
      const baseDps = dps ?? pdps + (edps ?? 0);
      q20Dps = Math.round((baseDps + (q20PdpsRaw - pdps)) * 10) / 10;
    }

    // Iron-Rune-stripped, Q20-normalized pDPS & total DPS
    let localPctPhys = 0;
    for (const mod of [...enchantMods, ...fracturedMods, ...explicitMods, ...craftedMods, ...desecratedMods]) {
      const m = mod.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Physical\s+Damage$/i);
      if (m) localPctPhys += Number(m[1]);
    }
    let runePctPhys = 0;
    for (const rMod of runeMods) {
      const m = rMod.match(/^(\d+(?:\.\d+)?)%\s+increased\s+Physical\s+Damage$/i);
      if (m) runePctPhys += Number(m[1]);
    }
    if (runePctPhys === 0 && socketedRunes.length > 0) {
      for (const rName of socketedRunes) {
        const pct = IRON_RUNE_PHYS_PCT[rName.toLowerCase()];
        if (pct) runePctPhys += pct;
      }
    }

    const strippedPdps =
      runePctPhys > 0
        ? pdps * ((1 + localPctPhys / 100) / (1 + (localPctPhys + runePctPhys) / 100))
        : pdps;
    const qFactor =
      !corrupted && !sanctified && !mirrored && quality >= 0 && quality < 20
        ? 1.2 / (1 + quality / 100)
        : 1;
    const cleanPdpsRaw = strippedPdps * qFactor;
    cleanQ20Pdps = Math.round(cleanPdpsRaw * 10) / 10;
    const baseDps = dps ?? pdps + (edps ?? 0);
    cleanQ20Dps = Math.round((baseDps - pdps + cleanPdpsRaw) * 10) / 10;

    if (lockedSockets > 0 && nonDamageLockedRunes.length > 0) {
      maxIronRuneSockets = freeSockets;
      const freeIronPct = freeSockets * 20;
      const localBaseMult = 1 + localPctPhys / 100;
      maxIronRuneQ20Pdps =
        freeSockets > 0
          ? Math.round((cleanPdpsRaw * ((1 + (localPctPhys + freeIronPct) / 100) / localBaseMult)) * 10) / 10
          : cleanQ20Pdps;
      const socketRatio = sockets > 0 ? `${lockedSockets}/${sockets}` : `${lockedSockets}`;
      const naiveNote = sockets > freeSockets ? `, NOT ${sockets}x` : "";
      lockedRuneWarning =
        `Locked socket trap: ${socketRatio} socket(s) locked by ${nonDamageLockedRunes.join(", ")} (0% Physical Damage). ` +
        `Only ${freeSockets} free socket(s) available for Iron Runes (max ~${maxIronRuneQ20Pdps} pDPS at Q20 with ${freeSockets}x Perfect Iron Rune${naiveNote}).`;
    }
  }

  return {
    id: typeof entry.id === "string" ? entry.id : typeof item.id === "string" ? item.id : "",
    price,
    name,
    baseType,
    ...(rarity ? { rarity } : {}),
    ilvl: finiteOrNull(item.ilvl),
    levelReq,
    dps,
    pdps,
    edps,
    ...(aps !== null ? { aps } : {}),
    ...eleDpsBreakdown,
    ...(q20Pdps !== undefined ? { q20_pdps: q20Pdps } : {}),
    ...(q20Dps !== undefined ? { q20_dps: q20Dps } : {}),
    ...(cleanQ20Pdps !== undefined ? { clean_q20_pdps: cleanQ20Pdps } : {}),
    ...(cleanQ20Dps !== undefined ? { clean_q20_dps: cleanQ20Dps } : {}),
    es,
    evasion,
    armour,
    ...(ward !== null ? { ward } : {}),
    ...(spirit !== null ? { spirit } : {}),
    sockets,
    ...(sockets > 0 || lockedSockets > 0 ? { freeSockets, lockedSockets } : {}),
    ...(lockedRuneNames.length > 0 ? { lockedRuneNames } : {}),
    ...(nonDamageLockedRunes.length > 0 ? { nonDamageLockedRunes } : {}),
    ...(maxIronRuneSockets !== undefined ? { maxIronRuneSockets } : {}),
    ...(maxIronRuneQ20Pdps !== undefined ? { max_iron_rune_q20_pdps: maxIronRuneQ20Pdps } : {}),
    ...(lockedRuneWarning ? { lockedRuneWarning } : {}),
    quality,
    corrupted,
    ...(sanctified ? { sanctified: true } : {}),
    ...(desecrated && item.desecrated === true ? { desecrated: true } : {}),
    ...(mirrored ? { mirrored: true } : {}),
    ...(enchantMods.length > 0 ? { enchantMods } : {}),
    implicits,
    fracturedMods,
    explicitMods,
    ...(craftedMods.length > 0 ? { craftedMods } : {}),
    desecratedMods,
    ...(runeMods.length > 0 ? { runeMods } : {}),
    ...(socketedRunes.length > 0 ? { socketedRunes } : {}),
    ...(grantedSkills.length > 0 ? { grantedSkills } : {}),
    indexed: typeof listing.indexed === "string" ? listing.indexed : null,
    account: accountObj && typeof accountObj.name === "string" ? accountObj.name : null,
  };
}

export function isTrade2ComplexityError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /too complex|reduce the amount of filters/i.test(msg);
}

function isTrade2LoginLimitHint(detail: string): boolean {
  return /logging in will increase this limit/i.test(detail);
}

function extractTrade2QueryAccount(payload: Record<string, unknown>): string | null {
  const query = payload.query as
    | { filters?: { trade_filters?: { filters?: { account?: unknown } } } }
    | undefined;
  const rawAccount = query?.filters?.trade_filters?.filters?.account;
  if (typeof rawAccount === "string") return rawAccount.trim() || null;
  if (rawAccount && typeof rawAccount === "object" && !Array.isArray(rawAccount)) {
    const input = (rawAccount as { input?: unknown }).input;
    if (typeof input === "string") return input.trim() || null;
  }
  return null;
}

const MULTI_DOMAIN_COLLAPSE_PRIORITY: Record<string, number> = {
  explicit: 0,
  fractured: 1,
  desecrated: 2,
  crafted: 3,
};

function canonicalFilterValueKey(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "object") return JSON.stringify(value);
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(Object.fromEntries(entries));
}

/**
 * Collapses multi-domain `count(min: 1)` OR-groups (and multi-domain `not` entries)
 * produced by `any_mod_source: true`, `include_fractured: true`, or auto-expanded flag mods
 * into compact single-domain filters (preferring `explicit.*`). Single-stat collapsed groups
 * are merged into one `type: "and"` group; multi-stat `count(min: 1)` groups retain OR semantics.
 * Returns `null` if no multi-domain expansions were present to collapse.
 */
export function collapseMultiDomainStatGroups(
  payload: Record<string, unknown>,
): Record<string, unknown> | null {
  const query = payload.query;
  if (!query || typeof query !== "object" || Array.isArray(query)) return null;
  const queryObj = query as Record<string, unknown>;
  if (!Array.isArray(queryObj.stats)) return null;

  let changed = false;
  let existingAndIndex = -1;
  const nextStats: Array<Record<string, unknown>> = [];
  const promotedAndFilters: Array<Record<string, unknown>> = [];

  for (const rawGroup of queryObj.stats) {
    if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) continue;
    const group = rawGroup as Record<string, unknown>;
    const gType = typeof group.type === "string" ? group.type : "and";
    const filters = Array.isArray(group.filters)
      ? (group.filters.filter((f) => f && typeof f === "object" && !Array.isArray(f)) as Array<Record<string, unknown>>)
      : [];

    if (gType === "and") {
      if (existingAndIndex === -1) {
        existingAndIndex = nextStats.length;
        nextStats.push({ ...group, filters: filters.map((f) => ({ ...f })) });
      } else {
        const target = nextStats[existingAndIndex]!;
        const targetFilters = target.filters as Array<Record<string, unknown>>;
        for (const f of filters) {
          targetFilters.push({ ...f });
        }
        changed = true;
      }
      continue;
    }

    const valObj =
      group.value && typeof group.value === "object" && !Array.isArray(group.value)
        ? (group.value as { min?: unknown })
        : undefined;
    const countMin = typeof valObj?.min === "number" && Number.isFinite(valObj.min) ? valObj.min : 1;
    const isCollapsibleCount = gType === "count" && countMin <= 1;
    const isCollapsibleNot = gType === "not";

    if ((!isCollapsibleCount && !isCollapsibleNot) || filters.length < 2) {
      nextStats.push(group);
      continue;
    }

    // Group mod-source filters sharing the same stat hash and value bounds.
    const bucketByKey = new Map<
      string,
      {
        domains: Set<string>;
        bestPriority: number;
        bestFilter: Record<string, unknown>;
        order: number;
        all: Array<{ filter: Record<string, unknown>; order: number }>;
      }
    >();
    const preservedItems: Array<{ filter: Record<string, unknown>; order: number }> = [];
    let groupChanged = false;

    for (let i = 0; i < filters.length; i++) {
      const f = filters[i]!;
      const id = typeof f.id === "string" ? f.id : "";
      const dot = id.indexOf(".");
      const domain = dot > 0 ? id.slice(0, dot).toLowerCase() : "";
      const hash = dot > 0 && dot < id.length - 1 ? id.slice(dot + 1) : "";
      const priority = domain in MULTI_DOMAIN_COLLAPSE_PRIORITY ? MULTI_DOMAIN_COLLAPSE_PRIORITY[domain]! : -1;

      if (priority === -1 || !hash) {
        preservedItems.push({ filter: { ...f }, order: i });
        continue;
      }

      const key = `${hash}::${canonicalFilterValueKey(f.value)}`;
      const existing = bucketByKey.get(key);
      if (!existing) {
        bucketByKey.set(key, {
          domains: new Set([domain]),
          bestPriority: priority,
          bestFilter: { ...f },
          order: i,
          all: [{ filter: { ...f }, order: i }],
        });
      } else {
        existing.all.push({ filter: { ...f }, order: i });
        if (!existing.domains.has(domain)) {
          existing.domains.add(domain);
          groupChanged = true;
        }
        if (priority < existing.bestPriority) {
          existing.bestPriority = priority;
          existing.bestFilter = { ...f };
        }
      }
    }

    if (!groupChanged) {
      nextStats.push(group);
      continue;
    }

    changed = true;
    // Only collapse buckets that actually spanned multiple mod-source domains;
    // keep same-domain duplicates intact to preserve non-domain semantics.
    const dedupedWithOrder: Array<{ filter: Record<string, unknown>; order: number }> = [...preservedItems];
    for (const bucket of bucketByKey.values()) {
      if (bucket.domains.size > 1) {
        dedupedWithOrder.push({ filter: bucket.bestFilter, order: bucket.order });
      } else {
        dedupedWithOrder.push(...bucket.all);
      }
    }
    dedupedWithOrder.sort((a, b) => a.order - b.order);
    const dedupedFilters = dedupedWithOrder.map((entry) => entry.filter);

    if (isCollapsibleCount && dedupedFilters.length === 1) {
      promotedAndFilters.push(dedupedFilters[0]!);
    } else {
      nextStats.push({ ...group, filters: dedupedFilters });
    }
  }

  if (!changed) return null;

  if (promotedAndFilters.length > 0) {
    if (existingAndIndex === -1) {
      nextStats.unshift({ type: "and", filters: promotedAndFilters });
    } else {
      const targetFilters = nextStats[existingAndIndex]!.filters as Array<Record<string, unknown>>;
      const seen = new Set(targetFilters.map((f) => JSON.stringify(f)));
      for (const f of promotedAndFilters) {
        const sig = JSON.stringify(f);
        if (!seen.has(sig)) {
          seen.add(sig);
          targetFilters.push(f);
        }
      }
    }
  }

  return {
    ...payload,
    query: {
      ...queryObj,
      stats: nextStats,
    },
  };
}

function priceToExalted(price: Trade2ItemPrice | null, divineInEx: number): number | null {
  if (!price || !Number.isFinite(price.amount) || price.amount <= 0) return null;
  const cur = price.currency.trim().toLowerCase();
  if (cur === "exalted" || cur === "exalted-orb") return price.amount;
  if (cur === "divine" || cur === "divine-orb") return price.amount * divineInEx;
  if (cur === "chaos" || cur === "chaos-orb") return price.amount;
  if (cur === "annul" || cur === "orb-of-annulment") return price.amount * 5;
  if (cur === "vaal" || cur === "vaal-orb") return price.amount;
  if (cur === "alch" || cur === "orb-of-alchemy" || cur === "regal" || cur === "regal-orb") return price.amount * 0.5;
  if (cur === "mirror" || cur === "mirror-of-kalandra") return price.amount * divineInEx * 500;
  return price.amount;
}

function extractModMagnitude(modText: string): number {
  const rangeMatch = modText.match(/(-?\d+(?:\.\d+)?)\s+to\s+(-?\d+(?:\.\d+)?)/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) return (a + b) / 2;
  }
  const numMatch = modText.match(/-?\d+(?:\.\d+)?/);
  if (numMatch) {
    const v = Number(numMatch[0]);
    if (Number.isFinite(v)) return v;
  }
  return 1;
}

function statHashSuffix(id: string): string {
  const dot = id.indexOf(".");
  return dot >= 0 ? id.slice(dot + 1) : id;
}

function computePseudoStatValue(pseudoId: string, item: Trade2SearchItem): number {
  const allMods = [
    ...item.implicits,
    ...item.fracturedMods,
    ...item.explicitMods,
    ...item.desecratedMods,
    ...(item.runeMods ?? []),
  ];
  let fire = 0;
  let cold = 0;
  let lightning = 0;
  let chaos = 0;
  let allEle = 0;
  let life = 0;
  let es = 0;
  let str = 0;
  let dex = 0;
  let int = 0;
  let allAttr = 0;
  let moveSpeed = 0;

  for (const mod of allMods) {
    const val = extractModMagnitude(mod);
    if (/to all Elemental Resistances/i.test(mod)) {
      allEle += val;
    } else {
      const resMatch = mod.match(/to (.+?) Resistances?\b/i);
      if (resMatch) {
        const what = resMatch[1]!.toLowerCase();
        if (/\bfire\b/.test(what)) fire += val;
        if (/\bcold\b/.test(what)) cold += val;
        if (/\blightning\b/.test(what)) lightning += val;
        if (/\bchaos\b/.test(what)) chaos += val;
      }
    }

    if (/to maximum Life/i.test(mod)) life += val;
    if (/to maximum Energy Shield/i.test(mod)) es += val;
    if (/to all Attributes/i.test(mod)) allAttr += val;
    else if (/to Strength/i.test(mod)) str += val;
    else if (/to Dexterity/i.test(mod)) dex += val;
    else if (/to Intelligence/i.test(mod)) int += val;
    if (/increased Movement Speed/i.test(mod)) moveSpeed += val;
  }

  switch (pseudoId) {
    case "pseudo.pseudo_total_elemental_resistance":
      return fire + cold + lightning + allEle * 3;
    case "pseudo.pseudo_total_resistance":
      return fire + cold + lightning + allEle * 3 + chaos;
    case "pseudo.pseudo_total_fire_resistance":
      return fire + allEle;
    case "pseudo.pseudo_total_cold_resistance":
      return cold + allEle;
    case "pseudo.pseudo_total_lightning_resistance":
      return lightning + allEle;
    case "pseudo.pseudo_total_chaos_resistance":
      return chaos;
    case "pseudo.pseudo_total_all_elemental_resistances":
      return allEle;
    case "pseudo.pseudo_total_life":
      return life;
    case "pseudo.pseudo_total_energy_shield":
      return item.es ?? es;
    case "pseudo.pseudo_total_strength":
      return str + allAttr;
    case "pseudo.pseudo_total_dexterity":
      return dex + allAttr;
    case "pseudo.pseudo_total_intelligence":
      return int + allAttr;
    case "pseudo.pseudo_total_all_attributes":
      return allAttr;
    case "pseudo.pseudo_total_attributes":
      return str + dex + int + allAttr * 3;
    case "pseudo.pseudo_increased_movement_speed":
      return moveSpeed;
    default:
      return 0;
  }
}

export function scoreItemLocally(
  item: Trade2SearchItem,
  weightedFilters: Array<{ id: string; weight: number }>,
  ctx?: { category?: string; base_type?: string; divineInExalted?: number },
): { weighted_score: number; score_per_exalted: number | null } {
  const divineInEx = ctx?.divineInExalted ?? DEFAULT_DIVINE_IN_EX;
  let score = 0;

  const modsByDomain = {
    enchant: item.enchantMods ?? [],
    implicit: item.implicits,
    fractured: item.fracturedMods,
    desecrated: item.desecratedMods,
    rune: item.runeMods ?? [],
    explicit: [...item.fracturedMods, ...item.explicitMods, ...item.desecratedMods],
    all: [
      ...(item.enchantMods ?? []),
      ...item.implicits,
      ...item.fracturedMods,
      ...item.explicitMods,
      ...item.desecratedMods,
      ...(item.runeMods ?? []),
    ],
  };

  for (const wf of weightedFilters) {
    if (!Number.isFinite(wf.weight) || wf.weight === 0) continue;
    if (wf.id.startsWith("pseudo.")) {
      score += computePseudoStatValue(wf.id, item) * wf.weight;
      continue;
    }

    const domain = wf.id.split(".")[0]?.toLowerCase() ?? "explicit";
    const targetSuffix = statHashSuffix(wf.id);
    const pool =
      domain === "enchant"
        ? modsByDomain.enchant
        : domain === "implicit"
          ? modsByDomain.implicit
          : domain === "fractured"
            ? modsByDomain.fractured
            : domain === "desecrated"
              ? modsByDomain.desecrated
              : domain === "rune"
                ? modsByDomain.rune
                : modsByDomain.explicit;

    let matchedSum = 0;
    for (const modLine of pool) {
      const resolved = resolveTrade2StatId(modLine, { category: ctx?.category, base_type: ctx?.base_type });
      if (resolved && statHashSuffix(resolved.id) === targetSuffix) {
        matchedSum += extractModMagnitude(modLine);
      }
    }
    score += matchedSum * wf.weight;
  }

  const roundedScore = Math.round(score * 100) / 100;
  const priceEx = priceToExalted(item.price, divineInEx);
  const scorePerEx =
    priceEx && priceEx > 0 ? Math.round((roundedScore / priceEx) * 100) / 100 : null;
  return { weighted_score: roundedScore, score_per_exalted: scorePerEx };
}

interface WeightedGroupExtract {
  weightedFilters: Array<{ id: string; weight: number }>;
  fallbackPayload: Record<string, unknown>;
  usedBudgetCeilingSort: boolean;
}

function buildUnauthWeightedFallbackPayload(
  payload: Record<string, unknown>,
  maxTerms = 6,
): WeightedGroupExtract | null {
  const query = payload.query as { stats?: Array<Record<string, unknown>>; [k: string]: unknown } | undefined;
  if (!query || !Array.isArray(query.stats)) return null;
  const origWeightGroup = query.stats.find((g) => g.type === "weight" || g.type === "weight2");
  if (!origWeightGroup || !Array.isArray(origWeightGroup.filters)) return null;

  // Keep the original per-stat weights for accurate local scoring, while consolidating
  // unbounded elemental resistance / attribute buckets before dropping any weighted terms.
  const weightedFilters: Array<{ id: string; weight: number }> = [];
  for (const f of origWeightGroup.filters as Array<{ id?: string; value?: { weight?: number } }>) {
    if (typeof f.id === "string") {
      const w = typeof f.value?.weight === "number" && Number.isFinite(f.value.weight) ? f.value.weight : 1;
      weightedFilters.push({ id: f.id, weight: w });
    }
  }

  const consolidated = consolidateTrade2StatBuckets(payload);
  const cQuery = consolidated.query as { stats?: Array<Record<string, unknown>>; [k: string]: unknown };
  const cStats = Array.isArray(cQuery.stats) ? cQuery.stats : query.stats;
  const cWeightGroup = cStats.find((g) => g.type === "weight" || g.type === "weight2");
  const candidateSource = (
    Array.isArray(cWeightGroup?.filters) ? cWeightGroup.filters : origWeightGroup.filters
  ) as Array<{ id?: string; value?: { weight?: number } }>;

  const consolidatedWeights: Array<{ id: string; weight: number }> = [];
  for (const f of candidateSource) {
    if (typeof f.id === "string") {
      const w = typeof f.value?.weight === "number" && Number.isFinite(f.value.weight) ? f.value.weight : 1;
      consolidatedWeights.push({ id: f.id, weight: w });
    }
  }

  const positiveTop = [...consolidatedWeights]
    .filter((f) => f.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, maxTerms)
    .map((f) => ({ id: f.id }));

  const otherGroups = cStats.filter((g) => g.type !== "weight" && g.type !== "weight2");
  const nextStats: Array<Record<string, unknown>> = [...otherGroups];
  if (positiveTop.length > 0) {
    nextStats.push({ type: "count", value: { min: 1 }, filters: positiveTop });
  } else if (nextStats.length === 0) {
    nextStats.push({ type: "and", filters: [] });
  }

  const origSort = (payload.sort as Record<string, "asc" | "desc"> | undefined) ?? { price: "asc" };
  const hasStatgroupSort = Object.keys(origSort).some((k) => k.startsWith("statgroup."));
  const priceFilter = (query.filters as { trade_filters?: { filters?: { price?: { max?: number } } } } | undefined)
    ?.trade_filters?.filters?.price;
  const hasMaxPrice = priceFilter?.max != null && Number.isFinite(Number(priceFilter.max));
  const usedBudgetCeilingSort = hasStatgroupSort && hasMaxPrice;
  const safeSort: Record<string, "asc" | "desc"> = hasStatgroupSort
    ? { price: usedBudgetCeilingSort ? "desc" : "asc" }
    : origSort;

  return {
    weightedFilters,
    usedBudgetCeilingSort,
    fallbackPayload: {
      query: { ...cQuery, stats: nextStats },
      sort: safeSort,
    },
  };
}

function selectFallbackBatchIds(allIds: string[], limit: number, stratifiedBudget: boolean): string[] {
  if (!stratifiedBudget) {
    return allIds.slice(0, limit);
  }
  const batchSize = Math.min(10, allIds.length);
  if (allIds.length <= batchSize) {
    return allIds.slice(0, batchSize);
  }
  // Top-heavy stratified sample: first 6 near the max_price ceiling + 4 evenly spaced across the rest.
  const selectedIndices: number[] = [];
  const headCount = Math.min(6, batchSize);
  for (let i = 0; i < headCount; i++) {
    selectedIndices.push(i);
  }
  const remaining = batchSize - headCount;
  const tailLen = allIds.length - headCount;
  for (let j = 0; j < remaining; j++) {
    const idx = headCount + Math.floor(((j + 0.5) * tailLen) / remaining);
    if (!selectedIndices.includes(idx) && idx < allIds.length) {
      selectedIndices.push(idx);
    }
  }
  return selectedIndices.map((idx) => allIds[idx]!);
}

/** `count` ids spread evenly from the first result to the last. */
function spreadBatchIds(allIds: string[], count: number): string[] {
  const n = Math.min(10, count, allIds.length);
  if (n === allIds.length || n < 2) return allIds.slice(0, n);
  return Array.from({ length: n }, (_, i) => allIds[Math.round((i * (allIds.length - 1)) / (n - 1))]!);
}

async function fetchAndCacheTrade2Allocates(opts: {
  fetchImpl: typeof fetch;
  sleepImpl: (ms: number) => Promise<void>;
  nowImpl: () => number;
  maxRetries: number;
  maxWaitMs: number;
  userAgent: string;
  fallbackUrl: string;
  cacheDir?: string;
  rateLimitStateFile?: string;
  jitterMs?: number;
  noCache?: boolean;
  priority?: Trade2Priority;
  signal?: AbortSignal;
  ipcSocketPath?: string;
}): Promise<void> {
  const now = opts.nowImpl();
  if (!opts.noCache && trade2StatsCacheExpiresAt > now) return;
  if (!opts.noCache && trade2StatsNegativeUntilMs > now) {
    throw new Error(
      `${trade2StatsNegativeReason || "/api/trade2/data/stats failed"}; negative-cached for ${Math.ceil((trade2StatsNegativeUntilMs - now) / 1000)}s more`,
    );
  }

  const diskCached = readTrade2DiskCache<CachedTrade2StatsPayload>(
    TRADE2_STATS_DISK_NAMESPACE,
    TRADE2_STATS_DISK_KEY,
    {
      cacheDir: opts.cacheDir,
      nowImpl: opts.nowImpl,
      noCache: opts.noCache,
    },
  );
  if (
    diskCached &&
    Array.isArray(diskCached.allocates) &&
    Array.isArray(diskCached.dynamicStats) &&
    (diskCached.allocates.length > 0 || diskCached.dynamicStats.length > 0)
  ) {
    if (diskCached.allocates.length > 0) {
      registerTrade2AllocateStats(diskCached.allocates);
    }
    if (diskCached.dynamicStats.length > 0) {
      registerTrade2DynamicStats(diskCached.dynamicStats);
    }
    const remainingExpiresAt =
      typeof diskCached.expiresAt === "number" &&
      Number.isFinite(diskCached.expiresAt) &&
      diskCached.expiresAt > now
        ? diskCached.expiresAt
        : now + TRADE2_STATS_TTL_MS;
    trade2StatsCacheExpiresAt = remainingExpiresAt;
    return;
  }

  if (!opts.noCache && inFlightStatsLoad) {
    await inFlightStatsLoad;
    return;
  }

  const loadPromise = (async () => {
    const statsUrl = `${TRADE2_API_BASE}/data/stats`;
    const recordStatsFailure = (reason: string): void => {
      if (opts.noCache) return;
      trade2StatsNegativeUntilMs = opts.nowImpl() + TRADE2_STATS_NEGATIVE_TTL_MS;
      trade2StatsNegativeReason = reason;
    };
    const tryServeStaleStats = (): boolean => {
      if (opts.noCache) return false;
      const stale = readTrade2DiskCache<CachedTrade2StatsPayload>(
        TRADE2_STATS_STALE_DISK_NAMESPACE,
        TRADE2_STATS_DISK_KEY,
        { cacheDir: opts.cacheDir, nowImpl: opts.nowImpl, noCache: false },
      );
      if (
        stale &&
        Array.isArray(stale.allocates) &&
        Array.isArray(stale.dynamicStats) &&
        (stale.allocates.length > 0 || stale.dynamicStats.length > 0)
      ) {
        if (stale.allocates.length > 0) registerTrade2AllocateStats(stale.allocates);
        if (stale.dynamicStats.length > 0) registerTrade2DynamicStats(stale.dynamicStats);
        trade2StatsCacheExpiresAt = opts.nowImpl() + TRADE2_STATS_NEGATIVE_TTL_MS;
        statsStaleHits++;
        return true;
      }
      return false;
    };
    let res: Response;
    try {
      res = await fetchTrade2WithRateLimit(
        statsUrl,
        {
          method: "GET",
          headers: {
            accept: "application/json",
            "user-agent": opts.userAgent,
          },
        },
        "trade-data-stats",
        opts.fallbackUrl,
        {
          fetchImpl: opts.fetchImpl,
          sleepImpl: opts.sleepImpl,
          nowImpl: opts.nowImpl,
          maxRetries: opts.maxRetries,
          maxWaitMs: opts.maxWaitMs,
          cacheDir: opts.cacheDir,
          rateLimitStateFile: opts.rateLimitStateFile,
          jitterMs: opts.jitterMs,
          priority: opts.priority,
          signal: opts.signal,
          ipcSocketPath: opts.ipcSocketPath,
        },
      );
    } catch (err) {
      if (isAbortLikeError(err, opts.signal)) {
        // Never poison the 60s negative cache on caller cancellation / AbortError.
        throw err;
      }
      if (tryServeStaleStats()) return;
      const msg = err instanceof Error ? err.message : String(err);
      recordStatsFailure(`/api/trade2/data/stats fetch failed (${msg})`);
      throw err;
    }
    if (!res.ok) {
      if (tryServeStaleStats()) return;
      const detail = await readTrade2ErrorMessage(res);
      const msg = `/api/trade2/data/stats upstream failed (${detail})`;
      recordStatsFailure(msg);
      throw new Error(msg);
    }

    let json: {
      result?: Array<{
        entries?: Array<{
          id?: string;
          text?: string;
          option?: { options?: Array<{ id?: number | string; text?: string }> };
        }>;
      }>;
    };
    try {
      json = await readResponseJsonWithCap<typeof json>(res, undefined, "Trade2 /data/stats");
    } catch (err) {
      if (isAbortLikeError(err, opts.signal)) {
        throw err;
      }
      if (tryServeStaleStats()) return;
      const msg = `/api/trade2/data/stats returned invalid JSON (${err instanceof Error ? err.message : String(err)})`;
      recordStatsFailure(msg);
      throw new Error(msg);
    }

    const parsed: Array<{ notable: string; hash: string }> = [];
    const dynamicStats: Array<{ id: string; text: string }> = [];
    for (const group of json.result ?? []) {
      for (const entry of group.entries ?? []) {
        const id = typeof entry.id === "string" ? entry.id : "";
        if (!id) continue;
        if (
          (id === "enchant.stat_2954116742" || id === "explicit.stat_2954116742") &&
          Array.isArray(entry.option?.options)
        ) {
          for (const opt of entry.option.options) {
            if (opt && (typeof opt.id === "number" || typeof opt.id === "string") && typeof opt.text === "string") {
              parsed.push({ notable: opt.text, hash: String(opt.id) });
            }
          }
          continue;
        }
        const directMatch = id.match(/^(?:enchant|explicit)\.stat_2954116742\|(.+)$/i);
        if (directMatch && typeof entry.text === "string") {
          const textMatch = entry.text.match(/^Allocates\s+(.+)$/i);
          parsed.push({
            notable: (textMatch?.[1] ?? entry.text).trim(),
            hash: directMatch[1]!,
          });
          continue;
        }
        if (
          /^(?:explicit|fractured|implicit|enchant)\.stat_448592698$/i.test(id) &&
          Array.isArray(entry.option?.options)
        ) {
          for (const opt of entry.option.options) {
            if (opt && (typeof opt.id === "number" || typeof opt.id === "string") && typeof opt.text === "string") {
              const cleanSkill = opt.text
                .replace(/^\+?#\s+to\s+Level\s+of\s+all\s+/i, "")
                .replace(/\s+Skills$/i, "")
                .trim();
              if (cleanSkill) {
                dynamicStats.push({
                  id: `${id}|${opt.id}`,
                  text: `+# to Level of all ${cleanSkill} Skills`,
                });
              }
            }
          }
          continue;
        }
        if (typeof entry.text === "string" && entry.text.trim()) {
          dynamicStats.push({ id, text: entry.text });
        }
      }
    }

    if (parsed.length > 0) {
      registerTrade2AllocateStats(parsed);
    }
    if (dynamicStats.length > 0) {
      registerTrade2DynamicStats(dynamicStats);
    }
    if (parsed.length > 0 || dynamicStats.length > 0) {
      const expiresAtNow = opts.nowImpl();
      const expiresAt = expiresAtNow + TRADE2_STATS_TTL_MS;
      if (!opts.noCache) {
        trade2StatsCacheExpiresAt = expiresAt;
      }
      const payload: CachedTrade2StatsPayload = { allocates: parsed, dynamicStats, expiresAt };
      writeTrade2DiskCache<CachedTrade2StatsPayload>(
        TRADE2_STATS_DISK_NAMESPACE,
        TRADE2_STATS_DISK_KEY,
        payload,
        TRADE2_STATS_TTL_MS,
        {
          cacheDir: opts.cacheDir,
          nowImpl: opts.nowImpl,
          noCache: opts.noCache,
        },
      );
      writeTrade2DiskCache<CachedTrade2StatsPayload>(
        TRADE2_STATS_STALE_DISK_NAMESPACE,
        TRADE2_STATS_DISK_KEY,
        payload,
        TRADE2_STATS_STALE_TTL_MS,
        {
          cacheDir: opts.cacheDir,
          nowImpl: opts.nowImpl,
          noCache: opts.noCache,
        },
      );
    }
  })();

  if (opts.noCache) {
    await loadPromise;
    return;
  }

  inFlightStatsLoad = loadPromise;
  try {
    await loadPromise;
  } finally {
    if (inFlightStatsLoad === loadPromise) {
      inFlightStatsLoad = null;
    }
  }
}

/**
 * Ensures the live Trade2 `/data/stats` catalog is loaded and registered into `url.ts` (cached 24h in memory and on disk).
 */
export async function ensureTrade2StatsLoaded(options?: Trade2SearchOptions): Promise<void> {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") return;
  await fetchAndCacheTrade2Allocates({
    fetchImpl,
    sleepImpl: options?.sleepImpl ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
    nowImpl: options?.nowImpl ?? Date.now,
    maxRetries: options?.maxRetries ?? DEFAULT_MAX_RETRIES,
    maxWaitMs: options?.maxWaitMs ?? DEFAULT_TOOL_MAX_WAIT_MS,
    userAgent: resolveUserAgent(options?.userAgent),
    fallbackUrl: `${TRADE2_API_BASE}/data/stats`,
    cacheDir: options?.cacheDir,
    rateLimitStateFile: options?.rateLimitStateFile,
    jitterMs: options?.jitterMs,
    noCache: options?.noCache,
    priority: options?.priority,
    signal: options?.signal,
    ipcSocketPath: options?.ipcSocketPath,
  });
}

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function truncateErrorDetail(raw: string, maxLen = 160): string {
  const collapsed = raw.replace(/\s+/g, " ").trim();
  if (!collapsed) return "";
  return collapsed.length > maxLen ? `${collapsed.slice(0, maxLen - 1).trimEnd()}…` : collapsed;
}

function extractUpstreamErrorDetail(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed) as {
      error?: { message?: unknown; code?: unknown } | string;
      message?: unknown;
      reason?: unknown;
      error_description?: unknown;
      errors?: unknown;
    };
    if (parsed && typeof parsed === "object") {
      if (parsed.error && typeof parsed.error === "object" && typeof parsed.error.message === "string") {
        const msg = truncateErrorDetail(parsed.error.message);
        if (msg) return msg;
      }
      if (typeof parsed.error === "string") {
        const msg = truncateErrorDetail(parsed.error);
        if (msg) return msg;
      }
      for (const candidate of [parsed.message, parsed.reason, parsed.error_description]) {
        if (typeof candidate === "string") {
          const msg = truncateErrorDetail(candidate);
          if (msg) return msg;
        }
      }
      if (Array.isArray(parsed.errors) && parsed.errors.length > 0) {
        const msgs = parsed.errors
          .map((entry) => {
            if (typeof entry === "string") return entry.trim();
            if (entry && typeof entry === "object" && typeof (entry as { message?: unknown }).message === "string") {
              return (entry as { message: string }).message.trim();
            }
            return "";
          })
          .filter(Boolean)
          .slice(0, 2);
        if (msgs.length > 0) return truncateErrorDetail(msgs.join("; "));
      }
    }
    return null;
  } catch {
    if (/<html|<!doctype|<title|<h1/i.test(trimmed)) {
      const titleMatch = trimmed.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const h1Match = trimmed.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      const rawHeading = titleMatch?.[1] ?? h1Match?.[1] ?? "";
      const cleaned = truncateErrorDetail(decodeBasicHtmlEntities(rawHeading.replace(/<[^>]+>/g, " ")));
      return cleaned || null;
    }
    const plain = truncateErrorDetail(trimmed);
    return plain || null;
  }
}

async function readTrade2ErrorMessage(res: Response): Promise<string> {
  const text = await readResponseTextWithCap(res, 256 * 1024, "Trade2 error response").catch(() => "");
  const detail = extractUpstreamErrorDetail(text) ?? (res.statusText?.trim() || null);
  return detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`;
}

export interface FetchTrade2ItemsOptions extends Trade2SearchOptions {
  /** Query ID from `/api/trade2/search` (appended as `?query=<queryId>`). */
  queryId?: string;
  /** Browser fallback URL included in structured errors. */
  fallbackUrl?: string;
  /** Whether to omit POESESSID session cookie. */
  anonymous?: boolean;
}

export interface FetchTrade2ItemsWithMetaResult {
  items: Trade2SearchItem[];
  /** Oldest input freshness across all resolved items (live, memory_cache, or disk_cache). */
  freshness: InputFreshness;
}

/**
 * Fetches item payloads for Trade2 listing IDs while preserving cache-origin freshness metadata.
 * 1. Resolves any cached IDs from memory LRU + persistent per-ID disk cache first.
 * 2. Deduplicates in-flight IDs across concurrent callers.
 * 3. Packs ONLY missing IDs into batches of up to 10 per `/api/trade2/fetch` request.
 */
export async function fetchTrade2ItemsWithMeta(
  ids: string[],
  opts: FetchTrade2ItemsOptions = {},
): Promise<FetchTrade2ItemsWithMetaResult> {
  const uniqueIds: string[] = [];
  const seenInput = new Set<string>();
  for (const rawId of ids) {
    const id = typeof rawId === "string" ? rawId.trim() : "";
    if (!id || seenInput.has(id)) continue;
    seenInput.add(id);
    uniqueIds.push(id);
  }
  const nowImpl = opts.nowImpl ?? Date.now;
  if (uniqueIds.length === 0) {
    const now = nowImpl();
    return { items: [], freshness: makeInputFreshness(now, now, "live") };
  }

  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleepImpl = opts.sleepImpl ?? defaultSleep;
  const userAgent = resolveUserAgent(opts.userAgent);
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  const maxWaitMs = opts.maxWaitMs ?? DEFAULT_TOOL_MAX_WAIT_MS;
  const skipCacheRead = Boolean(opts.bypassCache || opts.noCache);
  const skipCacheWrite = Boolean(opts.noCache);
  const fetchItemTtlMs =
    opts.fetchCacheTtlMs !== undefined
      ? getTrade2FetchCacheTtlMs(opts.fetchCacheTtlMs)
      : opts.cacheTtlMs !== undefined
        ? Math.max(0, Math.trunc(opts.cacheTtlMs))
        : getTrade2FetchCacheTtlMs();
  const fallbackUrl = opts.fallbackUrl ?? TRADE2_WEB_BASE;

  const resolvedById = new Map<string, Trade2SearchItem>();
  const itemFreshnessSamples: InputFreshness[] = [];
  const missingIds: string[] = [];

  for (const id of uniqueIds) {
    if (!skipCacheRead && fetchItemTtlMs > 0) {
      const now = nowImpl();
      const memHit = lruGet(fetchItemCache, id);
      if (memHit && memHit.expiresAt > now) {
        statsCacheHits++;
        resolvedById.set(id, { ...memHit.item });
        itemFreshnessSamples.push(makeInputFreshness(memHit.savedAt, now, "memory_cache"));
        continue;
      }
      if (memHit) fetchItemCache.delete(id);

      const diskHit = readTrade2DiskCacheWithMeta<Trade2SearchItem>("fetch-item", id, {
        cacheDir: opts.cacheDir,
        nowImpl,
        noCache: opts.noCache,
      });
      if (diskHit) {
        statsCacheHits++;
        const savedAt = Number.isFinite(diskHit.savedAt) ? diskHit.savedAt : now;
        lruSet(
          fetchItemCache,
          id,
          { expiresAt: now + fetchItemTtlMs, savedAt, item: diskHit.value },
          MAX_FETCH_ITEM_CACHE_ENTRIES,
        );
        resolvedById.set(id, { ...diskHit.value });
        itemFreshnessSamples.push(makeInputFreshness(savedAt, now, "disk_cache"));
        continue;
      }
    }
    missingIds.push(id);
  }

  const inFlightPromises: Array<{ id: string; promise: Promise<Trade2SearchItem | null> }> = [];
  const toFetchIds: string[] = [];

  if (!skipCacheRead) {
    for (const id of missingIds) {
      const existing = inFlightFetchItems.get(id);
      if (existing) {
        statsDeduped++;
        inFlightPromises.push({ id, promise: existing });
      } else {
        toFetchIds.push(id);
      }
    }
  } else {
    toFetchIds.push(...missingIds);
  }

  statsCacheMisses += toFetchIds.length;
  const requestedIdSet = new Set(uniqueIds);
  const unmatchedFetchedItems: Trade2SearchItem[] = [];

  const chunks: Array<{
    batchIds: string[];
    resolve: (map: Map<string, Trade2SearchItem>) => void;
    reject: (err: unknown) => void;
    settled: boolean;
  }> = [];

  for (let offset = 0; offset < toFetchIds.length; offset += MAX_FETCH_BATCH_SIZE) {
    const batchIds = toFetchIds.slice(offset, offset + MAX_FETCH_BATCH_SIZE);
    let resolveChunk!: (map: Map<string, Trade2SearchItem>) => void;
    let rejectChunk!: (err: unknown) => void;
    const batchPromise = new Promise<Map<string, Trade2SearchItem>>((resolve, reject) => {
      resolveChunk = resolve;
      rejectChunk = reject;
    });
    // Prevent unhandled rejection when later chunks are cancelled after an earlier chunk fails.
    batchPromise.catch(() => {});

    const chunk = {
      batchIds,
      resolve: resolveChunk,
      reject: rejectChunk,
      settled: false,
    };
    chunks.push(chunk);

    if (!skipCacheRead) {
      for (const id of batchIds) {
        const itemPromise = batchPromise
          .then((batchMap) => batchMap.get(id) ?? null)
          .finally(() => {
            if (inFlightFetchItems.get(id) === itemPromise) {
              inFlightFetchItems.delete(id);
            }
          });
        inFlightFetchItems.set(id, itemPromise);
        // Prevent unhandled rejections when a sequential chunk fails and no secondary caller awaits this ID.
        itemPromise.catch(() => {});
      }
    }
  }

  // Process /fetch/ chunks sequentially so a 429 or circuit error on chunk 1 stops chunks 2..N immediately.
  let batchErr: unknown = null;
  let hasBatchErr = false;
  for (let c = 0; c < chunks.length; c++) {
    const chunk = chunks[c]!;
    const { batchIds } = chunk;
    const querySuffix = opts.queryId ? `?query=${encodeURIComponent(opts.queryId)}` : "";
    const fetchUrl = `${TRADE2_API_BASE}/fetch/${batchIds.map(encodeURIComponent).join(",")}${querySuffix}`;

    try {
      const fetchRes = await fetchTrade2WithRateLimit(
        fetchUrl,
        {
          method: "GET",
          headers: {
            accept: "application/json",
            "user-agent": userAgent,
          },
        },
        POLICY_TRADE_FETCH,
        fallbackUrl,
        {
          fetchImpl,
          sleepImpl,
          nowImpl,
          maxRetries,
          maxWaitMs,
          anonymous: opts.anonymous,
          cacheDir: opts.cacheDir,
          rateLimitStateFile: opts.rateLimitStateFile,
          jitterMs: opts.jitterMs,
          priority: opts.priority,
          signal: opts.signal,
          ipcSocketPath: opts.ipcSocketPath,
        },
      );

      if (!fetchRes.ok) {
        const detail = await readTrade2ErrorMessage(fetchRes);
        throw new Error(`PoE2 Trade2 fetch failed (${detail}). Open search directly in browser: ${fallbackUrl}`);
      }

      const fetchJson = await readResponseJsonWithCap<{ result?: unknown }>(fetchRes, undefined, "Trade2 /fetch");
      const batchMap = new Map<string, Trade2SearchItem>();
      if (Array.isArray(fetchJson.result)) {
        for (let idx = 0; idx < fetchJson.result.length; idx++) {
          const normalized = normalizeTrade2Item(fetchJson.result[idx]);
          if (!normalized) continue;
          const itemId = normalized.id || batchIds[idx] || "";
          const item = itemId && normalized.id !== itemId ? { ...normalized, id: itemId } : normalized;
          if (!itemId || !requestedIdSet.has(itemId)) {
            if (!itemId) continue;
            const slotId = batchIds[idx];
            if (slotId && requestedIdSet.has(slotId) && !batchMap.has(slotId)) {
              batchMap.set(slotId, { ...item, id: slotId });
            }
            continue;
          }
          batchMap.set(itemId, item);
          const fetchedNow = nowImpl();
          itemFreshnessSamples.push(makeInputFreshness(fetchedNow, fetchedNow, "live"));
          if (!skipCacheWrite && fetchItemTtlMs > 0) {
            lruSet(
              fetchItemCache,
              itemId,
              { expiresAt: fetchedNow + fetchItemTtlMs, savedAt: fetchedNow, item },
              MAX_FETCH_ITEM_CACHE_ENTRIES,
            );
            writeTrade2DiskCache("fetch-item", itemId, item, fetchItemTtlMs, {
              cacheDir: opts.cacheDir,
              nowImpl,
              noCache: opts.noCache,
            });
          }
        }
      }
      chunk.settled = true;
      chunk.resolve(batchMap);
      for (const [id, item] of batchMap.entries()) {
        resolvedById.set(id, { ...item });
      }
    } catch (err) {
      hasBatchErr = true;
      batchErr = err;
      for (let k = c; k < chunks.length; k++) {
        const rem = chunks[k]!;
        if (!rem.settled) {
          rem.settled = true;
          rem.reject(err);
        }
      }
      break;
    }
  }

  if (hasBatchErr) {
    throw batchErr;
  }

  await Promise.all(
    inFlightPromises.map(async ({ id, promise }) => {
      const item = await promise;
      if (item) resolvedById.set(id, { ...item });
    }),
  );

  const ordered: Trade2SearchItem[] = [];
  for (const id of uniqueIds) {
    const item = resolvedById.get(id);
    if (item) ordered.push(item);
  }
  if (unmatchedFetchedItems.length > 0) {
    ordered.push(...unmatchedFetchedItems);
  }
  const finalNow = nowImpl();
  const freshness =
    pickOldestInputFreshness(itemFreshnessSamples) ?? makeInputFreshness(finalNow, finalNow, "live");
  return { items: ordered, freshness };
}

/**
 * Fetches item payloads for Trade2 listing IDs.
 * 1. Resolves any cached IDs from memory LRU + persistent per-ID disk cache first.
 * 2. Deduplicates in-flight IDs across concurrent callers.
 * 3. Packs ONLY missing IDs into batches of up to 10 per `/api/trade2/fetch` request.
 */
export async function fetchTrade2Items(
  ids: string[],
  opts: FetchTrade2ItemsOptions = {},
): Promise<Trade2SearchItem[]> {
  return (await fetchTrade2ItemsWithMeta(ids, opts)).items;
}

function normalizeNameForSuggest(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function bigramsOf(s: string): Map<string, number> {
  const out = new Map<string, number>();
  for (let i = 0; i < s.length - 1; i++) {
    const bg = s.slice(i, i + 2);
    out.set(bg, (out.get(bg) ?? 0) + 1);
  }
  return out;
}

/** Top fuzzy matches for a mistyped base/item name (token Jaccard + character bigram Dice). */
export function suggestTrade2Names(raw: string, pool: Iterable<string>, limit = 3): string[] {
  const q = normalizeNameForSuggest(raw);
  if (!q) return [];
  const qTokens = new Set(q.split(" ").filter(Boolean));
  const qBg = bigramsOf(q.replace(/ /g, ""));
  const scored: Array<{ name: string; score: number }> = [];
  for (const name of pool) {
    const norm = normalizeNameForSuggest(name);
    if (!norm) continue;
    const nTokens = norm.split(" ").filter(Boolean);
    const set = new Set(nTokens);
    let inter = 0;
    for (const t of qTokens) if (set.has(t)) inter++;
    const union = new Set([...qTokens, ...set]).size || 1;
    const tj = inter / union;
    const nBg = bigramsOf(norm.replace(/ /g, ""));
    let bgCommon = 0;
    for (const [bg, count] of qBg) bgCommon += Math.min(count, nBg.get(bg) ?? 0);
    const dice = (2 * bgCommon) / ((q.replace(/ /g, "").length - 1 || 1) + (norm.replace(/ /g, "").length - 1 || 1));
    const score = 0.45 * tj + 0.55 * dice;
    if (score > 0.15) scored.push({ name, score });
  }
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return scored.slice(0, Math.max(0, limit)).map((s) => s.name);
}

const CANONICAL_TABLET_BASES = new Set([
  "Abyss Tablet",
  "Breach Tablet",
  "Delirium Tablet",
  "Expedition Logbook",
  "Expedition Tablet",
  "Irradiated Tablet",
  "Overseer Tablet",
  "Ritual Tablet",
  "Temple Tablet",
]);

const LIVE_CATALOG_NON_GEAR_LABELS: Record<string, string> = {
  lineagesupportgems: "Lineage Support Gem",
  currency: "currency",
  fragments: "fragment",
  runes: "rune/soul core",
  essences: "essence",
  ultimatum: "Ultimatum",
  ritual: "Ritual/Omen",
  vaultkeys: "vault key",
  breach: "Breach",
  abyss: "Abyss",
  uncutgems: "uncut gem",
  delirium: "Delirium",
  idol: "Idol",
  incursion: "Incursion",
  sanctum: "Sanctum",
  expedition: "Expedition",
};

const liveCatalogNonGearCache = new Map<string, Map<string, { name: string; category: string }>>();

function findLiveCatalogNonGearMatch(
  raw: string,
  dataPath?: string,
): { name: string; category: string } | null {
  const folded = foldForNameMatch(raw);
  if (!folded) return null;
  const cacheKey = dataPath ?? "__bundled__";
  let index = liveCatalogNonGearCache.get(cacheKey);
  if (!index) {
    index = new Map();
    const candidates = [
      ...(dataPath ? [join(dataPath, "live-catalog-1.0.json")] : []),
      resolveDataPath("live-catalog-1.0.json"),
      resolve(process.cwd(), "data", "live-catalog-1.0.json"),
      resolve(process.cwd(), "packages/exile-mcp/data", "live-catalog-1.0.json"),
    ];
    for (const candidate of candidates) {
      if (!existsSync(candidate)) continue;
      try {
        const parsed = JSON.parse(readFileSync(candidate, "utf8")) as {
          categories?: Record<string, unknown>;
        };
        const cats = parsed?.categories;
        if (cats && typeof cats === "object") {
          for (const category of Object.keys(LIVE_CATALOG_NON_GEAR_LABELS)) {
            const list = cats[category];
            if (!Array.isArray(list)) continue;
            for (const item of list) {
              if (typeof item !== "string" || !item.trim()) continue;
              const key = foldForNameMatch(item);
              if (key && !index.has(key)) {
                index.set(key, { name: item, category });
              }
            }
          }
          break;
        }
      } catch {
        // Ignore unreadable/malformed catalog snapshot and try next candidate
      }
    }
    liveCatalogNonGearCache.set(cacheKey, index);
  }
  return index.get(folded) ?? null;
}

function normalizeTrade2InputText(raw: string): string {
  return raw
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function foldForNameMatch(raw: string): string {
  return normalizeTrade2InputText(raw)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function loadBasesSafe(dataPath?: string): Record<string, unknown> {
  try {
    return loadBasesPack10(dataPath).bases;
  } catch {
    return {};
  }
}

function loadUniquesSafe(dataPath?: string): Array<{ n: string; b?: string }> {
  try {
    const pack = loadEntitiesPack10(dataPath);
    return Array.isArray(pack.uniques) ? pack.uniques : [];
  } catch {
    return [];
  }
}

function findMatchingUnique(raw: string, dataPath?: string): { n: string; b?: string } | null {
  const folded = foldForNameMatch(raw);
  if (!folded) return null;
  for (const u of loadUniquesSafe(dataPath)) {
    if (foldForNameMatch(u.n) === folded) return u;
  }
  return null;
}

function findCanonicalBaseInPack(raw: string, bases: Record<string, unknown>): string | null {
  const normalized = normalizeTrade2InputText(raw);
  if (!normalized) return null;
  if (CANONICAL_TABLET_BASES.has(normalized)) return normalized;
  if (Object.prototype.hasOwnProperty.call(bases, normalized)) return normalized;
  const lower = normalized.toLowerCase();
  for (const key of CANONICAL_TABLET_BASES) {
    if (key.toLowerCase() === lower) return key;
  }
  for (const key of Object.keys(bases)) {
    if (key.toLowerCase() === lower) return key;
  }
  const canonical = canonicalizeTrade2BaseType(normalized);
  const effective = canonical.baseType ?? normalized;
  if (effective !== normalized) {
    if (CANONICAL_TABLET_BASES.has(effective)) return effective;
    if (Object.prototype.hasOwnProperty.call(bases, effective)) return effective;
  }
  return null;
}

function findEmbeddedBaseType(raw: string, baseNames: string[]): string | null {
  const normalizedLower = normalizeTrade2InputText(raw).toLowerCase();
  if (!normalizedLower) return null;
  const inputWords = normalizedLower.split(" ").filter(Boolean).length;
  if (inputWords < 2) return null;
  let bestSuffix: string | null = null;
  let bestSub: string | null = null;
  for (const name of baseNames) {
    const nameLower = name.toLowerCase();
    if (!nameLower || nameLower === normalizedLower || nameLower.length >= normalizedLower.length) continue;
    if (normalizedLower.endsWith(` ${nameLower}`)) {
      if (!bestSuffix || name.length > bestSuffix.length) bestSuffix = name;
      continue;
    }
    if (nameLower.length >= 6 && normalizedLower.includes(` ${nameLower} `)) {
      if (!bestSub || name.length > bestSub.length) bestSub = name;
    }
  }
  return bestSuffix ?? bestSub;
}

function buildUnknownBaseTypeHint(rawBaseType: string, dataPath?: string): string {
  const normalized = normalizeTrade2InputText(rawBaseType);
  if (!normalized) {
    return "Verify the exact PoE2 base type name, or filter with category instead of base_type.";
  }
  const bases = loadBasesSafe(dataPath);
  const baseNames = [...Object.keys(bases), ...CANONICAL_TABLET_BASES];
  const parts: string[] = [];

  const matchedUnique = findMatchingUnique(normalized, dataPath);
  if (matchedUnique) {
    const baseNote = matchedUnique.b ? ` (base_type: "${matchedUnique.b}")` : "";
    parts.push(`"${normalized}" is a unique item name — pass unique_name: "${matchedUnique.n}"${baseNote} instead of base_type.`);
  }

  const nonGearMatch = matchedUnique ? null : findLiveCatalogNonGearMatch(normalized, dataPath);
  if (nonGearMatch) {
    const label = LIVE_CATALOG_NON_GEAR_LABELS[nonGearMatch.category] ?? nonGearMatch.category;
    const isExactSpecialType = nonGearMatch.category === "lineagesupportgems";
    const desc = isExactSpecialType ? `a ${label}` : `a ${label} item`;
    return `"${nonGearMatch.name}" is ${desc}, not an equipment base type — check its live price with poe2_prices_live or trade it via poe2_trade_exchange instead of base_type.`;
  }

  const embedded = findEmbeddedBaseType(normalized, baseNames);
  if (embedded) {
    parts.push(`Drop magic/rare affixes and pass exact base_type "${embedded}".`);
  }

  const lowerNorm = normalized.toLowerCase();
  const suggestions = suggestTrade2Names(
    normalized,
    baseNames.filter((name) => name.toLowerCase() !== lowerNorm),
    3,
  );
  if (suggestions.length > 0) {
    parts.push(`Did you mean ${suggestions.map((s) => `"${s}"`).join(", ")}?`);
  }

  parts.push(
    `Pass an exact base name (no affixes), a unique's name as unique_name, or filter by category (e.g. "weapon.bow", "armour.chest", "accessory.ring", "flask.life") instead of base_type.`,
  );
  return parts.join(" ");
}

function buildUnknownItemNameHint(rawUniqueName: string, dataPath?: string): string {
  const normalized = normalizeTrade2InputText(rawUniqueName);
  if (!normalized) {
    return "Verify the exact PoE2 unique item name, or use base_type / category for non-unique items.";
  }
  const bases = loadBasesSafe(dataPath);
  const parts: string[] = [];

  const matchedBase = findCanonicalBaseInPack(normalized, bases);
  if (matchedBase) {
    parts.push(`"${normalized}" is an item base type, not a unique name — pass base_type: "${matchedBase}" instead of unique_name.`);
  } else {
    const embedded = findEmbeddedBaseType(normalized, [...Object.keys(bases), ...CANONICAL_TABLET_BASES]);
    if (embedded) {
      parts.push(`If searching a magic/rare item, drop affixes and pass base_type: "${embedded}" instead of unique_name.`);
    }
  }

  const uniqueNames = loadUniquesSafe(dataPath).map((u) => u.n);
  const foldedNorm = foldForNameMatch(normalized);
  const suggestions = suggestTrade2Names(
    normalized,
    uniqueNames.filter((name) => foldForNameMatch(name) !== foldedNorm),
    3,
  );
  if (suggestions.length > 0) {
    parts.push(`Did you mean ${suggestions.map((s) => `"${s}"`).join(", ")}?`);
  }

  parts.push(
    `Verify the exact PoE2 unique name (some uniques were renamed in PoE2 1.0 or only exist in PoE 1), or use base_type / category instead of unique_name.`,
  );
  return parts.join(" ");
}

function canonicalizeUniqueName(
  rawUniqueName: string,
  dataPath?: string,
): { name: string; error?: string } {
  const normalized = normalizeTrade2InputText(rawUniqueName);
  if (!normalized) return { name: "" };
  const matchedUnique = findMatchingUnique(normalized, dataPath);
  if (matchedUnique) {
    return { name: matchedUnique.n };
  }
  const bases = loadBasesSafe(dataPath);
  const matchedBase = findCanonicalBaseInPack(normalized, bases);
  if (matchedBase) {
    return {
      name: normalized,
      error:
        `Unknown PoE2 unique name "${normalized}": "${matchedBase}" is an item base type, not a unique name. ` +
        `Pass base_type: "${matchedBase}" instead of unique_name. ` +
        `poe2_trade_url can still build the query without searching.`,
    };
  }
  return { name: normalized };
}

function validateTrade2BaseType(baseType: string, dataPath?: string): { canonical?: string; error: string | null } {
  const normalized = normalizeTrade2InputText(baseType);
  if (!normalized) return { error: null };
  const { bases } = loadBasesPack10(dataPath);
  const matchedBase = findCanonicalBaseInPack(normalized, bases);
  if (matchedBase) return { canonical: matchedBase, error: null };
  const hint = buildUnknownBaseTypeHint(normalized, dataPath);
  return {
    error:
      `Unknown PoE2 item base type "${normalized}": refusing to POST a search that GGG would reject. ` +
      `${hint} poe2_trade_url can still build the query without searching.`,
  };
}

function dropUnresolvedStatFilters(params: Trade2LiveSearchParams, unresolved: Set<string>): Trade2LiveSearchParams {
  const strip = (list: unknown): unknown => {
    if (!Array.isArray(list)) return list;
    const kept = list.filter((entry: unknown) => {
      if (typeof entry === "string") {
        const trimmed = entry.trim();
        return !unresolved.has(trimmed) && !unresolved.has(entry);
      }
      if (entry && typeof entry === "object") {
        const obj = entry as Record<string, unknown>;
        for (const key of ["text", "id", "stat", "query"]) {
          const v = obj[key];
          if (typeof v === "string" && (unresolved.has(v) || unresolved.has(v.trim()))) return false;
        }
        const id = obj.id;
        if (typeof id === "string") {
          for (const u of unresolved) {
            if (u === id || u.startsWith(`${id}|`) || u.startsWith(`${id} `)) return false;
          }
        }
      }
      return true;
    });
    return kept.length === list.length ? list : kept;
  };
  const next: Trade2LiveSearchParams = { ...params };
  if (params.stats !== undefined) next.stats = strip(params.stats) as Trade2LiveSearchParams["stats"];
  if (params.any_stats !== undefined) next.any_stats = strip(params.any_stats) as Trade2LiveSearchParams["any_stats"];
  if (params.weighted_stats !== undefined) next.weighted_stats = strip(params.weighted_stats) as Trade2LiveSearchParams["weighted_stats"];
  if (params.exclude_stats !== undefined) next.exclude_stats = strip(params.exclude_stats) as Trade2LiveSearchParams["exclude_stats"];
  if (Array.isArray(params.stat_groups)) {
    next.stat_groups = params.stat_groups.map((g) => ({
      ...g,
      filters: strip(g.filters) as typeof g.filters,
    }));
  }
  return next;
}

/** Deep-clone a Trade2 search payload (plain JSON) for the zero-result relaxation ladder. */
function cloneTrade2Payload(payload: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
}

function trade2PayloadQuery(payload: Record<string, unknown>): Record<string, unknown> | null {
  const q = payload.query;
  return q && typeof q === "object" && !Array.isArray(q) ? (q as Record<string, unknown>) : null;
}

const RELAXABLE_FILTER_BUCKETS = ["type_filters", "equipment_filters"] as const;

function shouldRelaxRangeBound(bound: unknown): boolean {
  if (typeof bound !== "number" || !Number.isFinite(bound)) return false;
  // Preserve small integer floors (e.g. +4 to Level of Skills) during range relaxation.
  return !Number.isInteger(bound) || Math.abs(bound) >= 10;
}

function softenMinBound(bound: unknown): number | undefined {
  if (typeof bound !== "number" || !Number.isFinite(bound) || bound <= 1) return undefined;
  if (!shouldRelaxRangeBound(bound)) return undefined;
  const scaled = Math.max(1, Math.floor(bound * 0.8));
  return scaled < bound ? scaled : undefined;
}

/**
 * Zero-result ladder step 1 (`stat_ranges_soft`): scale numeric `min` bounds down by ~20%
 * (floored, keeping `min >= 1`) on stat filter values (weights and `max` kept) and on type/equipment
 * numeric filters, while preserving small integer floors (`< 10`, e.g. `+4` to Level of Skills).
 * Price/trade filters are never relaxed.
 */
export function relaxTrade2QueryStatRangesSoft(payload: Record<string, unknown>): Record<string, unknown> {
  const next = cloneTrade2Payload(payload);
  const q = trade2PayloadQuery(next);
  if (!q) return next;
  if (Array.isArray(q.stats)) {
    for (const group of q.stats) {
      if (!group || typeof group !== "object") continue;
      const filters = (group as Record<string, unknown>).filters;
      if (!Array.isArray(filters)) continue;
      for (const f of filters) {
        if (!f || typeof f !== "object") continue;
        const obj = f as Record<string, unknown>;
        const value = obj.value;
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const v = value as Record<string, unknown>;
          const softened = softenMinBound(v.min);
          if (softened !== undefined) v.min = softened;
        }
      }
    }
  }
  const filters = q.filters;
  if (filters && typeof filters === "object" && !Array.isArray(filters)) {
    for (const bucket of RELAXABLE_FILTER_BUCKETS) {
      const b = (filters as Record<string, unknown>)[bucket];
      const inner = b && typeof b === "object" ? (b as Record<string, unknown>).filters : undefined;
      if (!inner || typeof inner !== "object" || Array.isArray(inner)) continue;
      for (const v of Object.values(inner as Record<string, unknown>)) {
        if (!v || typeof v !== "object" || Array.isArray(v)) continue;
        const obj = v as Record<string, unknown>;
        const softened = softenMinBound(obj.min);
        if (softened !== undefined) obj.min = softened;
      }
    }
  }
  return next;
}

/**
 * Zero-result ladder step 2 (`stat_ranges`): strip numeric min/max bounds from stat filter values
 * (weights kept so weighted groups stay weighted) and from type/equipment numeric filters (ilvl, quality,
 * dps, armour, ...), while keeping small integer bounds (`< 10`, e.g. `+4` to Level of Skills).
 * Price/trade filters are never relaxed: a budget cap is the user's, not a mistake.
 * Returns a new payload; unchanged when there is no range to relax.
 */
export function relaxTrade2QueryStatRanges(payload: Record<string, unknown>): Record<string, unknown> {
  const next = cloneTrade2Payload(payload);
  const q = trade2PayloadQuery(next);
  if (!q) return next;
  if (Array.isArray(q.stats)) {
    for (const group of q.stats) {
      if (!group || typeof group !== "object") continue;
      const filters = (group as Record<string, unknown>).filters;
      if (!Array.isArray(filters)) continue;
      for (const f of filters) {
        if (!f || typeof f !== "object") continue;
        const obj = f as Record<string, unknown>;
        const value = obj.value;
        if (value && typeof value === "object" && !Array.isArray(value)) {
          const v = { ...(value as Record<string, unknown>) };
          if (shouldRelaxRangeBound(v.min)) delete v.min;
          if (shouldRelaxRangeBound(v.max)) delete v.max;
          if (Object.keys(v).length > 0) obj.value = v;
          else delete obj.value;
        }
      }
    }
  }
  const filters = q.filters;
  if (filters && typeof filters === "object" && !Array.isArray(filters)) {
    for (const bucket of RELAXABLE_FILTER_BUCKETS) {
      const b = (filters as Record<string, unknown>)[bucket];
      const inner = b && typeof b === "object" ? (b as Record<string, unknown>).filters : undefined;
      if (!inner || typeof inner !== "object" || Array.isArray(inner)) continue;
      for (const v of Object.values(inner as Record<string, unknown>)) {
        if (!v || typeof v !== "object" || Array.isArray(v)) continue;
        const obj = v as Record<string, unknown>;
        if (shouldRelaxRangeBound(obj.min)) delete obj.min;
        if (shouldRelaxRangeBound(obj.max)) delete obj.max;
      }
    }
  }
  return next;
}

const RARE_JEWEL_BASE_MAP: Record<string, "Ruby" | "Sapphire" | "Emerald"> = {
  ruby: "Ruby",
  sapphire: "Sapphire",
  emerald: "Emerald",
};

function foldJewelModText(raw: string): string {
  return raw
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/\((?:local|global)\)/gi, "")
    .replace(/\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?/g, "#")
    .replace(/#+/g, "#")
    .replace(/\+\s*(?=#)/g, "")
    .replace(/[.,;:]+$/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function detectRareJewelPrefixOverflow(
  baseType: string | undefined,
  rarity: Trade2SearchParams["rarity"],
  fullPayload: Record<string, unknown>,
  resolvedStats: readonly ResolvedTrade2Stat[],
  dataPath?: string,
): { jewelBase: "Ruby" | "Sapphire" | "Emerald"; prefixCount: number; prefixNames: string[] } | null {
  if (!baseType) return null;
  if (rarity === "magic" || rarity === "normal" || rarity === "unique") return null;
  const jewelBase = RARE_JEWEL_BASE_MAP[baseType.trim().toLowerCase()];
  if (!jewelBase) return null;
  const q = trade2PayloadQuery(fullPayload);
  if (!q || !Array.isArray(q.stats)) return null;

  let spec;
  try {
    spec = loadBundledModPools(dataPath).classes?.[jewelBase];
  } catch {
    return null;
  }
  if (!spec || !Array.isArray(spec.tiers)) return null;

  const prefixTexts = new Set<string>();
  const suffixTexts = new Set<string>();
  for (const tier of spec.tiers) {
    for (const r of tier.ranges ?? []) {
      if (typeof r.text !== "string") continue;
      const folded = foldJewelModText(r.text);
      if (!folded) continue;
      if (tier.side === "prefix") prefixTexts.add(folded);
      else if (tier.side === "suffix") suffixTexts.add(folded);
    }
  }
  if (prefixTexts.size === 0) return null;

  const textById = new Map<string, string>();
  for (const r of resolvedStats) {
    if (r.id && r.text) {
      if (/prefix modifier allowed/i.test(r.text)) return null;
      textById.set(r.id, r.text);
    }
    for (const tid of r.ids ?? []) {
      if (tid && r.text) textById.set(tid, r.text);
    }
  }

  const matchedIds = new Set<string>();
  const matchedNames: string[] = [];
  for (const group of q.stats) {
    if (!group || typeof group !== "object") continue;
    const g = group as Record<string, unknown>;
    if (g.type !== "and") continue;
    if (!Array.isArray(g.filters)) continue;
    for (const f of g.filters) {
      if (!f || typeof f !== "object") continue;
      const id = (f as Record<string, unknown>).id;
      if (typeof id !== "string" || matchedIds.has(id)) continue;
      const text = textById.get(id) ?? resolveTrade2StatId(id)?.text;
      if (!text) continue;
      const folded = foldJewelModText(text);
      if (prefixTexts.has(folded) && !suffixTexts.has(folded)) {
        matchedIds.add(id);
        matchedNames.push(text);
      }
    }
  }

  if (matchedIds.size < 3) return null;
  return { jewelBase, prefixCount: matchedIds.size, prefixNames: matchedNames };
}

/** Zero-result ladder step 3 (`stat_set`): drop every stat group (AND/COUNT/NOT/weight), keeping base/type/trade filters. */
export function relaxTrade2QueryStatSet(payload: Record<string, unknown>): Record<string, unknown> {
  const next = cloneTrade2Payload(payload);
  const q = trade2PayloadQuery(next);
  if (!q || !Array.isArray(q.stats)) return next;
  q.stats = [{ type: "and", filters: [] }];
  return next;
}

/** True when the query explicitly caps Energy Shield at 0 (`equipment_filters.filters.es.max === 0`). */
function hasZeroEsMaxConstraint(payload: Record<string, unknown>): boolean {
  const q = trade2PayloadQuery(payload);
  if (!q) return false;
  const filters = q.filters;
  if (!filters || typeof filters !== "object" || Array.isArray(filters)) return false;
  const eq = (filters as Record<string, unknown>).equipment_filters;
  const inner = eq && typeof eq === "object" && !Array.isArray(eq) ? (eq as Record<string, unknown>).filters : undefined;
  if (!inner || typeof inner !== "object" || Array.isArray(inner)) return false;
  const es = (inner as Record<string, unknown>).es;
  if (!es || typeof es !== "object" || Array.isArray(es)) return false;
  return (es as Record<string, unknown>).max === 0;
}

/** True when the payload constrains stats or stat ranges (used to decide if relaxing the base type is meaningful). */
function payloadHasStatOrRangeConstraint(payload: Record<string, unknown>): boolean {
  const q = trade2PayloadQuery(payload);
  if (!q) return false;
  for (const group of Array.isArray(q.stats) ? q.stats : []) {
    const filters = group && typeof group === "object" ? (group as Record<string, unknown>).filters : undefined;
    if (Array.isArray(filters) && filters.length > 0) return true;
  }
  const filters = q.filters;
  if (filters && typeof filters === "object" && !Array.isArray(filters)) {
    for (const bucket of RELAXABLE_FILTER_BUCKETS) {
      const b = (filters as Record<string, unknown>)[bucket];
      const inner = b && typeof b === "object" ? (b as Record<string, unknown>).filters : undefined;
      if (inner && typeof inner === "object" && !Array.isArray(inner) && Object.keys(inner).length > 0) return true;
    }
  }
  return false;
}

/** Zero-result ladder step 4 (`base_type`): drop the base type / unique name constraint (query.type, query.name). */
export function relaxTrade2QueryBaseType(payload: Record<string, unknown>): Record<string, unknown> {
  const next = cloneTrade2Payload(payload);
  const q = trade2PayloadQuery(next);
  if (!q) return next;
  delete q.type;
  delete q.name;
  return next;
}

/**
 * Executes a live PoE2 Trade2 search (`POST /api/trade2/search/poe2/:league`)
 * and fetches the top `limit` (1-10) item listings (`GET /api/trade2/fetch/:ids?query=:id`),
 * reusing `buildTrade2SearchUrl` for verified stat resolution and query construction.
 */
export async function searchTrade2(
  params: Trade2LiveSearchParams,
  opts: Trade2SearchOptions = {},
): Promise<Trade2SearchResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleepImpl = opts.sleepImpl ?? defaultSleep;
  const nowImpl = opts.nowImpl ?? Date.now;
  const userAgent = resolveUserAgent(opts.userAgent);
  const cacheTtlMs = opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  const maxWaitMs = opts.maxWaitMs ?? clampTrade2MaxWaitMs(params.max_wait_ms) ?? DEFAULT_TOOL_MAX_WAIT_MS;
  const softTimeoutMs = opts.softTimeoutMs ?? clampTrade2SoftTimeoutMs(params.soft_timeout_ms);
  // The relaxation ladder is opt-in at the core-search level (the MCP tool turns it on by default):
  // callers like comp pricing already run their own progressive relaxation and count POSTs.
  const recoverZeroResults = opts.zeroResultRecovery ?? params.zero_result_recovery ?? false;
  const skipCacheRead = Boolean(opts.bypassCache || opts.noCache);
  const skipCacheWrite = Boolean(opts.noCache);

  const rawLimit = params.limit;
  let limit = 5;
  const extraWarnings: string[] = [];
  if (rawLimit !== undefined && rawLimit !== null) {
    const num = Number(rawLimit);
    if (Number.isFinite(num)) {
      const truncated = Math.trunc(num);
      if (truncated > 10) {
        extraWarnings.push(`Requested limit ${truncated} was capped at 10 (PoE2 Trade2 fetch batch limit).`);
      } else if (truncated < 1) {
        extraWarnings.push(`Requested limit ${truncated} was clamped to 1.`);
      }
      limit = Math.min(10, Math.max(1, truncated));
    }
  }

  const effectiveParams: Trade2LiveSearchParams = { ...params };
  if (params.base_type && params.base_type.trim()) {
    const baseCheck = validateTrade2BaseType(params.base_type, opts.dataPath);
    if (baseCheck.error) throw new Error(baseCheck.error);
    effectiveParams.base_type = baseCheck.canonical ?? normalizeTrade2InputText(params.base_type);
  }
  if (params.unique_name && params.unique_name.trim()) {
    const uniqueCheck = canonicalizeUniqueName(params.unique_name, opts.dataPath);
    if (uniqueCheck.error) throw new Error(uniqueCheck.error);
    effectiveParams.unique_name = uniqueCheck.name;
  }

  let built = buildTrade2SearchUrl(effectiveParams, opts.defaultLeague);
  // Raw IDs are only verifiable against the live stats list, so load it for those too.
  const hasUnverifiedRawId = (built.resolved_stats ?? []).some((r) => r.matchType === "id" && r.text === r.input);
  let statsFailure: string | null = null;
  let statsError: unknown = null;
  if ((built.unresolved_stats ?? []).length > 0 || (hasUnverifiedRawId && !hasTrade2DynamicStats())) {
    try {
      await fetchAndCacheTrade2Allocates({
        fetchImpl,
        sleepImpl,
        nowImpl,
        maxRetries,
        maxWaitMs,
        userAgent,
        fallbackUrl: built.url,
        cacheDir: opts.cacheDir,
        rateLimitStateFile: opts.rateLimitStateFile,
        jitterMs: opts.jitterMs,
        noCache: opts.noCache,
        priority: opts.priority,
        signal: opts.signal,
        ipcSocketPath: opts.ipcSocketPath,
      });
      built = buildTrade2SearchUrl(effectiveParams, opts.defaultLeague);
    } catch (err) {
      statsError = err;
      statsFailure = err instanceof Error ? err.message : String(err);
    }
  }

  let unresolvedBeforeSearch = built.unresolved_stats ?? [];
  if (unresolvedBeforeSearch.length > 0 && effectiveParams.drop_unresolved === true) {
    const dropped = [...unresolvedBeforeSearch];
    built = buildTrade2SearchUrl(dropUnresolvedStatFilters(effectiveParams, new Set(dropped)), opts.defaultLeague);
    unresolvedBeforeSearch = built.unresolved_stats ?? [];
    if (unresolvedBeforeSearch.length === 0) {
      extraWarnings.push(
        `Dropped unresolved stat filter(s) because drop_unresolved=true: ${dropped.map((s) => `"${s}"`).join(", ")}. The search is loosened without them.`,
      );
    }
  }
  // Running without an unresolved filter returns unrelated listings, so fail before any network call.
  if (unresolvedBeforeSearch.length > 0) {
    const candidates: Record<string, Trade2StatCandidate[]> = {};
    for (const unresolved of unresolvedBeforeSearch) {
      const list = getTrade2StatCandidates(unresolved, 3);
      if (list.length > 0) candidates[unresolved] = list;
    }
    const candidateText = Object.entries(candidates)
      .map(
        ([rawStat, list]) =>
          `"${rawStat}" → ${list.map((c) => `"${c.text}" (${c.id}, score ${c.score.toFixed(2)})`).join("; ")}`,
      )
      .join(" | ");
    const hasRawIds = unresolvedBeforeSearch.some((s) => /^[a-z]+\.(?:stat|pseudo)_/i.test(s));
    const missingSkillNames = unresolvedBeforeSearch
      .map((s) => extractSkillLevelOptionQuery(s))
      .filter((s): s is string => s !== null);
    const skillOptionNote =
      missingSkillNames.length > 0
        ? `Skill option(s) ${missingSkillNames.map((n) => `"${n}"`).join(", ")} were not found in Trade2's explicit.stat_448592698 ("+# to Level of all # Skills") option table (Prism of Belief only supports skills present in that option list; ascendancy/weapon-granted skills or newly added skills without a Trade2 option entry cannot be filtered). `
        : "";
    const rawIdNote = hasRawIds
      ? statsFailure
        ? `Raw stat IDs could not be verified because /api/trade2/data/stats failed to load (${statsFailure}). `
        : "Raw stat IDs listed here are not in the live Trade2 stats list. "
      : "";
    const statsFailureNote = statsFailure
      ? `/api/trade2/data/stats could not be loaded (${statsFailure}), so stat filters could not be resolved against live data. `
      : "";
    const candidatesNote = candidateText ? `Closest Trade2 stats: ${candidateText}. ` : "";
    const baseMessage =
      `Trade2 search not run: could not resolve stat filter(s) ${unresolvedBeforeSearch.map((s) => `"${s}"`).join(", ")}. ` +
      `${statsFailureNote}${rawIdNote}${skillOptionNote}${candidatesNote}` +
      "Searching without them would return unrelated listings. Reword each stat to its Trade2 text " +
      '(e.g. "+# to Level of all Ice Shot Skills") or pass its raw Trade2 stat ID (e.g. "explicit.stat_448592698|61"). ' +
      "poe2_trade_url builds the query without searching.";
    if (statsFailure) {
      const reqErr = statsError instanceof Trade2RequestError ? statsError : null;
      throw new Trade2StatsUnavailableError(baseMessage, {
        unresolvedStats: unresolvedBeforeSearch,
        statsFailure,
        ...(reqErr?.status !== undefined ? { status: reqErr.status } : {}),
        ...(reqErr?.retryAfterSec !== undefined ? { retryAfterSec: reqErr.retryAfterSec } : {}),
        ...(reqErr?.policy ? { policy: reqErr.policy } : {}),
        fallbackUrl: built.url,
      });
    }
    throw new Trade2UnresolvedStatsError(baseMessage, {
      unresolvedStats: unresolvedBeforeSearch,
      candidates,
      fallbackUrl: built.url,
    });
  }
  const league = built.league;
  const fullPayload = built.query;
  const hasWeightGroup =
    Array.isArray((fullPayload.query as { stats?: Array<{ type?: string }> })?.stats) &&
    (fullPayload.query as { stats: Array<{ type?: string }> }).stats.some(
      (g) => g.type === "weight" || g.type === "weight2",
    );
  const sortResolved = resolveTrade2Sort(params.sort, hasWeightGroup ? 0 : -1);
  const qTradeUrl = `${TRADE2_WEB_BASE}/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(fullPayload))}`;
  const fallbackUrl = sortResolved.option !== "price_asc" || hasWeightGroup ? qTradeUrl : built.url;
  const warnings = [...new Set([...(built.warnings ?? []), ...extraWarnings])];
  const resolvedStats = built.resolved_stats ?? [];
  const unresolvedStats = built.unresolved_stats ?? [];

  // Anonymous POST /api/trade2/search rejects every `type: "weight"` query with HTTP 400 ("Query is too complex").
  // Signed in, send the full query. Otherwise, or if GGG refuses it, send a `count: { min: 1 }` fallback of the top
  // positive weighted terms and score & re-rank locally.
  let initialCookie = getTrade2SessionCookie({ nowImpl });
  let anonymous = initialCookie === null;
  let weightedExtract: WeightedGroupExtract | null = null;

  const cloneResult = (
    res: Trade2SearchResult,
    cached: boolean,
    freshnessOpts?: { savedAt?: number; source?: FreshnessSource; listing?: InputFreshness },
  ): Trade2SearchResult => {
    const now = nowImpl();
    let listing = freshnessOpts?.listing;
    if (!listing) {
      const priorListingMs = res.provenance.freshness?.listing?.fetchedAt
        ? Date.parse(res.provenance.freshness.listing.fetchedAt)
        : NaN;
      const fallbackSavedAt = Date.parse(res.provenance.fetchedAt);
      const cacheSavedAt =
        freshnessOpts?.savedAt !== undefined && Number.isFinite(freshnessOpts.savedAt)
          ? freshnessOpts.savedAt
          : Number.isFinite(fallbackSavedAt)
            ? fallbackSavedAt
            : now;
      const effectiveSavedAt = Number.isFinite(priorListingMs)
        ? Math.min(cacheSavedAt, priorListingMs)
        : cacheSavedAt;
      const source: FreshnessSource =
        freshnessOpts?.source ??
        (cached ? "memory_cache" : (res.provenance.freshness?.listing?.source ?? "live"));
      listing = makeInputFreshness(effectiveSavedAt, now, source);
    }
    const freshness = buildPriceFreshness({ listing });
    const { freshness_note: _prevNote, ...rest } = res;
    return {
      ...rest,
      items: res.items.map((item) => ({ ...item })),
      warnings: [...res.warnings],
      resolved_stats: [...res.resolved_stats],
      unresolved_stats: [...res.unresolved_stats],
      ...(freshness.anyCached ? { freshness_note: freshness.note } : {}),
      provenance: { ...res.provenance, cached, freshness },
    };
  };

  const canonicalizeCacheValue = (value: unknown, parentKey?: string): unknown => {
    if (typeof value === "string") return value.trim();
    if (value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      const mapped = value
        .map((entry) => canonicalizeCacheValue(entry))
        .filter((entry) => entry !== undefined);
      if (
        parentKey === "filters" &&
        mapped.length > 1 &&
        mapped.every((entry) => entry !== null && typeof entry === "object" && !Array.isArray(entry) && "id" in entry)
      ) {
        mapped.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      }
      return mapped;
    }
    const entries = Object.keys(value as Record<string, unknown>).sort();
    const out: Record<string, unknown> = {};
    for (const k of entries) {
      const rawV = (value as Record<string, unknown>)[k];
      if (rawV === undefined) continue;
      const canonV = canonicalizeCacheValue(rawV, k);
      if (canonV === undefined) continue;
      if (Array.isArray(canonV) && canonV.length === 0) continue;
      if (
        canonV !== null &&
        typeof canonV === "object" &&
        !Array.isArray(canonV) &&
        Object.keys(canonV as Record<string, unknown>).length === 0
      ) {
        continue;
      }
      out[k] = canonV;
    }
    return out;
  };
  const excludedBases =
    params.exclude_base_types?.map((b) => b.trim().toLowerCase()).filter(Boolean).sort() ?? [];
  const makeSearchCacheKey = (signedIn: boolean) =>
    JSON.stringify(
      canonicalizeCacheValue({
        league: league.trim().toLowerCase(),
        fullPayload,
        limit,
        spread: Boolean(params.spread_sample),
        zero_result_recovery: Boolean(recoverZeroResults),
        ...(excludedBases.length > 0 ? { excludeBaseTypes: excludedBases } : {}),
        signedIn,
      }),
    );
  const cacheKey = makeSearchCacheKey(!anonymous);
  const diskCacheTtlMs = getTrade2SearchCacheTtlMs(opts.cacheTtlMs);
  if (!skipCacheRead && cacheTtlMs > 0) {
    const hit = lruGet(searchCache, cacheKey);
    if (hit && hit.expiresAt > nowImpl()) {
      statsCacheHits++;
      return cloneResult(hit.result, true, { savedAt: hit.savedAt, source: "memory_cache" });
    }
    if (hit) searchCache.delete(cacheKey);

    const diskHit = readTrade2DiskCacheWithMeta<Trade2SearchResult>("search", cacheKey, {
      cacheDir: opts.cacheDir,
      nowImpl,
      noCache: opts.noCache,
    });
    if (diskHit) {
      statsCacheHits++;
      const savedAt = Number.isFinite(diskHit.savedAt) ? diskHit.savedAt : nowImpl();
      lruSet(
        searchCache,
        cacheKey,
        { expiresAt: nowImpl() + cacheTtlMs, savedAt, result: diskHit.value },
        MAX_CACHE_ENTRIES,
      );
      return cloneResult(diskHit.value, true, { savedAt, source: "disk_cache" });
    }
  }

  if (!skipCacheRead) {
    const existing = inFlightSearches.get(cacheKey);
    if (existing) {
      statsDeduped++;
      const shared = await existing;
      const listing = shared.provenance.freshness?.listing
        ? refreshInputFreshness(shared.provenance.freshness.listing, nowImpl(), "memory_cache")
        : undefined;
      return cloneResult(shared, true, { listing, source: "memory_cache" });
    }
  }

  const executeSearch = async (): Promise<Trade2SearchResult> => {
  statsCacheMisses++;
  const searchUrl = `${TRADE2_API_BASE}/search/poe2/${encodeURIComponent(league)}`;
  const postSearchRaw = (
    payload: Record<string, unknown>,
    overridePriority?: Trade2Priority,
    overrideSignal?: AbortSignal,
  ) =>
    fetchTrade2WithRateLimit(
      searchUrl,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "user-agent": userAgent,
        },
        body: JSON.stringify(payload),
      },
      POLICY_TRADE_SEARCH,
      fallbackUrl,
      {
        fetchImpl,
        sleepImpl,
        nowImpl,
        maxRetries,
        maxWaitMs,
        anonymous,
        cacheDir: opts.cacheDir,
        rateLimitStateFile: opts.rateLimitStateFile,
        jitterMs: opts.jitterMs,
        priority: overridePriority ?? opts.priority ?? "P0",
        signal: overrideSignal ?? opts.signal,
        ipcSocketPath: opts.ipcSocketPath,
      },
    );
  const effectiveSoftTimeoutMs = softTimeoutMs ?? DEFAULT_SOFT_TIMEOUT_MS;
  const postSearch = (payload: Record<string, unknown>, overridePriority?: Trade2Priority) => {
    if (!(effectiveSoftTimeoutMs > 0)) {
      return postSearchRaw(payload, overridePriority, opts.signal);
    }
    const timeoutController = new AbortController();
    const { signal: combinedSignal, cleanup: cleanupCombined } = combineAbortSignals(
      opts.signal,
      timeoutController.signal,
      0,
    );
    const timeoutErr = new Trade2SoftTimeoutError(`soft timeout after ${effectiveSoftTimeoutMs}ms`, {
      softTimeoutMs: effectiveSoftTimeoutMs,
      fallbackUrl,
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = postSearchRaw(payload, overridePriority, combinedSignal);
    return Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timeoutController.abort(timeoutErr);
          reject(timeoutErr);
        }, effectiveSoftTimeoutMs);
        timer.unref?.();
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
      cleanupCombined();
    });
  };
  const parseTimeoutMsFromError = (err: Error, fallbackMs: number): number => {
    const m = err.message.match(/timed out after (\d+)ms/i);
    if (m) {
      const parsed = Number(m[1]);
      if (Number.isFinite(parsed) && parsed > 0) return parsed;
    }
    return fallbackMs;
  };
  const readStaleResult = (): { value: Trade2SearchResult; savedAt: number } | null => {
    if (opts.noCache) return null;
    const now = nowImpl();
    const diskHit =
      readTrade2DiskCacheWithMeta<Trade2SearchResult>(TRADE2_SEARCH_STALE_DISK_NAMESPACE, cacheKey, {
        cacheDir: opts.cacheDir,
        nowImpl,
        noCache: false,
      }) ??
      readTrade2DiskCacheWithMeta<Trade2SearchResult>("search", cacheKey, {
        cacheDir: opts.cacheDir,
        nowImpl,
        noCache: false,
      });
    const memHit = lruGet(searchStaleCache, cacheKey);
    const validMemHit =
      memHit && memHit.expiresAt > now && now - memHit.savedAt <= TRADE2_SEARCH_STALE_DISK_TTL_MS
        ? memHit
        : null;
    if (memHit && !validMemHit) {
      searchStaleCache.delete(cacheKey);
    }
    const freshMemHit = validMemHit ? null : lruGet(searchCache, cacheKey);
    const memCandidate =
      validMemHit ??
      (freshMemHit && now - freshMemHit.savedAt <= TRADE2_SEARCH_STALE_DISK_TTL_MS ? freshMemHit : null);
    if (diskHit && memCandidate) {
      return memCandidate.savedAt >= diskHit.savedAt
        ? { value: memCandidate.result, savedAt: memCandidate.savedAt }
        : { value: diskHit.value, savedAt: diskHit.savedAt };
    }
    if (diskHit) return { value: diskHit.value, savedAt: diskHit.savedAt };
    if (memCandidate) return { value: memCandidate.result, savedAt: memCandidate.savedAt };
    return null;
  };
  const tryStaleFallback = (reason: string): Trade2SearchResult | null => {
    const staleHit = readStaleResult();
    if (!staleHit) return null;
    statsStaleHits++;
    const stale = staleHit.value;
    const partial = cloneResult(stale, true, { savedAt: staleHit.savedAt, source: "stale_cache" });
    partial.partial = true;
    partial.warnings = [
      `${reason}; returned cached results (partial, fetched ${stale.provenance?.fetchedAt ?? "earlier"}).`,
      ...(partial.warnings ?? []),
    ];
    return partial;
  };
  const getFallbackReasonForError = (err: unknown): string | null => {
    if (err instanceof Trade2SoftTimeoutError) {
      return `Live search timed out after ${err.softTimeoutMs}ms`;
    }
    if (err instanceof Error && err.name === "TimeoutError") {
      const timeoutMs = parseTimeoutMsFromError(err, effectiveSoftTimeoutMs);
      return `Live search timed out after ${timeoutMs}ms`;
    }
    if (err instanceof Trade2RequestError && err.code === "rate_limited") {
      return `Live search is rate limited${err.retryAfterSec !== undefined ? ` (retry after ~${err.retryAfterSec}s)` : ""}`;
    }
    if (
      err instanceof Trade2RequestError &&
      err.code === "http_error" &&
      (isTransientGatewayStatus(err.status) || err.queue?.circuit === "gateway")
    ) {
      return `Live search hit upstream gateway error (HTTP ${err.status}${err.retryAfterSec !== undefined ? `; retry after ~${err.retryAfterSec}s` : ""})`;
    }
    return null;
  };
  const runPostSearchWithFallback = async (
    payload: Record<string, unknown>,
  ): Promise<{ res: Response; partial?: Trade2SearchResult }> => {
    try {
      return { res: await postSearch(payload) };
    } catch (err) {
      const reason = getFallbackReasonForError(err);
      if (reason) {
        const partial = tryStaleFallback(reason);
        if (partial) return { res: new Response(null, { status: 200 }), partial };
      }
      if (err instanceof Trade2SoftTimeoutError || (err instanceof Error && err.name === "TimeoutError")) {
        const timeoutMs =
          err instanceof Trade2SoftTimeoutError
            ? err.softTimeoutMs
            : parseTimeoutMsFromError(err, effectiveSoftTimeoutMs);
        throw new Trade2SoftTimeoutError(
          `PoE2 Trade2 search timed out after ${timeoutMs}ms and no cached result was available. Try again or open search directly in browser: ${fallbackUrl}`,
          { softTimeoutMs: timeoutMs, fallbackUrl },
        );
      }
      throw err;
    }
  };
  const useFallback = (reason: string): Record<string, unknown> => {
    weightedExtract = buildUnauthWeightedFallbackPayload(fullPayload, 6);
    if (!weightedExtract) return fullPayload;
    const terms = Math.min(6, weightedExtract.weightedFilters.filter((f) => f.weight > 0).length);
    const strategy = weightedExtract.usedBudgetCeilingSort ? "sampled near max_price ceiling via price:desc" : "sampled via price:asc";
    warnings.push(
      `${reason}; queried top ${terms} positive weighted mods via count>=1 fallback (${strategy}), scored & re-ranked results locally, and preserved the full weighted search in trade_url / full_weighted_trade_url.`,
    );
    return weightedExtract.fallbackPayload;
  };

  let activePayload: Record<string, unknown> =
    anonymous && hasWeightGroup
      ? useFallback(
          'Unauthenticated PoE2 Trade2 API rejects type:"weight" queries ("Query is too complex"; set EXILE_MCP_POESESSID to run them signed in)',
        )
      : fullPayload;
  const initialPost = await runPostSearchWithFallback(activePayload);
  if (initialPost.partial) return initialPost.partial;
  let searchRes: Response = initialPost.res;

  let fellBackFromSignedIn = false;
  let collapsedMultiDomain = false;
  let expiredSessionWarning: string | null = null;
  if (!anonymous && (searchRes.status === 401 || searchRes.status === 403)) {
    const rejectedCookie = initialCookie;
    markTrade2SessionInvalid(rejectedCookie, nowImpl());
    const fallbackCookie = getTrade2SessionCookie({ nowImpl });
    if (fallbackCookie && fallbackCookie !== rejectedCookie) {
      initialCookie = fallbackCookie;
      warnings.push(
        "GGG rejected the EXILE_MCP_POESESSID session (expired or invalid); retried using fallback OS keyring session.",
      );
      const keyringRetryPost = await runPostSearchWithFallback(activePayload);
      if (keyringRetryPost.partial) return keyringRetryPost.partial;
      searchRes = keyringRetryPost.res;
      if (searchRes.status === 401 || searchRes.status === 403) {
        markTrade2SessionInvalid(fallbackCookie, nowImpl());
        initialCookie = null;
        anonymous = true;
        fellBackFromSignedIn = true;
        warnings.push(
          "GGG also rejected the fallback OS keyring POESESSID session (expired or invalid); searched anonymously.",
        );
        activePayload = hasWeightGroup ? useFallback('Anonymous Trade2 rejects type:"weight" queries') : fullPayload;
        const anonRetryPost = await runPostSearchWithFallback(activePayload);
        if (anonRetryPost.partial) return anonRetryPost.partial;
        searchRes = anonRetryPost.res;
      }
    } else {
      initialCookie = null;
      anonymous = true;
      fellBackFromSignedIn = true;
      warnings.push("GGG rejected the EXILE_MCP_POESESSID session (expired or invalid); searched anonymously.");
      activePayload = hasWeightGroup ? useFallback('Anonymous Trade2 rejects type:"weight" queries') : fullPayload;
      const retryPost = await runPostSearchWithFallback(activePayload);
      if (retryPost.partial) return retryPost.partial;
      searchRes = retryPost.res;
    }
  }

  if (!searchRes.ok) {
    let detail = await readTrade2ErrorMessage(searchRes);
    if (searchRes.status === 400 && isTrade2LoginLimitHint(detail)) {
      if (!anonymous && initialCookie !== null) {
        markTrade2SessionInvalid(initialCookie, nowImpl());
        initialCookie = null;
        anonymous = true;
        fellBackFromSignedIn = true;
        expiredSessionWarning =
          "Configured EXILE_MCP_POESESSID was rejected/expired by GGG (request ran under anonymous limits); refresh your POESESSID cookie.";
        warnings.push(expiredSessionWarning);
      } else if (!fellBackFromSignedIn && anonymous && isTrade2SessionMarkedInvalid(undefined, nowImpl())) {
        expiredSessionWarning =
          "Configured EXILE_MCP_POESESSID was rejected/expired by GGG (request ran under anonymous limits); refresh your POESESSID cookie.";
        warnings.push(expiredSessionWarning);
      }
    }
    if (hasWeightGroup && !weightedExtract && isTrade2ComplexityError(detail)) {
      const beforeComplexity = estimateTrade2QueryComplexity(fullPayload);
      const consolidatedPayload = consolidateTrade2StatBuckets(fullPayload);
      const afterComplexity = estimateTrade2QueryComplexity(consolidatedPayload);
      if (afterComplexity.score < beforeComplexity.score) {
        activePayload = consolidatedPayload;
        const consolPost = await runPostSearchWithFallback(consolidatedPayload);
        if (consolPost.partial) return consolPost.partial;
        searchRes = consolPost.res;
        detail = searchRes.ok ? "" : await readTrade2ErrorMessage(searchRes);
        if (searchRes.ok) {
          warnings.push(
            "Consolidated unbounded elemental resistance/attribute buckets into pseudo totals to satisfy Trade2 query complexity limits.",
          );
        }
      }
      if (!searchRes.ok && isTrade2ComplexityError(detail)) {
        activePayload = useFallback("GGG refused the signed-in weighted query as too complex");
        const fbPost = await runPostSearchWithFallback(activePayload);
        if (fbPost.partial) return fbPost.partial;
        searchRes = fbPost.res;
        detail = searchRes.ok ? "" : await readTrade2ErrorMessage(searchRes);
      }
    }
    const simpler = weightedExtract && isTrade2ComplexityError(detail) ? buildUnauthWeightedFallbackPayload(fullPayload, 3) : null;
    if (simpler) {
      activePayload = simpler.fallbackPayload;
      const simplerPost = await runPostSearchWithFallback(simpler.fallbackPayload);
      if (simplerPost.partial) return simplerPost.partial;
      searchRes = simplerPost.res;
      detail = searchRes.ok ? "" : await readTrade2ErrorMessage(searchRes);
      if (searchRes.ok) warnings.push("Simplified fallback query further (top 3 weighted stats) to fit unauthenticated API complexity cap.");
    }
    if (!searchRes.ok && !collapsedMultiDomain && isTrade2ComplexityError(detail)) {
      const collapsed = collapseMultiDomainStatGroups(activePayload);
      if (collapsed) {
        collapsedMultiDomain = true;
        activePayload = collapsed;
        const collapsedPost = await runPostSearchWithFallback(collapsed);
        if (collapsedPost.partial) return collapsedPost.partial;
        searchRes = collapsedPost.res;
        detail = searchRes.ok ? "" : await readTrade2ErrorMessage(searchRes);
        if (searchRes.ok) {
          warnings.push(
            "GGG Trade2 rejected multi-domain OR-groups as too complex (anonymous/unauthenticated limit); automatically retried using compact explicit filters. Refresh EXILE_MCP_POESESSID for full multi-domain/weighted queries.",
          );
        }
      }
    }
    if (!searchRes.ok) {
      if (searchRes.status >= 500) {
        const partial = tryStaleFallback(`Live search failed (${detail})`);
        if (partial) return partial;
      }
      const hint = /unknown item base type/i.test(detail)
        ? buildUnknownBaseTypeHint(effectiveParams.base_type ?? params.base_type ?? "", opts.dataPath)
        : /unknown item name/i.test(detail)
          ? buildUnknownItemNameHint(effectiveParams.unique_name ?? params.unique_name ?? "", opts.dataPath)
          : "";
      const accountFilter = extractTrade2QueryAccount(fullPayload);
      const accountAuthNote =
        accountFilter &&
        anonymous &&
        !expiredSessionWarning &&
        searchRes.status === 400 &&
        (isTrade2LoginLimitHint(detail) || isTrade2ComplexityError(detail))
          ? ` Account-filtered searches (trade_filters.account = "${accountFilter}") hit GGG's anonymous query-complexity limit without a signed-in session. Configure POESESSID via \`exile-mcp auth login\` (OS keyring) or EXILE_MCP_POESESSID, add narrower filters (e.g. base_type/category), or open the link in a signed-in browser.`
          : "";
      const sessionNote = expiredSessionWarning ? ` ${expiredSessionWarning}` : "";
      throw new Trade2RequestError(
        `PoE2 Trade2 search failed (${detail}).${hint ? ` ${hint}` : ""}${accountAuthNote}${sessionNote} Open search directly in browser: ${fallbackUrl}`,
        {
          code: "http_error",
          status: searchRes.status,
          policy: POLICY_TRADE_SEARCH,
          fallbackUrl,
        },
      );
    }
  }
  // Assigned inside useFallback, which TypeScript cannot follow.
  const usedFallback = weightedExtract as WeightedGroupExtract | null;

  const searchJson = await readResponseJsonWithCap<{
    id?: string;
    total?: number;
    result?: unknown;
    error?: { message?: string };
  }>(searchRes, undefined, "Trade2 /search");
  if (searchJson.error?.message) {
    throw new Error(`PoE2 Trade2 search error (${searchJson.error.message}). Open search directly in browser: ${fallbackUrl}`);
  }

  let queryId = typeof searchJson.id === "string" ? searchJson.id : "";
  const originalTotal = typeof searchJson.total === "number" && Number.isFinite(searchJson.total) ? searchJson.total : 0;
  let total = originalTotal;
  let allIds = Array.isArray(searchJson.result)
    ? searchJson.result.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];

  // Zero-result recovery ladder (opt out with zero_result_recovery: false). Each step is a separate follow-up
  // search and never rewrites the caller's query silently: soften min bounds (~20% down) -> strip stat ranges ->
  // drop the stat set -> drop the base type; the first step with listings wins and the relaxed payload is
  // returned under `recovery`.
  const recoveryAttempts: Array<{ step: Trade2ZeroResultStep; total: number }> = [];
  let recoveryApplied: Trade2ZeroResultStep | null = null;
  let recoveryPayload: Record<string, unknown> | null = null;
  let recoveryNote: string | null = null;
  if (recoverZeroResults && (total === 0 || allIds.length === 0)) {
    const sentPayload = (collapsedMultiDomain ? activePayload : (usedFallback?.fallbackPayload ?? fullPayload)) as Record<string, unknown>;
    const ladder: Array<{ step: Trade2ZeroResultStep; payload: Record<string, unknown> }> = [];
    const softRangesPayload = relaxTrade2QueryStatRangesSoft(sentPayload);
    if (JSON.stringify(softRangesPayload) !== JSON.stringify(sentPayload)) {
      ladder.push({ step: "stat_ranges_soft", payload: softRangesPayload });
    }
    const rangesPayload = relaxTrade2QueryStatRanges(sentPayload);
    if (JSON.stringify(rangesPayload) !== JSON.stringify(softRangesPayload)) {
      ladder.push({ step: "stat_ranges", payload: rangesPayload });
    }
    const statSetPayload = relaxTrade2QueryStatSet(rangesPayload);
    if (JSON.stringify(statSetPayload) !== JSON.stringify(rangesPayload)) {
      ladder.push({ step: "stat_set", payload: statSetPayload });
    }
    const baseTypePayload = relaxTrade2QueryBaseType(statSetPayload);
    // Dropping the base type only tells you something when stat/range filters remain; a base-only query
    // relaxed to "any item" is noise (and burns a request against the Trade2 bucket).
    if (
      payloadHasStatOrRangeConstraint(sentPayload) &&
      JSON.stringify(baseTypePayload) !== JSON.stringify(statSetPayload)
    ) {
      ladder.push({ step: "base_type", payload: baseTypePayload });
    }
    const callerLane: Trade2Priority = opts.priority ?? "P0";
    const recoveryLane: Trade2Priority = callerLane === "P3" ? "P3" : "P2";
    for (const attempt of ladder) {
      const cooldownMs = getTrade2RateLimitCooldownMs(POLICY_TRADE_SEARCH, nowImpl());
      if (cooldownMs > 0) {
        recoveryNote = `zero-result recovery skipped before step "${attempt.step}" (rate limit cooldown active, ~${Math.ceil(cooldownMs / 1000)}s)`;
        break;
      }
      let attemptRes: Response;
      try {
        attemptRes = await postSearch(attempt.payload, recoveryLane);
      } catch (err) {
        recoveryNote =
          err instanceof Trade2SoftTimeoutError
            ? `zero-result recovery step "${attempt.step}" timed out after ${err.softTimeoutMs}ms`
            : `zero-result recovery step "${attempt.step}" failed (${err instanceof Error ? err.message : String(err)})`;
        break;
      }
      if (!attemptRes.ok) {
        const detail = await readTrade2ErrorMessage(attemptRes);
        recoveryAttempts.push({ step: attempt.step, total: 0 });
        recoveryNote = `zero-result recovery step "${attempt.step}" was rejected (${detail})`;
        continue;
      }
      let attemptJson: { id?: string; total?: number; result?: unknown };
      try {
        attemptJson = await readResponseJsonWithCap<{ id?: string; total?: number; result?: unknown }>(
          attemptRes,
          undefined,
          "Trade2 /search recovery",
        );
      } catch {
        recoveryAttempts.push({ step: attempt.step, total: 0 });
        recoveryNote = `zero-result recovery step "${attempt.step}" returned invalid JSON`;
        continue;
      }
      const attemptTotal =
        typeof attemptJson.total === "number" && Number.isFinite(attemptJson.total) ? attemptJson.total : 0;
      const attemptIds = Array.isArray(attemptJson.result)
        ? attemptJson.result.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
        : [];
      recoveryAttempts.push({ step: attempt.step, total: attemptTotal });
      if (attemptTotal > 0 && attemptIds.length > 0) {
        recoveryApplied = attempt.step;
        recoveryPayload = attempt.payload;
        queryId = typeof attemptJson.id === "string" && attemptJson.id.trim() ? attemptJson.id : queryId;
        total = attemptTotal;
        allIds = attemptIds;
        break;
      }
    }
    if (recoveryNote) warnings.push(`Zero-result recovery: ${recoveryNote}.`);
    if (recoveryApplied) {
      warnings.push(
        `Original query returned 0 listings; relaxed it at step "${recoveryApplied}" and got ${total} listings — see recovery.relaxed_query and recovery.relaxed_trade_url.`,
      );
    }
  }

  const apiTradeUrl = queryId
    ? `${TRADE2_WEB_BASE}/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}`
    : fallbackUrl;
  let liveUrl: string | null;
  if (usedFallback) {
    liveUrl = null;
    warnings.push(
      "live_url omitted because this search used an unauthenticated count>=1 fallback instead of the full weighted query; open trade_url or full_weighted_trade_url in a signed-in browser for live alerts.",
    );
  } else {
    liveUrl = queryId
      ? `${TRADE2_WEB_BASE}/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}/live`
      : (built.live_url ?? null);
  }
  const tradeUrl = usedFallback ? qTradeUrl : apiTradeUrl;

  const esMaxZero = hasZeroEsMaxConstraint(fullPayload as Record<string, unknown>);
  const hasExcludeBaseTypes = Boolean(params.exclude_base_types && params.exclude_base_types.length > 0);
  let items: Trade2SearchItem[] = [];
  let fetchedItemsFreshness: InputFreshness | null = null;
  if (queryId && allIds.length > 0 && total > 0) {
    const fetchTargetLimit =
      hasExcludeBaseTypes || esMaxZero
        ? Math.min(10, Math.max(limit * 2, limit + 4))
        : limit;
    const batchIds = params.spread_sample
      ? spreadBatchIds(allIds, fetchTargetLimit)
      : selectFallbackBatchIds(allIds, fetchTargetLimit, Boolean(usedFallback?.usedBudgetCeilingSort));
    try {
      const fetched = await fetchTrade2ItemsWithMeta(batchIds, {
        ...opts,
        queryId,
        fallbackUrl: tradeUrl,
        anonymous,
        userAgent,
        fetchImpl,
        sleepImpl,
        nowImpl,
        maxRetries,
        maxWaitMs,
      });
      items = fetched.items;
      fetchedItemsFreshness = fetched.freshness;
    } catch (err) {
      const reason = getFallbackReasonForError(err);
      if (reason) {
        const partial = tryStaleFallback(reason);
        if (partial) return partial;
      }
      throw err;
    }
  }

  if (hasExcludeBaseTypes && items.length > 0) {
    const excluded = new Set(params.exclude_base_types!.map((b) => b.trim().toLowerCase()).filter(Boolean));
    items = items.filter((item) => !excluded.has(item.baseType.trim().toLowerCase()));
  }

  if (esMaxZero && items.length > 0) {
    const cleanItems: Trade2SearchItem[] = [];
    const excludedEsItems: string[] = [];
    for (const item of items) {
      if (item.es !== null && item.es > 0) {
        const label = item.name || item.baseType || item.id;
        excludedEsItems.push(`${label} (${item.es} ES)`);
      } else {
        cleanItems.push(item);
      }
    }
    if (excludedEsItems.length > 0) {
      warnings.push(
        `Excluded ${excludedEsItems.length} listing(s) with ES > 0 despite equipment_filters.es.max = 0: ${excludedEsItems.slice(0, 5).join(", ")}${excludedEsItems.length > 5 ? ", ..." : ""}.`,
      );
      items = cleanItems;
    }
  }

  if (!usedFallback && (hasExcludeBaseTypes || esMaxZero) && items.length > limit) {
    items = items.slice(0, limit);
  }

  if (usedFallback && items.length > 0) {
    const divineInEx = opts.divineInExalted ?? DEFAULT_DIVINE_IN_EX;
    items = items
      .map((item) => {
        const scored = scoreItemLocally(item, usedFallback.weightedFilters, {
          category: params.category,
          base_type: params.base_type,
          divineInExalted: divineInEx,
        });
        return {
          ...item,
          weighted_score: scored.weighted_score,
          score_per_exalted: scored.score_per_exalted,
        };
      })
      .sort((a, b) => {
        const diff = (b.weighted_score ?? 0) - (a.weighted_score ?? 0);
        if (Math.abs(diff) > 1e-6) return diff;
        const pa = priceToExalted(a.price, divineInEx) ?? Number.POSITIVE_INFINITY;
        const pb = priceToExalted(b.price, divineInEx) ?? Number.POSITIVE_INFINITY;
        return pa - pb;
      })
      .slice(0, limit);
  } else if (!hasWeightGroup && items.length > 0 && (sortResolved.option === "dps_desc" || sortResolved.option === "pdps_desc")) {
    const usePdps = sortResolved.option === "pdps_desc";
    items = [...items].sort((a, b) => {
      const va = usePdps ? (a.clean_q20_pdps ?? a.q20_pdps ?? a.pdps ?? 0) : (a.clean_q20_dps ?? a.q20_dps ?? a.dps ?? 0);
      const vb = usePdps ? (b.clean_q20_pdps ?? b.q20_pdps ?? b.pdps ?? 0) : (b.clean_q20_dps ?? b.q20_dps ?? b.dps ?? 0);
      return vb - va;
    });
  }

  if (total >= 10_000) {
    warnings.push(
      `Broad search hit the ${total.toLocaleString("en-US")}+ Trade2 listing cap; add tighter stat minimums, a specific base_type, or a max_price cap before sharing this link.`,
    );
  } else if (total > 500) {
    warnings.push(
      `Broad search returned ${total.toLocaleString("en-US")} listings (>500); add tighter stat minimums, a specific base_type, or a max_price cap for more actionable results.`,
    );
  }

  if (originalTotal <= 2 || total <= 2) {
    const overflow = detectRareJewelPrefixOverflow(
      effectiveParams.base_type ?? params.base_type,
      params.rarity,
      fullPayload,
      resolvedStats,
      opts.dataPath,
    );
    if (overflow) {
      const shownCount = originalTotal <= 2 ? originalTotal : total;
      warnings.push(
        `PoE 2 rare ${overflow.jewelBase} jewels only roll 2 Prefixes + 2 Suffixes, and this query requires ${overflow.prefixCount} prefix modifiers (${overflow.prefixNames.slice(0, 4).join(", ")}) while returning ${shownCount} listing(s). A 3rd prefix requires a fractured "+1 Prefix Modifier allowed" roll — drop one prefix or move it to any_stats (min_any_match: 2).`,
      );
    }
  }

  let q20Highlights = 0;
  let lockedSocketHighlights = 0;
  for (const item of items) {
    if (item.q20_dps !== undefined && item.dps !== null && item.q20_dps - item.dps >= 15) {
      warnings.push(
        `Low-quality weapon steal: ${item.name || item.baseType} (${item.quality}% Q, ${item.dps} DPS) reaches ${item.q20_dps} effective DPS (${item.q20_pdps} pDPS) at 20% Quality.`,
      );
      q20Highlights++;
      if (q20Highlights >= 2) break;
    }
  }
  for (const item of items) {
    if (item.lockedRuneWarning) {
      warnings.push(`${item.name || item.baseType}: ${item.lockedRuneWarning}`);
      lockedSocketHighlights++;
      if (lockedSocketHighlights >= 3) break;
    }
  }
  const directStatus = params.status ?? "available";
  const rarityOverride = params.rarity && params.rarity !== "nonunique" ? params.rarity : undefined;
  let nonAsciiDirectCount = 0;
  items = items.map((item) => {
    const safeDirect = buildSafeDirectItemTradeUrl(item, league, directStatus, tradeUrl, rarityOverride);
    if (safeDirect.hasNonAsciiAccount) nonAsciiDirectCount++;
    return {
      ...item,
      direct_url: safeDirect.url,
      ...(safeDirect.warning ? { direct_url_warning: safeDirect.warning } : {}),
    };
  });
  if (items.length > 0) {
    if (nonAsciiDirectCount > 0) {
      warnings.push(
        `Prefer trade_url over per-item direct_url: direct_url uses single-listing ?q= filters that return 0 results once sold, and ${nonAsciiDirectCount} listing(s) have non-ASCII seller account names that frequently fail in Trade2 ?q= account filters.`,
      );
    } else {
      warnings.push(
        "Prefer trade_url over per-item direct_url: direct_url uses single-listing ?q= filters that open empty (0 results) as soon as that listing sells.",
      );
    }
  }

  // Zero-result recovery metadata: the winning relaxed query, or (all-empty) closest base types + browser URL.
  let recovery: Trade2ZeroResultRecovery | undefined;
  if (recoverZeroResults && recoveryApplied && recoveryPayload) {
    recovery = {
      applied: recoveryApplied,
      attempts: recoveryAttempts,
      relaxed_total: total,
      relaxed_query: recoveryPayload,
      relaxed_trade_url: `${TRADE2_WEB_BASE}/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(recoveryPayload))}`,
      browser_url: qTradeUrl,
      note: `Original query returned 0 listings; the "${recoveryApplied}" relaxation returned ${total} listings.`,
    };
  } else if (recoverZeroResults && total === 0 && allIds.length === 0) {
    let closest: string[] = [];
    if (params.base_type && params.base_type.trim()) {
      try {
        const wanted = params.base_type.trim().toLowerCase();
        const { bases } = loadBasesPack10(opts.dataPath);
        const pool = Object.keys(bases).filter((name) => name.trim().toLowerCase() !== wanted);
        closest = suggestTrade2Names(params.base_type, pool, 5);
      } catch {
        closest = [];
      }
    }
    recovery = {
      attempts: recoveryAttempts,
      ...(closest.length > 0 ? { closest_base_types: closest } : {}),
      browser_url: qTradeUrl,
      note: `No listings after every relaxation step (${recoveryAttempts.map((a) => `${a.step}=0`).join(", ") || "no relaxable filters"}). Try a nearby base type or open the original query in a browser.`,
    };
    warnings.push(
      "Search returned 0 listings and every relaxation step was empty; see recovery.closest_base_types and recovery.browser_url.",
    );
  }

  const resultNow = nowImpl();
  const listingFreshness = fetchedItemsFreshness
    ? refreshInputFreshness(fetchedItemsFreshness, resultNow)
    : makeInputFreshness(resultNow, resultNow, "live");
  const resultFreshness = buildPriceFreshness({ listing: listingFreshness });

  const result: Trade2SearchResult = {
    total,
    trade_url: tradeUrl,
    primary_url: tradeUrl,
    live_url: liveUrl,
    ...(hasWeightGroup ? { full_weighted_trade_url: fallbackUrl } : {}),
    league,
    sort: sortResolved.option,
    items,
    resolved_stats: resolvedStats,
    unresolved_stats: unresolvedStats,
    warnings,
    ...(recovery ? { recovery } : {}),
    ...(recovery?.relaxed_query ? { relaxed_query: recovery.relaxed_query } : {}),
    ...(recovery?.relaxed_total !== undefined ? { relaxed_total: recovery.relaxed_total } : {}),
    ...(resultFreshness.anyCached ? { freshness_note: resultFreshness.note } : {}),
    provenance: {
      engine: "exile-mcp",
      source: "pathofexile.com/api/trade2",
      league,
      cached: false,
      fetchedAt: new Date(resultNow).toISOString(),
      freshness: resultFreshness,
    },
  };

  // A relaxed result is an approximation of the requested query; keep it out of the exact-query caches and
  // out of the stale fallback so a later identical query is re-checked against GGG instead of replaying it.
  // Never write an anonymous 401/403 fallback into the signedIn: true cache slot!
  const writeCacheKey = fellBackFromSignedIn ? makeSearchCacheKey(false) : cacheKey;
  if (!skipCacheWrite && cacheTtlMs > 0 && !recoveryApplied) {
    lruSet(
      searchCache,
      writeCacheKey,
      { expiresAt: resultNow + cacheTtlMs, savedAt: resultNow, result },
      MAX_CACHE_ENTRIES,
    );
    lruSet(
      searchStaleCache,
      writeCacheKey,
      { expiresAt: resultNow + TRADE2_SEARCH_STALE_DISK_TTL_MS, savedAt: resultNow, result },
      MAX_CACHE_ENTRIES,
    );
    if (diskCacheTtlMs > 0) {
      writeTrade2DiskCache("search", writeCacheKey, result, diskCacheTtlMs, {
        cacheDir: opts.cacheDir,
        nowImpl,
        noCache: opts.noCache,
      });
    }
    // Keep a longer-lived copy for soft-timeout fallbacks (partial results); it is only read when live fails.
    writeTrade2DiskCache(TRADE2_SEARCH_STALE_DISK_NAMESPACE, writeCacheKey, result, TRADE2_SEARCH_STALE_DISK_TTL_MS, {
      cacheDir: opts.cacheDir,
      nowImpl,
      noCache: opts.noCache,
    });
  }

  return result;
  };

  if (skipCacheRead) {
    return executeSearch();
  }

  const promise = executeSearch().finally(() => {
    if (inFlightSearches.get(cacheKey) === promise) {
      inFlightSearches.delete(cacheKey);
    }
  });
  inFlightSearches.set(cacheKey, promise);
  return promise;
}
