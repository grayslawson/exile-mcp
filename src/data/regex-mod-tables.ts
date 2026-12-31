// Clean-room MIT generated PoE 2 (1.0.1) Tablet & Relic minimal 0-FP regex token tables.
// Generated from GGG game mod text by scripts/generate-regex-tables.mjs — do not hand-edit.

export interface RegexSimpleMod {
  readonly text: string;
  readonly token: string;
  readonly affix?: "PREFIX" | "SUFFIX";
}

export interface RegexRelicMod extends RegexSimpleMod {
  readonly affix: "PREFIX" | "SUFFIX";
}

/** @deprecated Alias kept for backwards compatibility; use RegexSimpleMod. */
export type Poe2ReSimpleMod = RegexSimpleMod;
/** @deprecated Alias kept for backwards compatibility; use RegexRelicMod. */
export type Poe2ReRelicMod = RegexRelicMod;

export const POE2_TABLET_MODS: readonly RegexSimpleMod[] = [
  {
    "text": "Map has (15-20)% increased Monster Rarity",
    "token": "d monster r"
  },
  {
    "text": "Expeditions contain (1-2) Vaal Relics in Map",
    "token": "cs"
  },
  {
    "text": "Ritual Favours in Map have (35-70)% increased chance to be Omens",
    "token": "ens"
  },
  {
    "text": "Deferring Favours at Ritual Altars in Map costs (30-20)% reduced Tribute",
    "token": "rri"
  },
  {
    "text": "(25-50)% increased chance Vaal Beacons summon additional Monsters in Map",
    "token": "ns s"
  },
  {
    "text": "(5-10)% increased Expedition Explosive Area of Effect in Map",
    "token": "a o"
  },
  {
    "text": "Breaches in Map have (5-15)% increased Pack Size",
    "token": "breaches in map have \\d+% increa"
  },
  {
    "text": "Unique Monsters have 1 additional Rare Modifier",
    "token": "e mod"
  },
  {
    "text": "Map contains an additional Abyss",
    "token": "n additional a"
  },
  {
    "text": "Delirium Fog in Map dissipates (30-20)% slower",
    "token": "slo"
  },
  {
    "text": "Map has 1 additional random Modifier",
    "token": "do"
  },
  {
    "text": "Favours Rerolled at Ritual Altars in Map have (3-6)% chance to cost no Tribute",
    "token": "led"
  },
  {
    "text": "Abysses in Map spawn (20-30)% increased Monsters",
    "token": "sed monsters"
  },
  {
    "text": "(30-60)% increased Quantity of Hiveblood found in Map",
    "token": "eb"
  },
  {
    "text": "Map has (25-35)% increased number of Rare Monsters",
    "token": "r of ra"
  },
  {
    "text": "Verisium Remnants have +(25-35)% chance to add an additional Runic Modifier in Map",
    "token": "d an"
  },
  {
    "text": "(8-12)% increased Rarity of Items found in Map",
    "token": "ms f"
  },
  {
    "text": "Expeditions contain 1 Additional Boss encased in ice in Map",
    "token": "cas"
  },
  {
    "text": "Monsters from Verisium Remnants drop (15-25)% increased Verisium",
    "token": "d ve"
  },
  {
    "text": "(10-25)% chance to add a Vaal Beacon Unique Monster to the Map",
    "token": "a v"
  },
  {
    "text": "Map has (70-100)% increased chance to contain Essences",
    "token": "in e"
  },
  {
    "text": "(25-35)% increased Gold found in Map",
    "token": "go"
  },
  {
    "text": "(18-30)% increased Quantity of Waystones dropped by Map Bosses",
    "token": "es d"
  },
  {
    "text": "(5-7)% increased Pack Size in Map",
    "token": "ze i"
  },
  {
    "text": "Monsters have (10-15)% increased Effectiveness",
    "token": "monsters have \\d+% increased eff"
  },
  {
    "text": "(30-40)% increased Quantity of Waystones found in Map",
    "token": "es f"
  },
  {
    "text": "Map has (70-100)% increased chance to contain Shrines",
    "token": "n sh"
  },
  {
    "text": "Delirium Fog in Map applies (15-30)% increased Deliriousness to Players",
    "token": "sn"
  },
  {
    "text": "Map has (70-100)% increased chance to contain a Summoning Circle",
    "token": "a s"
  },
  {
    "text": "The first (1-2) unearthed Runic Monsters will be Rare Monsters in Map",
    "token": "rt"
  },
  {
    "text": "Expeditions contain (1-2) buried Strongboxes in Map",
    "token": "bur"
  },
  {
    "text": "Map contains an additional Summoning Circle",
    "token": "l su"
  },
  {
    "text": "Map has (20-40)% chance to contain four additional Abysses",
    "token": "n f"
  },
  {
    "text": "Unstable Breaches in Map spawn (1-2) additional Rare Monsters when Stabilised",
    "token": "wh"
  },
  {
    "text": "(15-25)% increased Expedition Monster Rarity in Map",
    "token": "y i"
  },
  {
    "text": "Wombgifts have (10-30)% chance to drop one Level higher in Map",
    "token": "gh"
  },
  {
    "text": "(20-30)% increased chance for Abyssal monsters in Map to have Abyssal Modifiers",
    "token": "ap t"
  },
  {
    "text": "Delirium Fog in Map lasts (6-12) additional seconds before dissipating",
    "token": "ast"
  },
  {
    "text": "(20-30)% increased chance for Desecrated Currency from Abysses in Map",
    "token": "cy"
  },
  {
    "text": "(5-20)% increased Effectiveness of Rare Breach Monsters in Map",
    "token": "h m"
  },
  {
    "text": "Map contains an additional Shrine",
    "token": "n additional sh"
  },
  {
    "text": "Unstable Breaches in Map have (20-50)% increased chance to contain Vruun, Marshal of Xesht",
    "token": "ht"
  },
  {
    "text": "Expeditions have +(30-40)% Surpassing chance to Duplicate Runic Monsters in Map",
    "token": "cat"
  },
  {
    "text": "(2-3) additional Rare Monsters are spawned from Abysses in Map",
    "token": "e s"
  },
  {
    "text": "Abyssal Monsters have (8-12)% increased Effectiveness for each closed Pit, up to 100%",
    "token": "t,"
  },
  {
    "text": "Map contains (1-2) additional Strongboxes",
    "token": "l strongboxe"
  },
  {
    "text": "(15-30)% increased Stack size of Simulacrum Splinters found in Map",
    "token": "mu"
  },
  {
    "text": "Revived Monsters from Ritual Altars in Map have (25-40)% increased chance to be Rare",
    "token": "o be r"
  },
  {
    "text": "Delirium Fog in Map spawns (15-30)% increased Fracturing Mirrors",
    "token": "act"
  },
  {
    "text": "Map contains an additional Essence",
    "token": "n additional e"
  },
  {
    "text": "Delirium Encounters in Map are (15-30)% more likely to spawn Unique Bosses",
    "token": "cou"
  },
  {
    "text": "(30-60)% chance for an extra packs of Monsters around Vaal Beacons in Map",
    "token": "cks"
  },
  {
    "text": "Ritual Altars in Map allow rerolling Favours (1-3) additional times",
    "token": "all"
  },
  {
    "text": "Map has (70-100)% increased chance to contain Strongboxes",
    "token": "in st"
  },
  {
    "text": "Map has (70-100)% increased chance to contain Azmeri Spirits",
    "token": "n az"
  },
  {
    "text": "Delirium Monsters in Map have (15-30)% increased Pack Size",
    "token": "m mon"
  },
  {
    "text": "(12-18)% increased Experience gain in Map",
    "token": "e g"
  },
  {
    "text": "Revived Monsters from Ritual Altars in Map have (35-70)% increased chance to be Magic",
    "token": "be m"
  },
  {
    "text": "Abysses in Map have (10-20)% increased chance to lead to an Abyssal Depths",
    "token": "ep"
  },
  {
    "text": "Monsters Sacrificed at Ritual Altars in Map grant (18-30)% increased Tribute",
    "token": "cri"
  },
  {
    "text": "1 extra pack of Monsters around Vaal Beacons in Map",
    "token": "k o"
  },
  {
    "text": "Slaying Rare Monsters in Map pauses the Delirium Mirror Timer for (3-5) seconds",
    "token": "au"
  },
  {
    "text": "Map contains 1 additional Azmeri Spirit",
    "token": "map contains 1 additional azmeri"
  },
  {
    "text": "Map contains (1-2) additional Shrines",
    "token": "l shrines"
  },
  {
    "text": "Map has (70-100)% increased chance to contain Rogue Exiles",
    "token": "les"
  },
  {
    "text": "Map contains (1-2) additional Azmeri Spirits",
    "token": "l azmeri spirits"
  },
  {
    "text": "(30-60)% increased chance Vaal Beacon Chests are Rare in Map",
    "token": "n c"
  },
  {
    "text": "(5-10)% chance to gain an additional Crystal from Vaal Beacons in Map",
    "token": "ry"
  },
  {
    "text": "Delirium Fog in Map spawns (12-26)% increased Mirror Shards",
    "token": "har"
  },
  {
    "text": "Rerolling Favours at Ritual Altars in Map costs (30-20)% reduced Tribute",
    "token": "ling favours a"
  },
  {
    "text": "Map contains (2-3) additional Rare Chests",
    "token": "e c"
  },
  {
    "text": "Expeditions contain (1-2) Additional Verisium Sentries in Map",
    "token": "ntr"
  },
  {
    "text": "Favours Deferred at Ritual Altars in Map reappear (25-40)% sooner",
    "token": "eap"
  },
  {
    "text": "Abyss Pits in Map are twice as likely to have Rewards",
    "token": "ew"
  },
  {
    "text": "(13-20)% increased Quantity of Items dropped by Map Bosses",
    "token": "tity of i"
  },
  {
    "text": "Map contains an additional Strongbox",
    "token": "n additional st"
  },
  {
    "text": "(30-60)% increased Quantity of Wombgifts found in Map",
    "token": "f wo"
  },
  {
    "text": "(10-30)% increased Pack Size for Monsters around Vaal Beacons in Map",
    "token": "or m"
  },
  {
    "text": "(35-60)% increased Rarity of Items dropped by Map Bosses",
    "token": "rity of items d"
  },
  {
    "text": "Map is inhabited by 1 additional Rogue Exile",
    "token": "nh"
  },
  {
    "text": "Map Bosses grant (40-80)% increased Experience",
    "token": "s g"
  },
  {
    "text": "Map has (30-40)% increased Magic Monsters",
    "token": "d ma"
  },
  {
    "text": "Expeditions have +(30-40)% Surpassing chance to contain an additional Verisium Remnant",
    "token": "tain an"
  },
  {
    "text": "(15-25)% increased Quantity of Expedition Logbooks dropped by Runic Monsters in Map",
    "token": "ok"
  },
  {
    "text": "Map contains (15-25)% increased number of Runic Monster Markers",
    "token": "rk"
  },
  {
    "text": "Map contains (1-2) additional Essences",
    "token": "l essences"
  }
];

export const POE2_RELIC_MODS: readonly RegexRelicMod[] = [
  {
    "text": "#% increased maximum Life",
    "affix": "PREFIX",
    "token": "ife"
  },
  {
    "text": "#% increased maximum Honour",
    "affix": "PREFIX",
    "token": "d maximum h"
  },
  {
    "text": "#% increased Honour restored",
    "affix": "PREFIX",
    "token": "d h"
  },
  {
    "text": "Gain # Sacred Water at the start of the Trial",
    "affix": "PREFIX",
    "token": "er a"
  },
  {
    "text": "#% increased Armour, Evasion and Energy Shield",
    "affix": "PREFIX",
    "token": "gy"
  },
  {
    "text": "Traps deal #% reduced Damage",
    "affix": "PREFIX",
    "token": "ps"
  },
  {
    "text": "#% increased Movement Speed",
    "affix": "PREFIX",
    "token": "ee"
  },
  {
    "text": "Monsters have #% chance to drop double Sacred Water",
    "affix": "SUFFIX",
    "token": "p d"
  },
  {
    "text": "Fountains have #% chance to grant double Sacred Water",
    "affix": "SUFFIX",
    "token": "fou"
  },
  {
    "text": "#% increased quantity of Relics dropped by Monsters",
    "affix": "SUFFIX",
    "token": "f r"
  },
  {
    "text": "+# metres to Dodge Roll distance",
    "affix": "SUFFIX",
    "token": "dg"
  },
  {
    "text": "#% reduced Slowing Potency of Debuffs on You",
    "affix": "SUFFIX",
    "token": "bu"
  },
  {
    "text": "Hits against you have #% reduced Critical Damage Bonus",
    "affix": "SUFFIX",
    "token": "ca"
  },
  {
    "text": "+#% to Honour Resistance",
    "affix": "SUFFIX",
    "token": "o ho"
  },
  {
    "text": "#% increased quantity of Keys dropped by Monsters",
    "affix": "SUFFIX",
    "token": "f k"
  },
  {
    "text": "Rare Monsters take #% increased Damage",
    "affix": "PREFIX",
    "token": "e mo"
  },
  {
    "text": "Bosses take #% increased Damage",
    "affix": "PREFIX",
    "token": "ses"
  },
  {
    "text": "The Merchant has an additional Choice",
    "affix": "PREFIX",
    "token": "cho"
  },
  {
    "text": "#% reduced Merchant Prices",
    "affix": "SUFFIX",
    "token": "pr"
  },
  {
    "text": "Restore # Honour on killing a Boss",
    "affix": "SUFFIX",
    "token": "il"
  },
  {
    "text": "Restore # Honour on venerating a Maraketh Shrine",
    "affix": "SUFFIX",
    "token": "hr"
  },
  {
    "text": "# additional Rooms are revealed on the Trial Map",
    "affix": "SUFFIX",
    "token": "ms"
  },
  {
    "text": "Monsters take #% increased Damage",
    "affix": "PREFIX",
    "token": "monsters take \\d+% increased dam"
  },
  {
    "text": "When you gain a Key #% chance to gain another",
    "affix": "PREFIX",
    "token": "ano"
  },
  {
    "text": "#% chance if you were to lose all your Honour to have # Honour instead",
    "affix": "PREFIX",
    "token": "we"
  },
  {
    "text": "#% chance for each of your Keys to upgrade on completing a Floor",
    "affix": "PREFIX",
    "token": "pg"
  },
  {
    "text": "Gain # Sacred Water when you complete a Room",
    "affix": "SUFFIX",
    "token": "ete"
  },
  {
    "text": "Restore # Honour on room completion",
    "affix": "SUFFIX",
    "token": "etio"
  },
  {
    "text": "#% chance to Avoid gaining an Affliction",
    "affix": "SUFFIX",
    "token": "af"
  },
  {
    "text": "Restore # Honour on picking up a Key",
    "affix": "SUFFIX",
    "token": "ck"
  },
  {
    "text": "+#% to Maximum Honour Resistance",
    "affix": "SUFFIX",
    "token": "o m"
  }
];
