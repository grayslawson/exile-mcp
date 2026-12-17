import type { AffixSide, ModPoolSpec, ModTierSpec } from "../types.js";
import {
  getQueryTokens,
  getTierMaxRollForTokens,
  matchesTargetMod,
  normalizeTargetQuery,
  stripTierQualifier,
} from "../crafting/targetMatch.js";

export type EssenceTier = "lesser" | "normal" | "greater" | "perfect" | "corrupted";
export type EssenceMechanism = "magic_to_rare" | "rare_replace" | "rare_replace_fractured";

export interface EssenceRule {
  allowedClasses: readonly string[];
  side: AffixSide | "both";
  modLevel: number;
  modText: string;
  templateText: string;
  minRoll: number;
  maxRoll: number;
  ranges: Array<{ text: string; min: number; max: number }>;
}

export interface EssenceSpec {
  name: string;
  family: string;
  tier: EssenceTier;
  mechanism: EssenceMechanism;
  rules: readonly EssenceRule[];
}

export interface MatchedEssenceResult {
  essence: EssenceSpec;
  rule: EssenceRule;
  canonicalClass: string;
  satisfiesTargetTier: boolean;
  reason: string;
}

export interface FindMatchingEssencesInput {
  itemClass: string;
  target: string;
  pool?: ModPoolSpec;
  mechanisms?: readonly EssenceMechanism[];
  allowTierDowngrade?: boolean;
}

export interface FindMatchingEssencesResult {
  canonicalClass: string;
  exactMatches: MatchedEssenceResult[];
  budgetDowngrades: MatchedEssenceResult[];
}

const ONE_HAND_MELEE_OR_BOW = [
  "One Hand Swords",
  "One Hand Axes",
  "One Hand Maces",
  "Spears",
  "Daggers",
  "Claws",
  "Bows",
  "Flails",
] as const;

const TWO_HAND_MELEE_TRAP_XBOW = [
  "Two Hand Swords",
  "Two Hand Axes",
  "Two Hand Maces",
  "Quarterstaves",
  "Crossbows",
  "Talismans",
  "Traps",
] as const;

const MELEE_WEAPON = [
  "One Hand Swords",
  "One Hand Axes",
  "One Hand Maces",
  "Two Hand Swords",
  "Two Hand Axes",
  "Two Hand Maces",
  "Spears",
  "Quarterstaves",
  "Daggers",
  "Claws",
  "Flails",
  "Talismans",
] as const;

const RANGED_WEAPON = ["Bows", "Crossbows", "Traps"] as const;

const MARTIAL_WEAPON = [
  "One Hand Swords",
  "One Hand Axes",
  "One Hand Maces",
  "Two Hand Swords",
  "Two Hand Axes",
  "Two Hand Maces",
  "Spears",
  "Bows",
  "Quarterstaves",
  "Daggers",
  "Claws",
  "Crossbows",
  "Flails",
  "Talismans",
  "Traps",
] as const;

const SHIELDS = ["Tower Shields", "Crest Shields", "Targes", "Bucklers"] as const;
const ARMOUR_CORE = ["Helmets", "Body Armours", "Gloves", "Boots"] as const;
const ARMOUR_AND_FOCI = [...ARMOUR_CORE, ...SHIELDS, "Foci"] as const;
const ARMOUR_FOCI_JEWELLERY_BELTS = [...ARMOUR_AND_FOCI, "Rings", "Amulets", "Belts"] as const;

const ALL_EQUIPMENT = [
  ...MARTIAL_WEAPON,
  "Wands",
  "Staves",
  "Sceptres",
  "Foci",
  "Quivers",
  ...ARMOUR_CORE,
  ...SHIELDS,
  "Rings",
  "Amulets",
  "Belts",
] as const;

function makeRule(
  allowedClasses: readonly string[],
  side: AffixSide | "both",
  modLevel: number,
  modText: string,
  templateText: string,
  minRoll: number,
  maxRoll: number,
  extraRanges?: Array<{ text: string; min: number; max: number }>,
): EssenceRule {
  return {
    allowedClasses,
    side,
    modLevel,
    modText,
    templateText,
    minRoll,
    maxRoll,
    ranges: extraRanges ?? [{ text: templateText, min: minRoll, max: maxRoll }],
  };
}

/**
 * Authoritative PoE2 1.0.0 ("Conquerors of Wraeclast") 82-Essence catalog:
 * 19 tiered families (Lesser / Normal / Greater / Perfect = 76) + 6 Corrupted/special Essences.
 */
export const ESSENCE_CATALOG_1_0: readonly EssenceSpec[] = [
  // 1. Body
  {
    name: "Lesser Essence of the Body",
    family: "Body",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule([...ARMOUR_AND_FOCI, "Belts"], "prefix", 12, "+(30-39) to maximum Life", "+# to maximum Life", 30, 39),
      makeRule(["Rings", "Amulets"], "prefix", 4, "+(20-29) to maximum Life", "+# to maximum Life", 20, 29),
    ],
  },
  {
    name: "Essence of the Body",
    family: "Body",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ["Belts", "Body Armours", "Helmets", ...SHIELDS],
        "prefix",
        36,
        "+(100-119) to maximum Life",
        "+# to maximum Life",
        100,
        119,
      ),
      makeRule(["Amulets", "Boots", "Gloves", "Rings"], "prefix", 30, "+(80-99) to maximum Life", "+# to maximum Life", 80, 99),
    ],
  },
  {
    name: "Greater Essence of the Body",
    family: "Body",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ["Belts", "Body Armours", "Helmets", ...SHIELDS],
        "prefix",
        43,
        "+(120-139) to maximum Life",
        "+# to maximum Life",
        120,
        139,
      ),
      makeRule(["Amulets", "Boots", "Gloves"], "prefix", 36, "+(100-119) to maximum Life", "+# to maximum Life", 100, 119),
    ],
  },
  {
    name: "Perfect Essence of the Body",
    family: "Body",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [makeRule(["Body Armours"], "prefix", 57, "(8-10)% increased maximum Life", "#% increased maximum Life", 8, 10)],
  },

  // 2. Mind
  {
    name: "Lesser Essence of the Mind",
    family: "Mind",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ["Belts", "Boots", "Gloves", "Helmets", "Rings", "Amulets"],
        "prefix",
        12,
        "+(25-34) to maximum Mana",
        "+# to maximum Mana",
        25,
        34,
      ),
    ],
  },
  {
    name: "Essence of the Mind",
    family: "Mind",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Belts", "Boots", "Gloves", "Helmets"], "prefix", 30, "+(65-79) to maximum Mana", "+# to maximum Mana", 65, 79),
      makeRule(["Rings", "Amulets"], "prefix", 36, "+(80-89) to maximum Mana", "+# to maximum Mana", 80, 89),
    ],
  },
  {
    name: "Greater Essence of the Mind",
    family: "Mind",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Belts", "Boots", "Gloves", "Helmets"], "prefix", 36, "+(80-89) to maximum Mana", "+# to maximum Mana", 80, 89),
      makeRule(["Rings", "Amulets"], "prefix", 43, "+(90-104) to maximum Mana", "+# to maximum Mana", 90, 104),
    ],
  },
  {
    name: "Perfect Essence of the Mind",
    family: "Mind",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [makeRule(["Rings"], "prefix", 57, "(4-6)% increased maximum Mana", "#% increased maximum Mana", 4, 6)],
  },

  // 3. Enhancement
  {
    name: "Lesser Essence of Enhancement",
    family: "Enhancement",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ARMOUR_AND_FOCI,
        "prefix",
        12,
        "(27-42)% increased Armour, Evasion and Energy Shield",
        "#% increased Armour, Evasion and Energy Shield",
        27,
        42,
      ),
    ],
  },
  {
    name: "Essence of Enhancement",
    family: "Enhancement",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ARMOUR_AND_FOCI,
        "prefix",
        36,
        "(56-67)% increased Armour, Evasion and Energy Shield",
        "#% increased Armour, Evasion and Energy Shield",
        56,
        67,
      ),
    ],
  },
  {
    name: "Greater Essence of Enhancement",
    family: "Enhancement",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ARMOUR_AND_FOCI,
        "prefix",
        43,
        "(68-79)% increased Armour, Evasion and Energy Shield",
        "#% increased Armour, Evasion and Energy Shield",
        68,
        79,
      ),
    ],
  },
  {
    name: "Perfect Essence of Enhancement",
    family: "Enhancement",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(
        ["Amulets"],
        "prefix",
        57,
        "(20-30)% increased Global Armour, Evasion and Energy Shield",
        "#% increased Global Armour, Evasion and Energy Shield",
        20,
        30,
      ),
    ],
  },

  // 4. Abrasion
  {
    name: "Lesser Essence of Abrasion",
    family: "Abrasion",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 6, "Adds (4-6) to (7-11) Physical Damage", "Adds # to # Physical Damage", 4, 11, [
        { text: "Adds # to # Physical Damage", min: 4, max: 6 },
        { text: "Adds # to # Physical Damage", min: 7, max: 11 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 6, "Adds (5-8) to (9-14) Physical Damage", "Adds # to # Physical Damage", 5, 14, [
        { text: "Adds # to # Physical Damage", min: 5, max: 8 },
        { text: "Adds # to # Physical Damage", min: 9, max: 14 },
      ]),
    ],
  },
  {
    name: "Essence of Abrasion",
    family: "Abrasion",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 36, "Adds (10-15) to (18-26) Physical Damage", "Adds # to # Physical Damage", 10, 26, [
        { text: "Adds # to # Physical Damage", min: 10, max: 15 },
        { text: "Adds # to # Physical Damage", min: 18, max: 26 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 36, "Adds (13-20) to (23-34) Physical Damage", "Adds # to # Physical Damage", 13, 34, [
        { text: "Adds # to # Physical Damage", min: 13, max: 20 },
        { text: "Adds # to # Physical Damage", min: 23, max: 34 },
      ]),
    ],
  },
  {
    name: "Greater Essence of Abrasion",
    family: "Abrasion",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 48, "Adds (16-24) to (28-42) Physical Damage", "Adds # to # Physical Damage", 16, 42, [
        { text: "Adds # to # Physical Damage", min: 16, max: 24 },
        { text: "Adds # to # Physical Damage", min: 28, max: 42 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 48, "Adds (21-32) to (36-54) Physical Damage", "Adds # to # Physical Damage", 21, 54, [
        { text: "Adds # to # Physical Damage", min: 21, max: 32 },
        { text: "Adds # to # Physical Damage", min: 36, max: 54 },
      ]),
    ],
  },
  {
    name: "Perfect Essence of Abrasion",
    family: "Abrasion",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 57, "Gain (15-20)% of Damage as Extra Physical Damage", "Gain #% of Damage as Extra Physical Damage", 15, 20),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 57, "Gain (25-33)% of Damage as Extra Physical Damage", "Gain #% of Damage as Extra Physical Damage", 25, 33),
    ],
  },

  // 5. Flames
  {
    name: "Lesser Essence of Flames",
    family: "Flames",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 6, "Adds (4-6) to (7-10) Fire Damage", "Adds # to # Fire Damage", 4, 10, [
        { text: "Adds # to # Fire Damage", min: 4, max: 6 },
        { text: "Adds # to # Fire Damage", min: 7, max: 10 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 6, "Adds (5-9) to (9-15) Fire Damage", "Adds # to # Fire Damage", 5, 15, [
        { text: "Adds # to # Fire Damage", min: 5, max: 9 },
        { text: "Adds # to # Fire Damage", min: 9, max: 15 },
      ]),
    ],
  },
  {
    name: "Essence of Flames",
    family: "Flames",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 36, "Adds (20-24) to (32-37) Fire Damage", "Adds # to # Fire Damage", 20, 37, [
        { text: "Adds # to # Fire Damage", min: 20, max: 24 },
        { text: "Adds # to # Fire Damage", min: 32, max: 37 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 36, "Adds (27-34) to (41-52) Fire Damage", "Adds # to # Fire Damage", 27, 52, [
        { text: "Adds # to # Fire Damage", min: 27, max: 34 },
        { text: "Adds # to # Fire Damage", min: 41, max: 52 },
      ]),
    ],
  },
  {
    name: "Greater Essence of Flames",
    family: "Flames",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 48, "Adds (35-44) to (56-71) Fire Damage", "Adds # to # Fire Damage", 35, 71, [
        { text: "Adds # to # Fire Damage", min: 35, max: 44 },
        { text: "Adds # to # Fire Damage", min: 56, max: 71 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 48, "Adds (51-64) to (77-98) Fire Damage", "Adds # to # Fire Damage", 51, 98, [
        { text: "Adds # to # Fire Damage", min: 51, max: 64 },
        { text: "Adds # to # Fire Damage", min: 77, max: 98 },
      ]),
    ],
  },
  {
    name: "Perfect Essence of Flames",
    family: "Flames",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 57, "Gain (15-20)% of Damage as Extra Fire Damage", "Gain #% of Damage as Extra Fire Damage", 15, 20),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 57, "Gain (25-33)% of Damage as Extra Fire Damage", "Gain #% of Damage as Extra Fire Damage", 25, 33),
    ],
  },

  // 6. Ice
  {
    name: "Lesser Essence of Ice",
    family: "Ice",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 6, "Adds (3-5) to (6-9) Cold Damage", "Adds # to # Cold Damage", 3, 9, [
        { text: "Adds # to # Cold Damage", min: 3, max: 5 },
        { text: "Adds # to # Cold Damage", min: 6, max: 9 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 6, "Adds (5-8) to (8-13) Cold Damage", "Adds # to # Cold Damage", 5, 13, [
        { text: "Adds # to # Cold Damage", min: 5, max: 8 },
        { text: "Adds # to # Cold Damage", min: 8, max: 13 },
      ]),
    ],
  },
  {
    name: "Essence of Ice",
    family: "Ice",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 36, "Adds (17-20) to (26-32) Cold Damage", "Adds # to # Cold Damage", 17, 32, [
        { text: "Adds # to # Cold Damage", min: 17, max: 20 },
        { text: "Adds # to # Cold Damage", min: 26, max: 32 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 36, "Adds (23-28) to (35-43) Cold Damage", "Adds # to # Cold Damage", 23, 43, [
        { text: "Adds # to # Cold Damage", min: 23, max: 28 },
        { text: "Adds # to # Cold Damage", min: 35, max: 43 },
      ]),
    ],
  },
  {
    name: "Greater Essence of Ice",
    family: "Ice",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 48, "Adds (31-38) to (47-59) Cold Damage", "Adds # to # Cold Damage", 31, 59, [
        { text: "Adds # to # Cold Damage", min: 31, max: 38 },
        { text: "Adds # to # Cold Damage", min: 47, max: 59 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 48, "Adds (42-53) to (64-81) Cold Damage", "Adds # to # Cold Damage", 42, 81, [
        { text: "Adds # to # Cold Damage", min: 42, max: 53 },
        { text: "Adds # to # Cold Damage", min: 64, max: 81 },
      ]),
    ],
  },
  {
    name: "Perfect Essence of Ice",
    family: "Ice",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 57, "Gain (15-20)% of Damage as Extra Cold Damage", "Gain #% of Damage as Extra Cold Damage", 15, 20),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 57, "Gain (25-33)% of Damage as Extra Cold Damage", "Gain #% of Damage as Extra Cold Damage", 25, 33),
    ],
  },

  // 7. Electricity
  {
    name: "Lesser Essence of Electricity",
    family: "Electricity",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 6, "Adds 1 to (13-19) Lightning Damage", "Adds # to # Lightning Damage", 1, 19, [
        { text: "Adds # to # Lightning Damage", min: 1, max: 1 },
        { text: "Adds # to # Lightning Damage", min: 13, max: 19 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 6, "Adds (1-2) to (17-25) Lightning Damage", "Adds # to # Lightning Damage", 1, 25, [
        { text: "Adds # to # Lightning Damage", min: 1, max: 2 },
        { text: "Adds # to # Lightning Damage", min: 17, max: 25 },
      ]),
    ],
  },
  {
    name: "Essence of Electricity",
    family: "Electricity",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 36, "Adds (1-3) to (55-60) Lightning Damage", "Adds # to # Lightning Damage", 1, 60, [
        { text: "Adds # to # Lightning Damage", min: 1, max: 3 },
        { text: "Adds # to # Lightning Damage", min: 55, max: 60 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 36, "Adds (1-4) to (73-81) Lightning Damage", "Adds # to # Lightning Damage", 1, 81, [
        { text: "Adds # to # Lightning Damage", min: 1, max: 4 },
        { text: "Adds # to # Lightning Damage", min: 73, max: 81 },
      ]),
    ],
  },
  {
    name: "Greater Essence of Electricity",
    family: "Electricity",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 48, "Adds (1-6) to (85-107) Lightning Damage", "Adds # to # Lightning Damage", 1, 107, [
        { text: "Adds # to # Lightning Damage", min: 1, max: 6 },
        { text: "Adds # to # Lightning Damage", min: 85, max: 107 },
      ]),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 48, "Adds (1-8) to (117-149) Lightning Damage", "Adds # to # Lightning Damage", 1, 149, [
        { text: "Adds # to # Lightning Damage", min: 1, max: 8 },
        { text: "Adds # to # Lightning Damage", min: 117, max: 149 },
      ]),
    ],
  },
  {
    name: "Perfect Essence of Electricity",
    family: "Electricity",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "prefix", 57, "Gain (15-20)% of Damage as Extra Lightning Damage", "Gain #% of Damage as Extra Lightning Damage", 15, 20),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "prefix", 57, "Gain (25-33)% of Damage as Extra Lightning Damage", "Gain #% of Damage as Extra Lightning Damage", 25, 33),
    ],
  },

  // 8. Ruin
  {
    name: "Lesser Essence of Ruin",
    family: "Ruin",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 12, "+(4-7)% to Chaos Resistance", "+#% to Chaos Resistance", 4, 7)],
  },
  {
    name: "Essence of Ruin",
    family: "Ruin",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 24, "+(8-11)% to Chaos Resistance", "+#% to Chaos Resistance", 8, 11)],
  },
  {
    name: "Greater Essence of Ruin",
    family: "Ruin",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 44, "+(16-19)% to Chaos Resistance", "+#% to Chaos Resistance", 16, 19)],
  },
  {
    name: "Perfect Essence of Ruin",
    family: "Ruin",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(
        ["Body Armours"],
        "prefix",
        57,
        "(10-15)% of Physical Damage from Hits taken as Chaos Damage",
        "#% of Physical Damage from Hits taken as Chaos Damage",
        10,
        15,
      ),
    ],
  },

  // 9. Battle
  {
    name: "Lesser Essence of Battle",
    family: "Battle",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [makeRule(MARTIAL_WEAPON, "prefix", 14, "+(61-84) to Accuracy Rating", "+# to Accuracy Rating", 61, 84)],
  },
  {
    name: "Essence of Battle",
    family: "Battle",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [makeRule(MARTIAL_WEAPON, "prefix", 28, "+(124-167) to Accuracy Rating", "+# to Accuracy Rating", 124, 167)],
  },
  {
    name: "Greater Essence of Battle",
    family: "Battle",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [makeRule([...MARTIAL_WEAPON, "Gloves", "Quivers"], "prefix", 46, "+(237-346) to Accuracy Rating", "+# to Accuracy Rating", 237, 346)],
  },
  {
    name: "Perfect Essence of Battle",
    family: "Battle",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(ONE_HAND_MELEE_OR_BOW, "suffix", 57, "+2 to Level of all Attack Skills", "+# to Level of all Attack Skills", 2, 2),
      makeRule(TWO_HAND_MELEE_TRAP_XBOW, "suffix", 57, "+3 to Level of all Attack Skills", "+# to Level of all Attack Skills", 3, 3),
    ],
  },

  // 10. Sorcery
  {
    name: "Lesser Essence of Sorcery",
    family: "Sorcery",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Wands"], "prefix", 6, "(24-26)% more Spell Damage", "#% more Spell Damage", 24, 26),
      makeRule(["Foci"], "prefix", 9, "(13-15)% more Spell Damage", "#% more Spell Damage", 13, 15),
      makeRule(["Staves"], "prefix", 6, "(38-43)% more Spell Damage", "#% more Spell Damage", 38, 43),
    ],
  },
  {
    name: "Essence of Sorcery",
    family: "Sorcery",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Wands"], "prefix", 26, "(32-36)% more Spell Damage", "#% more Spell Damage", 32, 36),
      makeRule(["Foci"], "prefix", 20, "(16-17)% more Spell Damage", "#% more Spell Damage", 16, 17),
      makeRule(["Staves"], "prefix", 26, "(51-57)% more Spell Damage", "#% more Spell Damage", 51, 57),
    ],
  },
  {
    name: "Greater Essence of Sorcery",
    family: "Sorcery",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Wands"], "prefix", 48, "(42-46)% more Spell Damage", "#% more Spell Damage", 42, 46),
      makeRule(["Foci"], "prefix", 32, "(18-19)% more Spell Damage", "#% more Spell Damage", 18, 19),
      makeRule(["Staves"], "prefix", 48, "(67-76)% more Spell Damage", "#% more Spell Damage", 67, 76),
    ],
  },
  {
    name: "Perfect Essence of Sorcery",
    family: "Sorcery",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(["Wands"], "prefix", 57, "+2 to Level of all Spell Skills", "+# to Level of all Spell Skills", 2, 2),
      makeRule(["Staves"], "prefix", 57, "+3 to Level of all Spell Skills", "+# to Level of all Spell Skills", 3, 3),
    ],
  },

  // 11. Haste
  {
    name: "Lesser Essence of Haste",
    family: "Haste",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(MELEE_WEAPON, "suffix", 17, "(11-13)% increased Attack Speed", "#% increased Attack Speed", 11, 13),
      makeRule(RANGED_WEAPON, "suffix", 8, "(8-10)% increased Attack Speed", "#% increased Attack Speed", 8, 10),
    ],
  },
  {
    name: "Essence of Haste",
    family: "Haste",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(MELEE_WEAPON, "suffix", 29, "(17-19)% increased Attack Speed", "#% increased Attack Speed", 17, 19),
      makeRule(RANGED_WEAPON, "suffix", 17, "(11-13)% increased Attack Speed", "#% increased Attack Speed", 11, 13),
    ],
  },
  {
    name: "Greater Essence of Haste",
    family: "Haste",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(MELEE_WEAPON, "suffix", 48, "(23-25)% increased Attack Speed", "#% increased Attack Speed", 23, 25),
      makeRule(RANGED_WEAPON, "suffix", 24, "(14-16)% increased Attack Speed", "#% increased Attack Speed", 14, 16),
    ],
  },
  {
    name: "Perfect Essence of Haste",
    family: "Haste",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(
        MARTIAL_WEAPON,
        "suffix",
        57,
        "(20-25)% chance to gain Onslaught on Killing Hits with this Weapon",
        "#% chance to gain Onslaught on Killing Hits with this Weapon",
        20,
        25,
      ),
    ],
  },

  // 12. Infinite
  {
    name: "Lesser Essence of the Infinite",
    family: "Infinite",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [makeRule(ALL_EQUIPMENT, "suffix", 8, "+(9-12) to Strength, Dexterity or Intelligence", "+# to Strength, Dexterity or Intelligence", 9, 12)],
  },
  {
    name: "Essence of the Infinite",
    family: "Infinite",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [makeRule(ALL_EQUIPMENT, "suffix", 26, "+(17-20) to Strength, Dexterity or Intelligence", "+# to Strength, Dexterity or Intelligence", 17, 20)],
  },
  {
    name: "Greater Essence of the Infinite",
    family: "Infinite",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [makeRule(ALL_EQUIPMENT, "suffix", 44, "+(25-27) to Strength, Dexterity or Intelligence", "+# to Strength, Dexterity or Intelligence", 25, 27)],
  },
  {
    name: "Perfect Essence of the Infinite",
    family: "Infinite",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [makeRule(["Amulets"], "suffix", 57, "(7-10)% increased Strength, Dexterity or Intelligence", "#% increased Strength, Dexterity or Intelligence", 7, 10)],
  },

  // 13. Seeking
  {
    name: "Lesser Essence of Seeking",
    family: "Seeking",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(MARTIAL_WEAPON, "suffix", 16, "(17-26)% increased Critical Hit Chance", "#% increased Critical Hit Chance", 17, 26),
      makeRule(["Foci", "Wands"], "suffix", 16, "(34-39)% increased Critical Hit Chance for Spells", "#% increased Critical Hit Chance for Spells", 34, 39),
      makeRule(["Staves"], "suffix", 16, "(50-59)% increased Critical Hit Chance for Spells", "#% increased Critical Hit Chance for Spells", 50, 59),
    ],
  },
  {
    name: "Essence of Seeking",
    family: "Seeking",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(MARTIAL_WEAPON, "suffix", 24, "(27-36)% increased Critical Hit Chance", "#% increased Critical Hit Chance", 27, 36),
      makeRule(["Foci", "Wands"], "suffix", 22, "(40-46)% increased Critical Hit Chance for Spells", "#% increased Critical Hit Chance for Spells", 40, 46),
      makeRule(["Staves"], "suffix", 22, "(60-69)% increased Critical Hit Chance for Spells", "#% increased Critical Hit Chance for Spells", 60, 69),
    ],
  },
  {
    name: "Greater Essence of Seeking",
    family: "Seeking",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(MARTIAL_WEAPON, "suffix", 35, "(37-46)% increased Critical Hit Chance", "#% increased Critical Hit Chance", 37, 46),
      makeRule(["Foci", "Wands"], "suffix", 32, "(47-53)% increased Critical Hit Chance for Spells", "#% increased Critical Hit Chance for Spells", 47, 53),
      makeRule(["Staves"], "suffix", 32, "(70-79)% increased Critical Hit Chance for Spells", "#% increased Critical Hit Chance for Spells", 70, 79),
    ],
  },
  {
    name: "Perfect Essence of Seeking",
    family: "Seeking",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(
        ["Body Armours"],
        "suffix",
        57,
        "Hits against you have (40-50)% reduced Critical Damage Bonus",
        "Hits against you have #% reduced Critical Damage Bonus",
        40,
        50,
      ),
    ],
  },

  // 14. Insulation
  {
    name: "Lesser Essence of Insulation",
    family: "Insulation",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 9, "+(11-15)% to Fire Resistance", "+#% to Fire Resistance", 11, 15)],
  },
  {
    name: "Essence of Insulation",
    family: "Insulation",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 28, "+(21-25)% to Fire Resistance", "+#% to Fire Resistance", 21, 25)],
  },
  {
    name: "Greater Essence of Insulation",
    family: "Insulation",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 48, "+(31-35)% to Fire Resistance", "+#% to Fire Resistance", 31, 35)],
  },
  {
    name: "Perfect Essence of Insulation",
    family: "Insulation",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [makeRule(["Belts"], "suffix", 57, "(26-30)% of Fire Damage taken Recouped as Life", "#% of Fire Damage taken Recouped as Life", 26, 30)],
  },

  // 15. Thawing
  {
    name: "Lesser Essence of Thawing",
    family: "Thawing",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 11, "+(11-15)% to Cold Resistance", "+#% to Cold Resistance", 11, 15)],
  },
  {
    name: "Essence of Thawing",
    family: "Thawing",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 30, "+(21-25)% to Cold Resistance", "+#% to Cold Resistance", 21, 25)],
  },
  {
    name: "Greater Essence of Thawing",
    family: "Thawing",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 48, "+(31-35)% to Cold Resistance", "+#% to Cold Resistance", 31, 35)],
  },
  {
    name: "Perfect Essence of Thawing",
    family: "Thawing",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [makeRule(["Helmets"], "suffix", 57, "(26-30)% of Cold Damage taken Recouped as Life", "#% of Cold Damage taken Recouped as Life", 26, 30)],
  },

  // 16. Grounding
  {
    name: "Lesser Essence of Grounding",
    family: "Grounding",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 10, "+(11-15)% to Lightning Resistance", "+#% to Lightning Resistance", 11, 15)],
  },
  {
    name: "Essence of Grounding",
    family: "Grounding",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 29, "+(21-25)% to Lightning Resistance", "+#% to Lightning Resistance", 21, 25)],
  },
  {
    name: "Greater Essence of Grounding",
    family: "Grounding",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [makeRule(ARMOUR_FOCI_JEWELLERY_BELTS, "suffix", 48, "+(31-35)% to Lightning Resistance", "+#% to Lightning Resistance", 31, 35)],
  },
  {
    name: "Perfect Essence of Grounding",
    family: "Grounding",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [makeRule(["Gloves"], "suffix", 57, "(26-30)% of Lightning Damage taken Recouped as Life", "#% of Lightning Damage taken Recouped as Life", 26, 30)],
  },

  // 17. Alacrity
  {
    name: "Lesser Essence of Alacrity",
    family: "Alacrity",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Foci", "Wands"], "suffix", 12, "(13-15)% increased Cast Speed", "#% increased Cast Speed", 13, 15),
      makeRule(["Staves"], "suffix", 12, "(19-23)% increased Cast Speed", "#% increased Cast Speed", 19, 23),
    ],
  },
  {
    name: "Essence of Alacrity",
    family: "Alacrity",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Foci", "Wands"], "suffix", 24, "(16-18)% increased Cast Speed", "#% increased Cast Speed", 16, 18),
      makeRule(["Staves"], "suffix", 24, "(24-28)% increased Cast Speed", "#% increased Cast Speed", 24, 28),
    ],
  },
  {
    name: "Greater Essence of Alacrity",
    family: "Alacrity",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Foci", "Wands"], "suffix", 48, "(22-24)% increased Cast Speed", "#% increased Cast Speed", 22, 24),
      makeRule(["Staves"], "suffix", 48, "(34-37)% increased Cast Speed", "#% increased Cast Speed", 34, 37),
    ],
  },
  {
    name: "Perfect Essence of Alacrity",
    family: "Alacrity",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(["Foci", "Wands"], "suffix", 57, "(18-20)% increased Mana Cost Efficiency", "#% increased Mana Cost Efficiency", 18, 20),
      makeRule(["Staves"], "suffix", 57, "(28-32)% increased Mana Cost Efficiency", "#% increased Mana Cost Efficiency", 28, 32),
    ],
  },

  // 18. Opulence
  {
    name: "Lesser Essence of Opulence",
    family: "Opulence",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ["Helmets", "Rings", "Amulets", "Boots", "Gloves"],
        "suffix",
        2,
        "(6-10)% increased Rarity of Items found",
        "#% increased Rarity of Items found",
        6,
        10,
      ),
    ],
  },
  {
    name: "Essence of Opulence",
    family: "Opulence",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ["Helmets", "Rings", "Amulets", "Boots", "Gloves"],
        "suffix",
        19,
        "(11-14)% increased Rarity of Items found",
        "#% increased Rarity of Items found",
        11,
        14,
      ),
    ],
  },
  {
    name: "Greater Essence of Opulence",
    family: "Opulence",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(
        ["Helmets", "Rings", "Amulets", "Boots", "Gloves"],
        "suffix",
        32,
        "(15-18)% increased Rarity of Items found",
        "#% increased Rarity of Items found",
        15,
        18,
      ),
    ],
  },
  {
    name: "Perfect Essence of Opulence",
    family: "Opulence",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [
      makeRule(
        ["Gloves"],
        "suffix",
        57,
        "(10-15)% increased Quantity of Gold Dropped by Slain Enemies",
        "#% increased Quantity of Gold Dropped by Slain Enemies",
        10,
        15,
      ),
    ],
  },

  // 19. Command
  {
    name: "Lesser Essence of Command",
    family: "Command",
    tier: "lesser",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Sceptres"], "prefix", 6, "Allies in your Presence deal (35-44)% increased Damage", "Allies in your Presence deal #% increased Damage", 35, 44),
    ],
  },
  {
    name: "Essence of Command",
    family: "Command",
    tier: "normal",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Sceptres"], "prefix", 26, "Allies in your Presence deal (55-64)% increased Damage", "Allies in your Presence deal #% increased Damage", 55, 64),
    ],
  },
  {
    name: "Greater Essence of Command",
    family: "Command",
    tier: "greater",
    mechanism: "magic_to_rare",
    rules: [
      makeRule(["Sceptres"], "prefix", 48, "Allies in your Presence deal (75-89)% increased Damage", "Allies in your Presence deal #% increased Damage", 75, 89),
    ],
  },
  {
    name: "Perfect Essence of Command",
    family: "Command",
    tier: "perfect",
    mechanism: "rare_replace",
    rules: [makeRule(["Sceptres"], "suffix", 57, "Aura Skills have (15-20)% increased Magnitudes", "Aura Skills have #% increased Magnitudes", 15, 20)],
  },

  // B. Corrupted / Special Rare-Replace Essences (6)
  {
    name: "Essence of Hysteria",
    family: "Hysteria",
    tier: "corrupted",
    mechanism: "rare_replace",
    rules: [
      makeRule(["Helmets"], "suffix", 4, "+1 to Level of all Minion Skills", "+# to Level of all Minion Skills", 1, 1),
      makeRule(["Body Armours"], "prefix", 50, "(64-97) to (98-145) Physical Thorns damage", "# to # Physical Thorns damage", 64, 145, [
        { text: "# to # Physical Thorns damage", min: 64, max: 97 },
        { text: "# to # Physical Thorns damage", min: 98, max: 145 },
      ]),
      makeRule(["Gloves"], "suffix", 36, "(25-29)% increased Critical Damage Bonus", "#% increased Critical Damage Bonus", 25, 29),
      makeRule(["Boots"], "prefix", 52, "30% increased Movement Speed", "#% increased Movement Speed", 30, 30),
      makeRule(["Rings"], "suffix", 44, "(50-59)% increased Mana Regeneration Rate", "#% increased Mana Regeneration Rate", 50, 59),
      makeRule(["Amulets"], "suffix", 54, "(19-21)% of Damage taken Recouped as Life", "#% of Damage taken Recouped as Life", 19, 21),
      makeRule(["Belts"], "suffix", 57, "+(254-304) to Stun Threshold", "+# to Stun Threshold", 254, 304),
      makeRule(SHIELDS, "prefix", 26, "(20-24)% increased Block chance", "#% increased Block chance", 20, 24),
      makeRule(["Quivers"], "prefix", 48, "(36-40)% increased Damage with Bow Skills", "#% increased Damage with Bow Skills", 36, 40),
      makeRule(["Foci"], "suffix", 52, "(20-23)% increased Energy Shield Recharge Rate", "#% increased Energy Shield Recharge Rate", 20, 23),
    ],
  },
  {
    name: "Essence of Delirium",
    family: "Delirium",
    tier: "corrupted",
    mechanism: "rare_replace",
    rules: [makeRule(["Body Armours"], "prefix", 0, "Allocates a random Notable Passive Skill", "Allocates a random Notable Passive Skill", 0, 0)],
  },
  {
    name: "Essence of Horror",
    family: "Horror",
    tier: "corrupted",
    mechanism: "rare_replace",
    rules: [
      makeRule(
        ["Gloves", "Boots"],
        "suffix",
        0,
        "60% increased effect of Socketed Augment Items",
        "#% increased effect of Socketed Augment Items",
        60,
        60,
      ),
    ],
  },
  {
    name: "Essence of Insanity",
    family: "Insanity",
    tier: "corrupted",
    mechanism: "rare_replace",
    rules: [makeRule(["Belts"], "suffix", 0, "On Corruption, Item gains two Enchantments", "On Corruption, Item gains two Enchantments", 0, 0)],
  },
  {
    name: "Essence of the Abyss",
    family: "Abyss",
    tier: "corrupted",
    mechanism: "rare_replace",
    rules: [makeRule(ALL_EQUIPMENT, "both", 0, "Mark of the Abyssal Lord", "Mark of the Abyssal Lord", 0, 0)],
  },
  {
    name: "Essence of the Breach",
    family: "Breach",
    tier: "corrupted",
    mechanism: "rare_replace_fractured",
    rules: [makeRule(["Rings", "Amulets"], "prefix", 57, "+20% to Maximum Quality", "+#% to Maximum Quality", 20, 20)],
  },
];

const SINGULAR_CLASS_ALIASES: Record<string, string> = {
  ring: "Rings",
  rings: "Rings",
  amulet: "Amulets",
  amulets: "Amulets",
  belt: "Belts",
  belts: "Belts",
  bow: "Bows",
  bows: "Bows",
  crossbow: "Crossbows",
  crossbows: "Crossbows",
  "trarthan cannon": "Crossbows",
  "trarthan cannons": "Crossbows",
  wand: "Wands",
  wands: "Wands",
  staff: "Staves",
  sword: "One Hand Swords",
  swords: "One Hand Swords",
  axe: "One Hand Axes",
  axes: "One Hand Axes",
  mace: "One Hand Maces",
  maces: "One Hand Maces",
  staves: "Staves",
  quarterstaff: "Quarterstaves",
  quarterstaves: "Quarterstaves",
  sceptre: "Sceptres",
  sceptres: "Sceptres",
  scepter: "Sceptres",
  scepters: "Sceptres",
  focus: "Foci",
  foci: "Foci",
  quiver: "Quivers",
  quivers: "Quivers",
  helmet: "Helmets",
  helmets: "Helmets",
  "body armour": "Body Armours",
  "body armours": "Body Armours",
  "body armor": "Body Armours",
  "body armors": "Body Armours",
  glove: "Gloves",
  gloves: "Gloves",
  boot: "Boots",
  boots: "Boots",
  buckler: "Bucklers",
  bucklers: "Bucklers",
  targe: "Targes",
  targes: "Targes",
  "tower shield": "Tower Shields",
  "tower shields": "Tower Shields",
  "crest shield": "Crest Shields",
  "crest shields": "Crest Shields",
  shield: "Tower Shields",
  shields: "Tower Shields",
  spear: "Spears",
  spears: "Spears",
  dagger: "Daggers",
  daggers: "Daggers",
  flail: "Flails",
  flails: "Flails",
  talisman: "Talismans",
  talismans: "Talismans",
  trap: "Traps",
  traps: "Traps",
  "trap tool": "Traps",
  "trap tools": "Traps",
  "one hand sword": "One Hand Swords",
  "one hand swords": "One Hand Swords",
  "two hand sword": "Two Hand Swords",
  "two hand swords": "Two Hand Swords",
  "one hand axe": "One Hand Axes",
  "one hand axes": "One Hand Axes",
  "two hand axe": "Two Hand Axes",
  "two hand axes": "Two Hand Axes",
  "one hand mace": "One Hand Maces",
  "one hand maces": "One Hand Maces",
  // C. Flux Resistance Swapping (PoE2 1.0)
  // Exported separately from ESSENCE_CATALOG_1_0 so the 82-Essence catalog count remains unchanged.
  "two hand mace": "Two Hand Maces",
  "two hand maces": "Two Hand Maces",
  claw: "Claws",
  claws: "Claws",
  jewel: "Jewels",
  jewels: "Jewels",
  ruby: "Ruby",
  emerald: "Emerald",
  sapphire: "Sapphire",
  diamond: "Diamond",
  "time-lost ruby": "Time-Lost Ruby",
  "time-lost emerald": "Time-Lost Emerald",
  "time-lost sapphire": "Time-Lost Sapphire",
  "time-lost diamond": "Time-Lost Diamond",
};

export interface FluxSpec {
  id: string;
  name: string;
  targetElement: "fire" | "cold" | "lightning" | "chaos" | "any_resistance";
  tier: "standard" | "perfect";
  preservesHybridChaos: boolean;
  note: string;
}

/**
 * PoE2 1.0 Flux currencies for swapping Elemental/Chaos Resistance modifiers
 * (preserving hybrid Chaos Resistance portions where applicable and preventing duplicate mod types).
 */
export const FLUX_CATALOG_1_0: readonly FluxSpec[] = [
  {
    id: "blazing-flux",
    name: "Blazing Flux",
    targetElement: "fire",
    tier: "standard",
    preservesHybridChaos: true,
    note: "Swaps an existing Elemental Resistance modifier to Fire Resistance (preserving any hybrid Chaos Resistance portion where applicable, without creating duplicate modifier types).",
  },
  {
    id: "chilling-flux",
    name: "Chilling Flux",
    targetElement: "cold",
    tier: "standard",
    preservesHybridChaos: true,
    note: "Swaps an existing Elemental Resistance modifier to Cold Resistance (preserving any hybrid Chaos Resistance portion where applicable, without creating duplicate modifier types).",
  },
  {
    id: "crackling-flux",
    name: "Crackling Flux",
    targetElement: "lightning",
    tier: "standard",
    preservesHybridChaos: true,
    note: "Swaps an existing Elemental Resistance modifier to Lightning Resistance (preserving any hybrid Chaos Resistance portion where applicable, without creating duplicate modifier types).",
  },
  {
    id: "void-flux",
    name: "Void Flux",
    targetElement: "chaos",
    tier: "standard",
    preservesHybridChaos: true,
    note: "Swaps/transforms a single resistance modifier toward Chaos Resistance without duplicating existing modifier types.",
  },
  {
    id: "perfect-flux",
    name: "Perfect Flux",
    targetElement: "any_resistance",
    tier: "perfect",
    preservesHybridChaos: true,
    note: "Endgame Flux currency for swapping/transforming resistance modifiers while preserving hybrid Chaos portions where applicable (exact targeting rules provisional).",
  },
];

export function findFluxByName(rawName: string): FluxSpec | null {
  const norm = normalizeEssenceName(rawName);
  if (!norm) return null;
  return FLUX_CATALOG_1_0.find((f) => normalizeEssenceName(f.name) === norm || f.id === rawName.trim().toLowerCase()) ?? null;
}

/**
 * Liquid Emotions verified in PoE2 1.0 (`data/emotions-1.0.json`).
 * On Rare Jewels (2P/2S, no mod tiers), Liquid Emotions act like `rare_replace` Essences.
 */
export const LIQUID_EMOTION_NAMES_1_0: readonly string[] = [
  "Diluted Liquid Ire",
  "Diluted Liquid Guilt",
  "Diluted Liquid Greed",
  "Liquid Paranoia",
  "Liquid Envy",
  "Liquid Disgust",
  "Liquid Despair",
  "Concentrated Liquid Fear",
  "Concentrated Liquid Suffering",
  "Concentrated Liquid Isolation",
  "Ancient Diluted Liquid Ire",
  "Ancient Diluted Liquid Guilt",
  "Ancient Diluted Liquid Greed",
  "Ancient Liquid Paranoia",
  "Ancient Liquid Envy",
  "Ancient Liquid Disgust",
  "Ancient Liquid Despair",
  "Ancient Concentrated Liquid Fear",
  "Ancient Concentrated Liquid Suffering",
  "Ancient Concentrated Liquid Isolation",
  "Potent Liquid Melancholy",
  "Potent Liquid Ferocity",
  "Potent Liquid Contempt",
  "Ancient Potent Liquid Melancholy",
  "Ancient Potent Liquid Ferocity",
  "Ancient Potent Liquid Contempt",
];

export const LIQUID_EMOTION_JEWEL_NOTE =
  "Liquid Emotions act as rare_replace Essences on Rare 2P/2S Jewels (Ruby, Sapphire, Emerald, Diamond; no mod tiers): applying one replaces a random existing modifier (for example, Liquid Disgust forces a Suffix on Ruby/Sapphire/Emerald; on a full 2P/2S Jewel, a Suffix Liquid Emotion deterministically replaces one of the 2 Suffixes). Ancient variants target Time-Lost / Radius Jewels, and Ancient Liquid Contempt / Ancient Potent Liquid Contempt +1 Prefix / +1 Suffix mods are Fractured in PoE2 1.0.0.";

/**
 * Normalizes a PoE2 `Item Class` or bundled `mod-pools-1.0.json.gz` class key
 * (e.g. `"Body Armours (INT)"`, `"Shields (STR/INT)"`, `"Trarthan Cannon"`)
 * into its canonical Essence item class.
 */
export function normalizeEssenceItemClass(itemClassOrPoolClass: string): string {
  const raw = itemClassOrPoolClass.trim();
  if (!raw) return "";

  const shieldM = raw.match(/^Shields\s*\(([^)]+)\)$/i);
  if (shieldM) {
    const attr = shieldM[1]!.trim().toUpperCase();
    if (attr === "STR/INT") return "Crest Shields";
    if (attr === "STR/DEX") return "Targes";
    return "Tower Shields";
  }

  const stripped = raw
    .replace(/\s*\((?:BASE|STR|DEX|INT|STR\/DEX|STR\/INT|DEX\/INT|STR\/DEX\/INT|Fire|Cold|Lightning|Chaos|Physical)\)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();

  return SINGULAR_CLASS_ALIASES[stripped.toLowerCase()] ?? stripped;
}

function normalizeEssenceName(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function findEssenceByName(rawName: string): EssenceSpec | null {
  const norm = normalizeEssenceName(rawName);
  if (!norm) return null;
  return ESSENCE_CATALOG_1_0.find((e) => normalizeEssenceName(e.name) === norm) ?? null;
}

const TIER_RANK: Record<EssenceTier, number> = {
  greater: 4,
  perfect: 4,
  corrupted: 3,
  normal: 2,
  lesser: 1,
};

function isEssenceRuleExcludedByTargetIntent(rule: EssenceRule, targetRestLower: string): boolean {
  const tmpl = rule.templateText.toLowerCase();
  const wantsIncreasedOrPct = /%|increased|\binc\b/i.test(targetRestLower);

  if (
    tmpl === "#% increased maximum life" ||
    tmpl === "#% increased maximum mana" ||
    tmpl === "#% increased strength, dexterity or intelligence"
  ) {
    if (!wantsIncreasedOrPct) return true;
  }

  if (tmpl.startsWith("gain #% of damage as extra")) {
    const wantsExtra = /\b(?:extra|gain)\b/i.test(targetRestLower);
    const wantsAddsOrFlat = /\b(?:adds|flat)\b/i.test(targetRestLower);
    if (!wantsExtra || wantsAddsOrFlat) return true;
  }

  return false;
}

function evaluateEssenceTierSatisfaction(
  essence: EssenceSpec,
  rule: EssenceRule,
  target: string,
  pool?: ModPoolSpec,
): { satisfies: boolean; reason: string } {
  const { rest, minTier, maxTier } = stripTierQualifier(target);
  const { query, minNumericValue, isSkillLevel } = normalizeTargetQuery(rest);

  if (minNumericValue != null) {
    const ruleMax = rule.maxRoll;
    if (ruleMax < minNumericValue) {
      return {
        satisfies: false,
        reason: `${essence.name} rolls ${rule.modText} (max ${ruleMax}), below requested ${isSkillLevel ? `+${minNumericValue}` : minNumericValue}.`,
      };
    }
    return {
      satisfies: true,
      reason: `${essence.name} guarantees "${rule.modText}" (satisfies requested ${minNumericValue}).`,
    };
  }

  if (minTier != null && maxTier != null) {
    if (pool) {
      const tokens = getQueryTokens(query);
      const matchingPoolTiers = pool.tiers.filter(
        (t) => (!t.influence || t.influence === "Base") && matchesTargetMod(t, rest, { ignoreMinNumeric: true }),
      );
      const qualifyingPoolTiers = matchingPoolTiers.filter((t) => t.tier >= minTier && t.tier <= maxTier);
      const tiersWithRanges = qualifyingPoolTiers.filter((t) => t.ranges && t.ranges.length > 0);
      if (tiersWithRanges.length > 0) {
        const minRequiredRoll = Math.min(
          ...tiersWithRanges.map((t) => {
            const rel =
              tokens.length > 0
                ? t.ranges!.filter((r) => r.text && tokens.every((tok) => r.text!.toLowerCase().includes(tok)))
                : [];
            const useRanges = rel.length > 0 ? rel : t.ranges!;
            return Math.max(...useRanges.map((r) => r.min ?? r.max ?? 0));
          }),
        );
        if (rule.maxRoll < minRequiredRoll) {
          const matchedTierNum = matchingPoolTiers
            .filter((t) => t.ranges && t.ranges.length > 0 && rule.maxRoll >= Math.max(...t.ranges.map((r) => r.min ?? 0)))
            .sort((a, b) => a.tier - b.tier)[0]?.tier;
          const tierLabel = matchedTierNum != null ? `T${matchedTierNum}` : "lower tier";
          return {
            satisfies: false,
            reason: `${essence.name} guarantees "${rule.modText}" (${tierLabel}, max ${rule.maxRoll}), below T${maxTier} floor (${minRequiredRoll}+).`,
          };
        }
        return {
          satisfies: true,
          reason: `${essence.name} guarantees "${rule.modText}" (reaches T${maxTier} range).`,
        };
      }
    }

    // Fallback when pool is omitted or lacks numeric ranges for this mod
    if (essence.tier === "lesser" && maxTier <= 3) {
      return {
        satisfies: false,
        reason: `${essence.name} is Lesser tier ("${rule.modText}"), below T${maxTier}.`,
      };
    }
    if (essence.tier === "normal" && maxTier === 1) {
      return {
        satisfies: false,
        reason: `${essence.name} is Normal tier ("${rule.modText}"), below T1.`,
      };
    }
  }

  return {
    satisfies: true,
    reason: `${essence.name} guarantees "${rule.modText}".`,
  };
}

/**
 * Finds verified PoE2 1.0.0 Essences for `(itemClass, target)` enforcing strict `allowedClasses`,
 * mod matching, and tier/numeric roll satisfaction separated into `exactMatches` vs `budgetDowngrades`.
 */
export function findMatchingEssences(input: FindMatchingEssencesInput): FindMatchingEssencesResult {
  const canonicalClass = normalizeEssenceItemClass(input.itemClass);
  const exactMatches: MatchedEssenceResult[] = [];
  const budgetDowngrades: MatchedEssenceResult[] = [];

  if (!canonicalClass || !input.target.trim()) {
    return { canonicalClass, exactMatches, budgetDowngrades };
  }

  const mechSet = input.mechanisms ? new Set(input.mechanisms) : null;
  const { rest } = stripTierQualifier(input.target);
  const restLower = rest.toLowerCase();

  for (const essence of ESSENCE_CATALOG_1_0) {
    if (mechSet && !mechSet.has(essence.mechanism)) continue;

    for (const rule of essence.rules) {
      if (!rule.allowedClasses.includes(canonicalClass)) continue;
      if (isEssenceRuleExcludedByTargetIntent(rule, restLower)) continue;

      const syntheticTier: ModTierSpec = {
        id: `essence:${essence.name}`,
        group: `essence:${essence.family.toLowerCase()}`,
        name: essence.name,
        text: rule.templateText,
        side: rule.side === "both" ? "prefix" : rule.side,
        ilvl: rule.modLevel,
        weight: 1,
        tier: 1,
        ranges: rule.ranges,
      };

      // Match text ignoring tier/numeric first, then verify tier & numeric thresholds separately
      if (!matchesTargetMod(syntheticTier, rest, { ignoreMinNumeric: true })) continue;

      const { satisfies, reason } = evaluateEssenceTierSatisfaction(essence, rule, input.target, input.pool);
      const entry: MatchedEssenceResult = {
        essence,
        rule,
        canonicalClass,
        satisfiesTargetTier: satisfies,
        reason,
      };
      if (satisfies) {
        exactMatches.push(entry);
      } else if (input.allowTierDowngrade !== false) {
        budgetDowngrades.push(entry);
      }
    }
  }

  const sortMatches = (a: MatchedEssenceResult, b: MatchedEssenceResult): number =>
    TIER_RANK[b.essence.tier] - TIER_RANK[a.essence.tier] ||
    b.rule.maxRoll - a.rule.maxRoll ||
    a.essence.name.localeCompare(b.essence.name);

  exactMatches.sort(sortMatches);
  budgetDowngrades.sort(sortMatches);

  return { canonicalClass, exactMatches, budgetDowngrades };
}
