import { loadRunesPack10, type RuneSlotEntry10 } from "../data/gamedata.js";
import { parsePoe2Item } from "../crafting/parser.js";
import { pickPositiveStat, pickStat, type ParsedPobBuild } from "./parser.js";
import { isRemovedRune } from "./runes.js";

export type ConstraintStatKey =
  | "fireRes"
  | "coldRes"
  | "lightningRes"
  | "chaosRes"
  | "str"
  | "dex"
  | "int"
  | "spirit";

export type ResistElement = "fire" | "cold" | "lightning" | "chaos";

/**
 * Signed player-applicable resistance, attribute, and Spirit footprint of one item.
 * `fireRes`/`coldRes`/`lightningRes` already include `allEleRes`, and `str`/`dex`/`int`
 * already include `allAttr` so callers can read effective per-stat totals without double-counting.
 */
export interface SlotStatFootprint {
  fireRes: number;
  coldRes: number;
  lightningRes: number;
  chaosRes: number;
  allEleRes: number;
  str: number;
  dex: number;
  int: number;
  allAttr: number;
  spirit: number;
}

export interface BuildConstraintLedger {
  resistCap: number;
  isCi: boolean;
  ignoredResists: ResistElement[];
  /** Overcap relative to `resistCap` (negative = below cap). */
  resistHeadroom: {
    fire: number;
    cold: number;
    lightning: number;
    chaos: number;
  };
  /** Attribute surplus above highest equipped/gem requirement (negative = deficit). */
  attributeHeadroom: {
    str: number;
    dex: number;
    int: number;
  };
  /** Unreserved Spirit (`total - used`, negative = over-reserved). */
  spiritHeadroom: number;
  /** Non-corrupted, non-locked open or replaceable armour/general rune sockets. */
  swappableRuneSockets: number;
  /** Non-corrupted, non-locked open or replaceable weapon sockets (for weapon cores like Soul Core of Azcapa). */
  swappableWeaponSockets?: number;
  /** Optional per-stat tracking flags; omitted stats default to tracked (`true`). */
  trackedStats?: Partial<Record<ConstraintStatKey, boolean>>;
  /** Equipped item stat footprints keyed by lowercase slot name. */
  slotFootprints?: Record<string, SlotStatFootprint>;
}

export interface SwapConstraintViolation {
  stat: ConstraintStatKey;
  label: string;
  beforeHeadroom: number;
  lost: number;
  gained: number;
  afterHeadroom: number;
  deficit: number;
  severity: "hard";
  message: string;
}

export interface RuneCompensationEntry {
  rune: string;
  count: number;
  stat: ConstraintStatKey | "allEleRes";
  valuePerRune: number;
  slotType: "armour" | "weapon";
}

export interface RuneCompensationPlan {
  possible: boolean;
  socketsUsed: number;
  socketsAvailable: number;
  runesNeeded: RuneCompensationEntry[];
  remainingDeficits: Partial<Record<ConstraintStatKey, number>>;
  summary: string;
}

export type SwapConstraintVerdict = "SAFE" | "FIXABLE_WITH_RUNES" | "BREAKS_CONSTRAINTS";

export interface SwapConstraintEvaluation {
  slot: string;
  verdict: SwapConstraintVerdict;
  afterHeadroom: {
    fireRes: number;
    coldRes: number;
    lightningRes: number;
    chaosRes: number;
    str: number;
    dex: number;
    int: number;
    spirit: number;
  };
  violations: SwapConstraintViolation[];
  runeCompensation: RuneCompensationPlan;
  warning: string | null;
}

const UNCOUNTED_MOD_PREFIXES = [
  "bonded:",
  "minions ",
  "allies ",
  "companions ",
  "totems ",
  "raised zombies ",
  "enemies ",
] as const;

const STAT_META: ReadonlyArray<{
  key: ConstraintStatKey;
  label: string;
  isResist: boolean;
  resistEl?: ResistElement;
  unit: string;
  suffix: string;
}> = [
  { key: "fireRes", label: "Fire Res", isResist: true, resistEl: "fire", unit: "%", suffix: "below cap" },
  { key: "coldRes", label: "Cold Res", isResist: true, resistEl: "cold", unit: "%", suffix: "below cap" },
  { key: "lightningRes", label: "Lightning Res", isResist: true, resistEl: "lightning", unit: "%", suffix: "below cap" },
  { key: "chaosRes", label: "Chaos Res", isResist: true, resistEl: "chaos", unit: "%", suffix: "below cap" },
  { key: "str", label: "Strength", isResist: false, unit: "", suffix: "below requirement" },
  { key: "dex", label: "Dexterity", isResist: false, unit: "", suffix: "below requirement" },
  { key: "int", label: "Intelligence", isResist: false, unit: "", suffix: "below requirement" },
  { key: "spirit", label: "Spirit", isResist: false, unit: "", suffix: "below reserved" },
];

const WEAPON_SLOT_RE = /^(?:weapon\s*[12](?:\s*(?:swap|set\s*3))?|bow|crossbow|wand|staff|quarterstaff|sceptre|spear|dagger|claw|flail|one_hand_|two_hand_|trap|talisman)/i;
const JEWELLERY_NO_SOCKET_SLOT_RE = /^(?:ring|amulet|belt|jewel)/i;
const DORYANI_PROTOTYPE_RE = /doryani'?s\s+prototype|lightning resistance does not affect lightning damage taken/i;

const round1 = (n: number): number => Math.round(n * 10) / 10;

function cleanModLine(raw: string): string {
  return raw
    .replace(/\{(?:tags|range|crafted|fractured|desecrated|enchant|rune|scourge|crucible|mutated|custom|variant):?[^}]*\}/gi, "")
    .replace(/\(.*?\)/g, " ")
    .replace(/\[(?:[^\]|]*\|)?([^\]]*)\]/g, "$1")
    .trim();
}

/**
 * Extracts signed player-applicable resistances, attributes, and Spirit from item mod lines.
 * Skips non-player/conditional prefixes (`Bonded:`, `Minions `, `Allies `, `Companions `,
 * `Totems `, `Raised Zombies `, `Enemies `) while keeping `"You and Allies in your Presence..."`.
 */
export function extractSlotStatFootprint(modLines: readonly string[]): SlotStatFootprint {
  const fp: SlotStatFootprint = {
    fireRes: 0,
    coldRes: 0,
    lightningRes: 0,
    chaosRes: 0,
    allEleRes: 0,
    str: 0,
    dex: 0,
    int: 0,
    allAttr: 0,
    spirit: 0,
  };

  for (const raw of modLines) {
    const trimmed = cleanModLine(raw);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (UNCOUNTED_MOD_PREFIXES.some((prefix) => lower.startsWith(prefix))) continue;

    // Signed resistance matching: requires "+N" anywhere or "-N" at start of line,
    // so enemy debuffs like "Your Hits inflict -12% to Fire Resistance" are never counted.
    const resMatch = trimmed.match(/(\+\d+(?:\.\d+)?|^-\d+(?:\.\d+)?)%\s+to\s+(.+?)\s+Resistances?\b/i);
    if (resMatch) {
      const val = Number(resMatch[1]);
      if (Number.isFinite(val)) {
        const what = resMatch[2]!.toLowerCase();
        if (/\ball elemental\b/.test(what)) {
          fp.allEleRes += val;
          fp.fireRes += val;
          fp.coldRes += val;
          fp.lightningRes += val;
        } else {
          if (/\bfire\b/.test(what)) fp.fireRes += val;
          if (/\bcold\b/.test(what)) fp.coldRes += val;
          if (/\blightning\b/.test(what)) fp.lightningRes += val;
          if (/\bchaos\b/.test(what)) fp.chaosRes += val;
        }
      }
      continue;
    }

    const firstNum = Number(trimmed.match(/[+-]?\d+(?:\.\d+)?/)?.[0] ?? NaN);
    if (!Number.isFinite(firstNum)) continue;

    if (/to all Attributes\b/i.test(trimmed)) {
      fp.allAttr += firstNum;
      fp.str += firstNum;
      fp.dex += firstNum;
      fp.int += firstNum;
      continue;
    }

    if (/\bto\b/i.test(trimmed) && /\b(?:Strength|Dexterity|Intelligence)\b/i.test(trimmed) && !/requirements?\b/i.test(trimmed)) {
      if (/\bstrength\b/i.test(trimmed)) fp.str += firstNum;
      if (/\bdexterity\b/i.test(trimmed)) fp.dex += firstNum;
      if (/\bintelligence\b/i.test(trimmed)) fp.int += firstNum;
      continue;
    }

    if (
      /^[+-]?\d+(?:\.\d+)?\s+to\s+(?:maximum\s+)?Spirit\b/i.test(trimmed) &&
      !/increased|reduced|per\s+\d+|reservation|efficiency|cost|regeneration/i.test(trimmed)
    ) {
      fp.spirit += firstNum;
    }
  }

  return fp;
}

/** Extracts zero-padded empty footprint. */
export function zeroStatFootprint(): SlotStatFootprint {
  return {
    fireRes: 0,
    coldRes: 0,
    lightningRes: 0,
    chaosRes: 0,
    allEleRes: 0,
    str: 0,
    dex: 0,
    int: 0,
    allAttr: 0,
    spirit: 0,
  };
}

/** Converts a `SlotStatFootprint` to synthetic signed mod lines (useful for Trade2/structured swaps). */
export function footprintToModLines(fp: Partial<SlotStatFootprint>): string[] {
  const lines: string[] = [];
  const pushRes = (val: number | undefined, label: string) => {
    if (!val) return;
    lines.push(`${val > 0 ? "+" : ""}${val}% to ${label} Resistance`);
  };
  const pushFlat = (val: number | undefined, label: string) => {
    if (!val) return;
    lines.push(`${val > 0 ? "+" : ""}${val} to ${label}`);
  };
  pushRes(fp.fireRes, "Fire");
  pushRes(fp.coldRes, "Cold");
  pushRes(fp.lightningRes, "Lightning");
  pushRes(fp.chaosRes, "Chaos");
  pushFlat(fp.str, "Strength");
  pushFlat(fp.dex, "Dexterity");
  pushFlat(fp.int, "Intelligence");
  pushFlat(fp.spirit, "Spirit");
  return lines;
}

interface LiveCompensationRune {
  name: string;
  slotType: "armour" | "weapon";
  stat: ConstraintStatKey | "allEleRes";
  value: number;
}

let cachedLiveRunes: LiveCompensationRune[] | null = null;
let cachedSocketBoundNames: Set<string> | null = null;

function initLiveRuneCache(): { runes: LiveCompensationRune[]; socketBoundNames: Set<string> } {
  if (cachedLiveRunes && cachedSocketBoundNames) {
    return { runes: cachedLiveRunes, socketBoundNames: cachedSocketBoundNames };
  }

  const pack = loadRunesPack10();
  const socketBoundNames = new Set<string>();
  const lookup = (name: string, slot: "armour" | "weapon"): RuneSlotEntry10 | null => {
    if (isRemovedRune(name)) return null;
    const entry = pack.runes[name]?.[slot];
    if (!entry || entry.isSocketBound) return null;
    return entry;
  };

  for (const [name, slots] of Object.entries(pack.runes)) {
    if (Object.values(slots).some((entry) => entry.isSocketBound)) {
      socketBoundNames.add(name.toLowerCase());
    }
  }

  const specs: Array<{ name: string; slot: "armour" | "weapon"; stat: ConstraintStatKey | "allEleRes"; re: RegExp }> = [
    { name: "Desert Rune", slot: "armour", stat: "fireRes", re: /\+(\d+)% to Fire Resistance/i },
    { name: "Glacial Rune", slot: "armour", stat: "coldRes", re: /\+(\d+)% to Cold Resistance/i },
    { name: "Storm Rune", slot: "armour", stat: "lightningRes", re: /\+(\d+)% to Lightning Resistance/i },
    { name: "Soul Core of Citaqualotl", slot: "armour", stat: "allEleRes", re: /\+(\d+)% to all Elemental Resistances/i },
    { name: "Soul Core of Tacati", slot: "armour", stat: "chaosRes", re: /\+(\d+)% to Chaos Resistance/i },
    { name: "Robust Rune", slot: "armour", stat: "str", re: /\+(\d+) to Strength/i },
    { name: "Adept Rune", slot: "armour", stat: "dex", re: /\+(\d+) to Dexterity/i },
    { name: "Resolve Rune", slot: "armour", stat: "int", re: /\+(\d+) to Intelligence/i },
    { name: "Soul Core of Azcapa", slot: "weapon", stat: "spirit", re: /\+(\d+) to Spirit/i },
  ];

  const runes: LiveCompensationRune[] = [];
  for (const spec of specs) {
    const entry = lookup(spec.name, spec.slot);
    if (!entry) continue;
    const joined = entry.stats.join("; ");
    const m = joined.match(spec.re);
    const val = m ? Number(m[1]) : NaN;
    if (Number.isFinite(val) && val > 0) {
      runes.push({ name: spec.name, slotType: spec.slot, stat: spec.stat, value: val });
    }
  }

  cachedLiveRunes = runes;
  cachedSocketBoundNames = socketBoundNames;
  return { runes, socketBoundNames };
}

function getLiveCompensationRune(stat: ConstraintStatKey | "allEleRes"): LiveCompensationRune | undefined {
  return initLiveRuneCache().runes.find((r) => r.stat === stat);
}

function isSocketBoundRuneName(raw: string): boolean {
  const clean = raw
    .replace(/^Rune:\s*/i, "")
    .replace(/\s*\([^)]*\)\s*$/g, "")
    .trim()
    .toLowerCase();
  if (!clean) return false;
  return initLiveRuneCache().socketBoundNames.has(clean);
}

function normalizeResistElement(raw: string): ResistElement | null {
  const clean = raw.trim().toLowerCase().replace(/resist$/, "");
  if (clean === "fire" || clean === "cold" || clean === "lightning" || clean === "chaos") {
    return clean;
  }
  return null;
}

function resolveUncappedResist(
  stats: Record<string, number>,
  baseKey: string,
  overKey: string,
  totalKey: string,
): number {
  const hasBase = typeof stats[baseKey] === "number" && Number.isFinite(stats[baseKey]);
  const hasOver = typeof stats[overKey] === "number" && Number.isFinite(stats[overKey]);
  const hasTotal = typeof stats[totalKey] === "number" && Number.isFinite(stats[totalKey]);

  if (hasTotal && !hasOver) {
    return Math.round(stats[totalKey]!);
  }
  if (hasBase && hasOver) {
    return Math.round(stats[baseKey]! + Math.max(0, stats[overKey]!));
  }
  if (hasTotal) {
    return Math.round(stats[totalKey]!);
  }
  return hasBase ? Math.round(stats[baseKey]!) : 0;
}

function extractItemAttributeReqs(raw: string): { str: number; dex: number; int: number } {
  const req = { str: 0, dex: 0, int: 0 };
  if (!raw) return req;
  const strM = raw.match(/(?:^|\n)(?:Str|Strength):\s*(\d+)/i) ?? raw.match(/(\d+)\s+Str\b/i);
  const dexM = raw.match(/(?:^|\n)(?:Dex|Dexterity):\s*(\d+)/i) ?? raw.match(/(\d+)\s+Dex\b/i);
  const intM = raw.match(/(?:^|\n)(?:Int|Intelligence):\s*(\d+)/i) ?? raw.match(/(\d+)\s+Int\b/i);
  if (strM) req.str = Math.max(req.str, Number(strM[1]));
  if (dexM) req.dex = Math.max(req.dex, Number(dexM[1]));
  if (intM) req.int = Math.max(req.int, Number(intM[1]));
  return req;
}

function hasDoryanisPrototype(build: ParsedPobBuild): boolean {
  for (const item of build.items ?? []) {
    if (item.isSwap) continue;
    if (DORYANI_PROTOTYPE_RE.test(item.name)) return true;
    if (item.explicits?.some((m) => DORYANI_PROTOTYPE_RE.test(m))) return true;
    if (item.implicits?.some((m) => DORYANI_PROTOTYPE_RE.test(m))) return true;
  }
  return false;
}

/**
 * Builds a deterministic `BuildConstraintLedger` directly from a parsed PoB2 build
 * (works without LuaJIT engine).
 */
export function buildConstraintLedger(
  build: ParsedPobBuild,
  opts: { ignoredResists?: readonly string[]; resistCap?: number } = {},
): BuildConstraintLedger {
  const s = build.stats ?? {};
  const resistCap = opts.resistCap ?? 75;
  const life = pickPositiveStat(s, "Life");
  const es = pickPositiveStat(s, "EnergyShield", "Spec:EnergyShield");

  const fireUncapped = resolveUncappedResist(s, "FireResist", "FireResistOverCap", "FireResistTotal");
  const coldUncapped = resolveUncappedResist(s, "ColdResist", "ColdResistOverCap", "ColdResistTotal");
  const lightningUncapped = resolveUncappedResist(s, "LightningResist", "LightningResistOverCap", "LightningResistTotal");
  const chaosUncapped = resolveUncappedResist(s, "ChaosResist", "ChaosResistOverCap", "ChaosResistTotal");

  const isCi = (life === 1 && es >= 500) || chaosUncapped >= 100;
  const ignoredSet = new Set<ResistElement>();
  if (isCi) ignoredSet.add("chaos");
  if (hasDoryanisPrototype(build)) ignoredSet.add("lightning");
  for (const entry of opts.ignoredResists ?? []) {
    const el = normalizeResistElement(entry);
    if (el) ignoredSet.add(el);
  }

  let maxItemReqStr = 0;
  let maxItemReqDex = 0;
  let maxItemReqInt = 0;
  let swappableRuneSockets = 0;
  let swappableWeaponSockets = 0;
  const slotFootprints: Record<string, SlotStatFootprint> = {};
  const activeWeaponSet = build.activeWeaponSet ?? (build.useSecondWeaponSet ? 2 : 1);

  for (const item of build.items ?? []) {
    const isAltSet = Boolean(item.isSwap);
    if (activeWeaponSet === 1 && isAltSet) continue;

    const slotKey = item.slot.trim().toLowerCase();
    const fp = extractSlotStatFootprint([
      ...(item.implicits ?? []),
      ...(item.runes ?? []),
      ...(item.explicits ?? []),
    ]);
    slotFootprints[slotKey] = fp;

    const req = extractItemAttributeReqs(item.raw);
    if (req.str > maxItemReqStr) maxItemReqStr = req.str;
    if (req.dex > maxItemReqDex) maxItemReqDex = req.dex;
    if (req.int > maxItemReqInt) maxItemReqInt = req.int;

    const isCorrupted = Boolean(item.corrupted || item.twiceCorrupted);
    const totalSockets = Math.max(0, item.sockets ?? 0);
    if (isCorrupted || totalSockets === 0) continue;
    if (JEWELLERY_NO_SOCKET_SLOT_RE.test(slotKey) && totalSockets === 0) continue;

    const lockedCount = (item.runes ?? []).filter((r) => isSocketBoundRuneName(r)).length;
    const swappableOnItem = Math.max(0, totalSockets - lockedCount);
    if (WEAPON_SLOT_RE.test(slotKey)) {
      swappableWeaponSockets += swappableOnItem;
    } else {
      swappableRuneSockets += swappableOnItem;
    }
  }

  const strHave = pickStat(s, "Str");
  const dexHave = pickStat(s, "Dex");
  const intHave = pickStat(s, "Int");
  const reqStr = Math.max(pickStat(s, "ReqStr"), maxItemReqStr);
  const reqDex = Math.max(pickStat(s, "ReqDex"), maxItemReqDex);
  const reqInt = Math.max(pickStat(s, "ReqInt"), maxItemReqInt);

  const spiritTotal = pickPositiveStat(s, "Spirit", "MaximumSpirit");
  let spiritHeadroom = 0;
  let spiritTracked = false;
  if (typeof s.SpiritUnreserved === "number" && Number.isFinite(s.SpiritUnreserved)) {
    spiritHeadroom = Math.round(s.SpiritUnreserved);
    spiritTracked = true;
  } else if (typeof s.SpiritReserved === "number" && Number.isFinite(s.SpiritReserved)) {
    spiritHeadroom = Math.round(spiritTotal - s.SpiritReserved);
    spiritTracked = true;
  } else if ("Spirit" in s || "MaximumSpirit" in s) {
    spiritHeadroom = Math.round(spiritTotal);
    spiritTracked = true;
  }

  const trackedStats: Partial<Record<ConstraintStatKey, boolean>> = {
    fireRes: "FireResist" in s || "FireResistOverCap" in s || "FireResistTotal" in s,
    coldRes: "ColdResist" in s || "ColdResistOverCap" in s || "ColdResistTotal" in s,
    lightningRes: "LightningResist" in s || "LightningResistOverCap" in s || "LightningResistTotal" in s,
    chaosRes: "ChaosResist" in s || "ChaosResistOverCap" in s || "ChaosResistTotal" in s,
    str: "Str" in s || "ReqStr" in s || maxItemReqStr > 0,
    dex: "Dex" in s || "ReqDex" in s || maxItemReqDex > 0,
    int: "Int" in s || "ReqInt" in s || maxItemReqInt > 0,
    spirit: spiritTracked,
  };

  return {
    resistCap,
    isCi,
    ignoredResists: [...ignoredSet],
    resistHeadroom: {
      fire: fireUncapped - resistCap,
      cold: coldUncapped - resistCap,
      lightning: lightningUncapped - resistCap,
      chaos: chaosUncapped - resistCap,
    },
    attributeHeadroom: {
      str: Math.round(strHave - reqStr),
      dex: Math.round(dexHave - reqDex),
      int: Math.round(intHave - reqInt),
    },
    spiritHeadroom,
    swappableRuneSockets,
    ...(swappableWeaponSockets > 0 ? { swappableWeaponSockets } : {}),
    trackedStats,
    slotFootprints,
  };
}

function solveRuneCompensation(
  deficits: Record<ConstraintStatKey, number>,
  armourSocketsAvailable: number,
  weaponSocketsAvailable: number,
): RuneCompensationPlan {
  const rem: Record<ConstraintStatKey, number> = {
    fireRes: Math.max(0, Math.ceil(deficits.fireRes)),
    coldRes: Math.max(0, Math.ceil(deficits.coldRes)),
    lightningRes: Math.max(0, Math.ceil(deficits.lightningRes)),
    chaosRes: Math.max(0, Math.ceil(deficits.chaosRes)),
    str: Math.max(0, Math.ceil(deficits.str)),
    dex: Math.max(0, Math.ceil(deficits.dex)),
    int: Math.max(0, Math.ceil(deficits.int)),
    spirit: Math.max(0, Math.ceil(deficits.spirit)),
  };

  const totalSockets = Math.max(0, armourSocketsAvailable) + Math.max(0, weaponSocketsAvailable);
  const anyDeficit = Object.values(rem).some((v) => v > 0);
  if (!anyDeficit) {
    return {
      possible: true,
      socketsUsed: 0,
      socketsAvailable: totalSockets,
      runesNeeded: [],
      remainingDeficits: {},
      summary: "No rune compensation needed",
    };
  }

  let armourLeft = Math.max(0, armourSocketsAvailable);
  let weaponLeft = Math.max(0, weaponSocketsAvailable);
  const counts = new Map<string, RuneCompensationEntry>();

  const add = (rune: LiveCompensationRune) => {
    if (rune.slotType === "weapon") weaponLeft--;
    else armourLeft--;
    const cur = counts.get(rune.name);
    if (cur) {
      cur.count++;
    } else {
      counts.set(rune.name, {
        rune: rune.name,
        count: 1,
        stat: rune.stat,
        valuePerRune: rune.value,
        slotType: rune.slotType,
      });
    }
  };

  const fireRune = getLiveCompensationRune("fireRes");
  const coldRune = getLiveCompensationRune("coldRes");
  const lightRune = getLiveCompensationRune("lightningRes");
  const allEleRune = getLiveCompensationRune("allEleRes");
  const chaosRune = getLiveCompensationRune("chaosRes");
  const strRune = getLiveCompensationRune("str");
  const dexRune = getLiveCompensationRune("dex");
  const intRune = getLiveCompensationRune("int");
  const spiritRune = getLiveCompensationRune("spirit");

  // 1. Elemental + Chaos resistances (armour sockets)
  while (armourLeft > 0) {
    const allEleVal = allEleRune?.value ?? 6;
    const allEleGain =
      Math.min(rem.fireRes, allEleVal) +
      Math.min(rem.coldRes, allEleVal) +
      Math.min(rem.lightningRes, allEleVal);

    const singles = [
      { key: "fireRes" as const, rune: fireRune },
      { key: "coldRes" as const, rune: coldRune },
      { key: "lightningRes" as const, rune: lightRune },
    ]
      .filter((x): x is { key: "fireRes" | "coldRes" | "lightningRes"; rune: LiveCompensationRune } => Boolean(x.rune))
      .map((x) => ({ ...x, gain: Math.min(rem[x.key], x.rune.value) }))
      .sort((a, b) => b.gain - a.gain);

    const bestSingle = singles[0];
    if (allEleGain > 0 || (bestSingle && bestSingle.gain > 0)) {
      if (allEleRune && allEleGain > (bestSingle?.gain ?? 0)) {
        rem.fireRes = Math.max(0, rem.fireRes - allEleRune.value);
        rem.coldRes = Math.max(0, rem.coldRes - allEleRune.value);
        rem.lightningRes = Math.max(0, rem.lightningRes - allEleRune.value);
        add(allEleRune);
      } else if (bestSingle) {
        rem[bestSingle.key] = Math.max(0, rem[bestSingle.key] - bestSingle.rune.value);
        add(bestSingle.rune);
      }
      continue;
    }

    if (rem.chaosRes > 0 && chaosRune) {
      rem.chaosRes = Math.max(0, rem.chaosRes - chaosRune.value);
      add(chaosRune);
      continue;
    }
    break;
  }

  // 2. Attributes (can use either armour or weapon sockets; spend weapon sockets first if Spirit isn't needed)
  while (armourLeft > 0 || weaponLeft > 0) {
    const attrOptions = [
      { key: "str" as const, rune: strRune, need: rem.str },
      { key: "dex" as const, rune: dexRune, need: rem.dex },
      { key: "int" as const, rune: intRune, need: rem.int },
    ]
      .filter((x): x is { key: "str" | "dex" | "int"; rune: LiveCompensationRune; need: number } => Boolean(x.rune) && x.need > 0)
      .sort((a, b) => b.need - a.need);

    const top = attrOptions[0];
    if (!top) break;
    const useWeapon = weaponLeft > 0 && (rem.spirit === 0 || armourLeft === 0);
    rem[top.key] = Math.max(0, rem[top.key] - top.rune.value);
    add(useWeapon ? { ...top.rune, slotType: "weapon" } : top.rune);
  }

  // 3. Spirit (weapon socket only via Soul Core of Azcapa)
  while (rem.spirit > 0 && weaponLeft > 0 && spiritRune) {
    rem.spirit = Math.max(0, rem.spirit - spiritRune.value);
    add(spiritRune);
  }

  const remainingDeficits: Partial<Record<ConstraintStatKey, number>> = {};
  for (const [k, v] of Object.entries(rem) as Array<[ConstraintStatKey, number]>) {
    if (v > 0) remainingDeficits[k] = v;
  }

  const runesNeeded = [...counts.values()];
  const socketsUsed = runesNeeded.reduce((acc, r) => acc + r.count, 0);
  const possible = Object.keys(remainingDeficits).length === 0;

  let summary: string;
  if (possible) {
    summary = `fixable with ${runesNeeded.map((r) => `${r.count}x ${r.rune}`).join(" + ")}`;
  } else if (totalSockets === 0) {
    summary = "no swappable rune sockets available";
  } else {
    const remParts = Object.entries(remainingDeficits).map(([k, v]) => {
      const meta = STAT_META.find((m) => m.key === k);
      return `${meta?.label ?? k} -${v}${meta?.unit ?? ""}`;
    });
    summary = `not fixable with ${totalSockets} swappable socket(s) (still short ${remParts.join(", ")})`;
  }

  return {
    possible,
    socketsUsed,
    socketsAvailable: totalSockets,
    runesNeeded,
    remainingDeficits,
    summary,
  };
}

/**
 * Evaluates a single item swap (or cumulative multi-slot swap) against a `BuildConstraintLedger`.
 * Exact formula: `afterHeadroom = beforeHeadroom - lostFromOld + gainedFromNew`.
 */
export function evaluateSwapConstraints(
  ledger: BuildConstraintLedger,
  params: {
    slot: string;
    removedItemLines?: readonly string[];
    candidateItemLines: readonly string[];
  },
): SwapConstraintEvaluation {
  const slotKey = params.slot.trim().toLowerCase();
  const removedFp =
    params.removedItemLines !== undefined
      ? extractSlotStatFootprint(params.removedItemLines)
      : (ledger.slotFootprints?.[slotKey] ?? zeroStatFootprint());
  const gainedFp = extractSlotStatFootprint(params.candidateItemLines);

  const beforeMap: Record<ConstraintStatKey, number> = {
    fireRes: ledger.resistHeadroom.fire,
    coldRes: ledger.resistHeadroom.cold,
    lightningRes: ledger.resistHeadroom.lightning,
    chaosRes: ledger.resistHeadroom.chaos,
    str: ledger.attributeHeadroom.str,
    dex: ledger.attributeHeadroom.dex,
    int: ledger.attributeHeadroom.int,
    spirit: ledger.spiritHeadroom,
  };

  const afterHeadroom: SwapConstraintEvaluation["afterHeadroom"] = {
    fireRes: round1(beforeMap.fireRes - removedFp.fireRes + gainedFp.fireRes),
    coldRes: round1(beforeMap.coldRes - removedFp.coldRes + gainedFp.coldRes),
    lightningRes: round1(beforeMap.lightningRes - removedFp.lightningRes + gainedFp.lightningRes),
    chaosRes: round1(beforeMap.chaosRes - removedFp.chaosRes + gainedFp.chaosRes),
    str: round1(beforeMap.str - removedFp.str + gainedFp.str),
    dex: round1(beforeMap.dex - removedFp.dex + gainedFp.dex),
    int: round1(beforeMap.int - removedFp.int + gainedFp.int),
    spirit: round1(beforeMap.spirit - removedFp.spirit + gainedFp.spirit),
  };

  const ignoredSet = new Set<ResistElement>(ledger.ignoredResists);
  const violations: SwapConstraintViolation[] = [];
  const deficits: Record<ConstraintStatKey, number> = {
    fireRes: 0,
    coldRes: 0,
    lightningRes: 0,
    chaosRes: 0,
    str: 0,
    dex: 0,
    int: 0,
    spirit: 0,
  };

  for (const meta of STAT_META) {
    if (meta.isResist && meta.resistEl && ignoredSet.has(meta.resistEl)) continue;
    const isTracked = ledger.trackedStats?.[meta.key] ?? true;
    const lost = removedFp[meta.key];
    const gained = gainedFp[meta.key];
    const after = afterHeadroom[meta.key];
    if (!isTracked && lost === 0 && gained === 0) continue;
    if (after < 0) {
      const deficit = round1(-after);
      deficits[meta.key] = deficit;
      violations.push({
        stat: meta.key,
        label: meta.label,
        beforeHeadroom: beforeMap[meta.key],
        lost,
        gained,
        afterHeadroom: after,
        deficit,
        severity: "hard",
        message: `${meta.label} (-${deficit}${meta.unit} ${meta.suffix})`,
      });
    }
  }

  const runeCompensation = solveRuneCompensation(
    deficits,
    ledger.swappableRuneSockets,
    ledger.swappableWeaponSockets ?? 0,
  );

  let verdict: SwapConstraintVerdict;
  let warning: string | null;
  if (violations.length === 0) {
    verdict = "SAFE";
    warning = null;
  } else if (runeCompensation.possible) {
    verdict = "FIXABLE_WITH_RUNES";
    warning = `BREAKS ${violations.map((v) => v.message).join(", ")}; ${runeCompensation.summary}`;
  } else {
    verdict = "BREAKS_CONSTRAINTS";
    warning = `BREAKS ${violations.map((v) => v.message).join(", ")}`;
  }

  return {
    slot: params.slot,
    verdict,
    afterHeadroom,
    violations,
    runeCompensation,
    warning,
  };
}

/**
 * Helper to extract mod lines from raw Ctrl+C item text for `evaluateSwapConstraints`.
 */
export function extractItemModLinesFromText(rawItem: string): string[] {
  const p = parsePoe2Item(rawItem);
  return [
    ...p.implicits,
    ...(p.enchants ?? []),
    ...(p.runes ?? []),
    ...p.explicits,
    ...(p.craftedMods ?? []),
    ...(p.fracturedMods ?? []),
    ...p.desecrated,
  ];
}
