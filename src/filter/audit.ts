import { parsePobBuild } from "../pob/parser.js";

/** Maximum accepted loot filter text size (5 MiB) to prevent CPU/memory DoS. */
export const MAX_FILTER_TEXT_BYTES = 5 * 1024 * 1024;

export type FilterStrictness = "mapping" | "juiced" | "uber_juiced";
export type FilterAction = "Show" | "Hide" | "Minimal";
export type ItemRarity = "Normal" | "Magic" | "Rare" | "Unique";
export type AuditVerdict = "safe" | "hiding_valuables" | "cluttered" | "parse_error";

export type ComparisonOp = "=" | "==" | "!=" | "!" | "<" | "<=" | ">" | ">=";

export interface FilterCondition {
  keyword: string;
  operator: ComparisonOp | null;
  values: string[];
  line: number;
}

export interface FilterStyle {
  fontSize?: number;
  alertSound?: string;
  minimapIcon?: string;
  playEffect?: string;
  textColor?: string;
  borderColor?: string;
  backgroundColor?: string;
}

export interface FilterBlock {
  action: FilterAction;
  line: number;
  comment?: string;
  conditions: FilterCondition[];
  style: FilterStyle;
  hasContinue: boolean;
}

export interface ParsedLootFilter {
  blocks: FilterBlock[];
  totalBlocks: number;
  showBlocks: number;
  hideBlocks: number;
  minimalBlocks: number;
}

export interface SimulatedItem {
  name: string;
  itemClass: string;
  baseType: string;
  rarity: ItemRarity;
  itemLevel: number;
  areaLevel: number;
  gemLevel?: number;
  waystoneTier?: number;
  quality?: number;
  sockets?: number;
  stackSize?: number;
  corrupted?: boolean;
  mirrored?: boolean;
  identified?: boolean;
}

export interface ValuableChecklistEntry {
  item: SimulatedItem;
  category:
    | "currency"
    | "omen"
    | "socketable"
    | "unique_jewel"
    | "top_base"
    | "gem"
    | "waystone"
    | "pinnacle"
    | "build_base";
  reason: string;
}

export interface ClutterChecklistEntry {
  item: SimulatedItem;
  minStrictness: "juiced" | "uber_juiced";
  suggestion: string;
}

export interface FilterEvaluationResult {
  action: FilterAction;
  matchedRuleLine: number | null;
  style: FilterStyle;
  isDefaultFallback: boolean;
}

export interface HiddenValuableFinding {
  item: string;
  category: string;
  matchedRuleLine: number;
  reason: string;
}

export interface ClutterWarningFinding {
  item: string;
  matchedRuleLine: number | null;
  suggestion: string;
}

export interface DeprecatedBaseTypeFinding {
  baseType: string;
  status: "renamed" | "removed";
  replacement?: string;
  line: number;
  severity: "critical";
  reason: string;
}

export interface AuditLootFilterInput {
  filter_text: string;
  strictness?: FilterStrictness;
  code_or_xml?: string;
  league?: string;
}

export interface AuditLootFilterResult {
  verdict: AuditVerdict;
  hidden_valuables: HiddenValuableFinding[];
  clutter_warnings: ClutterWarningFinding[];
  deprecated_basetypes: DeprecatedBaseTypeFinding[];
  stats: {
    totalBlocks: number;
    showBlocks: number;
    hideBlocks: number;
    minimalBlocks: number;
  };
  suggested_patch: string;
  strictness: FilterStrictness;
  league?: string;
  build_context?: {
    className: string;
    ascendancy: string;
    level: number;
    trackedBases: string[];
  };
}

const RARITY_RANK: Record<ItemRarity, number> = {
  Normal: 0,
  Magic: 1,
  Rare: 2,
  Unique: 3,
};

const OPERATORS = new Set<string>(["==", "!=", "<=", ">=", "=", "!", "<", ">"]);

const STYLE_KEYWORDS = new Set<string>([
  "SetFontSize",
  "PlayAlertSound",
  "PlayAlertSoundPositional",
  "CustomAlertSound",
  "CustomAlertSoundOptional",
  "DisableDropSound",
  "EnableDropSound",
  "DisableDropSoundIfAlertSound",
  "EnableDropSoundIfAlertSound",
  "MinimapIcon",
  "PlayEffect",
  "SetTextColor",
  "SetBorderColor",
  "SetBackgroundColor",
]);

/**
 * PoE 2 1.0.0 & 1.0.0c renamed BaseTypes. Any filter referencing the old BaseType fails
 * PoE 2 client validation on load, silently disabling the filter and unhiding all junk.
 */
export const RENAMED_BASETYPES_1_0: Readonly<Record<string, string>> = {
  // Patch 1.0.0c Conquerors Upgrading Forgemark renames
  "Crimson Copper": "Sanguar Resin",
  "Crimson Leather": "Sanguar Thread",
  "Crimson Silver": "Sanguar Oil",
  // Patch 1.0.0 base item renames (PoB2 Data/RenamedBases_1_0.lua)
  "Armoured Vest": "Adorned Coat",
  "Devout Garb": "Umbral Garb",
  "Mail Coat": "Belted Coat",
  "Plated Raiment": "Scholar's Raiment",
  "Slayer Armour": "Overclad Armour",
  "Torment Jacket": "Reckoner Jacket",
  "Steeltoe Boots": "Studded Boots",
  "Elegant Focus": "Attuned Focus",
  "Magus Focus": "Oracular Focus",
  "Grand Mitts": "Destroyer Mitts",
  "Armoured Cap": "Plumed Cap",
  "Pious Sceptre": "Chronal Sceptre",
  "Sword Spear": "Bladed Spear",
  "Spriggan Staff": "Druidic Staff",
  "Wyrm Quarterstaff": "Aeonic Quarterstaff",
};

/**
 * BaseTypes removed from PoE 2 in 1.0.0; referencing them in a filter causes PoE 2 to
 * reject the entire filter on load.
 */
export const REMOVED_BASETYPES_1_0: readonly string[] = [
  "Omen of Homogenising Exaltation",
  "Omen of Homogenising Coronation",
  "Omen of Sinistral Coronation",
  "Omen of Dextral Coronation",
  "Omen of Sinistral Alchemy",
  "Omen of Dextral Alchemy",
  "Omen of Greater Annulment",
  "Omen of Recombination", // Removed in PoE 2 0.5.0 alongside Expedition Recombinator
  "Omen of Corruption", // Removed from active drop pools & Currency Exchange (legacy Standard-only)
];

const RENAMED_BASETYPE_LOOKUP = new Map<string, { from: string; to: string }>(
  Object.entries(RENAMED_BASETYPES_1_0).map(([from, to]) => [from.toLowerCase(), { from, to }]),
);

const REMOVED_BASETYPE_LOOKUP = new Map<string, string>(
  REMOVED_BASETYPES_1_0.map((name) => [name.toLowerCase(), name]),
);

/**
 * Curated PoE 2 1.0 Never-Hide Valuable Items Checklist.
 */
export const VALUABLE_ITEMS_CHECKLIST: ValuableChecklistEntry[] = [
  // High-value currency
  {
    item: {
      name: "Divine Orb",
      itemClass: "Stackable Currency",
      baseType: "Divine Orb",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "Primary high-tier trade & crafting currency in PoE 2.",
  },
  {
    item: {
      name: "Mirror of Kalandra",
      itemClass: "Stackable Currency",
      baseType: "Mirror of Kalandra",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "Rarest and most valuable currency item in the game.",
  },
  {
    item: {
      name: "Perfect Jeweller's Orb",
      itemClass: "Stackable Currency",
      baseType: "Perfect Jeweller's Orb",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "Grants 5-socket (6-link) skill gems; high endgame value.",
  },
  {
    item: {
      name: "Greater Jeweller's Orb",
      itemClass: "Stackable Currency",
      baseType: "Greater Jeweller's Orb",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "Grants 4-socket skill gems; consistently valuable.",
  },
  {
    item: {
      name: "Fracturing Orb",
      itemClass: "Stackable Currency",
      baseType: "Fracturing Orb",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "Locks a random explicit modifier for endgame crafting.",
  },

  // High-value Omens
  {
    item: {
      name: "Omen of Abyssal Echoes",
      itemClass: "Omen",
      baseType: "Omen of Abyssal Echoes",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "omen",
    reason: "High-value Ritual/endgame crafting Omen.",
  },
  {
    item: {
      name: "Omen of Light",
      itemClass: "Omen",
      baseType: "Omen of Light",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "omen",
    reason: "High-value crafting Omen used in endgame itemization.",
  },
  {
    item: {
      name: "Omen of Whittling",
      itemClass: "Omen",
      baseType: "Omen of Whittling",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "omen",
    reason: "Targeted lowest-ilvl modifier removal for mirror-tier crafting.",
  },
  {
    item: {
      name: "Omen of Sinistral Annulment",
      itemClass: "Omen",
      baseType: "Omen of Sinistral Annulment",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "omen",
    reason: "Prefix-only Annulment meta-craft Omen.",
  },
  {
    item: {
      name: "Omen of Dextral Annulment",
      itemClass: "Omen",
      baseType: "Omen of Dextral Annulment",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "omen",
    reason: "Suffix-only Annulment meta-craft Omen.",
  },
  // Note: Omen of Homogenising Exaltation / Coronation were removed in PoE 2 1.0.0.

  // High-value Socketables / Runes / Idols
  {
    item: {
      name: "Countess Seske's Rune of Archery",
      itemClass: "Socketable",
      baseType: "Countess Seske's Rune of Archery",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "Chase unique-tier bow socketable rune.",
  },
  {
    item: {
      name: "Farrul's Rune of the Chase",
      itemClass: "Socketable",
      baseType: "Farrul's Rune of the Chase",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "Chase movement/speed socketable rune.",
  },
  {
    item: {
      name: "Idol of Sirrius",
      itemClass: "Socketable",
      baseType: "Idol of Sirrius",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "High-value endgame socketable idol.",
  },

  // High-value Unique Jewels (Diamond base)
  {
    item: {
      name: "Heart of the Well Diamond",
      itemClass: "Jewels",
      baseType: "Diamond",
      rarity: "Unique",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "unique_jewel",
    reason: "Chase Unique Diamond jewel; hiding Unique Diamonds hides Heart of the Well.",
  },
  {
    item: {
      name: "Prism of Belief Diamond",
      itemClass: "Jewels",
      baseType: "Diamond",
      rarity: "Unique",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "unique_jewel",
    reason: "Chase +skill levels Unique Diamond jewel; hiding Unique Diamonds hides Prism of Belief.",
  },

  // ilvl 82+ Top Crafting Bases
  {
    item: {
      name: "ilvl 82 Twilight Tiara",
      itemClass: "Helmets",
      baseType: "Twilight Tiara",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "top_base",
    reason: "Top Energy Shield helmet crafting base at ilvl 82+.",
  },
  {
    item: {
      name: "ilvl 82 Ancestral Tiara",
      itemClass: "Helmets",
      baseType: "Ancestral Tiara",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "top_base",
    reason: "Top Energy Shield helmet crafting base at ilvl 82+.",
  },
  {
    item: {
      name: "ilvl 82 Warmonger Bow",
      itemClass: "Bows",
      baseType: "Warmonger Bow",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "top_base",
    reason: "Top endgame bow crafting base at ilvl 82+.",
  },
  {
    item: {
      name: "ilvl 82 Slipstrike Vest",
      itemClass: "Body Armours",
      baseType: "Slipstrike Vest",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "top_base",
    reason: "Top Evasion body armour crafting base at ilvl 82+.",
  },
  {
    item: {
      name: "ilvl 82 Vile Robe",
      itemClass: "Body Armours",
      baseType: "Vile Robe",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "top_base",
    reason: "Top Energy Shield body armour crafting base at ilvl 82+.",
  },
  {
    item: {
      name: "ilvl 82 Amethyst Ring",
      itemClass: "Rings",
      baseType: "Amethyst Ring",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "top_base",
    reason: "Chaos Resistance implicit ring base at ilvl 82+ for T1 rolls.",
  },
  {
    item: {
      name: "ilvl 82 Breach Ring",
      itemClass: "Rings",
      baseType: "Breach Ring",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "top_base",
    reason: "50% quality cap Breach Ring crafting base at ilvl 82+.",
  },
  {
    item: {
      name: "ilvl 82 Heavy Belt",
      itemClass: "Belts",
      baseType: "Heavy Belt",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "top_base",
    reason: "Top Strength/Chanceable (Headhunter) belt base at ilvl 82+.",
  },

  // Level 20 Uncut Gems
  {
    item: {
      name: "Uncut Skill Gem (Level 20)",
      itemClass: "Uncut Skill Gems",
      baseType: "Uncut Skill Gem",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      gemLevel: 20,
      corrupted: false,
      mirrored: false,
    },
    category: "gem",
    reason: "Max-level Uncut Skill Gem; high trade value.",
  },
  {
    item: {
      name: "Uncut Spirit Gem (Level 20)",
      itemClass: "Uncut Spirit Gems",
      baseType: "Uncut Spirit Gem",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      gemLevel: 20,
      corrupted: false,
      mirrored: false,
    },
    category: "gem",
    reason: "Max-level Uncut Spirit Gem; very high trade value.",
  },

  // High-tier Waystones
  {
    item: {
      name: "Waystone (Tier 15)",
      itemClass: "Waystones",
      baseType: "Waystone (Tier 15)",
      rarity: "Normal",
      itemLevel: 80,
      areaLevel: 80,
      waystoneTier: 15,
      corrupted: false,
      mirrored: false,
    },
    category: "waystone",
    reason: "Endgame T15 mapping sustain.",
  },
  {
    item: {
      name: "Waystone (Tier 16)",
      itemClass: "Waystones",
      baseType: "Waystone (Tier 16)",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      waystoneTier: 16,
      corrupted: false,
      mirrored: false,
    },
    category: "waystone",
    reason: "Corrupted/top-tier T16 Waystone for ilvl 82+ drops.",
  },

  // Pinnacle Keys & Splinters
  {
    item: {
      name: "An Audience with the King",
      itemClass: "Pinnacle Keys",
      baseType: "An Audience with the King",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "pinnacle",
    reason: "King in the Mists Pinnacle boss invitation.",
  },
  {
    item: {
      name: "Faded Crisis Fragment",
      itemClass: "Pinnacle Keys",
      baseType: "Faded Crisis Fragment",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "pinnacle",
    reason: "Arbiter of Ash Pinnacle boss key fragment.",
  },
  {
    item: {
      name: "Simulacrum Splinter",
      itemClass: "Stackable Currency",
      baseType: "Simulacrum Splinter",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "pinnacle",
    reason: "Delirium Pinnacle boss splinter.",
  },
  {
    item: {
      name: "Breach Splinter",
      itemClass: "Stackable Currency",
      baseType: "Breach Splinter",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "pinnacle",
    reason: "Xesht Breach Pinnacle boss splinter.",
  },
];

/**
 * Low-value items that should be hidden in juiced / uber_juiced mapping.
 */
export const CLUTTER_ITEMS_CHECKLIST: ClutterChecklistEntry[] = [
  {
    item: {
      name: "Scroll of Wisdom",
      itemClass: "Stackable Currency",
      baseType: "Scroll of Wisdom",
      rarity: "Normal",
      itemLevel: 79,
      areaLevel: 79,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "juiced",
    suggestion: 'Hide single Scroll of Wisdom drops in juiced maps (`Hide` with `BaseType == "Scroll of Wisdom"`).',
  },
  {
    item: {
      name: "Transmutation Shard",
      itemClass: "Stackable Currency",
      baseType: "Transmutation Shard",
      rarity: "Normal",
      itemLevel: 79,
      areaLevel: 79,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "juiced",
    suggestion: "Hide Transmutation Shards in juiced maps to cut screen clutter.",
  },
  {
    item: {
      name: "Augmentation Shard",
      itemClass: "Stackable Currency",
      baseType: "Augmentation Shard",
      rarity: "Normal",
      itemLevel: 79,
      areaLevel: 79,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "juiced",
    suggestion: "Hide Augmentation Shards in juiced maps.",
  },
  {
    item: {
      name: "Regal Shard",
      itemClass: "Stackable Currency",
      baseType: "Regal Shard",
      rarity: "Normal",
      itemLevel: 79,
      areaLevel: 79,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "juiced",
    suggestion: "Hide Regal Shards in juiced maps; full Regal Orbs drop directly.",
  },
  {
    item: {
      name: "Low-ilvl Normal Base (ilvl 65 Shortbow)",
      itemClass: "Bows",
      baseType: "Shortbow",
      rarity: "Normal",
      itemLevel: 65,
      areaLevel: 79,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "juiced",
    suggestion: "Hide low-ilvl Normal equipment bases (`Rarity Normal` with `ItemLevel < 81`) in juiced maps.",
  },
  {
    item: {
      name: "Low-ilvl Magic Base (ilvl 68 Leather Vest)",
      itemClass: "Body Armours",
      baseType: "Leather Vest",
      rarity: "Magic",
      itemLevel: 68,
      areaLevel: 79,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "juiced",
    suggestion: "Hide low-ilvl Magic equipment bases (`Rarity Magic` with `ItemLevel < 81`) in juiced maps.",
  },
  {
    item: {
      name: "Uncut Skill Gem (Level 15)",
      itemClass: "Uncut Skill Gems",
      baseType: "Uncut Skill Gem",
      rarity: "Normal",
      itemLevel: 75,
      areaLevel: 79,
      gemLevel: 15,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "juiced",
    suggestion: "Hide low-level Uncut Skill Gems (`GemLevel <= 17`) in juiced maps.",
  },
  {
    item: {
      name: "Low-tier Waystone (Tier 5)",
      itemClass: "Waystones",
      baseType: "Waystone (Tier 5)",
      rarity: "Normal",
      itemLevel: 70,
      areaLevel: 79,
      waystoneTier: 5,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "juiced",
    suggestion: "Hide low-tier Waystones (`WaystoneTier < 13`) in juiced maps.",
  },
  // Uber-juiced additional clutter
  {
    item: {
      name: "Orb of Transmutation",
      itemClass: "Stackable Currency",
      baseType: "Orb of Transmutation",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "uber_juiced",
    suggestion: "Hide single Orbs of Transmutation in uber-juiced maps.",
  },
  {
    item: {
      name: "Orb of Augmentation",
      itemClass: "Stackable Currency",
      baseType: "Orb of Augmentation",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "uber_juiced",
    suggestion: "Hide single Orbs of Augmentation in uber-juiced maps.",
  },
  {
    item: {
      name: "Uncut Skill Gem (Level 18)",
      itemClass: "Uncut Skill Gems",
      baseType: "Uncut Skill Gem",
      rarity: "Normal",
      itemLevel: 80,
      areaLevel: 82,
      gemLevel: 18,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "uber_juiced",
    suggestion: "Hide Level 18 Uncut Skill Gems in uber-juiced maps (keep Level 19-20 only).",
  },
  {
    item: {
      name: "Mid-tier Waystone (Tier 10)",
      itemClass: "Waystones",
      baseType: "Waystone (Tier 10)",
      rarity: "Normal",
      itemLevel: 75,
      areaLevel: 82,
      waystoneTier: 10,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "uber_juiced",
    suggestion: "Hide Tier 10 and below Waystones in uber-juiced maps (keep T14-T16).",
  },
  {
    item: {
      name: "Mid-ilvl Rare Base (ilvl 75 Chain Mail)",
      itemClass: "Body Armours",
      baseType: "Chain Mail",
      rarity: "Rare",
      itemLevel: 75,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    minStrictness: "uber_juiced",
    suggestion: "Hide non-endgame Rare bases (`Rarity Rare`, `ItemLevel < 81`) in uber-juiced maps.",
  },
];

/**
 * Strip `# ...` comments outside of double-quoted strings.
 */
function stripComment(line: string): { code: string; comment?: string } {
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"' && line[i - 1] !== "\\") {
      inQuotes = !inQuotes;
    } else if (ch === "#" && !inQuotes) {
      return {
        code: line.slice(0, i).trim(),
        comment: line.slice(i + 1).trim(),
      };
    }
  }
  return { code: line.trim() };
}

/**
 * Tokenize a filter line respecting double-quoted strings.
 */
function tokenizeFilterLine(code: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  const n = code.length;
  while (i < n) {
    while (i < n && /\s/.test(code[i]!)) i++;
    if (i >= n) break;
    if (code[i] === '"') {
      i++; // skip opening quote
      let val = "";
      while (i < n && code[i] !== '"') {
        if (code[i] === "\\" && i + 1 < n) {
          val += code[i + 1];
          i += 2;
        } else {
          val += code[i];
          i++;
        }
      }
      if (i < n && code[i] === '"') i++; // skip closing quote
      tokens.push(val);
    } else {
      let val = "";
      while (i < n && !/\s/.test(code[i]!) && code[i] !== '"') {
        val += code[i];
        i++;
      }
      if (val.length > 0) tokens.push(val);
    }
  }
  return tokens;
}

/**
 * Parse a PoE 2 `.filter` text into ordered blocks.
 */
export function parseLootFilter(filterText: string): ParsedLootFilter {
  if (typeof filterText !== "string") {
    throw new Error("Loot filter text must be a string");
  }
  if (Buffer.byteLength(filterText, "utf8") > MAX_FILTER_TEXT_BYTES) {
    throw new Error(`Loot filter text exceeds ${MAX_FILTER_TEXT_BYTES} byte safety limit`);
  }
  const lines = filterText.split(/\r?\n/);
  const blocks: FilterBlock[] = [];
  let current: FilterBlock | null = null;

  for (let idx = 0; idx < lines.length; idx++) {
    const lineNum = idx + 1;
    const { code, comment } = stripComment(lines[idx]!);
    if (!code) continue;

    const tokens = tokenizeFilterLine(code);
    if (tokens.length === 0) continue;

    const first = tokens[0]!;
    if (first === "Show" || first === "Hide" || first === "Minimal") {
      if (current) blocks.push(current);
      current = {
        action: first,
        line: lineNum,
        comment,
        conditions: [],
        style: {},
        hasContinue: false,
      };
      continue;
    }

    if (!current) {
      // Ignore stray lines before the first Show/Hide/Minimal block
      continue;
    }

    if (first === "Continue") {
      current.hasContinue = true;
      continue;
    }

    if (STYLE_KEYWORDS.has(first)) {
      const rest = tokens.slice(1).join(" ");
      switch (first) {
        case "SetFontSize": {
          const parsed = Number.parseInt(tokens[1] ?? "", 10);
          if (Number.isFinite(parsed)) current.style.fontSize = parsed;
          break;
        }
        case "PlayAlertSound":
        case "PlayAlertSoundPositional":
        case "CustomAlertSound":
        case "CustomAlertSoundOptional":
          current.style.alertSound = `${first} ${rest}`.trim();
          break;
        case "MinimapIcon":
          current.style.minimapIcon = rest;
          break;
        case "PlayEffect":
          current.style.playEffect = rest;
          break;
        case "SetTextColor":
          current.style.textColor = rest;
          break;
        case "SetBorderColor":
          current.style.borderColor = rest;
          break;
        case "SetBackgroundColor":
          current.style.backgroundColor = rest;
          break;
      }
      continue;
    }

    // Condition line
    let operator: ComparisonOp | null = null;
    let values: string[];
    if (tokens.length >= 2 && OPERATORS.has(tokens[1]!)) {
      operator = tokens[1] as ComparisonOp;
      values = tokens.slice(2);
    } else {
      values = tokens.slice(1);
    }

    current.conditions.push({
      keyword: first,
      operator,
      values,
      line: lineNum,
    });
  }

  if (current) blocks.push(current);

  let showBlocks = 0;
  let hideBlocks = 0;
  let minimalBlocks = 0;
  for (const b of blocks) {
    if (b.action === "Show") showBlocks++;
    else if (b.action === "Hide") hideBlocks++;
    else if (b.action === "Minimal") minimalBlocks++;
  }

  return {
    blocks,
    totalBlocks: blocks.length,
    showBlocks,
    hideBlocks,
    minimalBlocks,
  };
}

function compareNumber(actual: number, op: ComparisonOp | null, target: number): boolean {
  switch (op ?? "=") {
    case "=":
    case "==":
      return actual === target;
    case "!=":
    case "!":
      return actual !== target;
    case "<":
      return actual < target;
    case "<=":
      return actual <= target;
    case ">":
      return actual > target;
    case ">=":
      return actual >= target;
  }
}

function parseLeadingInt(raw: string): number | null {
  const m = raw.match(/^-?\d+/);
  if (!m) return null;
  const n = Number.parseInt(m[0], 10);
  return Number.isFinite(n) ? n : null;
}

function matchStringField(actual: string, op: ComparisonOp | null, values: string[]): boolean {
  if (values.length === 0) return false;
  const actualLower = actual.toLowerCase();
  if (op === "==") {
    return values.some((v) => actualLower === v.toLowerCase());
  }
  if (op === "!=") {
    return !values.some((v) => actualLower === v.toLowerCase());
  }
  if (op === "!") {
    return !values.some((v) => actualLower.includes(v.toLowerCase()));
  }
  // Default (no operator or "="): substring match per PoE filter spec
  return values.some((v) => actualLower.includes(v.toLowerCase()));
}

function matchRarity(actual: ItemRarity, op: ComparisonOp | null, values: string[]): boolean {
  if (values.length === 0) return false;
  const actualRank = RARITY_RANK[actual];

  // Multi-value list like `Rarity Normal Magic` or `Rarity == Normal Magic`
  if (values.length > 1 && (op === null || op === "=" || op === "==" || op === "!=" || op === "!")) {
    const matchesAny = values.some((v) => {
      const normalized = (v.charAt(0).toUpperCase() + v.slice(1).toLowerCase()) as ItemRarity;
      return normalized in RARITY_RANK && RARITY_RANK[normalized] === actualRank;
    });
    return op === "!=" || op === "!" ? !matchesAny : matchesAny;
  }

  const raw = values[0]!;
  const normalized = (raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()) as ItemRarity;
  if (!(normalized in RARITY_RANK)) return false;
  return compareNumber(actualRank, op, RARITY_RANK[normalized]);
}

function matchBoolean(actual: boolean, op: ComparisonOp | null, values: string[]): boolean {
  if (values.length === 0) return false;
  const raw = values[0]!.toLowerCase();
  if (raw !== "true" && raw !== "false") return false;
  const target = raw === "true";
  if (op === "!=" || op === "!") return actual !== target;
  return actual === target;
}

function matchesCondition(cond: FilterCondition, item: SimulatedItem): boolean {
  switch (cond.keyword) {
    case "Class":
      return matchStringField(item.itemClass, cond.operator, cond.values);
    case "BaseType":
      return matchStringField(item.baseType, cond.operator, cond.values);
    case "Rarity":
      return matchRarity(item.rarity, cond.operator, cond.values);
    case "ItemLevel": {
      const target = parseLeadingInt(cond.values[0] ?? "");
      return target !== null && compareNumber(item.itemLevel, cond.operator, target);
    }
    case "AreaLevel": {
      const target = parseLeadingInt(cond.values[0] ?? "");
      return target !== null && compareNumber(item.areaLevel, cond.operator, target);
    }
    case "GemLevel": {
      if (item.gemLevel === undefined) return false;
      const target = parseLeadingInt(cond.values[0] ?? "");
      return target !== null && compareNumber(item.gemLevel, cond.operator, target);
    }
    case "WaystoneTier": {
      if (item.waystoneTier === undefined) return false;
      const target = parseLeadingInt(cond.values[0] ?? "");
      return target !== null && compareNumber(item.waystoneTier, cond.operator, target);
    }
    case "Quality": {
      const target = parseLeadingInt(cond.values[0] ?? "");
      return target !== null && compareNumber(item.quality ?? 0, cond.operator, target);
    }
    case "Sockets": {
      const target = parseLeadingInt(cond.values[0] ?? "");
      return target !== null && compareNumber(item.sockets ?? 0, cond.operator, target);
    }
    case "StackSize": {
      const target = parseLeadingInt(cond.values[0] ?? "");
      return target !== null && compareNumber(item.stackSize ?? 1, cond.operator, target);
    }
    case "Corrupted":
      return matchBoolean(item.corrupted ?? false, cond.operator, cond.values);
    case "Mirrored":
      return matchBoolean(item.mirrored ?? false, cond.operator, cond.values);
    case "Identified":
      return matchBoolean(item.identified ?? false, cond.operator, cond.values);
    default:
      // Unmodeled/specialized condition (e.g. FracturedItem, HasExplicitMod):
      // conservatively does not match generic synthetic items.
      return false;
  }
}

/**
 * Evaluate a single item against a parsed loot filter using top-down first-match-wins
 * (respecting `Continue` blocks and default fallback `Show`).
 */
export function evaluateItemAgainstFilter(
  filter: ParsedLootFilter,
  item: SimulatedItem,
): FilterEvaluationResult {
  let matchedAction: FilterAction | null = null;
  let matchedLine: number | null = null;
  let mergedStyle: FilterStyle = {};

  for (const block of filter.blocks) {
    const allMatch = block.conditions.every((cond) => matchesCondition(cond, item));
    if (!allMatch) continue;

    matchedAction = block.action;
    matchedLine = block.line;
    mergedStyle = { ...mergedStyle, ...block.style };

    if (!block.hasContinue) {
      return {
        action: matchedAction,
        matchedRuleLine: matchedLine,
        style: mergedStyle,
        isDefaultFallback: false,
      };
    }
  }

  if (matchedAction !== null) {
    return {
      action: matchedAction,
      matchedRuleLine: matchedLine,
      style: mergedStyle,
      isDefaultFallback: false,
    };
  }

  // PoE default behavior when no block matches: item is shown with default label.
  return {
    action: "Show",
    matchedRuleLine: null,
    style: {},
    isDefaultFallback: true,
  };
}

/**
 * Infer PoE 2 item class from a PoB item slot name and base type for build-aware auditing.
 */
function inferItemClassFromSlot(slot: string, base: string): string | null {
  const s = slot.toLowerCase();
  const b = base.toLowerCase();
  if (s.includes("helmet") || s.includes("helm")) return "Helmets";
  if (s.includes("body") || s.includes("armour")) return "Body Armours";
  if (s.includes("glove")) return "Gloves";
  if (s.includes("boot")) return "Boots";
  if (s.includes("belt")) return "Belts";
  if (s.includes("amulet")) return "Amulets";
  if (s.includes("ring")) return "Rings";
  if (s.includes("weapon")) {
    if (b.includes("bow") && !b.includes("crossbow")) return "Bows";
    if (b.includes("crossbow")) return "Crossbows";
    if (b.includes("quiver")) return "Quivers";
    if (b.includes("wand")) return "Wands";
    if (b.includes("quarterstaff")) return "Quarterstaves";
    if (b.includes("staff")) return "Staves";
    if (b.includes("sceptre")) return "Sceptres";
    if (b.includes("focus")) return "Foci";
    if (b.includes("buckler")) return "Bucklers";
    if (b.includes("shield")) return "Shields";
    if (b.includes("spear")) return "Spears";
    if (b.includes("mace") || b.includes("maul") || b.includes("hammer")) return "Maces";
  }
  return null;
}

/**
 * Scan all BaseType conditions in a parsed filter for PoE 2 1.0.0 / 1.0.0c renamed or removed BaseTypes.
 */
export function findDeprecatedBaseTypes(parsed: ParsedLootFilter): DeprecatedBaseTypeFinding[] {
  const findings: DeprecatedBaseTypeFinding[] = [];
  const seen = new Set<string>();

  for (const block of parsed.blocks) {
    for (const cond of block.conditions) {
      if (cond.keyword.toLowerCase() !== "basetype") continue;
      for (const rawVal of cond.values) {
        const key = rawVal.trim().toLowerCase();
        if (!key) continue;
        const dedupKey = `${cond.line}:${key}`;
        if (seen.has(dedupKey)) continue;

        const renamed = RENAMED_BASETYPE_LOOKUP.get(key);
        if (renamed) {
          seen.add(dedupKey);
          findings.push({
            baseType: renamed.from,
            status: "renamed",
            replacement: renamed.to,
            line: cond.line,
            severity: "critical",
            reason: `BaseType "${renamed.from}" was renamed to "${renamed.to}" in PoE 2 1.0; PoE 2 fails to parse the entire filter and unhides all junk if an old BaseType remains.`,
          });
          continue;
        }

        const removed = REMOVED_BASETYPE_LOOKUP.get(key);
        if (removed) {
          seen.add(dedupKey);
          findings.push({
            baseType: removed,
            status: "removed",
            line: cond.line,
            severity: "critical",
            reason: `BaseType "${removed}" was removed in PoE 2 1.0.0; PoE 2 fails to parse the entire filter and unhides all junk if a removed BaseType remains.`,
          });
        }
      }
    }
  }

  return findings;
}

/**
 * Generate a ready-to-paste PoE 2 `.filter` override block for all hidden valuables
 * and line-level replacement notes for any critical deprecated/removed BaseType errors.
 */
function buildSuggestedPatch(
  hiddenEntries: ValuableChecklistEntry[],
  deprecatedFindings: DeprecatedBaseTypeFinding[] = [],
): string {
  if (hiddenEntries.length === 0 && deprecatedFindings.length === 0) return "";

  const sections: string[] = [];

  if (deprecatedFindings.length > 0) {
    const fixLines = deprecatedFindings.map((f) =>
      f.status === "renamed" && f.replacement
        ? `# Line ${f.line}: Replace "${f.baseType}" -> "${f.replacement}"`
        : `# Line ${f.line}: Remove "${f.baseType}" (removed in PoE 2 1.0.0)`,
    );
    sections.push(
      [
        "# =============================================================================",
        "# CRITICAL: PoE 2 PARSE ERROR FIXES — Edit these lines in-place in your .filter",
        "# PoE 2 rejects the entire filter and unhides all junk if any old BaseType stays.",
        ...fixLines,
        "# =============================================================================",
      ].join("\n"),
    );
  }

  if (hiddenEntries.length > 0) {
    sections.push(
      [
        "# =============================================================================",
        "# EXILE-MCP SAFETY OVERRIDE PATCH — Paste at the VERY TOP of your .filter file",
        "# Rescues valuable items that were hidden by your current filter rules.",
        "# =============================================================================",
      ].join("\n"),
    );
  }

  // Group simple BaseType currency/omen/socketable/pinnacle items by class
  const bySimpleClass = new Map<string, string[]>();
  const topBases: ValuableChecklistEntry[] = [];
  const gems: ValuableChecklistEntry[] = [];
  const waystones: ValuableChecklistEntry[] = [];
  const uniqueJewels: ValuableChecklistEntry[] = [];

  for (const entry of hiddenEntries) {
    if (entry.category === "top_base" || entry.category === "build_base") {
      topBases.push(entry);
    } else if (entry.category === "gem") {
      gems.push(entry);
    } else if (entry.category === "waystone") {
      waystones.push(entry);
    } else if (entry.category === "unique_jewel") {
      uniqueJewels.push(entry);
    } else {
      const list = bySimpleClass.get(entry.item.itemClass) ?? [];
      if (!list.includes(entry.item.baseType)) list.push(entry.item.baseType);
      bySimpleClass.set(entry.item.itemClass, list);
    }
  }

  for (const [itemClass, bases] of bySimpleClass.entries()) {
    const quoted = bases.map((b) => `"${b}"`).join(" ");
    sections.push(
      [
        `Show # Exile-MCP Rescue: ${itemClass}`,
        `    Class == "${itemClass}"`,
        `    BaseType == ${quoted}`,
        `    SetFontSize 45`,
        `    SetTextColor 255 0 0 255`,
        `    SetBorderColor 255 0 0 255`,
        `    SetBackgroundColor 255 255 255 255`,
        `    PlayAlertSound 6 300`,
        `    MinimapIcon 0 Red Star`,
        `    PlayEffect Red`,
      ].join("\n"),
    );
  }

  if (uniqueJewels.length > 0) {
    const bases = [...new Set(uniqueJewels.map((e) => e.item.baseType))];
    const quoted = bases.map((b) => `"${b}"`).join(" ");
    sections.push(
      [
        `Show # Exile-MCP Rescue: Chase Unique Jewels`,
        `    Class == "Jewels"`,
        `    Rarity == Unique`,
        `    BaseType == ${quoted}`,
        `    SetFontSize 45`,
        `    SetTextColor 175 96 37 255`,
        `    SetBorderColor 175 96 37 255`,
        `    SetBackgroundColor 255 255 255 255`,
        `    PlayAlertSound 6 300`,
        `    MinimapIcon 0 Brown Star`,
        `    PlayEffect Brown`,
      ].join("\n"),
    );
  }

  if (topBases.length > 0) {
    const bases = [...new Set(topBases.map((e) => e.item.baseType))];
    const quoted = bases.map((b) => `"${b}"`).join(" ");
    sections.push(
      [
        `Show # Exile-MCP Rescue: ilvl 82+ Top / Build Crafting Bases`,
        `    ItemLevel >= 82`,
        `    BaseType == ${quoted}`,
        `    SetFontSize 40`,
        `    SetBorderColor 255 207 132 255`,
        `    SetBackgroundColor 30 30 30 240`,
        `    PlayAlertSound 2 200`,
        `    MinimapIcon 1 Yellow Diamond`,
        `    PlayEffect Yellow`,
      ].join("\n"),
    );
  }

  if (gems.length > 0) {
    const classes = [...new Set(gems.map((e) => e.item.itemClass))];
    const minLevel = Math.min(...gems.map((e) => e.item.gemLevel ?? 20));
    const quotedClasses = classes.map((c) => `"${c}"`).join(" ");
    sections.push(
      [
        `Show # Exile-MCP Rescue: High-Level Uncut Gems`,
        `    Class == ${quotedClasses}`,
        `    GemLevel >= ${minLevel}`,
        `    SetFontSize 45`,
        `    SetTextColor 27 162 155 255`,
        `    SetBorderColor 27 162 155 255`,
        `    SetBackgroundColor 255 255 255 255`,
        `    PlayAlertSound 6 300`,
        `    MinimapIcon 0 Cyan Star`,
        `    PlayEffect Cyan`,
      ].join("\n"),
    );
  }

  if (waystones.length > 0) {
    const minTier = Math.min(...waystones.map((e) => e.item.waystoneTier ?? 15));
    sections.push(
      [
        `Show # Exile-MCP Rescue: High-Tier Waystones`,
        `    Class == "Waystones"`,
        `    WaystoneTier >= ${minTier}`,
        `    SetFontSize 42`,
        `    SetBorderColor 255 255 255 255`,
        `    PlayAlertSound 4 250`,
        `    MinimapIcon 1 White Square`,
        `    PlayEffect White`,
      ].join("\n"),
    );
  }

  return sections.join("\n\n");
}

/**
 * Audit a PoE 2 `.filter` file for accidentally hidden valuables and juiced-map clutter.
 * Optionally parses a PoB2 code/XML to also protect your build's equipped crafting bases.
 */
export function auditLootFilter(input: AuditLootFilterInput): AuditLootFilterResult {
  const strictness: FilterStrictness = input.strictness ?? "mapping";
  const parsed = parseLootFilter(input.filter_text ?? "");

  // Build checklist: start with curated PoE 2 1.0 valuables
  const checklist: ValuableChecklistEntry[] = [...VALUABLE_ITEMS_CHECKLIST];
  let buildContext: AuditLootFilterResult["build_context"];

  if (input.code_or_xml && input.code_or_xml.trim().length > 0) {
    try {
      const build = parsePobBuild(input.code_or_xml);
      const existingBases = new Set(checklist.map((c) => c.item.baseType.toLowerCase()));
      const trackedBases: string[] = [];

      for (const equipped of build.items) {
        if (equipped.isSwap) continue;
        if (!equipped.base || equipped.base.trim().length === 0) continue;
        // Skip flasks/charms/jewels here (focus on craftable gear bases)
        const itemClass = inferItemClassFromSlot(equipped.slot, equipped.base);
        if (!itemClass) continue;

        const baseKey = equipped.base.toLowerCase();
        if (!trackedBases.includes(equipped.base)) {
          trackedBases.push(equipped.base);
        }

        if (!existingBases.has(baseKey)) {
          existingBases.add(baseKey);
          checklist.push({
            item: {
              name: `ilvl 82 ${equipped.base} (Build Base: ${equipped.slot})`,
              itemClass,
              baseType: equipped.base,
              rarity: "Normal",
              itemLevel: 82,
              areaLevel: 82,
              corrupted: false,
              mirrored: false,
            },
            category: "build_base",
            reason: `Equipped ${equipped.slot} base in your PoB2 build (${build.ascendancy || build.className}); hiding ilvl 82+ copies prevents crafting upgrades.`,
          });
        }
      }

      buildContext = {
        className: build.className,
        ascendancy: build.ascendancy,
        level: build.level,
        trackedBases,
      };
    } catch {
      // Gracefully ignore malformed PoB input rather than failing the filter audit
    }
  }

  // 0. Check for renamed or removed PoE 2 1.0.0 / 1.0.0c BaseTypes (causes PoE 2 parse failure)
  const deprecated_basetypes = findDeprecatedBaseTypes(parsed);

  // 1. Evaluate Valuable Items Checklist
  const hidden_valuables: HiddenValuableFinding[] = [];
  const hiddenEntries: ValuableChecklistEntry[] = [];

  for (const entry of checklist) {
    const evalResult = evaluateItemAgainstFilter(parsed, entry.item);
    if (evalResult.action === "Hide") {
      hidden_valuables.push({
        item: entry.item.name,
        category: entry.category,
        matchedRuleLine: evalResult.matchedRuleLine ?? 0,
        reason: entry.reason,
      });
      hiddenEntries.push(entry);
    }
  }

  // 2. Evaluate Juiced-Map Clutter Audit
  const clutter_warnings: ClutterWarningFinding[] = [];
  if (strictness === "juiced" || strictness === "uber_juiced") {
    for (const clutter of CLUTTER_ITEMS_CHECKLIST) {
      if (strictness === "juiced" && clutter.minStrictness === "uber_juiced") {
        continue;
      }
      const evalResult = evaluateItemAgainstFilter(parsed, clutter.item);
      if (evalResult.action === "Show") {
        const suggestion = evalResult.isDefaultFallback
          ? `${clutter.suggestion} (Item fell through to default Show — add a catch-all Hide block at the end of your filter.)`
          : clutter.suggestion;
        clutter_warnings.push({
          item: clutter.item.name,
          matchedRuleLine: evalResult.matchedRuleLine,
          suggestion,
        });
      }
    }
  }

  // 3. Determine verdict
  let verdict: AuditVerdict = "safe";
  if (deprecated_basetypes.length > 0) {
    verdict = "parse_error";
  } else if (hidden_valuables.length > 0) {
    verdict = "hiding_valuables";
  } else if (clutter_warnings.length > 0) {
    verdict = "cluttered";
  }

  // 4. Generate ready-to-paste override patch for hidden valuables and deprecated BaseTypes
  const suggested_patch = buildSuggestedPatch(hiddenEntries, deprecated_basetypes);

  return {
    verdict,
    hidden_valuables,
    clutter_warnings,
    deprecated_basetypes,
    stats: {
      totalBlocks: parsed.totalBlocks,
      showBlocks: parsed.showBlocks,
      hideBlocks: parsed.hideBlocks,
      minimalBlocks: parsed.minimalBlocks,
    },
    suggested_patch,
    strictness,
    ...(input.league ? { league: input.league } : {}),
    ...(buildContext ? { build_context: buildContext } : {}),
  };
}
