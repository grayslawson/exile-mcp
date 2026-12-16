import { searchTrade2, type Trade2ItemPrice, type Trade2SearchOptions } from "../trade/search.js";
import { fetchExchangeRates, type ExchangeRates } from "../trade/exchange.js";
import type { Trade2LiveSearchParams } from "../trade/search.js";
import { pricePoe2Item, summarizeResistances, type ZeroCompPriceEstimate } from "./pricing.js";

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
  label: string;
}

const LEVELS = [
  { factor: 0.9, mods: 3, base: true },
  { factor: 0.75, mods: 2, base: true },
  { factor: 0.6, mods: 1, base: false },
  { factor: 0.5, mods: 0, base: false },
] as const;
const MIN_USABLE = 3;
const CHEAPEST_N = 10;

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
): { pseudo: CompStat[]; mods: CompStat[] } {
  const pseudo: CompStat[] = [];
  const res = summarizeResistances(lines);
  if (res.elemental >= 20) pseudo.push({ id: "pseudo.pseudo_total_elemental_resistance", base: res.elemental, label: `${res.elemental}% total elemental resistance` });
  if (res.chaos >= 10) pseudo.push({ id: "pseudo.pseudo_total_chaos_resistance", base: res.chaos, label: `${res.chaos}% chaos resistance` });
  const attrs =
    sumLines(lines, /\+(\d+) to (?:Strength|Dexterity|Intelligence)\b/i) +
    3 * sumLines(lines, /\+(\d+) to all Attributes/i);
  if (attrs >= 20) pseudo.push({ id: "pseudo.pseudo_total_attributes", base: attrs, label: `${attrs} total attributes` });
  const life = sumLines(lines, /\+(\d+) to maximum Life/i);
  if (life >= 20) pseudo.push({ id: "pseudo.pseudo_total_life", base: life, label: `${life} life` });
  const es = sumLines(lines, /\+(\d+) to maximum Energy Shield/i);
  if (es >= 20) pseudo.push({ id: "pseudo.pseudo_total_energy_shield", base: es, label: `${es} energy shield` });

  const covered = /Resistances?\b|to (?:Strength|Dexterity|Intelligence|all Attributes)\b|to maximum (?:Life|Energy Shield)\b/i;
  const mods = lines
    .filter((l) => !covered.test(l))
    .sort((a, b) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0))
    .map((l): CompStat => {
      const nums = [...l.replace(/\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g, "").matchAll(/\d+(?:\.\d+)?/g)];
      // Two-value mods ("Adds # to #") are matched by existence only: Trade2 min applies per-value.
      return { text: l, label: l, ...(nums.length === 1 ? { base: num(nums[0]![0]) } : {}) };
    });
  return { pseudo, mods };
}

function levelParams(
  stats: { pseudo: CompStat[]; mods: CompStat[] },
  lvl: (typeof LEVELS)[number],
  item: { itemClass: string | null; baseType: string },
  league?: string,
): { params: Trade2LiveSearchParams; labels: string[] } {
  const chosen = [...stats.pseudo.slice(0, 4), ...stats.mods.slice(0, lvl.mods)];
  return {
    labels: chosen.map((c) => c.label),
    params: {
      league,
      rarity: "nonunique",
      ...(lvl.base && item.baseType ? { base_type: item.baseType } : { category: item.itemClass || undefined }),
      stats: chosen.map((c) => ({
        ...(c.id ? { id: c.id } : { text: c.text }),
        ...(c.base ? { min: Math.floor(c.base * lvl.factor) } : {}),
      })),
      sort: "price_asc",
      limit: CHEAPEST_N,
    },
  };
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

/**
 * Prices an item from live Trade2 comps first (pseudo totals + top mods, relaxed progressively), falling back to the
 * zero-comp heuristic (labelled `heuristic_fallback`, low confidence) only when comps are insufficient or unavailable.
 */
export async function priceItemWithComps(input: CompPriceInput): Promise<CompPriceResult> {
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
  if (item.rarity === "unique") return fallback("unique items are priced by name; use poe2_trade_search");
  const lines = [...item.explicits, ...item.desecrated];
  if (lines.length === 0) return fallback("item has no explicit mods to search");

  const league = heuristic.league;
  if (suppliedRates) {
    const cpd = input.chaos_per_divine!;
    rates = { chaosPerDivine: cpd, chaosPerExalted: cpd / input.divine_in_exalted!, exaltedPerDivine: input.divine_in_exalted!, source: "trade2_exchange", fetchedAt: new Date().toISOString() };
  } else {
    rates = await fetchExchangeRates(league, input.trade);
  }
  if (!rates.chaosPerDivine || !rates.chaosPerExalted) return fallback("live Currency Exchange rates unavailable");
  const conv = { chaosPerDivine: rates.chaosPerDivine, chaosPerExalted: rates.chaosPerExalted };

  const weights = new Map(heuristic.modBreakdown.map((m) => [m.line, m.weightScore]));
  const stats = buildCompStats(lines, weights);
  if (stats.pseudo.length + stats.mods.length === 0) return fallback("no searchable mods");

  const minComps = input.minComps ?? 5;
  let best: { level: number; chaos: number[]; url: string; report: CompLevelReport } | null = null;
  const seen = new Set<string>();
  for (const [i, lvl] of LEVELS.entries()) {
    const { params, labels } = levelParams(stats, lvl, item, league);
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
      if (!best || report.usable > best.report.usable) best = { level: i, chaos, url: res.trade_url, report };
      if (report.usable >= minComps) break;
    } catch (err) {
      report.error = err instanceof Error ? err.message.split(". Open search")[0]! : "search failed";
      if (/rate limit/i.test(report.error)) break;
    }
  }

  if (!best || best.report.usable < MIN_USABLE) {
    return fallback(`only ${best?.report.usable ?? 0} usable comps (need ${MIN_USABLE}+)`);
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
    caveat: `Priced from ${sum.kept} live Trade2 comps (cheapest ${CHEAPEST_N}, outliers removed${sum.removed ? `: ${sum.removed}` : ""}; relaxation level ${best.level}). Quartiles of asking prices, not sale prices. The zero-comp heuristic estimate is in heuristicEstimate.`,
    comps: { levels, usedLevel: best.level, count: sum.kept, outliersRemoved: sum.removed, chaos: { q1: sum.q1, median: sum.median, q3: sum.q3, min: sum.min, max: sum.max }, rates: ratesView(rates) },
    heuristicEstimate: { minEx: heuristic.estimatedMinEx, maxEx: heuristic.estimatedMaxEx, minDiv: heuristic.estimatedMinDiv, maxDiv: heuristic.estimatedMaxDiv, tierBand: heuristic.tierBand },
  };
}
