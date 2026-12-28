import type { CraftPrices, ModPoolSpec } from "../types.js";
import { DEFAULT_EX_PER_DIV, resolveExPerDiv, type ExPerDivSource } from "../economy/divineRate.js";
import {
  computeCraftOdds,
  resolveCatalystSpec,
  resolveLeverMinLevel,
  type CraftOddsResultWithDetails,
  type WeightSource,
} from "./odds.js";
import {
  DEFAULT_EXTENDED_CRAFT_PRICES,
  getBonePriceEx,
  getCatalystUnitPriceEx,
  mergeCraftPrices,
  type CraftPricesWithExtras,
  type ExtendedCraftPrices,
} from "./ssp.js";

export const DEFAULT_COMPARE_LEVERS: readonly string[] = [
  "chaos",
  "chaos_greater",
  "chaos_perfect",
  "exalt",
  "exalt_greater",
  "exalt_perfect",
];

/** Shared Exalted-per-Divine fallback (see src/economy/divineRate.ts); re-exported for API compatibility. */
export { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";

export type LeverFamily =
  | "chaos"
  | "exalt"
  | "desecrate"
  | "regal"
  | "alchemy"
  | "transmute"
  | "augment"
  | "annul"
  | "other";

export interface CompareCraftLeversInput {
  pool: ModPoolSpec;
  ilvl: number;
  target: string;
  levers?: string[];
  omens?: string[];
  prices?: Partial<ExtendedCraftPrices> | CraftPrices | CraftPricesWithExtras | Record<string, number>;
  exPerDiv?: number;
  /** Source label for exPerDiv; defaults to "fallback" (shared 266) when exPerDiv is omitted. */
  exPerDivSource?: ExPerDivSource;
  /** Optional method/provenance detail for exPerDiv (e.g. direct_ex_div vs derived_via_chaos). */
  exPerDivMethod?: "direct_ex_div" | "derived_via_chaos" | "scout" | "caller" | "fallback";
  exPerDivNote?: string;
  catalyst?: string | null;
  quality?: number;
  existingGroups?: string[];
  existingFamilies?: string[];
  openPrefixes?: number;
  openSuffixes?: number;
  minTier?: number;
  provenance?: string;
}

export interface CraftLeverComparisonRow {
  lever: string;
  label: string;
  family: LeverFamily;
  min_mod_level: number;
  reachable: boolean;
  omens_applied: string[];
  orb_cost_ex: number;
  omen_cost_ex: number;
  cost_ex: number;
  hit_probability: number;
  expected_attempts: number | null;
  ev_ex: number | null;
  ev_div: number | null;
  target_weight: number;
  total_pool_weight: number;
  eligible_tier_count: number;
  weight_source: WeightSource | "incomplete_base_pool";
  odds: CraftOddsResultWithDetails;
}

export interface CompareCraftLeversResult {
  base: string;
  ilvl: number;
  target: string;
  ex_per_div: number;
  /** Where ex_per_div came from: caller, live exchange, live scout, or shared 266 fallback. */
  ex_per_div_source: ExPerDivSource;
  ex_per_div_method?: "direct_ex_div" | "derived_via_chaos" | "scout" | "caller" | "fallback";
  ex_per_div_note?: string;
  best_lever: string | null;
  best_ev_ex: number | null;
  best_ev_div: number | null;
  rows: CraftLeverComparisonRow[];
  summary: string;
  prices_used: {
    ex_per_div: number;
    chaos_ex: number;
    greater_chaos_ex: number;
    perfect_chaos_ex: number;
    exalt_ex: number;
    greater_exalt_ex: number;
    perfect_exalt_ex: number;
    sinistral_exalt_ex: number;
    dextral_exalt_ex: number;
    greater_exalt_omen_ex: number;
    whittling_ex: number;
    bone_preserved_ex: number;
    bone_ancient_ex: number;
  };
}

const NON_ALNUM_US_RE = /[^a-z0-9]+/g;
const TRIM_US_RE = /^_+|_+$/g;
const QUOTE_STRIP_RE = /['’`]/g;
const PERFECT_RE = /(?:^|_)perfect(?:$|_)/;
const GREATER_RE = /(?:^|_)greater(?:$|_)/;
const OMEN_SPLIT_RE = /\s*(?:\+|,|&|;|\band\b)\s*/i;

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(QUOTE_STRIP_RE, "")
    .replace(NON_ALNUM_US_RE, "_")
    .replace(TRIM_US_RE, "");
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function classifyLeverFamily(normalizedLever: string, isDesecrate: boolean): LeverFamily {
  if (isDesecrate) return "desecrate";
  if (normalizedLever.includes("chaos")) return "chaos";
  if (normalizedLever.includes("exalt")) return "exalt";
  if (normalizedLever.includes("regal")) return "regal";
  if (normalizedLever.includes("alchemy")) return "alchemy";
  if (normalizedLever.includes("transmut")) return "transmute";
  if (normalizedLever.includes("augment")) return "augment";
  if (normalizedLever.includes("annul")) return "annul";
  return "other";
}

function resolveOrbCostEx(
  normalizedLever: string,
  family: LeverFamily,
  itemClass: string,
  prices: ExtendedCraftPrices,
): number {
  const isPerfect = PERFECT_RE.test(normalizedLever);
  const isGreater = GREATER_RE.test(normalizedLever);

  switch (family) {
    case "chaos":
      if (isPerfect) return prices.perfectChaosEx;
      if (isGreater) return prices.greaterChaosEx;
      return prices.chaosEx;
    case "exalt":
      if (isPerfect) return prices.perfectExaltEx;
      if (isGreater) return prices.greaterExaltEx;
      return prices.exaltEx;
    case "desecrate":
      return getBonePriceEx(itemClass, normalizedLever.includes("ancient") ? "ancient" : "preserved", prices);
    case "regal":
      if (isPerfect) return prices.perfectRegalEx;
      if (isGreater) return prices.greaterRegalEx;
      return prices.regalEx;
    case "alchemy":
      return prices.alchemyEx;
    case "transmute":
      if (isPerfect) return prices.perfectTransmuteEx;
      if (isGreater) return prices.greaterTransmuteEx;
      return prices.transmuteEx;
    case "augment":
      if (isPerfect) return prices.perfectAugmentEx;
      if (isGreater) return prices.greaterAugmentEx;
      return prices.augmentEx;
    case "annul":
      return prices.annulEx;
    default:
      return 0;
  }
}

interface ParsedOmenRule {
  canonical: string;
  families: readonly LeverFamily[];
  costEx: number;
}

function parseOmenRules(
  rawOmens: readonly string[] | undefined,
  prices: ExtendedCraftPrices,
  catalystPrices: Record<string, number>,
  catalyst?: string | null,
  quality?: number,
): ParsedOmenRule[] {
  if (!rawOmens || rawOmens.length === 0) return [];

  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawOmens) {
    if (!raw || !raw.trim()) continue;
    for (const part of raw.split(OMEN_SPLIT_RE)) {
      const norm = normalizeToken(part);
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        tokens.push(norm);
      }
    }
  }

  const rules: ParsedOmenRule[] = [];
  const seenCanonical = new Set<string>();
  const pushRule = (rule: ParsedOmenRule) => {
    if (!seenCanonical.has(rule.canonical)) {
      seenCanonical.add(rule.canonical);
      rules.push(rule);
    }
  };

  for (const o of tokens) {
    if (o.includes("sinistral") && o.includes("exalt")) {
      pushRule({ canonical: "sinistral_exaltation", families: ["exalt"], costEx: prices.sinistralExaltEx });
    } else if (o.includes("dextral") && o.includes("exalt")) {
      pushRule({ canonical: "dextral_exaltation", families: ["exalt"], costEx: prices.dextralExaltEx });
    } else if (/(?:^|_)greater_exalt(?:ation)?(?:$|_)/.test(o)) {
      pushRule({ canonical: "greater_exaltation", families: ["exalt"], costEx: prices.greaterExaltOmenEx });
    } else if (o.includes("catalys") || o.includes("catalyz")) {
      const spec = resolveCatalystSpec(catalyst);
      const q = quality != null && Number.isFinite(quality) ? Math.max(0, Math.min(50, quality)) : 20;
      const catCost = spec?.isRealCatalyst ? q * getCatalystUnitPriceEx(spec.id, catalystPrices) : 0;
      pushRule({
        canonical: "catalysing_exaltation",
        families: ["exalt"],
        costEx: round2(prices.catalysingEx + catCost),
      });
    } else if (o.includes("whittl")) {
      pushRule({ canonical: "whittling", families: ["chaos"], costEx: prices.whittlingEx });
    } else if (o.includes("sinistral") && o.includes("eras")) {
      pushRule({ canonical: "sinistral_erasure", families: ["chaos"], costEx: prices.sinistralErasureEx });
    } else if (o.includes("dextral") && o.includes("eras")) {
      pushRule({ canonical: "dextral_erasure", families: ["chaos"], costEx: prices.dextralErasureEx });
    } else if (o.includes("sinistral") && o.includes("necromanc")) {
      pushRule({ canonical: "sinistral_necromancy", families: ["desecrate"], costEx: prices.sinistralNecromancyEx });
    } else if (o.includes("dextral") && o.includes("necromanc")) {
      pushRule({ canonical: "dextral_necromancy", families: ["desecrate"], costEx: prices.dextralNecromancyEx });
    } else if (o.includes("abyssal_echo")) {
      pushRule({ canonical: "abyssal_echoes", families: ["desecrate"], costEx: prices.abyssalEchoesEx });
    } else if (o.includes("blackblooded") || o.includes("kurgal")) {
      pushRule({ canonical: "omen_of_the_blackblooded", families: ["desecrate"], costEx: prices.blackbloodedOmenEx });
    } else if (o.includes("liege") || o.includes("amanamu")) {
      pushRule({ canonical: "omen_of_the_liege", families: ["desecrate"], costEx: prices.liegeOmenEx });
    } else if ((o.includes("sovereign") && !o.includes("sovereign_iron")) || o.includes("ulaman")) {
      pushRule({ canonical: "omen_of_the_sovereign", families: ["desecrate"], costEx: prices.sovereignOmenEx });
    } else if (o.includes("sinistral") && o.includes("annul")) {
      pushRule({ canonical: "sinistral_annulment", families: ["annul"], costEx: prices.sinistralAnnulEx });
    } else if (o.includes("dextral") && o.includes("annul")) {
      pushRule({ canonical: "dextral_annulment", families: ["annul"], costEx: prices.dextralAnnulEx });
    }
  }

  return rules;
}

function formatEx(v: number): string {
  return `${Number.isInteger(v) ? v : v.toFixed(v >= 100 ? 1 : 2)} ex`;
}

function formatDiv(v: number): string {
  return `${v.toFixed(v >= 10 ? 1 : v >= 1 ? 2 : 3)} div`;
}

function formatPct(p: number): string {
  const pct = p * 100;
  if (pct >= 10) return `${pct.toFixed(1)}%`;
  if (pct >= 1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(3)}%`;
}

function formatLeverLabel(lever: string, omensApplied: readonly string[]): string {
  return omensApplied.length > 0 ? `${lever} + ${omensApplied.join(" + ")}` : lever;
}

function resolveEffectiveExPerDiv(inputExPerDiv?: number): number {
  if (typeof inputExPerDiv === "number" && Number.isFinite(inputExPerDiv) && inputExPerDiv > 0) {
    return inputExPerDiv;
  }
  return DEFAULT_EX_PER_DIV;
}

function resolvePrices(
  rawPrices: CompareCraftLeversInput["prices"],
): { resolved: ExtendedCraftPrices; catalystPrices: Record<string, number> } {
  if (!rawPrices) {
    const { resolved, catalystPrices } = mergeCraftPrices();
    return { resolved: { ...DEFAULT_EXTENDED_CRAFT_PRICES, ...resolved }, catalystPrices };
  }
  const { resolved, catalystPrices } = mergeCraftPrices(
    rawPrices as CraftPrices | CraftPricesWithExtras | Record<string, number>,
  );
  return { resolved, catalystPrices };
}

/**
 * Compares crafting levers (`chaos`, `chaos_greater`, `chaos_perfect`, `exalt`,
 * `exalt_greater`, `exalt_perfect`, `desecrate`, etc.) side by side using exact
 * `computeCraftOdds` hit probabilities and live-priced `ex`/`div` EV.
 */
export function compareCraftLevers(input: CompareCraftLeversInput): CompareCraftLeversResult {
  const levers = input.levers && input.levers.length > 0 ? input.levers : [...DEFAULT_COMPARE_LEVERS];
  const rate = resolveExPerDiv(input.exPerDiv, input.exPerDivSource ?? "fallback");
  const exPerDiv = rate.exPerDiv;
  const exPerDivSource = rate.exPerDivSource;
  const { resolved: prices, catalystPrices } = resolvePrices(input.prices);
  const omenRules = parseOmenRules(input.omens, prices, catalystPrices, input.catalyst, input.quality);

  const rows: CraftLeverComparisonRow[] = [];

  for (const rawLever of levers) {
    const { lever: normalizedLever, isDesecrate } = resolveLeverMinLevel(rawLever);
    const family = classifyLeverFamily(normalizedLever, isDesecrate);
    const compatibleOmens = omenRules.filter((r) => r.families.includes(family));
    const omensApplied = compatibleOmens.map((r) => r.canonical);

    const odds = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target: input.target,
      lever: rawLever,
      omens: omensApplied.length > 0 ? omensApplied : undefined,
      catalyst: input.catalyst,
      quality: input.quality,
      existingGroups: input.existingGroups,
      existingFamilies: input.existingFamilies,
      openPrefixes: input.openPrefixes,
      openSuffixes: input.openSuffixes,
      minTier: input.minTier,
      provenance: input.provenance,
    });

    const orbCostEx = round2(resolveOrbCostEx(normalizedLever, family, input.pool.itemClass, prices));
    const omenCostEx = round2(compatibleOmens.reduce((sum, r) => sum + r.costEx, 0));
    const costEx = round2(orbCostEx + omenCostEx);

    const expectedAttempts = odds.expectedAttempts;
    const reachable = expectedAttempts != null && odds.hitProbability > 0;
    const evEx = reachable ? round2(expectedAttempts * costEx) : null;
    const evDiv = evEx != null ? round4(evEx / exPerDiv) : null;

    rows.push({
      lever: rawLever,
      label: formatLeverLabel(rawLever, omensApplied),
      family,
      min_mod_level: odds.minModLevel,
      reachable,
      omens_applied: omensApplied,
      orb_cost_ex: orbCostEx,
      omen_cost_ex: omenCostEx,
      cost_ex: costEx,
      hit_probability: odds.hitProbability,
      expected_attempts: expectedAttempts,
      ev_ex: evEx,
      ev_div: evDiv,
      target_weight: odds.targetWeight,
      total_pool_weight: odds.totalPoolWeight,
      eligible_tier_count: odds.eligibleTierCount,
      weight_source: odds.weightSource ?? "community_estimate",
      odds,
    });
  }

  rows.sort((a, b) => {
    if (a.reachable !== b.reachable) return a.reachable ? -1 : 1;
    if (a.ev_ex != null && b.ev_ex != null && a.ev_ex !== b.ev_ex) return a.ev_ex - b.ev_ex;
    if (a.hit_probability !== b.hit_probability) return b.hit_probability - a.hit_probability;
    if (a.cost_ex !== b.cost_ex) return a.cost_ex - b.cost_ex;
    return a.lever.localeCompare(b.lever);
  });

  const best = rows.find((r) => r.reachable) ?? null;
  const runnerUp = best ? rows.find((r) => r.reachable && r !== best) ?? null : null;
  const usesEstimates = rows.some((r) => r.reachable && r.weight_source === "community_estimate");

  let summary: string;
  if (!best || best.ev_ex == null || best.ev_div == null || best.expected_attempts == null) {
    summary = `No compared lever can hit "${input.target}" on ${input.pool.itemClass} (ilvl ${input.ilvl}).`;
  } else {
    const parts = [
      `Cheapest EV for "${input.target}" on ${input.pool.itemClass} (ilvl ${input.ilvl}): ${best.label} at ${formatPct(best.hit_probability)} (~${best.expected_attempts} attempts, ${formatEx(best.cost_ex)}/click) = ${formatEx(best.ev_ex)} (${formatDiv(best.ev_div)}).`,
    ];
    if (runnerUp && runnerUp.ev_ex != null && runnerUp.ev_div != null) {
      parts.push(
        `Runner-up: ${runnerUp.label} at ${formatEx(runnerUp.ev_ex)} (${formatDiv(runnerUp.ev_div)}).`,
      );
    }
    if (usesEstimates) {
      parts.push("Mod weights are community estimates.");
    }
    summary = parts.join(" ");
  }

  return {
    base: input.pool.itemClass,
    ilvl: input.ilvl,
    target: input.target,
    ex_per_div: exPerDiv,
    ex_per_div_source: exPerDivSource,
    ...(input.exPerDivMethod ? { ex_per_div_method: input.exPerDivMethod } : {}),
    ...(input.exPerDivNote ? { ex_per_div_note: input.exPerDivNote } : {}),
    best_lever: best?.lever ?? null,
    best_ev_ex: best?.ev_ex ?? null,
    best_ev_div: best?.ev_div ?? null,
    rows,
    summary,
    prices_used: {
      ex_per_div: exPerDiv,
      chaos_ex: prices.chaosEx,
      greater_chaos_ex: prices.greaterChaosEx,
      perfect_chaos_ex: prices.perfectChaosEx,
      exalt_ex: prices.exaltEx,
      greater_exalt_ex: prices.greaterExaltEx,
      perfect_exalt_ex: prices.perfectExaltEx,
      sinistral_exalt_ex: prices.sinistralExaltEx,
      dextral_exalt_ex: prices.dextralExaltEx,
      greater_exalt_omen_ex: prices.greaterExaltOmenEx,
      whittling_ex: prices.whittlingEx,
      bone_preserved_ex: getBonePriceEx(input.pool.itemClass, "preserved", prices),
      bone_ancient_ex: getBonePriceEx(input.pool.itemClass, "ancient", prices),
    },
  };
}
