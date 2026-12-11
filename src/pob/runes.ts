export interface RuneDef {
  name: string;
  slot: "armour" | "weapon";
  weaponSubslot?: "martial" | "wand_staff" | "all";
  fireRes?: number;
  coldRes?: number;
  lightningRes?: number;
  chaosRes?: number;
  allEleRes?: number;
  str?: number;
  dex?: number;
  int?: number;
  life?: number;
  lifeTiers?: readonly [number, number, number, number];
  es?: number;
  esTiers?: readonly [number, number, number, number];
  esPct?: number;
  spellDmgPct?: number;
  spellDmgTiers?: readonly [number, number, number, number];
  extraFirePct?: number;
  extraColdPct?: number;
  extraLightningPct?: number;
  extraAllElePct?: number;
  extraEleTiers?: readonly [number, number, number, number];
  stunThreshold?: number;
  ailmentThreshold?: number;
  thresholdTiers?: readonly [number, number, number, number];
  physLifeLeechTiers?: readonly [number, number, number, number];
  physManaLeechTiers?: readonly [number, number, number, number];
  charmSlots?: number;
  limit?: number;
  rarity?: number;
  socketBound?: boolean;
  renamedFrom?: string;
  itemConstraints?: string[];
  notes?: string;
}

export const POE2_REMOVED_RUNES: readonly string[] = [
  "Vision Rune",
  "Legacy of Kingsguard Rune",
  "Rune of the Ancients",
];

export const POE2_SOCKETABLE_LIMITS: Readonly<Record<string, number>> = {
  "Soul Core of Quipolatl": 1,
  "Aldur's Legacy": 1,
};

export function canSocketLimitedRune(name: string, alreadySocketedCount: number): boolean {
  const limit = POE2_SOCKETABLE_LIMITS[name];
  if (limit === undefined) return true;
  return alreadySocketedCount < limit;
}

export const POE2_RUNES_AND_CORES: readonly RuneDef[] = [
  // Armour socketables (PoE2 1.0.0)
  { name: "Desert Rune", slot: "armour", fireRes: 12 },
  { name: "Glacial Rune", slot: "armour", coldRes: 12 },
  { name: "Storm Rune", slot: "armour", lightningRes: 12 },
  { name: "Soul Core of Tacati", slot: "armour", chaosRes: 7 },
  {
    name: "Soul Core of Citaqualotl",
    slot: "armour",
    allEleRes: 10,
    notes: "Armour: all Elemental Resistances (Note: Soul Core of Puhuarte grants +1% max Fire Res, not all Elemental Resistances; gap solver models +10% all-ele socket budget)",
  },
  {
    name: "Body Rune",
    slot: "armour",
    life: 60,
    lifeTiers: [30, 60, 75, 90],
    notes: "Armour: +30/60/75/90 to Maximum Life (1.0.0)",
  },
  {
    name: "Iron Rune",
    slot: "armour",
    esPct: 20,
    notes: "Armour: 20% increased Armour, Evasion and Energy Shield",
  },
  {
    name: "Stone Rune",
    slot: "armour",
    stunThreshold: 80,
    ailmentThreshold: 80,
    thresholdTiers: [50, 80, 110, 140],
    notes: "Armour: +50/80/110/140 to Stun and Ailment Threshold (1.0.0)",
  },
  { name: "Soul Core of Azcapa", slot: "armour", rarity: 10 },
  {
    name: "Robust Rune",
    slot: "armour",
    str: 15,
    notes: "Attribute Rune: +Strength (Note: Soul Core of Jiquani grants 2% increased maximum Life on Armour, not Strength)",
  },
  {
    name: "Adept Rune",
    slot: "armour",
    dex: 15,
    notes: "Attribute Rune: +Dexterity (Note: Soul Core of Citaqualotl grants all Elemental Resistances on Armour, not Dexterity)",
  },
  {
    name: "Resolve Rune",
    slot: "armour",
    int: 15,
    notes: "Attribute Rune: +Intelligence (Note: Soul Core of Zalatl grants 2% increased maximum Mana on Armour, not Intelligence)",
  },
  {
    name: "Warding Rune of Equinox",
    slot: "armour",
    notes: "60% less Mana Regeneration Rate (previously 40% in pre-1.0)",
  },
  {
    name: "Medved's Tending",
    slot: "armour",
    itemConstraints: ["Body Armour"],
    notes: "Body Armour: Soul Modifiers grant 1–15% increased Life, Mana, or Spirit (previously 1–20% in pre-1.0)",
  },
  {
    name: "Fox Idol",
    slot: "armour",
    itemConstraints: ["Cannot grant own Bonded Modifier in Body Armour"],
    notes: "No longer grants the benefits of its own Bonded Modifier when socketed into Body Armour (1.0.0)",
  },

  // Weapon / Wand & Staff socketables (PoE2 1.0.0)
  {
    name: "Desert Rune",
    slot: "weapon",
    weaponSubslot: "wand_staff",
    extraFirePct: 14,
    extraEleTiers: [12, 14, 16, 18],
    notes: "Wand/Staff: Gain 12/14/16/18% of Damage as Extra Fire Damage (1.0.0)",
  },
  {
    name: "Glacial Rune",
    slot: "weapon",
    weaponSubslot: "wand_staff",
    extraColdPct: 14,
    extraEleTiers: [12, 14, 16, 18],
    notes: "Wand/Staff: Gain 12/14/16/18% of Damage as Extra Cold Damage (1.0.0)",
  },
  {
    name: "Storm Rune",
    slot: "weapon",
    weaponSubslot: "wand_staff",
    extraLightningPct: 14,
    extraEleTiers: [12, 14, 16, 18],
    notes: "Wand/Staff: Gain 12/14/16/18% of Damage as Extra Lightning Damage (1.0.0)",
  },
  {
    name: "Iron Rune",
    slot: "weapon",
    weaponSubslot: "wand_staff",
    spellDmgPct: 40,
    spellDmgTiers: [25, 40, 50, 60],
    notes: "Wand/Staff: 25/40/50/60% increased Spell Damage; Bonded: 15% increased Immobilisation Buildup (1.0.0)",
  },
  {
    name: "Body Rune",
    slot: "weapon",
    weaponSubslot: "wand_staff",
    es: 45,
    esTiers: [30, 45, 60, 75],
    // Retained for backwards compatibility with callers querying `name === "Body Rune" && slot === "weapon"` directly
    physLifeLeechTiers: [5, 6, 7, 8],
    notes: "Wand/Staff: +30/45/60/75 to Maximum Energy Shield (1.0.0)",
  },
  {
    name: "Body Rune",
    slot: "weapon",
    weaponSubslot: "martial",
    physLifeLeechTiers: [5, 6, 7, 8],
    notes: "Martial Weapon: Leeches 5/6/7/8% of Physical Damage as Life (1.0.0)",
  },
  {
    name: "Mind Rune",
    slot: "weapon",
    weaponSubslot: "martial",
    physManaLeechTiers: [5, 6, 7, 8],
    notes: "Martial Weapon: Leeches 5/6/7/8% of Physical Damage as Mana (1.0.0)",
  },
  {
    name: "Saqawal's Rune of the Sky",
    slot: "weapon",
    weaponSubslot: "wand_staff",
    extraAllElePct: 7,
    notes: "Wand/Staff: Gain 7% of Damage as Extra Damage of All Elements (1.0.0)",
  },
  {
    name: "Rune of Liberation",
    slot: "weapon",
    weaponSubslot: "all",
    charmSlots: 1,
    notes: "Weapon: +1 Charm Slot (renamed from Rune of Acrobatics in 1.0.0; max 6 Charm Slots)",
  },
  {
    name: "Soul Core of Quipolatl",
    slot: "weapon",
    weaponSubslot: "all",
    limit: 1,
    notes: "Limited to 1 (1.0.0)",
  },
  {
    name: "Soul Core of Vizoma",
    slot: "weapon",
    weaponSubslot: "all",
    notes: "New socketable added in PoE2 1.0.0",
  },
  {
    name: "Legacy of Lifesprig Rune",
    slot: "weapon",
    weaponSubslot: "wand_staff",
    socketBound: true,
    itemConstraints: ["Not in Martial Artist Runic Meridian Tattoos", "Not in original Unique"],
    notes: "Socket-Bound (Aldur's Legacy, Dec 10): After spending 200 Mana your next plant skill will be Overgrown (previously +2 to Level of all Spell Skills)",
  },
  {
    name: "Legacy of Eyes of the Runefather",
    slot: "weapon",
    weaponSubslot: "all",
    socketBound: true,
    renamedFrom: "Legacy of a Worthy Foe",
    itemConstraints: ["Not in Martial Artist Runic Meridian Tattoos", "Not in original Unique"],
    notes: "Socket-Bound (Aldur's Legacy): Renamed from Legacy of a Worthy Foe Rune in PoE2 1.0.0",
  },
  {
    name: "Thrud's Might",
    slot: "weapon",
    weaponSubslot: "all",
    notes: "No longer allows items it is socketed into to roll increased speed or critical modifier magnitudes (1.0.0)",
  },
  {
    name: "Astrid's Creativity Rune",
    slot: "weapon",
    weaponSubslot: "all",
    socketBound: true,
    notes: "Socket-Bound in PoE2 1.0.0",
  },
  {
    name: "Idol of Thruldana",
    slot: "weapon",
    weaponSubslot: "martial",
    itemConstraints: ["Martial Weapon"],
    notes: "Martial Weapon: Targets can be affected by +1 of your Poisons at the same time; Poisons you inflict deal Damage 10% slower (previously 25% reduced Poison Duration) (1.0.0)",
  },
  {
    name: "Idol of Maxarius",
    slot: "weapon",
    weaponSubslot: "all",
    itemConstraints: ["Sceptre"],
    notes: "Sceptre: +0.30 Flask Charges per second (previously +0.20 in pre-1.0)",
  },
];

export interface GapSolverInput {
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  targetEle?: number;
  targetChaos?: number;
  strDeficit?: number;
  dexDeficit?: number;
  intDeficit?: number;
  availableSockets?: number;
}

export interface GapSolverResult {
  initial_deficits: { fire: number; cold: number; lightning: number; chaos: number; str: number; dex: number; int: number };
  recommended_sockets: Array<{ rune: string; count: number; reason: string }>;
  sockets_used: number;
  sockets_available: number;
  remaining_deficits: { fire: number; cold: number; lightning: number; chaos: number; str: number; dex: number; int: number };
  all_capped: boolean;
}

/**
 * Greedy Rune & Soul Core socket Tetris solver: caps Elemental/Chaos resistances and attribute deficits
 * with the minimum number of PoE2 armour sockets.
 */
export function solveResistAndAttrGaps(input: GapSolverInput): GapSolverResult {
  const targetEle = input.targetEle ?? 75;
  const targetChaos = input.targetChaos ?? 75;
  const socketsAvailable = Math.max(0, input.availableSockets ?? 8);

  const rem = {
    fire: Math.max(0, targetEle - input.fireRes),
    cold: Math.max(0, targetEle - input.coldRes),
    lightning: Math.max(0, targetEle - input.lightningRes),
    chaos: Math.max(0, targetChaos - input.chaosRes),
    str: Math.max(0, input.strDeficit ?? 0),
    dex: Math.max(0, input.dexDeficit ?? 0),
    int: Math.max(0, input.intDeficit ?? 0),
  };
  const initial_deficits = { ...rem };
  const counts = new Map<string, { count: number; reason: string }>();
  let used = 0;

  const add = (rune: string, reason: string) => {
    used++;
    const cur = counts.get(rune) ?? { count: 0, reason };
    cur.count++;
    counts.set(rune, cur);
  };

  while (used < socketsAvailable) {
    const eleDeficitCount = (rem.fire > 0 ? 1 : 0) + (rem.cold > 0 ? 1 : 0) + (rem.lightning > 0 ? 1 : 0);
    if (eleDeficitCount >= 2) {
      rem.fire = Math.max(0, rem.fire - 10);
      rem.cold = Math.max(0, rem.cold - 10);
      rem.lightning = Math.max(0, rem.lightning - 10);
      add("Soul Core of Citaqualotl (+10% all ele)", "Closes multiple elemental deficits in 1 socket");
      continue;
    }
    if (rem.fire > 0) { rem.fire = Math.max(0, rem.fire - 12); add("Desert Rune (+12% Fire Res)", "Caps Fire Resistance"); continue; }
    if (rem.cold > 0) { rem.cold = Math.max(0, rem.cold - 12); add("Glacial Rune (+12% Cold Res)", "Caps Cold Resistance"); continue; }
    if (rem.lightning > 0) { rem.lightning = Math.max(0, rem.lightning - 12); add("Storm Rune (+12% Lightning Res)", "Caps Lightning Resistance"); continue; }
    if (rem.chaos > 0) { rem.chaos = Math.max(0, rem.chaos - 7); add("Soul Core of Tacati (+7% Chaos Res)", "Closes Chaos Resistance gap"); continue; }
    if (rem.str > 0) { rem.str = Math.max(0, rem.str - 15); add("Robust Rune (+15 Str)", "Fixes Strength requirement"); continue; }
    if (rem.dex > 0) { rem.dex = Math.max(0, rem.dex - 15); add("Adept Rune (+15 Dex)", "Fixes Dexterity requirement"); continue; }
    if (rem.int > 0) { rem.int = Math.max(0, rem.int - 15); add("Resolve Rune (+15 Int)", "Fixes Intelligence requirement"); continue; }
    break;
  }

  const all_capped = Object.values(rem).every((v) => v === 0);
  return {
    initial_deficits,
    recommended_sockets: [...counts.entries()].map(([rune, v]) => ({ rune, count: v.count, reason: v.reason })),
    sockets_used: used,
    sockets_available: socketsAvailable,
    remaining_deficits: rem,
    all_capped,
  };
}
