import { loadRunesPack10, type RuneSlotEntry10 } from "../data/gamedata.js";
import type { ParsedPobBuild, PobItemSlot } from "./parser.js";

export interface BuildItemRaritySlot {
  slot: string;
  item_name: string;
  rarity_pct: number;
  mirrored?: boolean;
}

export interface BuildItemRarityResult {
  total_rarity_pct: number;
  by_slot: BuildItemRaritySlot[];
}

const INC_RARITY_RE = /([+-]?\d+(?:\.\d+)?)%\s+increased\s+Rarity\s+of\s+Items\s+found/gi;
const RED_RARITY_RE = /([+-]?\d+(?:\.\d+)?)%\s+reduced\s+Rarity\s+of\s+Items\s+found/gi;
const KALANDRA_RE = /kalandra'?s\s+touch/i;
const BONDED_LINE_RE = /^\s*(?:\{[^}]+\}\s*)*Bonded:/i;

function decodeXmlEntitiesSimple(text: string): string {
  return text
    .replace(/&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function normalizeRuneName(name: string): string {
  return decodeXmlEntitiesSimple(name)
    .replace(/[\u2018\u2019]/g, "'")
    .trim()
    .toLowerCase();
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractRarityPctFromLine(line: string): number {
  if (BONDED_LINE_RE.test(line)) return 0;
  let total = 0;
  for (const m of line.matchAll(INC_RARITY_RE)) {
    const val = Number(m[1]);
    if (Number.isFinite(val)) total += val;
  }
  for (const m of line.matchAll(RED_RARITY_RE)) {
    const val = Number(m[1]);
    if (Number.isFinite(val)) total -= val;
  }
  return total;
}

function resolveRuneSlotKeys(item: PobItemSlot): string[] {
  const slot = item.slot.trim().toLowerCase();
  const base = item.base.trim().toLowerCase();

  if (slot === "body armour") return ["body armour", "armour"];
  if (slot === "helmet") return ["helmet", "armour"];
  if (slot === "gloves") return ["gloves", "armour"];
  if (slot === "boots") return ["boots", "armour"];

  if (/^weapon\s+[12]/i.test(slot)) {
    const keys: string[] = [];
    const checks: Array<[RegExp, string[]]> = [
      [/sceptre/i, ["sceptre", "caster", "weapon"]],
      [/wand/i, ["wand", "caster", "weapon"]],
      [/\bstaff\b/i, ["staff", "caster", "weapon"]],
      [/quarterstaff/i, ["quarterstaff", "weapon"]],
      [/crossbow/i, ["crossbow", "weapon"]],
      [/\bbow\b/i, ["bow", "weapon"]],
      [/spear/i, ["spear", "weapon"]],
      [/dagger/i, ["dagger", "weapon"]],
      [/talisman/i, ["talisman", "weapon"]],
      [/focus/i, ["focus", "caster", "armour"]],
      [/buckler/i, ["buckler", "shield", "armour"]],
      [/crest shield/i, ["crest shield", "shield", "armour"]],
      [/targe/i, ["targe", "shield", "armour"]],
      [/tower shield/i, ["tower shield", "shield", "armour"]],
      [/shield/i, ["shield", "armour"]],
      [/mace/i, ["one hand mace", "two hand mace", "weapon"]],
      [/sword/i, ["one hand sword", "two hand sword", "sword", "weapon"]],
      [/trap/i, ["trap", "weapon"]],
    ];
    for (const [re, mapped] of checks) {
      if (re.test(base)) {
        keys.push(...mapped);
        break;
      }
    }
    if (keys.length === 0) keys.push("weapon", "caster", "armour");
    return keys;
  }

  return [slot];
}

function lookupRuneRarityPct(
  runeName: string,
  item: PobItemSlot,
  runeIndex: Map<string, Record<string, RuneSlotEntry10>>,
): number {
  const slots = runeIndex.get(normalizeRuneName(runeName));
  if (!slots) return 0;
  for (const key of resolveRuneSlotKeys(item)) {
    const entry = slots[key];
    if (!entry) continue;
    let sum = 0;
    for (const s of entry.stats) {
      sum += extractRarityPctFromLine(s);
    }
    return sum;
  }
  return 0;
}

function extractRawRuneNames(raw: string): string[] {
  if (!raw) return [];
  const names: string[] = [];
  for (const line of decodeXmlEntitiesSimple(raw).split(/\r?\n/)) {
    const m = line.trim().match(/^Rune:\s*(.+)$/i);
    if (m && m[1]) names.push(m[1].trim());
  }
  return names;
}

function computeSingleItemRarity(
  item: PobItemSlot,
  runeIndex: Map<string, Record<string, RuneSlotEntry10>> | null,
): number {
  let total = 0;
  const implicits = item.implicits ?? [];
  const explicits = item.explicits ?? [];

  for (const line of implicits) {
    total += extractRarityPctFromLine(line);
  }
  for (const line of explicits) {
    total += extractRarityPctFromLine(line);
  }

  // Track `{rune}` rarity lines already present in raw after `Implicits:` so socketed runes are never double-counted.
  const raw = item.raw ? decodeXmlEntitiesSimple(item.raw.replace(/<ModRange\b[^>]*\/?>/gi, "")) : "";
  const rawLines = raw ? raw.split(/\r?\n/).map((l) => l.trim()) : [];
  const impLineIdx = rawLines.findIndex((l) => /^Implicits:\s*\d+/i.test(l));

  const alreadyCountedRuneValues: number[] = [];
  if (rawLines.length > 0) {
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i]!;
      if (!/\{rune\}/i.test(line)) continue;
      const pct = extractRarityPctFromLine(line);
      if (pct === 0) continue;
      if (impLineIdx >= 0 && i > impLineIdx) {
        // Already parsed into item.implicits / item.explicits by parseRawPobItem.
        alreadyCountedRuneValues.push(pct);
      } else {
        // `{rune}` line outside parsed implicits/explicits block.
        total += pct;
        alreadyCountedRuneValues.push(pct);
      }
    }
  } else {
    // No raw text (e.g., synthetic test item): treat matching implicit lines as already accounted for.
    for (const line of implicits) {
      const pct = extractRarityPctFromLine(line);
      if (pct !== 0) alreadyCountedRuneValues.push(pct);
    }
  }

  // Fall back to `runes-1.0.json` for socketed runes whose rarity mod wasn't materialized as a `{rune}` line.
  const runeNames = item.runes?.length ? item.runes : extractRawRuneNames(raw);
  if (runeNames.length > 0 && runeIndex) {
    for (const rName of runeNames) {
      const runePct = lookupRuneRarityPct(rName, item, runeIndex);
      if (runePct === 0) continue;
      const matchIdx = alreadyCountedRuneValues.findIndex((v) => v === runePct);
      if (matchIdx >= 0) {
        alreadyCountedRuneValues.splice(matchIdx, 1);
      } else {
        total += runePct;
      }
    }
  }

  return round2(total);
}

/**
 * Sums `% increased Rarity of Items found` (minus any `% reduced`) across all non-swap equipped slots,
 * covering implicit, explicit, fractured, desecrated, and socketed rune/idol mods (e.g. Rabbit Idol 12%).
 * When Ring 1 is Kalandra's Touch, Ring 1 mirrors Ring 2's total Rarity (and vice versa).
 */
export function computeBuildItemRarity(
  build: ParsedPobBuild,
  opts: { dataPath?: string } = {},
): BuildItemRarityResult {
  const activeItems = build.items.filter((i) => !i.isSwap);

  const needsRunePack = activeItems.some(
    (i) => (i.runes && i.runes.length > 0) || (i.raw && /^Rune:/im.test(i.raw)),
  );
  let runeIndex: Map<string, Record<string, RuneSlotEntry10>> | null = null;
  if (needsRunePack) {
    const pack = loadRunesPack10(opts.dataPath);
    runeIndex = new Map();
    for (const [name, slots] of Object.entries(pack.runes)) {
      runeIndex.set(normalizeRuneName(name), slots);
    }
  }

  const slotRarity = new Map<PobItemSlot, number>();
  for (const item of activeItems) {
    slotRarity.set(item, computeSingleItemRarity(item, runeIndex));
  }

  const ring1 = activeItems.find((i) => /^ring\s+1$/i.test(i.slot));
  const ring2 = activeItems.find((i) => /^ring\s+2$/i.test(i.slot));
  const ring1IsKalandra = Boolean(ring1 && KALANDRA_RE.test(ring1.name));
  const ring2IsKalandra = Boolean(ring2 && KALANDRA_RE.test(ring2.name));

  const by_slot: BuildItemRaritySlot[] = [];
  for (const item of activeItems) {
    let rarity_pct = slotRarity.get(item) ?? 0;
    let mirrored = false;

    if (item === ring1 && ring1IsKalandra && ring2 && !ring2IsKalandra) {
      rarity_pct = slotRarity.get(ring2) ?? 0;
      mirrored = true;
    } else if (item === ring2 && ring2IsKalandra && ring1 && !ring1IsKalandra) {
      rarity_pct = slotRarity.get(ring1) ?? 0;
      mirrored = true;
    }

    if (rarity_pct !== 0 || mirrored) {
      by_slot.push({
        slot: item.slot,
        item_name: item.name,
        rarity_pct: round2(rarity_pct),
        ...(mirrored ? { mirrored: true } : {}),
      });
    }
  }

  const total_rarity_pct = round2(by_slot.reduce((sum, entry) => sum + entry.rarity_pct, 0));
  return { total_rarity_pct, by_slot };
}
