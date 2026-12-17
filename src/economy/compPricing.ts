import { MAX_ITEM_TEXT_BYTES } from "../crafting/parser.js";
import { fetchTrade2WithRateLimit, searchTrade2, TRADE2_API_BASE, type Trade2ItemPrice, type Trade2SearchOptions } from "../trade/search.js";
import { exchangeRateFromResponse, fetchExchangeRates, type ExchangeRates } from "../trade/exchange.js";
import type { Trade2LiveSearchParams } from "../trade/search.js";
import { resolveTrade2StatId } from "../trade/url.js";
import { fetchPoe2ScoutPrices } from "../meta/fetchers.js";
import {
  extractItemHeaderMetrics,
  isExceptionalSocketsForClass,
  pricePoe2Item,
  summarizeResistances,
  type ParsedItemHeaderMetrics,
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
}

interface CompStat {
  id?: string;
  text?: string;
  /** Scaled by the relaxation factor of each ladder level. */
  base?: number;
  /** True for two-value damage range mods ("Adds A to B ..."), which use rangeFactor on (A + B) / 2. */
  isRange?: boolean;
  label: string;
}

const LEVELS = [
  { factor: 0.9, rangeFactor: 0.85, defFactor: 0.9, mods: 6, base: true },
  { factor: 0.82, rangeFactor: 0.82, defFactor: 0.9, mods: 4, base: false },
  { factor: 0.7, rangeFactor: 0.75, defFactor: 0.85, mods: 3, base: false },
  { factor: 0.55, rangeFactor: 0.65, defFactor: 0.8, mods: 1, base: false },
] as const;
const MIN_USABLE = 3;
const CHEAPEST_N = 10;

const FLUFF_MOD_RE =
  /reduced Attribute Requirements|Light Radius|Regenerate \d+(?:\.\d+)? Life per second|Life Regeneration|Thorns damage|Reflects \d+ Physical Damage|Stun Threshold|Stun Recovery|Flask Charges|Flask Life Recovery|Flask Mana Recovery|^Unrevealed Desecrated/i;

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
    .filter((l) => !covered.test(l) && !FLUFF_MOD_RE.test(l) && resolveTrade2StatId(l, resolveCtx) !== null)
    .sort((a, b) => modScore(b) - modScore(a))
    .map((l): CompStat => {
      const nums = [...l.replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, "").matchAll(/\d+(?:\.\d+)?/g)];
      // Trade2 filters "Adds A to B ... Damage" by the average (A + B) / 2.
      if (nums.length === 2 && /\bAdds\s+\d+(?:\.\d+)?\s+to\s+\d+(?:\.\d+)?\b/i.test(l)) {
        const avg = (Number(nums[0]![0]) + Number(nums[1]![0])) / 2;
        return { text: l, label: l, base: avg, isRange: true };
      }
      return { text: l, label: l, ...(nums.length === 1 ? { base: num(nums[0]![0]) } : {}) };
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
    sockets?: number;
    quality?: number;
    defences?: { armour?: number; evasion?: number; energyShield?: number };
  },
  headerMetrics: ParsedItemHeaderMetrics,
  league?: string,
  levelIndex = 0,
): { params: Trade2LiveSearchParams; labels: string[] } {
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

  const minIlvl = levelIndex >= 1 && item.ilvl && item.ilvl > 3 ? Math.max(1, item.ilvl - 3) : undefined;

  return {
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
          "user-agent": opts.userAgent?.trim() || "exile-mcp",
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

  const base = (): ReturnType<typeof pricePoe2Item> =>
    pricePoe2Item({
      item_text: input.item_text,
      league: input.league,
      league_stage: input.league_stage,
      divine_in_exalted: input.divine_in_exalted ?? rates?.exaltedPerDivine ?? undefined,
      chaos_per_divine: input.chaos_per_divine ?? rates?.chaosPerDivine ?? undefined,
      meta_context: input.meta_context,
      dataPath: input.dataPath,
    });

  const fallback = (reason: string): CompPriceResult => {
    const h = base();
    return {
      ...h,
      ...(rates?.source === "trade2_exchange" && !suppliedRates ? { rateSource: "live_exchange" as const } : {}),
      pricingMethod: "heuristic_fallback",
      confidence: "low",
      compSearchUrl: null,
      caveat: `Heuristic fallback (${reason}). ${h.caveat}`,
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
  const stats = buildCompStats(lines, weights, {
    category: item.itemClass ?? undefined,
    base_type: item.baseType || undefined,
  });

  if (!isUnique) {
    if (isJewel && stats.pseudo.length + stats.mods.length < 2) {
      return fallback("jewel has fewer than 2 searchable mods; refusing 1-mod floor");
    }
    if (stats.pseudo.length + stats.mods.length === 0 && headerMetrics.dps == null && headerMetrics.spirit == null) {
      return fallback("no searchable mods");
    }
  }

  const levelCandidates: Array<{ params: Trade2LiveSearchParams; labels: string[] }> = isUnique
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
      )
    : LEVELS.map((lvl, idx) => ({ lvl, idx }))
        .filter(({ lvl }) => !isJewel || lvl.mods >= 2)
        .map(({ lvl, idx }) => levelParams(stats, lvl, item, headerMetrics, league, idx))
        .filter(({ labels }) => !isJewel || labels.length >= 2);

  const minComps = input.minComps ?? 5;
  let best: { level: number; chaos: number[]; median: number; url: string; report: CompLevelReport } | null = null;
  let dilutedFallbackRejected = false;
  const seen = new Set<string>();
  for (const [i, candidate] of levelCandidates.entries()) {
    const { params, labels } = candidate;
    const key = JSON.stringify(params);
    if (seen.has(key)) continue;
    seen.add(key);
    const report: CompLevelReport = { level: i, stats: labels, total: 0, priced: 0, usable: 0 };
    levels.push(report);
    try {
      const res = await searchTrade2(params, { ...input.trade, defaultLeague: league });
      report.total = res.total;
      const priced = res.items.filter((it) => it.price);
      report.priced = priced.length;
      const chaos = priced.map((it) => toChaos(it.price, conv)).filter((c): c is number => c !== null);
      const summary = chaos.length ? summarizeCompPrices(chaos) : null;
      report.usable = summary?.kept ?? 0;
      const isDilutedFallback =
        best !== null &&
        best.level <= 1 &&
        best.report.usable >= 2 &&
        i > best.level &&
        report.total > (best.level === 0 && i === 1 ? 25 : 50) &&
        summary !== null &&
        summary.median < best.median * 0.4;
      if (isDilutedFallback) {
        dilutedFallbackRejected = true;
        break;
      }
      if (!best || report.usable > best.report.usable) {
        best = { level: i, chaos, median: summary?.median ?? 0, url: res.trade_url, report };
      }
      if (report.usable >= minComps) break;
    } catch (err) {
      report.error = err instanceof Error ? err.message.split(". Open search")[0]! : "search failed";
      if (/rate limit/i.test(report.error)) break;
    }
  }

  const minRequired = best && best.level <= 1 && dilutedFallbackRejected ? 2 : MIN_USABLE;
  if (!best || best.report.usable < minRequired) {
    return fallback(`only ${best?.report.usable ?? 0} usable comps (need ${minRequired}+)`);
  }

  const sum = summarizeCompPrices(best.chaos);
  const toEx = (c: number) => Math.round(c / conv.chaosPerExalted);
  const toDiv = (c: number) => Math.round((c / conv.chaosPerDivine) * 100) / 100;
  const listCurrency: CompPriceResult["recommendedListCurrency"] = sum.median >= conv.chaosPerDivine ? "divine" : "chaos";
  const confidence: CompPriceResult["confidence"] =
    best.level === 0 && sum.kept >= 8 ? "high" : sum.kept >= minComps ? "medium" : "low";
  const rate = `1 div = ${Math.round(conv.chaosPerDivine * 10) / 10} chaos = ${Math.round(conv.chaosPerDivine / conv.chaosPerExalted)} ex`;
  const start =
    listCurrency === "divine"
      ? `${toDiv(sum.median)} div (~${Math.round(sum.median)} chaos, ~${toEx(sum.median)} ex at ${rate})`
      : `~${Math.max(1, Math.round(sum.median))} chaos (~${toEx(sum.median)} ex, ~${toDiv(sum.median)} div at ${rate})`;

  return {
    ...heuristic,
    pricingMethod: "live_comps",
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
    caveat: `Priced from ${sum.kept} live Trade2 comps (${best.level >= 1 ? `spread-sampled ${CHEAPEST_N}, ilvl/class guarded` : `cheapest ${CHEAPEST_N}`}, outliers removed${sum.removed ? `: ${sum.removed}` : ""}; relaxation level ${best.level}). Quartiles of asking prices, not sale prices. The zero-comp heuristic estimate is in heuristicEstimate.`,
    comps: { levels, usedLevel: best.level, count: sum.kept, outliersRemoved: sum.removed, chaos: { q1: sum.q1, median: sum.median, q3: sum.q3, min: sum.min, max: sum.max }, rates: ratesView(rates) },
    heuristicEstimate: { minEx: heuristic.estimatedMinEx, maxEx: heuristic.estimatedMaxEx, minDiv: heuristic.estimatedMinDiv, maxDiv: heuristic.estimatedMaxDiv, tierBand: heuristic.tierBand },
  };
}
