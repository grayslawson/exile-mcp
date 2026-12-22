import { loadRunesPack10, type RuneSlotEntry10 } from "../data/gamedata.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { fetchPoe2ScoutPrices, type FetcherOptions } from "../meta/fetchers.js";
import { list, pctChange, resolveEngine, runOp } from "./engine.js";
import { decodePobCodeToXml, parsePobBuild, type ParsedPobBuild } from "./parser.js";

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
  tradeHash?: string;
  effect?: string;
  renamedFrom?: string;
  itemConstraints?: string[];
  notes?: string;
}

export const POE2_REMOVED_RUNES: readonly string[] = [
  "Vision Rune",
  "Legacy of Kingsguard Rune",
  "Rune of the Ancients",
  // Removed from the live 1.0 item pool (absent from data/live-catalog-1.0.json);
  // stale PoB2 ModRunes.lua data still lists them, so block them explicitly.
  "Lesser Tempered Rune",
  "Tempered Rune",
  "Greater Tempered Rune",
];

const POE2_REMOVED_RUNE_NAMES_LOWER = new Set(POE2_REMOVED_RUNES.map((name) => name.toLowerCase()));

/** True when a rune is a removed/legacy name that must never be recommended or treated as socketable. */
export function isRemovedRune(name: string): boolean {
  return POE2_REMOVED_RUNE_NAMES_LOWER.has(name.trim().toLowerCase());
}

export const POE2_SOCKETABLE_LIMITS: Readonly<Record<string, number>> = {
  "Soul Core of Quipolatl": 1,
  "Aldur's Legacy": 1,
  "Astrid's Creativity": 1,
  "Serle's Triumph": 1,
};

export function canSocketLimitedRune(name: string, alreadySocketedCount: number): boolean {
  const limit = POE2_SOCKETABLE_LIMITS[name];
  if (limit === undefined) return true;
  return alreadySocketedCount < limit;
}

export const POE2_RUNES_AND_CORES: readonly RuneDef[] = [
  // Armour socketables (PoE2 1.0.0)
  { name: "Desert Rune", slot: "armour", fireRes: 14 },
  { name: "Glacial Rune", slot: "armour", coldRes: 14 },
  { name: "Storm Rune", slot: "armour", lightningRes: 14 },
  { name: "Soul Core of Tacati", slot: "armour", chaosRes: 13 },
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
    name: "Astrid's Creativity",
    slot: "weapon",
    weaponSubslot: "all",
    limit: 1,
    socketBound: true,
    tradeHash: "rune.stat_1963398329",
    effect: "Can have 1 additional Crafted Modifier",
    itemConstraints: ["Weapon", "Armour", "Caster", "Jewellery"],
    notes: "Socket-bound (limit 1): raises the Crafted Modifier cap from 1 to 2 (rune.stat_1963398329); cannot be overwritten while 2 crafted modifiers exist on the item until one is removed (PoE2 1.0.0 PoE2DB).",
  },
  {
    name: "Serle's Triumph",
    slot: "weapon",
    weaponSubslot: "all",
    limit: 1,
    socketBound: true,
    tradeHash: "rune.stat_718638445",
    effect: "+1 Suffix Modifier allowed",
    itemConstraints: ["Weapon", "Armour", "Caster", "Jewellery"],
    notes: "Socket-Bound (limit 1): grants '+1 Suffix Modifier allowed' (rune.stat_718638445), raising max suffixes to 4 while socketed (PoE2 1.0.0 ModRunes.lua).",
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
    if (rem.fire > 0) { rem.fire = Math.max(0, rem.fire - 14); add("Desert Rune (+14% Fire Res)", "Caps Fire Resistance"); continue; }
    if (rem.cold > 0) { rem.cold = Math.max(0, rem.cold - 14); add("Glacial Rune (+14% Cold Res)", "Caps Cold Resistance"); continue; }
    if (rem.lightning > 0) { rem.lightning = Math.max(0, rem.lightning - 14); add("Storm Rune (+14% Lightning Res)", "Caps Lightning Resistance"); continue; }
    if (rem.chaos > 0) { rem.chaos = Math.max(0, rem.chaos - 13); add("Soul Core of Tacati (+13% Chaos Res)", "Closes Chaos Resistance gap"); continue; }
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

export interface CompareRunesParams {
  code_or_xml?: string;
  slot?: string;
  subslot?: string;
  league?: string;
  existing_local_phys_pct?: number;
  existing_extra_ele_pct?: number;
  existing_inc_es_ar_ev_pct?: number;
  weapon_phys_share?: number;
  weapon_flat_ele_avg?: number;
  weapon_base_phys_avg?: number;
  already_socketed_runes?: string[];
  prices_override?: Record<string, number>;
  ex_per_div?: number;
  execute?: boolean;
  limit?: number;
  socket_index?: number;
  dataPath?: string;
  env?: Record<string, string | undefined>;
}

export interface RuneComparisonCandidate {
  name: string;
  type: string;
  slot_matched: string;
  stats: string[];
  local_mod: boolean;
  limit: number | null;
  limit_id: string | null;
  is_socket_bound: boolean;
  blocked_by_limit: boolean;
  level_req: number;
  estimated_dps_delta_pct: number;
  estimated_ehp_delta_pct: number;
  combined_score: number;
  estimationMethod: "pob_engine" | "heuristic";
  spirit_delta?: number;
  resists_delta?: { fire: number; cold: number; lightning: number; chaos: number };
  price_ex: number | null;
  price_div: number | null;
  dps_pct_per_div: number | null;
  notes: string[];
}

export interface CompareRunesResult {
  slot_category: string;
  subslot: string | null;
  league: string;
  estimationMethod: "pob_engine" | "heuristic";
  price_source: "poe2scout" | "override" | "none";
  ex_per_div: number;
  model_assumptions: {
    existing_local_phys_pct: number;
    existing_extra_ele_pct: number;
    weapon_phys_share: number;
    already_socketed_count: number;
  };
  candidates: RuneComparisonCandidate[];
  warnings: string[];
}

function normalizeRuneSlotQuery(slotRaw?: string): { slotKeys: string[]; label: string; isWeapon: boolean } {
  const s = (slotRaw ?? "weapon").trim().toLowerCase();
  if (s === "bow" || s === "weapon.bow") return { slotKeys: ["bow", "weapon"], label: "bow", isWeapon: true };
  if (s === "crossbow" || s === "weapon.crossbow") return { slotKeys: ["crossbow", "weapon"], label: "crossbow", isWeapon: true };
  if (s === "wand" || s === "weapon.wand") return { slotKeys: ["wand", "caster", "weapon"], label: "wand", isWeapon: true };
  if (s === "staff" || s === "weapon.staff") return { slotKeys: ["staff", "caster", "weapon"], label: "staff", isWeapon: true };
  if (s === "sceptre" || s === "weapon.sceptre") return { slotKeys: ["sceptre", "caster", "weapon"], label: "sceptre", isWeapon: true };
  if (s === "spear" || s === "weapon.spear") return { slotKeys: ["spear", "weapon"], label: "spear", isWeapon: true };
  if (s === "quarterstaff" || s === "warstaff" || s === "weapon.warstaff") {
    return { slotKeys: ["quarterstaff", "warstaff", "weapon"], label: "quarterstaff", isWeapon: true };
  }
  if (s.includes("helmet") || s === "helm") return { slotKeys: ["helmet", "armour"], label: "helmet", isWeapon: false };
  if (s.includes("body") || s === "chest") return { slotKeys: ["body armour", "armour"], label: "body armour", isWeapon: false };
  if (s.includes("glove")) return { slotKeys: ["gloves", "armour"], label: "gloves", isWeapon: false };
  if (s.includes("boot")) return { slotKeys: ["boots", "armour"], label: "boots", isWeapon: false };
  if (s.includes("focus")) return { slotKeys: ["focus", "caster", "armour"], label: "focus", isWeapon: false };
  if (s.includes("shield")) return { slotKeys: ["shield", "armour"], label: "shield", isWeapon: false };
  if (s.includes("buckler")) return { slotKeys: ["buckler", "armour"], label: "buckler", isWeapon: false };
  if (s.includes("armour")) return { slotKeys: ["armour"], label: "armour", isWeapon: false };
  if (s.includes("weapon 2") || s.includes("offhand")) return { slotKeys: ["armour", "quiver", "shield", "focus"], label: "armour", isWeapon: false };
  return { slotKeys: ["weapon", "bow"], label: s || "weapon", isWeapon: true };
}

function pickBestRuneSlotEntry(
  slotsObj: Record<string, RuneSlotEntry10>,
  preferredKeys: string[],
): { slotMatched: string; entry: RuneSlotEntry10 } | null {
  for (const k of preferredKeys) {
    if (slotsObj[k]) return { slotMatched: k, entry: slotsObj[k]! };
  }
  return null;
}

function pobSlotNameForRuneQuery(slotRaw?: string, label?: string): string {
  const s = (slotRaw ?? label ?? "weapon").trim().toLowerCase();
  if (s === "weapon 1" || s === "weapon 2" || s === "helmet" || s === "body armour" || s === "gloves" || s === "boots") {
    return s.replace(/\b\w/g, (c) => c.toUpperCase());
  }
  if (s.includes("helmet") || s === "helm") return "Helmet";
  if (s.includes("body") || s === "chest" || s === "armour") return "Body Armour";
  if (s.includes("glove")) return "Gloves";
  if (s.includes("boot")) return "Boots";
  if (s.includes("focus") || s.includes("shield") || s.includes("buckler") || s.includes("offhand")) return "Weapon 2";
  return "Weapon 1";
}

const SPELL_SKILL_RE =
  /\b(?:spark|arc|orb|frostbolt|fireball|essence drain|contagion|comet|eye of winter|ice nova|frost bomb|frost wall|flame wall|ember fusillade|incinerate|detonate dead|hexblast|bonestorm|bone cage|unearth|profane ritual|dark effigy|despair|ball lightning|lightning conduit|living bomb|solar orb|firestorm|volcano|entangle|thrashing vines|impending doom|soulrend|blight|mana tempest|sigil of power|freezing shards|cold snap)\b/i;

function inferBuildContextForRunes(build: ParsedPobBuild | null, preferredKeys: string[]): {
  localPhysPct: number;
  extraElePct: number;
  physShare: number;
  weaponBasePhysAvg: number;
  alreadySocketed: string[];
  isCi: boolean;
  isBow: boolean;
  isSpell: boolean;
  activeSkillNames: string[];
} {
  if (!build) {
    return {
      localPhysPct: 140,
      extraElePct: 20,
      physShare: 0.78,
      weaponBasePhysAvg: 130,
      alreadySocketed: [],
      isCi: false,
      isBow: preferredKeys.includes("bow"),
      isSpell: preferredKeys.includes("wand") || preferredKeys.includes("staff") || preferredKeys.includes("caster"),
      activeSkillNames: [],
    };
  }
  const wpn = build.items.find((i) => !i.isSwap && /^weapon 1$/i.test(i.slot));
  const wpnMods = [...(wpn?.implicits ?? []), ...(wpn?.explicits ?? [])];
  let localPhysPct = 0;
  for (const m of wpnMods) {
    const pm = m.match(/^(\d+(?:\.\d+)?)% increased Physical Damage$/i);
    if (pm) localPhysPct += Number(pm[1]);
  }
  const allMods = build.items
    .filter((i) => !i.isSwap)
    .flatMap((i) => [...(i.implicits ?? []), ...(i.explicits ?? []), ...(i.runes ?? [])]);
  let extraElePct = 0;
  for (const m of allMods) {
    const em = m.match(/Gain (\d+(?:\.\d+)?)% of .*Damage as Extra (?:Fire|Cold|Lightning|Elemental|Chaos)/i);
    if (em) extraElePct += Number(em[1]);
  }

  const physLine = wpn?.raw.match(/Physical Dmg:\s*(\d+)-(\d+)/i);
  const eleLine = wpn?.raw.match(/Elemental Dmg:\s*(\d+)-(\d+)/i);
  const physAvg = physLine ? (Number(physLine[1]) + Number(physLine[2])) / 2 : 200;
  const eleAvg = eleLine ? (Number(eleLine[1]) + Number(eleLine[2])) / 2 : 50;
  const totalWpnAvg = Math.max(1, physAvg + eleAvg);
  const physShare = Math.max(0.1, Math.min(1, physAvg / totalWpnAvg));
  const weaponBasePhysAvg = physAvg / Math.max(1, 1 + localPhysPct / 100);
  const isCi = (build.stats.EnergyShield ?? 0) > 500 && (build.stats.Life ?? 0) <= 50;
  const isBow = /bow/i.test(wpn?.base ?? "") || preferredKeys.includes("bow");
  const wpnBase = wpn?.base ?? "";
  const isCasterWeapon = /\bwand\b/i.test(wpnBase) || (/\bstaff\b/i.test(wpnBase) && !/\b(?:quarterstaff|warstaff)\b/i.test(wpnBase));
  const activeSkillNames = (build.skillGroups ?? [])
    .filter((g) => g.enabled)
    .flatMap((g) => g.gems.filter((gm) => gm.enabled && !gm.isSupport).map((gm) => gm.name));
  const isSpell =
    isCasterWeapon ||
    SPELL_SKILL_RE.test(build.mainSkill ?? "") ||
    activeSkillNames.some((n) => SPELL_SKILL_RE.test(n));

  return {
    localPhysPct,
    extraElePct,
    physShare,
    weaponBasePhysAvg,
    alreadySocketed: build.items.filter((i) => !i.isSwap).flatMap((i) => i.runes ?? []),
    isCi,
    isBow,
    isSpell,
    activeSkillNames,
  };
}

interface EngineRuneStats {
  dps: number;
  ehp: number;
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
  spirit: number;
}

interface EngineRunesResult {
  base: EngineRuneStats;
  empty_base?: EngineRuneStats;
  slot?: string;
  socket_index?: number;
  replaced_rune?: string;
  runes?: unknown;
}

/**
 * Compares PoE2 1.0 Runes, Soul Cores, Idols, and Talisman/Bound Augments from `data/runes-1.0.json`
 * for a weapon or armour slot using local-mod math, Extra-Ele diminishing returns, `limit: 1` / `isSocketBound`
 * rules, and live `poe2scout` prices.
 */
export async function compareRunes(
  params: CompareRunesParams,
  opts: FetcherOptions = {},
): Promise<CompareRunesResult> {
  const pack = loadRunesPack10(params.dataPath);
  const xml = params.code_or_xml ? decodePobCodeToXml(params.code_or_xml) : null;
  const build = xml ? parsePobBuild(xml) : null;
  const { slotKeys, label, isWeapon } = normalizeRuneSlotQuery(params.slot ?? params.subslot);
  const ctx = inferBuildContextForRunes(build, slotKeys);

  const localPhysPct = params.existing_local_phys_pct ?? ctx.localPhysPct;
  const extraElePct = params.existing_extra_ele_pct ?? ctx.extraElePct;
  const physShare = params.weapon_phys_share ?? ctx.physShare;
  const basePhysAvg = params.weapon_base_phys_avg ?? ctx.weaponBasePhysAvg;
  const alreadySocketed = params.already_socketed_runes ?? ctx.alreadySocketed;
  const alreadyCounts = new Map<string, number>();
  for (const r of alreadySocketed) {
    const lower = r.trim().toLowerCase();
    alreadyCounts.set(lower, (alreadyCounts.get(lower) ?? 0) + 1);
  }

  const league = params.league?.trim() || "Conquerors of Wraeclast";
  const warnings: string[] = [];
  const priceMap = new Map<string, number>();
  let priceSource: CompareRunesResult["price_source"] = "none";
  let exPerDiv = Math.max(1, params.ex_per_div ?? DEFAULT_EX_PER_DIV);

  if (params.prices_override) {
    priceSource = "override";
    for (const [k, v] of Object.entries(params.prices_override)) {
      if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
        priceMap.set(k.trim().toLowerCase(), v);
      }
    }
  } else if (params.execute !== false) {
    try {
      const [scoutRunes, scoutIdols, scoutUltimatum, scoutIncursion, scoutAbyss, scoutRitual, scoutCurrency] = await Promise.all([
        fetchPoe2ScoutPrices({ league, category: "runes", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
        fetchPoe2ScoutPrices({ league, category: "idol", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
        fetchPoe2ScoutPrices({ league, category: "ultimatum", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
        fetchPoe2ScoutPrices({ league, category: "incursion", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
        fetchPoe2ScoutPrices({ league, category: "abyss", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
        fetchPoe2ScoutPrices({ league, category: "ritual", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
        fetchPoe2ScoutPrices({ league, category: "currency", fetchImpl: opts.fetchImpl, userAgent: opts.userAgent }).catch(() => null),
      ]);
      const rows = [
        ...(scoutRunes?.items ?? []),
        ...(scoutIdols?.items ?? []),
        ...(scoutUltimatum?.items ?? []),
        ...(scoutIncursion?.items ?? []),
        ...(scoutAbyss?.items ?? []),
        ...(scoutRitual?.items ?? []),
        ...(scoutCurrency?.items ?? []),
      ];
      let matched = 0;
      for (const row of rows) {
        if (row.priceEx == null) continue;
        const lower = row.name.toLowerCase();
        if (lower === "divine orb" && !params.ex_per_div) {
          exPerDiv = Math.max(1, row.priceEx);
        }
        if (pack.runes[row.name] || /rune|soul core|thesis|gaze|creativity|triumph|talisman|idol/i.test(lower)) {
          priceMap.set(lower, row.priceEx);
          matched++;
        }
      }
      if (matched > 0) priceSource = "poe2scout";
    } catch {
      warnings.push("Could not reach poe2scout for live Rune prices; returning DPS/EHP ranking without prices.");
    }
  }

  // Collect all runes matching the requested slot first so we can batch-simulate them in PoB if available.
  const matchedRunes: Array<{ runeName: string; slotMatched: string; entry: RuneSlotEntry10 }> = [];
  for (const [runeName, slotMap] of Object.entries(pack.runes)) {
    if (isRemovedRune(runeName)) continue;
    const picked = pickBestRuneSlotEntry(slotMap, slotKeys);
    if (!picked) continue;
    matchedRunes.push({ runeName, slotMatched: picked.slotMatched, entry: picked.entry });
  }

  const engineRuneMap = new Map<string, EngineRuneStats>();
  let engineRef: EngineRuneStats | null = null;
  if (xml && resolveEngine(params.env).mode !== "none" && matchedRunes.length > 0) {
    try {
      const pobSlot = pobSlotNameForRuneQuery(params.slot ?? params.subslot, label);
      const raw = await runOp<EngineRunesResult>(
        "runes",
        xml,
        {
          slot: pobSlot,
          runes: matchedRunes.map((m) => m.runeName),
          ...(params.socket_index !== undefined ? { socketIndex: params.socket_index } : {}),
        },
        { env: params.env },
      );
      engineRef = raw.empty_base ?? raw.base;
      for (const row of list<{ name?: string; stats?: EngineRuneStats; error?: string }>(raw.runes)) {
        if (row.name && row.stats) engineRuneMap.set(row.name, row.stats);
      }
    } catch (err) {
      warnings.push(`PoB engine rune simulation unavailable (${err instanceof Error ? err.message : String(err)}); using heuristic model.`);
    }
  }

  const candidates: RuneComparisonCandidate[] = [];

  for (const { runeName, slotMatched, entry } of matchedRunes) {
    const statsText = entry.stats.join(" | ");
    const lowerName = runeName.toLowerCase();

    const limit = entry.limit ?? null;
    const isSocketBound = Boolean(entry.isSocketBound);
    const existingCount = alreadyCounts.get(lowerName) ?? 0;
    const blockedByLimit = limit !== null && existingCount >= limit;

    let dpsPct = 0;
    let ehpPct = 0;
    let estimationMethod: "pob_engine" | "heuristic" = "heuristic";
    let spiritDelta: number | undefined;
    let resistsDelta: RuneComparisonCandidate["resists_delta"] | undefined;
    const notes: string[] = [];

    if (blockedByLimit) {
      notes.push(`Blocked by limit (${existingCount}/${limit} already socketed on build).`);
    }
    if (isSocketBound) {
      notes.push("Socket-bound: permanently binds to the item's socket when inserted.");
    }

    const pobStats = engineRef ? engineRuneMap.get(runeName) : undefined;
    if (pobStats && engineRef) {
      estimationMethod = "pob_engine";
      dpsPct = engineRef.dps > 0 ? pctChange(pobStats.dps, engineRef.dps) : 0;
      ehpPct = engineRef.ehp > 0 ? pctChange(pobStats.ehp, engineRef.ehp) : 0;
      const dSpirit = Math.round(pobStats.spirit - engineRef.spirit);
      if (dSpirit !== 0) {
        spiritDelta = dSpirit;
        notes.push(`PoB Spirit delta: ${dSpirit > 0 ? "+" : ""}${dSpirit}.`);
      }
      const dFire = Math.round(pobStats.fire - engineRef.fire);
      const dCold = Math.round(pobStats.cold - engineRef.cold);
      const dLight = Math.round(pobStats.lightning - engineRef.lightning);
      const dChaos = Math.round(pobStats.chaos - engineRef.chaos);
      if (dFire !== 0 || dCold !== 0 || dLight !== 0 || dChaos !== 0) {
        resistsDelta = { fire: dFire, cold: dCold, lightning: dLight, chaos: dChaos };
      }
    } else {
      for (const stat of entry.stats) {
        // Weapon local % Physical Damage (Iron Runes)
        const physPctM = stat.match(/^(\d+(?:\.\d+)?)% increased Physical Damage$/i);
        if (physPctM && entry.localMod && isWeapon) {
          const val = Number(physPctM[1]);
          const localGain = val / (100 + localPhysPct);
          const pct = localGain * physShare * 100;
          dpsPct += pct;
          notes.push(
            `+${val}% local Phys adds ${(localGain * 100).toFixed(1)}% base Phys at ${localPhysPct}% existing local Phys (~${pct.toFixed(1)}% weapon DPS).`,
          );
          continue;
        }

        // Gain % as Extra Damage of ALL Elements (Saqawal's Rune of the Sky -> 5% x 3 = 15% total Extra Ele)
        const extraAllM = stat.match(/Gain (\d+(?:\.\d+)?)% of Damage as Extra Damage of all Elements/i);
        if (extraAllM) {
          const totalExtra = Number(extraAllM[1]) * 3;
          const pct = (totalExtra / (100 + extraElePct)) * 100;
          dpsPct += pct;
          notes.push(
            `${extraAllM[1]}% all-Ele = +${totalExtra}% total Extra Ele -> +${pct.toFixed(1)}% real DPS after ${extraElePct}% existing Extra Ele.`,
          );
          continue;
        }

        // Single-element Gain % as Extra Fire/Cold/Lightning
        const extraSingleM = stat.match(/Gain (\d+(?:\.\d+)?)% of Damage as Extra (?:Fire|Cold|Lightning) Damage/i);
        if (extraSingleM) {
          const val = Number(extraSingleM[1]);
          dpsPct += (val / (100 + extraElePct)) * 100;
          continue;
        }

        // Bow Attacks fire an additional Arrow (Countess Seske's Rune of Archery)
        if (/Bow Attacks fire an additional Arrow/i.test(stat)) {
          const val = ctx.isBow ? 16 : 0;
          dpsPct += val;
          notes.push(
            ctx.isBow
              ? "+1 Bow Arrow dramatically boosts coverage/shotgun potential (modeled ~16% effective DPS/clear value, single-target varies by skill)."
              : "Only applies to Bow Attacks.",
          );
          continue;
        }

        // Local flat elemental damage on weapons
        const flatWpnM = stat.match(/^Adds (\d+) to (\d+) (?:Fire|Cold|Lightning|Chaos) damage$/i);
        if (flatWpnM && entry.localMod && isWeapon) {
          const avg = (Number(flatWpnM[1]) + Number(flatWpnM[2])) / 2;
          const baseTotalAvg = Math.max(100, basePhysAvg * (1 + localPhysPct / 100) / physShare);
          dpsPct += (avg / baseTotalAvg) * 100 * 0.9;
          continue;
        }

        // Local Attack Speed / Crit Damage / Ele Pen on weapon
        const asM = stat.match(/^(\d+(?:\.\d+)?)% increased Attack Speed$/i);
        if (asM && isWeapon) {
          dpsPct += Number(asM[1]) * (entry.localMod ? 0.9 : 0.6);
          continue;
        }
        const critBonusM = stat.match(/\+?(\d+(?:\.\d+)?)% to Critical Damage Bonus/i);
        if (critBonusM) {
          dpsPct += Number(critBonusM[1]) * 0.3;
          continue;
        }
        const penM = stat.match(/Penetrate (\d+(?:\.\d+)?)% Elemental Resistances/i);
        if (penM) {
          dpsPct += Number(penM[1]) * 0.45;
          continue;
        }
        const spellPctM = stat.match(/^(\d+(?:\.\d+)?)% increased Spell Damage$/i);
        if (spellPctM) {
          dpsPct += ctx.isSpell ? Number(spellPctM[1]) * 0.25 : Number(spellPctM[1]) * 0.05;
          continue;
        }
        const eleAtkPctM = stat.match(/^(\d+(?:\.\d+)?)% increased Elemental Damage with Attacks$/i);
        if (eleAtkPctM && !ctx.isSpell) {
          dpsPct += Number(eleAtkPctM[1]) * 0.25;
          continue;
        }
        const plusSkillM = stat.match(/^\+(\d+) to Level of\s+(.+)/i);
        if (plusSkillM) {
          const lvl = Number(plusSkillM[1]);
          const scope = plusSkillM[2] ?? "";
          const specialtyMatch = scope.match(/\b(Totem|Warcry|Curse|Mark|Minion)\b/i);
          if (specialtyMatch) {
            const kind = specialtyMatch[1]!.toLowerCase();
            const usesKind = ctx.activeSkillNames.some((n) => n.toLowerCase().includes(kind));
            if (usesKind) {
              dpsPct += lvl * 4.5;
            } else {
              notes.push(`Only applies to ${specialtyMatch[1]} skills.`);
            }
          } else if (/\bSpell\b/i.test(scope) && !ctx.isSpell) {
            notes.push("Only applies to Spell skills.");
          } else if (/\bMelee\b/i.test(scope) && (ctx.isSpell || ctx.isBow)) {
            notes.push("Only applies to Melee skills.");
          } else {
            dpsPct += lvl * 4.5;
          }
          continue;
        }

        // Defensive / Armour rune stats
        const armIncM = stat.match(/^(\d+(?:\.\d+)?)% increased Armour, Evasion and Energy Shield$/i);
        if (armIncM) {
          ehpPct += Number(armIncM[1]) * 0.28;
          continue;
        }
        const lifeM = stat.match(/^\+(\d+) to maximum Life$/i);
        if (lifeM && !ctx.isCi) {
          ehpPct += (Number(lifeM[1]) / 2200) * 100;
          continue;
        }
        const esM = stat.match(/^\+(\d+) to maximum Energy Shield$/i);
        if (esM) {
          ehpPct += (Number(esM[1]) / (ctx.isCi ? 4500 : 2500)) * 100;
          continue;
        }
        const lifePctM = stat.match(/^(\d+(?:\.\d+)?)% increased maximum Life$/i);
        if (lifePctM && !ctx.isCi) {
          ehpPct += Number(lifePctM[1]) * 0.7;
          continue;
        }
        const resAllM = stat.match(/^\+(\d+)% to all Elemental Resistances$/i);
        if (resAllM) {
          ehpPct += Number(resAllM[1]) * 0.5;
          continue;
        }
        const resSingleM = stat.match(/^\+(\d+)% to (?:Fire|Cold|Lightning|Chaos) Resistance$/i);
        if (resSingleM) {
          ehpPct += Number(resSingleM[1]) * 0.25;
          continue;
        }
        const maxResM = stat.match(/^\+(\d+)% to Maximum (?:Fire|Cold|Lightning|Chaos) Resistance$/i);
        if (maxResM) {
          ehpPct += Number(maxResM[1]) * 2.5;
          continue;
        }
        const msM = stat.match(/^(\d+(?:\.\d+)?)% increased Movement Speed$/i);
        if (msM) {
          ehpPct += Number(msM[1]) * 0.6;
          dpsPct += Number(msM[1]) * 0.2;
          continue;
        }
        const spiritM = stat.match(/^\+(\d+) to Spirit$/i);
        if (spiritM) {
          dpsPct += 3.5;
          ehpPct += 2.0;
          notes.push(statsText);
        }
      }
    }

    const dpsRounded = Math.round(dpsPct * 10) / 10;
    const ehpRounded = Math.round(ehpPct * 10) / 10;
    const combinedScore = Math.round((dpsRounded + ehpRounded * 0.7) * 10) / 10;
    const priceExRaw = priceMap.get(lowerName);
    const priceEx = priceExRaw !== undefined ? Math.round(priceExRaw * 100) / 100 : null;
    const priceDiv = priceEx !== null ? Math.round((priceEx / exPerDiv) * 1000) / 1000 : null;
    const dpsPerDiv =
      priceDiv !== null && priceDiv > 0
        ? Math.round((dpsRounded / priceDiv) * 10) / 10
        : null;

    candidates.push({
      name: runeName,
      type: entry.type,
      slot_matched: slotMatched,
      stats: entry.stats,
      local_mod: entry.localMod,
      limit,
      limit_id: entry.limitId ?? null,
      is_socket_bound: isSocketBound,
      blocked_by_limit: blockedByLimit,
      level_req: entry.levelReq ?? 0,
      estimated_dps_delta_pct: dpsRounded,
      estimated_ehp_delta_pct: ehpRounded,
      combined_score: combinedScore,
      estimationMethod,
      ...(spiritDelta !== undefined ? { spirit_delta: spiritDelta } : {}),
      ...(resistsDelta !== undefined ? { resists_delta: resistsDelta } : {}),
      price_ex: priceEx,
      price_div: priceDiv,
      dps_pct_per_div: dpsPerDiv,
      notes,
    });
  }

  candidates.sort((a, b) => {
    const aHasScore = a.combined_score > 0 ? 1 : 0;
    const bHasScore = b.combined_score > 0 ? 1 : 0;
    if (aHasScore !== bHasScore) return bHasScore - aHasScore;
    if (a.blocked_by_limit !== b.blocked_by_limit) return a.blocked_by_limit ? 1 : -1;
    return b.combined_score - a.combined_score || a.name.localeCompare(b.name);
  });

  const limitOut = Math.max(1, Math.min(80, params.limit ?? 15));
  const overallMethod: "pob_engine" | "heuristic" = candidates.some((c) => c.estimationMethod === "pob_engine")
    ? "pob_engine"
    : "heuristic";
  return {
    slot_category: label,
    subslot: params.subslot ?? null,
    league,
    estimationMethod: overallMethod,
    price_source: priceSource,
    ex_per_div: exPerDiv,
    model_assumptions: {
      existing_local_phys_pct: localPhysPct,
      existing_extra_ele_pct: extraElePct,
      weapon_phys_share: Math.round(physShare * 1000) / 1000,
      already_socketed_count: alreadySocketed.length,
    },
    candidates: candidates.slice(0, limitOut),
    warnings,
  };
}
