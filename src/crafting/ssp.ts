import type { AffixSide, CraftPrices, ForgemarkConfig, ModPoolSpec, ModTierSpec } from "../types.js";
import { ALLOY_CATALOG_1_0, type AlloySpec } from "../data/alloys-1.0.js";
import {
  BLOODFORGED_KNOWN_MODS,
  BLOODFORGED_POOL_NOTE,
  findBloodvialByName,
  findMatchingBloodvials,
  findMatchingForgemarks,
  matchBloodforgedKnownMod,
} from "../data/conquerors-1.0.js";
import { findMatchingEssences, normalizeEssenceItemClass, type MatchedEssenceResult } from "../data/essences-1.0.js";
import {
  CATALYST_QUALITY_MULTIPLIER_PER_PCT,
  CATALYST_SPECS,
  computeCraftOdds,
  EXCLUSIVE_MOD_FAMILIES,
  findBestCatalystForTarget,
  resolveCatalystSpec,
  resolveInfiniteEssenceHitProb,
  resolveLeverMinLevel,
  type CatalystSpec,
} from "./odds.js";
import { matchModLineToTier } from "./parser.js";
import { matchesTargetMod, normalizeTargetQuery, stripTierQualifier } from "./targetMatch.js";

export type { CraftPrices, ForgemarkConfig };

export interface CraftPricesWithExtras extends CraftPrices {
  catalystPrices?: Record<string, number>;
  essencePrices?: Record<string, number>;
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
  catalystPrices?: Record<string, number>;
  essencePrices?: Record<string, number>;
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

export const DEFAULT_CRAFT_PRICES: Required<CraftPrices> = {
  baseEx: 15,
  alchemyEx: 1.42,
  exaltEx: 1,
  greaterExaltEx: 15.78,
  perfectExaltEx: 416.63,
  sinistralExaltEx: 9.44,
  dextralExaltEx: 16.78,
  greaterExaltOmenEx: 8.3,
  whittlingEx: 696.69,
  chaosEx: 11.79,
  greaterChaosEx: 32.24,
  perfectChaosEx: 401.59,
  catalysingEx: 24.57,
  sinistralAnnulEx: 738.23,
  dextralAnnulEx: 887.71,
  annulEx: 53.46,
  greaterEssenceEx: 3.16,
  perfectEssenceEx: 4.29,
  sinistralCrystallisationEx: 44.07,
  dextralCrystallisationEx: 76.57,
  forgemarkEx: 260, // provisional placeholder (no live 1.0.0c poe2scout/poecp telemetry)
  bloodvialEx: 110, // provisional placeholder (no live 1.0.0c poe2scout/poecp telemetry)
};

const EXTRA_DEFAULT_CRAFT_PRICES = {
  alloyEx: 150, // provisional placeholder (no live 1.0.0c poe2scout/poecp Alloy telemetry)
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
};

export const DEFAULT_EXTENDED_CRAFT_PRICES: Omit<ExtendedCraftPrices, "catalystPrices" | "essencePrices"> = {
  ...DEFAULT_CRAFT_PRICES,
  ...EXTRA_DEFAULT_CRAFT_PRICES,
};

type NumericCraftPriceKey = Exclude<keyof ExtendedCraftPrices, "catalystPrices" | "essencePrices">;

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
};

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
} {
  const resolved: ExtendedCraftPrices = { ...DEFAULT_EXTENDED_CRAFT_PRICES };
  const pricesUsed: Record<string, number> = { ...DEFAULT_EXTENDED_CRAFT_PRICES };
  const catalystPrices: Record<string, number> = { ...DEFAULT_CATALYST_PRICES_EX };
  const essencePrices: Record<string, number> = {};
  if (!raw) return { resolved, pricesUsed, catalystPrices, essencePrices };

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
    const mapped = PRICE_ALIASES[key];
    if (mapped) {
      resolved[mapped] = val;
      pricesUsed[mapped] = val;
    } else if (CATALYST_PREFIX_RE.test(key)) {
      const ck = key.replace(CATALYST_PREFIX_RE, "");
      const spec = resolveCatalystSpec(ck);
      const id = spec?.id ?? ck.toLowerCase();
      catalystPrices[id] = val;
      pricesUsed[key] = val;
    } else if (ESSENCE_KEY_RE.test(key) && OF_WORD_RE.test(key)) {
      essencePrices[key] = val;
      pricesUsed[key] = val;
    } else {
      pricesUsed[key] = val;
    }
  }
  resolved.catalystPrices = catalystPrices;
  resolved.essencePrices = essencePrices;
  return { resolved, pricesUsed, catalystPrices, essencePrices };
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

const TRANSCENDENT_ALLOY_SPEC: AlloySpec | null =
  ALLOY_CATALOG_1_0.find((a) => a.id === "transcendent-alloy") ?? null;

const TRANSCENDENT_ALLOY_TIER: ModTierSpec = {
  id: "alloy:transcendent-alloy",
  group: "alloy:transcendent-alloy",
  name: "Transcendent Alloy",
  text: "(39-47)% increased Cast Speed / Gain (11-16)% of Elemental Damage as Extra Cold Damage",
  side: "suffix",
  ilvl: 1,
  weight: 1,
  tier: 1,
  ranges: [
    { text: "#% increased Cast Speed", min: 39, max: 47 },
    { text: "Gain #% of Elemental Damage as Extra Cold Damage", min: 11, max: 16 },
  ],
};

/**
 * Matches `Transcendent Alloy` on Caster Staves (`Staves`) when a target asks for
 * Cast Speed, Elemental Damage as Extra Cold Damage, or the combined mod string.
 * Excludes plain Desecrated Prefix `"Gain #% of Damage as Extra Cold Damage"`.
 */
export function matchTranscendentAlloyForTarget(itemClass: string, target: string): AlloySpec | null {
  if (!TRANSCENDENT_ALLOY_SPEC) return null;
  if (normalizeEssenceItemClass(itemClass) !== "Staves") return null;
  const q = target.trim();
  if (!q) return null;
  if (/extra\s+cold/i.test(q) && !/elemental/i.test(q) && !/cast\s*speed/i.test(q)) {
    return null;
  }
  if (
    matchesTargetMod(TRANSCENDENT_ALLOY_TIER, q) ||
    (/cast\s*speed/i.test(q) && /extra\s*cold/i.test(q))
  ) {
    return TRANSCENDENT_ALLOY_SPEC;
  }
  return null;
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
  | "forgemark_reforge"
  | "bloodvial_reforge"
  | "restart";

export interface SspState {
  hitMask: number;
  junkP: number;
  junkS: number;
  usedEssence?: 0 | 1 | 2;
  reforged?: 0 | 1;
}

export interface SspTransition {
  hitMask: number;
  junkP: number;
  junkS: number;
  usedEssence?: 0 | 1 | 2;
  reforged?: 0 | 1;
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
}

export interface SspPolicyByIdxEntry {
  costEx: number;
  transitions: Array<{ toIdx: number; prob: number }>;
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
}

export function sspStateKey(
  hitMask: number,
  junkP: number,
  junkS: number,
  usedEssence?: 0 | 1 | 2,
  reforged?: 0 | 1,
): string {
  const base = `${hitMask}:${junkP}:${junkS}`;
  const essTag = usedEssence && usedEssence > 0 ? (usedEssence === 1 ? ":ess" : `:ess${usedEssence}`) : "";
  const refTag = reforged === 1 ? ":ref" : "";
  return `${base}${essTag}${refTag}`;
}

interface DrawOutcome {
  /** Index of target bit hit, or -1 for junk prefix, or -2 for junk suffix. */
  kind: number;
  prob: number;
}

interface ActionSpec {
  actionId: SspActionId;
  action: string;
  costEx: number;
  hitProb: number;
  exclusivePool?: "bloodforged";
  transitions: Array<{
    toIdx: number;
    hitMask: number;
    junkP: number;
    junkS: number;
    usedEssence?: 0 | 1 | 2;
    reforged?: 0 | 1;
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
  const maxP = input.pool.maxPrefixes ?? 3;
  const maxS = (input.pool.maxSuffixes ?? 3) + (input.serleTriumph ? 1 : 0);
  if (maxP <= 0 && maxS <= 0) return null;

  const maxCraftedMods = input.astridCreativityEnabled ? 2 : 1;
  const fracInfo = resolveFracturedMods(input.pool, input.ilvl, input.fracturedMods, input.targets, maxP);
  const fracP = fracInfo.fracP;
  const fracS = fracInfo.fracS;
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
  if (n < 1 || n > 4) return null;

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
  const tolerance = input.tolerance ?? 1e-3;
  const maxIterations = input.maxIterations ?? 200;

  const essenceAllowedIndices = new Set<number>();
  const alloyAllowedIndices = new Set<number>();
  let includeEssences = input.includeEssences === true;
  if (input.includeEssences === true) {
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
  } else if (input.includeEssences === undefined) {
    // Auto-enable Essences/Alloys only for Essence/Alloy-exclusive targets (0 pool odds) when includeEssences is omitted/default.
    for (let k = 0; k < n; k++) {
      const probe = computeCraftOdds({
        pool: input.pool,
        ilvl: input.ilvl,
        target: activeTargets[k]!,
        lever: "exalt",
        existingGroups: fracInfo.blockedGroups,
        openPrefixes: availP,
        openSuffixes: availS,
        skipWarnings: true,
      });
      if (probe.hitProbability <= 0) {
        const essCheck = findMatchingEssences({
          itemClass: input.pool.itemClass,
          target: activeTargets[k]!,
          pool: input.pool,
          mechanisms: isFracturedStart ? ["rare_replace", "rare_replace_fractured"] : undefined,
        });
        if (essCheck.exactMatches.length > 0) {
          essenceAllowedIndices.add(k);
          includeEssences = true;
        } else if (matchTranscendentAlloyForTarget(input.pool.itemClass, activeTargets[k]!)) {
          alloyAllowedIndices.add(k);
          includeEssences = true;
        }
      }
    }
  }

  const magicEssenceByTarget: Array<MatchedEssenceResult | null> = new Array(n).fill(null);
  const magicEssenceHitProb: number[] = new Array(n).fill(1);
  const rareEssenceByTarget: Array<MatchedEssenceResult | null> = new Array(n).fill(null);
  const rareEssenceHitProb: number[] = new Array(n).fill(1);
  const rareAlloyByTarget: Array<AlloySpec | null> = new Array(n).fill(null);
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
        const alloyChoice = matchTranscendentAlloyForTarget(input.pool.itemClass, targetStr);
        if (alloyChoice) {
          rareAlloyByTarget[k] = alloyChoice;
          alloyEligible.add(k);
        }
      }
    }
  }

  const includeForgemarks = input.includeForgemarks === true || input.forgemarkConfig?.enabled === true;
  const rawPreserveProb = input.forgemarkConfig?.preserveLockedProb ?? 1.0;
  const preserveLockedProb = Math.max(0, Math.min(1, Number.isFinite(rawPreserveProb) ? rawPreserveProb : 1.0));
  const minTargetsBeforeLock = Math.max(1, Math.floor(input.forgemarkConfig?.minTargetsBeforeLock ?? 2));
  const matchingForgemarks = includeForgemarks
    ? findMatchingForgemarks(input.pool.itemClass, input.ilvl).filter((fm) => fm.reforgesRare && fm.fracturesReplacedMods)
    : [];
  const chosenForgemark = matchingForgemarks[0] ?? null;
  const matchingBloodvials =
    includeForgemarks && input.ilvl >= 65 ? findMatchingBloodvials(input.pool.itemClass, input.ilvl) : [];
  const chosenBloodvial = matchingBloodvials[0] ?? null;

  // Resolve each target to a distinct mod group and side, and record matched tier IDs for O(1) pool indexing.
  const targetGroups: string[] = [];
  const targetExclusiveFamilies: Array<string | null> = [];
  const targetSides: AffixSide[] = [];
  const matchedTierIdsByTarget: Array<Set<string>> = [];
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
      } else if (alloyFallback) {
        const alloyGroup = `alloy:${alloyFallback.id}`;
        if (usedGroups.has(alloyGroup)) return null;
        usedGroups.add(alloyGroup);
        targetGroups.push(alloyGroup);
        targetExclusiveFamilies.push(null);
        targetSides.push(alloyFallback.verifiedSide ?? "suffix");
        matchedTierIdsByTarget.push(new Set());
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
      (magicEssenceByTarget[k] != null || rareEssenceByTarget[k] != null || rareAlloyByTarget[k] != null),
  );
  const craftedEligible = new Set<number>([...essenceEligible, ...alloyEligible]);

  const isTerminalGoal = (hm: number, jp: number, js: number): boolean => {
    if (hm !== goalMask) return false;
    if (resP === 0 && resS === 0) return true;
    return availP - totalTargetP - jp >= resP && availS - totalTargetS - js >= resS;
  };

  // Enumerate all valid non-terminal states within remaining open slots (availP, availS).
  const states: SspState[] = [];
  const stateIndex = new Map<string, number>();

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

  const maxEnumHitMask = resP > 0 || resS > 0 ? goalMask : goalMask - 1;
  for (let hitMask = 0; hitMask <= maxEnumHitMask; hitMask++) {
    const { hitP, hitS } = hitCountsForMask(hitMask);
    if (hitP > availP || hitS > availS) continue;
    for (let junkP = 0; junkP <= availP - hitP; junkP++) {
      for (let junkS = 0; junkS <= availS - hitS; junkS++) {
        if (isTerminalGoal(hitMask, junkP, junkS)) continue;
        const isEmptyState = hitMask === 0 && junkP === 0 && junkS === 0;
        const maxEss = hasAnyEssence && !isEmptyState ? maxCraftedMods : 0;
        const maxRef = includeForgemarks && !isEmptyState ? 1 : 0;
        for (let ue = 0; ue <= maxEss; ue++) {
          for (let rf = 0; rf <= maxRef; rf++) {
            const usedEss = ue as 0 | 1 | 2;
            const reforged = rf as 0 | 1;
            const idx = states.length;
            states.push({
              hitMask,
              junkP,
              junkS,
              ...(usedEss > 0 ? { usedEssence: usedEss } : {}),
              ...(reforged === 1 ? { reforged: 1 } : {}),
            });
            stateIndex.set(sspStateKey(hitMask, junkP, junkS, usedEss, reforged), idx);
          }
        }
      }
    }
  }

  const M = states.length;
  if (M === 0) return null;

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

  interface IndexedTier {
    side: 0 | 1; // 0 = prefix, 1 = suffix
    ilvl: number;
    weight: number;
    groupMask: number;
    hitMask: number;
    catMask: number;
    influenceKind: 0 | 1; // 0 = Base, 1 = Bloodforged
  }
  const indexedTiers: IndexedTier[] = [];
  let hasBloodforgedPoolTiers = false;
  for (const t of input.pool.tiers) {
    if (t.weight <= 0 || t.ilvl > input.ilvl) continue;
    const infLc = t.influence?.toLowerCase() ?? "";
    const isBloodforgedTier = infLc === "bloodforged";
    if (infLc && infLc !== "base" && !isBloodforgedTier) continue;
    if (isBloodforgedTier) hasBloodforgedPoolTiers = true;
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
    for (let k = 0; k < n; k++) {
      if (matchedTierIdsByTarget[k]!.has(t.id)) {
        tierHitMask |= 1 << k;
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
    indexedTiers.push({
      side: t.side === "prefix" ? 0 : 1,
      ilvl: t.ilvl,
      weight: t.weight,
      groupMask,
      hitMask: tierHitMask,
      catMask,
      influenceKind: isBloodforgedTier ? 1 : 0,
    });
  }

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

  // Cache single-draw distributions by (hitMask, openP, openS, lever, omen, catalyst).
  const drawCache = new Map<string, DrawOutcome[]>();

  const getSingleDraw = (
    hitMask: number,
    openP: number,
    openS: number,
    lever: string,
    omen: string | null,
    catalyst: string | null = null,
  ): DrawOutcome[] => {
    const cacheKey = `${hitMask}:${openP}:${openS}:${lever}:${omen ?? "none"}:${catalyst ?? "none"}`;
    const cached = drawCache.get(cacheKey);
    if (cached) return cached;

    const hasSinistral = Boolean(omen?.includes("sinistral"));
    const hasDextral = Boolean(omen?.includes("dextral"));

    if (openP + openS <= 0) {
      drawCache.set(cacheKey, []);
      return [];
    }
    if (hasSinistral && !hasDextral && openP <= 0) {
      drawCache.set(cacheKey, []);
      return [];
    }
    if (hasDextral && !hasSinistral && openS <= 0) {
      drawCache.set(cacheKey, []);
      return [];
    }

    const { minModLevel, isBloodvial } = getLeverMeta(lever);
    const allowPrefix = !isBloodvial && openP > 0 && !hasDextral;
    const allowSuffix = openS > 0 && !hasSinistral;
    if (!allowPrefix && !allowSuffix) {
      drawCache.set(cacheKey, []);
      return [];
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
      drawCache.set(cacheKey, bfOutcomes);
      return bfOutcomes;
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
    const targetW = new Float64Array(n);
    const invHitMask = ~hitMask;
    const wantInfluenceKind: 0 | 1 = isBloodvial ? 1 : 0;

    for (let idx = 0; idx < indexedTiers.length; idx++) {
      const t = indexedTiers[idx]!;
      if (t.influenceKind !== wantInfluenceKind) continue;
      if (t.ilvl < minModLevel) continue;
      if (t.side === 0 ? !allowPrefix : !allowSuffix) continue;
      if ((t.groupMask & hitMask) !== 0) continue;

      const w = catBit !== 0 && (t.catMask & catBit) !== 0 ? Math.round(t.weight * catMult * 100) / 100 : t.weight;
      if (t.side === 0) prefixPoolW += w;
      else suffixPoolW += w;

      const unhit = t.hitMask & invHitMask;
      if (unhit !== 0) {
        // Assign overlapping tiers (e.g. hybrid %Phys + Accuracy) to a single eligible unhit target
        // so union hit probabilities and targetW sums never double-count the same mod weight.
        let chosenBit = -1;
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
        if (chosenBit !== -1) {
          targetW[chosenBit] = targetW[chosenBit]! + w;
        }
      }
    }

    const totalPoolW = prefixPoolW + suffixPoolW;
    if (totalPoolW <= 0) {
      drawCache.set(cacheKey, []);
      return [];
    }

    const outcomes: DrawOutcome[] = [];
    let hitPrefixW = 0;
    let hitSuffixW = 0;
    let sumHitProb = 0;

    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) !== 0) continue;
      if (targetSides[k] === "prefix" && !allowPrefix) continue;
      if (targetSides[k] === "suffix" && !allowSuffix) continue;
      const tw = targetW[k]!;
      if (tw <= 0) continue;
      const p = tw / totalPoolW;
      outcomes.push({ kind: k, prob: p });
      sumHitProb += p;
      if (targetSides[k] === "prefix") hitPrefixW += tw;
      else hitSuffixW += tw;
    }

    if (sumHitProb > 1) {
      for (const o of outcomes) o.prob /= sumHitProb;
      drawCache.set(cacheKey, outcomes);
      return outcomes;
    }

    const junkPrefixW = allowPrefix ? Math.max(0, prefixPoolW - hitPrefixW) : 0;
    const junkSuffixW = allowSuffix ? Math.max(0, suffixPoolW - hitSuffixW) : 0;
    const junkTotalW = junkPrefixW + junkSuffixW;
    const remainingProb = Math.max(0, 1 - sumHitProb);

    if (remainingProb > 1e-12 && junkTotalW > 0) {
      if (junkPrefixW > 0) outcomes.push({ kind: -1, prob: remainingProb * (junkPrefixW / junkTotalW) });
      if (junkSuffixW > 0) outcomes.push({ kind: -2, prob: remainingProb * (junkSuffixW / junkTotalW) });
    } else if (remainingProb > 1e-12) {
      if (allowPrefix) outcomes.push({ kind: -1, prob: remainingProb });
      else if (allowSuffix) outcomes.push({ kind: -2, prob: remainingProb });
    }

    drawCache.set(cacheKey, outcomes);
    return outcomes;
  };

  const applyOutcome = (
    hitMask: number,
    junkP: number,
    junkS: number,
    kind: number,
  ): { hitMask: number; junkP: number; junkS: number } => {
    if (kind >= 0) return { hitMask: hitMask | (1 << kind), junkP, junkS };
    if (kind === -1) return { hitMask, junkP: junkP + 1, junkS };
    return { hitMask, junkP, junkS: junkS + 1 };
  };

  type TransitionAcc = {
    hitMask: number;
    junkP: number;
    junkS: number;
    usedEssence?: 0 | 1 | 2;
    reforged?: 0 | 1;
    exclusivePool?: "bloodforged";
    prob: number;
  };

  const toTransitionArray = (map: Map<string, TransitionAcc>) => {
    const out: ActionSpec["transitions"] = [];
    for (const v of map.values()) {
      if (v.prob <= 1e-15) continue;
      const isEmpty = v.hitMask === 0 && v.junkP === 0 && v.junkS === 0;
      const isGoal = isTerminalGoal(v.hitMask, v.junkP, v.junkS);
      const ue: 0 | 1 | 2 = isGoal || isEmpty ? 0 : (v.usedEssence ?? 0);
      const rf: 0 | 1 = isGoal || isEmpty ? 0 : (v.reforged ?? 0);
      const toIdx = isGoal ? -1 : stateIndex.get(sspStateKey(v.hitMask, v.junkP, v.junkS, ue, rf));
      if (!isGoal && toIdx == null) {
        throw new Error(`Missing SSP state ${sspStateKey(v.hitMask, v.junkP, v.junkS, ue, rf)}`);
      }
      out.push({
        toIdx: toIdx ?? -1,
        hitMask: v.hitMask,
        junkP: v.junkP,
        junkS: v.junkS,
        ...(ue > 0 ? { usedEssence: ue } : {}),
        ...(rf === 1 ? { reforged: 1 } : {}),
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
    exclusivePool?: "bloodforged",
  ) => {
    const isEmpty = hitMask === 0 && junkP === 0 && junkS === 0;
    const isGoal = isTerminalGoal(hitMask, junkP, junkS);
    const ue: 0 | 1 | 2 = isGoal || isEmpty ? 0 : usedEssence;
    const rf: 0 | 1 = isGoal || isEmpty ? 0 : reforged;
    const k = sspStateKey(hitMask, junkP, junkS, ue, rf) + (exclusivePool ? `:${exclusivePool}` : "");
    const prev = map.get(k);
    if (prev) prev.prob += prob;
    else {
      map.set(k, {
        hitMask,
        junkP,
        junkS,
        ...(ue > 0 ? { usedEssence: ue } : {}),
        ...(rf === 1 ? { reforged: 1 } : {}),
        ...(exclusivePool ? { exclusivePool } : {}),
        prob,
      });
    }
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

  // Precompute candidate actions for every non-terminal state.
  const actionsByState: ActionSpec[][] = new Array(M);
  for (let i = 0; i < M; i++) {
    const st = states[i]!;
    const { hitMask, junkP, junkS } = st;
    const curUsedEss: 0 | 1 | 2 = st.usedEssence === 2 ? 2 : st.usedEssence === 1 ? 1 : 0;
    const curReforged: 0 | 1 = st.reforged === 1 ? 1 : 0;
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
      const outcomes = getSingleDraw(hitMask, openP, openS, lever, omen, catalyst);
      if (outcomes.length === 0) return;
      const hitProb = outcomes.filter((o) => o.kind >= 0).reduce((s, o) => s + o.prob, 0);
      const needPrefixPad = hasUnmetPrefixRareEssence && junkP === 0 && (!omen || omen === "sinistral_exaltation");
      const needSuffixPad = hasUnmetSuffixRareEssence && junkS === 0 && (!omen || omen === "dextral_exaltation");
      const allowJunkPad =
        (curUsedEss < maxCraftedMods &&
          hasUnmetRareEssence &&
          lever === "exalt" &&
          !catalyst &&
          (needPrefixPad || needSuffixPad)) ||
        (allowBloodforgedPad && lever === "exalt" && !catalyst && (!omen || omen === "dextral_exaltation"));
      if (hitProb <= 0 && !allowJunkPad) return;
      const map = new Map<string, TransitionAcc>();
      for (const o of outcomes) {
        const next = applyOutcome(hitMask, junkP, junkS, o.kind);
        addTransition(map, next.hitMask, next.junkP, next.junkS, o.prob, curUsedEss, curReforged);
      }
      if (map.size === 0) return;
      actions.push({ actionId, action, costEx, hitProb, transitions: toTransitionArray(map) });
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
        const firstOutcomes = getSingleDraw(hitMask, openP, openS, variant.lever, null);
        if (firstOutcomes.length === 0) continue;
        const map = new Map<string, TransitionAcc>();
        let hitProb = 0;
        for (const o1 of firstOutcomes) {
          const s1 = applyOutcome(hitMask, junkP, junkS, o1.kind);
          if (isTerminalGoal(s1.hitMask, s1.junkP, s1.junkS) || s1.hitMask === goalMask) {
            addTransition(map, s1.hitMask, s1.junkP, s1.junkS, o1.prob, curUsedEss, curReforged);
            if (s1.hitMask !== hitMask) hitProb += o1.prob;
            continue;
          }
          const c1 = hitCountsForMask(s1.hitMask);
          const op1 = availP - c1.hitP - s1.junkP;
          const os1 = availS - c1.hitS - s1.junkS;
          const secondOutcomes = getSingleDraw(s1.hitMask, op1, os1, variant.lever, null);
          if (secondOutcomes.length === 0) {
            addTransition(map, s1.hitMask, s1.junkP, s1.junkS, o1.prob, curUsedEss, curReforged);
            if (s1.hitMask !== hitMask) hitProb += o1.prob;
            continue;
          }
          for (const o2 of secondOutcomes) {
            const s2 = applyOutcome(s1.hitMask, s1.junkP, s1.junkS, o2.kind);
            const p = o1.prob * o2.prob;
            addTransition(map, s2.hitMask, s2.junkP, s2.junkS, p, curUsedEss, curReforged);
            if (s2.hitMask !== hitMask) hitProb += p;
          }
        }
        if (hitProb > 0) {
          actions.push({
            actionId: "greater_exaltation",
            action: variant.label,
            costEx: prices.greaterExaltOmenEx + variant.orbCost,
            hitProb: Math.min(1, hitProb),
            transitions: toTransitionArray(map),
          });
        }
      }
    }

    // Omen of Whittling + Chaos / Greater Chaos / Perfect Chaos (models exact ilvl keeper collision risk!)
    // + Omen of Sinistral/Dextral Erasure + Chaos / Greater Chaos / Perfect Chaos
    const totalJunk = junkP + junkS;
    const hitBits: number[] = [];
    for (let k = 0; k < n; k++) {
      if ((hitMask & (1 << k)) !== 0) hitBits.push(k);
    }
    const totalMods = hitBits.length + totalJunk;

    if (totalJunk > 0) {
      const chaosVariants: Array<{ actionId: SspActionId; lever: string; suffix: string; orbCost: number }> = [
        { actionId: "chaos", lever: "chaos", suffix: "Chaos Orb", orbCost: prices.chaosEx },
        { actionId: "chaos_greater", lever: "chaos_greater", suffix: "Greater Chaos Orb (lvl >= 35)", orbCost: prices.greaterChaosEx },
        ...(!budgetOnly
          ? [{ actionId: "chaos_perfect" as const, lever: "chaos_perfect", suffix: "Perfect Chaos Orb (lvl >= 50)", orbCost: prices.perfectChaosEx }]
          : []),
      ];

      // Plain (no-omen) Chaos Orb / Greater Chaos Orb / Perfect Chaos Orb:
      // removes 1 random non-fractured modifier uniformly across totalMods and draws 1 new modifier.
      // On a 1-mod Rare (hitBits.length === 0 && totalJunk === 1) or any 0-keeper Rare, this deterministically
      // replaces a junk mod with 0% keeper risk (the standard PoE2 endgame opener on expensive/Exceptional bases).
      if (totalMods > 0) {
        for (const cv of chaosVariants) {
          const map = new Map<string, TransitionAcc>();
          let hitProb = 0;
          let valid = true;

          if (junkP > 0) {
            const w = junkP / totalMods;
            const outcomes = getSingleDraw(hitMask, openP + 1, openS, cv.lever, null);
            if (outcomes.length === 0) {
              valid = false;
            } else {
              for (const o of outcomes) {
                const next = applyOutcome(hitMask, junkP - 1, junkS, o.kind);
                const p = w * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
                if (o.kind >= 0 || (hitMask === goalMask && resP > 0 && o.kind === -2)) hitProb += p;
              }
            }
          }
          if (valid && junkS > 0) {
            const w = junkS / totalMods;
            const outcomes = getSingleDraw(hitMask, openP, openS + 1, cv.lever, null);
            if (outcomes.length === 0) {
              valid = false;
            } else {
              for (const o of outcomes) {
                const next = applyOutcome(hitMask, junkP, junkS - 1, o.kind);
                const p = w * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
                if (o.kind >= 0 || (hitMask === goalMask && resS > 0 && o.kind === -1)) hitProb += p;
              }
            }
          }
          if (valid) {
            for (const b of hitBits) {
              const remMask = hitMask & ~(1 << b);
              const kOpenP = targetSides[b] === "prefix" ? openP + 1 : openP;
              const kOpenS = targetSides[b] === "suffix" ? openS + 1 : openS;
              const outcomes = getSingleDraw(remMask, kOpenP, kOpenS, cv.lever, null);
              if (outcomes.length === 0) {
                valid = false;
                break;
              }
              const w = 1 / totalMods;
              for (const o of outcomes) {
                const next = applyOutcome(remMask, junkP, junkS, o.kind);
                const p = w * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
              }
            }
          }

          if (valid && hitProb > 0) {
            actions.push({
              actionId: cv.actionId,
              action: cv.suffix,
              costEx: cv.orbCost,
              hitProb,
              transitions: toTransitionArray(map),
            });
          }
        }
      }

      if (!budgetOnly) {
        const whittleDist = getWhittleHitDistribution(hitBits, totalJunk);
        for (const cv of chaosVariants) {
          const map = new Map<string, TransitionAcc>();
          let hitProb = 0;

          if (whittleDist.pHitJunk > 1e-12) {
            if (junkP > 0) {
              const w = whittleDist.pHitJunk * (junkP / totalJunk);
              const outcomes = getSingleDraw(hitMask, openP + 1, openS, cv.lever, null);
              for (const o of outcomes) {
                const next = applyOutcome(hitMask, junkP - 1, junkS, o.kind);
                const p = w * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
                if (o.kind >= 0 || (hitMask === goalMask && resP > 0 && o.kind === -2)) hitProb += p;
              }
            }
            if (junkS > 0) {
              const w = whittleDist.pHitJunk * (junkS / totalJunk);
              const outcomes = getSingleDraw(hitMask, openP, openS + 1, cv.lever, null);
              for (const o of outcomes) {
                const next = applyOutcome(hitMask, junkP, junkS - 1, o.kind);
                const p = w * o.prob;
                addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
                if (o.kind >= 0 || (hitMask === goalMask && resS > 0 && o.kind === -1)) hitProb += p;
              }
            }
          }

          // When a kept target has the lowest mod ilvl, Whittling removes that keeper and redraws into its freed slot.
          for (const kp of whittleDist.keeperProbs) {
            const remMask = hitMask & ~(1 << kp.bit);
            const kOpenP = targetSides[kp.bit] === "prefix" ? openP + 1 : openP;
            const kOpenS = targetSides[kp.bit] === "suffix" ? openS + 1 : openS;
            const outcomes = getSingleDraw(remMask, kOpenP, kOpenS, cv.lever, null);
            for (const o of outcomes) {
              const next = applyOutcome(remMask, junkP, junkS, o.kind);
              const p = kp.prob * o.prob;
              addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
            }
          }

          if (hitProb > 0) {
            actions.push({
              actionId: "whittling_chaos",
              action: `Omen of Whittling + ${cv.suffix} (requires junk mod to have strictly lowest mod ilvl)`,
              costEx: prices.whittlingEx + cv.orbCost,
              hitProb,
              transitions: toTransitionArray(map),
            });
          }
        }

        // Omen of Sinistral Erasure + Chaos (removes a random prefix and adds a new mod into open slots)
        const prefixModsErasure = hitP + junkP;
        if (junkP > 0 && prefixModsErasure > 0) {
          for (const cv of chaosVariants) {
            const map = new Map<string, TransitionAcc>();
            let hitProb = 0;
            const pSafe = junkP / prefixModsErasure;
            const safeOutcomes = getSingleDraw(hitMask, openP + 1, openS, cv.lever, null);
            for (const o of safeOutcomes) {
              const next = applyOutcome(hitMask, junkP - 1, junkS, o.kind);
              const p = pSafe * o.prob;
              addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
              if (o.kind >= 0 || (hitMask === goalMask && resP > 0 && o.kind === -2)) hitProb += p;
            }
            for (const b of hitBits) {
              if (targetSides[b] !== "prefix") continue;
              const remMask = hitMask & ~(1 << b);
              const failOutcomes = getSingleDraw(remMask, openP + 1, openS, cv.lever, null);
              const pFail = 1 / prefixModsErasure;
              for (const o of failOutcomes) {
                const next = applyOutcome(remMask, junkP, junkS, o.kind);
                addTransition(map, next.hitMask, next.junkP, next.junkS, pFail * o.prob, curUsedEss, curReforged);
              }
            }
            if (hitProb > 0) {
              actions.push({
                actionId: "sinistral_erasure",
                action: `Omen of Sinistral Erasure + ${cv.suffix}`,
                costEx: prices.sinistralErasureEx + cv.orbCost,
                hitProb,
                transitions: toTransitionArray(map),
              });
            }
          }
        }

        // Omen of Dextral Erasure + Chaos (removes a random suffix and adds a new mod into open slots)
        const suffixModsErasure = hitS + junkS;
        if (junkS > 0 && suffixModsErasure > 0) {
          for (const cv of chaosVariants) {
            const map = new Map<string, TransitionAcc>();
            let hitProb = 0;
            const pSafe = junkS / suffixModsErasure;
            const safeOutcomes = getSingleDraw(hitMask, openP, openS + 1, cv.lever, null);
            for (const o of safeOutcomes) {
              const next = applyOutcome(hitMask, junkP, junkS - 1, o.kind);
              const p = pSafe * o.prob;
              addTransition(map, next.hitMask, next.junkP, next.junkS, p, curUsedEss, curReforged);
              if (o.kind >= 0 || (hitMask === goalMask && resS > 0 && o.kind === -1)) hitProb += p;
            }
            for (const b of hitBits) {
              if (targetSides[b] !== "suffix") continue;
              const remMask = hitMask & ~(1 << b);
              const failOutcomes = getSingleDraw(remMask, openP, openS + 1, cv.lever, null);
              const pFail = 1 / suffixModsErasure;
              for (const o of failOutcomes) {
                const next = applyOutcome(remMask, junkP, junkS, o.kind);
                addTransition(map, next.hitMask, next.junkP, next.junkS, pFail * o.prob, curUsedEss, curReforged);
              }
            }
            if (hitProb > 0) {
              actions.push({
                actionId: "dextral_erasure",
                action: `Omen of Dextral Erasure + ${cv.suffix}`,
                costEx: prices.dextralErasureEx + cv.orbCost,
                hitProb,
                transitions: toTransitionArray(map),
              });
            }
          }
        }
      }

      // Orb of Annulment (removes random mod) + Sinistral/Dextral Annulment (side-targeted!)
      if (totalMods > 0) {
        const annulMap = new Map<string, TransitionAcc>();
        if (junkP > 0) addTransition(annulMap, hitMask, junkP - 1, junkS, junkP / totalMods, curUsedEss, curReforged);
        if (junkS > 0) addTransition(annulMap, hitMask, junkP, junkS - 1, junkS / totalMods, curUsedEss, curReforged);
        for (const k of hitBits) {
          addTransition(annulMap, hitMask & ~(1 << k), junkP, junkS, 1 / totalMods, curUsedEss, curReforged);
        }
        actions.push({
          actionId: "annul",
          action: "Orb of Annulment",
          costEx: prices.annulEx,
          hitProb: totalJunk / totalMods,
          transitions: toTransitionArray(annulMap),
        });

        // Omen of Sinistral Annulment (removes a prefix only — zero risk to suffix hits!)
        const prefixMods = hitP + junkP;
        if (!budgetOnly && junkP > 0 && prefixMods > 0 && (hitS > 0 || (hitMask === goalMask && resP > 0))) {
          const sinAnnulMap = new Map<string, TransitionAcc>();
          addTransition(sinAnnulMap, hitMask, junkP - 1, junkS, junkP / prefixMods, curUsedEss, curReforged);
          for (const k of hitBits) {
            if (targetSides[k] === "prefix") {
              addTransition(sinAnnulMap, hitMask & ~(1 << k), junkP, junkS, 1 / prefixMods, curUsedEss, curReforged);
            }
          }
          actions.push({
            actionId: "annul",
            action: "Omen of Sinistral Annulment + Orb of Annulment",
            costEx: prices.sinistralAnnulEx + prices.annulEx,
            hitProb: junkP / prefixMods,
            transitions: toTransitionArray(sinAnnulMap),
          });
        }

        // Omen of Dextral Annulment (removes a suffix only — zero risk to prefix hits!)
        const suffixMods = hitS + junkS;
        if (!budgetOnly && junkS > 0 && suffixMods > 0 && (hitP > 0 || (hitMask === goalMask && resS > 0))) {
          const dexAnnulMap = new Map<string, TransitionAcc>();
          addTransition(dexAnnulMap, hitMask, junkP, junkS - 1, junkS / suffixMods, curUsedEss, curReforged);
          for (const k of hitBits) {
            if (targetSides[k] === "suffix") {
              addTransition(dexAnnulMap, hitMask & ~(1 << k), junkP, junkS, 1 / suffixMods, curUsedEss, curReforged);
            }
          }
          actions.push({
            actionId: "annul",
            action: "Omen of Dextral Annulment + Orb of Annulment",
            costEx: prices.dextralAnnulEx + prices.annulEx,
            hitProb: junkS / suffixMods,
            transitions: toTransitionArray(dexAnnulMap),
          });
        }
      }
    }

    // Verified PoE2 1.0.0 Magic-to-Rare Essence (from fresh non-fractured base) and Rare-replace Essence / Alloy (+ Crystallisation Omens)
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
              addTransition(essMap, nextMask, 0, 0, pEssHit, 1, curReforged);
            } else {
              if (remOpenP > 0) addTransition(essMap, nextMask, 1, 0, pEssHit * (remOpenP / remTotal), 1, curReforged);
              if (remOpenS > 0) addTransition(essMap, nextMask, 0, 1, pEssHit * (remOpenS / remTotal), 1, curReforged);
            }
          }
          if (pEssHit < 1) {
            const pMiss = 1 - pEssHit;
            const missJunkP = sideK === "prefix" ? 1 : 0;
            const missJunkS = sideK === "suffix" ? 1 : 0;
            if (remTotal <= 0) {
              addTransition(essMap, 0, missJunkP, missJunkS, pMiss, 1, curReforged);
            } else {
              if (remOpenP > 0) addTransition(essMap, 0, missJunkP + 1, missJunkS, pMiss * (remOpenP / remTotal), 1, curReforged);
              if (remOpenS > 0) addTransition(essMap, 0, missJunkP, missJunkS + 1, pMiss * (remOpenS / remTotal), 1, curReforged);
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
      } else if (totalMods > 0) {
        const nextUsedEssOnJunk = Math.min(maxCraftedMods, curUsedEss + 1) as 0 | 1 | 2;
        const nextUsedEssOnKeeper = (b: number): 0 | 1 | 2 =>
          (isCraftedOnlyTarget[b] && curUsedEss > 0 ? curUsedEss : nextUsedEssOnJunk) as 0 | 1 | 2;

        const addRareReplaceActions = (
          k: number,
          actionId: SspActionId,
          label: string,
          baseCost: number,
          rawSide: AffixSide | "both",
        ) => {
          const sideK = targetSides[k]!;
          const effSide = rawSide === "both" ? "both" : sideK;
          const isFullBothSides = openP === 0 && openS === 0;
          const prefixModsCountUnomened = hitP + junkP;
          const suffixModsCountUnomened = hitS + junkS;
          const canPlaceFullSideDeterministic =
            isFullBothSides &&
            effSide !== "both" &&
            (effSide === "prefix" ? prefixModsCountUnomened > 0 : suffixModsCountUnomened > 0);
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
              // Full item (0P/0S open): un-omened rare_replace deterministically removes from target side only (0% opposite-side collateral).
              if (effSide === "prefix") {
                if (junkP > 0) {
                  addTransition(perfMap, hitMask | (1 << k), junkP - 1, junkS, junkP / prefixModsCountUnomened, nextUsedEssOnJunk, curReforged);
                }
                for (const b of hitBits) {
                  if (targetSides[b] === "prefix") {
                    addTransition(perfMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / prefixModsCountUnomened, nextUsedEssOnKeeper(b), curReforged);
                  }
                }
                perfHitProb = junkP / prefixModsCountUnomened;
              } else {
                if (junkS > 0) {
                  addTransition(perfMap, hitMask | (1 << k), junkP, junkS - 1, junkS / suffixModsCountUnomened, nextUsedEssOnJunk, curReforged);
                }
                for (const b of hitBits) {
                  if (targetSides[b] === "suffix") {
                    addTransition(perfMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / suffixModsCountUnomened, nextUsedEssOnKeeper(b), curReforged);
                  }
                }
                perfHitProb = junkS / suffixModsCountUnomened;
              }
            } else {
              if (junkP > 0) {
                addTransition(perfMap, hitMask | (1 << k), junkP - 1, junkS, junkP / totalMods, nextUsedEssOnJunk, curReforged);
              }
              if (junkS > 0) {
                addTransition(perfMap, hitMask | (1 << k), junkP, junkS - 1, junkS / totalMods, nextUsedEssOnJunk, curReforged);
              }
              for (const b of hitBits) {
                addTransition(perfMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / totalMods, nextUsedEssOnKeeper(b), curReforged);
              }
              perfHitProb = totalJunk / totalMods;
            }
            actions.push({
              actionId,
              action: label,
              costEx: baseCost,
              hitProb: perfHitProb,
              transitions: toTransitionArray(perfMap),
            });
          }

          // Omen of Sinistral Crystallisation (removes a prefix only)
          const prefixModsCount = hitP + junkP;
          if (junkP > 0 && prefixModsCount > 0 && (rawSide !== "suffix" || openS > 0)) {
            const sinMap = new Map<string, TransitionAcc>();
            addTransition(sinMap, hitMask | (1 << k), junkP - 1, junkS, junkP / prefixModsCount, nextUsedEssOnJunk, curReforged);
            for (const b of hitBits) {
              if (targetSides[b] === "prefix") {
                addTransition(sinMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / prefixModsCount, nextUsedEssOnKeeper(b), curReforged);
              }
            }
            actions.push({
              actionId,
              action: `Omen of Sinistral Crystallisation + ${label}`,
              costEx: baseCost + prices.sinistralCrystallisationEx,
              hitProb: junkP / prefixModsCount,
              transitions: toTransitionArray(sinMap),
            });
          }

          // Omen of Dextral Crystallisation (removes a suffix only)
          const suffixModsCount = hitS + junkS;
          if (junkS > 0 && suffixModsCount > 0 && (rawSide !== "prefix" || openP > 0)) {
            const dexMap = new Map<string, TransitionAcc>();
            addTransition(dexMap, hitMask | (1 << k), junkP, junkS - 1, junkS / suffixModsCount, nextUsedEssOnJunk, curReforged);
            for (const b of hitBits) {
              if (targetSides[b] === "suffix") {
                addTransition(dexMap, (hitMask & ~(1 << b)) | (1 << k), junkP, junkS, 1 / suffixModsCount, nextUsedEssOnKeeper(b), curReforged);
              }
            }
            actions.push({
              actionId,
              action: `Omen of Dextral Crystallisation + ${label}`,
              costEx: baseCost + prices.dextralCrystallisationEx,
              hitProb: junkS / suffixModsCount,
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
            addRareReplaceActions(
              k,
              "transcendent_alloy",
              `${alloyMatch.name} ("${alloyMatch.verifiedModText ?? "39-47% increased Cast Speed / Gain 11-16% of Elemental Damage as Extra Cold Damage"}")`,
              prices.alloyEx,
              alloyMatch.verifiedSide ?? "suffix",
            );
          }
        }
      }
    }

    // Conquerors 1.0 Varric's Reforging Bench: 1-time Reforge (reforged: 0 -> 1)
    // Allows marking 1..totalJunk junk mods (kP prefixes + kS suffixes) at N * forgemarkEx,
    // optionally combined with 1 Bloodvial on a remaining junk suffix (exclusive bloodforged suffix pool).
    if (hitMask !== goalMask && includeForgemarks && curReforged === 0 && totalJunk > 0) {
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
            // Standalone Bloodvial (0 Forgemarks + 1 Bloodvial) requires an unmet suffix target
            if (fmCount === 0 && !hasUnmetSuffix) continue;

            const remJunkP = junkP - kP;
            const remJunkS = junkS - kS - kBv;

            let dist = new Map<string, { hitMask: number; junkP: number; junkS: number; prob: number }>();
            if (fmCount === 0 || preserveLockedProb > 1e-12) {
              pushDist(dist, hitMask, remJunkP, remJunkS, fmCount === 0 ? 1 : preserveLockedProb);
            }
            if (fmCount > 0) {
              const failProb = 1 - preserveLockedProb;
              if (failProb > 1e-12 && hitBits.length > 0) {
                const perHitFail = failProb / hitBits.length;
                for (const b of hitBits) {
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
                const outcomes = getSingleDraw(curSt.hitMask, 1, 0, fmLever, null);
                if (outcomes.length === 0) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP + 1, curSt.junkS, curSt.prob);
                  continue;
                }
                for (const o of outcomes) {
                  const step = applyOutcome(curSt.hitMask, curSt.junkP, curSt.junkS, o.kind);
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
                const outcomes = getSingleDraw(curSt.hitMask, 0, 1, fmLever, null);
                if (outcomes.length === 0) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS + 1, curSt.prob);
                  continue;
                }
                for (const o of outcomes) {
                  const step = applyOutcome(curSt.hitMask, curSt.junkP, curSt.junkS, o.kind);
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
                const outcomes = getSingleDraw(curSt.hitMask, 0, 1, bvLever, null);
                if (outcomes.length === 0) {
                  pushDist(nextDist, curSt.hitMask, curSt.junkP, curSt.junkS + 1, curSt.prob);
                  continue;
                }
                for (const o of outcomes) {
                  const step = applyOutcome(curSt.hitMask, curSt.junkP, curSt.junkS, o.kind);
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

    // Restart on fresh base (available for every state != (0, 0, 0))
    if (i !== 0) {
      actions.push({
        actionId: "restart",
        action: "Restart on fresh base",
        costEx: restartCostEx,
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
        act.actionId === "forgemark_reforge" ||
        act.actionId === "bloodvial_reforge"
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
            act.actionId === "chaos" ||
            act.actionId === "chaos_greater" ||
            act.actionId === "chaos_perfect" ||
            act.actionId === "whittling_chaos" ||
            act.actionId === "bloodvial_reforge" ||
            act.actionId === "forgemark_reforge" ||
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
        includeEssences &&
        stUsedEss < maxCraftedMods &&
        activeTargets.some((_, k) => (stState.hitMask & (1 << k)) === 0 && (rareEssenceByTarget[k] != null || rareAlloyByTarget[k] != null));
      const canPadForBloodforged =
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
  // Exalt, Essence, Forgemark, AND Restart transitions all map to higher column indices (strictly upper-triangular),
  // leaving almost zero sub-diagonal entries so sparse-skipping Gaussian elimination runs in <1ms with exact precision.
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

  const evaluatePolicyExact = (pi: Int32Array): Float64Array | null => {
    const mat: Float64Array[] = new Array(M);
    for (let r = 0; r < M; r++) {
      const i = elimOrder[r]!;
      const row = new Float64Array(M + 1);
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
      mat[r] = row;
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

  let V = evaluatePolicyExact(policyIdx);
  let piConverged = false;
  let piIterations = 0;
  if (!V) {
    // Fallback upper-bound initialization if initial policy matrix was singular
    const upperBound = Math.max(100, restartCostEx * 20);
    V = new Float64Array(M).fill(restartCostEx + upperBound);
  } else {
    // Howard Policy Iteration (converges to exact V* in ~3-6 steps even for tiny hit probabilities)
    for (let piIter = 0; piIter < 30; piIter++) {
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

  // Skip redundant Value Iteration when Howard PI exited with !changed (V is already exact V*).
  let iterations = piIterations;
  let maxDelta = piConverged ? 0 : Infinity;
  if (!piConverged) {
    for (let iter = 1; iter <= maxIterations; iter++) {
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

  // Build final policy map + flat numeric policyByIdx for zero-allocation Monte Carlo
  const policy: Record<string, SspPolicyEntry> = {};
  const policyByIdx: SspPolicyByIdxEntry[] = new Array(M);
  let restartStatesCount = 0;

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

    policy[sspStateKey(st.hitMask, st.junkP, st.junkS, st.usedEssence, st.reforged)] = {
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
  const maxPrincipalSteps = n + 6;
  for (let stepNum = 1; stepNum <= maxPrincipalSteps && !isTerminalGoal(cur.hitMask, cur.junkP, cur.junkS); stepNum++) {
    const curKey = sspStateKey(cur.hitMask, cur.junkP, cur.junkS, cur.usedEssence, cur.reforged);
    if (visitedPrincipal.has(curKey)) break;
    visitedPrincipal.add(curKey);

    const entry = policy[curKey];
    if (!entry) break;

    const destRemainingEv = (tr: SspTransition): number =>
      isTerminalGoal(tr.hitMask, tr.junkP, tr.junkS)
        ? 0
        : (policy[sspStateKey(tr.hitMask, tr.junkP, tr.junkS, tr.usedEssence, tr.reforged)]?.expectedRemainingEx ?? Infinity);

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
        .filter((tr) => tr.hitMask === cur.hitMask && tr.junkP + tr.junkS < curJunk)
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

    // Compute per-target hit probabilities for this step so union steps are never mislabeled with single-target odds.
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
      ? "Guaranteed lock preservation — all junk stripped"
      : "Guaranteed hit — no miss branch";
    let onMissState: SspState | null = null;
    if (bestMiss) {
      onMissState = {
        hitMask: bestMiss.hitMask,
        junkP: bestMiss.junkP,
        junkS: bestMiss.junkS,
        ...(bestMiss.usedEssence && bestMiss.usedEssence > 0 ? { usedEssence: bestMiss.usedEssence } : {}),
        ...(bestMiss.reforged === 1 ? { reforged: 1 } : {}),
      };
      const missPolicy = policy[
        sspStateKey(bestMiss.hitMask, bestMiss.junkP, bestMiss.junkS, bestMiss.usedEssence, bestMiss.reforged)
      ];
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
    };
    const isDeterministicAction =
      isCleanupStep ||
      isSetupStep ||
      ((entry.actionId === "essence_greater" ||
        entry.actionId === "essence_perfect" ||
        entry.actionId === "transcendent_alloy") &&
        entry.hitProb >= 1) ||
      entry.actionId === "forgemark_reforge" ||
      entry.actionId === "bloodvial_reforge";
    const isUnionStep = !isDeterministicAction && hitCapableTargets > 1;
    const stepAction = isSetupStep
      ? `${entry.action} (pad mod for Crystallisation)`
      : isDeterministicAction
        ? entry.action
        : isUnionStep
          ? `${entry.action} for any remaining target (union) [principal hit: "${targetLabels.join(" + ")}"]`
          : `${entry.action} for "${targetLabels.join(" + ")}"`;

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
    });

    cur = onHitState;
  }

  if (principalPath.length === 0) return null;

  // Collect reachable optimal-policy mechanics (principal path first, then BFS over reachable states)
  const mechanicsSet = new Set<string>();
  for (const step of principalPath) {
    if (step.actionId !== "restart") mechanicsSet.add(step.actionId);
  }

  let prematureLockWarning: string | undefined;
  const bfsVisited = new Set<string>();
  const bfsQueue: string[] = [sspStateKey(0, 0, 0)];
  bfsVisited.add(sspStateKey(0, 0, 0));

  while (bfsQueue.length > 0) {
    const key = bfsQueue.shift()!;
    const entry = policy[key];
    if (!entry) continue;
    if (entry.actionId !== "restart") {
      mechanicsSet.add(entry.actionId);
    }
    if (entry.prematureLockWarning && !prematureLockWarning) {
      prematureLockWarning = entry.prematureLockWarning;
    }
    for (const tr of entry.transitions) {
      if (isTerminalGoal(tr.hitMask, tr.junkP, tr.junkS) || tr.prob <= 1e-12) continue;
      const nextKey = sspStateKey(tr.hitMask, tr.junkP, tr.junkS, tr.usedEssence, tr.reforged);
      if (!bfsVisited.has(nextKey)) {
        bfsVisited.add(nextKey);
        bfsQueue.push(nextKey);
      }
    }
  }

  if (input.serleTriumph) {
    mechanicsSet.add("serle_triumph");
  }
  if (input.astridCreativityEnabled) {
    mechanicsSet.add("astrid_creativity");
  }

  const mechanicsUsed = [...mechanicsSet];
  const provisionalNotes: string[] = [];
  if (includeForgemarks) {
    provisionalNotes.push(
      `Conquerors 1.0 Varric's Reforging Bench: 1-time Reforge per item using N Forgemarks (N * forgemarkEx for N marked mods; replacement mods become Fractured; Desecrated mods cannot be fractured) optionally combined with 1 suffix-only Bloodvial (minModLevel 65, max 1 per item; draws from exclusive bloodforged suffix pool; provisional uniform estimate (~70 Bloodforged suffixes across 4 Bloodvials; ~15–20 per vial)); market currency prices remain provisional (preserveLockedProb=${preserveLockedProb.toFixed(2)}). ${BLOODFORGED_POOL_NOTE}`,
    );
  }
  if (input.serleTriumph) {
    provisionalNotes.push(
      "Serle's Triumph active: socket-bound rune raises max suffixes to 4 (+1 Suffix Modifier allowed).",
    );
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
    provisionalNotes.push(
      `Transcendent Alloy (provisional price ${prices.alloyEx} ex): Verisium Remnant Alloy (rare_replace, crafted modifier, supports Omen of Dextral Crystallisation) — guarantees Suffix 39–47% increased Cast Speed / Gain 11–16% of Elemental Damage as Extra Cold Damage on Staves.`,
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
    optimalEvEx,
    initialRemainingEx,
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
  };
}
