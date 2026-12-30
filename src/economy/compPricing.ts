import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { matchModLineToTier, MAX_ITEM_TEXT_BYTES } from "../crafting/parser.js";
import { loadRunesPack10 } from "../data/gamedata.js";
import { resolveBundledModPool } from "../data/pools.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import { isRemovedRune } from "../pob/runes.js";
import {
  ensureTrade2StatsLoaded,
  getTrade2RateLimitCooldownMs,
  searchTrade2,
  Trade2RequestError,
  type Trade2ItemPrice,
  type Trade2SearchOptions,
} from "../trade/search.js";
import {
  fetchDirectExPerDivineWithMeta,
  fetchExchangeRates,
  type ExchangeRates,
} from "../trade/exchange.js";
import type { Trade2LiveSearchParams } from "../trade/search.js";
import {
  buildTrade2SearchUrl,
  getTrade2SkillLevelCap,
  hasTrade2DynamicStats,
  resolveTrade2Category,
  resolveTrade2StatId,
  resolveTradeLeague,
} from "../trade/url.js";
import {
  fetchPoe2ScoutCurrencyByApiId,
  fetchPoe2ScoutPrices,
  toPoe2ScoutApiId,
} from "../meta/fetchers.js";
import { readTrade2DiskCacheWithMeta, writeTrade2DiskCache } from "../trade/diskCache.js";
import {
  buildPriceFreshness,
  makeInputFreshness,
  pickOldestInputFreshness,
  refreshInputFreshness,
  type FreshnessSource,
  type InputFreshness,
  type PriceFreshness,
} from "../trade/freshness.js";
import { loadLiveCalibrationProfile, recordLiveCalibrationObservation } from "./calibration.js";
import { inferTabletType, isTabletItem, isWaystoneItem, scoreTabletMod } from "./endgamePricing.js";
import type { ParsedPoe2Item, TabletType } from "../types.js";
import {
  assessCleanCraftingBase,
  extractItemHeaderMetrics,
  isExceptionalSocketsForClass,
  normalizeValueAt20Quality,
  pricePoe2Item,
  summarizeResistances,
  type CleanCraftingBaseAssessment,
  type ParsedItemHeaderMetrics,
  type PricingCalibrationProfile,
  type ZeroCompPriceEstimate,
} from "./pricing.js";

export type CompPricingMethod = "live_comps" | "heuristic_fallback";

export type PriceStatus = "live_verified" | "thin_market" | "no_live_comps";

export type CompEmptyReason =
  | "zero_listings"
  | "thin_comps"
  | "rate_limited"
  | "timeout"
  | "cloudflare_blocked"
  | "exchange_unavailable"
  | "live_disabled"
  | "no_searchable_mods";

export interface CompListingEvidence {
  price: Trade2ItemPrice;
  chaosEquivalent: number;
  divEquivalent: number;
  exEquivalent: number;
  name: string;
  baseType: string;
  ilvl: number | null;
  quality: number;
  sockets: number;
  corrupted: boolean;
  fractured: boolean;
  keyRolls: string[];
  indexed: string | null;
  ageLabel: string | null;
  directUrl: string | null;
}

export interface CompKeyMod {
  label: string;
  included: boolean;
  omittedReason?: "unresolved_stat_id" | "covered_by_pseudo" | "fluff_mod" | "level_limit";
  fractured?: boolean;
  desecrated?: boolean;
}

export interface CompLevelReport {
  level: number;
  stats: string[];
  total: number;
  priced: number;
  usable: number;
  error?: string;
  errorCode?: Trade2RequestError["code"] | "soft_timeout" | "stats_unavailable" | "unresolved_stats";
  retryAfterSec?: number;
  policy?: string;
}

function recordCompLevelError(report: CompLevelReport, err: unknown): void {
  report.error = err instanceof Error ? err.message.split(". Open search")[0]! : "search failed";
  if (err instanceof Trade2RequestError || (err instanceof Error && "code" in err && typeof (err as { code?: unknown }).code === "string")) {
    report.errorCode = (err as { code: CompLevelReport["errorCode"] }).code;
  }
  if (err instanceof Trade2RequestError) {
    if (err.retryAfterSec !== undefined) report.retryAfterSec = err.retryAfterSec;
    if (err.policy) report.policy = err.policy;
  }
}

type CompExchangeRateSource = ExchangeRates["source"] | "poe2scout";
type CompExchangeRates = Omit<ExchangeRates, "source"> & { source: CompExchangeRateSource };

export type CompDoubtFlag =
  | "few_listings"
  | "scattered"
  | "below_looser"
  | "above_level_cap"
  | "open_affix_mismatch"
  | "fractured_mismatch"
  | "stale_listings"
  | "price_fixer_trimmed"
  | "top_outlier_trimmed"
  | "overpriced_vs_craft_ceiling";

export type PricingConfidence = "high" | "medium" | "low" | "refused_insufficient_comps";

export interface CompClosestDiff {
  name: string;
  baseType: string;
  price: Trade2ItemPrice;
  chaosEquivalent: number;
  divEquivalent: number;
  exEquivalent: number;
  ilvl: number | null;
  corrupted: boolean;
  fractured: boolean;
  indexed: string | null;
  ageLabel: string | null;
  directUrl: string | null;
  compAffixCount: number | null;
  compOpenAffixes: number | null;
  userOpenAffixes: number | null;
  openAffixDelta: number | null;
  fracturedMismatch: boolean;
  missingMods: string[];
  extraMods: string[];
  sharedMods: string[];
}

export interface CraftCostCeilingSummary {
  craftEvEx: number;
  craftEvDiv: number;
  craftEvChaos: number;
  ceilingEx: number;
  ceilingDiv: number;
  ceilingChaos: number;
  medianRatio: number;
  overpriced: boolean;
}

export type CompPriceResult = Omit<
  ZeroCompPriceEstimate,
  | "pricingMethod"
  | "confidence"
  | "tierBand"
  | "estimatedMinEx"
  | "estimatedMaxEx"
  | "estimatedMinDiv"
  | "estimatedMaxDiv"
  | "estimatedMinChaos"
  | "estimatedMaxChaos"
  | "recommendedStartPrice"
> & {
  pricingMethod: CompPricingMethod;
  priceStatus: PriceStatus;
  confidence: "low" | "medium" | "high";
  /** Fail-closed pricing confidence tier: high (>=5 clean comps), medium (3-4 clean comps), low (relaxed/stale/floor), or refused_insufficient_comps (<3 genuine comps). Always populated by `priceItemWithComps`. */
  pricing_confidence?: PricingConfidence;
  /** Player-clear refusal reason populated when `pricing_confidence === "refused_insufficient_comps"`. */
  refused_reason?: string;
  /** Up to 5 closest live listings with mod/affix diffs vs the user's item when `<3` clean comps exist. */
  closest_comps?: CompClosestDiff[];
  /** Count of stale listings (`> 7 days` old) excluded from comp aggregation when fresher listings existed. */
  staleListingsExcluded?: number;
  /** Count of lowball price-fixer listings trimmed (`< 40%` of the 3rd-lowest listing when `>= 4` comps exist). */
  priceFixersRemoved?: number;
  /** Count of absurd unsold top outliers trimmed (`> 3x` median when `>= 4` comps exist). */
  topOutliersRemoved?: number;
  /** Craft-cost sanity ceiling comparison when `craftEvEx` is provided. */
  craftCeiling?: CraftCostCeilingSummary;
  tierBand: ZeroCompPriceEstimate["tierBand"] | null;
  estimatedMinEx: number | null;
  estimatedMaxEx: number | null;
  estimatedMinDiv: number | null;
  estimatedMaxDiv: number | null;
  estimatedMinChaos: number | null;
  estimatedMaxChaos: number | null;
  recommendedStartPrice: string | null;
  compSearchUrl: string | null;
  keyMods: CompKeyMod[];
  emptyReason?: CompEmptyReason;
  /** Bare single-fractured base floor anchor in Divine Orbs (for clean 2-mod fractured bases when combo comps are thin). */
  fractured_floor_div?: number;
  /** Additive quality/sanity flags for live comp pricing (few listings, high spread, below looser level, above skill-level cap, affix/fractured mismatches, stale/outlier trims, or craft ceiling). */
  doubtFlags?: CompDoubtFlag[];
  /** Explicit warnings (e.g., stale price snapshot > 24 hours). */
  warnings?: string[];
  /** Concise phone-friendly freshness note populated whenever listing or rate data came from cache. */
  freshness_note?: string;
  /** Zero-comp heuristic numbers, kept for reference when comps were used or allowHeuristicGuess is true. */
  heuristicEstimate?: { minEx: number; maxEx: number; minDiv: number; maxDiv: number; tierBand: ZeroCompPriceEstimate["tierBand"] };
  comps: {
    levels: CompLevelReport[];
    usedLevel: number | null;
    count: number;
    outliersRemoved: number;
    chaos: { q1: number; median: number; q3: number; min: number; max: number } | null;
    rates: (Pick<CompExchangeRates, "chaosPerDivine" | "chaosPerExalted" | "exaltedPerDivine" | "source"> & {
      fetchedAt?: string;
      cached?: boolean;
      ageSec?: number;
    }) | null;
    /** Structured freshness metadata for listing payload(s) and exchange rate inputs. */
    freshness?: PriceFreshness;
    listings: CompListingEvidence[];
    fallbackReason?: string;
    fracturedFloor?: {
      div: number;
      chaos: { q1: number; median: number; q3: number; min: number; max: number };
      count: number;
      mod: string;
      url: string;
    };
  };
};

export interface CompPriceInput {
  item_text: string;
  league?: string;
  league_stage?: Parameters<typeof pricePoe2Item>[0]["league_stage"];
  divine_in_exalted?: number;
  chaos_per_divine?: number;
  meta_context?: Parameters<typeof pricePoe2Item>[0]["meta_context"];
  dataPath?: string;
  /** Default: on unless EXILE_MCP_LIVE_COMPS=0. */
  liveComps?: boolean;
  /** Default false: return null ranges instead of invented heuristic numbers when live comps are missing or thin. */
  allowHeuristicGuess?: boolean;
  trade?: Trade2SearchOptions;
  /** Fewest usable comps for a confident answer (default 5); below `minComps` but >= 3 is labelled low confidence. */
  minComps?: number;
  /** Optional deterministic crafting expected cost in exalted orbs; emits `overpriced_vs_craft_ceiling` warning if asking comps exceed 2.0x. */
  craftEvEx?: number;
  /** Optional calibration profile forwarded to the embedded heuristic (defaults to persisted live feedback buckets). */
  calibration?: PricingCalibrationProfile;
}

interface CompStat {
  id?: string;
  text?: string;
  /** Scaled by the relaxation factor of each ladder level. */
  base?: number;
  /** True for two-value damage range mods ("Adds A to B ..."), which use rangeFactor on (A + B) / 2. */
  isRange?: boolean;
  fractured?: boolean;
  desecrated?: boolean;
  label: string;
}

type CompCandidateTag =
  | "standard"
  | "unique"
  | "tablet"
  | "waystone"
  | "clean_rare_base"
  | "clean_magic_base"
  | "clean_magic_base_proxy"
  | "clean_fractured_base"
  | "clean_fractured_floor";

interface CompLevelCandidate {
  params: Trade2LiveSearchParams;
  labels: string[];
  tag?: CompCandidateTag;
}

const LEVELS = [
  { factor: 0.9, rangeFactor: 0.85, defFactor: 0.9, mods: 6, base: true },
  { factor: 0.82, rangeFactor: 0.82, defFactor: 0.9, mods: 4, base: false },
  { factor: 0.7, rangeFactor: 0.75, defFactor: 0.85, mods: 3, base: false },
  { factor: 0.55, rangeFactor: 0.65, defFactor: 0.8, mods: 1, base: false },
] as const;
const MIN_USABLE = 3;
const CHEAPEST_N = 10;
/** Disk cache namespace and TTL for a single relaxation level's comp search (latest-hit wins over the 5 min search cache). */
const COMP_LEVEL_CACHE_NAMESPACE = "comp-level-cache";
const COMP_LEVEL_CACHE_VERSION = 3;
const DEFAULT_COMP_LEVEL_CACHE_TTL_MS = 45 * 60 * 1000;
const COMP_RESULT_LRU_TTL_MS = 60 * 1000;
const COMP_RESULT_LRU_MAX_ENTRIES = 128;

const compResultLru = new Map<string, { expiresAt: number; result: CompPriceResult }>();

/** Clears the short in-memory `priceItemWithComps` result LRU cache. */
export function clearCompPriceCache(): void {
  compResultLru.clear();
}

interface CompLevelCacheItem {
  price: Trade2ItemPrice | null;
  name: string;
  baseType: string;
  rarity?: "normal" | "magic" | "rare" | "unique";
  ilvl: number | null;
  quality: number;
  sockets: number;
  corrupted: boolean;
  fractured: boolean;
  fracturedMods?: string[];
  explicitMods?: string[];
  desecratedMods?: string[];
  craftedMods?: string[];
  keyRolls: string[];
  indexed: string | null;
  account: string | null;
  directUrl: string | null;
}

interface CompLevelCacheEntry {
  total: number;
  tradeUrl: string;
  prices: Array<Trade2ItemPrice | null>;
  items: CompLevelCacheItem[];
  /** Epoch ms of the oldest underlying listing payload used to populate this level. */
  listingFetchedAtMs?: number;
}

const STALE_SNAPSHOT_THRESHOLD_MS = 24 * 60 * 60 * 1000; // 24 hours (1440 min)
const STALE_LISTING_EXCLUDE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const PRICE_FIXER_MIN_RATIO_VS_THIRD = 0.4;
const TOP_OUTLIER_MAX_RATIO_VS_MEDIAN = 3.0;
const CRAFT_CEILING_MULTIPLIER = 2.0;
const CLOSEST_COMPS_MAX = 5;

function formatStaleAge(ageMs: number): string {
  const hours = Math.floor(ageMs / (60 * 60 * 1000));
  if (hours >= 48) {
    const days = Math.round((ageMs / (24 * 60 * 60 * 1000)) * 10) / 10;
    return Number.isInteger(days) ? `${days} days` : `${days} days`;
  }
  return `${hours} hours`;
}

function detectStaleSnapshot(
  indexedTimestamps: ReadonlyArray<string | null | undefined>,
  nowMs: number,
  ratesFetchedAt?: string | null,
): { isStale: boolean; warning: string | null } {
  const validAges: number[] = [];
  for (const raw of indexedTimestamps) {
    if (!raw) continue;
    const ts = Date.parse(raw);
    if (Number.isFinite(ts) && nowMs - ts > 0) {
      validAges.push(nowMs - ts);
    }
  }
  if (validAges.length > 0) {
    validAges.sort((a, b) => a - b);
    const mid = Math.floor(validAges.length / 2);
    const medianAgeMs = validAges.length % 2 ? validAges[mid]! : (validAges[mid - 1]! + validAges[mid]!) / 2;
    if (medianAgeMs > STALE_SNAPSHOT_THRESHOLD_MS) {
      const ageLabel = formatStaleAge(medianAgeMs);
      return {
        isStale: true,
        warning: `Stale price snapshot: comp listings are ~${ageLabel} old (median > 24 hours). Re-check live Trade2 listings before pricing.`,
      };
    }
  }
  if (ratesFetchedAt) {
    const rts = Date.parse(ratesFetchedAt);
    if (Number.isFinite(rts) && nowMs - rts > STALE_SNAPSHOT_THRESHOLD_MS) {
      const ageLabel = formatStaleAge(nowMs - rts);
      return {
        isStale: true,
        warning: `Stale exchange rate snapshot: rate data is ~${ageLabel} old (> 24 hours). Re-check live Currency Exchange rates.`,
      };
    }
  }
  return { isStale: false, warning: null };
}

function formatAgeLabel(indexed: string | null, nowMs: number): string | null {
  if (!indexed) return null;
  const ts = Date.parse(indexed);
  if (!Number.isFinite(ts)) return null;
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 48) return `${diffHr}h ago`;
  const diffDays = Math.floor(diffHr / 24);
  return `${diffDays}d ago`;
}

function getCompLevelCacheTtlMs(): number {
  const raw = process.env.EXILE_MCP_COMP_LEVEL_CACHE_TTL_MS?.trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return Math.trunc(n);
  }
  return DEFAULT_COMP_LEVEL_CACHE_TTL_MS;
}

function canonicalizeForKey(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalizeForKey);
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) sorted[key] = canonicalizeForKey(v);
    }
    return sorted;
  }
  return value;
}

function canonicalStableStringify(value: unknown): string {
  return JSON.stringify(canonicalizeForKey(value));
}

/** Relaxation levels searched concurrently after level 0 misses (1 for P3 background scans; default 2, capped at 3 for interactive). */
function getCompLevelConcurrency(priority?: Trade2SearchOptions["priority"]): number {
  if (priority === "P3") return 1;
  const raw = process.env.EXILE_MCP_COMP_LEVEL_CONCURRENCY?.trim();
  const n = raw ? Number(raw) : 2;
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(3, Math.floor(n));
}

/**
 * Runs one relaxation level's Trade2 search with a per-(league, params) disk cache.
 * Preserves full listing evidence (price, base, ilvl, quality, sockets, rolls, indexed, direct_url, account).
 */
async function searchCompLevel(
  params: Trade2LiveSearchParams,
  league: string,
  trade: Trade2SearchOptions | undefined,
): Promise<{ entry: CompLevelCacheEntry; listingFreshness: InputFreshness }> {
  const nowImpl = trade?.nowImpl ?? Date.now;
  const cacheTtl = getCompLevelCacheTtlMs();
  const noCache = trade?.noCache === true || trade?.bypassCache === true;
  const cacheOpts = { cacheDir: trade?.cacheDir, noCache, nowImpl };
  const cacheKey = canonicalStableStringify({
    v: COMP_LEVEL_CACHE_VERSION,
    league: league.trim().toLowerCase(),
    params,
  });
  if (!noCache && cacheTtl > 0) {
    const cachedHit = readTrade2DiskCacheWithMeta<CompLevelCacheEntry>(COMP_LEVEL_CACHE_NAMESPACE, cacheKey, cacheOpts);
    const cached = cachedHit?.value;
    if (cached && typeof cached.total === "number" && Array.isArray(cached.prices) && Array.isArray(cached.items)) {
      const now = nowImpl();
      const baseSavedAt = Number.isFinite(cachedHit.savedAt) ? cachedHit.savedAt : now;
      const effectiveSavedAt =
        typeof cached.listingFetchedAtMs === "number" && Number.isFinite(cached.listingFetchedAtMs)
          ? Math.min(cached.listingFetchedAtMs, baseSavedAt)
          : baseSavedAt;
      return {
        entry: cached,
        listingFreshness: makeInputFreshness(effectiveSavedAt, now, "disk_cache"),
      };
    }
  }
  const res = await searchTrade2(params, { ...trade, defaultLeague: league });
  const now = nowImpl();
  const searchListing = res.provenance.freshness?.listing;
  const parsedListingMs = searchListing?.fetchedAt ? Date.parse(searchListing.fetchedAt) : NaN;
  const fallbackSearchMs = Date.parse(res.provenance.fetchedAt);
  const listingFetchedAtMs = Number.isFinite(parsedListingMs)
    ? parsedListingMs
    : Number.isFinite(fallbackSearchMs)
      ? fallbackSearchMs
      : now;
  const items: CompLevelCacheItem[] = res.items.map((it) => {
    const keyRolls = [
      ...new Set([
        ...(it.fracturedMods ?? []),
        ...(it.desecratedMods ?? []),
        ...(it.explicitMods ?? []),
        ...(it.implicits ?? []),
      ]),
    ].slice(0, 6);
    return {
      price: it.price ?? null,
      name: it.name || "",
      baseType: it.baseType || "",
      ...(it.rarity ? { rarity: it.rarity } : {}),
      ilvl: it.ilvl ?? null,
      quality: it.quality ?? 0,
      sockets: it.sockets ?? 0,
      corrupted: Boolean(it.corrupted),
      fractured: Boolean((it.fracturedMods?.length ?? 0) > 0),
      ...(it.fracturedMods?.length ? { fracturedMods: [...it.fracturedMods] } : {}),
      ...(it.explicitMods?.length ? { explicitMods: [...it.explicitMods] } : {}),
      ...(it.desecratedMods?.length ? { desecratedMods: [...it.desecratedMods] } : {}),
      ...(it.craftedMods?.length ? { craftedMods: [...it.craftedMods] } : {}),
      keyRolls,
      indexed: it.indexed ?? null,
      account: it.account ?? null,
      directUrl: it.direct_url ?? null,
    };
  });
  const entry: CompLevelCacheEntry = {
    total: res.total,
    tradeUrl: res.trade_url,
    prices: items.map((it) => it.price),
    items,
    listingFetchedAtMs,
  };
  if (!noCache && cacheTtl > 0) {
    writeTrade2DiskCache(COMP_LEVEL_CACHE_NAMESPACE, cacheKey, entry, cacheTtl, cacheOpts);
  }
  const listingFreshness = searchListing
    ? refreshInputFreshness(searchListing, now)
    : makeInputFreshness(listingFetchedAtMs, now, res.provenance.cached ? "memory_cache" : "live");
  return { entry, listingFreshness };
}

const FLUFF_MOD_RE =
  /reduced Attribute Requirements|Light Radius|Regenerate \d+(?:\.\d+)? Life per second|Life Regeneration|Thorns damage|Reflects \d+ Physical Damage|Stun Threshold|Stun Recovery|Flask Charges|Flask Life Recovery|Flask Mana Recovery|^(?:Unrevealed\s+)?Desecrated\s+(?:Prefix|Suffix|Modifier)\b/i;

const UNREVEALED_DESECRATED_LINE_RE =
  /^(?:Unrevealed\s+)?Desecrated\s+(?:Prefix|Suffix|Modifier)(?:\s+Modifier)?(?:\s*\(unrevealed\))?$/i;
const BRACE_DESECRATED_UNIQUE_RE = /^\{\s*Desecrated\s+(?:Unique\s+)?(?:Prefix\s+|Suffix\s+)?Modifier\b/i;
const ITEM_STATUS_FOOTER_RE =
  /^(?:Corrupted|Twice Corrupted|Sanctified|Mirrored|Split|Fractured(?:\s+Item)?|Synthesised\s+Item|Unidentified)$/i;

function normalizeModKey(line: string): string {
  return line
    .replace(/(?<=\d)\([+-]?\d+(?:\.\d+)?(?:-[+-]?\d+(?:\.\d+)?)?\)/g, "")
    .replace(/\{[^}]+\}/g, "")
    .replace(/\s*\((?:fractured|desecrated|implicit|crafted|enchant|rune|unscalable|augmented|local)\)/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function extractDesecratedUniqueInfo(item: {
  raw?: string;
  explicits: readonly string[];
  desecrated: readonly string[];
  unrevealedDesecrated?: boolean;
}): { desecratedKeys: Set<string>; hasUnrevealedDesecrated: boolean; unrevealedLines: string[] } {
  const desecratedKeys = new Set<string>();
  const unrevealedLines: string[] = [];
  let hasUnrevealedDesecrated = Boolean(item.unrevealedDesecrated);

  const recordUnrevealed = (line: string) => {
    hasUnrevealedDesecrated = true;
    const trimmed = line.trim();
    if (trimmed && !unrevealedLines.includes(trimmed)) unrevealedLines.push(trimmed);
  };

  for (const line of item.desecrated) {
    if (UNREVEALED_DESECRATED_LINE_RE.test(line.trim())) {
      recordUnrevealed(line);
      continue;
    }
    const key = normalizeModKey(line);
    if (key) desecratedKeys.add(key);
  }

  for (const line of item.explicits) {
    if (UNREVEALED_DESECRATED_LINE_RE.test(line.trim())) {
      recordUnrevealed(line);
    }
  }

  if (item.raw) {
    let inDesecratedHeader = false;
    for (const rawLine of item.raw.replace(/\r\n?/g, "\n").split("\n")) {
      const line = rawLine.trim();
      if (!line) continue;
      if (/^-{5,}$/.test(line) || ITEM_STATUS_FOOTER_RE.test(line)) {
        inDesecratedHeader = false;
        continue;
      }
      if (/^\{.*\}$/.test(line)) {
        inDesecratedHeader = BRACE_DESECRATED_UNIQUE_RE.test(line) || /\bdesecrated\b/i.test(line);
        continue;
      }
      if (UNREVEALED_DESECRATED_LINE_RE.test(line)) {
        recordUnrevealed(line);
        inDesecratedHeader = false;
        continue;
      }
      if (inDesecratedHeader && !/^"/.test(line)) {
        const key = normalizeModKey(line);
        if (key) desecratedKeys.add(key);
      }
    }
  }

  return { desecratedKeys, hasUnrevealedDesecrated, unrevealedLines };
}

function formatUnrevealedDesecratedNote(unrevealedLines: readonly string[]): { tip: string; caveat: string } {
  const slotLabel = unrevealedLines.length > 0 ? unrevealedLines.join(", ") : "unrevealed Desecrated modifier";
  return {
    tip: `Unveil at the Well of Souls before selling (${slotLabel}): current price preserves the floor, with major upside if it hits a strong Desecrated roll.`,
    caveat: `Unrevealed Desecrated slot (${slotLabel}): unveil at the Well of Souls before selling — current estimate preserves the unrevealed floor only, with significant upside on a strong reveal.`,
  };
}

function safeTierBandForFloor(
  current: ZeroCompPriceEstimate["tierBand"],
  div: number,
): ZeroCompPriceEstimate["tierBand"] {
  if (current !== "vendor" && current !== "below_average") return current;
  if (div >= 10) return "gg_premium";
  if (div >= 3) return "great";
  if (div >= 0.5) return "good";
  return "above_average";
}

function highValueModBoost(line: string): number {
  if (/^Allocates\s+/i.test(line)) return 9;
  if (/\+\d+\s+to Level of\b/i.test(line)) return 10;
  if (/\bSpirit\b/i.test(line)) return 9;
  // Tablet chase-mod boosts
  if (/chance to be Omens?|four additional Abysses|Duplicate Runic Monsters?|additional Crystals? from Vaal Beacons/i.test(line)) return 10;
  if (/allow rerolling Favours|cost no Tribute|Abyssal Depths|additional Abyss(?:es)?\b|Desecrated Currency|additional Verisium Remnants?\b|Mirror Shards?|Quantity of Items dropped by Map Bosses/i.test(line)) return 9;
  if (/twice as likely to have Rewards|Breaches in Map have \d+% increased Pack Size|contain Vruun|Fracturing Mirrors?|pauses the Delirium Mirror Timer|Rarity of Items dropped by Map Bosses|Vaal Beacon Unique Monsters?\b|Pack Size for Monsters around Vaal Beacons/i.test(line)) return 8;
  if (/additional random Modifiers?\b|additional Rogue Exiles?\b|additional Azmeri Spirits?\b|Rarity of Items found in Map|Pack Size in Map|increased Monster Rarity|number of Rare Monsters?|Monsters have \d+% increased Effectiveness|Simulacrum Splinters?|Quantity of Expedition Logbooks?/i.test(line)) return 7;
  if (/additional Strongbox(?:es)?\b|buried Strongbox(?:es)?\b|additional Rare Chests?\b|additional Rare Monsters?\b|additional Runic Modifiers?\b|extra packs? of Monsters around Vaal Beacons/i.test(line)) return 4;
  if (/Delirium Fog(?: in Map)? dissipates \d+% slower|increased Gold found in Map(?:\s*\(Gold Piles\))?|chance to contain (?:Shrines?|Strongbox(?:es)?|Essences?|Azmeri Spirits?|Rogue Exiles?|a Summoning Circle)/i.test(line)) return 3;
  if (/\bAdds\s+\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\s+(?:Physical|Cold|Lightning|Fire|Chaos)\s+Damage\b/i.test(line)) return 8;
  if (/\bincreased (?:Attack Speed|Cast Speed|Movement Speed)\b/i.test(line)) return 7;
  if (/\bCritical\b/i.test(line)) return 6;
  if (/\bDeflection\b/i.test(line)) return 5;
  if (/\bincreased Rarity of Items found\b/i.test(line)) return 4;
  if (/\bincreased (?:Physical|Elemental|Spell) Damage\b|\bincreased (?:Energy Shield|Evasion|Armour)\b/i.test(line)) return 3;
  return 0;
}

const CANONICAL_TABLET_TYPE_NAMES: Record<Exclude<TabletType, "unique">, string> = {
  abyss: "Abyss Tablet",
  breach: "Breach Tablet",
  delirium: "Delirium Tablet",
  expedition: "Expedition Tablet",
  irradiated: "Irradiated Tablet",
  overseer: "Overseer Tablet",
  ritual: "Ritual Tablet",
  temple: "Temple Tablet",
};

function buildWaystoneLevelCandidates(item: ParsedPoe2Item, league?: string): CompLevelCandidate[] {
  const m = item.waystoneMeta ?? {};
  const tier = m.tier;
  const baseCommon: Trade2LiveSearchParams = {
    league,
    category: "Waystones",
    ...(tier != null ? { min_waystone_tier: tier, max_waystone_tier: tier } : {}),
    corrupted: Boolean(item.corrupted || tier === 16),
    sort: "price_asc",
    limit: CHEAPEST_N,
  };

  const scale = (v: number | undefined, f: number) =>
    v != null && v > 0 ? Math.max(1, Math.floor(v * f)) : undefined;

  const l0StatsLabels: string[] = [];
  if (tier != null) l0StatsLabels.push(`Waystone Tier ${tier}`);
  if (m.monsterRarityPct) l0StatsLabels.push(`Monster Rarity ${scale(m.monsterRarityPct, 0.9)}%+`);
  if (m.monsterEffectivenessPct) l0StatsLabels.push(`Monster Effectiveness ${scale(m.monsterEffectivenessPct, 0.9)}%+`);
  if (m.packSizePct) l0StatsLabels.push(`Pack Size ${scale(m.packSizePct, 0.9)}%+`);
  if (m.itemRarityPct) l0StatsLabels.push(`Item Rarity ${scale(m.itemRarityPct, 0.9)}%+`);
  if (m.revivesAvailable != null) l0StatsLabels.push(`Revives ${m.revivesAvailable}+`);
  if (m.waystoneDropPct) l0StatsLabels.push(`Waystone Drop ${scale(m.waystoneDropPct, 0.85)}%+`);

  const l1StatsLabels: string[] = [];
  if (tier != null) l1StatsLabels.push(`Waystone Tier ${tier}`);
  if (m.monsterRarityPct) l1StatsLabels.push(`Monster Rarity ${scale(m.monsterRarityPct, 0.75)}%+`);
  if (m.monsterEffectivenessPct) l1StatsLabels.push(`Monster Effectiveness ${scale(m.monsterEffectivenessPct, 0.75)}%+`);
  if (m.packSizePct) l1StatsLabels.push(`Pack Size ${scale(m.packSizePct, 0.75)}%+`);
  if (m.itemRarityPct) l1StatsLabels.push(`Item Rarity ${scale(m.itemRarityPct, 0.75)}%+`);
  if (m.waystoneDropPct) l1StatsLabels.push(`Waystone Drop ${scale(m.waystoneDropPct, 0.7)}%+`);

  return [
    // L0: exact tier + all 7 map_filters
    {
      tag: "waystone",
      labels: l0StatsLabels,
      params: {
        ...baseCommon,
        ...(scale(m.monsterRarityPct, 0.9) != null ? { min_monster_rarity: scale(m.monsterRarityPct, 0.9) } : {}),
        ...(scale(m.monsterEffectivenessPct, 0.9) != null ? { min_monster_effectiveness: scale(m.monsterEffectivenessPct, 0.9) } : {}),
        ...(scale(m.packSizePct, 0.9) != null ? { min_pack_size: scale(m.packSizePct, 0.9) } : {}),
        ...(scale(m.itemRarityPct, 0.9) != null ? { min_waystone_iir: scale(m.itemRarityPct, 0.9) } : {}),
        ...(m.revivesAvailable != null ? { min_revives: m.revivesAvailable } : {}),
        ...(scale(m.waystoneDropPct, 0.85) != null ? { min_waystone_drop: scale(m.waystoneDropPct, 0.85) } : {}),
      },
    },
    // L1: exact tier + relaxed juice filters (drop revives)
    {
      tag: "waystone",
      labels: l1StatsLabels,
      params: {
        ...baseCommon,
        ...(scale(m.monsterRarityPct, 0.75) != null ? { min_monster_rarity: scale(m.monsterRarityPct, 0.75) } : {}),
        ...(scale(m.monsterEffectivenessPct, 0.75) != null ? { min_monster_effectiveness: scale(m.monsterEffectivenessPct, 0.75) } : {}),
        ...(scale(m.packSizePct, 0.75) != null ? { min_pack_size: scale(m.packSizePct, 0.75) } : {}),
        ...(scale(m.itemRarityPct, 0.75) != null ? { min_waystone_iir: scale(m.itemRarityPct, 0.75) } : {}),
        ...(scale(m.waystoneDropPct, 0.7) != null ? { min_waystone_drop: scale(m.waystoneDropPct, 0.7) } : {}),
      },
    },
    // L2: bare tier floor
    {
      tag: "waystone",
      labels: tier != null ? [`Waystone Tier ${tier}`] : ["Waystones"],
      params: {
        ...baseCommon,
      },
    },
  ];
}

function buildTabletLevelCandidates(
  stats: { pseudo: CompStat[]; mods: CompStat[] },
  item: ParsedPoe2Item,
  league?: string,
): CompLevelCandidate[] {
  const tabletType = inferTabletType(item);
  const canonicalBase =
    tabletType && tabletType !== "unique"
      ? CANONICAL_TABLET_TYPE_NAMES[tabletType]
      : item.baseType || undefined;

  const rankedMods = [...stats.mods].sort(
    (a, b) => scoreTabletMod(b.label, tabletType).score - scoreTabletMod(a.label, tabletType).score,
  );
  const baseCommon: Trade2LiveSearchParams = {
    league,
    ...(canonicalBase ? { base_type: canonicalBase } : {}),
    corrupted: Boolean(item.corrupted),
    sort: "price_asc",
    limit: CHEAPEST_N,
  };
  const makeStats = (slice: CompStat[], factor: number) =>
    slice.map((c) => {
      const isSmallIntCount =
        c.base != null && Number.isInteger(c.base) && c.base > 0 && c.base <= 5 && !/%/.test(c.label);
      const min = c.base
        ? isSmallIntCount
          ? c.base
          : Math.max(1, Math.floor(c.base * factor))
        : undefined;
      return {
        ...(c.id ? { id: c.id } : { text: c.text }),
        ...(min != null ? { min } : {}),
      };
    });

  const candidates: CompLevelCandidate[] = [];
  if (rankedMods.length >= 4) {
    const top4 = rankedMods.slice(0, 4);
    candidates.push({
      tag: "tablet",
      labels: [canonicalBase ?? "Tablet", ...top4.map((c) => c.label)],
      params: { ...baseCommon, stats: makeStats(top4, 0.9) },
    });
  }
  if (rankedMods.length >= 2) {
    const top3 = rankedMods.slice(0, 3);
    candidates.push({
      tag: "tablet",
      labels: [canonicalBase ?? "Tablet", ...top3.map((c) => c.label)],
      params: { ...baseCommon, stats: makeStats(top3, 0.9) },
    });
    const top2 = rankedMods.slice(0, 2);
    candidates.push({
      tag: "tablet",
      labels: [canonicalBase ?? "Tablet", ...top2.map((c) => c.label)],
      params: { ...baseCommon, stats: makeStats(top2, 0.75) },
    });
  }
  if (rankedMods.length >= 1) {
    const top1 = rankedMods.slice(0, 1);
    candidates.push({
      tag: "tablet",
      labels: [canonicalBase ?? "Tablet", top1[0]!.label],
      params: { ...baseCommon, stats: makeStats(top1, 0.7) },
    });
  }
  // Bare tablet floor
  candidates.push({
    tag: "tablet",
    labels: [canonicalBase ?? "Tablet"],
    params: { ...baseCommon },
  });
  return candidates;
}

function isDefenceGearClass(itemClass: string | null): boolean {
  if (!itemClass) return false;
  return /helmet|body\s*armour|shield|targe|buckler|foc(?:us|i)|boot|glove/i.test(itemClass);
}

function isJewelItem(itemClass: string | null, baseType: string): boolean {
  const cls = (itemClass ?? "").toLowerCase();
  const base = baseType.toLowerCase();
  if (/\b(?:ring|rings|amulet|amulets|belt|belts)\b/.test(`${cls} ${base}`)) return false;
  return /\bjewel(?:s)?\b/.test(cls) || /\b(?:jewel|emerald|sapphire|ruby|diamond)\b/.test(base);
}

function tagDomainLines(lines: readonly string[] | undefined, domain: "implicit" | "enchant"): string[] {
  if (!lines?.length) return [];
  const re = new RegExp(`\\(${domain}\\)`, "i");
  return lines.map((l) => (re.test(l) ? l : `${l} (${domain})`));
}

const num = (s: string) => Number(s.replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, ""));

function sumLines(lines: string[], re: RegExp): number {
  let t = 0;
  for (const l of lines) {
    const m = l.replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, "").match(re);
    if (m) t += Number(m[1]);
  }
  return t;
}

const COMBINE_ROLL_RANGE_RE = /\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g;
const COMBINE_NUM_RE = /[+-]?\d+(?:\.\d+)?/g;

function formatCombinedNumber(n: number): string {
  const rounded = Math.round(n * 100) / 100;
  return Number.isInteger(rounded) ? String(Math.trunc(rounded)) : String(rounded);
}

/**
 * Non-destructively combines mod lines that share an identical numeric template
 * (e.g. two `+10% increased Fire Damage` / `+15% increased Fire Damage` lines -> `+25% increased Fire Damage`),
 * preserving domain suffixes like `(implicit)`/`(enchant)` and keeping singletons verbatim.
 */
export function combineDuplicateModLines(lines: readonly string[]): string[] {
  interface Group {
    firstLine: string;
    templateKey: string;
    nums: number[];
    count: number;
    firstIndex: number;
    parts: string[];
    leadingPluses: boolean[];
  }
  const byKey = new Map<string, Group>();
  const order: Group[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const stripped = raw.replace(COMBINE_ROLL_RANGE_RE, "").replace(/\s+/g, " ").trim();
    if (!stripped) continue;

    const nums: number[] = [];
    const parts: string[] = [];
    const leadingPluses: boolean[] = [];
    let lastEnd = 0;
    for (const m of stripped.matchAll(COMBINE_NUM_RE)) {
      const idx = m.index ?? 0;
      const token = m[0];
      parts.push(stripped.slice(lastEnd, idx));
      leadingPluses.push(token.startsWith("+"));
      nums.push(Number(token));
      lastEnd = idx + token.length;
    }
    parts.push(stripped.slice(lastEnd));

    if (nums.length === 0 || !nums.every(Number.isFinite)) {
      const key = `text::${stripped.toLowerCase()}`;
      if (!byKey.has(key)) {
        const grp: Group = {
          firstLine: raw,
          templateKey: key,
          nums: [],
          count: 1,
          firstIndex: i,
          parts: [stripped],
          leadingPluses: [],
        };
        byKey.set(key, grp);
        order.push(grp);
      }
      continue;
    }

    const templateKey = parts.join("\0").toLowerCase();
    const existing = byKey.get(templateKey);
    if (existing && existing.nums.length === nums.length) {
      for (let j = 0; j < nums.length; j++) {
        existing.nums[j] = existing.nums[j]! + nums[j]!;
      }
      existing.count++;
    } else {
      const grp: Group = {
        firstLine: raw,
        templateKey,
        nums,
        count: 1,
        firstIndex: i,
        parts,
        leadingPluses,
      };
      byKey.set(templateKey, grp);
      order.push(grp);
    }
  }

  return order.map((g) => {
    if (g.count === 1 || g.nums.length === 0) return g.firstLine;
    let out = g.parts[0]!;
    for (let j = 0; j < g.nums.length; j++) {
      const val = g.nums[j]!;
      const sign = g.leadingPluses[j] && val >= 0 ? "+" : "";
      out += `${sign}${formatCombinedNumber(val)}${g.parts[j + 1]!}`;
    }
    return out;
  });
}

function summarizeAttributes(lines: readonly string[]): { str: number; dex: number; int: number; total: number } {
  let str = 0;
  let dex = 0;
  let int = 0;
  for (const raw of lines) {
    const clean = raw.replace(COMBINE_ROLL_RANGE_RE, "");
    const allM = clean.match(/\+(\d+)\s+to\s+all\s+Attributes\b/i);
    if (allM) {
      const v = Number(allM[1]);
      str += v;
      dex += v;
      int += v;
      continue;
    }
    const dualM = clean.match(/\+(\d+)\s+to\s+(Strength|Dexterity|Intelligence)\s+and\s+(Strength|Dexterity|Intelligence)\b/i);
    if (dualM) {
      const v = Number(dualM[1]);
      const a = dualM[2]!.toLowerCase();
      const b = dualM[3]!.toLowerCase();
      if (a === "strength" || b === "strength") str += v;
      if (a === "dexterity" || b === "dexterity") dex += v;
      if (a === "intelligence" || b === "intelligence") int += v;
      continue;
    }
    const singleM = clean.match(/\+(\d+)\s+to\s+(Strength|Dexterity|Intelligence)\b/i);
    if (singleM) {
      const v = Number(singleM[1]);
      const a = singleM[2]!.toLowerCase();
      if (a === "strength") str += v;
      else if (a === "dexterity") dex += v;
      else if (a === "intelligence") int += v;
    }
  }
  return { str, dex, int, total: str + dex + int };
}

/** Meaningful stats in priority order: pseudo totals first (resists, attributes, life/ES/mana), then top-weighted mods. */
export function buildCompStats(
  lines: string[],
  weights: Map<string, number>,
  resolveCtx?: { category?: string; base_type?: string },
  domainHints?: { fracturedKeys?: ReadonlySet<string>; desecratedKeys?: ReadonlySet<string> },
): { pseudo: CompStat[]; mods: CompStat[]; omitted: CompKeyMod[] } {
  const uniqueLines = combineDuplicateModLines([...new Set(lines)]);
  const pseudo: CompStat[] = [];
  const omitted: CompKeyMod[] = [];
  const res = summarizeResistances(uniqueLines);
  const attrTotals = summarizeAttributes(uniqueLines);
  const life = sumLines(uniqueLines, /\+(\d+) to maximum Life\b/i) + Math.floor(attrTotals.str * 2);
  const mana = sumLines(uniqueLines, /\+(\d+) to maximum Mana\b/i) + Math.floor(attrTotals.int * 2);
  const es = sumLines(uniqueLines, /\+(\d+) to maximum Energy Shield\b/i);

  const hasEleResPseudo = res.elemental >= 20;
  const hasChaosResPseudo = res.chaos >= 10;
  const hasAttrsPseudo = attrTotals.total >= 20;
  const hasLifePseudo = life >= 20;
  const hasEsPseudo = es >= 20;
  const hasManaPseudo = mana >= 20;
  const hasStrPseudo = attrTotals.str >= 20;
  const hasDexPseudo = attrTotals.dex >= 20;
  const hasIntPseudo = attrTotals.int >= 20;

  if (hasEleResPseudo) pseudo.push({ id: "pseudo.pseudo_total_elemental_resistance", base: res.elemental, label: `${res.elemental}% total elemental resistance` });
  if (hasChaosResPseudo) pseudo.push({ id: "pseudo.pseudo_total_chaos_resistance", base: res.chaos, label: `${res.chaos}% chaos resistance` });
  if (hasAttrsPseudo) pseudo.push({ id: "pseudo.pseudo_total_attributes", base: attrTotals.total, label: `${attrTotals.total} total attributes` });
  if (hasLifePseudo) pseudo.push({ id: "pseudo.pseudo_total_life", base: life, label: `${life} life` });
  if (hasEsPseudo) pseudo.push({ id: "pseudo.pseudo_total_energy_shield", base: es, label: `${es} energy shield` });
  if (hasManaPseudo) pseudo.push({ id: "pseudo.pseudo_total_mana", base: mana, label: `${mana} mana` });
  if (hasStrPseudo) pseudo.push({ id: "pseudo.pseudo_total_strength", base: attrTotals.str, label: `${attrTotals.str} strength` });
  if (hasDexPseudo) pseudo.push({ id: "pseudo.pseudo_total_dexterity", base: attrTotals.dex, label: `${attrTotals.dex} dexterity` });
  if (hasIntPseudo) pseudo.push({ id: "pseudo.pseudo_total_intelligence", base: attrTotals.int, label: `${attrTotals.int} intelligence` });

  const isCoveredByEmittedPseudo = (l: string): boolean => {
    const clean = l.replace(COMBINE_ROLL_RANGE_RE, "");
    if (/\bResistances?\b/i.test(clean)) {
      const hasEle = /\b(?:all elemental|fire|cold|lightning)\b/i.test(clean);
      const hasChaos = /\bchaos\b/i.test(clean);
      if (hasEle && hasChaos) return hasEleResPseudo && hasChaosResPseudo;
      if (hasEle) return hasEleResPseudo;
      if (hasChaos) return hasChaosResPseudo;
      return false;
    }
    if (/to all Attributes\b/i.test(clean)) {
      return hasAttrsPseudo || (hasStrPseudo && hasDexPseudo && hasIntPseudo);
    }
    const dualM = clean.match(/to (Strength|Dexterity|Intelligence) and (Strength|Dexterity|Intelligence)\b/i);
    if (dualM) {
      const a = dualM[1]!.toLowerCase();
      const b = dualM[2]!.toLowerCase();
      const coversA = a === "strength" ? hasStrPseudo : a === "dexterity" ? hasDexPseudo : hasIntPseudo;
      const coversB = b === "strength" ? hasStrPseudo : b === "dexterity" ? hasDexPseudo : hasIntPseudo;
      return hasAttrsPseudo || (coversA && coversB);
    }
    if (/to Strength\b/i.test(clean)) return hasAttrsPseudo || hasStrPseudo;
    if (/to Dexterity\b/i.test(clean)) return hasAttrsPseudo || hasDexPseudo;
    if (/to Intelligence\b/i.test(clean)) return hasAttrsPseudo || hasIntPseudo;
    if (/to maximum Life\b/i.test(clean)) return hasLifePseudo;
    if (/to maximum Mana\b/i.test(clean)) return hasManaPseudo;
    if (/to maximum Energy Shield\b/i.test(clean)) return hasEsPseudo;
    return false;
  };
  const modScore = (l: string) => {
    const clean = l.replace(/\s*\((?:implicit|enchant)\)\s*$/i, "");
    const baseWeight = weights.get(l) ?? weights.get(clean) ?? 0;
    const isImplicit = /\(implicit\)/i.test(l);
    return baseWeight + highValueModBoost(clean) - (isImplicit ? 0.5 : 0);
  };
  const mods = uniqueLines
    .filter((l) => {
      const key = normalizeModKey(l);
      const isFractured = Boolean(domainHints?.fracturedKeys?.has(key));
      const isDesecrated = Boolean(domainHints?.desecratedKeys?.has(key));
      if (isCoveredByEmittedPseudo(l)) {
        omitted.push({ label: l, included: false, omittedReason: "covered_by_pseudo", ...(isFractured ? { fractured: true } : {}), ...(isDesecrated ? { desecrated: true } : {}) });
        return false;
      }
      if (FLUFF_MOD_RE.test(l)) {
        omitted.push({ label: l, included: false, omittedReason: "fluff_mod", ...(isFractured ? { fractured: true } : {}), ...(isDesecrated ? { desecrated: true } : {}) });
        return false;
      }
      const effectiveCtx = isDesecrated ? { ...resolveCtx, domain: "desecrated" as const } : resolveCtx;
      const resolved = resolveTrade2StatId(l, effectiveCtx);
      if (resolved === null) {
        omitted.push({ label: l, included: false, omittedReason: "unresolved_stat_id", ...(isFractured ? { fractured: true } : {}), ...(isDesecrated ? { desecrated: true } : {}) });
        return false;
      }
      return true;
    })
    .sort((a, b) => modScore(b) - modScore(a))
    .map((l): CompStat => {
      const key = normalizeModKey(l);
      const isFractured = Boolean(domainHints?.fracturedKeys?.has(key));
      const isDesecrated = Boolean(domainHints?.desecratedKeys?.has(key));
      const nums = [...l.replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, "").matchAll(/\d+(?:\.\d+)?/g)];
      // Trade2 filters "Adds A to B ... Damage" by the average (A + B) / 2.
      if (nums.length === 2 && /\bAdds\s+\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\b/i.test(l)) {
        const avg = (Number(nums[0]![0]) + Number(nums[1]![0])) / 2;
        return {
          text: l,
          label: l,
          base: avg,
          isRange: true,
          ...(isFractured ? { fractured: true } : {}),
          ...(isDesecrated ? { desecrated: true } : {}),
        };
      }
      return {
        text: l,
        label: l,
        ...(nums.length === 1 ? { base: num(nums[0]![0]) } : {}),
        ...(isFractured ? { fractured: true } : {}),
        ...(isDesecrated ? { desecrated: true } : {}),
      };
    });
  return { pseudo, mods, omitted };
}

function stripLocalModNoise(line: string): string {
  return line
    .replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, "")
    .replace(/\s*\((?:local|fractured|desecrated|implicit|crafted|enchant|rune|unscalable|augmented)\)/gi, "")
    .trim();
}

/**
 * When Trade2 `equipment_filters.{pdps,edps,dps}.min` is already active from the weapon's
 * header damage & APS, also filtering by raw local phys/ele/AS explicit mods double-constrains
 * the search and eliminates valid equivalent-DPS comps. Preserve fractured rolls as base anchors.
 */
function isWeaponModCoveredByDpsFilter(
  mod: CompStat,
  filters: { minDps?: number; minPdps?: number; minEdps?: number },
): boolean {
  if (mod.fractured) return false;
  const clean = stripLocalModNoise(mod.label);
  if (filters.minPdps != null) {
    if (/^\d+(?:\.\d+)?%\s+increased\s+Physical\s+Damage(?:\s*,\s*\+\d+\s+to\s+Accuracy\s+Rating)?$/i.test(clean)) return true;
    if (/^Adds\s+\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\s+Physical\s+Damage$/i.test(clean)) return true;
  }
  if (filters.minEdps != null) {
    if (/^Adds\s+\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\s+(?:Fire|Cold|Lightning)\s+Damage$/i.test(clean)) return true;
  }
  if (filters.minDps != null || filters.minPdps != null || filters.minEdps != null) {
    if (/^\d+(?:\.\d+)?%\s+increased\s+Attack\s+Speed$/i.test(clean)) return true;
  }
  return false;
}

function levelParams(
  stats: { pseudo: CompStat[]; mods: CompStat[] },
  lvl: (typeof LEVELS)[number],
  item: {
    itemClass: string | null;
    baseType: string;
    ilvl?: number;
    corrupted?: boolean;
    twiceCorrupted?: boolean;
    fractured?: boolean;
    sockets?: number;
    quality?: number;
    defences?: { armour?: number; evasion?: number; energyShield?: number; ward?: number };
  },
  headerMetrics: ParsedItemHeaderMetrics,
  league?: string,
  levelIndex = 0,
): CompLevelCandidate {
  const minCharmSlots = headerMetrics.charmSlots != null && headerMetrics.charmSlots >= 2 ? headerMetrics.charmSlots : undefined;
  const defenceGear = isDefenceGearClass(item.itemClass);
  const def = item.defences;
  const quality = item.quality ?? 0;
  const minEs = defenceGear && def?.energyShield ? Math.floor(normalizeValueAt20Quality(def.energyShield, quality) * lvl.defFactor) : undefined;
  const minEv = defenceGear && def?.evasion ? Math.floor(normalizeValueAt20Quality(def.evasion, quality) * lvl.defFactor) : undefined;
  const minAr = defenceGear && def?.armour ? Math.floor(normalizeValueAt20Quality(def.armour, quality) * lvl.defFactor) : undefined;
  const minWard = defenceGear && def?.ward ? Math.floor(normalizeValueAt20Quality(def.ward, quality) * lvl.defFactor) : undefined;

  const q20Pdps = headerMetrics.pdps != null ? normalizeValueAt20Quality(headerMetrics.pdps, quality) : null;
  const minDps =
    headerMetrics.dps != null && headerMetrics.dps >= 40
      ? Math.floor(headerMetrics.dps * lvl.defFactor)
      : undefined;
  const minPdps =
    q20Pdps != null &&
    q20Pdps >= 40 &&
    q20Pdps >= (headerMetrics.dps ?? 0) * 0.35
      ? Math.floor(q20Pdps * lvl.defFactor)
      : undefined;
  const minEdps =
    headerMetrics.edps != null &&
    headerMetrics.edps >= 40 &&
    headerMetrics.edps >= (headerMetrics.dps ?? 0) * 0.35
      ? Math.floor(headerMetrics.edps * lvl.defFactor)
      : undefined;

  const filteredMods = stats.mods.filter((m) => {
    if (minCharmSlots != null && /\bCharm\s+Slots?\b/i.test(m.label)) return false;
    if (isWeaponModCoveredByDpsFilter(m, { minDps, minPdps, minEdps })) return false;
    return true;
  });
  const chosen = [...stats.pseudo.slice(0, 4), ...filteredMods.slice(0, lvl.mods)];

  const sockets = item.sockets ?? 0;
  const exceptionalSockets = isExceptionalSocketsForClass(item.itemClass ?? "", sockets);
  const minSockets =
    sockets > 0 && (exceptionalSockets || (sockets >= 2 && levelIndex <= 1)) ? sockets : undefined;
  const isSkillGem = Boolean(item.itemClass && /\bgems?\b/i.test(item.itemClass));
  const minQuality = (item.quality ?? 0) > 20 ? (lvl.base ? item.quality : 21) : undefined;
  const minSpirit =
    headerMetrics.spirit != null && headerMetrics.spirit > 0
      ? Math.floor(headerMetrics.spirit * lvl.defFactor)
      : undefined;

  const minIlvl =
    levelIndex === 0
      ? item.ilvl && item.ilvl >= 82
        ? 82
        : item.ilvl && item.ilvl >= 81
          ? 81
          : item.ilvl && item.ilvl > 3
            ? Math.max(1, item.ilvl - 3)
            : undefined
      : item.ilvl && item.ilvl > 3
        ? Math.max(1, item.ilvl - 3)
        : undefined;

  return {
    tag: "standard",
    labels: chosen.map((c) => c.label),
    params: {
      league,
      rarity: "nonunique",
      ...(lvl.base && item.baseType ? { base_type: item.baseType } : {}),
      ...(item.itemClass ? { category: item.itemClass } : {}),
      ...(minIlvl != null ? { min_ilvl: minIlvl } : {}),
      ...(minEs != null ? { min_es: minEs } : {}),
      ...(minEv != null ? { min_evasion: minEv } : {}),
      ...(minAr != null ? { min_armour: minAr } : {}),
      ...(minWard != null ? { min_ward: minWard } : {}),
      ...(minDps != null ? { min_dps: minDps } : {}),
      ...(minPdps != null ? { min_pdps: minPdps } : {}),
      ...(minEdps != null ? { min_edps: minEdps } : {}),
      ...(minSockets != null ? (isSkillGem ? { min_sockets: minSockets } : { min_rune_sockets: minSockets }) : {}),
      ...(minQuality != null ? { min_quality: minQuality } : {}),
      ...(minSpirit != null ? { min_spirit: minSpirit } : {}),
      ...(minCharmSlots != null ? { min_charm_slots: minCharmSlots } : {}),
      corrupted: Boolean(item.corrupted),
      ...(item.twiceCorrupted ? { twice_corrupted: true } : {}),
      fractured: Boolean(item.fractured),
      stats: chosen.map((c) => ({
        ...(c.id ? { id: c.id } : { text: c.text }),
        ...(c.base ? { min: Math.floor(c.base * (c.isRange ? lvl.rangeFactor : lvl.factor)) } : {}),
        ...(c.fractured && !c.id ? { fractured: true } : {}),
        ...(c.desecrated && !c.id ? { desecrated: true } : {}),
      })),
      sort: "price_asc",
      limit: CHEAPEST_N,
    },
  };
}

interface ResolvedFracturedTierFloor {
  modLine: string;
  tier: import("../types.js").ModTierSpec;
  minRoll: number;
  isRange: boolean;
}

function extractListingModRollValue(line: string): { value: number; isRange: boolean } | null {
  const cleaned = line
    .replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, "")
    .replace(/\s*\((?:fractured|desecrated|implicit|crafted|enchant|rune|unscalable|augmented|local)\)/gi, "")
    .trim();
  const rangeMatch = cleaned.match(/\bAdds\s+(\d+(?:\.\d+)?)\s+to\s+(\d+(?:\.\d+)?)\b/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) {
      return { value: (a + b) / 2, isRange: true };
    }
  }
  const nums = [...cleaned.matchAll(/\d+(?:\.\d+)?/g)];
  if (nums.length === 1) {
    const v = Number(nums[0]![0]);
    if (Number.isFinite(v)) return { value: v, isRange: false };
  }
  return null;
}

function resolveFracturedTierFloor(
  baseType: string,
  itemClass: string | null,
  fracturedModLines: readonly string[],
  dataPath?: string,
): ResolvedFracturedTierFloor | null {
  if (!fracturedModLines.length) return null;
  const pool =
    (baseType ? resolveBundledModPool(baseType, dataPath) : null) ??
    (itemClass ? resolveBundledModPool(itemClass, dataPath) : null);
  if (!pool || !pool.tiers.length) return null;

  for (const modLine of fracturedModLines) {
    const tier = matchModLineToTier(modLine, pool.tiers);
    if (!tier || !tier.ranges?.length) continue;

    const isRange =
      tier.ranges.length >= 2 &&
      (/\bAdds\s+#\s+to\s+#\b/i.test(tier.text) || /\bAdds\s+\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\b/i.test(modLine));

    if (isRange) {
      const r0 = tier.ranges[0]!;
      const r1 = tier.ranges[1]!;
      const lo0 = r0.min ?? r0.max;
      const lo1 = r1.min ?? r1.max;
      if (typeof lo0 === "number" && typeof lo1 === "number" && Number.isFinite(lo0) && Number.isFinite(lo1)) {
        const minRoll = (lo0 + lo1) / 2;
        if (minRoll > 0) return { modLine, tier, minRoll, isRange: true };
      }
      continue;
    }

    const r0 = tier.ranges[0]!;
    if (typeof r0.min === "number" && Number.isFinite(r0.min)) {
      const minRoll = typeof r0.max === "number" && Number.isFinite(r0.max) ? Math.min(r0.min, r0.max) : r0.min;
      if (minRoll > 0) return { modLine, tier, minRoll, isRange: false };
    }
  }
  return null;
}

function listingMeetsFracturedTierFloor(
  item: CompLevelCacheItem,
  floor: ResolvedFracturedTierFloor,
): boolean {
  const candidates =
    item.fracturedMods && item.fracturedMods.length > 0
      ? item.fracturedMods
      : item.fractured
        ? item.keyRolls
        : [];
  for (const line of candidates) {
    const matched = matchModLineToTier(line, [floor.tier]);
    if (!matched) continue;
    const roll = extractListingModRollValue(line);
    if (roll !== null && roll.value < floor.minRoll) {
      return false;
    }
  }
  return true;
}

function buildCleanCraftingBaseCandidates(
  stats: { pseudo: CompStat[]; mods: CompStat[] },
  item: {
    rarity: "normal" | "magic" | "rare" | "unique";
    itemClass: string | null;
    baseType: string;
    ilvl?: number;
    corrupted?: boolean;
    twiceCorrupted?: boolean;
    fractured?: boolean;
    sockets?: number;
    quality?: number;
    defences?: { armour?: number; evasion?: number; energyShield?: number; ward?: number };
  },
  headerMetrics: ParsedItemHeaderMetrics,
  cleanBase: CleanCraftingBaseAssessment,
  league?: string,
  opts?: { isTwoModFracturedBase?: boolean; fracturedTierFloor?: ResolvedFracturedTierFloor | null },
): { candidates: CompLevelCandidate[]; fracturedFloorCandidate: CompLevelCandidate | null } {
  const minCharmSlots = headerMetrics.charmSlots != null && headerMetrics.charmSlots >= 2 ? headerMetrics.charmSlots : undefined;
  const filteredMods =
    minCharmSlots != null ? stats.mods.filter((m) => !/\bCharm\s+Slots?\b/i.test(m.label)) : stats.mods;
  const allChosen = [...stats.pseudo.slice(0, 2), ...filteredMods.slice(0, 2)].slice(0, 2);
  const topOne = allChosen.slice(0, 1);

  const defenceGear = isDefenceGearClass(item.itemClass);
  const def = item.defences;
  const quality = item.quality ?? 0;
  const minEs = defenceGear && def?.energyShield ? Math.floor(normalizeValueAt20Quality(def.energyShield, quality) * 0.9) : undefined;
  const minEv = defenceGear && def?.evasion ? Math.floor(normalizeValueAt20Quality(def.evasion, quality) * 0.9) : undefined;
  const minAr = defenceGear && def?.armour ? Math.floor(normalizeValueAt20Quality(def.armour, quality) * 0.9) : undefined;
  const minWard = defenceGear && def?.ward ? Math.floor(normalizeValueAt20Quality(def.ward, quality) * 0.9) : undefined;
  const q20Pdps = headerMetrics.pdps != null ? normalizeValueAt20Quality(headerMetrics.pdps, quality) : null;
  const minDps = headerMetrics.dps != null && headerMetrics.dps >= 40 ? Math.floor(headerMetrics.dps * 0.9) : undefined;
  const minPdps =
    q20Pdps != null &&
    q20Pdps >= 40 &&
    q20Pdps >= (headerMetrics.dps ?? 0) * 0.35
      ? Math.floor(q20Pdps * 0.9)
      : undefined;
  const minEdps =
    headerMetrics.edps != null &&
    headerMetrics.edps >= 40 &&
    headerMetrics.edps >= (headerMetrics.dps ?? 0) * 0.35
      ? Math.floor(headerMetrics.edps * 0.9)
      : undefined;
  const sockets = item.sockets ?? 0;
  const exceptionalSockets = isExceptionalSocketsForClass(item.itemClass ?? "", sockets);
  const minSocketsStrict = sockets > 0 && (exceptionalSockets || sockets >= 2) ? sockets : undefined;
  const minSocketsExceptional = exceptionalSockets ? sockets : undefined;
  const minQuality = (item.quality ?? 0) > 20 ? item.quality : undefined;
  const minSpirit = headerMetrics.spirit != null && headerMetrics.spirit > 0 ? Math.floor(headerMetrics.spirit * 0.9) : undefined;

  const makeStats = (slice: CompStat[], factor: number, rangeFactor: number, statOpts?: { markFractured?: boolean }) =>
    slice.map((c) => {
      let min = c.base ? Math.floor(c.base * (c.isRange ? rangeFactor : factor)) : undefined;
      if (opts?.fracturedTierFloor && c.fractured && Number.isFinite(opts.fracturedTierFloor.minRoll)) {
        const floorMin = opts.fracturedTierFloor.minRoll;
        min = min != null ? Math.max(min, floorMin) : floorMin;
      }
      return {
        ...(c.id ? { id: c.id } : { text: c.text }),
        ...(min != null ? { min } : {}),
        ...(statOpts?.markFractured && c.fractured && !c.id ? { fractured: true } : {}),
      };
    });

  const commonBase = {
    league,
    ...(item.baseType ? { base_type: item.baseType } : {}),
    ...(item.itemClass ? { category: item.itemClass } : {}),
    ...(cleanBase.minCompIlvl != null ? { min_ilvl: cleanBase.minCompIlvl } : {}),
    ...(minQuality != null ? { min_quality: minQuality } : {}),
    ...(minCharmSlots != null ? { min_charm_slots: minCharmSlots } : {}),
    corrupted: false,
    fractured: Boolean(item.fractured),
    sort: "price_asc" as const,
    limit: CHEAPEST_N,
  };

  const isSkillGem = Boolean(item.itemClass && /\bgems?\b/i.test(item.itemClass));
  const rareEquipFilters = {
    ...(minEs != null ? { min_es: minEs } : {}),
    ...(minEv != null ? { min_evasion: minEv } : {}),
    ...(minAr != null ? { min_armour: minAr } : {}),
    ...(minWard != null ? { min_ward: minWard } : {}),
    ...(minDps != null ? { min_dps: minDps } : {}),
    ...(minPdps != null ? { min_pdps: minPdps } : {}),
    ...(minEdps != null ? { min_edps: minEdps } : {}),
    ...(minSocketsStrict != null ? (isSkillGem ? { min_sockets: minSocketsStrict } : { min_rune_sockets: minSocketsStrict }) : {}),
    ...(minSpirit != null ? { min_spirit: minSpirit } : {}),
  };

  const magicEquipFilters = {
    ...(minSocketsExceptional != null ? (isSkillGem ? { min_sockets: minSocketsExceptional } : { min_rune_sockets: minSocketsExceptional }) : {}),
  };

  const candidates: CompLevelCandidate[] = [];

  if (item.fractured) {
    const fracturedStat = filteredMods.find((m) => m.fractured) ?? topOne[0];
    // Fractured 1-2 mod crafting base: never mix with unfractured bricked Rares.
    candidates.push({
      tag: "clean_fractured_base",
      labels: allChosen.map((c) => c.label),
      params: {
        ...commonBase,
        ...rareEquipFilters,
        rarity: "rare",
        open_affixes: Math.min(4, cleanBase.openAffixes),
        stats: makeStats(allChosen, 0.97, 0.92, { markFractured: Boolean(opts?.isTwoModFracturedBase) }),
      },
    });
    candidates.push({
      tag: "clean_fractured_base",
      labels: allChosen.map((c) => c.label),
      params: {
        ...commonBase,
        ...magicEquipFilters,
        rarity: "rare",
        open_affixes: 2,
        stats: makeStats(allChosen, 0.95, 0.88, { markFractured: Boolean(opts?.isTwoModFracturedBase) }),
      },
    });
    if (opts?.isTwoModFracturedBase && fracturedStat) {
      // Dedicated bare single-fractured base floor query: run only when 2-mod combo comps return < minComps.
      const fracturedFloorCandidate: CompLevelCandidate = {
        tag: "clean_fractured_floor",
        labels: [fracturedStat.label],
        params: {
          ...commonBase,
          ...magicEquipFilters,
          rarity: "rare",
          stats: makeStats([fracturedStat], 0.94, 0.86, { markFractured: true }),
        },
      };
      return { candidates, fracturedFloorCandidate };
    }
    if (fracturedStat) {
      candidates.push({
        tag: "clean_fractured_base",
        labels: [fracturedStat.label],
        params: {
          ...commonBase,
          ...magicEquipFilters,
          rarity: "rare",
          stats: makeStats([fracturedStat], 0.94, 0.86),
        },
      });
    }
    return { candidates, fracturedFloorCandidate: null };
  }

  if (item.rarity === "magic") {
    candidates.push({
      tag: "clean_magic_base",
      labels: allChosen.map((c) => c.label),
      params: {
        ...commonBase,
        ...magicEquipFilters,
        rarity: "magic",
        stats: makeStats(allChosen, 0.97, 0.92),
      },
    });
    candidates.push({
      tag: "clean_magic_base",
      labels: topOne.map((c) => c.label),
      params: {
        ...commonBase,
        ...magicEquipFilters,
        rarity: "magic",
        stats: makeStats(topOne, 0.92, 0.85),
      },
    });
    candidates.push({
      tag: "clean_rare_base",
      labels: allChosen.map((c) => c.label),
      params: {
        ...commonBase,
        ...magicEquipFilters,
        rarity: "rare",
        open_affixes: 4,
        stats: makeStats(allChosen, 0.95, 0.88),
      },
    });
    return { candidates, fracturedFloorCandidate: null };
  }

  // Clean 1-2 mod unfractured Rare crafting base (4-5 open affixes):
  // 1) Try clean open-affix Rare comps first.
  // 2) Cross-reference clean Magic crafting-base comps on the same base + ilvl (Trade2 often has 0 1-mod Rares and 20+ Magic bases).
  // 3) Relax Magic roll slightly / top mod.
  // 4) Try 3+ open-affix clean Rare comps.
  // NEVER fall back to unfiltered 6-mod bricked Rares.
  candidates.push({
    tag: "clean_rare_base",
    labels: allChosen.map((c) => c.label),
    params: {
      ...commonBase,
      ...rareEquipFilters,
      rarity: "rare",
      open_affixes: Math.min(4, cleanBase.openAffixes),
      stats: makeStats(allChosen, 0.97, 0.92),
    },
  });
  candidates.push({
    tag: "clean_magic_base_proxy",
    labels: allChosen.map((c) => c.label),
    params: {
      ...commonBase,
      ...magicEquipFilters,
      rarity: "magic",
      stats: makeStats(allChosen, 0.97, 0.92),
    },
  });
  candidates.push({
    tag: "clean_magic_base_proxy",
    labels: topOne.map((c) => c.label),
    params: {
      ...commonBase,
      ...magicEquipFilters,
      rarity: "magic",
      stats: makeStats(topOne, 0.92, 0.85),
    },
  });
  candidates.push({
    tag: "clean_rare_base",
    labels: allChosen.map((c) => c.label),
    params: {
      ...commonBase,
      ...magicEquipFilters,
      rarity: "rare",
      open_affixes: 3,
      stats: makeStats(allChosen, 0.92, 0.85),
    },
  });

  return { candidates, fracturedFloorCandidate: null };
}

function buildUniqueLevelCandidates(
  stats: { pseudo: CompStat[]; mods: CompStat[] },
  item: {
    name: string;
    itemClass: string | null;
    baseType: string;
    corrupted?: boolean;
    sockets?: number;
    quality?: number;
  },
  headerMetrics: ParsedItemHeaderMetrics,
  league?: string,
): Array<{ params: Trade2LiveSearchParams; labels: string[] }> {
  const minSockets = (item.sockets ?? 0) > 0 ? item.sockets : undefined;
  const minQuality = (item.quality ?? 0) > 20 ? item.quality : undefined;
  const minSpirit = headerMetrics.spirit != null && headerMetrics.spirit > 0 ? Math.floor(headerMetrics.spirit * 0.9) : undefined;
  const minCharmSlots = headerMetrics.charmSlots != null && headerMetrics.charmSlots >= 2 ? headerMetrics.charmSlots : undefined;

  const keyStats = [...stats.pseudo.slice(0, 2), ...stats.mods.slice(0, 3)].slice(0, 3);
  const makeStats = (factor: number, count: number) => {
    const slice = keyStats.slice(0, count);
    return {
      labels: slice.map((c) => c.label),
      stats: slice.map((c) => ({
        ...(c.id ? { id: c.id } : { text: c.text }),
        ...(c.base ? { min: Math.floor(c.base * factor) } : {}),
        ...(c.desecrated && !c.id ? { desecrated: true } : {}),
      })),
    };
  };

  const candidates: Array<{ params: Trade2LiveSearchParams; labels: string[] }> = [];
  const baseCommon: Trade2LiveSearchParams = {
    league,
    unique_name: item.name,
    corrupted: Boolean(item.corrupted),
    sort: "price_asc",
    limit: CHEAPEST_N,
  };

  if (keyStats.length > 0) {
    const s0 = makeStats(0.9, 3);
    candidates.push({
      labels: [item.name, ...s0.labels],
      params: {
        ...baseCommon,
        ...(minSockets != null ? { min_rune_sockets: minSockets } : {}),
        ...(minQuality != null ? { min_quality: minQuality } : {}),
        ...(minSpirit != null ? { min_spirit: minSpirit } : {}),
        ...(minCharmSlots != null ? { min_charm_slots: minCharmSlots } : {}),
        stats: s0.stats,
      },
    });

    const s1 = makeStats(0.75, 2);
    candidates.push({
      labels: [item.name, ...s1.labels],
      params: {
        ...baseCommon,
        ...(minSockets != null ? { min_rune_sockets: minSockets } : {}),
        stats: s1.stats,
      },
    });
  }

  candidates.push({
    labels: [item.name, ...(minSockets != null ? [`${minSockets}+ sockets`] : [])],
    params: {
      ...baseCommon,
      ...(minSockets != null ? { min_rune_sockets: minSockets } : {}),
      ...(minQuality != null ? { min_quality: minQuality } : {}),
      ...(minCharmSlots != null ? { min_charm_slots: minCharmSlots } : {}),
    },
  });

  if (minSockets != null || minQuality != null || minCharmSlots != null) {
    candidates.push({
      labels: [item.name],
      params: baseCommon,
    });
  }

  return candidates;
}

function toChaos(p: Trade2ItemPrice | null, r: { chaosPerDivine: number; chaosPerExalted: number }): number | null {
  if (!p || !(p.amount > 0)) return null;
  const c = p.currency.toLowerCase();
  if (c === "chaos" || c === "chaos-orb") return p.amount;
  if (c === "divine" || c === "divine-orb") return p.amount * r.chaosPerDivine;
  if (c === "exalted" || c === "exalted-orb") return p.amount * r.chaosPerExalted;
  return null;
}

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  return sorted[lo]! + (sorted[Math.min(lo + 1, sorted.length - 1)]! - sorted[lo]!) * (pos - lo);
}

/**
 * Robust comp floor against price-fixer bait listings:
 * drops entries below `0.35 * median` (capped at `Math.floor(len / 2)` removals),
 * then returns the 3rd-cheapest remaining listing (or highest available if < 3 remain).
 */
export function robustCompFloor(prices: readonly number[]): number | null {
  const valid = prices.filter((p) => Number.isFinite(p) && p > 0).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const median = quantile(valid, 0.5);
  const threshold = 0.35 * median;
  const maxDrop = Math.floor(valid.length / 2);
  let dropped = 0;
  const kept: number[] = [];
  for (const p of valid) {
    if (p < threshold && dropped < maxDrop) {
      dropped++;
      continue;
    }
    kept.push(p);
  }
  if (kept.length === 0) return null;
  return kept[Math.min(2, kept.length - 1)]!;
}

function normalizeModTemplateKey(line: string): string {
  return normalizeModKey(line)
    .replace(/[+-]?\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim();
}

interface AffixSlotAnalysis {
  rarity: "normal" | "magic" | "rare" | "unique";
  maxAffixes: number;
  maxPrefixes: number;
  maxSuffixes: number;
  totalAffixes: number;
  openAffixes: number;
  prefixCount: number | null;
  suffixCount: number | null;
  openPrefixes: number | null;
  openSuffixes: number | null;
}

function collectUniqueModLines(groups: ReadonlyArray<readonly string[] | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const grp of groups) {
    if (!grp) continue;
    for (const raw of grp) {
      const line = raw.trim();
      if (!line) continue;
      const key = normalizeModKey(line);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(line);
    }
  }
  return out;
}

function countAffixSidesFromRaw(raw: string | undefined): { prefixCount: number; suffixCount: number } | null {
  if (!raw) return null;
  const matches = [...raw.matchAll(/^\{\s*(?:(?:Desecrated|Crafted|Fractured|Essence)\s+)?(Prefix|Suffix)\s+Modifier\b/gim)];
  if (matches.length === 0) return null;
  let prefixCount = 0;
  let suffixCount = 0;
  for (const m of matches) {
    if (m[1]?.toLowerCase() === "prefix") prefixCount++;
    else if (m[1]?.toLowerCase() === "suffix") suffixCount++;
  }
  return { prefixCount, suffixCount };
}

function analyzeAffixSlots(
  rarity: "normal" | "magic" | "rare" | "unique",
  modLines: readonly string[],
  opts: {
    isJewel: boolean;
    baseType?: string;
    itemClass?: string | null;
    raw?: string;
    dataPath?: string;
  },
): AffixSlotAnalysis | null {
  if (rarity !== "magic" && rarity !== "rare") return null;
  const maxAffixes = rarity === "magic" ? 2 : opts.isJewel ? 4 : 6;
  const maxPrefixes = maxAffixes / 2;
  const maxSuffixes = maxAffixes / 2;
  const totalAffixes = modLines.length;
  const openAffixes = Math.max(0, maxAffixes - totalAffixes);

  let prefixCount: number | null = null;
  let suffixCount: number | null = null;

  const fromRaw = countAffixSidesFromRaw(opts.raw);
  if (fromRaw && fromRaw.prefixCount + fromRaw.suffixCount === totalAffixes) {
    prefixCount = fromRaw.prefixCount;
    suffixCount = fromRaw.suffixCount;
  } else if (totalAffixes > 0) {
    const pool =
      (opts.baseType ? resolveBundledModPool(opts.baseType, opts.dataPath) : null) ??
      (opts.itemClass ? resolveBundledModPool(opts.itemClass, opts.dataPath) : null);
    if (pool && pool.tiers.length > 0) {
      let p = 0;
      let s = 0;
      let matchedAll = true;
      for (const line of modLines) {
        const tier = matchModLineToTier(line, pool.tiers);
        if (tier?.side === "prefix") p++;
        else if (tier?.side === "suffix") s++;
        else {
          matchedAll = false;
          break;
        }
      }
      if (matchedAll) {
        prefixCount = p;
        suffixCount = s;
      }
    }
  }

  return {
    rarity,
    maxAffixes,
    maxPrefixes,
    maxSuffixes,
    totalAffixes,
    openAffixes,
    prefixCount,
    suffixCount,
    openPrefixes: prefixCount != null ? Math.max(0, maxPrefixes - prefixCount) : null,
    openSuffixes: suffixCount != null ? Math.max(0, maxSuffixes - suffixCount) : null,
  };
}

function getCompItemModLines(it: CompLevelCacheItem): string[] {
  return collectUniqueModLines([it.fracturedMods, it.desecratedMods, it.craftedMods, it.explicitMods]);
}

function hasCompModMetadata(it: CompLevelCacheItem): boolean {
  return Boolean(
    it.fractured ||
      (it.fracturedMods?.length ?? 0) > 0 ||
      (it.desecratedMods?.length ?? 0) > 0 ||
      (it.craftedMods?.length ?? 0) > 0 ||
      (it.explicitMods?.length ?? 0) > 0,
  );
}

/**
 * Trims extreme lowball price-fixer bait (`< 40%` of the 3rd-lowest listing when `>= 4` comps exist),
 * absurd unsold top outliers (`> 3x` median when `>= 4` comps exist), and Tukey 1.5xIQR outliers.
 */
function trimCompOutliers<T>(
  entries: readonly T[],
  getPrice: (e: T) => number,
): { kept: T[]; priceFixersRemoved: number; topOutliersRemoved: number; tukeyRemoved: number } {
  const sorted = [...entries].sort((a, b) => getPrice(a) - getPrice(b));
  if (sorted.length < 4) {
    return { kept: sorted, priceFixersRemoved: 0, topOutliersRemoved: 0, tukeyRemoved: 0 };
  }

  let kept = sorted;
  let priceFixersRemoved = 0;
  const maxLowDrops = Math.floor(sorted.length / 2);
  while (kept.length >= 4 && priceFixersRemoved < maxLowDrops) {
    const low = getPrice(kept[0]!);
    const third = getPrice(kept[2]!);
    if (third > 0 && low < PRICE_FIXER_MIN_RATIO_VS_THIRD * third) {
      kept = kept.slice(1);
      priceFixersRemoved++;
    } else {
      break;
    }
  }

  let topOutliersRemoved = 0;
  if (kept.length >= 4) {
    const med = quantile(kept.map(getPrice), 0.5);
    if (med > 0) {
      const cap = TOP_OUTLIER_MAX_RATIO_VS_MEDIAN * med;
      const filtered = kept.filter((e) => getPrice(e) <= cap);
      if (filtered.length > 0 && filtered.length < kept.length) {
        topOutliersRemoved = kept.length - filtered.length;
        kept = filtered;
      }
    }
  }

  let tukeyRemoved = 0;
  if (kept.length >= 4) {
    const vals = kept.map(getPrice);
    const q1 = quantile(vals, 0.25);
    const q3 = quantile(vals, 0.75);
    const iqr = q3 - q1;
    const lo = q1 - 1.5 * iqr;
    const hi = q3 + 1.5 * iqr;
    const filtered = kept.filter((e) => {
      const p = getPrice(e);
      return p >= lo && p <= hi;
    });
    if (filtered.length > 0 && filtered.length < kept.length) {
      tukeyRemoved = kept.length - filtered.length;
      kept = filtered;
    }
  }

  return { kept, priceFixersRemoved, topOutliersRemoved, tukeyRemoved };
}

/** Quartiles of the cheapest comps after price-fixer, top-outlier, and Tukey-fence removal (needs >= 4 points). */
export function summarizeCompPrices(prices: number[]): {
  q1: number;
  median: number;
  q3: number;
  min: number;
  max: number;
  kept: number;
  removed: number;
  priceFixersRemoved: number;
  topOutliersRemoved: number;
} {
  const { kept, priceFixersRemoved, topOutliersRemoved } = trimCompOutliers(prices, (p) => p);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return {
    q1: r2(quantile(kept, 0.25)),
    median: r2(quantile(kept, 0.5)),
    q3: r2(quantile(kept, 0.75)),
    min: kept[0]!,
    max: kept[kept.length - 1]!,
    kept: kept.length,
    removed: prices.length - kept.length,
    priceFixersRemoved,
    topOutliersRemoved,
  };
}

const UNIQUE_SCOUT_CATEGORIES = new Set(["armour", "weapon", "accessory", "jewel", "flask", "sanctum", "map"]);

type NamedCommodityMatch = {
  name: string;
  category: string;
  source: "live_catalog" | "runes_pack";
};

const liveCatalogCommodityCache = new Map<string, Map<string, NamedCommodityMatch>>();

function loadLiveCatalogCommodities(dataPath?: string): Map<string, NamedCommodityMatch> {
  const cacheKey = dataPath ?? "__default__";
  const cached = liveCatalogCommodityCache.get(cacheKey);
  if (cached) return cached;

  const map = new Map<string, NamedCommodityMatch>();
  const candidates = [
    ...(dataPath ? [join(dataPath, "live-catalog-1.0.json")] : []),
    fileURLToPath(new URL("../../data/live-catalog-1.0.json", import.meta.url)),
    resolve(process.cwd(), "data", "live-catalog-1.0.json"),
    resolve(process.cwd(), "packages/exile-mcp/data", "live-catalog-1.0.json"),
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const parsed = JSON.parse(readFileSync(p, "utf8")) as { categories?: Record<string, string[]> };
      for (const [category, names] of Object.entries(parsed.categories ?? {})) {
        if (UNIQUE_SCOUT_CATEGORIES.has(category.toLowerCase()) || !Array.isArray(names)) continue;
        for (const rawName of names) {
          if (typeof rawName !== "string") continue;
          const name = rawName.trim();
          if (!name || isRemovedRune(name)) continue;
          const lower = name.toLowerCase();
          if (!map.has(lower)) map.set(lower, { name, category, source: "live_catalog" });
        }
      }
      break;
    } catch {
      // fall through to runes pack
    }
  }
  liveCatalogCommodityCache.set(cacheKey, map);
  return map;
}

function inferRunePackScoutCategory(name: string): string {
  if (/\bsoul core\b/i.test(name)) return "ultimatum";
  if (/\bidol\b/i.test(name)) return "idol";
  if (/\bthesis\b/i.test(name)) return "incursion";
  return "runes";
}

function resolveNamedCommodityOrSocketable(
  item: { name?: string | null; baseType?: string | null },
  dataPath?: string,
): NamedCommodityMatch | null {
  const candidates = [...new Set([item.name, item.baseType].map((s) => s?.trim() ?? "").filter(Boolean))];
  if (candidates.length === 0) return null;

  const catalog = loadLiveCatalogCommodities(dataPath);
  for (const cand of candidates) {
    if (isRemovedRune(cand)) return null;
    const hit = catalog.get(cand.toLowerCase());
    if (hit) return hit;
  }

  try {
    const runesPack = loadRunesPack10(dataPath);
    for (const cand of candidates) {
      const lower = cand.toLowerCase();
      for (const runeName of Object.keys(runesPack.runes)) {
        if (runeName.toLowerCase() === lower) {
          if (isRemovedRune(runeName)) return null;
          return {
            name: runeName,
            category: inferRunePackScoutCategory(runeName),
            source: "runes_pack",
          };
        }
      }
    }
  } catch {
    // runes pack unavailable; ignore
  }
  return null;
}

async function resolveCompExchangeRates(league: string, opts: Trade2SearchOptions = {}): Promise<CompExchangeRates> {
  const rates = await fetchExchangeRates(league, opts);
  const suspiciousExRate =
    rates.chaosPerExalted != null &&
    rates.chaosPerExalted >= 0.99 &&
    (rates.chaosPerDivine == null || rates.chaosPerDivine > 5);

  if (rates.chaosPerDivine && rates.chaosPerExalted && !suspiciousExRate) {
    return rates;
  }

  if (rates.chaosPerDivine) {
    const direct = await fetchDirectExPerDivineWithMeta(league, opts);
    if (direct.value && direct.value > rates.chaosPerDivine) {
      const now = (opts.nowImpl ?? Date.now)();
      const ratesMs = Date.parse(rates.fetchedAt);
      const mergedMs =
        direct.savedAt !== null && Number.isFinite(direct.savedAt) && Number.isFinite(ratesMs)
          ? Math.min(ratesMs, direct.savedAt)
          : Number.isFinite(ratesMs)
            ? ratesMs
            : (direct.savedAt ?? now);
      const isCached = Boolean(rates.cached) || direct.source === "disk_cache" || direct.source === "stale_cache";
      const mergedSource: FreshnessSource =
        rates.cacheSource === "stale_cache" || direct.source === "stale_cache"
          ? "stale_cache"
          : rates.cacheSource === "disk_cache" || direct.source === "disk_cache"
            ? "disk_cache"
            : rates.cacheSource === "memory_cache"
              ? "memory_cache"
              : "live";
      return {
        chaosPerDivine: rates.chaosPerDivine,
        chaosPerExalted: rates.chaosPerDivine / direct.value,
        exaltedPerDivine: direct.value,
        source: "trade2_exchange",
        fetchedAt: new Date(mergedMs).toISOString(),
        cached: isCached,
        cacheSource: mergedSource,
        ageSec: Math.max(0, Math.floor((now - mergedMs) / 1000)),
      };
    }
  }

  try {
    const scout = await fetchPoe2ScoutPrices({ league, category: "currency", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent });
    const divEx = scout.items.find((i) => /^divine orb$/i.test(i.name))?.priceEx ?? null;
    const chaosEx = scout.items.find((i) => /^chaos orb$/i.test(i.name))?.priceEx ?? null;
    if (divEx && divEx > 0 && chaosEx && chaosEx > 0) {
      const now = (opts.nowImpl ?? Date.now)();
      const chaosPerDivine = rates.chaosPerDivine ?? divEx / chaosEx;
      const exaltedPerDivine = divEx;
      return {
        chaosPerDivine,
        chaosPerExalted: chaosPerDivine / exaltedPerDivine,
        exaltedPerDivine,
        source: "poe2scout",
        fetchedAt: new Date(now).toISOString(),
        cached: false,
        cacheSource: "live",
        ageSec: 0,
      };
    }
  } catch {
    // poe2scout unavailable: fall back to whatever Trade2 exchange returned
  }

  return rates;
}

/**
 * Prices an item from live Trade2 comps first (pseudo totals + top mods, relaxed progressively), falling back to the
 * zero-comp heuristic (labelled `heuristic_fallback`, low confidence) only when comps are insufficient or unavailable.
 */
export async function priceItemWithComps(input: CompPriceInput): Promise<CompPriceResult> {
  if (typeof input.item_text !== "string" || Buffer.byteLength(input.item_text, "utf8") > MAX_ITEM_TEXT_BYTES) {
    throw new Error(`Item text exceeds ${MAX_ITEM_TEXT_BYTES} byte safety limit`);
  }
  const live = input.liveComps ?? process.env.EXILE_MCP_LIVE_COMPS !== "0";
  const allowHeuristicGuess = input.allowHeuristicGuess === true;
  const nowImpl = input.trade?.nowImpl ?? Date.now;
  const bypassResultCache = !live || input.trade?.bypassCache === true || input.trade?.noCache === true;
  const normalizedItemText = input.item_text.replace(/\r\n?/g, "\n").trim();
  const itemTextHash = createHash("sha256").update(normalizedItemText, "utf8").digest("hex");
  const cacheLeagueKey = resolveTradeLeague(input.league, input.trade?.defaultLeague).trim().toLowerCase();
  const resultCacheKey = [
    itemTextHash,
    cacheLeagueKey,
    allowHeuristicGuess ? "guess" : "strict",
    input.league_stage ?? "",
    input.divine_in_exalted ?? "",
    input.chaos_per_divine ?? "",
    input.minComps ?? 5,
    input.craftEvEx ?? "",
  ].join("|");

  if (!bypassResultCache) {
    const cached = lruGet(compResultLru, resultCacheKey);
    if (cached && cached.expiresAt > nowImpl()) {
      const replayNow = nowImpl();
      const prevFresh = cached.result.comps.freshness;
      const refreshedListing = prevFresh?.listing
        ? refreshInputFreshness(prevFresh.listing, replayNow, "memory_cache")
        : undefined;
      const refreshedRate = prevFresh?.rate
        ? refreshInputFreshness(
            prevFresh.rate,
            replayNow,
            prevFresh.rate.source === "input" ? undefined : "memory_cache",
          )
        : undefined;
      const freshness =
        refreshedListing || refreshedRate
          ? buildPriceFreshness({ listing: refreshedListing, rate: refreshedRate })
          : undefined;
      const { freshness_note: _prevNote, ...rest } = cached.result;
      const refreshedRates = cached.result.comps.rates
        ? {
            ...cached.result.comps.rates,
            ...(refreshedRate && refreshedRate.source !== "input"
              ? {
                  cached: refreshedRate.cached,
                  ...(refreshedRate.ageSec !== null ? { ageSec: refreshedRate.ageSec } : {}),
                }
              : {}),
          }
        : null;
      return {
        ...rest,
        ...(freshness?.anyCached ? { freshness_note: freshness.note } : {}),
        comps: {
          ...cached.result.comps,
          rates: refreshedRates,
          ...(freshness ? { freshness } : {}),
        },
      };
    }
    if (cached) compResultLru.delete(resultCacheKey);
  }

  const levels: CompLevelReport[] = [];
  let rates: CompExchangeRates | null = null;
  let lastAttemptedUrl: string | null = null;
  let keyMods: CompKeyMod[] = [];
  const suppliedRates =
    input.divine_in_exalted && input.chaos_per_divine && input.divine_in_exalted > 0 && input.chaos_per_divine > 0;

  const base = (): ReturnType<typeof pricePoe2Item> => {
    const calibration = input.calibration ?? loadLiveCalibrationProfile();
    return pricePoe2Item({
      item_text: input.item_text,
      league: input.league,
      league_stage: input.league_stage,
      divine_in_exalted: input.divine_in_exalted ?? rates?.exaltedPerDivine ?? undefined,
      chaos_per_divine: input.chaos_per_divine ?? rates?.chaosPerDivine ?? undefined,
      meta_context: input.meta_context,
      dataPath: input.dataPath,
      ...(calibration ? { calibration } : {}),
    });
  };

  const ratesView = (r: CompExchangeRates) => ({
    chaosPerDivine: r.chaosPerDivine,
    chaosPerExalted: r.chaosPerExalted,
    exaltedPerDivine: r.exaltedPerDivine,
    source: r.source,
    fetchedAt: r.fetchedAt,
    ...(r.cached !== undefined ? { cached: r.cached } : {}),
    ...(r.ageSec !== undefined ? { ageSec: r.ageSec } : {}),
  });

  const buildFreshnessSnapshot = (
    listing?: InputFreshness | null,
    nowMs = nowImpl(),
  ): PriceFreshness | undefined => {
    const rateFreshness: InputFreshness | undefined = suppliedRates
      ? makeInputFreshness(null, nowMs, "input")
      : rates
        ? makeInputFreshness(
            Date.parse(rates.fetchedAt),
            nowMs,
            rates.cacheSource ?? (rates.cached ? "disk_cache" : rates.source === "unavailable" ? "fallback" : "live"),
          )
        : undefined;
    const refreshedListing = listing ? refreshInputFreshness(listing, nowMs) : undefined;
    if (!refreshedListing && !rateFreshness) return undefined;
    return buildPriceFreshness({ listing: refreshedListing, rate: rateFreshness });
  };

  const deriveEmptyReason = (explicit?: CompEmptyReason): CompEmptyReason => {
    if (explicit) return explicit;
    for (const lvl of levels) {
      if (lvl.errorCode === "rate_limited" || (lvl.error && /rate[_ ]limit|\b429\b/i.test(lvl.error))) {
        return "rate_limited";
      }
      if (lvl.errorCode === "cloudflare_blocked" || (lvl.error && /cloudflare/i.test(lvl.error))) {
        return "cloudflare_blocked";
      }
      if (lvl.errorCode === "soft_timeout" || (lvl.error && /timeout|timed out|abort/i.test(lvl.error))) {
        return "timeout";
      }
    }
    return "zero_listings";
  };

  const buildClosestCompDiffs = (
    userItem: ParsedPoe2Item,
    userAffixes: AffixSlotAnalysis | null,
    listings: readonly CompListingEvidence[],
    rawItems: readonly CompLevelCacheItem[] | undefined,
    isJewelItemFlag: boolean,
  ): CompClosestDiff[] => {
    if (listings.length === 0) return [];
    const userModLines = collectUniqueModLines([
      userItem.fracturedMods,
      userItem.desecrated,
      userItem.craftedMods,
      userItem.explicits,
    ]);
    const userModByTemplate = new Map<string, string>();
    for (const line of userModLines) {
      const tk = normalizeModTemplateKey(line);
      if (tk && !userModByTemplate.has(tk)) userModByTemplate.set(tk, line);
    }

    return listings.slice(0, CLOSEST_COMPS_MAX).map((listing, idx) => {
      const rawItem = rawItems?.[idx];
      const compLines = rawItem ? getCompItemModLines(rawItem) : [];
      const effectiveCompLines = compLines.length > 0 ? compLines : listing.keyRolls;
      const compModByTemplate = new Map<string, string>();
      for (const line of effectiveCompLines) {
        const tk = normalizeModTemplateKey(line);
        if (tk && !compModByTemplate.has(tk)) compModByTemplate.set(tk, line);
      }
      const missingMods: string[] = [];
      const sharedMods: string[] = [];
      for (const [tk, display] of userModByTemplate.entries()) {
        if (compModByTemplate.has(tk)) sharedMods.push(display);
        else missingMods.push(display);
      }
      const extraMods: string[] = [];
      for (const [tk, display] of compModByTemplate.entries()) {
        if (!userModByTemplate.has(tk)) extraMods.push(display);
      }

      const compRarity = rawItem?.rarity ?? (compLines.length > 2 ? "rare" : undefined);
      const compAffixAnalysis =
        userAffixes && compLines.length > 0 && (compRarity === "rare" || compRarity === "magic")
          ? analyzeAffixSlots(compRarity, compLines, {
              isJewel: isJewelItemFlag,
              baseType: listing.baseType || userItem.baseType,
              itemClass: userItem.itemClass,
              dataPath: input.dataPath,
            })
          : null;
      const compAffixCount = compLines.length > 0 ? compLines.length : null;
      const compOpenAffixes = compAffixAnalysis?.openAffixes ?? null;
      const userOpenAffixes = userAffixes?.openAffixes ?? null;
      const openAffixDelta =
        compOpenAffixes != null && userOpenAffixes != null ? compOpenAffixes - userOpenAffixes : null;
      const fracturedMismatch =
        rawItem && hasCompModMetadata(rawItem)
          ? Boolean(userItem.fractured) !== Boolean(rawItem.fractured)
          : Boolean(userItem.fractured) !== Boolean(listing.fractured) && listing.fractured;

      return {
        name: listing.name,
        baseType: listing.baseType,
        price: listing.price,
        chaosEquivalent: listing.chaosEquivalent,
        divEquivalent: listing.divEquivalent,
        exEquivalent: listing.exEquivalent,
        ilvl: listing.ilvl,
        corrupted: listing.corrupted,
        fractured: listing.fractured,
        indexed: listing.indexed,
        ageLabel: listing.ageLabel,
        directUrl: listing.directUrl,
        compAffixCount,
        compOpenAffixes,
        userOpenAffixes,
        openAffixDelta,
        fracturedMismatch,
        missingMods,
        extraMods,
        sharedMods,
      };
    });
  };

  const buildNoCompsResult = (opts: {
    status: "no_live_comps" | "thin_market";
    reason: string;
    emptyReason: CompEmptyReason;
    listings?: CompListingEvidence[];
    rawCompItems?: CompLevelCacheItem[];
    usedLevel?: number | null;
    compCount?: number;
    outliersRemoved?: number;
    staleListingsExcluded?: number;
    priceFixersRemoved?: number;
    topOutliersRemoved?: number;
    chaos?: CompPriceResult["comps"]["chaos"];
    fracturedFloor?: CompPriceResult["comps"]["fracturedFloor"];
    fracturedFloorDiv?: number;
    searchUrl?: string | null;
    extraTips?: string[];
    extraCaveat?: string;
    extraWarnings?: string[];
    listingFreshness?: InputFreshness | null;
    overrideTierBand?: ZeroCompPriceEstimate["tierBand"];
    overrideMinChaos?: number;
    overrideMaxChaos?: number;
    overrideMinEx?: number;
    overrideMaxEx?: number;
    overrideMinDiv?: number;
    overrideMaxDiv?: number;
    overrideListCurrency?: CompPriceResult["recommendedListCurrency"];
    overrideStartPrice?: string;
  }): CompPriceResult => {
    const h = base();
    const isJewelForDiff = !isTabletItem(h.item) && !isWaystoneItem(h.item) && isJewelItem(h.item.itemClass, h.item.baseType);
    const userAffixesForDiff =
      h.item.rarity !== "unique" && !isTabletItem(h.item) && !isWaystoneItem(h.item)
        ? analyzeAffixSlots(
            h.item.rarity,
            collectUniqueModLines([h.item.fracturedMods, h.item.desecrated, h.item.craftedMods, h.item.explicits]),
            {
              isJewel: isJewelForDiff,
              baseType: h.item.baseType,
              itemClass: h.item.itemClass,
              raw: h.item.raw,
              dataPath: input.dataPath,
            },
          )
        : null;
    const unrevealed = h.item.rarity === "unique" ? extractDesecratedUniqueInfo(h.item) : null;
    const unrevealedNote = unrevealed?.hasUnrevealedDesecrated ? formatUnrevealedDesecratedNote(unrevealed.unrevealedLines) : null;
    const resolvedUrl = opts.searchUrl ?? lastAttemptedUrl ?? h.tradeSearchUrl;
    const listings = opts.listings ?? [];
    const closestComps = buildClosestCompDiffs(h.item, userAffixesForDiff, listings, opts.rawCompItems, isJewelForDiff);
    const warnings: string[] = [...(opts.extraWarnings ?? [])];
    if ((opts.staleListingsExcluded ?? 0) > 0) {
      warnings.push(
        `Excluded ${opts.staleListingsExcluded} stale listing(s) older than 7 days from comp pricing.`,
      );
    }
    const sellingTips = [
      ...(opts.extraTips ?? []),
      ...(unrevealedNote ? [unrevealedNote.tip] : []),
      ...h.sellingTips,
    ];
    const baseLabelNote =
      opts.status === "thin_market"
        ? `Thin market (${reasonShort(opts.reason)}).`
        : `No live comps (${opts.reason}).`;

    if (allowHeuristicGuess) {
      const caveat = `${baseLabelNote} Refused confident comp price (<3 clean comps); showing low-confidence heuristic estimate because allowHeuristicGuess=true.${opts.extraCaveat ? ` ${opts.extraCaveat}` : ""} ${h.caveat}${unrevealedNote ? ` ${unrevealedNote.caveat}` : ""}`;
      const freshness = buildFreshnessSnapshot(opts.listingFreshness);
      return {
        ...h,
        sellingTips,
        ...(rates?.source === "trade2_exchange" && !suppliedRates ? { rateSource: "live_exchange" as const } : {}),
        pricingMethod: "heuristic_fallback",
        priceStatus: opts.status,
        priceSource: "heuristic",
        zeroCompFallback: true,
        confidence: "low",
        pricing_confidence: "refused_insufficient_comps",
        refused_reason: opts.reason,
        closest_comps: closestComps,
        ...(opts.staleListingsExcluded ? { staleListingsExcluded: opts.staleListingsExcluded } : {}),
        ...(opts.priceFixersRemoved ? { priceFixersRemoved: opts.priceFixersRemoved } : {}),
        ...(opts.topOutliersRemoved ? { topOutliersRemoved: opts.topOutliersRemoved } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        emptyReason: opts.emptyReason,
        keyMods,
        tierBand: opts.overrideTierBand ?? h.tierBand,
        estimatedMinEx: opts.overrideMinEx ?? h.estimatedMinEx,
        estimatedMaxEx: opts.overrideMaxEx ?? h.estimatedMaxEx,
        estimatedMinDiv: opts.overrideMinDiv ?? h.estimatedMinDiv,
        estimatedMaxDiv: opts.overrideMaxDiv ?? h.estimatedMaxDiv,
        estimatedMinChaos: opts.overrideMinChaos ?? h.estimatedMinChaos,
        estimatedMaxChaos: opts.overrideMaxChaos ?? h.estimatedMaxChaos,
        recommendedListCurrency: opts.overrideListCurrency ?? h.recommendedListCurrency,
        recommendedStartPrice: opts.overrideStartPrice ?? h.recommendedStartPrice,
        ...(opts.fracturedFloorDiv != null ? { fractured_floor_div: opts.fracturedFloorDiv } : {}),
        ...(freshness?.anyCached ? { freshness_note: freshness.note } : {}),
        compSearchUrl: resolvedUrl,
        tradeSearchUrl: resolvedUrl,
        caveat,
        heuristicEstimate: {
          minEx: h.estimatedMinEx,
          maxEx: h.estimatedMaxEx,
          minDiv: h.estimatedMinDiv,
          maxDiv: h.estimatedMaxDiv,
          tierBand: h.tierBand,
        },
        comps: {
          levels,
          usedLevel: opts.usedLevel ?? null,
          count: opts.compCount ?? listings.length,
          outliersRemoved: opts.outliersRemoved ?? 0,
          chaos: opts.chaos ?? null,
          rates: rates && ratesView(rates),
          ...(freshness ? { freshness } : {}),
          listings,
          fallbackReason: opts.reason,
          ...(opts.fracturedFloor ? { fracturedFloor: opts.fracturedFloor } : {}),
        },
      };
    }

    const strictCaveat =
      opts.status === "thin_market"
        ? `Thin market (${opts.reason}). Returning ${listings.length} live listing(s) in closest_comps without inventing a numeric price range. Open compSearchUrl to verify listings directly.${opts.extraCaveat ? ` ${opts.extraCaveat}` : ""}${unrevealedNote ? ` ${unrevealedNote.caveat}` : ""}`
        : `No live comps (${opts.reason}). Numeric estimate withheld rather than guessing — open compSearchUrl to check Trade2 manually.${opts.extraCaveat ? ` ${opts.extraCaveat}` : ""}${unrevealedNote ? ` ${unrevealedNote.caveat}` : ""}`;

    const freshness = buildFreshnessSnapshot(opts.listingFreshness);
    return {
      ...h,
      sellingTips,
      ...(rates?.source === "trade2_exchange" && !suppliedRates ? { rateSource: "live_exchange" as const } : {}),
      pricingMethod: "heuristic_fallback",
      priceStatus: opts.status,
      priceSource: opts.status === "thin_market" ? "live_comps" : "none",
      zeroCompFallback: true,
      confidence: "low",
      pricing_confidence: "refused_insufficient_comps",
      refused_reason: opts.reason,
      closest_comps: closestComps,
      ...(opts.staleListingsExcluded ? { staleListingsExcluded: opts.staleListingsExcluded } : {}),
      ...(opts.priceFixersRemoved ? { priceFixersRemoved: opts.priceFixersRemoved } : {}),
      ...(opts.topOutliersRemoved ? { topOutliersRemoved: opts.topOutliersRemoved } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      emptyReason: opts.emptyReason,
      keyMods,
      tierBand: null,
      estimatedMinEx: null,
      estimatedMaxEx: null,
      estimatedMinDiv: null,
      estimatedMaxDiv: null,
      estimatedMinChaos: null,
      estimatedMaxChaos: null,
      recommendedStartPrice: null,
      ...(opts.fracturedFloorDiv != null ? { fractured_floor_div: opts.fracturedFloorDiv } : {}),
      ...(freshness?.anyCached ? { freshness_note: freshness.note } : {}),
      compSearchUrl: resolvedUrl,
      tradeSearchUrl: resolvedUrl,
      caveat: strictCaveat,
      comps: {
        levels,
        usedLevel: opts.usedLevel ?? null,
        count: opts.compCount ?? listings.length,
        outliersRemoved: opts.outliersRemoved ?? 0,
        chaos: opts.chaos ?? null,
        rates: rates && ratesView(rates),
        ...(freshness ? { freshness } : {}),
        listings,
        fallbackReason: opts.reason,
        ...(opts.fracturedFloor ? { fracturedFloor: opts.fracturedFloor } : {}),
      },
    };
  };

  function reasonShort(r: string): string {
    return r.length > 140 ? `${r.slice(0, 137)}...` : r;
  }

  if (!live) {
    return buildNoCompsResult({
      status: "no_live_comps",
      reason: "live comps disabled",
      emptyReason: "live_disabled",
    });
  }

  const heuristic = base();
  const item = heuristic.item;
  const isUnique = item.rarity === "unique";
  const isTablet = !isUnique && isTabletItem(item);
  const isWaystone = !isUnique && isWaystoneItem(item);
  const isJewel = !isTablet && !isWaystone && isJewelItem(item.itemClass, item.baseType);
  const headerMetrics = extractItemHeaderMetrics(input.item_text);
  const desecratedInfo = isUnique ? extractDesecratedUniqueInfo(item) : null;
  const fracturedModKeys = new Set((item.fracturedMods ?? []).map(normalizeModKey).filter(Boolean));

  const lines = [
    ...new Set([
      ...item.explicits,
      ...item.desecrated,
      ...(item.fracturedMods ?? []),
      ...tagDomainLines(item.implicits, "implicit"),
      ...tagDomainLines(item.enchants, "enchant"),
    ]),
  ];
  const namedCommodity =
    !isUnique && !isTablet && !isWaystone && lines.length === 0 && headerMetrics.dps == null && headerMetrics.spirit == null
      ? resolveNamedCommodityOrSocketable(item, input.dataPath)
      : null;

  if (
    !isUnique &&
    !isTablet &&
    !isWaystone &&
    !namedCommodity &&
    lines.length === 0 &&
    headerMetrics.dps == null &&
    headerMetrics.spirit == null
  ) {
    return buildNoCompsResult({
      status: "no_live_comps",
      reason: "item has no explicit mods to search",
      emptyReason: "no_searchable_mods",
    });
  }
  if (isWaystone && item.waystoneMeta?.tier == null && lines.length === 0) {
    return buildNoCompsResult({
      status: "no_live_comps",
      reason: "waystone has no tier or explicit mods to search",
      emptyReason: "no_searchable_mods",
    });
  }
  if (isUnique && !item.name?.trim()) {
    return buildNoCompsResult({
      status: "no_live_comps",
      reason: "unique item has no name to search",
      emptyReason: "no_searchable_mods",
    });
  }

  const league = heuristic.league;
  const weights = new Map(heuristic.modBreakdown.map((m) => [m.line, m.weightScore]));
  const statResolveCtx = {
    category: item.itemClass ?? undefined,
    base_type: item.baseType || undefined,
  };
  const needDynamicStats =
    !namedCommodity &&
    !hasTrade2DynamicStats() &&
    lines.some((l) => {
      if (FLUFF_MOD_RE.test(l)) return false;
      const effectiveCtx =
        desecratedInfo?.desecratedKeys.has(normalizeModKey(l))
          ? { ...statResolveCtx, domain: "desecrated" as const }
          : statResolveCtx;
      return resolveTrade2StatId(l, effectiveCtx) === null;
    });

  // Fetch Currency Exchange rates and dynamic Trade2 stats dictionary in parallel.
  const ratesPromise: Promise<CompExchangeRates> = suppliedRates
    ? Promise.resolve({
        chaosPerDivine: input.chaos_per_divine!,
        chaosPerExalted: input.chaos_per_divine! / input.divine_in_exalted!,
        exaltedPerDivine: input.divine_in_exalted!,
        source: "trade2_exchange",
        fetchedAt: new Date(nowImpl()).toISOString(),
      })
    : resolveCompExchangeRates(league, input.trade);

  const statsPromise: Promise<void> = needDynamicStats
    ? ensureTrade2StatsLoaded({ ...input.trade, defaultLeague: league }).then(
        () => undefined,
        () => undefined,
      )
    : Promise.resolve();

  // For bare socketables/runes/soul cores/currencies, query poe2scout in parallel with rates.
  const scoutCommodityPromise = namedCommodity
    ? fetchPoe2ScoutPrices({
        league,
        category: namedCommodity.category,
        fetchImpl: input.trade?.fetchImpl,
        userAgent: input.trade?.userAgent,
      }).catch(() => null)
    : Promise.resolve(null);

  const [resolvedRates, , scoutCommodity] = await Promise.all([ratesPromise, statsPromise, scoutCommodityPromise]);
  rates = resolvedRates;

  if (namedCommodity) {
    const targetLower = namedCommodity.name.toLowerCase();
    const targetApiId = toPoe2ScoutApiId(namedCommodity.name);
    const catHit =
      scoutCommodity?.items.find(
        (it) =>
          it.name.toLowerCase() === targetLower ||
          (it.apiId && it.apiId.toLowerCase() === targetApiId) ||
          toPoe2ScoutApiId(it.name) === targetApiId,
      ) ?? null;

    let priceEx: number | null = catHit?.priceEx ?? null;
    let quantity: number | null = catHit?.quantity ?? null;
    let resolvedCategory = catHit?.category ?? namedCommodity.category;
    let directLookupCategory: string | null = null;
    let directLookupFound = false;

    if (priceEx == null) {
      const direct = await fetchPoe2ScoutCurrencyByApiId(namedCommodity.name, {
        league,
        fetchImpl: input.trade?.fetchImpl,
        userAgent: input.trade?.userAgent,
      }).catch(() => null);
      if (direct) {
        directLookupFound = true;
        directLookupCategory = direct.category;
        resolvedCategory = direct.category;
        if (direct.hasLivePrice && direct.priceEx != null) {
          priceEx = direct.priceEx;
        }
      }
    }

    const searchUrl = buildTrade2SearchUrl({ league, base_type: namedCommodity.name }).url;

    if (priceEx != null && priceEx > 0) {
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const r4 = (n: number) => Math.round(n * 10000) / 10000;
      const hasRates = Boolean(rates.chaosPerDivine && rates.chaosPerExalted);
      const exRounded = r2(priceEx);
      const chaosSpot = hasRates ? r2(priceEx * rates.chaosPerExalted!) : null;
      const divRaw = hasRates ? priceEx / rates.exaltedPerDivine! : null;
      const divSpot = divRaw != null ? (divRaw > 0 && divRaw < 0.05 ? r4(divRaw) : r2(divRaw)) : null;

      const listCurrency: CompPriceResult["recommendedListCurrency"] =
        hasRates && priceEx >= rates.exaltedPerDivine!
          ? "divine"
          : chaosSpot != null && chaosSpot >= 1
            ? "chaos"
            : "exalted";

      const rateText = hasRates
        ? `1 div = ${Math.round(rates.chaosPerDivine! * 10) / 10} chaos = ${Math.round(rates.chaosPerDivine! / rates.chaosPerExalted!)} ex`
        : null;
      const startPrice =
        listCurrency === "divine" && hasRates
          ? `${divSpot} div (~${Math.round(chaosSpot!)} chaos, ~${exRounded} ex at ${rateText})`
          : listCurrency === "chaos" && hasRates
            ? `~${Math.max(1, Math.round(chaosSpot!))} chaos (~${exRounded} ex, ~${divSpot} div at ${rateText})`
            : `${exRounded} ex${hasRates ? ` (~${chaosSpot} chaos, ~${divSpot} div at ${rateText})` : ""}`;

      const volNote = quantity != null ? `; ~${quantity} listed/volume` : "";
      const scoutFreshness = hasRates ? buildFreshnessSnapshot(null) : undefined;
      const scoutResult: CompPriceResult = {
        ...heuristic,
        sellingTips: [
          `Check live Currency Exchange or Trade2 listings for ${namedCommodity.name} before bulk-selling.`,
          ...heuristic.sellingTips,
        ],
        pricingMethod: "live_comps",
        priceStatus: "live_verified",
        priceSource: "live_comps",
        zeroCompFallback: false,
        confidence: quantity != null && quantity >= 50 ? "high" : "medium",
        pricing_confidence: quantity != null && quantity >= 50 ? "high" : "medium",
        keyMods: [],
        tierBand: null,
        estimatedMinEx: exRounded,
        estimatedMaxEx: exRounded,
        estimatedMinDiv: divSpot,
        estimatedMaxDiv: divSpot,
        estimatedMinChaos: chaosSpot,
        estimatedMaxChaos: chaosSpot,
        ...(hasRates
          ? {
              divineInExalted: Math.round(rates.chaosPerDivine! / rates.chaosPerExalted!),
              chaosPerDivine: rates.chaosPerDivine,
              ...(suppliedRates ? { rateSource: "input" as const } : rates.source === "trade2_exchange" ? { rateSource: "live_exchange" as const } : {}),
            }
          : {}),
        recommendedListCurrency: listCurrency,
        recommendedStartPrice: `${startPrice} (poe2scout spot price)`,
        ...(scoutFreshness?.anyCached ? { freshness_note: scoutFreshness.note } : {}),
        compSearchUrl: searchUrl,
        tradeSearchUrl: searchUrl,
        caveat: `Priced "${namedCommodity.name}" from live poe2scout "${resolvedCategory}" category data (${exRounded} ex spot price${volNote}), rather than rare-gear Trade2 comp quartiles.${hasRates ? "" : " Chaos/divine exchange rates were unavailable, so only exalted price is reported."}`,
        comps: {
          levels: [],
          usedLevel: null,
          count: quantity ?? 1,
          outliersRemoved: 0,
          chaos:
            chaosSpot != null
              ? { q1: chaosSpot, median: chaosSpot, q3: chaosSpot, min: chaosSpot, max: chaosSpot }
              : null,
          rates: hasRates ? ratesView(rates) : null,
          ...(scoutFreshness ? { freshness: scoutFreshness } : {}),
          listings: [],
          fallbackReason: `poe2scout:${resolvedCategory}`,
        },
      };

      if (!bypassResultCache) {
        lruSet(
          compResultLru,
          resultCacheKey,
          { expiresAt: nowImpl() + COMP_RESULT_LRU_TTL_MS, result: scoutResult },
          COMP_RESULT_LRU_MAX_ENTRIES,
        );
      }
      return scoutResult;
    }

    return buildNoCompsResult({
      status: "no_live_comps",
      reason: directLookupFound
        ? `poe2scout lists "${namedCommodity.name}" under "${directLookupCategory}" with no live price data`
        : `poe2scout has no live price data for "${namedCommodity.name}"`,
      emptyReason: "zero_listings",
      searchUrl,
      extraCaveat: `Note: Trade2 automated base_type validation does not yet cover socketables/commodities, so open compSearchUrl to verify live listings manually.`,
    });
  }

  if (!rates.chaosPerDivine || !rates.chaosPerExalted) {
    return buildNoCompsResult({
      status: "no_live_comps",
      reason: "live Currency Exchange rates unavailable",
      emptyReason: "exchange_unavailable",
    });
  }
  const conv = { chaosPerDivine: rates.chaosPerDivine, chaosPerExalted: rates.chaosPerExalted };

  const stats = buildCompStats(lines, weights, statResolveCtx, {
    fracturedKeys: fracturedModKeys,
    ...(desecratedInfo ? { desecratedKeys: desecratedInfo.desecratedKeys } : {}),
  });
  keyMods = [
    ...stats.pseudo.map((p): CompKeyMod => ({ label: p.label, included: true })),
    ...stats.mods.map((m): CompKeyMod => ({
      label: m.label,
      included: true,
      ...(m.fractured ? { fractured: true } : {}),
      ...(m.desecrated ? { desecrated: true } : {}),
    })),
    ...stats.omitted,
  ];

  if (!isUnique && !isTablet && !isWaystone) {
    if (isJewel && stats.pseudo.length + stats.mods.length < 2) {
      return buildNoCompsResult({
        status: "no_live_comps",
        reason: "jewel has fewer than 2 searchable mods; refusing 1-mod floor",
        emptyReason: "no_searchable_mods",
      });
    }
    if (stats.pseudo.length + stats.mods.length === 0 && headerMetrics.dps == null && headerMetrics.spirit == null) {
      return buildNoCompsResult({
        status: "no_live_comps",
        reason: "no searchable mods",
        emptyReason: "no_searchable_mods",
      });
    }
  }

  const cleanBase = assessCleanCraftingBase(item, heuristic.modBreakdown, input.dataPath);
  const fracturedModLines = item.fracturedMods ?? [];
  const nonFracturedBreakdown = heuristic.modBreakdown.filter(
    (m) => !m.fractured && !fracturedModKeys.has(normalizeModKey(m.line)),
  );
  const hasNonFracturedHighTier = nonFracturedBreakdown.some(
    (m) =>
      ((m.tier != null && m.tier <= 2) || (m.tier == null && m.weightScore >= 2.4)) &&
      m.synergyBucket !== "utility",
  );
  const hasKnownChaseSuffix = nonFracturedBreakdown.some((m) => /additional Arrows?\b/i.test(m.line));
  const isTwoModFracturedBase =
    !isUnique &&
    cleanBase.isCleanCraftingBase &&
    item.fractured &&
    !item.corrupted &&
    cleanBase.totalExplicitMods === 2 &&
    fracturedModLines.length === 1 &&
    (hasNonFracturedHighTier || hasKnownChaseSuffix);

  const fracturedTierFloor =
    !isUnique && item.fractured && fracturedModLines.length > 0
      ? resolveFracturedTierFloor(item.baseType, item.itemClass, fracturedModLines, input.dataPath)
      : null;

  const cleanBasePlan =
    !isUnique && cleanBase.isCleanCraftingBase
      ? buildCleanCraftingBaseCandidates(stats, item, headerMetrics, cleanBase, league, {
          isTwoModFracturedBase,
          fracturedTierFloor,
        })
      : null;

  const levelCandidates: CompLevelCandidate[] = isUnique
    ? buildUniqueLevelCandidates(
        stats,
        {
          name: item.name!,
          itemClass: item.itemClass,
          baseType: item.baseType,
          corrupted: item.corrupted,
          sockets: item.sockets,
          quality: item.quality,
        },
        headerMetrics,
        league,
      ).map((c) => ({ ...c, tag: "unique" as const }))
    : isWaystone
      ? buildWaystoneLevelCandidates(item, league)
      : isTablet
        ? buildTabletLevelCandidates(stats, item, league)
        : cleanBasePlan
          ? cleanBasePlan.candidates
          : LEVELS.map((lvl, idx) => ({ lvl, idx }))
              .filter(({ lvl }) => !isJewel || lvl.mods >= 2)
              .map(({ lvl, idx }) => levelParams(stats, lvl, item, headerMetrics, league, idx))
              .filter(({ labels }) => !isJewel || labels.length >= 2);

  const toEx = (c: number) => Math.round(c / conv.chaosPerExalted);
  const toDiv = (c: number) => {
    const raw = c / conv.chaosPerDivine;
    if (raw > 0 && raw < 0.05) return Math.round(raw * 10000) / 10000;
    return Math.round(raw * 100) / 100;
  };

  const minComps = input.minComps ?? 5;
  type PricedEntry = { item: CompLevelCacheItem; chaos: number };
  type BestComp = {
    level: number;
    chaos: number[];
    keptEntries: PricedEntry[];
    outliersRemoved: number;
    staleListingsExcluded: number;
    allListingsStale: boolean;
    priceFixersRemoved: number;
    topOutliersRemoved: number;
    median: number;
    url: string;
    report: CompLevelReport;
    tag?: CompCandidateTag;
    labels: string[];
    params: Trade2LiveSearchParams;
    listingFreshness: InputFreshness;
  };
  let best: BestComp | null = null;
  const currentBest = (): BestComp | null => best;
  let dilutedFallbackRejected = false;
  const levelMedians = new Map<number, number>();

  // Dedupe identical level queries (e.g. unique/crafting-base ladders can repeat params).
  // Reports are recorded in candidate order so `levels` stays deterministic under parallel waves.
  const queue: Array<{ i: number; candidate: CompLevelCandidate; report: CompLevelReport }> = [];
  const seen = new Set<string>();
  for (const [i, candidate] of levelCandidates.entries()) {
    const key = canonicalStableStringify(candidate.params);
    if (seen.has(key)) continue;
    seen.add(key);
    const report: CompLevelReport = { level: i, stats: candidate.labels, total: 0, priced: 0, usable: 0 };
    queue.push({ i, candidate, report });
  }

  const dedupeAndSummarize = (
    entry: CompLevelCacheEntry,
    candidateTag?: CompCandidateTag,
  ): {
    pricedCount: number;
    chaos: number[];
    keptEntries: PricedEntry[];
    staleListingsExcluded: number;
    allListingsStale: boolean;
    priceFixersRemoved: number;
    topOutliersRemoved: number;
    summary: ReturnType<typeof summarizeCompPrices> | null;
  } => {
    const rawSourceItems: CompLevelCacheItem[] =
      Array.isArray(entry.items) && entry.items.length > 0
        ? entry.items
        : entry.prices.map((p) => ({
            price: p,
            name: "",
            baseType: "",
            ilvl: null,
            quality: 0,
            sockets: 0,
            corrupted: false,
            fractured: false,
            keyRolls: [],
            indexed: null,
            account: null,
            directUrl: null,
          }));

    const applyFracturedTierFilter =
      fracturedTierFloor !== null &&
      (candidateTag === "clean_fractured_base" || candidateTag === "clean_fractured_floor");
    const sourceItems = applyFracturedTierFilter
      ? rawSourceItems.filter((it) => listingMeetsFracturedTierFloor(it, fracturedTierFloor!))
      : rawSourceItems;

    const pricedEntries: PricedEntry[] = [];
    for (const it of sourceItems) {
      if (!it.price) continue;
      const c = toChaos(it.price, conv);
      if (c === null) continue;
      pricedEntries.push({ item: it, chaos: c });
    }

    // Seller account deduplication: keep the cheapest listing per non-empty account name
    // so a single seller posting multiple bait listings cannot skew quartiles.
    const cheapestByAccount = new Map<string, PricedEntry>();
    const unattributed: PricedEntry[] = [];
    for (const pe of pricedEntries) {
      const acct = pe.item.account?.trim().toLowerCase();
      if (!acct) {
        unattributed.push(pe);
        continue;
      }
      const prev = cheapestByAccount.get(acct);
      if (!prev || pe.chaos < prev.chaos) {
        cheapestByAccount.set(acct, pe);
      }
    }
    const deduped = [...cheapestByAccount.values(), ...unattributed].sort((a, b) => a.chaos - b.chaos);
    if (deduped.length === 0) {
      return {
        pricedCount: pricedEntries.length,
        chaos: [],
        keptEntries: [],
        staleListingsExcluded: 0,
        allListingsStale: false,
        priceFixersRemoved: 0,
        topOutliersRemoved: 0,
        summary: null,
      };
    }

    // Stale-listing filter: exclude listings > 7 days old whenever fresher listings exist.
    // If every returned listing is > 7 days old, retain them so historical snapshots still surface
    // with a stale warning and low confidence instead of pretending zero listings exist.
    const nowMs = nowImpl();
    const freshEntries: PricedEntry[] = [];
    const staleEntries: PricedEntry[] = [];
    for (const pe of deduped) {
      const rawTs = pe.item.indexed;
      const parsedTs = rawTs ? Date.parse(rawTs) : NaN;
      if (Number.isFinite(parsedTs) && nowMs - parsedTs > STALE_LISTING_EXCLUDE_MS) {
        staleEntries.push(pe);
      } else {
        freshEntries.push(pe);
      }
    }
    const staleListingsExcluded = staleEntries.length > 0 && freshEntries.length > 0 ? staleEntries.length : 0;
    const allListingsStale = staleEntries.length > 0 && freshEntries.length === 0;
    const activeEntries = staleListingsExcluded > 0 ? freshEntries : deduped;

    const chaosAll = activeEntries.map((d) => d.chaos);
    const trimmed = trimCompOutliers(activeEntries, (d) => d.chaos);
    const summary = summarizeCompPrices(chaosAll);

    return {
      pricedCount: pricedEntries.length,
      chaos: chaosAll,
      keptEntries: trimmed.kept,
      staleListingsExcluded,
      allListingsStale,
      priceFixersRemoved: trimmed.priceFixersRemoved,
      topOutliersRemoved: trimmed.topOutliersRemoved,
      summary,
    };
  };

  const toEvidenceList = (entries: PricedEntry[]): CompListingEvidence[] => {
    const nowMs = nowImpl();
    return entries.slice(0, CHEAPEST_N).map((pe) => ({
      price: pe.item.price!,
      chaosEquivalent: Math.round(pe.chaos * 100) / 100,
      divEquivalent: toDiv(pe.chaos),
      exEquivalent: toEx(pe.chaos),
      name: pe.item.name,
      baseType: pe.item.baseType,
      ilvl: pe.item.ilvl,
      quality: pe.item.quality,
      sockets: pe.item.sockets,
      corrupted: pe.item.corrupted,
      fractured: pe.item.fractured,
      keyRolls: pe.item.keyRolls,
      indexed: pe.item.indexed,
      ageLabel: formatAgeLabel(pe.item.indexed, nowMs),
      directUrl: pe.item.directUrl,
    }));
  };

  const hydrateReport = (report: CompLevelReport, entry: CompLevelCacheEntry, candidateTag?: CompCandidateTag) => {
    report.total = entry.total;
    const {
      pricedCount,
      chaos,
      keptEntries,
      staleListingsExcluded,
      allListingsStale,
      priceFixersRemoved,
      topOutliersRemoved,
      summary,
    } = dedupeAndSummarize(entry, candidateTag);
    report.priced = pricedCount;
    report.usable = summary?.kept ?? 0;
    return { chaos, keptEntries, staleListingsExcluded, allListingsStale, priceFixersRemoved, topOutliersRemoved, summary };
  };

  const runLevel = async (
    i: number,
    candidate: CompLevelCandidate,
    report: CompLevelReport,
  ): Promise<{
    i: number;
    candidate: CompLevelCandidate;
    report: CompLevelReport;
    entry?: CompLevelCacheEntry;
    listingFreshness?: InputFreshness;
  }> => {
    // Pushed synchronously before the first await, so wave entries land in candidate order.
    levels.push(report);
    try {
      const { entry, listingFreshness } = await searchCompLevel(candidate.params, league, input.trade);
      return { i, candidate, report, entry, listingFreshness };
    } catch (err) {
      recordCompLevelError(report, err);
      return { i, candidate, report };
    }
  };

  const applyResult = (
    res: {
      i: number;
      candidate: CompLevelCandidate;
      report: CompLevelReport;
      entry?: CompLevelCacheEntry;
      listingFreshness?: InputFreshness;
    },
    recordOnly = false,
  ): { stop: boolean } => {
    const { i, candidate, report, entry, listingFreshness } = res;
    if (!entry) {
      if (!recordOnly && (report.errorCode === "rate_limited" || (report.error && /rate limit/i.test(report.error)))) {
        return { stop: true };
      }
      return { stop: false };
    }
    if (entry.tradeUrl && !lastAttemptedUrl) lastAttemptedUrl = entry.tradeUrl;
    const {
      chaos,
      keptEntries,
      staleListingsExcluded,
      allListingsStale,
      priceFixersRemoved,
      topOutliersRemoved,
      summary,
    } = hydrateReport(report, entry, candidate.tag);
    if (summary && summary.kept >= MIN_USABLE) {
      levelMedians.set(i, summary.median);
    }
    if (recordOnly) return { stop: false };
    const cur = currentBest();
    // Never let looser levels overwrite a tighter level that already meets MIN_USABLE.
    if (cur !== null && cur.report.usable >= MIN_USABLE && i > cur.level) {
      return { stop: true };
    }
    const isDilutedFallback =
      cur !== null &&
      cur.level <= 1 &&
      cur.report.usable >= 2 &&
      i > cur.level &&
      report.total > (cur.level === 0 && i === 1 ? 25 : 50) &&
      summary !== null &&
      summary.median < cur.median * 0.4;
    if (isDilutedFallback) {
      dilutedFallbackRejected = true;
      return { stop: true };
    }
    if (!cur || report.usable > cur.report.usable) {
      const now = nowImpl();
      best = {
        level: i,
        chaos,
        keptEntries,
        outliersRemoved: summary?.removed ?? 0,
        staleListingsExcluded,
        allListingsStale,
        priceFixersRemoved,
        topOutliersRemoved,
        median: summary?.median ?? 0,
        url: entry.tradeUrl,
        report,
        tag: candidate.tag,
        labels: candidate.labels,
        params: candidate.params,
        listingFreshness: listingFreshness ?? makeInputFreshness(now, now, "live"),
      };
    }
    // Stop as soon as level 0 meets MIN_USABLE (preserving tighter level-0 comps), or when >= minComps.
    if (i === 0 && report.usable >= MIN_USABLE) return { stop: true };
    return { stop: report.usable >= minComps };
  };

  // Level 0 runs alone (highest hit probability), then remaining levels run in small
  // parallel waves so one slow /search no longer sits serially in front of the next.
  let stopped = false;
  let pointer = 0;
  while (pointer < queue.length && !stopped) {
    if (pointer === 0) {
      const first = queue[0]!;
      stopped = applyResult(await runLevel(first.i, first.candidate, first.report)).stop;
      pointer = 1;
      continue;
    }
    const wave = queue.slice(pointer, pointer + getCompLevelConcurrency(input.trade?.priority));
    pointer += wave.length;
    const results = await Promise.all(wave.map((w) => runLevel(w.i, w.candidate, w.report)));
    for (const r of results) {
      if (stopped) {
        applyResult(r, true);
        continue;
      }
      stopped = applyResult(r).stop;
    }
  }
  // Re-widen `best` after the closure assignments above (TypeScript flow analysis does not track them).
  best = currentBest();

  const updateKeyModsForLevel = (chosenLabels: readonly string[], dpsFilters?: { minDps?: number; minPdps?: number; minEdps?: number }) => {
    const chosenSet = new Set(chosenLabels.map((l) => l.toLowerCase()));
    const hasDpsFilter = dpsFilters != null && (dpsFilters.minDps != null || dpsFilters.minPdps != null || dpsFilters.minEdps != null);
    keyMods = keyMods.map((km) => {
      if (km.omittedReason && km.omittedReason !== "level_limit") return km;
      if (chosenSet.has(km.label.toLowerCase())) {
        return { label: km.label, included: true, ...(km.fractured ? { fractured: true } : {}), ...(km.desecrated ? { desecrated: true } : {}) };
      }
      const coveredByDps =
        hasDpsFilter &&
        isWeaponModCoveredByDpsFilter({ label: km.label, fractured: km.fractured }, dpsFilters!);
      return {
        label: km.label,
        included: false,
        omittedReason: coveredByDps ? "covered_by_pseudo" : "level_limit",
        ...(km.fractured ? { fractured: true } : {}),
        ...(km.desecrated ? { desecrated: true } : {}),
      };
    });
  };

  if (best) {
    updateKeyModsForLevel(best.labels, {
      minDps: best.params.min_dps,
      minPdps: best.params.min_pdps,
      minEdps: best.params.min_edps,
    });
  }

  const rate = `1 div = ${Math.round(conv.chaosPerDivine * 10) / 10} chaos = ${Math.round(conv.chaosPerDivine / conv.chaosPerExalted)} ex`;
  const formatStartPrice = (c: number, currency: CompPriceResult["recommendedListCurrency"]) =>
    currency === "divine"
      ? `${toDiv(c)} div (~${Math.round(c)} chaos, ~${toEx(c)} ex at ${rate})`
      : `~${Math.max(1, Math.round(c))} chaos (~${toEx(c)} ex, ~${toDiv(c)} div at ${rate})`;

  const baseLabel = item.baseType || item.itemClass || "base";
  const ilvlNote = cleanBase.minCompIlvl ? `ilvl ${cleanBase.minCompIlvl}+, ` : "";

  // Multi-anchor for clean 2-mod fractured crafting bases: if exact 2-mod combo comps return < minComps (or 0),
  // also query the bare single-fractured base floor so we establish a concrete `fractured_floor_div` anchor.
  let fracturedFloor: NonNullable<CompPriceResult["comps"]["fracturedFloor"]> | null = null;
  let fracturedFloorChaos: number[] | null = null;
  let fracturedFloorEntries: PricedEntry[] = [];
  let fracturedFloorOutliers = 0;
  let fracturedFloorStaleExcluded = 0;
  let fracturedFloorAllStale = false;
  let fracturedFloorPriceFixersRemoved = 0;
  let fracturedFloorTopOutliersRemoved = 0;
  let fracturedFloorLevel: number | null = null;
  let fracturedFloorReport: CompLevelReport | null = null;
  let fracturedFloorFreshness: InputFreshness | null = null;
  const earlierRateLimitedOrBlocked = levels.some(
    (l) =>
      l.errorCode === "rate_limited" ||
      l.errorCode === "cloudflare_blocked" ||
      (l.error && /rate[_ ]limit|\b429\b|cloudflare/i.test(l.error)),
  );
  const nowForFractured = nowImpl();
  const cooldownActiveForFractured =
    getTrade2RateLimitCooldownMs("trade-search", nowForFractured) > 0 ||
    getTrade2RateLimitCooldownMs("trade-fetch", nowForFractured) > 0;
  if (
    cleanBasePlan?.fracturedFloorCandidate &&
    (!best || best.report.usable < minComps) &&
    !earlierRateLimitedOrBlocked &&
    !cooldownActiveForFractured &&
    !input.trade?.signal?.aborted
  ) {
    const fc = cleanBasePlan.fracturedFloorCandidate;
    const fcLevel = levelCandidates.length;
    const report: CompLevelReport = { level: fcLevel, stats: fc.labels, total: 0, priced: 0, usable: 0 };
    levels.push(report);
    try {
      const { entry, listingFreshness } = await searchCompLevel(fc.params, league, input.trade);
      fracturedFloorFreshness = listingFreshness;
      if (entry.tradeUrl && !lastAttemptedUrl) lastAttemptedUrl = entry.tradeUrl;
      const {
        chaos,
        keptEntries,
        staleListingsExcluded,
        allListingsStale,
        priceFixersRemoved,
        topOutliersRemoved,
        summary,
      } = hydrateReport(report, entry, fc.tag);
      if (summary && summary.kept >= 1) {
        fracturedFloorChaos = chaos;
        fracturedFloorEntries = keptEntries;
        fracturedFloorOutliers = summary.removed;
        fracturedFloorStaleExcluded = staleListingsExcluded;
        fracturedFloorAllStale = allListingsStale;
        fracturedFloorPriceFixersRemoved = priceFixersRemoved;
        fracturedFloorTopOutliersRemoved = topOutliersRemoved;
        fracturedFloorLevel = fcLevel;
        fracturedFloorReport = report;
        fracturedFloor = {
          div: toDiv(summary.q1),
          chaos: { q1: summary.q1, median: summary.median, q3: summary.q3, min: summary.min, max: summary.max },
          count: summary.kept,
          mod: fc.labels[0] ?? fracturedModLines[0] ?? "fractured mod",
          url: entry.tradeUrl,
        };
      }
    } catch (err) {
      recordCompLevelError(report, err);
    }
  }

  const minRequired = best && best.level <= 1 && dilutedFallbackRejected ? 2 : MIN_USABLE;
  const hasComboComps = Boolean(best && best.report.usable >= minRequired);
  const sparseComboCount = !hasComboComps && best ? best.report.usable : 0;
  const sparseComboSummary = sparseComboCount > 0 && best ? summarizeCompPrices(best.chaos) : null;

  if (!hasComboComps && fracturedFloor && fracturedFloorChaos && fracturedFloorLevel != null && fracturedFloorReport) {
    if (fracturedFloor.count >= MIN_USABLE) {
      const now = nowImpl();
      best = {
        level: fracturedFloorLevel,
        chaos: fracturedFloorChaos,
        keptEntries: fracturedFloorEntries,
        outliersRemoved: fracturedFloorOutliers,
        staleListingsExcluded: fracturedFloorStaleExcluded,
        allListingsStale: fracturedFloorAllStale,
        priceFixersRemoved: fracturedFloorPriceFixersRemoved,
        topOutliersRemoved: fracturedFloorTopOutliersRemoved,
        median: fracturedFloor.chaos.median,
        url: fracturedFloor.url,
        report: fracturedFloorReport,
        tag: "clean_fractured_floor",
        labels: fracturedFloorReport.stats,
        params: cleanBasePlan!.fracturedFloorCandidate!.params,
        listingFreshness: fracturedFloorFreshness ?? makeInputFreshness(now, now, "live"),
      };
    } else {
      const floorNote = `Bare single-fractured ${baseLabel} floor (${fracturedFloor.mod}, ${ilvlNote}fractured: true): ${fracturedFloor.div} div from ${fracturedFloor.count} comp(s). Never vendor or list below the bare fractured base.`;
      const floorQ1 = fracturedFloor.chaos.q1;
      const floorQ3 = fracturedFloor.chaos.q3;
      const minChaos = Math.max(heuristic.estimatedMinChaos ?? 0, floorQ1);
      const maxChaos = Math.max(heuristic.estimatedMaxChaos ?? 0, floorQ3, minChaos);
      const listCurrency: CompPriceResult["recommendedListCurrency"] = minChaos >= conv.chaosPerDivine ? "divine" : "chaos";
      const out = buildNoCompsResult({
        status: "thin_market",
        reason: `only ${sparseComboCount} exact 2-mod combo comps (bare fractured base floor anchored at ${fracturedFloor.div} div from ${fracturedFloor.count} comp(s))`,
        emptyReason: "thin_comps",
        listings: toEvidenceList(fracturedFloorEntries),
        rawCompItems: fracturedFloorEntries.map((pe) => pe.item),
        usedLevel: fracturedFloorLevel,
        compCount: fracturedFloor.count,
        outliersRemoved: fracturedFloorOutliers,
        staleListingsExcluded: fracturedFloorStaleExcluded,
        priceFixersRemoved: fracturedFloorPriceFixersRemoved,
        topOutliersRemoved: fracturedFloorTopOutliersRemoved,
        chaos: fracturedFloor.chaos,
        fracturedFloor,
        fracturedFloorDiv: fracturedFloor.div,
        searchUrl: fracturedFloor.url,
        extraTips: [floorNote],
        extraCaveat: floorNote,
        listingFreshness: fracturedFloorFreshness,
        ...(allowHeuristicGuess
          ? {
              overrideTierBand: safeTierBandForFloor(heuristic.tierBand, fracturedFloor.div),
              overrideMinChaos: minChaos,
              overrideMaxChaos: maxChaos,
              overrideMinEx: toEx(minChaos),
              overrideMaxEx: toEx(maxChaos),
              overrideMinDiv: Math.max(heuristic.estimatedMinDiv, toDiv(minChaos)),
              overrideMaxDiv: Math.max(heuristic.estimatedMaxDiv, toDiv(maxChaos)),
              overrideListCurrency: listCurrency,
              overrideStartPrice: `${formatStartPrice(minChaos, listCurrency)}; bare fractured base floor ${fracturedFloor.div} div`,
            }
          : {}),
      });
      return out;
    }
  }

  if (!best || (!hasComboComps && best.tag !== "clean_fractured_floor")) {
    const usable = best?.report.usable ?? 0;
    if (usable >= 1 && best) {
      const thinSum = summarizeCompPrices(best.chaos);
      const staleNote =
        best.staleListingsExcluded > 0
          ? ` after excluding ${best.staleListingsExcluded} stale (>7 days) listing(s)`
          : "";
      return buildNoCompsResult({
        status: "thin_market",
        reason: `only ${usable} usable comp(s)${staleNote} (need ${minRequired}+)`,
        emptyReason: "thin_comps",
        listings: toEvidenceList(best.keptEntries),
        rawCompItems: best.keptEntries.map((pe) => pe.item),
        usedLevel: best.level,
        compCount: usable,
        outliersRemoved: thinSum.removed,
        staleListingsExcluded: best.staleListingsExcluded,
        priceFixersRemoved: thinSum.priceFixersRemoved,
        topOutliersRemoved: thinSum.topOutliersRemoved,
        chaos: { q1: thinSum.q1, median: thinSum.median, q3: thinSum.q3, min: thinSum.min, max: thinSum.max },
        searchUrl: best.url,
        listingFreshness: best.listingFreshness,
      });
    }
    return buildNoCompsResult({
      status: "no_live_comps",
      reason: `only 0 usable comps (need ${minRequired}+)`,
      emptyReason: deriveEmptyReason(),
      listings: [],
      searchUrl: best?.url ?? lastAttemptedUrl ?? heuristic.tradeSearchUrl,
    });
  }

  const itemSockets = item.sockets ?? 0;
  const isSkillGemItem = Boolean(item.itemClass && /\bgems?\b/i.test(item.itemClass));
  const socketFilterDroppedNote = (target: BestComp): { tip: string; caveat: string } | null => {
    if (isSkillGemItem || isTablet || isWaystone || !(itemSockets > 0)) return null;
    const matters = isUnique || itemSockets >= 2 || isExceptionalSocketsForClass(item.itemClass ?? "", itemSockets);
    if (!matters || target.params.min_rune_sockets != null) return null;
    return {
      tip: `Socket filter dropped (${itemSockets} rune socket(s) not matched at relaxation level ${target.level}): verify ${itemSockets}-socket listings manually before pricing.`,
      caveat: `Note: ${itemSockets}-socket rune filter was dropped at relaxation level ${target.level} due to sparse listings — prices may reflect lower-socket copies.`,
    };
  };

  // Never mark < MIN_USABLE (1-2 comps) or level-3 (1-mod 55% standard fallback) as live_verified.
  const isLooseOneModFallback = best.tag === "standard" && best.level >= 3;
  const rawSum = summarizeCompPrices(best.chaos);
  if (rawSum.kept < MIN_USABLE || isLooseOneModFallback) {
    const droppedSockets = socketFilterDroppedNote(best);
    const staleNote =
      best.staleListingsExcluded > 0
        ? ` after excluding ${best.staleListingsExcluded} stale (>7 days) listing(s)`
        : "";
    return buildNoCompsResult({
      status: "thin_market",
      reason: isLooseOneModFallback
        ? `only loose 1-mod fallback level ${best.level} matched (${rawSum.kept} listings)`
        : `only ${rawSum.kept} usable comp(s)${staleNote} (need ${MIN_USABLE}+)`,
      emptyReason: "thin_comps",
      listings: toEvidenceList(best.keptEntries),
      rawCompItems: best.keptEntries.map((pe) => pe.item),
      usedLevel: best.level,
      compCount: rawSum.kept,
      outliersRemoved: rawSum.removed,
      staleListingsExcluded: best.staleListingsExcluded,
      priceFixersRemoved: rawSum.priceFixersRemoved,
      topOutliersRemoved: rawSum.topOutliersRemoved,
      chaos: { q1: rawSum.q1, median: rawSum.median, q3: rawSum.q3, min: rawSum.min, max: rawSum.max },
      searchUrl: best.url,
      listingFreshness: best.listingFreshness,
      ...(droppedSockets ? { extraTips: [droppedSockets.tip], extraCaveat: droppedSockets.caveat } : {}),
    });
  }
  const floorChaosMin = fracturedFloor?.chaos.q1 ?? null;
  const clampedMinChaos = floorChaosMin != null ? Math.max(rawSum.q1, floorChaosMin) : rawSum.q1;
  const clampedMedianChaos = floorChaosMin != null ? Math.max(rawSum.median, floorChaosMin) : rawSum.median;
  const clampedMaxChaos = Math.max(rawSum.q3, clampedMinChaos);
  const sum = {
    ...rawSum,
    q1: clampedMinChaos,
    median: clampedMedianChaos,
    q3: clampedMaxChaos,
  };
  const floorRaisedPrice = floorChaosMin != null && rawSum.q1 < floorChaosMin;
  const listCurrency: CompPriceResult["recommendedListCurrency"] = sum.median >= conv.chaosPerDivine ? "divine" : "chaos";
  const evidenceListings = toEvidenceList(best.keptEntries);
  const staleness = detectStaleSnapshot(
    evidenceListings.map((e) => e.indexed),
    nowImpl(),
    rates?.fetchedAt,
  );
  const warnings: string[] = [];
  if (staleness.isStale && staleness.warning) {
    warnings.push(staleness.warning);
  }
  const doubtFlags: CompDoubtFlag[] = [];
  if (best.staleListingsExcluded > 0) {
    doubtFlags.push("stale_listings");
    warnings.push(
      `Excluded ${best.staleListingsExcluded} stale listing(s) older than 7 days from comp pricing.`,
    );
  } else if (best.allListingsStale) {
    doubtFlags.push("stale_listings");
  }
  if (rawSum.priceFixersRemoved > 0) {
    doubtFlags.push("price_fixer_trimmed");
    warnings.push(
      `Trimmed ${rawSum.priceFixersRemoved} lowball price-fixer listing(s) (<40% of 3rd-lowest comp).`,
    );
  }
  if (rawSum.topOutliersRemoved > 0) {
    doubtFlags.push("top_outlier_trimmed");
    warnings.push(
      `Trimmed ${rawSum.topOutliersRemoved} unsold high outlier listing(s) (>3x median comp).`,
    );
  }

  // Open-affix & fractured-state comparison across matched comps (only when comps expose mod metadata).
  const userAffixes =
    !isUnique && !isTablet && !isWaystone
      ? analyzeAffixSlots(
          item.rarity,
          collectUniqueModLines([item.fracturedMods, item.desecrated, item.craftedMods, item.explicits]),
          {
            isJewel,
            baseType: item.baseType,
            itemClass: item.itemClass,
            raw: item.raw,
            dataPath: input.dataPath,
          },
        )
      : null;

  let openAffixMismatchCount = 0;
  let filledCompCount = 0;
  let affixComparableCount = 0;
  let fracturedMismatchCount = 0;
  let fracturedComparableCount = 0;
  for (const pe of best.keptEntries) {
    const compItem = pe.item;
    if (hasCompModMetadata(compItem)) {
      fracturedComparableCount++;
      if (Boolean(item.fractured) !== Boolean(compItem.fractured)) {
        fracturedMismatchCount++;
      }
    }
    if (!userAffixes) continue;
    const compLines = getCompItemModLines(compItem);
    if (compLines.length === 0) continue;
    const compRarity = compItem.rarity ?? (compLines.length > 2 ? "rare" : undefined);
    if (compRarity !== "rare" && compRarity !== "magic") continue;
    const compAffixes = analyzeAffixSlots(compRarity, compLines, {
      isJewel,
      baseType: compItem.baseType || item.baseType,
      itemClass: item.itemClass,
      dataPath: input.dataPath,
    });
    if (!compAffixes) continue;
    affixComparableCount++;
    const totalMismatch =
      (userAffixes.openAffixes >= 1 && compAffixes.openAffixes === 0) ||
      Math.abs(userAffixes.openAffixes - compAffixes.openAffixes) >= 2;
    const sideMismatch =
      (userAffixes.openPrefixes != null &&
        compAffixes.openPrefixes != null &&
        Math.abs(userAffixes.openPrefixes - compAffixes.openPrefixes) >= 2) ||
      (userAffixes.openSuffixes != null &&
        compAffixes.openSuffixes != null &&
        Math.abs(userAffixes.openSuffixes - compAffixes.openSuffixes) >= 2) ||
      (userAffixes.openPrefixes != null &&
        compAffixes.openPrefixes != null &&
        userAffixes.openPrefixes >= 1 &&
        compAffixes.openPrefixes === 0) ||
      (userAffixes.openSuffixes != null &&
        compAffixes.openSuffixes != null &&
        userAffixes.openSuffixes >= 1 &&
        compAffixes.openSuffixes === 0);
    if (totalMismatch || sideMismatch) {
      openAffixMismatchCount++;
      if (compAffixes.openAffixes === 0) filledCompCount++;
    }
  }
  if (openAffixMismatchCount > 0 && userAffixes) {
    doubtFlags.push("open_affix_mismatch");
    const filledNote =
      filledCompCount > 0
        ? ` (${filledCompCount} filled ${userAffixes.maxAffixes}-mod listing(s) vs your ${userAffixes.totalAffixes}-mod item with ${userAffixes.openAffixes} open affix slot(s))`
        : ` (your item has ${userAffixes.openAffixes} open affix slot(s))`;
    warnings.push(
      `open_affix_mismatch: ${openAffixMismatchCount}/${affixComparableCount} comparable listing(s) differ materially in open prefix/suffix count${filledNote}. Do not blindly price a craftable base against filled bricks.`,
    );
  }
  if (fracturedMismatchCount > 0) {
    doubtFlags.push("fractured_mismatch");
    warnings.push(
      `fractured_mismatch: ${fracturedMismatchCount}/${fracturedComparableCount} comparable listing(s) differ in fractured state vs your ${item.fractured ? "fractured" : "unfractured"} item.`,
    );
  }

  const isRelaxedComp =
    best.level > 0 || best.tag === "clean_fractured_floor" || best.tag === "clean_magic_base_proxy";
  if (isRelaxedComp && best.tag !== "clean_fractured_floor" && best.tag !== "clean_magic_base_proxy") {
    warnings.push(
      `Relaxed comp match (level ${best.level}): filters were widened to find ${sum.kept} listings; verify mod rolls manually.`,
    );
  }

  const pricingConfidence: Exclude<PricingConfidence, "refused_insufficient_comps"> =
    staleness.isStale || best.allListingsStale || isRelaxedComp
      ? "low"
      : sum.kept >= 5
        ? "high"
        : "medium";
  const confidence: CompPriceResult["confidence"] = pricingConfidence;
  const start = formatStartPrice(sum.median, listCurrency);

  let caveat = `Priced from ${sum.kept} live Trade2 comps (cheapest cluster up to ${CHEAPEST_N}, seller-deduplicated, outliers removed${sum.removed ? `: ${sum.removed}` : ""}; relaxation level ${best.level}). Quartiles of asking prices, not sale prices. The zero-comp heuristic estimate is in heuristicEstimate.`;
  if (staleness.isStale && staleness.warning) {
    caveat = `${staleness.warning} ${caveat}`;
  }
  if (best.staleListingsExcluded > 0) {
    caveat += ` Excluded ${best.staleListingsExcluded} stale listing(s) older than 7 days.`;
  }
  if (rawSum.priceFixersRemoved > 0) {
    caveat += ` Trimmed ${rawSum.priceFixersRemoved} lowball price-fixer listing(s).`;
  }
  if (rawSum.topOutliersRemoved > 0) {
    caveat += ` Trimmed ${rawSum.topOutliersRemoved} unsold top outlier listing(s) (>3x median).`;
  }
  if (openAffixMismatchCount > 0 && userAffixes) {
    caveat += ` Open-affix mismatch: ${openAffixMismatchCount}/${affixComparableCount} comps differ in open affix slots vs your ${userAffixes.totalAffixes}-mod item.`;
  }
  if (fracturedMismatchCount > 0) {
    caveat += ` Fractured-state mismatch: ${fracturedMismatchCount}/${fracturedComparableCount} comps differ in fractured status.`;
  }
  const sellingTips = [...heuristic.sellingTips];
  if (best.tag === "clean_magic_base_proxy") {
    caveat = `Clean crafting base (${cleanBase.totalExplicitMods}-mod Rare, ${cleanBase.openAffixes} open affixes): priced from ${sum.kept} clean Magic crafting-base comps on ${baseLabel} (${ilvlNote}uncorrupted, unfractured; outliers removed${sum.removed ? `: ${sum.removed}` : ""}) because too few clean open-affix Rare comps were listed. Magic bases can command a slight premium over a 1–2 mod Rare when Magic-to-Rare Essences apply; do not price against bricked 6-mod Rares. Quartiles of asking prices, not sale prices.`;
    sellingTips.unshift(
      `Clean ${cleanBase.totalExplicitMods}-mod Rare crafting base priced against clean Magic crafting-base comps on ${baseLabel}: Magic bases can command a slight premium when Magic-to-Rare Essences apply, so consider listing slightly below Magic floor or walking down from comp median.`,
    );
  } else if (best.tag === "clean_fractured_floor" && fracturedFloor) {
    const comboNote = sparseComboSummary
      ? `Only ${sparseComboCount} exact 2-mod combo listing(s) observed (${toDiv(sparseComboSummary.min)}–${toDiv(sparseComboSummary.max)} div). `
      : "0 exact 2-mod combo comps returned. ";
    caveat = `Clean 2-mod fractured crafting base (${cleanBase.openAffixes} open affixes): ${comboNote}Anchored to the bare single-fractured ${baseLabel} floor (${fracturedFloor.mod}, ${ilvlNote}uncorrupted, fractured: true): ${fracturedFloor.div} div from ${fracturedFloor.count} live comps (outliers removed${sum.removed ? `: ${sum.removed}` : ""}). Price at or above the bare fractured base floor; combo pairing carries crafting upside. Quartiles of asking prices, not sale prices.`;
    sellingTips.unshift(
      `Clean 2-mod fractured base anchored to bare single-fractured ${baseLabel} floor (${fracturedFloor.div} div from ${fracturedFloor.count} comps on ${fracturedFloor.mod}): never vendor or list below the bare fractured base; price above ${fracturedFloor.div} div for the paired T1/T2 mod.`,
    );
  } else if (best.tag === "clean_rare_base" || best.tag === "clean_magic_base" || best.tag === "clean_fractured_base") {
    const kind =
      best.tag === "clean_fractured_base"
        ? "fractured crafting-base"
        : best.tag === "clean_magic_base"
          ? "Magic crafting-base"
          : "clean open-affix Rare crafting-base";
    caveat = `Clean crafting base (${cleanBase.totalExplicitMods}-mod ${item.rarity}, ${cleanBase.openAffixes} open affixes): priced from ${sum.kept} live ${kind} comps on ${baseLabel} (${ilvlNote}uncorrupted, ${item.fractured ? "fractured" : "unfractured"}; outliers removed${sum.removed ? `: ${sum.removed}` : ""}; relaxation level ${best.level}). Quartiles of asking prices, not sale prices.`;
    if (fracturedFloor) {
      const clampNote = floorRaisedPrice
        ? ` Combo floor clamped up to the bare single-fractured base floor (${fracturedFloor.div} div).`
        : "";
      caveat += ` Bare single-fractured ${baseLabel} floor (${fracturedFloor.mod}, ${ilvlNote}fractured: true): ${fracturedFloor.div} div (${fracturedFloor.count} comps).${clampNote}`;
      sellingTips.unshift(
        `Bare single-fractured ${baseLabel} floor is ${fracturedFloor.div} div (${fracturedFloor.count} comps on ${fracturedFloor.mod}) — do not list below the bare fractured base floor.${floorRaisedPrice ? " Estimate floor was raised to match it." : ""}`,
      );
    }
  }

  const droppedSockets = socketFilterDroppedNote(best);
  if (droppedSockets) {
    sellingTips.unshift(droppedSockets.tip);
    caveat += ` ${droppedSockets.caveat}`;
  }

  if (desecratedInfo?.hasUnrevealedDesecrated) {
    const unrevealedNote = formatUnrevealedDesecratedNote(desecratedInfo.unrevealedLines);
    sellingTips.unshift(unrevealedNote.tip);
    caveat += ` ${unrevealedNote.caveat}`;
  }

  const tierBand = fracturedFloor ? safeTierBandForFloor(heuristic.tierBand, fracturedFloor.div) : heuristic.tierBand;

  // Calibration feedback: ONLY record for live_verified level 0-1 comps with >= 5 unique sellers.
  const uniqueSellers = new Set(
    best.keptEntries
      .map((pe) => pe.item.account?.trim().toLowerCase())
      .filter((a): a is string => Boolean(a)),
  );
  const liveQ1Div = toDiv(sum.q1);
  const liveQ3Div = toDiv(sum.q3);
  const liveMidDiv = (liveQ1Div + liveQ3Div) / 2;
  const heuristicMidDiv = (heuristic.estimatedMinDiv + heuristic.estimatedMaxDiv) / 2;
  if (best.level <= 1 && uniqueSellers.size >= 5 && liveMidDiv > 0 && heuristicMidDiv > 0) {
    recordLiveCalibrationObservation({
      itemClass: item.itemClass,
      baseType: item.baseType,
      ilvl: item.ilvl,
      calibrationRatio: liveMidDiv / heuristicMidDiv,
    });
  }

  if (sum.kept < minComps) doubtFlags.push("few_listings");
  if (sum.q1 > 0 && sum.q3 / sum.q1 >= 3) doubtFlags.push("scattered");
  for (const [lvlIdx, lvlMedian] of levelMedians.entries()) {
    if (lvlIdx > best.level && lvlMedian > sum.median) {
      doubtFlags.push("below_looser");
      break;
    }
  }
  const resolvedCat = resolveTrade2Category(item.itemClass ?? undefined);
  if (resolvedCat) {
    for (const st of stats.mods) {
      if (st.base == null || !st.label) continue;
      const resolved = resolveTrade2StatId(st.label, statResolveCtx);
      const cap = resolved ? getTrade2SkillLevelCap(resolvedCat, resolved.id) : undefined;
      if (cap !== undefined && st.base > cap) {
        doubtFlags.push("above_level_cap");
        break;
      }
    }
  }

  // Craft-cost sanity ceiling: warn whenever asking comps exceed 2.0x deterministic craft EV.
  let craftCeiling: CraftCostCeilingSummary | undefined;
  if (typeof input.craftEvEx === "number" && Number.isFinite(input.craftEvEx) && input.craftEvEx > 0) {
    const exPerDiv = conv.chaosPerDivine / conv.chaosPerExalted;
    const craftEvChaos = Math.round(input.craftEvEx * conv.chaosPerExalted * 100) / 100;
    const craftEvDiv = Math.round((input.craftEvEx / exPerDiv) * 100) / 100;
    const ceilingEx = Math.round(input.craftEvEx * CRAFT_CEILING_MULTIPLIER * 100) / 100;
    const ceilingChaos = Math.round(craftEvChaos * CRAFT_CEILING_MULTIPLIER * 100) / 100;
    const ceilingDiv = Math.round(craftEvDiv * CRAFT_CEILING_MULTIPLIER * 100) / 100;
    const medianRatio = Math.round((sum.median / craftEvChaos) * 100) / 100;
    const overpriced = sum.median > craftEvChaos * CRAFT_CEILING_MULTIPLIER;
    craftCeiling = {
      craftEvEx: input.craftEvEx,
      craftEvDiv,
      craftEvChaos,
      ceilingEx,
      ceilingDiv,
      ceilingChaos,
      medianRatio,
      overpriced,
    };
    if (overpriced) {
      doubtFlags.push("overpriced_vs_craft_ceiling");
      const msg = `overpriced_vs_craft_ceiling: Asking comps (median ~${toDiv(sum.median)} div, ~${toEx(sum.median)} ex) are ${medianRatio}x deterministic craft cost (~${craftEvDiv} div, ~${Math.round(input.craftEvEx)} ex), exceeding the 2.0x sanity ceiling (~${ceilingDiv} div, ~${Math.round(ceilingEx)} ex). Consider crafting instead of overpaying for speculative listings.`;
      warnings.push(msg);
      sellingTips.unshift(msg);
      caveat += ` ${msg}`;
    }
  }

  const combinedListingFreshness = pickOldestInputFreshness([
    best.listingFreshness,
    fracturedFloor ? fracturedFloorFreshness : null,
  ]);
  const finalFreshness = buildFreshnessSnapshot(combinedListingFreshness);

  const finalResult: CompPriceResult = {
    ...heuristic,
    tierBand,
    sellingTips,
    pricingMethod: "live_comps",
    priceStatus: "live_verified",
    priceSource: "live_comps",
    zeroCompFallback: false,
    confidence,
    pricing_confidence: pricingConfidence,
    ...(best.staleListingsExcluded > 0 ? { staleListingsExcluded: best.staleListingsExcluded } : {}),
    ...(rawSum.priceFixersRemoved > 0 ? { priceFixersRemoved: rawSum.priceFixersRemoved } : {}),
    ...(rawSum.topOutliersRemoved > 0 ? { topOutliersRemoved: rawSum.topOutliersRemoved } : {}),
    ...(craftCeiling ? { craftCeiling } : {}),
    keyMods,
    estimatedMinEx: toEx(sum.q1),
    estimatedMaxEx: toEx(sum.q3),
    estimatedMinDiv: toDiv(sum.q1),
    estimatedMaxDiv: toDiv(sum.q3),
    estimatedMinChaos: sum.q1,
    estimatedMaxChaos: sum.q3,
    divineInExalted: Math.round(conv.chaosPerDivine / conv.chaosPerExalted),
    chaosPerDivine: conv.chaosPerDivine,
    rateSource: suppliedRates ? "input" : "live_exchange",
    recommendedListCurrency: listCurrency,
    recommendedStartPrice: `${start}; comp range ${sum.q1}-${sum.q3} chaos`,
    tradeSearchUrl: best.url,
    compSearchUrl: best.url,
    ...(fracturedFloor ? { fractured_floor_div: fracturedFloor.div } : {}),
    ...(doubtFlags.length > 0 ? { doubtFlags } : {}),
    ...(warnings.length > 0 ? { warnings } : {}),
    ...(finalFreshness?.anyCached ? { freshness_note: finalFreshness.note } : {}),
    caveat,
    comps: {
      levels,
      usedLevel: best.level,
      count: sum.kept,
      outliersRemoved: sum.removed,
      chaos: { q1: sum.q1, median: sum.median, q3: sum.q3, min: sum.min, max: sum.max },
      rates: ratesView(rates),
      ...(finalFreshness ? { freshness: finalFreshness } : {}),
      listings: evidenceListings,
      ...(fracturedFloor ? { fracturedFloor } : {}),
    },
    heuristicEstimate: { minEx: heuristic.estimatedMinEx, maxEx: heuristic.estimatedMaxEx, minDiv: heuristic.estimatedMinDiv, maxDiv: heuristic.estimatedMaxDiv, tierBand: heuristic.tierBand },
  };

  if (!bypassResultCache) {
    lruSet(compResultLru, resultCacheKey, { expiresAt: nowImpl() + COMP_RESULT_LRU_TTL_MS, result: finalResult }, COMP_RESULT_LRU_MAX_ENTRIES);
  }

  return finalResult;
}
