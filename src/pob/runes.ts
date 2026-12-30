import { solve as solveMip, type Model } from "yalps";
import { loadRunesPack10, type RuneSlotEntry10 } from "../data/gamedata.js";
import { loadGameDb } from "../data/gamedb.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { fetchPoe2ScoutPrices, type FetcherOptions } from "../meta/fetchers.js";
import { DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import { list, pctChange, pobSetupCommand, resolveEngine, runOp } from "./engine.js";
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

const POE2_SOCKETABLE_LIMITS_LOWER = new Map<string, number>(
  Object.entries(POE2_SOCKETABLE_LIMITS).map(([k, v]) => [k.toLowerCase(), v]),
);

function normalizeSocketedRuneName(raw: string): string {
  return raw
    .replace(/^Rune:\s*/i, "")
    .replace(/\s*\([^)]*crafted mods?\)\s*$/i, "")
    .trim();
}

export function canSocketLimitedRune(name: string, alreadySocketedCount: number): boolean {
  const limit = POE2_SOCKETABLE_LIMITS_LOWER.get(normalizeSocketedRuneName(name).toLowerCase());
  if (limit === undefined) return true;
  return alreadySocketedCount < limit;
}

/** Passive tree node ID for Shaman's Wisdom of the Maji (enables Bonded modifiers on Runes and Idols). */
export const WISDOM_OF_THE_MAJI_NODE_ID = 42253;

/**
 * Seed list of permanently socket-bound PoE 2 1.0 runes/augments. Combined lazily with
 * `data/gamedb-1.0.json.gz` and `data/runes-1.0.json` to form the complete registry.
 */
const SOCKET_BOUND_RUNES_SEED: readonly string[] = [
  "Astrid's Creativity",
  "Serle's Triumph",
  "Aldur's Legacy",
  "Legacy of Lifesprig Rune",
  "Legacy of Eyes of the Runefather",
  "Legacy of Greymake",
  "Raven-Touched Shard",
];

const SOCKET_BOUND_CAN_ROLL_RE = /^Can roll .+ modifiers$/i;
const SOCKET_BOUND_LEGACY_RE = /^Legacy of /i;
const SOCKET_BOUND_ALDUR_RE = /\bof aldur\b|^aldur's legacy$/i;
const SOCKET_BOUND_SEED_LOWER = new Set(SOCKET_BOUND_RUNES_SEED.map((n) => n.toLowerCase()));
const SOCKET_BOUND_EXPLICIT_NAMES_RE =
  /^(?:Astrid's Creativity|Serle's Triumph|Aldur's Legacy|Cadigan's Epiphany|Raven-Touched Shard)$/i;
const RUNE_MOD_TAG_RE = /\{rune\}|\(rune\)\s*$/i;
const UNAMBIGUOUS_ATZIRI_STAT_RE = /\bfor each Corrupted Item Equipped$/i;

function normalizeSocketBoundKey(name: string): string {
  return normalizeSocketedRuneName(name)
    .toLowerCase()
    .replace(/['’]/g, "'")
    .replace(/[\s-]+/g, " ")
    .trim();
}

function normalizeRuneModTextKey(modLine: string): string {
  return modLine
    .replace(/<ModRange\b[^>]*\/?>/gi, "")
    .replace(/\{[^}]*\}/g, "")
    .replace(/\s*\((?:rune|enchant|implicit|augmented|crafted|fractured|desecrated)\)\s*$/gi, "")
    .replace(/['’]/g, "'")
    .replace(/\.+$/, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function isSocketBoundEntryByNameOrText(name: string, text?: string): boolean {
  if (!name) return false;
  if (SOCKET_BOUND_SEED_LOWER.has(name.toLowerCase())) return true;
  if (SOCKET_BOUND_EXPLICIT_NAMES_RE.test(name)) return true;
  if (SOCKET_BOUND_LEGACY_RE.test(name)) return true;
  if (SOCKET_BOUND_ALDUR_RE.test(name)) return true;
  if (text && SOCKET_BOUND_CAN_ROLL_RE.test(text.trim())) return true;
  return false;
}

interface SocketBoundRegistry {
  names: Set<string>;
  normalizedNames: Map<string, string>;
  apostropheFreeNames: Map<string, string>;
  unambiguousModToRune: Map<string, string>;
  runeTaggedModToRune: Map<string, string>;
}

let cachedSocketBoundRegistry: SocketBoundRegistry | null = null;
const customSocketBoundRegistries = new Map<string, SocketBoundRegistry>();

function setUniqueModMapping(
  map: Map<string, string>,
  collisions: Set<string>,
  modKey: string,
  runeName: string,
): void {
  if (!modKey || collisions.has(modKey)) return;
  const existing = map.get(modKey);
  if (existing && existing !== runeName) {
    map.delete(modKey);
    collisions.add(modKey);
    return;
  }
  map.set(modKey, runeName);
}

function isGloballyUnambiguousBoundMod(runeName: string, rawText: string): boolean {
  const clean = rawText.trim();
  if (!clean) return false;
  if (SOCKET_BOUND_CAN_ROLL_RE.test(clean)) return true;
  if (SOCKET_BOUND_EXPLICIT_NAMES_RE.test(runeName) || SOCKET_BOUND_ALDUR_RE.test(runeName)) {
    return true;
  }
  if (UNAMBIGUOUS_ATZIRI_STAT_RE.test(clean)) return true;
  return false;
}

function buildSocketBoundRegistry(dataPath?: string): SocketBoundRegistry {
  const names = new Set<string>(SOCKET_BOUND_RUNES_SEED);
  const unambiguousModToRune = new Map<string, string>();
  const unambiguousCollisions = new Set<string>();
  const runeTaggedModToRune = new Map<string, string>();
  const runeTaggedCollisions = new Set<string>();

  const registerMod = (runeName: string, text: string) => {
    const key = normalizeRuneModTextKey(text);
    if (!key) return;
    setUniqueModMapping(runeTaggedModToRune, runeTaggedCollisions, key, runeName);
    if (isGloballyUnambiguousBoundMod(runeName, text)) {
      setUniqueModMapping(unambiguousModToRune, unambiguousCollisions, key, runeName);
    }
  };

  try {
    const db = loadGameDb(dataPath);
    for (const entry of db.mods_extended) {
      if (entry.source !== "rune") continue;
      const name = entry.name?.trim();
      if (!name || !isSocketBoundEntryByNameOrText(name, entry.text)) continue;
      names.add(name);
      if (entry.text) registerMod(name, entry.text);
    }
  } catch {
    // Fall back to seed + runes pack when gamedb-1.0.json.gz is unavailable.
  }

  try {
    const pack = loadRunesPack10(dataPath);
    for (const [runeName, slotMap] of Object.entries(pack.runes)) {
      const entries = Object.values(slotMap);
      const isBound =
        entries.some((e) => e.isSocketBound) ||
        entries.some((e) => e.stats.some((s) => isSocketBoundEntryByNameOrText(runeName, s))) ||
        isSocketBoundEntryByNameOrText(runeName);
      if (!isBound) continue;
      names.add(runeName);
      for (const slotEntry of entries) {
        for (const statLine of slotEntry.stats) {
          registerMod(runeName, statLine);
        }
      }
    }
  } catch {
    // Fall back to seed + gamedb when runes-1.0.json is unavailable.
  }

  const normalizedNames = new Map<string, string>();
  const apostropheFreeNames = new Map<string, string>();
  for (const canonical of names) {
    const key = normalizeSocketBoundKey(canonical);
    if (!normalizedNames.has(key)) normalizedNames.set(key, canonical);
    const noApos = key.replace(/'/g, "");
    if (!apostropheFreeNames.has(noApos)) apostropheFreeNames.set(noApos, canonical);
  }

  return { names, normalizedNames, apostropheFreeNames, unambiguousModToRune, runeTaggedModToRune };
}

function getSocketBoundRegistry(dataPath?: string): SocketBoundRegistry {
  if (!dataPath) {
    if (!cachedSocketBoundRegistry) {
      cachedSocketBoundRegistry = buildSocketBoundRegistry();
    }
    return cachedSocketBoundRegistry;
  }
  const existing = customSocketBoundRegistries.get(dataPath);
  if (existing) return existing;
  const built = buildSocketBoundRegistry(dataPath);
  customSocketBoundRegistries.set(dataPath, built);
  return built;
}

/**
 * Single source of truth for permanently socket-bound PoE 2 1.0 runes/augments that
 * can NEVER be replaced or overwritten once inserted into an item socket.
 * Lazily populated from `data/gamedb-1.0.json.gz` and `data/runes-1.0.json` combined with
 * the core seed list.
 */
export const SOCKET_BOUND_RUNES: ReadonlySet<string> = new Proxy(new Set<string>(), {
  get(_target, prop) {
    const real = getSocketBoundRegistry().names;
    const value = Reflect.get(real, prop, real);
    return typeof value === "function" ? value.bind(real) : value;
  },
  has(_target, prop) {
    return Reflect.has(getSocketBoundRegistry().names, prop);
  },
});

/**
 * Returns the canonical socket-bound rune name if `name` matches the unified
 * `SOCKET_BOUND_RUNES` registry (tolerating missing apostrophes and space/hyphen variants),
 * otherwise `null`.
 */
export function matchSocketBoundRune(name: string, dataPath?: string): string | null {
  const clean = normalizeSocketedRuneName(name);
  if (!clean) return null;
  const registry = getSocketBoundRegistry(dataPath);
  const key = normalizeSocketBoundKey(clean);
  const direct = registry.normalizedNames.get(key);
  if (direct) return direct;
  // Also tolerate dropped apostrophe (e.g. "Astrids Creativity")
  return registry.apostropheFreeNames.get(key.replace(/'/g, "")) ?? null;
}

/**
 * Maps a pasted or PoB item modifier line (e.g. `"Can roll Chronomancy modifiers"`,
 * `"{enchant}{rune}Can roll Chronomancy modifiers"`, or `"Can have 1 additional Crafted Modifier (rune)"`)
 * back to its canonical permanently socket-bound rune name, or `null` if unmatched.
 * Unambiguous rune-only signatures match even without a `{rune}`/`(rune)` marker;
 * generic/legacy mod texts require a `{rune}`/`(rune)` marker to prevent false positives.
 */
export function matchSocketBoundRuneMod(modLine: string, dataPath?: string): string | null {
  if (!modLine) return null;
  const isRuneTagged = RUNE_MOD_TAG_RE.test(modLine);
  const key = normalizeRuneModTextKey(modLine);
  if (!key) return null;
  const registry = getSocketBoundRegistry(dataPath);
  const unambiguous = registry.unambiguousModToRune.get(key);
  if (unambiguous) return unambiguous;
  if (isRuneTagged) {
    return registry.runeTaggedModToRune.get(key) ?? null;
  }
  return null;
}

export interface SocketBoundDetectionResult {
  locked_runes: string[];
  locked_socket_count: number;
  replaceable_sockets: number;
}

/**
 * Detects permanently socket-bound runes on an item from both explicit `runes` names
 * (`Rune: Uhtred's Sidereus`) and modifier lines (`Can roll Chronomancy modifiers`) across
 * `runes`, `implicits`, `explicits`, `enchants`, and `raw`.
 */
export function detectSocketBoundRunesOnItem(
  item: {
    runes?: string[];
    implicits?: string[];
    explicits?: string[];
    enchants?: string[];
    raw?: string;
    sockets?: number;
  },
  dataPath?: string,
): SocketBoundDetectionResult {
  const lockedSet = new Set<string>();
  const addLocked = (canonical: string | null) => {
    if (canonical) lockedSet.add(canonical);
  };

  for (const r of item.runes ?? []) {
    addLocked(matchSocketBoundRune(r, dataPath));
  }

  let rawSockCount = 0;
  if (item.raw) {
    const sockMatch = item.raw.match(/^Sockets:\s*(.+)$/im);
    if (sockMatch?.[1]) {
      rawSockCount = sockMatch[1].trim().split(/[\s-]+/).filter(Boolean).length;
    }
    for (const rawLine of item.raw.split(/\r?\n/)) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (/^Rune:\s*/i.test(trimmed)) {
        addLocked(matchSocketBoundRune(trimmed, dataPath));
      } else {
        addLocked(matchSocketBoundRuneMod(trimmed, dataPath));
      }
    }
  }

  for (const line of [...(item.implicits ?? []), ...(item.explicits ?? []), ...(item.enchants ?? [])]) {
    addLocked(matchSocketBoundRuneMod(line, dataPath));
  }

  const explicitSockets =
    typeof item.sockets === "number" && Number.isFinite(item.sockets) ? Math.max(0, Math.floor(item.sockets)) : 0;
  const totalSockets = Math.max(explicitSockets, rawSockCount, item.runes?.length ?? 0);
  const locked_runes = [...lockedSet];
  const locked_socket_count = locked_runes.length;
  return {
    locked_runes,
    locked_socket_count,
    replaceable_sockets: Math.max(0, totalSockets - locked_socket_count),
  };
}

/** True when a modifier line is a `Bonded:` rune/idol bonus (ignoring PoB brace tags). */
export function isBondedModLine(line: string): boolean {
  const stripped = line
    .replace(/<ModRange\b[^>]*\/?>/gi, "")
    .replace(/\{[^}]*\}/g, "")
    .trim();
  return /^\s*Bonded\s*:/i.test(stripped);
}

const BONDED_GLOBAL_ENABLER_RE = /\bgain\s+the\s+benefits\s+of\s+bonded\s+modifiers\b/i;

/**
 * True ONLY when `Bonded:` rune/idol modifiers are globally active for the build:
 * - Shaman ascendancy, OR
 * - Wisdom of the Maji (node 42253) allocated on the passive tree, OR
 * - An explicit global `"Gain the benefits of Bonded modifiers"` enabler (excluding
 *   item-local Fox Idol lines mentioning `"Other Idols"`).
 * Returns `false` for all other ascendancies (e.g. Master at Arms, Deadeye, etc.).
 */
export function isBondedActiveForBuild(
  build: Pick<ParsedPobBuild, "ascendancy"> &
    Partial<Pick<ParsedPobBuild, "passiveNodeIds" | "items" | "customMods">>,
): boolean {
  if (/\bshaman\b/i.test(build.ascendancy ?? "")) return true;
  if (build.passiveNodeIds?.includes(WISDOM_OF_THE_MAJI_NODE_ID)) return true;
  if ((build.customMods ?? []).some((m) => BONDED_GLOBAL_ENABLER_RE.test(m) && !/\bother\s+idols\b/i.test(m))) {
    return true;
  }
  for (const item of build.items ?? []) {
    if (item.isSwap) continue;
    const mods = [...(item.implicits ?? []), ...(item.explicits ?? [])];
    if (mods.some((m) => BONDED_GLOBAL_ENABLER_RE.test(m) && !/\bother\s+idols\b/i.test(m))) {
      return true;
    }
  }
  return false;
}

/**
 * True when a rune/augment is permanently socket-bound in PoE2 1.0 and can NEVER be replaced
 * or overwritten once inserted into an item socket (even if 0 crafted modifiers remain).
 */
export function isSocketBoundRune(name: string, dataPath?: string): boolean {
  const clean = normalizeSocketedRuneName(name);
  if (!clean) return false;
  if (matchSocketBoundRune(clean, dataPath) !== null) return true;
  const lower = clean.toLowerCase();
  if (POE2_RUNES_AND_CORES.some((r) => r.socketBound && r.name.toLowerCase() === lower)) {
    return true;
  }
  return false;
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
    allEleRes: 6,
    notes: "Armour: +6% to all Elemental Resistances in 1.0.0 (Soul Core of Puhuarte grants +2% max Fire Res on Gloves, not all Elemental Resistances)",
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
    notes: "Socket-bound (limit 1): raises the Crafted Modifier cap from 1 to 2 (rune.stat_1963398329); permanently bound to its socket once inserted and can NEVER be overwritten or replaced with another rune, even if 0 crafted modifiers exist on the item (PoE2 1.0.0 PoE2DB).",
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

const GAP_SOLVER_RUNES = [
  { key: "cita", rune: "Soul Core of Citaqualotl (+6% all ele)", reason: "Closes more total elemental deficit in 1 socket", fire: 6, cold: 6, lightning: 6, chaos: 0, str: 0, dex: 0, int: 0 },
  { key: "desert", rune: "Desert Rune (+14% Fire Res)", reason: "Caps Fire Resistance", fire: 14, cold: 0, lightning: 0, chaos: 0, str: 0, dex: 0, int: 0 },
  { key: "glacial", rune: "Glacial Rune (+14% Cold Res)", reason: "Caps Cold Resistance", fire: 0, cold: 14, lightning: 0, chaos: 0, str: 0, dex: 0, int: 0 },
  { key: "storm", rune: "Storm Rune (+14% Lightning Res)", reason: "Caps Lightning Resistance", fire: 0, cold: 0, lightning: 14, chaos: 0, str: 0, dex: 0, int: 0 },
  { key: "tacati", rune: "Soul Core of Tacati (+13% Chaos Res)", reason: "Closes Chaos Resistance gap", fire: 0, cold: 0, lightning: 0, chaos: 13, str: 0, dex: 0, int: 0 },
  { key: "robust", rune: "Robust Rune (+15 Str)", reason: "Fixes Strength requirement", fire: 0, cold: 0, lightning: 0, chaos: 0, str: 15, dex: 0, int: 0 },
  { key: "adept", rune: "Adept Rune (+15 Dex)", reason: "Fixes Dexterity requirement", fire: 0, cold: 0, lightning: 0, chaos: 0, str: 0, dex: 15, int: 0 },
  { key: "resolve", rune: "Resolve Rune (+15 Int)", reason: "Fixes Intelligence requirement", fire: 0, cold: 0, lightning: 0, chaos: 0, str: 0, dex: 0, int: 15 },
] as const;

type GapRuneKey = (typeof GAP_SOLVER_RUNES)[number]["key"];
type GapDeficits = GapSolverResult["initial_deficits"];

const MIP_OPTIONS = { timeout: 25, maxIterations: 4096 } as const;
const ELE_GAP_VARS = {
  desert: { sockets: 1, fire: 14, citaCost: 0 },
  glacial: { sockets: 1, cold: 14, citaCost: 0 },
  storm: { sockets: 1, lightning: 14, citaCost: 0 },
  cita: { sockets: 1, fire: 6, cold: 6, lightning: 6, citaCost: 1 },
  rem_fire: { fire: 1, loss: 1 },
  rem_cold: { cold: 1, loss: 1 },
  rem_lightning: { lightning: 1, loss: 1 },
} as const;
const ELE_INT_VARS = new Set<string>(["desert", "glacial", "storm", "cita"]);

const FULL_GAP_VARS: Record<GapRuneKey, Record<string, number>> = {
  cita: { sockets: 1, citaCost: 1, fire: 6, cold: 6, lightning: 6 },
  desert: { sockets: 1, citaCost: 0, fire: 14 },
  glacial: { sockets: 1, citaCost: 0, cold: 14 },
  storm: { sockets: 1, citaCost: 0, lightning: 14 },
  tacati: { sockets: 1, citaCost: 0, chaos: 13 },
  robust: { sockets: 1, citaCost: 0, str: 15 },
  adept: { sockets: 1, citaCost: 0, dex: 15 },
  resolve: { sockets: 1, citaCost: 0, int: 15 },
};

function extractGapRuneCounts(vars: ReadonlyArray<[string, number]>): Map<GapRuneKey, number> {
  const counts = new Map<GapRuneKey, number>();
  for (const [key, rawVal] of vars) {
    if (!(key in FULL_GAP_VARS)) continue;
    const count = Math.round(rawVal);
    if (count > 0) counts.set(key as GapRuneKey, count);
  }
  return counts;
}

function solveGapDeficitsGreedy(initial: GapDeficits, socketsAvailable: number): Map<GapRuneKey, number> {
  const rem = { ...initial };
  const counts = new Map<GapRuneKey, number>();
  const add = (key: GapRuneKey) => counts.set(key, (counts.get(key) ?? 0) + 1);
  let used = 0;

  while (used < socketsAvailable) {
    const allEleGain = Math.min(rem.fire, 6) + Math.min(rem.cold, 6) + Math.min(rem.lightning, 6);
    const singleEleOptions = [
      { key: "fire" as const, runeKey: "desert" as const, gain: Math.min(rem.fire, 14) },
      { key: "cold" as const, runeKey: "glacial" as const, gain: Math.min(rem.cold, 14) },
      { key: "lightning" as const, runeKey: "storm" as const, gain: Math.min(rem.lightning, 14) },
    ].sort((a, b) => b.gain - a.gain);
    const bestSingle = singleEleOptions[0]!;

    if (allEleGain > 0 || bestSingle.gain > 0) {
      if (allEleGain > bestSingle.gain) {
        rem.fire = Math.max(0, rem.fire - 6);
        rem.cold = Math.max(0, rem.cold - 6);
        rem.lightning = Math.max(0, rem.lightning - 6);
        add("cita");
      } else {
        rem[bestSingle.key] = Math.max(0, rem[bestSingle.key] - 14);
        add(bestSingle.runeKey);
      }
      used++;
      continue;
    }
    if (rem.chaos > 0) { rem.chaos = Math.max(0, rem.chaos - 13); add("tacati"); used++; continue; }
    if (rem.str > 0) { rem.str = Math.max(0, rem.str - 15); add("robust"); used++; continue; }
    if (rem.dex > 0) { rem.dex = Math.max(0, rem.dex - 15); add("adept"); used++; continue; }
    if (rem.int > 0) { rem.int = Math.max(0, rem.int - 15); add("resolve"); used++; continue; }
    break;
  }
  return counts;
}

function solveGapDeficitsMip(initial: GapDeficits, socketsAvailable: number): Map<GapRuneKey, number> | null {
  // Phase 1: exact minimum sockets to cap all elemental, chaos, and attribute deficits.
  const capModel: Model<GapRuneKey, string> = {
    direction: "minimize",
    objective: "sockets",
    constraints: {
      ...(initial.fire > 0 ? { fire: { min: initial.fire } } : {}),
      ...(initial.cold > 0 ? { cold: { min: initial.cold } } : {}),
      ...(initial.lightning > 0 ? { lightning: { min: initial.lightning } } : {}),
      ...(initial.chaos > 0 ? { chaos: { min: initial.chaos } } : {}),
      ...(initial.str > 0 ? { str: { min: initial.str } } : {}),
      ...(initial.dex > 0 ? { dex: { min: initial.dex } } : {}),
      ...(initial.int > 0 ? { int: { min: initial.int } } : {}),
      sockets: { max: socketsAvailable },
    },
    variables: FULL_GAP_VARS,
    integers: true,
  };
  const capSol = solveMip(capModel, MIP_OPTIONS);
  if (capSol.status === "optimal") {
    const optSockets = Math.round(capSol.result);
    // Deterministic tie-break: at the exact minimum socket count, prefer single-ele runes over Citaqualotl.
    const tieSol = solveMip(
      {
        ...capModel,
        objective: "citaCost",
        constraints: { ...capModel.constraints, sockets: { equal: optSockets } },
      },
      MIP_OPTIONS,
    );
    return extractGapRuneCounts(tieSol.status === "optimal" ? tieSol.variables : capSol.variables);
  }
  if (capSol.status !== "infeasible") {
    return null;
  }

  // Phase 2 (insufficient sockets to cap everything): minimize remaining elemental deficit first,
  // then minimize sockets spent on elemental (leaving maximum budget for chaos/str/dex/int),
  // then minimize expensive Soul Core of Citaqualotl count.
  const counts = new Map<GapRuneKey, number>();
  let remainingSockets = socketsAvailable;
  if (remainingSockets > 0 && (initial.fire > 0 || initial.cold > 0 || initial.lightning > 0)) {
    const eleBaseConstraints = {
      fire: { min: initial.fire },
      cold: { min: initial.cold },
      lightning: { min: initial.lightning },
      sockets: { max: remainingSockets },
    };
    const eleLossSol = solveMip(
      {
        direction: "minimize",
        objective: "loss",
        constraints: eleBaseConstraints,
        variables: ELE_GAP_VARS,
        integers: ELE_INT_VARS,
      },
      MIP_OPTIONS,
    );
    if (eleLossSol.status !== "optimal") return null;

    const minLoss = Math.max(0, eleLossSol.result);
    const eleSockSol = solveMip(
      {
        direction: "minimize",
        objective: "sockets",
        constraints: { ...eleBaseConstraints, loss: { max: minLoss + 1e-6 } },
        variables: ELE_GAP_VARS,
        integers: ELE_INT_VARS,
      },
      MIP_OPTIONS,
    );
    let chosenVars = eleSockSol.status === "optimal" ? eleSockSol.variables : eleLossSol.variables;
    if (eleSockSol.status === "optimal") {
      const minEleSockets = Math.round(eleSockSol.result);
      const eleTieSol = solveMip(
        {
          direction: "minimize",
          objective: "citaCost",
          constraints: { ...eleBaseConstraints, loss: { max: minLoss + 1e-6 }, sockets: { equal: minEleSockets } },
          variables: ELE_GAP_VARS,
          integers: ELE_INT_VARS,
        },
        MIP_OPTIONS,
      );
      if (eleTieSol.status === "optimal") chosenVars = eleTieSol.variables;
    }

    for (const [k, v] of extractGapRuneCounts(chosenVars)) {
      counts.set(k, v);
      remainingSockets -= v;
    }
  }

  // Allocate leftover sockets to decoupled single-stat deficits in PoE2 priority order.
  const tail: ReadonlyArray<{ key: GapRuneKey; deficit: number; gain: number }> = [
    { key: "tacati", deficit: initial.chaos, gain: 13 },
    { key: "robust", deficit: initial.str, gain: 15 },
    { key: "adept", deficit: initial.dex, gain: 15 },
    { key: "resolve", deficit: initial.int, gain: 15 },
  ];
  for (const t of tail) {
    if (remainingSockets <= 0) break;
    if (t.deficit <= 0) continue;
    const take = Math.min(remainingSockets, Math.ceil(t.deficit / t.gain));
    if (take > 0) {
      counts.set(t.key, take);
      remainingSockets -= take;
    }
  }
  return counts;
}

/**
 * Exact integer MIP Rune & Soul Core socket solver (via `yalps`): caps Elemental/Chaos resistances
 * and attribute deficits using the minimum number of PoE2 armour sockets, breaking ties in favor of
 * single-element runes over Soul Core of Citaqualotl. When `availableSockets` cannot cap everything,
 * minimizes total remaining elemental deficit (then sockets used) before spending remaining sockets on
 * chaos and attribute deficits. Falls back to bounded greedy if the solver ever returns non-optimal.
 */
export function solveResistAndAttrGaps(input: GapSolverInput): GapSolverResult {
  const targetEle = input.targetEle ?? 75;
  const targetChaos = input.targetChaos ?? 75;
  const socketsAvailable = Math.max(0, Math.floor(input.availableSockets ?? 8));

  const initial_deficits: GapDeficits = {
    fire: Math.max(0, targetEle - input.fireRes),
    cold: Math.max(0, targetEle - input.coldRes),
    lightning: Math.max(0, targetEle - input.lightningRes),
    chaos: Math.max(0, targetChaos - input.chaosRes),
    str: Math.max(0, input.strDeficit ?? 0),
    dex: Math.max(0, input.dexDeficit ?? 0),
    int: Math.max(0, input.intDeficit ?? 0),
  };

  const hasDeficit = Object.values(initial_deficits).some((v) => v > 0);
  const counts =
    socketsAvailable === 0 || !hasDeficit
      ? new Map<GapRuneKey, number>()
      : (solveGapDeficitsMip(initial_deficits, socketsAvailable) ??
        solveGapDeficitsGreedy(initial_deficits, socketsAvailable));

  const rem: GapDeficits = { ...initial_deficits };
  const recommended_sockets: GapSolverResult["recommended_sockets"] = [];
  let used = 0;
  for (const def of GAP_SOLVER_RUNES) {
    const count = counts.get(def.key) ?? 0;
    if (count <= 0) continue;
    used += count;
    rem.fire = Math.max(0, rem.fire - def.fire * count);
    rem.cold = Math.max(0, rem.cold - def.cold * count);
    rem.lightning = Math.max(0, rem.lightning - def.lightning * count);
    rem.chaos = Math.max(0, rem.chaos - def.chaos * count);
    rem.str = Math.max(0, rem.str - def.str * count);
    rem.dex = Math.max(0, rem.dex - def.dex * count);
    rem.int = Math.max(0, rem.int - def.int * count);
    recommended_sockets.push({ rune: def.rune, count, reason: def.reason });
  }
  for (const k of Object.keys(rem) as Array<keyof GapDeficits>) {
    if (rem[k] < 1e-9) rem[k] = 0;
  }

  return {
    initial_deficits,
    recommended_sockets,
    sockets_used: used,
    sockets_available: socketsAvailable,
    remaining_deficits: rem,
    all_capped: Object.values(rem).every((v) => v === 0),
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
  estimated_dps_delta_pct: number | null;
  estimated_ehp_delta_pct: number | null;
  combined_score: number | null;
  estimationMethod: "pob_engine" | "pob_engine_required";
  spirit_delta?: number;
  resists_delta?: { fire: number; cold: number; lightning: number; chaos: number };
  price_ex: number | null;
  price_div: number | null;
  dps_pct_per_div: number | null;
  cheaper_tiers?: Record<string, number | null>;
  notes: string[];
}

export interface CompareRunesResult {
  slot_category: string;
  subslot: string | null;
  league: string;
  estimationMethod: "pob_engine" | "pob_engine_required";
  setup_hint?: string;
  bonded_active?: boolean;
  price_source: "poe2scout" | "override" | "none";
  ex_per_div: number;
  model_assumptions: {
    existing_local_phys_pct: number;
    existing_extra_ele_pct: number;
    weapon_phys_share: number;
    already_socketed_count: number;
  };
  /** Best multi-socket rune combination when it beats current by >= 0.5% and best single swap by >= 0.1%. */
  best_damage_set?: {
    runes: string[];
    dps_delta_pct: number;
    ehp_delta_pct: number;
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
  if (s === "sword" || s === "weapon.sword" || s === "weapon.twosword" || s === "weapon.onesword") {
    return { slotKeys: ["sword", "weapon"], label: "sword", isWeapon: true };
  }
  if (s === "axe" || s === "weapon.axe" || s === "weapon.twoaxe" || s === "weapon.oneaxe") {
    return { slotKeys: ["axe", "weapon"], label: "axe", isWeapon: true };
  }
  if (s === "mace" || s === "weapon.mace" || s === "weapon.twomace" || s === "weapon.onemace") {
    return { slotKeys: ["mace", "weapon"], label: "mace", isWeapon: true };
  }
  if (s === "dagger" || s === "weapon.dagger") return { slotKeys: ["dagger", "weapon"], label: "dagger", isWeapon: true };
  if (s === "claw" || s === "weapon.claw") return { slotKeys: ["claw", "weapon"], label: "claw", isWeapon: true };
  if (s === "flail" || s === "weapon.flail") return { slotKeys: ["flail", "weapon"], label: "flail", isWeapon: true };
  if (s.includes("helmet") || s === "helm") return { slotKeys: ["helmet", "armour"], label: "helmet", isWeapon: false };
  if (s.includes("body") || s === "chest") return { slotKeys: ["body armour", "armour"], label: "body armour", isWeapon: false };
  if (s.includes("glove")) return { slotKeys: ["gloves", "armour"], label: "gloves", isWeapon: false };
  if (s.includes("boot")) return { slotKeys: ["boots", "armour"], label: "boots", isWeapon: false };
  if (s.includes("focus")) return { slotKeys: ["focus", "caster", "armour"], label: "focus", isWeapon: false };
  if (s.includes("shield")) return { slotKeys: ["shield", "armour"], label: "shield", isWeapon: false };
  if (s.includes("buckler")) return { slotKeys: ["buckler", "armour"], label: "buckler", isWeapon: false };
  if (s.includes("armour")) return { slotKeys: ["armour"], label: "armour", isWeapon: false };
  if (s.includes("weapon 2") || s.includes("offhand")) return { slotKeys: ["armour", "quiver", "shield", "focus"], label: "armour", isWeapon: false };
  if (s === "weapon 1" || s === "weapon 1 swap" || s === "weapon 1 set 3") return { slotKeys: ["weapon"], label: s, isWeapon: true };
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
  const activeWeaponSet = build.activeWeaponSet ?? (build.useSecondWeaponSet ? 2 : 1);
  const altSuffix = activeWeaponSet === 3 ? " Set 3" : activeWeaponSet === 2 ? " Swap" : null;
  const wpn1 = build.items.find((i) => !i.isSwap && /^weapon 1$/i.test(i.slot));
  const wpn =
    wpn1 ??
    (altSuffix ? build.items.find((i) => !i.isSwap && i.slot.toLowerCase() === `weapon 1${altSuffix.toLowerCase()}`) : undefined) ??
    build.items.find((i) => !i.isSwap && /^weapon 1/i.test(i.slot));
  const bondedActive = build ? isBondedActiveForBuild(build) : true;
  const wpnMods = [...(wpn?.implicits ?? []), ...(wpn?.explicits ?? [])];
  let localPhysPct = 0;
  for (const m of wpnMods) {
    if (!bondedActive && isBondedModLine(m)) continue;
    const pm = m.match(/^(\d+(?:\.\d+)?)% increased Physical Damage$/i);
    if (pm) localPhysPct += Number(pm[1]);
  }
  const allMods = build.items
    .filter((i) => !i.isSwap)
    .flatMap((i) => [...(i.implicits ?? []), ...(i.explicits ?? []), ...(i.runes ?? [])]);
  let extraElePct = 0;
  for (const m of allMods) {
    if (!bondedActive && isBondedModLine(m)) continue;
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
  socket_count?: number;
  replaced_rune?: string;
  replaced_rune_bound?: boolean;
  has_bound_rune?: boolean;
  item_locked?: boolean;
  runes?: unknown;
  combos?: unknown;
  combos_skipped_reason?: string;
}

const CONDITIONAL_RUNE_MOD_RE =
  /\bif you\b|\brecently\b|\bon kill\b|\bwhen you\b|\bwhile\b|\bfull life\b|\blow life\b|\bconsum\w+\b|\bcharges?\b|\bagainst\b/i;

function isConditionalRuneStats(stats: readonly string[]): boolean {
  return stats.some((s) => CONDITIONAL_RUNE_MOD_RE.test(s));
}

function generateRuneCombos(
  pool: readonly string[],
  socketCount: number,
  maxCombos: number,
  isValid: (combo: string[]) => boolean,
): string[][] {
  const out: string[][] = [];
  const cur: string[] = [];
  const dfs = (start: number) => {
    if (out.length >= maxCombos) return;
    if (cur.length === socketCount) {
      if (isValid(cur)) out.push([...cur]);
      return;
    }
    for (let i = start; i < pool.length; i++) {
      cur.push(pool[i]!);
      dfs(i);
      cur.pop();
      if (out.length >= maxCombos) return;
    }
  };
  dfs(0);
  return out;
}

function countItemSockets(item: ParsedPobBuild["items"][number] | undefined): number {
  if (!item) return 0;
  const runesLen = item.runes?.length ?? 0;
  const sockMatch = item.raw.match(/^Sockets:\s*(.+)$/im);
  const sockLen = sockMatch ? sockMatch[1]!.trim().split(/[\s-]+/).filter(Boolean).length : 0;
  return Math.max(runesLen, sockLen);
}

function findEquippedItemForRuneSlot(build: ParsedPobBuild | null, pobSlot: string): ParsedPobBuild["items"][number] | undefined {
  if (!build) return undefined;
  const targetLower = pobSlot.toLowerCase();
  const exact = build.items.find((i) => !i.isSwap && i.slot.toLowerCase() === targetLower);
  if (exact) return exact;
  if (targetLower === "weapon 1") {
    const activeWeaponSet = build.activeWeaponSet ?? (build.useSecondWeaponSet ? 2 : 1);
    const altSuffix = activeWeaponSet === 3 ? " set 3" : activeWeaponSet === 2 ? " swap" : null;
    if (altSuffix) {
      const alt = build.items.find((i) => !i.isSwap && i.slot.toLowerCase() === `weapon 1${altSuffix}`);
      if (alt) return alt;
    }
  }
  return undefined;
}

const RUNE_TIER_PREFIX_RE = /^(?:Lesser|Greater|Perfect)\s+/i;

function runeTierRank(name: string): number {
  if (/^Perfect\s+/i.test(name)) return 4;
  if (/^Greater\s+/i.test(name)) return 3;
  if (/^Lesser\s+/i.test(name)) return 1;
  return 2;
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
  const bondedActive = build ? isBondedActiveForBuild(build) : undefined;
  const { slotKeys, label, isWeapon } = normalizeRuneSlotQuery(params.slot ?? params.subslot);
  const ctx = inferBuildContextForRunes(build, slotKeys);

  const localPhysPct = params.existing_local_phys_pct ?? ctx.localPhysPct;
  const extraElePct = params.existing_extra_ele_pct ?? ctx.extraElePct;
  const physShare = params.weapon_phys_share ?? ctx.physShare;
  const basePhysAvg = params.weapon_base_phys_avg ?? ctx.weaponBasePhysAvg;
  const alreadySocketed = params.already_socketed_runes ?? ctx.alreadySocketed;
  const alreadyCounts = new Map<string, number>();
  const alreadyLimitIdCounts = new Map<string, { count: number; names: string[] }>();
  const limitIdsByRuneLower = new Map<string, Set<string>>();
  for (const [rName, slotMap] of Object.entries(pack.runes)) {
    const ids = new Set<string>();
    for (const slotEntry of Object.values(slotMap)) {
      if (slotEntry.limitId) ids.add(slotEntry.limitId);
    }
    if (ids.size > 0) limitIdsByRuneLower.set(rName.toLowerCase(), ids);
  }
  for (const rawRune of alreadySocketed) {
    const clean = normalizeSocketedRuneName(rawRune);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    alreadyCounts.set(lower, (alreadyCounts.get(lower) ?? 0) + 1);
    const groupIds = limitIdsByRuneLower.get(lower);
    if (groupIds) {
      for (const lid of groupIds) {
        const rec = alreadyLimitIdCounts.get(lid) ?? { count: 0, names: [] };
        rec.count++;
        if (!rec.names.includes(clean)) rec.names.push(clean);
        alreadyLimitIdCounts.set(lid, rec);
      }
    }
  }

  const league = params.league?.trim() || DEFAULT_POE2_LEAGUE;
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
  const engineRuneErrors = new Map<string, { error: string; bound?: boolean; blocked?: boolean }>();
  let engineRef: EngineRuneStats | null = null;
  let engineBase: EngineRuneStats | null = null;
  let engineSocketCount = 0;
  let engineItemLocked = false;
  let engineHasBoundRune = false;
  const pobSlot = pobSlotNameForRuneQuery(params.slot ?? params.subslot, label);
  const setupHint = pobSetupCommand();
  const hasEngine = Boolean(xml && resolveEngine(params.env).mode !== "none");
  if (hasEngine && xml && matchedRunes.length > 0) {
    try {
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
      engineBase = raw.base;
      engineRef = raw.empty_base ?? raw.base;
      engineSocketCount = raw.socket_count ?? 0;
      engineItemLocked = Boolean(raw.item_locked);
      engineHasBoundRune = Boolean(raw.has_bound_rune || raw.replaced_rune_bound);
      if (raw.replaced_rune_bound) {
        warnings.push(
          `Socketed rune "${raw.replaced_rune ?? "current"}" in ${raw.slot ?? pobSlot} is socket-bound and cannot be replaced.`,
        );
      }
      if (raw.item_locked) {
        warnings.push(
          `Equipped item in ${raw.slot ?? pobSlot} is corrupted/sanctified/mirrored; only runes allowed in locked items can be socketed.`,
        );
      }
      for (const row of list<{ name?: string; stats?: EngineRuneStats; error?: string; bound?: boolean; blocked?: boolean }>(raw.runes)) {
        if (row.name && row.stats) engineRuneMap.set(row.name, row.stats);
        else if (row.name && row.error) engineRuneErrors.set(row.name, { error: row.error, bound: row.bound, blocked: row.blocked });
      }
    } catch (err) {
      warnings.push(`PoB2 engine required — rune simulation failed (${err instanceof Error ? err.message : String(err)}). Returning null DPS/EHP deltas. Setup: ${setupHint}`);
    }
  } else if (!xml) {
    warnings.push(`PoB2 engine required — provide code_or_xml with a configured PoB2 engine to calculate rune DPS/EHP deltas. Returning null deltas. Setup: ${setupHint}`);
  } else {
    warnings.push(`PoB2 engine required — no PoB2 engine configured, returning null DPS/EHP deltas. Setup: ${setupHint}`);
  }

  const candidates: RuneComparisonCandidate[] = [];

  for (const { runeName, slotMatched, entry } of matchedRunes) {
    const lowerName = runeName.toLowerCase();

    const limit = entry.limit ?? POE2_SOCKETABLE_LIMITS_LOWER.get(lowerName) ?? null;
    const isSocketBound = Boolean(entry.isSocketBound) || isSocketBoundRune(runeName, params.dataPath);
    const existingCount = alreadyCounts.get(lowerName) ?? 0;
    const groupRecord = entry.limitId ? alreadyLimitIdCounts.get(entry.limitId) : undefined;
    const effectiveCount = groupRecord ? Math.max(existingCount, groupRecord.count) : existingCount;
    const blockedByLimit = limit !== null && effectiveCount >= limit;
    const rawStats = entry.stats;
    const effectiveStats =
      bondedActive === false ? rawStats.filter((s) => !isBondedModLine(s)) : rawStats;
    const bondedOnly =
      bondedActive === false && rawStats.length > 0 && effectiveStats.length === 0;

    let dpsPct: number | null = null;
    let ehpPct: number | null = null;
    let combinedScore: number | null = null;
    let estimationMethod: "pob_engine" | "pob_engine_required" = "pob_engine_required";
    let spiritDelta: number | undefined;
    let resistsDelta: RuneComparisonCandidate["resists_delta"] | undefined;
    const notes: string[] = [];

    if (bondedOnly) {
      notes.push("Excluded Bonded: bonus (requires Shaman ascendancy / Wisdom of the Maji).");
    }

    if (blockedByLimit) {
      const otherGroupNames = groupRecord?.names.filter((n) => n.toLowerCase() !== lowerName) ?? [];
      if (otherGroupNames.length > 0 && entry.limitId) {
        notes.push(
          `Blocked by shared ${entry.limitId} limit (${effectiveCount}/${limit}; already socketed: ${otherGroupNames.join(", ")}).`,
        );
      } else {
        notes.push(`Blocked by limit (${existingCount}/${limit} already socketed on build).`);
      }
    }
    if (isSocketBound) {
      notes.push("Socket-bound: permanently binds to the item's socket when inserted.");
    }

    const pobStats = engineRef ? engineRuneMap.get(runeName) : undefined;
    const pobError = engineRuneErrors.get(runeName);
    if (pobStats && engineRef) {
      estimationMethod = "pob_engine";
      if (bondedOnly) {
        dpsPct = 0;
        ehpPct = 0;
        combinedScore = 0;
      } else {
        dpsPct = Math.round((engineRef.dps > 0 ? pctChange(pobStats.dps, engineRef.dps) : 0) * 10) / 10;
        ehpPct = Math.round((engineRef.ehp > 0 ? pctChange(pobStats.ehp, engineRef.ehp) : 0) * 10) / 10;
        combinedScore = Math.round((dpsPct + ehpPct * 0.7) * 10) / 10;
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
      }
    } else if (pobError) {
      notes.push(pobError.error);
    } else {
      notes.push("PoB2 engine required for DPS/EHP deltas.");
    }

    const priceExRaw = priceMap.get(lowerName);
    const priceEx = priceExRaw !== undefined ? Math.round(priceExRaw * 100) / 100 : null;
    const priceDiv = priceEx !== null ? Math.round((priceEx / exPerDiv) * 1000) / 1000 : null;
    const dpsPerDiv =
      dpsPct !== null && priceDiv !== null && priceDiv > 0
        ? Math.round((dpsPct / priceDiv) * 10) / 10
        : null;

    candidates.push({
      name: runeName,
      type: entry.type,
      slot_matched: slotMatched,
      stats: effectiveStats,
      local_mod: entry.localMod,
      limit,
      limit_id: entry.limitId ?? null,
      is_socket_bound: isSocketBound,
      blocked_by_limit: blockedByLimit,
      level_req: entry.levelReq ?? 0,
      estimated_dps_delta_pct: dpsPct,
      estimated_ehp_delta_pct: ehpPct,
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
    if (a.blocked_by_limit !== b.blocked_by_limit) return a.blocked_by_limit ? 1 : -1;
    const aHas = a.combined_score !== null ? 1 : 0;
    const bHas = b.combined_score !== null ? 1 : 0;
    if (aHas !== bHas) return bHas - aHas;
    if (a.combined_score !== null && b.combined_score !== null && a.combined_score !== b.combined_score) {
      return b.combined_score - a.combined_score;
    }
    const aPriced = a.price_ex !== null ? 1 : 0;
    const bPriced = b.price_ex !== null ? 1 : 0;
    if (aPriced !== bPriced) return bPriced - aPriced;
    const aBase = a.name.replace(RUNE_TIER_PREFIX_RE, "").toLowerCase();
    const bBase = b.name.replace(RUNE_TIER_PREFIX_RE, "").toLowerCase();
    if (aBase !== bBase) return aBase.localeCompare(bBase);
    return runeTierRank(b.name) - runeTierRank(a.name);
  });

  // Deduplicate/group rune tiers (Lesser/Greater/Perfect) so 3 tiers of the same rune don't crowd out distinct alternatives.
  const groupedCandidates: RuneComparisonCandidate[] = [];
  const tierGroups = new Map<string, RuneComparisonCandidate>();
  for (const cand of candidates) {
    const familyKey = `${cand.blocked_by_limit ? "blocked" : "ok"}:${cand.name.replace(RUNE_TIER_PREFIX_RE, "").toLowerCase()}`;
    const existing = tierGroups.get(familyKey);
    if (existing) {
      existing.cheaper_tiers = existing.cheaper_tiers ?? {};
      existing.cheaper_tiers[cand.name] = cand.estimated_dps_delta_pct;
    } else {
      const copy: RuneComparisonCandidate = { ...cand };
      tierGroups.set(familyKey, copy);
      groupedCandidates.push(copy);
    }
  }

  // Multi-socket rune combo optimization for >= 2-socket unlocked items with no socket-bound runes.
  let bestDamageSet: CompareRunesResult["best_damage_set"];
  const equippedItem = findEquippedItemForRuneSlot(build, pobSlot);
  const socketCount = Math.max(engineSocketCount, countItemSockets(equippedItem));
  const rawItemLocked =
    engineItemLocked ||
    Boolean(equippedItem && /\b(?:corrupted|sanctified|mirrored)\b/i.test(equippedItem.raw));
  const boundInfo = equippedItem ? detectSocketBoundRunesOnItem(equippedItem, params.dataPath) : null;
  const equippedBoundRunes = boundInfo?.locked_runes ?? [];
  const equippedHasBoundRune = engineHasBoundRune || equippedBoundRunes.length > 0;
  if (
    equippedBoundRunes.length > 0 &&
    !warnings.some((w) => /socket-bound/i.test(w))
  ) {
    warnings.push(
      `Socket-bound rune(s) permanently locked in ${pobSlot} (${equippedBoundRunes.join(", ")}): socket-bound runes can NEVER be replaced or overwritten once socketed (${boundInfo!.replaceable_sockets} replaceable socket(s) remaining).`,
    );
  }

  if (hasEngine && xml && engineBase && engineBase.dps > 0 && socketCount >= 2 && !rawItemLocked && !equippedHasBoundRune) {
    // Count limited runes on all OTHER equipped items (excluding the target slot being re-socketed).
    const otherCounts = new Map<string, number>();
    const otherLimitIdCounts = new Map<string, number>();
    const otherRunesSource = params.already_socketed_runes
      ? params.already_socketed_runes
      : (build?.items ?? [])
          .filter((i) => !i.isSwap && i !== equippedItem)
          .flatMap((i) => i.runes ?? []);
    for (const rawR of otherRunesSource) {
      const clean = normalizeSocketedRuneName(rawR);
      if (!clean) continue;
      const lower = clean.toLowerCase();
      otherCounts.set(lower, (otherCounts.get(lower) ?? 0) + 1);
      const ids = limitIdsByRuneLower.get(lower);
      if (ids) {
        for (const lid of ids) otherLimitIdCounts.set(lid, (otherLimitIdCounts.get(lid) ?? 0) + 1);
      }
    }

    const metaByName = new Map(matchedRunes.map((m) => [m.runeName, m.entry]));
    const poolSize = socketCount === 2 ? 8 : socketCount === 3 ? 6 : 5;
    const steadyDamagePool = groupedCandidates
      .filter((c) => {
        if (isRemovedRune(c.name) || c.is_socket_bound || c.blocked_by_limit) return false;
        if (c.estimationMethod !== "pob_engine" || (c.estimated_dps_delta_pct ?? 0) <= 0) return false;
        if (isConditionalRuneStats(c.stats)) return false;
        const limit = c.limit ?? POE2_SOCKETABLE_LIMITS_LOWER.get(c.name.toLowerCase()) ?? null;
        if (limit !== null) {
          const used = otherCounts.get(c.name.toLowerCase()) ?? 0;
          const lidUsed = c.limit_id ? (otherLimitIdCounts.get(c.limit_id) ?? 0) : 0;
          if (Math.max(used, lidUsed) >= limit) return false;
        }
        return true;
      })
      .slice(0, poolSize)
      .map((c) => c.name);

    const isValidCombo = (combo: string[]): boolean => {
      const localCounts = new Map<string, number>();
      const localLimitIds = new Map<string, number>();
      for (const rName of combo) {
        const lower = rName.toLowerCase();
        const entry = metaByName.get(rName);
        const limit = entry?.limit ?? POE2_SOCKETABLE_LIMITS_LOWER.get(lower) ?? null;
        const nextCount = (localCounts.get(lower) ?? 0) + 1;
        localCounts.set(lower, nextCount);
        if (limit !== null && (otherCounts.get(lower) ?? 0) + nextCount > limit) return false;
        if (entry?.limitId) {
          const nextLid = (localLimitIds.get(entry.limitId) ?? 0) + 1;
          localLimitIds.set(entry.limitId, nextLid);
          if (limit !== null && (otherLimitIdCounts.get(entry.limitId) ?? 0) + nextLid > limit) return false;
        }
      }
      return true;
    };

    const combos = steadyDamagePool.length > 0 ? generateRuneCombos(steadyDamagePool, socketCount, 64, isValidCombo) : [];
    if (combos.length > 0) {
      try {
        const comboRaw = await runOp<EngineRunesResult>(
          "runes",
          xml,
          { slot: pobSlot, combos },
          { env: params.env },
        );
        const comboRows = list<{ runes?: string[]; stats?: EngineRuneStats; error?: string }>(comboRaw.combos);
        let bestSingleVsCurrent = -Infinity;
        for (const st of engineRuneMap.values()) {
          const pct = pctChange(st.dps, engineBase.dps);
          if (pct > bestSingleVsCurrent) bestSingleVsCurrent = pct;
        }
        if (!Number.isFinite(bestSingleVsCurrent)) bestSingleVsCurrent = 0;

        let bestCombo: { runes: string[]; dpsPct: number; ehpPct: number } | undefined;
        for (const row of comboRows) {
          if (!row.stats || !Array.isArray(row.runes) || row.runes.length === 0) continue;
          const dpsPct = pctChange(row.stats.dps, engineBase.dps);
          const ehpPct = engineBase.ehp > 0 ? pctChange(row.stats.ehp, engineBase.ehp) : 0;
          if (!bestCombo || dpsPct > bestCombo.dpsPct) {
            bestCombo = { runes: row.runes, dpsPct, ehpPct };
          }
        }
        if (bestCombo && bestCombo.dpsPct >= 0.5 && bestCombo.dpsPct - bestSingleVsCurrent >= 0.1) {
          bestDamageSet = {
            runes: bestCombo.runes,
            dps_delta_pct: Math.round(bestCombo.dpsPct * 10) / 10,
            ehp_delta_pct: Math.round(bestCombo.ehpPct * 10) / 10,
          };
        }
      } catch (err) {
        warnings.push(`Multi-socket rune combo simulation skipped (${err instanceof Error ? err.message : String(err)}).`);
      }
    }
  }

  const limitOut = Math.max(1, Math.min(200, params.limit ?? 15));
  const overallMethod: "pob_engine" | "pob_engine_required" = groupedCandidates.some((c) => c.estimationMethod === "pob_engine")
    ? "pob_engine"
    : "pob_engine_required";
  return {
    slot_category: label,
    subslot: params.subslot ?? null,
    league,
    estimationMethod: overallMethod,
    ...(overallMethod === "pob_engine_required" ? { setup_hint: setupHint } : {}),
    ...(bondedActive !== undefined ? { bonded_active: bondedActive } : {}),
    price_source: priceSource,
    ex_per_div: exPerDiv,
    model_assumptions: {
      existing_local_phys_pct: localPhysPct,
      existing_extra_ele_pct: extraElePct,
      weapon_phys_share: Math.round(physShare * 1000) / 1000,
      already_socketed_count: alreadySocketed.length,
    },
    ...(bestDamageSet ? { best_damage_set: bestDamageSet } : {}),
    candidates: groupedCandidates.slice(0, limitOut),
    warnings,
  };
}
