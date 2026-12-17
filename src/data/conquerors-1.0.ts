import { normalizeEssenceItemClass } from "./essences-1.0.js";

export type ForgemarkTier = "upgrading" | "standard" | "greater" | "perfect";
export type ForgemarkFamily = "iron_copper" | "hide_leather" | "gold_silver";

export interface ForgemarkSpec {
  name: string;
  slug: string;
  tier: ForgemarkTier;
  family: ForgemarkFamily;
  maxIlvl: number | null;
  minModLevel: number;
  upgradesToRare?: boolean;
  reforgesRare: boolean;
  fracturesReplacedMods: boolean;
  maxReforgesPerItem: 1;
  allowedClasses: readonly string[];
  aliases: readonly string[];
}

export interface BloodvialSpec {
  name: string;
  slug: string;
  side: "suffix";
  minModLevel: 65;
  maxPerItem: 1;
  allowedClasses: readonly string[];
  aliases: readonly string[];
}

const WEAPONS_AND_QUIVERS_CLASSES: readonly string[] = [
  "One Hand Swords",
  "Two Hand Swords",
  "One Hand Axes",
  "Two Hand Axes",
  "One Hand Maces",
  "Two Hand Maces",
  "Spears",
  "Bows",
  "Crossbows",
  "Quarterstaves",
  "Daggers",
  "Claws",
  "Flails",
  "Talismans",
  "Traps",
  "Wands",
  "Staves",
  "Sceptres",
  "Quivers",
];

const ARMOUR_AND_BELTS_CLASSES: readonly string[] = [
  "Helmets",
  "Body Armours",
  "Gloves",
  "Boots",
  "Shields",
  "Tower Shields",
  "Crest Shields",
  "Targes",
  "Bucklers",
  "Foci",
  "Belts",
];

const AMULETS_AND_RINGS_CLASSES: readonly string[] = ["Amulets", "Rings"];

const AMULETS_AND_BELTS_CLASSES: readonly string[] = ["Amulets", "Belts"];

/**
 * Conquerors of Wraeclast (PoE2 1.0) Forgemarks used at Varric's Reforging Bench.
 * Applying a Forgemark reforges selected junk mods into random Fractured modifiers (1 reforge per item).
 * Desecrated modifiers cannot be fractured and cannot be targeted for fracturing.
 */
export const FORGEMARK_CATALOG_1_0: readonly ForgemarkSpec[] = [
  // Upgrading tier (max ilvl 35, upgrades Normal/Magic -> Rare / campaign leveling)
  // Renamed in PoE2 1.0.0c: Crimson Copper -> Sanguar Resin, Crimson Leather -> Sanguar Thread, Crimson Silver -> Sanguar Oil
  {
    name: "Sanguar Resin",
    slug: "sanguar-resin",
    tier: "upgrading",
    family: "iron_copper",
    maxIlvl: 35,
    minModLevel: 0,
    upgradesToRare: true,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: WEAPONS_AND_QUIVERS_CLASSES,
    aliases: ["sanguar resin", "sanguar resin forgemark", "crimson copper", "crimson copper forgemark", "forgemark of crimson copper"],
  },
  {
    name: "Sanguar Thread",
    slug: "sanguar-thread",
    tier: "upgrading",
    family: "hide_leather",
    maxIlvl: 35,
    minModLevel: 0,
    upgradesToRare: true,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: ARMOUR_AND_BELTS_CLASSES,
    aliases: ["sanguar thread", "sanguar thread forgemark", "crimson leather", "crimson leather forgemark", "forgemark of crimson leather"],
  },
  {
    name: "Sanguar Oil",
    slug: "sanguar-oil",
    tier: "upgrading",
    family: "gold_silver",
    maxIlvl: 35,
    minModLevel: 0,
    upgradesToRare: true,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: AMULETS_AND_RINGS_CLASSES,
    aliases: ["sanguar oil", "sanguar oil forgemark", "crimson silver", "crimson silver forgemark", "forgemark of crimson silver"],
  },

  // Standard tier (max ilvl 64, minModLevel 0)
  {
    name: "Crimson Iron Forgemark",
    slug: "crimson-iron-forgemark",
    tier: "standard",
    family: "iron_copper",
    maxIlvl: 64,
    minModLevel: 0,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: WEAPONS_AND_QUIVERS_CLASSES,
    aliases: ["crimson iron", "crimson iron forgemark", "forgemark of crimson iron"],
  },
  {
    name: "Scarlet Hide Forgemark",
    slug: "scarlet-hide-forgemark",
    tier: "standard",
    family: "hide_leather",
    maxIlvl: 64,
    minModLevel: 0,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: ARMOUR_AND_BELTS_CLASSES,
    aliases: ["scarlet hide", "scarlet hide forgemark", "forgemark of scarlet hide"],
  },
  {
    name: "Vermilion Gold Forgemark",
    slug: "vermilion-gold-forgemark",
    tier: "standard",
    family: "gold_silver",
    maxIlvl: 64,
    minModLevel: 0,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: AMULETS_AND_RINGS_CLASSES,
    aliases: ["vermilion gold", "vermilion gold forgemark", "forgemark of vermilion gold"],
  },

  // Greater tier (no max ilvl cap, minModLevel 35)
  {
    name: "Sanguine Iron Forgemark",
    slug: "sanguine-iron-forgemark",
    tier: "greater",
    family: "iron_copper",
    maxIlvl: null,
    minModLevel: 35,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: WEAPONS_AND_QUIVERS_CLASSES,
    aliases: ["sanguine iron", "sanguine iron forgemark", "forgemark of sanguine iron"],
  },
  {
    name: "Incurable Hide Forgemark",
    slug: "incurable-hide-forgemark",
    tier: "greater",
    family: "hide_leather",
    maxIlvl: null,
    minModLevel: 35,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: ARMOUR_AND_BELTS_CLASSES,
    aliases: ["incurable hide", "incurable hide forgemark", "forgemark of incurable hide"],
  },
  {
    name: "Auric Gold Forgemark",
    slug: "auric-gold-forgemark",
    tier: "greater",
    family: "gold_silver",
    maxIlvl: null,
    minModLevel: 35,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: AMULETS_AND_RINGS_CLASSES,
    aliases: ["auric gold", "auric gold forgemark", "forgemark of auric gold"],
  },

  // Perfect tier (no max ilvl cap, minModLevel 50)
  {
    name: "Sovereign Iron Forgemark",
    slug: "sovereign-iron-forgemark",
    tier: "perfect",
    family: "iron_copper",
    maxIlvl: null,
    minModLevel: 50,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: WEAPONS_AND_QUIVERS_CLASSES,
    aliases: ["sovereign iron", "sovereign iron forgemark", "forgemark of sovereign iron"],
  },
  {
    name: "Undying Hide Forgemark",
    slug: "undying-hide-forgemark",
    tier: "perfect",
    family: "hide_leather",
    maxIlvl: null,
    minModLevel: 50,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: ARMOUR_AND_BELTS_CLASSES,
    aliases: ["undying hide", "undying hide forgemark", "forgemark of undying hide"],
  },
  {
    name: "Eternal Gold Forgemark",
    slug: "eternal-gold-forgemark",
    tier: "perfect",
    family: "gold_silver",
    maxIlvl: null,
    minModLevel: 50,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    allowedClasses: AMULETS_AND_RINGS_CLASSES,
    aliases: ["eternal gold", "eternal gold forgemark", "forgemark of eternal gold"],
  },
];

/**
 * Conquerors of Wraeclast (PoE2 1.0) Bloodvials.
 * Suffix-only crafting modifiers with minModLevel 65 and max 1 per item.
 */
export const BLOODVIAL_CATALOG_1_0: readonly BloodvialSpec[] = [
  {
    name: "Bloodvial of Komaki",
    slug: "bloodvial-of-komaki",
    side: "suffix",
    minModLevel: 65,
    maxPerItem: 1,
    allowedClasses: WEAPONS_AND_QUIVERS_CLASSES,
    aliases: ["komaki", "bloodvial of komaki", "bloodvial_of_komaki"],
  },
  {
    name: "Bloodvial of Eldra",
    slug: "bloodvial-of-eldra",
    side: "suffix",
    minModLevel: 65,
    maxPerItem: 1,
    allowedClasses: ARMOUR_AND_BELTS_CLASSES,
    aliases: ["eldra", "bloodvial of eldra", "bloodvial_of_eldra"],
  },
  {
    name: "Bloodvial of Rithva",
    slug: "bloodvial-of-rithva",
    side: "suffix",
    minModLevel: 65,
    maxPerItem: 1,
    allowedClasses: AMULETS_AND_RINGS_CLASSES,
    aliases: ["rithva", "bloodvial of rithva", "bloodvial_of_rithva"],
  },
  {
    name: "Bloodvial of Sevira",
    slug: "bloodvial-of-sevira",
    side: "suffix",
    minModLevel: 65,
    maxPerItem: 1,
    allowedClasses: AMULETS_AND_BELTS_CLASSES,
    aliases: ["sevira", "bloodvial of sevira", "bloodvial_of_sevira"],
  },
];

function normName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function findForgemarkByName(rawName: string): ForgemarkSpec | null {
  const norm = normName(rawName);
  if (!norm) return null;
  for (const fm of FORGEMARK_CATALOG_1_0) {
    if (normName(fm.name) === norm || fm.slug === rawName.trim().toLowerCase()) return fm;
    if (fm.aliases.some((a) => normName(a) === norm)) return fm;
  }
  return null;
}

export function findBloodvialByName(rawName: string): BloodvialSpec | null {
  const norm = normName(rawName);
  if (!norm) return null;
  for (const bv of BLOODVIAL_CATALOG_1_0) {
    if (normName(bv.name) === norm || bv.slug === rawName.trim().toLowerCase()) return bv;
    if (bv.aliases.some((a) => normName(a) === norm)) return bv;
  }
  return null;
}

const FORGEMARK_TIER_RANK: Record<ForgemarkTier, number> = {
  perfect: 4,
  greater: 3,
  standard: 2,
  upgrading: 1,
};

export function findMatchingForgemarks(itemClass: string, ilvl?: number): ForgemarkSpec[] {
  const canonical = normalizeEssenceItemClass(itemClass);
  if (!canonical) return [];
  return FORGEMARK_CATALOG_1_0.filter((fm) => {
    if (!fm.allowedClasses.includes(canonical)) return false;
    if (ilvl !== undefined && Number.isFinite(ilvl) && fm.maxIlvl !== null && ilvl > fm.maxIlvl) {
      return false;
    }
    return true;
  }).sort((a, b) => FORGEMARK_TIER_RANK[b.tier] - FORGEMARK_TIER_RANK[a.tier]);
}

export function findMatchingBloodvials(itemClass: string, ilvl?: number): BloodvialSpec[] {
  const canonical = normalizeEssenceItemClass(itemClass);
  if (!canonical) return [];
  if (ilvl !== undefined && Number.isFinite(ilvl) && ilvl < 65) return [];
  return BLOODVIAL_CATALOG_1_0.filter((bv) => bv.allowedClasses.includes(canonical));
}
