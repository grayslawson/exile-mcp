import type { AffixSide, CraftOddsResult, ModPoolSpec, ModTierSpec } from "../types.js";
import { BLOODFORGED_POOL_NOTE, RUNEFORGED_INTERACTION_1_0, findBloodvialByName, findForgemarkByName } from "../data/conquerors-1.0.js";
import { findEssenceByName, findMatchingEssences, normalizeEssenceItemClass } from "../data/essences-1.0.js";
import {
  RUNE_INFLUENCE_NAMES,
  activatePoolInfluences,
  findAldurTransformForTarget,
  getAldurEquivalentTargetQueries,
  getRuneForInfluence,
  inferRequiredRuneInfluencesForTargets,
  isRuneInfluence,
  type RuneInfluenceName,
  type RuneInfluenceSpec,
} from "./craftingRunes.js";
import {
  escapeRe,
  getQueryTokens,
  getTierMaxRollForTokens,
  matchesTargetMod,
  normalizeTargetQuery,
  stripTierQualifier,
  type MatchTargetOptions,
} from "./targetMatch.js";

import {
  computeOddsRange,
  type AttemptsRange,
  type OddsRange,
  type WeightSource,
} from "./oddsRange.js";

export { matchesTargetMod, type MatchTargetOptions };
export type { AttemptsRange, OddsRange, WeightSource };

export const LEVER_MIN_LEVEL: Record<string, number> = {
  transmute: 0,
  orb_of_transmutation: 0,
  transmutation: 0,
  transmutation_orb: 0,
  transmute_greater: 44,
  greater_transmute: 44,
  greater_transmutation: 44,
  greater_transmutation_orb: 44,
  greater_orb_of_transmutation: 44,
  transmute_perfect: 70,
  perfect_transmute: 70,
  perfect_transmutation: 70,
  perfect_transmutation_orb: 70,
  perfect_orb_of_transmutation: 70,
  augment: 0,
  orb_of_augmentation: 0,
  augmentation: 0,
  augmentation_orb: 0,
  augment_greater: 44,
  greater_augment: 44,
  greater_augmentation: 44,
  greater_augmentation_orb: 44,
  greater_orb_of_augmentation: 44,
  augment_perfect: 70,
  perfect_augment: 70,
  perfect_augmentation: 70,
  perfect_augmentation_orb: 70,
  perfect_orb_of_augmentation: 70,
  regal: 0,
  regal_orb: 0,
  regal_greater: 35,
  greater_regal: 35,
  greater_regal_orb: 35,
  regal_perfect: 50,
  perfect_regal: 50,
  perfect_regal_orb: 50,
  alchemy: 0,
  alchemy_orb: 0,
  orb_of_alchemy: 0,
  chaos: 0,
  chaos_orb: 0,
  chaos_greater: 35,
  greater_chaos: 35,
  greater_chaos_orb: 35,
  chaos_perfect: 50,
  perfect_chaos: 50,
  perfect_chaos_orb: 50,
  exalt: 0,
  exalted: 0,
  exalt_orb: 0,
  exalted_orb: 0,
  exalt_greater: 35,
  greater_exalt: 35,
  greater_exalted: 35,
  greater_exalt_orb: 35,
  greater_exalted_orb: 35,
  exalt_perfect: 50,
  perfect_exalt: 50,
  perfect_exalted: 50,
  perfect_exalt_orb: 50,
  perfect_exalted_orb: 50,
  desecrate: 0,
  preserved_bone: 0,
  ancient_bone: 40,
  preserved_rib: 0,
  ancient_rib: 40,
  preserved_jawbone: 0,
  ancient_jawbone: 40,
  preserved_collarbone: 0,
  ancient_collarbone: 40,
  forgemark_upgrading: 0,
  sanguar_resin: 0,
  sanguar_resin_forgemark: 0,
  sanguar_thread: 0,
  sanguar_thread_forgemark: 0,
  sanguar_oil: 0,
  sanguar_oil_forgemark: 0,
  forgemark_standard: 0,
  forgemark: 0,
  forgemark_greater: 35,
  greater_forgemark: 35,
  forgemark_perfect: 50,
  perfect_forgemark: 50,
  crimson_copper: 0,
  crimson_copper_forgemark: 0,
  crimson_leather: 0,
  crimson_leather_forgemark: 0,
  crimson_silver: 0,
  crimson_silver_forgemark: 0,
  crimson_iron: 0,
  crimson_iron_forgemark: 0,
  scarlet_hide: 0,
  scarlet_hide_forgemark: 0,
  vermilion_gold: 0,
  vermilion_gold_forgemark: 0,
  sanguine_iron: 35,
  sanguine_iron_forgemark: 35,
  incurable_hide: 35,
  incurable_hide_forgemark: 35,
  auric_gold: 35,
  auric_gold_forgemark: 35,
  sovereign_iron: 50,
  sovereign_iron_forgemark: 50,
  undying_hide: 50,
  undying_hide_forgemark: 50,
  eternal_gold: 50,
  eternal_gold_forgemark: 50,
  bloodvial: 65,
  bloodvial_of_komaki: 65,
  komaki: 65,
  bloodvial_of_eldra: 65,
  eldra: 65,
  bloodvial_of_rithva: 65,
  rithva: 65,
  bloodvial_of_sevira: 65,
  sevira: 65,
};

/**
 * Community-estimate weight multiplier scaling per 1% Catalyst quality consumed by
 * Omen of Catalysing Exaltation: `1 + 0.2 * quality` (5x at 20% quality, 9x at 40% Breach Ring quality,
 * up to 11x at the PoE2 1.0.0 50% hard quality cap with Essence of the Breach).
 */
export const CATALYST_QUALITY_MULTIPLIER_PER_PCT = 0.2;

export interface CatalystSpec {
  id: string;
  name: string;
  modifierLabel: string;
  tags: readonly string[];
  /** Whether this corresponds to a real Breach Catalyst item in PoE2 (vs generic tag filter). */
  isRealCatalyst: boolean;
  aliases: readonly string[];
}

export const CATALYST_SPECS: readonly CatalystSpec[] = [
  {
    id: "flesh",
    name: "Flesh Catalyst",
    modifierLabel: "Life Modifiers",
    tags: ["life"],
    isRealCatalyst: true,
    aliases: ["flesh", "flesh_catalyst", "life", "life_modifiers", "life_modifier"],
  },
  {
    id: "neural",
    name: "Neural Catalyst",
    modifierLabel: "Mana Modifiers",
    tags: ["mana"],
    isRealCatalyst: true,
    aliases: ["neural", "neural_catalyst", "mana", "mana_modifiers", "mana_modifier"],
  },
  {
    id: "carapace",
    name: "Carapace Catalyst",
    modifierLabel: "Defence Modifiers",
    tags: ["armour", "evasion", "energy_shield"],
    isRealCatalyst: true,
    aliases: [
      "carapace",
      "carapace_catalyst",
      "defence",
      "defense",
      "defences",
      "defenses",
      "defence_modifiers",
      "defense_modifiers",
      "armour",
      "evasion",
      "energy_shield",
      "es",
    ],
  },
  {
    id: "uul_netol",
    name: "Uul-Netol's Catalyst",
    modifierLabel: "Physical Modifiers",
    tags: ["physical"],
    isRealCatalyst: true,
    aliases: [
      "uul_netol",
      "uulnetol",
      "uul_netols",
      "uul_netol_s",
      "uul_netol_catalyst",
      "uul_netols_catalyst",
      "uul_netol_s_catalyst",
      "physical",
      "phys",
      "physical_modifiers",
    ],
  },
  {
    id: "xoph",
    name: "Xoph's Catalyst",
    modifierLabel: "Fire Modifiers",
    tags: ["fire"],
    isRealCatalyst: true,
    aliases: ["xoph", "xophs", "xoph_s", "xoph_catalyst", "xophs_catalyst", "xoph_s_catalyst", "fire", "fire_modifiers"],
  },
  {
    id: "tul",
    name: "Tul's Catalyst",
    modifierLabel: "Cold Modifiers",
    tags: ["cold"],
    isRealCatalyst: true,
    aliases: ["tul", "tuls", "tul_s", "tul_catalyst", "tuls_catalyst", "tul_s_catalyst", "cold", "cold_modifiers"],
  },
  {
    id: "esh",
    name: "Esh's Catalyst",
    modifierLabel: "Lightning Modifiers",
    tags: ["lightning"],
    isRealCatalyst: true,
    aliases: [
      "esh",
      "eshs",
      "esh_s",
      "esh_catalyst",
      "eshs_catalyst",
      "esh_s_catalyst",
      "lightning",
      "lightning_modifiers",
    ],
  },
  {
    id: "chayula",
    name: "Chayula's Catalyst",
    modifierLabel: "Chaos Modifiers",
    tags: ["chaos"],
    isRealCatalyst: true,
    aliases: [
      "chayula",
      "chayulas",
      "chayula_s",
      "chayula_catalyst",
      "chayulas_catalyst",
      "chayula_s_catalyst",
      "chaos",
      "chaos_modifiers",
    ],
  },
  {
    id: "reaver",
    name: "Reaver Catalyst",
    modifierLabel: "Attack Modifiers",
    tags: ["attack"],
    isRealCatalyst: true,
    aliases: ["reaver", "reaver_catalyst", "attack", "attack_modifiers"],
  },
  {
    id: "sibilant",
    name: "Sibilant Catalyst",
    modifierLabel: "Caster Modifiers",
    tags: ["caster"],
    isRealCatalyst: true,
    aliases: ["sibilant", "sibilant_catalyst", "caster", "spell", "caster_modifiers"],
  },
  {
    id: "skittering",
    name: "Skittering Catalyst",
    modifierLabel: "Speed Modifiers",
    tags: ["speed"],
    isRealCatalyst: true,
    aliases: ["skittering", "skittering_catalyst", "speed", "speed_modifiers"],
  },
  {
    id: "adaptive",
    name: "Adaptive Catalyst",
    modifierLabel: "Attribute Modifiers",
    tags: ["attribute"],
    isRealCatalyst: true,
    aliases: ["adaptive", "adaptive_catalyst", "attribute", "attributes", "attribute_modifiers"],
  },
  {
    id: "resistance",
    name: "Resistance Catalyst",
    modifierLabel: "Resistance Modifiers",
    tags: ["resistance"],
    isRealCatalyst: false,
    aliases: ["resistance", "resistances", "res", "prismatic", "resistance_modifiers", "resistances_modifiers"],
  },
  {
    id: "elemental",
    name: "Elemental Catalyst",
    modifierLabel: "Elemental Modifiers",
    tags: ["elemental"],
    isRealCatalyst: false,
    aliases: ["elemental", "ele", "elemental_modifiers"],
  },
  {
    id: "critical",
    name: "Critical Catalyst",
    modifierLabel: "Critical Modifiers",
    tags: ["critical"],
    isRealCatalyst: false,
    aliases: ["critical", "crit", "critical_modifiers"],
  },
];

const QUOTE_STRIP_RE = /['’`]/g;
const NON_ALNUM_US_RE = /[^a-z0-9]+/g;
const TRIM_US_RE = /^_+|_+$/g;
const QUALITY_WRAP_RE = /^Quality\s*\(([^)]+)\)/i;
const LEVER_PERFECT_RE = /(?:^|_)perfect(?:$|_)/;
const LEVER_GREATER_RE = /(?:^|_)greater(?:$|_)/;

function normalizeToken(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(QUOTE_STRIP_RE, "")
    .replace(NON_ALNUM_US_RE, "_")
    .replace(TRIM_US_RE, "");
}

const CATALYST_LOOKUP = CATALYST_SPECS.map((spec) => ({
  spec,
  normName: normalizeToken(spec.name),
  normModLabel: normalizeToken(spec.modifierLabel),
  aliasSet: new Set(spec.aliases),
  aliasRegexes: spec.aliases
    .filter((alias) => alias.length >= 3)
    .map((alias) => new RegExp(`(?:^|_)${escapeRe(alias)}(?:$|_)`)),
}));

export function resolveCatalystSpec(raw?: string | null): CatalystSpec | null {
  if (!raw || !raw.trim()) return null;
  let cleaned = raw.trim();
  // Support tooltip labels like "Quality (Fire Modifiers)" -> "Fire Modifiers"
  const qWrap = cleaned.match(QUALITY_WRAP_RE);
  if (qWrap) cleaned = qWrap[1]!.trim();
  // Support PoE2 1.0 "Refined <X> Catalyst" items -> "<X> Catalyst"
  cleaned = cleaned.replace(/^refined\s+/i, "").trim();

  const norm = normalizeToken(cleaned);
  if (!norm) return null;

  for (const entry of CATALYST_LOOKUP) {
    const { spec } = entry;
    if (spec.id === norm || entry.normName === norm || entry.normModLabel === norm) {
      return spec;
    }
    if (entry.aliasSet.has(norm)) return spec;
  }

  // Substring token fallback for phrases like "xophs fire catalyst"
  for (const entry of CATALYST_LOOKUP) {
    for (const re of entry.aliasRegexes) {
      if (re.test(norm)) {
        return entry.spec;
      }
    }
  }
  return null;
}

export type AbyssalLineage = "kurgal" | "amanamu" | "ulaman";

export interface AbyssalLineageOmenSpec {
  lineage: AbyssalLineage;
  lordName: "Kurgal" | "Amanamu" | "Ulaman";
  omenKey: "omen_of_the_blackblooded" | "omen_of_the_liege" | "omen_of_the_sovereign";
  omenName: "Omen of the Blackblooded" | "Omen of the Liege" | "Omen of the Sovereign";
  priceKeys: readonly string[];
  defaultCost: number;
}

export const ABYSSAL_LINEAGE_OMEN_SPECS: readonly AbyssalLineageOmenSpec[] = [
  {
    lineage: "ulaman",
    lordName: "Ulaman",
    omenKey: "omen_of_the_sovereign",
    omenName: "Omen of the Sovereign",
    priceKeys: ["sovereignOmenEx", "sovereignEx", "omenOfTheSovereignEx", "omen_of_the_sovereign", "sovereign_omen"],
    defaultCost: 1.7,
  },
  {
    lineage: "amanamu",
    lordName: "Amanamu",
    omenKey: "omen_of_the_liege",
    omenName: "Omen of the Liege",
    priceKeys: ["liegeOmenEx", "liegeEx", "omenOfTheLiegeEx", "omen_of_the_liege", "liege_omen"],
    defaultCost: 2.9,
  },
  {
    lineage: "kurgal",
    lordName: "Kurgal",
    omenKey: "omen_of_the_blackblooded",
    omenName: "Omen of the Blackblooded",
    priceKeys: [
      "blackbloodedOmenEx",
      "blackbloodedEx",
      "omenOfTheBlackbloodedEx",
      "omen_of_the_blackblooded",
      "blackblooded_omen",
    ],
    defaultCost: 15.4,
  },
];

const ARMOUR_EXCLUDED_LICH_RE =
  /\b(?:helmets?|body\s*armours?|gloves?|boots?|shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|foci|focus|jewels?|emerald|sapphire|ruby|diamond)\b/i;
const WEAPON_OR_JEWELLERY_LICH_RE =
  /\b(?:rings?|amulets?|belts?|jewel(?:ry|lery)|quivers?|bows?|crossbows?|wands?|staves?|staff|sceptres?|daggers?|claws?|spears?|swords?|axes?|maces?|quarterstaves?|quarterstaff|flails?|talismans?|weapons?)\b/i;

export function isAbyssalLineageOmenEligibleClass(itemClass: string): boolean {
  return !ARMOUR_EXCLUDED_LICH_RE.test(itemClass) && WEAPON_OR_JEWELLERY_LICH_RE.test(itemClass);
}

export function resolveTierAbyssalLineage(
  t: Pick<ModTierSpec, "id" | "group" | "text"> & { name?: string; lich?: string },
): AbyssalLineage | undefined {
  const rawLich = t.lich?.toLowerCase();
  if (rawLich === "ulaman" || rawLich === "amanamu" || rawLich === "kurgal") return rawLich;
  const combined = `${t.id} ${t.group} ${t.name ?? ""} ${t.text}`.toLowerCase();
  if (combined.includes("ulaman")) return "ulaman";
  if (combined.includes("amanamu")) return "amanamu";
  if (combined.includes("kurgal")) return "kurgal";
  return undefined;
}

export function parseAbyssalLineageOmen(omens: readonly string[]): AbyssalLineageOmenSpec | null {
  for (const raw of omens) {
    const o = raw.toLowerCase();
    if (o.includes("blackblooded") || o.includes("kurgal")) {
      return ABYSSAL_LINEAGE_OMEN_SPECS.find((s) => s.lineage === "kurgal")!;
    }
    if (o.includes("liege") || o.includes("amanamu")) {
      return ABYSSAL_LINEAGE_OMEN_SPECS.find((s) => s.lineage === "amanamu")!;
    }
    if ((o.includes("sovereign") && !o.includes("sovereign_iron")) || o.includes("ulaman")) {
      return ABYSSAL_LINEAGE_OMEN_SPECS.find((s) => s.lineage === "ulaman")!;
    }
  }
  return null;
}

export function resolveLeverMinLevel(rawLever?: string): { lever: string; minModLevel: number; isDesecrate: boolean } {
  const lever = normalizeToken(rawLever || "exalt") || "exalt";
  const isDesecrate =
    lever.includes("desecrat") ||
    lever.includes("bone") ||
    /(?:^|_)ribs?(?:$|_)/.test(lever) ||
    (rawLever ? /\brib\b/i.test(rawLever) : false);

  if (lever in LEVER_MIN_LEVEL) {
    return { lever, minModLevel: LEVER_MIN_LEVEL[lever]!, isDesecrate };
  }

  const fm = rawLever ? findForgemarkByName(rawLever) : null;
  if (fm) {
    return { lever, minModLevel: fm.minModLevel, isDesecrate: false };
  }
  const bv = rawLever ? findBloodvialByName(rawLever) : null;
  if (bv) {
    return { lever, minModLevel: bv.minModLevel, isDesecrate: false };
  }

  const isPerfect = LEVER_PERFECT_RE.test(lever);
  const isGreater = LEVER_GREATER_RE.test(lever);

  if (lever.includes("forgemark")) {
    return { lever, minModLevel: isPerfect ? 50 : isGreater ? 35 : 0, isDesecrate: false };
  }
  if (lever.includes("bloodvial")) {
    return { lever, minModLevel: 65, isDesecrate: false };
  }
  if (lever.includes("transmut") || lever.includes("augment")) {
    return { lever, minModLevel: isPerfect ? 70 : isGreater ? 44 : 0, isDesecrate };
  }
  if (lever.includes("regal") || lever.includes("chaos") || lever.includes("exalt")) {
    return { lever, minModLevel: isPerfect ? 50 : isGreater ? 35 : 0, isDesecrate };
  }
  if (isDesecrate && lever.includes("ancient")) {
    return { lever, minModLevel: 40, isDesecrate: true };
  }
  return { lever, minModLevel: 0, isDesecrate };
}

export interface ComputeOddsInput {
  pool: ModPoolSpec;
  ilvl: number;
  target: string;
  lever?: string;
  omen?: string | null;
  omens?: string[];
  catalyst?: string | null;
  quality?: number;
  existingGroups?: string[];
  existingFamilies?: string[];
  openPrefixes?: number;
  openSuffixes?: number;
  removablePrefixes?: number;
  removableSuffixes?: number;
  usedPrefixes?: number;
  usedSuffixes?: number;
  maxPrefixes?: number;
  maxSuffixes?: number;
  minTier?: number; // e.g. 1 means T1 only; 2 means T1 or T2
  provenance?: string;
  /** Optional Runeforged rune influences (e.g. ["Chronomancy"]) to activate on top of Base tiers. */
  activeInfluences?: readonly string[];
  /** Snake-case alias accepted from MCP callers. */
  active_influences?: readonly string[];
  /** Internal solver optimization: skip constructing PoE2 1.0 warning strings when caller ignores `.warnings`. */
  skipWarnings?: boolean;
}

export type CraftOddsInput = ComputeOddsInput;

export interface RequiredRuneInfluenceInfo {
  runeName: string;
  influence: RuneInfluenceName;
  socketBound: true;
  limit: 1;
}

export interface AldurTransformHint {
  runeName: string;
  targetElement: string;
  equivalentTargets: string[];
  directHitProbability: number;
  combinedHitProbability: number;
  multiplier: number;
  note: string;
}

export type CraftOddsWeightSource = WeightSource | "incomplete_base_pool";

export interface CraftOddsResultWithDetails extends CraftOddsResult {
  omens?: string[];
  catalyst?: string | null;
  catalystQuality?: number;
  catalystMultiplier?: number;
  warnings?: string[];
  desecratedWeightsEstimated?: boolean;
  partialWeights?: boolean;
  incompletePool?: boolean;
  exclusivePool?: string;
  hitProbabilityRange?: OddsRange;
  expectedAttemptsRange?: AttemptsRange | null;
  weightSource?: CraftOddsWeightSource;
  activeInfluences?: RuneInfluenceName[];
  requiredRuneInfluences?: RequiredRuneInfluenceInfo[];
  withRuneOdds?: {
    runeName: string;
    influence: RuneInfluenceName;
    hitProbability: number;
    expectedAttempts: number | null;
    targetWeight: number;
    totalPoolWeight: number;
  };
  aldurTransformHint?: AldurTransformHint;
}

function attachOddsRange(
  result: CraftOddsResultWithDetails,
  weightSource: CraftOddsWeightSource,
): CraftOddsResultWithDetails {
  const isIncomplete = weightSource === "incomplete_base_pool";
  const resolvedSource: CraftOddsWeightSource = isIncomplete
    ? "incomplete_base_pool"
    : result.hitProbability <= 0 || result.hitProbability >= 1
      ? "deterministic"
      : weightSource;
  const range = computeOddsRange(result.hitProbability, {
    weightSource: isIncomplete ? "community_estimate" : (resolvedSource as WeightSource),
  });
  return {
    ...result,
    hitProbabilityRange: range.hitProbabilityRange,
    expectedAttemptsRange: range.expectedAttemptsRange,
    weightSource: resolvedSource,
  };
}

/** Mod families whose member mod groups are mutually exclusive on an item in PoE2 1.0. */
export const EXCLUSIVE_MOD_FAMILIES = new Set<string>(["increasesocketedgemlevel"]);

const BASE_ATTRIBUTES = ["Strength", "Dexterity", "Intelligence"] as const;
const BASE_ATTRIBUTE_PATTERNS = [
  {
    attr: "Strength",
    rangeRe: /^\+#\s+to\s+Strength$/i,
    textRe: /(?:^|\s)\+#\s+to\s+Strength$/i,
    queryRe: /\bstrength\b|\bstr\b/i,
  },
  {
    attr: "Dexterity",
    rangeRe: /^\+#\s+to\s+Dexterity$/i,
    textRe: /(?:^|\s)\+#\s+to\s+Dexterity$/i,
    queryRe: /\bdexterity\b|\bdex\b/i,
  },
  {
    attr: "Intelligence",
    rangeRe: /^\+#\s+to\s+Intelligence$/i,
    textRe: /(?:^|\s)\+#\s+to\s+Intelligence$/i,
    queryRe: /\bintelligence\b|\bint\b/i,
  },
] as const;

const INFINITE_ESSENCE_RE = /\bInfinite\b/i;
const ALL_ATTRIBUTES_RE = /\ball\s+attributes\b/i;
const STR_WORD_RE = /\bstrength\b/i;
const DEX_WORD_RE = /\bdexterity\b/i;
const INT_WORD_RE = /\bintelligence\b/i;
const OMEN_SPLIT_RE = /\s*(?:\+|,|&|;|\band\b)\s*/i;
const PAREN_EXTRACT_RE = /\(([^)]+)\)/;
const PAREN_STRIP_RE = /\s*\([^)]+\)/g;
const CATALYS_HINT_RE = /catalys|catalyz/i;

/**
 * Resolves hit probability for Essence of the Infinite ("Strength, Dexterity or Intelligence"),
 * which rolls uniformly among the attributes that can actually spawn in the item's base mod pool.
 */
export function resolveInfiniteEssenceHitProb(
  pool: ModPoolSpec,
  target: string,
  essenceName: string,
): { hitProb: number; spawnableAttrs: string[]; requestedAttrs: string[]; note?: string } {
  if (!INFINITE_ESSENCE_RE.test(essenceName)) {
    return { hitProb: 1, spawnableAttrs: [], requestedAttrs: [] };
  }
  const spawnableAttrs: string[] = [];
  for (const spec of BASE_ATTRIBUTE_PATTERNS) {
    if (
      pool.tiers.some(
        (t) =>
          (!t.influence || t.influence === "Base") &&
          t.weight > 0 &&
          (t.ranges?.some((r) => spec.rangeRe.test((r.text ?? "").trim())) || spec.textRe.test(t.text.trim())),
      )
    ) {
      spawnableAttrs.push(spec.attr);
    }
  }
  const tl = target.toLowerCase();
  if (
    ALL_ATTRIBUTES_RE.test(tl) ||
    (STR_WORD_RE.test(tl) && DEX_WORD_RE.test(tl) && INT_WORD_RE.test(tl))
  ) {
    return { hitProb: 1, spawnableAttrs, requestedAttrs: [...BASE_ATTRIBUTES] };
  }
  const requestedAttrs: string[] = [];
  for (const spec of BASE_ATTRIBUTE_PATTERNS) {
    if (spec.queryRe.test(tl)) requestedAttrs.push(spec.attr);
  }
  if (requestedAttrs.length === 0 || spawnableAttrs.length === 0) {
    return { hitProb: 1, spawnableAttrs, requestedAttrs };
  }
  const matching = requestedAttrs.filter((a) => spawnableAttrs.includes(a));
  if (matching.length === 0) {
    return {
      hitProb: 0,
      spawnableAttrs,
      requestedAttrs,
      note: `${essenceName} can only roll ${spawnableAttrs.join(" / ")} on ${pool.itemClass} (${requestedAttrs.join(", ")} cannot spawn in this pool).`,
    };
  }
  const hitProb = matching.length / spawnableAttrs.length;
  const note =
    spawnableAttrs.length === 1
      ? `${essenceName} rolls ${spawnableAttrs[0]} (100% — only ${spawnableAttrs[0]} spawns in ${pool.itemClass}).`
      : `${essenceName} chooses uniformly among ${spawnableAttrs.join(" / ")} on ${pool.itemClass} (${(hitProb * 100).toFixed(1)}% / ${matching.length}-in-${spawnableAttrs.length} for ${matching.join(", ")}).`;
  return { hitProb, spawnableAttrs, requestedAttrs, note };
}

// Target matching helpers imported from ./targetMatch.ts

function parseOmensInput(
  omen?: string | null,
  omens?: string[],
): { normalized: string[]; display: string | null; embeddedCatalystHint: string | null } {
  const rawParts: string[] = [];
  if (omen && omen.trim()) {
    rawParts.push(...omen.split(OMEN_SPLIT_RE));
  }
  if (omens && omens.length > 0) {
    for (const item of omens) {
      if (item && item.trim()) {
        rawParts.push(...item.split(OMEN_SPLIT_RE));
      }
    }
  }

  let embeddedCatalystHint: string | null = null;
  const normalized: string[] = [];
  const seen = new Set<string>();

  for (const part of rawParts) {
    let trimmed = part.trim();
    if (!trimmed) continue;
    // Extract optional embedded catalyst hint e.g. "Omen of Catalysing Exaltation (Xoph)"
    const paren = trimmed.match(PAREN_EXTRACT_RE);
    if (paren && CATALYS_HINT_RE.test(trimmed)) {
      if (!embeddedCatalystHint) embeddedCatalystHint = paren[1]!.trim();
      trimmed = trimmed.replace(PAREN_STRIP_RE, "").trim();
    }
    const norm = normalizeToken(trimmed);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      normalized.push(norm);
    }
  }

  return {
    normalized,
    display: normalized.length > 0 ? normalized.join(" + ") : null,
    embeddedCatalystHint,
  };
}

export interface Poe2100WarningInput {
  itemClass: string;
  poolItemClass?: string;
  baseType?: string;
  ilvl?: number;
  hasFractured?: boolean;
  lever?: string;
  targets?: readonly string[];
  existingLines?: readonly string[];
  omens?: readonly string[];
  quality?: number;
  matchedTiers?: readonly Pick<ModTierSpec, "id" | "side" | "text">[];
}

const MARTIAL_WEAPON_CLASS_RE =
  /\b(?:bows?|crossbows?|quarterstaves|quarterstaff|spears?|one hand swords?|two hand swords?|one hand axes?|two hand axes?|one hand maces?|two hand maces?|daggers?|claws?|flails?|talismans?|trarthan\s+cannons?)\b/i;

/**
 * Emits PoE2 1.0.0 ("Conquerors of Wraeclast") crafting guardrails, pool-removal warnings,
 * prefix-flip notices, and provisional pre-cutover provenance notes.
 */
export function collectPoe2100CraftWarnings(input: Poe2100WarningInput): string[] {
  const warnings: string[] = [];
  const seen = new Set<string>();
  const add = (msg: string) => {
    if (!seen.has(msg)) {
      seen.add(msg);
      warnings.push(msg);
    }
  };

  const cls = input.itemClass || "";
  const poolCls = input.poolItemClass || cls;
  const combinedCls = `${cls} ${poolCls}`.trim();
  const targets = input.targets ?? [];
  const lines = input.existingLines ?? [];
  const allQueries = [...targets, ...lines];
  const matched = input.matchedTiers ?? [];
  const omens = input.omens ?? [];

  if (input.quality != null && Number.isFinite(input.quality)) {
    if (input.quality > 50) {
      add(
        "PoE2 1.0.0 Quality Cap (50%): Quality clamped to the 50% hard cap (Essence of the Breach applies +20% to Maximum Quality as a Fractured Modifier).",
      );
    } else if (input.quality > 40) {
      add(
        "PoE2 1.0.0 Quality Cap (50%): Quality above 40% reaches up to the 50% hard cap via Essence of the Breach (+20% to Maximum Quality as a Fractured Modifier).",
      );
    }
  }

  if (/\b(?:tower\s+shields?|crest\s+shields?|targes?|shields?\s*\()/i.test(combinedCls)) {
    add(
      `PoE2 1.0.0 Shield Split: Shields split into Tower Shields, Crest Shields, and Targes (Targes grant Parry instead of Raise Shield); using the ${poolCls} pool.`,
    );
  }

  if (input.baseType && /\bbladed\s+spear\b/i.test(input.baseType)) {
    add("PoE2 1.0.0 Base Rename: Sword Spear was renamed to Bladed Spear in 1.0.0 (uses the Spears mod pool).");
  }

  if (/\b(?:wand|wands|staff|staves|focus|foci)\b/i.test(combinedCls)) {
    const wantsSpellGem =
      allQueries.some(
        (q) =>
          (/\b(?:spell|fire|cold|lightning|chaos|physical)\b/i.test(q) && /\b(?:skills?|gems?|level)\b/i.test(q)) ||
          /^\+\d+\s+(?:all\s+)?(?:spell|fire|cold|lightning|chaos|physical)\b/i.test(q.trim()),
      ) || matched.some((t) => /SpellGemsLevel/i.test(t.id) || /level of all .*spell skills/i.test(t.text));
    if (wantsSpellGem) {
      add(
        "PoE2 1.0.0 Spell Gem Level Prefix Flip & Caps: On Staves, Wands, and Foci, +Level to Spell Skills flipped from Suffix to Prefix in 1.0.0 and was capped (Staff: +4 all / +5 specific; Wand: +3 all / +4 specific; Focus: +1 all). Use Omen of Sinistral Exaltation (NOT Omen of Dextral Exaltation) to target spell gem levels.",
      );
    }

    const wantsCasterDmg = targets.some(
      (q) => /\b(?:spell|fire|cold|lightning|chaos|elemental|physical)\s+damage\b/i.test(q) && !/critical/i.test(q),
    );
    if (wantsCasterDmg) {
      add(
        "PoE2 1.0.0 Caster Prefix Rework: Spell Damage prefixes on Staves, Wands, and Foci changed from increased to more damage, and the element-specific damage prefixes no longer roll.",
      );
    }

    if (/\bwands?\b/i.test(combinedCls) && allQueries.some((q) => /\bbleed(?:ing)?\b/i.test(q))) {
      add(
        "PoE2 1.0.0 Wand Desecrated Rework: The Desecrated Wand prefix granting 27–38% increased Magnitude of Bleeding you inflict was replaced in PoE2 1.0.0 with 74–89% increased Damage Over Time.",
      );
    }
  }

  if (/\b(?:emerald|sapphire|ruby|diamond|jewels?)\b/i.test(combinedCls)) {
    const removedMods: string[] = [];
    const hasCritChance =
      allQueries.some((q) => /\bcrit(?:ical)?\s*(?:hit\s*)?chance\b/i.test(q)) ||
      matched.some((t) => /CriticalChance/i.test(t.id));
    const hasWeaponAttackSpeed =
      allQueries.some(
        (q) =>
          /\b(?:bow|crossbow|quarterstaff|quarterstaves|spear)s?\b.*\b(?:attack\s*speed|speed)\b|\b(?:attack\s*speed|speed)\b.*\b(?:bow|crossbow|quarterstaff|quarterstaves|spear)s?\b/i.test(
            q,
          ),
      ) || matched.some((t) => /(?:BowSpeed|CrossbowSpeed|QuarterstaffSpeed|SpearAttackSpeed)/i.test(t.id));
    const hasSpecificCritDmg =
      allQueries.some(
        (q) =>
          /\bcrit(?:ical)?\b/i.test(q) &&
          /\b(?:damage|dmg|multi(?:plier)?|bonus)\b/i.test(q) &&
          /\b(?:attack|spell|spear|bow|crossbow|quarterstaff|quarterstaves)s?\b/i.test(q),
      ) || matched.some((t) => /(?:AttackCriticalDamage|SpellCriticalDamage|SpearCriticalDamage)/i.test(t.id));
    const hasBleedOnHit =
      allQueries.some(
        (q) =>
          /\bbleed(?:ing)?(?:\s+on\s+hit|\s+chance)?\b/i.test(q) &&
          !/\b(?:duration|magnitude)\b/i.test(q),
      ) || matched.some((t) => /BleedingChance|BleedChance/i.test(t.id));
    const hasPoisonChance =
      allQueries.some(
        (q) =>
          /\bpoison(?:\s+chance|\s+on\s+hit)?\b/i.test(q) &&
          !/\b(?:duration|magnitude)\b/i.test(q),
      ) || matched.some((t) => /PoisonChance/i.test(t.id));
    const hasBlind =
      allQueries.some((q) => /\bblind\b/i.test(q) && !/\bblind\s+effect\b/i.test(q)) ||
      matched.some((t) => /BlindonHit/i.test(t.id));
    const hasDaze = allQueries.some((q) => /\bdaze\b/i.test(q)) || matched.some((t) => /Daze/i.test(t.id));
    const hasIncision = allQueries.some((q) => /\bincision\b/i.test(q)) || matched.some((t) => /Incision/i.test(t.id));

    if (hasCritChance) removedMods.push("Critical Hit Chance");
    if (hasWeaponAttackSpeed) removedMods.push("weapon-specific Attack Speed");
    if (hasSpecificCritDmg) removedMods.push("weapon-/skill-specific Critical Damage Bonus");
    if (hasBleedOnHit) removedMods.push("Bleeding on Hit");
    if (hasPoisonChance) removedMods.push("Poison chance");
    if (hasBlind) removedMods.push("Blind on Hit");
    if (hasDaze) removedMods.push("Daze on Hit");
    if (hasIncision) removedMods.push("Incision on Hit");

    if (removedMods.length > 0) {
      add(
        `PoE2 1.0.0 Jewel Pool Removal: ${removedMods.join(", ")} can no longer roll on Jewels in PoE2 1.0.0 (removed from Jewel modifier pools along with weapon/skill-specific Critical Damage Bonus and weapon-specific Attack Speed; generic Attack Speed, generic Critical Damage Bonus, and increased effect of Ailments from Critical Hits now roll on Ruby/Emerald/Sapphire/Diamond Jewels, and Liquid Contempt +1 Prefix / +1 Suffix mods are Fractured).`,
      );
    } else if (
      /\b(?:ruby|emerald|sapphire)\b/i.test(combinedCls) &&
      allQueries.some((q) => /\bcrit(?:ical)?\s*(?:damage\s*bonus|dmg|damage|multi(?:plier)?|ailment)\b/i.test(q))
    ) {
      add(
        "PoE2 1.0.0 Jewel Pool Update: Generic Critical Damage Bonus and increased effect of Ailments from Critical Hits can now roll on all Jewel types (Ruby, Emerald, Sapphire, Diamond); weapon/skill-specific Critical Damage Bonus and weapon-specific Attack Speed were removed.",
      );
    }
  }

  if (/\bgloves?\b/i.test(combinedCls)) {
    const wantsCritBonus =
      allQueries.some((q) => /\bcrit(?:ical)?\s*(?:damage\s*bonus|dmg|damage|multi(?:plier)?)\b/i.test(q)) ||
      matched.some((t) => /CriticalMultiplier/i.test(t.id));
    const wantsCritChance = allQueries.some((q) => /\bcrit(?:ical)?\s*(?:hit\s*)?chance\b/i.test(q));
    const wantsRemovedGlovesDesecrated =
      allQueries.some((q) => /\b(?:daze|incision)\b/i.test(q)) ||
      matched.some((t) => /(?:DazeChance|IncisionChance)/i.test(t.id));

    if (wantsCritBonus) {
      add(
        "PoE2 1.0.0 Gloves Crit Swap: Critical Damage Bonus can no longer roll on Gloves in PoE2 1.0.0 (Critical Hit Chance now rolls on Gloves instead).",
      );
    } else if (wantsCritChance) {
      add(
        "PoE2 1.0.0 Gloves Crit Swap: Critical Hit Chance can now roll on Gloves in PoE2 1.0.0 (replacing Critical Damage Bonus).",
      );
    }
    if (wantsRemovedGlovesDesecrated) {
      add(
        "PoE2 1.0.0 Gloves Desecrated Removal: of Amanamu (chance to Daze on Hit) and Desecrated chance to inflict Incision on Hit with Attacks can no longer roll on Gloves in PoE2 1.0.0.",
      );
    }
  }

  if (MARTIAL_WEAPON_CLASS_RE.test(combinedCls)) {
    const wantsWeaponCrit =
      allQueries.some(
        (q) =>
          /\bcrit(?:ical)?\s*(?:hit\s*)?chance\b/i.test(q) &&
          !/\b(?:damage\s*bonus|dmg|damage|multi(?:plier)?)\b/i.test(q),
      ) || matched.some((t) => /^Local(?:Increased)?CriticalStrikeChance/i.test(t.id));
    if (wantsWeaponCrit) {
      add(
        "PoE2 1.0.0 Weapon Local Crit Chance: Critical Hit Chance modifiers on Martial Weapons converted from flat +#% to local #% increased Critical Hit Chance (57–66% at Tier 1); Celestial Alloy also grants 5–8% increased Critical Hit Chance on Martial Weapons.",
      );
    }
  }

  const normLever = input.lever ? normalizeToken(input.lever) : "";
  if (normLever.includes("celestial_alloy")) {
    add(
      "PoE2 1.0.0 Celestial Alloy: Celestial Alloy now grants 5–8% increased Critical Hit Chance on Martial Weapons (previously 5–8% increased Attack Speed).",
    );
  }
  if (normLever.includes("swift_alloy")) {
    add(
      "PoE2 1.0.0 Swift Alloy: Swift Alloy no longer grants Flasks Gain 0.75–1 Charges per Second when used on a Belt.",
    );
  }
  if (/(?:chilling|blazing|crackling|void)_flux/.test(normLever)) {
    add(
      "PoE2 1.0.0 Elemental/Void Flux: Chilling, Blazing, Crackling, and Void Fluxes now transform a single random modifier to their corresponding type and can no longer create multiple modifiers of the same type.",
    );
  }

  if (omens.some((o) => /crystallis|crystalliz/i.test(o))) {
    add(
      "PoE2 1.0.0 Crystallisation & Alloys: Omen of Sinistral Crystallisation and Omen of Dextral Crystallisation now also apply to Alloys (Celestial Alloy grants 5–8% increased Critical Hit Chance on Martial Weapons; Swift Alloy no longer grants Flask Charges per second on Belts).",
    );
  }

  if (omens.some((o) => /chaotic[_\s]+(?:rarity|quantity|monsters|effectiveness)/i.test(o))) {
    add(
      "PoE2 1.0.0 Removed Ritual Omen: Omen of Chaotic Rarity, Omen of Chaotic Quantity, Omen of Chaotic Monsters, and Omen of Chaotic Effectiveness are no longer obtainable in PoE2 1.0.0.", // legacy-guard
    );
  }

  const isRuneforgedBase = Boolean(
    input.baseType && RUNEFORGED_INTERACTION_1_0.basePrefixPattern.test(input.baseType.trim()),
  );
  const hasBloodforgedSkillMod = allQueries.some((q) => /^\s*Grants Skill:/i.test(q));
  const hasFractured = Boolean(input.hasFractured) || lines.some((l) => /\(fractured\)/i.test(l));
  if (isRuneforgedBase && (hasFractured || hasBloodforgedSkillMod)) {
    add(
      `Runeforged base (${input.baseType}): Kalguuran Runeforging at Farrow's Verisium Anvil adds Runic Ward (trading off base Armour/Evasion/ES above ilvl 55) and carries un-fracture risk that can strip Fractured status${hasBloodforgedSkillMod ? " or bug/strip/de-level Bloodforged 'Grants Skill:' modifiers" : ""}.`,
    );
  } else if (isRuneforgedBase && (input.ilvl == null || input.ilvl > 55)) {
    add(
      `Runeforged base (${input.baseType}): Kalguuran Runeforging at Farrow's Verisium Anvil adds Runic Ward (trading off base Armour/Evasion/ES above ilvl 55) and carries un-fracture risk if applied to Fractured or Bloodforged 'Grants Skill:' items.`,
    );
  }

  return warnings;
}

/**
 * Exact conditional mod-pool hit odds for a single PoE2 orb/omen draw.
 * Enforces ilvl caps, Greater/Perfect minimum mod level floors, existing mod-group blocking,
 * Sinistral/Dextral side restrictions, multi-omen combinations, and Omen of Catalysing Exaltation
 * jewelry catalyst tag weight multipliers.
 */
export function computeCraftOdds(input: ComputeOddsInput): CraftOddsResultWithDetails {
  if (!Number.isFinite(input.ilvl) || input.ilvl < 1 || input.ilvl > 100) {
    throw new RangeError(
      `Invalid item level (${String(input.ilvl)}): ilvl must be a finite number between 1 and 100.`,
    );
  }
  const { lever, minModLevel, isDesecrate } = resolveLeverMinLevel(input.lever);
  const { normalized: omens, display: omen, embeddedCatalystHint } = parseOmensInput(input.omen, input.omens);
  const blocked = new Set((input.existingGroups ?? []).map((g) => g.toLowerCase()));
  const blockedFamilies = new Set(
    (input.existingFamilies ?? [])
      .map((f) => f.toLowerCase())
      .filter((f) => EXCLUSIVE_MOD_FAMILIES.has(f)),
  );

  const maxP = input.maxPrefixes ?? input.pool.maxPrefixes ?? 3;
  const maxS = input.maxSuffixes ?? input.pool.maxSuffixes ?? 3;
  const usedP = input.usedPrefixes ?? (input.openPrefixes !== undefined ? Math.max(0, maxP - input.openPrefixes) : 0);
  const usedS = input.usedSuffixes ?? (input.openSuffixes !== undefined ? Math.max(0, maxS - input.openSuffixes) : 0);
  const openP = input.openPrefixes ?? Math.max(0, maxP - usedP);
  const openS = input.openSuffixes ?? Math.max(0, maxS - usedS);
  const remP = Math.max(0, input.removablePrefixes ?? 0);
  const remS = Math.max(0, input.removableSuffixes ?? 0);

  const hasSinistralRemoval = omens.some(
    (o) => o.includes("sinistral_erasure") || o.includes("sinistral_annul"),
  );
  const hasDextralRemoval = omens.some(
    (o) => o.includes("dextral_erasure") || o.includes("dextral_annul"),
  );
  const hasSinistralAddition = omens.some(
    (o) =>
      o.includes("sinistral_exalt") ||
      o.includes("sinistral_necromancy") ||
      (o.includes("sinistral") &&
        !o.includes("sinistral_erasure") &&
        !o.includes("sinistral_annul") &&
        !o.includes("sinistral_crystallis")),
  );
  const hasDextralAddition = omens.some(
    (o) =>
      o.includes("dextral_exalt") ||
      o.includes("dextral_necromancy") ||
      (o.includes("dextral") &&
        !o.includes("dextral_erasure") &&
        !o.includes("dextral_annul") &&
        !o.includes("dextral_crystallis")),
  );
  const hasGreaterExaltation = omens.some((o) => /(?:^|_)greater_exalt(?:ation)?(?:$|_)/.test(o));
  const hasCatalysing = omens.some((o) => o.includes("catalys") || o.includes("catalyz"));
  const hasAbyssalEchoes = omens.some((o) => o.includes("abyssal_echo"));
  const lineageOmen = isDesecrate ? parseAbyssalLineageOmen(omens) : null;

  const isChaosLever = /(?:^|_)chaos(?:_|$)/.test(lever) && !lever.includes("chaotic");
  const useTwoStepChaos =
    isChaosLever &&
    remP + remS > 0 &&
    !hasSinistralRemoval &&
    !hasDextralRemoval &&
    !hasSinistralAddition &&
    !hasDextralAddition;

  const chaosBranches: Array<{ removed: AffixSide; prob: number; openSides: Set<AffixSide> }> = [];
  if (useTwoStepChaos) {
    const totalRem = remP + remS;
    if (remP > 0) {
      const openSides = new Set<AffixSide>();
      if (usedP - 1 < maxP) openSides.add("prefix");
      if (usedS < maxS) openSides.add("suffix");
      chaosBranches.push({ removed: "prefix", prob: remP / totalRem, openSides });
    }
    if (remS > 0) {
      const openSides = new Set<AffixSide>();
      if (usedP < maxP) openSides.add("prefix");
      if (usedS - 1 < maxS) openSides.add("suffix");
      chaosBranches.push({ removed: "suffix", prob: remS / totalRem, openSides });
    }
  }

  const allowedSides = new Set<AffixSide>();
  if (useTwoStepChaos) {
    for (const b of chaosBranches) {
      for (const s of b.openSides) allowedSides.add(s);
    }
  } else if (isChaosLever && hasSinistralRemoval && !hasDextralRemoval) {
    const postOpenP = Math.min(maxP, openP + 1);
    const postOpenS = openS;
    if (postOpenP > 0) allowedSides.add("prefix");
    if (postOpenS > 0) allowedSides.add("suffix");
  } else if (isChaosLever && hasDextralRemoval && !hasSinistralRemoval) {
    const postOpenS = Math.min(maxS, openS + 1);
    const postOpenP = openP;
    if (postOpenP > 0) allowedSides.add("prefix");
    if (postOpenS > 0) allowedSides.add("suffix");
  } else if (hasSinistralAddition && !hasDextralAddition) {
    if (openP > 0) allowedSides.add("prefix");
  } else if (hasDextralAddition && !hasSinistralAddition) {
    if (openS > 0) allowedSides.add("suffix");
  } else {
    if (openP > 0) allowedSides.add("prefix");
    if (openS > 0) allowedSides.add("suffix");
  }

  const essence = input.lever ? findEssenceByName(input.lever) : null;
  if (essence) {
    const canonicalClass = normalizeEssenceItemClass(input.pool.itemClass);
    const classRule = essence.rules.find((r) => r.allowedClasses.includes(canonicalClass));
    const warnings = input.skipWarnings
      ? []
      : collectPoe2100CraftWarnings({
          itemClass: input.pool.itemClass,
          lever,
          targets: [input.target],
          omens,
          quality: input.quality,
        });

    if (!classRule) {
      warnings.push(
        `${essence.name} cannot be applied to ${canonicalClass || input.pool.itemClass} in PoE2 1.0.0.`,
      );
      return attachOddsRange({
        base: input.pool.itemClass,
        ilvl: input.ilvl,
        lever,
        minModLevel: 0,
        omen,
        ...(omens.length > 0 ? { omens } : {}),
        warnings,
        hitProbability: 0,
        expectedAttempts: null,
        targetWeight: 0,
        totalPoolWeight: 0,
        eligibleTierCount: 0,
        matchedTiers: [],
        provenance: input.provenance ?? "exile-mcp PoE2 1.0.0 essence rules engine",
      }, "deterministic");
    }

    const slotOpen =
      classRule.side === "prefix"
        ? openP > 0
        : classRule.side === "suffix"
          ? openS > 0
          : openP > 0 || openS > 0;
    const matched = findMatchingEssences({
      itemClass: input.pool.itemClass,
      target: input.target,
      pool: input.pool,
      mechanisms: [essence.mechanism],
    });
    const exact = matched.exactMatches.find((m) => m.essence.name === essence.name);
    const downgrade = matched.budgetDowngrades.find((m) => m.essence.name === essence.name);

    if (!slotOpen && essence.mechanism === "magic_to_rare") {
      warnings.push(
        `${essence.name} guarantees "${classRule.modText}" (${classRule.side}), but no ${classRule.side} slot is open.`,
      );
      return attachOddsRange({
        base: input.pool.itemClass,
        ilvl: input.ilvl,
        lever,
        minModLevel: classRule.modLevel,
        omen,
        ...(omens.length > 0 ? { omens } : {}),
        warnings,
        hitProbability: 0,
        expectedAttempts: null,
        targetWeight: 0,
        totalPoolWeight: 1,
        eligibleTierCount: 0,
        matchedTiers: [],
        provenance: input.provenance ?? "exile-mcp PoE2 1.0.0 essence rules engine",
      }, "deterministic");
    }

    if (!exact) {
      warnings.push(
        downgrade
          ? downgrade.reason
          : `${essence.name} on ${canonicalClass} guarantees "${classRule.modText}" (mod level ${classRule.modLevel}), which does not match "${input.target}".`,
      );
      return attachOddsRange({
        base: input.pool.itemClass,
        ilvl: input.ilvl,
        lever,
        minModLevel: classRule.modLevel,
        omen,
        ...(omens.length > 0 ? { omens } : {}),
        warnings,
        hitProbability: 0,
        expectedAttempts: null,
        targetWeight: 0,
        totalPoolWeight: 1,
        eligibleTierCount: 0,
        matchedTiers: [],
        provenance: input.provenance ?? "exile-mcp PoE2 1.0.0 essence rules engine",
      }, "deterministic");
    }

    const tierSide: AffixSide = classRule.side === "both" ? "prefix" : classRule.side;
    const infResolution =
      essence.family === "Infinite"
        ? resolveInfiniteEssenceHitProb(input.pool, input.target, essence.name)
        : { hitProb: 1, spawnableAttrs: [], requestedAttrs: [] };
    if (infResolution.note) {
      warnings.push(infResolution.note);
    }
    if (infResolution.hitProb <= 0) {
      return attachOddsRange({
        base: input.pool.itemClass,
        ilvl: input.ilvl,
        lever,
        minModLevel: classRule.modLevel,
        omen,
        ...(omens.length > 0 ? { omens } : {}),
        warnings,
        hitProbability: 0,
        expectedAttempts: null,
        targetWeight: 0,
        totalPoolWeight: 1,
        eligibleTierCount: 0,
        matchedTiers: [],
        provenance: input.provenance ?? "exile-mcp PoE2 1.0.0 essence rules engine",
      }, "deterministic");
    }
    const essPoolWeight =
      infResolution.hitProb < 1 && infResolution.spawnableAttrs.length > 0
        ? infResolution.spawnableAttrs.length
        : 1;
    const essTargetWeight =
      infResolution.hitProb < 1 && infResolution.spawnableAttrs.length > 0
        ? Math.max(1, Math.round(infResolution.hitProb * essPoolWeight))
        : 1;
    return attachOddsRange({
      base: input.pool.itemClass,
      ilvl: input.ilvl,
      lever,
      minModLevel: classRule.modLevel,
      omen,
      ...(omens.length > 0 ? { omens } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      hitProbability: infResolution.hitProb,
      expectedAttempts: Math.round((1 / infResolution.hitProb) * 100) / 100,
      targetWeight: essTargetWeight,
      totalPoolWeight: essPoolWeight,
      eligibleTierCount: 1,
      matchedTiers: [
        {
          id: `essence:${essence.name}`,
          group: `essence:${essence.family.toLowerCase()}`,
          text: classRule.modText,
          tier: 1,
          ilvl: classRule.modLevel,
          weight: essTargetWeight,
          side: tierSide,
        },
      ],
      provenance: input.provenance ?? "exile-mcp PoE2 1.0.0 essence rules engine",
    }, "deterministic");
  }

  const fmSpec = input.lever ? findForgemarkByName(input.lever) : null;
  const bvSpec = input.lever ? findBloodvialByName(input.lever) : null;
  const isBloodvialLever = Boolean(bvSpec || lever.includes("bloodvial"));
  const isStandardForgemark =
    lever === "forgemark_standard" || fmSpec?.tier === "standard";
  const isUpgradingForgemark =
    lever === "forgemark_upgrading" || fmSpec?.tier === "upgrading";

  if (isBloodvialLever) {
    allowedSides.delete("prefix");
  }

  const warnings: string[] = [];
  const canonicalClass = normalizeEssenceItemClass(input.pool.itemClass);
  if (fmSpec && canonicalClass && !fmSpec.allowedClasses.includes(canonicalClass)) {
    warnings.push(`${fmSpec.name} cannot be applied to ${canonicalClass} in PoE2 1.0.`);
  }
  if (bvSpec && canonicalClass && !bvSpec.allowedClasses.includes(canonicalClass)) {
    warnings.push(`${bvSpec.name} cannot be applied to ${canonicalClass} in PoE2 1.0.`);
  }
  if (isStandardForgemark && input.ilvl > 64) {
    warnings.push(
      `Standard Forgemarks (${fmSpec?.name ?? "Crimson Iron / Scarlet Hide / Vermilion Gold"}) only apply up to item level 64; ilvl ${input.ilvl} requires a Greater (minModLevel 35) or Perfect (minModLevel 50) Forgemark.`,
    );
  }
  if (isUpgradingForgemark && input.ilvl > 35) {
    warnings.push(
      `Upgrading Reforging currencies (${fmSpec?.name ?? "Sanguar Resin / Thread / Oil (formerly Crimson Copper / Leather / Silver)"}) only apply up to item level 35 (item is ilvl ${input.ilvl}).`,
    );
  }
  if (isBloodvialLever && input.ilvl < 65) {
    warnings.push(
      `${bvSpec?.name ?? "Bloodvial"} enforces minModLevel 65 on suffixes, which exceeds item level ${input.ilvl}.`,
    );
  }

  if (isUpgradingForgemark) {
    if (!input.skipWarnings) {
      for (const w of collectPoe2100CraftWarnings({
        itemClass: input.pool.itemClass,
        lever,
        targets: [input.target],
        omens,
        quality: input.quality,
      })) {
        if (!warnings.includes(w)) warnings.push(w);
      }
      warnings.push(
        `${fmSpec?.name ?? "Sanguar Resin / Thread / Oil"} upgrades an existing modifier's tier by +1 at Varric's Reforging Bench (up to ilvl 35); it does NOT replace modifiers from the random mod pool or fracture modifiers.`,
      );
    }
    return attachOddsRange({
      base: input.pool.itemClass,
      ilvl: input.ilvl,
      lever,
      minModLevel,
      omen,
      ...(omens.length > 0 ? { omens } : {}),
      warnings,
      hitProbability: 0,
      expectedAttempts: null,
      targetWeight: 0,
      totalPoolWeight: 0,
      eligibleTierCount: 0,
      matchedTiers: [],
      provenance:
        input.provenance ??
        "exile-mcp PoE2 1.0.0c Upgrading Forgemark rules (+1 tier upgrade, no random pool replacement)",
    }, "deterministic");
  }

  const explicitInfluencesRaw =
    input.activeInfluences !== undefined ? input.activeInfluences : input.active_influences;
  const hasExplicitInfluences = explicitInfluencesRaw !== undefined;
  const activeInfluenceNames: RuneInfluenceName[] = [];
  if (hasExplicitInfluences) {
    const seenInf = new Set<string>();
    for (const raw of explicitInfluencesRaw) {
      const lc = raw.trim().toLowerCase();
      const canonical = RUNE_INFLUENCE_NAMES.find((n) => n.toLowerCase() === lc);
      if (canonical && !seenInf.has(canonical)) {
        seenInf.add(canonical);
        activeInfluenceNames.push(canonical);
      }
    }
  }
  const hasRuneInfluenceTiers = input.pool.tiers.some((t) => isRuneInfluence(t.influence));
  const effectivePool: ModPoolSpec =
    hasExplicitInfluences && hasRuneInfluenceTiers
      ? activatePoolInfluences(input.pool, activeInfluenceNames)
      : input.pool;
  const activeRuneSpecs: RuneInfluenceSpec[] = activeInfluenceNames
    .map((n) => getRuneForInfluence(n))
    .filter((s): s is RuneInfluenceSpec => s !== null);

  const hasBloodforgedTiers = effectivePool.tiers.some((t) => t.influence?.toLowerCase() === "bloodforged");
  if (isBloodvialLever && !hasBloodforgedTiers) {
    if (!input.skipWarnings) {
      for (const w of collectPoe2100CraftWarnings({
        itemClass: input.pool.itemClass,
        lever,
        targets: [input.target],
        omens,
        quality: input.quality,
      })) {
        if (!warnings.includes(w)) warnings.push(w);
      }
      warnings.push(
        `${BLOODFORGED_POOL_NOTE} Bundled mod pools do not contain exclusive bloodforged suffix weights, so standard base suffix odds are not returned.`,
      );
    }
    return attachOddsRange({
      base: input.pool.itemClass,
      ilvl: input.ilvl,
      lever,
      minModLevel,
      omen,
      ...(omens.length > 0 ? { omens } : {}),
      exclusivePool: "bloodforged",
      warnings,
      hitProbability: 0,
      expectedAttempts: null,
      targetWeight: 0,
      totalPoolWeight: 0,
      eligibleTierCount: 0,
      matchedTiers: [],
      provenance:
        input.provenance ??
        "exile-mcp PoE2 1.0.0c Bloodvial exclusive bloodforged suffix pool (weights unavailable in bundled base pool)",
    }, "deterministic");
  }

  const wantInfluence = isBloodvialLever ? "Bloodforged" : isDesecrate ? "Desecrated" : "Base";
  if (lineageOmen && !isAbyssalLineageOmenEligibleClass(input.pool.itemClass)) {
    const warnings = input.skipWarnings
      ? []
      : [
          ...collectPoe2100CraftWarnings({
            itemClass: input.pool.itemClass,
            lever,
            targets: [input.target],
            omens,
            quality: input.quality,
          }),
          `${lineageOmen.omenName} only applies to Weapons, Quivers, and Jewellery (cannot be used on ${input.pool.itemClass}).`,
        ];
    return attachOddsRange(
      {
        base: input.pool.itemClass,
        ilvl: input.ilvl,
        lever,
        minModLevel,
        omen,
        ...(omens.length > 0 ? { omens } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        hitProbability: 0,
        expectedAttempts: null,
        targetWeight: 0,
        totalPoolWeight: 0,
        eligibleTierCount: 0,
        matchedTiers: [],
        provenance:
          input.provenance ??
          `exile-mcp ${lineageOmen.omenName} (${lineageOmen.lordName} sub-pool; ineligible item class ${input.pool.itemClass})`,
      },
      "deterministic",
    );
  }
  const preWeightEligible = effectivePool.tiers.filter((t) =>
    allowedSides.has(t.side) &&
    (isBloodvialLever
      ? t.influence?.toLowerCase() === "bloodforged"
      : lineageOmen
        ? t.influence === "Desecrated" && resolveTierAbyssalLineage(t) === lineageOmen.lineage
        : !t.influence || t.influence === wantInfluence) &&
    t.ilvl <= input.ilvl &&
    t.ilvl >= minModLevel &&
    !blocked.has(t.group.toLowerCase()),
  );
  let eligible = preWeightEligible.filter((t) => Number.isFinite(t.weight) && t.weight > 0);
  const rawCatalyst = input.catalyst ?? embeddedCatalystHint ?? null;
  const catalystSpec = resolveCatalystSpec(rawCatalyst);
  let catalystQuality: number | undefined;
  let catalystMultiplier = 1;

  if (hasCatalysing) {
    if (!catalystSpec) {
      warnings.push(
        rawCatalyst
          ? `Unknown catalyst "${rawCatalyst}" for Omen of Catalysing Exaltation — returning unboosted odds. Use a PoE2 catalyst such as xoph/fire, tul/cold, esh/lightning, chayula/chaos, flesh/life, neural/mana, carapace/defence, uul-netol/physical, reaver/attack, sibilant/caster, skittering/speed, or adaptive/attribute.`
          : "Omen of Catalysing Exaltation requires a catalyst type (e.g. catalyst: 'xoph'/'fire', 'flesh'/'life', 'carapace'/'defence', 'skittering'/'speed', 'sibilant'/'caster', 'reaver'/'attack') to apply the tag weight boost; returning unboosted odds.",
      );
    } else if (!catalystSpec.isRealCatalyst) {
      warnings.push(
        `${catalystSpec.name} does not exist as a Breach Catalyst in PoE2 — returning unboosted odds (no fake tag multiplier applied). Real PoE2 Catalysts are Flesh (Life), Neural (Mana), Carapace (Defence), Uul-Netol's (Physical), Xoph's (Fire), Tul's (Cold), Esh's (Lightning), Chayula's (Chaos), Reaver (Attack), Sibilant (Caster), Skittering (Speed), and Adaptive (Attribute).`,
      );
    } else {
      const q = input.quality != null && Number.isFinite(input.quality) ? Math.max(0, Math.min(50, input.quality)) : 20;
      catalystQuality = q;
      catalystMultiplier = 1 + CATALYST_QUALITY_MULTIPLIER_PER_PCT * q;
      if (q <= 0) {
        warnings.push("Catalyst quality is 0% — Omen of Catalysing Exaltation provides no tag weight boost at 0% quality.");
      }
    }
  }

  const catalystTagSet = catalystSpec?.isRealCatalyst ? new Set(catalystSpec.tags.map((t) => t.toLowerCase())) : null;
  const effectiveWeight = (t: ModTierSpec): number => {
    if (!hasCatalysing || !catalystSpec?.isRealCatalyst || !catalystTagSet || catalystMultiplier <= 1) return t.weight;
    const matchesTag = (t.tags ?? []).some((tag) => catalystTagSet.has(tag.toLowerCase()));
    return matchesTag ? Math.round(t.weight * catalystMultiplier * 100) / 100 : t.weight;
  };

  const isFamilyBlocked = (t: ModTierSpec): boolean =>
    blockedFamilies.size > 0 && Boolean(t.families?.some((f) => blockedFamilies.has(f.toLowerCase())));

  let matched = eligible.filter((t) =>
    !isFamilyBlocked(t) &&
    matchesTargetMod(t, input.target) &&
    (input.minTier == null || t.tier <= input.minTier),
  );
  if (matched.length === 0) {
    const { rest } = stripTierQualifier(input.target);
    const norm = normalizeTargetQuery(rest);
    if (norm.minNumericValue != null && !norm.isSkillLevel) {
      const tokens = getQueryTokens(norm.query);
      const poolTextMatches = effectivePool.tiers.filter(
        (t) =>
          (!t.influence || t.influence === wantInfluence) &&
          !isFamilyBlocked(t) &&
          matchesTargetMod(t, input.target, { ignoreMinNumeric: true }),
      );
      const poolMax = poolTextMatches.reduce((mx, t) => Math.max(mx, getTierMaxRollForTokens(t, tokens)), 0);
      if (poolMax > 0 && norm.minNumericValue > poolMax) {
        matched = eligible.filter(
          (t) =>
            !isFamilyBlocked(t) &&
            matchesTargetMod(t, input.target, { clampMaxRoll: poolMax }) &&
            (input.minTier == null || t.tier <= input.minTier),
        );
      }
    }
  }

  // Do not dilute placeholder w=1 Desecrated-only tiers into the full 100,000+ Base mod pool.
  // Key the estimate off weightKnown===false (not weight <= 1): whenever the eligible
  // Desecrated pool contains any placeholder-weight tier, compute uniform odds strictly over
  // the Desecrated-only tier pool on the matched side(s) and flag mixed known/unknown pools.
  let desecratedWeightsEstimated = false;
  if (isDesecrate && matched.length > 0) {
    const matchedDesecrated = matched.filter((t) => t.influence === "Desecrated");
    const desecratedEligible = eligible.filter((t) => t.influence === "Desecrated");
    if (matchedDesecrated.length > 0 && desecratedEligible.some((t) => t.weightKnown === false)) {
      desecratedWeightsEstimated = true;
      const matchedSides = new Set(matchedDesecrated.map((t) => t.side));
      const matchedIdSet = new Set(matchedDesecrated.map((t) => t.id));
      eligible = desecratedEligible.filter(
        (t) => matchedSides.has(t.side) && (!lineageOmen || resolveTierAbyssalLineage(t) === lineageOmen.lineage),
      );
      matched = eligible.filter((t) => matchedIdSet.has(t.id));
      const mixedPool =
        eligible.some((t) => t.weightKnown === false) &&
        eligible.some((t) => t.weightKnown !== false);
      warnings.push(
        mixedPool
          ? "Desecrated mod weights are estimated uniformly across eligible Desecrated-only modifiers on that side (mixed pool: verified and placeholder weightKnown=false tiers coexist, so all are treated uniformly)."
          : "Desecrated mod weights are estimated uniformly across eligible Desecrated-only modifiers on that side (bundled dataset uses placeholder w=1 weights for Desecrated modifiers).",
      );
    }
  }

  const tierWeight = (t: ModTierSpec): number => (desecratedWeightsEstimated ? 1 : effectiveWeight(t));
  let totalPoolWeight = eligible.reduce((s, t) => s + tierWeight(t), 0);
  let targetWeight = matched.reduce((s, t) => s + tierWeight(t), 0);

  const hasUnknownWeight = (t: ModTierSpec): boolean =>
    t.weightKnown === false || !Number.isFinite(t.weight) || t.weight <= 0;
  const unknownWeightPoolCount = preWeightEligible.filter(hasUnknownWeight).length;
  const unknownWeightTargetCount = preWeightEligible.filter(
    (t) =>
      !isFamilyBlocked(t) &&
      matchesTargetMod(t, input.target) &&
      (input.minTier == null || t.tier <= input.minTier) &&
      hasUnknownWeight(t),
  ).length;
  const partialWeights = unknownWeightPoolCount > 0 || unknownWeightTargetCount > 0;

  if (hasCatalysing && catalystSpec && catalystTagSet && catalystMultiplier > 1 && matched.length > 0) {
    const anyTargetBoosted = matched.some((t) => (t.tags ?? []).some((tag) => catalystTagSet.has(tag.toLowerCase())));
    if (!anyTargetBoosted) {
      warnings.push(
        `${catalystSpec.name} (${catalystSpec.modifierLabel}) does NOT match any tag on "${input.target}" — Omen of Catalysing Exaltation boosts other mods and dilutes your target odds.`,
      );
    }
  }

  let hitProb = totalPoolWeight > 0 ? targetWeight / totalPoolWeight : 0;

  if (useTwoStepChaos && chaosBranches.length > 0) {
    const matchedIds = new Set(matched.map((t) => t.id));
    let twoStepProb = 0;
    let weightedPool = 0;
    let weightedTarget = 0;
    for (const branch of chaosBranches) {
      let bTotal = 0;
      let bTarget = 0;
      for (const t of eligible) {
        if (!branch.openSides.has(t.side)) continue;
        const w = tierWeight(t);
        bTotal += w;
        if (matchedIds.has(t.id)) bTarget += w;
      }
      weightedPool += branch.prob * bTotal;
      weightedTarget += branch.prob * bTarget;
      if (bTotal > 0 && bTarget > 0) {
        twoStepProb += branch.prob * (bTarget / bTotal);
      }
    }
    hitProb = Math.max(0, Math.min(1, twoStepProb));
    totalPoolWeight = Math.round(weightedPool * 100) / 100;
    targetWeight = Math.round(weightedTarget * 100) / 100;
  }

  // Well of Souls unveiling presents 3 distinct mod-group choices without replacement (1 - Π(1 - p_i)).
  // Omen of Abyssal Echoes rerolls all 3 choices once on miss: 1 - (1 - p_3)^2.
  if (isDesecrate && hitProb > 0 && hitProb < 1) {
    const matchedIds = new Set(matched.map((t) => t.id));
    const groups: Array<{ total: number; nonTarget: number }> = [];
    const groupMap = new Map<string, { total: number; nonTarget: number }>();
    for (const t of eligible) {
      const w = tierWeight(t);
      const gk = t.group.toLowerCase();
      let g = groupMap.get(gk);
      if (!g) {
        g = { total: 0, nonTarget: 0 };
        groupMap.set(gk, g);
        groups.push(g);
      }
      g.total += w;
      if (!matchedIds.has(t.id)) g.nonTarget += w;
    }
    const totalNonTarget = totalPoolWeight - targetWeight;
    let pMiss3 = 0;
    for (let i = 0; i < groups.length; i++) {
      const g1 = groups[i]!;
      if (g1.nonTarget <= 0) continue;
      const p1 = g1.nonTarget / totalPoolWeight;
      const w1 = totalPoolWeight - g1.total;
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
    hitProb = hasAbyssalEchoes ? 1 - pMiss3 * pMiss3 : 1 - pMiss3;
  }

  // Omen of Greater Exaltation performs 2 sequential draws without replacement on the same group
  const effectiveOpenSlots =
    hasSinistralAddition && !hasDextralAddition
      ? openP
      : hasDextralAddition && !hasSinistralAddition
        ? openS
        : openP + openS;
  if (hasGreaterExaltation && hitProb > 0 && hitProb < 1 && effectiveOpenSlots >= 2) {
    const matchedIds = new Set(matched.map((t) => t.id));
    const groupTotals = new Map<string, { side: AffixSide; total: number; target: number }>();
    let prefixPoolW = 0;
    let suffixPoolW = 0;
    let prefixTargetW = 0;
    let suffixTargetW = 0;
    for (const t of eligible) {
      const w = effectiveWeight(t);
      const gk = t.group.toLowerCase();
      const entry = groupTotals.get(gk) ?? { side: t.side, total: 0, target: 0 };
      entry.total += w;
      if (matchedIds.has(t.id)) entry.target += w;
      groupTotals.set(gk, entry);
      if (t.side === "prefix") {
        prefixPoolW += w;
        if (matchedIds.has(t.id)) prefixTargetW += w;
      } else {
        suffixPoolW += w;
        if (matchedIds.has(t.id)) suffixTargetW += w;
      }
    }

    let pMiss1Hit2 = 0;
    for (const g of groupTotals.values()) {
      const nonTargetW = g.total - g.target;
      if (nonTargetW <= 0) continue;
      const pPickG = nonTargetW / totalPoolWeight;
      const sideFilled = (g.side === "prefix" && openP <= 1) || (g.side === "suffix" && openS <= 1);
      const remPool = sideFilled
        ? totalPoolWeight - (g.side === "prefix" ? prefixPoolW : suffixPoolW)
        : totalPoolWeight - g.total;
      const remTarget = sideFilled
        ? targetWeight - (g.side === "prefix" ? prefixTargetW : suffixTargetW)
        : targetWeight - g.target;
      if (remPool > 0 && remTarget > 0) {
        pMiss1Hit2 += pPickG * Math.min(1, remTarget / remPool);
      }
    }
    hitProb = Math.min(1, hitProb + pMiss1Hit2);
  }

  const lineageSuffix = lineageOmen ? ` + ${lineageOmen.omenName} (${lineageOmen.lordName} sub-pool)` : "";
  const defaultProvenance = isBloodvialLever
    ? "exile-mcp PoE2 1.0.0c Bloodvial exclusive bloodforged suffix pool (community-estimate weights)"
    : isDesecrate
      ? desecratedWeightsEstimated
        ? hasAbyssalEchoes
          ? `exile-mcp Well of Souls 3-choice unveil without replacement${lineageSuffix} + Omen of Abyssal Echoes reroll (estimated uniform Desecrated-only weights)`
          : `exile-mcp Well of Souls 3-choice unveil without replacement${lineageSuffix} (estimated uniform Desecrated-only weights)`
        : hasAbyssalEchoes
          ? `exile-mcp Well of Souls 3-choice unveil without replacement${lineageSuffix} + Omen of Abyssal Echoes reroll (community-estimate weights)`
          : `exile-mcp Well of Souls 3-choice unveil without replacement${lineageSuffix} (community-estimate weights)`
      : useTwoStepChaos
        ? `exile-mcp two-step Chaos Orb removal+roll (${remP}P/${remS}S removable, community-estimate weights)`
        : hasCatalysing && catalystSpec?.isRealCatalyst && catalystMultiplier > 1
          ? `exile-mcp exact mod-pool odds (community-estimate weights & ${catalystMultiplier.toFixed(1)}x Catalysing Exaltation multiplier at ${catalystQuality}% ${catalystSpec.name} quality)`
          : "exile-mcp exact mod-pool odds (community-estimate weights)";

  if (!input.skipWarnings) {
    for (const w of collectPoe2100CraftWarnings({
      itemClass: input.pool.itemClass,
      lever,
      targets: [input.target],
      omens,
      quality: input.quality,
      matchedTiers: matched,
    })) {
      warnings.push(w);
    }
  }

  const isGenericBasePool = /\(BASE\)$/i.test(input.pool.itemClass);
  const targetMatchedSides = new Set(matched.map((t) => t.side));
  const desecratedTiersOnTargetSide = isDesecrate
    ? eligible.filter((t) => t.influence === "Desecrated" && (targetMatchedSides.size === 0 || targetMatchedSides.has(t.side))).length
    : 0;
  const eligibleDistinctGroupCount = new Set(eligible.map((t) => t.group.toLowerCase())).size;
  const incompleteBasePool =
    isDesecrate && isGenericBasePool && desecratedTiersOnTargetSide === 0 && eligibleDistinctGroupCount <= 3 && matched.length > 0;
  if (incompleteBasePool) {
    const bareClass = input.pool.itemClass.replace(/\s*\(BASE\)$/i, "").trim();
    warnings.push(
      `Incomplete generic base pool (${input.pool.itemClass}): 0 Desecrated modifiers and only ${eligibleDistinctGroupCount} eligible modifier group(s) on the target side. Do NOT treat these odds as deterministic — pick a concrete subtype such as "${bareClass} (INT)", "${bareClass} (STR)", or "${bareClass} (DEX)" for accurate Desecrate odds.`,
    );
  }
  const incompletePool =
    incompleteBasePool ||
    (partialWeights && (eligible.length === 0 || (matched.length === 0 && unknownWeightTargetCount > 0)));
  if (partialWeights && !desecratedWeightsEstimated && !input.skipWarnings) {
    warnings.push(
      `Partial weight data: ${unknownWeightPoolCount} eligible tier(s)${unknownWeightTargetCount > 0 ? ` (${unknownWeightTargetCount} matching target)` : ""} lack known positive weights; reported odds reflect known-weighted tiers only.`,
    );
  }
  if (isDesecrate && hasAbyssalEchoes && hitProb >= 1) {
    warnings.push(
      "Omen of Abyssal Echoes has no effect when hit probability is already 100% — omit Abyssal Echoes on this step.",
    );
  }

  // Option B: When activeInfluences is omitted and the target only exists in a Runeforged influence pool,
  // keep hitProbability truthful (0 without the rune socketed), surface requiredRuneInfluences + warning,
  // and attach exact withRuneOdds previewing Base + <Influence> odds once the socket-bound rune is applied.
  let requiredRuneInfluences: RequiredRuneInfluenceInfo[] | undefined;
  let withRuneOdds: CraftOddsResultWithDetails["withRuneOdds"];
  if (
    !hasExplicitInfluences &&
    hasRuneInfluenceTiers &&
    !isDesecrate &&
    !isBloodvialLever &&
    !input.skipWarnings &&
    matched.length === 0
  ) {
    const reqAnalysis = inferRequiredRuneInfluencesForTargets(input.pool, [input.target], input.ilvl);
    if (reqAnalysis.requiredRunes.length > 0) {
      requiredRuneInfluences = reqAnalysis.requiredRunes.map((r) => ({
        runeName: r.runeName,
        influence: r.influence,
        socketBound: r.socketBound,
        limit: r.limit,
      }));
      const primaryRune = reqAnalysis.requiredRunes[0]!;
      const previewPool = activatePoolInfluences(input.pool, [primaryRune.influence]);
      const preview = computeCraftOdds({
        ...input,
        pool: previewPool,
        activeInfluences: [primaryRune.influence],
        skipWarnings: true,
      });
      if (preview.hitProbability > 0) {
        withRuneOdds = {
          runeName: primaryRune.runeName,
          influence: primaryRune.influence,
          hitProbability: preview.hitProbability,
          expectedAttempts: preview.expectedAttempts,
          targetWeight: preview.targetWeight,
          totalPoolWeight: preview.totalPoolWeight,
        };
      }
      const pctText = preview.hitProbability > 0 ? ` (${(preview.hitProbability * 100).toFixed(2)}% hit odds once socketed)` : "";
      warnings.push(
        `Requires ${primaryRune.runeName} (Socket-bound, Limited to: 1 — unlocks ${primaryRune.influence} modifiers; consumes 1 augment socket) before this modifier can roll${pctText}. Pass activeInfluences: ["${primaryRune.influence}"] to calculate Base + ${primaryRune.influence} odds directly.`,
      );
      for (const c of reqAnalysis.conflicts) {
        warnings.push(c);
      }
    } else if (reqAnalysis.unmatchedTargets.length > 0 && reqAnalysis.notes.length > 0) {
      for (const n of reqAnalysis.notes) {
        warnings.push(n);
      }
    }
  } else if (hasExplicitInfluences && activeRuneSpecs.length > 0 && !input.skipWarnings) {
    const runeList = activeRuneSpecs.map((r) => `${r.runeName} (${r.influence})`).join(", ");
    warnings.push(`Runeforged influence pool active: ${runeList} (Base + ${activeInfluenceNames.join(" + ")} weights).`);
  }

  // Surface Aldur element-transform hint on Weapon/Caster bases when equivalent off-element tiers boost hit odds.
  let aldurTransformHint: AldurTransformHint | undefined;
  if (!input.skipWarnings && !isDesecrate && !isBloodvialLever && hitProb > 0 && hitProb < 1 && totalPoolWeight > 0) {
    const aldur = findAldurTransformForTarget(effectivePool.itemClass, input.target);
    if (aldur) {
      const eqQueries = getAldurEquivalentTargetQueries(input.target, aldur);
      if (eqQueries.length > 0) {
        const seenTierWeights = new Map<string, number>();
        for (const t of matched) {
          seenTierWeights.set(t.id, tierWeight(t));
        }
        for (const eq of eqQueries) {
          const eqRes = computeCraftOdds({
            ...input,
            pool: effectivePool,
            target: eq,
            activeInfluences: hasExplicitInfluences ? activeInfluenceNames : undefined,
            skipWarnings: true,
          });
          for (const t of eqRes.matchedTiers) {
            if (!seenTierWeights.has(t.id)) {
              seenTierWeights.set(t.id, t.weight);
            }
          }
        }
        let combinedWeight = 0;
        for (const w of seenTierWeights.values()) combinedWeight += w;
        const combinedProb = Math.min(1, combinedWeight / totalPoolWeight);
        if (combinedProb > hitProb * 1.05) {
          const multiplier = Math.round((combinedProb / hitProb) * 100) / 100;
          const note = `Aldur element-transform (${aldur.runeName}, socket-bound): roll any of "${input.target}" / ${eqQueries.map((q) => `"${q}"`).join(" / ")} for ${(combinedProb * 100).toFixed(2)}% hit odds (${multiplier}x vs ${(hitProb * 100).toFixed(2)}% direct), then socket ${aldur.runeName} to convert to ${aldur.targetElement}. Trade-off: permanently socket-bound and transforms ALL matching elemental modifiers on the item.`;
          aldurTransformHint = {
            runeName: aldur.runeName,
            targetElement: aldur.targetElement,
            equivalentTargets: eqQueries,
            directHitProbability: hitProb,
            combinedHitProbability: combinedProb,
            multiplier,
            note,
          };
          warnings.push(note);
        }
      }
    }
  }

  return attachOddsRange(
    {
      base: input.pool.itemClass,
      ilvl: input.ilvl,
      lever,
      minModLevel,
      omen,
      ...(omens.length > 0 ? { omens } : {}),
      ...(catalystSpec ? { catalyst: catalystSpec.name, catalystQuality, catalystMultiplier } : {}),
      ...(desecratedWeightsEstimated ? { desecratedWeightsEstimated: true } : {}),
      ...(partialWeights ? { partialWeights: true } : {}),
      ...(incompletePool ? { incompletePool: true } : {}),
      ...(isBloodvialLever ? { exclusivePool: "bloodforged" } : {}),
      ...(activeInfluenceNames.length > 0 ? { activeInfluences: activeInfluenceNames } : {}),
      ...(requiredRuneInfluences ? { requiredRuneInfluences } : {}),
      ...(withRuneOdds ? { withRuneOdds } : {}),
      ...(aldurTransformHint ? { aldurTransformHint } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      hitProbability: hitProb,
      expectedAttempts: hitProb > 0 ? Math.round((1 / hitProb) * 100) / 100 : null,
      targetWeight,
      totalPoolWeight,
      eligibleTierCount: eligible.length,
      matchedTiers: matched.map((t) => ({
        id: t.id,
        group: t.group,
        text: t.text,
        tier: t.tier,
        ilvl: t.ilvl,
        weight: tierWeight(t),
        side: t.side,
      })),
      provenance: input.provenance ?? defaultProvenance,
    },
    incompletePool ? "incomplete_base_pool" : hitProb <= 0 || hitProb >= 1 ? "deterministic" : "community_estimate",
  );
}

/**
 * Evaluates all real PoE2 Breach Catalysts matching a target mod's tags on jewelry
 * and returns the highest-lift catalyst (if any improves hit probability over unboosted odds).
 */
export function findBestCatalystForTarget(input: {
  pool: ModPoolSpec;
  ilvl: number;
  target: string;
  lever?: string;
  sideOmen?: "sinistral_exaltation" | "dextral_exaltation" | null;
  quality?: number;
  existingGroups?: string[];
  existingFamilies?: string[];
  openPrefixes?: number;
  openSuffixes?: number;
  minTier?: number;
  activeInfluences?: readonly string[];
  active_influences?: readonly string[];
  skipWarnings?: boolean;
}): {
  catalyst: CatalystSpec;
  quality: number;
  baselineProb: number;
  boostedProb: number;
  lift: number;
  odds: CraftOddsResultWithDetails;
} | null {
  const quality = input.quality != null && Number.isFinite(input.quality) ? Math.max(0, Math.min(50, input.quality)) : 20;
  if (quality <= 0) return null;

  const base = computeCraftOdds({
    pool: input.pool,
    ilvl: input.ilvl,
    target: input.target,
    lever: input.lever,
    omen: input.sideOmen ?? null,
    existingGroups: input.existingGroups,
    existingFamilies: input.existingFamilies,
    openPrefixes: input.openPrefixes,
    openSuffixes: input.openSuffixes,
    minTier: input.minTier,
    activeInfluences: input.activeInfluences,
    active_influences: input.active_influences,
    skipWarnings: input.skipWarnings,
  });
  if (base.hitProbability <= 0 || base.matchedTiers.length === 0) return null;

  // Collect tags present on matched target tiers
  const matchedIds = new Set(base.matchedTiers.map((t) => t.id));
  const targetTags = new Set<string>();
  for (const t of input.pool.tiers) {
    if (matchedIds.has(t.id) && t.tags?.length) {
      for (const tag of t.tags) targetTags.add(tag.toLowerCase());
    }
  }
  if (targetTags.size === 0) return null;

  const omens = input.sideOmen ? [input.sideOmen, "catalysing_exaltation"] : ["catalysing_exaltation"];
  let best: {
    catalyst: CatalystSpec;
    quality: number;
    baselineProb: number;
    boostedProb: number;
    lift: number;
    odds: CraftOddsResultWithDetails;
  } | null = null;

  for (const spec of CATALYST_SPECS) {
    if (!spec.isRealCatalyst) continue;
    if (!spec.tags.some((tag) => targetTags.has(tag))) continue;
    const res = computeCraftOdds({
      pool: input.pool,
      ilvl: input.ilvl,
      target: input.target,
      lever: input.lever,
      omens,
      catalyst: spec.id,
      quality,
      existingGroups: input.existingGroups,
      existingFamilies: input.existingFamilies,
      openPrefixes: input.openPrefixes,
      openSuffixes: input.openSuffixes,
      minTier: input.minTier,
      activeInfluences: input.activeInfluences,
      active_influences: input.active_influences,
      skipWarnings: input.skipWarnings,
    });
    if (res.hitProbability > base.hitProbability * 1.02 && (!best || res.hitProbability > best.boostedProb)) {
      best = {
        catalyst: spec,
        quality,
        baselineProb: base.hitProbability,
        boostedProb: res.hitProbability,
        lift: res.hitProbability / base.hitProbability,
        odds: res,
      };
    }
  }

  return best;
}
