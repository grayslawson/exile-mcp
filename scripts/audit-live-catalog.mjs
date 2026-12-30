#!/usr/bin/env node
/**
 * Live-catalog & entity guardrail for exile-mcp.
 *
 * Ensures hardcoded crafting omens, orbs, fluxes, alloys, essences, runes/idols/soul cores,
 * support gems, spirit gems, filter checklist valuables, and poe2scout category slugs
 * stay synced with live PoE 2 1.0 data (poe2scout + data/entities-1.0.json.gz) or an
 * explicit, auditable VERIFIED_NON_EXCHANGE_1_0 allowlist.
 *
 * Usage:
 *   node scripts/audit-live-catalog.mjs               # offline check vs data/live-catalog-1.0.json
 *   node scripts/audit-live-catalog.mjs --live        # fetch fresh from api.poe2scout.com and check
 *   node scripts/audit-live-catalog.mjs --live --write # refresh data/live-catalog-1.0.json
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { gunzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const SNAPSHOT_PATH = join(ROOT, "data", "live-catalog-1.0.json");
const ENTITIES_PATH = join(ROOT, "data", "entities-1.0.json.gz");
const DEFAULT_LEAGUE = "Conquerors of Wraeclast";
const GGG_PATCH_1_0_URL = "https://www.pathofexile.com/forum/view-thread/4023062";

export const VALID_POE2SCOUT_CURRENCY_CATEGORIES = [
  "currency",
  "fragments",
  "runes",
  "essences",
  "ultimatum",
  "expedition",
  "ritual",
  "vaultkeys",
  "breach",
  "abyss",
  "uncutgems",
  "lineagesupportgems",
  "delirium",
  "idol",
  "incursion",
];

export const VALID_POE2SCOUT_UNIQUE_CATEGORIES = [
  "armour",
  "weapon",
  "accessory",
  "jewel",
  "flask",
  "sanctum",
];

export const ALL_VALID_POE2SCOUT_CATEGORIES = new Set([
  ...VALID_POE2SCOUT_CURRENCY_CATEGORIES,
  ...VALID_POE2SCOUT_UNIQUE_CATEGORIES,
]);

/**
 * Valid 1.0.0 items that are intentionally absent from poe2scout exchange categories
 * (e.g. account-bound/crafted Aldur's Legacy runes, very low-volume unlisted drops,
 * or non-exchange 1.0 league currencies/benches).
 * NEVER add removed/legacy items (Omen of Corruption, Omen of Recombination, Recombinator,
 * Orb of Alteration, Orb of Scouring, Orb of Regret, Chromatic Orb, Blessed Orb, Crafting Bench).
 */
export const VERIFIED_NON_EXCHANGE_1_0 = {
  // 13 Verisium Remnant Alloys (Kalguuran Remnants crafting — not listed on poe2scout exchange categories)
  "Adaptive Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Celestial Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (1.0.0 Martial Weapon crit chance mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Cyclonic Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Expansive Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Mystic Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Prismatic Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Protective Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Runic Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Sovereign Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Swift Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (1.0.0 belt flask charge mod removed; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "The Runebinder's Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "The Runefather's Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (rare_replace crafted mod; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },
  "Transcendent Alloy": { patch: "1.0.0", reason: "Verisium Remnant Alloy (caster staff suffix; not indexed by poe2scout)", sourceUrl: GGG_PATCH_1_0_URL },

  // Conquerors of Wraeclast 1.0.0 / 1.0.0c Forgemarks & Bloodvials (not in poe2scout's 21 exchange categories)
  "Sanguar Resin": { patch: "1.0.0c", reason: "Renamed from Crimson Copper; Upgrading Forgemark for Weapons/Quivers <= ilvl 35", sourceUrl: GGG_PATCH_1_0_URL },
  "Sanguar Thread": { patch: "1.0.0c", reason: "Renamed from Crimson Leather; Upgrading Forgemark for Armour/Belts <= ilvl 35", sourceUrl: GGG_PATCH_1_0_URL },
  "Sanguar Oil": { patch: "1.0.0c", reason: "Renamed from Crimson Silver; Upgrading Forgemark for Amulets/Rings <= ilvl 35", sourceUrl: GGG_PATCH_1_0_URL },
  "Crimson Iron Forgemark": { patch: "1.0.0", reason: "Conquerors Standard Forgemark for Weapons/Quivers (ilvl <= 64)", sourceUrl: GGG_PATCH_1_0_URL },
  "Scarlet Hide Forgemark": { patch: "1.0.0", reason: "Conquerors Standard Forgemark for Armour/Belts (ilvl <= 64)", sourceUrl: GGG_PATCH_1_0_URL },
  "Vermilion Gold Forgemark": { patch: "1.0.0", reason: "Conquerors Standard Forgemark for Amulets/Rings (ilvl <= 64)", sourceUrl: GGG_PATCH_1_0_URL },
  "Sanguine Iron Forgemark": { patch: "1.0.0", reason: "Conquerors Greater Forgemark for Weapons/Quivers (minModLevel 35)", sourceUrl: GGG_PATCH_1_0_URL },
  "Incurable Hide Forgemark": { patch: "1.0.0", reason: "Conquerors Greater Forgemark for Armour/Belts (minModLevel 35)", sourceUrl: GGG_PATCH_1_0_URL },
  "Auric Gold Forgemark": { patch: "1.0.0", reason: "Conquerors Greater Forgemark for Amulets/Rings (minModLevel 35)", sourceUrl: GGG_PATCH_1_0_URL },
  "Sovereign Iron Forgemark": { patch: "1.0.0", reason: "Conquerors Perfect Forgemark for Weapons/Quivers (minModLevel 50)", sourceUrl: GGG_PATCH_1_0_URL },
  "Undying Hide Forgemark": { patch: "1.0.0", reason: "Conquerors Perfect Forgemark for Armour/Belts (minModLevel 50)", sourceUrl: GGG_PATCH_1_0_URL },
  "Eternal Gold Forgemark": { patch: "1.0.0", reason: "Conquerors Perfect Forgemark for Amulets/Rings (minModLevel 50)", sourceUrl: GGG_PATCH_1_0_URL },
  "Raw Bloodstone": { patch: "1.0.0", reason: "Conquerors Jewel Forgemark (drop level 65)", sourceUrl: GGG_PATCH_1_0_URL },
  "Bloodvial of Komaki": { patch: "1.0.0", reason: "Conquerors suffix Bloodvial for Weapons/Quivers (minModLevel 65)", sourceUrl: GGG_PATCH_1_0_URL },
  "Bloodvial of Eldra": { patch: "1.0.0", reason: "Conquerors suffix Bloodvial for Armour (minModLevel 65)", sourceUrl: GGG_PATCH_1_0_URL },
  "Bloodvial of Rithva": { patch: "1.0.0", reason: "Conquerors suffix Bloodvial for Amulets/Rings (minModLevel 65)", sourceUrl: GGG_PATCH_1_0_URL },
  "Bloodvial of Sevira": { patch: "1.0.0", reason: "Conquerors suffix Bloodvial for Amulets/Belts (minModLevel 65)", sourceUrl: GGG_PATCH_1_0_URL },

  // Verified 1.0 crafting benches / altars (in-game stations, not tradeable items)
  "Reforging Bench": { patch: "1.0.0", reason: "In-game 3-to-1 / Conquerors reforging station", sourceUrl: GGG_PATCH_1_0_URL },
  "Varric's Reforging Bench": { patch: "1.0.0", reason: "Conquerors of Wraeclast Forgemark/Bloodvial reforging station", sourceUrl: GGG_PATCH_1_0_URL },
  "Forgemaster's Bench": { patch: "1.0.0", reason: "In-game 3-to-1 Reforging Bench", sourceUrl: GGG_PATCH_1_0_URL },
  "Well of Souls": { patch: "1.0.0", reason: "In-game Desecration reveal altar", sourceUrl: GGG_PATCH_1_0_URL },
  "Farrow's Verisium Anvil": { patch: "1.0.0", reason: "Kalguuran Runeforging station", sourceUrl: GGG_PATCH_1_0_URL },

  // Verified 1.0 unlisted socketables (low-volume or bound drops absent from poe2scout)
  "Rune of Liberation": { patch: "1.0.0", reason: "PoE 2 1.0 rune absent from poe2scout exchange snapshot", sourceUrl: GGG_PATCH_1_0_URL },
  "Soul Core of Vizoma": { patch: "1.0.0", reason: "PoE 2 1.0 Soul Core absent from poe2scout exchange snapshot", sourceUrl: GGG_PATCH_1_0_URL },
  "Legacy of Lifesprig Rune": { patch: "1.0.0", reason: "Bound/crafted Aldur's Legacy rune absent from poe2scout exchange snapshot", sourceUrl: GGG_PATCH_1_0_URL },
  "Legacy of Eyes of the Runefather": { patch: "1.0.0", reason: "Bound/crafted Aldur's Legacy rune absent from poe2scout exchange snapshot", sourceUrl: GGG_PATCH_1_0_URL },
};

const VERIFIED_NON_EXCHANGE_LOWER = new Set(
  Object.keys(VERIFIED_NON_EXCHANGE_1_0).map((k) => k.toLowerCase()),
);

const ALLOWED_UNLISTED_SOCKETABLES = new Set([
  "fox idol",
  "rune of liberation",
  "soul core of vizoma",
  "legacy of lifesprig rune",
  "legacy of eyes of the runefather",
]);

/**
 * Removed / legacy / PoE 1 items that must NEVER be recommended or added to VERIFIED_NON_EXCHANGE_1_0.
 */
export const REMOVED_OR_LEGACY_ITEMS = [
  "Omen of Corruption",
  "Omen of Recombination",
  "Expedition Recombinator",
  "Recombinator",
  "Omen of Sinistral Coronation",
  "Omen of Dextral Coronation",
  "Omen of Homogenising Coronation",
  "Omen of Homogenising Exaltation",
  "Omen of Sinistral Alchemy",
  "Omen of Dextral Alchemy",
  "Omen of Greater Annulment",
  "Omen of Chaotic Rarity",
  "Omen of Chaotic Quantity",
  "Omen of Chaotic Monsters",
  "Omen of Chaotic Effectiveness",
  "Orb of Alteration",
  "Orb of Scouring",
  "Orb of Regret",
  "Orb of Fusing",
  "Chromatic Orb",
  "Blessed Orb",
  "Crafting Bench",
  "Vision Rune",
  "Legacy of Kingsguard Rune",
];

const REMOVED_OR_LEGACY_LOWER = new Set(
  REMOVED_OR_LEGACY_ITEMS.map((item) => item.toLowerCase()),
);
const BANNED_LEGACY_STRINGS = [
  { pattern: /\bDistilled (?:Paranoia|Greed|Guilt|Ire|Envy|Despair|Disgust|Fear|Isolation|Suffering|Ferocity|Contempt|Melancholy|Emotions?)\b/g, hint: "Use PoE 2 1.0 'Liquid Emotions' naming instead of 'Distilled ...'" },
];

const NON_ITEM_ORB_PREFIXES = /^(?:Plain|Normal|Standard|Optional|Standalone|Generic|Complete|Finish|Apply|Use|Save|Any|Your|This|That|No|NO|A|An)\s+/;
const GENERIC_FLUX_PREFIXES = new Set([
  "default",
  "enable",
  "precompute",
  "endgame",
  "normal",
  "generic",
  "target",
  "sibling",
  "any",
  "your",
  "this",
  "that",
  "no",
  "unknown",
  "optional",
  "other",
]);
const GENERIC_ALLOY_PREFIXES = new Set([
  "verisium remnant",
  "remnant",
  "crafted",
  "unknown",
  "any",
  "other",
]);

function walkTs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkTs(full, out);
    else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) out.push(full);
  }
  return out;
}

function stripLineCommentsAndRegex(line, state) {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (state.inBlockComment) {
      const end = line.indexOf("*/", i);
      if (end === -1) return "";
      state.inBlockComment = false;
      i = end + 2;
      continue;
    }
    if (line[i] === "/" && line[i + 1] === "*") {
      const end = line.indexOf("*/", i + 2);
      if (end === -1) {
        state.inBlockComment = true;
        break;
      }
      out += " ";
      i = end + 2;
      continue;
    }
    if (line[i] === "/" && line[i + 1] === "/") {
      break;
    }
    out += line[i];
    i += 1;
  }
  // Strip JS/TS regex literals (`/.../flags`) preceded by operator/delimiter tokens
  return out.replace(/(?<=(?:^|[=(,[?:!&|;{}\s]))\/(?:\\.|\[(?:\\.|[^\]\r\n])*\]|[^/\r\n])+\/[gimsuy]*/g, " ");
}

function extractItemLiteralsFromLine(codeLine) {
  const items = [];
  const maskedChars = [...codeLine];
  const maskSpan = (start, len) => {
    for (let k = start; k < start + len; k += 1) maskedChars[k] = " ";
  };

  // 1. Expand slash-joined Sinistral/Dextral Omen shorthands e.g. "Omen of Sinistral/Dextral Crystallisation" or "Omen of Dextral / Sinistral Exaltation"
  const slashOmenRe = /\bOmen of (Sinistral|Dextral)\s*\/\s*(Sinistral|Dextral)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)*)/g;
  for (const m of codeLine.matchAll(slashOmenRe)) {
    items.push(`Omen of ${m[1]} ${m[3]}`);
    items.push(`Omen of ${m[2]} ${m[3]}`);
    maskSpan(m.index, m[0].length);
  }

  let cur = maskedChars.join("");

  // 2. Named "Omen of <Name>" literals
  const omenRe = /\bOmen of (?:the\s+)?[A-Z][A-Za-z']+(?:\s+[A-Z][A-Za-z']+)*/g;
  for (const m of cur.matchAll(omenRe)) {
    items.push(m[0].trim());
    maskSpan(m.index, m[0].length);
  }

  cur = maskedChars.join("");

  // 3. Named "(Greater|Perfect|Lesser) Orb of <Name>" (consume before generic "<Name> Orb")
  const orbOfRe = /\b(?:(?:Greater|Perfect|Lesser)\s+)?Orb of [A-Z][A-Za-z']+(?:\s+[A-Z][A-Za-z']+)?/g;
  for (const m of cur.matchAll(orbOfRe)) {
    items.push(m[0].trim());
    maskSpan(m.index, m[0].length);
  }

  cur = maskedChars.join("");

  // 4. Named "<Name> Orb" (1-2 capitalized words, optional Greater/Perfect/Lesser prefix)
  const namedOrbRe = /\b(?:(?:Greater|Perfect|Lesser)\s+)?(?:[A-Z][A-Za-z']+\s+){1,2}Orb\b/g;
  for (const m of cur.matchAll(namedOrbRe)) {
    const cleaned = m[0].replace(NON_ITEM_ORB_PREFIXES, "").trim();
    if (cleaned && cleaned !== "Orb") items.push(cleaned);
    maskSpan(m.index, m[0].length);
  }

  cur = maskedChars.join("");

  // 5. Named "<Name> Flux"
  const fluxRe = /\b[A-Z][A-Za-z']+\s+Flux\b/g;
  for (const m of cur.matchAll(fluxRe)) {
    const prefix = m[0].slice(0, m[0].lastIndexOf(" Flux")).trim().toLowerCase();
    if (!GENERIC_FLUX_PREFIXES.has(prefix)) {
      items.push(m[0].trim());
    }
    maskSpan(m.index, m[0].length);
  }

  cur = maskedChars.join("");

  // 6. Named "<Name> Alloy"
  const alloyRe = /\b(?:The\s+)?(?:[A-Z][A-Za-z']+(?:'s)?\s+){1,2}Alloy\b/g;
  for (const m of cur.matchAll(alloyRe)) {
    const candidate = m[0].trim();
    const prefix = candidate.slice(0, candidate.lastIndexOf(" Alloy")).trim().toLowerCase();
    if (!GENERIC_ALLOY_PREFIXES.has(prefix)) {
      items.push(candidate);
    }
  }

  return items;
}

function isRemovalOrGuardContext(rel, rawLine, codeLine, state) {
  if (/audit-ignore:\s*removed|legacy-guard/i.test(rawLine)) return true;

  // Skip REMOVED_* / BANNED_* / LEGACY_* constant declarations
  if (!state.inBannedDecl && /^\s*(?:export\s+)?const\s+(?:REMOVED|BANNED|LEGACY)_[A-Z0-9_]*\b/.test(codeLine)) {
    state.inBannedDecl = true;
    state.bannedDepth = 0;
  }
  if (state.inBannedDecl) {
    for (const ch of codeLine) {
      if (ch === "[" || ch === "{" || ch === "(") state.bannedDepth += 1;
      else if (ch === "]" || ch === "}" || ch === ")") state.bannedDepth = Math.max(0, state.bannedDepth - 1);
    }
    if (state.bannedDepth === 0 && codeLine.includes(";")) {
      state.inBannedDecl = false;
    }
    return true;
  }

  // validate.ts explicit removal-guard / error messages
  if (
    rel === "src/crafting/validate.ts" &&
    /\b(?:removed|disabled|no longer obtainable|legacy standard-only|unavailable|cannot be used)\b/i.test(codeLine)
  ) {
    return true;
  }

  // finishers.ts explicit removal warning for deprecated useOmen flag
  if (
    rel === "src/crafting/finishers.ts" &&
    /\b(?:has no standalone|was removed|legacy standard-only)\b/i.test(codeLine)
  ) {
    return true;
  }

  // mechanics-1.0.ts: allow ONLY inside explicit removal / trap / anti-hallucination sentences or poe1Traps
  if (rel === "src/data/mechanics-1.0.ts") {
    if (!state.inPoe1Traps && /\bpoe1Traps\s*:\s*\[/.test(codeLine)) {
      state.inPoe1Traps = true;
      state.trapsDepth = 0;
    }
    if (state.inPoe1Traps) {
      for (const ch of codeLine) {
        if (ch === "[") state.trapsDepth += 1;
        else if (ch === "]") state.trapsDepth = Math.max(0, state.trapsDepth - 1);
      }
      if (state.trapsDepth === 0) state.inPoe1Traps = false;
      return true;
    }
    if (
      /\b(?:removed|removes|no longer|do not exist|not available|never recommend|do not recommend|do not claim|do not tell|do not confuse|disabled|legacy standard-only|has no)\b/i.test(
        codeLine,
      ) ||
      /\bNO\s+(?:Orb|Crafting Bench)\b/.test(codeLine)
    ) {
      return true;
    }
  }

  return false;
}

export function auditSourceItemLiterals(rel, text, liveAll, errors) {
  const lines = text.split(/\r?\n/);
  const state = {
    inBlockComment: false,
    inBannedDecl: false,
    bannedDepth: 0,
    inPoe1Traps: false,
    trapsDepth: 0,
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const codeLine = stripLineCommentsAndRegex(rawLine, state);
    if (isRemovalOrGuardContext(rel, rawLine, codeLine, state)) continue;
    if (!codeLine.trim()) continue;

    for (const item of extractItemLiteralsFromLine(codeLine)) {
      const lower = item.toLowerCase();
      if (REMOVED_OR_LEGACY_LOWER.has(lower)) {
        errors.push(
          `[removed-item] ${rel}:${i + 1}: "${item}" is in REMOVED_OR_LEGACY_ITEMS and must not appear outside removal guards`,
        );
      } else if (!liveAll.has(lower) && !VERIFIED_NON_EXCHANGE_LOWER.has(lower)) {
        errors.push(
          `[unlisted-item] ${rel}:${i + 1}: "${item}" is not in live poe2scout catalog or VERIFIED_NON_EXCHANGE_1_0`,
        );
      }
    }
  }
}

async function fetchLiveSnapshot(league) {
  const { fetchPoe2ScoutPrices } = await import("../dist/meta/fetchers.js");
  const categories = {};
  for (const cat of [...VALID_POE2SCOUT_CURRENCY_CATEGORIES, ...VALID_POE2SCOUT_UNIQUE_CATEGORIES]) {
    try {
      const res = await fetchPoe2ScoutPrices({ category: cat, league });
      const names = new Set();
      for (const row of res.items ?? []) {
        if (row.name && (row.quantity == null || row.quantity > 0)) {
          const name = row.name.trim();
          if (REMOVED_OR_LEGACY_LOWER.has(name.toLowerCase())) continue;
          names.add(name);
        }
      }
      categories[cat] = [...names].sort((a, b) => a.localeCompare(b));
    } catch {
      categories[cat] = [];
    }
  }
  return {
    version: "1.0",
    league,
    fetchedAt: new Date().toISOString(),
    categories,
  };
}

export function runCatalogAudit(snapshot, options = {}) {
  const errors = [];
  const liveAll = new Set();
  for (const names of Object.values(snapshot.categories ?? {})) {
    for (const n of names) liveAll.add(n.toLowerCase());
  }

  // Guardrail invariant: REMOVED_OR_LEGACY_ITEMS must never appear in VERIFIED_NON_EXCHANGE_1_0
  for (const removed of REMOVED_OR_LEGACY_ITEMS) {
    if (VERIFIED_NON_EXCHANGE_LOWER.has(removed.toLowerCase())) {
      errors.push(`[allowlist-invariant] Removed/legacy item "${removed}" must NEVER be in VERIFIED_NON_EXCHANGE_1_0`);
    }
  }

  const entities = JSON.parse(gunzipSync(readFileSync(ENTITIES_PATH)).toString("utf8"));
  const entityGems = new Set((entities.gems ?? []).map((g) => String(g.n ?? "").toLowerCase()));
  const entityBases = new Set((entities.bases ?? []).map((b) => String(b.n ?? "").toLowerCase()));

  // 1. Check all fetchPoe2ScoutPrices({ category: "..." }) slugs in src/ and workflows
  const slugFiles = [
    ...walkTs(join(ROOT, "src")),
    join(ROOT, ".github", "workflows", "price-drift-pr.yml"),
  ].filter((p) => existsSync(p));
  for (const file of slugFiles) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const text = readFileSync(file, "utf8");
    for (const m of text.matchAll(/fetchPoe2ScoutPrices\s*\(\s*\{[\s\S]{0,180}?category\s*:\s*["']([a-z]+)["']/g)) {
      const slug = m[1];
      if (!ALL_VALID_POE2SCOUT_CATEGORIES.has(slug)) {
        errors.push(`[poe2scout-slug] ${rel}: invalid category "${slug}" (did you mean singular/plural?)`);
      }
    }
    if (rel.endsWith("price-drift-pr.yml")) {
      const arrMatch = text.match(/CATEGORIES\s*=\s*\[([^\]]+)\]/);
      if (arrMatch) {
        for (const m of arrMatch[1].matchAll(/["']([a-z]+)["']/g)) {
          if (!ALL_VALID_POE2SCOUT_CATEGORIES.has(m[1])) {
            errors.push(`[poe2scout-slug] ${rel}: invalid CATEGORIES entry "${m[1]}"`);
          }
        }
      }
    }
  }

  // 2. Check src/data/essences-1.0.ts names exist in live catalog (essences/delirium/currency/expedition)
  const essText = readFileSync(join(ROOT, "src", "data", "essences-1.0.ts"), "utf8");
  for (const m of essText.matchAll(/name:\s*"([^"]+)"/g)) {
    const name = m[1];
    if (!liveAll.has(name.toLowerCase())) {
      errors.push(`[essences-1.0.ts] "${name}" not found in live poe2scout catalog`);
    }
  }

  // 3. Check src/pob/runes.ts socketables exist in live catalog or explicit unlisted allowlist
  const runesText = readFileSync(join(ROOT, "src", "pob", "runes.ts"), "utf8");
  for (const m of runesText.matchAll(/name:\s*"([^"]+)"/g)) {
    const name = m[1];
    const lower = name.toLowerCase();
    if (!liveAll.has(lower) && !ALLOWED_UNLISTED_SOCKETABLES.has(lower) && !VERIFIED_NON_EXCHANGE_LOWER.has(lower)) {
      errors.push(`[runes.ts] "${name}" not found in live poe2scout catalog (and not in VERIFIED_NON_EXCHANGE_1_0)`);
    }
  }

  // 4. Check src/pob/supports.ts POE2_SUPPORT_CATALOG exists in entities-1.0 (exact or tiered I/II/III)
  const suppText = readFileSync(join(ROOT, "src", "pob", "supports.ts"), "utf8");
  const suppBlock = suppText.split("export const POE2_SUPPORT_CATALOG")[1]?.split("];")[0] ?? "";
  for (const m of suppBlock.matchAll(/name:\s*"([^"]+)"/g)) {
    const name = m[1];
    const lower = name.toLowerCase();
    const ok =
      entityGems.has(lower) ||
      entityGems.has(`${lower} i`) ||
      entityGems.has(`${lower} ii`) ||
      entityGems.has(`${lower} iii`);
    if (!ok) {
      errors.push(`[supports.ts] "${name}" not found in entities-1.0.json.gz gems (renamed or removed?)`);
    }
  }

  // 5. Check src/pob/spirit.ts names (or aliases) exist in entities-1.0 gems
  const spiritText = readFileSync(join(ROOT, "src", "pob", "spirit.ts"), "utf8");
  for (const m of spiritText.matchAll(/\{\s*name:\s*"([^"]+)"([\s\S]*?)\}/g)) {
    const name = m[1];
    const body = m[2];
    const base = name.split("(")[0].trim().toLowerCase();
    const aliases = [...body.matchAll(/"([^"]+)"/g)].map((a) => a[1].toLowerCase());
    if (!entityGems.has(base) && !aliases.some((a) => entityGems.has(a))) {
      errors.push(`[spirit.ts] "${name}" not found in entities-1.0.json.gz gems`);
    }
  }

  // 6. Check src/economy/profitCraft.ts bases exist in entities-1.0
  const pcText = readFileSync(join(ROOT, "src", "economy", "profitCraft.ts"), "utf8");
  for (const m of pcText.matchAll(/base(?:Type)?:\s*"([^"]+)"/g)) {
    if (!entityBases.has(m[1].toLowerCase())) {
      errors.push(`[profitCraft.ts] base "${m[1]}" not found in entities-1.0.json.gz`);
    }
  }

  // 7. Strict allowlist scan: every non-test .ts file in src/crafting/ and src/data/
  //    must reference only Omens/Orbs/Fluxes/Alloys present in liveAll or VERIFIED_NON_EXCHANGE_1_0.
  const scanDirs = [join(ROOT, "src", "crafting"), join(ROOT, "src", "data")];
  for (const dir of scanDirs) {
    if (!existsSync(dir)) continue;
    for (const file of walkTs(dir)) {
      const rel = relative(ROOT, file).replace(/\\/g, "/");
      const text = readFileSync(file, "utf8");
      auditSourceItemLiterals(rel, text, liveAll, errors);
    }
  }
  for (const extra of options.extraSourceFiles ?? []) {
    if (extra && typeof extra.rel === "string" && typeof extra.text === "string") {
      auditSourceItemLiterals(extra.rel, extra.text, liveAll, errors);
    }
  }

  // 8. Check no stale "Distilled ..." emotion strings in non-test src/
  for (const file of walkTs(join(ROOT, "src"))) {
    const rel = relative(ROOT, file).replace(/\\/g, "/");
    const text = readFileSync(file, "utf8");
    for (const { pattern, hint } of BANNED_LEGACY_STRINGS) {
      const hits = [...text.matchAll(pattern)];
      if (hits.length > 0) {
        errors.push(`[legacy-name] ${rel}: found "${hits[0][0]}" (${hint})`);
      }
    }
  }

  return errors;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === process.argv[1].toLowerCase();
if (isMain) {
  const args = new Set(process.argv.slice(2));
  const live = args.has("--live");
  const write = args.has("--write");
  const leagueIdx = process.argv.indexOf("--league");
  const league = leagueIdx >= 0 && process.argv[leagueIdx + 1] ? process.argv[leagueIdx + 1] : DEFAULT_LEAGUE;

  let snapshot;
  if (live) {
    snapshot = await fetchLiveSnapshot(league);
    const total = Object.values(snapshot.categories).reduce((s, a) => s + a.length, 0);
    if (total < 400) {
      console.error(`Refusing to trust poe2scout snapshot with only ${total} items (expected >= 400).`);
      process.exit(2);
    }
    if (write) {
      writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
      console.log(`Wrote ${total} items across ${Object.keys(snapshot.categories).length} categories to data/live-catalog-1.0.json`);
    }
  } else {
    snapshot = JSON.parse(readFileSync(SNAPSHOT_PATH, "utf8"));
  }

  const errors = runCatalogAudit(snapshot);
  if (errors.length > 0) {
    console.error(`Catalog audit FAILED with ${errors.length} issue(s):`);
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  const total = Object.values(snapshot.categories).reduce((s, a) => s + a.length, 0);
  console.log(`Catalog audit PASSED (${total} live items from ${snapshot.league}, snapshot ${snapshot.fetchedAt.slice(0, 10)}).`);
}
