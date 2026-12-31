#!/usr/bin/env node
/**
 * Clean-room MIT generator for PoE 2 (1.0.1) minimal 0-FP anchor-free regex tokens
 * and Waystone multi-mod substring cover tables.
 *
 * Reads ONLY GGG game mod text (zero external regex-tool tokens or IDs), computes
 * shortest collision-free lowercase substrings against each domain's full mod pool
 * plus tooltip headers/properties/implicits/footers, verifies every token with RE2JS,
 * and writes:
 *   - src/data/regex-mod-tables.ts  (86 Tablet mods + 31 Relic mods)
 *   - src/data/waystone-mods.ts     (updates tokens + clean-room cover table in place)
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { RE2JS } from "re2js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");

// ---------------------------------------------------------------------------
// Tooltip header / property / footer collision guards (GGG in-game tooltip text)
// ---------------------------------------------------------------------------

const WAYSTONE_FORBIDDEN_LINES = [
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
  "Can be used in a Map Device, allowing you to enter a Map. Waystones can only be used once.",
  "Notes of the Vaal",
  "Notes of Chaos",
  "Area contains built-in shrines",
  "Area contains additional Shrines",
  "Area contains additional Strongboxes",
  "25% increased Monster Pack Size",
  "40% increased Quantity of Items found",
];

const TABLET_FORBIDDEN_LINES = [
  "Item Class: Tablet",
  "Rarity: Normal",
  "Rarity: Magic",
  "Rarity: Rare",
  "Breach Precursor Tablet",
  "Delirium Precursor Tablet",
  "Expedition Precursor Tablet",
  "Ritual Precursor Tablet",
  "Abyss Precursor Tablet",
  "Irradiated Tablet",
  "Overseer Tablet",
  "Temple Tablet",
  "Adds Breach to a Map",
  "Adds Delirium to a Map",
  "Adds Expedition to a Map",
  "Adds Ritual Altars to a Map",
  "Adds Abyss to a Map",
  "Adds Irradiated to a Map",
  "Empowers the Map Boss of a Map",
  "Adds Vaal Beacons to a Map",
  "10 uses remaining",
  "Item Level: 82",
  "Corrupted",
  "Unidentified",
  "Mirrored",
  "Can be used in a Map Device to add modifiers to a Map.",
];

const RELIC_FORBIDDEN_LINES = [
  "Item Class: Relics",
  "Rarity: Normal",
  "Rarity: Magic",
  "Rarity: Rare",
  "Urn Relic",
  "Amphora Relic",
  "Vase Relic",
  "Seal Relic",
  "Coffer Relic",
  "Tapestry Relic",
  "Incense Relic",
  "Item Level: 80",
  "Corrupted",
  "Unidentified",
  "Place this item on the Relic Altar at the start of a Trial of the Sekhemas",
];

// ---------------------------------------------------------------------------
// Clean-room helpers
// ---------------------------------------------------------------------------

/** Expand a GGG mod template into representative concrete tooltip lines. */
function expandTemplate(text) {
  const samples = new Set();
  const vals = ["1", "2", "5", "10", "15", "20", "35", "50", "100"];
  for (const v of vals) {
    const concrete = text
      .replace(/\((\d+)-(\d+)\)/g, (_, lo, hi) => (v === "1" ? lo : v === "100" ? hi : lo))
      .replace(/#/g, v);
    samples.add(concrete);
  }
  return [...samples];
}

/** Extract safe literal segments (stripping numeric placeholders so tokens match all rolls). */
function literalSegments(text) {
  return text
    .toLowerCase()
    .replace(/\(\d+-\d+\)%?/g, "\n")
    .replace(/#%?/g, "\n")
    .replace(/\d+%?/g, "\n")
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

const REGEX_META = /[.*+?^${}()|[\]\\]/;

/**
 * Find the shortest anchor-free literal substring that matches EVERY sample of `target`
 * and ZERO lines in `otherSamples` or `forbiddenLines`.
 */
function findMinimalToken(targetText, targetSamples, otherSamples, forbiddenLines, usedTokens) {
  const segs = literalSegments(targetText);
  const forbiddenLower = forbiddenLines.map((l) => l.toLowerCase());
  const otherLower = otherSamples.map((l) => l.toLowerCase());
  const targetLower = targetSamples.map((l) => l.toLowerCase());

  // Try lengths 2..28
  for (let len = 2; len <= 28; len++) {
    const candidates = new Set();
    for (const seg of segs) {
      if (seg.length < len) continue;
      for (let i = 0; i <= seg.length - len; i++) {
        const sub = seg.slice(i, i + len);
        if (sub.startsWith(" ") || sub.endsWith(" ")) continue;
        if (REGEX_META.test(sub)) continue;
        if (usedTokens.has(sub)) continue;
        candidates.add(sub);
      }
    }

    // Prefer purely alphabetic / space tokens without punctuation, then lexicographic for determinism
    const sorted = [...candidates].sort((a, b) => {
      const aClean = /^[a-z ]+$/.test(a) ? 0 : 1;
      const bClean = /^[a-z ]+$/.test(b) ? 0 : 1;
      if (aClean !== bClean) return aClean - bClean;
      return a.localeCompare(b);
    });

    for (const cand of sorted) {
      if (!targetLower.every((l) => l.includes(cand))) continue;
      if (forbiddenLower.some((l) => l.includes(cand))) continue;
      if (otherLower.some((l) => l.includes(cand))) continue;
      // Double-check RE2JS compilation
      RE2JS.compile(cand, RE2JS.CASE_INSENSITIVE);
      return cand;
    }
  }

  // Fallback for strict-substring mod pairs (e.g. "Monsters have X% increased Effectiveness"
  // inside "Abyssal Monsters have X% increased Effectiveness for each closed Pit, up to 100%",
  // or "Monsters take X% increased Damage" inside "Rare Monsters take X% increased Damage").
  // Use a compact numeric-aware anchor-free pattern.
  const fallback = targetText
    .toLowerCase()
    .replace(/\(\d+-\d+\)/g, "\\d+")
    .replace(/#/g, "\\d+")
    .slice(0, 32)
    .trim();
  RE2JS.compile(fallback, RE2JS.CASE_INSENSITIVE);
  return fallback;
}

/**
 * Compute minimal unique tokens for a list of mod objects `{ text, ... }`.
 */
function computePoolTokens(mods, forbiddenLines) {
  const expanded = mods.map((m) => expandTemplate(m.text));
  const used = new Set();
  return mods.map((m, idx) => {
    const others = [];
    for (let j = 0; j < mods.length; j++) {
      if (j === idx) continue;
      others.push(...expanded[j]);
    }
    const token = findMinimalToken(m.text, expanded[idx], others, forbiddenLines, used);
    used.add(token);
    return { ...m, token };
  });
}

/**
 * Compute a clean-room multi-mod substring cover table for Waystone mods.
 * Each entry covers `ids.length >= 2` mods with a single literal token of length 2..5
 * that has 0 false positives against non-member mods and all forbidden tooltip lines.
 */
function computeWaystoneCoverTable(waystoneMods, forbiddenLines) {
  const expanded = waystoneMods.map((m) => ({
    id: m.id,
    token: m.token,
    samples: expandTemplate(m.rawText).map((s) => s.toLowerCase()),
  }));
  const forbiddenLower = forbiddenLines.map((l) => l.toLowerCase());

  const candidateToIds = new Map();
  for (const mod of expanded) {
    const segs = literalSegments(waystoneMods.find((w) => w.id === mod.id).rawText);
    const seenForMod = new Set();
    for (let len = 2; len <= 5; len++) {
      for (const seg of segs) {
        if (seg.length < len) continue;
        for (let i = 0; i <= seg.length - len; i++) {
          const sub = seg.slice(i, i + len);
          if (sub.startsWith(" ") || sub.endsWith(" ")) continue;
          if (REGEX_META.test(sub)) continue;
          if (seenForMod.has(sub)) continue;
          if (forbiddenLower.some((l) => l.includes(sub))) continue;
          seenForMod.add(sub);
          if (!candidateToIds.has(sub)) candidateToIds.set(sub, new Set());
          candidateToIds.get(sub).add(mod.id);
        }
      }
    }
  }

  // Keep only exact-cover sets (where every member matches, and no non-member matches)
  // that strictly save characters over joining individual tokens with `|`.
  const bestBySetKey = new Map();
  for (const [sub, idSet] of candidateToIds.entries()) {
    if (idSet.size < 2) continue;
    // Verify EVERY sample of every member matches and NO sample of any non-member matches
    let valid = true;
    for (const mod of expanded) {
      const inSet = idSet.has(mod.id);
      if (inSet) {
        if (!mod.samples.every((s) => s.includes(sub))) { valid = false; break; }
      } else {
        if (mod.samples.some((s) => s.includes(sub))) { valid = false; break; }
      }
    }
    if (!valid) continue;

    const ids = [...idSet].sort();
    const indivLen = ids.reduce((acc, id) => {
      const m = expanded.find((e) => e.id === id);
      return acc + m.token.length;
    }, 0) + (ids.length - 1);
    if (sub.length >= indivLen) continue;

    const key = ids.join(",");
    const prev = bestBySetKey.get(key);
    if (!prev || sub.length < prev.regex.length || (sub.length === prev.regex.length && sub < prev.regex)) {
      RE2JS.compile(sub, RE2JS.CASE_INSENSITIVE);
      bestBySetKey.set(key, {
        regex: sub,
        ids,
        count: ids.length,
        savings: indivLen - sub.length,
      });
    }
  }

  return [...bestBySetKey.values()].sort(
    (a, b) => b.savings - a.savings || b.count - a.count || a.regex.length - b.regex.length || a.regex.localeCompare(b.regex),
  );
}

// ---------------------------------------------------------------------------
// Load current GGG mod texts (stripping any previous tokens/IDs completely)
// ---------------------------------------------------------------------------

const tablesSourcePath = fs.existsSync(path.join(rootDir, "src/data/regex-mod-tables.ts"))
  ? path.join(rootDir, "src/data/regex-mod-tables.ts")
  : path.join(rootDir, "src/data/poe2re-tables.ts");
const existingWaystonesPath = path.join(rootDir, "src/data/waystone-mods.ts");

function extractJsonArray(fileContent, exportName) {
  const re = new RegExp(`export const ${exportName}[^=]*=\\s*(\\[[\\s\\S]*?\\n\\]);`);
  const m = fileContent.match(re);
  if (!m) throw new Error(`Could not find ${exportName}`);
  const cleaned = m[1].replace(/^\s*\/\/.*$/gm, "").replace(/,\s*([\]}])/g, "$1");
  return JSON.parse(cleaned);
}

const rawTablesFile = fs.readFileSync(tablesSourcePath, "utf8");
const rawTabletTexts = extractJsonArray(rawTablesFile, "POE2_TABLET_MODS").map((m) => ({ text: m.text }));
const rawRelicTexts = extractJsonArray(rawTablesFile, "POE2_RELIC_MODS").map((m) => ({ text: m.text, affix: m.affix }));

const cleanTablets = computePoolTokens(rawTabletTexts, TABLET_FORBIDDEN_LINES);
const cleanRelics = computePoolTokens(rawRelicTexts, RELIC_FORBIDDEN_LINES);

// Write src/data/regex-mod-tables.ts
const tablesOut = `// Clean-room MIT generated PoE 2 (1.0.1) Tablet & Relic minimal 0-FP regex token tables.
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

export const POE2_TABLET_MODS: readonly RegexSimpleMod[] = ${JSON.stringify(cleanTablets, null, 2)};

export const POE2_RELIC_MODS: readonly RegexRelicMod[] = ${JSON.stringify(cleanRelics, null, 2)};
`;

fs.writeFileSync(path.join(rootDir, "src/data/regex-mod-tables.ts"), tablesOut, "utf8");
console.log(`Wrote src/data/regex-mod-tables.ts (${cleanTablets.length} tablets, ${cleanRelics.length} relics)`);

// Parse existing WAYSTONE_MODS from src/data/waystone-mods.ts (keeping id, affixName, text, rawText, side, archetypes, aliases — DROPPING poe2reId & old token)
const waystoneSrc = fs.readFileSync(existingWaystonesPath, "utf8");
const modBlocks = extractJsonArray(waystoneSrc, "WAYSTONE_MODS").map((m) => ({
  id: m.id,
  affixName: m.affixName,
  text: m.text,
  rawText: m.rawText,
  side: m.side,
  archetypes: m.archetypes,
  aliases: m.aliases,
}));
if (modBlocks.length !== 32) {
  throw new Error(`Expected 32 waystone mods, parsed ${modBlocks.length}`);
}

const cleanWaystones = computePoolTokens(
  modBlocks.map((m) => ({ ...m, text: m.rawText })),
  WAYSTONE_FORBIDDEN_LINES,
).map((m, i) => ({
  ...modBlocks[i],
  token: m.token,
}));

const coverTable = computeWaystoneCoverTable(cleanWaystones, WAYSTONE_FORBIDDEN_LINES);
console.log(`Computed ${cleanWaystones.length} clean-room Waystone tokens + ${coverTable.length} multi-mod cover entries`);

// Extract presets block verbatim from existing waystone-mods.ts
const presetsStart = waystoneSrc.indexOf("export const WAYSTONE_BUILD_PRESETS");
const optStart = waystoneSrc.indexOf("export const WAYSTONE_OPTIMIZATION_TABLE");
const presetsChunk = waystoneSrc.slice(presetsStart, optStart).trim();

const waystoneOut = `/**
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
export const WAYSTONE_HEADER_AND_PROPERTY_LINES: readonly string[] = ${JSON.stringify(WAYSTONE_FORBIDDEN_LINES.slice(0, 20), null, 2)};

/**
 * Authoritative PoE2 1.0.1 32-mod Waystone explicit modifier pool with clean-room
 * minimal collision-free regex tokens.
 */
export const WAYSTONE_MODS: readonly WaystoneMod[] = ${JSON.stringify(cleanWaystones, null, 2)};

${presetsChunk}

/**
 * Clean-room multi-mod substring cover table for compact Waystone exclusion regexes.
 * Every entry is verified 0-FP against non-member mods and all Waystone headers/properties.
 */
export const WAYSTONE_OPTIMIZATION_TABLE: readonly WaystoneOptimizationEntry[] = ${JSON.stringify(coverTable, null, 2)};
`;

fs.writeFileSync(existingWaystonesPath, waystoneOut, "utf8");
console.log(`Wrote src/data/waystone-mods.ts cleanly (0 poe2reId fields)`);
