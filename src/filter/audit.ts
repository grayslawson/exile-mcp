import { parsePoe2Item } from "../crafting/parser.js";
import { parsePobBuild } from "../pob/parser.js";
import { POE2_REMOVED_RUNES } from "../pob/runes.js";

/** Maximum accepted loot filter text size (5 MiB) to prevent CPU/memory DoS. */
export const MAX_FILTER_TEXT_BYTES = 5 * 1024 * 1024;

export type FilterStrictness = "mapping" | "juiced" | "uber_juiced";
export type FilterAction = "Show" | "Hide" | "Minimal";
export type ItemRarity = "Normal" | "Magic" | "Rare" | "Unique";
export type AuditVerdict = "safe" | "hiding_valuables" | "cluttered" | "parse_error" | "unsafe";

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

export interface FilterStatement {
  keyword: string;
  args: string[];
  raw: string;
  line: number;
  afterContinue: boolean;
}

export interface FilterBlock {
  action: FilterAction;
  line: number;
  comment?: string;
  conditions: FilterCondition[];
  style: FilterStyle;
  hasContinue: boolean;
  statements?: FilterStatement[];
}

export type FilterGrammarDiagnosticCode =
  | "poe1_only_condition"
  | "statement_after_continue"
  | "value_out_of_range"
  | "contradictory_condition"
  | "optional_sound_without_fallback"
  | "has_explicit_mod_space"
  | "removed_basetype_1_0"
  | "removed_poe1_item"
  | "shadowed_rule"
  | "ruthless_minimal_action";

export interface FilterGrammarDiagnostic {
  code: FilterGrammarDiagnosticCode;
  severity: "error" | "warning";
  line: number;
  message: string;
  fixHint: string;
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

export interface CascadeTraceEntry {
  line: number;
  action: FilterAction;
  continued: boolean;
  section: string | null;
  matchedConditions: string[];
  appliedActions: string[];
}

export interface SimulateItemDropResult {
  finalAction: FilterAction;
  matchedRuleLine: number | null;
  isDefaultFallback: boolean;
  style: FilterStyle;
  cascade_trace: CascadeTraceEntry[];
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
  /** Suppress `ruthless_minimal_action` warnings for intentionally Ruthless filters. */
  ruthless?: boolean;
}

export interface AuditLootFilterResult {
  verdict: AuditVerdict;
  hidden_valuables: HiddenValuableFinding[];
  clutter_warnings: ClutterWarningFinding[];
  deprecated_basetypes: DeprecatedBaseTypeFinding[];
  grammar_diagnostics: FilterGrammarDiagnostic[];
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

export const REMOVED_POE1_ITEMS: readonly string[] = [
  "Orb of Alteration",
  "Orb of Scouring",
  "Chromatic Orb",
  "Blessed Orb",
  "Orb of Regret",
  "Omen of Corruption",
  "Omen of Recombination",
  "Expedition Recombinator",
  "Cartographer's Chisel",
  "Instilling Orb",
  "Enkindling Orb",
];

const REMOVED_POE1_ITEM_LOOKUP = new Map<string, string>(
  REMOVED_POE1_ITEMS.map((name) => [name.toLowerCase(), name]),
);

const REMOVED_1_0_RUNE_LOOKUP = new Map<string, string>(
  POE2_REMOVED_RUNES.map((name) => [name.toLowerCase(), name]),
);

const POE1_ONLY_CONDITION_HINTS: Readonly<Record<string, string>> = {
  linkedsockets: "Remove LinkedSockets; PoE 2 has no linked sockets. Use Sockets instead.",
  socketgroup: "Remove SocketGroup; PoE 2 has no colored socket links. Use Sockets instead.",
  rgb: "Remove RGB; PoE 2 has no chromatic socket colors.",
  shaperitem: "Remove ShaperItem; Shaper influence does not exist in PoE 2.",
  elderitem: "Remove ElderItem; Elder influence does not exist in PoE 2.",
  synthesiseditem: "Remove SynthesisedItem; Synthesised items do not exist in PoE 2.",
};

const NUMERIC_CONDITION_KEYWORDS = new Set<string>([
  "itemlevel",
  "arealevel",
  "quality",
  "sockets",
  "gemlevel",
  "waystonetier",
  "stacksize",
  "basearmour",
  "baseevasion",
  "baseenergyshield",
  "baseward",
  "droplevel",
  "height",
  "width",
]);

const NON_NEGATIVE_CONDITION_KEYWORDS = new Set<string>([
  "itemlevel",
  "arealevel",
  "quality",
  "sockets",
  "gemlevel",
  "waystonetier",
  "stacksize",
]);

const BOOLEAN_CONDITION_KEYWORDS = new Set<string>([
  "corrupted",
  "mirrored",
  "identified",
  "fractureditem",
  "anyenchantment",
  "replica",
]);

const STRING_CONDITION_KEYWORDS = new Set<string>(["class", "basetype"]);

const SOUND_FALLBACK_KEYWORDS = new Set<string>([
  "playalertsound",
  "playalertsoundpositional",
]);

const SOUND_VOLUME_KEYWORDS = new Set<string>([
  "playalertsound",
  "playalertsoundpositional",
  "customalertsound",
  "customalertsoundoptional",
]);

const COLOR_KEYWORDS = new Set<string>([
  "settextcolor",
  "setbordercolor",
  "setbackgroundcolor",
]);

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
      itemClass: "Augment",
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
      itemClass: "Augment",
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
      itemClass: "Augment",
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
  {
    item: {
      name: "Serle's Triumph",
      itemClass: "Augment",
      baseType: "Serle's Triumph",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "Conquerors 1.0 chase socket-bound rune (+1 Suffix Modifier allowed).",
  },
  {
    item: {
      name: "Astrid's Creativity",
      itemClass: "Augment",
      baseType: "Astrid's Creativity",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "Conquerors 1.0 chase socket-bound rune (+1 Crafted Modifier).",
  },
  {
    item: {
      name: "Aldur's Legacy",
      itemClass: "Augment",
      baseType: "Aldur's Legacy",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "Conquerors 1.0 chase socketable rune.",
  },
  {
    item: {
      name: "Soul Core of Azcapa",
      itemClass: "Augment",
      baseType: "Soul Core of Azcapa",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "High-value Ultimatum Soul Core socketable.",
  },
  {
    item: {
      name: "Soul Core of Tacati",
      itemClass: "Augment",
      baseType: "Soul Core of Tacati",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "High-value Ultimatum Soul Core socketable.",
  },
  {
    item: {
      name: "Soul Core of Citaqualotl",
      itemClass: "Augment",
      baseType: "Soul Core of Citaqualotl",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "socketable",
    reason: "High-value Ultimatum Soul Core socketable.",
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

  // PoE 2 1.0 Crafting & Endgame Drops
  {
    item: {
      name: "Greater Essence of Haste",
      itemClass: "Stackable Currency",
      baseType: "Greater Essence of Haste",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "Core PoE 2 1.0 crafting essence.",
  },
  {
    item: {
      name: "Perfect Essence of Haste",
      itemClass: "Stackable Currency",
      baseType: "Perfect Essence of Haste",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "Top-tier PoE 2 1.0 deterministic crafting essence.",
  },
  {
    item: {
      name: "Sibilant Catalyst",
      itemClass: "Stackable Currency",
      baseType: "Sibilant Catalyst",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "High-value Breach jewellery catalyst.",
  },
  {
    item: {
      name: "Concentrated Liquid Isolation",
      itemClass: "Stackable Currency",
      baseType: "Concentrated Liquid Isolation",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "High-value Delirium Liquid Emotion for anoints and instilling.",
  },
  {
    item: {
      name: "Ancient Jawbone",
      itemClass: "Stackable Currency",
      baseType: "Ancient Jawbone",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "High-tier Abyssal Bone used for Well of Souls desecration crafting.",
  },
  {
    item: {
      name: "Preserved Jawbone",
      itemClass: "Stackable Currency",
      baseType: "Preserved Jawbone",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "Core Abyssal Bone used for Well of Souls desecration crafting.",
  },
  {
    item: {
      name: "Void Flux",
      itemClass: "Stackable Currency",
      baseType: "Void Flux",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      stackSize: 1,
      corrupted: false,
      mirrored: false,
    },
    category: "currency",
    reason: "High-value Expedition Flux crafting currency.",
  },
  {
    item: {
      name: "Ritual Tablet",
      itemClass: "Tablets",
      baseType: "Ritual Tablet",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "pinnacle",
    reason: "Endgame Precursor Tablet used to juice Atlas maps.",
  },
  {
    item: {
      name: "Expedition Logbook",
      itemClass: "Expedition Logbook",
      baseType: "Expedition Logbook",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "pinnacle",
    reason: "Endgame Expedition encounter key.",
  },
  {
    item: {
      name: "Djinn Barya",
      itemClass: "Trial Coins",
      baseType: "Djinn Barya",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "pinnacle",
    reason: "Trial of the Sekhemas key.",
  },
  {
    item: {
      name: "Inscribed Ultimatum",
      itemClass: "Inscribed Ultimatum",
      baseType: "Inscribed Ultimatum",
      rarity: "Normal",
      itemLevel: 82,
      areaLevel: 82,
      corrupted: false,
      mirrored: false,
    },
    category: "pinnacle",
    reason: "Trial of Chaos key.",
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
        statements: [],
      };
      continue;
    }

    if (!current) {
      // Ignore stray lines before the first Show/Hide/Minimal block
      continue;
    }

    const afterContinue = current.hasContinue;
    current.statements?.push({
      keyword: first,
      args: tokens.slice(1),
      raw: code,
      line: lineNum,
      afterContinue,
    });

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

function simulatedItemFromRaw(raw: string): SimulatedItem {
  const parsed = parsePoe2Item(raw);
  const rawRarity = parsed.rarity;
  const rarity: ItemRarity =
    rawRarity === "magic"
      ? "Magic"
      : rawRarity === "rare"
        ? "Rare"
        : rawRarity === "unique"
          ? "Unique"
          : "Normal";

  const areaMatch = raw.match(/^\s*Area Level:\s*(\d+)/im);
  const areaLevel = areaMatch ? Number.parseInt(areaMatch[1]!, 10) : parsed.ilvl;

  let gemLevel: number | undefined;
  const itemClassLower = (parsed.itemClass ?? "").toLowerCase();
  if (itemClassLower.includes("gem")) {
    const gemMatch = raw.match(/^\s*(?:Gem\s+)?Level:\s*(\d+)/im);
    if (gemMatch) {
      const n = Number.parseInt(gemMatch[1]!, 10);
      if (Number.isFinite(n)) gemLevel = n;
    }
  }

  let waystoneTier: number | undefined = parsed.waystoneMeta?.tier;
  if (waystoneTier === undefined) {
    const wsMatch = `${parsed.baseType} ${parsed.name} ${raw}`.match(/Waystone\s*\(Tier\s*(\d+)\)/i);
    if (wsMatch) {
      const n = Number.parseInt(wsMatch[1]!, 10);
      if (Number.isFinite(n)) waystoneTier = n;
    }
  }

  let stackSize: number | undefined;
  const stackMatch = raw.match(/^\s*Stack Size:\s*([\d,]+)/im);
  if (stackMatch) {
    const n = Number.parseInt(stackMatch[1]!.replace(/,/g, ""), 10);
    if (Number.isFinite(n)) stackSize = n;
  }

  const identified = !/^\s*Unidentified\s*$/im.test(raw);

  return {
    name: parsed.name || parsed.baseType,
    itemClass: parsed.itemClass ?? "",
    baseType: parsed.baseType || parsed.name,
    rarity,
    itemLevel: parsed.ilvl,
    areaLevel,
    ...(gemLevel !== undefined ? { gemLevel } : {}),
    ...(waystoneTier !== undefined ? { waystoneTier } : {}),
    quality: parsed.quality,
    sockets: parsed.sockets,
    ...(stackSize !== undefined ? { stackSize } : {}),
    corrupted: parsed.corrupted,
    mirrored: parsed.mirrored,
    identified,
  };
}

function extractSectionMap(filterText: string): Map<number, string | null> {
  const lines = filterText.split(/\r?\n/);
  const map = new Map<number, string | null>();
  let activeBracketSection: string | null = null;
  let pendingLeadingComment: string | null = null;
  let insideBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const lineNum = i + 1;
    const raw = lines[i]!;
    const trimmed = raw.trim();

    if (!trimmed) {
      continue;
    }

    if (trimmed.startsWith("#")) {
      const body = trimmed.replace(/^#+\s*/, "").trim();
      if (!body || /^[-=*_~]{3,}$/.test(body)) continue;
      if (/^\[\[.+?\]\]/.test(body)) {
        activeBracketSection = body;
        pendingLeadingComment = null;
      } else if (!insideBlock) {
        pendingLeadingComment = body;
      }
      continue;
    }

    const { code } = stripComment(raw);
    const tokens = code ? tokenizeFilterLine(code) : [];
    const first = tokens[0];
    if (first === "Show" || first === "Hide" || first === "Minimal") {
      insideBlock = true;
      map.set(lineNum, activeBracketSection ?? pendingLeadingComment);
      pendingLeadingComment = null;
    }
  }

  return map;
}

function formatConditionForTrace(cond: FilterCondition): string {
  const opPart = cond.operator ? ` ${cond.operator}` : "";
  const valPart = cond.values
    .map((v) => (/\s/.test(v) || cond.keyword === "Class" || cond.keyword === "BaseType" ? `"${v}"` : v))
    .join(" ");
  return valPart ? `${cond.keyword}${opPart} ${valPart}` : `${cond.keyword}${opPart}`;
}

function getActiveBlockStyleAndActions(block: FilterBlock): {
  style: FilterStyle;
  appliedActions: string[];
} {
  if (!block.statements) {
    const actions: string[] = [];
    if (block.style.fontSize !== undefined) actions.push(`SetFontSize ${block.style.fontSize}`);
    if (block.style.textColor) actions.push(`SetTextColor ${block.style.textColor}`);
    if (block.style.borderColor) actions.push(`SetBorderColor ${block.style.borderColor}`);
    if (block.style.backgroundColor) actions.push(`SetBackgroundColor ${block.style.backgroundColor}`);
    if (block.style.alertSound) actions.push(block.style.alertSound);
    if (block.style.minimapIcon) actions.push(`MinimapIcon ${block.style.minimapIcon}`);
    if (block.style.playEffect) actions.push(`PlayEffect ${block.style.playEffect}`);
    return { style: { ...block.style }, appliedActions: actions };
  }

  const style: FilterStyle = {};
  const appliedActions: string[] = [];

  for (const stmt of block.statements) {
    if (stmt.afterContinue) continue;
    if (!STYLE_KEYWORDS.has(stmt.keyword)) continue;
    appliedActions.push(stmt.raw);
    const rest = stmt.args.join(" ");
    switch (stmt.keyword) {
      case "SetFontSize": {
        const parsed = Number.parseInt(stmt.args[0] ?? "", 10);
        if (Number.isFinite(parsed)) style.fontSize = parsed;
        break;
      }
      case "PlayAlertSound":
      case "PlayAlertSoundPositional":
      case "CustomAlertSound":
      case "CustomAlertSoundOptional":
        style.alertSound = `${stmt.keyword} ${rest}`.trim();
        break;
      case "MinimapIcon":
        style.minimapIcon = rest;
        break;
      case "PlayEffect":
        style.playEffect = rest;
        break;
      case "SetTextColor":
        style.textColor = rest;
        break;
      case "SetBorderColor":
        style.borderColor = rest;
        break;
      case "SetBackgroundColor":
        style.backgroundColor = rest;
        break;
    }
  }

  return { style, appliedActions };
}

/**
 * Simulates dropping a PoE 2 item (`Ctrl+C` raw text or structured `SimulatedItem`)
 * through a loot filter top-to-bottom, recording every matching rule in `cascade_trace`
 * and merging styles across `Continue` blocks until a terminal rule matches.
 */
export function simulateItemDrop(
  filterText: string,
  rawItemOrItem: string | SimulatedItem,
): SimulateItemDropResult {
  const parsedFilter = parseLootFilter(filterText);
  const sectionMap = extractSectionMap(filterText);
  const item =
    typeof rawItemOrItem === "string"
      ? simulatedItemFromRaw(rawItemOrItem)
      : rawItemOrItem;

  const cascade_trace: CascadeTraceEntry[] = [];
  let finalAction: FilterAction | null = null;
  let matchedRuleLine: number | null = null;
  let mergedStyle: FilterStyle = {};

  for (const block of parsedFilter.blocks) {
    const activeConds = getActiveConditions(block);
    const allMatch = activeConds.every((cond) => matchesCondition(cond, item));
    if (!allMatch) continue;

    const { style: blockStyle, appliedActions } = getActiveBlockStyleAndActions(block);
    finalAction = block.action;
    matchedRuleLine = block.line;
    mergedStyle = { ...mergedStyle, ...blockStyle };

    cascade_trace.push({
      line: block.line,
      action: block.action,
      continued: block.hasContinue,
      section: sectionMap.get(block.line) ?? block.comment ?? null,
      matchedConditions: activeConds.map(formatConditionForTrace),
      appliedActions,
    });

    if (!block.hasContinue) {
      return {
        finalAction,
        matchedRuleLine,
        isDefaultFallback: false,
        style: mergedStyle,
        cascade_trace,
      };
    }
  }

  if (finalAction !== null) {
    return {
      finalAction,
      matchedRuleLine,
      isDefaultFallback: false,
      style: mergedStyle,
      cascade_trace,
    };
  }

  return {
    finalAction: "Show",
    matchedRuleLine: null,
    isDefaultFallback: true,
    style: {},
    cascade_trace,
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

interface NumericDomain {
  lo: number;
  hi: number;
  allowed: Set<number> | null;
  excluded: Set<number>;
}

function createFullNumericDomain(): NumericDomain {
  return {
    lo: Number.NEGATIVE_INFINITY,
    hi: Number.POSITIVE_INFINITY,
    allowed: null,
    excluded: new Set<number>(),
  };
}

function isStrictIntToken(raw: string): number | null {
  if (!/^-?\d+$/.test(raw.trim())) return null;
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isSafeInteger(n) ? n : null;
}

function applyNumericCondition(domain: NumericDomain, cond: FilterCondition): NumericDomain {
  const op = cond.operator ?? "=";
  const nums = cond.values
    .map((v) => isStrictIntToken(v))
    .filter((v): v is number => v !== null);
  if (nums.length === 0) return domain;

  const next: NumericDomain = {
    lo: domain.lo,
    hi: domain.hi,
    allowed: domain.allowed ? new Set(domain.allowed) : null,
    excluded: new Set(domain.excluded),
  };

  if (op === "=" || op === "==") {
    const condSet = new Set(nums);
    if (next.allowed === null) {
      next.allowed = condSet;
    } else {
      next.allowed = new Set([...next.allowed].filter((x) => condSet.has(x)));
    }
    return next;
  }

  if (op === "!=" || op === "!") {
    for (const n of nums) next.excluded.add(n);
    return next;
  }

  const target = nums[0]!;
  if (op === ">") next.lo = Math.max(next.lo, target + 1);
  else if (op === ">=") next.lo = Math.max(next.lo, target);
  else if (op === "<") next.hi = Math.min(next.hi, target - 1);
  else if (op === "<=") next.hi = Math.min(next.hi, target);

  return next;
}

function isNumericDomainEmpty(domain: NumericDomain): boolean {
  if (domain.lo > domain.hi) return true;
  if (domain.allowed !== null) {
    for (const v of domain.allowed) {
      if (v >= domain.lo && v <= domain.hi && !domain.excluded.has(v)) {
        return false;
      }
    }
    return true;
  }
  if (domain.lo === domain.hi && domain.excluded.has(domain.lo)) return true;
  return false;
}

function numericDomainContains(outer: NumericDomain, value: number): boolean {
  if (value < outer.lo || value > outer.hi) return false;
  if (outer.excluded.has(value)) return false;
  if (outer.allowed !== null && !outer.allowed.has(value)) return false;
  return true;
}

function isNumericDomainSubset(inner: NumericDomain, outer: NumericDomain): boolean {
  if (inner.allowed !== null) {
    for (const v of inner.allowed) {
      if (!numericDomainContains(inner, v)) continue;
      if (!numericDomainContains(outer, v)) return false;
    }
    return true;
  }
  if (outer.allowed !== null) return false;
  if (inner.lo < outer.lo || inner.hi > outer.hi) return false;
  for (const ex of outer.excluded) {
    if (ex >= inner.lo && ex <= inner.hi && !inner.excluded.has(ex)) {
      return false;
    }
  }
  return true;
}

function computeRaritySet(conditions: readonly FilterCondition[]): Set<number> {
  const allowed = new Set<number>([0, 1, 2, 3]);
  for (const cond of conditions) {
    if (cond.keyword.toLowerCase() !== "rarity") continue;
    for (const rank of [...allowed]) {
      const rarityName = (["Normal", "Magic", "Rare", "Unique"] as const)[rank]!;
      if (!matchRarity(rarityName, cond.operator, cond.values)) {
        allowed.delete(rank);
      }
    }
  }
  return allowed;
}

function computeBooleanSet(conditions: readonly FilterCondition[], keywordLower: string): Set<boolean> {
  const allowed = new Set<boolean>([true, false]);
  for (const cond of conditions) {
    if (cond.keyword.toLowerCase() !== keywordLower) continue;
    for (const val of [...allowed]) {
      if (!matchBoolean(val, cond.operator, cond.values)) {
        allowed.delete(val);
      }
    }
  }
  return allowed;
}

function computeNumericDomain(conditions: readonly FilterCondition[], keywordLower: string): NumericDomain {
  let domain = createFullNumericDomain();
  for (const cond of conditions) {
    if (cond.keyword.toLowerCase() !== keywordLower) continue;
    domain = applyNumericCondition(domain, cond);
  }
  return domain;
}

function getActiveConditions(block: FilterBlock): FilterCondition[] {
  if (!block.statements) return block.conditions;
  const afterLines = new Set(
    block.statements.filter((s) => s.afterContinue).map((s) => s.line),
  );
  return block.conditions.filter((c) => !afterLines.has(c.line));
}

function normalizeConditionSignature(cond: FilterCondition): string {
  const kw = cond.keyword.toLowerCase();
  const op = cond.operator ?? "=";
  const vals = [...cond.values].map((v) => v.toLowerCase()).sort().join("\0");
  return `${kw}|${op}|${vals}`;
}

function stringConditionImpliedByBlock(condA: FilterCondition, conditionsB: readonly FilterCondition[]): boolean {
  const kw = condA.keyword.toLowerCase();
  const opA = condA.operator ?? "=";
  const valsA = condA.values.map((v) => v.toLowerCase()).filter(Boolean);
  if (valsA.length === 0) return false;

  const sameKwB = conditionsB.filter((c) => c.keyword.toLowerCase() === kw);
  if (sameKwB.length === 0) return false;

  return sameKwB.some((condB) => {
    const opB = condB.operator ?? "=";
    const valsB = condB.values.map((v) => v.toLowerCase()).filter(Boolean);
    if (valsB.length === 0) return false;

    if (opA === "==") {
      return opB === "==" && valsB.every((b) => valsA.includes(b));
    }
    if (opA === "=") {
      return (opB === "==" || opB === "=") && valsB.every((b) => valsA.some((a) => b.includes(a)));
    }
    if (opA === "!=") {
      if (opB === "!=") return valsA.every((a) => valsB.includes(a));
      if (opB === "==") return valsB.every((b) => !valsA.includes(b));
      if (opB === "!") return valsA.every((a) => valsB.some((b) => a.includes(b)));
      return false;
    }
    // opA === "!"
    if (opB === "!") return valsA.every((a) => valsB.some((b) => a.includes(b)));
    if (opB === "==") return valsB.every((b) => valsA.every((a) => !b.includes(a)));
    return false;
  });
}

function blockSubsumes(earlier: FilterBlock, later: FilterBlock): boolean {
  if (earlier.hasContinue) return false;
  const condsA = getActiveConditions(earlier);
  if (condsA.length === 0) return true;
  const condsB = getActiveConditions(later);

  const sigsB = new Set(condsB.map(normalizeConditionSignature));
  const checkedKeywords = new Set<string>();

  for (const condA of condsA) {
    const kw = condA.keyword.toLowerCase();

    if (NUMERIC_CONDITION_KEYWORDS.has(kw)) {
      if (checkedKeywords.has(kw)) continue;
      checkedKeywords.add(kw);
      const domA = computeNumericDomain(condsA, kw);
      const domB = computeNumericDomain(condsB, kw);
      if (!isNumericDomainSubset(domB, domA)) return false;
      continue;
    }

    if (kw === "rarity") {
      if (checkedKeywords.has(kw)) continue;
      checkedKeywords.add(kw);
      const setA = computeRaritySet(condsA);
      const setB = computeRaritySet(condsB);
      for (const r of setB) {
        if (!setA.has(r)) return false;
      }
      continue;
    }

    if (BOOLEAN_CONDITION_KEYWORDS.has(kw)) {
      if (checkedKeywords.has(kw)) continue;
      checkedKeywords.add(kw);
      const setA = computeBooleanSet(condsA, kw);
      const setB = computeBooleanSet(condsB, kw);
      for (const b of setB) {
        if (!setA.has(b)) return false;
      }
      continue;
    }

    if (STRING_CONDITION_KEYWORDS.has(kw)) {
      if (!stringConditionImpliedByBlock(condA, condsB)) return false;
      continue;
    }

    if (!sigsB.has(normalizeConditionSignature(condA))) {
      return false;
    }
  }

  return true;
}

/**
 * Run static PoE 2 `.filter` grammar, crash-trap, contradiction, and shadowed-rule diagnostics.
 */
export function validateFilterGrammar(
  parsed: ParsedLootFilter,
  opts?: { ruthless?: boolean },
): FilterGrammarDiagnostic[] {
  const diagnostics: FilterGrammarDiagnostic[] = [];
  const contradictoryBlockIndices = new Set<number>();

  for (let i = 0; i < parsed.blocks.length; i++) {
    const block = parsed.blocks[i]!;
    const statements = block.statements ?? [];
    const activeConds = getActiveConditions(block);

    if (!opts?.ruthless && block.action === "Minimal") {
      diagnostics.push({
        code: "ruthless_minimal_action",
        severity: "warning",
        line: block.line,
        message: 'Block uses the Ruthless-only "Minimal" keyword in a standard PoE 2 filter.',
        fixHint: 'Replace "Minimal" with "Show" and compact SetFontSize/color styling for standard PoE 2 leagues.',
      });
    }

    // 1. Statement-level checks: after Continue, style ranges, HasExplicitMod spacing
    let optionalSoundLine: number | null = null;
    let hasBuiltInSoundFallback = false;

    for (const stmt of statements) {
      const kwLower = stmt.keyword.toLowerCase();

      if (stmt.afterContinue) {
        diagnostics.push({
          code: "statement_after_continue",
          severity: "error",
          line: stmt.line,
          message: `Unreachable directive "${stmt.keyword}" appears after Continue in block starting at line ${block.line}.`,
          fixHint: "Move this directive above Continue or into the next Show/Hide block.",
        });
        continue;
      }

      if (kwLower === "setfontsize") {
        const size = isStrictIntToken(stmt.args[0] ?? "");
        if (size === null || size < 18 || size > 45) {
          diagnostics.push({
            code: "value_out_of_range",
            severity: "error",
            line: stmt.line,
            message: `SetFontSize value "${stmt.args[0] ?? ""}" is out of the valid PoE 2 range (18–45).`,
            fixHint: "Use an integer font size between 18 and 45.",
          });
        }
      } else if (SOUND_VOLUME_KEYWORDS.has(kwLower)) {
        if (SOUND_FALLBACK_KEYWORDS.has(kwLower)) {
          hasBuiltInSoundFallback = true;
        }
        if (kwLower === "customalertsoundoptional" && optionalSoundLine === null) {
          optionalSoundLine = stmt.line;
        }
        if (stmt.args.length >= 2) {
          const vol = isStrictIntToken(stmt.args[1] ?? "");
          if (vol === null || vol < 0 || vol > 300) {
            diagnostics.push({
              code: "value_out_of_range",
              severity: "error",
              line: stmt.line,
              message: `${stmt.keyword} volume "${stmt.args[1] ?? ""}" is out of the valid range (0–300).`,
              fixHint: "Set alert sound volume to an integer between 0 and 300.",
            });
          }
        }
      } else if (COLOR_KEYWORDS.has(kwLower)) {
        const channels = stmt.args.slice(0, 4);
        for (const ch of channels) {
          const v = isStrictIntToken(ch);
          if (v === null || v < 0 || v > 255) {
            diagnostics.push({
              code: "value_out_of_range",
              severity: "error",
              line: stmt.line,
              message: `${stmt.keyword} RGBA value "${ch}" is out of the valid range (0–255).`,
              fixHint: "Use integer RGB/RGBA channels between 0 and 255.",
            });
            break;
          }
        }
      } else if (/^hasexplicitmod(>=|<=|==|!=|>|<|=)/i.test(stmt.keyword)) {
        diagnostics.push({
          code: "has_explicit_mod_space",
          severity: "warning",
          line: stmt.line,
          message: `Missing space after HasExplicitMod in "${stmt.raw}".`,
          fixHint: 'Separate HasExplicitMod, operator, count, and mod name with spaces (e.g., HasExplicitMod >= 2 "Tyrannical").',
        });
      }
    }

    if (optionalSoundLine !== null && !hasBuiltInSoundFallback) {
      diagnostics.push({
        code: "optional_sound_without_fallback",
        severity: "warning",
        line: optionalSoundLine,
        message: "CustomAlertSoundOptional is used without a built-in PlayAlertSound fallback.",
        fixHint: "Add PlayAlertSound <id> <volume> (or PlayAlertSoundPositional) in the same block so drops remain audible when the custom audio file is missing.",
      });
    }

    // 2. Condition-level checks: PoE1-only keywords, negative numeric values, HasExplicitMod spacing, removed 1.0 BaseTypes
    const seenNumericKws = new Set<string>();
    const seenBoolKws = new Set<string>();
    let sawRarity = false;

    for (const cond of activeConds) {
      const kwLower = cond.keyword.toLowerCase();

      const poe1Hint = POE1_ONLY_CONDITION_HINTS[kwLower];
      if (poe1Hint) {
        diagnostics.push({
          code: "poe1_only_condition",
          severity: "error",
          line: cond.line,
          message: `PoE 1 condition "${cond.keyword}" is not supported in PoE 2 filters and causes filter load failure.`,
          fixHint: poe1Hint,
        });
        continue;
      }

      if (NON_NEGATIVE_CONDITION_KEYWORDS.has(kwLower)) {
        for (const rawVal of cond.values) {
          const n = isStrictIntToken(rawVal);
          if (n !== null && n < 0) {
            diagnostics.push({
              code: "value_out_of_range",
              severity: "error",
              line: cond.line,
              message: `${cond.keyword} cannot be negative (${n}).`,
              fixHint: `Replace ${n} with a non-negative integer value.`,
            });
          }
        }
      }

      if (kwLower === "hasexplicitmod") {
        const firstArg = cond.values[0] ?? "";
        if (cond.operator === null && /^(>=|<=|==|!=|>|<|=)\d+$/.test(firstArg)) {
          diagnostics.push({
            code: "has_explicit_mod_space",
            severity: "warning",
            line: cond.line,
            message: `HasExplicitMod operator/count "${firstArg}" is missing whitespace between operator and number.`,
            fixHint: `Add a space between the operator and count (e.g., HasExplicitMod ${firstArg.replace(/^([><=!]+)(\d+)$/, "$1 $2")} "Mod Name").`,
          });
        } else if (cond.operator !== null && isStrictIntToken(firstArg) !== null && cond.values.length < 2) {
          diagnostics.push({
            code: "has_explicit_mod_space",
            severity: "warning",
            line: cond.line,
            message: `HasExplicitMod operator "${cond.operator} ${firstArg}" is missing a mod name argument.`,
            fixHint: `Provide at least one explicit mod name after the count (e.g., HasExplicitMod ${cond.operator} ${firstArg} "Mod Name").`,
          });
        }
      }

      if (kwLower === "basetype" || kwLower === "class") {
        for (const rawVal of cond.values) {
          const key = rawVal.trim().toLowerCase();
          if (!key) continue;
          const removedPoe1 = REMOVED_POE1_ITEM_LOOKUP.get(key);
          if (removedPoe1) {
            diagnostics.push({
              code: "removed_poe1_item",
              severity: "error",
              line: cond.line,
              message: `${cond.keyword} "${removedPoe1}" does not exist in PoE 2 1.0 (removed PoE 1 / legacy item).`,
              fixHint: `Remove "${removedPoe1}" from this ${cond.keyword} condition.`,
            });
            continue;
          }
          if (kwLower !== "basetype") continue;
          const removedRune = REMOVED_1_0_RUNE_LOOKUP.get(key);
          if (removedRune) {
            diagnostics.push({
              code: "removed_basetype_1_0",
              severity: "error",
              line: cond.line,
              message: `BaseType "${removedRune}" is a removed/legacy PoE 2 1.0 socketable rune and may fail filter validation.`,
              fixHint: `Remove "${removedRune}" or replace it with a valid PoE 2 1.0 Rune/Soul Core base.`,
            });
            continue;
          }
          const removedBase = REMOVED_BASETYPE_LOOKUP.get(key);
          if (removedBase) {
            diagnostics.push({
              code: "removed_basetype_1_0",
              severity: "error",
              line: cond.line,
              message: `BaseType "${removedBase}" was removed in PoE 2 1.0.0 and fails filter validation.`,
              fixHint: `Remove "${removedBase}" from this BaseType condition.`,
            });
          }
        }
      }

      if (NUMERIC_CONDITION_KEYWORDS.has(kwLower)) seenNumericKws.add(kwLower);
      if (BOOLEAN_CONDITION_KEYWORDS.has(kwLower)) seenBoolKws.add(kwLower);
      if (kwLower === "rarity") sawRarity = true;
    }

    // 3. Contradictory condition checks within one block
    for (const kw of seenNumericKws) {
      const dom = computeNumericDomain(activeConds, kw);
      if (isNumericDomainEmpty(dom)) {
        contradictoryBlockIndices.add(i);
        const firstLine = activeConds.find((c) => c.keyword.toLowerCase() === kw)?.line ?? block.line;
        diagnostics.push({
          code: "contradictory_condition",
          severity: "warning",
          line: firstLine,
          message: `Contradictory numeric conditions on "${activeConds.find((c) => c.keyword.toLowerCase() === kw)?.keyword ?? kw}" make block at line ${block.line} unmatchable.`,
          fixHint: "Adjust the overlapping numeric bounds or split them into separate filter blocks.",
        });
      }
    }

    for (const kw of seenBoolKws) {
      const set = computeBooleanSet(activeConds, kw);
      if (set.size === 0) {
        contradictoryBlockIndices.add(i);
        const firstLine = activeConds.find((c) => c.keyword.toLowerCase() === kw)?.line ?? block.line;
        diagnostics.push({
          code: "contradictory_condition",
          severity: "warning",
          line: firstLine,
          message: `Contradictory boolean conditions on "${activeConds.find((c) => c.keyword.toLowerCase() === kw)?.keyword ?? kw}" make block at line ${block.line} unmatchable.`,
          fixHint: "Remove the conflicting True/False condition or split into separate blocks.",
        });
      }
    }

    if (sawRarity && computeRaritySet(activeConds).size === 0) {
      contradictoryBlockIndices.add(i);
      const firstLine = activeConds.find((c) => c.keyword.toLowerCase() === "rarity")?.line ?? block.line;
      diagnostics.push({
        code: "contradictory_condition",
        severity: "warning",
        line: firstLine,
        message: `Contradictory Rarity conditions make block at line ${block.line} unmatchable.`,
        fixHint: "Merge allowed rarities into a single Rarity condition or split into separate blocks.",
      });
    }
  }

  // 4. Shadowed-rule subsumption pass (top-down first-match-wins without Continue)
  for (let j = 1; j < parsed.blocks.length; j++) {
    if (contradictoryBlockIndices.has(j)) continue;
    const later = parsed.blocks[j]!;
    for (let i = 0; i < j; i++) {
      if (contradictoryBlockIndices.has(i)) continue;
      const earlier = parsed.blocks[i]!;
      if (blockSubsumes(earlier, later)) {
        diagnostics.push({
          code: "shadowed_rule",
          severity: "warning",
          line: later.line,
          message: `Block at line ${later.line} (${later.action}) is completely shadowed by earlier ${earlier.action} block at line ${earlier.line} (no Continue).`,
          fixHint: `Move the narrower block above line ${earlier.line}, narrow the block at line ${earlier.line}, or add Continue to line ${earlier.line}.`,
        });
        break;
      }
    }
  }

  diagnostics.sort((a, b) => a.line - b.line);
  return diagnostics;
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

  // 0b. Static grammar, crash-trap, contradiction, and shadowed-rule diagnostics
  const grammar_diagnostics = validateFilterGrammar(parsed, { ruthless: input.ruthless });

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
  const hasRemovedPoe1Item = grammar_diagnostics.some((d) => d.code === "removed_poe1_item");
  const hasInvalidRgba = grammar_diagnostics.some(
    (d) => d.code === "value_out_of_range" && /RGBA value/i.test(d.message),
  );
  let verdict: AuditVerdict = "safe";
  if (hasRemovedPoe1Item || hasInvalidRgba) {
    verdict = "unsafe";
  } else if (deprecated_basetypes.length > 0) {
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
    grammar_diagnostics,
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
