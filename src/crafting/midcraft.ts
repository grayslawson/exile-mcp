import type { AffixSide, CraftPrices, MidCraftResult, ModPoolSpec, ModTierSpec } from "../types.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { ALLOY_CATALOG_1_0, findAlloyByName, type AlloySpec } from "../data/alloys-1.0.js";
import {
  BLOODFORGED_KNOWN_MODS,
  BLOODFORGED_POOL_NOTE,
  findMatchingBloodvials,
  findMatchingForgemarks,
} from "../data/conquerors-1.0.js";
import { ESSENCE_CATALOG_1_0, findMatchingEssences, normalizeEssenceItemClass } from "../data/essences-1.0.js";
import { maxSocketsForClass } from "../data/itemClasses.js";
import {
  ALDUR_TRANSFORM_RUNES,
  RUNE_INFLUENCE_SPECS,
  STRUCTURAL_CRAFTING_RUNES,
  activatePoolInfluences,
  findAldurTransformForTarget,
  getAldurEquivalentTargetQueries,
  getRuneForInfluence,
  inferRequiredRuneInfluencesForTargets,
  type AldurTransformSpec,
  type RuneInfluenceName,
} from "./craftingRunes.js";
import {
  ABYSSAL_LINEAGE_OMEN_SPECS,
  EXCLUSIVE_MOD_FAMILIES,
  collectPoe2100CraftWarnings,
  computeCraftOdds,
  findBestCatalystForTarget,
  isAbyssalLineageOmenEligibleClass,
  matchesTargetMod,
  resolveCatalystSpec,
  resolveInfiniteEssenceHitProb,
  resolveTierAbyssalLineage,
} from "./odds.js";
import {
  findHybridModMatches,
  matchHybridModLinesToTier,
  matchesModTemplate,
  matchModLineToTier,
  parsePoe2Item,
} from "./parser.js";
import {
  DEFAULT_CATALYST_PRICES_EX,
  DEFAULT_EXTENDED_CRAFT_PRICES,
  UNKNOWN_CATALYST_PRICE_EX,
  mergeCraftPrices,
} from "./ssp.js";
import { DEFAULT_FLUX_PRICES_EX } from "./flux.js";
import { normalizeTargetQuery, stripTierQualifier } from "./targetMatch.js";

const MIDCRAFT_PROVENANCE = "exile-mcp mid-craft advisor (community-estimate mod weights)";
const CAMEL_CHAR_RE = /_([a-z])/g;
const CAT_MAP_NORM_RE = /[^a-z0-9]+/g;
const SUFFIX_CAP_RE = /^\s*([+-]\d+)\s+Suffix\s+Modifiers?\s+allowed/i;
const PREFIX_CAP_RE = /^\s*([+-]\d+)\s+Prefix\s+Modifiers?\s+allowed/i;
const JEWEL_BASE_RE = /^(?:time-lost\s+)?(?:sapphire|emerald|ruby|diamond)$/i;
const MARTIAL_WEAPON_CLASS_RE =
  /\b(?:bows?|crossbows?|quarterstaves|quarterstaff|spears?|one hand swords?|two hand swords?|one hand axes?|two hand axes?|one hand maces?|two hand maces?|daggers?|claws?|flails?|talismans?|traps?|trarthan\s+cannons?)\b/i;

const CELESTIAL_ALLOY_TIER: ModTierSpec = {
  id: "alloy:celestial-alloy",
  group: "alloy:celestial-alloy",
  name: "Celestial Alloy",
  text: "(5-8)% increased Critical Hit Chance (Martial Weapons)",
  side: "suffix",
  ilvl: 1,
  weight: 1,
  tier: 1,
  ranges: [{ text: "#% increased Critical Hit Chance", min: 5, max: 8 }],
};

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

const ABYSSAL_LICH_OMENS = ABYSSAL_LINEAGE_OMEN_SPECS;

interface MatchedAlloyCandidate {
  alloy: AlloySpec;
  target: string;
  side: AffixSide | "both";
  modText: string;
  provisional: boolean;
}

function isJewelItemClass(itemClass?: string | null, baseType?: string | null): boolean {
  const cls = (itemClass ?? "").trim();
  const base = (baseType ?? "").trim();
  return /\bjewels?\b/i.test(cls) || /\bjewel\b/i.test(base) || JEWEL_BASE_RE.test(cls) || JEWEL_BASE_RE.test(base);
}

/**
 * Matches all 13 Verisium Remnant Alloys from `ALLOY_CATALOG_1_0` against missing targets for the item's class.
 */
function matchAlloysForTargets(
  itemClass: string,
  baseType: string,
  targets: readonly string[],
): MatchedAlloyCandidate[] {
  if (isJewelItemClass(itemClass, baseType) || targets.length === 0) return [];
  const canonical = normalizeEssenceItemClass(itemClass);
  const isCasterStaff = canonical === "Staves";
  const isMartial = MARTIAL_WEAPON_CLASS_RE.test(itemClass);
  const hasCastSpeedTarget = targets.some((t) => /\bcast\s+speed\b/i.test(t));
  const hasExtraColdTarget = targets.some((t) => /\bextra\s+cold\b|\bas\s+extra\s+cold\b/i.test(t));

  const out: MatchedAlloyCandidate[] = [];
  const seenIds = new Set<string>();

  for (const alloy of ALLOY_CATALOG_1_0) {
    let matchedTarget: string | null = null;
    for (const t of targets) {
      if (findAlloyByName(t)?.id === alloy.id) {
        matchedTarget = t;
        break;
      }
      if (alloy.id === "transcendent-alloy" && isCasterStaff && hasCastSpeedTarget && hasExtraColdTarget) {
        const q = t.trim();
        if (
          matchesTargetMod(TRANSCENDENT_ALLOY_TIER, q) ||
          /\bcast\s+speed\b|\bextra\s+cold\b/i.test(q)
        ) {
          matchedTarget = t;
          break;
        }
      }
      if (alloy.id === "celestial-alloy" && isMartial && !/critical.*damage|damage\s*bonus|spell/i.test(t)) {
        if (matchesTargetMod(CELESTIAL_ALLOY_TIER, t)) {
          matchedTarget = t;
          break;
        }
      }
    }
    if (!matchedTarget || seenIds.has(alloy.id)) continue;
    seenIds.add(alloy.id);

    const side: AffixSide | "both" =
      alloy.verifiedSide ?? (alloy.id === "celestial-alloy" && isMartial ? "suffix" : "both");
    const modText =
      alloy.verifiedModText ??
      (alloy.id === "swift-alloy"
        ? "provisional 1.0.0 Verisium Remnant Alloy mod (does not grant Flask Charges/sec on Belts)"
        : "provisional 1.0.0 Verisium Remnant Alloy crafted modifier");
    out.push({
      alloy,
      target: matchedTarget,
      side,
      modText,
      provisional: alloy.provisional,
    });
  }
  return out;
}

function resolveAlloyPriceEx(
  alloy: AlloySpec,
  rawPrices: unknown,
  pricesUsed: unknown,
  prices: unknown,
  fallbackAlloyEx: number,
): number {
  const snake = alloy.slug.replace(/-/g, "_");
  const camel = alloy.slug.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
  const keys = [`${camel}Ex`, snake, `${alloy.id.replace(/-/g, "")}Ex`, "alloyEx", "alloy"];
  return resolveOptionalPrice(rawPrices, pricesUsed, prices, keys, fallbackAlloyEx);
}

interface AbyssalBoneSpec {
  kind: "collarbone" | "rib" | "jawbone";
  preservedName: string;
  ancientName: string;
  preservedDefault: number;
  ancientDefault: number;
  preservedKeys: readonly string[];
  ancientKeys: readonly string[];
}

function resolveAbyssalBoneSpec(itemClass: string): AbyssalBoneSpec {
  if (/\b(?:amulets?|rings?|belts?)\b/i.test(itemClass)) {
    return {
      kind: "collarbone",
      preservedName: "Preserved Collarbone",
      ancientName: "Ancient Collarbone",
      preservedDefault: DEFAULT_EXTENDED_CRAFT_PRICES.preservedCollarboneEx,
      ancientDefault: DEFAULT_EXTENDED_CRAFT_PRICES.ancientCollarboneEx,
      preservedKeys: ["preservedCollarboneEx", "preserved_collarbone", "collarboneEx", "collarbone"],
      ancientKeys: ["ancientCollarboneEx", "ancient_collarbone"],
    };
  }
  if (/\b(?:helmets?|body\s*armours?|gloves?|boots?|shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|foci|focus)\b/i.test(itemClass)) {
    return {
      kind: "rib",
      preservedName: "Preserved Rib",
      ancientName: "Ancient Rib",
      preservedDefault: DEFAULT_EXTENDED_CRAFT_PRICES.preservedRibEx,
      ancientDefault: DEFAULT_EXTENDED_CRAFT_PRICES.ancientRibEx,
      preservedKeys: ["preservedRibEx", "preserved_rib", "ribEx", "rib"],
      ancientKeys: ["ancientRibEx", "ancient_rib"],
    };
  }
  return {
    kind: "jawbone",
    preservedName: "Preserved Jawbone",
    ancientName: "Ancient Jawbone",
    preservedDefault: DEFAULT_EXTENDED_CRAFT_PRICES.preservedJawboneEx,
    ancientDefault: DEFAULT_EXTENDED_CRAFT_PRICES.ancientJawboneEx,
    preservedKeys: ["preservedJawboneEx", "preserved_jawbone", "jawboneEx", "jawbone"],
    ancientKeys: ["ancientJawboneEx", "ancient_jawbone"],
  };
}

function readOptionalPrice(source: unknown, keys: readonly string[]): number | undefined {
  if (!source || typeof source !== "object") return undefined;
  const rec = source as Record<string, unknown>;
  for (const key of keys) {
    const val = rec[key];
    if (typeof val === "number" && Number.isFinite(val) && val >= 0) return val;
  }
  return undefined;
}

function resolveOptionalPrice(
  rawPrices: unknown,
  pricesUsed: unknown,
  prices: unknown,
  keys: readonly string[],
  fallback: number,
): number {
  return (
    readOptionalPrice(rawPrices, keys) ??
    readOptionalPrice(pricesUsed, keys) ??
    readOptionalPrice(prices, keys) ??
    fallback
  );
}

function matchesCatalystPriceKey(key: string, normId: string): boolean {
  const stripped = key.trim().replace(/^catalyst_/i, "");
  const spec = resolveCatalystSpec(stripped);
  if (spec?.isRealCatalyst && spec.id === normId) return true;
  const normKey = stripped
    .toLowerCase()
    .replace(CAT_MAP_NORM_RE, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/_?catalyst(?:_?ex)?$/, "")
    .replace(/_ex$/, "");
  return normKey === normId;
}

function resolveCatalystUnitPriceInfo(
  catalystId: string,
  rawPrices: unknown,
  pricesUsed: unknown,
  prices: unknown,
): { unitPriceEx: number; isSupplied: boolean } {
  const normId = catalystId.toLowerCase();
  const camelId = normId.replace(CAMEL_CHAR_RE, (_, ch: string) => ch.toUpperCase());
  const keys = [
    `${camelId}CatalystEx`,
    `${normId}_catalyst`,
    `catalyst_${normId}`,
    `${camelId}Ex`,
    normId,
  ];

  // Check caller/live rawPrices first so we accurately label supplied vs bundled baseline.
  const sources: Array<{ src: unknown; isSupplied: boolean }> = [
    { src: rawPrices, isSupplied: true },
    { src: pricesUsed, isSupplied: false },
    { src: prices, isSupplied: false },
  ];
  for (const { src, isSupplied } of sources) {
    if (!src || typeof src !== "object") continue;
    const rec = src as Record<string, unknown>;
    const catMap = rec.catalystPrices;
    if (catMap && typeof catMap === "object") {
      for (const [k, v] of Object.entries(catMap as Record<string, unknown>)) {
        if (matchesCatalystPriceKey(k, normId) && typeof v === "number" && Number.isFinite(v) && v >= 0) {
          return { unitPriceEx: v, isSupplied };
        }
      }
    }
    const direct = readOptionalPrice(rec, keys);
    if (direct !== undefined) return { unitPriceEx: direct, isSupplied };
    if (isSupplied) {
      for (const [k, v] of Object.entries(rec)) {
        if (k === "catalystPrices" || k === "essencePrices" || k === "fluxPrices" || k === "alloyPrices") continue;
        if (typeof v !== "number" || !Number.isFinite(v) || v < 0) continue;
        if (matchesCatalystPriceKey(k, normId)) {
          return { unitPriceEx: v, isSupplied: true };
        }
      }
    }
  }
  return {
    unitPriceEx: DEFAULT_CATALYST_PRICES_EX[normId] ?? UNKNOWN_CATALYST_PRICE_EX,
    isSupplied: false,
  };
}

function inferSideHeuristic(line: string, itemClass?: string): AffixSide | null {
  const l = line.toLowerCase();
  const isCasterBase = /\b(?:wand|wands|staff|staves|focus|foci)\b/i.test(itemClass ?? "");
  if (isCasterBase && /level of all .*spell skills?/i.test(l)) {
    return "prefix";
  }
  // Strongly suffix lines in PoE2
  if (
    /^grants\s+skill:|resistance|strength|dexterity|intelligence|all attributes|attack speed|cast speed|critical|accuracy|life regeneration|mana regeneration|reduced attribute|stun threshold|skill speed|light radius|rarity of items|level of all .* skills|immune to (?:chill|freeze|ignite|shock|bleeding|poison|cursed|corrupted blood|maim|hinder|stun)|evasion rating also grants elemental damage reduction|armour also applies to elemental damage|critical spell damage bonus|(?<!mana\s+)cost efficiency|cost efficiency of attacks|mana cost efficiency(?!\s+of\s+spells)/.test(
      l,
    )
  ) {
    return "suffix";
  }
  // Strongly prefix lines in PoE2
  if (
    /\bto\s+maximum\s+quality\b|maximum life|maximum mana|maximum energy shield|movement speed|to spirit|adds \d+ to \d+ .* damage|increased physical damage|increased spell damage|increased elemental damage|more (?:spell|fire|cold|lightning|chaos|(?:spell )?physical) damage|increased global defences|increased global armour|increased armour|increased evasion|increased energy shield|\+\d+ to armour|\+\d+ to evasion/.test(
      l,
    )
  ) {
    return "prefix";
  }
  return null;
}

function inferEssenceSide(line: string, itemClass: string): AffixSide | null {
  const canonical = normalizeEssenceItemClass(itemClass);
  for (const ess of ESSENCE_CATALOG_1_0) {
    for (const rule of ess.rules) {
      if (rule.side === "both") continue;
      if (canonical && !rule.allowedClasses.includes(canonical)) continue;
      const templates = new Set<string>([rule.templateText, ...rule.ranges.map((r) => r.text)]);
      for (const tmpl of templates) {
        if (tmpl && matchesModTemplate(line, tmpl)) {
          return rule.side;
        }
      }
    }
  }
  return null;
}

export interface ClassifiedModEntry {
  line: string;
  side: AffixSide;
  tier: number | null;
  ilvl: number | null;
  is_keeper: boolean;
  fractured: boolean;
  desecrated: boolean;
}

export interface WhittlingTargetInfo {
  line: string;
  ilvl: number;
  side: AffixSide;
  is_keeper: boolean;
  tied_candidates?: Array<{ line: string; ilvl: number; side: AffixSide; is_keeper: boolean }>;
  has_unknown_ilvl_non_fractured?: boolean;
}

export interface MidCraftResultWithClassifiedMods extends Omit<MidCraftResult, "whittling_target"> {
  whittling_target?: WhittlingTargetInfo | null;
  classified_mods: ClassifiedModEntry[];
  provenance: string;
}

interface AnalyzedAffix {
  line: string;
  componentLines?: string[];
  side: AffixSide;
  tier: ModTierSpec | null;
  hintTier?: number;
  ilvl: number | null;
  isFractured: boolean;
  isDesecrated: boolean;
  isKeeper: boolean;
  isChase?: boolean;
  keeperReason?: "target" | "fractured" | "explicit_keep" | "auto_high_value";
  groupId?: number;
}

function isDirectTemplateMatch(a: AnalyzedAffix, pattern: string): boolean {
  const cleanPat = pattern
    .trim()
    .toLowerCase()
    .replace(/^t\d+(?:-t?\d+)?\s+/i, "");
  if (a.line.toLowerCase().trim() === cleanPat) return true;
  const linesToCheck = a.componentLines ?? [a.line];
  if (linesToCheck.some((cl) => cl.toLowerCase().trim() === cleanPat)) return true;
  if (cleanPat.includes("#")) {
    return linesToCheck.some((cl) => matchesModTemplate(cl, cleanPat));
  }
  return false;
}

function matchesAffixPattern(a: AnalyzedAffix, pattern: string): boolean {
  const patLower = pattern.toLowerCase().trim();
  if (a.line.toLowerCase().trim() === patLower) return true;
  if (a.componentLines?.some((cl) => cl.toLowerCase().trim() === patLower)) return true;
  if (a.tier) {
    if (matchesTargetMod(a.tier, pattern)) return true;
    // Handle catalysed rolls whose numeric value exceeds un-catalysed tier.ranges max:
    // if the text template matches and the rolled number on the item line satisfies the pattern's numeric threshold, accept it.
    if (matchesTargetMod(a.tier, pattern, { ignoreMinNumeric: true })) {
      const patNums = pattern.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      let candidateLine = a.line;
      if (a.componentLines && a.tier.ranges?.length) {
        const cleanPat = patLower.replace(/^t\d+(?:-t?\d+)?\s+/i, "");
        const matchingComp = a.componentLines.find(
          (cl) => (cleanPat.includes("#") && matchesModTemplate(cl, cleanPat)) || cl.toLowerCase().includes(cleanPat),
        );
        if (matchingComp) candidateLine = matchingComp;
      }
      const lineNums = candidateLine.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
      if (patNums.length > 0 && lineNums.length > 0 && Math.max(...lineNums) >= Math.max(...patNums)) {
        return true;
      }
    }
    // Authoritative tier matched; do not allow fuzzy substring fallback to confuse e.g. "% phys" with "flat phys"
    return false;
  }
  const tokens = pattern
    .toLowerCase()
    .replace(/^t\d+(?:-t?\d+)?\s+/i, "")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !/^(all|the|and|with|for)$/i.test(w));
  const linesToCheck = a.componentLines ?? [a.line];
  return (
    tokens.length > 0 &&
    (linesToCheck.some((cl) => tokens.every((w) => cl.toLowerCase().includes(w))) ||
      tokens.every((w) => a.line.toLowerCase().includes(w)))
  );
}

function extractAffixNumericScore(a: AnalyzedAffix): number {
  const nums = a.line.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  return nums.length > 0 ? Math.max(...nums) : 0;
}

function findBestAffixForTarget(analyzed: AnalyzedAffix[], target: string): AnalyzedAffix | undefined {
  let best: AnalyzedAffix | undefined;
  let bestKey: [number, number, number, number] | null = null;
  for (const a of analyzed) {
    if (!matchesAffixPattern(a, target)) continue;
    const baseScore =
      (a.isKeeper ? 0 : 4) +
      (isDirectTemplateMatch(a, target) ? 2 : 0) +
      ((a.componentLines?.length ?? 1) === 1 ? 1 : 0);
    // Prefer higher tier (lower tier number in PoE2), higher ilvl, and higher numeric roll
    const tierScore = -(a.tier?.tier ?? a.hintTier ?? 99);
    const ilvlScore = a.ilvl ?? a.tier?.ilvl ?? 0;
    const numScore = extractAffixNumericScore(a);
    const key: [number, number, number, number] = [baseScore, tierScore, ilvlScore, numScore];
    if (
      !bestKey ||
      key[0] > bestKey[0] ||
      (key[0] === bestKey[0] &&
        (key[1] > bestKey[1] ||
          (key[1] === bestKey[1] &&
            (key[2] > bestKey[2] || (key[2] === bestKey[2] && key[3] > bestKey[3])))))
    ) {
      bestKey = key;
      best = a;
    }
  }
  return best;
}

function isAutoHighValueKeeper(a: AnalyzedAffix): boolean {
  const lineLower = a.line.toLowerCase();

  // +N to Level of all ... Skills (e.g. +3 Projectile/Spell/Minion/Melee Skills on Amulets, +5/+7 on Staves/Wands)
  if (/\+\d+\s+to\s+level\s+of\s+all\b.*\bskills?\b/i.test(lineLower)) {
    if (a.tier) return a.tier.tier <= 2;
    const m = lineLower.match(/\+(\d+)/);
    return m != null && Number(m[1]) >= 2;
  }

  // High-tier Spirit (+40+ or T1-T2) — protect even when Desecrated (e.g. +50 to Spirit (desecrated))
  if (/\+\d+\s+to\s+spirit\b/i.test(lineLower)) {
    if (a.tier) return a.tier.tier <= 2;
    const m = lineLower.match(/\+(\d+)/);
    return m != null && Number(m[1]) >= 40;
  }

  // T1 Movement Speed
  if (/movement speed/i.test(lineLower)) {
    if (a.tier) return a.tier.tier === 1;
    const m = lineLower.match(/(\d+)%/);
    return m != null && Number(m[1]) >= 30;
  }

  // T1 endgame chase mods (ilvl >= 50) for non-desecrated (or non-Abyss Base) high-value rolls
  if (!a.isDesecrated && a.tier && a.tier.tier === 1 && a.tier.ilvl >= 50) {
    if (
      /all elemental resistances|chaos resistance|critical hit chance|critical.*damage bonus|attack speed|cast speed|maximum life|maximum energy shield|increased physical damage|increased spell damage/i.test(
        lineLower,
      )
    ) {
      return true;
    }
  }

  return false;
}

export interface AdviseMidCraftInput {
  item_text: string;
  pool: ModPoolSpec;
  targets: string[];
  keep?: string[];
  catalyst?: string | null;
  quality?: number;
  buy_exalted?: number | null;
  max_budget?: number | null;
  ssf?: boolean;
  prices?: CraftPrices | Record<string, number>;
}

interface ScoredAlternative {
  action: string;
  hit_prob: number;
  cost_exalted: number;
  risk: string;
  slotSide?: AffixSide | "both";
  brickProb?: number;
  targetLabel?: string;
  recommendedText?: string;
}

/**
 * Mid-craft Ctrl+C / Ctrl+Alt+C advisor: parses a pasted normal/magic/rare PoE2 item,
 * determines exact open prefix/suffix slots, identifies keepers and the exact Omen of Whittling target,
 * evaluates collateral-safe endgame moves (Catalysing Exaltation, Perfect Exalt, Sinistral/Dextral Exaltation,
 * Omen of Light on junk Desecrated mods, 1.0.0 4-fracturable-mod rule (Desecrated mods cannot be fractured), side-targeted Annulment),
 * and computes honest finite-slot EV & sunk-cost bailout.
 */
export function adviseMidCraft(input: AdviseMidCraftInput): MidCraftResultWithClassifiedMods {
  const { resolved: prices, pricesUsed } = mergeCraftPrices(input.prices);
  const hasPriceOverride = Boolean(input.prices && Object.keys(input.prices).length > 0);
  const hasExplicitBaseEx = readOptionalPrice(input.prices, ["baseEx"]) !== undefined;
  const hasForgemarkPriceOverride =
    readOptionalPrice(input.prices, ["forgemark", "forgemark_lock", "forgemarkEx"]) !== undefined;
  const hasBloodvialPriceOverride =
    readOptionalPrice(input.prices, ["bloodvial", "bloodvial_imprint", "bloodvialEx"]) !== undefined;
  const sinistralNecromancyEx = resolveOptionalPrice(
    input.prices,
    pricesUsed,
    prices,
    ["sinistralNecromancyEx", "sinistral_necromancy", "omen_sinistral_necromancy"],
    DEFAULT_EXTENDED_CRAFT_PRICES.sinistralNecromancyEx,
  );
  const dextralNecromancyEx = resolveOptionalPrice(
    input.prices,
    pricesUsed,
    prices,
    ["dextralNecromancyEx", "dextral_necromancy", "omen_dextral_necromancy"],
    DEFAULT_EXTENDED_CRAFT_PRICES.dextralNecromancyEx,
  );
  const abyssalEchoesEx = resolveOptionalPrice(
    input.prices,
    pricesUsed,
    prices,
    ["abyssalEchoesEx", "abyssal_echoes", "omen_abyssal_echoes"],
    DEFAULT_EXTENDED_CRAFT_PRICES.abyssalEchoesEx,
  );
  const omenOfLightEx = resolveOptionalPrice(
    input.prices,
    pricesUsed,
    prices,
    ["omenOfLightEx", "omen_of_light", "omen_light"],
    DEFAULT_EXTENDED_CRAFT_PRICES.omenOfLightEx,
  );
  const item = parsePoe2Item(input.item_text);
  const rawPool = input.pool;
  const activeInfluences: RuneInfluenceName[] = item.activeInfluences ?? [];
  const pool = activatePoolInfluences(rawPool, activeInfluences);
  let maxP = pool.maxPrefixes ?? 3;
  let maxS = pool.maxSuffixes ?? 3;
  let prefixCapDelta = 0;
  let suffixCapDelta = 0;
  let sawSuffixCapMod = false;
  let sawSerleCapLine = false;
  const capModifierLines = [
    ...item.implicits,
    ...(item.runes ?? []),
    ...item.explicits,
    ...item.desecrated,
  ];
  for (const line of capModifierLines) {
    const sufM = line.match(SUFFIX_CAP_RE);
    if (sufM) {
      const delta = Number(sufM[1]);
      suffixCapDelta += delta;
      maxS = Math.max(0, maxS + delta);
      sawSuffixCapMod = true;
      if (delta > 0 && /suffix\s+modifier\s+allowed/i.test(line)) {
        sawSerleCapLine = true;
      }
    }
    const preM = line.match(PREFIX_CAP_RE);
    if (preM) {
      const delta = Number(preM[1]);
      prefixCapDelta += delta;
      maxP = Math.max(0, maxP + delta);
    }
  }
  if (item.serleTriumph && !sawSerleCapLine) {
    suffixCapDelta += 1;
    maxS = Math.max(0, maxS + 1);
    sawSuffixCapMod = true;
  }
  if (!sawSuffixCapMod && item.implicits.length === 0 && /\bdistorted\s+amulet\b/i.test(item.baseType)) {
    suffixCapDelta -= 1;
    maxS = Math.max(0, maxS - 1);
  }

  const fracturedSet = new Set((item.fracturedMods ?? []).map((m) => m.toLowerCase()));
  const desecratedSet = new Set(item.desecrated.map((m) => m.toLowerCase()));

  const allAffixLines = [...item.explicits, ...item.desecrated];
  interface RawAffixEntry {
    index: number;
    line: string;
    isFractured: boolean;
    isDesecrated: boolean;
    hint?: { side: AffixSide; tier?: number };
    groupId?: number;
  }
  const rawEntries: RawAffixEntry[] = allAffixLines.map((line, index) => ({
    index,
    line,
    isFractured: fracturedSet.has(line.toLowerCase()),
    isDesecrated: desecratedSet.has(line.toLowerCase()),
    hint: item.affixHints?.[line],
    groupId: item.affixGroupIds?.[line],
  }));

  interface PreparedAffix {
    order: number;
    line: string;
    componentLines?: string[];
    tier: ModTierSpec | null;
    hintSide?: AffixSide;
    hintTier?: number;
    isFractured: boolean;
    isDesecrated: boolean;
    groupId?: number;
  }
  const prepared: PreparedAffix[] = [];
  const consumedIndices = new Set<number>();

  // 1. Collapse explicit Ctrl+Alt+C multi-line groups sharing one groupId into single affixes.
  const entriesByGroupId = new Map<number, RawAffixEntry[]>();
  for (const entry of rawEntries) {
    if (entry.groupId == null) continue;
    const list = entriesByGroupId.get(entry.groupId) ?? [];
    list.push(entry);
    entriesByGroupId.set(entry.groupId, list);
  }
  for (const [groupId, entries] of entriesByGroupId.entries()) {
    if (entries.length < 2) continue;
    for (const e of entries) consumedIndices.add(e.index);
    const lines = entries.map((e) => e.line);
    const hint = entries.find((e) => e.hint)?.hint;
    const matched =
      matchHybridModLinesToTier(lines, pool.tiers, { side: hint?.side, tierNum: hint?.tier }) ??
      matchHybridModLinesToTier(lines, pool.tiers, { ignoreRanges: true, side: hint?.side, tierNum: hint?.tier }) ??
      matchModLineToTier(lines[0]!, pool.tiers) ??
      null;
    prepared.push({
      order: entries[0]!.index,
      line: lines.join(" / "),
      componentLines: lines,
      tier: matched,
      hintSide: hint?.side,
      hintTier: hint?.tier,
      isFractured: entries.some((e) => e.isFractured),
      isDesecrated: entries.some((e) => e.isDesecrated),
      groupId,
    });
  }

  // 2. Detect and merge multi-line hybrid modifiers (e.g. #% increased Physical Damage + +# to Accuracy Rating)
  // among ungrouped lines sharing the same (isFractured, isDesecrated) state.
  let nextSyntheticGroupId = -1;
  const buckets = new Map<string, RawAffixEntry[]>();
  for (const entry of rawEntries) {
    if (consumedIndices.has(entry.index) || entry.groupId != null) continue;
    const bucketKey = `${entry.isFractured}:${entry.isDesecrated}`;
    const list = buckets.get(bucketKey) ?? [];
    list.push(entry);
    buckets.set(bucketKey, list);
  }
  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue;
    const hybridMatches = findHybridModMatches(
      bucket.map((e) => ({ line: e.line, sideHint: e.hint?.side, tierHint: e.hint?.tier })),
      pool.tiers,
    );
    for (const match of hybridMatches) {
      const matchedEntries = match.indices.map((i) => bucket[i]!).sort((a, b) => a.index - b.index);
      for (const e of matchedEntries) consumedIndices.add(e.index);
      const lines = matchedEntries.map((e) => e.line);
      const hint = matchedEntries.find((e) => e.hint)?.hint;
      prepared.push({
        order: matchedEntries[0]!.index,
        line: lines.join(" / "),
        componentLines: lines,
        tier: match.tier,
        hintSide: hint?.side,
        hintTier: hint?.tier,
        isFractured: matchedEntries[0]!.isFractured,
        isDesecrated: matchedEntries[0]!.isDesecrated,
        groupId: nextSyntheticGroupId--,
      });
    }
  }

  // 3. Remaining single-line affixes
  for (const entry of rawEntries) {
    if (consumedIndices.has(entry.index)) continue;
    const matched = matchModLineToTier(entry.line, pool.tiers) ?? null;
    prepared.push({
      order: entry.index,
      line: entry.line,
      tier: matched,
      hintSide: entry.hint?.side,
      hintTier: entry.hint?.tier,
      isFractured: entry.isFractured,
      isDesecrated: entry.isDesecrated,
      ...(entry.groupId != null ? { groupId: entry.groupId } : {}),
    });
  }

  prepared.sort((a, b) => a.order - b.order);

  let usedP = 0;
  let usedS = 0;
  const existingGroups: string[] = [];
  const existingFamiliesSet = new Set<string>();
  const analyzed: AnalyzedAffix[] = [];
  const itemClassHint = item.itemClass ?? pool.itemClass;

  // Two-pass side assignment: count all confirmed/heuristic sides first so truly unknown mods
  // never push a 3-prefix item to 4P+2S or produce a false open_suffixes count on a 6/6 item.
  const resolvedSides: Array<AffixSide | null> = prepared.map((entry) => {
    if (entry.hintSide) return entry.hintSide;
    if (entry.tier) return entry.tier.side;
    return inferEssenceSide(entry.line, itemClassHint) ?? inferSideHeuristic(entry.line, itemClassHint);
  });
  for (const side of resolvedSides) {
    if (side === "prefix") usedP++;
    else if (side === "suffix") usedS++;
  }
  for (let idx = 0; idx < prepared.length; idx++) {
    const entry = prepared[idx]!;
    let side = resolvedSides[idx];
    if (!side) {
      if (usedP >= maxP && usedS < maxS) side = "suffix";
      else if (usedS >= maxS && usedP < maxP) side = "prefix";
      else if (usedP < maxP && usedS < maxS) side = usedP <= usedS ? "prefix" : "suffix";
      else side = usedP <= usedS ? "prefix" : "suffix";
      if (side === "prefix") usedP++;
      else usedS++;
    }

    if (entry.tier) {
      existingGroups.push(entry.tier.group);
      for (const fam of entry.tier.families ?? []) {
        if (EXCLUSIVE_MOD_FAMILIES.has(fam.toLowerCase())) {
          existingFamiliesSet.add(fam.toLowerCase());
        }
      }
    } else if (/level of all .*spell skills/i.test(entry.line)) {
      existingFamiliesSet.add("increasesocketedgemlevel");
    }

    analyzed.push({
      line: entry.line,
      ...(entry.componentLines ? { componentLines: entry.componentLines } : {}),
      side,
      tier: entry.tier,
      ...(entry.hintTier != null ? { hintTier: entry.hintTier } : {}),
      ilvl: entry.tier?.ilvl ?? null,
      isFractured: entry.isFractured,
      isDesecrated: entry.isDesecrated,
      isKeeper: false,
      ...(entry.groupId != null ? { groupId: entry.groupId } : {}),
    });
  }

  const effMaxP = item.rarity === "magic" ? Math.max(0, Math.min(1, 1 + prefixCapDelta)) : maxP;
  const effMaxS = item.rarity === "magic" ? Math.max(0, Math.min(1, 1 + suffixCapDelta)) : maxS;
  const open_prefixes = Math.max(0, effMaxP - usedP);
  const open_suffixes = Math.max(0, effMaxS - usedS);
  const rareOpenP = Math.max(0, maxP - usedP);
  const rareOpenS = Math.max(0, maxS - usedS);

  const matched_targets: string[] = [];
  const missing_targets: string[] = [];
  for (const target of input.targets) {
    const hitAffix = findBestAffixForTarget(analyzed, target);
    if (hitAffix) {
      hitAffix.isKeeper = true;
      hitAffix.keeperReason = "target";
      matched_targets.push(target);
    } else {
      missing_targets.push(target);
    }
  }

  // Mark explicit `keep` patterns as keepers
  if (input.keep && input.keep.length > 0) {
    for (const keepPattern of input.keep) {
      for (const a of analyzed) {
        if (!a.isKeeper && matchesAffixPattern(a, keepPattern)) {
          a.isKeeper = true;
          a.keeperReason = "explicit_keep";
        }
      }
    }
  }

  // Treat fractured mods and innate high-value endgame mods (+Skills, Spirit, T1 chase mods) as keepers
  const autoProtectedKeepers: AnalyzedAffix[] = [];
  for (const a of analyzed) {
    const autoChase = isAutoHighValueKeeper(a);
    const tier1Endgame = !a.isDesecrated && a.tier != null && a.tier.tier === 1 && (a.ilvl ?? 0) >= 65;
    a.isChase = a.isFractured || autoChase || tier1Endgame;
    if (a.isFractured) {
      a.isKeeper = true;
      if (!a.keeperReason) a.keeperReason = "fractured";
    } else if (!a.isKeeper && autoChase) {
      a.isKeeper = true;
      a.keeperReason = "auto_high_value";
      autoProtectedKeepers.push(a);
    }
  }

  // Determine exact Omen of Whittling target (lowest required mod ilvl among non-fractured mods)
  const nonFracturedMods = analyzed.filter((a) => !a.isFractured);
  const unknownIlvlNonFracturedMods = nonFracturedMods.filter((a) => a.ilvl == null);
  const hasUnknownNonFracturedIlvl = unknownIlvlNonFracturedMods.length > 0;
  const whittlable = nonFracturedMods
    .filter((a) => a.ilvl != null)
    .sort((a, b) => (a.ilvl ?? 999) - (b.ilvl ?? 999));
  const lowestIlvl = whittlable[0]?.ilvl ?? null;
  const tied = lowestIlvl != null ? whittlable.filter((a) => a.ilvl === lowestIlvl) : [];
  const whittlingCandidate = tied.find((a) => a.isKeeper) ?? whittlable[0] ?? null;
  const whittling_target: WhittlingTargetInfo | null = whittlingCandidate
    ? {
        line: whittlingCandidate.line,
        ilvl: lowestIlvl!,
        side: whittlingCandidate.side,
        is_keeper: tied.some((a) => a.isKeeper),
        ...(tied.length > 1
          ? {
              tied_candidates: tied.map((a) => ({
                line: a.line,
                ilvl: a.ilvl!,
                side: a.side,
                is_keeper: a.isKeeper,
              })),
            }
          : {}),
        ...(hasUnknownNonFracturedIlvl ? { has_unknown_ilvl_non_fractured: true } : {}),
      }
    : null;

  const classified_mods: ClassifiedModEntry[] = analyzed.map((a) => ({
    line: a.line,
    side: a.side,
    tier: a.tier?.tier ?? a.hintTier ?? item.affixHints?.[a.line]?.tier ?? null,
    ilvl: a.ilvl,
    is_keeper: a.isKeeper,
    fractured: a.isFractured,
    desecrated: a.isDesecrated,
  }));

  const strategic_notes: string[] = [];
  const effectiveQualityForNotes =
    input.quality != null && Number.isFinite(input.quality)
      ? input.quality
      : item.quality > 0
        ? item.quality
        : undefined;
  const existingFamilies = [...existingFamiliesSet];

  strategic_notes.push(
    ...collectPoe2100CraftWarnings({
      itemClass: item.itemClass ?? pool.itemClass,
      poolItemClass: pool.itemClass,
      baseType: item.baseType,
      ilvl: item.ilvl,
      hasFractured: item.fractured || (item.fracturedMods?.length ?? 0) > 0,
      targets: input.targets,
      existingLines: allAffixLines,
      quality: effectiveQualityForNotes,
      matchedTiers: analyzed.map((a) => a.tier).filter((t): t is ModTierSpec => t !== null),
    }),
  );

  const itemClassForEssence = item.itemClass ?? pool.itemClass;

  // Crafting-modifying rune status notes & Runeforged influence analysis
  if (activeInfluences.length > 0) {
    const infDesc = activeInfluences
      .map((inf) => {
        const spec = getRuneForInfluence(inf);
        return spec ? `${spec.runeName} (${inf})` : inf;
      })
      .join(", ");
    strategic_notes.push(
      `Active Runeforged Influence: ${infDesc} — permanently socket-bound (Limited to: 1), weighted ${activeInfluences.join("/")} modifiers are included in the active roll pool.`,
    );
  }
  if (item.serleTriumph) {
    strategic_notes.push(
      `Serle's Triumph active (Socket-bound, Limited to: 1): +1 Suffix Modifier allowed (effective suffix cap ${maxS}).`,
    );
  }
  if (item.cadiganEpiphany) {
    strategic_notes.push(
      `Cadigan's Epiphany active (Gloves, Socket-bound, Limited to: 1): destroys all Augment Sockets to create a Jewel Socket — no further Runes or Soul Cores can be socketed.`,
    );
  } else if (/\bgloves?\b/i.test(itemClassForEssence) && input.targets.some((t) => /jewel\s+socket|cadigan/i.test(t))) {
    strategic_notes.push(
      `Cadigan's Epiphany Note (Gloves, Socket-bound, Limited to: 1): creates a Jewel Socket by destroying all Augment Sockets — socket any needed Runeforged or crafting runes elsewhere (cannot hold Runes afterward).`,
    );
  }
  if (item.detectedCraftingRunes?.includes("Masterwork Rune")) {
    strategic_notes.push(`Masterwork Rune detected: upgrades a socketed Rune in place.`);
  }
  if (item.aldurRune) {
    strategic_notes.push(
      `${item.aldurRune} active (Socket-bound): already transforms matching elemental modifiers on this item.`,
    );
  }

  // Only treat a missing target as requiring a Runeforged influence rune if it has NO eligible
  // Base, Desecrated, or Bloodforged tier in rawPool (otherwise e.g. Amanamu Desecrated
  // "#% increased Elemental Damage" on Wands gets shadowed by Destruction's "...Modifier magnitudes").
  const nonRunePoolTargets = missing_targets.filter((mt) => {
    const hasNonRuneTier = rawPool.tiers.some(
      (t) =>
        (!t.influence ||
          t.influence === "Base" ||
          t.influence === "Desecrated" ||
          t.influence.toLowerCase() === "bloodforged") &&
        t.weight > 0 &&
        t.ilvl <= item.ilvl &&
        matchesTargetMod(t, mt),
    );
    return !hasNonRuneTier;
  });
  const runeAnalysis = inferRequiredRuneInfluencesForTargets(rawPool, nonRunePoolTargets, item.ilvl);
  const activeInfLower = new Set<string>(activeInfluences.map((inf) => inf.toLowerCase()));
  const missingInfluences = runeAnalysis.requiredInfluences.filter((inf) => !activeInfLower.has(inf.toLowerCase()));
  const missingInfluenceRunes = missingInfluences
    .map((inf) => getRuneForInfluence(inf))
    .filter((s): s is NonNullable<typeof s> => s !== null);

  if (item.corrupted || item.sanctified || item.mirrored) {
    const lockReason = item.sanctified
      ? "Item is Sanctified"
      : item.mirrored
        ? "Item is Mirrored"
        : "Item is Corrupted";
    if (missingInfluenceRunes.length > 0) {
      const runeList = missingInfluenceRunes.map((r) => `${r.runeName} (${r.influence})`).join(", ");
      strategic_notes.push(
        `Cannot unlock Runeforged influence mod(s): requires ${runeList}, which cannot be socketed on this ${lockReason.replace(/^Item is /, "")} base.`,
      );
    }
    return {
      item,
      open_prefixes,
      open_suffixes,
      rare_open_prefixes: rareOpenP,
      rare_open_suffixes: rareOpenS,
      matched_targets,
      missing_targets,
      recommended_action: `${lockReason} — cannot modify further. Sell as-is or restart on a fresh base.`,
      collateral_risk: "None (locked)",
      next_step_hit_prob: 0,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      classified_mods,
      strategic_notes,
      alternatives: [],
      provenance: MIDCRAFT_PROVENANCE,
    };
  }

  if (item.rarity === "unique") {
    return {
      item,
      open_prefixes,
      open_suffixes,
      rare_open_prefixes: rareOpenP,
      rare_open_suffixes: rareOpenS,
      matched_targets,
      missing_targets,
      recommended_action:
        "Stop crafting: Unique items cannot be modified with standard crafting orbs (only Vaal/Divine/Quality/Sockets/Omen of Sanctification).",
      collateral_risk: "None (Unique item)",
      next_step_hit_prob: 0,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target: null,
      classified_mods,
      strategic_notes,
      alternatives: [],
      provenance: MIDCRAFT_PROVENANCE,
    };
  }

  // Surface Sanguar Upgrading Forgemarks (<= ilvl 35, Magic/Rare, upgrades 1 existing mod +1 tier without randomizing/fracturing)
  const upgradableMods = analyzed.filter(
    (a) => !a.isFractured && !a.isDesecrated && (a.tier?.tier ?? a.hintTier ?? 0) > 1,
  );
  if (
    !item.fractured &&
    item.ilvl <= 35 &&
    (item.rarity === "magic" || item.rarity === "rare") &&
    upgradableMods.length > 0
  ) {
    const sanguar = findMatchingForgemarks(itemClassForEssence, item.ilvl).find(
      (fm) => fm.tier === "upgrading",
    );
    if (sanguar) {
      const sampleMod = upgradableMods.find((m) => m.isKeeper) ?? upgradableMods[0]!;
      strategic_notes.push(
        `Campaign Upgrade (${sanguar.name}, <= ilvl 35): Apply ${sanguar.name} at Varric's Reforging Bench to upgrade an existing non-fractured, non-Desecrated mod (e.g. "${sampleMod.line}") by +1 tier without randomizing mods, fracturing, or changing rarity.`,
      );
    }
  }

  // Collapse hybrid multi-line mods sharing one groupId into single affix slots for slot-level counts.
  interface SlotAffix {
    side: AffixSide;
    isFractured: boolean;
    isDesecrated: boolean;
    isKeeper: boolean;
    isChase: boolean;
  }
  const slotMap = new Map<string, SlotAffix>();
  analyzed.forEach((a, idx) => {
    const key = a.groupId != null ? `g:${a.groupId}` : `i:${idx}`;
    const prev = slotMap.get(key);
    if (prev) {
      prev.isFractured = prev.isFractured || a.isFractured;
      prev.isDesecrated = prev.isDesecrated || a.isDesecrated;
      prev.isKeeper = prev.isKeeper || a.isKeeper;
      prev.isChase = prev.isChase || Boolean(a.isChase);
    } else {
      slotMap.set(key, {
        side: a.side,
        isFractured: a.isFractured,
        isDesecrated: a.isDesecrated,
        isKeeper: a.isKeeper,
        isChase: Boolean(a.isChase),
      });
    }
  });
  const uniqueSlots = [...slotMap.values()];

  const totalKeepers = uniqueSlots.filter((a) => a.isKeeper).length;
  const chaseKeeperCount = uniqueSlots.filter((a) => (a.isKeeper && (a.isFractured || a.isChase)) || a.isChase).length;
  const commonKeeperCount = Math.max(0, totalKeepers - chaseKeeperCount);
  const hasValuableKeepers = totalKeepers >= 1 || chaseKeeperCount >= 1 || item.fractured;
  const junkDesecrated = analyzed.filter((a) => a.isDesecrated && !a.isKeeper);
  const nonFracturedP = uniqueSlots.filter((a) => a.side === "prefix" && !a.isFractured);
  const nonFracturedS = uniqueSlots.filter((a) => a.side === "suffix" && !a.isFractured);
  const junkP = nonFracturedP.filter((a) => !a.isKeeper);
  const junkS = nonFracturedS.filter((a) => !a.isKeeper);
  const removableTotal = nonFracturedP.length + nonFracturedS.length;

  const whittleRecoveryCost = prices.whittlingEx + prices.greaterChaosEx;
  const sideAnnulAvgCost = (prices.sinistralAnnulEx + prices.dextralAnnulEx) / 2 + prices.annulEx;
  const baseRecoveryCost = Math.max(whittleRecoveryCost * 1.07, sideAnnulAvgCost);
  const baseRestartEx = Math.max(2, prices.baseEx + prices.alchemyEx);

  // Estimate rarity-based replacement cost for endgame chase/T1 affixes (e.g. 35% MS = ~0.88% on i82 boots != 64 ex!)
  let chaseReplacementEx = 0;
  if (item.ilvl >= 65 && chaseKeeperCount >= 1) {
    const baseTiers = pool.tiers.filter((t) => t.ilvl <= item.ilvl && (t.weight ?? 0) > 1 && t.influence !== "Desecrated");
    const totalPWeight = baseTiers.filter((t) => t.side === "prefix").reduce((s, t) => s + (t.weight ?? 0), 0);
    const totalSWeight = baseTiers.filter((t) => t.side === "suffix").reduce((s, t) => s + (t.weight ?? 0), 0);
    let combinedRollProb = 1;
    const seenGroupsForChase = new Set<string>();
    for (const a of analyzed) {
      if (!a.isChase && !a.isFractured) continue;
      const gKey = a.tier?.group ?? a.line;
      if (seenGroupsForChase.has(gKey)) continue;
      seenGroupsForChase.add(gKey);
      const w = a.tier?.weight ?? 0;
      const sideTotal = a.side === "prefix" ? totalPWeight : a.side === "suffix" ? totalSWeight : totalPWeight + totalSWeight;
      if (w > 0 && sideTotal > 0) {
        const p = Math.min(0.5, Math.max(0.002, w / sideTotal));
        combinedRollProb *= p;
      } else {
        combinedRollProb *= 0.05;
      }
    }
    const rawEst = baseRestartEx / Math.max(0.005, combinedRollProb);
    // Conservative internal self-roll heuristic for ranking only (never quote as live Trade2 market value)
    const capCeiling = !hasExplicitBaseEx || chaseKeeperCount >= 2 ? 2_500 : 1_200;
    chaseReplacementEx = Math.min(capCeiling, Math.round(rawEst));
  }

  let effectiveRestartCap: number;
  if (item.fractured) {
    effectiveRestartCap = Infinity;
  } else if (item.ilvl < 65) {
    effectiveRestartCap = baseRestartEx + totalKeepers * Math.max(2, baseRestartEx * 1.25);
  } else if (prices.baseEx <= 25) {
    if (totalKeepers === 0 && chaseKeeperCount === 0) {
      effectiveRestartCap = baseRestartEx;
    } else if (totalKeepers === 1 && chaseKeeperCount === 0) {
      effectiveRestartCap = baseRestartEx * 2.5;
    } else {
      const chaseUnit =
        !hasExplicitBaseEx && item.ilvl >= 75
          ? Math.max(250, baseRestartEx * 10)
          : Math.max(40, baseRestartEx * 3);
      const commonUnit = Math.max(4, baseRestartEx * 0.8);
      const heuristicCap = baseRestartEx + commonKeeperCount * commonUnit + chaseKeeperCount * chaseUnit;
      effectiveRestartCap =
        !hasExplicitBaseEx && chaseKeeperCount >= 1
          ? Math.max(heuristicCap, chaseReplacementEx)
          : hasExplicitBaseEx && chaseKeeperCount >= 2
            ? Math.max(heuristicCap, Math.min(chaseReplacementEx, baseRecoveryCost * 1.5))
            : heuristicCap;
    }
  } else {
    const chaseUnit = Math.max(250, baseRestartEx * 5);
    const commonUnit = Math.max(15, baseRestartEx * 1.2);
    effectiveRestartCap = Math.max(baseRestartEx + commonKeeperCount * commonUnit + chaseKeeperCount * chaseUnit, chaseReplacementEx);
  }

  const lockCostEx = resolveOptionalPrice(
    input.prices,
    pricesUsed,
    prices,
    ["hinekoraLockEx", "hinekorasLockEx", "lockEx", "hinekora_lock", "hinekoras_lock", "lock"],
    2000,
  );
  const finiteRestartCap = Number.isFinite(effectiveRestartCap) ? effectiveRestartCap : 0;
  const estimatedItemValueEx = Math.max(
    hasExplicitBaseEx ? prices.baseEx : 0,
    input.buy_exalted ?? 0,
    chaseReplacementEx,
    finiteRestartCap,
  );

  if (missing_targets.length === 0) {
    const finisherAlternatives: Array<{ action: string; hit_prob: number; cost_exalted: number; risk: string }> = [];
    const divineEx = resolveOptionalPrice(input.prices, pricesUsed, prices, ["divineEx", "divineOrbEx", "divine"], DEFAULT_EX_PER_DIV);
    let recommendedDivine: { action: string; hit_prob: number; risk: string } | null = null;

    if (item.rarity === "rare") {
      // 1. Divine Orb numeric-roll tuning when a target specifies a minimum numeric roll above the item's current roll
      for (const target of input.targets) {
        const { rest } = stripTierQualifier(target);
        const norm = normalizeTargetQuery(rest);
        if (norm.minNumericValue == null || norm.isSkillLevel) continue;
        const matchedAffix = findBestAffixForTarget(analyzed, target);
        if (!matchedAffix?.tier?.ranges?.length) continue;
        const currentRoll = extractAffixNumericScore(matchedAffix);
        if (currentRoll >= norm.minNumericValue) continue;
        const matchingRange = matchedAffix.tier.ranges.find(
          (r) => r.min != null && r.max != null && r.max >= norm.minNumericValue! && r.max > r.min,
        );
        if (!matchingRange || matchingRange.min == null || matchingRange.max == null) continue;
        const minRoll = matchingRange.min;
        const maxRoll = matchingRange.max;
        const span = maxRoll - minRoll + 1;
        const hitCount = Math.max(1, maxRoll - Math.ceil(norm.minNumericValue) + 1);
        const pDivine = Math.min(1, Math.max(0.01, hitCount / span));
        const divAlt = {
          action: `Divine Orb (reroll "${matchedAffix.line}" toward ${norm.minNumericValue}+ within [${minRoll}-${maxRoll}])`,
          hit_prob: Math.round(pDivine * 10000) / 10000,
          cost_exalted: divineEx,
          risk: "Low (rerolls numeric values within existing modifier tiers; toggle off any Omen of Sanctification before Divining)",
        };
        finisherAlternatives.push(divAlt);
        if (!recommendedDivine || divAlt.hit_prob > recommendedDivine.hit_prob) {
          recommendedDivine = divAlt;
        }
      }

      // 2. Hinekora's Lock foresight before an expensive Vaal / Sanctify finisher
      if (estimatedItemValueEx > lockCostEx) {
        strategic_notes.push(
          `Hinekora's Lock Foresight: Estimated item value (~${Math.round(estimatedItemValueEx)} ex) exceeds Hinekora's Lock cost (~${Math.round(lockCostEx)} ex) — apply Hinekora's Lock to preview your Vaal Orb or Omen of Sanctification outcome before committing.`,
        );
        finisherAlternatives.push({
          action: "Hinekora's Lock (preview next Vaal Orb / Omen of Sanctification outcome without modifying item)",
          hit_prob: 1,
          cost_exalted: lockCostEx,
          risk: "Zero (deterministic foresight preview; apply a cheap quality/socket/orb step to reset foresight on a bad preview)",
        });
      }

      // 3. Omen of Sanctification + Divine Orb finisher
      const sanctificationEx = resolveOptionalPrice(
        input.prices,
        pricesUsed,
        prices,
        ["sanctificationEx", "omenOfSanctificationEx", "omen_of_sanctification", "sanctification"],
        200,
      );
      finisherAlternatives.push({
        action: "Omen of Sanctification + Divine Orb (endgame Sanctify finisher — scales modifier values)",
        hit_prob: 0.5,
        cost_exalted: Math.round((sanctificationEx + divineEx) * 100) / 100,
        risk: "High-Irreversible (permanently sets Sanctified/Corrupted state; finish Quality, Sockets, and Divining BEFORE Sanctifying — cannot modify afterward)",
      });

      // 4. Vaal Orb finisher
      const vaalEx = resolveOptionalPrice(input.prices, pricesUsed, prices, ["vaalEx", "vaalOrbEx", "vaal"], 2);
      finisherAlternatives.push({
        action: "Vaal Orb (endgame Corruption finisher — chance for Corruption implicit or extra socket)",
        hit_prob: 0.25,
        cost_exalted: vaalEx,
        risk: "High-Irreversible (permanently sets Corrupted state; can reroll/brick modifiers — cannot modify Quality, Sockets, or mods afterward)",
      });
    }

    return {
      item,
      open_prefixes,
      open_suffixes,
      rare_open_prefixes: rareOpenP,
      rare_open_suffixes: rareOpenS,
      matched_targets,
      missing_targets,
      recommended_action: recommendedDivine
        ? `${recommendedDivine.action} (${(recommendedDivine.hit_prob * 100).toFixed(2)}% hit chance).`
        : "All target mods hit! Stop crafting, finish Quality (20% standard, 40% Breach Ring, up to 50% hard cap with Essence of the Breach) & socket optimal Runes/Soul Cores.",
      collateral_risk: recommendedDivine ? recommendedDivine.risk : "None",
      next_step_hit_prob: recommendedDivine ? recommendedDivine.hit_prob : 1,
      expected_remaining_exalted: recommendedDivine
        ? Math.round((divineEx / recommendedDivine.hit_prob) * 10) / 10
        : 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      classified_mods,
      strategic_notes,
      alternatives: finisherAlternatives,
      provenance: MIDCRAFT_PROVENANCE,
    };
  }

  // Socket availability for socket-bound crafting runes (Runeforged influence runes & Aldur transform runes)
  const canonClassForSockets = normalizeEssenceItemClass(itemClassForEssence);
  const maxSocketsForItem = maxSocketsForClass(canonClassForSockets, itemClassForEssence);
  const occupiedBoundRunes = (item.detectedCraftingRunes ?? []).filter(
    (name) =>
      RUNE_INFLUENCE_SPECS.some((s) => s.runeName === name && s.socketBound) ||
      ALDUR_TRANSFORM_RUNES.some((s) => s.runeName === name && s.socketBound) ||
      STRUCTURAL_CRAFTING_RUNES.some((s) => s.runeName === name && s.socketBound),
  ).length;
  const freeNonLockedSockets = Math.max(0, (item.sockets ?? 0) - occupiedBoundRunes);
  const canAddSocketViaArtificer =
    !item.cadiganEpiphany && maxSocketsForItem !== null && (item.sockets ?? 0) < maxSocketsForItem;
  const hasUsableSocketForRune = !item.cadiganEpiphany && (freeNonLockedSockets > 0 || canAddSocketViaArtificer);
  const artificerOrbEx = resolveOptionalPrice(
    input.prices,
    pricesUsed,
    prices,
    ["artificerEx", "artificersOrbEx", "artificer_orb", "artificer"],
    2,
  );

  // Detect deterministic Aldur element-transform finisher on Weapons / Caster items
  // (e.g. Fire Wand with existing T1 Cold Spell Skills -> Passion of Aldur).
  // Runs BEFORE exclusiveBlockedTargets so mutual exclusion (IncreaseSocketedGemLevel) doesn't block it!
  interface MatchedAldurFinisher {
    aldur: AldurTransformSpec;
    target: string;
    matchedMod: AnalyzedAffix;
    otherElemMods: AnalyzedAffix[];
    costEx: number;
    needsArtificer: boolean;
  }
  let matchedAldurFinisher: MatchedAldurFinisher | null = null;
  const aldurBypassedTargets = new Set<string>();
  for (const mt of missing_targets) {
    const aldur = findAldurTransformForTarget(itemClassForEssence, mt);
    if (!aldur) continue;
    const eqQueries = getAldurEquivalentTargetQueries(mt, aldur);
    if (eqQueries.length === 0) continue;
    const eqCandidates = analyzed.filter((a) => {
      const modTier = a.tier?.tier ?? a.hintTier;
      const isHighTier = modTier == null || modTier <= 2;
      if (!isHighTier) return false;
      return eqQueries.some((eq) => {
        if (matchesAffixPattern(a, eq)) return true;
        // Handle short/numeric target phrasing like "+5 to Level of all Fire Spell Skills" vs "+5 to Level of all Cold Spell Skills"
        const eqNorm = eq.toLowerCase().replace(/^t\d+(?:-t?\d+)?\s+/i, "").trim();
        const lineNorm = a.line.toLowerCase().trim();
        if (lineNorm === eqNorm) return true;
        const eqElemTokens = eqNorm
          .split(/\s+/)
          .filter((w) => w.length >= 3 && !/^(all|the|and|with|for|level)$/i.test(w));
        return eqElemTokens.length >= 2 && eqElemTokens.every((w) => lineNorm.includes(w));
      });
    });
    if (eqCandidates.length === 0) continue;
    const matchedMod = eqCandidates[0]!;
    const srcElemRe = new RegExp(`\\b(?:${aldur.sourceElements.join("|")})\\b`, "i");
    const otherElemMods = analyzed.filter((a) => a !== matchedMod && srcElemRe.test(a.line));
    if (item.aldurRune) {
      strategic_notes.push(
        `Aldur Transform Note: Item already has ${item.aldurRune} socketed; cannot apply ${aldur.runeName} to convert "${matchedMod.line}" for "${mt}".`,
      );
      continue;
    }
    if (!hasUsableSocketForRune) {
      strategic_notes.push(
        `Aldur Transform Blocked: "${matchedMod.line}" could convert into "${mt}" via ${aldur.runeName}, but this base has no open non-locked augment socket (socket-bound rune occupies the socket${item.cadiganEpiphany ? " or Cadigan's Epiphany destroyed all augment sockets" : ""}).`,
      );
      continue;
    }
    const aldurSnake = aldur.runeName.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const aldurCostBase = resolveOptionalPrice(
      input.prices,
      pricesUsed,
      prices,
      [aldurSnake, aldur.runeName],
      aldur.fallbackPriceEx,
    );
    const needsArtificer = freeNonLockedSockets === 0 && canAddSocketViaArtificer;
    const costEx = aldurCostBase + (needsArtificer ? artificerOrbEx : 0);
    matchedAldurFinisher = {
      aldur,
      target: mt,
      matchedMod,
      otherElemMods,
      costEx,
      needsArtificer,
    };
    aldurBypassedTargets.add(mt);
    const srcLabel = aldur.sourceElements.map((e) => e[0]!.toUpperCase() + e.slice(1)).join(" & ");
    const targetElemLabel = aldur.targetElement[0]!.toUpperCase() + aldur.targetElement.slice(1);
    const otherWarn =
      otherElemMods.length > 0
        ? ` WARNING — will ALSO transform: ${otherElemMods.map((m) => `"${m.line}"`).join(", ")}.`
        : "";
    strategic_notes.push(
      `Aldur Transform Finisher (${aldur.runeName}): Item has "${matchedMod.line}" — socketing ${aldur.runeName} deterministically transforms ALL ${srcLabel} modifiers on the item into equivalent ${targetElemLabel} modifiers (Socket-bound, consumes 1 augment socket).${otherWarn}`,
    );
    break;
  }

  // Handle Runeforged influence prerequisites for missing targets (before ilvl-lock / slot checks)
  if (missingInfluenceRunes.length > 0 || runeAnalysis.notes.some((n) => n.includes("Runeforged influence"))) {
    for (const conflict of runeAnalysis.conflicts) {
      strategic_notes.push(`Runeforged Conflict: ${conflict}`);
    }
    const slotCompatible = !runeAnalysis.conflicts.some((c) => c.includes("is not compatible with item class"));
    const multipleConflicting =
      runeAnalysis.requiredInfluences.length > 1 && (maxSocketsForItem ?? 0) <= 1;
    const canUnlockMissingInfluence =
      slotCompatible && !multipleConflicting && hasUsableSocketForRune;

    if (missingInfluenceRunes.length > 0 && !canUnlockMissingInfluence) {
      const runeList = missingInfluenceRunes.map((r) => `${r.runeName} (${r.influence})`).join(", ");
      const blockReason = !slotCompatible
        ? `item class "${itemClassForEssence}" is incompatible with ${runeList}`
        : item.cadiganEpiphany
          ? "Cadigan's Epiphany destroyed all Augment Sockets on this item"
          : multipleConflicting
            ? `multiple Runeforged influence runes required (${runeList}) on a ${maxSocketsForItem ?? 1}-socket item`
            : "no open/replaceable non-locked augment socket remains on this base";
      strategic_notes.push(
        `Cannot unlock Runeforged influence modifier(s): requires ${runeList}, but ${blockReason}.`,
      );
      const nextTargetReq = runeAnalysis.targetToInfluence[missing_targets[0]!];
      if (nextTargetReq && !activeInfLower.has(nextTargetReq.toLowerCase())) {
        return {
          item,
          open_prefixes,
          open_suffixes,
          rare_open_prefixes: rareOpenP,
          rare_open_suffixes: rareOpenS,
          matched_targets,
          missing_targets,
          recommended_action: `Cannot unlock "${missing_targets[0]}" (${nextTargetReq}) on this base: requires ${runeList}, but ${blockReason}.`,
          collateral_risk: "None (influence modifier cannot be unlocked on this base)",
          next_step_hit_prob: 0,
          expected_remaining_exalted: 0,
          bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
          whittling_target,
          classified_mods,
          strategic_notes,
          alternatives: [],
          provenance: MIDCRAFT_PROVENANCE,
        };
      }
    } else if (missingInfluenceRunes.length > 0 && canUnlockMissingInfluence) {
      const primaryRune = missingInfluenceRunes[0]!;
      const needsArtificer = freeNonLockedSockets === 0 && canAddSocketViaArtificer;
      const runeSnake = primaryRune.runeName.toLowerCase().replace(/[^a-z0-9]+/g, "_");
      const runeCostBase = resolveOptionalPrice(
        input.prices,
        pricesUsed,
        prices,
        [runeSnake, primaryRune.runeName],
        primaryRune.fallbackPriceEx,
      );
      const runeCostEx = runeCostBase + (needsArtificer ? artificerOrbEx : 0);
      const socketPrefix = needsArtificer ? "Artificer's Orb -> " : "";
      const prereqAction = `${socketPrefix}Socket ${primaryRune.runeName} (${primaryRune.influence})`;
      strategic_notes.push(
        `Runeforged Prerequisite: Socket ${primaryRune.runeName} (${primaryRune.influence}) BEFORE further Exalting/Chaosing to unlock ${primaryRune.influence} modifiers (permanently socket-bound, Limited to: 1, consumes 1 augment socket${needsArtificer ? "; add 1 socket via Artificer's Orb first" : ""}).`,
      );
      const reqTargetForPrimary = missing_targets.find(
        (mt) => runeAnalysis.targetToInfluence[mt] === primaryRune.influence,
      );
      if (reqTargetForPrimary && runeAnalysis.targetToInfluence[missing_targets[0]!] === primaryRune.influence && !matchedAldurFinisher) {
        return {
          item,
          open_prefixes,
          open_suffixes,
          rare_open_prefixes: rareOpenP,
          rare_open_suffixes: rareOpenS,
          matched_targets,
          missing_targets,
          recommended_action: `${prereqAction} BEFORE further Exalting/Chaosing to unlock "${reqTargetForPrimary}" (permanently socket-bound, Limited to: 1, consumes 1 augment socket).`,
          collateral_risk: `Socket-bound (permanently occupies 1 augment socket, Limited to: 1 — unlocks ${primaryRune.influence} pool; add Quality/other prep safely beforehand)`,
          next_step_hit_prob: 1,
          expected_remaining_exalted: runeCostEx,
          bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
          whittling_target,
          classified_mods,
          strategic_notes,
          alternatives: [
            {
              action: prereqAction,
              hit_prob: 1,
              cost_exalted: runeCostEx,
              risk: `Socket-bound (Limited to: 1, consumes 1 augment socket; required to unlock ${primaryRune.influence} modifiers)`,
            },
          ],
          provenance: MIDCRAFT_PROVENANCE,
        };
      }
    } else {
      for (const note of runeAnalysis.notes) {
        if (note.includes("above ilvl")) strategic_notes.push(note);
      }
    }
  }

  // Check whether any missing target is strictly ilvl-locked across the full pool
  const ilvlLockedTargets: Array<{ target: string; requiredIlvl: number }> = [];
  for (const t of missing_targets) {
    if (aldurBypassedTargets.has(t)) continue;
    const allMatching = pool.tiers.filter((tier) => matchesTargetMod(tier, t));
    if (allMatching.length > 0 && allMatching.every((tier) => tier.ilvl > item.ilvl)) {
      const requiredIlvl = Math.min(...allMatching.map((tier) => tier.ilvl));
      ilvlLockedTargets.push({ target: t, requiredIlvl });
    }
  }
  if (ilvlLockedTargets.length > 0) {
    const lockedSummary = ilvlLockedTargets
      .map((l) => `"${l.target}" requires ilvl ${l.requiredIlvl}+ (ilvl ${item.ilvl} < ${l.requiredIlvl})`)
      .join("; ");
    const maxReqIlvl = Math.max(...ilvlLockedTargets.map((l) => l.requiredIlvl));
    strategic_notes.push(`Unreachable Target (ilvl): ${lockedSummary}.`);
    return {
      item,
      open_prefixes,
      open_suffixes,
      rare_open_prefixes: rareOpenP,
      rare_open_suffixes: rareOpenS,
      matched_targets,
      missing_targets,
      recommended_action: `Stop crafting: target(s) unreachable at ilvl ${item.ilvl} (${lockedSummary}). Restart on an ilvl ${maxReqIlvl}+ base.`,
      collateral_risk: "None (item level too low for target tier)",
      next_step_hit_prob: 0,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      classified_mods,
      strategic_notes,
      alternatives: [],
      provenance: MIDCRAFT_PROVENANCE,
    };
  }

  // Check whether any missing target is blocked by a mutually exclusive mod family already kept on the item (#94)
  const exclusiveBlockedTargets: Array<{ target: string; family: string; existingLine: string }> = [];
  for (const t of missing_targets) {
    if (aldurBypassedTargets.has(t)) continue;
    const allMatching = pool.tiers.filter((tier) => matchesTargetMod(tier, t));
    if (allMatching.length === 0) continue;
    const tierExclFams = allMatching.map((tier) =>
      (tier.families ?? []).map((f) => f.toLowerCase()).filter((f) => EXCLUSIVE_MOD_FAMILIES.has(f)),
    );
    if (tierExclFams.every((fams) => fams.length > 0)) {
      const blockingMod = analyzed.find((a) => {
        if (!a.isKeeper && !a.isFractured) return false;
        const modFams = (a.tier?.families ?? []).map((f) => f.toLowerCase());
        if (modFams.length === 0 && /level of all .*spell skills/i.test(a.line)) {
          modFams.push("increasesocketedgemlevel");
        }
        return tierExclFams.some((fams) => fams.some((f) => modFams.includes(f)));
      });
      if (blockingMod) {
        const matchedFam =
          (blockingMod.tier?.families ?? []).find((f) => EXCLUSIVE_MOD_FAMILIES.has(f.toLowerCase())) ??
          "IncreaseSocketedGemLevel";
        exclusiveBlockedTargets.push({ target: t, family: matchedFam, existingLine: blockingMod.line });
      }
    }
  }
  if (exclusiveBlockedTargets.length > 0) {
    const blockedSummary = exclusiveBlockedTargets
      .map((b) => `"${b.target}" is blocked by existing "${b.existingLine}" (mutually exclusive mod family: ${b.family})`)
      .join("; ");
    strategic_notes.push(`Unreachable Target (Exclusive Mod Family): ${blockedSummary}.`);
    return {
      item,
      open_prefixes,
      open_suffixes,
      rare_open_prefixes: rareOpenP,
      rare_open_suffixes: rareOpenS,
      matched_targets,
      missing_targets,
      recommended_action: `Stop crafting: target(s) unreachable / blocked by exclusive mod family (${blockedSummary}).`,
      collateral_risk: "None (blocked by mutually exclusive modifier family)",
      next_step_hit_prob: 0,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      classified_mods,
      strategic_notes,
      alternatives: [],
      provenance: MIDCRAFT_PROVENANCE,
    };
  }

  // Check prefix/suffix capacity impossibility even after removing all non-keeper junk (#75)
  const lockedP = uniqueSlots.filter((s) => s.side === "prefix" && (s.isKeeper || s.isFractured)).length;
  const lockedS = uniqueSlots.filter((s) => s.side === "suffix" && (s.isKeeper || s.isFractured)).length;
  const availableP = Math.max(0, maxP - lockedP);
  const availableS = Math.max(0, maxS - lockedS);
  const availableTotal = availableP + availableS;
  let reqPrefixTargets = 0;
  let reqSuffixTargets = 0;
  for (const t of missing_targets) {
    if (aldurBypassedTargets.has(t)) continue;
    let tiers = pool.tiers.filter((tier) => matchesTargetMod(tier, t));
    if (tiers.length === 0) tiers = rawPool.tiers.filter((tier) => matchesTargetMod(tier, t));
    const sideHint =
      tiers.length === 0 ? (inferEssenceSide(t, itemClassForEssence) ?? inferSideHeuristic(t, itemClassForEssence)) : null;
    const canP = tiers.length > 0 ? tiers.some((tier) => tier.side === "prefix") : sideHint === "prefix" || sideHint === null;
    const canS = tiers.length > 0 ? tiers.some((tier) => tier.side === "suffix") : sideHint === "suffix" || sideHint === null;
    if (canP && !canS) reqPrefixTargets++;
    else if (canS && !canP) reqSuffixTargets++;
  }
  const slotImpossibleReason =
    reqPrefixTargets > availableP
      ? `${reqPrefixTargets} missing prefix-only target(s) exceed available prefix capacity (${availableP} of ${maxP} max prefix slots after ${lockedP} kept/fractured prefix(es))`
      : reqSuffixTargets > availableS
        ? `${reqSuffixTargets} missing suffix-only target(s) exceed available suffix capacity (${availableS} of ${maxS} max suffix slots after ${lockedS} kept/fractured suffix(es))`
        : missing_targets.length > availableTotal
          ? `${missing_targets.length} missing target(s) exceed available affix capacity (${availableTotal} total open/replaceable slots across ${maxP}P/${maxS}S)`
          : null;
  if (slotImpossibleReason) {
    strategic_notes.push(
      `Unreachable Target (Slot Capacity): ${slotImpossibleReason}. Re-call poe2_craft_next with a smaller subset of targets that fits (e.g. drop 1 excess prefix/suffix) rather than guessing plain Regal/Exalt steps manually.`,
    );
    return {
      item,
      open_prefixes,
      open_suffixes,
      rare_open_prefixes: rareOpenP,
      rare_open_suffixes: rareOpenS,
      matched_targets,
      missing_targets,
      recommended_action: `Stop crafting: targets cannot fit (${slotImpossibleReason}).`,
      collateral_risk: "None (exceeds item affix slot capacity)",
      next_step_hit_prob: 0,
      expected_remaining_exalted: 0,
      bailout_exalted: input.ssf ? null : (input.buy_exalted ?? null),
      whittling_target,
      classified_mods,
      strategic_notes,
      alternatives: [],
      provenance: MIDCRAFT_PROVENANCE,
    };
  }

  if (item.fracturedMods && item.fracturedMods.length > 0) {
    strategic_notes.push(
      `Fractured mod(s) locked safely from Chaos Orbs, Annulment, and Whittling: ${item.fracturedMods.join("; ")}.`,
    );
  }
  if (autoProtectedKeepers.length > 0) {
    strategic_notes.push(
      `Auto-protected high-value keeper(s): ${autoProtectedKeepers
        .map((k) => `"${k.line}"${k.ilvl != null ? ` (mod ilvl ${k.ilvl})` : ""}`)
        .join("; ")}. Pass keep: [...] to override or add explicit keepers.`,
    );
  }
  if (whittling_target) {
    const isTied = Boolean(whittling_target.tied_candidates && whittling_target.tied_candidates.length > 1);
    const tiedList = isTied
      ? whittling_target.tied_candidates!.map((c) => `"${c.line}"`).join(", ")
      : "";
    if (isTied && whittling_target.is_keeper) {
      strategic_notes.push(
        `WARNING: Omen of Whittling has a lowest-ilvl TIE at mod ilvl ${whittling_target.ilvl} across ${tiedList}, including KEEPER mod "${whittling_target.line}"! Do NOT use Whittling — it can delete "${whittling_target.line}".`,
      );
    } else if (isTied) {
      strategic_notes.push(
        `Note: Omen of Whittling has a lowest-ilvl tie at mod ilvl ${whittling_target.ilvl} across non-keeper mods ${tiedList} — any one of them may be removed.`,
      );
    } else {
      strategic_notes.push(
        whittling_target.is_keeper
          ? `WARNING: Omen of Whittling currently targets KEEPER mod "${whittling_target.line}" (mod ilvl ${whittling_target.ilvl})! Do NOT use Whittling — even after adding a junk mod, Whittling ONLY hits the junk if that junk mod's required ilvl is strictly < ${whittling_target.ilvl} (otherwise Whittling deletes "${whittling_target.line}").`
          : `Omen of Whittling safely targets non-keeper "${whittling_target.line}" (lowest mod ilvl ${whittling_target.ilvl}).`,
      );
    }
    if (whittling_target.is_keeper) {
      const higherIlvlNonKeepers = analyzed.filter(
        (a) => !a.isKeeper && !a.isFractured && a.ilvl != null && a.ilvl >= whittling_target.ilvl,
      );
      if (higherIlvlNonKeepers.length > 0) {
        strategic_notes.push(
          `Whittling Trap: Non-keeper mod(s) ${higherIlvlNonKeepers
            .map((j) => `"${j.line}" (mod ilvl ${j.ilvl})`)
            .join(", ")} have mod ilvl >= ${whittling_target.ilvl}, so Omen of Whittling ${isTied ? "can remove" : "would remove"} keeper "${whittling_target.line}" (mod ilvl ${whittling_target.ilvl}) instead.`,
        );
      }
    }
  }
  if (hasUnknownNonFracturedIlvl) {
    strategic_notes.push(
      `WARNING: ${unknownIlvlNonFracturedMods.length} non-fractured mod(s) have unknown mod ilvl (${unknownIlvlNonFracturedMods
        .map((m) => `"${m.line}"`)
        .join(", ")}) — Omen of Whittling is UNSAFE because it could hit an unrecognized mod (possibly a keeper).`,
    );
  }

  const nextTarget = missing_targets[0]!;
  const nextTargetMatchingTiers = pool.tiers.filter((t) => matchesTargetMod(t, nextTarget));
  const isJewelry = /ring|amulet|belt/i.test(pool.itemClass);

  // Flux resistance-swap tip & candidate when item has an unwanted Elemental Resistance and a missing target wants a different swappable resistance
  const FLUX_BY_RES_ELEMENT: Record<
    "fire" | "cold" | "lightning" | "chaos",
    { flux: string; label: string; priceKeys: readonly string[]; defaultCost: number }
  > = {
    fire: {
      flux: "Blazing Flux",
      label: "Fire",
      priceKeys: ["blazingFluxEx", "blazing_flux", "fluxEx", "flux"],
      defaultCost: DEFAULT_FLUX_PRICES_EX["blazing-flux"] ?? 3,
    },
    cold: {
      flux: "Chilling Flux",
      label: "Cold",
      priceKeys: ["chillingFluxEx", "chilling_flux", "fluxEx", "flux"],
      defaultCost: DEFAULT_FLUX_PRICES_EX["chilling-flux"] ?? 3,
    },
    lightning: {
      flux: "Crackling Flux",
      label: "Lightning",
      priceKeys: ["cracklingFluxEx", "crackling_flux", "fluxEx", "flux"],
      defaultCost: DEFAULT_FLUX_PRICES_EX["crackling-flux"] ?? 3,
    },
    chaos: {
      flux: "Void Flux",
      label: "Chaos",
      priceKeys: ["voidFluxEx", "void_flux", "fluxEx", "flux"],
      defaultCost: DEFAULT_FLUX_PRICES_EX["void-flux"] ?? 3,
    },
  };
  let fluxSwapCandidate: ScoredAlternative | null = null;
  const ELE_RES_RE = /\bto\s+(fire|cold|lightning)(?:\s+and\s+chaos)?\s+resistances?\b/i;
  const nonFracturedEleRes = analyzed.filter((a) => !a.isFractured && ELE_RES_RE.test(a.line));
  const junkEleResList = nonFracturedEleRes.filter((a) => !a.isKeeper);
  const keeperEleResList = nonFracturedEleRes.filter((a) => a.isKeeper);
  const unwantedEleRes = junkEleResList[0];
  if (unwantedEleRes) {
    const haveMatch = unwantedEleRes.line.match(ELE_RES_RE);
    const haveElem = haveMatch?.[1]?.toLowerCase() as "fire" | "cold" | "lightning" | undefined;
    let wantedElem: "fire" | "cold" | "lightning" | "chaos" | null = null;
    let wantedTargetStr: string | null = null;
    for (const mt of missing_targets) {
      if (/all\s+elemental\s+res/i.test(mt)) continue;
      if (/\bfire\s+res(?:istance)?\b/i.test(mt)) wantedElem = "fire";
      else if (/\bcold\s+res(?:istance)?\b/i.test(mt)) wantedElem = "cold";
      else if (/\blightning\s+res(?:istance)?\b/i.test(mt)) wantedElem = "lightning";
      else if (/\bchaos\s+res(?:istance)?\b/i.test(mt)) wantedElem = "chaos";
      if (wantedElem && wantedElem !== haveElem) {
        wantedTargetStr = mt;
        break;
      }
      wantedElem = null;
    }
    if (haveElem && wantedElem && wantedTargetStr && wantedElem !== haveElem) {
      const targetSpec = FLUX_BY_RES_ELEMENT[wantedElem];
      const totalEleResCount = nonFracturedEleRes.length;
      const junkEleResCount = junkEleResList.length;
      const keeperEleResCount = keeperEleResList.length;
      const fluxHitProb = totalEleResCount > 0 ? junkEleResCount / totalEleResCount : 1;
      const fluxBrickProb = totalEleResCount > 0 ? keeperEleResCount / totalEleResCount : 0;
      const keeperWarningSuffix =
        keeperEleResCount > 0
          ? ` HIGH COLLATERAL RISK: ${targetSpec.flux} picks a random non-fractured elemental resistance (${keeperEleResCount}-in-${totalEleResCount} / ${Math.round(fluxBrickProb * 100)}% chance to brick keeper ${keeperEleResList.map((k) => `"${k.line}"`).join(", ")}!) and preserves the tier of the swapped resistance.`
          : ` Preserves the tier of the swapped resistance (and any hybrid Chaos portion on Desecrated mods).`;
      strategic_notes.push(
        `Flux Resistance Swap: Item has ${junkEleResCount} unwanted (of ${totalEleResCount} non-fractured) elemental resistance mod(s), including "${unwantedEleRes.line}"; ${targetSpec.flux} swaps a random non-fractured elemental resistance to ${targetSpec.label} Resistance.${keeperWarningSuffix}`,
      );
      const alreadyHasWantedRes = analyzed.some((a) =>
        new RegExp(`\\bto\\s+${wantedElem}(?:\\s+and\\s+(?:fire|cold|lightning|chaos))?\\s+resistances?\\b`, "i").test(
          a.line,
        ),
      );
      const { maxTier: wantedMaxTier } = stripTierQualifier(wantedTargetStr);
      const tierMatchesWanted =
        wantedMaxTier == null || !unwantedEleRes.tier || unwantedEleRes.tier.tier <= wantedMaxTier;
      if ((item.rarity === "magic" || item.rarity === "rare") && !alreadyHasWantedRes && tierMatchesWanted) {
        const fluxCostEx = resolveOptionalPrice(
          input.prices,
          pricesUsed,
          prices,
          targetSpec.priceKeys,
          targetSpec.defaultCost,
        );
        const fluxRiskText =
          keeperEleResCount > 0
            ? `High collateral risk (${keeperEleResCount}-in-${totalEleResCount} / ${Math.round(fluxBrickProb * 100)}% chance to brick keeper resistance ${keeperEleResList.map((k) => `"${k.line}"`).join(", ")} — ${targetSpec.flux} picks a random non-fractured elemental resistance and preserves the tier of the swapped resistance; cannot duplicate existing modifier types)`
            : `Zero (swaps unwanted resistance to ${targetSpec.label} Resistance while preserving the tier of the swapped resistance and any hybrid Chaos portion, without duplicating existing modifier types)`;
        fluxSwapCandidate = {
          action:
            keeperEleResCount > 0
              ? `${targetSpec.flux} (random swap among ${totalEleResCount} non-fractured ele res to ${targetSpec.label} Resistance; ${junkEleResCount}-in-${totalEleResCount} safe)`
              : `${targetSpec.flux} (swap "${unwantedEleRes.line}" to ${targetSpec.label} Resistance)`,
          hit_prob: fluxHitProb,
          cost_exalted: fluxCostEx,
          ...(fluxBrickProb > 0 ? { brickProb: fluxBrickProb } : {}),
          risk: fluxRiskText,
          targetLabel: wantedTargetStr,
        };
      }
    }
  }

  if (item.rarity === "rare" && estimatedItemValueEx > lockCostEx) {
    strategic_notes.push(
      `Hinekora's Lock Foresight: Estimated item value (~${Math.round(estimatedItemValueEx)} ex) exceeds Hinekora's Lock cost (~${Math.round(lockCostEx)} ex) — apply Hinekora's Lock to preview the outcome of an expensive slam, Fracturing Orb, or Orb of Annulment before committing.`,
    );
  }

  const rawSlotPenaltyEx =
    (item.rarity === "rare" || item.rarity === "magic") && hasValuableKeepers
      ? Math.round(item.fractured || totalKeepers >= 2 || chaseKeeperCount >= 2 ? baseRecoveryCost : baseRecoveryCost * 0.5)
      : 0;
  const rawBrickPenaltyEx = hasValuableKeepers
    ? Math.round(item.fractured || totalKeepers >= 2 ? baseRecoveryCost * 2.8 : baseRecoveryCost * 1.4)
    : 0;
  const slotPenaltyEx = Math.min(rawSlotPenaltyEx, Math.round(effectiveRestartCap));
  const brickPenaltyEx = Math.min(rawBrickPenaltyEx, Math.round(effectiveRestartCap * 2));

  if (item.rarity === "magic" && (rareOpenP > open_prefixes || rareOpenS > open_suffixes)) {
    strategic_notes.push(
      `Magic Slot Capacity: At Magic cap (${usedP}P/${usedS}S used, ${open_prefixes}P/${open_suffixes}S open on Magic); upgrading to Rare via Regal Orb or Essence opens ${rareOpenP}P/${rareOpenS}S Rare slots (${maxP}P/${maxS}S cap).`,
    );
  }

  // Track crafted modifiers & Astrid's Creativity (Socket-bound: Limited to 1, raises cap to 2, cannot be overwritten while 2 crafted mods exist)
  const usedCrafted = item.craftedMods?.length ?? 0;
  const hasAstridCreativity =
    Boolean(item.astridCreativity) ||
    [...(item.runes ?? []), ...item.explicits].some(
      (l) => /can have 1 additional crafted modifier/i.test(l) || /astrid/i.test(l),
    );
  const maxCraftedMods = hasAstridCreativity ? 2 : 1;
  const canAddCraftedMod = usedCrafted < maxCraftedMods;
  if (!item.corrupted && !item.sanctified && !item.mirrored) {
    if (hasAstridCreativity) {
      strategic_notes.push(
        `Astrid's Creativity active (${usedCrafted}/2 crafted mods): Astrid's Creativity is Socket-bound (Limited to: 1) and raises the Crafted Modifier cap to 2 — it cannot be overwritten while 2 crafted modifiers exist.`,
      );
    } else if (usedCrafted >= 1 && item.sockets > 0) {
      strategic_notes.push(
        `Crafted Mod Slot (${usedCrafted} crafted mod present): Socketing Astrid's Creativity (Socket-bound, Limited to: 1) raises the Crafted Modifier cap to 2, and cannot be overwritten while 2 crafted modifiers exist.`,
      );
    }
  }

  const matchedAlloys =
    item.rarity === "rare" ? matchAlloysForTargets(itemClassForEssence, item.baseType, missing_targets) : [];
  for (const ma of matchedAlloys) {
    const sideDesc = ma.side === "both" ? "1 mod" : `${ma.side}`;
    if (!canAddCraftedMod) {
      strategic_notes.push(
        hasAstridCreativity
          ? `${ma.alloy.name} Blocked (${usedCrafted}/2 crafted mods): ${ma.alloy.name} grants "${ma.modText}", but 2 crafted modifiers already exist even with Astrid's Creativity (Socket-bound).`
          : `${ma.alloy.name} Tip: ${ma.alloy.name} grants ${sideDesc} "${ma.modText}" (rare_replace, supports Omen of Sinistral/Dextral Crystallisation), but 1 crafted modifier already exists — socket Astrid's Creativity (Socket-bound, Limited to: 1, raises cap to 2) first${item.sockets > 0 ? "" : " (requires an open Rune Socket)"}.`,
      );
    } else {
      strategic_notes.push(
        `${ma.alloy.name} Tip: On a Rare ${normalizeEssenceItemClass(itemClassForEssence) || itemClassForEssence}, ${ma.alloy.name} (rare_replace, crafted modifier${ma.provisional ? ", provisional 1.0.0 outcome" : ""}) grants ${sideDesc} "${ma.modText}" — supports Omen of Sinistral/Dextral Crystallisation (uses 1 crafted modifier slot${usedCrafted > 0 && hasAstridCreativity ? `; Astrid's Creativity active at ${usedCrafted}/2` : ""}).`,
      );
    }
  }

  // Unfractured rare with keepers: state the PoE2 1.0.0 Fracturing Orb rule (<= 3) or active Fracturing Orb candidate (>= 4)
  const fracturableSlots = uniqueSlots.filter((a) => !a.isDesecrated && !a.isFractured);
  const fracturableModCount = fracturableSlots.length;
  const nonDesecratedKeepers = fracturableSlots.filter((a) => a.isKeeper).length;
  if (item.rarity === "rare" && !item.fractured && totalKeepers >= 1 && fracturableModCount <= 3) {
    strategic_notes.push(
      "Fracture Lock Rule (PoE2 1.0.0): Fracturing Orbs now require at least 4 fracturable (non-Desecrated) modifiers — Desecrated mods (revealed or unrevealed) cannot be fractured and do NOT count toward the 4-mod minimum, so the pre-1.0 1-in-3 unrevealed-Desecrate trick no longer works (expect 1-in-4 / 25% at 4 fracturable mods).",
    );
  }
  if (item.rarity === "rare" && !item.fractured && nonDesecratedKeepers >= 1 && fracturableModCount >= 4) {
    const fracProb = nonDesecratedKeepers / fracturableModCount;
    strategic_notes.push(
      `Fracturing Orb Option: Item has ${fracturableModCount} fracturable (non-Desecrated) modifiers (${nonDesecratedKeepers} keeper) — Fracturing Orb locks 1 random non-Desecrated modifier permanently (${nonDesecratedKeepers}-in-${fracturableModCount} / ${Math.round(fracProb * 100)}% keeper lock) and cannot be undone on miss.`,
    );
  }
  if (item.rarity === "rare" && !item.fractured && item.desecrated.length > 0) {
    strategic_notes.push(
      "Desecrated Fracture Guard: Desecrated modifiers cannot be fractured at Varric's Reforging Bench or by a Fracturing Orb.",
    );
  }

  const isBreachRing = /breach\s+ring/i.test(item.baseType);
  const hasExplicitMaxQuality = [...item.explicits, ...item.desecrated].some((l) =>
    /\+20%\s+to\s+maximum\s+quality/i.test(l),
  );
  const baseQualCap = isBreachRing ? 40 : 20;
  const suggestedJewelryQuality =
    item.quality > 0
      ? Math.min(50, item.quality)
      : hasExplicitMaxQuality
        ? Math.min(50, baseQualCap + 20)
        : baseQualCap;
  const explicitCatalystRaw = input.catalyst ?? item.catalystType ?? null;
  const explicitCatalyst = resolveCatalystSpec(explicitCatalystRaw);
  const effectiveCatalystQuality =
    input.quality != null && Number.isFinite(input.quality)
      ? Math.max(0, Math.min(50, input.quality))
      : item.quality > 0
        ? Math.min(50, item.quality)
        : isBreachRing
          ? 50
          : hasExplicitMaxQuality
            ? 40
            : 20;

  let addedSpecificCatalystTip = false;
  if (input.ssf) {
    strategic_notes.push(
      "SSF Mode: Trade-league buyout bailouts disabled. Prioritize farmable Greater/Perfect orbs, Essences, and Desecration over rare Ritual Omens.",
    );
  }

  const budgetLimit =
    !input.ssf && input.max_budget != null && Number.isFinite(input.max_budget) ? input.max_budget : null;
  const ultraTightCampaignBudget =
    !item.fractured && prices.baseEx <= 2 && budgetLimit !== null && budgetLimit <= 5;
  const alternatives: ScoredAlternative[] = [];
  if (matchedAldurFinisher) {
    const srcLabel = matchedAldurFinisher.aldur.sourceElements
      .map((e) => e[0]!.toUpperCase() + e.slice(1))
      .join(" & ");
    const targetElemLabel =
      matchedAldurFinisher.aldur.targetElement[0]!.toUpperCase() +
      matchedAldurFinisher.aldur.targetElement.slice(1);
    const socketPrefix = matchedAldurFinisher.needsArtificer ? "Artificer's Orb -> " : "";
    const otherWarn =
      matchedAldurFinisher.otherElemMods.length > 0
        ? `; also transforms ${matchedAldurFinisher.otherElemMods.map((m) => `"${m.line}"`).join(", ")}`
        : "";
    alternatives.push({
      action: `${socketPrefix}Socket ${matchedAldurFinisher.aldur.runeName} (transforms "${matchedAldurFinisher.matchedMod.line}" & ALL ${srcLabel} mods -> ${targetElemLabel})`,
      hit_prob: 1,
      cost_exalted: matchedAldurFinisher.costEx,
      risk: `Socket-bound (permanently occupies 1 augment socket; transforms ALL ${srcLabel} modifiers on the item into equivalent ${targetElemLabel} modifiers${otherWarn})`,
      targetLabel: matchedAldurFinisher.target,
      recommendedText: `${socketPrefix}Socket ${matchedAldurFinisher.aldur.runeName} for "${matchedAldurFinisher.target}" (100% deterministic Aldur transform of "${matchedAldurFinisher.matchedMod.line}"; socket-bound, transforms ALL ${srcLabel} modifiers on the item${otherWarn}).`,
    });
  }
  if (missingInfluenceRunes.length > 0 && hasUsableSocketForRune) {
    const slotCompatible = !runeAnalysis.conflicts.some((c) => c.includes("is not compatible with item class"));
    const multipleConflicting =
      runeAnalysis.requiredInfluences.length > 1 && (maxSocketsForItem ?? 0) <= 1;
    if (slotCompatible && !multipleConflicting) {
      for (const rSpec of missingInfluenceRunes) {
        const needsArtificer = freeNonLockedSockets === 0 && canAddSocketViaArtificer;
        const rSnake = rSpec.runeName.toLowerCase().replace(/[^a-z0-9]+/g, "_");
        const rCost =
          resolveOptionalPrice(input.prices, pricesUsed, prices, [rSnake, rSpec.runeName], rSpec.fallbackPriceEx) +
          (needsArtificer ? artificerOrbEx : 0);
        const socketPrefix = needsArtificer ? "Artificer's Orb -> " : "";
        const reqTarget = missing_targets.find((mt) => runeAnalysis.targetToInfluence[mt] === rSpec.influence);
        if (reqTarget && reqTarget !== missing_targets[0]) {
          alternatives.push({
            action: `${socketPrefix}Socket ${rSpec.runeName} (${rSpec.influence})`,
            hit_prob: 1,
            cost_exalted: rCost,
            risk: `Socket-bound (Limited to: 1, consumes 1 augment socket; required BEFORE Exalting/Chaosing for "${reqTarget}")`,
          });
        }
      }
    }
  }
  if (fluxSwapCandidate) {
    alternatives.push(fluxSwapCandidate);
  }
  const isDesecrateOnlyTarget =
    item.rarity === "rare" &&
    nextTargetMatchingTiers.length > 0 &&
    nextTargetMatchingTiers.every((t) => t.influence === "Desecrated");
  const openSlotTotal = open_prefixes + open_suffixes;
  const earlyDesecrateBurn = item.rarity === "rare" && openSlotTotal >= 3 && !isDesecrateOnlyTarget;
  const nonDesecratedJunkCountForScore = fracturableModCount - nonDesecratedKeepers;
  const effectiveScore = (a: ScoredAlternative): number => {
    if (a.hit_prob <= 0) return -1;
    // Omen of Light cleanup on junk desecrated mod is a 100% deterministic setup move
    if (a.action.startsWith("Omen of Light")) return 10;
    // Deterministic Aldur element-transform finisher converts an existing high-tier off-element mod in place
    if (/Socket\s+(?:Passion|Breath|Ire|Betrayal)\s+of\s+Aldur\b/i.test(a.action)) return 9;
    // Protective Fracturing Orb setup move does not directly roll missing targets; keep it ranked below active target moves
    if (a.action.startsWith("Fracturing Orb")) {
      return 1e-9 * (a.hit_prob / Math.max(1, a.cost_exalted));
    }
    if (ultraTightCampaignBudget) {
      const evCost = Math.max(0.1, a.cost_exalted + (a.brickProb ?? 0) * brickPenaltyEx);
      return a.hit_prob / evCost;
    }
    const isDesecrate = a.action.startsWith("Desecrate");
    const isPlainChaos = /^(?:(?:Greater|Perfect)\s+)?Chaos Orb\b/.test(a.action);
    const isGreaterExalt = a.action.startsWith("Omen of Greater Exaltation");
    // Using the single Desecrated slot early (3+ open slots) burns the 5th/6th-mod finisher unless cleared with Omen of Light.
    const cappedLightBurn = Math.min(omenOfLightEx * 0.25, effectiveRestartCap * 1.5);
    const missPenalty = isPlainChaos
      ? 0
      : isDesecrate
        ? earlyDesecrateBurn
          ? Math.max(slotPenaltyEx * 1.8, cappedLightBurn)
          : slotPenaltyEx * 0.85
        : isGreaterExalt
          ? slotPenaltyEx * (openSlotTotal === 2 && missing_targets.length >= 2 ? 1.4 : 1.15)
          : slotPenaltyEx;
    const brickCost = (a.brickProb ?? 0) * brickPenaltyEx;
    const effectiveCost = Math.max(1, a.cost_exalted + (1 - a.hit_prob) * missPenalty + brickCost);
    return a.hit_prob / effectiveCost;
  };

  if (item.rarity === "normal") {
    const transmuteEx = resolveOptionalPrice(
      input.prices,
      pricesUsed,
      prices,
      ["transmuteEx", "transmute", "transmutationEx", "transmutation"],
      0.2,
    );
    const greaterTransmuteEx = resolveOptionalPrice(
      input.prices,
      pricesUsed,
      prices,
      ["greaterTransmuteEx", "greater_transmute", "transmute_greater", "greaterTransmutationEx"],
      1.5,
    );
    const perfectTransmuteEx = resolveOptionalPrice(
      input.prices,
      pricesUsed,
      prices,
      ["perfectTransmuteEx", "perfect_transmute", "transmute_perfect", "perfectTransmutationEx"],
      6,
    );

    const transmute = computeCraftOdds({
      pool: pool,
      ilvl: item.ilvl,
      target: nextTarget,
      lever: "transmute",
      existingGroups,
      existingFamilies,
      openPrefixes: 1,
      openSuffixes: 1,
      skipWarnings: true,
    });
    alternatives.push({
      action: "Orb of Transmutation (upgrade Normal to Magic)",
      hit_prob: transmute.hitProbability,
      cost_exalted: transmuteEx,
      risk: "Zero (fresh normal base)",
    });

    const greaterTransmute = computeCraftOdds({
      pool: pool,
      ilvl: item.ilvl,
      target: nextTarget,
      lever: "transmute_greater",
      existingGroups,
      existingFamilies,
      openPrefixes: 1,
      openSuffixes: 1,
      skipWarnings: true,
    });
    if (greaterTransmute.hitProbability > transmute.hitProbability) {
      alternatives.push({
        action: "Greater Orb of Transmutation (upgrade Normal to Magic, lvl >= 44)",
        hit_prob: greaterTransmute.hitProbability,
        cost_exalted: greaterTransmuteEx,
        risk: "Zero (fresh normal base; enforces minimum mod level 44)",
      });
    }

    const perfectTransmute = computeCraftOdds({
      pool: pool,
      ilvl: item.ilvl,
      target: nextTarget,
      lever: "transmute_perfect",
      existingGroups,
      existingFamilies,
      openPrefixes: 1,
      openSuffixes: 1,
      skipWarnings: true,
    });
    if (perfectTransmute.hitProbability > Math.max(transmute.hitProbability, greaterTransmute.hitProbability)) {
      alternatives.push({
        action: "Perfect Orb of Transmutation (upgrade Normal to Magic, lvl >= 70)",
        hit_prob: perfectTransmute.hitProbability,
        cost_exalted: perfectTransmuteEx,
        risk: "Zero (fresh normal base; enforces minimum mod level 70)",
      });
    }

    const alchSingle = computeCraftOdds({
      pool: pool,
      ilvl: item.ilvl,
      target: nextTarget,
      lever: "alchemy",
      existingGroups,
      existingFamilies,
      openPrefixes: maxP,
      openSuffixes: maxS,
      skipWarnings: true,
    });
    const alch4Prob = 1 - Math.pow(1 - alchSingle.hitProbability, 4);
    alternatives.push({
      action: "Orb of Alchemy (upgrade Normal to 4-mod Rare)",
      hit_prob: alch4Prob,
      cost_exalted: prices.alchemyEx,
      risk: "Low (cheap 4-mod rare roll on normal base)",
    });

    const essMatch = findMatchingEssences({
      itemClass: itemClassForEssence,
      target: nextTarget,
      pool: pool,
      mechanisms: ["magic_to_rare"],
    });
    const legalExactEss = essMatch.exactMatches.filter((m) => {
      const sideOk =
        m.rule.side === "prefix" ? rareOpenP > 0 : m.rule.side === "suffix" ? rareOpenS > 0 : rareOpenP > 0 || rareOpenS > 0;
      if (!sideOk) return false;
      if (m.essence.family === "Infinite") {
        return resolveInfiniteEssenceHitProb(pool, nextTarget, m.essence.name).hitProb > 0;
      }
      return true;
    });
    if (legalExactEss.length > 0 && canAddCraftedMod) {
      const bestEss = legalExactEss[0]!;
      const essCost = hasPriceOverride ? prices.greaterEssenceEx : 5;
      const infRes =
        bestEss.essence.family === "Infinite"
          ? resolveInfiniteEssenceHitProb(pool, nextTarget, bestEss.essence.name)
          : { hitProb: 1, spawnableAttrs: [], requestedAttrs: [] };
      alternatives.push({
        action: `Orb of Transmutation -> ${bestEss.essence.name} (guarantees "${bestEss.rule.modText}" on ${bestEss.canonicalClass})`,
        hit_prob: infRes.hitProb,
        cost_exalted: essCost,
        risk:
          infRes.hitProb < 1
            ? `${(infRes.hitProb * 100).toFixed(1)}% hit for target attribute (${infRes.spawnableAttrs.join(" / ")} on ${bestEss.canonicalClass}; uses item's single Essence slot)`
            : "Zero (deterministic Magic-to-Rare upgrade; uses item's single Essence slot)",
      });
    } else if (essMatch.budgetDowngrades.length > 0) {
      const bd = essMatch.budgetDowngrades[0]!;
      strategic_notes.push(
        `Essence Budget Alternative: No Essence guarantees "${nextTarget}" on ${bd.canonicalClass}; ${bd.essence.name} guarantees a lower-tier roll ("${bd.rule.modText}").`,
      );
    } else {
      strategic_notes.push(
        `Essence Check: No PoE2 1.0.0 Magic-to-Rare Essence guarantees "${nextTarget}" on ${essMatch.canonicalClass || itemClassForEssence}.`,
      );
    }
  } else if (item.rarity === "magic") {
    if (open_prefixes > 0 || open_suffixes > 0) {
      const augmentEx = resolveOptionalPrice(
        input.prices,
        pricesUsed,
        prices,
        ["augmentEx", "augment", "augmentationEx", "augmentation"],
        0.5,
      );
      const greaterAugmentEx = resolveOptionalPrice(
        input.prices,
        pricesUsed,
        prices,
        ["greaterAugmentEx", "greater_augment", "augment_greater", "greaterAugmentationEx"],
        2,
      );
      const perfectAugmentEx = resolveOptionalPrice(
        input.prices,
        pricesUsed,
        prices,
        ["perfectAugmentEx", "perfect_augment", "augment_perfect", "perfectAugmentationEx"],
        8,
      );

      const aug = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "augment",
        existingGroups,
        existingFamilies,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
        skipWarnings: true,
      });
      alternatives.push({
        action: "Orb of Augmentation (fill open Magic slot)",
        hit_prob: aug.hitProbability,
        cost_exalted: augmentEx,
        risk: "Low (preserves existing Magic mod)",
      });

      const greaterAug = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "augment_greater",
        existingGroups,
        existingFamilies,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
        skipWarnings: true,
      });
      if (greaterAug.hitProbability > aug.hitProbability) {
        alternatives.push({
          action: "Greater Orb of Augmentation (fill open Magic slot, lvl >= 44)",
          hit_prob: greaterAug.hitProbability,
          cost_exalted: greaterAugmentEx,
          risk: "Low (cuts low-tier mod dilution with min mod level 44, preserves existing Magic mod)",
        });
      }

      const perfectAug = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "augment_perfect",
        existingGroups,
        existingFamilies,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
        skipWarnings: true,
      });
      if (perfectAug.hitProbability > Math.max(aug.hitProbability, greaterAug.hitProbability)) {
        alternatives.push({
          action: "Perfect Orb of Augmentation (fill open Magic slot, lvl >= 70)",
          hit_prob: perfectAug.hitProbability,
          cost_exalted: perfectAugmentEx,
          risk: "Low (highest tier-floor protection with min mod level 70, preserves existing Magic mod)",
        });
      }
    }

    const regalEx = resolveOptionalPrice(input.prices, pricesUsed, prices, ["regalEx", "regal"], 1.02);
    const greaterRegalEx = resolveOptionalPrice(input.prices, pricesUsed, prices, ["greaterRegalEx", "greater_regal", "regal_greater"], 2.32);
    const perfectRegalEx = resolveOptionalPrice(input.prices, pricesUsed, prices, ["perfectRegalEx", "perfect_regal", "regal_perfect"], 37.98);

    if (effectiveRestartCap >= 400 && item.ilvl >= 70) {
      const valueContext = hasExplicitBaseEx
        ? `caller-supplied base_ex: ${prices.baseEx} ex`
        : "no live Trade2 price supplied — check Trade2 before quoting a div value";
      strategic_notes.push(
        `High-Value Magic Base (${valueContext}): Do NOT blind-slam a plain Regal Orb — prefer a 100% deterministic Greater/Normal Essence for a target mod (e.g. Insulation/Grounding/Ruin/Opulence), or a Perfect Regal Orb (~${Math.round(perfectRegalEx)} ex, lvl >= 50) / Greater Regal Orb (~${greaterRegalEx} ex, lvl >= 35) to protect your chase mods. (Note: Coronation, Sinistral/Dextral Alchemy, and Greater Annulment omens are removed in PoE 2 1.0. Once Rare, use Omen of Sinistral Exaltation for a PREFIX or Omen of Dextral Exaltation for a SUFFIX, and validate any follow-up step with poe2_craft_validate.)`,
      );
    }

    const regalLevers: Array<{ lever: string; label: string; cost: number; suffixNote: string }> = [
      { lever: "regal", label: "Regal Orb", cost: regalEx, suffixNote: "upgrade Magic to Rare + 1 mod" },
      { lever: "regal_greater", label: "Greater Regal Orb", cost: greaterRegalEx, suffixNote: "lvl >= 35" },
      { lever: "regal_perfect", label: "Perfect Regal Orb", cost: perfectRegalEx, suffixNote: "lvl >= 50" },
    ];
    let prevUnomenedProb = -1;
    for (const rl of regalLevers) {
      const rOdds = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: rl.lever,
        existingGroups,
        existingFamilies,
        openPrefixes: rareOpenP,
        openSuffixes: rareOpenS,
        skipWarnings: true,
      });
      if (rl.lever === "regal" || rOdds.hitProbability > prevUnomenedProb) {
        alternatives.push({
          action: `${rl.label} (${rl.suffixNote})`,
          hit_prob: rOdds.hitProbability,
          cost_exalted: rl.cost,
          risk:
            effectiveRestartCap >= 400 && rl.lever === "regal"
              ? "Medium-High (low-tier junk roll consumes 1 of 4 open Rare slots on an expensive base; prefer a deterministic Essence or Greater/Perfect Regal Orb)"
              : "Low (preserves existing Magic mods)",
        });
        prevUnomenedProb = rOdds.hitProbability;
      }
    }

    // Check ALL missing_targets (not just nextTarget!) for 100% deterministic Magic-to-Rare Essences
    let essMatch = findMatchingEssences({
      itemClass: itemClassForEssence,
      target: nextTarget,
      pool: pool,
      mechanisms: ["magic_to_rare"],
    });
    let essTargetLabel = nextTarget;
    if (essMatch.exactMatches.length === 0 && missing_targets.length > 1) {
      for (const altTarget of missing_targets) {
        if (altTarget === nextTarget) continue;
        const candidateMatch = findMatchingEssences({
          itemClass: itemClassForEssence,
          target: altTarget,
          pool: pool,
          mechanisms: ["magic_to_rare"],
        });
        if (candidateMatch.exactMatches.length > 0) {
          essMatch = candidateMatch;
          essTargetLabel = altTarget;
          break;
        }
      }
    }
    const legalExactEss = essMatch.exactMatches.filter((m) => {
      const sideOk =
        m.rule.side === "prefix" ? rareOpenP > 0 : m.rule.side === "suffix" ? rareOpenS > 0 : rareOpenP > 0 || rareOpenS > 0;
      if (!sideOk) return false;
      if (m.essence.family === "Infinite") {
        return resolveInfiniteEssenceHitProb(pool, essTargetLabel, m.essence.name).hitProb > 0;
      }
      return true;
    });
    if (legalExactEss.length > 0 && !canAddCraftedMod) {
      const blockedEss = legalExactEss[0]!;
      strategic_notes.push(
        hasAstridCreativity
          ? `Crafted Mod Cap (${usedCrafted}/${maxCraftedMods} used): Cannot apply ${blockedEss.essence.name} for "${essTargetLabel}" — PoE2 1.0 limits items to 2 crafted modifiers even with Astrid's Creativity (Socket-bound).`
          : `Crafted Mod Cap (${usedCrafted}/${maxCraftedMods} used): Cannot apply ${blockedEss.essence.name} for "${essTargetLabel}" — PoE2 1.0 limits items to 1 crafted modifier unless Astrid's Creativity (Socket-bound, Limited to: 1) is socketed${item.sockets > 0 ? "" : " (requires an open Rune Socket)"}.`,
      );
    } else if (legalExactEss.length > 0) {
      const bestEss = legalExactEss[0]!;
      const essCost = hasPriceOverride ? prices.greaterEssenceEx : prices.greaterEssenceEx;
      const infRes =
        bestEss.essence.family === "Infinite"
          ? resolveInfiniteEssenceHitProb(pool, essTargetLabel, bestEss.essence.name)
          : { hitProb: 1, spawnableAttrs: [], requestedAttrs: [] };
      alternatives.push({
        action: `${bestEss.essence.name} (upgrade Magic to Rare with guaranteed "${bestEss.rule.modText}" for "${essTargetLabel}")`,
        hit_prob: infRes.hitProb,
        cost_exalted: essCost,
        risk:
          infRes.hitProb < 1
            ? `Low (${(infRes.hitProb * 100).toFixed(1)}% hit for target attribute across ${infRes.spawnableAttrs.join(" / ")}; preserves Magic mods, uses item's single crafted mod slot)`
            : "Zero miss risk (100% deterministic upgrade to Rare; preserves both Magic mods, uses item's single crafted mod slot)",
      });
    } else if (essMatch.budgetDowngrades.length > 0) {
      const bd = essMatch.budgetDowngrades.find((m) =>
        m.rule.side === "prefix" ? rareOpenP > 0 : m.rule.side === "suffix" ? rareOpenS > 0 : rareOpenP > 0 || rareOpenS > 0,
      );
      if (bd) {
        strategic_notes.push(
          `Essence Budget Alternative: No Essence guarantees "${nextTarget}" on ${bd.canonicalClass}; ${bd.essence.name} guarantees a lower-tier roll ("${bd.rule.modText}").`,
        );
      }
    } else if (essMatch.exactMatches.length > 0) {
      const blocked = essMatch.exactMatches[0]!;
      strategic_notes.push(
        `Essence Slot Block: ${blocked.essence.name} guarantees "${blocked.rule.modText}" (${blocked.rule.side}), but 0 Rare ${blocked.rule.side} slots remain on this base.`,
      );
    } else {
      strategic_notes.push(
        `Essence Check: No PoE2 1.0.0 Magic-to-Rare Essence guarantees "${nextTarget}" on ${essMatch.canonicalClass || itemClassForEssence}.`,
      );
    }
  } else {
    const targetMatchingTiers = pool.tiers.filter((t) => matchesTargetMod(t, nextTarget));
    const heuristicTargetSide =
      targetMatchingTiers.length === 0
        ? (inferEssenceSide(nextTarget, itemClassForEssence) ?? inferSideHeuristic(nextTarget, itemClassForEssence))
        : null;
    const targetHasPrefix = targetMatchingTiers.some((t) => t.side === "prefix") || heuristicTargetSide === "prefix";
    const targetHasSuffix = targetMatchingTiers.some((t) => t.side === "suffix") || heuristicTargetSide === "suffix";
    const targetSideFull =
      (targetHasPrefix && !targetHasSuffix && open_prefixes === 0) ||
      (targetHasSuffix && !targetHasPrefix && open_suffixes === 0);

    // Rare item: only offer Omen of Light + Orb of Annulment for a junk (non-keeper) Desecrated mod
    // when removing it actually opens a needed slot (or clears a blocked Desecrate-only slot).
    const helpfulJunkDesecrated = junkDesecrated.filter((d) => {
      if (open_prefixes === 0 && open_suffixes === 0) {
        return (!targetHasPrefix && !targetHasSuffix) || (d.side === "prefix" && targetHasPrefix) || (d.side === "suffix" && targetHasSuffix);
      }
      if (d.side === "prefix" && open_prefixes === 0 && (targetHasPrefix || !targetHasSuffix)) return true;
      if (d.side === "suffix" && open_suffixes === 0 && (targetHasSuffix || !targetHasPrefix)) return true;
      if (isDesecrateOnlyTarget) {
        return (
          (d.side === "prefix" && targetHasPrefix) ||
          (d.side === "suffix" && targetHasSuffix) ||
          (targetHasPrefix && open_prefixes > 0) ||
          (targetHasSuffix && open_suffixes > 0)
        );
      }
      return false;
    });
    if (helpfulJunkDesecrated.length > 0) {
      alternatives.push({
        action: `Omen of Light + Orb of Annulment (100% safely removes junk Desecrated "${helpfulJunkDesecrated[0]!.line}" to reopen slot)`,
        hit_prob: 1,
        cost_exalted: Math.round((omenOfLightEx + prices.annulEx) * 100) / 100,
        risk: "Zero (Omen of Light guarantees Annulment removes ONLY the Desecrated modifier)",
      });
    }

    if (targetSideFull) {
      const fullSide: AffixSide = targetHasPrefix && !targetHasSuffix ? "prefix" : "suffix";
      const openSide: AffixSide = fullSide === "prefix" ? "suffix" : "prefix";
      const openSideCount = openSide === "prefix" ? open_prefixes : open_suffixes;
      const usedFullCount = fullSide === "prefix" ? `${usedP}/${maxP}` : `${usedS}/${maxS}`;
      if (openSideCount > 0) {
        strategic_notes.push(
          `Slot Lock: 0 open ${fullSide} slots (${usedFullCount} used) — "${nextTarget}" is a ${fullSide}-only mod, so slamming an Exalted Orb into open ${openSide}es has 0% chance to hit. Reopen a ${fullSide} slot first or restart on a fresh base.`,
        );
      } else {
        strategic_notes.push(
          `Slot Lock: 0 open ${fullSide} slots (${usedFullCount} used) and all ${maxP}P/${maxS}S slots are full — "${nextTarget}" is a ${fullSide}-only mod. Replace a ${fullSide} directly (un-omened or ${fullSide === "suffix" ? "Omen of Dextral Crystallisation" : "Omen of Sinistral Crystallisation"} + Essence/Alloy, ${fullSide === "suffix" ? "Omen of Dextral Annulment" : "Omen of Sinistral Annulment"}, or ${fullSide === "suffix" ? "Omen of Dextral Necromancy" : "Omen of Sinistral Necromancy"}) or restart on a fresh base.`,
        );
      }
    }

    if (!targetSideFull && (open_prefixes > 0 || open_suffixes > 0)) {
      const plain = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "exalt",
        existingGroups,
        existingFamilies,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
        skipWarnings: true,
      });
      if (plain.hitProbability > 0) {
        alternatives.push({
          action: "Exalted Orb slam",
          hit_prob: plain.hitProbability,
          cost_exalted: prices.exaltEx,
          risk: hasValuableKeepers
            ? "Medium-High (cheap orb, but a miss fills a precious slot on a valuable base — forces Annul/Whittling to recover)"
            : "Low (fills 1 open slot, preserves existing mods)",
          slotSide: open_prefixes > 0 && open_suffixes > 0 ? "both" : open_prefixes > 0 ? "prefix" : "suffix",
        });
      }

      const greater = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "exalt_greater",
        existingGroups,
        existingFamilies,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
        skipWarnings: true,
      });
      if (greater.hitProbability > plain.hitProbability) {
        alternatives.push({
          action: "Greater Exalted Orb (lvl >= 35)",
          hit_prob: greater.hitProbability,
          cost_exalted: prices.greaterExaltEx,
          risk: "Low (cuts low-tier mod dilution, preserves existing mods)",
          slotSide: open_prefixes > 0 && open_suffixes > 0 ? "both" : open_prefixes > 0 ? "prefix" : "suffix",
        });
      }

      const perfect = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "exalt_perfect",
        existingGroups,
        existingFamilies,
        openPrefixes: open_prefixes,
        openSuffixes: open_suffixes,
        skipWarnings: true,
      });
      if (perfect.hitProbability > greater.hitProbability) {
        alternatives.push({
          action: "Perfect Exalted Orb (lvl >= 50)",
          hit_prob: perfect.hitProbability,
          cost_exalted: prices.perfectExaltEx,
          risk: "Low (highest tier-floor protection for precious open slot, preserves existing mods)",
          slotSide: open_prefixes > 0 && open_suffixes > 0 ? "both" : open_prefixes > 0 ? "prefix" : "suffix",
        });
      }

      // Omen of Greater Exaltation (double-slam) when Rare has >= 2 open affix slots
      if (open_prefixes + open_suffixes >= 2 && !isDesecrateOnlyTarget) {
        const greaterExaltVariants: Array<{
          lever: "exalt" | "exalt_greater" | "exalt_perfect";
          label: string;
          orbCost: number;
          singleProb: number;
          risk: string;
        }> = [
          {
            lever: "exalt",
            label: "Omen of Greater Exaltation + Exalted Orb",
            orbCost: prices.exaltEx,
            singleProb: plain.hitProbability,
            risk: "Medium (fills 2 open slots in one click; preserves existing mods)",
          },
          {
            lever: "exalt_greater",
            label: "Omen of Greater Exaltation + Greater Exalted Orb (lvl >= 35)",
            orbCost: prices.greaterExaltEx,
            singleProb: greater.hitProbability,
            risk: "Low-Medium (fills 2 open slots with lvl >= 35 floor at one orb cost; preserves existing mods)",
          },
          {
            lever: "exalt_perfect",
            label: "Omen of Greater Exaltation + Perfect Exalted Orb (lvl >= 50)",
            orbCost: prices.perfectExaltEx,
            singleProb: perfect.hitProbability,
            risk: "Low-Medium (fills 2 open slots with lvl >= 50 floor at one orb cost; preserves existing mods)",
          },
        ];
        for (const variant of greaterExaltVariants) {
          const doubleOdds = computeCraftOdds({
            pool: pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever: variant.lever,
            omen: "greater_exaltation",
            existingGroups,
            existingFamilies,
            openPrefixes: open_prefixes,
            openSuffixes: open_suffixes,
            skipWarnings: true,
          });
          if (doubleOdds.hitProbability > variant.singleProb) {
            alternatives.push({
              action: variant.label,
              hit_prob: doubleOdds.hitProbability,
              cost_exalted: Math.round((prices.greaterExaltOmenEx + variant.orbCost) * 100) / 100,
              risk: variant.risk,
              slotSide: open_prefixes > 0 && open_suffixes > 0 ? "both" : open_prefixes > 0 ? "prefix" : "suffix",
            });
          }
        }
      }

      let sinPlainProb = 0;
      let sinGreaterProb = 0;
      let sinPerfectProb = 0;
      if (open_prefixes > 0) {
        const sinPlain = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt",
          omen: "sinistral_exaltation",
          existingGroups,
          existingFamilies,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
          skipWarnings: true,
        });
        sinPlainProb = sinPlain.hitProbability;
        if (sinPlain.hitProbability > plain.hitProbability) {
          alternatives.push({
            action: "Omen of Sinistral Exaltation + Exalt",
            hit_prob: sinPlain.hitProbability,
            cost_exalted: prices.sinistralExaltEx + prices.exaltEx,
            risk: "Low (targets prefix only, preserves existing mods)",
            slotSide: "prefix",
          });
        }

        const sinGreater = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt_greater",
          omen: "sinistral_exaltation",
          existingGroups,
          existingFamilies,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
          skipWarnings: true,
        });
        sinGreaterProb = sinGreater.hitProbability;
        if (sinGreater.hitProbability > Math.max(greater.hitProbability, sinPlain.hitProbability)) {
          alternatives.push({
            action: "Omen of Sinistral Exaltation + Greater Exalted Orb (prefix-only, lvl >= 35)",
            hit_prob: sinGreater.hitProbability,
            cost_exalted: prices.sinistralExaltEx + prices.greaterExaltEx,
            risk: "Low (locks draw to prefix side + lvl >= 35 floor, preserves existing mods)",
            slotSide: "prefix",
          });
        }

        const sinPerfect = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt_perfect",
          omen: "sinistral_exaltation",
          existingGroups,
          existingFamilies,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
          skipWarnings: true,
        });
        sinPerfectProb = sinPerfect.hitProbability;
        if (sinPerfect.hitProbability > Math.max(perfect.hitProbability, sinGreater.hitProbability, sinPlain.hitProbability)) {
          alternatives.push({
            action: "Omen of Sinistral Exaltation + Perfect Exalted Orb (prefix-only, lvl >= 50)",
            hit_prob: sinPerfect.hitProbability,
            cost_exalted: prices.sinistralExaltEx + prices.perfectExaltEx,
            risk: "Low (locks draw to prefix side + lvl >= 50 floor, preserves existing mods)",
            slotSide: "prefix",
          });
        }
      }

      let dexPlainProb = 0;
      let dexGreaterProb = 0;
      let dexPerfectProb = 0;
      if (open_suffixes > 0) {
        const dexPlain = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt",
          omen: "dextral_exaltation",
          existingGroups,
          existingFamilies,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
          skipWarnings: true,
        });
        dexPlainProb = dexPlain.hitProbability;
        if (dexPlain.hitProbability > plain.hitProbability) {
          alternatives.push({
            action: "Omen of Dextral Exaltation + Exalt",
            hit_prob: dexPlain.hitProbability,
            cost_exalted: prices.dextralExaltEx + prices.exaltEx,
            risk: "Low (targets suffix only, preserves existing mods)",
            slotSide: "suffix",
          });
        }

        const dexGreater = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt_greater",
          omen: "dextral_exaltation",
          existingGroups,
          existingFamilies,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
          skipWarnings: true,
        });
        dexGreaterProb = dexGreater.hitProbability;
        if (dexGreater.hitProbability > Math.max(greater.hitProbability, dexPlain.hitProbability)) {
          alternatives.push({
            action: "Omen of Dextral Exaltation + Greater Exalted Orb (suffix-only, lvl >= 35)",
            hit_prob: dexGreater.hitProbability,
            cost_exalted: prices.dextralExaltEx + prices.greaterExaltEx,
            risk: "Low (locks draw to suffix side + lvl >= 35 floor, preserves existing mods)",
            slotSide: "suffix",
          });
        }

        const dexPerfect = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "exalt_perfect",
          omen: "dextral_exaltation",
          existingGroups,
          existingFamilies,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
          skipWarnings: true,
        });
        dexPerfectProb = dexPerfect.hitProbability;
        if (dexPerfect.hitProbability > Math.max(perfect.hitProbability, dexGreater.hitProbability, dexPlain.hitProbability)) {
          alternatives.push({
            action: "Omen of Dextral Exaltation + Perfect Exalted Orb (suffix-only, lvl >= 50)",
            hit_prob: dexPerfect.hitProbability,
            cost_exalted: prices.dextralExaltEx + prices.perfectExaltEx,
            risk: "Low (locks draw to suffix side + lvl >= 50 floor, preserves existing mods)",
            slotSide: "suffix",
          });
        }
      }

      // Jewelry Catalyst + Omen of Catalysing Exaltation evaluation across Exalt / Greater / Perfect
      if (isJewelry) {
        const bestSinProb = Math.max(sinPerfectProb, sinGreaterProb, sinPlainProb);
        const bestDexProb = Math.max(dexPerfectProb, dexGreaterProb, dexPlainProb);
        const targetSideOmen: "sinistral_exaltation" | "dextral_exaltation" | null =
          bestDexProb > bestSinProb && open_suffixes > 0 && open_prefixes > 0
            ? "dextral_exaltation"
            : bestSinProb > bestDexProb && open_prefixes > 0 && open_suffixes > 0
              ? "sinistral_exaltation"
              : null;
        const targetSideSlot: AffixSide | "both" =
          targetSideOmen === "dextral_exaltation"
            ? "suffix"
            : targetSideOmen === "sinistral_exaltation"
              ? "prefix"
              : open_prefixes > 0 && open_suffixes === 0
                ? "prefix"
                : open_suffixes > 0 && open_prefixes === 0
                  ? "suffix"
                  : "both";
        const sidePrefixText =
          targetSideOmen === "dextral_exaltation"
            ? "Omen of Dextral Exaltation + "
            : targetSideOmen === "sinistral_exaltation"
              ? "Omen of Sinistral Exaltation + "
              : "";
        const sideOmenCost =
          targetSideOmen === "dextral_exaltation"
            ? prices.dextralExaltEx
            : targetSideOmen === "sinistral_exaltation"
              ? prices.sinistralExaltEx
              : 0;

        const catalystExaltTiers = [
          {
            lever: "exalt" as const,
            label: "Exalted Orb",
            orbCost: prices.exaltEx,
            unboostedProb:
              targetSideOmen === "dextral_exaltation"
                ? dexPlainProb
                : targetSideOmen === "sinistral_exaltation"
                  ? sinPlainProb
                  : plain.hitProbability,
          },
          {
            lever: "exalt_greater" as const,
            label: "Greater Exalted Orb (lvl >= 35)",
            orbCost: prices.greaterExaltEx,
            unboostedProb:
              targetSideOmen === "dextral_exaltation"
                ? dexGreaterProb
                : targetSideOmen === "sinistral_exaltation"
                  ? sinGreaterProb
                  : greater.hitProbability,
          },
          {
            lever: "exalt_perfect" as const,
            label: "Perfect Exalted Orb (lvl >= 50)",
            orbCost: prices.perfectExaltEx,
            unboostedProb:
              targetSideOmen === "dextral_exaltation"
                ? dexPerfectProb
                : targetSideOmen === "sinistral_exaltation"
                  ? sinPerfectProb
                  : perfect.hitProbability,
          },
        ];

        const catalystCandidates: Array<{ alt: ScoredAlternative; tip: string }> = [];

        if (explicitCatalyst) {
          const omens = targetSideOmen ? [targetSideOmen, "catalysing_exaltation"] : ["catalysing_exaltation"];
          let bestExplicitProb = 0;
          let firstWarning: string | undefined;
          for (const tier of catalystExaltTiers) {
            const catOdds = computeCraftOdds({
              pool: pool,
              ilvl: item.ilvl,
              target: nextTarget,
              lever: tier.lever,
              omens,
              catalyst: explicitCatalyst.id,
              quality: effectiveCatalystQuality,
              existingGroups,
              existingFamilies,
              openPrefixes: open_prefixes,
              openSuffixes: open_suffixes,
            });
            if (!firstWarning && catOdds.warnings?.length) firstWarning = catOdds.warnings[0];
            if (catOdds.hitProbability > tier.unboostedProb * 1.02 && catOdds.hitProbability > bestExplicitProb + 1e-6) {
              bestExplicitProb = catOdds.hitProbability;
              const lift = tier.unboostedProb > 0 ? catOdds.hitProbability / tier.unboostedProb : 1;
              const catPriceInfo = resolveCatalystUnitPriceInfo(explicitCatalyst.id, input.prices, pricesUsed, prices);
              const catUnitPriceEx = catPriceInfo.unitPriceEx;
              const catPriceLabel = catPriceInfo.isSupplied ? "(live/supplied price)" : "(bundled baseline)";
              const catQualityCost = Math.round(effectiveCatalystQuality * catUnitPriceEx * 100) / 100;
              const totalCatCost = Math.round((prices.catalysingEx + sideOmenCost + tier.orbCost + catQualityCost) * 100) / 100;
              const alt: ScoredAlternative = {
                action: `Omen of Catalysing Exaltation (${explicitCatalyst.name}, ${effectiveCatalystQuality}%) + ${sidePrefixText}${tier.label}`,
                hit_prob: catOdds.hitProbability,
                cost_exalted: totalCatCost,
                risk: `Low (consumes ${effectiveCatalystQuality}% ${explicitCatalyst.name} [~${Math.round(catQualityCost)} ex at ${catUnitPriceEx} ex/ea ${catPriceLabel}] for ~${catOdds.catalystMultiplier?.toFixed(1) ?? "5.0"}x matching-tag weight [community estimate], preserves existing mods)`,
                slotSide: targetSideSlot,
              };
              alternatives.push(alt);
              catalystCandidates.push({
                alt,
                tip: `Jewelry Catalyst Tip: Using ${effectiveCatalystQuality}% ${explicitCatalyst.name} (${explicitCatalyst.modifierLabel}; ~${Math.round(catQualityCost)} ex consumed per slam at ${catUnitPriceEx} ex/ea ${catPriceLabel}) with Omen of Catalysing Exaltation + ${sidePrefixText}${tier.label} lifts "${nextTarget}" odds from ${(tier.unboostedProb * 100).toFixed(2)}% to ${(catOdds.hitProbability * 100).toFixed(2)}% (${lift.toFixed(1)}x lift, community-estimate weight multiplier).`,
              });
            }
          }
          if (catalystCandidates.length === 0 && firstWarning) {
            strategic_notes.push(`Catalyst Warning: ${firstWarning}`);
          }
        }

        if (catalystCandidates.length === 0) {
          const suggestedQuality = suggestedJewelryQuality;
          let bestAutoProb = 0;
          for (const tier of catalystExaltTiers) {
            const bestCat = findBestCatalystForTarget({
              pool: pool,
              ilvl: item.ilvl,
              target: nextTarget,
              lever: tier.lever,
              sideOmen: targetSideOmen,
              quality: suggestedQuality,
              existingGroups,
              existingFamilies,
              openPrefixes: open_prefixes,
              openSuffixes: open_suffixes,
              skipWarnings: true,
            });
            if (bestCat && bestCat.boostedProb > bestAutoProb + 1e-6) {
              bestAutoProb = bestCat.boostedProb;
              const multLabel = (1 + 0.2 * suggestedQuality).toFixed(1).replace(/\.0$/, "");
              const catPriceInfo = resolveCatalystUnitPriceInfo(bestCat.catalyst.id, input.prices, pricesUsed, prices);
              const catUnitPriceEx = catPriceInfo.unitPriceEx;
              const catPriceLabel = catPriceInfo.isSupplied ? "(live/supplied price)" : "(bundled baseline)";
              const catQualityCost = Math.round(suggestedQuality * catUnitPriceEx * 100) / 100;
              const totalCatCost = Math.round((prices.catalysingEx + sideOmenCost + tier.orbCost + catQualityCost) * 100) / 100;
              const alt: ScoredAlternative = {
                action: `Omen of Catalysing Exaltation (${bestCat.catalyst.name}, ${suggestedQuality}%) + ${sidePrefixText}${tier.label}`,
                hit_prob: bestCat.boostedProb,
                cost_exalted: totalCatCost,
                risk: `Low (apply ${suggestedQuality}% ${bestCat.catalyst.name} first [~${Math.round(catQualityCost)} ex at ${catUnitPriceEx} ex/ea ${catPriceLabel}]; consumes quality for ~${multLabel}x ${bestCat.catalyst.modifierLabel} weight [community estimate], preserves existing mods)`,
                slotSide: targetSideSlot,
              };
              alternatives.push(alt);
              catalystCandidates.push({
                alt,
                tip: `Jewelry Catalyst Tip: Apply ${suggestedQuality}% ${bestCat.catalyst.name} (${bestCat.catalyst.modifierLabel}; ~${Math.round(catQualityCost)} ex consumed per slam at ${catUnitPriceEx} ex/ea ${catPriceLabel}) and slam with Omen of Catalysing Exaltation + ${sidePrefixText}${tier.label} to lift "${nextTarget}" odds from ${(bestCat.baselineProb * 100).toFixed(2)}% to ${(bestCat.boostedProb * 100).toFixed(2)}% (${bestCat.lift.toFixed(1)}x lift, community-estimate ${multLabel}x tag multiplier).`,
              });
            }
          }
        }

        if (catalystCandidates.length > 0) {
          const budgetMatched =
            budgetLimit != null ? catalystCandidates.filter((c) => c.alt.cost_exalted <= budgetLimit) : [];
          const tipPool = budgetMatched.length > 0 ? budgetMatched : catalystCandidates;
          tipPool.sort((a, b) => effectiveScore(b.alt) - effectiveScore(a.alt));
          strategic_notes.push(tipPool[0]!.tip);
          addedSpecificCatalystTip = true;
        }

        if (!addedSpecificCatalystTip) {
          strategic_notes.push(
            "Jewelry Catalyst Tip: Apply matching Catalysts before slamming with Omen of Catalysing Exaltation + Exalt/Greater/Perfect Exalt to multiply odds for Life/Defence/Speed/Caster/Attack/Resistance tags.",
          );
        }
      }

      if (item.desecrated.length === 0) {
        const boneSpec = resolveAbyssalBoneSpec(itemClassForEssence);
        const preservedBoneEx =
          readOptionalPrice(input.prices, boneSpec.preservedKeys) ??
          readOptionalPrice(pricesUsed, boneSpec.preservedKeys) ??
          readOptionalPrice(prices, boneSpec.preservedKeys) ??
          readOptionalPrice(input.prices, ["preservedBoneEx", "preserved_bone", "desecrateEx", "desecrate"]) ??
          readOptionalPrice(pricesUsed, ["preservedBoneEx", "preserved_bone", "desecrateEx", "desecrate"]) ??
          boneSpec.preservedDefault;
        const ancientBoneEx =
          readOptionalPrice(input.prices, boneSpec.ancientKeys) ??
          readOptionalPrice(pricesUsed, boneSpec.ancientKeys) ??
          readOptionalPrice(prices, boneSpec.ancientKeys) ??
          readOptionalPrice(input.prices, ["ancientBoneEx", "ancient_bone"]) ??
          readOptionalPrice(pricesUsed, ["ancientBoneEx", "ancient_bone"]) ??
          boneSpec.ancientDefault;
        const lightUndoCost = Math.round(omenOfLightEx + prices.annulEx);

        const des = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "desecrate",
          existingGroups,
          existingFamilies,
          openPrefixes: open_prefixes,
          openSuffixes: open_suffixes,
          skipWarnings: true,
        });
        if (des.hitProbability > 0) {
          const desHasPrefix = des.matchedTiers.some((t) => t.side === "prefix");
          const desHasSuffix = des.matchedTiers.some((t) => t.side === "suffix");
          const desSlotSide: AffixSide | "both" =
            desHasPrefix && !desHasSuffix
              ? "prefix"
              : desHasSuffix && !desHasPrefix
                ? "suffix"
                : open_prefixes > 0 && open_suffixes > 0
                  ? "both"
                  : open_prefixes > 0
                    ? "prefix"
                    : "suffix";
          const skipHighLightNote =
            Number.isFinite(effectiveRestartCap) &&
            (lightUndoCost > effectiveRestartCap * 2 || (budgetLimit !== null && lightUndoCost > budgetLimit * 5));
          const desRiskNote = (est: boolean) =>
            skipHighLightNote
              ? est
                ? `Very Low (fills 1 open slot; uses item's single Desecrated slot — restart on fresh base ~${Math.round(effectiveRestartCap)} ex rather than high-cost Annul recovery; Desecrated weights are estimated)`
                : `Very Low (fills 1 open slot; uses item's single Desecrated slot — restart on fresh base ~${Math.round(effectiveRestartCap)} ex rather than high-cost Annul recovery)`
              : est
                ? `Very Low (fills 1 open slot; reversible with Omen of Light + Annul ~${lightUndoCost} ex; Desecrated weights are estimated)`
                : `Very Low (fills 1 open slot; reversible with Omen of Light + Annul ~${lightUndoCost} ex)`;

          alternatives.push({
            action: `Desecrate (${boneSpec.preservedName} + Well of Souls reveal)`,
            hit_prob: des.hitProbability,
            cost_exalted: preservedBoneEx,
            risk: desRiskNote(Boolean(des.desecratedWeightsEstimated)),
            slotSide: desSlotSide,
          });

          let bestSideOmen: "sinistral_necromancy" | "dextral_necromancy" | null = null;
          let bestSideCost = 0;
          let bestSideLabel = "";
          let bestSideSlot: AffixSide | "both" = desSlotSide;
          let bestPreservedOdds = des;

          if (open_prefixes > 0 && open_suffixes > 0) {
            const sinDes = computeCraftOdds({
              pool: pool,
              ilvl: item.ilvl,
              target: nextTarget,
              lever: "desecrate",
              omen: "sinistral_necromancy",
              existingGroups,
              existingFamilies,
              openPrefixes: open_prefixes,
              openSuffixes: open_suffixes,
              skipWarnings: true,
            });
            const dexDes = computeCraftOdds({
              pool: pool,
              ilvl: item.ilvl,
              target: nextTarget,
              lever: "desecrate",
              omen: "dextral_necromancy",
              existingGroups,
              existingFamilies,
              openPrefixes: open_prefixes,
              openSuffixes: open_suffixes,
              skipWarnings: true,
            });

            if (sinDes.hitProbability > des.hitProbability) {
              alternatives.push({
                action: `Desecrate (Omen of Sinistral Necromancy + ${boneSpec.preservedName} + Well of Souls reveal)`,
                hit_prob: sinDes.hitProbability,
                cost_exalted: Math.round((preservedBoneEx + sinistralNecromancyEx) * 100) / 100,
                risk: desRiskNote(Boolean(sinDes.desecratedWeightsEstimated)),
                slotSide: "prefix",
              });
            }
            if (dexDes.hitProbability > des.hitProbability) {
              alternatives.push({
                action: `Desecrate (Omen of Dextral Necromancy + ${boneSpec.preservedName} + Well of Souls reveal)`,
                hit_prob: dexDes.hitProbability,
                cost_exalted: Math.round((preservedBoneEx + dextralNecromancyEx) * 100) / 100,
                risk: desRiskNote(Boolean(dexDes.desecratedWeightsEstimated)),
                slotSide: "suffix",
              });
            }

            if (sinDes.hitProbability > des.hitProbability && sinDes.hitProbability >= dexDes.hitProbability) {
              bestSideOmen = "sinistral_necromancy";
              bestSideCost = sinistralNecromancyEx;
              bestSideLabel = "Omen of Sinistral Necromancy + ";
              bestSideSlot = "prefix";
              bestPreservedOdds = sinDes;
            } else if (dexDes.hitProbability > des.hitProbability) {
              bestSideOmen = "dextral_necromancy";
              bestSideCost = dextralNecromancyEx;
              bestSideLabel = "Omen of Dextral Necromancy + ";
              bestSideSlot = "suffix";
              bestPreservedOdds = dexDes;
            }
          }

          if (bestPreservedOdds.hitProbability > 0 && bestPreservedOdds.hitProbability < 1) {
            const echoDes = computeCraftOdds({
              pool: pool,
              ilvl: item.ilvl,
              target: nextTarget,
              lever: "desecrate",
              omens: bestSideOmen ? [bestSideOmen, "abyssal_echoes"] : ["abyssal_echoes"],
              existingGroups,
              existingFamilies,
              openPrefixes: open_prefixes,
              openSuffixes: open_suffixes,
              skipWarnings: true,
            });
            if (echoDes.hitProbability > bestPreservedOdds.hitProbability) {
              alternatives.push({
                action: `Desecrate (${bestSideLabel}${boneSpec.preservedName} + Omen of Abyssal Echoes + Well of Souls reveal)`,
                hit_prob: echoDes.hitProbability,
                cost_exalted: Math.round((preservedBoneEx + bestSideCost + abyssalEchoesEx) * 100) / 100,
                risk: desRiskNote(Boolean(echoDes.desecratedWeightsEstimated)),
                slotSide: bestSideSlot,
              });
            }
          }

          const ancDes = computeCraftOdds({
            pool: pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever: "ancient_bone",
            ...(bestSideOmen ? { omen: bestSideOmen } : {}),
            existingGroups,
            existingFamilies,
            openPrefixes: open_prefixes,
            openSuffixes: open_suffixes,
            skipWarnings: true,
          });
          if (ancDes.hitProbability > bestPreservedOdds.hitProbability) {
            alternatives.push({
              action: `Desecrate (${bestSideLabel}${boneSpec.ancientName} + Well of Souls reveal, lvl >= 40)`,
              hit_prob: ancDes.hitProbability,
              cost_exalted: Math.round((ancientBoneEx + bestSideCost) * 100) / 100,
              risk: desRiskNote(Boolean(ancDes.desecratedWeightsEstimated)),
              slotSide: bestSideSlot,
            });
          }

          const pushLichDesecrateOmens = (
            sideOmen: "sinistral_necromancy" | "dextral_necromancy" | null,
            sideCost: number,
            sideLabel: string,
            sideSlot: AffixSide | "both",
            baselineProb: number,
            openP: number,
            openS: number,
          ) => {
            if (!isAbyssalLineageOmenEligibleClass(itemClassForEssence) || (boneSpec.kind !== "jawbone" && boneSpec.kind !== "collarbone")) {
              return false;
            }
            let emittedAny = false;
            for (const lichSpec of ABYSSAL_LICH_OMENS) {
              const lichTiers = pool.tiers.filter(
                (t) => t.influence === "Desecrated" && resolveTierAbyssalLineage(t) === lichSpec.lineage,
              );
              const matchedLich = lichTiers.filter((t) => matchesTargetMod(t, nextTarget));
              if (matchedLich.length === 0) continue;
              const lichOmens = sideOmen ? [sideOmen, lichSpec.omenKey] : [lichSpec.omenKey];
              const lichOdds = computeCraftOdds({
                pool: pool,
                ilvl: item.ilvl,
                target: nextTarget,
                lever: "desecrate",
                omens: lichOmens,
                existingGroups,
                existingFamilies,
                openPrefixes: openP,
                openSuffixes: openS,
                skipWarnings: true,
              });
              if (lichOdds.hitProbability > baselineProb && lichOdds.hitProbability > 0) {
                const lichCost = resolveOptionalPrice(
                  input.prices,
                  pricesUsed,
                  prices,
                  lichSpec.priceKeys,
                  lichSpec.defaultCost,
                );
                alternatives.push({
                  action: `Desecrate (${lichSpec.omenName} + ${sideLabel}${boneSpec.preservedName} + Well of Souls reveal; guarantees ${lichSpec.lordName} mod)`,
                  hit_prob: lichOdds.hitProbability,
                  cost_exalted: Math.round((preservedBoneEx + lichCost + sideCost) * 100) / 100,
                  risk: `${desRiskNote(true)} — Weapon/Jewellery only; guarantees ${lichSpec.lordName} Desecrated sub-pool`,
                  slotSide: sideSlot,
                });
                emittedAny = true;
              }
            }
            return emittedAny;
          };

          const emittedBestSideLich = pushLichDesecrateOmens(
            bestSideOmen,
            bestSideCost,
            bestSideLabel,
            bestSideSlot,
            bestPreservedOdds.hitProbability,
            open_prefixes,
            open_suffixes,
          );
          const emittedUnsidedLich =
            bestSideOmen !== null
              ? pushLichDesecrateOmens(null, 0, "", desSlotSide, des.hitProbability, open_prefixes, open_suffixes)
              : false;
          const fallbackSideOmen =
            bestSideOmen === null && open_prefixes > 0 && open_suffixes > 0 && (desSlotSide === "prefix" || desSlotSide === "suffix")
              ? desSlotSide === "prefix"
                ? ("sinistral_necromancy" as const)
                : ("dextral_necromancy" as const)
              : null;
          const emittedExplicitSideLich = fallbackSideOmen
            ? pushLichDesecrateOmens(
                fallbackSideOmen,
                fallbackSideOmen === "sinistral_necromancy" ? sinistralNecromancyEx : dextralNecromancyEx,
                fallbackSideOmen === "sinistral_necromancy"
                  ? "Omen of Sinistral Necromancy + "
                  : "Omen of Dextral Necromancy + ",
                desSlotSide,
                des.hitProbability,
                open_prefixes,
                open_suffixes,
              )
            : false;
          const sawLichEstimated = emittedBestSideLich || emittedUnsidedLich || emittedExplicitSideLich;

          if (des.desecratedWeightsEstimated || sawLichEstimated) {
            if (!strategic_notes.some((n) => n.startsWith("Estimated Desecrated Odds:"))) {
              strategic_notes.push(
                "Estimated Desecrated Odds: Bundled PoE2 1.0.0 data carries placeholder w=1 weights for Desecrated-only modifiers, so Desecrate odds are estimated uniformly across eligible Desecrated-only modifiers on that side (3 Well of Souls unveil choices without replacement).",
              );
            }
          }
        }
      }
    } else {
      // Full 6-mod rare OR target's required affix side is already full (0 open prefixes/suffixes):
      // evaluate Omen of Whittling ONLY when whittling target is NOT a keeper (and on the full side when one side is open)!
      const whittleUnsafe = whittling_target?.is_keeper === true || hasUnknownNonFracturedIlvl;
      const requiredSide: AffixSide | null =
        targetSideFull && (open_prefixes > 0 || open_suffixes > 0)
          ? targetHasPrefix && !targetHasSuffix
            ? "prefix"
            : "suffix"
          : null;
      const whittle = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "chaos_greater",
        existingGroups,
        existingFamilies,
        ...(requiredSide ? { openPrefixes: requiredSide === "prefix" ? 1 : 0, openSuffixes: requiredSide === "suffix" ? 1 : 0 } : {}),
        skipWarnings: true,
      });

      const whittleHitsRequiredSide =
        !requiredSide ||
        !whittling_target ||
        (whittling_target.tied_candidates
          ? whittling_target.tied_candidates.every((c) => c.side === requiredSide)
          : whittling_target.side === requiredSide);
      if (!whittleUnsafe && whittleHitsRequiredSide && whittle.hitProbability > 0) {
        alternatives.push({
          action: whittling_target
            ? `Omen of Whittling + Greater Chaos Orb (safely rerolls "${whittling_target.line}" ilvl ${whittling_target.ilvl}, lvl >= 35)`
            : "Omen of Whittling + Greater Chaos Orb (rerolls lowest-ilvl mod, lvl >= 35)",
          hit_prob: whittle.hitProbability,
          cost_exalted: prices.whittlingEx + prices.greaterChaosEx,
          risk: "Low-Medium (preserves higher-ilvl keeper mods)",
        });
      }

      // Check side-targeted Annulment (Omen of Sinistral/Dextral Annulment) when one side has non-fractured junk
      if ((!requiredSide || requiredSide === "prefix") && junkP.length > 0 && nonFracturedP.length > 0) {
        const safeRate = junkP.length / nonFracturedP.length;
        const keeperRiskCount = nonFracturedP.length - junkP.length;
        alternatives.push({
          action: `Omen of Sinistral Annulment + Orb of Annulment (removes a prefix: ${junkP.length}-in-${nonFracturedP.length} / ${Math.round(safeRate * 100)}% safe)`,
          hit_prob: whittle.hitProbability * safeRate,
          cost_exalted: prices.sinistralAnnulEx + prices.annulEx,
          brickProb: 1 - safeRate,
          risk:
            safeRate >= 1
              ? "Zero collateral risk (all removable prefixes are non-keepers; protects suffixes & fractured mods)"
              : `Medium-High (${keeperRiskCount}-in-${nonFracturedP.length} / ${Math.round((1 - safeRate) * 100)}% risk of removing a keeper prefix; protects suffixes & fractured mods)`,
        });
        if (whittleUnsafe && keeperRiskCount > 0 && junkDesecrated.length === 0) {
          strategic_notes.push(
            `Collateral Risk (6-Mod Item): With no junk desecrated mod and no safe Whittling target, Omen of Sinistral Annulment + Orb of Annulment isolates prefixes (${junkP.length}-in-${nonFracturedP.length} safe; ${keeperRiskCount}-in-${nonFracturedP.length} / ${Math.round((1 - safeRate) * 100)}% risk to keeper prefix(es)) while protecting all suffixes and fractured mods.`,
          );
        }
      }
      if ((!requiredSide || requiredSide === "suffix") && junkS.length > 0 && nonFracturedS.length > 0) {
        const safeRate = junkS.length / nonFracturedS.length;
        const keeperRiskCount = nonFracturedS.length - junkS.length;
        alternatives.push({
          action: `Omen of Dextral Annulment + Orb of Annulment (removes a suffix: ${junkS.length}-in-${nonFracturedS.length} / ${Math.round(safeRate * 100)}% safe)`,
          hit_prob: whittle.hitProbability * safeRate,
          cost_exalted: prices.dextralAnnulEx + prices.annulEx,
          brickProb: 1 - safeRate,
          risk:
            safeRate >= 1
              ? "Zero collateral risk (all removable suffixes are non-keepers; protects prefixes & fractured mods)"
              : `Medium-High (${keeperRiskCount}-in-${nonFracturedS.length} / ${Math.round((1 - safeRate) * 100)}% risk of removing a keeper suffix; protects prefixes & fractured mods)`,
        });
        if (whittleUnsafe && keeperRiskCount > 0 && junkDesecrated.length === 0) {
          strategic_notes.push(
            `Collateral Risk (6-Mod Item): With no junk desecrated mod and no safe Whittling target, Omen of Dextral Annulment + Orb of Annulment isolates suffixes (${junkS.length}-in-${nonFracturedS.length} safe; ${keeperRiskCount}-in-${nonFracturedS.length} / ${Math.round((1 - safeRate) * 100)}% risk to keeper suffix(es)) while protecting all prefixes and fractured mods.`,
          );
        }
      }

      const targetSideJunk = requiredSide === "prefix" ? junkP.length : requiredSide === "suffix" ? junkS.length : junkP.length + junkS.length;
      const plainAnnulSafeRate = removableTotal > 0 ? targetSideJunk / removableTotal : 0.5;
      if (!requiredSide || targetSideJunk > 0) {
        alternatives.push({
          action: "Orb of Annulment to reopen a slot",
          hit_prob: whittle.hitProbability * plainAnnulSafeRate,
          cost_exalted: prices.annulEx,
          brickProb: 1 - plainAnnulSafeRate,
          risk: whittleUnsafe
            ? whittling_target?.is_keeper
              ? `High (Whittling is UNSAFE because it ${whittling_target.tied_candidates ? "can hit tied" : "hits"} keeper "${whittling_target.line}" ilvl ${whittling_target.ilvl}; blind Annul has ${Math.round((1 - plainAnnulSafeRate) * 100)}% chance to brick a keeper)`
              : `High (Whittling is UNSAFE because non-fractured mod(s) have unknown mod ilvl; blind Annul has ${Math.round((1 - plainAnnulSafeRate) * 100)}% chance to brick a keeper)`
            : "High (risks removing a keeper mod unless side-targeted or protected by Fracture)",
        });
      }

      // 6-mod Rare Desecrate save (when all 6 slots are full and item has 0 Desecrated mods)
      if (open_prefixes === 0 && open_suffixes === 0 && item.desecrated.length === 0 && removableTotal > 0) {
        const boneSpec = resolveAbyssalBoneSpec(itemClassForEssence);
        const preservedBoneEx =
          readOptionalPrice(input.prices, boneSpec.preservedKeys) ??
          readOptionalPrice(pricesUsed, boneSpec.preservedKeys) ??
          readOptionalPrice(prices, boneSpec.preservedKeys) ??
          readOptionalPrice(input.prices, ["preservedBoneEx", "preserved_bone", "desecrateEx", "desecrate"]) ??
          readOptionalPrice(pricesUsed, ["preservedBoneEx", "preserved_bone", "desecrateEx", "desecrate"]) ??
          boneSpec.preservedDefault;
        let sawEstimatedDesecrate = false;

        const saveDes = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: "desecrate",
          existingGroups,
          existingFamilies,
          openPrefixes: nonFracturedP.length > 0 ? 1 : 0,
          openSuffixes: nonFracturedS.length > 0 ? 1 : 0,
          skipWarnings: true,
        });
        if (saveDes.desecratedWeightsEstimated) sawEstimatedDesecrate = true;
        const randomSafeRate = (junkP.length + junkS.length) / removableTotal;
        if (saveDes.hitProbability > 0 && randomSafeRate > 0) {
          alternatives.push({
            action: `Desecrate (${boneSpec.preservedName} + Well of Souls reveal; 6-mod save replaces 1 random mod)`,
            hit_prob: saveDes.hitProbability * randomSafeRate,
            cost_exalted: preservedBoneEx,
            brickProb: 1 - randomSafeRate,
            risk:
              randomSafeRate >= 1
                ? "Zero collateral risk (all removable mods are non-keepers; replaces 1 random mod with Desecrated mod)"
                : `Medium-High (${Math.round((1 - randomSafeRate) * 100)}% risk of replacing a keeper mod; 6-mod save replaces 1 random non-fractured mod)`,
          });
        }

        if (nonFracturedP.length > 0 && junkP.length > 0) {
          const sinSafeRate = junkP.length / nonFracturedP.length;
          const sinSaveDes = computeCraftOdds({
            pool: pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever: "desecrate",
            omen: "sinistral_necromancy",
            existingGroups,
            existingFamilies,
            openPrefixes: 1,
            openSuffixes: 0,
            skipWarnings: true,
          });
          if (sinSaveDes.desecratedWeightsEstimated) sawEstimatedDesecrate = true;
          if (sinSaveDes.hitProbability > 0) {
            alternatives.push({
              action: `Desecrate (Omen of Sinistral Necromancy + ${boneSpec.preservedName} + Well of Souls reveal; replaces 1 prefix)`,
              hit_prob: sinSaveDes.hitProbability * sinSafeRate,
              cost_exalted: Math.round((preservedBoneEx + sinistralNecromancyEx) * 100) / 100,
              brickProb: 1 - sinSafeRate,
              risk:
                sinSafeRate >= 1
                  ? "Zero collateral risk (replaces junk prefix only, protects all suffixes & fractured mods)"
                  : `Medium (${Math.round((1 - sinSafeRate) * 100)}% risk to keeper prefix; protects suffixes & fractured mods)`,
            });
          }
        }

        if (nonFracturedS.length > 0 && junkS.length > 0) {
          const dexSafeRate = junkS.length / nonFracturedS.length;
          const dexSaveDes = computeCraftOdds({
            pool: pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever: "desecrate",
            omen: "dextral_necromancy",
            existingGroups,
            existingFamilies,
            openPrefixes: 0,
            openSuffixes: 1,
            skipWarnings: true,
          });
          if (dexSaveDes.desecratedWeightsEstimated) sawEstimatedDesecrate = true;
          if (dexSaveDes.hitProbability > 0) {
            alternatives.push({
              action: `Desecrate (Omen of Dextral Necromancy + ${boneSpec.preservedName} + Well of Souls reveal; replaces 1 suffix)`,
              hit_prob: dexSaveDes.hitProbability * dexSafeRate,
              cost_exalted: Math.round((preservedBoneEx + dextralNecromancyEx) * 100) / 100,
              brickProb: 1 - dexSafeRate,
              risk:
                dexSafeRate >= 1
                  ? "Zero collateral risk (replaces junk suffix only, protects all prefixes & fractured mods)"
                  : `Medium (${Math.round((1 - dexSafeRate) * 100)}% risk to keeper suffix; protects prefixes & fractured mods)`,
            });
          }
        }

        if (isAbyssalLineageOmenEligibleClass(itemClassForEssence) && (boneSpec.kind === "jawbone" || boneSpec.kind === "collarbone")) {
          for (const lichSpec of ABYSSAL_LICH_OMENS) {
            const lichTiers = pool.tiers.filter(
              (t) => t.influence === "Desecrated" && resolveTierAbyssalLineage(t) === lichSpec.lineage,
            );
            const matchedLich = lichTiers.filter((t) => matchesTargetMod(t, nextTarget));
            if (matchedLich.length === 0) continue;
            const lichCost = resolveOptionalPrice(
              input.prices,
              pricesUsed,
              prices,
              lichSpec.priceKeys,
              lichSpec.defaultCost,
            );
            const preferSideOmen: "sinistral_necromancy" | "dextral_necromancy" | null =
              nonFracturedP.length > 0 && junkP.length > 0 && targetHasPrefix && !targetHasSuffix
                ? "sinistral_necromancy"
                : nonFracturedS.length > 0 && junkS.length > 0 && targetHasSuffix && !targetHasPrefix
                  ? "dextral_necromancy"
                  : null;
            const sideSafeRate =
              preferSideOmen === "sinistral_necromancy"
                ? junkP.length / nonFracturedP.length
                : preferSideOmen === "dextral_necromancy"
                  ? junkS.length / nonFracturedS.length
                  : randomSafeRate;
            if (sideSafeRate <= 0) continue;
            const lichSaveOdds = computeCraftOdds({
              pool: pool,
              ilvl: item.ilvl,
              target: nextTarget,
              lever: "desecrate",
              omens: preferSideOmen ? [preferSideOmen, lichSpec.omenKey] : [lichSpec.omenKey],
              existingGroups,
              existingFamilies,
              openPrefixes: preferSideOmen === "dextral_necromancy" ? 0 : nonFracturedP.length > 0 ? 1 : 0,
              openSuffixes: preferSideOmen === "sinistral_necromancy" ? 0 : nonFracturedS.length > 0 ? 1 : 0,
              skipWarnings: true,
            });
            if (lichSaveOdds.hitProbability > 0) {
              sawEstimatedDesecrate = true;
              const sideCostEx =
                preferSideOmen === "sinistral_necromancy"
                  ? sinistralNecromancyEx
                  : preferSideOmen === "dextral_necromancy"
                    ? dextralNecromancyEx
                    : 0;
              const sideLabel =
                preferSideOmen === "sinistral_necromancy"
                  ? "Omen of Sinistral Necromancy + "
                  : preferSideOmen === "dextral_necromancy"
                    ? "Omen of Dextral Necromancy + "
                    : "";
              alternatives.push({
                action: `Desecrate (${lichSpec.omenName} + ${sideLabel}${boneSpec.preservedName} + Well of Souls reveal; guarantees ${lichSpec.lordName} mod)`,
                hit_prob: lichSaveOdds.hitProbability * sideSafeRate,
                cost_exalted: Math.round((preservedBoneEx + lichCost + sideCostEx) * 100) / 100,
                brickProb: 1 - sideSafeRate,
                risk:
                  sideSafeRate >= 1
                    ? `Zero collateral risk (Weapon/Jewellery only; guarantees ${lichSpec.lordName} Desecrated sub-pool; Desecrated weights are estimated)`
                    : `Medium (${Math.round((1 - sideSafeRate) * 100)}% risk of replacing a keeper mod; guarantees ${lichSpec.lordName} Desecrated sub-pool; Desecrated weights are estimated)`,
              });
            }
          }
        }

        if (sawEstimatedDesecrate && !strategic_notes.some((n) => n.startsWith("Estimated Desecrated Odds:"))) {
          strategic_notes.push(
            "Estimated Desecrated Odds: Bundled PoE2 1.0.0 data carries placeholder w=1 weights for Desecrated-only modifiers, so Desecrate odds are estimated uniformly across eligible Desecrated-only modifiers on that side (3 Well of Souls unveil choices without replacement).",
          );
        }
      }

      if (!input.ssf || alternatives.length === 0) {
        alternatives.push({
          action: input.ssf ? "Restart on fresh base" : "Sell as near-miss / restart on fresh base",
          hit_prob: 0,
          cost_exalted: 0,
          risk: "Zero collateral risk",
        });
      }
    }

    // Plain (no-omen) Chaos Orb / Greater Chaos Orb / Perfect Chaos Orb when all removable mods are junk (0 non-fractured keepers)
    const nonFracturedKeepers = removableTotal - (junkP.length + junkS.length);
    if (removableTotal > 0 && nonFracturedKeepers === 0) {
      const removableSlotEntries: Array<{ slotKey: string; side: AffixSide }> = [];
      const seenRemSlotKeys = new Set<string>();
      analyzed.forEach((a, idx) => {
        if (a.isFractured) return;
        const slotKey = a.groupId != null ? `g:${a.groupId}` : `i:${idx}`;
        if (seenRemSlotKeys.has(slotKey)) return;
        seenRemSlotKeys.add(slotKey);
        removableSlotEntries.push({ slotKey, side: a.side });
      });
      const computePlainChaosHitProb = (lever: "chaos" | "chaos_greater" | "chaos_perfect"): number => {
        if (removableSlotEntries.length === 0) return 0;
        let totalProb = 0;
        for (const rem of removableSlotEntries) {
          const remOpenP = rem.side === "prefix" ? open_prefixes + 1 : open_prefixes;
          const remOpenS = rem.side === "suffix" ? open_suffixes + 1 : open_suffixes;
          const remExistingGroups: string[] = [];
          const remExistingFams = new Set<string>();
          analyzed.forEach((a, idx) => {
            const slotKey = a.groupId != null ? `g:${a.groupId}` : `i:${idx}`;
            if (slotKey === rem.slotKey) return;
            if (a.tier) {
              remExistingGroups.push(a.tier.group);
              for (const fam of a.tier.families ?? []) {
                if (EXCLUSIVE_MOD_FAMILIES.has(fam.toLowerCase())) {
                  remExistingFams.add(fam.toLowerCase());
                }
              }
            } else if (/level of all .*spell skills/i.test(a.line)) {
              remExistingFams.add("increasesocketedgemlevel");
            }
          });
          const draw = computeCraftOdds({
            pool: pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever,
            existingGroups: remExistingGroups,
            existingFamilies: [...remExistingFams],
            openPrefixes: remOpenP,
            openSuffixes: remOpenS,
            skipWarnings: true,
          });
          totalProb += draw.hitProbability / removableSlotEntries.length;
        }
        return totalProb;
      };

      const isSingleModJunk = removableTotal === 1;
      const chaosRisk = item.fractured
        ? isSingleModJunk
          ? "Zero collateral risk (1 non-fractured junk mod — deterministically rerolls junk while protecting fractured mod(s))"
          : "Zero collateral risk (all non-fractured mods are junk — protects fractured mod(s))"
        : isSingleModJunk
          ? "Zero collateral risk (1-mod Rare junk — deterministically replaces the 1 junk mod each click without filling slots)"
          : "Zero collateral risk (0 keepers — replaces 1 random junk mod each click)";

      const plainChaosProb = computePlainChaosHitProb("chaos");
      if (plainChaosProb > 0) {
        alternatives.push({
          action: "Chaos Orb",
          hit_prob: plainChaosProb,
          cost_exalted: prices.chaosEx,
          risk: chaosRisk,
        });
      }

      const greaterChaosProb = computePlainChaosHitProb("chaos_greater");
      if (greaterChaosProb > plainChaosProb) {
        alternatives.push({
          action: "Greater Chaos Orb (lvl >= 35)",
          hit_prob: greaterChaosProb,
          cost_exalted: prices.greaterChaosEx,
          risk: chaosRisk,
        });
      }

      const perfectChaosProb = computePlainChaosHitProb("chaos_perfect");
      if (perfectChaosProb > greaterChaosProb) {
        alternatives.push({
          action: "Perfect Chaos Orb (lvl >= 50)",
          hit_prob: perfectChaosProb,
          cost_exalted: prices.perfectChaosEx,
          risk: chaosRisk,
        });
      }
    }

    // Conquerors 1.0 Varric's Reforging Bench: Forgemarks (1 reforge per item, replacements become Fractured) & Bloodvials (suffix-only, minModLevel 65)
    const nonDesJunkP = analyzed.filter((a) => a.side === "prefix" && !a.isKeeper && !a.isFractured && !a.isDesecrated).length;
    const nonDesJunkS = analyzed.filter((a) => a.side === "suffix" && !a.isKeeper && !a.isFractured && !a.isDesecrated).length;
    const nonDesecratedJunkCount = nonDesJunkP + nonDesJunkS;
    if (!item.fractured && (junkP.length > 0 || junkS.length > 0)) {
      const legalForgemarks = findMatchingForgemarks(itemClassForEssence, item.ilvl).filter(
        (fm) => fm.reforgesRare && fm.fracturesReplacedMods,
      );
      const bestFm = legalForgemarks[0];
      if (bestFm && nonDesecratedJunkCount > 0) {
        const fmOdds = computeCraftOdds({
          pool: pool,
          ilvl: item.ilvl,
          target: nextTarget,
          lever: bestFm.name,
          existingGroups,
          existingFamilies,
          openPrefixes: nonDesJunkP > 0 ? nonDesJunkP : 0,
          openSuffixes: nonDesJunkS > 0 ? nonDesJunkS : 0,
          skipWarnings: true,
        });
        const fmMultiProb = 1 - Math.pow(1 - fmOdds.hitProbability, nonDesecratedJunkCount);
        const fmUnitCost = hasForgemarkPriceOverride
          ? prices.forgemarkEx
          : bestFm.tier === "perfect"
            ? prices.forgemarkEx
            : bestFm.tier === "greater"
              ? 110
              : 40;
        const fmCost = Math.round(fmUnitCost * nonDesecratedJunkCount * 100) / 100;
        const fmPriceNote = hasForgemarkPriceOverride
          ? ""
          : `; Forgemark cost (~${fmUnitCost} ex/ea) uses provisional market pricing`;
        if (fmMultiProb > 0) {
          alternatives.push({
            action: `${bestFm.name} at Varric's Reforging Bench (1 reforge per item; marks & replaces ${nonDesecratedJunkCount} non-Desecrated junk mod(s) with Fractured mod(s), minModLevel ${bestFm.minModLevel})`,
            hit_prob: fmMultiProb,
            cost_exalted: fmCost,
            risk:
              item.desecrated.length > 0
                ? `Low (uses item's single Reforging Bench slot; locks replacement mods as Fractured — Desecrated mods cannot be fractured${fmPriceNote})`
                : `Low (uses item's single Reforging Bench slot; locks replacement mods as Fractured while keeping selected mods${fmPriceNote})`,
          });
        }
      }

      if (item.ilvl >= 65 && (junkS.length > 0 || targetHasSuffix)) {
        const legalBloodvials = findMatchingBloodvials(itemClassForEssence, item.ilvl);
        const bestBv = legalBloodvials[0];
        if (bestBv && junkS.length > 0) {
          const bvOdds = computeCraftOdds({
            pool: pool,
            ilvl: item.ilvl,
            target: nextTarget,
            lever: bestBv.name,
            existingGroups,
            existingFamilies,
            openPrefixes: 0,
            openSuffixes: Math.max(1, junkS.length),
            skipWarnings: true,
          });
          const bvPriceNote = hasBloodvialPriceOverride
            ? ""
            : `; Bloodvial cost (~${prices.bloodvialEx} ex) uses provisional market pricing`;
          if (bvOdds.hitProbability > 0) {
            alternatives.push({
              action: `${bestBv.name} (exclusive bloodforged suffix pool, minModLevel 65, max 1 per item; replaces junk suffix)`,
              hit_prob: bvOdds.hitProbability,
              cost_exalted: prices.bloodvialEx,
              risk: `Low (targets exclusive bloodforged suffix pool at minModLevel 65, max 1 Bloodvial per item${bvPriceNote})`,
              slotSide: "suffix",
            });
          } else if (
            BLOODFORGED_KNOWN_MODS.some((m) => m.toLowerCase().includes(nextTarget.toLowerCase())) ||
            /bloodforged|spellslinger|purity of ice|charm slot/i.test(nextTarget)
          ) {
            strategic_notes.push(
              `Bloodvial Exclusive Pool: ${bestBv.name} (${hasBloodvialPriceOverride ? `${prices.bloodvialEx} ex` : `~${prices.bloodvialEx} ex, provisional market pricing`}) draws from the exclusive bloodforged suffix pool (${BLOODFORGED_POOL_NOTE}).`,
            );
          }
        }
      }
    }

    // Omen of Putrefaction (full/bricked unwanted Rare -> replaces all existing modifiers with 6 unrevealed Desecrated modifiers & Corrupts)
    if (!item.fractured && totalKeepers === 0 && (uniqueSlots.length >= 5 || (open_prefixes === 0 && open_suffixes === 0))) {
      const boneSpec = resolveAbyssalBoneSpec(itemClassForEssence);
      const preservedBoneEx =
        readOptionalPrice(input.prices, boneSpec.preservedKeys) ??
        readOptionalPrice(pricesUsed, boneSpec.preservedKeys) ??
        readOptionalPrice(prices, boneSpec.preservedKeys) ??
        readOptionalPrice(input.prices, ["preservedBoneEx", "preserved_bone", "desecrateEx", "desecrate"]) ??
        readOptionalPrice(pricesUsed, ["preservedBoneEx", "preserved_bone", "desecrateEx", "desecrate"]) ??
        boneSpec.preservedDefault;
      const putrefactionEx = resolveOptionalPrice(
        input.prices,
        pricesUsed,
        prices,
        ["putrefactionEx", "omenOfPutrefactionEx", "omen_of_putrefaction", "putrefaction"],
        250,
      );
      const putreDes = computeCraftOdds({
        pool: pool,
        ilvl: item.ilvl,
        target: nextTarget,
        lever: "desecrate",
        existingGroups: [],
        existingFamilies: [],
        openPrefixes: maxP,
        openSuffixes: maxS,
        skipWarnings: true,
      });
      const isWeaponOrBelt =
        (boneSpec.kind === "jawbone" && !/quiver/i.test(itemClassForEssence)) || /\bbelts?\b/i.test(itemClassForEssence);
      strategic_notes.push(
        `Omen of Putrefaction option: Pair Omen of Putrefaction + ${boneSpec.preservedName} to replace all existing modifiers with 6 unrevealed Desecrated modifiers (18 reveal choices at the Well of Souls) and Corrupt the item. CRITICAL: Add Quality and Sockets BEFORE applying Omen of Putrefaction.${isWeaponOrBelt ? " Note: Best on Boots, Rings, Body Armours, Gloves, and Quivers (generally avoid on Weapons or Belts)." : ""}`,
      );
      if (putreDes.hitProbability > 0) {
        const desHasPrefix = putreDes.matchedTiers.some((t) => t.side === "prefix");
        const desHasSuffix = putreDes.matchedTiers.some((t) => t.side === "suffix");
        const slotCount =
          desHasPrefix && !desHasSuffix ? maxP : desHasSuffix && !desHasPrefix ? maxS : maxP + maxS;
        const putreHitProb = Math.min(1, 1 - Math.pow(1 - putreDes.hitProbability, Math.max(1, slotCount)));
        alternatives.push({
          action: `Desecrate (Omen of Putrefaction + ${boneSpec.preservedName}; replaces all mods with 6 unrevealed Desecrated mods & Corrupts)`,
          hit_prob: putreHitProb,
          cost_exalted: Math.round((putrefactionEx + preservedBoneEx) * 100) / 100,
          risk: `High-Irreversible (CRITICAL: add Quality & Sockets BEFORE using Omen of Putrefaction — replaces all modifiers and Corrupts the item; Desecrated weights are community estimates${isWeaponOrBelt ? "; avoid on Weapons/Belts" : ""})`,
        });
        if (!strategic_notes.some((n) => n.startsWith("Estimated Desecrated Odds:"))) {
          strategic_notes.push(
            "Estimated Desecrated Odds: Bundled PoE2 1.0.0 data carries placeholder w=1 weights for Desecrated-only modifiers, so Desecrate odds are estimated uniformly across eligible Desecrated-only modifiers on that side (3 Well of Souls unveil choices without replacement).",
          );
        }
      }
    }

    // Active Fracturing Orb candidate: unfractured Rare with >= 1 non-Desecrated keeper and >= 4 fracturable (non-Desecrated) mods
    if (!item.fractured && nonDesecratedKeepers >= 1 && fracturableModCount >= 4) {
      const fracturingOrbEx = resolveOptionalPrice(
        input.prices,
        pricesUsed,
        prices,
        ["fracturingOrbEx", "fractureOrbEx", "fracturing_orb", "fracture_orb", "fracturingEx", "fractureEx", "fracture"],
        DEFAULT_EXTENDED_CRAFT_PRICES.fractureOrbEx,
      );
      const fracProb = nonDesecratedKeepers / fracturableModCount;
      const missPct = Math.round((1 - fracProb) * 100);
      alternatives.push({
        action: `Fracturing Orb (locks 1 random non-Desecrated mod: ${nonDesecratedKeepers}-in-${fracturableModCount} / ${Math.round(fracProb * 100)}% keeper lock)`,
        hit_prob: fracProb,
        cost_exalted: fracturingOrbEx,
        brickProb: 1 - fracProb,
        risk:
          missPct > 0
            ? `High-Irreversible (locks 1 random non-Desecrated modifier permanently — ${missPct}% chance to lock a non-keeper mod and cannot be undone on miss)`
            : "Irreversible (permanently locks 1 of your kept non-Desecrated modifiers; cannot apply another Fracturing Orb afterward)",
        recommendedText: `Fracturing Orb (locks 1 random non-Desecrated mod: ${nonDesecratedKeepers}-in-${fracturableModCount} / ${Math.round(fracProb * 100)}% keeper lock) before rolling "${nextTarget}".`,
      });
    }

    // Verified Rare-replace (Perfect / Corrupted) Essences + Crystallisation Omens
    const essRareMatch = findMatchingEssences({
      itemClass: itemClassForEssence,
      target: nextTarget,
      pool: pool,
      mechanisms: ["rare_replace", "rare_replace_fractured"],
    });
    if (essRareMatch.exactMatches.length > 0 && removableTotal > 0) {
      const bestRareEss = essRareMatch.exactMatches[0]!;
      if (!canAddCraftedMod) {
        strategic_notes.push(
          hasAstridCreativity
            ? `Crafted Mod Cap (${usedCrafted}/${maxCraftedMods} used): Cannot apply ${bestRareEss.essence.name} for "${nextTarget}" — PoE2 1.0 limits items to 2 crafted modifiers even with Astrid's Creativity (Socket-bound).`
            : `Crafted Mod Cap (${usedCrafted}/${maxCraftedMods} used): Cannot apply ${bestRareEss.essence.name} for "${nextTarget}" — PoE2 1.0 limits items to 1 crafted modifier unless Astrid's Creativity (Socket-bound, Limited to: 1) is socketed${item.sockets > 0 ? "" : " (requires an open Rune Socket)"}.`,
        );
      } else {
        const essSide = bestRareEss.rule.side;
        const canPlace =
          essSide === "prefix"
            ? open_prefixes > 0 || nonFracturedP.length > 0
            : essSide === "suffix"
              ? open_suffixes > 0 || nonFracturedS.length > 0
              : open_prefixes + open_suffixes > 0 || removableTotal > 0;
        if (canPlace) {
          const fullBothSides = open_prefixes === 0 && open_suffixes === 0;
          const unomenedCanRun =
            (essSide === "prefix" && (open_prefixes > 0 || nonFracturedS.length === 0 || (fullBothSides && nonFracturedP.length > 0))) ||
            (essSide === "suffix" && (open_suffixes > 0 || nonFracturedP.length === 0 || (fullBothSides && nonFracturedS.length > 0))) ||
            essSide === "both";
          if (unomenedCanRun) {
            let safeRate = (junkP.length + junkS.length) / removableTotal;
            let riskText =
              safeRate >= 1
                ? "Zero collateral risk (all removable mods are non-keepers; uses item's single Essence slot)"
                : `${Math.round((1 - safeRate) * 100)}% risk of removing a keeper mod (uses item's single Essence slot)`;
            let removedLabel = "1 random mod";
            if (fullBothSides && essSide === "prefix" && nonFracturedP.length > 0) {
              safeRate = junkP.length / nonFracturedP.length;
              removedLabel = "1 prefix";
              riskText =
                safeRate >= 1
                  ? "Zero collateral risk (full 6-mod item forces prefix-only removal — 0% collateral risk to suffixes & fractured mods; uses item's single Essence slot)"
                  : `${Math.round((1 - safeRate) * 100)}% risk to keeper prefix (full 6-mod item forces prefix-only removal — 0% collateral risk to suffixes; uses item's single Essence slot)`;
            } else if (fullBothSides && essSide === "suffix" && nonFracturedS.length > 0) {
              safeRate = junkS.length / nonFracturedS.length;
              removedLabel = "1 suffix";
              riskText =
                safeRate >= 1
                  ? "Zero collateral risk (full 6-mod item forces suffix-only removal — 0% collateral risk to prefixes & fractured mods; uses item's single Essence slot)"
                  : `${Math.round((1 - safeRate) * 100)}% risk to keeper suffix (full 6-mod item forces suffix-only removal — 0% collateral risk to prefixes; uses item's single Essence slot)`;
            }
            if (safeRate > 0 || !fullBothSides) {
              alternatives.push({
                action: `${bestRareEss.essence.name} (removes ${removedLabel}, guarantees "${bestRareEss.rule.modText}")`,
                hit_prob: safeRate,
                cost_exalted: prices.perfectEssenceEx,
                brickProb: 1 - safeRate,
                risk: riskText,
              });
            }
          }
          if (nonFracturedP.length > 0 && (essSide !== "suffix" || open_suffixes > 0)) {
            const sinSafeRate = junkP.length / nonFracturedP.length;
            if (sinSafeRate > 0) {
              alternatives.push({
                action: `Omen of Sinistral Crystallisation + ${bestRareEss.essence.name} (removes prefix only, guarantees "${bestRareEss.rule.modText}")`,
                hit_prob: sinSafeRate,
                cost_exalted: prices.perfectEssenceEx + prices.sinistralCrystallisationEx,
                brickProb: 1 - sinSafeRate,
                risk:
                  sinSafeRate >= 1
                    ? "Zero collateral risk (removes junk prefix, protects all suffixes & fractured mods; uses item's single Essence slot)"
                    : `${Math.round((1 - sinSafeRate) * 100)}% risk to keeper prefix (protects suffixes & fractured mods; uses item's single Essence slot)`,
              });
            }
          }
          if (nonFracturedS.length > 0 && (essSide !== "prefix" || open_prefixes > 0)) {
            const dexSafeRate = junkS.length / nonFracturedS.length;
            if (dexSafeRate > 0) {
              alternatives.push({
                action: `Omen of Dextral Crystallisation + ${bestRareEss.essence.name} (removes suffix only, guarantees "${bestRareEss.rule.modText}")`,
                hit_prob: dexSafeRate,
                cost_exalted: prices.perfectEssenceEx + prices.dextralCrystallisationEx,
                brickProb: 1 - dexSafeRate,
                risk:
                  dexSafeRate >= 1
                    ? "Zero collateral risk (removes junk suffix, protects all prefixes & fractured mods; uses item's single Essence slot)"
                    : `${Math.round((1 - dexSafeRate) * 100)}% risk to keeper suffix (protects prefixes & fractured mods; uses item's single Essence slot)`,
              });
            }
          }
        }
      }
    }

    // All 13 Verisium Remnant Alloys from ALLOY_CATALOG_1_0 (rare_replace, crafted mod, supports Crystallisation)
    for (const alloyMatch of matchedAlloys) {
      if (!canAddCraftedMod || removableTotal <= 0) break;
      const { alloy, side: alloySide, modText, target: alloyTarget, provisional } = alloyMatch;
      if (alloySide === "prefix" && open_prefixes === 0 && nonFracturedP.length === 0) continue;
      if (alloySide === "suffix" && open_suffixes === 0 && nonFracturedS.length === 0) continue;

      const alloyEx = resolveAlloyPriceEx(alloy, input.prices, pricesUsed, prices, prices.alloyEx);
      const hasAlloyPriceOverride =
        readOptionalPrice(input.prices, [
          `${alloy.slug.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase())}Ex`,
          alloy.slug.replace(/-/g, "_"),
          `${alloy.id.replace(/-/g, "")}Ex`,
          "alloyEx",
          "alloy",
        ]) !== undefined;
      const alloyPriceNote = hasAlloyPriceOverride ? "" : "; provisional market pricing";
      const provTag = `${provisional ? "; provisional 1.0.0 item-class outcome" : ""}${alloyPriceNote}`;
      const fullBothSides = open_prefixes === 0 && open_suffixes === 0;
      const unomenedCanRun =
        alloySide === "both" ||
        (alloySide === "prefix" && (open_prefixes > 0 || nonFracturedS.length === 0 || (fullBothSides && nonFracturedP.length > 0))) ||
        (alloySide === "suffix" && (open_suffixes > 0 || nonFracturedP.length === 0 || (fullBothSides && nonFracturedS.length > 0)));

      if (unomenedCanRun) {
        let safeRate = (junkP.length + junkS.length) / removableTotal;
        let removedLabel = "1 random mod";
        let riskText =
          safeRate >= 1
            ? `Zero collateral risk (all removable mods are non-keepers; uses 1 crafted modifier slot${provTag})`
            : `${Math.round((1 - safeRate) * 100)}% risk of removing a keeper mod (uses 1 crafted modifier slot${provTag})`;
        if (fullBothSides && alloySide === "prefix" && nonFracturedP.length > 0) {
          safeRate = junkP.length / nonFracturedP.length;
          removedLabel = "1 prefix";
          riskText =
            safeRate >= 1
              ? `Zero collateral risk (full 6-mod item forces prefix-only removal — 0% collateral risk to suffixes & fractured mods; uses 1 crafted modifier slot${provTag})`
              : `${Math.round((1 - safeRate) * 100)}% risk to keeper prefix (full 6-mod item forces prefix-only removal — 0% collateral risk to suffixes; uses 1 crafted modifier slot${provTag})`;
        } else if (fullBothSides && alloySide === "suffix" && nonFracturedS.length > 0) {
          safeRate = junkS.length / nonFracturedS.length;
          removedLabel = "1 suffix";
          riskText =
            safeRate >= 1
              ? `Zero collateral risk (full 6-mod item forces suffix-only removal — 0% collateral risk to prefixes & fractured mods; uses 1 crafted modifier slot${provTag})`
              : `${Math.round((1 - safeRate) * 100)}% risk to keeper suffix (full 6-mod item forces suffix-only removal — 0% collateral risk to prefixes; uses 1 crafted modifier slot${provTag})`;
        }
        if (safeRate > 0 || !fullBothSides) {
          const actionText = `${alloy.name} (removes ${removedLabel}, guarantees "${modText}")`;
          const isNamedTarget = Boolean(findAlloyByName(alloyTarget));
          alternatives.push({
            action: actionText,
            hit_prob: safeRate,
            cost_exalted: alloyEx,
            brickProb: 1 - safeRate,
            risk: riskText,
            targetLabel: alloyTarget,
            ...(isNamedTarget ? { recommendedText: `${actionText} (${(safeRate * 100).toFixed(2)}% hit chance).` } : {}),
          });
        }
      }
      if (nonFracturedS.length > 0 && (alloySide !== "prefix" || open_prefixes > 0)) {
        const dexSafeRate = junkS.length / nonFracturedS.length;
        if (dexSafeRate > 0) {
          const actionText = `Omen of Dextral Crystallisation + ${alloy.name} (removes suffix only, guarantees "${modText}")`;
          const isNamedTarget = Boolean(findAlloyByName(alloyTarget));
          alternatives.push({
            action: actionText,
            hit_prob: dexSafeRate,
            cost_exalted: alloyEx + prices.dextralCrystallisationEx,
            brickProb: 1 - dexSafeRate,
            risk:
              dexSafeRate >= 1
                ? `Zero collateral risk (removes junk suffix, protects all prefixes & fractured mods; uses 1 crafted modifier slot${provTag})`
                : `${Math.round((1 - dexSafeRate) * 100)}% risk to keeper suffix (protects prefixes & fractured mods; uses 1 crafted modifier slot${provTag})`,
            targetLabel: alloyTarget,
            ...(isNamedTarget ? { recommendedText: `${actionText} (${(dexSafeRate * 100).toFixed(2)}% hit chance).` } : {}),
          });
        }
      }
      if (nonFracturedP.length > 0 && (alloySide !== "suffix" || open_suffixes > 0)) {
        const sinSafeRate = junkP.length / nonFracturedP.length;
        if (sinSafeRate > 0) {
          const actionText = `Omen of Sinistral Crystallisation + ${alloy.name} (removes prefix only, guarantees "${modText}")`;
          const isNamedTarget = Boolean(findAlloyByName(alloyTarget));
          alternatives.push({
            action: actionText,
            hit_prob: sinSafeRate,
            cost_exalted: alloyEx + prices.sinistralCrystallisationEx,
            brickProb: 1 - sinSafeRate,
            risk:
              sinSafeRate >= 1
                ? `Zero collateral risk (removes junk prefix, protects all suffixes & fractured mods; uses 1 crafted modifier slot${provTag})`
                : `${Math.round((1 - sinSafeRate) * 100)}% risk to keeper prefix (protects suffixes & fractured mods; uses 1 crafted modifier slot${provTag})`,
            targetLabel: alloyTarget,
            ...(isNamedTarget ? { recommendedText: `${actionText} (${(sinSafeRate * 100).toFixed(2)}% hit chance).` } : {}),
          });
        }
      }
    }
  }

  const affordableAlts =
    budgetLimit !== null
      ? alternatives.filter((a) => a.hit_prob > 0 && a.cost_exalted <= budgetLimit).sort((a, b) => effectiveScore(b) - effectiveScore(a))
      : [];
  const sortedAlternatives =
    budgetLimit !== null
      ? [
          ...affordableAlts,
          ...alternatives
            .filter((a) => a.hit_prob <= 0 && a.cost_exalted <= budgetLimit)
            .sort((a, b) => effectiveScore(b) - effectiveScore(a)),
        ]
      : [...alternatives].sort((a, b) => effectiveScore(b) - effectiveScore(a));
  alternatives.splice(0, alternatives.length, ...sortedAlternatives);

  const best: ScoredAlternative = (budgetLimit !== null && affordableAlts.length > 0 ? affordableAlts[0] : alternatives[0]) ?? {
    action: "Restart on fresh base",
    hit_prob: 0,
    cost_exalted: 0,
    risk: "None",
  };

  const rawRecoveryPerTry = whittling_target?.is_keeper
    ? Math.round(Math.max(whittleRecoveryCost * 1.31, sideAnnulAvgCost))
    : Math.round(whittleRecoveryCost);
  const recoveryPerTry = Math.min(rawRecoveryPerTry, Math.round(effectiveRestartCap));

  const computeAltExpectedRemaining = (alt: ScoredAlternative): { ev: number; windowSlots: number; pWindow: number; sideLabel: string } => {
    let ev = alt.hit_prob > 0 ? Math.round((alt.cost_exalted / alt.hit_prob) * 10) / 10 : 0;
    let windowSlots = 0;
    let pWindow = 0;
    let sideLabel = "affix";
    if (
      item.rarity === "rare" &&
      alt.slotSide &&
      alt.hit_prob > 0 &&
      alt.hit_prob < 1 &&
      !alt.action.startsWith("Omen of Light")
    ) {
      windowSlots =
        alt.slotSide === "prefix"
          ? open_prefixes
          : alt.slotSide === "suffix"
            ? open_suffixes
            : open_prefixes + open_suffixes;
      sideLabel = alt.slotSide === "prefix" ? "prefix" : alt.slotSide === "suffix" ? "suffix" : "affix";
      if (windowSlots > 0) {
        const tryCount = alt.action.startsWith("Omen of Greater Exaltation")
          ? Math.max(1, Math.floor(windowSlots / 2))
          : windowSlots;
        const qWindow = Math.pow(1 - alt.hit_prob, tryCount);
        pWindow = 1 - qWindow;
        const cleanWindowEv = (alt.cost_exalted * pWindow) / alt.hit_prob;
        const rawPostWindowEv = (qWindow * (alt.cost_exalted + recoveryPerTry)) / alt.hit_prob;
        const postWindowEv = Number.isFinite(effectiveRestartCap)
          ? Math.min(rawPostWindowEv, qWindow * effectiveRestartCap)
          : rawPostWindowEv;
        const uncappedEv = cleanWindowEv + postWindowEv;
        const boundedEv = Number.isFinite(effectiveRestartCap)
          ? Math.min(uncappedEv, Math.max(alt.cost_exalted, effectiveRestartCap))
          : uncappedEv;
        ev = Math.round(boundedEv * 10) / 10;
      }
    } else if (item.rarity === "magic" && alt.hit_prob > 0 && alt.hit_prob < 1 && slotPenaltyEx > 0) {
      // Include expected miss-recovery penalty for Magic->Rare upgrades on high-value bases (not just cost/p!)
      ev = Math.round((alt.cost_exalted + (1 - alt.hit_prob) * Math.min(recoveryPerTry, effectiveRestartCap)) * 10) / 10;
    }
    return { ev, windowSlots, pWindow, sideLabel };
  };

  // Honest finite-slot EV and window notes on open-slot rares
  const bestEvInfo = computeAltExpectedRemaining(best);
  const expectedRemaining = bestEvInfo.ev;
  let finalRisk = best.risk;

  if (bestEvInfo.windowSlots > 0 && 1 / best.hit_prob > bestEvInfo.windowSlots) {
    const cleanWindowMaxSpend = Math.round(bestEvInfo.windowSlots * best.cost_exalted);
    const whittleRiskAddon =
      whittling_target?.is_keeper && rawRecoveryPerTry <= effectiveRestartCap
        ? ` Note: once filled, Omen of Whittling will ONLY target a junk miss if its mod ilvl is strictly < ${whittling_target.ilvl} (otherwise Whittling deletes keeper "${whittling_target.line}").`
        : "";
    const recoveryModeNote =
      rawRecoveryPerTry > effectiveRestartCap
        ? `post-window restart/recovery cap ~${Math.round(effectiveRestartCap)} ex`
        : "estimated post-window recovery spend; actual risk can be higher if a removal bricks a keeper";
    strategic_notes.push(
      `Finite Slot Window: Only ${bestEvInfo.windowSlots} open ${bestEvInfo.sideLabel} slot(s) before filling up — you get ${bestEvInfo.windowSlots} clean try(s) (${(bestEvInfo.pWindow * 100).toFixed(1)}% cumulative hit chance, up to ${cleanWindowMaxSpend} ex) before facing slot-full removal risk (Annul/Whittling). Expected remaining cost (${expectedRemaining} ex) includes ${recoveryModeNote}.${whittleRiskAddon}`,
    );
    if (whittling_target?.is_keeper) {
      finalRisk = `${best.risk}; finite ${bestEvInfo.windowSlots}-try ${bestEvInfo.sideLabel} window before removal risk (Whittling unsafe unless miss mod ilvl < ${whittling_target.ilvl})`;
    }
  }

  const bailout = input.ssf
    ? null
    : input.buy_exalted
      ? Math.round(input.buy_exalted * 0.85 * 10) / 10
      : input.max_budget ?? null;

  let shouldBail = false;
  if (bailout !== null && !best.action.startsWith("Omen of Light")) {
    if (budgetLimit !== null) {
      if (affordableAlts.length === 0) {
        shouldBail = true;
      } else if (input.buy_exalted != null) {
        const cheapestAffordableEv = Math.min(...affordableAlts.map((a) => computeAltExpectedRemaining(a).ev));
        shouldBail = cheapestAffordableEv > bailout;
      }
    } else {
      shouldBail = expectedRemaining > bailout;
    }
  }

  // Warn if recommending Dextral/Sinistral Necromancy while a remaining target is Desecrated-only on the opposite side (#62)
  if (!shouldBail && best.hit_prob > 0 && /Necromancy/i.test(best.action)) {
    const chosenSide: AffixSide | null = /Dextral Necromancy/i.test(best.action)
      ? "suffix"
      : /Sinistral Necromancy/i.test(best.action)
        ? "prefix"
        : null;
    if (chosenSide) {
      const oppositeSide: AffixSide = chosenSide === "suffix" ? "prefix" : "suffix";
      const oppositeDesTarget = missing_targets.find((mt) => {
        const tiers = pool.tiers.filter((t) => matchesTargetMod(t, mt));
        return tiers.length > 0 && tiers.every((t) => t.influence === "Desecrated") && tiers.every((t) => t.side === oppositeSide);
      });
      if (oppositeDesTarget) {
        const omenLabel = chosenSide === "suffix" ? "Omen of Dextral Necromancy" : "Omen of Sinistral Necromancy";
        strategic_notes.push(
          `Desecrated Slot Warning: Missing target "${oppositeDesTarget}" is a Desecrated-only ${oppositeSide} — using ${omenLabel} on a ${chosenSide} consumes the item's single Desecrated slot and blocks "${oppositeDesTarget}" unless cleared later with Omen of Light + Orb of Annulment.`,
        );
      }
    }
  }

  const rawPerHitEvEx =
    best.hit_prob > 0 ? Math.round((best.cost_exalted / best.hit_prob) * 10) / 10 : undefined;
  const costMetricNote =
    rawPerHitEvEx !== undefined && best.hit_prob > 0 && best.hit_prob < 1
      ? `expected_remaining_exalted (${expectedRemaining} ex) is the finite-slot/recovery-capped remaining cost (bounded by open slots and restart/base cap); raw_per_hit_ev_ex (${rawPerHitEvEx} ex) is the uncapped single-attempt geometric EV (step_cost ${best.cost_exalted} ex / hit_prob ${best.hit_prob.toFixed(6)}).`
      : undefined;

  return {
    item,
    open_prefixes,
    open_suffixes,
    rare_open_prefixes: rareOpenP,
    rare_open_suffixes: rareOpenS,
    matched_targets,
    missing_targets,
    recommended_action: shouldBail
      ? budgetLimit !== null && affordableAlts.length === 0
        ? `BAIL OUT: no legal hit > 0% step fits within max_budget (${budgetLimit} ex). Sell current item as near-miss or raise budget.`
        : `BAIL OUT: expected remaining spend (${expectedRemaining} ex) exceeds bailout (${bailout} ex). Sell current item as near-miss.`
      : best.hit_prob > 0
        ? best.recommendedText ?? `${best.action} for "${best.targetLabel ?? nextTarget}" (${(best.hit_prob * 100).toFixed(2)}% hit chance).`
        : nextTargetMatchingTiers.length === 0
          ? `${best.action} — "${nextTarget}" cannot roll on this base (0 matching tiers in mod pool).`
          : `${best.action} — "${nextTarget}" cannot roll with current open/locked slots (0.00% hit chance).`,
    collateral_risk: finalRisk,
    next_step_hit_prob: best.hit_prob,
    expected_remaining_exalted: expectedRemaining,
    ...(rawPerHitEvEx !== undefined ? { raw_per_hit_ev_ex: rawPerHitEvEx } : {}),
    ...(costMetricNote !== undefined ? { cost_metric_note: costMetricNote } : {}),
    bailout_exalted: bailout,
    whittling_target,
    classified_mods,
    strategic_notes,
    alternatives: alternatives.map(({ action, hit_prob, cost_exalted, risk }) => ({
      action,
      hit_prob,
      cost_exalted,
      risk,
    })),
    provenance: MIDCRAFT_PROVENANCE,
  };
}
