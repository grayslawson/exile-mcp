import { normalizeEssenceItemClass } from "./essences-1.0.js";

export type ForgemarkTier = "upgrading" | "standard" | "greater" | "perfect";
export type ForgemarkFamily = "iron_copper" | "hide_leather" | "gold_silver" | "bloodstone";

export interface ForgemarkSpec {
  name: string;
  slug: string;
  tier: ForgemarkTier;
  family: ForgemarkFamily;
  maxIlvl: number | null;
  minModLevel: number;
  upgradesToRare?: boolean;
  upgradesExistingModTierBy?: number;
  reforgesRare: boolean;
  fracturesReplacedMods: boolean;
  maxReforgesPerItem: 1;
  effect?: string;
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

// Sceptres have no Bloodforged suffix modifier pool in PoE 2 1.0, so Bloodvial of Komaki is ineligible on Sceptres.
const BLOODVIAL_KOMAKI_CLASSES: readonly string[] = WEAPONS_AND_QUIVERS_CLASSES.filter(
  (itemClass) => itemClass !== "Sceptres",
);

const ARMOUR_ONLY_CLASSES: readonly string[] = [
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
];

const ARMOUR_AND_BELTS_CLASSES: readonly string[] = [...ARMOUR_ONLY_CLASSES, "Belts"];

const AMULETS_AND_RINGS_CLASSES: readonly string[] = ["Amulets", "Rings"];

const AMULETS_AND_BELTS_CLASSES: readonly string[] = ["Amulets", "Belts"];

const JEWEL_CLASSES: readonly string[] = [
  "Jewels",
  "Ruby",
  "Emerald",
  "Sapphire",
  "Diamond",
  "Time-Lost Ruby",
  "Time-Lost Emerald",
  "Time-Lost Sapphire",
  "Time-Lost Diamond",
];

/**
 * Conquerors of Wraeclast (PoE2 1.0.0c) Forgemarks used at Varric's Reforging Bench.
 * Standard/Greater/Perfect Forgemarks mark selected non-fractured, non-Desecrated mods to reforge into Fractured modifiers (1 reforge per item).
 * Upgrading Forgemarks (Sanguar Resin/Thread/Oil, <= ilvl 35) upgrade a chosen existing modifier by +1 tier without randomizing, fracturing, or upgrading rarity.
 * Multiple Forgemarks + up to 1 Bloodvial may be stacked onto distinct non-fractured, non-Desecrated mods before the single Reforge.
 */
export const FORGEMARK_CATALOG_1_0: readonly ForgemarkSpec[] = [
  // Upgrading tier (max ilvl 35, upgrades a chosen existing modifier by +1 tier; does NOT upgrade Normal/Magic -> Rare, randomize, or fracture)
  // Renamed in PoE2 1.0.0c: Crimson Copper -> Sanguar Resin, Crimson Leather -> Sanguar Thread, Crimson Silver -> Sanguar Oil
  {
    name: "Sanguar Resin",
    slug: "sanguar-resin",
    tier: "upgrading",
    family: "iron_copper",
    maxIlvl: 35,
    minModLevel: 0,
    upgradesToRare: false,
    upgradesExistingModTierBy: 1,
    reforgesRare: false,
    fracturesReplacedMods: false,
    maxReforgesPerItem: 1,
    effect: "Upgrades a chosen existing modifier by +1 tier at Varric's Reforging Bench (does not upgrade Normal/Magic to Rare, randomize mods, or fracture).",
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
    upgradesToRare: false,
    upgradesExistingModTierBy: 1,
    reforgesRare: false,
    fracturesReplacedMods: false,
    maxReforgesPerItem: 1,
    effect: "Upgrades a chosen existing modifier by +1 tier at Varric's Reforging Bench (does not upgrade Normal/Magic to Rare, randomize mods, or fracture).",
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
    upgradesToRare: false,
    upgradesExistingModTierBy: 1,
    reforgesRare: false,
    fracturesReplacedMods: false,
    maxReforgesPerItem: 1,
    effect: "Upgrades a chosen existing modifier by +1 tier at Varric's Reforging Bench (does not upgrade Normal/Magic to Rare, randomize mods, or fracture).",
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

  // Jewel Forgemark (PoE2DB 13th Forgemark; Drop Level 65, Rare Jewels)
  {
    name: "Raw Bloodstone",
    slug: "raw-bloodstone",
    tier: "greater",
    family: "bloodstone",
    maxIlvl: null,
    minModLevel: 0,
    reforgesRare: true,
    fracturesReplacedMods: true,
    maxReforgesPerItem: 1,
    effect: "Drop level 65: applies a Forgemark in place of a chosen modifier on a Rare Jewel (Ruby/Emerald/Sapphire/Diamond) to reforge it into a Fractured modifier at Varric's Reforging Bench (1 reforge per item).",
    allowedClasses: JEWEL_CLASSES,
    aliases: ["raw bloodstone", "raw bloodstone forgemark", "bloodstone"],
  },
];

/**
 * Conquerors of Wraeclast (PoE2 1.0.0c) Varric's Reforging Bench stacking & legality metadata.
 * An item can only be Reforged once, and already-fractured items cannot be Forgemarked,
 * but N Forgemarks + up to 1 Bloodvial may be stacked on distinct non-fractured, non-Desecrated mods before Reforging.
 */
export const CONQUERORS_REFORGE_RULES_1_0 = {
  maxReforgesPerItem: 1,
  canStackMarksBeforeReforge: true,
  maxBloodvialsPerItem: 1,
  cannotTargetAlreadyFracturedItem: true,
  cannotTargetDesecratedMods: true,
  requiresDistinctTargetMods: true,
  note:
    "Items can only be reforged at Varric's Reforging Bench once (maxReforgesPerItem: 1) and cannot be Forgemarked once any modifier is Fractured. Before that single Reforge, N Forgemarks plus up to 1 Bloodvial (suffix-only, minModLevel 65) may be stacked onto distinct non-fractured, non-Desecrated modifiers; Reforging converts all marked modifiers simultaneously.",
} as const;

export const BLOODFORGED_TOTAL_POOL_SIZE = 70;

/**
 * Provisional approximate per-Bloodvial suffix counts summing to PoE2DB's 70 total
 * Bloodforged suffixes (individual per-vial splits are provisional estimates).
 */
export const BLOODFORGED_POOL_SIZE_BY_VIAL = {
  komaki: 20,
  eldra: 20,
  rithva: 15,
  sevira: 15,
} as const;

export const BLOODFORGED_POOL_NOTE =
  "Bloodvials (Komaki, Eldra, Rithva, Sevira) apply a suffix-only Bloodmark (max 1 per item, minModLevel 65) that reforges into an exclusive pool of 70 Bloodforged suffix modifiers (provisional approximate split: ~15–20 per vial; 5 confirmed strings mapped, remaining 65/70 pending full PoE2DB datamine) rather than standard base item suffixes.";

/**
 * Known PoE2 1.0 Bloodforged suffix modifiers (5/70 confirmed strings; remaining 65/70 pending full PoE2DB datamine).
 */
export const BLOODFORGED_KNOWN_MODS: readonly string[] = [
  "Grants Skill: Spellslinger",
  "Grants Skill: Purity of Ice",
  "+1 Charm Slot",
  "Opening Blows Leech 30% of Physical Attack Damage as Life",
  "Opening Blows Leech 30% of Physical Damage as Life",
  "Always Poison on Hit",
];

function normalizeBloodforgedText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\bphysical\s+attack\s+damage\b/g, "physical damage")
    .replace(/\s+/g, " ");
}

/**
 * Matches a target query against `BLOODFORGED_KNOWN_MODS`, tolerating `"Physical Attack Damage"` vs `"Physical Damage"`.
 */
export function matchBloodforgedKnownMod(query: string): string | null {
  const qNorm = normalizeBloodforgedText(query);
  if (!qNorm) return null;
  for (const mod of BLOODFORGED_KNOWN_MODS) {
    const mNorm = normalizeBloodforgedText(mod);
    if (mNorm === qNorm || mNorm.includes(qNorm) || qNorm.includes(mNorm)) {
      return mod;
    }
  }
  return null;
}

export const RUNEFORGED_INTERACTION_1_0 = {
  system: "Kalguuran Runeforging (Farrow's Verisium Anvil)",
  basePrefixPattern: /^Runeforged\s+/i,
  addsRunicWardAboveIlvl: 55,
  tradesOffNativeDefences: true,
  canStripFracturedStatus: true,
  canStripBloodforgedGrantedSkills: true,
  note:
    "Runeforged bases come from Kalguuran Runeforging at Farrow's Verisium Anvil (Refined Verisium + Crests), adding Runic Ward above ilvl 55 in exchange for native Armour/Evasion/Energy Shield. Runeforging an item can strip/reset Fractured status and can bug out or strip Bloodforged 'Grants Skill:' modifiers.",
} as const;

/**
 * Conquerors of Wraeclast (PoE2 1.0) Bloodvials.
 * Suffix-only crafting modifiers with minModLevel 65 and max 1 per item (roll exclusive Bloodforged suffix pool).
 */
export const BLOODVIAL_CATALOG_1_0: readonly BloodvialSpec[] = [
  {
    name: "Bloodvial of Komaki",
    slug: "bloodvial-of-komaki",
    side: "suffix",
    minModLevel: 65,
    maxPerItem: 1,
    allowedClasses: BLOODVIAL_KOMAKI_CLASSES,
    aliases: ["komaki", "bloodvial of komaki", "bloodvial_of_komaki"],
  },
  {
    name: "Bloodvial of Eldra",
    slug: "bloodvial-of-eldra",
    side: "suffix",
    minModLevel: 65,
    maxPerItem: 1,
    allowedClasses: ARMOUR_ONLY_CLASSES,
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

// ---------------------------------------------------------------------------
// Castle Siege Waystone-tier scaling (PoE 2 1.0 / Conquerors of Wraeclast)
// ---------------------------------------------------------------------------

export const CASTLE_WAYSTONE_REWARD_SCALING_STATUS = "unconfirmed" as const;

/** Waystone tier -> Atlas area/monster level for PoE 2 1.0 (64 + tier; tiers 1..16). */
export function waystoneTierAreaLevel(tier: number): number {
  const clamped = Number.isFinite(tier) ? Math.max(1, Math.min(16, Math.round(tier))) : 16;
  return 64 + clamped;
}

export interface CastleWaystoneTierRow {
  tier: number;
  /** Atlas area/monster level set by a Waystone of this tier (64 + tier). */
  areaLevel: number;
  /** The only confirmed effect of the tier on a Castle run: the area level and any ilvl affix breakpoint it unlocks. */
  confirmedEffect: string;
  /** Castle Treasury Reforging / Castle Warlord / Siege reward scaling by tier: unconfirmed in 1.0.0/1.0.0c. */
  castleRewardScaling: typeof CASTLE_WAYSTONE_REWARD_SCALING_STATUS;
}

export const CASTLE_WAYSTONE_REWARD_SCALING_DISCLOSURE =
  "Castle Siege Waystone-tier reward scaling is unconfirmed in PoE 2 1.0.0/1.0.0c: official patch notes and published community walkthroughs do not confirm that attacking a Castle with a lower-tier Waystone (e.g. T1) vs a higher-tier Waystone (e.g. T15) changes Castle Treasury Reforging currency tiers or drop rates, Castle Warlord drops, or Siege completion rewards. Waystone tier only sets the Atlas area/monster level (64 + tier), so use the highest Waystone tier your army can clear reliably as the risk-minimising choice, and do not state a T1-vs-T15 Castle reward multiplier until GGG or repeatable community data confirms one.";

const WAYSTONE_TIER_BREAKPOINTS_1_0: Readonly<Record<number, string>> = {
  1: "ilvl 65 base-affix unlocks: Boots 30%+ Movement Speed, Helmets +2 Minion/Crit, Gloves +2 Melee/Crit/Attack Speed.",
  7: "ilvl 71 affix unlocks: 40%+ Resistances and strong Belt/Armour/Ring defence tiers.",
  11: "ilvl 75 affix unlocks: +3 Skill Amulets (Spell/Minion/Proj/Melee) and top flat damage rolls on Rings/Gloves/Weapons.",
  16: "Maximum Waystone tier; no further ilvl breakpoint.",
};

/**
 * Full 16-tier Castle Waystone table. Every row carries `castleRewardScaling: "unconfirmed"`
 * on purpose: the confirmed column is limited to Atlas area level and ilvl affix breakpoints,
 * and the reward-scaling column must stay unconfirmed until GGG or repeatable community data
 * proves a Castle reward effect. See CASTLE_WAYSTONE_REWARD_SCALING_DISCLOSURE.
 */
export const CASTLE_WAYSTONE_TIER_SCALING_1_0: readonly CastleWaystoneTierRow[] = Array.from(
  { length: 16 },
  (_, index) => {
    const tier = index + 1;
    const areaLevel = waystoneTierAreaLevel(tier);
    const note = WAYSTONE_TIER_BREAKPOINTS_1_0[tier] ?? "no new ilvl breakpoint.";
    return {
      tier,
      areaLevel,
      confirmedEffect: `Area level ${areaLevel}; ${note}`,
      castleRewardScaling: CASTLE_WAYSTONE_REWARD_SCALING_STATUS,
    };
  },
);

export function castleWaystoneTierRow(tier: number): CastleWaystoneTierRow {
  const clamped = Number.isFinite(tier) ? Math.max(1, Math.min(16, Math.round(tier))) : 16;
  return CASTLE_WAYSTONE_TIER_SCALING_1_0[clamped - 1]!;
}

// ---------------------------------------------------------------------------
// Stronghold & Supplies progression priority (PoE 2 1.0 / 1.0.0c)
// ---------------------------------------------------------------------------

export interface StrongholdPriorityStep {
  order: number;
  phase: "claim" | "early" | "mid" | "late";
  action: string;
  detail: string;
}

export const STRONGHOLD_SUPPLIES_PRIORITY_1_0: readonly StrongholdPriorityStep[] = [
  {
    order: 1,
    phase: "claim",
    action: "Claim the Last Bastion and lock in one faction (Ezomyte, Maraketh or Karui)",
    detail:
      "One faction choice per league; claiming the Last Bastion starts Stronghold production immediately, so do this before farming Supplies.",
  },
  {
    order: 2,
    phase: "claim",
    action: "Place your faction's one free starting troop building immediately",
    detail:
      "Every faction has one free troop building; Stronghold troop production runs on an hourly timer from the moment the building exists, so early production compounds across the whole league.",
  },
  {
    order: 3,
    phase: "early",
    action:
      "Spend Supplies on the troop-unlock buildings and the cheap front-line/damage core that answer your next battle",
    detail:
      "Buildings cost Supplies from area/map caches (one Supply cache per normal map, three in supply-marked maps), while recruiting and upgrading troops costs Gold.",
  },
  {
    order: 4,
    phase: "mid",
    action: "Shift Supplies to production upgrades once your army covers the next fights",
    detail:
      "Hourly troop production compounds for the rest of the league; upgrade production before buying anything that does not answer the next battle.",
  },
  {
    order: 5,
    phase: "late",
    action: "Buy elite upgrade buildings only after you have a stock of the base troop",
    detail:
      "Upgrades train existing troops, so an elite building with no base troops is wasted; 1.0.0c halves endgame troop recruitment/upgrade Gold costs.",
  },
  {
    order: 6,
    phase: "late",
    action:
      "Run Atlas Recruitment Outposts for Veteran (+50% Army Power) or Elite (+100% Army Power) troops and take the map-owner Gold cache",
    detail:
      "1.0.0c adds a Gold cache for the map owner at endgame mission completion (and Verisium Alloys from Expedition Tablets).",
  },
];

export const STRONGHOLD_SUPPLY_TOTALS_COMMUNITY_REPORTED = {
  note: "Community-reported total Supply cost to finish a faction's 23 Stronghold buildings; not an official patch-note figure — estimate only.",
  ezomyte: 233175,
  maraketh: 257400,
  karui: 258000,
} as const;
