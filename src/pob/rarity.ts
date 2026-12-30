import { loadRunesPack10, type RuneSlotEntry10 } from "../data/gamedata.js";
import { decodeXmlEntities, type ParsedPobBuild, type PobItemSlot } from "./parser.js";
import { isBondedActiveForBuild, isBondedModLine } from "./runes.js";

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

const RARITY_MOD_RE =
  /(?:([+-]?\d+(?:\.\d+)?)\s*\(\s*[+-]?\d+(?:\.\d+)?\s*[-\u2013]\s*[+-]?\d+(?:\.\d+)?\s*\)|([+-]?)\(\s*([+-]?\d+(?:\.\d+)?)\s*[-\u2013]\s*([+-]?\d+(?:\.\d+)?)\s*\)|([+-]?\d+(?:\.\d+)?))%\s+(increased|reduced)\s+Rarity\s+of\s+Items\s+found/gi;
const RANGE_TAG_RE = /\{range:\s*([^}]+)\}/gi;
const VARIANT_TAG_RE = /\{variant:\s*([^}]+)\}/gi;
const SELECTED_VARIANT_RE = /^Selected Variant:\s*(\d+)\s*$/i;
const KALANDRA_RE = /kalandra'?s\s+touch/i;
const ITEM_META_LINE_RE =
  /^(Item Class:|Rarity:|Unique ID:|Item Level:|LevelReq:|Quality(?:\s*\([^)]+\))?:|Sockets:|Rune:|Implicits:|Variant:|Selected Variant:|Armour:|Evasion:|Energy Shield:|Ward:|Spirit:|Radius:|Limited to:|Charm Slots:|ArmourBasePercentile:|EvasionBasePercentile:|EnergyShieldBasePercentile:|Crafted:|Prefix:|Suffix:|League:|Catalyst:|CatalystQuality:|Physical Dmg:|Elemental Dmg:|Chaos Dmg:|Crit Chance:|Attacks per Second:|Weapon Range:|Block Chance:|Memory Strands:)/i;
const ITEM_STATUS_LINE_RE =
  /^(Corrupted|Twice Corrupted|Mirrored|Split|Unidentified|Shaper Item|Elder Item|Fractured Item|Synthesised Item)$/i;

function normalizeRuneName(name: string): string {
  return decodeXmlEntities(name)
    .replace(/[\u2018\u2019]/g, "'")
    .trim()
    .toLowerCase();
}

function isKalandrasTouch(name: string): boolean {
  const normalized = decodeXmlEntities(name).replace(/[\u2018\u2019]/g, "'");
  return KALANDRA_RE.test(normalized);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractRangeValues(line: string): number[] {
  const values: number[] = [];
  for (const m of line.matchAll(RANGE_TAG_RE)) {
    const rawList = m[1];
    if (!rawList) continue;
    for (const part of rawList.split(",")) {
      const r = Number(part.trim());
      if (Number.isFinite(r)) {
        values.push(Math.min(1, Math.max(0, r)));
      }
    }
  }
  return values;
}

function extractSelectedVariant(rawLines: string[]): number | null {
  for (const line of rawLines) {
    const m = line.match(SELECTED_VARIANT_RE);
    if (!m?.[1]) continue;
    const v = Number(m[1]);
    if (Number.isInteger(v) && v > 0) return v;
  }
  return null;
}

function matchesSelectedVariant(line: string, selectedVariant: number | null): boolean {
  if (selectedVariant === null) return true;
  let hasVariantTag = false;
  const variantIds = new Set<number>();
  for (const m of line.matchAll(VARIANT_TAG_RE)) {
    const rawList = m[1];
    if (!rawList) continue;
    hasVariantTag = true;
    for (const part of rawList.split(",")) {
      const id = Number(part.trim());
      if (Number.isInteger(id) && id > 0) variantIds.add(id);
    }
  }
  return !hasVariantTag || variantIds.has(selectedVariant);
}

function extractRarityPctFromLine(line: string, allowBonded = false): number {
  const cleaned = line.replace(/<ModRange\b[^>]*\/?>/gi, "");
  if (!allowBonded && isBondedModLine(cleaned)) return 0;

  const rangeValues = extractRangeValues(cleaned);
  let rangeIdx = 0;
  let total = 0;

  for (const m of cleaned.matchAll(RARITY_MOD_RE)) {
    const ctrlAltActualStr = m[1];
    const rangeSignStr = m[2];
    const rangeMinStr = m[3];
    const rangeMaxStr = m[4];
    const flatStr = m[5];
    const dir = (m[6] ?? "").toLowerCase();

    let val: number;
    if (ctrlAltActualStr !== undefined) {
      // Ctrl+Alt+C format: e.g. `19(12-20)%` -> use the actual rolled value directly.
      val = Number(ctrlAltActualStr);
    } else if (rangeMinStr !== undefined && rangeMaxStr !== undefined) {
      const min = Number(rangeMinStr);
      const max = Number(rangeMaxStr);
      if (!Number.isFinite(min) || !Number.isFinite(max)) continue;
      const sign = rangeSignStr === "-" ? -1 : 1;
      const hasDecimal = rangeMinStr.includes(".") || rangeMaxStr.includes(".");
      const r =
        rangeValues.length > 0
          ? (rangeValues[rangeIdx] ?? rangeValues[rangeValues.length - 1]!)
          : 0.5;
      rangeIdx++;
      const interpolated = rangeValues.length > 0 ? min + r * (max - min) : (min + max) / 2;
      val = sign * (hasDecimal ? round2(interpolated) : Math.round(interpolated));
    } else if (flatStr !== undefined) {
      val = Number(flatStr);
    } else {
      continue;
    }

    if (!Number.isFinite(val)) continue;
    total += dir === "reduced" ? -val : val;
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
  allowBonded: boolean,
): number {
  const slots = runeIndex.get(normalizeRuneName(runeName));
  if (!slots) return 0;
  for (const key of resolveRuneSlotKeys(item)) {
    const entry = slots[key];
    if (!entry) continue;
    let sum = 0;
    for (const s of entry.stats) {
      sum += extractRarityPctFromLine(s, allowBonded);
    }
    return sum;
  }
  return 0;
}

function extractRawRuneNames(raw: string): string[] {
  if (!raw) return [];
  const names: string[] = [];
  for (const line of decodeXmlEntities(raw).split(/\r?\n/)) {
    const m = line.trim().match(/^Rune:\s*(.+)$/i);
    if (m && m[1]) names.push(m[1].trim());
  }
  return names;
}

function computeSingleItemRarity(
  item: PobItemSlot,
  runeIndex: Map<string, Record<string, RuneSlotEntry10>> | null,
  allowBonded: boolean,
): number {
  let total = 0;
  const implicits = item.implicits ?? [];
  const explicits = item.explicits ?? [];

  // Read mod lines directly from `item.raw` when available so `{range:r}` and `{variant:...}` tags are preserved
  // without double-counting against `item.implicits` / `item.explicits`.
  const raw = item.raw ? decodeXmlEntities(item.raw.replace(/<ModRange\b[^>]*\/?>/gi, "")) : "";
  const rawLines = raw
    ? raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
    : [];
  const impLineIdx = rawLines.findIndex((l) => /^Implicits:\s*\d+/i.test(l));
  const selectedVariant = extractSelectedVariant(rawLines);
  const hasRawRarityOrRuneMod = rawLines.some(
    (l) =>
      !ITEM_META_LINE_RE.test(l) &&
      !ITEM_STATUS_LINE_RE.test(l) &&
      (/rarity\s+of\s+items\s+found/i.test(l) || /\{rune\}/i.test(l)),
  );
  const useRaw = rawLines.length > 0 && (impLineIdx >= 0 || hasRawRarityOrRuneMod);

  const alreadyCountedRuneValues: number[] = [];
  if (useRaw) {
    for (let i = 0; i < rawLines.length; i++) {
      const line = rawLines[i]!;
      if (ITEM_META_LINE_RE.test(line) || ITEM_STATUS_LINE_RE.test(line)) continue;
      if (impLineIdx >= 0 && i < impLineIdx && !/\{rune\}/i.test(line)) continue;
      if (!matchesSelectedVariant(line, selectedVariant)) continue;

      const pct = extractRarityPctFromLine(line, allowBonded);
      if (pct === 0) continue;
      total += pct;
      if (/\{rune\}/i.test(line)) {
        alreadyCountedRuneValues.push(pct);
      }
    }
  } else {
    for (const line of implicits) {
      const pct = extractRarityPctFromLine(line, allowBonded);
      total += pct;
      if (pct !== 0) alreadyCountedRuneValues.push(pct);
    }
    for (const line of explicits) {
      total += extractRarityPctFromLine(line, allowBonded);
    }
  }

  // Fall back to `runes-1.0.json` for socketed runes whose rarity mod wasn't materialized as a `{rune}` line.
  const runeNames = item.runes?.length ? item.runes : extractRawRuneNames(raw);
  if (runeNames.length > 0 && runeIndex) {
    for (const rName of runeNames) {
      const runePct = lookupRuneRarityPct(rName, item, runeIndex, allowBonded);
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
 * Preserves PoB2 `{range:r}(min-max)%` roll interpolation, Ctrl+Alt+C `19(12-20)%` actual rolls,
 * bare `(min-max)%` midpoints, `{variant:...}` filtering, and ascendancy-gated `Bonded:` lines.
 * When Ring 1 is Kalandra's Touch, Ring 1 mirrors Ring 2's total Rarity (and vice versa).
 */
export function computeBuildItemRarity(
  build: ParsedPobBuild,
  opts: { dataPath?: string } = {},
): BuildItemRarityResult {
  const activeItems = build.items.filter((i) => !i.isSwap);
  const allowBonded = isBondedActiveForBuild(build);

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
    slotRarity.set(item, computeSingleItemRarity(item, runeIndex, allowBonded));
  }

  const ring1 = activeItems.find((i) => /^ring\s+1$/i.test(i.slot));
  const ring2 = activeItems.find((i) => /^ring\s+2$/i.test(i.slot));
  const ring1IsKalandra = Boolean(ring1 && isKalandrasTouch(ring1.name));
  const ring2IsKalandra = Boolean(ring2 && isKalandrasTouch(ring2.name));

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
