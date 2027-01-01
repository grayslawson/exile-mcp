import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ALLOY_CATALOG_1_0 } from "../data/alloys-1.0.js";
import {
  BLOODFORGED_KNOWN_MODS,
  BLOODVIAL_CATALOG_1_0,
  FORGEMARK_CATALOG_1_0,
  RUNEFORGED_INTERACTION_1_0,
  type BloodvialSpec,
  type ForgemarkSpec,
} from "../data/conquerors-1.0.js";
import { ESSENCE_CATALOG_1_0, normalizeEssenceItemClass, type EssenceSpec } from "../data/essences-1.0.js";
import { maxSocketsForClass } from "../data/itemClasses.js";
import { resolveBundledModPool } from "../data/pools.js";
import type { AffixSide, ItemRarity, ModPoolSpec, ModTierSpec } from "../types.js";
import {
  ALDUR_TRANSFORM_RUNES,
  RUNE_INFLUENCE_SPECS,
  STRUCTURAL_CRAFTING_RUNES,
  activatePoolInfluences,
  getRuneForInfluence,
  isRuneInfluence,
  type AldurTransformSpec,
  type RuneInfluenceName,
  type RuneInfluenceSpec,
  type StructuralCraftingRuneSpec,
} from "./craftingRunes.js";
import { findHybridModMatches, matchModLineToTier, matchesModTemplate, parsePoe2Item } from "./parser.js";
import { EXCLUSIVE_MOD_FAMILIES } from "./odds.js";
import { matchesTargetMod } from "./targetMatch.js";

/** Declarative crafting rule. `appliesTo` holds action keys (e.g. "forgemark:upgrading", "orb:exalt:greater") or "*". */
export interface CraftingRule {
  id: string;
  appliesTo: string[];
  rarity: ItemRarity[];
  maxItemLevel?: number;
  /** Lowest mod level the action can roll; an item below it cannot receive any mod. */
  minModLevel?: number;
  /** Affix side the action is restricted to. */
  side?: AffixSide;
  effect: string;
  source: string;
  verified: boolean;
}

export interface ItemMod {
  text: string;
  side: AffixSide | "unknown";
  tier?: number;
  modLevel?: number;
  groupId?: number;
  fractured?: boolean;
  desecrated?: boolean;
  crafted?: boolean;
  essence?: boolean;
  keep?: boolean;
}

export interface CraftItemState {
  itemClass: string;
  baseType?: string;
  ilvl: number;
  rarity: ItemRarity;
  mods: ItemMod[];
  sockets?: number;
  corrupted?: boolean;
  sanctified?: boolean;
  mirrored?: boolean;
  maxPrefixes?: number;
  maxSuffixes?: number;
  maxCraftedMods?: number;
  max_crafted_mods?: number;
  astridCreativity?: boolean;
  astrid_creativity?: boolean;
  serleTriumph?: boolean;
  serle_triumph?: boolean;
  activeInfluences?: RuneInfluenceName[];
  aldurRune?: string;
  cadiganEpiphany?: boolean;
  /** Set after Varric's Reforging Bench has been used once on this item (max 1 Reforge per item). */
  reforgedOnce?: boolean;
  /** Number of Forgemarks currently staged on distinct mods before clicking Reforge. */
  forgemarksApplied?: number;
  /** Number of Bloodvials currently staged on a distinct suffix before clicking Reforge (max 1). */
  bloodvialsApplied?: number;
  /** Set after a random removal whose outcome is unknown; slot checks then warn instead of block. */
  uncertain?: boolean;
}

export interface CraftStep {
  action: string;
  omens?: string[];
  /** Mod text the step is meant to add (informational / reachability check). */
  target?: string;
  /** Optional hit probability from a planner step; <= 0 flags an unreachable step. */
  hit_prob?: number;
  /** Additional donor item(s) for multi-item benches (2 extra for 3-to-1 Reforging Bench). */
  donorItems?: Array<Partial<CraftItemState>>;
  /** Explicit override allowing Omen of Whittling + Chaos Orb to remove a lowest-modLevel keeper mod. */
  allowKeeperLoss?: boolean;
}

export interface StepRisk {
  severity: "info" | "warn" | "high";
  text: string;
}

export interface StepValidation {
  status: "ok" | "blocked" | "unrecognized";
  action: string;
  omens: string[];
  reasons: string[];
  risks: StepRisk[];
  rules_applied: Array<{ id: string; effect: string; verified: boolean; source: string }>;
  deterministic: boolean;
}

const rule = (
  id: string,
  appliesTo: string[],
  rarity: ItemRarity[],
  effect: string,
  extra: Partial<CraftingRule> = {},
): CraftingRule => ({ id, appliesTo, rarity, effect, source: "exile-mcp built-in (PoE2 1.0.0 mechanics notes)", verified: true, ...extra });

const FLOORS: Array<[string, number, number, ItemRarity[]]> = [
  ["transmute", 44, 70, ["normal"]],
  ["augment", 44, 70, ["magic"]],
  ["regal", 35, 50, ["magic"]],
  ["chaos", 35, 50, ["rare"]],
  ["exalt", 35, 50, ["rare"]],
];

/** Minimal built-in rule set; the integrator can pass the generated game-data rules instead. */
export const DEFAULT_CRAFTING_RULES: readonly CraftingRule[] = [
  rule("orb.transmute", ["orb:transmute"], ["normal"], "Orb of Transmutation upgrades a Normal item to Magic with 1 random modifier."),
  rule("orb.augment", ["orb:augment"], ["magic"], "Orb of Augmentation adds a modifier to a Magic item with an open affix slot."),
  rule("orb.regal", ["orb:regal"], ["magic"], "Regal Orb upgrades a Magic item to Rare and adds 1 modifier."),
  rule("orb.alchemy", ["orb:alchemy"], ["normal"], "Orb of Alchemy upgrades a Normal item to Rare."),
  rule("orb.exalt", ["orb:exalt"], ["rare"], "Exalted Orb adds a random modifier to a Rare item with an open affix slot."),
  rule("orb.chaos", ["orb:chaos"], ["rare"], "Chaos Orb removes a random non-fractured modifier and adds a new one on a Rare item."),
  rule("orb.annul", ["orb:annul"], ["magic", "rare"], "Orb of Annulment removes a random non-fractured modifier."),
  rule("orb.divine", ["orb:divine"], ["normal", "magic", "rare", "unique"], "Divine Orb rerolls explicit and implicit modifier values on a non-corrupted item (Omen of the Blessed restricts it to implicits only)."),
  rule("orb.vaal", ["orb:vaal"], ["normal", "magic", "rare", "unique"], "Vaal Orb irreversibly Corrupts a non-corrupted item (no change, corruption enchantment, extra socket, or modified modifiers)."),
  rule("orb.vaal_cultivation", ["orb:vaal_cultivation"], ["unique"], "Vaal Cultivation Orb irreversibly Corrupts a Unique item (transforms non-Vaal Uniques into a Corrupted Unique of the same class, or replaces up to 2 mods on Corrupted Vaal Uniques)."),
  rule("orb.chance", ["orb:chance"], ["normal"], "Orb of Chance attempts to upgrade a Normal item into a Unique of the same base type (destroys the item on failure unless Omen of Chance is active)."),
  rule("orb.artificer", ["orb:artificer"], ["normal", "magic", "rare", "unique"], "Artificer's Orb adds 1 Rune/Soul Core socket up to the item class cap (2 on Body Armours and Two-Handed Weapons; 1 on One-Handed Weapons, Helmets, Gloves, Boots, Shields, and Foci; 0 on Jewellery, Quivers, and Jewels)."),
  rule("orb.fracture", ["orb:fracture"], ["rare"], "Fracturing Orb locks 1 random non-Desecrated modifier on a Rare item with at least 4 fracturable modifiers (Desecrated mods cannot be fractured)."),
  rule("essence.magic_to_rare", ["essence:magic_to_rare"], ["magic"], "Lesser/Normal/Greater Essences upgrade a Magic item to Rare with a guaranteed crafted modifier (Magic only; 1 crafted modifier cap unless Astrid's Creativity is socketed)."),
  rule("essence.rare_replace", ["essence:rare_replace"], ["rare"], "Perfect/Corrupted Essences remove a random non-fractured modifier from a Rare item and add a guaranteed crafted modifier (Rare only; 1 crafted modifier cap unless Astrid's Creativity is socketed)."),
  rule("essence.rare_replace_fractured", ["essence:rare_replace_fractured"], ["rare"], "Corrupted/Fracturing Essences remove a random non-fractured modifier from a Rare item and add a guaranteed Fractured crafted modifier (Rare only)."),
  rule("alloy.rare_replace", ["alloy:rare_replace"], ["rare"], "Verisium Remnant Alloys remove a random non-fractured modifier from a Rare item and add a guaranteed crafted modifier (Rare only; 1 crafted modifier cap unless Astrid's Creativity is socketed)."),
  rule("liquid.rare_replace", ["liquid:rare_replace"], ["rare"], "Liquid Emotions on Rare Jewels remove a random non-fractured modifier and add a guaranteed Jewel modifier (Rare Jewels only)."),
  rule("rune.astrid_creativity", ["rune:astrid_creativity"], ["normal", "magic", "rare"], "Astrid's Creativity (Socket-bound, Limited to 1) grants 'Can have 1 additional Crafted Modifier', raising the crafted modifier cap to 2."),
  rule("rune.astrid_overwrite", ["rune:astrid_overwrite"], ["normal", "magic", "rare"], "Astrid's Creativity is Socket-bound and cannot be overwritten while 2 crafted modifiers exist on the item."),
  rule("rune.influence", ["rune:influence"], ["normal", "magic", "rare"], "Runeforged influence runes (Uhtred's Sidereus, Medved's Tending, Vorana's Carnage, Kolr's Hunt, Katla's Gloom, Thrud's Might) are Socket-bound (Limited to 1), consume 1 augment socket, and unlock their corresponding modifier pool."),
  rule("rune.aldur_transform", ["rune:aldur_transform"], ["normal", "magic", "rare"], "Aldur element-transform runes (Passion/Breath/Ire/Betrayal of Aldur) are Socket-bound (Weapons & Caster items) and transform ALL matching elemental modifiers on the item into equivalent target-element modifiers."),
  rule("rune.serle_triumph", ["rune:serle_triumph"], ["normal", "magic", "rare"], "Serle's Triumph (Socket-bound, Limited to 1) grants '+1 Suffix Modifier allowed', raising the suffix cap by 1."),
  rule("rune.cadigan_epiphany", ["rune:cadigan_epiphany"], ["normal", "magic", "rare"], "Cadigan's Epiphany (Gloves, Socket-bound, Limited to 1) destroys all Augment Sockets on the item to create a Jewel Socket."),
  rule("rune.masterwork", ["rune:masterwork"], ["normal", "magic", "rare", "unique"], "Masterwork Rune upgrades a socketed Rune in place."),
  rule("rune.aldurs_legacy", ["rune:aldurs_legacy"], ["unique"], "Aldur's Legacy destroys a Unique Kalguuran or Ezomyte item to create a Rune imbued with that item's power."),
  rule("orb.flux", ["orb:flux"], ["magic", "rare"], "Fluxes (Blazing/Chilling/Crackling/Void/Perfect Flux) transform a non-fractured modifier into the target element/tier without duplicating existing modifier types."),
  rule("orb.lock", ["orb:lock"], ["normal", "magic", "rare"], "Hinekora's Lock previews the outcome of the next currency applied to the item without modifying it."),
  rule("omen.sanctification", ["omen:sanctification"], ["normal", "magic", "rare", "unique"], "Omen of Sanctification (with Divine Orb) irreversibly Sanctifies/Corrupts the item while scaling modifier values (0.8x-1.2x); no further modification is possible afterward."),
  rule("bench.reforge_3_to_1", ["bench:reforge_3_to_1"], ["normal", "magic", "rare", "unique"], "3-to-1 Reforging Bench (Forgemaster's Bench) consumes 3 non-corrupted items of the same base type and rarity to produce 1 un-crafted item at the minimum ilvl of the 3."),
  rule("desecrate.base", ["desecrate"], ["rare"], "Desecrating (Preserved/Ancient Bone + Well of Souls) adds an unrevealed Desecrated modifier to an open affix slot on a Rare item (or replaces 1 random modifier on a full 6-mod Rare)."),
  rule("desecrate.ancient", ["desecrate:ancient"], ["rare"], "Ancient Bone Desecration only rolls modifiers of level 40+.", { minModLevel: 40 }),
  rule("bloodvial.suffix", ["bloodvial"], ["rare"], "Bloodvials mark a non-fractured, non-Desecrated suffix on a Rare item (ilvl 65+, max 1 per item) to reforge into an exclusive Bloodforged suffix (minModLevel 65) at Varric's Reforging Bench.", {
    minModLevel: 65,
    side: "suffix",
    source: "exile-mcp conquerors catalog (bloodvial minModLevel 65)",
  }),
  rule("forgemark.upgrading", ["forgemark:upgrading"], ["magic", "rare"], "Upgrading Forgemarks (Sanguar Resin/Thread/Oil, legacy Crimson Copper/Leather/Silver) upgrade a chosen existing modifier by +1 tier on items of item level 35 or lower (do not upgrade Normal/Magic to Rare, randomize, or fracture).", {
    maxItemLevel: 35,
    source: "exile-mcp conquerors catalog (upgrading <=35)",
  }),
  rule("forgemark.reforge", ["forgemark:standard", "forgemark:greater", "forgemark:perfect"], ["rare"], "Forgemarks mark non-fractured, non-Desecrated modifiers on an unfractured Rare item to reforge into Fractured modifiers at Varric's Reforging Bench (N Forgemarks + up to 1 Bloodvial may be stacked onto distinct mods before the single Reforge)."),
  rule("conquerors.reforge", ["conquerors:reforge"], ["rare"], "Varric's Reforging Bench executes all staged Forgemarks and Bloodvial marks in a single Reforge (max 1 Reforge per item)."),
  rule("omen.whittling", ["omen:whittling"], ["rare"], "Omen of Whittling makes Chaos Orb remove the lowest-level non-fractured modifier.", { verified: false }),
  ...FLOORS.flatMap(([orb, g, p, rarities]) => [
    rule(`orb.${orb}.greater`, [`orb:${orb}:greater`], rarities, `Greater ${orb} only rolls modifiers of level ${g}+.`, { minModLevel: g }),
    rule(`orb.${orb}.perfect`, [`orb:${orb}:perfect`], rarities, `Perfect ${orb} only rolls modifiers of level ${p}+.`, { minModLevel: p }),
  ]),
];

const REMOVED_POE1_BLOCKLIST: ReadonlyArray<{
  id: string;
  label: string;
  pattern: RegExp;
  effect: string;
  replacement: string;
}> = [
  {
    id: "poe1.removed.orb_of_alteration",
    label: "Orb of Alteration",
    pattern: /\b(?:orb\s+of\s+alteration|alteration\s+orb|alt\s+spam)\b/i,
    effect: "Orb of Alteration does not exist in PoE 2 1.0.",
    replacement: "Start from a fresh base, use Greater/Perfect Transmutation & Augmentation, Essences, or Chaos/Exalted Orbs instead.",
  },
  {
    id: "poe1.removed.orb_of_scouring",
    label: "Orb of Scouring",
    pattern: /\b(?:orb\s+of\s+scouring|scour(?:ing)?\s+orb)\b/i,
    effect: "Orb of Scouring does not exist in PoE 2 1.0.",
    replacement: "There is no item-reset orb in PoE 2 1.0; use a fresh Normal base, the 3-to-1 Forgemaster's Bench, or targeted Orb of Annulment / Omen of Light.",
  },
  {
    id: "poe1.removed.orb_of_regret",
    label: "Orb of Regret",
    pattern: /\b(?:orb\s+of\s+regret|regret\s+orb)\b/i,
    effect: "Orb of Regret does not exist in PoE 2 1.0.",
    replacement: "Respec passive skill points with Gold via The Hooded One (or Doryani in endgame).",
  },
  {
    id: "poe1.removed.orb_of_fusing",
    label: "Orb of Fusing",
    pattern: /\b(?:orb\s+of\s+fusing|fusing\s+orb|fusings)\b/i,
    effect: "Orb of Fusing does not exist in PoE 2 1.0.",
    replacement: "Skill Gem support sockets are never linked and have no colours; add support sockets with Lesser, Greater, or Perfect Jeweller's Orbs instead.",
  },
  {
    id: "poe1.removed.chromatic_orb",
    label: "Chromatic Orb",
    pattern: /\bchromatic\s+orb\b/i,
    effect: "Chromatic Orb does not exist in PoE 2 1.0.",
    replacement: "Gear sockets only hold Runes and Soul Cores (added via Artificer's Orb); Skill Gem support sockets have no colours and are added with Lesser/Greater/Perfect Jeweller's Orbs.",
  },
  {
    id: "poe1.removed.blessed_orb",
    label: "Blessed Orb",
    pattern: /\bblessed\s+orb\b/i,
    effect: "Blessed Orb does not exist in PoE 2 1.0.",
    replacement: "PoE 2 1.0 has no standalone implicit-reroller orb; use Divine Orb (+ Omen of the Blessed to restrict rerolling to implicit modifier values only).",
  },
  {
    id: "poe1.removed.crafting_bench",
    label: "Crafting Bench",
    pattern: /\b(?:crafting\s+bench|prefixes\s+cannot\s+be\s+changed|suffixes\s+cannot\s+be\s+changed|cannot\s+roll\s+(?:attack|caster)\s+modifiers|multimod|can\s+have\s+up\s+to\s+3\s+crafted)\b/i,
    effect: "PoE 1 Crafting Bench and metacrafts do not exist in PoE 2 1.0.",
    replacement: "Use Ritual Omens (Sinistral/Dextral Exaltation, Annulment, Erasure, Crystallisation, Whittling, Light), Essences, Alloys, Fluxes, and Desecration instead.",
  },
  {
    id: "poe1.removed.fossils_resonators",
    label: "Fossils / Resonators",
    pattern: /\b(?:resonators?|primitive|potent|powerful|prime|chaotic|alchemical)\s+resonator\b|\b(?:aberrant|aetheric|bound|corroded|dense|faceted|fractured|frigid|glyphic|hollow|jagged|lucent|metallic|prismatic|pristine|sanctified|scorched|serrated|shuddering|tangled)\s+fossils?\b|\bfossils?\b/i,
    effect: "Delve Fossils and Resonators do not exist in PoE 2 1.0.",
    replacement: "Use Essences, Alloys, Fluxes, Ritual Omens, and Desecration instead.",
  },
  {
    id: "poe1.removed.harvest_reforge",
    label: "Harvest Reforge",
    pattern: /\b(?:harvest\s+reforg(?:e|ing)|harvest\s+bench|horticrafting|lifeforce\s+reforg(?:e|ing))\b/i,
    effect: "Harvest Reforge does not exist in PoE 2 1.0.",
    replacement: "Use Chaos/Exalted Orbs with Omens, Essences, Alloys, Fluxes, or Varric's Reforging Bench (Forgemarks/Bloodvials) instead.",
  },
];

const ORB_PATTERNS: Array<[RegExp, string]> = [
  [/fractur(?:ing|e)\s+orb|\bfracture_orb\b|^fracture$/i, "fracture"],
  [/vaal\s+cultivation\s+orb/i, "vaal_cultivation"],
  [/\bvaal\s+orb\b|\bvaal\s+(?:it|slam|corrupt\w*)\b|^vaal$/i, "vaal"],
  [/\borb\s+of\s+chance\b|\bchance\s+orb\b/i, "chance"],
  [/\bartificer'?s?\s+orb\b/i, "artificer"],
  [/transmut/i, "transmute"],
  [/augment/i, "augment"],
  [/regal/i, "regal"],
  [/alchemy/i, "alchemy"],
  [/exalt/i, "exalt"],
  [/\b(?:(?:greater|perfect)\s+)?chaos\s+orb\b|\bchaos\s+(?:spam|roll)\b/i, "chaos"],
  [/annul/i, "annul"],
  [/divine/i, "divine"],
];

const OMEN_TERMINATOR =
  "(?=\\s*(?:\\+|,|;|&|\\band\\b|\\bfor\\b|\\bon\\b|\\bwith\\b|\\bto\\b|\\bor\\b|\\bthen\\b|\\busing\\b|\\bwhile\\b|\\bvia\\b|\\bbefore\\b|\\bafter\\b|\\(|\\.|\\/|-|$))";
const SLASH_OMEN_RE = new RegExp(
  `\\bomen of (sinistral|dextral)\\s*\\/\\s*(sinistral|dextral)\\s+([a-z']+)${OMEN_TERMINATOR}`,
  "gi",
);
const OMEN_RE = new RegExp(`omen of ([a-z' ]+?)${OMEN_TERMINATOR}`, "gi");

function stripQuotedTargets(text: string): string {
  return text
    .replace(/\bfor\s+(?:"[^"]*"|'[^']*')(?:\s*\([^)]*\))?/gi, " ")
    .replace(/"[^"]*"/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function extractOmens(text: string): string[] {
  const cap = (s: string) => s.trim().replace(/\b\w/g, (c) => c.toUpperCase());
  const cleaned = stripQuotedTargets(text);
  const out: string[] = [];
  const remainder = cleaned.replace(SLASH_OMEN_RE, (_m, s1: string, s2: string, tail: string) => {
    out.push(`Omen of ${cap(s1)} ${cap(tail)}`);
    out.push(`Omen of ${cap(s2)} ${cap(tail)}`);
    return " ";
  });
  for (const m of remainder.matchAll(OMEN_RE)) {
    out.push(`Omen of ${cap(m[1]!)}`);
  }
  return out;
}

type OmenKind =
  | "exalt"
  | "catalysing_exaltation"
  | "greater_exaltation"
  | "annul"
  | "erasure"
  | "crystallisation"
  | "whittling"
  | "light"
  | "abyssal_echoes"
  | "necromancy"
  | "lich_desecrate"
  | "putrefaction"
  | "sanctification"
  | "corruption"
  | "chance"
  | "recombination"
  | "blessed"
  | "homogenising"
  | "homogenising_regal"
  | "removed_legacy"
  | "chaotic_removed"
  | "other";

interface Omen {
  name: string;
  side?: AffixSide;
  kind: OmenKind;
}

function classifyOmen(name: string): Omen | null {
  const n = name.toLowerCase();
  const side: AffixSide | undefined = n.includes("sinistral") ? "prefix" : n.includes("dextral") ? "suffix" : undefined;
  if (/catalys|catalyz/.test(n)) return { name, side, kind: "catalysing_exaltation" };
  if (/greater\s+exaltation/.test(n)) return { name, side, kind: "greater_exaltation" };
  if (/homogeni[sz]ing/.test(n)) {
    return { name, side, kind: /coronation/.test(n) ? "homogenising_regal" : "homogenising" };
  }
  if (/chaotic\s+(?:rarity|quantity|monsters|effectiveness)/.test(n)) {
    return { name, side, kind: "chaotic_removed" };
  }
  if (/putrefaction/.test(n)) return { name, side, kind: "putrefaction" };
  if (/sanctification/.test(n)) return { name, side, kind: "sanctification" };
  if (/corruption/.test(n)) return { name, side, kind: "corruption" };
  if (/chance/.test(n)) return { name, side, kind: "chance" };
  if (/recombination/.test(n)) return { name, side, kind: "recombination" };
  if (/blessed/.test(n)) return { name, side, kind: "blessed" };
  if (/exaltation/.test(n)) return { name, side, kind: "exalt" };
  if (/coronation|(?:sinistral|dextral)\s+alchemy|greater\s+annulment/.test(n)) {
    return { name, side, kind: "removed_legacy" };
  }
  if (/annulment/.test(n)) return { name, side, kind: "annul" };
  if (/erasure/.test(n)) return { name, side, kind: "erasure" };
  if (/crystalli[sz]ation/.test(n)) return { name, side, kind: "crystallisation" };
  if (/whittling/.test(n)) return { name, kind: "whittling" };
  if (/light/.test(n)) return { name, kind: "light" };
  if (/abyssal\s+echo/.test(n)) return { name, kind: "abyssal_echoes" };
  if (/necromancy/.test(n)) return { name, side, kind: "necromancy" };
  if (/\b(?:sovereign|liege|blackblooded)\b/.test(n)) return { name, kind: "lich_desecrate" };
  return null;
}

interface LiveCatalogOmens {
  league: string;
  names: ReadonlySet<string>;
}

let cachedLiveOmens: LiveCatalogOmens | null = null;

function resolveLiveCatalogPath(): string {
  const candidates = [
    fileURLToPath(new URL("../../data/live-catalog-1.0.json", import.meta.url)),
    resolve(process.cwd(), "data", "live-catalog-1.0.json"),
    resolve(process.cwd(), "packages/exile-mcp/data", "live-catalog-1.0.json"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`Bundled PoE2 live catalog "live-catalog-1.0.json" not found. Checked: ${candidates.join(", ")}.`);
}

/** Loads active PoE 2 1.0 Omens from `data/live-catalog-1.0.json` (`categories.ritual`). */
export function getLiveCatalogOmens(): LiveCatalogOmens {
  if (cachedLiveOmens) return cachedLiveOmens;
  const raw = JSON.parse(readFileSync(resolveLiveCatalogPath(), "utf8")) as {
    league?: string;
    categories?: { ritual?: unknown };
  };
  const ritual = Array.isArray(raw.categories?.ritual) ? raw.categories.ritual : [];
  const names = new Set<string>();
  for (const entry of ritual) {
    if (typeof entry === "string" && /^Omen of /i.test(entry)) {
      names.add(entry.trim().toLowerCase());
    }
  }
  cachedLiveOmens = {
    league: typeof raw.league === "string" && raw.league.trim() ? raw.league.trim() : "Conquerors of Wraeclast",
    names,
  };
  return cachedLiveOmens;
}

function isLiveCatalogOmen(rawName: string, classified: Omen | null, liveNames: ReadonlySet<string>): boolean {
  const norm = rawName.trim().replace(/_/g, " ").replace(/\s+/g, " ").toLowerCase();
  if (!norm) return false;
  if (liveNames.has(norm)) return true;
  if (!/^omen of /i.test(norm) && classified) {
    return liveNames.has(`omen of ${norm}`);
  }
  return false;
}

const OMEN_APPLIES: Record<OmenKind, string[]> = {
  exalt: ["orb:exalt"],
  catalysing_exaltation: ["orb:exalt"],
  greater_exaltation: ["orb:exalt"],
  annul: ["orb:annul"],
  erasure: ["orb:chaos"],
  crystallisation: ["essence:rare_replace", "essence:rare_replace_fractured", "alloy:rare_replace"],
  whittling: ["orb:chaos"],
  light: ["orb:annul"],
  abyssal_echoes: ["desecrate"],
  necromancy: ["desecrate"],
  lich_desecrate: ["desecrate"],
  putrefaction: ["desecrate"],
  sanctification: ["orb:divine", "omen:sanctification"],
  corruption: [], // legacy-guard: removed from active drop pools & Currency Exchange
  chance: ["orb:chance"],
  recombination: [],
  blessed: ["orb:divine"],
  homogenising: [],
  homogenising_regal: [],
  removed_legacy: [],
  chaotic_removed: [],
  other: [],
};

interface AlloySpec {
  name: string;
  aliases: readonly string[];
  side: AffixSide | "unknown";
  modText?: string;
  templateText?: string;
  ranges?: Array<{ text: string; min: number; max: number }>;
}

const ALLOY_CATALOG_LOCAL: readonly AlloySpec[] = ALLOY_CATALOG_1_0.map((entry) => {
  const safeAliases = new Set<string>([
    entry.name.toLowerCase(),
    entry.slug.toLowerCase(),
    ...entry.aliases.filter((a) => /\balloy\b/i.test(a)).map((a) => a.toLowerCase()),
  ]);
  if (entry.slug === "the-runebinders-alloy") {
    safeAliases.add("the runebinders alloy");
    safeAliases.add("runebinder's alloy");
    safeAliases.add("runebinders alloy");
  } else if (entry.slug === "the-runefathers-alloy") {
    safeAliases.add("the runefathers alloy");
    safeAliases.add("runefather's alloy");
    safeAliases.add("runefathers alloy");
  }
  const isTranscendent = entry.slug === "transcendent-alloy";
  return {
    name: entry.name,
    aliases: [...safeAliases],
    side: entry.verifiedSide ?? "unknown",
    ...(isTranscendent
      ? {
          modText: "39-47% increased Cast Speed / Gain 11-16% of Elemental Damage as Extra Cold Damage",
          templateText: "#% increased Cast Speed / Gain #% of Elemental Damage as Extra Cold Damage",
          ranges: [
            { text: "#% increased Cast Speed", min: 39, max: 47 },
            { text: "Gain #% of Elemental Damage as Extra Cold Damage", min: 11, max: 16 },
          ],
        }
      : {}),
  };
});

interface LiquidEmotionSpec {
  name: string;
  family: string;
  isAncient: boolean;
}

const JEWEL_BASE_RE = /^(?:time-lost\s+)?(?:sapphire|emerald|ruby|diamond)$/i;

function isJewelItem(itemClass?: string, baseType?: string): boolean {
  const cls = (itemClass ?? "").trim();
  const base = (baseType ?? "").trim();
  if (/\bjewels?\b/i.test(cls) || /\bjewel\b/i.test(base)) return true;
  if (JEWEL_BASE_RE.test(cls) || JEWEL_BASE_RE.test(base)) return true;
  return false;
}

function effectiveMaxCraftedMods(item: CraftItemState): number {
  const explicit = item.maxCraftedMods ?? item.max_crafted_mods;
  const hasAstrid = Boolean(item.astridCreativity || item.astrid_creativity);
  return Math.max(1, explicit ?? (hasAstrid ? 2 : 1));
}

function hasAstridSocketed(item: CraftItemState): boolean {
  return Boolean(item.astridCreativity || item.astrid_creativity || (item.maxCraftedMods ?? item.max_crafted_mods ?? 1) >= 2);
}

function findAlloy(text: string): AlloySpec | null {
  const t = text.toLowerCase().replace(/[\u2018\u2019`]/g, "'");
  const candidates: Array<{ alloy: AlloySpec; alias: string }> = [];
  for (const alloy of ALLOY_CATALOG_LOCAL) {
    for (const alias of alloy.aliases) {
      if (t.includes(alias)) candidates.push({ alloy, alias });
    }
  }
  candidates.sort((a, b) => b.alias.length - a.alias.length);
  return candidates[0]?.alloy ?? null;
}

const LIQUID_EMOTION_RE =
  /\b((?:ancient\s+)?(?:diluted\s+|concentrated\s+|potent\s+)?liquid\s+(?:emotion|disgust|paranoia|envy|fear|despair|guilt|greed|ire|suffering|isolation|melancholy|ferocity|contempt))\b/i;

function findLiquidEmotion(text: string): LiquidEmotionSpec | null {
  const m = text.match(LIQUID_EMOTION_RE);
  if (!m) return null;
  const rawName = m[1]!.replace(/\s+/g, " ").trim();
  const formatted = rawName.replace(/\b\w/g, (c) => c.toUpperCase());
  const familyM = rawName.match(/\bliquid\s+([a-z]+)$/i);
  const family = (familyM?.[1] ?? "emotion").toLowerCase();
  return {
    name: formatted,
    family,
    isAncient: /\bancient\b/i.test(rawName),
  };
}

function resolveLiquidEmotionSide(spec: LiquidEmotionSpec, itemClass?: string, baseType?: string): ItemMod["side"] {
  const jewelHint = `${itemClass ?? ""} ${baseType ?? ""}`.toLowerCase();
  const jewelKind = /\bruby\b/.test(jewelHint)
    ? "ruby"
    : /\bsapphire\b/.test(jewelHint)
      ? "sapphire"
      : /\bemerald\b/.test(jewelHint)
        ? "emerald"
        : /\bdiamond\b/.test(jewelHint)
          ? "diamond"
          : undefined;
  switch (spec.family) {
    case "ire":
    case "guilt":
    case "greed":
      return "prefix";
    case "disgust":
    case "fear":
      return "suffix";
    case "isolation":
      return spec.isAncient ? "prefix" : "suffix";
    case "melancholy":
      return spec.isAncient ? "prefix" : "suffix";
    case "paranoia":
      return jewelKind === "ruby" ? "prefix" : jewelKind === "sapphire" || jewelKind === "emerald" ? "suffix" : "unknown";
    case "envy":
      return jewelKind === "sapphire" ? "prefix" : jewelKind === "ruby" || jewelKind === "emerald" ? "suffix" : "unknown";
    case "despair":
      return jewelKind === "emerald" ? "prefix" : jewelKind === "ruby" || jewelKind === "sapphire" ? "suffix" : "unknown";
    case "suffering":
      return jewelKind === "ruby" || jewelKind === "sapphire" ? "prefix" : jewelKind === "emerald" ? "suffix" : "unknown";
    default:
      return "unknown";
  }
}

function findEssence(text: string): EssenceSpec | null {
  const t = text.toLowerCase();
  return [...ESSENCE_CATALOG_1_0].filter((e) => t.includes(e.name.toLowerCase())).sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}

function findForgemark(text: string): ForgemarkSpec | null {
  const t = text.toLowerCase();
  return (
    FORGEMARK_CATALOG_1_0.find((f) => t.includes(f.name.toLowerCase()) || f.aliases.some((a) => t.includes(a.toLowerCase()))) ?? null
  );
}

/** Matches staged/unveiled Forgemark, Bloodmark, or Bloodvial modifier lines on an item. */
export const FORGEMARK_OR_BLOODMARK_MOD_RE = /\b(?:forgemark(?:ed)?|bloodmark(?:ed)?|bloodvial(?:\s+of\s+\w+)?)\b/i;

function findBloodvial(text: string): BloodvialSpec | null {
  const t = text.toLowerCase();
  return (
    BLOODVIAL_CATALOG_1_0.find((b) => t.includes(b.name.toLowerCase()) || b.aliases.some((a) => t.includes(a.toLowerCase()))) ?? null
  );
}

function caps(item: CraftItemState): { p: number; s: number } {
  const rar = String(item.rarity ?? "").toLowerCase();
  const serleBonus = item.serleTriumph || item.serle_triumph ? 1 : 0;
  if (rar === "magic") return { p: 1, s: 1 };
  if (rar === "normal") return { p: 0, s: 0 };
  const defaultCap = isJewelItem(item.itemClass, item.baseType) ? 2 : 3;
  return {
    p: Math.max(0, item.maxPrefixes ?? defaultCap),
    s: Math.max(0, (item.maxSuffixes ?? defaultCap) + serleBonus),
  };
}

/** Collapses 2-line hybrid modifiers sharing a single Ctrl+Alt+C groupId into one affix slot. */
function uniqueSlotMods(mods: readonly ItemMod[]): ItemMod[] {
  const seen = new Set<number>();
  const out: ItemMod[] = [];
  for (const m of mods) {
    if (m.groupId != null) {
      if (seen.has(m.groupId)) continue;
      seen.add(m.groupId);
    }
    out.push(m);
  }
  return out;
}

/** Free slots as [pessimistic, optimistic] (unknown-side mods may occupy either side). */
function freeSlots(item: CraftItemState, side: AffixSide): [number, number] {
  const c = caps(item);
  const slotMods = uniqueSlotMods(item.mods);
  const used = slotMods.filter((m) => m.side === side).length;
  const unk = slotMods.filter((m) => m.side === "unknown").length;
  const cap = side === "prefix" ? c.p : c.s;
  return [cap - used - unk, cap - used];
}

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`;

/**
 * Infers affix side for known PoE2 1.0 mods that may be missing from the bundled pool
 * (where `matchModLineToTier` returns undefined and the line would otherwise stay `"unknown"`).
 */
export function inferKnownModSide(line: string, itemClass?: string, baseType?: string): AffixSide | undefined {
  const l = line.toLowerCase();
  const resolvedClass = itemClass?.trim() || (baseType?.trim() ? resolveBundledModPool(baseType)?.itemClass ?? "" : "");
  const canonical = resolvedClass ? normalizeEssenceItemClass(resolvedClass) : "";
  if (canonical) {
    for (const ess of ESSENCE_CATALOG_1_0) {
      for (const r of ess.rules) {
        if (r.side === "both" || !r.allowedClasses.includes(canonical)) continue;
        const templates = new Set<string>([r.templateText, ...r.ranges.map((rng) => rng.text)]);
        for (const tmpl of templates) {
          if (tmpl && matchesModTemplate(line, tmpl)) return r.side;
        }
      }
    }
  } else {
    const matchedSides = new Set<AffixSide>();
    for (const ess of ESSENCE_CATALOG_1_0) {
      for (const r of ess.rules) {
        if (r.side === "both") continue;
        const templates = new Set<string>([r.templateText, ...r.ranges.map((rng) => rng.text)]);
        for (const tmpl of templates) {
          if (tmpl && matchesModTemplate(line, tmpl)) matchedSides.add(r.side);
        }
      }
    }
    if (matchedSides.size === 1) return [...matchedSides][0]!;
  }
  const isRing = /\brings?\b/i.test(itemClass ?? "") || /\bring\b/i.test(baseType ?? "");
  if (isRing && /\bmana\s+cost\s+efficiency\s+of\s+spells\b/i.test(l)) return "prefix";
  if (
    /\bcritical\s+(?:spell\s+)?damage\s+bonus\b/i.test(l) ||
    /\bimmune\s+to\s+(?:chill|freeze|ignite|shock|bleeding|poison|cursed|corrupted\s+blood|maim|hinder|stun)\b/i.test(l) ||
    /\bevasion\s+rating\s+also\s+grants\s+elemental\s+damage\s+reduction\b/i.test(l) ||
    /\barmour\s+also\s+applies\s+to\s+elemental\s+damage\b/i.test(l) ||
    /\b(?:mana\s+)?cost\s+efficiency\b/i.test(l) ||
    /\bgain\s+(?:#|\d+(?:\.\d+)?(?:\s+to\s+\d+(?:\.\d+)?)?)\s+(?:life|mana)\s+per\s+enemy\s+killed\b/i.test(l)
  ) {
    return "suffix";
  }
  return undefined;
}

/** Builds a state from a Ctrl+C / Ctrl+Alt+C paste, using the bundled pool to infer affix sides when the paste has none. */
export function itemStateFromText(text: string, opts: { pool?: ModPoolSpec | null; keep?: string[] } = {}): CraftItemState {
  const p = parsePoe2Item(text);
  const pool =
    opts.pool ??
    ((p.baseType ? resolveBundledModPool(p.baseType) : null) ?? (p.itemClass ? resolveBundledModPool(p.itemClass) : null));
  let prefixCapDelta = 0;
  let suffixCapDelta = 0;
  let sawSuffixCapMod = false;
  let sawSerleCapLine = false;
  let astridCreativity = Boolean(p.astridCreativity);
  let extraCraftedMods = astridCreativity ? 1 : 0;
  for (const line of [...p.implicits, ...(p.runes ?? []), ...p.explicits, ...p.desecrated]) {
    const sufM = line.match(/^\s*([+-]\d+)\s+Suffix\s+Modifiers?\s+allowed/i);
    if (sufM) {
      const delta = Number(sufM[1]);
      suffixCapDelta += delta;
      sawSuffixCapMod = true;
      if (delta > 0 && /suffix\s+modifier\s+allowed/i.test(line)) {
        sawSerleCapLine = true;
      }
    }
    const preM = line.match(/^\s*([+-]\d+)\s+Prefix\s+Modifiers?\s+allowed/i);
    if (preM) prefixCapDelta += Number(preM[1]);
    const craftM = line.match(/Can\s+have\s+(\d+)\s+additional\s+Crafted\s+Modifier/i);
    if (craftM) {
      astridCreativity = true;
      extraCraftedMods = Math.max(extraCraftedMods, Number(craftM[1]) || 1);
    } else if (/\bastrid'?s\s+creativity\b/i.test(line)) {
      astridCreativity = true;
      extraCraftedMods = Math.max(extraCraftedMods, 1);
    }
  }
  const serleTriumph = Boolean(p.serleTriumph) && !sawSerleCapLine;
  if (!sawSuffixCapMod && p.implicits.length === 0 && /\bdistorted\s+amulet\b/i.test(p.baseType)) {
    suffixCapDelta -= 1;
  }
  const fractured = new Set((p.fracturedMods ?? []).map((m) => m.toLowerCase()));
  const des = new Set(p.desecrated.map((m) => m.toLowerCase()));
  const crafted = new Set((p.craftedMods ?? []).map((m) => m.toLowerCase()));
  const keepers = (opts.keep ?? []).map((k) => k.toLowerCase());

  interface RawStateEntry {
    index: number;
    line: string;
    hint?: { side: AffixSide; tier?: number };
    groupId?: number;
    isFractured: boolean;
    isDesecrated: boolean;
    isCrafted: boolean;
  }

  const rawEntries: RawStateEntry[] = [];
  let idx = 0;
  for (const line of p.explicits) {
    const l = line.toLowerCase();
    rawEntries.push({
      index: idx++,
      line,
      hint: p.affixHints?.[line],
      groupId: p.affixGroupIds?.[line],
      isFractured: fractured.has(l),
      isDesecrated: false,
      isCrafted: crafted.has(l),
    });
  }
  for (const line of p.desecrated) {
    const l = line.toLowerCase();
    rawEntries.push({
      index: idx++,
      line,
      hint: p.affixHints?.[line],
      groupId: p.affixGroupIds?.[line],
      isFractured: fractured.has(l),
      isDesecrated: true,
      isCrafted: crafted.has(l),
    });
  }

  const consumed = new Set<number>();
  const orderedMods: Array<{ order: number; mod: ItemMod }> = [];

  if (pool) {
    const buckets = new Map<string, RawStateEntry[]>();
    for (const entry of rawEntries) {
      if (entry.groupId != null) continue;
      const key = `${entry.isFractured}:${entry.isDesecrated}:${entry.isCrafted}`;
      const list = buckets.get(key) ?? [];
      list.push(entry);
      buckets.set(key, list);
    }
    for (const bucket of buckets.values()) {
      if (bucket.length < 2) continue;
      const hybridMatches = findHybridModMatches(
        bucket.map((e) => ({ line: e.line, sideHint: e.hint?.side, tierHint: e.hint?.tier })),
        pool.tiers,
      );
      for (const match of hybridMatches) {
        const matchedEntries = match.indices.map((i) => bucket[i]!).sort((a, b) => a.index - b.index);
        for (const e of matchedEntries) consumed.add(e.index);
        const lines = matchedEntries.map((e) => e.line);
        const hint = matchedEntries.find((e) => e.hint)?.hint;
        orderedMods.push({
          order: matchedEntries[0]!.index,
          mod: {
            text: lines.join(" / "),
            side: hint?.side ?? match.tier.side,
            tier: hint?.tier ?? match.tier.tier,
            modLevel: match.tier.ilvl,
            fractured: matchedEntries[0]!.isFractured || undefined,
            desecrated: matchedEntries[0]!.isDesecrated || undefined,
            crafted: matchedEntries[0]!.isCrafted || undefined,
            keep: keepers.some((k) => lines.some((ln) => ln.toLowerCase().includes(k))) || undefined,
          },
        });
      }
    }
  }

  for (const entry of rawEntries) {
    if (consumed.has(entry.index)) continue;
    const tier = pool ? matchModLineToTier(entry.line, pool.tiers) : undefined;
    const l = entry.line.toLowerCase();
    orderedMods.push({
      order: entry.index,
      mod: {
        text: entry.line,
        side:
          entry.hint?.side ??
          tier?.side ??
          inferKnownModSide(entry.line, p.itemClass ?? pool?.itemClass, p.baseType) ??
          "unknown",
        tier: entry.hint?.tier ?? tier?.tier,
        modLevel: tier?.ilvl,
        ...(entry.groupId != null ? { groupId: entry.groupId } : {}),
        fractured: entry.isFractured || undefined,
        desecrated: entry.isDesecrated || undefined,
        crafted: entry.isCrafted || undefined,
        keep: keepers.some((k) => l.includes(k)) || undefined,
      },
    });
  }

  orderedMods.sort((a, b) => a.order - b.order);
  const mods: ItemMod[] = orderedMods.map((entry) => entry.mod);

  const defaultAffixCap = isJewelItem(p.itemClass ?? pool?.itemClass, p.baseType) ? 2 : 3;
  return {
    itemClass: p.itemClass ?? pool?.itemClass ?? "",
    baseType: p.baseType,
    ilvl: p.ilvl,
    rarity: p.rarity,
    mods,
    ...(p.sockets ? { sockets: p.sockets } : {}),
    corrupted: p.corrupted || p.sanctified || undefined,
    ...(p.sanctified ? { sanctified: true } : {}),
    mirrored: p.mirrored || undefined,
    ...(astridCreativity ? { astridCreativity: true, maxCraftedMods: 1 + extraCraftedMods } : {}),
    ...(serleTriumph ? { serleTriumph: true } : {}),
    ...(p.activeInfluences?.length ? { activeInfluences: [...p.activeInfluences] } : {}),
    ...(p.aldurRune ? { aldurRune: p.aldurRune } : {}),
    ...(p.cadiganEpiphany ? { cadiganEpiphany: true } : {}),
    maxPrefixes: Math.max(0, (pool?.maxPrefixes ?? defaultAffixCap) + prefixCapDelta),
    maxSuffixes: Math.max(0, (pool?.maxSuffixes ?? defaultAffixCap) + suffixCapDelta),
  };
}

/** Returns standard Artificer's Orb max Rune/Soul Core sockets for the class (null if unknown). */
function maxArtificerSocketsForClass(itemClass?: string, baseType?: string): number | null {
  if (isJewelItem(itemClass, baseType)) return 0;
  const rawClass = itemClass?.trim() || (baseType?.trim() ? resolveBundledModPool(baseType)?.itemClass ?? "" : "");
  if (!rawClass) return null;
  const canon = normalizeEssenceItemClass(rawClass);
  return maxSocketsForClass(canon, rawClass);
}

function normalizeRuneApostrophes(text: string): string {
  return text.replace(/[\u2018\u2019`]/g, "'");
}

function findInfluenceRuneSpec(text: string): RuneInfluenceSpec | null {
  const t = normalizeRuneApostrophes(text).toLowerCase();
  return RUNE_INFLUENCE_SPECS.find((r) => t.includes(r.runeName.toLowerCase())) ?? null;
}

function findAldurRuneSpec(text: string): AldurTransformSpec | null {
  const t = normalizeRuneApostrophes(text).toLowerCase();
  return ALDUR_TRANSFORM_RUNES.find((r) => t.includes(r.runeName.toLowerCase())) ?? null;
}

function findStructuralRuneSpec(text: string): StructuralCraftingRuneSpec | null {
  const t = normalizeRuneApostrophes(text).toLowerCase();
  return (
    STRUCTURAL_CRAFTING_RUNES.find(
      (r) => r.runeName !== "Astrid's Creativity" && t.includes(r.runeName.toLowerCase()),
    ) ?? null
  );
}

/** Parses a free-text action ("Perfect Essence of Haste + Omen of Dextral Crystallisation") into a step with its action key. */
export function actionKeys(step: CraftStep): {
  keys: string[];
  essence?: EssenceSpec;
  alloy?: AlloySpec;
  liquidEmotion?: LiquidEmotionSpec;
  fluxName?: string;
  forgemark?: ForgemarkSpec;
  bloodvial?: BloodvialSpec;
  influenceRune?: RuneInfluenceSpec;
  aldurRune?: AldurTransformSpec;
  structuralRune?: StructuralCraftingRuneSpec;
  forgemarkCount?: number;
  bloodvialCount?: number;
  hasReforge?: boolean;
} {
  const text = stripQuotedTargets(step.action);
  const essence = findEssence(text);
  if (essence) return { keys: [`essence:${essence.mechanism}`], essence };

  const alloy = findAlloy(text);
  if (alloy) return { keys: ["alloy:rare_replace"], alloy };

  const liquidEmotion = findLiquidEmotion(text);
  if (liquidEmotion) return { keys: ["liquid:rare_replace"], liquidEmotion };

  const base = text.replace(SLASH_OMEN_RE, "").replace(OMEN_RE, "");

  if (/\b(?:3[-\s]*to[-\s]*1(?:\s+reforging)?(?:\s+bench)?|forgemaster'?s?\s+bench)\b/i.test(base)) {
    return { keys: ["bench:reforge_3_to_1"] };
  }
  if (/\b(?:expedition\s+)?recombin(?:ator|ation|ate|e|ing)\b/i.test(base)) {
    return { keys: ["bench:recombinator"] };
  }

  const segments = base
    .split(/\s*(?:\+|,|;|&|\band\b)\s*/i)
    .map((s) => s.trim())
    .filter(Boolean);

  let forgemark: ForgemarkSpec | undefined;
  let forgemarkTier: string | undefined;
  let forgemarkCount = 0;
  let bloodvial: BloodvialSpec | undefined;
  let bloodvialCount = 0;

  for (const seg of segments) {
    const multM = seg.match(/^(\d+)\s*[x×]\s+/i);
    const mult = multM ? Math.max(1, Number(multM[1])) : 1;
    const fm = findForgemark(seg);
    const genericFm = fm ? null : seg.match(/\b(upgrading|standard|greater|perfect)?\s*forgemark\b/i);
    const bv = findBloodvial(seg);
    const genericBv = !bv && /\bbloodvial\b/i.test(seg);

    if (fm || genericFm) {
      if (fm && !forgemark) forgemark = fm;
      if (!forgemarkTier) forgemarkTier = fm ? fm.tier : (genericFm![1] ?? "standard").toLowerCase();
      forgemarkCount += mult;
    }
    if (bv || genericBv) {
      if (bv && !bloodvial) bloodvial = bv;
      bloodvialCount += mult;
    }
  }

  const hasReforge = /\breforg(?:e|ing)\b/i.test(base);
  const conquerorKeys: string[] = [];
  if (forgemarkTier) conquerorKeys.push(`forgemark:${forgemarkTier}`);
  if (bloodvialCount > 0) conquerorKeys.push("bloodvial");
  if (hasReforge && conquerorKeys.length === 0) conquerorKeys.push("conquerors:reforge");

  if (conquerorKeys.length > 0) {
    return {
      keys: conquerorKeys,
      ...(forgemark ? { forgemark } : {}),
      ...(bloodvial ? { bloodvial } : {}),
      forgemarkCount,
      bloodvialCount,
      hasReforge,
    };
  }

  if (
    /\b(?:overwrite|replace|remove|unsocket|swap(?:\s+out)?|over)\b.*\bastrid'?s?\s+creativity\b|\bastrid'?s?\s+creativity\b.*\b(?:overwrit|replac|remov|swap)|\b(?:overwrite|replace)\s+(?:socketed\s+)?(?:rune|soul\s+core)\b/i.test(
      base,
    )
  ) {
    return { keys: ["rune:astrid_overwrite"] };
  }
  if (/\bastrid'?s?\s+creativity\b/i.test(base)) {
    return { keys: ["rune:astrid_creativity"] };
  }

  const influenceRune = findInfluenceRuneSpec(base);
  if (influenceRune) {
    return { keys: ["rune:influence"], influenceRune };
  }
  const aldurRune = findAldurRuneSpec(base);
  if (aldurRune) {
    return { keys: ["rune:aldur_transform"], aldurRune };
  }
  const structuralRune = findStructuralRuneSpec(base);
  if (structuralRune) {
    if (structuralRune.runeName === "Serle's Triumph") {
      return { keys: ["rune:serle_triumph"], structuralRune };
    }
    if (structuralRune.runeName === "Cadigan's Epiphany") {
      return { keys: ["rune:cadigan_epiphany"], structuralRune };
    }
    if (structuralRune.runeName === "Masterwork Rune") {
      return { keys: ["rune:masterwork"], structuralRune };
    }
    if (structuralRune.runeName === "Aldur's Legacy") {
      return { keys: ["rune:aldurs_legacy"], structuralRune };
    }
  }

  const fluxM = base.match(/\b((?:blazing|chilling|crackling|void|perfect)\s+flux)\b/i);
  if (fluxM) {
    const fluxName = fluxM[1]!.replace(/\b\w/g, (c) => c.toUpperCase());
    return { keys: ["orb:flux"], fluxName };
  }

  if (/\bhinekora'?s?\s+lock\b/i.test(base)) {
    return { keys: ["orb:lock"] };
  }

  if (/\b(?:desecrat(?:e|es|ing|ion)|(?:preserved|ancient|echoing)\s+(?:jawbone|rib|collarbone|cranium|bone))\b/i.test(base)) {
    return { keys: /\bancient\b/i.test(base) ? ["desecrate", "desecrate:ancient"] : ["desecrate"] };
  }
  for (const [re, orb] of ORB_PATTERNS) {
    if (!re.test(base)) continue;
    const tier = /perfect/i.test(base) ? "perfect" : /greater/i.test(base) ? "greater" : "";
    return { keys: tier ? [`orb:${orb}`, `orb:${orb}:${tier}`] : [`orb:${orb}`] };
  }
  if (/\bdesecrat\w*\b/i.test(base)) {
    return { keys: /\bancient\b/i.test(base) ? ["desecrate", "desecrate:ancient"] : ["desecrate"] };
  }

  const extractedOmens = extractOmens(text).map((n) => classifyOmen(n));
  if (extractedOmens.some((o) => o?.kind === "putrefaction")) {
    return { keys: ["desecrate"] };
  }
  if (extractedOmens.some((o) => o?.kind === "sanctification") || /\bsanctif(?:ication|y)\b/i.test(base)) {
    return { keys: ["omen:sanctification"] };
  }
  if (extractedOmens.some((o) => o?.kind === "corruption")) {
    return { keys: ["orb:vaal"] };
  }
  if (extractedOmens.some((o) => o?.kind === "chance")) {
    return { keys: ["orb:chance"] };
  }
  if (extractedOmens.some((o) => o?.kind === "blessed")) {
    return { keys: ["orb:divine"] };
  }
  return { keys: [] };
}

function candidates(item: CraftItemState, side?: AffixSide): ItemMod[] {
  return uniqueSlotMods(item.mods).filter((m) => !m.fractured && (!side || m.side === side || m.side === "unknown"));
}

function extractStepTargets(step: CraftStep): string[] {
  const raw =
    step.target?.trim() ||
    step.action.match(/\bfor\s+"([^"]+)"/i)?.[1]?.trim() ||
    step.action.match(/\bfor\s+'([^']+)'/i)?.[1]?.trim() ||
    "";
  if (!raw || raw === "(random mod)") return [];
  return raw
    .split(/\s+\+\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function syntheticTierFromLine(line: string, side: AffixSide): ModTierSpec {
  const nums = [...line.matchAll(/[+-]?\d+(?:\.\d+)?/g)].map((m) => Math.abs(Number(m[0])));
  const tmpl = line.replace(/\+#|[+-]?\d+(?:\.\d+)?/g, (m) => (m.startsWith("+") ? "+#" : "#"));
  return {
    id: `fractured:${line}`,
    group: `fractured:${line.toLowerCase()}`,
    name: line,
    text: tmpl,
    side,
    ilvl: 1,
    weight: 1,
    tier: 1,
    ranges: nums.length ? [{ text: tmpl, min: Math.min(...nums), max: Math.max(...nums) }] : undefined,
  };
}

/**
 * Validates one step against the item state. Returns the verdict plus the simulated item after the step
 * (unchanged when blocked). Random removals leave the state marked `uncertain`.
 */
export function validateCraftStep(
  item: CraftItemState,
  step: CraftStep,
  rules: readonly CraftingRule[] = DEFAULT_CRAFTING_RULES,
  opts: { stateless?: boolean } = {},
): { result: StepValidation; next: CraftItemState } {
  if (!step || typeof step.action !== "string" || !step.action.trim()) {
    throw new Error("Craft step must have a non-empty action string (pass a string or { action: string, omens?: string[] }).");
  }
  // Handle compound sequential steps such as "Orb of Transmutation -> Greater Essence of Haste"
  const compoundParts = step.action
    .split(/\s*->\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (compoundParts.length > 1) {
    let cur = item;
    const allOmens: string[] = [];
    const allReasons: string[] = [];
    const allRisks: StepRisk[] = [];
    const allRules: StepValidation["rules_applied"] = [];
    let deterministic = true;
    let status: StepValidation["status"] = "ok";
    for (let idx = 0; idx < compoundParts.length; idx++) {
      const sub = validateCraftStep(
        cur,
        {
          action: compoundParts[idx]!,
          ...(idx === 0 && step.omens ? { omens: step.omens } : {}),
          ...(idx === 0 && step.donorItems ? { donorItems: step.donorItems } : {}),
          ...(step.allowKeeperLoss !== undefined ? { allowKeeperLoss: step.allowKeeperLoss } : {}),
          target: step.target,
          ...(idx === compoundParts.length - 1 && step.hit_prob !== undefined ? { hit_prob: step.hit_prob } : {}),
        },
        rules,
        opts,
      );
      allOmens.push(...sub.result.omens);
      allReasons.push(...sub.result.reasons);
      allRisks.push(...sub.result.risks);
      allRules.push(...sub.result.rules_applied);
      if (!sub.result.deterministic) deterministic = false;
      if (sub.result.status === "blocked") {
        status = "blocked";
        break;
      }
      if (sub.result.status === "unrecognized" && status === "ok") {
        status = "unrecognized";
      }
      cur = sub.next;
    }
    return {
      result: {
        status,
        action: step.action,
        omens: [...new Set(allOmens)],
        reasons: allReasons,
        risks: allRisks,
        rules_applied: allRules,
        deterministic,
      },
      next: status === "blocked" ? item : cur,
    };
  }

  const resolvedMods: ItemMod[] = item.mods.map((m) =>
    m.side === "unknown"
      ? { ...m, side: inferKnownModSide(m.text, item.itemClass, item.baseType) ?? "unknown" }
      : m,
  );
  const resolvedItem: CraftItemState =
    resolvedMods.some((m, i) => m !== item.mods[i]) ? { ...item, mods: resolvedMods } : item;

  const rawExplicitOmens = (step.omens ?? []).map((n) => n.trim()).filter(Boolean);
  const rawActionOmens = extractOmens(step.action);
  const omenNames = [...new Set([...rawExplicitOmens, ...rawActionOmens])];
  const out: StepValidation = { status: "ok", action: step.action, omens: omenNames, reasons: [], risks: [], rules_applied: [], deterministic: true };
  const omens = omenNames.map((n) => classifyOmen(n));
  const {
    keys,
    essence,
    alloy,
    liquidEmotion,
    fluxName,
    forgemark,
    bloodvial,
    influenceRune,
    aldurRune,
    structuralRune,
    forgemarkCount = 0,
    bloodvialCount = 0,
    hasReforge = false,
  } = actionKeys(step);
  const isBlocked = () => (out.status as string) === "blocked";
  const block = (reason: string) => {
    out.status = "blocked";
    out.reasons.push(reason);
  };
  const warn = (text: string, severity: StepRisk["severity"] = "warn") => out.risks.push({ severity, text });
  const next: CraftItemState = { ...resolvedItem, mods: resolvedItem.mods.map((m) => ({ ...m })) };

  const removedOmens = omens.filter(
    (o): o is Omen =>
      Boolean(
        o &&
          (o.kind === "homogenising" ||
            o.kind === "homogenising_regal" ||
            o.kind === "removed_legacy" ||
            o.kind === "chaotic_removed" ||
            o.kind === "recombination" ||
            o.kind === "corruption"),
      ),
  );
  const liveOmens = getLiveCatalogOmens();
  const unlistedOmenNames = omenNames.filter((rawName, idx) => {
    const classified = omens[idx] ?? null;
    if (classified && removedOmens.includes(classified)) return false;
    return !isLiveCatalogOmen(rawName, classified, liveOmens.names);
  });
  const hasRemovedRecombinator = keys.includes("bench:recombinator");
  if (removedOmens.length > 0 || unlistedOmenNames.length > 0 || hasRemovedRecombinator) {
    if (hasRemovedRecombinator) {
      out.rules_applied.push({
        id: "bench.removed_recombinator",
        effect:
          "Expedition Recombinator was disabled in PoE 2 0.5.0 (replaced with /reclaimexpeditioninventories) and is not available in PoE 2 1.0.0.",
        verified: true,
        source: "exile-mcp built-in (PoE2 1.0.0 mechanics notes)",
      });
      block(
        "Expedition Recombinator was disabled and Omen of Recombination was removed in PoE 2 0.5.0; neither is available in PoE 2 1.0.0.",
      );
    }
    for (const ro of removedOmens) {
      const isRecomb = ro.kind === "recombination";
      const isCorruption = ro.kind === "corruption";
      const ruleId = isRecomb
        ? "omen.removed_recombination"
        : isCorruption
          ? "omen.removed_corruption"
          : ro.kind === "chaotic_removed"
            ? "omen.removed_ritual"
            : ro.kind === "removed_legacy"
              ? "omen.removed_omen"
              : "omen.removed_homogenising";
      const effect = isRecomb
        ? `${ro.name} was removed in PoE 2 0.5.0 (alongside disabling the Expedition Recombinator) and is not available in PoE 2 1.0.0.`
        : isCorruption
          ? `${ro.name} was removed from active drop pools and the Currency Exchange in PoE 2 (legacy Standard-only) and is unavailable in active 1.0 league crafting.`
          : `${ro.name} was removed / is no longer obtainable in PoE 2 1.0.0.`;
      out.rules_applied.push({
        id: ruleId,
        effect,
        verified: true,
        source: "exile-mcp built-in (PoE2 1.0.0 mechanics notes)",
      });
      block(
        isRecomb
          ? `${ro.name} was removed in PoE 2 0.5.0 (alongside disabling the Expedition Recombinator) and cannot be used in PoE 2 1.0.0.`
          : isCorruption
            ? `${ro.name} was removed from active drop pools and the Currency Exchange in PoE 2 (legacy Standard-only) and is unavailable in active 1.0 league crafting.`
            : `${ro.name} was removed / is no longer obtainable in PoE 2 1.0.0 and cannot be used.`,
      );
    }
    for (const unlistedName of unlistedOmenNames) {
      const effect = `${unlistedName} is not in the live PoE 2 1.0 league catalog (${liveOmens.league}) and cannot be validated for active crafting.`;
      out.rules_applied.push({
        id: "omen.unlisted_or_removed",
        effect,
        verified: true,
        source: "data/live-catalog-1.0.json",
      });
      block(effect);
    }
    return { result: out, next: item };
  }

  const strippedActionText = stripQuotedTargets(step.action);
  const removedPoe1Hits = REMOVED_POE1_BLOCKLIST.filter((entry) => entry.pattern.test(strippedActionText));
  if (removedPoe1Hits.length > 0) {
    for (const hit of removedPoe1Hits) {
      out.rules_applied.push({
        id: hit.id,
        effect: `${hit.effect} ${hit.replacement}`,
        verified: true,
        source: "exile-mcp built-in (PoE2 1.0.0 removed PoE1 blocklist)",
      });
      block(`${hit.label} is not available in PoE 2 1.0. ${hit.replacement}`);
    }
    return { result: out, next: item };
  }

  if (!keys.length) {
    out.status = "unrecognized";
    out.reasons.push(`Could not identify the currency/essence/forgemark in "${step.action}"; step is not validated.`);
    return { result: out, next };
  }

  // Rules from the catalog for specific essences/forgemarks, applied on top of the supplied rule set.
  const dynamic: CraftingRule[] = [];
  const covered = (cap: number) => rules.some((r) => r.maxItemLevel === cap && r.appliesTo.some((a) => keys.includes(a)));
  if (forgemark?.maxIlvl != null && !covered(forgemark.maxIlvl)) {
    dynamic.push({ id: `forgemark.${forgemark.slug}.ilvl`, appliesTo: ["*"], rarity: ["normal", "magic", "rare"], maxItemLevel: forgemark.maxIlvl, effect: `${forgemark.name} can only be used on items of item level ${forgemark.maxIlvl} or lower.`, source: "exile-mcp conquerors catalog", verified: true });
  }
  for (const o of omens) if (o?.kind === "whittling") keys.push("omen:whittling");
  const applicable = [...rules, ...dynamic].filter((r) => r.appliesTo.includes("*") || r.appliesTo.some((k) => keys.includes(k)));
  if (!applicable.length) {
    out.status = "unrecognized";
    out.reasons.push(`No crafting rule covers ${keys.join(", ")}; step is not validated.`);
    return { result: out, next };
  }

  const normRarity = String(item.rarity ?? "").toLowerCase() as ItemRarity;
  for (const r of applicable) {
    out.rules_applied.push({ id: r.id, effect: r.effect, verified: r.verified, source: r.source });
    const tag = `${r.effect} [${r.id}]`;
    if (!opts.stateless && r.rarity.length && !r.rarity.includes(normRarity)) {
      block(`${tag} Item is ${item.rarity}, needs ${r.rarity.join("/")} starting rarity.`);
    }
    if (r.maxItemLevel != null && item.ilvl > r.maxItemLevel) block(`${tag} Item level ${item.ilvl} exceeds the cap of ${r.maxItemLevel}.`);
    if (r.minModLevel != null && item.ilvl < r.minModLevel) block(`${tag} Item level ${item.ilvl} is below the minimum mod level ${r.minModLevel}.`);
  }

  if (item.corrupted || item.sanctified) block("Item is Corrupted/Sanctified; no further modification is possible.");
  if (item.mirrored) block("Item is Mirrored; it cannot be modified.");

  const canon = normalizeEssenceItemClass(item.itemClass);
  const eRule = essence?.rules.find((r) => r.allowedClasses.includes(canon));
  if (essence && !eRule && canon) block(`${essence.name} cannot be used on ${item.itemClass}.`);
  if (alloy && (item.itemClass || item.baseType) && isJewelItem(item.itemClass, item.baseType)) {
    block(`${alloy.name} cannot be used on Jewels.`);
  }
  if (liquidEmotion && (item.itemClass || item.baseType) && !isJewelItem(item.itemClass, item.baseType)) {
    block(`${liquidEmotion.name} can only be used on Jewels (cannot be used on ${item.itemClass || item.baseType}).`);
  }
  if (forgemark) {
    if (forgemark.slug === "raw-bloodstone") {
      if ((item.itemClass || item.baseType) && !isJewelItem(item.itemClass, item.baseType)) {
        block(`${forgemark.name} can only be used on Jewels (cannot be used on ${item.itemClass || item.baseType}).`);
      }
    } else if (canon && !forgemark.allowedClasses.includes(canon)) {
      block(`${forgemark.name} cannot be used on ${item.itemClass}.`);
    }
  }
  if (bloodvial) {
    const bvClass = item.itemClass?.trim() || (item.baseType?.trim() ? resolveBundledModPool(item.baseType)?.itemClass ?? "" : "");
    const bvCanon = normalizeEssenceItemClass(bvClass);
    if (bvCanon && !bloodvial.allowedClasses.includes(bvCanon)) {
      const sceptreNote =
        bvCanon === "Sceptres"
          ? " (Sceptres are ineligible — they have no Bloodforged suffix pool for Bloodvial of Komaki in PoE 2 1.0)"
          : "";
      block(`${bloodvial.name} cannot be used on ${item.itemClass || bvClass}${sceptreNote}.`);
    }
  }

  // Omen validation
  let omenSide: AffixSide | undefined;
  omens.forEach((o, i) => {
    if (!o) {
      out.risks.push({ severity: "warn", text: `${omenNames[i]} is not a recognised omen; its effect is unverified.` });
      out.rules_applied.push({ id: "omen.unknown", effect: `${omenNames[i]} unrecognised`, verified: false, source: "validator" });
      return;
    }
    const allowedTargets = OMEN_APPLIES[o.kind];
    if (o.kind === "crystallisation") {
      const isRareEssence = Boolean(essence && essence.mechanism !== "magic_to_rare");
      if (!isRareEssence && !alloy) {
        block(`${o.name} only applies to Rare-replace Essences and Alloys (not Magic-to-Rare Essences or non-Essence actions).`);
      }
    } else if (!allowedTargets.some((t) => keys.includes(t))) {
      block(`${o.name} does not apply to this action (${allowedTargets.join("/")} only).`);
    }
    if (o.side) omenSide = o.side;
  });

  // Pairwise Omen conflict matrix: block mutually exclusive Omens and duplicate Abyssal Echoes on the same click.
  const findDupNames = (list: readonly string[]): string[] => {
    const seen = new Set<string>();
    const dups = new Set<string>();
    for (const raw of list) {
      const key = raw.trim().replace(/\s+/g, " ").toLowerCase();
      if (seen.has(key)) dups.add(raw.trim());
      else seen.add(key);
    }
    return [...dups];
  };
  for (const dup of [...new Set([...findDupNames(rawExplicitOmens), ...findDupNames(rawActionOmens)])]) {
    const dupClassified = classifyOmen(dup);
    out.rules_applied.push({
      id: "omen.duplicate",
      effect: `Duplicate ${dup} cannot be stacked on the same crafting click.`,
      verified: true,
      source: "exile-mcp built-in (PoE2 1.0.0 omen conflict matrix)",
    });
    block(
      dupClassified?.kind === "abyssal_echoes"
        ? `Duplicate ${dup} cannot be stacked on the same Desecration reveal (only 1 Omen of Abyssal Echoes applies per click).`
        : `Duplicate ${dup} cannot be activated twice on the same crafting click.`,
    );
  }

  const activeOmens = omens.filter((o): o is Omen => o !== null);
  const conflictPairs: Array<{
    check: (a: Omen, b: Omen) => boolean;
    id: string;
    reason: (a: Omen, b: Omen) => string;
  }> = [
    {
      check: (a, b) => a.kind === b.kind && Boolean(a.side && b.side && a.side !== b.side),
      id: "omen.conflict_opposite_side",
      reason: (a, b) => `${a.name} and ${b.name} are mutually exclusive (cannot target both Prefix and Suffix on the same click).`,
    },
    {
      check: (a, b) => (a.kind === "whittling" && b.kind === "erasure") || (a.kind === "erasure" && b.kind === "whittling"),
      id: "omen.conflict_whittling_erasure",
      reason: (a, b) => `${a.name} and ${b.name} conflict on the same Chaos Orb click (Whittling removes lowest modLevel while Erasure targets a side).`,
    },
    {
      check: (a, b) =>
        (a.kind === "sanctification" && b.kind === "blessed") || (a.kind === "blessed" && b.kind === "sanctification"),
      id: "omen.conflict_sanctification_blessed",
      reason: (a, b) => `${a.name} and ${b.name} conflict on the same Divine Orb click.`,
    },
    {
      check: (a, b) =>
        a.kind === "lich_desecrate" &&
        b.kind === "lich_desecrate" &&
        a.name.trim().toLowerCase() !== b.name.trim().toLowerCase(),
      id: "omen.conflict_abyssal_lineage",
      reason: (a, b) => `${a.name} and ${b.name} are mutually exclusive Abyssal lineage Omens (only 1 lineage can be guaranteed per Desecrate).`,
    },
  ];
  for (let i = 0; i < activeOmens.length; i++) {
    for (let j = i + 1; j < activeOmens.length; j++) {
      const a = activeOmens[i]!;
      const b = activeOmens[j]!;
      for (const rule of conflictPairs) {
        if (rule.check(a, b)) {
          const msg = rule.reason(a, b);
          out.rules_applied.push({
            id: rule.id,
            effect: msg,
            verified: true,
            source: "exile-mcp built-in (PoE2 1.0.0 omen conflict matrix)",
          });
          block(msg);
        }
      }
    }
  }

  if (typeof step.hit_prob === "number" && (!Number.isFinite(step.hit_prob) || step.hit_prob <= 0)) {
    block(`${step.action} has hit_prob ${step.hit_prob}; target is unreachable with this step.`);
  }

  if (isBlocked() || opts.stateless) return { result: out, next };

  const slotCheck = (side: AffixSide | undefined, what: string, targetItem: CraftItemState = resolvedItem) => {
    const c = caps(targetItem);
    const slotMods = uniqueSlotMods(targetItem.mods);
    const totalFree = c.p + c.s - slotMods.length;
    const sides: AffixSide[] = side ? [side] : ["prefix", "suffix"];
    const free = sides.map((s) => freeSlots(targetItem, s));
    const maxFree = Math.max(...free.map((f) => f[1]));
    const minFree = Math.max(...free.map((f) => f[0]));
    if (maxFree <= 0 || totalFree <= 0) {
      const msg =
        maxFree <= 0
          ? `${what} needs an open ${side ?? "affix"} slot; none is open.`
          : `${what} needs an open ${side ?? "affix"} slot; item already has ${slotMods.length}/${c.p + c.s} modifiers (none open).`;
      if (targetItem.uncertain && totalFree > 0) warn(`${msg} (earlier random removal may have freed one)`);
      else block(msg);
    } else if (minFree <= 0) warn(`Open ${side ?? "affix"} slot depends on mods whose side is unknown; paste Ctrl+Alt+C to confirm.`, "info");
  };

  const addMod = (text: string, s: ItemMod["side"], extra: Partial<ItemMod> = {}) => next.mods.push({ text, side: s, ...extra });
  const dropOneModFromNext = (m: ItemMod) => {
    if (m.groupId != null) {
      next.mods = next.mods.filter((x) => x.groupId !== m.groupId);
      return;
    }
    const exactIdx = next.mods.findIndex((x) => x.text === m.text && !x.fractured && x.side === m.side);
    if (exactIdx !== -1) {
      next.mods.splice(exactIdx, 1);
      return;
    }
    const fallbackIdx = next.mods.findIndex((x) => x.text === m.text && !x.fractured);
    if (fallbackIdx !== -1) next.mods.splice(fallbackIdx, 1);
  };
  const removeRandom = (side?: AffixSide, label = step.action) => {
    const cands = candidates(resolvedItem, side);
    if (!cands.length) {
      block(`${label} needs a non-fractured ${side ?? ""} modifier to remove; there is none.`.replace("  ", " "));
      return;
    }
    const keepers = cands.filter((m) => m.keep);
    const where = side ?? "modifier";
    if (cands.length === 1) {
      const m = cands[0]!;
      dropOneModFromNext(m);
      if (m.keep) warn(`${label} removes the only candidate '${m.text}', which is marked as a keeper (100%).`, "high");
      return;
    }
    // Drop 1 representative non-keeper, non-crafted/essence candidate so next.mods.length reflects 1 removal without dropping an existing crafted mod needed for Astrid's Creativity cap checks.
    const rep = cands.find((m) => !m.keep && !m.crafted && !m.essence) ?? cands.find((m) => !m.keep) ?? cands[0]!;
    dropOneModFromNext(rep);
    out.deterministic = false;
    next.uncertain = true;
    for (const k of keepers) warn(`${label} removes a random ${where}: ${pct(1 / cands.length)} chance to remove '${k.text}'`, "high");
    if (!keepers.length) warn(`${label} removes a random ${where} (${cands.length} candidates); the resulting state is uncertain.`, "info");
  };

  const k = keys[0]!;
  const pool =
    (resolvedItem.baseType?.trim() ? resolveBundledModPool(resolvedItem.baseType) : null) ??
    (resolvedItem.itemClass ? resolveBundledModPool(resolvedItem.itemClass) : null);
  const stepTargets = extractStepTargets(step);
  const fracturedMods = uniqueSlotMods(resolvedItem.mods).filter((m) => m.fractured);
  const fracturedGroups = new Set<string>();
  const unpooledFracturedTiers: ModTierSpec[] = [];
  for (const fm of fracturedMods) {
    const ft = pool ? matchModLineToTier(fm.text, pool.tiers) : undefined;
    if (ft) fracturedGroups.add(ft.group.toLowerCase());
    else unpooledFracturedTiers.push(syntheticTierFromLine(fm.text, fm.side === "unknown" ? "prefix" : fm.side));
  }

  const getModExclusiveFamilies = (m: ItemMod): string[] => {
    if (!pool) return [];
    const direct = matchModLineToTier(m.text, pool.tiers);
    const matchedTiers: ModTierSpec[] = direct
      ? [direct]
      : m.text.includes(" / ")
        ? m.text
            .split(" / ")
            .map((part) => matchModLineToTier(part.trim(), pool.tiers))
            .filter((t): t is ModTierSpec => Boolean(t))
        : [];
    const fams: string[] = [];
    for (const t of matchedTiers) {
      for (const f of t.families ?? []) {
        if (EXCLUSIVE_MOD_FAMILIES.has(f.toLowerCase())) fams.push(f);
      }
    }
    return fams;
  };

  const buildBlockedExclusiveFamilies = (explicitlyRemoved: ReadonlySet<ItemMod>) => {
    const blockedFams = new Map<string, { family: string; modText: string }>();
    for (const m of uniqueSlotMods(resolvedItem.mods)) {
      if (explicitlyRemoved.has(m)) continue;
      for (const fam of getModExclusiveFamilies(m)) {
        const key = fam.toLowerCase();
        if (!blockedFams.has(key)) blockedFams.set(key, { family: fam, modText: m.text });
      }
    }
    return blockedFams;
  };

  const checkPoolTargetReachability = () => {
    if (!stepTargets.length) return;
    const isAdditive = k === "orb:augment" || k === "orb:exalt" || k === "desecrate";
    const erasureOmen = omens.find((o) => o?.kind === "erasure");
    const wantInfluence = k === "desecrate" ? "Desecrated" : "Base";
    const minModLevel = Math.max(0, ...applicable.map((r) => r.minModLevel ?? 0), forgemark?.minModLevel ?? 0, bloodvial?.minModLevel ?? 0);
    const c = caps(resolvedItem);
    const allowedSides = new Set<AffixSide>();
    const explicitlyRemoved = new Set<ItemMod>();
    if (k === "bloodvial") {
      allowedSides.add("suffix");
    } else if (k === "desecrate") {
      const hasPutrefaction = omens.some((x) => x?.kind === "putrefaction");
      const slotTotal = uniqueSlotMods(resolvedItem.mods).length;
      const isFullItem =
        !resolvedItem.uncertain &&
        (c.p + c.s - slotTotal <= 0 || (freeSlots(resolvedItem, "prefix")[1] <= 0 && freeSlots(resolvedItem, "suffix")[1] <= 0));
      if (hasPutrefaction) {
        if (c.p > 0) allowedSides.add("prefix");
        if (c.s > 0) allowedSides.add("suffix");
        for (const m of uniqueSlotMods(resolvedItem.mods)) {
          if (!m.fractured) explicitlyRemoved.add(m);
        }
      } else if (isFullItem && !resolvedItem.mods.some((m) => m.desecrated)) {
        const remCands = candidates(resolvedItem, omenSide);
        if (remCands.length === 1) explicitlyRemoved.add(remCands[0]!);
        if (omenSide) {
          if (candidates(resolvedItem, omenSide).length > 0) allowedSides.add(omenSide);
        } else {
          for (const s of ["prefix", "suffix"] as const) {
            if (candidates(resolvedItem, s).length > 0) allowedSides.add(s);
          }
        }
      } else if (omenSide) {
        if (resolvedItem.uncertain || freeSlots(resolvedItem, omenSide)[1] > 0) allowedSides.add(omenSide);
      } else {
        for (const s of ["prefix", "suffix"] as const) {
          if (resolvedItem.uncertain || freeSlots(resolvedItem, s)[1] > 0) allowedSides.add(s);
        }
      }
    } else if (k === "orb:exalt" && omenSide) {
      if (resolvedItem.uncertain || freeSlots(resolvedItem, omenSide)[1] > 0) allowedSides.add(omenSide);
    } else if (isAdditive) {
      for (const s of ["prefix", "suffix"] as const) {
        if (resolvedItem.uncertain || freeSlots(resolvedItem, s)[1] > 0) allowedSides.add(s);
      }
    } else if (k === "orb:regal") {
      const rareItem: CraftItemState = { ...resolvedItem, rarity: "rare" };
      for (const s of ["prefix", "suffix"] as const) {
        if (resolvedItem.uncertain || freeSlots(rareItem, s)[1] > 0) allowedSides.add(s);
      }
    } else if (k === "orb:chaos") {
      const whittlingOmen = omens.find((o) => o?.kind === "whittling");
      const allSideCands = candidates(resolvedItem, erasureOmen?.side);
      if (whittlingOmen) {
        const candsLvl = allSideCands.filter((m) => m.modLevel != null).sort((a, b) => a.modLevel! - b.modLevel!);
        if (candsLvl.length && candsLvl.length === allSideCands.length && candsLvl[0]!.modLevel !== candsLvl[1]?.modLevel) {
          explicitlyRemoved.add(candsLvl[0]!);
        } else if (allSideCands.length === 1) {
          explicitlyRemoved.add(allSideCands[0]!);
        }
      } else if (allSideCands.length === 1) {
        explicitlyRemoved.add(allSideCands[0]!);
      }
      if (erasureOmen?.side) {
        const remSide = erasureOmen.side;
        const otherSide: AffixSide = remSide === "prefix" ? "suffix" : "prefix";
        const otherFull = !resolvedItem.uncertain && freeSlots(resolvedItem, otherSide)[1] <= 0;
        if (otherFull) {
          allowedSides.add(remSide);
        } else {
          if (c.p > 0 && (resolvedItem.uncertain || freeSlots(resolvedItem, "prefix")[1] > 0 || candidates(resolvedItem, "prefix").length > 0)) {
            allowedSides.add("prefix");
          }
          if (c.s > 0 && (resolvedItem.uncertain || freeSlots(resolvedItem, "suffix")[1] > 0 || candidates(resolvedItem, "suffix").length > 0)) {
            allowedSides.add("suffix");
          }
        }
      } else {
        if (c.p > 0 && (resolvedItem.uncertain || freeSlots(resolvedItem, "prefix")[1] > 0 || candidates(resolvedItem, "prefix").length > 0)) {
          allowedSides.add("prefix");
        }
        if (c.s > 0 && (resolvedItem.uncertain || freeSlots(resolvedItem, "suffix")[1] > 0 || candidates(resolvedItem, "suffix").length > 0)) {
          allowedSides.add("suffix");
        }
      }
    } else {
      if (c.p > 0) allowedSides.add("prefix");
      if (c.s > 0) allowedSides.add("suffix");
    }

    const blockedExclusiveFamilies = buildBlockedExclusiveFamilies(explicitlyRemoved);

    const targetFailures: string[] = [];
    let anyReachable = false;
    for (const subTarget of stepTargets) {
      if (k === "bloodvial" && BLOODFORGED_KNOWN_MODS.some((bm) => bm.toLowerCase().includes(subTarget.toLowerCase()) || subTarget.toLowerCase().includes(bm.toLowerCase()))) {
        anyReachable = true;
        continue;
      }
      const hitsUnpooledFractured = unpooledFracturedTiers.some((ft) => matchesTargetMod(ft, subTarget, { ignoreMinNumeric: true }));
      if (hitsUnpooledFractured) {
        targetFailures.push(`"${subTarget}" is already present as a fractured modifier`);
        continue;
      }
      if (!pool) {
        anyReachable = true;
        continue;
      }
      const allMatching = pool.tiers.filter((t) => matchesTargetMod(t, subTarget));
      if (allMatching.length === 0) {
        const baseHint =
          !resolvedItem.baseType?.trim() && /\(BASE\)$/i.test(pool.itemClass)
            ? " (pass item.baseType, e.g. 'Ancestral Tiara', to resolve subtype-specific mod pools)"
            : "";
        targetFailures.push(`"${subTarget}" has 0 matching tiers in the ${pool.itemClass} mod pool${baseHint}`);
        continue;
      }
      const activeInfluences = resolvedItem.activeInfluences ?? [];
      const activeInfSet = new Set(activeInfluences.map((inf) => inf.toLowerCase()));
      const activePool = activatePoolInfluences(pool, activeInfluences);
      const activeMatching = activePool.tiers.filter((t) => matchesTargetMod(t, subTarget));
      const infMatching = activeMatching.filter((t) => !t.influence || t.influence === wantInfluence);
      if (infMatching.length === 0) {
        if (wantInfluence === "Base") {
          const runeInfMatches = allMatching.filter((t) => isRuneInfluence(t.influence) && !activeInfSet.has(t.influence.toLowerCase()));
          if (runeInfMatches.length > 0) {
            const eligibleRuneTiers = runeInfMatches.filter((t) => t.ilvl <= item.ilvl && t.weight > 0);
            const chosenPool = eligibleRuneTiers.length > 0 ? eligibleRuneTiers : runeInfMatches;
            chosenPool.sort((a, b) => b.weight - a.weight || a.ilvl - b.ilvl);
            const chosenInf = chosenPool[0]!.influence!;
            const runeSpec = getRuneForInfluence(chosenInf)!;
            targetFailures.push(
              `"${subTarget}" requires socketing ${runeSpec.runeName} (${runeSpec.influence}) first`,
            );
            continue;
          }
        }
        targetFailures.push(`"${subTarget}" cannot roll with ${step.action} (Desecrated/non-base mod only)`);
        continue;
      }
      const sideMatching = infMatching.filter((t) => allowedSides.has(t.side));
      if (sideMatching.length === 0) {
        if (allowedSides.size > 0) {
          targetFailures.push(`"${subTarget}" cannot roll on the allowed/open affix side (${[...allowedSides].join("/")})`);
        }
        continue;
      }
      const levelMatching = sideMatching.filter((t) => t.weight > 0 && t.ilvl <= item.ilvl && t.ilvl >= minModLevel);
      if (levelMatching.length === 0) {
        targetFailures.push(`"${subTarget}" has 0 reachable tiers at ilvl ${item.ilvl} (minModLevel ${minModLevel})`);
        continue;
      }
      const nonFracturedMatching = levelMatching.filter((t) => !fracturedGroups.has(t.group.toLowerCase()));
      if (nonFracturedMatching.length === 0) {
        targetFailures.push(`mod group for "${subTarget}" is already present as a fractured modifier`);
        continue;
      }
      const nonExclusiveMatching = nonFracturedMatching.filter(
        (t) => !t.families?.some((f) => blockedExclusiveFamilies.has(f.toLowerCase())),
      );
      if (nonExclusiveMatching.length === 0) {
        const famHit = nonFracturedMatching
          .flatMap((t) => t.families ?? [])
          .map((f) => blockedExclusiveFamilies.get(f.toLowerCase()))
          .find((x): x is { family: string; modText: string } => Boolean(x));
        targetFailures.push(
          `"${subTarget}" conflicts with exclusive mod family ${famHit?.family ?? "IncreaseSocketedGemLevel"} already occupied by "${famHit?.modText ?? "existing modifier"}"`,
        );
        continue;
      }
      anyReachable = true;
    }

    if (!anyReachable && targetFailures.length > 0) {
      block(`${step.action} cannot roll target: ${targetFailures.join("; ")}.`);
    }
  };

  const isUpgradingForgemarkOnly = keys.length === 1 && k === "forgemark:upgrading";
  const isPoolRollAction =
    !isUpgradingForgemarkOnly &&
    (k === "orb:transmute" ||
      k === "orb:augment" ||
      k === "orb:regal" ||
      k === "orb:alchemy" ||
      k === "orb:exalt" ||
      k === "orb:chaos" ||
      k === "desecrate" ||
      k === "bloodvial" ||
      k.startsWith("forgemark:"));

  if (isPoolRollAction) checkPoolTargetReachability();

  const hasForgemarkKey = keys.some((x) => x.startsWith("forgemark:"));
  const hasBloodvialKey = keys.includes("bloodvial");
  const hasConquerorsReforge = keys.includes("conquerors:reforge") || hasReforge;

  if (k === "orb:transmute" || k === "orb:alchemy") {
    next.rarity = k === "orb:transmute" ? "magic" : "rare";
    for (let i = 0; i < (k === "orb:transmute" ? 1 : 4); i++) addMod(step.target ?? "(random mod)", "unknown");
    out.deterministic = false;
  } else if (k === "orb:augment" || k === "orb:regal" || k === "orb:exalt") {
    const exaltOmen = omens.find((o) => o?.kind === "exalt");
    const greaterExaltOmen = k === "orb:exalt" ? omens.find((o) => o?.kind === "greater_exaltation") : undefined;
    const side = exaltOmen?.side ?? omenSide;
    if (k !== "orb:regal") slotCheck(side, step.action);
    if (k === "orb:regal") next.rarity = "rare";
    if (greaterExaltOmen) {
      const c = caps(resolvedItem);
      const free = c.p + c.s - uniqueSlotMods(resolvedItem.mods).length;
      if (free < 2) {
        block(`${greaterExaltOmen.name} adds 2 modifiers on the next Exalted Orb; item has only ${Math.max(0, free)} open affix slot(s).`);
      } else if (side) {
        const [minSideFree, maxSideFree] = freeSlots(resolvedItem, side);
        if (maxSideFree < 2) {
          const msg = `${greaterExaltOmen.name} + ${exaltOmen?.name ?? `${side} Exaltation`} adds 2 ${side} modifiers on the next Exalted Orb; item has only ${Math.max(0, maxSideFree)} open ${side} slot(s).`;
          if (resolvedItem.uncertain) warn(`${msg} (earlier random removal may have freed one)`);
          else block(msg);
        } else if (minSideFree < 2) {
          warn(`Two open ${side} slots for ${greaterExaltOmen.name} depend on mods whose side is unknown; paste Ctrl+Alt+C to confirm.`, "info");
        }
        if (!isBlocked()) {
          addMod(step.target ?? "(random mod)", side);
          addMod(step.target ?? "(random mod)", side);
        }
      } else {
        addMod(step.target ?? "(random mod)", "unknown");
        addMod(step.target ?? "(random mod)", "unknown");
      }
    } else {
      addMod(step.target ?? "(random mod)", side ?? "unknown");
    }
    out.deterministic = false;
  } else if (k === "orb:annul") {
    const lightOmen = omens.find((x) => x?.kind === "light");
    if (lightOmen) {
      const desCands = uniqueSlotMods(resolvedItem.mods).filter((m) => m.desecrated && !m.fractured);
      if (!desCands.length) {
        block("Omen of Light + Orb of Annulment requires a Desecrated modifier to remove; none is present.");
      } else if (desCands.length === 1) {
        dropOneModFromNext(desCands[0]!);
        out.deterministic = true;
      } else {
        dropOneModFromNext(desCands.find((m) => !m.keep) ?? desCands[0]!);
        out.deterministic = false;
        next.uncertain = true;
        warn(`Omen of Light + Orb of Annulment removes a random Desecrated modifier (${desCands.length} candidates).`, "info");
      }
    } else {
      const o = omens.find((x) => x?.kind === "annul");
      const annulCands = candidates(resolvedItem, o?.side);
      const vulnerableMarks = annulCands.filter((m) => FORGEMARK_OR_BLOODMARK_MOD_RE.test(m.text));
      removeRandom(o?.side, o ? `${step.action}` : "Orb of Annulment");
      if (!isBlocked() && vulnerableMarks.length > 0) {
        const names = vulnerableMarks.map((m) => `'${m.text}'`).join(", ");
        warn(
          `Orb of Annulment can hit and remove the Bloodvial/Forgemark modifier itself (${names}, ${pct(vulnerableMarks.length / annulCands.length)} chance) — Forgemarks and Bloodvials are NOT immune to annulment.`,
          "high",
        );
      }
    }
  } else if (k === "orb:chaos") {
    const w = omens.find((x) => x?.kind === "whittling");
    const e = omens.find((x) => x?.kind === "erasure");
    const side = e?.side;
    const allSideCands = candidates(resolvedItem, side);
    const cands = allSideCands.filter((m) => m.modLevel != null).sort((a, b) => a.modLevel! - b.modLevel!);
    if (w && cands.length && cands.length === allSideCands.length) {
      const lowestLvl = cands[0]!.modLevel!;
      const lowestMods = cands.filter((m) => m.modLevel === lowestLvl);
      const keeperLowest = lowestMods.filter((m) => m.keep);
      if (keeperLowest.length > 0 && !step.allowKeeperLoss) {
        const keeperDesc = keeperLowest.map((m) => `'${m.text}'`).join(", ");
        const isUnique = lowestMods.length === 1;
        out.rules_applied.push({
          id: "omen.whittling_keeper_guard",
          effect: isUnique
            ? `Blocked Omen of Whittling + Chaos Orb because keeper modifier ${keeperDesc} is the unique lowest modLevel (${lowestLvl}) and is guaranteed to be deleted.`
            : `Blocked Omen of Whittling + Chaos Orb because keeper modifier(s) ${keeperDesc} tie for the lowest modLevel (${lowestLvl}) and are eligible to be deleted (${keeperLowest.length}-in-${lowestMods.length}).`,
          verified: true,
          source: "exile-mcp built-in (PoE2 1.0.0 keeper protection)",
        });
        block(
          isUnique
            ? `Omen of Whittling + Chaos Orb is blocked: keeper modifier ${keeperDesc} is the unique lowest modLevel (${lowestLvl}) and is guaranteed to be removed (pass allowKeeperLoss: true to override).`
            : `Omen of Whittling + Chaos Orb is blocked: keeper modifier(s) ${keeperDesc} tie for the lowest modLevel (${lowestLvl}; ${keeperLowest.length}-in-${lowestMods.length} chance to delete a keeper; pass allowKeeperLoss: true to override).`,
        );
      } else if (lowestMods.length === 1) {
        const m = lowestMods[0]!;
        dropOneModFromNext(m);
        if (m.keep) warn(`Omen of Whittling removes the lowest-level modifier '${m.text}', which is a keeper (100%, allowKeeperLoss override).`, "high");
        addMod(step.target ?? "(random mod)", "unknown");
      } else {
        removeRandom(side, step.action);
        if (!isBlocked()) addMod(step.target ?? "(random mod)", "unknown");
      }
    } else if (w && allSideCands.length === 1 && allSideCands[0]!.keep && !step.allowKeeperLoss) {
      const m = allSideCands[0]!;
      block(
        `Omen of Whittling + Chaos Orb is blocked: keeper modifier '${m.text}' is the only non-fractured modifier and is guaranteed to be removed (pass allowKeeperLoss: true to override).`,
      );
    } else {
      removeRandom(side, w || e ? step.action : "Chaos Orb");
      if (!isBlocked()) addMod(step.target ?? "(random mod)", "unknown");
    }
    out.deterministic = false;
  } else if (k === "orb:fracture") {
    if (resolvedItem.mods.some((m) => m.fractured)) {
      block("Item already has a Fractured modifier; Fracturing Orb cannot be used again.");
    } else {
      const fracturable = uniqueSlotMods(resolvedItem.mods).filter((m) => !m.desecrated && !m.fractured);
      if (fracturable.length < 4) {
        block(`Fracturing Orb requires at least 4 non-Desecrated modifiers (item has ${fracturable.length}).`);
      } else {
        out.deterministic = false;
        next.uncertain = true;
        warn(`Fracturing Orb locks 1 random modifier out of ${fracturable.length} fracturable modifiers (${pct(1 / fracturable.length)} per mod).`, "info");
      }
    }
  } else if (k === "orb:divine" || k === "omen:sanctification") {
    const hasSanctification = k === "omen:sanctification" || omens.some((x) => x?.kind === "sanctification");
    const hasBlessed = omens.some((x) => x?.kind === "blessed");
    out.deterministic = false;
    if (hasSanctification) {
      next.corrupted = true;
      next.sanctified = true;
      warn(
        "Omen of Sanctification irreversibly Sanctifies/Corrupts the item while scaling modifier values (0.8x-1.2x) — finish all crafting, quality, and sockets first, and disable any Sanctification omen before normal Divining.",
        "warn",
      );
    } else if (hasBlessed) {
      warn(
        "Omen of the Blessed restricts this Divine Orb to rerolling implicit modifier values only (explicit modifiers remain untouched).",
        "info",
      );
    }
  } else if (k === "orb:vaal") {
    out.deterministic = false;
    next.corrupted = true;
    next.uncertain = true;
    warn(
      "Irreversible: Vaal Orb permanently Corrupts the item (no change, corruption enchantment, extra socket, or modified mods) — finish all Quality, Rune Sockets, Catalysts, and crafting beforehand.",
      "warn",
    );
  } else if (k === "orb:vaal_cultivation") {
    out.deterministic = false;
    next.corrupted = true;
    next.uncertain = true;
    if (resolvedItem.baseType && /doryani'?s\s+prototype/i.test(resolvedItem.baseType)) {
      warn("Doryani's Prototype cannot gain cultivated Lightning Resistance in PoE 2 1.0.0.", "info");
    }
    warn(
      "Irreversible: Vaal Cultivation Orb permanently Corrupts the Unique item (transforms non-Vaal Uniques into a Corrupted Unique of the same item class, or replaces up to 2 mods on Corrupted Vaal Uniques with Cultivated mods).",
      "warn",
    );
  } else if (k === "orb:chance") {
    const hasOmenOfChance = omens.some((x) => x?.kind === "chance");
    out.deterministic = false;
    next.uncertain = true;
    next.rarity = "unique";
    if (hasOmenOfChance) {
      warn("Omen of Chance prevents the Normal item from being destroyed if Orb of Chance fails to upgrade to a Unique.", "info");
    } else {
      warn("Orb of Chance destroys the Normal item on failure (high risk); activate Omen of Chance to prevent destruction.", "high");
    }
  } else if (k === "orb:artificer") {
    const maxSockets = maxArtificerSocketsForClass(resolvedItem.itemClass, resolvedItem.baseType);
    const curSockets = resolvedItem.sockets ?? 0;
    if (maxSockets === 0) {
      block(`${resolvedItem.itemClass || resolvedItem.baseType || "This item"} cannot have Rune/Soul Core sockets added by Artificer's Orb.`);
    } else if (maxSockets != null && curSockets >= maxSockets) {
      block(
        `Item already has ${curSockets}/${maxSockets} socket(s), which is the maximum Artificer's Orb socket cap for ${resolvedItem.itemClass || resolvedItem.baseType}.`,
      );
    } else {
      next.sockets = curSockets + 1;
      out.deterministic = true;
    }
  } else if (k === "bench:reforge_3_to_1") {
    const normalizeBenchItem = (d: Partial<CraftItemState>): CraftItemState => ({
      itemClass: d.itemClass ?? resolvedItem.itemClass,
      baseType: d.baseType,
      ilvl: d.ilvl ?? resolvedItem.ilvl,
      rarity: d.rarity ?? resolvedItem.rarity,
      mods: d.mods ?? [],
      corrupted: d.corrupted,
      sanctified: d.sanctified,
      mirrored: d.mirrored,
    });
    if (step.donorItems !== undefined) {
      if (step.donorItems.length !== 2 && step.donorItems.length !== 3) {
        block(`3-to-1 Reforging Bench requires 3 items of the same base type and rarity (received ${1 + step.donorItems.length}).`);
      } else {
        const items3 =
          step.donorItems.length === 2
            ? [resolvedItem, normalizeBenchItem(step.donorItems[0]!), normalizeBenchItem(step.donorItems[1]!)]
            : step.donorItems.map(normalizeBenchItem);
        if (items3.some((x) => x.corrupted || x.sanctified || x.mirrored)) {
          block("3-to-1 Reforging Bench requires 3 non-corrupted, non-mirrored items.");
        } else {
          const rarities = new Set(items3.map((x) => String(x.rarity).toLowerCase()));
          if (rarities.size > 1) {
            block(`3-to-1 Reforging Bench requires all 3 items to share the same rarity (${[...rarities].join(", ")}).`);
          } else {
            const baseNames = items3.map((x) => x.baseType?.trim().toLowerCase() ?? "");
            const anyBase = baseNames.some(Boolean);
            if (anyBase && (baseNames.some((b) => !b) || new Set(baseNames).size > 1)) {
              block("3-to-1 Reforging Bench requires all 3 items to share the exact same base type.");
            } else if (!anyBase) {
              const classes = new Set(items3.map((x) => x.itemClass.trim().toLowerCase()));
              if (classes.size > 1) {
                block("3-to-1 Reforging Bench requires all 3 items to share the same base type.");
              }
            }
          }
        }
        if (!isBlocked()) {
          next.ilvl = Math.min(...items3.map((x) => x.ilvl));
        }
      }
    } else {
      warn(
        "3-to-1 Reforging Bench (Forgemaster's Bench) requires 3 non-corrupted items of the same base type and rarity (pass 2 items in step.donorItems to validate all 3).",
        "info",
      );
    }
    if (!isBlocked()) {
      out.deterministic = false;
      next.uncertain = true;
      next.mods = [];
      next.reforgedOnce = undefined;
      next.forgemarksApplied = 0;
      next.bloodvialsApplied = 0;
      next.astridCreativity = undefined;
      next.astrid_creativity = undefined;
      next.maxCraftedMods = 1;
      next.max_crafted_mods = 1;
      warn(
        `3-to-1 Reforging Bench consumes all 3 items and produces 1 un-crafted item at minimum ilvl ${next.ilvl}.`,
        "info",
      );
    }
  } else if (k === "orb:lock") {
    out.deterministic = true;
    warn(
      "Hinekora's Lock previews the outcome of the next currency without changing the item; apply a different currency or quality/socket step to reset foresight if undesirable.",
      "info",
    );
  } else if (k === "orb:flux") {
    const nonFrac = candidates(resolvedItem);
    if (!nonFrac.length) {
      block(`${fluxName ?? "Flux"} requires at least one non-fractured modifier to transform.`);
    } else {
      out.deterministic = false;
      next.uncertain = true;
      const fluxElem = /blazing/i.test(fluxName ?? "")
        ? "Fire"
        : /chilling/i.test(fluxName ?? "")
          ? "Cold"
          : /crackling/i.test(fluxName ?? "")
            ? "Lightning"
            : /void/i.test(fluxName ?? "")
              ? "Chaos"
              : undefined;
      const hybridChaosMods = uniqueSlotMods(resolvedItem.mods).filter((m) =>
        /\b(?:fire|cold|lightning)\s+and\s+chaos\s+resistances?\b/i.test(m.text),
      );
      const matchingResMods = fluxElem
        ? uniqueSlotMods(resolvedItem.mods).filter((m) =>
            new RegExp(`\\b${fluxElem}(?:\\s+and\\s+(?:fire|cold|lightning|chaos))?\\s+resistances?\\b`, "i").test(m.text),
          )
        : [];
      const isElementalFlux = fluxElem === "Fire" || fluxElem === "Cold" || fluxElem === "Lightning";
      const extraNotes: string[] = [];
      if (isElementalFlux || hybridChaosMods.length > 0) {
        const hybridDesc =
          hybridChaosMods.length > 0
            ? ` (preserving any hybrid Chaos portion on ${hybridChaosMods.map((m) => `'${m.text}'`).join(", ")})`
            : " (preserving any hybrid Chaos portion on e.g. Fire/Cold/Lightning and Chaos Resistances)";
        extraNotes.push(
          `${fluxName ?? "Flux"} swaps the Elemental Resistance${hybridDesc} and cannot duplicate an existing matching resistance.`,
        );
      }
      if (matchingResMods.length > 0) {
        extraNotes.push(
          `Existing matching ${fluxElem} Resistance (${matchingResMods.map((m) => `'${m.text}'`).join(", ")}) cannot be duplicated.`,
        );
      }
      warn(
        `${fluxName ?? "Flux"} transforms a non-fractured modifier to the target element/tier without duplicating existing modifier types in PoE 2 1.0.0.${extraNotes.length ? ` ${extraNotes.join(" ")}` : ""}`,
        "info",
      );
    }
  } else if (k === "rune:astrid_creativity") {
    if ((resolvedItem.itemClass || resolvedItem.baseType) && isJewelItem(resolvedItem.itemClass, resolvedItem.baseType)) {
      block("Jewels do not have rune sockets; Astrid's Creativity cannot be socketed into a Jewel.");
    } else if (hasAstridSocketed(resolvedItem)) {
      block("Astrid's Creativity is Limited to 1 per item and is already socketed.");
    } else {
      next.astridCreativity = true;
      next.maxCraftedMods = Math.max(2, effectiveMaxCraftedMods(resolvedItem));
      warn(
        "Astrid's Creativity is Socket-bound (Limited to 1): raises the crafted modifier cap to 2, and cannot be overwritten while 2 crafted modifiers exist on the item.",
        "info",
      );
    }
  } else if (k === "rune:astrid_overwrite") {
    const craftedCount = uniqueSlotMods(resolvedItem.mods).filter((m) => m.crafted || m.essence).length;
    if (craftedCount >= 2) {
      block(
        "Astrid's Creativity is Socket-bound and cannot be overwritten while 2 crafted modifiers exist on the item; remove a crafted modifier first.",
      );
    } else {
      next.astridCreativity = false;
      next.astrid_creativity = false;
      next.maxCraftedMods = 1;
      next.max_crafted_mods = 1;
      warn("Removing or overwriting Astrid's Creativity lowers the crafted modifier cap back to 1.", "info");
    }
  } else if (k === "rune:influence" && influenceRune) {
    const clsCheck = `${resolvedItem.itemClass ?? ""} ${resolvedItem.baseType ?? ""}`.trim();
    const isExcludedOffhand =
      influenceRune.influence === "Destruction" &&
      /\b(?:shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|quivers?|foci|focus|rings?|amulets?|belts?|jewels?|boots?|helmets?|gloves?|body\s*armours?|grasping\s*mail)\b/i.test(
        resolvedItem.itemClass ?? "",
      );
    const maxSocks = maxArtificerSocketsForClass(resolvedItem.itemClass, resolvedItem.baseType);
    if (maxSocks === 0 || isJewelItem(resolvedItem.itemClass, resolvedItem.baseType)) {
      block(`${influenceRune.runeName} cannot be socketed into ${resolvedItem.itemClass || resolvedItem.baseType || "this item"} (no augment sockets).`);
    } else if (resolvedItem.cadiganEpiphany) {
      block(`Cadigan's Epiphany destroyed all Augment Sockets on this item; ${influenceRune.runeName} cannot be socketed.`);
    } else if (clsCheck && (isExcludedOffhand || !influenceRune.itemClassRe.test(clsCheck))) {
      block(
        `${influenceRune.runeName} (${influenceRune.influence}) is not compatible with ${resolvedItem.itemClass || resolvedItem.baseType} (requires ${influenceRune.slotGroups.join(" / ")}).`,
      );
    } else if (resolvedItem.activeInfluences?.includes(influenceRune.influence)) {
      block(`${influenceRune.runeName} (${influenceRune.influence}) is Limited to 1 per item and is already socketed.`);
    } else {
      next.activeInfluences = [...new Set([...(resolvedItem.activeInfluences ?? []), influenceRune.influence])];
      warn(
        `${influenceRune.runeName} is permanently Socket-bound (Limited to 1): consumes 1 augment socket and unlocks ${influenceRune.influence} modifiers.`,
        "info",
      );
    }
  } else if (k === "rune:aldur_transform" && aldurRune) {
    const clsCheck = `${resolvedItem.itemClass ?? ""} ${resolvedItem.baseType ?? ""}`.trim();
    const isExcludedOffhand =
      /\b(?:shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|quivers?|foci|focus|rings?|amulets?|belts?|jewels?|boots?|helmets?|gloves?|body\s*armours?|grasping\s*mail)\b/i.test(
        resolvedItem.itemClass ?? "",
      );
    const maxSocks = maxArtificerSocketsForClass(resolvedItem.itemClass, resolvedItem.baseType);
    if (maxSocks === 0 || isJewelItem(resolvedItem.itemClass, resolvedItem.baseType)) {
      block(`${aldurRune.runeName} cannot be socketed into ${resolvedItem.itemClass || resolvedItem.baseType || "this item"} (no augment sockets).`);
    } else if (resolvedItem.cadiganEpiphany) {
      block(`Cadigan's Epiphany destroyed all Augment Sockets on this item; ${aldurRune.runeName} cannot be socketed.`);
    } else if (clsCheck && (isExcludedOffhand || !aldurRune.itemClassRe.test(clsCheck))) {
      block(`${aldurRune.runeName} is only compatible with Weapons and Caster Weapons (not ${resolvedItem.itemClass || resolvedItem.baseType}).`);
    } else if (resolvedItem.aldurRune === aldurRune.runeName) {
      block(`${aldurRune.runeName} is already socketed on this item.`);
    } else {
      next.aldurRune = aldurRune.runeName;
      warn(
        `${aldurRune.runeName} is Socket-bound (consumes 1 augment socket) and transforms ALL ${aldurRune.sourceElements.join("/")} modifiers on the item into equivalent ${aldurRune.targetElement} modifiers.`,
        "warn",
      );
    }
  } else if (k === "rune:serle_triumph") {
    if ((resolvedItem.itemClass || resolvedItem.baseType) && isJewelItem(resolvedItem.itemClass, resolvedItem.baseType)) {
      block("Jewels do not have rune sockets; Serle's Triumph cannot be socketed into a Jewel.");
    } else if (resolvedItem.cadiganEpiphany) {
      block("Cadigan's Epiphany destroyed all Augment Sockets on this item; Serle's Triumph cannot be socketed.");
    } else if (resolvedItem.serleTriumph || resolvedItem.serle_triumph) {
      block("Serle's Triumph is Limited to 1 per item and is already socketed.");
    } else {
      next.serleTriumph = true;
      warn(
        "Serle's Triumph is Socket-bound (Limited to 1): grants '+1 Suffix Modifier allowed' (raises the suffix cap by 1) and consumes 1 augment socket.",
        "info",
      );
    }
  } else if (k === "rune:cadigan_epiphany") {
    const clsCheck = `${resolvedItem.itemClass ?? ""} ${resolvedItem.baseType ?? ""}`.trim();
    if (clsCheck && !/\bgloves?\b/i.test(clsCheck)) {
      block(`Cadigan's Epiphany can only be socketed into Gloves (not ${resolvedItem.itemClass || resolvedItem.baseType}).`);
    } else if (resolvedItem.cadiganEpiphany) {
      block("Cadigan's Epiphany is Limited to 1 per item and is already socketed.");
    } else {
      next.cadiganEpiphany = true;
      next.sockets = 0;
      warn(
        "Cadigan's Epiphany is Socket-bound (Limited to 1): destroys all Augment Sockets on the Gloves to create a Jewel Socket — no further Runes or Soul Cores can be socketed.",
        "warn",
      );
    }
  } else if (k === "rune:masterwork" && structuralRune) {
    if ((resolvedItem.itemClass || resolvedItem.baseType) && isJewelItem(resolvedItem.itemClass, resolvedItem.baseType)) {
      block("Jewels do not have rune sockets; Masterwork Rune cannot be used on a Jewel.");
    } else {
      warn("Masterwork Rune upgrades a socketed Rune in place.", "info");
    }
  } else if (k === "rune:aldurs_legacy" && structuralRune) {
    warn(
      "Aldur's Legacy destroys the Unique Kalguuran or Ezomyte item to create a Rune imbued with that item's power.",
      "warn",
    );
  } else if (k === "desecrate") {
    const hasPutrefaction = omens.some((x) => x?.kind === "putrefaction");
    if (hasPutrefaction) {
      out.deterministic = false;
      next.uncertain = true;
      next.corrupted = true;
      const c = caps(resolvedItem);
      const totalTargetMods = c.p + c.s;
      next.mods = Array.from({ length: Math.max(1, totalTargetMods) }, () => ({
        text: "(unrevealed desecrated mod)",
        side: "unknown" as const,
        desecrated: true,
      }));
      warn(
        "CRITICAL: Add Quality and Sockets BEFORE applying Omen of Putrefaction — it replaces modifiers with 6 unrevealed Desecrated modifiers and Corrupts the item (no further modification, socket, or quality changes afterward).",
        "warn",
      );
    } else if (resolvedItem.mods.some((m) => m.desecrated)) {
      block("Item already has a Desecrated modifier; remove it with Omen of Light + Orb of Annulment first.");
    } else {
      const nec = omens.find((x) => x?.kind === "necromancy");
      const lich = omens.find((x) => x?.kind === "lich_desecrate");
      if (
        lich &&
        canon &&
        /\b(?:helmets?|body\s*armours?|gloves?|boots?|shields?|tower\s*shields?|crest\s*shields?|targes?|bucklers?|foci|focus)\b/i.test(
          canon,
        )
      ) {
        block(`${lich.name} only applies to Weapons and Jewellery (cannot be used on Armour ${canon}).`);
      }
      const c = caps(resolvedItem);
      const slotCount = uniqueSlotMods(resolvedItem.mods).length;
      const isFullRare =
        !resolvedItem.uncertain &&
        (c.p + c.s - slotCount <= 0 || (freeSlots(resolvedItem, "prefix")[1] <= 0 && freeSlots(resolvedItem, "suffix")[1] <= 0));
      if (isFullRare) {
        const beforeRisks = out.risks.length;
        removeRandom(nec?.side, step.action);
        if (!isBlocked()) {
          if (out.risks.length === beforeRisks) {
            warn(
              `${step.action} on a full Rare item randomly removes 1 existing modifier${nec?.side ? ` (${nec.side} via ${nec.name})` : ""} and replaces it with the Desecrated modifier.`,
              "warn",
            );
          }
          addMod(step.target ?? "(desecrated mod)", nec?.side ?? "unknown", { desecrated: true });
          out.deterministic = false;
        }
      } else {
        slotCheck(nec?.side, step.action);
        addMod(step.target ?? "(desecrated mod)", nec?.side ?? "unknown", { desecrated: true });
        out.deterministic = false;
      }
    }
  } else if (hasForgemarkKey || hasBloodvialKey || hasConquerorsReforge) {
    const isUpgrading = keys.includes("forgemark:upgrading");
    const isFracturingFm = keys.some((x) => x.startsWith("forgemark:") && x !== "forgemark:upgrading");

    if (resolvedItem.reforgedOnce) {
      block("Item has already been reforged at Varric's Reforging Bench (max 1 Reforge per item); no further Forgemarks, Bloodvials, or Reforges can be applied.");
    }

    const fracturedMarkMods = fracturedMods.filter((m) => FORGEMARK_OR_BLOODMARK_MOD_RE.test(m.text));
    if (!isBlocked() && fracturedMarkMods.length > 0) {
      const hasBloodmark = fracturedMarkMods.some((m) => /\bbloodmark(?:ed)?|bloodvial\b/i.test(m.text));
      const hasForgemarkMod = fracturedMarkMods.some((m) => /\bforgemark(?:ed)?\b/i.test(m.text));
      const markLabel =
        hasBloodmark && hasForgemarkMod ? "Forgemark/Bloodmark" : hasBloodmark ? "Bloodmark" : "Forgemark";
      const modDesc = fracturedMarkMods.map((m) => `'${m.text}'`).join(", ");
      out.rules_applied.push({
        id: "forgemark.fractured_locked",
        effect:
          "Fractured Forgemark and Bloodmark modifiers are permanently locked (fractured immutability) and cannot be unveiled, revealed, or processed at Varric's Reforging Bench.",
        verified: true,
        source: "exile-mcp built-in (PoE2 1.0.0 fractured immutability)",
      });
      block(
        `Blocked due to fractured immutability: ${markLabel} modifier ${modDesc} is Fractured (permanently locked) and cannot be unveiled, revealed, or processed at Varric's Reforging Bench.`,
      );
    }

    if (!isBlocked() && isUpgrading) {
      if (
        /\b(?:fractur(?:e|ed|ing)|upgrade\s*(?:normal|magic)?\s*(?:to|->)\s*rare|normal\s*(?:->|to)\s*rare|magic\s*(?:->|to)\s*rare|randomize|replace\s+mods)\b/i.test(
          step.action,
        ) ||
        (step.target && /\bfractur/i.test(step.target))
      ) {
        block(
          "Sanguar Resin/Thread/Oil (Upgrading Forgemarks) upgrade an existing modifier by +1 tier; they do not fracture modifiers, randomize mods, or upgrade Normal/Magic items to Rare.",
        );
      } else if (uniqueSlotMods(resolvedItem.mods).length === 0) {
        block("Upgrading Forgemarks (Sanguar Resin/Thread/Oil) require at least one existing modifier to upgrade by +1 tier.");
      }
    }

    if (!isBlocked() && isFracturingFm && fracturedMods.length > 0) {
      block("Item already has a Fractured modifier; Forgemarks cannot be applied to an already-fractured item.");
    }

    const existingBloodvials = resolvedItem.bloodvialsApplied ?? 0;
    if (!isBlocked() && hasBloodvialKey && existingBloodvials + bloodvialCount > 1) {
      block("At most 1 Bloodvial can be applied per item before reforging (max 1 per item).");
    }

    const markableMods = uniqueSlotMods(resolvedItem.mods).filter((m) => !m.fractured && !m.desecrated);
    const alreadyMarked = (resolvedItem.forgemarksApplied ?? 0) + (resolvedItem.bloodvialsApplied ?? 0);
    const remainingMarkable = Math.max(0, markableMods.length - alreadyMarked);
    const newMarks = (hasForgemarkKey ? forgemarkCount : 0) + (hasBloodvialKey ? bloodvialCount : 0);

    if (!isBlocked() && newMarks > 0 && remainingMarkable < newMarks) {
      if (resolvedItem.mods.some((m) => m.desecrated) && markableMods.length === 0) {
        block("Desecrated modifiers cannot be targeted by Forgemarks or Bloodvials; no non-fractured, non-Desecrated modifiers remain.");
      } else {
        block(
          `${step.action} requires ${newMarks} distinct non-fractured, non-Desecrated modifier(s) to mark (${remainingMarkable} available).`,
        );
      }
    }

    if (!isBlocked() && hasBloodvialKey) {
      const markableSuffixes = markableMods.filter((m) => m.side === "suffix" || m.side === "unknown");
      if (markableSuffixes.length < bloodvialCount) {
        block(
          `${bloodvial?.name ?? "Bloodvial"} targets a suffix only and requires at least one non-fractured, non-Desecrated suffix modifier.`,
        );
      }
    }

    if (!isBlocked() && keys.includes("conquerors:reforge") && !hasForgemarkKey && !hasBloodvialKey && alreadyMarked === 0) {
      block("Reforge at Varric's Reforging Bench requires at least one Forgemark or Bloodvial applied to a modifier first.");
    }

    if (!isBlocked()) {
      if (hasBloodvialKey) {
        warn(
          "Bloodvials roll from an exclusive Bloodforged suffix pool (minModLevel 65) rather than standard base item suffixes.",
          "info",
        );
      }
      if (hasReforge) {
        next.reforgedOnce = true;
        next.forgemarksApplied = 0;
        next.bloodvialsApplied = 0;
        if (!isUpgrading) {
          out.deterministic = false;
          next.uncertain = true;
          const keepers = resolvedItem.mods.filter((m) => m.keep && !m.fractured);
          if (keepers.length) {
            warn(
              `${step.action} reforges marked modifiers into Fractured mods; keepers (${keepers.map((m) => `'${m.text}'`).join(", ")}) must not be marked (unverified odds).`,
              "high",
            );
          }
          out.rules_applied.push({
            id: "forgemark.lock-odds",
            effect: "Which modifiers are replaced/locked is not confirmed.",
            verified: false,
            source: "validator",
          });
        }
      } else {
        next.forgemarksApplied = (resolvedItem.forgemarksApplied ?? 0) + forgemarkCount;
        next.bloodvialsApplied = (resolvedItem.bloodvialsApplied ?? 0) + bloodvialCount;
      }
    }
  } else if (
    k === "essence:magic_to_rare" ||
    k === "essence:rare_replace" ||
    k === "essence:rare_replace_fractured" ||
    k === "alloy:rare_replace" ||
    k === "liquid:rare_replace"
  ) {
    const actionLabel = essence?.name ?? alloy?.name ?? liquidEmotion?.name ?? step.action;
    const isCraftedCurrency = Boolean(essence || alloy);
    const es: ItemMod["side"] = essence
      ? eRule && eRule.side !== "both"
        ? eRule.side
        : "unknown"
      : alloy
        ? alloy.side
        : liquidEmotion
          ? resolveLiquidEmotionSide(liquidEmotion, resolvedItem.itemClass, resolvedItem.baseType)
          : "unknown";
    const guaranteedTemplate = eRule?.templateText ?? alloy?.templateText;
    const guaranteedModText = eRule?.modText ?? alloy?.modText;
    const guaranteedModLevel = eRule?.modLevel ?? 1;
    const guaranteedRanges = eRule?.ranges ?? alloy?.ranges;

    if (guaranteedTemplate && guaranteedModText) {
      const synTier: ModTierSpec = {
        id: `crafted:${actionLabel}`,
        group: `crafted:${(essence?.family ?? alloy?.name ?? actionLabel).toLowerCase()}`,
        name: actionLabel,
        text: guaranteedTemplate,
        side: es === "unknown" ? "prefix" : es,
        ilvl: guaranteedModLevel,
        weight: 1,
        tier: 1,
        ranges: guaranteedRanges,
      };
      const poolTier = pool ? matchModLineToTier(guaranteedTemplate, pool.tiers) : undefined;
      const dupFractured =
        (poolTier && fracturedGroups.has(poolTier.group.toLowerCase())) ||
        fracturedMods.some((fm) => Boolean(matchModLineToTier(fm.text, [synTier])));
      const essExplicitlyRemoved = new Set<ItemMod>();
      if (k !== "essence:magic_to_rare") {
        const o = omens.find((x) => x?.kind === "crystallisation");
        const otherSide: AffixSide | undefined = es === "prefix" ? "suffix" : es === "suffix" ? "prefix" : undefined;
        const fullBothSidesLock =
          !o?.side &&
          !resolvedItem.uncertain &&
          es !== "unknown" &&
          otherSide !== undefined &&
          freeSlots(resolvedItem, es)[1] <= 0 &&
          freeSlots(resolvedItem, otherSide)[1] <= 0;
        const remSide = o?.side ?? (fullBothSidesLock ? es : undefined);
        const remCands = candidates(resolvedItem, remSide);
        if (remCands.length === 1) essExplicitlyRemoved.add(remCands[0]!);
      }
      const essBlockedFams = buildBlockedExclusiveFamilies(essExplicitlyRemoved);
      const conflictFam = poolTier?.families
        ?.map((f) => essBlockedFams.get(f.toLowerCase()))
        .find((x): x is { family: string; modText: string } => Boolean(x));
      if (dupFractured) {
        block(`${actionLabel} adds "${guaranteedModText}", which is already present as a fractured modifier.`);
      } else if (conflictFam) {
        block(
          `${actionLabel} adds "${guaranteedModText}", which conflicts with exclusive mod family ${conflictFam.family} already occupied by "${conflictFam.modText}".`,
        );
      } else if (stepTargets.length > 0 && !stepTargets.some((t) => matchesTargetMod(synTier, t, { ignoreMinNumeric: true }))) {
        block(`${actionLabel} guarantees "${guaranteedModText}", which does not match target "${stepTargets.join(" + ")}".`);
      }
    }

    if (!isBlocked() && isCraftedCurrency) {
      const craftedCount = uniqueSlotMods(resolvedItem.mods).filter((m) => m.crafted || m.essence).length;
      const craftedCap = effectiveMaxCraftedMods(resolvedItem);
      if (craftedCount >= craftedCap) {
        block(
          `Item already has ${craftedCount}/${craftedCap} crafted modifier(s); PoE 2 1.0 limits items to 1 crafted modifier unless Astrid's Creativity is socketed (max 2).`,
        );
      }
    }

    if (!isBlocked()) {
      if (k === "essence:magic_to_rare") {
        if (essence?.tier === "perfect") warn("Perfect Essences replace a mod and need a Rare item.");
        next.rarity = "rare";
        slotCheck(es !== "unknown" ? es : undefined, actionLabel, next);
        addMod(guaranteedModText ?? "(essence mod)", es, { essence: true, crafted: true, modLevel: eRule?.modLevel });
      } else {
        const o = omens.find((x) => x?.kind === "crystallisation");
        const otherSide: AffixSide | undefined = es === "prefix" ? "suffix" : es === "suffix" ? "prefix" : undefined;
        const fullBothSidesLock =
          !o?.side &&
          !resolvedItem.uncertain &&
          es !== "unknown" &&
          otherSide !== undefined &&
          freeSlots(resolvedItem, es)[1] <= 0 &&
          freeSlots(resolvedItem, otherSide)[1] <= 0;
        const removalSide = o?.side ?? (fullBothSidesLock ? es : undefined);
        removeRandom(removalSide, `${actionLabel}${o ? ` + ${o.name}` : ""}`);
        if (!isBlocked()) {
          if (o?.side && es !== "unknown" && o.side !== es) {
            slotCheck(es, actionLabel, resolvedItem);
          } else if (es !== "unknown" && removalSide !== es && !next.uncertain) {
            slotCheck(es, actionLabel, next);
          } else if (es !== "unknown" && removalSide !== es && freeSlots(resolvedItem, es)[1] <= 0) {
            warn(`If ${actionLabel} removes a non-${es} modifier, there will be no open ${es} slot.`, "high");
          }
          if (!isBlocked()) {
            const isFracturedOutcome =
              k === "essence:rare_replace_fractured" || Boolean(liquidEmotion?.isAncient && liquidEmotion.family === "contempt");
            addMod(guaranteedModText ?? `(${liquidEmotion ? liquidEmotion.name : alloy ? alloy.name : "essence"} mod)`, es, {
              ...(essence ? { essence: true, crafted: true, modLevel: eRule?.modLevel } : {}),
              ...(alloy ? { crafted: true } : {}),
              ...(isFracturedOutcome ? { fractured: true } : {}),
            });
          }
        }
      }
    }
  }
  if (isBlocked()) return { result: out, next: item };

  const isRuneforgedBase = Boolean(
    resolvedItem.baseType && RUNEFORGED_INTERACTION_1_0.basePrefixPattern.test(resolvedItem.baseType.trim()),
  );
  const hasBloodforgedSkillMod = resolvedItem.mods.some((m) => /^\s*Grants Skill:/i.test(m.text));
  if (isRuneforgedBase && (fracturedMods.length > 0 || hasBloodforgedSkillMod)) {
    warn(
      `Runeforged base (${resolvedItem.baseType}): Kalguuran Runeforging at Farrow's Verisium Anvil adds Runic Ward (trading off base Armour/Evasion/ES above ilvl 55) and carries un-fracture risk that can strip Fractured status${hasBloodforgedSkillMod ? " or bug/strip Bloodforged 'Grants Skill:' modifiers" : ""}.`,
      "warn",
    );
  }

  return { result: out, next };
}

export type Verdict = "valid" | "invalid" | "unverified-rules-used";

export interface SequenceValidation {
  verdict: Verdict;
  steps: Array<StepValidation & { index: number; item_after: CraftItemState }>;
  blocked: Array<{ index: number; action: string; reasons: string[] }>;
  unverified_rules: string[];
  risks: Array<StepRisk & { step: number }>;
  final_state: CraftItemState;
}

/** Simulates an ordered list of steps; a blocked step leaves the state unchanged so later steps are judged on what really holds. */
export function validateCraftSequence(
  item: CraftItemState,
  steps: Array<CraftStep | string>,
  rules: readonly CraftingRule[] = DEFAULT_CRAFTING_RULES,
): SequenceValidation {
  let state = item;
  const out: SequenceValidation["steps"] = [];
  steps.forEach((s, i) => {
    const step = typeof s === "string" ? { action: s } : s;
    if (!step || typeof step !== "object" || typeof step.action !== "string" || !step.action.trim()) {
      throw new Error(
        `poe2_craft_validate step ${i + 1} must be a non-empty string or an object with a non-empty string "action" field.`,
      );
    }
    const { result, next } = validateCraftStep(state, step, rules);
    state = next;
    out.push({ ...result, index: i + 1, item_after: next });
  });
  const blocked = out.filter((s) => s.status === "blocked").map((s) => ({ index: s.index, action: s.action, reasons: s.reasons }));
  const unverified = [...new Set(out.flatMap((s) => s.rules_applied.filter((r) => !r.verified).map((r) => r.id)))];
  const unrecognized = out.some((s) => s.status === "unrecognized");
  return {
    verdict: blocked.length ? "invalid" : unverified.length || unrecognized ? "unverified-rules-used" : "valid",
    steps: out,
    blocked,
    unverified_rules: unverified,
    risks: out.flatMap((s) => s.risks.map((r) => ({ ...r, step: s.index }))),
    final_state: state,
  };
}
