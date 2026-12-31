/**
 * Authoritative Path of Exile 2 (1.0.1) Waystone modifier pool, clean-room minimal
 * 0-FP regex tokens, multi-mod substring cover table, and build danger presets.
 *
 * Generated from GGG game mod text by scripts/generate-regex-tables.mjs (MIT clean-room).
 */

export type WaystoneArchetype =
  | "es_ci"
  | "mana_heavy"
  | "leech"
  | "crit"
  | "evasion"
  | "minion"
  | "bleed"
  | "melee";

export type WaystoneBuildPreset =
  | "cold_freeze"
  | "es_evasion"
  | "mana_stacker"
  | "crit"
  | "chaos_low"
  | "es_ci"
  | "evasion"
  | "minion"
  | "bleed"
  | "melee"
  | "leech";

export interface WaystoneMod {
  id: string;
  /** Clean-room minimal 0-FP anchor-free regex token computed by scripts/generate-regex-tables.mjs. */
  token: string;
  /** In-game Waystone prefix/suffix affix name (e.g. "of Smothering", "Penetrating"). */
  affixName: string;
  text: string;
  /** Full PoE2 1.0.1 template string with roll range. */
  rawText: string;
  side: "prefix" | "suffix";
  archetypes: WaystoneArchetype[];
  aliases: string[];
}

export interface WaystoneOptimizationEntry {
  readonly regex: string;
  readonly ids: readonly string[];
  readonly count: number;
  readonly savings: number;
}

/**
 * Exact Waystone tooltip header, property, and footer lines that no mod regex may ever match.
 */
export const WAYSTONE_HEADER_AND_PROPERTY_LINES: readonly string[] = [
  "Item Class: Waystones",
  "Rarity: Normal",
  "Rarity: Magic",
  "Rarity: Rare",
  "Waystone (Tier 15)",
  "Waystone (Tier 16)",
  "Revives Available: 2 (augmented)",
  "Pack Size: +25% (augmented)",
  "Monster Effectiveness: +28% (augmented)",
  "Item Rarity: +60% (augmented)",
  "Monster Rarity: +40% (augmented)",
  "Magic Monsters: +30% (augmented)",
  "Rare Monsters: +30% (augmented)",
  "Waystone Drop Chance: +150% (augmented)",
  "Experience Gained: +15% (augmented)",
  "Item Level: 81",
  "Players in Area are 45% Delirious",
  "Corrupted",
  "Unidentified",
  "Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once."
];

/**
 * Authoritative PoE2 1.0.1 32-mod Waystone explicit modifier pool with clean-room
 * minimal collision-free regex tokens.
 */
export const WAYSTONE_MODS: readonly WaystoneMod[] = [
  {
    "id": "less_recovery",
    "affixName": "of Smothering",
    "text": "Players have 40% less Recovery Rate of Life and Energy Shield",
    "rawText": "Players have (40-20)% less Recovery Rate of Life and Energy Shield",
    "side": "suffix",
    "archetypes": [
      "es_ci",
      "mana_heavy",
      "leech",
      "minion",
      "bleed",
      "melee"
    ],
    "aliases": [
      "less recovery",
      "recovery rate",
      "smothering",
      "no regen",
      "less life recovery"
    ],
    "token": "e o"
  },
  {
    "id": "ele_pen",
    "affixName": "Penetrating",
    "text": "Monster Damage Penetrates 15% Elemental Resistances",
    "rawText": "Monster Damage Penetrates (6-16)% Elemental Resistances",
    "side": "prefix",
    "archetypes": [
      "es_ci",
      "evasion",
      "minion",
      "melee"
    ],
    "aliases": [
      "ele pen",
      "elemental penetration",
      "penetration",
      "penetrates",
      "penetrating"
    ],
    "token": "et"
  },
  {
    "id": "ele_weakness",
    "affixName": "of Erosion",
    "text": "Players are periodically Cursed with Elemental Weakness",
    "rawText": "Players are periodically Cursed with Elemental Weakness",
    "side": "suffix",
    "archetypes": [
      "es_ci",
      "mana_heavy",
      "minion"
    ],
    "aliases": [
      "elemental weakness",
      "ele weakness",
      "erosion"
    ],
    "token": "kn"
  },
  {
    "id": "minus_max_res",
    "affixName": "of Exposure",
    "text": "-8% maximum Player Resistances",
    "rawText": "-(10-3)% maximum Player Resistances",
    "side": "suffix",
    "archetypes": [
      "es_ci",
      "leech",
      "evasion",
      "minion",
      "bleed",
      "melee"
    ],
    "aliases": [
      "minus max res",
      "max res",
      "maximum res",
      "maximum player resistances",
      "exposure"
    ],
    "token": "m p"
  },
  {
    "id": "extra_chaos",
    "affixName": "Profane",
    "text": "Monsters deal 20% of Damage as Extra Chaos",
    "rawText": "Monsters deal (5-24)% of Damage as Extra Chaos",
    "side": "prefix",
    "archetypes": [
      "es_ci"
    ],
    "aliases": [
      "extra chaos",
      "as extra chaos",
      "profane"
    ],
    "token": "a ch"
  },
  {
    "id": "stun_buildup",
    "affixName": "Impacting",
    "text": "Monsters have 100% increased Stun Buildup",
    "rawText": "Monsters have (50-110)% increased Stun Buildup",
    "side": "prefix",
    "archetypes": [
      "es_ci",
      "evasion",
      "melee"
    ],
    "aliases": [
      "stun buildup",
      "impacting"
    ],
    "token": "dup"
  },
  {
    "id": "less_cooldown",
    "affixName": "of Fatigue",
    "text": "Players have 30% less Cooldown Recovery Rate",
    "rawText": "Players have (30-15)% less Cooldown Recovery Rate",
    "side": "suffix",
    "archetypes": [
      "mana_heavy"
    ],
    "aliases": [
      "cooldown recovery",
      "less cooldown",
      "cooldown",
      "fatigue"
    ],
    "token": "do"
  },
  {
    "id": "reduced_crit",
    "affixName": "of Obstruction",
    "text": "Monsters take 30% reduced Extra Damage from Critical Hits",
    "rawText": "Monsters take (15-30)% reduced Extra Damage from Critical Hits",
    "side": "suffix",
    "archetypes": [
      "crit"
    ],
    "aliases": [
      "reduced crit",
      "crit reduction",
      "critical hits",
      "obstruction"
    ],
    "token": "fr"
  },
  {
    "id": "monster_accuracy",
    "affixName": "Precise",
    "text": "Monsters have 50% increased Accuracy Rating",
    "rawText": "Monsters have (10-50)% increased Accuracy Rating",
    "side": "prefix",
    "archetypes": [
      "evasion"
    ],
    "aliases": [
      "accuracy",
      "monster accuracy",
      "precise"
    ],
    "token": "cc"
  },
  {
    "id": "ailment_threshold",
    "affixName": "of the Unwavering",
    "text": "Monsters have 70% increased Stun Threshold\\nMonsters have 70% increased Ailment Threshold",
    "rawText": "Monsters have (30-79)% increased Stun Threshold|Monsters have (30-79)% increased Ailment Threshold",
    "side": "suffix",
    "archetypes": [
      "bleed"
    ],
    "aliases": [
      "ailment threshold",
      "ailment thresh",
      "stun threshold",
      "unwavering"
    ],
    "token": "esh"
  },
  {
    "id": "extra_es_monsters",
    "affixName": "of Buffering",
    "text": "Monsters gain 25% of maximum Life as Extra maximum Energy Shield",
    "rawText": "Monsters gain (12-25)% of maximum Life as Extra maximum Energy Shield",
    "side": "suffix",
    "archetypes": [],
    "aliases": [
      "extra es",
      "extra energy shield",
      "extra maximum energy",
      "extra maximum energy shield",
      "monster es",
      "buffering"
    ],
    "token": "f m"
  },
  {
    "id": "monster_ele_res",
    "affixName": "of the Prism",
    "text": "+35% Monster Elemental Resistances",
    "rawText": "+(20-40)% Monster Elemental Resistances",
    "side": "suffix",
    "archetypes": [],
    "aliases": [
      "ele res",
      "elemental res",
      "elemental resistances",
      "monster elemental resistances",
      "prism"
    ],
    "token": "r el"
  },
  {
    "id": "temporal_chains",
    "affixName": "of Slowing",
    "text": "Players are periodically Cursed with Temporal Chains",
    "rawText": "Players are periodically Cursed with Temporal Chains",
    "side": "suffix",
    "archetypes": [
      "minion",
      "melee"
    ],
    "aliases": [
      "temporal chains",
      "temp chains",
      "slowing"
    ],
    "token": "mp"
  },
  {
    "id": "enfeeble",
    "affixName": "of Enfeebling",
    "text": "Players are periodically Cursed with Enfeeble",
    "rawText": "Players are periodically Cursed with Enfeeble",
    "side": "suffix",
    "archetypes": [
      "crit",
      "bleed",
      "melee"
    ],
    "aliases": [
      "enfeeble",
      "enfeebling"
    ],
    "token": "eb"
  },
  {
    "id": "ignited_ground",
    "affixName": "of Flames",
    "text": "Area has patches of Ignited Ground",
    "rawText": "Area has patches of Ignited Ground",
    "side": "suffix",
    "archetypes": [
      "es_ci",
      "minion"
    ],
    "aliases": [
      "ignited ground",
      "burning ground",
      "flames"
    ],
    "token": "gn"
  },
  {
    "id": "shocked_ground",
    "affixName": "of Shocking",
    "text": "Area has patches of Shocked Ground",
    "rawText": "Area has patches of Shocked Ground",
    "side": "suffix",
    "archetypes": [
      "minion",
      "melee"
    ],
    "aliases": [
      "shocked ground",
      "shocking"
    ],
    "token": "oc"
  },
  {
    "id": "chilled_ground",
    "affixName": "of Sleet",
    "text": "Area has patches of Chilled Ground",
    "rawText": "Area has patches of Chilled Ground",
    "side": "suffix",
    "archetypes": [],
    "aliases": [
      "chilled ground",
      "sleet"
    ],
    "token": "chi"
  },
  {
    "id": "monster_crit",
    "affixName": "Destructive",
    "text": "Monsters have 200% increased Critical Hit Chance\\nMonsters have +25% Critical Damage Bonus",
    "rawText": "Monsters have (80-300)% increased Critical Hit Chance|Monsters have +(11-30)% Critical Damage Bonus",
    "side": "prefix",
    "archetypes": [
      "es_ci",
      "evasion"
    ],
    "aliases": [
      "monster crit",
      "critical hit chance",
      "critical damage bonus",
      "destructive"
    ],
    "token": "nu"
  },
  {
    "id": "reduced_flask",
    "affixName": "of Drought",
    "text": "Players gain 30% reduced Flask Charges",
    "rawText": "Players gain (35-20)% reduced Flask Charges",
    "side": "suffix",
    "archetypes": [],
    "aliases": [
      "flask charges",
      "reduced flask",
      "drought"
    ],
    "token": "sk"
  },
  {
    "id": "poison_on_hit",
    "affixName": "Venomous",
    "text": "Monsters have 30% chance to Poison on Hit",
    "rawText": "Monsters have (13-40)% chance to Poison on Hit",
    "side": "prefix",
    "archetypes": [],
    "aliases": [
      "poison",
      "poison on hit",
      "venomous"
    ],
    "token": "oi"
  },
  {
    "id": "bleeding_on_hit",
    "affixName": "Puncturing",
    "text": "Monsters have 20% chance to inflict Bleeding on Hit",
    "rawText": "Monsters have (5-25)% chance to inflict Bleeding on Hit",
    "side": "prefix",
    "archetypes": [
      "bleed"
    ],
    "aliases": [
      "bleeding on hit",
      "puncturing"
    ],
    "token": "din"
  },
  {
    "id": "break_armour",
    "affixName": "Shattering",
    "text": "Monsters Break Armour equal to 35% of Physical Damage dealt",
    "rawText": "Monsters Break Armour equal to (15-45)% of Physical Damage dealt",
    "side": "prefix",
    "archetypes": [
      "melee"
    ],
    "aliases": [
      "break armour",
      "shattering"
    ],
    "token": "br"
  },
  {
    "id": "monsters_armoured",
    "affixName": "of Enduring",
    "text": "Monsters are Armoured",
    "rawText": "Monsters are Armoured",
    "side": "suffix",
    "archetypes": [
      "melee",
      "bleed",
      "leech"
    ],
    "aliases": [
      "armoured",
      "monsters are armoured",
      "enduring"
    ],
    "token": "ure"
  },
  {
    "id": "monsters_evasive",
    "affixName": "of Evasion",
    "text": "Monsters are Evasive",
    "rawText": "Monsters are Evasive",
    "side": "suffix",
    "archetypes": [
      "leech"
    ],
    "aliases": [
      "evasive",
      "monsters are evasive"
    ],
    "token": "asi"
  },
  {
    "id": "ailment_application",
    "affixName": "of Overpowering",
    "text": "Monster have 100% increased Elemental Ailment Application",
    "rawText": "Monster have (60-130)% increased Elemental Ailment Application",
    "side": "suffix",
    "archetypes": [],
    "aliases": [
      "ailment application",
      "overpowering"
    ],
    "token": "pp"
  },
  {
    "id": "less_curse_effect",
    "affixName": "of Hexwarding",
    "text": "40% less effect of Curses on Monsters",
    "rawText": "(50-20)% less effect of Curses on Monsters",
    "side": "suffix",
    "archetypes": [],
    "aliases": [
      "hexwarding",
      "curse effect",
      "less effect of curses"
    ],
    "token": "n m"
  },
  {
    "id": "monster_speed",
    "affixName": "Fleeting",
    "text": "Monsters have 15% increased Attack, Cast and Movement Speed",
    "rawText": "Monsters have (10-15)% increased Attack, Cast and Movement Speed",
    "side": "prefix",
    "archetypes": [],
    "aliases": [
      "monster speed",
      "attack cast and movement speed",
      "fleeting"
    ],
    "token": "sp"
  },
  {
    "id": "monster_damage",
    "affixName": "Painful",
    "text": "20% increased Monster Damage",
    "rawText": "(5-24)% increased Monster Damage",
    "side": "prefix",
    "archetypes": [],
    "aliases": [
      "monster damage",
      "painful"
    ],
    "token": "d monster d"
  },
  {
    "id": "monster_life",
    "affixName": "Tough",
    "text": "25% more Monster Life",
    "rawText": "(10-30)% more Monster Life",
    "side": "prefix",
    "archetypes": [],
    "aliases": [
      "monster life",
      "tough"
    ],
    "token": "mor"
  },
  {
    "id": "extra_cold",
    "affixName": "Frostbitten",
    "text": "Monsters deal 20% of Damage as Extra Cold",
    "rawText": "Monsters deal (5-24)% of Damage as Extra Cold",
    "side": "prefix",
    "archetypes": [],
    "aliases": [
      "extra cold",
      "frostbitten"
    ],
    "token": "col"
  },
  {
    "id": "extra_fire",
    "affixName": "Infernal",
    "text": "Monsters deal 20% of Damage as Extra Fire",
    "rawText": "Monsters deal (5-24)% of Damage as Extra Fire",
    "side": "prefix",
    "archetypes": [],
    "aliases": [
      "extra fire",
      "infernal"
    ],
    "token": "a f"
  },
  {
    "id": "extra_lightning",
    "affixName": "Thunderous",
    "text": "Monsters deal 20% of Damage as Extra Lightning",
    "rawText": "Monsters deal (5-24)% of Damage as Extra Lightning",
    "side": "prefix",
    "archetypes": [],
    "aliases": [
      "extra lightning",
      "thunderous"
    ],
    "token": "gh"
  }
];

export const WAYSTONE_BUILD_PRESETS: Record<WaystoneBuildPreset, readonly string[]> = {
  cold_freeze: [
    "ailment_threshold",
    "monster_ele_res",
    "extra_es_monsters",
    "minus_max_res",
    "temporal_chains",
    "extra_chaos",
  ],
  es_evasion: [
    "less_recovery",
    "ele_pen",
    "minus_max_res",
    "extra_chaos",
    "monster_accuracy",
    "monster_crit",
    "ignited_ground",
  ],
  mana_stacker: [
    "less_recovery",
    "less_cooldown",
    "ele_weakness",
    "minus_max_res",
    "reduced_flask",
    "temporal_chains",
  ],
  crit: [
    "reduced_crit",
    "minus_max_res",
    "enfeeble",
    "monster_crit",
    "less_recovery",
  ],
  chaos_low: [
    "extra_chaos",
    "poison_on_hit",
    "minus_max_res",
    "ele_pen",
    "less_recovery",
    "ignited_ground",
  ],
  es_ci: [
    "less_recovery",
    "ele_pen",
    "ele_weakness",
    "minus_max_res",
    "extra_chaos",
    "stun_buildup",
    "monster_crit",
    "ignited_ground",
  ],
  evasion: [
    "ele_pen",
    "minus_max_res",
    "stun_buildup",
    "monster_accuracy",
    "monster_crit",
  ],
  minion: [
    "less_recovery",
    "ele_pen",
    "ele_weakness",
    "minus_max_res",
    "temporal_chains",
    "ignited_ground",
    "shocked_ground",
  ],
  bleed: [
    "less_recovery",
    "minus_max_res",
    "ailment_threshold",
    "enfeeble",
    "bleeding_on_hit",
    "monsters_armoured",
  ],
  melee: [
    "less_recovery",
    "ele_pen",
    "minus_max_res",
    "stun_buildup",
    "temporal_chains",
    "enfeeble",
    "shocked_ground",
    "break_armour",
    "monsters_armoured",
  ],
  leech: [
    "less_recovery",
    "minus_max_res",
    "monsters_armoured",
    "monsters_evasive",
  ],
};

export const WAYSTONE_PRESET_ALIASES: Record<string, WaystoneBuildPreset> = {
  cold_freeze: "cold_freeze",
  ice_shot: "cold_freeze",
  ice_shot_deadeye: "cold_freeze",
  deadeye_ice_shot: "cold_freeze",
  cold: "cold_freeze",
  freeze: "cold_freeze",
  chill: "cold_freeze",
  herald_of_ice: "cold_freeze",
  es_evasion: "es_evasion",
  es_eva: "es_evasion",
  evasion_es: "es_evasion",
  hybrid_es: "es_evasion",
  subterfuge_mask: "es_evasion",
  mana_stacker: "mana_stacker",
  mana: "mana_stacker",
  mom: "mana_stacker",
  archmage: "mana_stacker",
  mana_heavy: "mana_stacker",
  crit: "crit",
  critical: "crit",
  crit_build: "crit",
  chaos_low: "chaos_low",
  low_chaos: "chaos_low",
  life_non_ci: "chaos_low",
  es_ci: "es_ci",
  es: "es_ci",
  ci: "es_ci",
  energy_shield: "es_ci",
  chaos_inoculation: "es_ci",
  eva: "evasion",
  evasion: "evasion",
  minion: "minion",
  minions: "minion",
  summoner: "minion",
  bleed: "bleed",
  bleeding: "bleed",
  melee: "melee",
  slam: "melee",
  armour: "melee",
  armor: "melee",
  leech: "leech",
};

/**
 * Multi-mod compression entries from poe2.re's `optimizationTable` (validated to never
 * collide with Waystone header/property lines like `(augmented)` — note `men` is omitted
 * because it collides with `augmented`).
 */

/**
 * Clean-room multi-mod substring cover table for compact Waystone exclusion regexes.
 * Every entry is verified 0-FP against non-member mods and all Waystone headers/properties.
 */

/**
 * Clean-room multi-mod substring cover table for compact Waystone exclusion regexes.
 * Every entry is verified 0-FP against non-member mods and all Waystone headers/properties.
 */

/**
 * Clean-room multi-mod substring cover table for compact Waystone exclusion regexes.
 * Every entry is verified 0-FP against non-member mods and all Waystone headers/properties.
 */
export const WAYSTONE_OPTIMIZATION_TABLE: readonly WaystoneOptimizationEntry[] = [
  {
    "regex": "ge",
    "ids": [
      "break_armour",
      "ele_pen",
      "extra_chaos",
      "extra_cold",
      "extra_fire",
      "extra_lightning",
      "monster_crit",
      "monster_damage",
      "reduced_crit",
      "reduced_flask"
    ],
    "count": 10,
    "savings": 40
  },
  {
    "regex": "am",
    "ids": [
      "break_armour",
      "ele_pen",
      "extra_chaos",
      "extra_cold",
      "extra_fire",
      "extra_lightning",
      "monster_crit",
      "monster_damage",
      "reduced_crit"
    ],
    "count": 9,
    "savings": 37
  },
  {
    "regex": "ave",
    "ids": [
      "ailment_application",
      "ailment_threshold",
      "bleeding_on_hit",
      "less_cooldown",
      "less_recovery",
      "monster_accuracy",
      "monster_crit",
      "monster_speed",
      "poison_on_hit",
      "stun_buildup"
    ],
    "count": 10,
    "savings": 30
  },
  {
    "regex": "s h",
    "ids": [
      "ailment_threshold",
      "bleeding_on_hit",
      "less_cooldown",
      "less_recovery",
      "monster_accuracy",
      "monster_crit",
      "monster_speed",
      "poison_on_hit",
      "stun_buildup"
    ],
    "count": 9,
    "savings": 27
  },
  {
    "regex": "at",
    "ids": [
      "ailment_application",
      "chilled_ground",
      "ele_pen",
      "ignited_ground",
      "less_cooldown",
      "less_recovery",
      "monster_accuracy",
      "monster_speed",
      "shocked_ground"
    ],
    "count": 9,
    "savings": 26
  },
  {
    "regex": "e a",
    "ids": [
      "extra_chaos",
      "extra_cold",
      "extra_es_monsters",
      "extra_fire",
      "extra_lightning",
      "less_recovery",
      "monsters_armoured"
    ],
    "count": 7,
    "savings": 24
  },
  {
    "regex": "hi",
    "ids": [
      "bleeding_on_hit",
      "chilled_ground",
      "extra_es_monsters",
      "less_recovery",
      "monster_crit",
      "poison_on_hit",
      "reduced_crit"
    ],
    "count": 7,
    "savings": 22
  },
  {
    "regex": "tra",
    "ids": [
      "ele_pen",
      "extra_chaos",
      "extra_cold",
      "extra_es_monsters",
      "extra_fire",
      "extra_lightning",
      "reduced_crit"
    ],
    "count": 7,
    "savings": 22
  },
  {
    "regex": "ur",
    "ids": [
      "break_armour",
      "ele_weakness",
      "enfeeble",
      "less_curse_effect",
      "monster_accuracy",
      "monsters_armoured",
      "temporal_chains"
    ],
    "count": 7,
    "savings": 20
  },
  {
    "regex": "ld",
    "ids": [
      "ailment_threshold",
      "extra_cold",
      "extra_es_monsters",
      "less_cooldown",
      "less_recovery",
      "stun_buildup"
    ],
    "count": 6,
    "savings": 20
  },
  {
    "regex": "xt",
    "ids": [
      "extra_chaos",
      "extra_cold",
      "extra_es_monsters",
      "extra_fire",
      "extra_lightning",
      "reduced_crit"
    ],
    "count": 6,
    "savings": 20
  },
  {
    "regex": "s e",
    "ids": [
      "extra_chaos",
      "extra_cold",
      "extra_es_monsters",
      "extra_fire",
      "extra_lightning",
      "less_curse_effect"
    ],
    "count": 6,
    "savings": 20
  },
  {
    "regex": "ica",
    "ids": [
      "ailment_application",
      "break_armour",
      "ele_weakness",
      "enfeeble",
      "monster_crit",
      "reduced_crit",
      "temporal_chains"
    ],
    "count": 7,
    "savings": 17
  },
  {
    "regex": "dea",
    "ids": [
      "break_armour",
      "extra_chaos",
      "extra_cold",
      "extra_fire",
      "extra_lightning"
    ],
    "count": 5,
    "savings": 15
  },
  {
    "regex": "as e",
    "ids": [
      "extra_chaos",
      "extra_cold",
      "extra_es_monsters",
      "extra_fire",
      "extra_lightning"
    ],
    "count": 5,
    "savings": 15
  },
  {
    "regex": "cal",
    "ids": [
      "break_armour",
      "ele_weakness",
      "enfeeble",
      "monster_crit",
      "reduced_crit",
      "temporal_chains"
    ],
    "count": 6,
    "savings": 14
  },
  {
    "regex": "cu",
    "ids": [
      "ele_weakness",
      "enfeeble",
      "less_curse_effect",
      "monster_accuracy",
      "temporal_chains"
    ],
    "count": 5,
    "savings": 13
  },
  {
    "regex": "eme",
    "ids": [
      "ailment_application",
      "ele_pen",
      "ele_weakness",
      "monster_ele_res",
      "monster_speed"
    ],
    "count": 5,
    "savings": 13
  },
  {
    "regex": "rs a",
    "ids": [
      "ele_weakness",
      "enfeeble",
      "monsters_armoured",
      "monsters_evasive",
      "temporal_chains"
    ],
    "count": 5,
    "savings": 12
  },
  {
    "regex": "is",
    "ids": [
      "ele_pen",
      "minus_max_res",
      "monster_ele_res",
      "poison_on_hit"
    ],
    "count": 4,
    "savings": 12
  },
  {
    "regex": "f d",
    "ids": [
      "extra_chaos",
      "extra_cold",
      "extra_fire",
      "extra_lightning"
    ],
    "count": 4,
    "savings": 12
  },
  {
    "regex": "res",
    "ids": [
      "ailment_threshold",
      "ele_pen",
      "minus_max_res",
      "monster_ele_res"
    ],
    "count": 4,
    "savings": 12
  },
  {
    "regex": "r d",
    "ids": [
      "ele_pen",
      "monster_damage"
    ],
    "count": 2,
    "savings": 11
  },
  {
    "regex": "ele",
    "ids": [
      "ailment_application",
      "ele_pen",
      "ele_weakness",
      "monster_ele_res"
    ],
    "count": 4,
    "savings": 10
  },
  {
    "regex": "hit",
    "ids": [
      "bleeding_on_hit",
      "monster_crit",
      "poison_on_hit",
      "reduced_crit"
    ],
    "count": 4,
    "savings": 9
  },
  {
    "regex": "rat",
    "ids": [
      "ele_pen",
      "less_cooldown",
      "less_recovery",
      "monster_accuracy"
    ],
    "count": 4,
    "savings": 9
  },
  {
    "regex": "rse",
    "ids": [
      "ele_weakness",
      "enfeeble",
      "less_curse_effect",
      "temporal_chains"
    ],
    "count": 4,
    "savings": 9
  },
  {
    "regex": "e p",
    "ids": [
      "ele_pen",
      "ele_weakness",
      "enfeeble",
      "temporal_chains"
    ],
    "count": 4,
    "savings": 8
  },
  {
    "regex": "ol",
    "ids": [
      "ailment_threshold",
      "extra_cold",
      "less_cooldown"
    ],
    "count": 3,
    "savings": 8
  },
  {
    "regex": "rg",
    "ids": [
      "extra_es_monsters",
      "less_recovery",
      "reduced_flask"
    ],
    "count": 3,
    "savings": 8
  },
  {
    "regex": "ces",
    "ids": [
      "ele_pen",
      "minus_max_res",
      "monster_ele_res"
    ],
    "count": 3,
    "savings": 8
  },
  {
    "regex": "ife",
    "ids": [
      "extra_es_monsters",
      "less_recovery",
      "monster_life"
    ],
    "count": 3,
    "savings": 8
  },
  {
    "regex": "du",
    "ids": [
      "reduced_crit",
      "reduced_flask",
      "stun_buildup"
    ],
    "count": 3,
    "savings": 7
  },
  {
    "regex": "ee",
    "ids": [
      "bleeding_on_hit",
      "enfeeble",
      "monster_speed"
    ],
    "count": 3,
    "savings": 7
  },
  {
    "regex": "gr",
    "ids": [
      "chilled_ground",
      "ignited_ground",
      "shocked_ground"
    ],
    "count": 3,
    "savings": 7
  },
  {
    "regex": "ov",
    "ids": [
      "less_cooldown",
      "less_recovery",
      "monster_speed"
    ],
    "count": 3,
    "savings": 7
  },
  {
    "regex": "les",
    "ids": [
      "less_cooldown",
      "less_curse_effect",
      "less_recovery"
    ],
    "count": 3,
    "savings": 7
  },
  {
    "regex": "ak",
    "ids": [
      "break_armour",
      "ele_weakness",
      "reduced_crit"
    ],
    "count": 3,
    "savings": 6
  },
  {
    "regex": "od",
    "ids": [
      "ele_weakness",
      "enfeeble",
      "temporal_chains"
    ],
    "count": 3,
    "savings": 6
  },
  {
    "regex": "ate",
    "ids": [
      "ele_pen",
      "less_cooldown",
      "less_recovery"
    ],
    "count": 3,
    "savings": 6
  },
  {
    "regex": "d a",
    "ids": [
      "ailment_threshold",
      "monster_accuracy",
      "monster_speed"
    ],
    "count": 3,
    "savings": 6
  },
  {
    "regex": "d e",
    "ids": [
      "ailment_application",
      "less_recovery",
      "reduced_crit"
    ],
    "count": 3,
    "savings": 6
  },
  {
    "regex": "red",
    "ids": [
      "monsters_armoured",
      "reduced_crit",
      "reduced_flask"
    ],
    "count": 3,
    "savings": 6
  },
  {
    "regex": "y r",
    "ids": [
      "less_cooldown",
      "less_recovery",
      "monster_accuracy"
    ],
    "count": 3,
    "savings": 6
  },
  {
    "regex": "ax",
    "ids": [
      "extra_es_monsters",
      "minus_max_res"
    ],
    "count": 2,
    "savings": 5
  },
  {
    "regex": "gy",
    "ids": [
      "extra_es_monsters",
      "less_recovery"
    ],
    "count": 2,
    "savings": 5
  },
  {
    "regex": "tu",
    "ids": [
      "ailment_threshold",
      "stun_buildup"
    ],
    "count": 2,
    "savings": 5
  },
  {
    "regex": "fl",
    "ids": [
      "bleeding_on_hit",
      "reduced_flask"
    ],
    "count": 2,
    "savings": 4
  },
  {
    "regex": "ho",
    "ids": [
      "ailment_threshold",
      "shocked_ground"
    ],
    "count": 2,
    "savings": 4
  },
  {
    "regex": "lm",
    "ids": [
      "ailment_application",
      "ailment_threshold"
    ],
    "count": 2,
    "savings": 4
  },
  {
    "regex": "nf",
    "ids": [
      "bleeding_on_hit",
      "enfeeble"
    ],
    "count": 2,
    "savings": 4
  },
  {
    "regex": "ry",
    "ids": [
      "less_cooldown",
      "less_recovery"
    ],
    "count": 2,
    "savings": 4
  },
  {
    "regex": "l r",
    "ids": [
      "ele_pen",
      "monster_ele_res"
    ],
    "count": 2,
    "savings": 4
  },
  {
    "regex": "ra c",
    "ids": [
      "extra_chaos",
      "extra_cold"
    ],
    "count": 2,
    "savings": 4
  },
  {
    "regex": "ig",
    "ids": [
      "extra_lightning",
      "ignited_ground"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "ke",
    "ids": [
      "reduced_crit",
      "shocked_ground"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "po",
    "ids": [
      "poison_on_hit",
      "temporal_chains"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "uc",
    "ids": [
      "reduced_crit",
      "reduced_flask"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "and",
    "ids": [
      "less_recovery",
      "monster_speed"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "arm",
    "ids": [
      "break_armour",
      "monsters_armoured"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "e t",
    "ids": [
      "bleeding_on_hit",
      "poison_on_hit"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "eed",
    "ids": [
      "bleeding_on_hit",
      "monster_speed"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "lic",
    "ids": [
      "ailment_application",
      "bleeding_on_hit"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "s g",
    "ids": [
      "extra_es_monsters",
      "reduced_flask"
    ],
    "count": 2,
    "savings": 3
  },
  {
    "regex": "ati",
    "ids": [
      "ailment_application",
      "monster_accuracy"
    ],
    "count": 2,
    "savings": 2
  },
  {
    "regex": "cri",
    "ids": [
      "monster_crit",
      "reduced_crit"
    ],
    "count": 2,
    "savings": 2
  },
  {
    "regex": "eak",
    "ids": [
      "break_armour",
      "ele_weakness"
    ],
    "count": 2,
    "savings": 2
  },
  {
    "regex": "h e",
    "ids": [
      "ele_weakness",
      "enfeeble"
    ],
    "count": 2,
    "savings": 2
  },
  {
    "regex": "l d",
    "ids": [
      "break_armour",
      "monster_crit"
    ],
    "count": 2,
    "savings": 2
  },
  {
    "regex": "t a",
    "ids": [
      "ailment_application",
      "monster_speed"
    ],
    "count": 2,
    "savings": 2
  },
  {
    "regex": "ed e",
    "ids": [
      "ailment_application",
      "reduced_crit"
    ],
    "count": 2,
    "savings": 1
  }
];
