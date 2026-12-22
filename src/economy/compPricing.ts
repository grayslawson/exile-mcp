import { MAX_ITEM_TEXT_BYTES } from "../crafting/parser.js";
import { resolveUserAgent } from "../net/userAgent.js";
import { ensureTrade2StatsLoaded, fetchTrade2WithRateLimit, searchTrade2, TRADE2_API_BASE, type Trade2ItemPrice, type Trade2SearchOptions } from "../trade/search.js";
import { exchangeRateFromResponse, fetchExchangeRates, type ExchangeRates } from "../trade/exchange.js";
import type { Trade2LiveSearchParams } from "../trade/search.js";
import { hasTrade2DynamicStats, resolveTrade2StatId } from "../trade/url.js";
import { fetchPoe2ScoutPrices } from "../meta/fetchers.js";
import { readTrade2DiskCache, writeTrade2DiskCache } from "../trade/diskCache.js";
import { loadLiveCalibrationProfile, recordLiveCalibrationObservation } from "./calibration.js";
import {
  assessCleanCraftingBase,
  extractItemHeaderMetrics,
  isExceptionalSocketsForClass,
  pricePoe2Item,
  summarizeResistances,
  type CleanCraftingBaseAssessment,
  type ParsedItemHeaderMetrics,
  type PricingCalibrationProfile,
  type ZeroCompPriceEstimate,
} from "./pricing.js";

export type CompPricingMethod = "live_comps" | "heuristic_fallback";

export interface CompLevelReport {
  level: number;
  stats: string[];
  total: number;
  priced: number;
  usable: number;
  error?: string;
}

export type CompPriceResult = Omit<ZeroCompPriceEstimate, "pricingMethod" | "confidence"> & {
  pricingMethod: CompPricingMethod;
  confidence: "low" | "medium" | "high";
  compSearchUrl: string | null;
  /** Bare single-fractured base floor anchor in Divine Orbs (for clean 2-mod fractured bases when combo comps are thin). */
  fractured_floor_div?: number;
  /** Zero-comp heuristic numbers, kept for reference when comps were used. */
  heuristicEstimate?: { minEx: number; maxEx: number; minDiv: number; maxDiv: number; tierBand: ZeroCompPriceEstimate["tierBand"] };
  comps: {
    levels: CompLevelReport[];
    usedLevel: number | null;
    count: number;
    outliersRemoved: number;
    chaos: { q1: number; median: number; q3: number; min: number; max: number } | null;
    rates: Pick<ExchangeRates, "chaosPerDivine" | "chaosPerExalted" | "exaltedPerDivine" | "source"> | null;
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
  trade?: Trade2SearchOptions;
  /** Fewest usable comps for a confident answer (default 5); below `minComps` but >= 3 is labelled low confidence. */
  minComps?: number;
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
const COMP_LEVEL_CACHE_VERSION = 1;
const DEFAULT_COMP_LEVEL_CACHE_TTL_MS = 45 * 60 * 1000;

interface CompLevelCacheEntry {
  total: number;
  tradeUrl: string;
  prices: Array<Trade2ItemPrice | null>;
}

function getCompLevelCacheTtlMs(): number {
  const raw = process.env.EXILE_MCP_COMP_LEVEL_CACHE_TTL_MS?.trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return Math.trunc(n);
  }
  return DEFAULT_COMP_LEVEL_CACHE_TTL_MS;
}

/** Relaxation levels searched concurrently after level 0 misses (default 2; capped at 3; env-overridable, 1 = serial). */
function getCompLevelConcurrency(): number {
  const raw = process.env.EXILE_MCP_COMP_LEVEL_CONCURRENCY?.trim();
  const n = raw ? Number(raw) : 2;
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.min(3, Math.floor(n));
}

/**
 * Runs one relaxation level's Trade2 search with a per-(league, params) disk cache.
 * The disk cache is what keeps repeated price checks on the same item cheap beyond the 5 min /search TTL.
 */
async function searchCompLevel(
  params: Trade2LiveSearchParams,
  league: string,
  trade: Trade2SearchOptions | undefined,
): Promise<CompLevelCacheEntry> {
  const cacheTtl = getCompLevelCacheTtlMs();
  const noCache = trade?.noCache === true || trade?.bypassCache === true;
  const cacheOpts = { cacheDir: trade?.cacheDir, noCache, nowImpl: trade?.nowImpl };
  const cacheKey = JSON.stringify({ v: COMP_LEVEL_CACHE_VERSION, league, params });
  if (!noCache && cacheTtl > 0) {
    const cached = readTrade2DiskCache<CompLevelCacheEntry>(COMP_LEVEL_CACHE_NAMESPACE, cacheKey, cacheOpts);
    if (cached && typeof cached.total === "number" && Array.isArray(cached.prices)) return cached;
  }
  const res = await searchTrade2(params, { ...trade, defaultLeague: league });
  const entry: CompLevelCacheEntry = {
    total: res.total,
    tradeUrl: res.trade_url,
    prices: res.items.map((it) => it.price ?? null),
  };
  if (!noCache && cacheTtl > 0) {
    writeTrade2DiskCache(COMP_LEVEL_CACHE_NAMESPACE, cacheKey, entry, cacheTtl, cacheOpts);
  }
  return entry;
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
  if (/\bAdds\s+\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\s+(?:Physical|Cold|Lightning|Fire|Chaos)\s+Damage\b/i.test(line)) return 8;
  if (/\bincreased (?:Attack Speed|Cast Speed|Movement Speed)\b/i.test(line)) return 7;
  if (/\bCritical\b/i.test(line)) return 6;
  if (/\bDeflection\b/i.test(line)) return 5;
  if (/\bincreased Rarity of Items found\b/i.test(line)) return 4;
  if (/\bincreased (?:Physical|Elemental|Spell) Damage\b|\bincreased (?:Energy Shield|Evasion|Armour)\b/i.test(line)) return 3;
  return 0;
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

/** Meaningful stats in priority order: pseudo totals first (resists, attributes, life/ES), then top-weighted mods. */
export function buildCompStats(
  lines: string[],
  weights: Map<string, number>,
  resolveCtx?: { category?: string; base_type?: string },
  domainHints?: { fracturedKeys?: ReadonlySet<string>; desecratedKeys?: ReadonlySet<string> },
): { pseudo: CompStat[]; mods: CompStat[] } {
  const uniqueLines = [...new Set(lines)];
  const pseudo: CompStat[] = [];
  const res = summarizeResistances(uniqueLines);
  if (res.elemental >= 20) pseudo.push({ id: "pseudo.pseudo_total_elemental_resistance", base: res.elemental, label: `${res.elemental}% total elemental resistance` });
  if (res.chaos >= 10) pseudo.push({ id: "pseudo.pseudo_total_chaos_resistance", base: res.chaos, label: `${res.chaos}% chaos resistance` });
  const attrs =
    sumLines(uniqueLines, /\+(\d+) to (?:Strength|Dexterity|Intelligence)\b/i) +
    3 * sumLines(uniqueLines, /\+(\d+) to all Attributes/i);
  if (attrs >= 20) pseudo.push({ id: "pseudo.pseudo_total_attributes", base: attrs, label: `${attrs} total attributes` });
  const life = sumLines(uniqueLines, /\+(\d+) to maximum Life/i);
  if (life >= 20) pseudo.push({ id: "pseudo.pseudo_total_life", base: life, label: `${life} life` });
  const es = sumLines(uniqueLines, /\+(\d+) to maximum Energy Shield/i);
  if (es >= 20) pseudo.push({ id: "pseudo.pseudo_total_energy_shield", base: es, label: `${es} energy shield` });

  const covered = /Resistances?\b|to (?:Strength|Dexterity|Intelligence|all Attributes)\b|to maximum (?:Life|Energy Shield)\b/i;
  const modScore = (l: string) => {
    const clean = l.replace(/\s*\((?:implicit|enchant)\)\s*$/i, "");
    const baseWeight = weights.get(l) ?? weights.get(clean) ?? 0;
    const isImplicit = /\(implicit\)/i.test(l);
    return baseWeight + highValueModBoost(clean) - (isImplicit ? 0.5 : 0);
  };
  const mods = uniqueLines
    .filter((l) => {
      if (covered.test(l) || FLUFF_MOD_RE.test(l)) return false;
      const isDesecrated = Boolean(domainHints?.desecratedKeys?.has(normalizeModKey(l)));
      const effectiveCtx = isDesecrated ? { ...resolveCtx, domain: "desecrated" as const } : resolveCtx;
      return resolveTrade2StatId(l, effectiveCtx) !== null;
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
  return { pseudo, mods };
}

function levelParams(
  stats: { pseudo: CompStat[]; mods: CompStat[] },
  lvl: (typeof LEVELS)[number],
  item: {
    itemClass: string | null;
    baseType: string;
    ilvl?: number;
    corrupted?: boolean;
    fractured?: boolean;
    sockets?: number;
    quality?: number;
    defences?: { armour?: number; evasion?: number; energyShield?: number };
  },
  headerMetrics: ParsedItemHeaderMetrics,
  league?: string,
  levelIndex = 0,
): CompLevelCandidate {
  const minCharmSlots = headerMetrics.charmSlots != null && headerMetrics.charmSlots >= 2 ? headerMetrics.charmSlots : undefined;
  const filteredMods =
    minCharmSlots != null
      ? stats.mods.filter((m) => !/\bCharm\s+Slots?\b/i.test(m.label))
      : stats.mods;
  const chosen = [...stats.pseudo.slice(0, 4), ...filteredMods.slice(0, lvl.mods)];
  const defenceGear = isDefenceGearClass(item.itemClass);
  const def = item.defences;
  const minEs = defenceGear && def?.energyShield ? Math.floor(def.energyShield * lvl.defFactor) : undefined;
  const minEv = defenceGear && def?.evasion ? Math.floor(def.evasion * lvl.defFactor) : undefined;
  const minAr = defenceGear && def?.armour ? Math.floor(def.armour * lvl.defFactor) : undefined;

  const minDps =
    headerMetrics.dps != null && headerMetrics.dps >= 40
      ? Math.floor(headerMetrics.dps * lvl.defFactor)
      : undefined;
  const minPdps =
    headerMetrics.pdps != null &&
    headerMetrics.pdps >= 40 &&
    headerMetrics.pdps >= (headerMetrics.dps ?? 0) * 0.35
      ? Math.floor(headerMetrics.pdps * lvl.defFactor)
      : undefined;
  const minEdps =
    headerMetrics.edps != null &&
    headerMetrics.edps >= 40 &&
    headerMetrics.edps >= (headerMetrics.dps ?? 0) * 0.35
      ? Math.floor(headerMetrics.edps * lvl.defFactor)
      : undefined;

  const sockets = item.sockets ?? 0;
  const exceptionalSockets = isExceptionalSocketsForClass(item.itemClass ?? "", sockets);
  const minSockets =
    sockets > 0 && (exceptionalSockets || (sockets >= 2 && levelIndex <= 1)) ? sockets : undefined;
  const minQuality = (item.quality ?? 0) > 20 ? (lvl.base ? item.quality : 21) : undefined;
  const minSpirit =
    headerMetrics.spirit != null && headerMetrics.spirit > 0
      ? Math.floor(headerMetrics.spirit * lvl.defFactor)
      : undefined;

  const minIlvl =
    levelIndex === 0
      ? item.ilvl && item.ilvl >= 81
        ? item.ilvl >= 82
          ? 82
          : 81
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
      ...(minDps != null ? { min_dps: minDps } : {}),
      ...(minPdps != null ? { min_pdps: minPdps } : {}),
      ...(minEdps != null ? { min_edps: minEdps } : {}),
      ...(minSockets != null ? { min_sockets: minSockets } : {}),
      ...(minQuality != null ? { min_quality: minQuality } : {}),
      ...(minSpirit != null ? { min_spirit: minSpirit } : {}),
      ...(minCharmSlots != null ? { min_charm_slots: minCharmSlots } : {}),
      corrupted: Boolean(item.corrupted),
      ...(levelIndex === 0 ? { fractured: Boolean(item.fractured) } : {}),
      stats: chosen.map((c) => ({
        ...(c.id ? { id: c.id } : { text: c.text }),
        ...(c.base ? { min: Math.floor(c.base * (c.isRange ? lvl.rangeFactor : lvl.factor)) } : {}),
      })),
      sort: "price_asc",
      limit: CHEAPEST_N,
      ...(levelIndex >= 1 ? { spread_sample: true } : {}),
    },
  };
}

function buildCleanCraftingBaseCandidates(
  stats: { pseudo: CompStat[]; mods: CompStat[] },
  item: {
    rarity: "normal" | "magic" | "rare" | "unique";
    itemClass: string | null;
    baseType: string;
    ilvl?: number;
    corrupted?: boolean;
    fractured?: boolean;
    sockets?: number;
    quality?: number;
    defences?: { armour?: number; evasion?: number; energyShield?: number };
  },
  headerMetrics: ParsedItemHeaderMetrics,
  cleanBase: CleanCraftingBaseAssessment,
  league?: string,
  opts?: { isTwoModFracturedBase?: boolean },
): { candidates: CompLevelCandidate[]; fracturedFloorCandidate: CompLevelCandidate | null } {
  const minCharmSlots = headerMetrics.charmSlots != null && headerMetrics.charmSlots >= 2 ? headerMetrics.charmSlots : undefined;
  const filteredMods =
    minCharmSlots != null ? stats.mods.filter((m) => !/\bCharm\s+Slots?\b/i.test(m.label)) : stats.mods;
  const allChosen = [...stats.pseudo.slice(0, 2), ...filteredMods.slice(0, 2)].slice(0, 2);
  const topOne = allChosen.slice(0, 1);

  const defenceGear = isDefenceGearClass(item.itemClass);
  const def = item.defences;
  const minEs = defenceGear && def?.energyShield ? Math.floor(def.energyShield * 0.9) : undefined;
  const minEv = defenceGear && def?.evasion ? Math.floor(def.evasion * 0.9) : undefined;
  const minAr = defenceGear && def?.armour ? Math.floor(def.armour * 0.9) : undefined;
  const minDps = headerMetrics.dps != null && headerMetrics.dps >= 40 ? Math.floor(headerMetrics.dps * 0.9) : undefined;
  const minPdps =
    headerMetrics.pdps != null &&
    headerMetrics.pdps >= 40 &&
    headerMetrics.pdps >= (headerMetrics.dps ?? 0) * 0.35
      ? Math.floor(headerMetrics.pdps * 0.9)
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
    slice.map((c) => ({
      ...(c.id ? { id: c.id } : { text: c.text }),
      ...(c.base ? { min: Math.floor(c.base * (c.isRange ? rangeFactor : factor)) } : {}),
      ...(statOpts?.markFractured && c.fractured && !c.id ? { fractured: true } : {}),
    }));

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

  const rareEquipFilters = {
    ...(minEs != null ? { min_es: minEs } : {}),
    ...(minEv != null ? { min_evasion: minEv } : {}),
    ...(minAr != null ? { min_armour: minAr } : {}),
    ...(minDps != null ? { min_dps: minDps } : {}),
    ...(minPdps != null ? { min_pdps: minPdps } : {}),
    ...(minEdps != null ? { min_edps: minEdps } : {}),
    ...(minSocketsStrict != null ? { min_sockets: minSocketsStrict } : {}),
    ...(minSpirit != null ? { min_spirit: minSpirit } : {}),
  };

  const magicEquipFilters = {
    ...(minSocketsExceptional != null ? { min_sockets: minSocketsExceptional } : {}),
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
          spread_sample: true,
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
        spread_sample: true,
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
      spread_sample: true,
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
      spread_sample: true,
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
        ...(minSockets != null ? { min_sockets: minSockets } : {}),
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
        ...(minSockets != null ? { min_sockets: minSockets } : {}),
        stats: s1.stats,
      },
    });
  }

  candidates.push({
    labels: [item.name, ...(minSockets != null ? [`${minSockets}+ sockets`] : [])],
    params: {
      ...baseCommon,
      ...(minSockets != null ? { min_sockets: minSockets } : {}),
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

/** Quartiles of the cheapest comps after Tukey-fence outlier removal (needs >= 4 points to fence). */
export function summarizeCompPrices(prices: number[]): { q1: number; median: number; q3: number; min: number; max: number; kept: number; removed: number } {
  const sorted = [...prices].sort((a, b) => a - b);
  let kept = sorted;
  if (sorted.length >= 4) {
    const iqr = quantile(sorted, 0.75) - quantile(sorted, 0.25);
    const lo = quantile(sorted, 0.25) - 1.5 * iqr;
    const hi = quantile(sorted, 0.75) + 1.5 * iqr;
    kept = sorted.filter((p) => p >= lo && p <= hi);
  }
  const r2 = (x: number) => Math.round(x * 100) / 100;
  return {
    q1: r2(quantile(kept, 0.25)),
    median: r2(quantile(kept, 0.5)),
    q3: r2(quantile(kept, 0.75)),
    min: kept[0]!,
    max: kept[kept.length - 1]!,
    kept: kept.length,
    removed: sorted.length - kept.length,
  };
}

async function fetchDirectExPerDivine(league: string, opts: Trade2SearchOptions = {}): Promise<number | null> {
  try {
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
        body: JSON.stringify({ query: { status: { option: "online" }, have: ["exalted"], want: ["divine"] }, sort: { have: "asc" }, engine: "new" }),
      },
      "trade-exchange",
      `https://www.pathofexile.com/trade2/exchange/poe2/${encodeURIComponent(league)}`,
      {
        fetchImpl: opts.fetchImpl ?? fetch,
        sleepImpl: opts.sleepImpl ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
        nowImpl: opts.nowImpl ?? Date.now,
        maxRetries: opts.maxRetries ?? 1,
        maxWaitMs: opts.maxWaitMs ?? 10_000,
      },
    );
    return res.ok ? exchangeRateFromResponse(await res.json(), "exalted", "divine") : null;
  } catch {
    return null;
  }
}

async function resolveCompExchangeRates(league: string, opts: Trade2SearchOptions = {}): Promise<ExchangeRates> {
  const rates = await fetchExchangeRates(league, opts);
  const suspiciousExRate =
    rates.chaosPerExalted != null &&
    rates.chaosPerExalted >= 0.99 &&
    (rates.chaosPerDivine == null || rates.chaosPerDivine > 5);

  if (rates.chaosPerDivine && rates.chaosPerExalted && !suspiciousExRate) {
    return rates;
  }

  if (rates.chaosPerDivine) {
    const directExPerDiv = await fetchDirectExPerDivine(league, opts);
    if (directExPerDiv && directExPerDiv > rates.chaosPerDivine) {
      return {
        chaosPerDivine: rates.chaosPerDivine,
        chaosPerExalted: rates.chaosPerDivine / directExPerDiv,
        exaltedPerDivine: directExPerDiv,
        source: "trade2_exchange",
        fetchedAt: rates.fetchedAt,
      };
    }
  }

  try {
    const scout = await fetchPoe2ScoutPrices({ league, category: "currency", fetchImpl: opts.fetchImpl });
    const divEx = scout.items.find((i) => /^divine orb$/i.test(i.name))?.priceEx ?? null;
    const chaosEx = scout.items.find((i) => /^chaos orb$/i.test(i.name))?.priceEx ?? null;
    if (divEx && divEx > 0 && chaosEx && chaosEx > 0) {
      const chaosPerDivine = rates.chaosPerDivine ?? divEx / chaosEx;
      const exaltedPerDivine = divEx;
      return {
        chaosPerDivine,
        chaosPerExalted: chaosPerDivine / exaltedPerDivine,
        exaltedPerDivine,
        source: "trade2_exchange",
        fetchedAt: new Date().toISOString(),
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
  const levels: CompLevelReport[] = [];
  let rates: ExchangeRates | null = null;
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

  const fallback = (reason: string): CompPriceResult => {
    const h = base();
    const unrevealed =
      h.item.rarity === "unique" ? extractDesecratedUniqueInfo(h.item) : null;
    const unrevealedNote =
      unrevealed?.hasUnrevealedDesecrated ? formatUnrevealedDesecratedNote(unrevealed.unrevealedLines) : null;
    const sellingTips = unrevealedNote ? [unrevealedNote.tip, ...h.sellingTips] : h.sellingTips;
    const caveat = `Heuristic fallback (${reason}). ${h.caveat}${unrevealedNote ? ` ${unrevealedNote.caveat}` : ""}`;
    return {
      ...h,
      sellingTips,
      ...(rates?.source === "trade2_exchange" && !suppliedRates ? { rateSource: "live_exchange" as const } : {}),
      pricingMethod: "heuristic_fallback",
      priceSource: "heuristic",
      zeroCompFallback: true,
      confidence: "low",
      compSearchUrl: null,
      caveat,
      comps: { levels, usedLevel: null, count: 0, outliersRemoved: 0, chaos: null, rates: rates && ratesView(rates), fallbackReason: reason },
    };
  };
  const ratesView = (r: ExchangeRates) => ({
    chaosPerDivine: r.chaosPerDivine,
    chaosPerExalted: r.chaosPerExalted,
    exaltedPerDivine: r.exaltedPerDivine,
    source: r.source,
  });

  if (!live) return fallback("live comps disabled");

  const heuristic = base();
  const item = heuristic.item;
  const isUnique = item.rarity === "unique";
  const isJewel = isJewelItem(item.itemClass, item.baseType);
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
  if (!isUnique && lines.length === 0 && headerMetrics.dps == null && headerMetrics.spirit == null) {
    return fallback("item has no explicit mods to search");
  }
  if (isUnique && !item.name?.trim()) {
    return fallback("unique item has no name to search");
  }

  const league = heuristic.league;
  if (suppliedRates) {
    const cpd = input.chaos_per_divine!;
    rates = { chaosPerDivine: cpd, chaosPerExalted: cpd / input.divine_in_exalted!, exaltedPerDivine: input.divine_in_exalted!, source: "trade2_exchange", fetchedAt: new Date().toISOString() };
  } else {
    rates = await resolveCompExchangeRates(league, input.trade);
  }
  if (!rates.chaosPerDivine || !rates.chaosPerExalted) return fallback("live Currency Exchange rates unavailable");
  const conv = { chaosPerDivine: rates.chaosPerDivine, chaosPerExalted: rates.chaosPerExalted };

  const weights = new Map(heuristic.modBreakdown.map((m) => [m.line, m.weightScore]));
  const statResolveCtx = {
    category: item.itemClass ?? undefined,
    base_type: item.baseType || undefined,
  };
  if (
    !hasTrade2DynamicStats() &&
    lines.some((l) => {
      if (FLUFF_MOD_RE.test(l)) return false;
      const effectiveCtx =
        desecratedInfo?.desecratedKeys.has(normalizeModKey(l))
          ? { ...statResolveCtx, domain: "desecrated" as const }
          : statResolveCtx;
      return resolveTrade2StatId(l, effectiveCtx) === null;
    })
  ) {
    try {
      await ensureTrade2StatsLoaded({ ...input.trade, defaultLeague: league });
    } catch {
      // Non-fatal: proceed with curated stat dictionary if /data/stats is unreachable
    }
  }
  const stats = buildCompStats(lines, weights, statResolveCtx, {
    fracturedKeys: fracturedModKeys,
    ...(desecratedInfo ? { desecratedKeys: desecratedInfo.desecratedKeys } : {}),
  });

  if (!isUnique) {
    if (isJewel && stats.pseudo.length + stats.mods.length < 2) {
      return fallback("jewel has fewer than 2 searchable mods; refusing 1-mod floor");
    }
    if (stats.pseudo.length + stats.mods.length === 0 && headerMetrics.dps == null && headerMetrics.spirit == null) {
      return fallback("no searchable mods");
    }
  }

  const cleanBase = assessCleanCraftingBase(item, heuristic.modBreakdown);
  const fracturedModLines = item.fracturedMods ?? [];
  const nonFracturedBreakdown = heuristic.modBreakdown.filter(
    (m) => !m.fractured && !fracturedModKeys.has(normalizeModKey(m.line)),
  );
  const hasNonFracturedHighTier = nonFracturedBreakdown.some(
    (m) =>
      ((m.tier != null && m.tier <= 2) || m.weightScore >= 2.4) &&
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

  const cleanBasePlan =
    !isUnique && cleanBase.isCleanCraftingBase
      ? buildCleanCraftingBaseCandidates(stats, item, headerMetrics, cleanBase, league, { isTwoModFracturedBase })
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
    : cleanBasePlan
      ? cleanBasePlan.candidates
      : LEVELS.map((lvl, idx) => ({ lvl, idx }))
          .filter(({ lvl }) => !isJewel || lvl.mods >= 2)
          .map(({ lvl, idx }) => levelParams(stats, lvl, item, headerMetrics, league, idx))
          .filter(({ labels }) => !isJewel || labels.length >= 2);

  const minComps = input.minComps ?? 5;
  type BestComp = { level: number; chaos: number[]; median: number; url: string; report: CompLevelReport; tag?: CompCandidateTag };
  let best: BestComp | null = null;
  const currentBest = (): BestComp | null => best;
  let dilutedFallbackRejected = false;

  // Dedupe identical level queries (e.g. unique/crafting-base ladders can repeat params).
  // Reports are recorded in candidate order so `levels` stays deterministic under parallel waves.
  const queue: Array<{ i: number; candidate: CompLevelCandidate; report: CompLevelReport }> = [];
  const seen = new Set<string>();
  for (const [i, candidate] of levelCandidates.entries()) {
    const key = JSON.stringify(candidate.params);
    if (seen.has(key)) continue;
    seen.add(key);
    const report: CompLevelReport = { level: i, stats: candidate.labels, total: 0, priced: 0, usable: 0 };
    queue.push({ i, candidate, report });
  }

  const hydrateReport = (report: CompLevelReport, entry: CompLevelCacheEntry): { chaos: number[]; summary: ReturnType<typeof summarizeCompPrices> | null } => {
    report.total = entry.total;
    const priced = entry.prices.filter((p): p is Trade2ItemPrice => Boolean(p));
    report.priced = priced.length;
    const chaos = priced.map((p) => toChaos(p, conv)).filter((c): c is number => c !== null);
    const summary = chaos.length ? summarizeCompPrices(chaos) : null;
    report.usable = summary?.kept ?? 0;
    return { chaos, summary };
  };

  const runLevel = async (
    i: number,
    candidate: CompLevelCandidate,
    report: CompLevelReport,
  ): Promise<{ i: number; candidate: CompLevelCandidate; report: CompLevelReport; entry?: CompLevelCacheEntry }> => {
    // Pushed synchronously before the first await, so wave entries land in candidate order.
    levels.push(report);
    try {
      const entry = await searchCompLevel(candidate.params, league, input.trade);
      return { i, candidate, report, entry };
    } catch (err) {
      report.error = err instanceof Error ? err.message.split(". Open search")[0]! : "search failed";
      return { i, candidate, report };
    }
  };

  const applyResult = (
    res: { i: number; candidate: CompLevelCandidate; report: CompLevelReport; entry?: CompLevelCacheEntry },
    recordOnly = false,
  ): { stop: boolean } => {
    const { i, candidate, report, entry } = res;
    if (!entry) {
      if (!recordOnly && report.error && /rate limit/i.test(report.error)) return { stop: true };
      return { stop: false };
    }
    const { chaos, summary } = hydrateReport(report, entry);
    if (recordOnly) return { stop: false };
    const cur = currentBest();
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
      best = { level: i, chaos, median: summary?.median ?? 0, url: entry.tradeUrl, report, tag: candidate.tag };
    }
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
    const wave = queue.slice(pointer, pointer + getCompLevelConcurrency());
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

  const toEx = (c: number) => Math.round(c / conv.chaosPerExalted);
  const toDiv = (c: number) => {
    const raw = c / conv.chaosPerDivine;
    if (raw > 0 && raw < 0.05) return Math.round(raw * 10000) / 10000;
    return Math.round(raw * 100) / 100;
  };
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
  let fracturedFloorLevel: number | null = null;
  let fracturedFloorReport: CompLevelReport | null = null;
  if (cleanBasePlan?.fracturedFloorCandidate && (!best || best.report.usable < minComps)) {
    const fc = cleanBasePlan.fracturedFloorCandidate;
    const fcLevel = levelCandidates.length;
    const report: CompLevelReport = { level: fcLevel, stats: fc.labels, total: 0, priced: 0, usable: 0 };
    levels.push(report);
    try {
      const entry = await searchCompLevel(fc.params, league, input.trade);
      const { chaos, summary } = hydrateReport(report, entry);
      if (summary && summary.kept >= 1) {
        fracturedFloorChaos = chaos;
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
      report.error = err instanceof Error ? err.message.split(". Open search")[0]! : "search failed";
    }
  }

  const minRequired = best && best.level <= 1 && dilutedFallbackRejected ? 2 : MIN_USABLE;
  const hasComboComps = Boolean(best && best.report.usable >= minRequired);
  const sparseComboCount = !hasComboComps && best ? best.report.usable : 0;
  const sparseComboSummary =
    sparseComboCount > 0 && best ? summarizeCompPrices(best.chaos) : null;

  if (!hasComboComps && fracturedFloor && fracturedFloorChaos && fracturedFloorLevel != null && fracturedFloorReport) {
    if (fracturedFloor.count >= MIN_USABLE) {
      best = {
        level: fracturedFloorLevel,
        chaos: fracturedFloorChaos,
        median: fracturedFloor.chaos.median,
        url: fracturedFloor.url,
        report: fracturedFloorReport,
        tag: "clean_fractured_floor",
      };
    } else {
      const fb = fallback(`only ${sparseComboCount} exact 2-mod combo comps (bare fractured base floor anchored at ${fracturedFloor.div} div from ${fracturedFloor.count} comp(s))`);
      const floorQ1 = fracturedFloor.chaos.q1;
      const floorQ3 = fracturedFloor.chaos.q3;
      const minChaos = Math.max(fb.estimatedMinChaos ?? 0, floorQ1);
      const maxChaos = Math.max(fb.estimatedMaxChaos ?? 0, floorQ3, minChaos);
      const listCurrency: CompPriceResult["recommendedListCurrency"] = minChaos >= conv.chaosPerDivine ? "divine" : "chaos";
      const floorNote = `Bare single-fractured ${baseLabel} floor (${fracturedFloor.mod}, ${ilvlNote}fractured: true): ${fracturedFloor.div} div from ${fracturedFloor.count} comp(s). Never vendor or list below the bare fractured base.`;
      return {
        ...fb,
        tierBand: safeTierBandForFloor(fb.tierBand, fracturedFloor.div),
        estimatedMinChaos: minChaos,
        estimatedMaxChaos: maxChaos,
        estimatedMinEx: toEx(minChaos),
        estimatedMaxEx: toEx(maxChaos),
        estimatedMinDiv: Math.max(fb.estimatedMinDiv, toDiv(minChaos)),
        estimatedMaxDiv: Math.max(fb.estimatedMaxDiv, toDiv(maxChaos)),
        recommendedListCurrency: listCurrency,
        recommendedStartPrice: `${formatStartPrice(minChaos, listCurrency)}; bare fractured base floor ${fracturedFloor.div} div`,
        fractured_floor_div: fracturedFloor.div,
        compSearchUrl: fracturedFloor.url,
        tradeSearchUrl: fracturedFloor.url,
        caveat: `${floorNote} ${fb.caveat}`,
        sellingTips: [floorNote, ...fb.sellingTips],
        comps: { ...fb.comps, fracturedFloor },
      };
    }
  }

  if (!best || (!hasComboComps && best.tag !== "clean_fractured_floor")) {
    return fallback(`only ${best?.report.usable ?? 0} usable comps (need ${minRequired}+)`);
  }

  const rawSum = summarizeCompPrices(best.chaos);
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
  const confidence: CompPriceResult["confidence"] =
    best.tag === "clean_fractured_floor"
      ? sum.kept >= minComps
        ? "medium"
        : "low"
      : best.level === 0 && sum.kept >= 8
        ? "high"
        : sum.kept >= minComps
          ? "medium"
          : "low";
  const start = formatStartPrice(sum.median, listCurrency);

  let caveat = `Priced from ${sum.kept} live Trade2 comps (${best.level >= 1 ? `spread-sampled ${CHEAPEST_N}, ilvl/class guarded` : `cheapest ${CHEAPEST_N}`}, outliers removed${sum.removed ? `: ${sum.removed}` : ""}; relaxation level ${best.level}). Quartiles of asking prices, not sale prices. The zero-comp heuristic estimate is in heuristicEstimate.`;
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

  if (desecratedInfo?.hasUnrevealedDesecrated) {
    const unrevealedNote = formatUnrevealedDesecratedNote(desecratedInfo.unrevealedLines);
    sellingTips.unshift(unrevealedNote.tip);
    caveat += ` ${unrevealedNote.caveat}`;
  }

  const tierBand = fracturedFloor ? safeTierBandForFloor(heuristic.tierBand, fracturedFloor.div) : heuristic.tierBand;

  // Calibration feedback: persist live-vs-heuristic ratio per (base-type, ilvl band) bucket.
  const liveQ1Div = toDiv(sum.q1);
  const liveQ3Div = toDiv(sum.q3);
  const liveMidDiv = (liveQ1Div + liveQ3Div) / 2;
  const heuristicMidDiv = (heuristic.estimatedMinDiv + heuristic.estimatedMaxDiv) / 2;
  if (liveMidDiv > 0 && heuristicMidDiv > 0) {
    recordLiveCalibrationObservation({
      itemClass: item.itemClass,
      baseType: item.baseType,
      ilvl: item.ilvl,
      calibrationRatio: liveMidDiv / heuristicMidDiv,
    });
  }

  return {
    ...heuristic,
    tierBand,
    sellingTips,
    pricingMethod: "live_comps",
    priceSource: "live_comps",
    zeroCompFallback: false,
    confidence,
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
    caveat,
    comps: {
      levels,
      usedLevel: best.level,
      count: sum.kept,
      outliersRemoved: sum.removed,
      chaos: { q1: sum.q1, median: sum.median, q3: sum.q3, min: sum.min, max: sum.max },
      rates: ratesView(rates),
      ...(fracturedFloor ? { fracturedFloor } : {}),
    },
    heuristicEstimate: { minEx: heuristic.estimatedMinEx, maxEx: heuristic.estimatedMaxEx, minDiv: heuristic.estimatedMinDiv, maxDiv: heuristic.estimatedMaxDiv, tierBand: heuristic.tierBand },
  };
}
