#!/usr/bin/env node
/**
 * Live-catalog & entity guardrail for exile-mcp.
 *
 * Ensures hardcoded crafting omens, essences, liquid emotions, runes/idols/soul cores,
 * support gems, spirit gems, filter checklist valuables, and poe2scout category slugs
 * stay synced with live PoE 2 1.0 data (poe2scout + data/entities-1.0.json.gz).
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
 * or PoE 2 non-exchange base items/equipment).
 */
const ALLOWED_UNLISTED_SOCKETABLES = new Set([
  "fox idol",
  "rune of liberation",
  "soul core of vizoma",
  "legacy of lifesprig rune",
  "legacy of eyes of the runefather",
]);

/**
 * Removed / renamed names that must NEVER appear in active recommendation catalogs.
 */
const BANNED_RECOMMENDED_OMENS = [
  "Omen of Sinistral Coronation",
  "Omen of Dextral Coronation",
  "Omen of Homogenising Coronation",
  "Omen of Homogenising Exaltation",
  "Omen of Sinistral Alchemy",
  "Omen of Dextral Alchemy",
  "Omen of Greater Annulment",
];

const BANNED_LEGACY_STRINGS = [
  { pattern: /\bDistilled (?:Paranoia|Greed|Guilt|Ire|Envy|Despair|Disgust|Fear|Isolation|Suffering|Ferocity|Contempt|Melancholy|Emotions?)\b/g, hint: "Use PoE 2 1.0 'Liquid Emotions' naming instead of 'Distilled ...'" },
];

function walkTs(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkTs(full, out);
    else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) out.push(full);
  }
  return out;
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
          names.add(row.name.trim());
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

export function runCatalogAudit(snapshot) {
  const errors = [];
  const liveAll = new Set();
  for (const names of Object.values(snapshot.categories ?? {})) {
    for (const n of names) liveAll.add(n.toLowerCase());
  }

  const entities = JSON.parse(gunzipSync(readFileSync(ENTITIES_PATH)).toString("utf8"));
  const entityGems = new Set((entities.gems ?? []).map((g) => String(g.n ?? "").toLowerCase()));
  const entityBases = new Set((entities.bases ?? []).map((b) => String(b.n ?? "").toLowerCase()));
  const entityUniques = new Set((entities.uniques ?? []).map((u) => String(u.n ?? "").toLowerCase()));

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
    if (!liveAll.has(lower) && !ALLOWED_UNLISTED_SOCKETABLES.has(lower)) {
      errors.push(`[runes.ts] "${name}" not found in live poe2scout catalog (and not in ALLOWED_UNLISTED_SOCKETABLES)`);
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

  // 7. Check src/crafting/midcraft.ts & ssp.ts never recommend banned removed omens
  for (const rel of ["src/crafting/midcraft.ts", "src/crafting/ssp.ts", "src/crafting/mdp.ts"]) {
    const text = readFileSync(join(ROOT, rel), "utf8");
    const lines = text.split("\n");
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/removed|no longer obtainable|banned|NOTE:/i.test(line)) continue;
      for (const banned of BANNED_RECOMMENDED_OMENS) {
        if (line.includes(banned)) {
          errors.push(`[removed-omen] ${rel}:${i + 1} references removed omen "${banned}"`);
        }
      }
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
