import type { AffixSide, CraftPrices, ForgemarkConfig, ModPoolSpec, ModTierSpec } from "../types.js";
import { DEFAULT_CRAFT_CURRENCY_EX, DEFAULT_EX_PER_CHAOS, DEFAULT_EX_PER_DIV } from "../economy/defaultPrices.js";
import { ALLOY_CATALOG_1_0, type AlloySpec } from "../data/alloys-1.0.js";
import {
  BLOODFORGED_KNOWN_MODS,
  BLOODFORGED_POOL_NOTE,
  findBloodvialByName,
  findMatchingBloodvials,
  findMatchingForgemarks,
  matchBloodforgedKnownMod,
  type ForgemarkSpec,
} from "../data/conquerors-1.0.js";
import { findMatchingEssences, normalizeEssenceItemClass, type MatchedEssenceResult } from "../data/essences-1.0.js";
import {
  evaluateAlloysForTarget,
  getAlloyPriceEx,
  matchAlloysForTarget,
  matchBestAlloyForTarget,
  type AlloyMatchDetail,
  type AlloyPriceInput,
} from "./alloys.js";
import {
  detectHybridChaosResistance,
  detectResistanceElement,
  expandFluxSwappableMatches,
  getFluxForTargetElement,
  getFluxSwapCostEx,
  type FluxPriceInput,
} from "./flux.js";
import {
  CATALYST_QUALITY_MULTIPLIER_PER_PCT,
  CATALYST_SPECS,
  computeCraftOdds,
  EXCLUSIVE_MOD_FAMILIES,
  findBestCatalystForTarget,
  isAbyssalLineageOmenEligibleClass,
  resolveCatalystSpec,
  resolveInfiniteEssenceHitProb,
  resolveLeverMinLevel,
  resolveTierAbyssalLineage,
  type AbyssalLineage,
  type CatalystSpec,
} from "./odds.js";
import { matchModLineToTier } from "./parser.js";
import {
  describeRestart3To1Recovery,
  effectiveBailoutCostEx,
  type Restart3To1Options,
} from "./recovery.js";
import {
  RUNE_INFLUENCE_NAMES,
  RUNE_INFLUENCE_SPECS,
  STRUCTURAL_CRAFTING_RUNES,
  activatePoolInfluences,
  findAldurTransformForTarget,
  getAldurEquivalentTargetQueries,
  getRuneForInfluence,
  inferRequiredRuneInfluencesForTargets,
  isRuneInfluence,
  type RequiredRuneInfluenceAnalysis,
  type RuneInfluenceName,
  type RuneInfluenceSpec,
} from "./craftingRunes.js";
import { matchesTargetMod, normalizeTargetQuery, stripTierQualifier } from "./targetMatch.js";

export type { CraftPrices, ForgemarkConfig };

export interface CraftPricesWithExtras extends CraftPrices {
  fracturingOrbEx?: number;
  fractureOrbEx?: number;
  sovereignEx?: number;
  liegeEx?: number;
  blackbloodedEx?: number;
  sovereignOmenEx?: number;
  liegeOmenEx?: number;
  blackbloodedOmenEx?: number;
  catalystPrices?: Record<string, number>;
  essencePrices?: Record<string, number>;
  fluxPrices?: Record<string, number>;
  alloyPrices?: Record<string, number>;
  runePrices?: Record<string, number>;
  [key: string]: unknown;
}

/**
 * Live 1.0.0c per-catalyst unit prices in exalted orbs (poecp reference).
 * Each Omen of Catalysing Exaltation slam consumes `quality` catalysts (20–50).
 */
export const DEFAULT_CATALYST_PRICES_EX: Record<string, number> = {
  sibilant: 168.65,
  skittering: 121.67,
  reaver: 75.81,
  neural: 12.69,
  xoph: 7.98,
  tul: 7.77,
  esh: 7.46,
  carapace: 5.22,
  flesh: 3.78,
  adaptive: 4.56,
  uul_netol: 8.5,
  chayula: 12.0,
};

export const UNKNOWN_CATALYST_PRICE_EX = 15;

const CATALYST_QUOTE_RE = /['’`]/g;
const CATALYST_PREFIX_RE = /^catalyst_/i;
const CATALYST_SUFFIX_RE = /_?catalyst$/i;
const NON_ALNUM_US_RE = /[^a-z0-9]+/g;
const TRIM_US_RE = /^_+|_+$/g;
const ESSENCE_KEY_RE = /essence/i;
const OF_WORD_RE = /\bof\b/i;

function normalizeCatalystKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(CATALYST_QUOTE_RE, "")
    .replace(CATALYST_SUFFIX_RE, "")
    .replace(NON_ALNUM_US_RE, "_")
    .replace(TRIM_US_RE, "");
}

export function getCatalystUnitPriceEx(
  catalystIdOrName: string,
  overrides?: Record<string, number>,
): number {
  const spec = resolveCatalystSpec(catalystIdOrName);
  const normId = spec?.id ?? normalizeCatalystKey(catalystIdOrName);

  if (overrides) {
    for (const [k, v] of Object.entries(overrides)) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) continue;
      const stripped = k.replace(CATALYST_PREFIX_RE, "");
      const kSpec = resolveCatalystSpec(stripped);
      const kNorm = kSpec?.id ?? normalizeCatalystKey(stripped);
      if (kNorm === normId) return v;
    }
  }

  return DEFAULT_CATALYST_PRICES_EX[normId] ?? UNKNOWN_CATALYST_PRICE_EX;
}

export interface ExtendedCraftPrices extends Required<CraftPrices> {
  perfectChaosEx: number;
  catalysingEx: number;
  sinistralAnnulEx: number;
  dextralAnnulEx: number;
  sinistralCrystallisationEx: number;
  dextralCrystallisationEx: number;
  alloyEx: number;
  lesserEssenceEx: number;
  normalEssenceEx: number;
  sinistralErasureEx: number;
  dextralErasureEx: number;
  omenOfLightEx: number;
  abyssalEchoesEx: number;
  sinistralNecromancyEx: number;
  dextralNecromancyEx: number;
  preservedCollarboneEx: number;
  preservedRibEx: number;
  preservedJawboneEx: number;
  ancientCollarboneEx: number;
  ancientRibEx: number;
  ancientJawboneEx: number;
  transmuteEx: number;
  greaterTransmuteEx: number;
  perfectTransmuteEx: number;
  augmentEx: number;
  greaterAugmentEx: number;
  perfectAugmentEx: number;
  regalEx: number;
  greaterRegalEx: number;
  perfectRegalEx: number;
  fractureOrbEx: number;
  fracturingOrbEx: number;
  upgradingForgemarkEx: number;
  sovereignOmenEx: number;
  liegeOmenEx: number;
  blackbloodedOmenEx: number;
  sovereignEx: number;
  liegeEx: number;
  blackbloodedEx: number;
  putrefactionEx: number;
  divineEx: number;
  hinekoraLockEx: number;
  vaalEx: number;
  sanctificationEx: number;
  artificerOrbEx: number;
  chanceOrbEx: number;
  omenOfChanceEx: number;
  catalystPrices?: Record<string, number>;
  essencePrices?: Record<string, number>;
  fluxPrices?: Record<string, number>;
  alloyPrices?: Record<string, number>;
}

/** Price keys that remain provisional placeholders lacking live 1.0.0c market telemetry. */
export const PROVISIONAL_CRAFT_PRICE_KEYS = ["forgemarkEx", "bloodvialEx", "alloyEx"] as const;

export const CRAFT_PRICE_METADATA: Record<string, { status: "live_1_0_0c" | "provisional"; source: string }> = {
  forgemarkEx: {
    status: "provisional",
    source: "provisional placeholder (no live 1.0.0c poe2scout/poecp Forgemark telemetry)",
  },
  bloodvialEx: {
    status: "provisional",
    source: "provisional placeholder (no live 1.0.0c poe2scout/poecp Bloodvial telemetry)",
  },
  alloyEx: {
    status: "provisional",
    source: "provisional placeholder (no live 1.0.0c poe2scout/poecp Verisium Remnant Alloy telemetry)",
  },
};

export const DEFAULT_CRAFT_PRICES: Required<CraftPrices> & {
  fracturingOrbEx: number;
  sovereignEx: number;
  liegeEx: number;
  blackbloodedEx: number;
} = {
  baseEx: DEFAULT_CRAFT_CURRENCY_EX.baseEx,
  alchemyEx: DEFAULT_CRAFT_CURRENCY_EX.alchemyEx,
  exaltEx: DEFAULT_CRAFT_CURRENCY_EX.exaltEx,
  greaterExaltEx: DEFAULT_CRAFT_CURRENCY_EX.greaterExaltEx,
  perfectExaltEx: DEFAULT_CRAFT_CURRENCY_EX.perfectExaltEx,
  sinistralExaltEx: DEFAULT_CRAFT_CURRENCY_EX.sinistralExaltEx,
  dextralExaltEx: DEFAULT_CRAFT_CURRENCY_EX.dextralExaltEx,
  greaterExaltOmenEx: DEFAULT_CRAFT_CURRENCY_EX.greaterExaltOmenEx,
  whittlingEx: DEFAULT_CRAFT_CURRENCY_EX.whittlingEx,
  chaosEx: DEFAULT_EX_PER_CHAOS,
  greaterChaosEx: DEFAULT_CRAFT_CURRENCY_EX.greaterChaosEx,
  perfectChaosEx: DEFAULT_CRAFT_CURRENCY_EX.perfectChaosEx,
  catalysingEx: DEFAULT_CRAFT_CURRENCY_EX.catalysingEx,
  sinistralAnnulEx: DEFAULT_CRAFT_CURRENCY_EX.sinistralAnnulEx,
  dextralAnnulEx: DEFAULT_CRAFT_CURRENCY_EX.dextralAnnulEx,
  annulEx: DEFAULT_CRAFT_CURRENCY_EX.annulEx,
  greaterEssenceEx: DEFAULT_CRAFT_CURRENCY_EX.greaterEssenceEx,
  perfectEssenceEx: DEFAULT_CRAFT_CURRENCY_EX.perfectEssenceEx,
  sinistralCrystallisationEx: DEFAULT_CRAFT_CURRENCY_EX.sinistralCrystallisationEx,
  dextralCrystallisationEx: DEFAULT_CRAFT_CURRENCY_EX.dextralCrystallisationEx,
  forgemarkEx: DEFAULT_CRAFT_CURRENCY_EX.forgemarkEx, // provisional placeholder (no live 1.0.0c poe2scout/poecp telemetry)
  bloodvialEx: DEFAULT_CRAFT_CURRENCY_EX.bloodvialEx, // provisional placeholder (no live 1.0.0c poe2scout/poecp telemetry)
  fracturingOrbEx: DEFAULT_CRAFT_CURRENCY_EX.fracturingOrbEx,
  sovereignEx: DEFAULT_CRAFT_CURRENCY_EX.sovereignEx,
  liegeEx: DEFAULT_CRAFT_CURRENCY_EX.liegeEx,
  blackbloodedEx: DEFAULT_CRAFT_CURRENCY_EX.blackbloodedEx,
};

const EXTRA_DEFAULT_CRAFT_PRICES = {
  alloyEx: DEFAULT_CRAFT_CURRENCY_EX.alloyEx, // provisional placeholder (no live 1.0.0c poe2scout/poecp Alloy telemetry)
  lesserEssenceEx: 1,
  normalEssenceEx: 2,
  sinistralErasureEx: 674.9,
  dextralErasureEx: 865.27,
  omenOfLightEx: 2560.47,
  abyssalEchoesEx: 746.85,
  sinistralNecromancyEx: 88.84,
  dextralNecromancyEx: 26.11,
  preservedCollarboneEx: 75.57,
  preservedRibEx: 12.32,
  preservedJawboneEx: 4.5,
  ancientCollarboneEx: 359.61,
  ancientRibEx: 327.49,
  ancientJawboneEx: 864.11,
  transmuteEx: 0.2,
  greaterTransmuteEx: 1.5,
  perfectTransmuteEx: 6,
  augmentEx: 0.2,
  greaterAugmentEx: 1.5,
  perfectAugmentEx: 6,
  regalEx: 0.5,
  greaterRegalEx: 3,
  perfectRegalEx: 15,
  fractureOrbEx: DEFAULT_CRAFT_CURRENCY_EX.fracturingOrbEx,
  upgradingForgemarkEx: 45,
  sovereignOmenEx: DEFAULT_CRAFT_CURRENCY_EX.sovereignEx,
  liegeOmenEx: DEFAULT_CRAFT_CURRENCY_EX.liegeEx,
  blackbloodedOmenEx: DEFAULT_CRAFT_CURRENCY_EX.blackbloodedEx,
  putrefactionEx: 250,
  divineEx: DEFAULT_EX_PER_DIV,
  hinekoraLockEx: DEFAULT_CRAFT_CURRENCY_EX.hinekoraLockEx,
  vaalEx: DEFAULT_CRAFT_CURRENCY_EX.vaalEx,
  sanctificationEx: DEFAULT_CRAFT_CURRENCY_EX.sanctificationEx,
  artificerOrbEx: DEFAULT_CRAFT_CURRENCY_EX.artificerOrbEx,
  chanceOrbEx: DEFAULT_CRAFT_CURRENCY_EX.chanceOrbEx,
  omenOfChanceEx: DEFAULT_CRAFT_CURRENCY_EX.omenOfChanceEx,
};

export const DEFAULT_EXTENDED_CRAFT_PRICES: Omit<ExtendedCraftPrices, "catalystPrices" | "essencePrices" | "fluxPrices" | "alloyPrices"> = {
  ...DEFAULT_CRAFT_PRICES,
  ...EXTRA_DEFAULT_CRAFT_PRICES,
};

type NumericCraftPriceKey = Exclude<keyof ExtendedCraftPrices, "catalystPrices" | "essencePrices" | "fluxPrices" | "alloyPrices">;

const PRICE_ALIASES: Record<string, NumericCraftPriceKey> = {
  base: "baseEx",
  baseEx: "baseEx",
  alchemy: "alchemyEx",
  alchemyEx: "alchemyEx",
  exalt: "exaltEx",
  exalted: "exaltEx",
  exaltEx: "exaltEx",
  greater_exalt: "greaterExaltEx",
  greater_exalted: "greaterExaltEx",
  greaterExaltEx: "greaterExaltEx",
  perfect_exalt: "perfectExaltEx",
  perfect_exalted: "perfectExaltEx",
  perfectExaltEx: "perfectExaltEx",
  sinistral_exaltation: "sinistralExaltEx",
  omen_sinistral_exaltation: "sinistralExaltEx",
  sinistralExaltEx: "sinistralExaltEx",
  dextral_exaltation: "dextralExaltEx",
  omen_dextral_exaltation: "dextralExaltEx",
  dextralExaltEx: "dextralExaltEx",
  greater_exaltation: "greaterExaltOmenEx",
  omen_greater_exaltation: "greaterExaltOmenEx",
  greaterExaltationEx: "greaterExaltOmenEx",
  greaterExaltOmenEx: "greaterExaltOmenEx",
  catalysing_exaltation: "catalysingEx",
  omen_catalysing_exaltation: "catalysingEx",
  catalysingExaltationEx: "catalysingEx",
  catalysing: "catalysingEx",
  catalysingEx: "catalysingEx",
  whittling: "whittlingEx",
  omen_whittling: "whittlingEx",
  whittlingEx: "whittlingEx",
  chaos: "chaosEx",
  chaosEx: "chaosEx",
  greater_chaos: "greaterChaosEx",
  greaterChaosEx: "greaterChaosEx",
  perfect_chaos: "perfectChaosEx",
  perfectChaosEx: "perfectChaosEx",
  annul: "annulEx",
  annulEx: "annulEx",
  sinistral_annulment: "sinistralAnnulEx",
  omen_sinistral_annulment: "sinistralAnnulEx",
  sinistralAnnulEx: "sinistralAnnulEx",
  dextral_annulment: "dextralAnnulEx",
  omen_dextral_annulment: "dextralAnnulEx",
  dextralAnnulEx: "dextralAnnulEx",
  sinistral_erasure: "sinistralErasureEx",
  omen_sinistral_erasure: "sinistralErasureEx",
  sinistralErasureEx: "sinistralErasureEx",
  dextral_erasure: "dextralErasureEx",
  omen_dextral_erasure: "dextralErasureEx",
  dextralErasureEx: "dextralErasureEx",
  omen_of_light: "omenOfLightEx",
  omen_light: "omenOfLightEx",
  light: "omenOfLightEx",
  omenOfLightEx: "omenOfLightEx",
  abyssal_echoes: "abyssalEchoesEx",
  omen_abyssal_echoes: "abyssalEchoesEx",
  abyssalEchoesEx: "abyssalEchoesEx",
  sinistral_necromancy: "sinistralNecromancyEx",
  omen_sinistral_necromancy: "sinistralNecromancyEx",
  sinistralNecromancyEx: "sinistralNecromancyEx",
  dextral_necromancy: "dextralNecromancyEx",
  omen_dextral_necromancy: "dextralNecromancyEx",
  dextralNecromancyEx: "dextralNecromancyEx",
  preserved_collarbone: "preservedCollarboneEx",
  preservedCollarboneEx: "preservedCollarboneEx",
  preserved_rib: "preservedRibEx",
  preservedRibEx: "preservedRibEx",
  preserved_jawbone: "preservedJawboneEx",
  preservedJawboneEx: "preservedJawboneEx",
  ancient_collarbone: "ancientCollarboneEx",
  ancientCollarboneEx: "ancientCollarboneEx",
  ancient_rib: "ancientRibEx",
  ancientRibEx: "ancientRibEx",
  ancient_jawbone: "ancientJawboneEx",
  ancientJawboneEx: "ancientJawboneEx",
  lesser_essence: "lesserEssenceEx",
  essence_lesser: "lesserEssenceEx",
  lesserEssenceEx: "lesserEssenceEx",
  normal_essence: "normalEssenceEx",
  essence_normal: "normalEssenceEx",
  normalEssenceEx: "normalEssenceEx",
  greater_essence: "greaterEssenceEx",
  essence: "greaterEssenceEx",
  essence_greater: "greaterEssenceEx",
  greaterEssenceEx: "greaterEssenceEx",
  perfect_essence: "perfectEssenceEx",
  essence_perfect: "perfectEssenceEx",
  perfectEssenceEx: "perfectEssenceEx",
  sinistral_crystallisation: "sinistralCrystallisationEx",
  omen_sinistral_crystallisation: "sinistralCrystallisationEx",
  sinistralCrystallisationEx: "sinistralCrystallisationEx",
  dextral_crystallisation: "dextralCrystallisationEx",
  omen_dextral_crystallisation: "dextralCrystallisationEx",
  dextralCrystallisationEx: "dextralCrystallisationEx",
  alloy: "alloyEx",
  alloyEx: "alloyEx",
  transcendent_alloy: "alloyEx",
  transcendentAlloyEx: "alloyEx",
  forgemark: "forgemarkEx",
  forgemark_lock: "forgemarkEx",
  forgemarkEx: "forgemarkEx",
  bloodvial: "bloodvialEx",
  bloodvial_imprint: "bloodvialEx",
  bloodvialEx: "bloodvialEx",
  transmute: "transmuteEx",
  transmutation: "transmuteEx",
  transmuteEx: "transmuteEx",
  greater_transmute: "greaterTransmuteEx",
  transmute_greater: "greaterTransmuteEx",
  greaterTransmuteEx: "greaterTransmuteEx",
  greaterTransmutationEx: "greaterTransmuteEx",
  perfect_transmute: "perfectTransmuteEx",
  transmute_perfect: "perfectTransmuteEx",
  perfectTransmuteEx: "perfectTransmuteEx",
  perfectTransmutationEx: "perfectTransmuteEx",
  augment: "augmentEx",
  augmentation: "augmentEx",
  augmentEx: "augmentEx",
  greater_augment: "greaterAugmentEx",
  augment_greater: "greaterAugmentEx",
  greaterAugmentEx: "greaterAugmentEx",
  greaterAugmentationEx: "greaterAugmentEx",
  perfect_augment: "perfectAugmentEx",
  augment_perfect: "perfectAugmentEx",
  perfectAugmentEx: "perfectAugmentEx",
  perfectAugmentationEx: "perfectAugmentEx",
  regal: "regalEx",
  regalEx: "regalEx",
  greater_regal: "greaterRegalEx",
  regal_greater: "greaterRegalEx",
  greaterRegalEx: "greaterRegalEx",
  perfect_regal: "perfectRegalEx",
  regal_perfect: "perfectRegalEx",
  perfectRegalEx: "perfectRegalEx",
  fracture: "fractureOrbEx",
  fracture_orb: "fractureOrbEx",
  fracturing_orb: "fractureOrbEx",
  fractureEx: "fractureOrbEx",
  fracturingEx: "fractureOrbEx",
  fracturingOrbEx: "fractureOrbEx",
  fractureOrbEx: "fractureOrbEx",
  upgrading_forgemark: "upgradingForgemarkEx",
  sanguar_resin: "upgradingForgemarkEx",
  sanguar_thread: "upgradingForgemarkEx",
  sanguar_oil: "upgradingForgemarkEx",
  upgradingForgemarkEx: "upgradingForgemarkEx",
  sovereign: "sovereignOmenEx",
  sovereign_omen: "sovereignOmenEx",
  omen_of_the_sovereign: "sovereignOmenEx",
  sovereignEx: "sovereignOmenEx",
  omenOfTheSovereignEx: "sovereignOmenEx",
  sovereignOmenEx: "sovereignOmenEx",
  liege: "liegeOmenEx",
  liege_omen: "liegeOmenEx",
  omen_of_the_liege: "liegeOmenEx",
  liegeEx: "liegeOmenEx",
  omenOfTheLiegeEx: "liegeOmenEx",
  liegeOmenEx: "liegeOmenEx",
  blackblooded: "blackbloodedOmenEx",
  blackblooded_omen: "blackbloodedOmenEx",
  omen_of_the_blackblooded: "blackbloodedOmenEx",
  blackbloodedEx: "blackbloodedOmenEx",
  omenOfTheBlackbloodedEx: "blackbloodedOmenEx",
  blackbloodedOmenEx: "blackbloodedOmenEx",
  putrefaction: "putrefactionEx",
  omen_of_putrefaction: "putrefactionEx",
  omenOfPutrefactionEx: "putrefactionEx",
  putrefactionEx: "putrefactionEx",
  divine: "divineEx",
  divineOrbEx: "divineEx",
  divineEx: "divineEx",
  lock: "hinekoraLockEx",
  lockEx: "hinekoraLockEx",
  hinekora_lock: "hinekoraLockEx",
  hinekoras_lock: "hinekoraLockEx",
  hinekorasLockEx: "hinekoraLockEx",
  hinekoraLockEx: "hinekoraLockEx",
  vaal: "vaalEx",
  vaalOrbEx: "vaalEx",
  vaalEx: "vaalEx",
  sanctification: "sanctificationEx",
  omen_of_sanctification: "sanctificationEx",
  omenOfSanctificationEx: "sanctificationEx",
  sanctificationEx: "sanctificationEx",
  artificer: "artificerOrbEx",
  artificer_orb: "artificerOrbEx",
  artificerOrbEx: "artificerOrbEx",
  chance: "chanceOrbEx",
  chance_orb: "chanceOrbEx",
  orb_of_chance: "chanceOrbEx",
  chanceOrbEx: "chanceOrbEx",
  omen_of_chance: "omenOfChanceEx",
  omenOfChanceEx: "omenOfChanceEx",
};

export function resolveCraftPriceKey(key: string): NumericCraftPriceKey | undefined {
  const exact = PRICE_ALIASES[key];
  if (exact) return exact;
  const camel = key
    .replace(/[-\s]+/g, "_")
    .split("_")
    .filter(Boolean)
    .map((seg, i) => (i === 0 ? seg[0]!.toLowerCase() + seg.slice(1) : seg[0]!.toUpperCase() + seg.slice(1)))
    .join("");
  if (PRICE_ALIASES[camel]) return PRICE_ALIASES[camel];
  const lowered = key.toLowerCase().replace(/[_-\s]+/g, "");
  return PRICE_ALIASES_BY_COMPACT_LOWER.get(lowered);
}

const PRICE_ALIASES_BY_COMPACT_LOWER: Map<string, NumericCraftPriceKey> = (() => {
  const m = new Map<string, NumericCraftPriceKey>();
  for (const [alias, canonical] of Object.entries(PRICE_ALIASES)) {
    m.set(alias.toLowerCase().replace(/[_-\s]+/g, ""), canonical);
  }
  for (const k of Object.keys(DEFAULT_EXTENDED_CRAFT_PRICES)) {
    m.set(k.toLowerCase().replace(/[_-\s]+/g, ""), k as NumericCraftPriceKey);
  }
  return m;
})();

export const VALID_CRAFT_PRICE_KEYS: string[] = [
  ...new Set([
    ...Object.keys(DEFAULT_EXTENDED_CRAFT_PRICES),
    "catalystPrices",
    "essencePrices",
    "fluxPrices",
    "alloyPrices",
  ]),
].sort();

/** Returns unknown keys in a numeric price override map. Snake_case and camelCase spellings are accepted. */
export function validateCraftPriceOverrides(raw: unknown): string[] {
  if (!raw || typeof raw !== "object") return [];
  const nestedOk = new Set(["catalystPrices", "essencePrices", "fluxPrices", "alloyPrices", "runePrices"]);
  const unknown: string[] = [];
  for (const key of Object.keys(raw as Record<string, unknown>)) {
    if (nestedOk.has(key)) continue;
    if (resolveCraftPriceKey(key)) continue;
    if (CATALYST_PREFIX_RE.test(key) || (ESSENCE_KEY_RE.test(key) && OF_WORD_RE.test(key))) continue;
    if (/catalyst/i.test(key) && resolveCatalystSpec(key)?.isRealCatalyst) continue;
    unknown.push(key);
  }
  return unknown;
}

export function getBoneFamily(itemClass: string): "collarbone" | "rib" | "jawbone" {
  const lc = (itemClass || "").toLowerCase();
  if (/\b(?:jewel(?:ry|lery)|amulets?|rings?|belts?)\b/i.test(lc)) return "collarbone";
  if (
    /\b(?:armour|body|helmets?|gloves?|boots?|shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|foci|focus)\b/i.test(
      lc,
    )
  ) {
    return "rib";
  }
  if (
    /\b(?:weapons?|quivers?|bows?|crossbows?|wands?|staves?|staff|sceptres?|daggers?|claws?|spears?|swords?|axes?|maces?|quarterstaves?|quarterstaff|flails?|talismans?|traps?|cannons?)\b/i.test(
      lc,
    )
  ) {
    return "jawbone";
  }
  return "rib";
}

export function getBoneName(itemClass: string, tier: "preserved" | "ancient" = "preserved"): string {
  const fam = getBoneFamily(itemClass);
  const prefix = tier === "ancient" ? "Ancient" : "Preserved";
  const noun = fam === "collarbone" ? "Collarbone" : fam === "rib" ? "Rib" : "Jawbone";
  return `${prefix} ${noun}`;
}

export function getBonePriceEx(
  itemClass: string,
  tier: "preserved" | "ancient" = "preserved",
  prices?: Partial<ExtendedCraftPrices> | Record<string, number>,
): number {
  const fam = getBoneFamily(itemClass);
  const merged = prices ? mergeCraftPrices(prices as CraftPrices | Record<string, number>).resolved : DEFAULT_EXTENDED_CRAFT_PRICES;
  if (tier === "ancient") {
    return fam === "collarbone"
      ? merged.ancientCollarboneEx
      : fam === "rib"
        ? merged.ancientRibEx
        : merged.ancientJawboneEx;
  }
  return fam === "collarbone"
    ? merged.preservedCollarboneEx
    : fam === "rib"
      ? merged.preservedRibEx
      : merged.preservedJawboneEx;
}

export function getEssencePriceEx(
  essenceName: string,
  tier: string,
  resolvedPrices: ExtendedCraftPrices,
  essencePrices?: Record<string, number>,
): number {
  const map = essencePrices ?? resolvedPrices.essencePrices;
  if (map) {
    const targetLc = essenceName.trim().toLowerCase();
    for (const [k, v] of Object.entries(map)) {
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0) continue;
      if (k.trim().toLowerCase() === targetLc) return v;
    }
  }
  if (tier === "lesser") return resolvedPrices.lesserEssenceEx;
  if (tier === "normal") return resolvedPrices.normalEssenceEx;
  if (tier === "perfect" || tier === "corrupted") return resolvedPrices.perfectEssenceEx;
  return resolvedPrices.greaterEssenceEx;
}

export function mergeCraftPrices(
  raw?: CraftPrices | CraftPricesWithExtras | Record<string, number>,
): {
  resolved: ExtendedCraftPrices;
  pricesUsed: Record<string, number>;
  catalystPrices: Record<string, number>;
  essencePrices: Record<string, number>;
  /** Provisional placeholder keys (PROVISIONAL_CRAFT_PRICE_KEYS) the caller did NOT override; still at default placeholder values. */
  provisionalPriceKeys: string[];
} {
  const resolved: ExtendedCraftPrices = { ...DEFAULT_EXTENDED_CRAFT_PRICES };
  const pricesUsed: Record<string, number> = { ...DEFAULT_EXTENDED_CRAFT_PRICES };
  const catalystPrices: Record<string, number> = { ...DEFAULT_CATALYST_PRICES_EX };
  const essencePrices: Record<string, number> = {};
  const supplied = new Set<string>();
  if (!raw) {
    return {
      resolved,
      pricesUsed,
      catalystPrices,
      essencePrices,
      provisionalPriceKeys: [...PROVISIONAL_CRAFT_PRICE_KEYS],
    };
  }

  const rawAny = raw as Record<string, unknown>;
  if (rawAny.catalystPrices && typeof rawAny.catalystPrices === "object") {
    for (const [ck, cv] of Object.entries(rawAny.catalystPrices as Record<string, unknown>)) {
      if (typeof cv !== "number" || !Number.isFinite(cv) || cv < 0) continue;
      const spec = resolveCatalystSpec(ck);
      const id = spec?.id ?? normalizeCatalystKey(ck);
      catalystPrices[id] = cv;
    }
  }
  if (rawAny.essencePrices && typeof rawAny.essencePrices === "object") {
    for (const [ek, ev] of Object.entries(rawAny.essencePrices as Record<string, unknown>)) {
      if (typeof ev === "number" && Number.isFinite(ev) && ev >= 0) {
        essencePrices[ek] = ev;
      }
    }
  }

  for (const [key, val] of Object.entries(rawAny)) {
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0) continue;
    const mapped = resolveCraftPriceKey(key);
    if (mapped) {
      resolved[mapped] = val;
      pricesUsed[mapped] = val;
      supplied.add(mapped);
    } else if (CATALYST_PREFIX_RE.test(key)) {
      const ck = key.replace(CATALYST_PREFIX_RE, "");
      const spec = resolveCatalystSpec(ck);
      const id = spec?.id ?? ck.toLowerCase();
      catalystPrices[id] = val;
      pricesUsed[key] = val;
    } else if (/catalyst/i.test(key) && resolveCatalystSpec(key)?.isRealCatalyst) {
      const spec = resolveCatalystSpec(key)!;
      catalystPrices[spec.id] = val;
      pricesUsed[key] = val;
    } else if (ESSENCE_KEY_RE.test(key) && OF_WORD_RE.test(key)) {
      essencePrices[key] = val;
      pricesUsed[key] = val;
    } else {
      pricesUsed[key] = val;
    }
  }
  if (rawAny.fluxPrices && typeof rawAny.fluxPrices === "object") {
    resolved.fluxPrices = { ...(rawAny.fluxPrices as Record<string, number>) };
  }
  if (rawAny.alloyPrices && typeof rawAny.alloyPrices === "object") {
    resolved.alloyPrices = { ...(rawAny.alloyPrices as Record<string, number>) };
  }
  resolved.fracturingOrbEx = resolved.fractureOrbEx;
  resolved.sovereignEx = resolved.sovereignOmenEx;
  resolved.liegeEx = resolved.liegeOmenEx;
  resolved.blackbloodedEx = resolved.blackbloodedOmenEx;
  pricesUsed.fracturingOrbEx = resolved.fractureOrbEx;
  pricesUsed.sovereignEx = resolved.sovereignOmenEx;
  pricesUsed.liegeEx = resolved.liegeOmenEx;
  pricesUsed.blackbloodedEx = resolved.blackbloodedOmenEx;
  resolved.catalystPrices = catalystPrices;
  resolved.essencePrices = essencePrices;
  const provisionalPriceKeys = PROVISIONAL_CRAFT_PRICE_KEYS.filter((k) => !supplied.has(k));
  return { resolved, pricesUsed, catalystPrices, essencePrices, provisionalPriceKeys };
}

export interface SspSolveOptions {
  includeEssences?: boolean;
  includeForgemarks?: boolean;
  forgemarkConfig?: ForgemarkConfig;
  /** Socket Serle's Triumph (+1 Suffix Modifier allowed, raising max suffixes to 4). */
  serleTriumph?: boolean;
  /** Account for Astrid's Creativity (Socket-bound, Limited to: 1 — raises crafted modifier capacity to 2). */
  astridCreativityEnabled?: boolean;
  /** Optional subset of target indices that have a deterministic Essence mod; defaults to all targets when includeEssences is true. */
  essenceTargetIndices?: number[];
  /** Optional 1..4 pre-existing fractured modifier lines on the starting base. */
  fracturedMods?: string[];
  /** Optional catalyst quality (0..50; defaults to 50 on Breach Ring, 40 with fractured Max Quality, else 20). */
  quality?: number;
  /** Optional base item name (e.g. "Breach Ring") used for base-specific caps such as 50% quality. */
  baseName?: string;
  /** Optional minimum open prefixes required at goal completion (e.g. 1 when reserving a slot for Desecrate finisher). */
  reserveOpenPrefixes?: number;
  /** Optional minimum open suffixes required at goal completion (e.g. 1 when reserving a slot for Desecrate finisher). */
  reserveOpenSuffixes?: number;
  /** Budget mode: excludes Perfect Exalt/Chaos, Whittling, Erasure, side-targeted Annul, and costly catalysts (>25 ex). */
  budgetOnly?: boolean;
  /** Optional per-catalyst unit prices overriding DEFAULT_CATALYST_PRICES_EX. */
  catalystPrices?: Record<string, number>;
  /** Optional per-essence unit prices overriding generic Greater/Perfect Essence defaults. */
  essencePrices?: Record<string, number>;
  /** Optional partial-hit / off-meta resale value in ex (defaults to 0). */
  partialHitResaleEx?: number;
  /** Optional 3-to-1 Reforging Bench recovery settings (defaults to enabled on non-fractured starts). */
  restart3To1?: Restart3To1Options;
  /** Enable Flux sibling resistance swaps (default true). */
  includeFlux?: boolean;
  /** Allow Void Flux elemental -> Chaos swaps (default false). */
  includeVoidFlux?: boolean;
  /** Enable active Fracturing Orb transitions at >= 4 non-Desecrated mods (default true). */
  includeFracturingOrb?: boolean;
  /** Skip recursive EV comparison with vs without Fracturing Orb (internal solver guard). */
  skipFracturingComparison?: boolean;
  /** Enable first-class Desecrate + Omen of Light loops in SSP MDP (default true). */
  includeDesecrate?: boolean;
  /** Optional Runeforged rune influences (e.g. ["Chronomancy"]) to activate on top of Base tiers. */
  activeInfluences?: readonly string[];
  /** Snake-case alias accepted from MCP callers. */
  active_influences?: readonly string[];
  /** Internal guard: when true, caller (e.g. mdp.ts) adds runeSetupCostEx itself so optimalEvEx excludes it. */
  skipRuneSetupCost?: boolean;
}

export interface PlannerRuneInfluenceResolution {
  activeInfluences: RuneInfluenceName[];
  requiredRunes: RuneInfluenceSpec[];
  analysis: RequiredRuneInfluenceAnalysis;
  effectivePool: ModPoolSpec;
}

const SERLE_TRIUMPH_SPEC = STRUCTURAL_CRAFTING_RUNES.find((r) => r.runeName === "Serle's Triumph")!;

function normalizeRunePriceLookupKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Looks up a crafting-modifying rune's exalted orb price from caller overrides (`prices.runePrices`
 * or flat keys like `uhtredsSidereusEx` / `serlesTriumphEx`), falling back to `fallbackPriceEx`.
 */
export function getCraftingRunePriceEx(
  runeName: string,
  fallbackPriceEx: number,
  prices?: CraftPrices | CraftPricesWithExtras | Record<string, number>,
): number {
  if (prices && typeof prices === "object") {
    const raw = prices as Record<string, unknown>;
    const targetNorm = normalizeRunePriceLookupKey(runeName);
    const targetNoS = targetNorm.replace(/s(?=[a-z0-9]*$)/, "");
    const checkMap = (map: Record<string, unknown>): number | null => {
      for (const [k, v] of Object.entries(map)) {
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0) continue;
        const kNorm = normalizeRunePriceLookupKey(k).replace(/ex$/i, "");
        if (kNorm === targetNorm || kNorm === targetNoS || kNorm === targetNorm.replace(/['’`]/g, "")) {
          return v;
        }
      }
      return null;
    };
    if (raw.runePrices && typeof raw.runePrices === "object") {
      const hit = checkMap(raw.runePrices as Record<string, unknown>);
      if (hit !== null) return hit;
    }
    const flatHit = checkMap(raw);
    if (flatHit !== null) return flatHit;
  }
  return fallbackPriceEx;
}

/**
 * Infers required Runeforged influence runes from targets, merges any explicit `activeInfluences`,
 * and returns an activated pool view containing Base + active Runeforged tiers only.
 */
export function resolvePlannerRuneInfluences(
  pool: ModPoolSpec,
  targets: readonly string[],
  ilvl: number,
  explicitInfluences?: readonly string[],
): PlannerRuneInfluenceResolution {
  // Never auto-socket a permanently socket-bound Runeforged influence rune for a target that
  // already has a deterministic Essence guarantee (e.g. Body Armour "Hits against you have #% reduced
  // Critical Damage Bonus" via Perfect Essence of Seeking). Explicit `activeInfluences` still applies.
  const runeInferenceTargets = targets.filter((raw) => {
    const target = raw.trim();
    if (!target) return false;
    const baseMatch = pool.tiers.some(
      (t) =>
        (!t.influence || t.influence === "Base") &&
        t.weight > 0 &&
        t.ilvl <= ilvl &&
        matchesTargetMod(t, target),
    );
    if (baseMatch) return false;
    const ess = findMatchingEssences({ itemClass: pool.itemClass, target, pool });
    return ess.exactMatches.length === 0;
  });
  const analysis = inferRequiredRuneInfluencesForTargets(pool, runeInferenceTargets, ilvl);
  const activeSet = new Set<RuneInfluenceName>();
  for (const raw of explicitInfluences ?? []) {
    const lc = raw.trim().toLowerCase();
    const canonical = RUNE_INFLUENCE_NAMES.find((n) => n.toLowerCase() === lc);
    if (canonical) activeSet.add(canonical);
  }
  for (const inf of analysis.requiredInfluences) {
    activeSet.add(inf);
  }
  const activeInfluences = RUNE_INFLUENCE_NAMES.filter((n) => activeSet.has(n));
  const requiredRunes = RUNE_INFLUENCE_SPECS.filter((s) => activeSet.has(s.influence));
  const hasRuneTiers = pool.tiers.some((t) => isRuneInfluence(t.influence));
  const effectivePool =
    activeInfluences.length > 0 && hasRuneTiers ? activatePoolInfluences(pool, activeInfluences) : pool;
  return {
    activeInfluences,
    requiredRunes,
    analysis,
    effectivePool,
  };
}

/**
 * Returns true when `Serle's Triumph` (+1 Suffix Modifier allowed) should be auto-enabled because
 * more than `pool.maxSuffixes ?? 3` suffix-only targets (plus fractured suffixes) are requested
 * on a compatible weapon/armour/caster base.
 */
export function shouldAutoEnableSerleTriumph(
  pool: ModPoolSpec,
  ilvl: number,
  targets: readonly string[],
  explicitSerle?: boolean,
  fracturedSuffixCount = 0,
): boolean {
  if (explicitSerle) return true;
  if (!SERLE_TRIUMPH_SPEC.itemClassRe.test(pool.itemClass)) return false;
  const maxS = pool.maxSuffixes ?? 3;
  let suffixOnlyCount = fracturedSuffixCount;
  for (const raw of targets) {
    const target = raw.trim();
    if (!target) continue;
    const odds = computeCraftOdds({
      pool,
      ilvl,
      target,
      lever: "exalt",
      openPrefixes: pool.maxPrefixes ?? 3,
      openSuffixes: maxS,
      skipWarnings: true,
    });
    if (odds.matchedTiers.length === 0) continue;
    const hasPrefix = odds.matchedTiers.some((t) => t.side === "prefix");
    const hasSuffix = odds.matchedTiers.some((t) => t.side === "suffix");
    if (hasSuffix && !hasPrefix) {
      suffixOnlyCount++;
    }
  }
  return suffixOnlyCount > maxS;
}

const TARGET_ELEMENT_WORD_RE = /\b(fire|cold|lightning|chaos)\b/gi;

/**
 * Evaluates Aldur element-transform rune strategies on Weapon/Caster crafts targeting single-element
 * Fire/Cold/Lightning/Chaos modifiers, reporting the hit-odds multiplier from equivalent off-element
 * tiers plus a socket-bound conflict warning if another target asks for a different element.
 */
export function computeAldurStrategyNotes(
  pool: ModPoolSpec,
  ilvl: number,
  targets: readonly string[],
  prices?: CraftPrices | CraftPricesWithExtras | Record<string, number>,
): string[] {
  const notes: string[] = [];
  const seen = new Set<string>();

  const targetElements: Array<{ target: string; elements: Set<string> }> = targets.map((t) => {
    const elems = new Set<string>();
    for (const m of t.matchAll(TARGET_ELEMENT_WORD_RE)) {
      elems.add(m[1]!.toLowerCase());
    }
    return { target: t, elements: elems };
  });

  for (const target of targets) {
    const aldur = findAldurTransformForTarget(pool.itemClass, target);
    if (!aldur) continue;
    const key = `${aldur.runeName}:${target.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const directOdds = computeCraftOdds({
      pool,
      ilvl,
      target,
      lever: "exalt",
      openPrefixes: pool.maxPrefixes ?? 3,
      openSuffixes: pool.maxSuffixes ?? 3,
      skipWarnings: true,
    });
    if (directOdds.hitProbability <= 0 || directOdds.totalPoolWeight <= 0) continue;

    const eqQueries = getAldurEquivalentTargetQueries(target, aldur);
    if (eqQueries.length === 0) continue;

    const seenTierWeights = new Map<string, number>();
    for (const t of directOdds.matchedTiers) seenTierWeights.set(t.id, t.weight);
    for (const eq of eqQueries) {
      const eqRes = computeCraftOdds({
        pool,
        ilvl,
        target: eq,
        lever: "exalt",
        openPrefixes: pool.maxPrefixes ?? 3,
        openSuffixes: pool.maxSuffixes ?? 3,
        skipWarnings: true,
      });
      for (const t of eqRes.matchedTiers) {
        if (!seenTierWeights.has(t.id)) seenTierWeights.set(t.id, t.weight);
      }
    }
    let combinedWeight = 0;
    for (const w of seenTierWeights.values()) combinedWeight += w;
    const combinedProb = Math.min(1, combinedWeight / directOdds.totalPoolWeight);
    if (combinedProb <= directOdds.hitProbability * 1.05) continue;

    const multiplier = Math.round((combinedProb / directOdds.hitProbability) * 100) / 100;
    const aldurPrice = Math.round(getCraftingRunePriceEx(aldur.runeName, aldur.fallbackPriceEx, prices));
    const conflictingElements = new Set<string>();
    for (const te of targetElements) {
      if (te.target === target) continue;
      for (const e of te.elements) {
        if (e !== aldur.targetElement) conflictingElements.add(e);
      }
    }
    const conflictNote =
      conflictingElements.size > 0
        ? ` Trade-off warning: ${aldur.runeName} is permanently socket-bound and transforms ALL Cold/Lightning/Fire modifiers on the weapon into ${aldur.targetElement}, which would overwrite your ${[...conflictingElements].join("/")} target!`
        : ` Trade-off: permanently socket-bound (~${aldurPrice} ex, consumes 1 augment socket) and transforms ALL matching elemental modifiers on the item.`;

    notes.push(
      `Aldur element-transform strategy (${aldur.runeName}): roll any of "${target}" / ${eqQueries.map((q) => `"${q}"`).join(" / ")} for ${(combinedProb * 100).toFixed(2)}% hit odds (${multiplier}x vs ${(directOdds.hitProbability * 100).toFixed(2)}% direct), then socket ${aldur.runeName} to convert to ${aldur.targetElement}.${conflictNote}`,
    );
  }
  return notes;
}

export interface FracturedModResolution {
  line: string;
  side: AffixSide;
  group: string;
  tier: ModTierSpec | null;
  satisfiedTargetIndices: number[];
}

export interface ResolvedFracturedStart {
  resolved: FracturedModResolution[];
  fracP: number;
  fracS: number;
  blockedGroups: string[];
  blockedFamilies: string[];
  satisfiedTargetIndices: Set<number>;
}

function inferFracturedSideFallback(line: string, itemClass: string): AffixSide | null {
  const l = line.toLowerCase();
  if (/to\s+maximum\s+quality/i.test(l) || /\bthorns\b/i.test(l)) return "prefix";
  if (
    /^grants\s+skill:/i.test(l) ||
    /critical\s+spell\s+damage\s+bonus/i.test(l) ||
    /immune\s+to\s+(?:chill|freeze|ignite|shock|bleeding|poison|cursed|corrupted\s+blood|maim|hinder|stun)/i.test(l) ||
    /evasion\s+rating\s+also\s+grants\s+elemental\s+damage\s+reduction/i.test(l) ||
    /armour\s+also\s+applies\s+to\s+elemental\s+damage/i.test(l) ||
    /(?:(?<!mana\s+)cost\s+efficiency|cost\s+efficiency\s+of\s+attacks|mana\s+cost\s+efficiency(?!\s+of\s+spells))/i.test(l)
  ) {
    return "suffix";
  }
  const isCasterBase = /\b(?:wand|wands|staff|staves|focus|foci)\b/i.test(itemClass);
  if (isCasterBase && /level of all .*spell skills?/i.test(l)) return "prefix";
  if (
    /resistance|strength|dexterity|intelligence|all attributes|attack speed|cast speed|critical|accuracy|life regeneration|mana regeneration|reduced attribute|stun threshold|skill speed|light radius|rarity of items|level of all .* skills/.test(
      l,
    )
  ) {
    return "suffix";
  }
  if (
    /maximum life|maximum mana|maximum energy shield|movement speed|to spirit|adds \d+ to \d+ .* damage|increased physical damage|increased spell damage|increased elemental damage|more (?:spell|fire|cold|lightning|chaos|(?:spell )?physical) damage|increased global|increased armour|increased evasion|increased energy shield|\+\d+ to armour|\+\d+ to evasion/.test(
      l,
    )
  ) {
    return "prefix";
  }
  return null;
}

function doesFracturedLineSatisfyTarget(
  cleanedLine: string,
  fTier: ModTierSpec | null,
  fEss: MatchedEssenceResult | null,
  target: string,
): boolean {
  const lineLower = cleanedLine.toLowerCase().trim();
  const targetLower = target.toLowerCase().trim();
  if (!lineLower || !targetLower) return false;
  if (lineLower === targetLower) return true;

  if (fTier) {
    if (matchesTargetMod(fTier, target)) return true;
    if (matchesTargetMod(fTier, target, { ignoreMinNumeric: true })) {
      const { rest } = stripTierQualifier(target);
      const { minNumericValue } = normalizeTargetQuery(rest);
      if (minNumericValue != null) {
        const lineNums = cleanedLine.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
        if (lineNums.length > 0 && Math.max(...lineNums) >= minNumericValue) return true;
      }
    }
    return false;
  }

  if (fEss) {
    const synTier: ModTierSpec = {
      id: `essence:${fEss.essence.name}`,
      group: `essence:${fEss.essence.family.toLowerCase()}`,
      name: fEss.essence.name,
      text: fEss.rule.templateText,
      side: fEss.rule.side === "both" ? "prefix" : fEss.rule.side,
      ilvl: fEss.rule.modLevel,
      weight: 1,
      tier: 1,
      ranges: fEss.rule.ranges,
    };
    if (matchesTargetMod(synTier, target)) return true;
    return false;
  }

  // Guard secondary stat qualifiers on unrecognized 1.0 fractured lines so e.g.
  // "13% of Evasion Rating also grants Elemental Damage reduction" never falsely satisfies "+# to Evasion Rating".
  if (/also\s+(?:grants|applies)/i.test(lineLower) && !/also\b/i.test(targetLower)) return false;
  if (/reduction/i.test(lineLower) && !/reduction/i.test(targetLower)) return false;
  if (/critical/i.test(lineLower) && !/crit/i.test(targetLower)) return false;

  const synUnpooledTier: ModTierSpec = {
    id: `fractured:${lineLower}`,
    group: `fractured:${lineLower}`,
    name: cleanedLine,
    text: cleanedLine,
    side: "prefix",
    ilvl: 1,
    weight: 1,
    tier: 1,
  };
  if (!matchesTargetMod(synUnpooledTier, target, { ignoreMinNumeric: true })) return false;
  const { rest } = stripTierQualifier(target);
  const { minNumericValue } = normalizeTargetQuery(rest);
  if (minNumericValue != null) {
    const lineNums = cleanedLine.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
    return lineNums.length > 0 && Math.max(...lineNums) >= minNumericValue;
  }
  return true;
}

const FRAC_BRACE_TAG_RE = /\{[^}]+\}/g;
const FRAC_PAREN_TAG_RE = /\s*\((?:fractured|desecrated|crafted|implicit|enchant|rune|unscalable|augmented|local)\)/gi;
const FRAC_MULTI_WS_RE = /\s+/g;

export function resolveFracturedMods(
  pool: ModPoolSpec,
  ilvl: number,
  fracturedMods: readonly string[] | undefined,
  targets: readonly string[],
  maxP = pool.maxPrefixes ?? 3,
): ResolvedFracturedStart {
  const resolved: FracturedModResolution[] = [];
  let fracP = 0;
  let fracS = 0;
  const blockedGroups: string[] = [];
  const blockedSet = new Set<string>();
  const blockedFamilies: string[] = [];
  const blockedFamSet = new Set<string>();
  const satisfiedTargetIndices = new Set<number>();

  if (!fracturedMods?.length) {
    return { resolved, fracP, fracS, blockedGroups, blockedFamilies, satisfiedTargetIndices };
  }

  interface PendingFrac {
    cleaned: string;
    fTier: ModTierSpec | null;
    fEss: MatchedEssenceResult | null;
    knownSide: AffixSide | null;
    group: string;
    satisfiedTargets: number[];
  }
  const pending: PendingFrac[] = [];

  for (const rawLine of fracturedMods) {
    const cleaned = rawLine
      .replace(FRAC_BRACE_TAG_RE, "")
      .replace(FRAC_PAREN_TAG_RE, "")
      .replace(FRAC_MULTI_WS_RE, " ")
      .trim();
    if (!cleaned) continue;

    let fTier = matchModLineToTier(cleaned, pool.tiers) ?? null;
    if (!fTier) {
      const oddsProbe = computeCraftOdds({
        pool,
        ilvl: Math.max(ilvl, 82),
        target: cleaned,
        lever: "exalt",
        skipWarnings: true,
      });
      if (oddsProbe.matchedTiers.length > 0) {
        const mt = oddsProbe.matchedTiers[0]!;
        fTier = pool.tiers.find((t) => t.id === mt.id) ?? null;
      }
    }
    const fEss = !fTier
      ? findMatchingEssences({ itemClass: pool.itemClass, target: cleaned, pool }).exactMatches[0] ?? null
      : null;

    const knownSide: AffixSide | null = fTier
      ? fTier.side
      : fEss
        ? fEss.rule.side === "both"
          ? "prefix"
          : fEss.rule.side
        : inferFracturedSideFallback(cleaned, pool.itemClass);

    const group = fTier
      ? fTier.group
      : fEss
        ? `essence:${fEss.essence.family.toLowerCase()}`
        : `fractured:${cleaned.toLowerCase().replace(NON_ALNUM_US_RE, "_").replace(TRIM_US_RE, "")}`;

    if (knownSide === "prefix") fracP++;
    else if (knownSide === "suffix") fracS++;

    if (!blockedSet.has(group.toLowerCase())) {
      blockedSet.add(group.toLowerCase());
      blockedGroups.push(group);
    }
    if (fTier?.families?.length) {
      for (const fam of fTier.families) {
        const fl = fam.toLowerCase();
        if (EXCLUSIVE_MOD_FAMILIES.has(fl) && !blockedFamSet.has(fl)) {
          blockedFamSet.add(fl);
          blockedFamilies.push(fl);
        }
      }
    }

    const satisfiedTargets: number[] = [];
    for (let k = 0; k < targets.length; k++) {
      if (doesFracturedLineSatisfyTarget(cleaned, fTier, fEss, targets[k]!)) {
        satisfiedTargetIndices.add(k);
        satisfiedTargets.push(k);
      }
    }

    pending.push({ cleaned, fTier, fEss, knownSide, group, satisfiedTargets });
  }

  // Second pass for any truly unknown fractured line: avoid blindly consuming prefix slots needed by targets
  const maxS = pool.maxSuffixes ?? 3;
  let needTargetP = 0;
  let needTargetS = 0;
  if (pending.some((p) => p.knownSide === null)) {
    for (let k = 0; k < targets.length; k++) {
      if (satisfiedTargetIndices.has(k)) continue;
      const tOdds = computeCraftOdds({ pool, ilvl: Math.max(ilvl, 82), target: targets[k]!, lever: "exalt", skipWarnings: true });
      const tSide = tOdds.matchedTiers[0]?.side ?? inferFracturedSideFallback(targets[k]!, pool.itemClass);
      if (tSide === "prefix") needTargetP++;
      else if (tSide === "suffix") needTargetS++;
    }
  }

  for (const p of pending) {
    let side: AffixSide;
    if (p.knownSide) {
      side = p.knownSide;
    } else {
      if (fracP >= maxP && fracS < maxS) side = "suffix";
      else if (fracS >= maxS && fracP < maxP) side = "prefix";
      else if (maxP - fracP <= needTargetP && maxS - fracS > needTargetS) side = "suffix";
      else if (maxS - fracS <= needTargetS && maxP - fracP > needTargetP) side = "prefix";
      else side = fracS <= fracP ? "suffix" : "prefix";
      if (side === "prefix") fracP++;
      else fracS++;
    }
    resolved.push({
      line: p.cleaned,
      side,
      group: p.group,
      tier: p.fTier,
      satisfiedTargetIndices: p.satisfiedTargets,
    });
  }

  return { resolved, fracP, fracS, blockedGroups, blockedFamilies, satisfiedTargetIndices };
}

export function resolveCatalystQualityForPlan(input: {
  pool: ModPoolSpec;
  baseName?: string;
  quality?: number;
  fracturedLines?: readonly string[];
}): number {
  if (input.quality != null && Number.isFinite(input.quality)) {
    return Math.max(0, Math.min(50, input.quality));
  }
  const isBreachRing =
    /breach\s*ring/i.test(input.baseName ?? "") || /breach\s*ring/i.test(input.pool.itemClass);
  if (isBreachRing) return 50;
  const hasMaxQualFrac = (input.fracturedLines ?? []).some((m) => /to\s+maximum\s+quality/i.test(m));
  if (hasMaxQualFrac) return 40;
  return 20;
}

/**
 * Matches `Transcendent Alloy` on Caster Staves (`Staves`) when a target asks for
 * Cast Speed, Elemental Damage as Extra Cold Damage, or the combined mod string.
 * Excludes plain Desecrated Prefix `"Gain #% of Damage as Extra Cold Damage"`.
 */
export function matchTranscendentAlloyForTarget(itemClass: string, target: string): AlloySpec | null {
  const matched = matchAlloysForTarget(itemClass, target).find((a) => a.id === "transcendent-alloy");
  return matched ?? null;
}

export type SspActionId =
  | "exalt"
  | "exalt_greater"
  | "exalt_perfect"
  | "sinistral_exaltation"
  | "dextral_exaltation"
  | "catalysing_exaltation"
  | "greater_exaltation"
  | "chaos"
  | "chaos_greater"
  | "chaos_perfect"
  | "whittling_chaos"
  | "sinistral_erasure"
  | "dextral_erasure"
  | "annul"
  | "essence_greater"
  | "essence_perfect"
  | "transcendent_alloy"
  | "alloy_rare_replace"
  | "forgemark_reforge"
  | "bloodvial_reforge"
  | "sanguar_upgrade"
  | "fracture"
  | "fracture_orb"
  | "desecrate"
  | "desecrate_lich"
  | "desecrate_putrefaction"
  | "omen_of_light_annul"
  | "transmute_greater"
  | "transmute_perfect"
  | "augment_greater"
  | "augment_perfect"
  | "restart";

export interface SspState {
  hitMask: number;
  junkP: number;
  junkS: number;
  usedEssence?: 0 | 1 | 2;
  reforged?: 0 | 1;
  hasDesecrated?: 0 | 1;
  fracturedLocked?: 0 | 1;
  blockedHighWeight?: 0 | 1;
}

export interface SspTransition {
  hitMask: number;
  junkP: number;
  junkS: number;
  usedEssence?: 0 | 1 | 2;
  reforged?: 0 | 1;
  hasDesecrated?: 0 | 1;
  fracturedLocked?: 0 | 1;
  blockedHighWeight?: 0 | 1;
  exclusivePool?: "bloodforged";
  prob: number;
}

export interface SspPolicyEntry {
  state: SspState;
  actionId: SspActionId;
  action: string;
  costEx: number;
  expectedRemainingEx: number;
  bestContinueEx: number;
  hitProb: number;
  shouldRestart: boolean;
  transitions: SspTransition[];
  exclusivePool?: "bloodforged";
  prematureLockWarning?: string;
}

export interface SspRejectedAlternative {
  action: string;
  costEx: number;
  hitProb: number;
  expectedRemainingEx: number;
  reason: string;
}

export interface SspPrincipalStep {
  step: number;
  state: SspState;
  actionId: SspActionId;
  action: string;
  targetLabels: string[];
  costEx: number;
  hitProb: number;
  isUnionStep?: boolean;
  primaryTargetHitProb?: number;
  perTargetHitProbs?: Record<string, number>;
  expectedRemainingEx: number;
  onHitState: SspState;
  onMissState: SspState | null;
  onMissAction: string;
  notesHint?: string;
  matchingWeight?: number;
  totalPoolWeight?: number;
  priceBreakdown?: Record<string, number>;
  rejectedAlternatives?: SspRejectedAlternative[];
}

export interface SspPolicyByIdxEntry {
  costEx: number;
  transitions: Array<{ toIdx: number; prob: number }>;
}

export interface SspOpeningComparison {
  alchemyEvEx: number;
  magicToRareEvEx: number;
  bestOpening: "alchemy" | "normal_magic_rare";
  savingsEx: number;
  recommendedTransmute: string;
  recommendedAugment: string | null;
  recommendedRegal: string;
  transmuteHitProb: number;
  augmentHitProb: number | null;
  mechanicsUsed: string[];
  summary: string;
}

export interface SspRestartRecoverySummary {
  threeToOneEnabled: boolean;
  effectiveRestartBaseEx: number;
  rawRestartBaseEx: number;
  partialHitResaleEx: number;
  netRestartCostEx: number;
  note: string;
}

export interface SspFracturingComparison {
  withFracturingEvEx: number;
  withoutFracturingEvEx: number;
  savingsEx: number;
  recommended: boolean;
  fractureCostEx: number;
  bestFractureState?: {
    stateKey: string;
    nonDesecratedMods: number;
    keeperCount: number;
    lockProb: number;
    expectedRemainingEx: number;
  };
  summary: string;
}

export interface SspMdpResult {
  targets: string[];
  targetGroups: string[];
  targetSides: AffixSide[];
  goalMask: number;
  maxPrefixes: number;
  maxSuffixes: number;
  maxCraftedMods: number;
  catalystQuality?: number;
  preLockedPrefixes?: number;
  preLockedSuffixes?: number;
  fracturedModsResolved?: FracturedModResolution[];
  restartCostEx: number;
  optimalEvEx: number;
  initialRemainingEx: number;
  policy: Record<string, SspPolicyEntry>;
  policyByIdx: SspPolicyByIdxEntry[];
  restartStatesCount: number;
  principalPath: SspPrincipalStep[];
  iterations: number;
  converged: boolean;
  maxDelta: number;
  mechanicsUsed: string[];
  provisionalNotes: string[];
  prematureLockWarning?: string;
  openingComparison?: SspOpeningComparison;
  fracturingComparison?: SspFracturingComparison;
  restartRecovery?: SspRestartRecoverySummary;
  budgetGuardHit?: boolean;
  activeInfluences?: RuneInfluenceName[];
  requiredRuneInfluences?: RuneInfluenceSpec[];
  runeSetupCostEx?: number;
  serleTriumphAutoEnabled?: boolean;
}

export function sspStateKey(
  hitMask: number,
  junkP: number,
  junkS: number,
  usedEssence?: 0 | 1 | 2,
  reforged?: 0 | 1,
  hasDesecrated?: 0 | 1,
  fracturedLocked?: 0 | 1,
  blockedHighWeight?: 0 | 1,
): string {
  const base = `${hitMask}:${junkP}:${junkS}`;
  const essTag = usedEssence && usedEssence > 0 ? (usedEssence === 1 ? ":ess" : `:ess${usedEssence}`) : "";
  const refTag = reforged === 1 ? ":ref" : "";
  const desTag = hasDesecrated === 1 ? ":des" : "";
  const fracTag = fracturedLocked === 1 ? ":frac" : "";
  const bhwTag = blockedHighWeight === 1 ? ":bhw" : "";
  return `${base}${essTag}${refTag}${desTag}${fracTag}${bhwTag}`;
}

interface DrawOutcome {
  /** Index of target bit hit, or -1 for junk prefix, or -2 for junk suffix. */
  kind: number;
  prob: number;
  extraCostEx?: number;
  hitTopJunkP?: boolean;
  hitTopJunkS?: boolean;
  usedFlux?: boolean;
  usedSanguar?: boolean;
}

interface ActionSpec {
  actionId: SspActionId;
  action: string;
  costEx: number;
  hitProb: number;
  exclusivePool?: "bloodforged";
  extraMechanics?: string[];
  notesHint?: string;
  transitions: Array<{
    toIdx: number;
    hitMask: number;
    junkP: number;
    junkS: number;
    usedEssence?: 0 | 1 | 2;
    reforged?: 0 | 1;
    hasDesecrated?: 0 | 1;
    fracturedLocked?: 0 | 1;
    blockedHighWeight?: 0 | 1;
    exclusivePool?: "bloodforged";
    prob: number;
  }>;
}

function popcount(x: number): number {
  let c = 0;
  let v = x;
  while (v > 0) {
    c += v & 1;
    v >>>= 1;
  }
  return c;
}

/**
 * Finite-state Stochastic Shortest-Path (SSP) MDP solver over `(hitMask, junkP, junkS)`
 * for 1..4 target mods on PoE2 items. Computes exact Bellman optimal values `V*(s)`,
 * optimal action & sunk-cost restart policy, and principal hit path with exact on-miss recovery.
 */
export function summarizeDesecratedWeights(
  tiers: ReadonlyArray<{ weight: number; weightKnown?: boolean }>,
): { isUniformEstimate: boolean; isMixedWeightEstimate: boolean; useEstimatedWeights: boolean } {
  // Desecrated tiers carry weightKnown:false with placeholder weight 1. Treat a pool as
  // uniformly estimated only when weightKnown===false drives that choice; flag mixed
  // pools where verified and placeholder weights coexist (and estimate uniformly there
  // too, since placeholder w=1 cannot be compared against real 500-1000 weights).
  const unknownWeightCount = tiers.filter((t) => t.weightKnown === false).length;
  const isUniformEstimate = tiers.length > 0 && unknownWeightCount === tiers.length;
  const isMixedWeightEstimate = unknownWeightCount > 0 && unknownWeightCount < tiers.length;
  return { isUniformEstimate, isMixedWeightEstimate, useEstimatedWeights: isUniformEstimate || isMixedWeightEstimate };
}

/**
 * Compute per-group survival probability q_i in [0, 1] after drawing `drawnCount` distinct junk
 * modifier groups without replacement weighted by `junkWeights`.
 *
 * Pure target / flux-covered groups (junkWeights[i] === 0) cannot be drawn as junk and keep q_i = 1.
 * Uses exact closed-form expressions for drawnCount = 1, 2 and the exponential/Wallenius tilt for >= 3.
 */
function computeGroupSurvivalQ(junkWeights: Float64Array, drawnCount: number): Float64Array {
  const m = junkWeights.length;
  const q = new Float64Array(m);
  q.fill(1);
  if (drawnCount <= 0 || m === 0) return q;

  let posCount = 0;
  let s1 = 0;
  for (let i = 0; i < m; i++) {
    const w = junkWeights[i]!;
    if (w > 0) {
      posCount++;
      s1 += w;
    }
  }
  if (posCount === 0 || s1 <= 1e-12) return q;
  if (drawnCount >= posCount) {
    for (let i = 0; i < m; i++) {
      if (junkWeights[i]! > 0) q[i] = 0;
    }
    return q;
  }
  if (drawnCount === 1) {
    for (let i = 0; i < m; i++) {
      const w = junkWeights[i]!;
      if (w > 0) q[i] = Math.max(0, 1 - w / s1);
    }
    return q;
  }
  if (drawnCount === 2) {
    let sumTerm = 0;
    for (let j = 0; j < m; j++) {
      const wj = junkWeights[j]!;
      if (wj > 0 && s1 - wj > 1e-12) sumTerm += wj / (s1 - wj);
    }
    for (let i = 0; i < m; i++) {
      const wi = junkWeights[i]!;
      if (wi <= 0) continue;
      const selfTerm = s1 - wi > 1e-12 ? wi / (s1 - wi) : 0;
      q[i] = Math.max(0, Math.min(1, 1 - (wi / s1) * (1 + sumTerm - selfTerm)));
    }
    return q;
  }

  let lo = 0;
  let hi = drawnCount / s1;
  const evalDrawn = (lam: number): number => {
    let s = 0;
    for (let i = 0; i < m; i++) {
      const w = junkWeights[i]!;
      if (w > 0) s += 1 - Math.exp(-lam * w);
    }
    return s;
  };
  for (let expand = 0; expand < 60 && evalDrawn(hi) < drawnCount; expand++) {
    hi *= 2;
  }
  for (let it = 0; it < 28; it++) {
    const mid = 0.5 * (lo + hi);
    if (evalDrawn(mid) < drawnCount) lo = mid;
    else hi = mid;
  }
  const lam = 0.5 * (lo + hi);
  for (let i = 0; i < m; i++) {
    const w = junkWeights[i]!;
    if (w > 0) q[i] = Math.exp(-lam * w);
  }
  return q;
}

export function solveCraftSspMdp(
  input: SspSolveOptions & {
    pool: ModPoolSpec;
    ilvl: number;
    targets: string[];
    prices?: CraftPrices | CraftPricesWithExtras | Record<string, number>;
    tolerance?: number;
    maxIterations?: number;
  },
): SspMdpResult | null {
  const explicitInfluences = [...(input.activeInfluences ?? []), ...(input.active_influences ?? [])];
  const runeSetup = resolvePlannerRuneInfluences(input.pool, input.targets, input.ilvl, explicitInfluences);
  const rawSkipRuneSetupCost = input.skipRuneSetupCost === true;
  const maxP = runeSetup.effectivePool.maxPrefixes ?? 3;
  const fracInfo = resolveFracturedMods(runeSetup.effectivePool, input.ilvl, input.fracturedMods, input.targets, maxP);
  const fracP = fracInfo.fracP;
  const fracS = fracInfo.fracS;
  const serleTriumphAutoEnabled =
    !input.serleTriumph &&
    shouldAutoEnableSerleTriumph(runeSetup.effectivePool, input.ilvl, input.targets, input.serleTriumph, fracS);
  const effectiveSerleTriumph = Boolean(input.serleTriumph) || serleTriumphAutoEnabled;
  const maxS = (runeSetup.effectivePool.maxSuffixes ?? 3) + (effectiveSerleTriumph ? 1 : 0);
  if (maxP <= 0 && maxS <= 0) return null;

  const runeSetupCostEx =
    runeSetup.requiredRunes.reduce(
      (sum, spec) => sum + getCraftingRunePriceEx(spec.runeName, spec.fallbackPriceEx, input.prices),
      0,
    ) +
    (serleTriumphAutoEnabled
      ? getCraftingRunePriceEx(SERLE_TRIUMPH_SPEC.runeName, SERLE_TRIUMPH_SPEC.fallbackPriceEx, input.prices)
      : 0);

  // Rebind input to the activated pool view & effective Serle's flag so every solver path and
  // recursive comparison (openingComparison, fracturingComparison) uses exact Base + active influence weights
  // without double-counting runeSetupCostEx.
  input = {
    ...input,
    pool: runeSetup.effectivePool,
    serleTriumph: effectiveSerleTriumph,
    activeInfluences: runeSetup.activeInfluences,
    skipRuneSetupCost: true,
  };

  const maxCraftedMods = input.astridCreativityEnabled ? 2 : 1;
  if (fracP > maxP || fracS > maxS) return null;
  const availP = maxP - fracP;
  const availS = maxS - fracS;

  // Map original targets down to unsatisfied targets (pre-satisfied fractured targets cost 0 and never enter state mask).
  const activeOrigIndices: number[] = [];
  const activeTargets: string[] = [];
  for (let i = 0; i < input.targets.length; i++) {
    if (!fracInfo.satisfiedTargetIndices.has(i)) {
      activeOrigIndices.push(i);
      activeTargets.push(input.targets[i]!);
    }
  }

  const n = activeTargets.length;
  if (n < 1 || n > 6) return null;

  const solveStartMs = Date.now();
  const CORE_STATE_CAP = 900;
  const EXTRA_DIM_STATE_CAP = n <= 4 ? 1000 : 500;
  const SOLVE_TIME_BUDGET_MS = 1500;
  let budgetGuardHit = false;
  const isOverTimeBudget = () => Date.now() - solveStartMs > SOLVE_TIME_BUDGET_MS;

  const origToActiveIdx = new Map<number, number>();
  activeOrigIndices.forEach((origIdx, activeIdx) => origToActiveIdx.set(origIdx, activeIdx));

  const { resolved: prices, catalystPrices: mergedCatPrices, essencePrices: mergedEssPrices } = mergeCraftPrices(input.prices);
  const catalystPrices = input.catalystPrices ? { ...mergedCatPrices, ...input.catalystPrices } : mergedCatPrices;
  const essencePrices = input.essencePrices ? { ...mergedEssPrices, ...input.essencePrices } : mergedEssPrices;
  const budgetOnly = input.budgetOnly === true;
  const resP = Math.max(0, Math.floor(input.reserveOpenPrefixes ?? 0));
  const resS = Math.max(0, Math.floor(input.reserveOpenSuffixes ?? 0));
  const isFracturedStart = fracP + fracS > 0;
  const restartCostEx = isFracturedStart ? prices.baseEx : prices.baseEx + prices.alchemyEx;
  const threeToOneOpts: Restart3To1Options | undefined =
    input.restart3To1 ?? (isFracturedStart ? { enabled: false } : { enabled: true });
  const restart3To1Summary = describeRestart3To1Recovery(prices.baseEx, threeToOneOpts);
  const baseWith3To1RestartEx = isFracturedStart
    ? restart3To1Summary.effectiveBaseCostEx
    : restart3To1Summary.effectiveBaseCostEx + prices.alchemyEx;
  const partialHitResaleEx = Math.max(0, Number.isFinite(input.partialHitResaleEx) ? input.partialHitResaleEx! : 0);
  const netRestartCostEx = effectiveBailoutCostEx(baseWith3To1RestartEx, partialHitResaleEx);
  const restartRecovery: SspRestartRecoverySummary = {
    threeToOneEnabled: restart3To1Summary.enabled,
    effectiveRestartBaseEx: restart3To1Summary.effectiveBaseCostEx,
    rawRestartBaseEx: prices.baseEx,
    partialHitResaleEx,
    netRestartCostEx,
    note:
      partialHitResaleEx > 0
        ? `${restart3To1Summary.note} Bailout partial-hit resale: -${partialHitResaleEx.toFixed(2)} ex (net restart cost ${netRestartCostEx.toFixed(2)} ex).`
        : restart3To1Summary.note,
  };

  const tolerance = input.tolerance ?? 1e-3;
  const maxIterations = input.maxIterations ?? 200;
  const alloyPriceInput: AlloyPriceInput = {
    ...(input.prices && typeof input.prices === "object" ? input.prices : {}),
    alloyEx: prices.alloyEx,
    ...(prices.alloyPrices ? { alloyPrices: prices.alloyPrices } : {}),
  };
  const fluxPriceInput: FluxPriceInput = {
    ...(input.prices && typeof input.prices === "object" ? input.prices : {}),
    ...(prices.fluxPrices ? { fluxPrices: prices.fluxPrices } : {}),
  };

  const essenceAllowedIndices = new Set<number>();
  const alloyAllowedIndices = new Set<number>();
  const includeEssences = input.includeEssences !== false;
  if (includeEssences) {
    if (input.essenceTargetIndices) {
      for (const origIdx of input.essenceTargetIndices) {
        const activeIdx = origToActiveIdx.get(origIdx);
        if (activeIdx !== undefined) {
          essenceAllowedIndices.add(activeIdx);
          alloyAllowedIndices.add(activeIdx);
        }
      }
    } else {
      for (let k = 0; k < n; k++) {
        essenceAllowedIndices.add(k);
        alloyAllowedIndices.add(k);
      }
    }
  }

  const magicEssenceByTarget: Array<MatchedEssenceResult | null> = new Array(n).fill(null);
  const magicEssenceHitProb: number[] = new Array(n).fill(1);
  const rareEssenceByTarget: Array<MatchedEssenceResult | null> = new Array(n).fill(null);
  const rareEssenceHitProb: number[] = new Array(n).fill(1);
  const rareAlloyByTarget: Array<AlloyMatchDetail | null> = new Array(n).fill(null);
  const essenceEligible = new Set<number>();
  const alloyEligible = new Set<number>();
  if (includeEssences && (essenceAllowedIndices.size > 0 || alloyAllowedIndices.size > 0)) {
    for (let k = 0; k < n; k++) {
      const targetStr = activeTargets[k]!;
      if (essenceAllowedIndices.has(k)) {
        const magicRes = !isFracturedStart
          ? findMatchingEssences({
              itemClass: input.pool.itemClass,
              target: targetStr,
              pool: input.pool,
              mechanisms: ["magic_to_rare"],
            })
          : { exactMatches: [] as MatchedEssenceResult[] };
        const rareRes = findMatchingEssences({
          itemClass: input.pool.itemClass,
          target: targetStr,
          pool: input.pool,
          mechanisms: ["rare_replace", "rare_replace_fractured"],
        });
        let magicChoice: MatchedEssenceResult | null = magicRes.exactMatches[0] ?? null;
        if (magicChoice && magicChoice.essence.family === "Infinite") {
          const inf = resolveInfiniteEssenceHitProb(input.pool, targetStr, magicChoice.essence.name);
          if (inf.hitProb <= 0) magicChoice = null;
          else magicEssenceHitProb[k] = inf.hitProb;
        }
        let rareChoice: MatchedEssenceResult | null = rareRes.exactMatches[0] ?? null;
        if (rareChoice && rareChoice.essence.family === "Infinite") {
          const inf = resolveInfiniteEssenceHitProb(input.pool, targetStr, rareChoice.essence.name);
          if (inf.hitProb <= 0) rareChoice = null;
          else rareEssenceHitProb[k] = inf.hitProb;
        }
        magicEssenceByTarget[k] = magicChoice;
        rareEssenceByTarget[k] = rareChoice;
        if (magicEssenceByTarget[k] || rareEssenceByTarget[k]) {
          essenceEligible.add(k);
        }
      }
      if (alloyAllowedIndices.has(k)) {
        const alloyMatches = evaluateAlloysForTarget(input.pool.itemClass, targetStr, {
          astridCreativity: input.astridCreativityEnabled,
          maxCraftedMods,
          prices: alloyPriceInput,
        });
        if (alloyMatches.length > 0) {
          rareAlloyByTarget[k] = alloyMatches[0]!;
          alloyEligible.add(k);
        }
      }
    }
  }

  const includeForgemarks = input.includeForgemarks === true || input.forgemarkConfig?.enabled === true;
  const allowSanguarUpgrading = input.includeForgemarks !== false && input.ilvl <= 35;
  const rawPreserveProb = input.forgemarkConfig?.preserveLockedProb ?? 1.0;
  const preserveLockedProb = Math.max(0, Math.min(1, Number.isFinite(rawPreserveProb) ? rawPreserveProb : 1.0));
  const minTargetsBeforeLock = Math.max(1, Math.floor(input.forgemarkConfig?.minTargetsBeforeLock ?? 2));
  const matchingForgemarks = includeForgemarks
    ? findMatchingForgemarks(input.pool.itemClass, input.ilvl).filter((fm) => fm.reforgesRare && fm.fracturesReplacedMods)
    : [];
  const chosenForgemark = matchingForgemarks[0] ?? null;
  const sanguarForgemark: ForgemarkSpec | null = allowSanguarUpgrading
    ? findMatchingForgemarks(input.pool.itemClass, input.ilvl).find((fm) => fm.tier === "upgrading") ?? null
    : null;
  const matchingBloodvials =
    includeForgemarks && input.ilvl >= 65 ? findMatchingBloodvials(input.pool.itemClass, input.ilvl) : [];
  const chosenBloodvial = matchingBloodvials[0] ?? null;

  const includeDesecrate = input.includeDesecrate !== false;
  const includeFlux = input.includeFlux !== false;
  const includeVoidFlux = input.includeVoidFlux === true;
  const includeFracturingOrb = input.includeFracturingOrb !== false;

  // Resolve each target to a distinct mod group and side, and record matched tier IDs for O(1) pool indexing.
  const targetGroups: string[] = [];
  const targetExclusiveFamilies: Array<string | null> = [];
  const targetSides: AffixSide[] = [];
  const matchedTierIdsByTarget: Array<Set<string>> = [];
  const desecratedMatchedTierIdsByTarget: Array<Set<string>> = [];
  const isDesecratedOnlyTarget: boolean[] = new Array(n).fill(false);
  const usedGroups = new Set<string>(fracInfo.blockedGroups.map((g) => g.toLowerCase()));
  const usedFamilies = new Set<string>(fracInfo.blockedFamilies.map((f) => f.toLowerCase()));

  for (let k = 0; k < n; k++) {
    const res = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target: activeTargets[k]!,
      lever: "exalt",
      existingGroups: fracInfo.blockedGroups,
      openPrefixes: maxP,
      openSuffixes: maxS,
      skipWarnings: true,
    });
    const desProbe = includeDesecrate
      ? computeCraftOdds({
          pool: input.pool,
          ilvl: input.ilvl,
          target: activeTargets[k]!,
          lever: "preserved_bone",
          existingGroups: fracInfo.blockedGroups,
          openPrefixes: maxP,
          openSuffixes: maxS,
          skipWarnings: true,
        })
      : null;
    const desMatchedIds = new Set(desProbe && desProbe.hitProbability > 0 ? desProbe.matchedTiers.map((t) => t.id) : []);

    if (res.hitProbability > 0 && res.matchedTiers.length > 0) {
      const chosenTier = res.matchedTiers.find((t) => {
        if (usedGroups.has(t.group.toLowerCase())) return false;
        const full = input.pool.tiers.find((pt) => pt.id === t.id);
        const fam = full?.families?.find((f) => EXCLUSIVE_MOD_FAMILIES.has(f.toLowerCase()));
        return !fam || !usedFamilies.has(fam.toLowerCase());
      });
      if (!chosenTier) return null; // Duplicate/overlapping mod group or exclusive family cannot coexist on one item
      usedGroups.add(chosenTier.group.toLowerCase());
      const fullChosen = input.pool.tiers.find((pt) => pt.id === chosenTier.id);
      const exclFam = fullChosen?.families?.find((f) => EXCLUSIVE_MOD_FAMILIES.has(f.toLowerCase()))?.toLowerCase() ?? null;
      if (exclFam) usedFamilies.add(exclFam);
      targetGroups.push(chosenTier.group);
      targetExclusiveFamilies.push(exclFam);
      targetSides.push(chosenTier.side);
      matchedTierIdsByTarget.push(new Set(res.matchedTiers.map((t) => t.id)));

      // Guard explicit-tier Base queries (e.g. "T1 attack speed") against matching unrelated single-tier Desecrated mods (which carry tier: 1 by convention).
      const { maxTier: reqMaxTier } = stripTierQualifier(activeTargets[k]!);
      const filteredDesIds = new Set<string>();
      for (const dtId of desMatchedIds) {
        const fullDes = input.pool.tiers.find((pt) => pt.id === dtId);
        if (!fullDes || fullDes.influence !== "Desecrated") continue;
        if (reqMaxTier != null && fullDes.group.toLowerCase() !== chosenTier.group.toLowerCase()) continue;
        filteredDesIds.add(dtId);
      }
      desecratedMatchedTierIdsByTarget.push(filteredDesIds);
    } else if (desProbe && desProbe.hitProbability > 0 && desProbe.matchedTiers.length > 0) {
      const chosenDesTier = desProbe.matchedTiers.find((t) => !usedGroups.has(t.group.toLowerCase()));
      if (!chosenDesTier) return null;
      usedGroups.add(chosenDesTier.group.toLowerCase());
      targetGroups.push(chosenDesTier.group);
      targetExclusiveFamilies.push(null);
      targetSides.push(chosenDesTier.side);
      matchedTierIdsByTarget.push(new Set());
      desecratedMatchedTierIdsByTarget.push(desMatchedIds);
      isDesecratedOnlyTarget[k] = true;
    } else {
      const essFallback = magicEssenceByTarget[k] ?? rareEssenceByTarget[k];
      const alloyFallback = rareAlloyByTarget[k];
      if (essFallback) {
        const essGroup = `essence:${essFallback.essence.family.toLowerCase()}`;
        if (usedGroups.has(essGroup)) return null;
        usedGroups.add(essGroup);
        targetGroups.push(essGroup);
        targetExclusiveFamilies.push(null);
        targetSides.push(essFallback.rule.side === "both" ? "prefix" : essFallback.rule.side);
        matchedTierIdsByTarget.push(new Set());
        desecratedMatchedTierIdsByTarget.push(desMatchedIds);
      } else if (alloyFallback) {
        const alloyGroup = `alloy:${alloyFallback.alloy.id}`;
        if (usedGroups.has(alloyGroup)) return null;
        usedGroups.add(alloyGroup);
        targetGroups.push(alloyGroup);
        targetExclusiveFamilies.push(null);
        const resolvedAlloySide: AffixSide =
          alloyFallback.side === "unknown" ? (alloyFallback.alloy.verifiedSide ?? "suffix") : alloyFallback.side;
        targetSides.push(resolvedAlloySide);
        matchedTierIdsByTarget.push(new Set());
        desecratedMatchedTierIdsByTarget.push(desMatchedIds);
      } else if (includeForgemarks && chosenBloodvial && input.ilvl >= 65) {
        const bvRes = computeCraftOdds({
          pool: input.pool,
          ilvl: input.ilvl,
          target: activeTargets[k]!,
          lever: chosenBloodvial.name,
          existingGroups: fracInfo.blockedGroups,
          openPrefixes: 0,
          openSuffixes: maxS,
          skipWarnings: true,
        });
        const bvTier =
          bvRes.hitProbability > 0
            ? bvRes.matchedTiers.find((t) => !usedGroups.has(t.group.toLowerCase()))
            : undefined;
        if (bvTier) {
          usedGroups.add(bvTier.group.toLowerCase());
          targetGroups.push(bvTier.group);
          targetExclusiveFamilies.push(null);
          targetSides.push(bvTier.side);
          matchedTierIdsByTarget.push(new Set(bvRes.matchedTiers.map((t) => t.id)));
          desecratedMatchedTierIdsByTarget.push(desMatchedIds);
        } else {
          const matchedBf = matchBloodforgedKnownMod(activeTargets[k]!);
          if (!matchedBf) return null;
          const bfGroup = `bloodforged:${matchedBf.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`;
          if (usedGroups.has(bfGroup)) return null;
          usedGroups.add(bfGroup);
          targetGroups.push(bfGroup);
          targetExclusiveFamilies.push(null);
          targetSides.push("suffix");
          matchedTierIdsByTarget.push(new Set());
          desecratedMatchedTierIdsByTarget.push(desMatchedIds);
        }
      } else {
        return null;
      }
    }
  }

  const totalTargetP = targetSides.filter((s) => s === "prefix").length;
  const totalTargetS = targetSides.filter((s) => s === "suffix").length;
  if (totalTargetP + resP > availP || totalTargetS + resS > availS) return null;

  const goalMask = (1 << n) - 1;
  const hasAnyEssence = essenceEligible.size > 0 || alloyEligible.size > 0;
  const isCraftedOnlyTarget = activeTargets.map(
    (_, k) =>
      matchedTierIdsByTarget[k]!.size === 0 &&
      desecratedMatchedTierIdsByTarget[k]!.size === 0 &&
      (magicEssenceByTarget[k] != null || rareEssenceByTarget[k] != null || rareAlloyByTarget[k] != null),
  );
  const craftedEligible = new Set<number>([...essenceEligible, ...alloyEligible]);

  // Precompute Flux swappable sibling resistance matches per target (`flux.ts`).
  const existingFracLines = fracInfo.resolved.map((f) => f.line);
  const fluxSwapInfoByTargetAndTier = Array.from(
    { length: n },
    () => new Map<string, { costEx: number; provisional: boolean; fluxName: string; isHybridChaos: boolean }>(),
  );
  if (includeFlux) {
    for (let k = 0; k < n; k++) {
      if (isCraftedOnlyTarget[k]) continue;
      const targetStr = activeTargets[k]!;
      const targetHybrid = detectHybridChaosResistance(targetStr);
      const targetElem = detectResistanceElement(targetStr);
      if (targetHybrid) {
        const targetElemForHybrid = targetHybrid.elemental;
        const existingElems = new Set<string>();
        for (const line of existingFracLines) {
          const lh = detectHybridChaosResistance(line);
          if (lh) {
            existingElems.add(lh.elemental);
            existingElems.add("chaos");
          } else {
            const le = detectResistanceElement(line);
            if (le) existingElems.add(le);
          }
        }
        const otherTargetElems = new Set<string>();
        for (let j = 0; j < n; j++) {
          if (j === k) continue;
          const oh = detectHybridChaosResistance(activeTargets[j]!);
          if (oh) otherTargetElems.add(oh.elemental);
          else {
            const oe = detectResistanceElement(activeTargets[j]!);
            if (oe) otherTargetElems.add(oe);
          }
        }
        if (!existingElems.has(targetElemForHybrid)) {
          const targetFlux = getFluxForTargetElement(targetElemForHybrid);
          const siblingProbeElem = targetElemForHybrid === "fire" ? "cold" : "fire";
          const swapCost = getFluxSwapCostEx(siblingProbeElem, targetElemForHybrid, fluxPriceInput);
          for (const tier of input.pool.tiers) {
            if (tier.influence !== "Desecrated" || tier.ilvl > input.ilvl || tier.weight <= 0) continue;
            if (usedGroups.has(tier.group.toLowerCase())) continue;
            if (tier.families?.some((f) => usedFamilies.has(f.toLowerCase()))) continue;
            if (desecratedMatchedTierIdsByTarget[k]!.has(tier.id)) continue;
            const tierHybrid = detectHybridChaosResistance(tier.text);
            if (!tierHybrid || tierHybrid.elemental === targetElemForHybrid) continue;
            if (existingElems.has(tierHybrid.elemental) || otherTargetElems.has(tierHybrid.elemental)) continue;
            fluxSwapInfoByTargetAndTier[k]!.set(tier.id, {
              costEx: swapCost,
              provisional: targetFlux.id === "void-flux" || targetFlux.id === "perfect-flux",
              fluxName: targetFlux.name,
              isHybridChaos: true,
            });
          }
        }
        continue;
      }
      if (!targetElem) continue;
      const fluxRes = expandFluxSwappableMatches(input.pool, targetStr, {
        includeVoidFlux,
        otherTargets: activeTargets.filter((_, j) => j !== k),
        existingMods: existingFracLines,
        prices: fluxPriceInput,
        tierFilter: (t) =>
          (!t.influence || t.influence === "Base" || t.influence === "Desecrated") &&
          t.ilvl <= input.ilvl &&
          t.weight > 0,
      });
      for (const sw of fluxRes.swappableMatches) {
        for (const tier of sw.tiers) {
          if (usedGroups.has(tier.group.toLowerCase())) continue;
          if (tier.families?.some((f) => usedFamilies.has(f.toLowerCase()))) continue;
          if (matchedTierIdsByTarget[k]!.has(tier.id) || desecratedMatchedTierIdsByTarget[k]!.has(tier.id)) continue;
          const tierHybrid = detectHybridChaosResistance(tier.text);
          // Non-hybrid elemental targets must not cannibalize hybrid Chaos Desecrated mods.
          if (tierHybrid) continue;
          if (!fluxSwapInfoByTargetAndTier[k]!.has(tier.id)) {
            fluxSwapInfoByTargetAndTier[k]!.set(tier.id, {
              costEx: sw.swapCostEx,
              provisional: sw.provisional,
              fluxName: sw.flux.name,
              isHybridChaos: false,
            });
          }
        }
      }
    }
  }

  // Precompute Sanguar Upgrading Forgemark +1 tier candidates for <= ilvl 35 crafts.
  const sanguarTierIdsByTarget: Array<Set<string>> = Array.from({ length: n }, () => new Set<string>());
  if (sanguarForgemark && input.ilvl <= 35) {
    for (let k = 0; k < n; k++) {
      if (matchedTierIdsByTarget[k]!.size === 0) continue;
      let targetMaxTierNum = 0;
      const matchedGroups = new Set<string>();
      for (const t of input.pool.tiers) {
        if (matchedTierIdsByTarget[k]!.has(t.id)) {
          matchedGroups.add(t.group.toLowerCase());
          if (t.tier > targetMaxTierNum) targetMaxTierNum = t.tier;
        }
      }
      if (targetMaxTierNum <= 0) continue;
      const upgradeSourceTier = targetMaxTierNum + 1;
      for (const t of input.pool.tiers) {
        if (
          (!t.influence || t.influence === "Base") &&
          t.ilvl <= input.ilvl &&
          t.weight > 0 &&
          t.side === targetSides[k] &&
          matchedGroups.has(t.group.toLowerCase()) &&
          t.tier === upgradeSourceTier &&
          !matchedTierIdsByTarget[k]!.has(t.id)
        ) {
          sanguarTierIdsByTarget[k]!.add(t.id);
        }
      }
    }
  }
  const hasAnySanguarCandidate = sanguarForgemark != null && sanguarTierIdsByTarget.some((s) => s.size > 0);
  const enableReforgeStateBase = includeForgemarks || hasAnySanguarCandidate;

  const isTerminalGoal = (hm: number, jp: number, js: number): boolean => {
    if (hm !== goalMask) return false;
    if (resP === 0 && resS === 0) return true;
    return availP - totalTargetP - jp >= resP && availS - totalTargetS - js >= resS;
  };

  const hitCountsForMask = (mask: number): { hitP: number; hitS: number } => {
    let hitP = 0;
    let hitS = 0;
    for (let k = 0; k < n; k++) {
      if ((mask & (1 << k)) !== 0) {
        if (targetSides[k] === "prefix") hitP++;
        else hitS++;
      }
    }
    return { hitP, hitS };
  };

  // Precompute best PoE2 Breach Catalyst per target on jewelry (only when mod pool tiers carry tags)
  const isJewelry = /ring|amulet|belt/i.test(input.pool.itemClass);
  const catalystQuality = isJewelry
    ? resolveCatalystQualityForPlan({
        pool: input.pool,
        baseName: input.baseName,
        quality: input.quality,
        fracturedLines: fracInfo.resolved.map((f) => f.line),
      })
    : 20;
  const targetCatalysts: Array<CatalystSpec[]> = Array.from({ length: n }, () => []);
  if (isJewelry && catalystQuality > 0) {
    for (let k = 0; k < n; k++) {
      const sideOmen = targetSides[k] === "prefix" ? "sinistral_exaltation" : "dextral_exaltation";
      const bestCat = findBestCatalystForTarget({
        pool: input.pool,
        ilvl: input.ilvl,
        target: activeTargets[k]!,
        lever: "exalt_perfect",
        sideOmen,
        quality: catalystQuality,
        existingGroups: fracInfo.blockedGroups,
        openPrefixes: availP,
        openSuffixes: availS,
        skipWarnings: true,
      });
      if (bestCat) {
        targetCatalysts[k]!.push(bestCat.catalyst);
        // Also check if a significantly cheaper real catalyst matches any tag of target k (e.g., Xoph vs Reaver)
        const bestUnit = getCatalystUnitPriceEx(bestCat.catalyst.id, catalystPrices);
        const targetTagSet = new Set<string>();
        for (const t of input.pool.tiers) {
          if (matchedTierIdsByTarget[k]!.has(t.id) && t.tags?.length) {
            for (const tg of t.tags) targetTagSet.add(tg.toLowerCase());
          }
        }
        let cheapestSpec: CatalystSpec | null = null;
        let cheapestUnit = bestUnit * 0.75;
        for (const spec of CATALYST_SPECS) {
          if (!spec.isRealCatalyst || spec.id === bestCat.catalyst.id) continue;
          if (!spec.tags.some((tg) => targetTagSet.has(tg))) continue;
          const u = getCatalystUnitPriceEx(spec.id, catalystPrices);
          if (u < cheapestUnit) {
            cheapestUnit = u;
            cheapestSpec = spec;
          }
        }
        if (cheapestSpec) {
          targetCatalysts[k]!.push(cheapestSpec);
        }
      }
    }
  }

  // Pre-index pool.tiers once for fast single-pass draw computation (zero regexes / computeCraftOdds in hot loop).
  const catIndexById = new Map<string, number>();
  const catTagSets: Array<Set<string>> = [];
  for (const specs of targetCatalysts) {
    for (const spec of specs) {
      if (spec.isRealCatalyst && !catIndexById.has(spec.id)) {
        catIndexById.set(spec.id, catTagSets.length);
        catTagSets.push(new Set(spec.tags.map((t) => t.toLowerCase())));
      }
    }
  }
  const targetGroupToBit = new Map<string, number>();
  const targetExclusiveFamilyToBit = new Map<string, number>();
  for (let k = 0; k < n; k++) {
    targetGroupToBit.set(targetGroups[k]!.toLowerCase(), 1 << k);
    const fam = targetExclusiveFamilies[k];
    if (fam) {
      targetExclusiveFamilyToBit.set(fam, (targetExclusiveFamilyToBit.get(fam) ?? 0) | (1 << k));
    }
  }
  const fracturedBlockedSet = new Set(fracInfo.blockedGroups.map((g) => g.toLowerCase()));
  const fracturedBlockedFamilies = new Set(fracInfo.blockedFamilies.map((f) => f.toLowerCase()));

  type LichKey = AbyssalLineage;
  const resolveLichTag = resolveTierAbyssalLineage;

  interface FluxTierTargetEntry {
    targetIdx: number;
    costEx: number;
    provisional: boolean;
    fluxName: string;
  }

  interface IndexedTier {
    side: 0 | 1; // 0 = prefix, 1 = suffix
    ilvl: number;
    weight: number;
    weightKnown?: boolean;
    groupKey: string;
    sideGroupIdx: number;
    groupMask: number;
    hitMask: number;
    catMask: number;
    influenceKind: 0 | 1 | 2; // 0 = Base, 1 = Bloodforged, 2 = Desecrated
    lich?: LichKey;
    fluxTargets?: FluxTierTargetEntry[];
    sanguarTargets?: number[];
  }
  const indexedTiers: IndexedTier[] = [];
  let hasBloodforgedPoolTiers = false;
  let hasDesecratedPoolTiers = false;
  const baseSideGroupWeights: [Map<string, number>, Map<string, number>] = [new Map(), new Map()];
  const baseSideTotalWeights: [number, number] = [0, 0];
  const sideGroupIdMap: [Map<string, number>, Map<string, number>] = [new Map(), new Map()];
  const sideGroupCount: [number, number] = [0, 0];

  for (const t of input.pool.tiers) {
    if (t.weight <= 0 || t.ilvl > input.ilvl) continue;
    const infLc = t.influence?.toLowerCase() ?? "";
    const isBloodforgedTier = infLc === "bloodforged";
    const isDesecratedTier = infLc === "desecrated";
    if (infLc && infLc !== "base" && !isBloodforgedTier && !isDesecratedTier) continue;
    if (isBloodforgedTier) hasBloodforgedPoolTiers = true;
    if (isDesecratedTier) hasDesecratedPoolTiers = true;
    if (fracturedBlockedSet.has(t.group.toLowerCase())) continue;
    if (fracturedBlockedFamilies.size > 0 && t.families?.some((f) => fracturedBlockedFamilies.has(f.toLowerCase()))) continue;
    let groupMask = targetGroupToBit.get(t.group.toLowerCase()) ?? 0;
    if (t.families?.length && targetExclusiveFamilyToBit.size > 0) {
      for (const fam of t.families) {
        const fBit = targetExclusiveFamilyToBit.get(fam.toLowerCase());
        if (fBit) groupMask |= fBit;
      }
    }
    let tierHitMask = 0;
    const tierFluxTargets: FluxTierTargetEntry[] = [];
    const tierSanguarTargets: number[] = [];
    for (let k = 0; k < n; k++) {
      if (isDesecratedTier ? desecratedMatchedTierIdsByTarget[k]!.has(t.id) : matchedTierIdsByTarget[k]!.has(t.id)) {
        tierHitMask |= 1 << k;
      } else {
        const fl = fluxSwapInfoByTargetAndTier[k]!.get(t.id);
        if (fl) {
          tierFluxTargets.push({ targetIdx: k, costEx: fl.costEx, provisional: fl.provisional, fluxName: fl.fluxName });
        }
        if (!isDesecratedTier && sanguarTierIdsByTarget[k]!.has(t.id)) {
          tierSanguarTargets.push(k);
        }
      }
    }
    let catMask = 0;
    if (catTagSets.length > 0 && t.tags?.length) {
      for (let c = 0; c < catTagSets.length; c++) {
        const tagSet = catTagSets[c]!;
        for (const tag of t.tags) {
          if (tagSet.has(tag.toLowerCase())) {
            catMask |= 1 << c;
            break;
          }
        }
      }
    }
    const sideNum: 0 | 1 = t.side === "prefix" ? 0 : 1;
    const groupKey = t.group.toLowerCase();
    let sideGroupIdx = sideGroupIdMap[sideNum]!.get(groupKey);
    if (sideGroupIdx === undefined) {
      sideGroupIdx = sideGroupCount[sideNum];
      sideGroupCount[sideNum] = sideGroupIdx + 1;
      sideGroupIdMap[sideNum]!.set(groupKey, sideGroupIdx);
    }
    if (!isBloodforgedTier && !isDesecratedTier) {
      baseSideTotalWeights[sideNum] += t.weight;
      if (groupMask === 0 && tierFluxTargets.length === 0 && tierSanguarTargets.length === 0) {
        baseSideGroupWeights[sideNum]!.set(groupKey, (baseSideGroupWeights[sideNum]!.get(groupKey) ?? 0) + t.weight);
      }
    }
    indexedTiers.push({
      side: sideNum,
      ilvl: t.ilvl,
      weight: t.weight,
      weightKnown: t.weightKnown,
      groupKey,
      sideGroupIdx,
      groupMask,
      hitMask: tierHitMask,
      catMask,
      influenceKind: isBloodforgedTier ? 1 : isDesecratedTier ? 2 : 0,
      ...(isDesecratedTier ? { lich: resolveLichTag(t) } : {}),
      ...(tierFluxTargets.length > 0 ? { fluxTargets: tierFluxTargets } : {}),
      ...(tierSanguarTargets.length > 0 ? { sanguarTargets: tierSanguarTargets } : {}),
    });
  }

  // Identify the single highest-weight non-target mod group for lightweight `blockedHighWeight` tracking.
  let topJunkGroup: { groupKey: string; side: 0 | 1; weight: number; share: number } | null = null;
  for (const sideIdx of [0, 1] as const) {
    const tot = baseSideTotalWeights[sideIdx];
    if (tot <= 0) continue;
    for (const [gk, w] of baseSideGroupWeights[sideIdx]!.entries()) {
      const share = w / tot;
      if (share >= 0.05 && (!topJunkGroup || share > topJunkGroup.share)) {
        topJunkGroup = { groupKey: gk, side: sideIdx, weight: w, share };
      }
    }
  }
  const canUseDesecrate = includeDesecrate && hasDesecratedPoolTiers;
  const canUseFracture = includeFracturingOrb && !isFracturedStart && !budgetOnly && maxP + maxS >= 4;
  const canUseBhw = topJunkGroup != null && (topJunkGroup.side === 0 ? availP - resP >= 1 : availS - resS >= 1);

  // Determine exact enabled state dimensions within CORE_STATE_CAP / EXTRA_DIM_STATE_CAP.
  const maxEnumHitMask = resP > 0 || resS > 0 ? goalMask : goalMask - 1;
  const countStatesForConfig = (
    useEss: boolean,
    useRef: boolean,
    useDes: boolean,
    useFrac: boolean,
    useBhw: boolean,
    limit: number,
  ): number => {
    let count = 0;
    for (let hitMask = 0; hitMask <= maxEnumHitMask; hitMask++) {
      const { hitP, hitS } = hitCountsForMask(hitMask);
      if (hitP > availP || hitS > availS) continue;
      for (let junkP = 0; junkP <= availP - hitP; junkP++) {
        for (let junkS = 0; junkS <= availS - hitS; junkS++) {
          if (isTerminalGoal(hitMask, junkP, junkS)) continue;
          const isEmptyState = hitMask === 0 && junkP === 0 && junkS === 0;
          const maxEss = useEss && !isEmptyState ? maxCraftedMods : 0;
          const maxRef = useRef && !isEmptyState ? 1 : 0;
          const totalModsHere = hitP + hitS + junkP + junkS;
          const maxDes = useDes && !isEmptyState && totalModsHere >= 1 ? 1 : 0;
          const maxFrac = useFrac && !isEmptyState && hitP + hitS >= 1 ? 1 : 0;
          const sideJunkCount = topJunkGroup ? (topJunkGroup.side === 0 ? junkP : junkS) : 0;
          const maxBhw = useBhw && !isEmptyState && sideJunkCount >= 1 ? 1 : 0;
          count += (maxEss + 1) * (maxRef + 1) * (maxDes + 1) * (maxFrac + 1) * (maxBhw + 1);
          if (count > limit) return count;
        }
      }
    }
    return count;
  };

  let enableEssDim = hasAnyEssence;
  let enableRefDim = enableReforgeStateBase;
  if (countStatesForConfig(enableEssDim, enableRefDim, false, false, false, CORE_STATE_CAP) > CORE_STATE_CAP) {
    budgetGuardHit = true;
    enableRefDim = false;
  }
  if (countStatesForConfig(enableEssDim, enableRefDim, false, false, false, CORE_STATE_CAP) > CORE_STATE_CAP) {
    budgetGuardHit = true;
    enableEssDim = false;
  }
  const coreCount = countStatesForConfig(enableEssDim, enableRefDim, false, false, false, CORE_STATE_CAP);
  if (coreCount === 0 || coreCount > CORE_STATE_CAP) return null;

  let enableDesDim = false;
  let enableFracDim = false;
  let enableBhwDim = false;
  if (canUseDesecrate && countStatesForConfig(enableEssDim, enableRefDim, true, false, false, CORE_STATE_CAP) <= CORE_STATE_CAP) {
    enableDesDim = true;
  }
  if (canUseFracture && countStatesForConfig(enableEssDim, enableRefDim, enableDesDim, true, false, EXTRA_DIM_STATE_CAP) <= EXTRA_DIM_STATE_CAP) {
    enableFracDim = true;
  }
  if (canUseBhw && countStatesForConfig(enableEssDim, enableRefDim, enableDesDim, enableFracDim, true, EXTRA_DIM_STATE_CAP) <= EXTRA_DIM_STATE_CAP) {
    enableBhwDim = true;
  }

  const normalizeStateDims = (
    hitMask: number,
    junkP: number,
    junkS: number,
    ue: 0 | 1 | 2,
    rf: 0 | 1,
    hd: 0 | 1,
    fl: 0 | 1,
    bhw: 0 | 1,
  ): { ue: 0 | 1 | 2; rf: 0 | 1; hd: 0 | 1; fl: 0 | 1; bhw: 0 | 1 } => {
    const isEmpty = hitMask === 0 && junkP === 0 && junkS === 0;
    const isGoal = isTerminalGoal(hitMask, junkP, junkS);
    if (isEmpty || isGoal) {
      return { ue: 0, rf: 0, hd: 0, fl: 0, bhw: 0 };
    }
    const { hitP, hitS } = hitCountsForMask(hitMask);
    const totalModsHere = hitP + hitS + junkP + junkS;
    const sideJunk = topJunkGroup ? (topJunkGroup.side === 0 ? junkP : junkS) : 0;
    return {
      ue: enableEssDim ? (Math.min(maxCraftedMods, ue) as 0 | 1 | 2) : 0,
      rf: enableRefDim && rf === 1 ? 1 : 0,
      hd: enableDesDim && hd === 1 && totalModsHere >= 1 ? 1 : 0,
      fl: enableFracDim && fl === 1 && hitP + hitS >= 1 ? 1 : 0,
      bhw: enableBhwDim && bhw === 1 && sideJunk >= 1 ? 1 : 0,
    };
  };

  // Enumerate all valid non-terminal states within remaining open slots (availP, availS).
  const states: SspState[] = [];
  const stateIndex = new Map<string, number>();
  for (let hitMask = 0; hitMask <= maxEnumHitMask; hitMask++) {
    const { hitP, hitS } = hitCountsForMask(hitMask);
    if (hitP > availP || hitS > availS) continue;
    for (let junkP = 0; junkP <= availP - hitP; junkP++) {
      for (let junkS = 0; junkS <= availS - hitS; junkS++) {
        if (isTerminalGoal(hitMask, junkP, junkS)) continue;
        const isEmptyState = hitMask === 0 && junkP === 0 && junkS === 0;
        const totalModsHere = hitP + hitS + junkP + junkS;
        const sideJunkCount = topJunkGroup ? (topJunkGroup.side === 0 ? junkP : junkS) : 0;
        const maxEss = enableEssDim && !isEmptyState ? maxCraftedMods : 0;
        const maxRef = enableRefDim && !isEmptyState ? 1 : 0;
        const maxDes = enableDesDim && !isEmptyState && totalModsHere >= 1 ? 1 : 0;
        const maxFrac = enableFracDim && !isEmptyState && hitP + hitS >= 1 ? 1 : 0;
        const maxBhw = enableBhwDim && !isEmptyState && sideJunkCount >= 1 ? 1 : 0;

        for (let ue = 0; ue <= maxEss; ue++) {
          for (let rf = 0; rf <= maxRef; rf++) {
            for (let hd = 0; hd <= maxDes; hd++) {
              for (let fl = 0; fl <= maxFrac; fl++) {
                for (let bhw = 0; bhw <= maxBhw; bhw++) {
                  const usedEss = ue as 0 | 1 | 2;
                  const reforged = rf as 0 | 1;
                  const hasDes = hd as 0 | 1;
                  const fracLocked = fl as 0 | 1;
                  const bhwFlag = bhw as 0 | 1;
                  const idx = states.length;
                  states.push({
                    hitMask,
                    junkP,
                    junkS,
                    ...(usedEss > 0 ? { usedEssence: usedEss } : {}),
                    ...(reforged === 1 ? { reforged: 1 } : {}),
                    ...(hasDes === 1 ? { hasDesecrated: 1 } : {}),
                    ...(fracLocked === 1 ? { fracturedLocked: 1 } : {}),
                    ...(bhwFlag === 1 ? { blockedHighWeight: 1 } : {}),
                  });
                  stateIndex.set(sspStateKey(hitMask, junkP, junkS, usedEss, reforged, hasDes, fracLocked, bhwFlag), idx);
                }
              }
            }
          }
        }
      }
    }
  }

  const M = states.length;
  if (M === 0) return null;

  // Precompute Whittling mod-ilvl order statistics over Base tiers so Whittling accurately
  // models the probability that a kept target has the lowest ilvl on the item instead of junk.
  const whittleLevelSet = new Set<number>();
  for (const t of indexedTiers) {
    if (t.influenceKind === 0) whittleLevelSet.add(t.ilvl);
  }
  for (let k = 0; k < n; k++) {
    const ess = magicEssenceByTarget[k] ?? rareEssenceByTarget[k];
    if (ess && ess.rule.modLevel > 0) whittleLevelSet.add(ess.rule.modLevel);
  }
  if (whittleLevelSet.size === 0) whittleLevelSet.add(1);
  const whittleLevels = [...whittleLevelSet].sort((a, b) => a - b);
  const whittleLevelIdx = new Map<number, number>();
  whittleLevels.forEach((lvl, idx) => whittleLevelIdx.set(lvl, idx));
  const D = whittleLevels.length;

  const pmfTarget: Float64Array[] = [];
  const geTarget: Float64Array[] = [];
  const sfTarget: Float64Array[] = [];
  for (let k = 0; k < n; k++) {
    const pmf = new Float64Array(D);
    let tot = 0;
    const bit = 1 << k;
    for (const t of indexedTiers) {
      if (t.influenceKind === 0 && (t.hitMask & bit) !== 0) {
        const dIdx = whittleLevelIdx.get(t.ilvl)!;
        pmf[dIdx] = pmf[dIdx]! + t.weight;
        tot += t.weight;
      }
    }
    if (tot <= 0) {
      const ess = magicEssenceByTarget[k] ?? rareEssenceByTarget[k];
      const essLvl = ess && ess.rule.modLevel > 0 ? ess.rule.modLevel : whittleLevels[0]!;
      const dIdx = whittleLevelIdx.get(essLvl) ?? 0;
      pmf[dIdx] = 1;
      tot = 1;
    }
    for (let d = 0; d < D; d++) pmf[d] = pmf[d]! / tot;
    const ge = new Float64Array(D);
    const sf = new Float64Array(D);
    let run = 0;
    for (let d = D - 1; d >= 0; d--) {
      sf[d] = run;
      run += pmf[d]!;
      ge[d] = Math.min(1, run);
    }
    pmfTarget.push(pmf);
    geTarget.push(ge);
    sfTarget.push(sf);
  }

  const pmfJunk = new Float64Array(D);
  let junkTot = 0;
  for (const t of indexedTiers) {
    if (t.influenceKind === 0 && t.hitMask === 0) {
      const dIdx = whittleLevelIdx.get(t.ilvl)!;
      pmfJunk[dIdx] = pmfJunk[dIdx]! + t.weight;
      junkTot += t.weight;
    }
  }
  if (junkTot <= 0) {
    for (const t of indexedTiers) {
      if (t.influenceKind === 0) {
        const dIdx = whittleLevelIdx.get(t.ilvl)!;
        pmfJunk[dIdx] = pmfJunk[dIdx]! + t.weight;
        junkTot += t.weight;
      }
    }
  }
  if (junkTot <= 0) {
    pmfJunk[0] = 1;
    junkTot = 1;
  }
  for (let d = 0; d < D; d++) pmfJunk[d] = pmfJunk[d]! / junkTot;
  const geJunk = new Float64Array(D);
  const sfJunk = new Float64Array(D);
  {
    let run = 0;
    for (let d = D - 1; d >= 0; d--) {
      sfJunk[d] = run;
      run += pmfJunk[d]!;
      geJunk[d] = Math.min(1, run);
    }
  }

  const whittleKeeperCache = new Map<string, { pHitJunk: number; keeperProbs: Array<{ bit: number; prob: number }> }>();
  const getWhittleHitDistribution = (hitBits: readonly number[], totalJunk: number) => {
    if (hitBits.length === 0 || totalJunk <= 0) {
      return { pHitJunk: 1, keeperProbs: [] as Array<{ bit: number; prob: number }> };
    }
    let mask = 0;
    for (const b of hitBits) mask |= 1 << b;
    const cKey = `${mask}:${totalJunk}`;
    const cached = whittleKeeperCache.get(cKey);
    if (cached) return cached;

    const keeperAcc = new Float64Array(n);
    let totalKeeperProb = 0;
    for (let d = 0; d < D; d++) {
      let prodGe = 1;
      let prodSf = 1;
      for (const b of hitBits) {
        prodGe *= geTarget[b]![d]!;
        prodSf *= sfTarget[b]![d]!;
      }
      const pMinKeepEq = Math.max(0, prodGe - prodSf);
      if (pMinKeepEq <= 1e-12) continue;

      const sfPow = Math.pow(sfJunk[d]!, totalJunk);
      const gePow = Math.pow(geJunk[d]!, totalJunk);
      const junkAbove = 0.5 * (sfPow + gePow);
      const pLevelKeeper = pMinKeepEq * junkAbove;
      if (pLevelKeeper <= 1e-12) continue;

      let sumW = 0;
      const wArr = new Float64Array(hitBits.length);
      for (let idx = 0; idx < hitBits.length; idx++) {
        const b = hitBits[idx]!;
        const pB = pmfTarget[b]![d]!;
        if (pB <= 0) continue;
        let otherGe = 1;
        for (let jdx = 0; jdx < hitBits.length; jdx++) {
          if (jdx !== idx) otherGe *= geTarget[hitBits[jdx]!]![d]!;
        }
        const wb = pB * otherGe;
        wArr[idx] = wb;
        sumW += wb;
      }
      if (sumW > 0) {
        for (let idx = 0; idx < hitBits.length; idx++) {
          const share = (wArr[idx]! / sumW) * pLevelKeeper;
          if (share > 0) {
            keeperAcc[hitBits[idx]!] = keeperAcc[hitBits[idx]!]! + share;
            totalKeeperProb += share;
          }
        }
      }
    }

    const clampedKeeper = Math.min(1, totalKeeperProb);
    const scale = totalKeeperProb > 1 ? 1 / totalKeeperProb : 1;
    const keeperProbs: Array<{ bit: number; prob: number }> = [];
    for (const b of hitBits) {
      const p = keeperAcc[b]! * scale;
      if (p > 1e-12) keeperProbs.push({ bit: b, prob: p });
    }
    const res = { pHitJunk: Math.max(0, 1 - clampedKeeper), keeperProbs };
    whittleKeeperCache.set(cKey, res);
    return res;
  };

  const leverMetaCache = new Map<string, { minModLevel: number; isBloodvial: boolean }>();
  const getLeverMeta = (rawLever: string) => {
    let meta = leverMetaCache.get(rawLever);
    if (!meta) {
      const resolved = resolveLeverMinLevel(rawLever);
      const isBloodvial = Boolean(findBloodvialByName(rawLever) || resolved.lever.includes("bloodvial"));
      meta = { minModLevel: resolved.minModLevel, isBloodvial };
      leverMetaCache.set(rawLever, meta);
    }
    return meta;
  };
  const catMult = 1 + CATALYST_QUALITY_MULTIPLIER_PER_PCT * catalystQuality;

  // Cache single-draw distributions using integer keys (avoiding 8-part template string allocation on hot path).
  type DrawResult = { outcomes: DrawOutcome[]; extraCostEx: number; usedFlux: boolean; provisionalFlux: boolean; usedSanguar: boolean; fluxNames: string[] };
  const drawCacheByInt = new Map<number, Map<number, DrawResult>>();
  const drawCacheFallback = new Map<string, DrawResult>();
  const leverIdMap = new Map<string, number>();
  const omenIdMap = new Map<string, number>();
  const catIdMap = new Map<string, number>();
  const internId = (m: Map<string, number>, key: string | null): number => {
    if (key === null) return 0;
    let id = m.get(key);
    if (id === undefined) {
      id = m.size + 1;
      m.set(key, id);
    }
    return id;
  };
  const lookupDrawCache = (
    hitMask: number,
    openP: number,
    openS: number,
    lever: string,
    omen: string | null,
    catalyst: string | null,
    bhwBlocked: boolean,
    allowSanguar: boolean,
    effJunkP: number,
    effJunkS: number,
  ): {
    hit: DrawResult | undefined;
    save: (res: DrawResult) => DrawResult;
  } => {
    const lId = internId(leverIdMap, lever);
    const oId = internId(omenIdMap, omen);
    const cId = internId(catIdMap, catalyst);
    if (
      hitMask < 1024 &&
      openP < 16 &&
      openS < 16 &&
      effJunkP < 8 &&
      effJunkS < 8 &&
      lId < 128 &&
      oId < 64 &&
      cId < 64
    ) {
      const stateBits =
        hitMask |
        (openP << 10) |
        (openS << 14) |
        (effJunkP << 18) |
        (effJunkS << 21) |
        ((bhwBlocked ? 1 : 0) << 24) |
        ((allowSanguar ? 1 : 0) << 25);
      const comboId = (lId << 12) | (oId << 6) | cId;
      let inner = drawCacheByInt.get(stateBits);
      const hit = inner?.get(comboId);
      return {
        hit,
        save: (res: DrawResult) => {
          if (!inner) {
            inner = new Map<number, DrawResult>();
            drawCacheByInt.set(stateBits, inner);
          }
          inner.set(comboId, res);
          return res;
        },
      };
    }
    const fallbackKey = `${hitMask}:${openP}:${openS}:${effJunkP}:${effJunkS}:${lId}:${oId}:${cId}:${bhwBlocked ? 1 : 0}:${allowSanguar ? 1 : 0}`;
    return {
      hit: drawCacheFallback.get(fallbackKey),
      save: (res: DrawResult) => {
        drawCacheFallback.set(fallbackKey, res);
        return res;
      },
    };
  };

  const getSingleDraw = (
    hitMask: number,
    openP: number,
    openS: number,
    lever: string,
    omen: string | null,
    catalyst: string | null = null,
    bhwBlocked = false,
    allowSanguar = false,
    effJunkP = 0,
    effJunkS = 0,
  ) => {
    const slot = lookupDrawCache(hitMask, openP, openS, lever, omen, catalyst, bhwBlocked, allowSanguar, effJunkP, effJunkS);
    if (slot.hit) return slot.hit;
    const drawCache = { set: (_k: unknown, v: DrawResult) => slot.save(v) };
    const cacheKey = 0;

    const emptyRes = { outcomes: [] as DrawOutcome[], extraCostEx: 0, usedFlux: false, provisionalFlux: false, usedSanguar: false, fluxNames: [] as string[] };
    const hasSinistral = Boolean(omen?.includes("sinistral"));
    const hasDextral = Boolean(omen?.includes("dextral"));

    if (openP + openS <= 0) {
      drawCache.set(cacheKey, emptyRes);
      return emptyRes;
    }
    if (hasSinistral && !hasDextral && openP <= 0) {
      drawCache.set(cacheKey, emptyRes);
      return emptyRes;
    }
    if (hasDextral && !hasSinistral && openS <= 0) {
      drawCache.set(cacheKey, emptyRes);
      return emptyRes;
    }

    const { minModLevel, isBloodvial } = getLeverMeta(lever);
    const allowPrefix = !isBloodvial && openP > 0 && !hasDextral;
    const allowSuffix = openS > 0 && !hasSinistral;
    if (!allowPrefix && !allowSuffix) {
      drawCache.set(cacheKey, emptyRes);
      return emptyRes;
    }

    // Bloodvials draw exclusively from the Bloodforged suffix pool, never the standard base suffix pool.
    if (isBloodvial && !hasBloodforgedPoolTiers) {
      const leverLc = lever.toLowerCase();
      const vialPoolSize =
        leverLc.includes("komaki")
          ? 20
          : leverLc.includes("eldra")
            ? 20
            : leverLc.includes("rithva")
              ? 15
              : leverLc.includes("sevira")
                ? 15
                : 18;
      const bfCount = Math.max(vialPoolSize, BLOODFORGED_KNOWN_MODS.length);
      const matchingBfBits: number[] = [];
      for (let k = 0; k < n; k++) {
        if ((hitMask & (1 << k)) !== 0 || targetSides[k] !== "suffix") continue;
        if (matchBloodforgedKnownMod(activeTargets[k]!)) {
          matchingBfBits.push(k);
        }
      }
      const bfOutcomes: DrawOutcome[] = [];
      let sumP = 0;
      for (const k of matchingBfBits) {
        const p = 1 / bfCount;
        bfOutcomes.push({ kind: k, prob: p });
        sumP += p;
      }
      if (sumP < 1 - 1e-12) {
        bfOutcomes.push({ kind: -2, prob: Math.max(0, 1 - sumP) });
      }
      const bfRes = { outcomes: bfOutcomes, extraCostEx: 0, usedFlux: false, provisionalFlux: false, usedSanguar: false, fluxNames: [] as string[] };
      drawCache.set(cacheKey, bfRes);
      return bfRes;
    }

    let catBit = 0;
    if (catalyst) {
      let cIdx = catIndexById.get(catalyst);
      if (cIdx === undefined) {
        const spec = resolveCatalystSpec(catalyst);
        if (spec?.isRealCatalyst) cIdx = catIndexById.get(spec.id);
      }
      if (cIdx !== undefined) catBit = 1 << cIdx;
    }

    let prefixPoolW = 0;
    let suffixPoolW = 0;
    let topJunkWeightP = 0;
    let topJunkWeightS = 0;
    const targetW = new Float64Array(n);
    const targetFluxCostW = new Float64Array(n);
    const targetFluxHitW = new Float64Array(n);
    const targetSanguarHitW = new Float64Array(n);
    let hasProvFlux = false;
    const fluxNamesSet = new Set<string>();
    const invHitMask = ~hitMask;
    const wantInfluenceKind: 0 | 1 = isBloodvial ? 1 : 0;
    const activeTopJunkKey = enableBhwDim && !bhwBlocked && wantInfluenceKind === 0 && topJunkGroup ? topJunkGroup.groupKey : null;

    const classifyTierHit = (
      t: IndexedTier,
    ): { chosenBit: number; chosenExtraKind: "direct" | "flux" | "sanguar"; chosenFluxEntry: FluxTierTargetEntry | null } => {
      let chosenBit = -1;
      let chosenExtraKind: "direct" | "flux" | "sanguar" = "direct";
      let chosenFluxEntry: FluxTierTargetEntry | null = null;

      const unhit = t.hitMask & invHitMask;
      if (unhit !== 0) {
        // Assign overlapping tiers to a single eligible unhit target so hit probabilities never double-count.
        for (let k = 0; k < n; k++) {
          if ((unhit & (1 << k)) === 0) continue;
          const kAllowed = targetSides[k] === "prefix" ? allowPrefix : allowSuffix;
          if (!kAllowed) continue;
          const sideMatches =
            (t.side === 0 && targetSides[k] === "prefix") || (t.side === 1 && targetSides[k] === "suffix");
          if (
            chosenBit === -1 ||
            (sideMatches &&
              !((t.side === 0 && targetSides[chosenBit] === "prefix") || (t.side === 1 && targetSides[chosenBit] === "suffix")))
          ) {
            chosenBit = k;
          }
        }
      }

      if (chosenBit === -1 && !isBloodvial && t.fluxTargets) {
        for (const ft of t.fluxTargets) {
          const k = ft.targetIdx;
          if ((hitMask & (1 << k)) !== 0) continue;
          if (targetSides[k] === "prefix" ? !allowPrefix : !allowSuffix) continue;
          if (!chosenFluxEntry || ft.costEx < chosenFluxEntry.costEx) {
            chosenBit = k;
            chosenExtraKind = "flux";
            chosenFluxEntry = ft;
          }
        }
      }

      if (chosenBit === -1 && allowSanguar && !isBloodvial && t.sanguarTargets) {
        for (const k of t.sanguarTargets) {
          if ((hitMask & (1 << k)) !== 0) continue;
          if (targetSides[k] === "prefix" ? !allowPrefix : !allowSuffix) continue;
          chosenBit = k;
          chosenExtraKind = "sanguar";
          break;
        }
      }

      return { chosenBit, chosenExtraKind, chosenFluxEntry };
    };

    // Symmetrically account for without-replacement depletion across ALL junk groups on each side
    // (including miss tiers within unhit target groups) so hitMask and junkP/junkS never create
    // target-dependent denominator or value-of-information bias between target sets.
    // Pre-existing junk modifiers on the item were drawn from the full base pool (ignoring the
    // current orb's `minModLevel` floor and catalyst multiplier), so compute survival probabilities
    // over all eligible base tiers on each side rather than only high-ilvl/catalyzed tiers.
    let qPrefix: Float64Array | null = null;
    let qSuffix: Float64Array | null = null;
    if (wantInfluenceKind === 0 && ((effJunkP > 0 && allowPrefix) || (effJunkS > 0 && allowSuffix))) {
      const junkWByGroupP = effJunkP > 0 && allowPrefix ? new Float64Array(sideGroupCount[0]) : null;
      const junkWByGroupS = effJunkS > 0 && allowSuffix ? new Float64Array(sideGroupCount[1]) : null;
      for (let idx = 0; idx < indexedTiers.length; idx++) {
        const t = indexedTiers[idx]!;
        if (t.influenceKind !== wantInfluenceKind) continue;
        if (t.side === 0 ? !junkWByGroupP : !junkWByGroupS) continue;
        if ((t.groupMask & hitMask) !== 0) continue;
        if (classifyTierHit(t).chosenBit !== -1) continue;
        if (t.side === 0) junkWByGroupP![t.sideGroupIdx] = junkWByGroupP![t.sideGroupIdx]! + t.weight;
        else junkWByGroupS![t.sideGroupIdx] = junkWByGroupS![t.sideGroupIdx]! + t.weight;
      }
      if (junkWByGroupP) qPrefix = computeGroupSurvivalQ(junkWByGroupP, effJunkP);
      if (junkWByGroupS) qSuffix = computeGroupSurvivalQ(junkWByGroupS, effJunkS);
    }

    for (let idx = 0; idx < indexedTiers.length; idx++) {
      const t = indexedTiers[idx]!;
      if (t.influenceKind !== wantInfluenceKind) continue;
      if (t.ilvl < minModLevel) continue;
      if (t.side === 0 ? !allowPrefix : !allowSuffix) continue;
      if ((t.groupMask & hitMask) !== 0) continue;

      const rawW = catBit !== 0 && (t.catMask & catBit) !== 0 ? Math.round(t.weight * catMult * 100) / 100 : t.weight;
      const qArr = t.side === 0 ? qPrefix : qSuffix;
      const w = qArr ? rawW * qArr[t.sideGroupIdx]! : rawW;
      if (w <= 0) continue;
      if (t.side === 0) prefixPoolW += w;
      else suffixPoolW += w;

      const { chosenBit, chosenExtraKind, chosenFluxEntry } = classifyTierHit(t);

      if (chosenBit !== -1) {
        targetW[chosenBit] = targetW[chosenBit]! + w;
        if (chosenExtraKind === "flux" && chosenFluxEntry) {
          targetFluxHitW[chosenBit] = targetFluxHitW[chosenBit]! + w;
          targetFluxCostW[chosenBit] = targetFluxCostW[chosenBit]! + w * chosenFluxEntry.costEx;
          if (chosenFluxEntry.provisional) hasProvFlux = true;
          fluxNamesSet.add(chosenFluxEntry.fluxName);
        } else if (chosenExtraKind === "sanguar") {
          targetSanguarHitW[chosenBit] = targetSanguarHitW[chosenBit]! + w;
        }
      } else if (activeTopJunkKey && topJunkGroup && t.side === topJunkGroup.side && t.groupKey === activeTopJunkKey) {
        if (t.side === 0) topJunkWeightP += w;
        else topJunkWeightS += w;
      }
    }

    const totalPoolW = prefixPoolW + suffixPoolW;
    if (totalPoolW <= 0) {
      drawCache.set(cacheKey, emptyRes);
      return emptyRes;
    }

    const outcomes: DrawOutcome[] = [];
    let hitPrefixW = 0;
    let hitSuffixW = 0;
    let sumHitProb = 0;
    let totalExtraCostEx = 0;
    let anyFluxUsed = false;
    let anySanguarUsed = false;

    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) !== 0) continue;
      if (targetSides[k] === "prefix" && !allowPrefix) continue;
      if (targetSides[k] === "suffix" && !allowSuffix) continue;
      const tw = targetW[k]!;
      if (tw <= 0) continue;
      const p = tw / totalPoolW;
      const fluxW = targetFluxHitW[k]!;
      const sanguarW = targetSanguarHitW[k]!;
      const directW = Math.max(0, tw - fluxW - sanguarW);

      const emitOutcome = (subP: number, extraCost: number, usedFluxFlag: boolean, usedSanguarFlag: boolean) => {
        if (subP <= 1e-15) return;
        outcomes.push({
          kind: k,
          prob: subP,
          ...(extraCost > 0 ? { extraCostEx: extraCost } : {}),
          ...(usedFluxFlag ? { usedFlux: true } : {}),
          ...(usedSanguarFlag ? { usedSanguar: true } : {}),
        });
        totalExtraCostEx += subP * extraCost;
        if (usedFluxFlag) anyFluxUsed = true;
        if (usedSanguarFlag) anySanguarUsed = true;
      };

      if (directW > 0) emitOutcome(p * (directW / tw), 0, false, false);
      if (fluxW > 0) emitOutcome(p * (fluxW / tw), targetFluxCostW[k]! / fluxW, true, false);
      if (sanguarW > 0) emitOutcome(p * (sanguarW / tw), prices.upgradingForgemarkEx, false, true);

      sumHitProb += p;
      if (targetSides[k] === "prefix") hitPrefixW += tw;
      else hitSuffixW += tw;
    }

    if (sumHitProb > 1) {
      for (const o of outcomes) o.prob /= sumHitProb;
      const normRes = {
        outcomes,
        extraCostEx: totalExtraCostEx / sumHitProb,
        usedFlux: anyFluxUsed,
        provisionalFlux: hasProvFlux,
        usedSanguar: anySanguarUsed,
        fluxNames: [...fluxNamesSet],
      };
      drawCache.set(cacheKey, normRes);
      return normRes;
    }

    const junkPrefixW = allowPrefix ? Math.max(0, prefixPoolW - hitPrefixW) : 0;
    const junkSuffixW = allowSuffix ? Math.max(0, suffixPoolW - hitSuffixW) : 0;
    const junkTotalW = junkPrefixW + junkSuffixW;
    const remainingProb = Math.max(0, 1 - sumHitProb);

    const pushJunkOutcomes = (kind: -1 | -2, prob: number, sideJunkW: number, topJunkW: number) => {
      if (prob <= 1e-12) return;
      if (enableBhwDim && !bhwBlocked && topJunkW > 0 && sideJunkW > 0) {
        const pTop = Math.min(1, topJunkW / sideJunkW);
        outcomes.push({
          kind,
          prob: prob * pTop,
          ...(kind === -1 ? { hitTopJunkP: true } : { hitTopJunkS: true }),
        });
        if (pTop < 1 - 1e-12) {
          outcomes.push({ kind, prob: prob * (1 - pTop) });
        }
      } else {
        outcomes.push({ kind, prob });
      }
    };

    if (remainingProb > 1e-12 && junkTotalW > 0) {
      if (junkPrefixW > 0) pushJunkOutcomes(-1, remainingProb * (junkPrefixW / junkTotalW), junkPrefixW, topJunkWeightP);
      if (junkSuffixW > 0) pushJunkOutcomes(-2, remainingProb * (junkSuffixW / junkTotalW), junkSuffixW, topJunkWeightS);
    } else if (remainingProb > 1e-12) {
      if (allowPrefix) pushJunkOutcomes(-1, remainingProb, junkPrefixW, topJunkWeightP);
      else if (allowSuffix) pushJunkOutcomes(-2, remainingProb, junkSuffixW, topJunkWeightS);
    }

    const finalRes = {
      outcomes,
      extraCostEx: totalExtraCostEx,
      usedFlux: anyFluxUsed,
      provisionalFlux: hasProvFlux,
      usedSanguar: anySanguarUsed,
      fluxNames: [...fluxNamesSet],
    };
    drawCache.set(cacheKey, finalRes);
    return finalRes;
  };

  // Precompute cached Desecrate 3-choice Well of Souls draws (base, Necromancy omens, Abyssal Echoes, and Abyssal Lich omens).
  const desecrateCache = new Map<
    string,
    {
      outcomes: Array<{ kind: number; prob: number; extraCostEx?: number; usedFlux?: boolean }>;
      hitProb: number;
      extraCostEx: number;
      usedFlux: boolean;
      provisionalFlux: boolean;
      isUniformEstimate: boolean;
      isMixedWeightEstimate: boolean;
    }
  >();

  const getDesecrateDraw = (
    hitMask: number,
    openP: number,
    openS: number,
    minModLevel: number,
    sideOmen: "sinistral_necromancy" | "dextral_necromancy" | null,
    lichFilter: LichKey | null,
    withAbyssalEchoes: boolean,
  ) => {
    const cKey = `${hitMask}:${openP}:${openS}:${minModLevel}:${sideOmen ?? "none"}:${lichFilter ?? "none"}:${withAbyssalEchoes ? 1 : 0}`;
    const cached = desecrateCache.get(cKey);
    if (cached) return cached;

    const emptyDes = {
      outcomes: [] as Array<{ kind: number; prob: number; extraCostEx?: number; usedFlux?: boolean }>,
      hitProb: 0,
      extraCostEx: 0,
      usedFlux: false,
      provisionalFlux: false,
      isUniformEstimate: false,
      isMixedWeightEstimate: false,
    };

    const allowPrefix = openP > 0 && sideOmen !== "dextral_necromancy";
    const allowSuffix = openS > 0 && sideOmen !== "sinistral_necromancy";
    if (!allowPrefix && !allowSuffix) {
      desecrateCache.set(cKey, emptyDes);
      return emptyDes;
    }

    const eligibleTiers: IndexedTier[] = [];
    for (let idx = 0; idx < indexedTiers.length; idx++) {
      const t = indexedTiers[idx]!;
      if (t.influenceKind !== 2) continue;
      if (t.ilvl < minModLevel) continue;
      if (t.side === 0 ? !allowPrefix : !allowSuffix) continue;
      if ((t.groupMask & hitMask) !== 0) continue;
      if (lichFilter && t.lich !== lichFilter) continue;
      eligibleTiers.push(t);
    }
    if (eligibleTiers.length === 0) {
      desecrateCache.set(cKey, emptyDes);
      return emptyDes;
    }

    const invHitMask = ~hitMask;
    const { isUniformEstimate, isMixedWeightEstimate, useEstimatedWeights } = summarizeDesecratedWeights(eligibleTiers);
    interface DesGroupStat {
      total: number;
      nonTarget: number;
      nonTargetP: number;
      nonTargetS: number;
    }
    const groups: DesGroupStat[] = [];
    const groupMap = new Map<string, DesGroupStat>();
    const targetHitW = new Float64Array(n);
    const targetFluxCostW = new Float64Array(n);
    const targetFluxW = new Float64Array(n);
    let totalPoolW = 0;
    let totalTargetW = 0;
    let nonTargetP = 0;
    let nonTargetS = 0;
    let provFlux = false;

    for (const t of eligibleTiers) {
      const w = useEstimatedWeights ? 1 : t.weight;
      let g = groupMap.get(t.groupKey);
      if (!g) {
        g = { total: 0, nonTarget: 0, nonTargetP: 0, nonTargetS: 0 };
        groupMap.set(t.groupKey, g);
        groups.push(g);
      }
      g.total += w;
      totalPoolW += w;

      let hitBit = -1;
      let fluxEntry: FluxTierTargetEntry | null = null;
      const unhit = t.hitMask & invHitMask;
      if (unhit !== 0) {
        for (let k = 0; k < n; k++) {
          if ((unhit & (1 << k)) === 0) continue;
          if (targetSides[k] === "prefix" ? allowPrefix : allowSuffix) {
            hitBit = k;
            break;
          }
        }
      }
      if (hitBit === -1 && t.fluxTargets) {
        for (const ft of t.fluxTargets) {
          const k = ft.targetIdx;
          if ((hitMask & (1 << k)) !== 0) continue;
          if (targetSides[k] === "prefix" ? allowPrefix : allowSuffix) {
            hitBit = k;
            fluxEntry = ft;
            break;
          }
        }
      }

      if (hitBit !== -1) {
        targetHitW[hitBit] = targetHitW[hitBit]! + w;
        totalTargetW += w;
        if (fluxEntry) {
          targetFluxW[hitBit] = targetFluxW[hitBit]! + w;
          targetFluxCostW[hitBit] = targetFluxCostW[hitBit]! + w * fluxEntry.costEx;
          if (fluxEntry.provisional) provFlux = true;
        }
      } else {
        g.nonTarget += w;
        if (t.side === 0) {
          g.nonTargetP += w;
          nonTargetP += w;
        } else {
          g.nonTargetS += w;
          nonTargetS += w;
        }
      }
    }

    if (totalPoolW <= 0 || totalTargetW <= 0) {
      desecrateCache.set(cKey, emptyDes);
      return emptyDes;
    }

    const totalNonTarget = totalPoolW - totalTargetW;
    let pMiss3 = 0;
    if (totalNonTarget > 0) {
      for (let i = 0; i < groups.length; i++) {
        const g1 = groups[i]!;
        if (g1.nonTarget <= 0) continue;
        const p1 = g1.nonTarget / totalPoolW;
        const w1 = totalPoolW - g1.total;
        const n1 = totalNonTarget - g1.nonTarget;
        if (w1 <= 0) {
          pMiss3 += p1;
          continue;
        }
        if (n1 <= 0) continue;
        for (let j = 0; j < groups.length; j++) {
          if (j === i) continue;
          const g2 = groups[j]!;
          if (g2.nonTarget <= 0) continue;
          const p2 = g2.nonTarget / w1;
          const w2 = w1 - g2.total;
          const n2 = n1 - g2.nonTarget;
          if (w2 <= 0) {
            pMiss3 += p1 * p2;
            continue;
          }
          if (n2 <= 0) continue;
          pMiss3 += p1 * p2 * Math.min(1, n2 / w2);
        }
      }
      pMiss3 = Math.max(0, Math.min(1, pMiss3));
    }

    const pMissFinal = withAbyssalEchoes ? pMiss3 * pMiss3 : pMiss3;
    const hitProb = Math.max(0, Math.min(1, 1 - pMissFinal));
    const outcomes: Array<{ kind: number; prob: number; extraCostEx?: number; usedFlux?: boolean }> = [];
    let extraCostEx = 0;
    let anyFlux = false;

    for (let k = 0; k < n; k++) {
      const w = targetHitW[k]!;
      if (w <= 0) continue;
      const pK = hitProb * (w / totalTargetW);
      const fluxW = targetFluxW[k]!;
      const directW = Math.max(0, w - fluxW);
      if (directW > 0) {
        outcomes.push({ kind: k, prob: pK * (directW / w) });
      }
      if (fluxW > 0) {
        const avgSwap = targetFluxCostW[k]! / fluxW;
        const pFlux = pK * (fluxW / w);
        outcomes.push({ kind: k, prob: pFlux, extraCostEx: avgSwap, usedFlux: true });
        extraCostEx += pFlux * avgSwap;
        anyFlux = true;
      }
    }

    const missProb = Math.max(0, 1 - hitProb);
    if (missProb > 1e-12) {
      const nonTargetSum = nonTargetP + nonTargetS;
      if (nonTargetSum > 0) {
        if (nonTargetP > 0) outcomes.push({ kind: -1, prob: missProb * (nonTargetP / nonTargetSum) });
        if (nonTargetS > 0) outcomes.push({ kind: -2, prob: missProb * (nonTargetS / nonTargetSum) });
      } else {
        if (allowPrefix) outcomes.push({ kind: -1, prob: missProb });
        else if (allowSuffix) outcomes.push({ kind: -2, prob: missProb });
      }
    }

    const desRes = { outcomes, hitProb, extraCostEx, usedFlux: anyFlux, provisionalFlux: provFlux, isUniformEstimate, isMixedWeightEstimate };
    desecrateCache.set(cKey, desRes);
    return desRes;
  };

  const applyOutcome = (
    hitMask: number,
    junkP: number,
    junkS: number,
    o: DrawOutcome,
    bhw: 0 | 1,
    reforged: 0 | 1,
  ): { hitMask: number; junkP: number; junkS: number; bhw: 0 | 1; reforged: 0 | 1 } => {
    const nextRef: 0 | 1 = reforged === 1 || o.usedSanguar ? 1 : 0;
    if (o.kind >= 0) return { hitMask: hitMask | (1 << o.kind), junkP, junkS, bhw, reforged: nextRef };
    if (o.kind === -1) return { hitMask, junkP: junkP + 1, junkS, bhw: bhw === 1 || o.hitTopJunkP ? 1 : 0, reforged: nextRef };
    return { hitMask, junkP, junkS: junkS + 1, bhw: bhw === 1 || o.hitTopJunkS ? 1 : 0, reforged: nextRef };
  };

  type TransitionAcc = {
    toIdx: number;
    hitMask: number;
    junkP: number;
    junkS: number;
    usedEssence: 0 | 1 | 2;
    reforged: 0 | 1;
    hasDesecrated: 0 | 1;
    fracturedLocked: 0 | 1;
    blockedHighWeight: 0 | 1;
    exclusivePool?: "bloodforged";
    prob: number;
  };

  const toTransitionArray = (map: Map<string, TransitionAcc>) => {
    const out: ActionSpec["transitions"] = [];
    for (const v of map.values()) {
      if (v.prob <= 1e-15) continue;
      out.push({
        toIdx: v.toIdx,
        hitMask: v.hitMask,
        junkP: v.junkP,
        junkS: v.junkS,
        ...(v.usedEssence > 0 ? { usedEssence: v.usedEssence } : {}),
        ...(v.reforged === 1 ? { reforged: 1 } : {}),
        ...(v.hasDesecrated === 1 ? { hasDesecrated: 1 } : {}),
        ...(v.fracturedLocked === 1 ? { fracturedLocked: 1 } : {}),
        ...(v.blockedHighWeight === 1 ? { blockedHighWeight: 1 } : {}),
        ...(v.exclusivePool ? { exclusivePool: v.exclusivePool } : {}),
        prob: v.prob,
      });
    }
    return out;
  };

  const addTransition = (
    map: Map<string, TransitionAcc>,
    hitMask: number,
    junkP: number,
    junkS: number,
    prob: number,
    usedEssence: 0 | 1 | 2 = 0,
    reforged: 0 | 1 = 0,
    hasDesecrated: 0 | 1 = 0,
    fracturedLocked: 0 | 1 = 0,
    blockedHighWeight: 0 | 1 = 0,
    exclusivePool?: "bloodforged",
  ) => {
    if (prob <= 0) return;
    const dims = normalizeStateDims(
      hitMask,
      junkP,
      junkS,
      usedEssence,
      reforged,
      hasDesecrated,
      fracturedLocked,
      blockedHighWeight,
    );
    const stateKey = sspStateKey(hitMask, junkP, junkS, dims.ue, dims.rf, dims.hd, dims.fl, dims.bhw);
    const k = exclusivePool ? `${stateKey}:${exclusivePool}` : stateKey;
    const prev = map.get(k);
    if (prev) {
      prev.prob += prob;
      return;
    }
    const isGoal = isTerminalGoal(hitMask, junkP, junkS);
    const toIdx = isGoal ? -1 : stateIndex.get(stateKey);
    if (!isGoal && toIdx == null) {
      throw new Error(`Missing SSP state ${stateKey}`);
    }
    map.set(k, {
      toIdx: toIdx ?? -1,
      hitMask,
      junkP,
      junkS,
      usedEssence: dims.ue,
      reforged: dims.rf,
      hasDesecrated: dims.hd,
      fracturedLocked: dims.fl,
      blockedHighWeight: dims.bhw,
      ...(exclusivePool ? { exclusivePool } : {}),
      prob,
    });
  };

  const catUnitPriceById = new Map<string, number>();
  for (const specs of targetCatalysts) {
    for (const spec of specs) {
      if (!catUnitPriceById.has(spec.id)) {
        catUnitPriceById.set(spec.id, getCatalystUnitPriceEx(spec.id, catalystPrices));
      }
    }
  }
  const rareEssCostByTarget = rareEssenceByTarget.map((rareMatch) =>
    rareMatch ? getEssencePriceEx(rareMatch.essence.name, rareMatch.essence.tier, prices, essencePrices) : 0,
  );
  const magicEssCostByTarget = magicEssenceByTarget.map((magicMatch) =>
    magicMatch ? getEssencePriceEx(magicMatch.essence.name, magicMatch.essence.tier, prices, essencePrices) : 0,
  );
  const isBloodforgedTarget = targetGroups.map((g) => Boolean(g?.startsWith("bloodforged:")));
  const fmLever =
    chosenForgemark?.name ??
    (input.ilvl >= 50 ? "forgemark_perfect" : input.ilvl >= 35 ? "forgemark_greater" : "forgemark_standard");
  const fmLabel =
    chosenForgemark?.name ??
    (input.ilvl >= 50 ? "Perfect Forgemark" : input.ilvl >= 35 ? "Greater Forgemark" : "Standard Forgemark");
  const bvLever = chosenBloodvial?.name ?? "bloodvial";
  const bvLabel = chosenBloodvial?.name ?? "Bloodvial";

  const isWeaponOrJewelleryForLich = isAbyssalLineageOmenEligibleClass(input.pool.itemClass);
  const preservedBoneName = getBoneName(input.pool.itemClass, "preserved");
  const preservedBoneCost = getBonePriceEx(input.pool.itemClass, "preserved", prices);
  const ancientBoneName = getBoneName(input.pool.itemClass, "ancient");
  const ancientBoneCost = getBonePriceEx(input.pool.itemClass, "ancient", prices);
  const allowSanguarDraw = hasAnySanguarCandidate;

  // Precompute candidate actions for every non-terminal state.
  const actionsByState: ActionSpec[][] = new Array(M);
  for (let i = 0; i < M; i++) {
    const st = states[i]!;
    const { hitMask, junkP, junkS } = st;
    const curUsedEss: 0 | 1 | 2 = st.usedEssence === 2 ? 2 : st.usedEssence === 1 ? 1 : 0;
    const curReforged: 0 | 1 = st.reforged === 1 ? 1 : 0;
    const curHasDes: 0 | 1 = st.hasDesecrated === 1 ? 1 : 0;
    const curFracLocked: 0 | 1 = st.fracturedLocked === 1 ? 1 : 0;
    const curBhw: 0 | 1 = st.blockedHighWeight === 1 ? 1 : 0;
    const bhwBlockedNow = curBhw === 1;
    const canSanguarNow = enableRefDim && allowSanguarDraw && curReforged === 0;
    const { hitP, hitS } = hitCountsForMask(hitMask);
    const openP = availP - hitP - junkP;
    const openS = availS - hitS - junkS;

    let hasUnmetPrefix = false;
    let hasUnmetSuffix = false;
    let hasUnmetRareEssence = false;
    let hasUnmetPrefixRareEssence = false;
    let hasUnmetSuffixRareEssence = false;
    let hasUnmetBloodforgedTarget = false;
    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) === 0) {
        if (targetSides[k] === "prefix") hasUnmetPrefix = true;
        else hasUnmetSuffix = true;
        if (rareEssenceByTarget[k] != null || rareAlloyByTarget[k] != null) {
          hasUnmetRareEssence = true;
          if (targetSides[k] === "prefix") hasUnmetPrefixRareEssence = true;
          else hasUnmetSuffixRareEssence = true;
        }
        if (isBloodforgedTarget[k]) {
          hasUnmetBloodforgedTarget = true;
        }
      }
    }

    const actions: ActionSpec[] = [];

    const allowBloodforgedPad =
      enableRefDim &&
      includeForgemarks &&
      curReforged === 0 &&
      chosenBloodvial != null &&
      (hasBloodforgedPoolTiers || hasUnmetBloodforgedTarget) &&
      hasUnmetSuffix;

    const tryAddSingleExalt = (
      actionId: SspActionId,
      action: string,
      costEx: number,
      lever: string,
      omen: string | null,
      catalyst: string | null = null,
    ) => {
      const draw = getSingleDraw(hitMask, openP, openS, lever, omen, catalyst, bhwBlockedNow, canSanguarNow, junkP, junkS);
      if (draw.outcomes.length === 0) return;
      const hitProb = draw.outcomes.filter((o) => o.kind >= 0).reduce((s, o) => s + o.prob, 0);
      const needPrefixPad = hasUnmetPrefixRareEssence && junkP === 0 && (!omen || omen === "sinistral_exaltation");
      const needSuffixPad = hasUnmetSuffixRareEssence && junkS === 0 && (!omen || omen === "dextral_exaltation");
      const allowJunkPad =
        (enableEssDim &&
          curUsedEss < maxCraftedMods &&
          hasUnmetRareEssence &&
          lever === "exalt" &&
          !catalyst &&
          (needPrefixPad || needSuffixPad)) ||
        (allowBloodforgedPad && lever === "exalt" && !catalyst && (!omen || omen === "dextral_exaltation"));
      if (hitProb <= 0 && !allowJunkPad) return;

      const map = new Map<string, TransitionAcc>();
      for (const o of draw.outcomes) {
        const next = applyOutcome(hitMask, junkP, junkS, o, curBhw, curReforged);
        addTransition(map, next.hitMask, next.junkP, next.junkS, o.prob, curUsedEss, next.reforged, curHasDes, curFracLocked, next.bhw);
      }
      if (map.size === 0) return;
      const extraMechanics: string[] = [];
      if (draw.usedFlux) extraMechanics.push("flux_swap");
      if (draw.provisionalFlux) extraMechanics.push("flux_provisional");
      if (draw.usedSanguar) extraMechanics.push("sanguar_upgrade");
      const hints: string[] = [];
      if (draw.usedFlux && draw.fluxNames.length > 0) {
        hints.push(`Includes sibling resistance swap via ${draw.fluxNames.join(" / ")} (respecting PoE 2 1.0 no-duplicate rules).`);
      }
      if (draw.usedSanguar && sanguarForgemark) {
        hints.push(`Includes ${sanguarForgemark.name} (+1 tier upgrade at Varric's Reforging Bench on <= ilvl 35 base).`);
      }
      actions.push({
        actionId,
        action,
        costEx: costEx + draw.extraCostEx,
        hitProb,
        ...(extraMechanics.length > 0 ? { extraMechanics } : {}),
        ...(hints.length > 0 ? { notesHint: hints.join(" ") } : {}),
        transitions: toTransitionArray(map),
      });
    };

    const allowBudgetGreaterExalt = !budgetOnly || prices.greaterExaltEx <= 25;

    if (hitMask !== goalMask && openP + openS > 0) {
      tryAddSingleExalt("exalt", "Exalted Orb", prices.exaltEx, "exalt", null);
      if (allowBudgetGreaterExalt) {
        tryAddSingleExalt("exalt_greater", "Greater Exalted Orb (lvl >= 35)", prices.greaterExaltEx, "exalt_greater", null);
      }
      if (!budgetOnly) {
        tryAddSingleExalt("exalt_perfect", "Perfect Exalted Orb (lvl >= 50)", prices.perfectExaltEx, "exalt_perfect", null);
      }

      if (!budgetOnly && openP > 0 && hasUnmetPrefix && openS > 0) {
        tryAddSingleExalt(
          "sinistral_exaltation",
          "Omen of Sinistral Exaltation + Exalted Orb",
          prices.sinistralExaltEx + prices.exaltEx,
          "exalt",
          "sinistral_exaltation",
        );
        tryAddSingleExalt(
          "sinistral_exaltation",
          "Omen of Sinistral Exaltation + Greater Exalted Orb (lvl >= 35)",
          prices.sinistralExaltEx + prices.greaterExaltEx,
          "exalt_greater",
          "sinistral_exaltation",
        );
        tryAddSingleExalt(
          "sinistral_exaltation",
          "Omen of Sinistral Exaltation + Perfect Exalted Orb (lvl >= 50)",
          prices.sinistralExaltEx + prices.perfectExaltEx,
          "exalt_perfect",
          "sinistral_exaltation",
        );
      }
      if (!budgetOnly && openS > 0 && hasUnmetSuffix && openP > 0) {
        tryAddSingleExalt(
          "dextral_exaltation",
          "Omen of Dextral Exaltation + Exalted Orb",
          prices.dextralExaltEx + prices.exaltEx,
          "exalt",
          "dextral_exaltation",
        );
        tryAddSingleExalt(
          "dextral_exaltation",
          "Omen of Dextral Exaltation + Greater Exalted Orb (lvl >= 35)",
          prices.dextralExaltEx + prices.greaterExaltEx,
          "exalt_greater",
          "dextral_exaltation",
        );
        tryAddSingleExalt(
          "dextral_exaltation",
          "Omen of Dextral Exaltation + Perfect Exalted Orb (lvl >= 50)",
          prices.dextralExaltEx + prices.perfectExaltEx,
          "exalt_perfect",
          "dextral_exaltation",
        );
      }

      // Omen of Catalysing Exaltation combos on Jewelry (deduped by catalyst + side; charges quality * catalystUnitPriceEx)
      if (isJewelry) {
        const seenCatCombos = new Set<string>();
        for (let k = 0; k < n; k++) {
          if ((hitMask & (1 << k)) !== 0) continue;
          const catSpecs = targetCatalysts[k] ?? [];
          if (catSpecs.length === 0) continue;
          const sideK = targetSides[k]!;
          if (sideK === "prefix" && openP <= 0) continue;
          if (sideK === "suffix" && openS <= 0) continue;

          const needsSideOmen = !budgetOnly && ((sideK === "prefix" && openS > 0) || (sideK === "suffix" && openP > 0));
          const sideOmen = needsSideOmen ? (sideK === "prefix" ? "sinistral_exaltation" : "dextral_exaltation") : null;
          const sideCost = sideOmen ? (sideK === "prefix" ? prices.sinistralExaltEx : prices.dextralExaltEx) : 0;
          const sideLabel =
            sideOmen === "sinistral_exaltation"
              ? "Omen of Sinistral Exaltation + "
              : sideOmen === "dextral_exaltation"
                ? "Omen of Dextral Exaltation + "
                : "";

          for (const catSpec of catSpecs) {
            const catUnitCost = catUnitPriceById.get(catSpec.id) ?? getCatalystUnitPriceEx(catSpec.id, catalystPrices);
            const catConsumeCost = catalystQuality * catUnitCost;
            if (budgetOnly && catConsumeCost > 50) continue;
            const comboKey = `${catSpec.id}:${sideOmen ?? "direct"}`;
            if (seenCatCombos.has(comboKey)) continue;
            seenCatCombos.add(comboKey);

            const catBaseCost = prices.catalysingEx + sideCost + catConsumeCost;

            tryAddSingleExalt(
              "catalysing_exaltation",
              `Omen of Catalysing Exaltation (${catSpec.name}, ${catalystQuality}% quality) + ${sideLabel}Exalted Orb`,
              catBaseCost + prices.exaltEx,
              "exalt",
              sideOmen,
              catSpec.id,
            );
            if (allowBudgetGreaterExalt) {
              tryAddSingleExalt(
                "catalysing_exaltation",
                `Omen of Catalysing Exaltation (${catSpec.name}, ${catalystQuality}% quality) + ${sideLabel}Greater Exalted Orb (lvl >= 35)`,
                catBaseCost + prices.greaterExaltEx,
                "exalt_greater",
                sideOmen,
                catSpec.id,
              );
            }
            if (!budgetOnly) {
              tryAddSingleExalt(
                "catalysing_exaltation",
                `Omen of Catalysing Exaltation (${catSpec.name}, ${catalystQuality}% quality) + ${sideLabel}Perfect Exalted Orb (lvl >= 50)`,
                catBaseCost + prices.perfectExaltEx,
                "exalt_perfect",
                sideOmen,
                catSpec.id,
              );
            }
          }
        }
      }
    }

    // Omen of Greater Exaltation (2 sequential exalt draws) when >= 2 open slots (disabled in budgetOnly)
    if (hitMask !== goalMask && openP + openS >= 2 && !budgetOnly) {
      const greaterExaltVariants: Array<{ lever: string; label: string; orbCost: number }> = [
        { lever: "exalt", label: "Omen of Greater Exaltation + Exalted Orb", orbCost: prices.exaltEx },
        { lever: "exalt_greater", label: "Omen of Greater Exaltation + Greater Exalted Orb (lvl >= 35)", orbCost: prices.greaterExaltEx },
        { lever: "exalt_perfect", label: "Omen of Greater Exaltation + Perfect Exalted Orb (lvl >= 50)", orbCost: prices.perfectExaltEx },
      ];
      for (const variant of greaterExaltVariants) {
        const firstDraw = getSingleDraw(hitMask, openP, openS, variant.lever, null, null, bhwBlockedNow, canSanguarNow, junkP, junkS);
        if (firstDraw.outcomes.length === 0) continue;
        const map = new Map<string, TransitionAcc>();
        let hitProb = 0;
        let expectedExtra = firstDraw.extraCostEx;
        let anyFlux = firstDraw.usedFlux;
        let anyProvFlux = firstDraw.provisionalFlux;
        let anySanguar = firstDraw.usedSanguar;
        for (const o1 of firstDraw.outcomes) {
          const s1 = applyOutcome(hitMask, junkP, junkS, o1, curBhw, curReforged);
          if (isTerminalGoal(s1.hitMask, s1.junkP, s1.junkS) || s1.hitMask === goalMask) {
            addTransition(map, s1.hitMask, s1.junkP, s1.junkS, o1.prob, curUsedEss, s1.reforged, curHasDes, curFracLocked, s1.bhw);
            if (s1.hitMask !== hitMask) hitProb += o1.prob;
            continue;
          }
          const c1 = hitCountsForMask(s1.hitMask);
          const op1 = availP - c1.hitP - s1.junkP;
          const os1 = availS - c1.hitS - s1.junkS;
          const secondDraw = getSingleDraw(
            s1.hitMask,
            op1,
            os1,
            variant.lever,
            null,
            null,
            s1.bhw === 1,
            allowSanguarDraw && s1.reforged === 0,
            s1.junkP,
            s1.junkS,
          );
          if (secondDraw.outcomes.length === 0) {
            addTransition(map, s1.hitMask, s1.junkP, s1.junkS, o1.prob, curUsedEss, s1.reforged, curHasDes, curFracLocked, s1.bhw);
            if (s1.hitMask !== hitMask) hitProb += o1.prob;
            continue;
          }
          expectedExtra += o1.prob * secondDraw.extraCostEx;
          if (secondDraw.usedFlux) anyFlux = true;
          if (secondDraw.provisionalFlux) anyProvFlux = true;
          if (secondDraw.usedSanguar) anySanguar = true;
          for (const o2 of secondDraw.outcomes) {
            const s2 = applyOutcome(s1.hitMask, s1.junkP, s1.junkS, o2, s1.bhw, s1.reforged);
            const p = o1.prob * o2.prob;
            addTransition(map, s2.hitMask, s2.junkP, s2.junkS, p, curUsedEss, s2.reforged, curHasDes, curFracLocked, s2.bhw);
            if (s2.hitMask !== hitMask) hitProb += p;
          }
        }
        if (hitProb > 0) {
          const extraMechanics: string[] = [];
          if (anyFlux) extraMechanics.push("flux_swap");
          if (anyProvFlux) extraMechanics.push("flux_provisional");
          if (anySanguar) extraMechanics.push("sanguar_upgrade");
          actions.push({
            actionId: "greater_exaltation",
            action: variant.label,
            costEx: prices.greaterExaltOmenEx + variant.orbCost + expectedExtra,
            hitProb: Math.min(1, hitProb),
            ...(extraMechanics.length > 0 ? { extraMechanics } : {}),
            transitions: toTransitionArray(map),
          });
        }
      }
    }

    // Active Fracturing Orb (`fracture_orb`): >= 4 non-Desecrated modifiers required; Desecrated mods do NOT count and cannot be fractured.
    const totalJunk = junkP + junkS;
    const hitBits: number[] = [];
    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) !== 0) hitBits.push(k);
    }
    const desInHit = curHasDes === 1 && hitBits.some((b) => isDesecratedOnlyTarget[b]);
    const totalMods = hitBits.length + totalJunk;

    const lockedKeeperBit =
      curFracLocked === 1 && hitBits.length > 0
        ? (hitBits.find((b) => !(curHasDes === 1 && isDesecratedOnlyTarget[b])) ?? hitBits[0]!)
        : -1;
    const removableHitBits = lockedKeeperBit !== -1 ? hitBits.filter((b) => b !== lockedKeeperBit) : hitBits;
    const lockedPrefixCount = lockedKeeperBit !== -1 && targetSides[lockedKeeperBit] === "prefix" ? 1 : 0;
    const lockedSuffixCount = lockedKeeperBit !== -1 && targetSides[lockedKeeperBit] === "suffix" ? 1 : 0;
    const removableTotalMods = Math.max(0, totalMods - (lockedKeeperBit !== -1 ? 1 : 0));

    if (enableFracDim && curFracLocked === 0 && !budgetOnly) {
      const nonDesKeeperBits = hitBits.filter((b) => !(curHasDes === 1 && isDesecratedOnlyTarget[b]));
      const desSlotCount = curHasDes === 1 ? 1 : 0;
      const nonDesTotalMods = totalMods - desSlotCount;
      if (nonDesTotalMods >= 4 && nonDesKeeperBits.length >= 1) {
        const pLock = nonDesKeeperBits.length / nonDesTotalMods;
        const pMiss = 1 - pLock;
        const fracMap = new Map<string, TransitionAcc>();
        addTransition(fracMap, hitMask, junkP, junkS, pLock, curUsedEss, curReforged, curHasDes, 1, curBhw);
        if (pMiss > 1e-12) {
          addTransition(fracMap, 0, 0, 0, pMiss, 0, 0, 0, 0, 0);
        }
        actions.push({
          actionId: "fracture_orb",
          action: "Fracturing Orb",
          costEx: prices.fractureOrbEx + pMiss * netRestartCostEx,
          hitProb: pLock,
          notesHint: `${(pLock * 100).toFixed(1)}% chance (${nonDesKeeperBits.length}/${nonDesTotalMods} non-Desecrated modifiers) to fracture a target modifier; restarts base on miss.`,
          transitions: toTransitionArray(fracMap),
        });
      }
    }

    // Helper: probability split for `blockedHighWeight` and `hasDesecrated` when removing a junk modifier on `side`.
    const getJunkRemovalBranches = (
      side: 0 | 1,
      sideJunkCount: number,
    ): Array<{ bhw: 0 | 1; hd: 0 | 1; prob: number }> => {
      const bhwSplits: Array<{ bhw: 0 | 1; prob: number }> =
        enableBhwDim && curBhw === 1 && topJunkGroup && topJunkGroup.side === side
          ? sideJunkCount <= 1
            ? [{ bhw: 0, prob: 1 }]
            : [
                { bhw: 0, prob: 1 / sideJunkCount },
                { bhw: 1, prob: (sideJunkCount - 1) / sideJunkCount },
              ]
          : [{ bhw: curBhw, prob: 1 }];

      const desClearProb = curHasDes === 1 && !desInHit && totalJunk > 0 ? 1 / totalJunk : 0;
      const hdSplits: Array<{ hd: 0 | 1; prob: number }> =
        desClearProb > 0
          ? [
              ...(desClearProb > 1e-12 ? [{ hd: 0 as const, prob: desClearProb }] : []),
              ...(1 - desClearProb > 1e-12 ? [{ hd: 1 as const, prob: 1 - desClearProb }] : []),
            ]
          : [{ hd: curHasDes, prob: 1 }];

      const out: Array<{ bhw: 0 | 1; hd: 0 | 1; prob: number }> = [];
      for (const bs of bhwSplits) {
        for (const hs of hdSplits) {
          out.push({ bhw: bs.bhw, hd: hs.hd, prob: bs.prob * hs.prob });
        }
      }
      return out;
    };

    // Omen of Whittling + Chaos / Greater Chaos / Perfect Chaos (models exact ilvl keeper collision risk!)
    // + Plain Chaos + Omen of Sinistral/Dextral Erasure + Annul / Side Annul (respects Fractured keeper lock).
    if (totalJunk > 0) {
      const chaosVariants: Array<{ actionId: SspActionId; lever: string; suffix: string; orbCost: number }> = [
        { actionId: "chaos", lever: "chaos", suffix: "Chaos Orb", orbCost: prices.chaosEx },
        { actionId: "chaos_greater", lever: "chaos_greater", suffix: "Greater Chaos Orb (lvl >= 35)", orbCost: prices.greaterChaosEx },
        ...(!budgetOnly
          ? [{ actionId: "chaos_perfect" as const, lever: "chaos_perfect", suffix: "Perfect Chaos Orb (lvl >= 50)", orbCost: prices.perfectChaosEx }]
          : []),
      ];

      // Plain (no-omen) Chaos Orb / Greater Chaos Orb / Perfect Chaos Orb
      if (removableTotalMods > 0) {
        for (const cv of chaosVariants) {
          const map = new Map<string, TransitionAcc>();
          let hitProb = 0;
          let extraChaosCost = 0;
          let chaosUsedFlux = false;
          let chaosProvFlux = false;
          let chaosUsedSanguar = false;
          let valid = true;

          if (junkP > 0) {
            const w = junkP / removableTotalMods;
            for (const branch of getJunkRemovalBranches(0, junkP)) {
              const draw = getSingleDraw(hitMask, openP + 1, openS, cv.lever, null, null, branch.bhw === 1, canSanguarNow, junkP - 1, junkS);
              if (draw.outcomes.length === 0) {
                valid = false;
                break;
              }
              const branchW = w * branch.prob;
              extraChaosCost += branchW * draw.extraCostEx;
              if (draw.usedFlux) chaosUsedFlux = true;
              if (draw.provisionalFlux) chaosProvFlux = true;
              if (draw.usedSanguar) chaosUsedSanguar = true;
              for (const o of draw.outcomes) {
                const next = applyOutcome(hitMask, junkP - 1, junkS, o, branch.bhw, curReforged);
                const p = branchW * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, next.reforged, branch.hd, curFracLocked, next.bhw);
                if (o.kind >= 0 || (hitMask === goalMask && resP > 0 && o.kind === -2)) hitProb += p;
              }
            }
          }
          if (valid && junkS > 0) {
            const w = junkS / removableTotalMods;
            for (const branch of getJunkRemovalBranches(1, junkS)) {
              const draw = getSingleDraw(hitMask, openP, openS + 1, cv.lever, null, null, branch.bhw === 1, canSanguarNow, junkP, junkS - 1);
              if (draw.outcomes.length === 0) {
                valid = false;
                break;
              }
              const branchW = w * branch.prob;
              extraChaosCost += branchW * draw.extraCostEx;
              if (draw.usedFlux) chaosUsedFlux = true;
              if (draw.provisionalFlux) chaosProvFlux = true;
              if (draw.usedSanguar) chaosUsedSanguar = true;
              for (const o of draw.outcomes) {
                const next = applyOutcome(hitMask, junkP, junkS - 1, o, branch.bhw, curReforged);
                const p = branchW * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, next.reforged, branch.hd, curFracLocked, next.bhw);
                if (o.kind >= 0 || (hitMask === goalMask && resS > 0 && o.kind === -1)) hitProb += p;
              }
            }
          }
          if (valid) {
            for (const b of removableHitBits) {
              const remMask = hitMask & ~(1 << b);
              const kOpenP = targetSides[b] === "prefix" ? openP + 1 : openP;
              const kOpenS = targetSides[b] === "suffix" ? openS + 1 : openS;
              const draw = getSingleDraw(remMask, kOpenP, kOpenS, cv.lever, null, null, bhwBlockedNow, canSanguarNow, junkP, junkS);
              if (draw.outcomes.length === 0) {
                valid = false;
                break;
              }
              const w = 1 / removableTotalMods;
              const nextDesOnKeeper: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[b] ? 0 : curHasDes;
              extraChaosCost += w * draw.extraCostEx;
              if (draw.usedFlux) chaosUsedFlux = true;
              if (draw.provisionalFlux) chaosProvFlux = true;
              if (draw.usedSanguar) chaosUsedSanguar = true;
              for (const o of draw.outcomes) {
                const next = applyOutcome(remMask, junkP, junkS, o, curBhw, curReforged);
                const p = w * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, next.reforged, nextDesOnKeeper, curFracLocked, next.bhw);
              }
            }
          }

          if (valid && hitProb > 0) {
            const extraMechanics: string[] = [];
            if (chaosUsedFlux) extraMechanics.push("flux_swap");
            if (chaosProvFlux) extraMechanics.push("flux_provisional");
            if (chaosUsedSanguar) extraMechanics.push("sanguar_upgrade");
            actions.push({
              actionId: cv.actionId,
              action: cv.suffix,
              costEx: cv.orbCost + extraChaosCost,
              hitProb,
              ...(extraMechanics.length > 0 ? { extraMechanics } : {}),
              transitions: toTransitionArray(map),
            });
          }
        }
      }

      if (!budgetOnly) {
        const whittleDist = getWhittleHitDistribution(removableHitBits, totalJunk);
        for (const cv of chaosVariants) {
          const map = new Map<string, TransitionAcc>();
          let hitProb = 0;
          let extraWCost = 0;
          let wFlux = false;
          let wProvFlux = false;
          let wSanguar = false;

          if (whittleDist.pHitJunk > 1e-12) {
            if (junkP > 0) {
              const w = whittleDist.pHitJunk * (junkP / totalJunk);
              for (const branch of getJunkRemovalBranches(0, junkP)) {
                const draw = getSingleDraw(hitMask, openP + 1, openS, cv.lever, null, null, branch.bhw === 1, canSanguarNow, junkP - 1, junkS);
                const bw = w * branch.prob;
                extraWCost += bw * draw.extraCostEx;
                if (draw.usedFlux) wFlux = true;
                if (draw.provisionalFlux) wProvFlux = true;
                if (draw.usedSanguar) wSanguar = true;
                for (const o of draw.outcomes) {
                  const next = applyOutcome(hitMask, junkP - 1, junkS, o, branch.bhw, curReforged);
                  const p = bw * o.prob;
                  addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, next.reforged, branch.hd, curFracLocked, next.bhw);
                  if (o.kind >= 0 || (hitMask === goalMask && resP > 0 && o.kind === -2)) hitProb += p;
                }
              }
            }
            if (junkS > 0) {
              const w = whittleDist.pHitJunk * (junkS / totalJunk);
              for (const branch of getJunkRemovalBranches(1, junkS)) {
                const draw = getSingleDraw(hitMask, openP, openS + 1, cv.lever, null, null, branch.bhw === 1, canSanguarNow, junkP, junkS - 1);
                const bw = w * branch.prob;
                extraWCost += bw * draw.extraCostEx;
                if (draw.usedFlux) wFlux = true;
                if (draw.provisionalFlux) wProvFlux = true;
                if (draw.usedSanguar) wSanguar = true;
                for (const o of draw.outcomes) {
                  const next = applyOutcome(hitMask, junkP, junkS - 1, o, branch.bhw, curReforged);
                  const p = bw * o.prob;
                  addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, next.reforged, branch.hd, curFracLocked, next.bhw);
                  if (o.kind >= 0 || (hitMask === goalMask && resS > 0 && o.kind === -1)) hitProb += p;
                }
              }
            }
          }

          for (const kp of whittleDist.keeperProbs) {
            const remMask = hitMask & ~(1 << kp.bit);
            const kOpenP = targetSides[kp.bit] === "prefix" ? openP + 1 : openP;
            const kOpenS = targetSides[kp.bit] === "suffix" ? openS + 1 : openS;
            const draw = getSingleDraw(remMask, kOpenP, kOpenS, cv.lever, null, null, bhwBlockedNow, canSanguarNow, junkP, junkS);
            const nextDesOnKeeper: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[kp.bit] ? 0 : curHasDes;
            extraWCost += kp.prob * draw.extraCostEx;
            if (draw.usedFlux) wFlux = true;
            if (draw.provisionalFlux) wProvFlux = true;
            if (draw.usedSanguar) wSanguar = true;
            for (const o of draw.outcomes) {
              const next = applyOutcome(remMask, junkP, junkS, o, curBhw, curReforged);
              const p = kp.prob * o.prob;
              addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, next.reforged, nextDesOnKeeper, curFracLocked, next.bhw);
            }
          }

          if (hitProb > 0) {
            const extraMechanics: string[] = [];
            if (wFlux) extraMechanics.push("flux_swap");
            if (wProvFlux) extraMechanics.push("flux_provisional");
            if (wSanguar) extraMechanics.push("sanguar_upgrade");
            actions.push({
              actionId: "whittling_chaos",
              action: `Omen of Whittling + ${cv.suffix} (requires junk mod to have strictly lowest mod ilvl)`,
              costEx: prices.whittlingEx + cv.orbCost + extraWCost,
              hitProb,
              ...(extraMechanics.length > 0 ? { extraMechanics } : {}),
              transitions: toTransitionArray(map),
            });
          }
        }

        // Omen of Sinistral Erasure + Chaos
        const remPrefixModsErasure = Math.max(0, hitP - lockedPrefixCount) + junkP;
        if (junkP > 0 && remPrefixModsErasure > 0) {
          for (const cv of chaosVariants) {
            const map = new Map<string, TransitionAcc>();
            let hitProb = 0;
            let extraSinCost = 0;
            let sFlux = false;
            let sProvFlux = false;
            let sSanguar = false;
            const pSafe = junkP / remPrefixModsErasure;
            for (const branch of getJunkRemovalBranches(0, junkP)) {
              const draw = getSingleDraw(hitMask, openP + 1, openS, cv.lever, null, null, branch.bhw === 1, canSanguarNow, junkP - 1, junkS);
              const bw = pSafe * branch.prob;
              extraSinCost += bw * draw.extraCostEx;
              if (draw.usedFlux) sFlux = true;
              if (draw.provisionalFlux) sProvFlux = true;
              if (draw.usedSanguar) sSanguar = true;
              for (const o of draw.outcomes) {
                const next = applyOutcome(hitMask, junkP - 1, junkS, o, branch.bhw, curReforged);
                const p = bw * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, next.reforged, branch.hd, curFracLocked, next.bhw);
                if (o.kind >= 0 || (hitMask === goalMask && resP > 0 && o.kind === -2)) hitProb += p;
              }
            }
            for (const b of removableHitBits) {
              if (targetSides[b] !== "prefix") continue;
              const remMask = hitMask & ~(1 << b);
              const draw = getSingleDraw(remMask, openP + 1, openS, cv.lever, null, null, bhwBlockedNow, canSanguarNow, junkP, junkS);
              const pFail = 1 / remPrefixModsErasure;
              const nextDesOnKeeper: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[b] ? 0 : curHasDes;
              extraSinCost += pFail * draw.extraCostEx;
              if (draw.usedFlux) sFlux = true;
              if (draw.provisionalFlux) sProvFlux = true;
              if (draw.usedSanguar) sSanguar = true;
              for (const o of draw.outcomes) {
                const next = applyOutcome(remMask, junkP, junkS, o, curBhw, curReforged);
                addTransition(map, next.hitMask, next.junkP, next.junkS, pFail * o.prob, curUsedEss, next.reforged, nextDesOnKeeper, curFracLocked, next.bhw);
              }
            }
            if (hitProb > 0) {
              const extraMechanics: string[] = [];
              if (sFlux) extraMechanics.push("flux_swap");
              if (sProvFlux) extraMechanics.push("flux_provisional");
              if (sSanguar) extraMechanics.push("sanguar_upgrade");
              actions.push({
                actionId: "sinistral_erasure",
                action: `Omen of Sinistral Erasure + ${cv.suffix}`,
                costEx: prices.sinistralErasureEx + cv.orbCost + extraSinCost,
                hitProb,
                ...(extraMechanics.length > 0 ? { extraMechanics } : {}),
                transitions: toTransitionArray(map),
              });
            }
          }
        }

        // Omen of Dextral Erasure + Chaos
        const remSuffixModsErasure = Math.max(0, hitS - lockedSuffixCount) + junkS;
        if (junkS > 0 && remSuffixModsErasure > 0) {
          for (const cv of chaosVariants) {
            const map = new Map<string, TransitionAcc>();
            let hitProb = 0;
            let extraDexCost = 0;
            let dFlux = false;
            let dProvFlux = false;
            let dSanguar = false;
            const pSafe = junkS / remSuffixModsErasure;
            for (const branch of getJunkRemovalBranches(1, junkS)) {
              const draw = getSingleDraw(hitMask, openP, openS + 1, cv.lever, null, null, branch.bhw === 1, canSanguarNow, junkP, junkS - 1);
              const bw = pSafe * branch.prob;
              extraDexCost += bw * draw.extraCostEx;
              if (draw.usedFlux) dFlux = true;
              if (draw.provisionalFlux) dProvFlux = true;
              if (draw.usedSanguar) dSanguar = true;
              for (const o of draw.outcomes) {
                const next = applyOutcome(hitMask, junkP, junkS - 1, o, branch.bhw, curReforged);
                const p = bw * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, next.reforged, branch.hd, curFracLocked, next.bhw);
                if (o.kind >= 0 || (hitMask === goalMask && resS > 0 && o.kind === -1)) hitProb += p;
              }
            }
            for (const b of removableHitBits) {
              if (targetSides[b] !== "suffix") continue;
              const remMask = hitMask & ~(1 << b);
              const draw = getSingleDraw(remMask, openP, openS + 1, cv.lever, null, null, bhwBlockedNow, canSanguarNow, junkP, junkS);
              const pFail = 1 / remSuffixModsErasure;
              const nextDesOnKeeper: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[b] ? 0 : curHasDes;
              extraDexCost += pFail * draw.extraCostEx;
              if (draw.usedFlux) dFlux = true;
              if (draw.provisionalFlux) dProvFlux = true;
              if (draw.usedSanguar) dSanguar = true;
              for (const o of draw.outcomes) {
                const next = applyOutcome(remMask, junkP, junkS, o, curBhw, curReforged);
                addTransition(map, next.hitMask, next.junkP, next.junkS, pFail * o.prob, curUsedEss, next.reforged, nextDesOnKeeper, curFracLocked, next.bhw);
              }
            }
            if (hitProb > 0) {
              const extraMechanics: string[] = [];
              if (dFlux) extraMechanics.push("flux_swap");
              if (dProvFlux) extraMechanics.push("flux_provisional");
              if (dSanguar) extraMechanics.push("sanguar_upgrade");
              actions.push({
                actionId: "dextral_erasure",
                action: `Omen of Dextral Erasure + ${cv.suffix}`,
                costEx: prices.dextralErasureEx + cv.orbCost + extraDexCost,
                hitProb,
                ...(extraMechanics.length > 0 ? { extraMechanics } : {}),
                transitions: toTransitionArray(map),
              });
            }
          }
        }
      }

      // Orb of Annulment (removes random non-fractured mod) + Sinistral/Dextral Annulment
      if (removableTotalMods > 0) {
        const annulMap = new Map<string, TransitionAcc>();
        if (junkP > 0) {
          for (const br of getJunkRemovalBranches(0, junkP)) {
            addTransition(annulMap, hitMask, junkP - 1, junkS, (junkP / removableTotalMods) * br.prob, curUsedEss, curReforged, br.hd, curFracLocked, br.bhw);
          }
        }
        if (junkS > 0) {
          for (const br of getJunkRemovalBranches(1, junkS)) {
            addTransition(annulMap, hitMask, junkP, junkS - 1, (junkS / removableTotalMods) * br.prob, curUsedEss, curReforged, br.hd, curFracLocked, br.bhw);
          }
        }
        for (const k of removableHitBits) {
          const nextDesOnKeeper: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[k] ? 0 : curHasDes;
          addTransition(annulMap, hitMask & ~(1 << k), junkP, junkS, 1 / removableTotalMods, curUsedEss, curReforged, nextDesOnKeeper, curFracLocked, curBhw);
        }
        actions.push({
          actionId: "annul",
          action: "Orb of Annulment",
          costEx: prices.annulEx,
          hitProb: totalJunk / removableTotalMods,
          transitions: toTransitionArray(annulMap),
        });

        // Omen of Sinistral Annulment (removes a non-fractured prefix only)
        const remPrefixMods = Math.max(0, hitP - lockedPrefixCount) + junkP;
        if (!budgetOnly && junkP > 0 && remPrefixMods > 0 && (hitS > 0 || (hitMask === goalMask && resP > 0) || lockedPrefixCount > 0)) {
          const sinAnnulMap = new Map<string, TransitionAcc>();
          for (const br of getJunkRemovalBranches(0, junkP)) {
            addTransition(sinAnnulMap, hitMask, junkP - 1, junkS, (junkP / remPrefixMods) * br.prob, curUsedEss, curReforged, br.hd, curFracLocked, br.bhw);
          }
          for (const k of removableHitBits) {
            if (targetSides[k] === "prefix") {
              const nextDesOnKeeper: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[k] ? 0 : curHasDes;
              addTransition(sinAnnulMap, hitMask & ~(1 << k), junkP, junkS, 1 / remPrefixMods, curUsedEss, curReforged, nextDesOnKeeper, curFracLocked, curBhw);
            }
          }
          actions.push({
            actionId: "annul",
            action: "Omen of Sinistral Annulment + Orb of Annulment",
            costEx: prices.sinistralAnnulEx + prices.annulEx,
            hitProb: junkP / remPrefixMods,
            transitions: toTransitionArray(sinAnnulMap),
          });
        }

        // Omen of Dextral Annulment (removes a non-fractured suffix only)
        const remSuffixMods = Math.max(0, hitS - lockedSuffixCount) + junkS;
        if (!budgetOnly && junkS > 0 && remSuffixMods > 0 && (hitP > 0 || (hitMask === goalMask && resS > 0) || lockedSuffixCount > 0)) {
          const dexAnnulMap = new Map<string, TransitionAcc>();
          for (const br of getJunkRemovalBranches(1, junkS)) {
            addTransition(dexAnnulMap, hitMask, junkP, junkS - 1, (junkS / remSuffixMods) * br.prob, curUsedEss, curReforged, br.hd, curFracLocked, br.bhw);
          }
          for (const k of removableHitBits) {
            if (targetSides[k] === "suffix") {
              const nextDesOnKeeper: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[k] ? 0 : curHasDes;
              addTransition(dexAnnulMap, hitMask & ~(1 << k), junkP, junkS, 1 / remSuffixMods, curUsedEss, curReforged, nextDesOnKeeper, curFracLocked, curBhw);
            }
          }
          actions.push({
            actionId: "annul",
            action: "Omen of Dextral Annulment + Orb of Annulment",
            costEx: prices.dextralAnnulEx + prices.annulEx,
            hitProb: junkS / remSuffixMods,
            transitions: toTransitionArray(dexAnnulMap),
          });
        }
      }

      // Omen of Light + Orb of Annulment (`omen_of_light_annul`): guarantees removing the unwanted Desecrated modifier safely (`hasDesecrated: 1 -> 0`)
      if (enableDesDim && curHasDes === 1 && !desInHit && !budgetOnly) {
        const lightMap = new Map<string, TransitionAcc>();
        const wP = junkP / totalJunk;
        const wS = junkS / totalJunk;
        if (wP > 0) {
          const bhwAfterP: 0 | 1 = junkP <= 1 && topJunkGroup?.side === 0 ? 0 : curBhw;
          addTransition(lightMap, hitMask, junkP - 1, junkS, wP, curUsedEss, curReforged, 0, curFracLocked, bhwAfterP);
        }
        if (wS > 0) {
          const bhwAfterS: 0 | 1 = junkS <= 1 && topJunkGroup?.side === 1 ? 0 : curBhw;
          addTransition(lightMap, hitMask, junkP, junkS - 1, wS, curUsedEss, curReforged, 0, curFracLocked, bhwAfterS);
        }
        actions.push({
          actionId: "omen_of_light_annul",
          action: "Omen of Light + Orb of Annulment",
          costEx: prices.omenOfLightEx + prices.annulEx,
          hitProb: 1,
          transitions: toTransitionArray(lightMap),
        });
      }
    }

    // Desecrate + Necromancy Omens + Abyssal Echoes + Abyssal Lich Omens (`desecrate`, `desecrate_lich`, `desecrate_putrefaction`)
    if (enableDesDim && curHasDes === 0 && hitMask !== goalMask && openP + openS > 0) {
      const boneConfigs: Array<{ tier: "preserved" | "ancient"; name: string; cost: number; minLvl: number }> = [
        { tier: "preserved", name: preservedBoneName, cost: preservedBoneCost, minLvl: 0 },
        ...(input.ilvl >= 40 && !budgetOnly
          ? [{ tier: "ancient" as const, name: ancientBoneName, cost: ancientBoneCost, minLvl: 40 }]
          : []),
      ];
      const sideCombos: Array<{ omen: "sinistral_necromancy" | "dextral_necromancy" | null; label: string; cost: number }> = [
        { omen: null, label: "", cost: 0 },
        ...(openP > 0 && openS > 0 && hasUnmetPrefix && !budgetOnly
          ? [{ omen: "sinistral_necromancy" as const, label: "Omen of Sinistral Necromancy + ", cost: prices.sinistralNecromancyEx }]
          : []),
        ...(openP > 0 && openS > 0 && hasUnmetSuffix && !budgetOnly
          ? [{ omen: "dextral_necromancy" as const, label: "Omen of Dextral Necromancy + ", cost: prices.dextralNecromancyEx }]
          : []),
      ];
      const lichCombos: Array<{ lich: LichKey | null; label: string; cost: number }> = [
        { lich: null, label: "", cost: 0 },
        ...(isWeaponOrJewelleryForLich && !budgetOnly
          ? [
              { lich: "ulaman" as const, label: "Omen of the Sovereign + ", cost: prices.sovereignOmenEx },
              { lich: "amanamu" as const, label: "Omen of the Liege + ", cost: prices.liegeOmenEx },
              { lich: "kurgal" as const, label: "Omen of the Blackblooded + ", cost: prices.blackbloodedOmenEx },
            ]
          : []),
      ];
      const echoCombos: Array<{ echo: boolean; label: string; cost: number }> = [
        { echo: false, label: "", cost: 0 },
        ...(!budgetOnly ? [{ echo: true, label: "Omen of Abyssal Echoes + ", cost: prices.abyssalEchoesEx }] : []),
      ];

      for (const bone of boneConfigs) {
        for (const sc of sideCombos) {
          for (const lc of lichCombos) {
            let baseNoEchoHitProb = 0;
            for (const ec of echoCombos) {
              if (ec.echo && baseNoEchoHitProb >= 1) continue;
              const desDraw = getDesecrateDraw(hitMask, openP, openS, bone.minLvl, sc.omen, lc.lich, ec.echo);
              if (!ec.echo) baseNoEchoHitProb = desDraw.hitProb;
              if (desDraw.hitProb <= 0 || desDraw.outcomes.length === 0) continue;
              const desMap = new Map<string, TransitionAcc>();
              for (const o of desDraw.outcomes) {
                const next = applyOutcome(hitMask, junkP, junkS, o, curBhw, curReforged);
                addTransition(desMap, next.hitMask, next.junkP, next.junkS, o.prob, curUsedEss, next.reforged, 1, curFracLocked, next.bhw);
              }
              const extraMechanics: string[] = [];
              if (desDraw.usedFlux) extraMechanics.push("flux_swap");
              if (desDraw.provisionalFlux) extraMechanics.push("flux_provisional");
              if (desDraw.isUniformEstimate) extraMechanics.push("desecrated_uniform_estimate");
              if (desDraw.isMixedWeightEstimate) extraMechanics.push("desecrated_mixed_weight_estimate");
              if (ec.echo) extraMechanics.push("abyssal_echoes");
              actions.push({
                actionId: lc.lich ? "desecrate_lich" : "desecrate",
                action: `${lc.label}${sc.label}${ec.label}${bone.name}`,
                costEx: bone.cost + sc.cost + lc.cost + ec.cost + desDraw.extraCostEx,
                hitProb: desDraw.hitProb,
                ...(extraMechanics.length > 0 ? { extraMechanics } : {}),
                transitions: toTransitionArray(desMap),
              });
            }
          }
        }
      }
    }

    // Omen of Putrefaction (`desecrate_putrefaction`): full unwanted Rare (0 keepers, 0 open slots, non-fractured) -> replaces all mods with 6 unrevealed Desecrated mods & Corrupts.
    if (
      enableDesDim &&
      !isFracturedStart &&
      curFracLocked === 0 &&
      curHasDes === 0 &&
      !budgetOnly &&
      hitBits.length === 0 &&
      openP === 0 &&
      openS === 0
    ) {
      let pAllTargets = 1;
      let anyEstimated = false;
      let anyMixed = false;
      let anyFluxPutre = false;
      let anyProvFluxPutre = false;
      let extraFluxPutre = 0;
      let allDesecrateReachable = true;
      let remDesP = maxP;
      let remDesS = maxS;
      for (let k = 0; k < n; k++) {
        const sOmen = targetSides[k] === "prefix" ? ("sinistral_necromancy" as const) : ("dextral_necromancy" as const);
        const targetDraw = getDesecrateDraw(goalMask & ~(1 << k), 1, 1, 0, sOmen, null, false);
        const pSingle = targetDraw.outcomes.filter((o) => o.kind === k).reduce((s, o) => s + o.prob, 0);
        if (pSingle <= 0) {
          allDesecrateReachable = false;
          break;
        }
        const sideAvail = targetSides[k] === "prefix" ? remDesP : remDesS;
        if (sideAvail <= 0) {
          allDesecrateReachable = false;
          break;
        }
        const pSideHit = 1 - Math.pow(Math.max(0, 1 - pSingle), sideAvail);
        pAllTargets *= pSideHit;
        if (targetSides[k] === "prefix") remDesP--;
        else remDesS--;
        if (targetDraw.isUniformEstimate) anyEstimated = true;
        if (targetDraw.isMixedWeightEstimate) anyMixed = true;
        if (targetDraw.usedFlux) anyFluxPutre = true;
        if (targetDraw.provisionalFlux) anyProvFluxPutre = true;
        extraFluxPutre += targetDraw.extraCostEx;
      }
      if (allDesecrateReachable && pAllTargets > 1e-6) {
        const pMiss = Math.max(0, 1 - pAllTargets);
        const putreMap = new Map<string, TransitionAcc>();
        addTransition(putreMap, goalMask, 0, 0, pAllTargets, 0, 0, 0, 0, 0);
        if (pMiss > 1e-12) {
          addTransition(putreMap, 0, 0, 0, pMiss, 0, 0, 0, 0, 0);
        }
        const extraMechanics: string[] = [];
        if (anyEstimated) extraMechanics.push("desecrated_uniform_estimate");
        if (anyMixed) extraMechanics.push("desecrated_mixed_weight_estimate");
        if (anyFluxPutre) extraMechanics.push("flux_swap");
        if (anyProvFluxPutre) extraMechanics.push("flux_provisional");
        actions.push({
          actionId: "desecrate_putrefaction",
          action: `Omen of Putrefaction + ${preservedBoneName}`,
          costEx: prices.putrefactionEx + preservedBoneCost + extraFluxPutre + pMiss * netRestartCostEx,
          hitProb: Math.min(1, pAllTargets),
          ...(extraMechanics.length > 0 ? { extraMechanics } : {}),
          notesHint: "CRITICAL: Add Quality and Sockets BEFORE Omen of Putrefaction — replaces all modifiers with 6 unrevealed Desecrated mods and Corrupts.",
          transitions: toTransitionArray(putreMap),
        });
      }
    }

    // Verified PoE2 1.0.0 Magic-to-Rare Essence (from fresh non-fractured base) and Rare-replace Essence / All 13 Alloys (+ Crystallisation Omens)
    // Enforces crafted-modifier capacity (1 default, 2 with Astrid's Creativity).
    if (hitMask !== goalMask && includeEssences && craftedEligible.size > 0 && curUsedEss < maxCraftedMods) {
      if (curUsedEss === 0 && !isFracturedStart && hitMask === 0 && junkP === 0 && junkS === 0) {
        for (const k of essenceEligible) {
          const magicMatch = magicEssenceByTarget[k];
          if (!magicMatch) continue;
          const sideK = targetSides[k]!;
          const hasSlot = sideK === "prefix" ? openP > 0 : openS > 0;
          if (!hasSlot) continue;

          const nextMask = 1 << k;
          const pEssHit = magicEssenceHitProb[k] ?? 1;
          const remOpenP = availP - (sideK === "prefix" ? 1 : 0);
          const remOpenS = availS - (sideK === "suffix" ? 1 : 0);
          const remTotal = remOpenP + remOpenS;
          const essMap = new Map<string, TransitionAcc>();
          if (pEssHit > 0) {
            if (remTotal <= 0) {
              addTransition(essMap, nextMask, 0, 0, pEssHit, 1, curReforged, curHasDes, curFracLocked, curBhw);
            } else {
              if (remOpenP > 0) addTransition(essMap, nextMask, 1, 0, pEssHit * (remOpenP / remTotal), 1, curReforged, curHasDes, curFracLocked, curBhw);
              if (remOpenS > 0) addTransition(essMap, nextMask, 0, 1, pEssHit * (remOpenS / remTotal), 1, curReforged, curHasDes, curFracLocked, curBhw);
            }
          }
          if (pEssHit < 1) {
            const pMiss = 1 - pEssHit;
            const missJunkP = sideK === "prefix" ? 1 : 0;
            const missJunkS = sideK === "suffix" ? 1 : 0;
            if (remTotal <= 0) {
              addTransition(essMap, 0, missJunkP, missJunkS, pMiss, 1, curReforged, curHasDes, curFracLocked, curBhw);
            } else {
              if (remOpenP > 0) addTransition(essMap, 0, missJunkP + 1, missJunkS, pMiss * (remOpenP / remTotal), 1, curReforged, curHasDes, curFracLocked, curBhw);
              if (remOpenS > 0) addTransition(essMap, 0, missJunkP, missJunkS + 1, pMiss * (remOpenS / remTotal), 1, curReforged, curHasDes, curFracLocked, curBhw);
            }
          }
          const magicEssCost = magicEssCostByTarget[k]!;
          actions.push({
            actionId: "essence_greater",
            action: `${magicMatch.essence.name} ("${magicMatch.rule.modText}")`,
            costEx: magicEssCost,
            hitProb: pEssHit,
            transitions: toTransitionArray(essMap),
          });
        }
      } else if (enableEssDim && totalMods > 0 && removableTotalMods > 0) {
        const nextUsedEssOnJunk = Math.min(maxCraftedMods, curUsedEss + 1) as 0 | 1 | 2;
        const nextUsedEssOnKeeper = (b: number): 0 | 1 | 2 =>
          (isCraftedOnlyTarget[b] && curUsedEss > 0 ? curUsedEss : nextUsedEssOnJunk) as 0 | 1 | 2;

        const addRareReplaceActions = (
          k: number,
          actionId: SspActionId,
          label: string,
          baseCost: number,
          rawSide: AffixSide | "both",
          extraMechanics?: string[],
          notesHint?: string,
        ) => {
          const sideK = targetSides[k]!;
          const effSide = rawSide === "both" ? "both" : sideK;
          const isFullBothSides = openP === 0 && openS === 0;
          const remPrefixModsUnomened = Math.max(0, hitP - lockedPrefixCount) + junkP;
          const remSuffixModsUnomened = Math.max(0, hitS - lockedSuffixCount) + junkS;
          const canPlaceFullSideDeterministic =
            isFullBothSides &&
            effSide !== "both" &&
            (effSide === "prefix" ? remPrefixModsUnomened > 0 : remSuffixModsUnomened > 0);
          const canPlaceUnomened =
            canPlaceFullSideDeterministic ||
            effSide === "both" ||
            (effSide === "prefix"
              ? openP > 0 || (hitS === 0 && junkS === 0)
              : openS > 0 || (hitP === 0 && junkP === 0));

          if (canPlaceUnomened) {
            const perfMap = new Map<string, TransitionAcc>();
            let perfHitProb: number;
            if (canPlaceFullSideDeterministic) {
              if (effSide === "prefix") {
                if (junkP > 0) {
                  for (const br of getJunkRemovalBranches(0, junkP)) {
                    addTransition(perfMap, hitMask | (1 << k), junkP - 1, junkS, (junkP / remPrefixModsUnomened) * br.prob, nextUsedEssOnJunk, curReforged, br.hd, curFracLocked, br.bhw);
                  }
                }
                for (const b of removableHitBits) {
                  if (targetSides[b] === "prefix") {
                    const nd: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[b] ? 0 : curHasDes;
                    addTransition(perfMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / remPrefixModsUnomened, nextUsedEssOnKeeper(b), curReforged, nd, curFracLocked, curBhw);
                  }
                }
                perfHitProb = junkP / remPrefixModsUnomened;
              } else {
                if (junkS > 0) {
                  for (const br of getJunkRemovalBranches(1, junkS)) {
                    addTransition(perfMap, hitMask | (1 << k), junkP, junkS - 1, (junkS / remSuffixModsUnomened) * br.prob, nextUsedEssOnJunk, curReforged, br.hd, curFracLocked, br.bhw);
                  }
                }
                for (const b of removableHitBits) {
                  if (targetSides[b] === "suffix") {
                    const nd: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[b] ? 0 : curHasDes;
                    addTransition(perfMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / remSuffixModsUnomened, nextUsedEssOnKeeper(b), curReforged, nd, curFracLocked, curBhw);
                  }
                }
                perfHitProb = junkS / remSuffixModsUnomened;
              }
            } else {
              if (junkP > 0) {
                for (const br of getJunkRemovalBranches(0, junkP)) {
                  addTransition(perfMap, hitMask | (1 << k), junkP - 1, junkS, (junkP / removableTotalMods) * br.prob, nextUsedEssOnJunk, curReforged, br.hd, curFracLocked, br.bhw);
                }
              }
              if (junkS > 0) {
                for (const br of getJunkRemovalBranches(1, junkS)) {
                  addTransition(perfMap, hitMask | (1 << k), junkP, junkS - 1, (junkS / removableTotalMods) * br.prob, nextUsedEssOnJunk, curReforged, br.hd, curFracLocked, br.bhw);
                }
              }
              for (const b of removableHitBits) {
                const nd: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[b] ? 0 : curHasDes;
                addTransition(perfMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / removableTotalMods, nextUsedEssOnKeeper(b), curReforged, nd, curFracLocked, curBhw);
              }
              perfHitProb = totalJunk / removableTotalMods;
            }
            actions.push({
              actionId,
              action: label,
              costEx: baseCost,
              hitProb: perfHitProb,
              ...(extraMechanics?.length ? { extraMechanics } : {}),
              ...(notesHint ? { notesHint } : {}),
              transitions: toTransitionArray(perfMap),
            });
          }

          // Omen of Sinistral Crystallisation (removes a non-fractured prefix only)
          if (junkP > 0 && remPrefixModsUnomened > 0 && (rawSide !== "suffix" || openS > 0)) {
            const sinMap = new Map<string, TransitionAcc>();
            for (const br of getJunkRemovalBranches(0, junkP)) {
              addTransition(sinMap, hitMask | (1 << k), junkP - 1, junkS, (junkP / remPrefixModsUnomened) * br.prob, nextUsedEssOnJunk, curReforged, br.hd, curFracLocked, br.bhw);
            }
            for (const b of removableHitBits) {
              if (targetSides[b] === "prefix") {
                const nd: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[b] ? 0 : curHasDes;
                addTransition(sinMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / remPrefixModsUnomened, nextUsedEssOnKeeper(b), curReforged, nd, curFracLocked, curBhw);
              }
            }
            actions.push({
              actionId,
              action: `Omen of Sinistral Crystallisation + ${label}`,
              costEx: baseCost + prices.sinistralCrystallisationEx,
              hitProb: junkP / remPrefixModsUnomened,
              ...(extraMechanics?.length ? { extraMechanics } : {}),
              ...(notesHint ? { notesHint } : {}),
              transitions: toTransitionArray(sinMap),
            });
          }

          // Omen of Dextral Crystallisation (removes a non-fractured suffix only)
          if (junkS > 0 && remSuffixModsUnomened > 0 && (rawSide !== "prefix" || openP > 0)) {
            const dexMap = new Map<string, TransitionAcc>();
            for (const br of getJunkRemovalBranches(1, junkS)) {
              addTransition(dexMap, hitMask | (1 << k), junkP, junkS - 1, (junkS / remSuffixModsUnomened) * br.prob, nextUsedEssOnJunk, curReforged, br.hd, curFracLocked, br.bhw);
            }
            for (const b of removableHitBits) {
              if (targetSides[b] === "suffix") {
                const nd: 0 | 1 = curHasDes === 1 && isDesecratedOnlyTarget[b] ? 0 : curHasDes;
                addTransition(dexMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / remSuffixModsUnomened, nextUsedEssOnKeeper(b), curReforged, nd, curFracLocked, curBhw);
              }
            }
            actions.push({
              actionId,
              action: `Omen of Dextral Crystallisation + ${label}`,
              costEx: baseCost + prices.dextralCrystallisationEx,
              hitProb: junkS / remSuffixModsUnomened,
              ...(extraMechanics?.length ? { extraMechanics } : {}),
              ...(notesHint ? { notesHint } : {}),
              transitions: toTransitionArray(dexMap),
            });
          }
        };

        for (const k of craftedEligible) {
          if ((hitMask & (1 << k)) !== 0) continue;
          const rareMatch = rareEssenceByTarget[k];
          if (rareMatch) {
            const rareEssCost = rareEssCostByTarget[k]!;
            addRareReplaceActions(
              k,
              "essence_perfect",
              `${rareMatch.essence.name} ("${rareMatch.rule.modText}")`,
              rareEssCost,
              rareMatch.rule.side,
            );
          }
          const alloyMatch = rareAlloyByTarget[k];
          if (alloyMatch) {
            const isTranscendent = alloyMatch.alloy.id === "transcendent-alloy";
            const alloySide: AffixSide | "both" =
              alloyMatch.side === "unknown" ? targetSides[k]! : alloyMatch.side;
            addRareReplaceActions(
              k,
              isTranscendent ? "transcendent_alloy" : "alloy_rare_replace",
              `${alloyMatch.alloy.name} ("${alloyMatch.modText ?? alloyMatch.alloy.note}")`,
              alloyMatch.priceEx,
              alloySide,
              isTranscendent ? undefined : [`alloy:${alloyMatch.alloy.id}`],
              alloyMatch.note,
            );
          }
        }
      }
    }

    // Conquerors 1.0 Varric's Reforging Bench: 1-time Reforge (reforged: 0 -> 1)
    if (enableRefDim && hitMask !== goalMask && includeForgemarks && curReforged === 0 && totalJunk > 0) {
      const canBloodvial = input.ilvl >= 65 && junkS > 0 && Boolean(chosenBloodvial || input.ilvl >= 65);

      const pushDist = (
        m: Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>,
        hm: number,
        jp: number,
        js: number,
        prob: number,
      ) => {
        if (prob <= 1e-15) return;
        const k = `${hm}:${jp}:${js}`;
        const prev = m.get(k);
        if (prev) prev.prob += prob;
        else m.set(k, { hitMask: hm, junkP: jp, junkS: js, prob });
      };

      const maxKP = hitBits.length >= 1 && chosenForgemark ? junkP : 0;
      const maxKS = hitBits.length >= 1 && chosenForgemark ? junkS : 0;

      for (let kP = 0; kP <= maxKP; kP++) {
        for (let kS = 0; kS <= maxKS; kS++) {
          const fmCount = kP + kS;
          const bvMax = canBloodvial && junkS - kS > 0 ? 1 : 0;
          for (let kBv = 0; kBv <= bvMax; kBv++) {
            if (fmCount + kBv === 0) continue;
            if (fmCount === 0 && !hasUnmetSuffix) continue;

            const remJunkP = junkP - kP;
            const remJunkS = junkS - kS - kBv;

            let dist = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
            const effPreserveProb = removableHitBits.length === 0 ? 1 : preserveLockedProb;
            if (fmCount === 0 || effPreserveProb > 1e-12) {
              pushDist(dist, hitMask, remJunkP, remJunkS, fmCount === 0 ? 1 : effPreserveProb);
            }
            if (fmCount > 0) {
              const failProb = 1 - effPreserveProb;
              if (failProb > 1e-12 && removableHitBits.length > 0) {
                const perHitFail = failProb / removableHitBits.length;
                for (const b of removableHitBits) {
                  pushDist(dist, hitMask & ~(1 << b), remJunkP, remJunkS, perHitFail);
                }
              }
            }

            for (let pIdx = 0; pIdx < kP; pIdx++) {
              const nextDist = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
              for (const curSt of dist.values()) {
                if (isTerminalGoal(curSt.hitMask, curSt.junkP, curSt.junkS)) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS, curSt.prob);
                  continue;
                }
                const draw = getSingleDraw(curSt.hitMask, 1, 0, fmLever, null, null, false, false, curSt.junkP, curSt.junkS);
                if (draw.outcomes.length === 0) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP + 1, curSt.junkS, curSt.prob);
                  continue;
                }
                for (const o of draw.outcomes) {
                  const step = applyOutcome(curSt.hitMask, curSt.junkP, curSt.junkS, o, curBhw, 1);
                  pushDist(nextDist, step.hitMask, step.junkP, step.junkS, curSt.prob * o.prob);
                }
              }
              dist = nextDist;
            }

            for (let sIdx = 0; sIdx < kS; sIdx++) {
              const nextDist = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
              for (const curSt of dist.values()) {
                if (isTerminalGoal(curSt.hitMask, curSt.junkP, curSt.junkS)) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS, curSt.prob);
                  continue;
                }
                const draw = getSingleDraw(curSt.hitMask, 0, 1, fmLever, null, null, false, false, curSt.junkP, curSt.junkS);
                if (draw.outcomes.length === 0) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS + 1, curSt.prob);
                  continue;
                }
                for (const o of draw.outcomes) {
                  const step = applyOutcome(curSt.hitMask, curSt.junkP, curSt.junkS, o, curBhw, 1);
                  pushDist(nextDist, step.hitMask, step.junkP, step.junkS, curSt.prob * o.prob);
                }
              }
              dist = nextDist;
            }

            if (kBv === 1) {
              const nextDist = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
              for (const curSt of dist.values()) {
                if (isTerminalGoal(curSt.hitMask, curSt.junkP, curSt.junkS)) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS, curSt.prob);
                  continue;
                }
                const draw = getSingleDraw(curSt.hitMask, 0, 1, bvLever, null, null, false, false);
                if (draw.outcomes.length === 0) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS + 1, curSt.prob);
                  continue;
                }
                for (const o of draw.outcomes) {
                  const step = applyOutcome(curSt.hitMask, curSt.junkP, curSt.junkS, o, curBhw, 1);
                  pushDist(nextDist, step.hitMask, step.junkP, step.junkS, curSt.prob * o.prob);
                }
              }
              dist = nextDist;
            }

            const exclusivePool = kBv === 1 ? ("bloodforged" as const) : undefined;
            const fmMap = new Map<string, TransitionAcc>();
            let gainedHitProb = 0;
            for (const finalSt of dist.values()) {
              addTransition(
                fmMap,
                finalSt.hitMask,
                finalSt.junkP,
                finalSt.junkS,
                finalSt.prob,
                curUsedEss,
                1,
                curHasDes,
                curFracLocked,
                curBhw,
                exclusivePool,
              );
              if ((finalSt.hitMask & ~hitMask) !== 0) {
                gainedHitProb += finalSt.prob;
              }
            }

            if (fmMap.size > 0 && (fmCount > 0 || gainedHitProb > 0)) {
              const totalCostEx = fmCount * prices.forgemarkEx + kBv * prices.bloodvialEx;
              const actionId: SspActionId = fmCount > 0 ? "forgemark_reforge" : "bloodvial_reforge";
              const countTag = fmCount > 1 ? ` x${fmCount}` : "";
              const actionText =
                fmCount > 0 && kBv === 1
                  ? `${fmLabel}${countTag} + ${bvLabel} Reforge at Varric's Reforging Bench (1-time reforge; replaces ${fmCount} junk mod(s) with Fractured mod(s) + 1 suffix from exclusive bloodforged pool)`
                  : fmCount > 0
                    ? `${fmLabel}${countTag} Reforge at Varric's Reforging Bench (1-time reforge; replaces ${fmCount} of ${totalJunk} junk mod(s) with Fractured mod(s))`
                    : `${bvLabel} (suffix-only, minModLevel 65, max 1 per item; draws from exclusive bloodforged suffix pool)`;
              actions.push({
                actionId,
                action: actionText,
                costEx: totalCostEx,
                hitProb: gainedHitProb,
                ...(exclusivePool ? { exclusivePool } : {}),
                transitions: toTransitionArray(fmMap),
              });
            }
          }
        }
      }
    }

    // Restart on fresh base (available for every state != (0, 0, 0); incorporates 3-to-1 + optional partial-hit resale)
    if (i !== 0) {
      actions.push({
        actionId: "restart",
        action: "Restart on fresh base",
        costEx: netRestartCostEx,
        hitProb: 0,
        transitions: [{ toIdx: 0, hitMask: 0, junkP: 0, junkS: 0, prob: 1 }],
      });
    }

    actionsByState[i] = actions;
  }

  // Ensure initial state (0,0,0) has at least one hit-capable action
  if (!actionsByState[0] || actionsByState[0].length === 0) return null;

  // Helper: evaluate Q(i, a) given V with self-loop elimination
  const evalQ = (i: number, a: ActionSpec, V: Float64Array): number => {
    let pSelf = 0;
    let expectedFuture = 0;
    for (const tr of a.transitions) {
      if (tr.toIdx === i) pSelf += tr.prob;
      else if (tr.toIdx >= 0) expectedFuture += tr.prob * V[tr.toIdx]!;
    }
    const denom = 1 - pSelf;
    if (denom <= 1e-12) return Infinity;
    return (a.costEx + expectedFuture) / denom;
  };

  // Build an initial proper policy: pick minimum costEx/hitProb exalt-like action, else restart
  const policyIdx = new Int32Array(M);
  for (let i = 0; i < M; i++) {
    const actions = actionsByState[i]!;
    let chosen = -1;
    let bestScore = Infinity;
    for (let a = 0; a < actions.length; a++) {
      const act = actions[a]!;
      if (
        act.actionId === "restart" ||
        act.actionId === "annul" ||
        act.actionId === "chaos" ||
        act.actionId === "chaos_greater" ||
        act.actionId === "chaos_perfect" ||
        act.actionId === "whittling_chaos" ||
        act.actionId === "sinistral_erasure" ||
        act.actionId === "dextral_erasure" ||
        act.actionId === "essence_perfect" ||
        act.actionId === "transcendent_alloy" ||
        act.actionId === "alloy_rare_replace" ||
        act.actionId === "forgemark_reforge" ||
        act.actionId === "bloodvial_reforge" ||
        act.actionId === "fracture" ||
        act.actionId === "fracture_orb" ||
        act.actionId === "omen_of_light_annul" ||
        act.actionId === "desecrate_putrefaction"
      ) {
        continue;
      }
      if (act.hitProb <= 0) continue;
      const score = act.costEx / act.hitProb;
      if (score < bestScore) {
        bestScore = score;
        chosen = a;
      }
    }
    if (chosen === -1) {
      let fallbackScore = Infinity;
      for (let a = 0; a < actions.length; a++) {
        const act = actions[a]!;
        if (
          (act.actionId === "essence_perfect" ||
            act.actionId === "transcendent_alloy" ||
            act.actionId === "alloy_rare_replace" ||
            act.actionId === "chaos" ||
            act.actionId === "chaos_greater" ||
            act.actionId === "chaos_perfect" ||
            act.actionId === "whittling_chaos" ||
            act.actionId === "bloodvial_reforge" ||
            act.actionId === "forgemark_reforge" ||
            act.actionId === "desecrate" ||
            act.actionId === "desecrate_lich" ||
            act.actionId === "desecrate_putrefaction" ||
            (states[i]!.hitMask === goalMask && act.actionId === "annul")) &&
          act.hitProb > 0
        ) {
          const score = act.costEx / act.hitProb;
          if (score < fallbackScore) {
            fallbackScore = score;
            chosen = a;
          }
        }
      }
    }
    if (chosen === -1) {
      const stState = states[i]!;
      const stUsedEss = stState.usedEssence ?? 0;
      const canPadForCrafted =
        enableEssDim &&
        includeEssences &&
        stUsedEss < maxCraftedMods &&
        activeTargets.some((_, k) => (stState.hitMask & (1 << k)) === 0 && (rareEssenceByTarget[k] != null || rareAlloyByTarget[k] != null));
      const canPadForBloodforged =
        enableRefDim &&
        includeForgemarks &&
        chosenBloodvial != null &&
        (hasBloodforgedPoolTiers || targetGroups.some((g, k) => (stState.hitMask & (1 << k)) === 0 && g.startsWith("bloodforged:"))) &&
        stState.reforged !== 1;
      if (canPadForCrafted || canPadForBloodforged) {
        const padIdx = actions.findIndex(
          (a) => a.actionId === "dextral_exaltation" || a.actionId === "sinistral_exaltation" || a.actionId === "exalt",
        );
        if (padIdx !== -1) chosen = padIdx;
      }
    }
    if (chosen === -1) {
      chosen = actions.findIndex((a) => a.actionId === "restart");
    }
    if (chosen === -1) chosen = 0;
    policyIdx[i] = chosen;
  }

  // Reverse topological sweep order for VI fallback
  const sweepOrder = Array.from({ length: M }, (_, i) => i).sort((a, b) => {
    const sa = states[a]!;
    const sb = states[b]!;
    const depthA = popcount(sa.hitMask) + sa.junkP + sa.junkS;
    const depthB = popcount(sb.hitMask) + sb.junkP + sb.junkS;
    return depthB - depthA;
  });

  // Upper-triangular elimination ordering: states 1..M-1 sorted by depth ascending, state 0 last.
  const elimOrder = new Int32Array(M);
  const nonZeroStates = Array.from({ length: M - 1 }, (_, k) => k + 1).sort((a, b) => {
    const sa = states[a]!;
    const sb = states[b]!;
    const depthA = popcount(sa.hitMask) + sa.junkP + sa.junkS;
    const depthB = popcount(sb.hitMask) + sb.junkP + sb.junkS;
    return depthA - depthB;
  });
  for (let k = 0; k < nonZeroStates.length; k++) elimOrder[k] = nonZeroStates[k]!;
  elimOrder[M - 1] = 0;
  const stateToElimPos = new Int32Array(M);
  for (let pos = 0; pos < M; pos++) stateToElimPos[elimOrder[pos]!] = pos;

  const nzCols = new Int32Array(M + 1);
  const xElim = new Float64Array(M);
  let denseMat: Float64Array[] | null = null;

  const evaluatePolicyDense = (pi: Int32Array): Float64Array | null => {
    if (!denseMat) {
      denseMat = new Array(M);
      for (let r = 0; r < M; r++) denseMat[r] = new Float64Array(M + 1);
    }
    const mat = denseMat;
    for (let r = 0; r < M; r++) {
      const i = elimOrder[r]!;
      const row = mat[r]!;
      row.fill(0);
      row[r] = 1;
      const act = actionsByState[i]![pi[i]!]!;
      row[M] = act.costEx;
      const trs = act.transitions;
      for (let t = 0; t < trs.length; t++) {
        const tr = trs[t]!;
        if (tr.toIdx >= 0) {
          const c = stateToElimPos[tr.toIdx]!;
          row[c] = row[c]! - tr.prob;
        }
      }
    }

    for (let col = 0; col < M; col++) {
      let pivot = col;
      let maxVal = Math.abs(mat[col]![col]!);
      for (let row = col + 1; row < M; row++) {
        const v = Math.abs(mat[row]![col]!);
        if (v > maxVal) {
          maxVal = v;
          pivot = row;
        }
      }
      if (maxVal < 1e-12) return null;
      if (pivot !== col) {
        const tmp = mat[col]!;
        mat[col] = mat[pivot]!;
        mat[pivot] = tmp;
      }

      const pRow = mat[col]!;
      const inv = 1 / pRow[col]!;
      pRow[col] = 1;
      let nzCount = 0;
      for (let j = col + 1; j <= M; j++) {
        const val = pRow[j]!;
        if (val !== 0) {
          pRow[j] = val * inv;
          nzCols[nzCount++] = j;
        }
      }

      for (let row = col + 1; row < M; row++) {
        const rRow = mat[row]!;
        const factor = rRow[col]!;
        if (factor === 0) continue;
        rRow[col] = 0;
        for (let k = 0; k < nzCount; k++) {
          const j = nzCols[k]!;
          rRow[j] = rRow[j]! - factor * pRow[j]!;
        }
      }
    }

    for (let row = M - 1; row >= 0; row--) {
      const rRow = mat[row]!;
      let sum = rRow[M]!;
      for (let j = row + 1; j < M; j++) {
        const v = rRow[j]!;
        if (v !== 0) sum -= v * xElim[j]!;
      }
      if (!Number.isFinite(sum) || sum < -1e-6) return null;
      xElim[row] = Math.max(0, sum);
    }

    const outV = new Float64Array(M);
    for (let pos = 0; pos < M; pos++) {
      outV[elimOrder[pos]!] = xElim[pos]!;
    }
    return outV;
  };

  // Reusable sparse CSR workspace for Schur-complement rank-1 restart Gauss-Seidel policy evaluation.
  const gsRowOffsets = new Int32Array(M + 1);
  let gsColIdx = new Int32Array(Math.max(64, M * 6));
  let gsWeight = new Float64Array(Math.max(64, M * 6));
  const gsCost = new Float64Array(M);
  const gsRestart = new Float64Array(M);
  const gsA = new Float64Array(M);
  const gsB = new Float64Array(M);
  const ensureGsCap = (needed: number) => {
    if (needed <= gsColIdx.length) return;
    const nextCap = Math.max(needed, gsColIdx.length * 2);
    const nextCols = new Int32Array(nextCap);
    nextCols.set(gsColIdx);
    gsColIdx = nextCols;
    const nextW = new Float64Array(nextCap);
    nextW.set(gsWeight);
    gsWeight = nextW;
  };

  // Split V = c + P V into (I - P_no0) V = c + r * V[0] so huge restart cycles (p -> 0.0001)
  // are eliminated analytically via V[0] = a[0] / (1 - b[0]), converging in ~1-10 sparse sweeps.
  const evaluatePolicyExact = (pi: Int32Array): Float64Array | null => {
    if (M <= 48) return evaluatePolicyDense(pi);

    let nnz = 0;
    for (let i = 0; i < M; i++) {
      gsRowOffsets[i] = nnz;
      const act = actionsByState[i]![pi[i]!]!;
      const trs = act.transitions;
      let selfProb = 0;
      let restartProb = 0;
      for (let t = 0; t < trs.length; t++) {
        const tr = trs[t]!;
        if (tr.toIdx === i) selfProb += tr.prob;
        else if (tr.toIdx === 0) restartProb += tr.prob;
      }
      const denom = 1 - selfProb;
      if (denom <= 1e-12) return null;
      const invDenom = 1 / denom;
      gsCost[i] = act.costEx * invDenom;
      gsRestart[i] = i === 0 ? 0 : restartProb * invDenom;

      for (let t = 0; t < trs.length; t++) {
        const tr = trs[t]!;
        const j = tr.toIdx;
        if (j > 0 && j !== i && tr.prob !== 0) {
          ensureGsCap(nnz + 1);
          gsColIdx[nnz] = j;
          gsWeight[nnz] = tr.prob * invDenom;
          nnz++;
        }
      }
    }
    gsRowOffsets[M] = nnz;

    const MAX_GS_SWEEPS = 1200;
    const GS_TOL = 1e-9;
    let aConverged = false;
    let bConverged = false;
    let converged = false;
    for (let sweep = 0; sweep < MAX_GS_SWEEPS; sweep++) {
      let maxRelA = 0;
      let maxAbsB = 0;
      for (let s = 0; s < M; s++) {
        const i = sweepOrder[s]!;
        const start = gsRowOffsets[i]!;
        const end = gsRowOffsets[i + 1]!;
        if (!aConverged && !bConverged) {
          let sumA = gsCost[i]!;
          let sumB = gsRestart[i]!;
          for (let k = start; k < end; k++) {
            const j = gsColIdx[k]!;
            const w = gsWeight[k]!;
            sumA += w * gsA[j]!;
            sumB += w * gsB[j]!;
          }
          const da = Math.abs(sumA - gsA[i]!) / (1 + Math.abs(sumA));
          const db = Math.abs(sumB - gsB[i]!);
          if (da > maxRelA) maxRelA = da;
          if (db > maxAbsB) maxAbsB = db;
          gsA[i] = sumA;
          gsB[i] = sumB;
        } else if (!aConverged) {
          let sumA = gsCost[i]!;
          for (let k = start; k < end; k++) {
            sumA += gsWeight[k]! * gsA[gsColIdx[k]!]!;
          }
          const da = Math.abs(sumA - gsA[i]!) / (1 + Math.abs(sumA));
          if (da > maxRelA) maxRelA = da;
          gsA[i] = sumA;
        } else {
          let sumB = gsRestart[i]!;
          for (let k = start; k < end; k++) {
            sumB += gsWeight[k]! * gsB[gsColIdx[k]!]!;
          }
          const db = Math.abs(sumB - gsB[i]!);
          if (db > maxAbsB) maxAbsB = db;
          gsB[i] = sumB;
        }
      }
      if (!aConverged && maxRelA <= GS_TOL) aConverged = true;
      if (!bConverged && maxAbsB <= GS_TOL) bConverged = true;
      if (aConverged && bConverged) {
        converged = true;
        break;
      }
    }

    if (!converged) {
      return evaluatePolicyDense(pi);
    }

    const oneMinusB0 = 1 - gsB[0]!;
    if (!Number.isFinite(oneMinusB0) || oneMinusB0 <= 1e-12) return null;
    const v0 = gsA[0]! / oneMinusB0;
    if (!Number.isFinite(v0) || v0 < -1e-6) return null;
    const outV = new Float64Array(M);
    for (let i = 0; i < M; i++) {
      const val = gsA[i]! + gsB[i]! * v0;
      if (!Number.isFinite(val) || val < -1e-6) return null;
      outV[i] = val < 0 ? 0 : val;
    }
    return outV;
  };

  let V = evaluatePolicyExact(policyIdx);
  if (!V) {
    // Build a strictly acyclic-forward + restart proper policy so I - P is well-conditioned for exact PI.
    const safePolicyIdx = new Int32Array(M);
    for (let i = 0; i < M; i++) {
      const st = states[i]!;
      const curDepth = popcount(st.hitMask) + st.junkP + st.junkS;
      const actions = actionsByState[i]!;
      let chosen = -1;
      let bestScore = Infinity;
      for (let a = 0; a < actions.length; a++) {
        const act = actions[a]!;
        if (
          act.actionId === "restart" ||
          act.actionId === "annul" ||
          act.actionId === "chaos" ||
          act.actionId === "chaos_greater" ||
          act.actionId === "chaos_perfect" ||
          act.actionId === "whittling_chaos" ||
          act.actionId === "sinistral_erasure" ||
          act.actionId === "dextral_erasure" ||
          act.actionId === "essence_perfect" ||
          act.actionId === "transcendent_alloy" ||
          act.actionId === "alloy_rare_replace" ||
          act.actionId === "forgemark_reforge" ||
          act.actionId === "bloodvial_reforge" ||
          act.actionId === "fracture" ||
          act.actionId === "fracture_orb" ||
          act.actionId === "omen_of_light_annul" ||
          act.actionId === "desecrate_putrefaction" ||
          act.hitProb <= 0
        ) {
          continue;
        }
        const strictlyForward = act.transitions.every((tr) => {
          if (tr.toIdx < 0) return true;
          const nxt = states[tr.toIdx]!;
          return popcount(nxt.hitMask) + nxt.junkP + nxt.junkS > curDepth;
        });
        if (!strictlyForward) continue;
        const score = act.costEx / act.hitProb;
        if (score < bestScore) {
          bestScore = score;
          chosen = a;
        }
      }
      if (chosen === -1 && i !== 0) {
        chosen = actions.findIndex((a) => a.actionId === "restart");
      }
      if (chosen === -1) chosen = policyIdx[i]!;
      safePolicyIdx[i] = chosen;
    }
    const safeV = evaluatePolicyExact(safePolicyIdx);
    if (safeV) {
      policyIdx.set(safePolicyIdx);
      V = safeV;
    }
  }
  let piConverged = false;
  let piIterations = 0;
  if (!V) {
    const upperBound = Math.max(100, restartCostEx * 20);
    V = new Float64Array(M).fill(restartCostEx + upperBound);
  } else {
    for (let piIter = 0; piIter < 30; piIter++) {
      if (isOverTimeBudget()) {
        budgetGuardHit = true;
        break;
      }
      piIterations = piIter + 1;
      let changed = false;
      for (let i = 0; i < M; i++) {
        const actions = actionsByState[i]!;
        const curA = policyIdx[i]!;
        let bestA = curA;
        let bestQ = evalQ(i, actions[curA]!, V);
        for (let a = 0; a < actions.length; a++) {
          if (a === curA) continue;
          const q = evalQ(i, actions[a]!, V);
          if (q < bestQ - 1e-9) {
            bestQ = q;
            bestA = a;
          }
        }
        if (bestA !== curA) {
          policyIdx[i] = bestA;
          changed = true;
        }
      }
      if (!changed) {
        piConverged = true;
        break;
      }
      const nextV = evaluatePolicyExact(policyIdx);
      if (!nextV) break;
      V = nextV;
    }
  }

  let iterations = piIterations;
  let maxDelta = piConverged ? 0 : Infinity;
  if (!piConverged) {
    for (let iter = 1; iter <= maxIterations; iter++) {
      if (isOverTimeBudget()) {
        budgetGuardHit = true;
        break;
      }
      iterations = iter;
      maxDelta = 0;
      for (const i of sweepOrder) {
        const actions = actionsByState[i]!;
        let bestQ = Infinity;
        let bestA = 0;
        for (let a = 0; a < actions.length; a++) {
          const q = evalQ(i, actions[a]!, V);
          if (q < bestQ) {
            bestQ = q;
            bestA = a;
          }
        }
        const delta = Math.abs(bestQ - V[i]!);
        if (delta > maxDelta) maxDelta = delta;
        V[i] = bestQ;
        policyIdx[i] = bestA;
      }
      if (maxDelta < tolerance) break;
    }
  }

  const initialRemainingEx = V[0]!;
  const optimalEvEx = initialRemainingEx + restartCostEx;

  // Evaluate Normal -> Transmute* (+ optional Augment*) -> Regal* opening vs Alchemy -> Rare MDP
  let openingComparison: SspOpeningComparison | undefined;
  if (!isFracturedStart && !isTerminalGoal(0, 0, 0) && availP >= 1 && availS >= 1 && n <= 6) {
    const transmuteVariants: Array<{ id: "transmute" | "transmute_greater" | "transmute_perfect"; lever: string; name: string; cost: number; minLvl: number }> = [
      { id: "transmute", lever: "transmute", name: "Orb of Transmutation", cost: prices.transmuteEx, minLvl: 0 },
      ...(input.ilvl >= 44 && (!budgetOnly || prices.greaterTransmuteEx <= 25)
        ? [{ id: "transmute_greater" as const, lever: "transmute_greater", name: "Greater Orb of Transmutation (lvl >= 44)", cost: prices.greaterTransmuteEx, minLvl: 44 }]
        : []),
      ...(input.ilvl >= 70 && !budgetOnly
        ? [{ id: "transmute_perfect" as const, lever: "transmute_perfect", name: "Perfect Orb of Transmutation (lvl >= 70)", cost: prices.perfectTransmuteEx, minLvl: 70 }]
        : []),
    ];
    const augmentVariants: Array<{ id: "augment" | "augment_greater" | "augment_perfect"; lever: string; name: string; cost: number; minLvl: number }> = [
      { id: "augment", lever: "augment", name: "Orb of Augmentation", cost: prices.augmentEx, minLvl: 0 },
      ...(input.ilvl >= 44 && (!budgetOnly || prices.greaterAugmentEx <= 25)
        ? [{ id: "augment_greater" as const, lever: "augment_greater", name: "Greater Orb of Augmentation (lvl >= 44)", cost: prices.greaterAugmentEx, minLvl: 44 }]
        : []),
      ...(input.ilvl >= 70 && !budgetOnly
        ? [{ id: "augment_perfect" as const, lever: "augment_perfect", name: "Perfect Orb of Augmentation (lvl >= 70)", cost: prices.perfectAugmentEx, minLvl: 70 }]
        : []),
    ];
    const regalVariants: Array<{ id: string; lever: string; name: string; cost: number }> = [
      { id: "regal", lever: "regal", name: "Regal Orb", cost: prices.regalEx },
      ...(!budgetOnly || prices.greaterRegalEx <= 25
        ? [{ id: "regal_greater", lever: "regal_greater", name: "Greater Regal Orb (lvl >= 35)", cost: prices.greaterRegalEx }]
        : []),
      ...(!budgetOnly
        ? [{ id: "regal_perfect", lever: "regal_perfect", name: "Perfect Regal Orb (lvl >= 50)", cost: prices.perfectRegalEx }]
        : []),
    ];

    const lookupRareV = (hm: number, jp: number, js: number, bhw: 0 | 1): number => {
      if (isTerminalGoal(hm, jp, js)) return 0;
      const dims = normalizeStateDims(hm, jp, js, 0, 0, 0, 0, bhw);
      const rIdx = stateIndex.get(sspStateKey(hm, jp, js, dims.ue, dims.rf, dims.hd, dims.fl, dims.bhw));
      return rIdx != null ? V![rIdx]! : Infinity;
    };

    const bestRegalEV = (hm: number, jp: number, js: number, bhw: 0 | 1): { ev: number; regalName: string } => {
      if (isTerminalGoal(hm, jp, js)) return { ev: 0, regalName: "Regal Orb" };
      const { hitP, hitS } = hitCountsForMask(hm);
      const op = availP - hitP - jp;
      const os = availS - hitS - js;
      if (op + os <= 0) return { ev: Infinity, regalName: "Regal Orb" };
      let bestEv = Infinity;
      let bestName = "Regal Orb";
      for (const rv of regalVariants) {
        const draw = getSingleDraw(hm, op, os, rv.lever, null, null, bhw === 1, false, jp, js);
        if (draw.outcomes.length === 0) continue;
        let q = rv.cost + draw.extraCostEx;
        for (const o of draw.outcomes) {
          const nxt = applyOutcome(hm, jp, js, o, bhw, 0);
          const fut = lookupRareV(nxt.hitMask, nxt.junkP, nxt.junkS, nxt.bhw);
          if (!Number.isFinite(fut)) {
            q = Infinity;
            break;
          }
          q += o.prob * fut;
        }
        if (q < bestEv) {
          bestEv = q;
          bestName = rv.name;
        }
      }
      return { ev: bestEv, regalName: bestName };
    };

    const alchemyBaselineEvEx = restart3To1Summary.effectiveBaseCostEx + prices.alchemyEx + initialRemainingEx;
    let bestMagicEv = Infinity;
    let bestTm = transmuteVariants[0]!;
    let bestAug: (typeof augmentVariants)[number] | null = null;
    let bestRegalName = "Regal Orb";
    let bestTmHitProb = 0;
    let bestAugHitProb: number | null = null;

    for (const tm of transmuteVariants) {
      if (input.ilvl < tm.minLvl) continue;
      const tmDraw = getSingleDraw(0, Math.min(1, availP), Math.min(1, availS), tm.lever, null, null, false, false);
      const hitOuts = tmDraw.outcomes.filter((o) => o.kind >= 0);
      const pTmHit = hitOuts.reduce((s, o) => s + o.prob, 0);
      if (pTmHit <= 1e-12) continue;

      let directContEv = 0;
      let regalChoiceAfterDirect = "Regal Orb";
      let augContEv = 0;
      let chosenAugForTm: (typeof augmentVariants)[number] | null = null;
      let bestAugHitP = 0;
      let regalChoiceAfterAug = "Regal Orb";

      for (const ho of hitOuts) {
        const nextHm = 1 << ho.kind;
        const share = ho.prob / pTmHit;
        const directR = bestRegalEV(nextHm, 0, 0, 0);
        const totalDirectStep = directR.ev + (ho.extraCostEx ?? 0);
        directContEv += share * totalDirectStep;
        regalChoiceAfterDirect = directR.regalName;

        if (isTerminalGoal(nextHm, 0, 0)) {
          augContEv += share * (ho.extraCostEx ?? 0);
          continue;
        }

        const sideP = targetSides[ho.kind] === "prefix" ? 1 : 0;
        const openMagicP = Math.max(0, 1 - sideP);
        const openMagicS = Math.max(0, 1 - (1 - sideP));
        if (openMagicP + openMagicS > 0 && (openMagicP > 0 ? availP - sideP >= 1 : availS - (1 - sideP) >= 1)) {
          let bestKAugEv = totalDirectStep;
          for (const aug of augmentVariants) {
            if (input.ilvl < aug.minLvl) continue;
            const augDraw = getSingleDraw(nextHm, openMagicP, openMagicS, aug.lever, null, null, false, false);
            if (augDraw.outcomes.length === 0) continue;
            const pAugHitK = augDraw.outcomes.filter((ao) => ao.kind >= 0).reduce((s, ao) => s + ao.prob, 0);
            let qAug = aug.cost + augDraw.extraCostEx;
            let augRegalName = directR.regalName;
            for (const ao of augDraw.outcomes) {
              const nxt = applyOutcome(nextHm, 0, 0, ao, 0, 0);
              const rr = bestRegalEV(nxt.hitMask, nxt.junkP, nxt.junkS, nxt.bhw);
              qAug += ao.prob * rr.ev;
              if (ao.kind >= 0) augRegalName = rr.regalName;
            }
            if (qAug + (ho.extraCostEx ?? 0) < bestKAugEv) {
              bestKAugEv = qAug + (ho.extraCostEx ?? 0);
              chosenAugForTm = aug;
              bestAugHitP = pAugHitK;
              regalChoiceAfterAug = augRegalName;
            }
          }
          augContEv += share * bestKAugEv;
        } else {
          augContEv += share * totalDirectStep;
        }
      }

      const useAug = chosenAugForTm != null && augContEv < directContEv - 1e-6;
      const chosenCont = useAug ? augContEv : directContEv;
      const candEv = (restart3To1Summary.effectiveBaseCostEx + tm.cost) / pTmHit + chosenCont;
      if (candEv < bestMagicEv) {
        bestMagicEv = candEv;
        bestTm = tm;
        bestAug = useAug ? chosenAugForTm : null;
        bestRegalName = useAug ? regalChoiceAfterAug : regalChoiceAfterDirect;
        bestTmHitProb = pTmHit;
        bestAugHitProb = useAug ? bestAugHitP : null;
      }
    }

    if (Number.isFinite(bestMagicEv)) {
      const bestOpening: "alchemy" | "normal_magic_rare" =
        bestMagicEv < alchemyBaselineEvEx - 1e-6 ? "normal_magic_rare" : "alchemy";
      const savingsEx = Math.max(0, alchemyBaselineEvEx - bestMagicEv);
      const openMechs: string[] = [];
      if (bestOpening === "normal_magic_rare") {
        if (bestTm.id !== "transmute") openMechs.push(bestTm.id);
        if (bestAug && bestAug.id !== "augment") openMechs.push(bestAug.id);
      }
      openingComparison = {
        alchemyEvEx: Math.round(alchemyBaselineEvEx * 100) / 100,
        magicToRareEvEx: Math.round(bestMagicEv * 100) / 100,
        bestOpening,
        savingsEx: Math.round(savingsEx * 100) / 100,
        recommendedTransmute: bestTm.name,
        recommendedAugment: bestAug?.name ?? null,
        recommendedRegal: bestRegalName,
        transmuteHitProb: Math.round(bestTmHitProb * 1_000_000) / 1_000_000,
        augmentHitProb: bestAugHitProb != null ? Math.round(bestAugHitProb * 1_000_000) / 1_000_000 : null,
        mechanicsUsed: openMechs,
        summary:
          bestOpening === "normal_magic_rare"
            ? `Normal -> Magic -> Rare opening wins (${Math.round(bestMagicEv)} ex vs ${Math.round(alchemyBaselineEvEx)} ex Alchemy baseline, saves ${Math.round(savingsEx)} ex): ${bestTm.name}${bestAug ? ` -> ${bestAug.name}` : ""} -> ${bestRegalName}.`
            : `Orb of Alchemy opening wins (${Math.round(alchemyBaselineEvEx)} ex vs ${Math.round(bestMagicEv)} ex ${bestTm.name}${bestAug ? ` -> ${bestAug.name}` : ""} -> ${bestRegalName}).`,
      };
    }
  }

  // Build final policy map + flat numeric policyByIdx for zero-allocation Monte Carlo
  const policy: Record<string, SspPolicyEntry> = {};
  const policyByIdx: SspPolicyByIdxEntry[] = new Array(M);
  const chosenActionByStateKey = new Map<string, ActionSpec>();
  let restartStatesCount = 0;

  const stateKeyOf = (st: Pick<SspState, "hitMask" | "junkP" | "junkS" | "usedEssence" | "reforged" | "hasDesecrated" | "fracturedLocked" | "blockedHighWeight">) =>
    sspStateKey(
      st.hitMask,
      st.junkP,
      st.junkS,
      st.usedEssence,
      st.reforged,
      st.hasDesecrated,
      st.fracturedLocked,
      st.blockedHighWeight,
    );

  for (let i = 0; i < M; i++) {
    const st = states[i]!;
    const actions = actionsByState[i]!;
    let bestNonRestartIdx = -1;
    let bestNonRestartQ = Infinity;
    let restartActionIdx = -1;
    let restartQ = Infinity;

    for (let a = 0; a < actions.length; a++) {
      const act = actions[a]!;
      const q = evalQ(i, act, V);
      if (act.actionId === "restart") {
        restartActionIdx = a;
        restartQ = q;
      } else if (q < bestNonRestartQ) {
        bestNonRestartQ = q;
        bestNonRestartIdx = a;
      }
    }

    const { hitP, hitS } = hitCountsForMask(st.hitMask);
    const openSlots = availP - hitP - st.junkP + (availS - hitS - st.junkS);

    let chosenIdx: number;
    let chosenQ: number;
    if (bestNonRestartIdx === -1) {
      chosenIdx = restartActionIdx;
      chosenQ = restartQ;
    } else if (restartActionIdx !== -1 && (restartQ < bestNonRestartQ - 1e-9 || (openSlots === 0 && restartQ <= bestNonRestartQ + 1e-9))) {
      chosenIdx = restartActionIdx;
      chosenQ = restartQ;
    } else {
      chosenIdx = bestNonRestartIdx;
      chosenQ = bestNonRestartQ;
    }

    const chosen = actions[chosenIdx]!;
    const shouldRestart = chosen.actionId === "restart";
    if (shouldRestart) restartStatesCount++;

    const hitCount = popcount(st.hitMask);
    const entryPrematureLockWarning =
      chosen.actionId === "forgemark_reforge" && hitCount < minTargetsBeforeLock
        ? `Premature lock warning: reforging with only ${hitCount} target(s) below recommended minimum (${minTargetsBeforeLock}) uses the item's single Varric's Reforging Bench slot early.`
        : undefined;

    policyByIdx[i] = {
      costEx: chosen.costEx,
      transitions: chosen.transitions.map((t) => ({ toIdx: t.toIdx, prob: t.prob })),
    };

    const stKey = stateKeyOf(st);
    chosenActionByStateKey.set(stKey, chosen);
    policy[stKey] = {
      state: st,
      actionId: chosen.actionId,
      action: chosen.action,
      costEx: chosen.costEx,
      expectedRemainingEx: chosenQ,
      bestContinueEx: bestNonRestartQ,
      hitProb: chosen.hitProb,
      shouldRestart,
      transitions: chosen.transitions.map((t) => ({
        hitMask: t.hitMask,
        junkP: t.junkP,
        junkS: t.junkS,
        ...(t.usedEssence && t.usedEssence > 0 ? { usedEssence: t.usedEssence } : {}),
        ...(t.reforged === 1 ? { reforged: 1 } : {}),
        ...(t.hasDesecrated === 1 ? { hasDesecrated: 1 } : {}),
        ...(t.fracturedLocked === 1 ? { fracturedLocked: 1 } : {}),
        ...(t.blockedHighWeight === 1 ? { blockedHighWeight: 1 } : {}),
        ...(t.exclusivePool ? { exclusivePool: t.exclusivePool } : {}),
        prob: t.prob,
      })),
      ...(chosen.exclusivePool ? { exclusivePool: chosen.exclusivePool } : {}),
      ...(entryPrematureLockWarning ? { prematureLockWarning: entryPrematureLockWarning } : {}),
    };
  }

  // Extract principal hit path starting from (0, 0, 0)
  const principalPath: SspPrincipalStep[] = [];
  let cur: SspState = { hitMask: 0, junkP: 0, junkS: 0 };
  const visitedPrincipal = new Set<string>();
  const maxPrincipalSteps = n + 8;
  for (let stepNum = 1; stepNum <= maxPrincipalSteps && !isTerminalGoal(cur.hitMask, cur.junkP, cur.junkS); stepNum++) {
    const curKey = stateKeyOf(cur);
    if (visitedPrincipal.has(curKey)) break;
    visitedPrincipal.add(curKey);

    const entry = policy[curKey];
    if (!entry) break;
    const rawChosen = chosenActionByStateKey.get(curKey);

    const destRemainingEv = (tr: SspTransition): number =>
      isTerminalGoal(tr.hitMask, tr.junkP, tr.junkS)
        ? 0
        : (policy[stateKeyOf(tr)]?.expectedRemainingEx ?? Infinity);

    let hitTransitions = entry.transitions
      .filter((tr) => (tr.hitMask & cur.hitMask) === cur.hitMask && (tr.hitMask & ~cur.hitMask) !== 0)
      .sort((a, b) => destRemainingEv(a) - destRemainingEv(b) || b.prob - a.prob || a.hitMask - b.hitMask);
    if (hitTransitions.length === 0) {
      hitTransitions = entry.transitions
        .filter((tr) => (tr.hitMask & ~cur.hitMask) !== 0)
        .sort((a, b) => destRemainingEv(a) - destRemainingEv(b) || b.prob - a.prob || a.hitMask - b.hitMask);
    }

    let bestHit = hitTransitions[0];
    let isCleanupStep = false;
    let isSetupStep = false;
    if (!bestHit) {
      const curJunk = cur.junkP + cur.junkS;
      const cleanupTransitions = entry.transitions
        .filter((tr) => tr.hitMask === cur.hitMask && (tr.junkP + tr.junkS < curJunk || (cur.hasDesecrated === 1 && tr.hasDesecrated !== 1)))
        .sort((a, b) => b.prob - a.prob);
      bestHit = cleanupTransitions[0];
      if (bestHit) {
        isCleanupStep = true;
      } else {
        const setupTransitions = entry.transitions
          .filter((tr) => tr.hitMask === cur.hitMask && destRemainingEv(tr) < entry.expectedRemainingEx - 1e-6)
          .sort((a, b) => destRemainingEv(a) - destRemainingEv(b) || b.prob - a.prob);
        bestHit = setupTransitions[0];
        if (!bestHit) break;
        isSetupStep = true;
      }
    }

    const gainedMask = bestHit.hitMask & ~cur.hitMask;
    const targetLabels: string[] = [];
    for (let k = 0; k < n; k++) {
      if ((gainedMask & (1 << k)) !== 0) targetLabels.push(activeTargets[k]!);
    }

    const perTargetHitProbs: Record<string, number> = {};
    let hitCapableTargets = 0;
    for (let k = 0; k < n; k++) {
      if ((cur.hitMask & (1 << k)) !== 0) continue;
      let pK = 0;
      for (const tr of entry.transitions) {
        if ((tr.hitMask & (1 << k)) !== 0 && (tr.hitMask & cur.hitMask) === cur.hitMask) {
          pK += tr.prob;
        }
      }
      if (pK > 0) {
        hitCapableTargets++;
        perTargetHitProbs[activeTargets[k]!] = Math.round(pK * 1_000_000) / 1_000_000;
      }
    }
    const primaryTargetHitProb =
      targetLabels.length > 0
        ? Math.round(
            entry.transitions
              .filter((tr) => (tr.hitMask & gainedMask) === gainedMask && (tr.hitMask & cur.hitMask) === cur.hitMask)
              .reduce((s, tr) => s + tr.prob, 0) * 1_000_000,
          ) / 1_000_000
        : undefined;

    const missTransitions = isCleanupStep
      ? entry.transitions
          .filter((tr) => tr.hitMask !== cur.hitMask || tr.junkP + tr.junkS >= cur.junkP + cur.junkS)
          .sort((a, b) => b.prob - a.prob)
      : entry.transitions
          .filter((tr) => tr.hitMask === cur.hitMask || (tr.hitMask & cur.hitMask) !== cur.hitMask)
          .sort((a, b) => b.prob - a.prob);
    const bestMiss = missTransitions[0] ?? null;

    let onMissAction = isCleanupStep
      ? "Guaranteed cleanup — unwanted mod stripped"
      : "Guaranteed hit — no miss branch";
    let onMissState: SspState | null = null;
    if (bestMiss) {
      onMissState = {
        hitMask: bestMiss.hitMask,
        junkP: bestMiss.junkP,
        junkS: bestMiss.junkS,
        ...(bestMiss.usedEssence && bestMiss.usedEssence > 0 ? { usedEssence: bestMiss.usedEssence } : {}),
        ...(bestMiss.reforged === 1 ? { reforged: 1 } : {}),
        ...(bestMiss.hasDesecrated === 1 ? { hasDesecrated: 1 } : {}),
        ...(bestMiss.fracturedLocked === 1 ? { fracturedLocked: 1 } : {}),
        ...(bestMiss.blockedHighWeight === 1 ? { blockedHighWeight: 1 } : {}),
      };
      const missPolicy = policy[stateKeyOf(bestMiss)];
      if (missPolicy) {
        if (missPolicy.shouldRestart) {
          onMissAction = Number.isFinite(missPolicy.bestContinueEx)
            ? `Restart on fresh base (remaining EV ${Math.round(missPolicy.bestContinueEx)} ex > ${Math.round(optimalEvEx)} ex fresh start)`
            : `Restart on fresh base (slots full — ${Math.round(optimalEvEx)} ex fresh start)`;
        } else {
          onMissAction = `${missPolicy.action} (remaining EV ${Math.round(missPolicy.expectedRemainingEx)} ex vs ${Math.round(optimalEvEx)} ex restart)`;
        }
      }
    }

    const onHitState: SspState = {
      hitMask: bestHit.hitMask,
      junkP: bestHit.junkP,
      junkS: bestHit.junkS,
      ...(bestHit.usedEssence && bestHit.usedEssence > 0 ? { usedEssence: bestHit.usedEssence } : {}),
      ...(bestHit.reforged === 1 ? { reforged: 1 } : {}),
      ...(bestHit.hasDesecrated === 1 ? { hasDesecrated: 1 } : {}),
      ...(bestHit.fracturedLocked === 1 ? { fracturedLocked: 1 } : {}),
      ...(bestHit.blockedHighWeight === 1 ? { blockedHighWeight: 1 } : {}),
    };
    const isDeterministicAction =
      isCleanupStep ||
      isSetupStep ||
      ((entry.actionId === "essence_greater" ||
        entry.actionId === "essence_perfect" ||
        entry.actionId === "transcendent_alloy" ||
        entry.actionId === "alloy_rare_replace") &&
        entry.hitProb >= 1) ||
      entry.actionId === "forgemark_reforge" ||
      entry.actionId === "bloodvial_reforge";
    const isUnionStep = !isDeterministicAction && hitCapableTargets > 1;
    const stepAction = isSetupStep
      ? entry.actionId === "fracture_orb" || entry.actionId === "fracture"
        ? `${entry.action} (lock 1 of >= 4 non-Desecrated modifiers)`
        : `${entry.action} (pad mod for Crystallisation)`
      : isDeterministicAction
        ? entry.action
        : isUnionStep
          ? `${entry.action} for any remaining target (union) [principal hit: "${targetLabels.join(" + ")}"]`
          : `${entry.action} for "${targetLabels.join(" + ")}"`;

    const curIdx = stateIndex.get(curKey);
    const curActions = curIdx != null ? actionsByState[curIdx] : undefined;
    const rejectedAlternatives: SspRejectedAlternative[] = [];
    if (curIdx != null && curActions && curActions.length > 1) {
      const chosenQ = entry.expectedRemainingEx;
      const alts = curActions
        .filter((a) => a !== rawChosen && a.actionId !== "restart")
        .map((a) => ({ a, q: evalQ(curIdx, a, V) }))
        .filter((x) => Number.isFinite(x.q))
        .sort((x, y) => x.q - y.q)
        .slice(0, 3);
      for (const { a, q } of alts) {
        const diff = Math.round((q - chosenQ) * 10) / 10;
        rejectedAlternatives.push({
          action: a.action,
          costEx: Math.round(a.costEx * 10) / 10,
          hitProb: Math.round(a.hitProb * 10000) / 10000,
          expectedRemainingEx: Math.round(q * 10) / 10,
          reason: diff > 0 ? `+${diff} ex higher EV` : diff < 0 ? `${diff} ex (within tolerance)` : "Same EV",
        });
      }
    }

    const priceBreakdown: Record<string, number> = {};
    const addPricePart = (k: string, v: number) => {
      if (Number.isFinite(v) && v > 0) priceBreakdown[k] = Math.round(v * 100) / 100;
    };
    const actLower = entry.action.toLowerCase();
    if (actLower.includes("perfect exalted")) addPricePart("perfect_exalt_ex", prices.perfectExaltEx);
    else if (actLower.includes("greater exalted")) addPricePart("greater_exalt_ex", prices.greaterExaltEx);
    else if (actLower.includes("exalted orb") || entry.actionId === "exalt") addPricePart("exalt_ex", prices.exaltEx);
    if (actLower.includes("perfect chaos")) addPricePart("perfect_chaos_ex", prices.perfectChaosEx);
    else if (actLower.includes("greater chaos")) addPricePart("greater_chaos_ex", prices.greaterChaosEx);
    else if (actLower.includes("chaos orb")) addPricePart("chaos_ex", prices.chaosEx);
    if (actLower.includes("sinistral exaltation")) addPricePart("sinistral_exaltation_ex", prices.sinistralExaltEx);
    if (actLower.includes("dextral exaltation")) addPricePart("dextral_exaltation_ex", prices.dextralExaltEx);
    if (actLower.includes("greater exaltation")) addPricePart("greater_exaltation_ex", prices.greaterExaltOmenEx);
    if (actLower.includes("catalysing exaltation")) addPricePart("catalysing_exaltation_ex", prices.catalysingEx);
    if (actLower.includes("whittling")) addPricePart("whittling_ex", prices.whittlingEx);
    if (actLower.includes("sinistral erasure")) addPricePart("sinistral_erasure_ex", prices.sinistralErasureEx);
    if (actLower.includes("dextral erasure")) addPricePart("dextral_erasure_ex", prices.dextralErasureEx);
    if (actLower.includes("sinistral annulment")) addPricePart("sinistral_annulment_ex", prices.sinistralAnnulEx);
    if (actLower.includes("dextral annulment")) addPricePart("dextral_annulment_ex", prices.dextralAnnulEx);
    if (actLower.includes("orb of annulment")) addPricePart("annul_ex", prices.annulEx);
    if (actLower.includes("sinistral crystallisation")) addPricePart("sinistral_crystallisation_ex", prices.sinistralCrystallisationEx);
    if (actLower.includes("dextral crystallisation")) addPricePart("dextral_crystallisation_ex", prices.dextralCrystallisationEx);
    if (actLower.includes("fracturing orb")) addPricePart("fracturing_orb_ex", prices.fractureOrbEx);
    if (actLower.includes("abyssal echoes")) addPricePart("abyssal_echoes_ex", prices.abyssalEchoesEx);
    if (actLower.includes("omen of light")) addPricePart("omen_of_light_ex", prices.omenOfLightEx);
    if (Object.keys(priceBreakdown).length === 0 && entry.costEx > 0) {
      priceBreakdown.step_currency_ex = Math.round(entry.costEx * 100) / 100;
    }

    let matchingWeight: number | undefined;
    let totalPoolWeight: number | undefined;
    if (targetLabels.length > 0 && !isCleanupStep && !isSetupStep) {
      const { hitP: curHitP, hitS: curHitS } = hitCountsForMask(cur.hitMask);
      const curOpenP = Math.max(0, availP - curHitP - cur.junkP);
      const curOpenS = Math.max(0, availS - curHitS - cur.junkS);
      const leverForOdds =
        entry.actionId === "exalt_perfect" || actLower.includes("perfect exalted")
          ? "exalt_perfect"
          : entry.actionId === "exalt_greater" || actLower.includes("greater exalted")
            ? "exalt_greater"
            : actLower.includes("perfect chaos")
              ? "chaos_perfect"
              : actLower.includes("greater chaos")
                ? "chaos_greater"
                : actLower.includes("chaos orb")
                  ? "chaos"
                  : entry.actionId === "desecrate" || entry.actionId === "desecrate_lich"
                    ? actLower.includes("ancient")
                      ? "ancient_bone"
                      : "preserved_bone"
                    : "exalt";
      const omensForOdds: string[] = [];
      if (actLower.includes("sinistral exaltation")) omensForOdds.push("sinistral_exaltation");
      if (actLower.includes("dextral exaltation")) omensForOdds.push("dextral_exaltation");
      if (actLower.includes("sinistral necromancy")) omensForOdds.push("sinistral_necromancy");
      if (actLower.includes("dextral necromancy")) omensForOdds.push("dextral_necromancy");
      if (actLower.includes("abyssal echoes")) omensForOdds.push("abyssal_echoes");
      const existingGroupsForStep = [...fracInfo.blockedGroups];
      for (let k = 0; k < n; k++) {
        if ((cur.hitMask & (1 << k)) !== 0) existingGroupsForStep.push(targetGroups[k]!);
      }
      if (
        entry.actionId !== "essence_greater" &&
        entry.actionId !== "essence_perfect" &&
        entry.actionId !== "transcendent_alloy" &&
        entry.actionId !== "alloy_rare_replace" &&
        entry.actionId !== "forgemark_reforge" &&
        entry.actionId !== "bloodvial_reforge"
      ) {
        const probeOdds = computeCraftOdds({
          pool: input.pool,
          ilvl: input.ilvl,
          target: targetLabels[0]!,
          lever: leverForOdds,
          omens: omensForOdds,
          existingGroups: existingGroupsForStep,
          openPrefixes: leverForOdds.includes("chaos") ? Math.max(curOpenP, cur.junkP > 0 ? 1 : 0) : curOpenP,
          openSuffixes: leverForOdds.includes("chaos") ? Math.max(curOpenS, cur.junkS > 0 ? 1 : 0) : curOpenS,
          skipWarnings: true,
        });
        if (probeOdds.totalPoolWeight > 0) {
          matchingWeight = probeOdds.targetWeight;
          totalPoolWeight = probeOdds.totalPoolWeight;
        }
      }
    }

    const stepHitProb = (isCleanupStep || isSetupStep) && entry.hitProb <= 0 ? bestHit.prob : entry.hitProb;
    principalPath.push({
      step: stepNum,
      state: cur,
      actionId: entry.actionId,
      action: stepAction,
      targetLabels,
      costEx: entry.costEx,
      hitProb: stepHitProb,
      ...(isUnionStep ? { isUnionStep: true } : {}),
      ...(primaryTargetHitProb !== undefined ? { primaryTargetHitProb } : {}),
      ...(Object.keys(perTargetHitProbs).length > 0 ? { perTargetHitProbs } : {}),
      expectedRemainingEx: entry.expectedRemainingEx,
      onHitState,
      onMissState,
      onMissAction,
      ...(rawChosen?.notesHint ? { notesHint: rawChosen.notesHint } : {}),
      ...(matchingWeight !== undefined ? { matchingWeight } : {}),
      ...(totalPoolWeight !== undefined ? { totalPoolWeight } : {}),
      ...(Object.keys(priceBreakdown).length > 0 ? { priceBreakdown } : {}),
      ...(rejectedAlternatives.length > 0 ? { rejectedAlternatives } : {}),
    });

    cur = onHitState;
  }

  if (principalPath.length === 0) return null;

  // Collect reachable optimal-policy mechanics (principal path first, then BFS over reachable states)
  const mechanicsSet = new Set<string>();
  const usedAlloyIds = new Set<string>();
  let usedDesecratedEstimate = false;
  let usedDesecratedMixedWeights = false;
  let usedProvisionalFlux = false;

  const collectExtraMechs = (stKey: string) => {
    const rawAct = chosenActionByStateKey.get(stKey);
    if (!rawAct?.extraMechanics) return;
    for (const em of rawAct.extraMechanics) {
      if (em.startsWith("alloy:")) {
        usedAlloyIds.add(em.slice(6));
      } else if (em === "desecrated_uniform_estimate") {
        usedDesecratedEstimate = true;
      } else if (em === "desecrated_mixed_weight_estimate") {
        usedDesecratedMixedWeights = true;
      } else if (em === "flux_provisional") {
        usedProvisionalFlux = true;
      } else {
        mechanicsSet.add(em);
      }
    }
  };

  for (const step of principalPath) {
    if (step.actionId !== "restart") {
      mechanicsSet.add(step.actionId);
      collectExtraMechs(stateKeyOf(step.state));
    }
  }

  let prematureLockWarning: string | undefined;
  const bfsVisited = new Set<string>();
  const startKey = sspStateKey(0, 0, 0);
  const bfsQueue: string[] = [startKey];
  bfsVisited.add(startKey);

  while (bfsQueue.length > 0) {
    const key = bfsQueue.shift()!;
    const entry = policy[key];
    if (!entry) continue;
    if (entry.actionId !== "restart") {
      mechanicsSet.add(entry.actionId);
      collectExtraMechs(key);
    }
    if (entry.prematureLockWarning && !prematureLockWarning) {
      prematureLockWarning = entry.prematureLockWarning;
    }
    for (const tr of entry.transitions) {
      if (isTerminalGoal(tr.hitMask, tr.junkP, tr.junkS) || tr.prob <= 1e-12) continue;
      const nextKey = stateKeyOf(tr);
      if (!bfsVisited.has(nextKey)) {
        bfsVisited.add(nextKey);
        bfsQueue.push(nextKey);
      }
    }
  }

  if (openingComparison?.bestOpening === "normal_magic_rare") {
    for (const om of openingComparison.mechanicsUsed) {
      mechanicsSet.add(om);
    }
  }

  for (const inf of runeSetup.activeInfluences) {
    mechanicsSet.add(`rune_influence:${inf}`);
  }
  if (input.serleTriumph) {
    mechanicsSet.add("serle_triumph");
  }
  if (input.astridCreativityEnabled) {
    mechanicsSet.add("astrid_creativity");
  }

  const mechanicsUsed = [...mechanicsSet];
  let fracturingComparison: SspFracturingComparison | undefined;
  const usedFractureOrb = mechanicsSet.has("fracture_orb") || mechanicsSet.has("fracture");
  if (
    !isFracturedStart &&
    includeFracturingOrb &&
    !budgetOnly &&
    maxP + maxS >= 4 &&
    !input.skipFracturingComparison &&
    (usedFractureOrb || prices.baseEx >= 50 || optimalEvEx >= prices.fractureOrbEx)
  ) {
    let bestFractureState: SspFracturingComparison["bestFractureState"];
    if (usedFractureOrb) {
      for (const key of bfsVisited) {
        const entry = policy[key];
        if (!entry || (entry.actionId !== "fracture_orb" && entry.actionId !== "fracture")) continue;
        const keeperCount = popcount(entry.state.hitMask);
        const nonDesecratedMods = keeperCount + entry.state.junkP + entry.state.junkS - (entry.state.hasDesecrated === 1 ? 1 : 0);
        if (
          !bestFractureState ||
          entry.expectedRemainingEx < bestFractureState.expectedRemainingEx ||
          (entry.expectedRemainingEx === bestFractureState.expectedRemainingEx && entry.hitProb > bestFractureState.lockProb)
        ) {
          bestFractureState = {
            stateKey: key,
            nonDesecratedMods,
            keeperCount,
            lockProb: Math.round(entry.hitProb * 1_000_000) / 1_000_000,
            expectedRemainingEx: Math.round(entry.expectedRemainingEx * 10) / 10,
          };
        }
      }
    }

    const withoutFrac = usedFractureOrb
      ? solveCraftSspMdp({
          ...input,
          includeFracturingOrb: false,
          skipFracturingComparison: true,
        })
      : null;
    const withEv = Math.round(optimalEvEx * 10) / 10;
    const withoutEv = withoutFrac ? Math.round(withoutFrac.optimalEvEx * 10) / 10 : withEv;
    const savingsEx = Math.max(0, Math.round((withoutEv - withEv) * 10) / 10);
    const recommended = usedFractureOrb && savingsEx > 0.01;
    const lockPct = bestFractureState ? (bestFractureState.lockProb * 100).toFixed(1) : "25.0";
    const modCount = bestFractureState?.nonDesecratedMods ?? 4;
    const fracCost = Math.round(prices.fractureOrbEx * 10) / 10;
    const summary = recommended
      ? `Mid-craft Fracturing Orb at ${modCount} non-Desecrated modifiers (${lockPct}% lock chance) cuts EV from ${withoutEv} ex to ${withEv} ex (saves ${savingsEx} ex; ${fracCost} ex per orb).`
      : `Continuing without Fracturing Orb (${withEv} ex EV) beats Fracturing at ${fracCost} ex per orb.`;

    fracturingComparison = {
      withFracturingEvEx: withEv,
      withoutFracturingEvEx: withoutEv,
      savingsEx,
      recommended,
      fractureCostEx: fracCost,
      ...(bestFractureState ? { bestFractureState } : {}),
      summary,
    };
  }

  const provisionalNotes: string[] = [];
  if (fracturingComparison?.recommended) {
    provisionalNotes.push(`Mid-craft Fracturing Orb: ${fracturingComparison.summary}`);
  }
  if (includeForgemarks) {
    provisionalNotes.push(
      `Conquerors 1.0 Varric's Reforging Bench: 1-time Reforge per item using N Forgemarks (N * forgemarkEx for N marked mods; replacement mods become Fractured; Desecrated mods cannot be fractured) optionally combined with 1 suffix-only Bloodvial (minModLevel 65, max 1 per item; draws from exclusive bloodforged suffix pool; provisional uniform estimate (~70 Bloodforged suffixes across 4 Bloodvials; ~15–20 per vial)); market currency prices remain provisional (preserveLockedProb=${preserveLockedProb.toFixed(2)}). ${BLOODFORGED_POOL_NOTE}`,
    );
  }
  if (runeSetup.requiredRunes.length > 0) {
    for (const r of runeSetup.requiredRunes) {
      const rCost = getCraftingRunePriceEx(r.runeName, r.fallbackPriceEx, input.prices);
      provisionalNotes.push(
        `Socket ${r.runeName} (Socket-bound, Limited to: 1 — unlocks ${r.influence} modifiers; consumes 1 augment socket; ~${Math.round(rCost * 10) / 10} ex).`,
      );
    }
  }
  for (const conflict of runeSetup.analysis.conflicts) {
    provisionalNotes.push(conflict);
  }
  if (input.serleTriumph) {
    const serlePrice = Math.round(
      getCraftingRunePriceEx(SERLE_TRIUMPH_SPEC.runeName, SERLE_TRIUMPH_SPEC.fallbackPriceEx, input.prices) * 10,
    ) / 10;
    provisionalNotes.push(
      serleTriumphAutoEnabled
        ? `Serle's Triumph auto-enabled (Socket-bound, Limited to: 1 — +1 Suffix Modifier allowed, raising max suffixes to 4; consumes 1 augment socket; ~${serlePrice} ex).`
        : "Serle's Triumph active: socket-bound rune raises max suffixes to 4 (+1 Suffix Modifier allowed).",
    );
  }
  for (const aldurNote of computeAldurStrategyNotes(input.pool, input.ilvl, input.targets, input.prices)) {
    provisionalNotes.push(aldurNote);
  }
  if (input.astridCreativityEnabled) {
    const remainingAffixesAfterTargets = Math.max(0, availP - totalTargetP) + Math.max(0, availS - totalTargetS);
    const benchSlots = Math.min(2, remainingAffixesAfterTargets);
    provisionalNotes.push(
      `Astrid's Creativity enabled: Socket-bound (Limited to: 1) — raises crafted modifier capacity to 2 (${benchSlots} crafted slot(s) usable across ${Math.max(0, availP - totalTargetP)}P/${Math.max(0, availS - totalTargetS)}S remaining open after targets); cannot be overwritten while 2 crafted modifiers exist.`,
    );
  }
  if (fracInfo.resolved.length > 0) {
    provisionalNotes.push(
      `Pre-locked ${fracInfo.resolved.length} fractured mod(s) (${fracP}P/${fracS}S consumed, ${availP}P/${availS}S open): ${fracInfo.resolved.map((f) => f.line).join(", ")}.`,
    );
  }
  if (mechanicsSet.has("whittling_chaos")) {
    provisionalNotes.push(
      "Omen of Whittling prerequisite: Whittling always removes the lowest required-ilvl non-fractured modifier (the MDP models keeper-ilvl collision probability when kept targets have low minLevel) — verify your junk mod has strictly lower required mod ilvl than all keeper mods before using Whittling.",
    );
  }
  if (mechanicsSet.has("transcendent_alloy")) {
    const tDetail = [...rareAlloyByTarget].find((a) => a?.alloy.id === "transcendent-alloy");
    provisionalNotes.push(
      `Transcendent Alloy (provisional price ${tDetail?.priceEx ?? prices.alloyEx} ex): Verisium Remnant Alloy (rare_replace, crafted modifier, supports Omen of Dextral Crystallisation) — guarantees Suffix 39–47% increased Cast Speed / Gain 11–16% of Elemental Damage as Extra Cold Damage on Staves.`,
    );
  }
  if (mechanicsSet.has("alloy_rare_replace")) {
    for (const alloyId of usedAlloyIds) {
      const spec = ALLOY_CATALOG_1_0.find((a) => a.id === alloyId);
      const detail = rareAlloyByTarget.find((d) => d?.alloy.id === alloyId);
      if (spec) {
        provisionalNotes.push(
          detail?.note ??
            `${spec.name} (provisional price ${getAlloyPriceEx(spec, alloyPriceInput)} ex): Verisium Remnant Alloy (rare_replace, crafted modifier cap ${maxCraftedMods}).`,
        );
      }
    }
  }
  if (usedDesecratedEstimate) {
    provisionalNotes.push(
      "Estimated Desecrated Odds: Bundled PoE2 1.0 data uses placeholder w=1 weights for Desecrated modifiers, so Desecrate unveil probabilities are community estimates uniformly weighted across eligible Desecrated modifiers per side (3 Well of Souls choices without replacement).",
    );
  }
  if (usedDesecratedMixedWeights) {
    provisionalNotes.push(
      "Estimated Desecrated Odds (mixed pool): this Desecrated pool mixes verified weights with placeholder w=1 (weightKnown=false) tiers, so all eligible Desecrated tiers on the side are treated uniformly. Treat these odds as an estimate.",
    );
  }
  if (usedProvisionalFlux) {
    provisionalNotes.push(
      "Void Flux resistance swaps toward Chaos Resistance carry provisional PoE 2 1.0 telemetry status and follow non-duplicate rules.",
    );
  }
  if (mechanicsSet.has("sanguar_upgrade") && sanguarForgemark) {
    provisionalNotes.push(
      `Upgrading Forgemark (${sanguarForgemark.name}, <= ilvl 35): upgrades an eligible rolled tier by +1 tier at Varric's Reforging Bench (${prices.upgradingForgemarkEx} ex) without randomizing, fracturing, or changing rarity.`,
    );
  }
  if (prematureLockWarning) {
    provisionalNotes.push(prematureLockWarning);
  }

  return {
    targets: [...activeTargets],
    targetGroups,
    targetSides,
    goalMask,
    maxPrefixes: maxP,
    maxSuffixes: maxS,
    maxCraftedMods,
    ...(isJewelry ? { catalystQuality } : {}),
    ...(fracP > 0 ? { preLockedPrefixes: fracP } : {}),
    ...(fracS > 0 ? { preLockedSuffixes: fracS } : {}),
    ...(fracInfo.resolved.length > 0 ? { fracturedModsResolved: fracInfo.resolved } : {}),
    restartCostEx,
    optimalEvEx: rawSkipRuneSetupCost ? optimalEvEx : optimalEvEx + runeSetupCostEx,
    initialRemainingEx: rawSkipRuneSetupCost ? initialRemainingEx : initialRemainingEx + runeSetupCostEx,
    policy,
    policyByIdx,
    restartStatesCount,
    principalPath,
    iterations,
    converged: maxDelta < tolerance,
    maxDelta,
    mechanicsUsed,
    provisionalNotes,
    ...(prematureLockWarning ? { prematureLockWarning } : {}),
    ...(openingComparison ? { openingComparison } : {}),
    ...(fracturingComparison ? { fracturingComparison } : {}),
    restartRecovery,
    ...(budgetGuardHit ? { budgetGuardHit: true } : {}),
    ...(runeSetup.activeInfluences.length > 0 ? { activeInfluences: runeSetup.activeInfluences } : {}),
    ...(runeSetup.requiredRunes.length > 0 ? { requiredRuneInfluences: runeSetup.requiredRunes } : {}),
    ...(runeSetupCostEx > 0 ? { runeSetupCostEx } : {}),
    ...(serleTriumphAutoEnabled ? { serleTriumphAutoEnabled: true } : {}),
  };
}
