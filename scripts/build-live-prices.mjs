#!/usr/bin/env node
/**
 * Builds `website/public/data/live-prices.json` for client-side live economy
 * auto-hydration on exilemcp.com.
 *
 * Strictly enforces the `data/live-catalog-1.0.json` allowlist: only items
 * present in the bundled 1.0 catalog are emitted. With `--live`, attempts a
 * polite fetch from public `api.poe2scout.com` endpoints and falls back
 * gracefully to the bundled snapshot baseline if unavailable.
 *
 * Usage:
 *   node scripts/build-live-prices.mjs
 *   node scripts/build-live-prices.mjs --live
 *   node scripts/build-live-prices.mjs --live --out website/public/data/live-prices.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const CATALOG_PATH = resolve(ROOT, "data", "live-catalog-1.0.json");
const DEFAULT_OUT = resolve(ROOT, "website", "public", "data", "live-prices.json");
const DEFAULT_LEAGUE = "Conquerors of Wraeclast";
const DEFAULT_PATCH = "1.0.1";
const DEFAULT_EX_PER_DIV = 266;
const USER_AGENT = "exile-mcp-site-builder/1.0 (+https://exilemcp.com)";
const FETCH_TIMEOUT_MS = 8000;

/**
 * Curated high-signal farming and crafting items to hydrate in the browser.
 * Every entry MUST exist in `data/live-catalog-1.0.json` (verified at runtime).
 */
const TRACKED_ITEMS = [
  // Core currency
  { name: "Divine Orb", category: "currency", fallbackEx: DEFAULT_EX_PER_DIV },
  { name: "Exalted Orb", category: "currency", fallbackEx: 1 },
  { name: "Chaos Orb", category: "currency", fallbackEx: 14 },
  { name: "Orb of Annulment", category: "currency", fallbackEx: 60 },
  { name: "Fracturing Orb", category: "currency", fallbackEx: 95 },
  { name: "Greater Exalted Orb", category: "currency", fallbackEx: 8 },
  { name: "Perfect Exalted Orb", category: "currency", fallbackEx: 35 },
  { name: "Greater Chaos Orb", category: "currency", fallbackEx: 28 },
  { name: "Perfect Chaos Orb", category: "currency", fallbackEx: 75 },
  { name: "Hinekora's Lock", category: "currency", fallbackEx: 1800 },
  { name: "Mirror of Kalandra", category: "currency", fallbackEx: 18000 },
  { name: "Vaal Orb", category: "currency", fallbackEx: 2 },
  { name: "Orb of Chance", category: "currency", fallbackEx: 3 },
  { name: "Regal Orb", category: "currency", fallbackEx: 0.5 },

  // Ritual omens
  { name: "Omen of Light", category: "ritual", fallbackEx: 180 },
  { name: "Omen of Abyssal Echoes", category: "ritual", fallbackEx: 65 },
  { name: "Omen of Whittling", category: "ritual", fallbackEx: 240 },
  { name: "Omen of Sinistral Exaltation", category: "ritual", fallbackEx: 12 },
  { name: "Omen of Dextral Exaltation", category: "ritual", fallbackEx: 12 },
  { name: "Omen of Sinistral Annulment", category: "ritual", fallbackEx: 70 },
  { name: "Omen of Dextral Annulment", category: "ritual", fallbackEx: 70 },
  { name: "Omen of Greater Exaltation", category: "ritual", fallbackEx: 25 },

  // Fragments & boss invitations
  { name: "An Audience with the King", category: "fragments", fallbackEx: 220 },
  { name: "Kulemak's Invitation", category: "fragments", fallbackEx: 110 },
  { name: "Simulacrum", category: "fragments", fallbackEx: 85 },
  { name: "Breachstone", category: "fragments", fallbackEx: 45 },
  { name: "Ancient Crisis Fragment", category: "fragments", fallbackEx: 90 },
  { name: "Faded Crisis Fragment", category: "fragments", fallbackEx: 55 },
  { name: "Weathered Crisis Fragment", category: "fragments", fallbackEx: 55 },
  { name: "Cowardly Fate", category: "fragments", fallbackEx: 40 },
  { name: "Deadly Fate", category: "fragments", fallbackEx: 40 },
  { name: "Victorious Fate", category: "fragments", fallbackEx: 40 },
  { name: "Breach Splinter", category: "fragments", fallbackEx: 0.15 },
  { name: "Simulacrum Splinter", category: "fragments", fallbackEx: 0.28 },

  // Incursion / Vaal Temple
  { name: "Crystallised Corruption", category: "incursion", fallbackEx: 140 },
  { name: "Architect's Orb", category: "incursion", fallbackEx: 55 },
];

function parseArgs(argv) {
  const opts = {
    live: false,
    league: process.env.POE2_LEAGUE?.trim() || DEFAULT_LEAGUE,
    outPath: DEFAULT_OUT,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--live") opts.live = true;
    else if (arg === "--league" && argv[i + 1]) opts.league = argv[++i];
    else if (arg === "--out" && argv[i + 1]) opts.outPath = resolve(argv[++i]);
  }
  return opts;
}

function roundPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 100) return Math.round(value * 10) / 10;
  if (value >= 1) return Math.round(value * 100) / 100;
  return Math.round(value * 1000) / 1000;
}

async function fetchScoutCategory(league, category) {
  const url = new URL(
    `https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(league)}/Currencies/ByCategory`,
  );
  url.searchParams.set("category", category);
  url.searchParams.set("page", "1");
  url.searchParams.set("perPage", "250");
  url.searchParams.set("referenceCurrency", "exalted");

  const res = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": USER_AGENT,
    },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`poe2scout ${category} HTTP ${res.status}`);
  }
  const raw = await res.json();
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.Items)
      ? raw.Items
      : Array.isArray(raw?.items)
        ? raw.items
        : [];

  const map = new Map();
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const name = String(row.Text ?? row.text ?? row.Name ?? row.name ?? "").trim();
    const rawPrice = row.CurrentPrice ?? row.currentPrice ?? row.Price ?? row.price;
    const priceEx = Number(rawPrice);
    if (name && Number.isFinite(priceEx) && priceEx > 0) {
      map.set(name, priceEx);
    }
  }
  return map;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  if (!existsSync(CATALOG_PATH)) {
    console.error(`Missing live catalog: ${CATALOG_PATH}`);
    process.exit(1);
  }

  const catalog = JSON.parse(readFileSync(CATALOG_PATH, "utf8"));
  const allowedItems = new Set();
  if (catalog?.categories && typeof catalog.categories === "object") {
    for (const items of Object.values(catalog.categories)) {
      if (Array.isArray(items)) {
        for (const name of items) {
          if (typeof name === "string" && name.trim()) {
            allowedItems.add(name.trim());
          }
        }
      }
    }
  }

  const league = opts.league || catalog?.league || DEFAULT_LEAGUE;
  const liveByName = new Map();
  const liveCategories = [];
  let source = "snapshot";

  if (opts.live) {
    const categories = [...new Set(TRACKED_ITEMS.map((it) => it.category))];
    for (const category of categories) {
      try {
        const fetched = await fetchScoutCategory(league, category);
        if (fetched.size > 0) {
          liveCategories.push(category);
          for (const [name, priceEx] of fetched.entries()) {
            liveByName.set(name, priceEx);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[build-live-prices] Falling back to snapshot for category "${category}": ${msg}`);
      }
    }
    if (liveCategories.length > 0) {
      source = liveCategories.length === categories.length ? "poe2scout" : "poe2scout-partial";
    }
  }

  const divLive = liveByName.get("Divine Orb");
  const exPerDiv = roundPrice(typeof divLive === "number" && divLive > 0 ? divLive : DEFAULT_EX_PER_DIV);

  const prices = {};
  const skipped = [];
  for (const item of TRACKED_ITEMS) {
    if (!allowedItems.has(item.name)) {
      skipped.push(item.name);
      continue;
    }
    const rawEx = liveByName.has(item.name) ? liveByName.get(item.name) : item.fallbackEx;
    const ex = item.name === "Exalted Orb" ? 1 : roundPrice(rawEx);
    const div = exPerDiv > 0 ? roundPrice(ex / exPerDiv) : 0;
    prices[item.name] = {
      ex,
      div,
      category: item.category,
    };
  }

  if (skipped.length > 0) {
    console.warn(`[build-live-prices] Skipped ${skipped.length} item(s) not in live-catalog-1.0.json: ${skipped.join(", ")}`);
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    league,
    patch: DEFAULT_PATCH,
    source,
    catalogFetchedAt: typeof catalog?.fetchedAt === "string" ? catalog.fetchedAt : null,
    exPerDiv,
    prices,
  };

  mkdirSync(dirname(opts.outPath), { recursive: true });
  writeFileSync(opts.outPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
  console.log(
    `[build-live-prices] Wrote ${opts.outPath} (source=${source}, league="${league}", exPerDiv=${exPerDiv}, items=${Object.keys(prices).length})`,
  );
}

main().catch((err) => {
  console.error("[build-live-prices] Failed:", err);
  process.exit(1);
});
