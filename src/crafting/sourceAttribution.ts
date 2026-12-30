import { ESSENCE_CATALOG_1_0, normalizeEssenceItemClass } from "../data/essences-1.0.js";
import { matchBloodforgedKnownMod } from "../data/conquerors-1.0.js";
import { resolveBundledModPool } from "../data/pools.js";
import type { AffixSide, ModPoolSpec, ModTierSpec, ParsedPoe2Item } from "../types.js";
import { detectCraftingRunesOnItem, getRuneForInfluence, isRuneInfluence } from "./craftingRunes.js";
import { matchModLineToTier, matchesModTemplate } from "./parser.js";

export type ModSourceKind =
  | "explicit"
  | "fractured"
  | "desecrated"
  | "rune"
  | "runeforged"
  | "bonded"
  | "corrupted"
  | "sanctified"
  | "implicit"
  | "enchant"
  | "bloodforged";

export type CraftSourceCategory =
  | "currency"
  | "essence"
  | "bone"
  | "fracture"
  | "rune"
  | "bonded"
  | "corrupt"
  | "sanctify"
  | "bloodvial"
  | "unknown";

export interface CandidateCraftSource {
  kind: CraftSourceCategory;
  name: string;
  minModLevel?: number;
  deterministic?: boolean;
  note?: string;
}

export interface AttributedModSource {
  line: string;
  sourceKind: ModSourceKind;
  side: AffixSide | "unknown";
  tier: number | null;
  modLevel: number | null;
  group: string | null;
  influence: string | null;
  candidates: CandidateCraftSource[];
}

export interface ItemModSourceAttribution {
  itemClass: string | null;
  baseType: string;
  ilvl: number;
  rarity: ParsedPoe2Item["rarity"];
  corrupted: boolean;
  sanctified: boolean;
  fractured: boolean;
  mods: AttributedModSource[];
  summary: {
    totalMods: number;
    attributedTiers: number;
    hasDesecrated: boolean;
    hasFractured: boolean;
    hasRunes: boolean;
    hasRuneforged: boolean;
    hasBonded: boolean;
    hasBloodforged: boolean;
  };
}

export interface BoneCurrencyPair {
  slot: "weapon" | "armour" | "jewellery";
  preserved: string;
  ancient: string;
}

const JEWELLERY_CLASS_RE = /\b(?:amulets?|rings?|belts?)\b/i;
const ARMOUR_CLASS_RE =
  /\b(?:helmets?|body\s*armours?|gloves?|boots?|shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|foci|focus)\b/i;
const WEAPON_OR_QUIVER_CLASS_RE =
  /\b(?:bows?|crossbows?|wands?|staves?|staff|sceptres?|daggers?|claws?|spears?|swords?|axes?|maces?|quarterstaves?|quarterstaff|flails?|talismans?|quivers?|weapons?|trarthan\s+cannons?)\b/i;
const BONDED_TAG_RE = /\(\s*bonded\s*\)|\bbonded\b/i;
const RUNE_TAG_RE = /\(\s*rune\s*\)/i;
const FRACTURED_TAG_RE = /\(\s*fractured\s*\)/i;
const DESECRATED_TAG_RE = /\(\s*desecrated\s*\)/i;
const CORRUPTED_TAG_RE = /\(\s*corrupted\s*\)/i;
export const ROLL_ANNOTATION_RE = /\(\d+(?:\.\d+)?-\d+(?:\.\d+)?\)/g;
export const DOMAIN_TAG_RE =
  /\s*\((?:fractured|desecrated|implicit|crafted|enchant|rune|bonded|corrupted|unscalable|augmented|local)\)/gi;

function normalizeLineKey(line: string): string {
  return line.replace(ROLL_ANNOTATION_RE, "").replace(DOMAIN_TAG_RE, "").replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Resolves the slot-correct PoE2 1.0 Abyssal Bone pair for an item class.
 * Preserved Bones enforce `minModLevel: 0`; Ancient Bones enforce `minModLevel: 40`.
 */
export function resolveBoneForItemClass(itemClass: string | null | undefined): BoneCurrencyPair | null {
  if (!itemClass || !itemClass.trim()) return null;
  if (JEWELLERY_CLASS_RE.test(itemClass)) {
    return { slot: "jewellery", preserved: "Preserved Collarbone", ancient: "Ancient Collarbone" };
  }
  if (ARMOUR_CLASS_RE.test(itemClass)) {
    return { slot: "armour", preserved: "Preserved Rib", ancient: "Ancient Rib" };
  }
  if (WEAPON_OR_QUIVER_CLASS_RE.test(itemClass)) {
    return { slot: "weapon", preserved: "Preserved Jawbone", ancient: "Ancient Jawbone" };
  }
  return null;
}

function findEssenceCandidatesForLine(
  line: string,
  canonicalClass: string,
  opts: { onlyFracturedEssences?: boolean } = {},
): CandidateCraftSource[] {
  if (!canonicalClass) return [];
  const results: CandidateCraftSource[] = [];
  const clean = line.replace(ROLL_ANNOTATION_RE, "").replace(DOMAIN_TAG_RE, "").trim();

  for (const essence of ESSENCE_CATALOG_1_0) {
    if (opts.onlyFracturedEssences && essence.mechanism !== "rare_replace_fractured") continue;
    const rule = essence.rules.find((r) => r.allowedClasses.includes(canonicalClass));
    if (!rule) continue;
    if (matchesModTemplate(clean, rule.templateText) || matchesModTemplate(clean, rule.modText)) {
      results.push({
        kind: "essence",
        name: essence.name,
        minModLevel: rule.modLevel,
        deterministic: true,
        note:
          essence.mechanism === "rare_replace_fractured"
            ? `Replaces a random modifier with a Fractured "${rule.modText}"`
            : essence.mechanism === "magic_to_rare"
              ? `Upgrades Magic to Rare guaranteeing "${rule.modText}"`
              : `Replaces a random modifier on a Rare guaranteeing "${rule.modText}"`,
      });
    }
  }
  return results;
}

function buildOrbCandidatesForTier(tier: ModTierSpec | undefined): CandidateCraftSource[] {
  const candidates: CandidateCraftSource[] = [
    { kind: "currency", name: "Exalted Orb", minModLevel: 0 },
    { kind: "currency", name: "Chaos Orb", minModLevel: 0 },
    { kind: "currency", name: "Regal Orb", minModLevel: 0 },
  ];
  const ilvl = tier?.ilvl ?? 0;
  if (ilvl >= 35) {
    candidates.push(
      { kind: "currency", name: "Greater Exalted Orb", minModLevel: 35 },
      { kind: "currency", name: "Greater Chaos Orb", minModLevel: 35 },
      { kind: "currency", name: "Greater Regal Orb", minModLevel: 35 },
    );
  }
  if (ilvl >= 44) {
    candidates.push(
      { kind: "currency", name: "Greater Orb of Transmutation", minModLevel: 44 },
      { kind: "currency", name: "Greater Orb of Augmentation", minModLevel: 44 },
    );
  }
  if (ilvl >= 50) {
    candidates.push(
      { kind: "currency", name: "Perfect Exalted Orb", minModLevel: 50 },
      { kind: "currency", name: "Perfect Chaos Orb", minModLevel: 50 },
      { kind: "currency", name: "Perfect Regal Orb", minModLevel: 50 },
    );
  }
  if (ilvl >= 70) {
    candidates.push(
      { kind: "currency", name: "Perfect Orb of Transmutation", minModLevel: 70 },
      { kind: "currency", name: "Perfect Orb of Augmentation", minModLevel: 70 },
    );
  }
  return candidates;
}

function buildDesecratedCandidates(
  itemClass: string | null,
  tier: ModTierSpec | undefined,
): CandidateCraftSource[] {
  const bone = resolveBoneForItemClass(itemClass);
  if (!bone) {
    return [{ kind: "bone", name: "Preserved Bone (Well of Souls)", minModLevel: 0 }];
  }
  const list: CandidateCraftSource[] = [
    { kind: "bone", name: bone.preserved, minModLevel: 0, note: "Well of Souls 3-choice unveil" },
  ];
  if (!tier || tier.ilvl >= 40) {
    list.push({
      kind: "bone",
      name: bone.ancient,
      minModLevel: 40,
      note: "Well of Souls 3-choice unveil (minModLevel 40)",
    });
  }
  return list;
}

/**
 * Read-only attribution of each modifier on a parsed PoE2 item to its affix tier
 * and legal live PoE2 1.0 candidate crafting sources (never emits removed PoE 1 items).
 */
export function attributeItemModSources(
  parsed: ParsedPoe2Item,
  poolInput?: ModPoolSpec | null,
): ItemModSourceAttribution {
  const pool =
    poolInput ??
    (parsed.baseType ? resolveBundledModPool(parsed.baseType) : null) ??
    (parsed.itemClass ? resolveBundledModPool(parsed.itemClass) : null);
  const tiers = pool?.tiers ?? [];
  const canonicalClass = normalizeEssenceItemClass(pool?.itemClass || parsed.itemClass || "");

  const fracturedKeys = new Set((parsed.fracturedMods ?? []).map(normalizeLineKey));
  const desecratedKeys = new Set((parsed.desecrated ?? []).map(normalizeLineKey));
  const runeKeys = new Set((parsed.runes ?? []).map(normalizeLineKey));

  const seen = new Set<string>();
  const mods: AttributedModSource[] = [];

  const pushMod = (rawLine: string, defaultKind: ModSourceKind) => {
    const line = rawLine.trim();
    if (!line) return;
    const key = `${defaultKind}::${normalizeLineKey(line)}`;
    if (seen.has(key)) return;
    seen.add(key);

    const hint = parsed.affixHints?.[line];
    const cleanForTier = line.replace(DOMAIN_TAG_RE, "").trim();

    let sourceKind: ModSourceKind = defaultKind;
    if (RUNE_TAG_RE.test(line) || (defaultKind === "rune" && runeKeys.has(normalizeLineKey(line)))) {
      sourceKind = BONDED_TAG_RE.test(line) ? "bonded" : "rune";
    } else if (BONDED_TAG_RE.test(line) && defaultKind === "explicit") {
      sourceKind = "bonded";
    } else if (FRACTURED_TAG_RE.test(line) || fracturedKeys.has(normalizeLineKey(line))) {
      sourceKind = "fractured";
    } else if (DESECRATED_TAG_RE.test(line) || desecratedKeys.has(normalizeLineKey(line))) {
      sourceKind = "desecrated";
    } else if (CORRUPTED_TAG_RE.test(line)) {
      sourceKind = "corrupted";
    }

    const matchedTier =
      sourceKind === "rune" || sourceKind === "bonded" || sourceKind === "implicit" || sourceKind === "enchant"
        ? undefined
        : tiers.length > 0
          ? matchModLineToTier(cleanForTier, tiers)
          : undefined;

    if (sourceKind === "explicit" && matchedTier?.influence === "Desecrated") {
      sourceKind = "desecrated";
    } else if (sourceKind === "explicit" && matchedTier?.influence?.toLowerCase() === "bloodforged") {
      sourceKind = "bloodforged";
    } else if (sourceKind === "explicit" && isRuneInfluence(matchedTier?.influence)) {
      sourceKind = "runeforged";
    } else if (sourceKind === "explicit" && matchBloodforgedKnownMod(cleanForTier)) {
      sourceKind = "bloodforged";
    }

    const candidates: CandidateCraftSource[] = [];
    if (sourceKind === "rune") {
      const detected = detectCraftingRunesOnItem([cleanForTier]);
      if (detected.influenceRunes.length > 0) {
        for (const r of detected.influenceRunes) {
          candidates.push({
            kind: "rune",
            name: `${r.runeName} (${r.influence})`,
            deterministic: true,
            note: `Socket-bound (limit 1); ${r.modText}`,
          });
        }
      } else if (detected.aldurRunes.length > 0 || detected.structuralRunes.length > 0) {
        for (const r of [...detected.aldurRunes, ...detected.structuralRunes]) {
          candidates.push({
            kind: "rune",
            name: r.runeName,
            deterministic: true,
            note: r.modText,
          });
        }
      } else {
        candidates.push({ kind: "rune", name: "Socketed Rune / Soul Core", deterministic: true });
      }
    } else if (sourceKind === "runeforged") {
      const runeSpec = matchedTier?.influence ? getRuneForInfluence(matchedTier.influence) : null;
      if (runeSpec) {
        candidates.push({
          kind: "rune",
          name: `${runeSpec.runeName} (${runeSpec.influence})`,
          minModLevel: matchedTier?.ilvl ?? 0,
          note: `Unlocks ${runeSpec.influence} modifier pool (socket-bound, limit 1; rolled via orbs/essences while socketed)`,
        });
      }
      candidates.push(...buildOrbCandidatesForTier(matchedTier));
    } else if (sourceKind === "bonded") {
      candidates.push({ kind: "bonded", name: "Bonded modifier (PoE2 1.0)", deterministic: true });
    } else if (sourceKind === "corrupted") {
      candidates.push({ kind: "corrupt", name: "Vaal Orb (Corruption)" });
    } else if (sourceKind === "sanctified") {
      candidates.push({ kind: "sanctify", name: "Sanctified modifier (PoE2 1.0)" });
    } else if (sourceKind === "enchant") {
      candidates.push({ kind: "unknown", name: "Item Enchantment / Liquid Emotion Anoint" });
    } else if (sourceKind === "implicit") {
      if (parsed.corrupted) {
        candidates.push({ kind: "corrupt", name: "Vaal Orb (Corruption implicit)" });
      } else {
        candidates.push({ kind: "unknown", name: "Base-type implicit" });
      }
    } else if (sourceKind === "fractured") {
      if (isRuneInfluence(matchedTier?.influence)) {
        const runeSpec = getRuneForInfluence(matchedTier!.influence);
        if (runeSpec) {
          candidates.push({
            kind: "rune",
            name: `${runeSpec.runeName} (${runeSpec.influence})`,
            minModLevel: matchedTier?.ilvl ?? 0,
            note: `Unlocks ${runeSpec.influence} modifier pool (socket-bound, limit 1)`,
          });
        }
      }
      candidates.push(
        ...findEssenceCandidatesForLine(cleanForTier, canonicalClass, { onlyFracturedEssences: true }),
      );
      candidates.push({
        kind: "fracture",
        name: "Fracturing Orb",
        note: "Locks a single existing affix permanently on a Rare with 4+ non-Desecrated modifiers",
      });
      if (matchedTier) {
        candidates.push(...buildOrbCandidatesForTier(matchedTier));
      }
    } else if (sourceKind === "desecrated") {
      candidates.push(...buildDesecratedCandidates(parsed.itemClass || pool?.itemClass || null, matchedTier));
    } else if (sourceKind === "bloodforged") {
      candidates.push({
        kind: "bloodvial",
        name: "Bloodvial (Varric's Reforging Bench)",
        minModLevel: 65,
        note: "Exclusive Bloodforged suffix pool (ilvl 65+)",
      });
    } else {
      candidates.push(...findEssenceCandidatesForLine(cleanForTier, canonicalClass));
      candidates.push(...buildOrbCandidatesForTier(matchedTier));
    }

    if (parsed.sanctified && sourceKind === "explicit") {
      candidates.push({ kind: "sanctify", name: "Sanctified (PoE2 1.0 roll modifier)" });
    }

    mods.push({
      line,
      sourceKind,
      side: matchedTier?.side ?? hint?.side ?? "unknown",
      tier: matchedTier?.tier ?? hint?.tier ?? null,
      modLevel: matchedTier?.ilvl ?? null,
      group: matchedTier?.group ?? null,
      influence: matchedTier?.influence ?? null,
      candidates,
    });
  };

  for (const l of parsed.runes ?? []) pushMod(l, BONDED_TAG_RE.test(l) ? "bonded" : "rune");
  for (const l of parsed.enchants ?? []) pushMod(l, "enchant");
  for (const l of parsed.implicits ?? []) pushMod(l, parsed.corrupted ? "corrupted" : "implicit");
  for (const l of parsed.fracturedMods ?? []) pushMod(l, "fractured");
  for (const l of parsed.desecrated ?? []) pushMod(l, "desecrated");
  for (const l of parsed.explicits ?? []) {
    const lk = normalizeLineKey(l);
    if (fracturedKeys.has(lk) || desecratedKeys.has(lk)) continue;
    pushMod(l, "explicit");
  }

  return {
    itemClass: parsed.itemClass,
    baseType: parsed.baseType,
    ilvl: parsed.ilvl,
    rarity: parsed.rarity,
    corrupted: parsed.corrupted,
    sanctified: Boolean(parsed.sanctified),
    fractured: parsed.fractured,
    mods,
    summary: {
      totalMods: mods.length,
      attributedTiers: mods.filter((m) => m.tier !== null).length,
      hasDesecrated: mods.some((m) => m.sourceKind === "desecrated"),
      hasFractured: mods.some((m) => m.sourceKind === "fractured"),
      hasRunes: mods.some((m) => m.sourceKind === "rune"),
      hasRuneforged: mods.some((m) => m.sourceKind === "runeforged"),
      hasBonded: mods.some((m) => m.sourceKind === "bonded"),
      hasBloodforged: mods.some((m) => m.sourceKind === "bloodforged"),
    },
  };
}
