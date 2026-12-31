#!/usr/bin/env node
/**
 * Builds `website/public/data/live-prices.json` for client-side live economy
 * auto-hydration on exilemcp.com.
 *
 * Strictly enforces the `data/live-catalog-1.0.json` allowlist: only items
 * present in the bundled 1.0 catalog are emitted. With `--live`, attempts a
 * polite fetch from public `api.poe2scout.com` endpoints and falls back
 * gracefully to the bundled snapshot baseline if unavailable (unless
 * `--require-live` is passed for CI).
 *
 * Usage:
 *   node scripts/build-live-prices.mjs
 *   node scripts/build-live-prices.mjs --live
 *   node scripts/build-live-prices.mjs --live --require-live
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
const DEFAULT_EX_PER_DIV = 356.5;
const USER_AGENT = "exile-mcp-site-builder/1.0 (+https://exilemcp.com)";
const FETCH_TIMEOUT_MS = 10_000;

/**
 * Curated high-signal farming, crafting, and anoint items to hydrate in the
 * browser. Every entry MUST exist in `data/live-catalog-1.0.json` (verified
 * at runtime) and must never include removed PoE 1 / Early Access items.
 */
const TRACKED_ITEMS = [
  // Core crafting & trade currency (21)
  { name: "Divine Orb", category: "currency", fallbackEx: DEFAULT_EX_PER_DIV },
  { name: "Exalted Orb", category: "currency", fallbackEx: 1 },
  { name: "Chaos Orb", category: "currency", fallbackEx: 19.44 },
  { name: "Regal Orb", category: "currency", fallbackEx: 0.9 },
  { name: "Orb of Alchemy", category: "currency", fallbackEx: 1.42 },
  { name: "Orb of Chance", category: "currency", fallbackEx: 20.26 },
  { name: "Orb of Annulment", category: "currency", fallbackEx: 154.8 },
  { name: "Greater Exalted Orb", category: "currency", fallbackEx: 4.65 },
  { name: "Perfect Exalted Orb", category: "currency", fallbackEx: 1140.9 },
  { name: "Greater Chaos Orb", category: "currency", fallbackEx: 57.23 },
  { name: "Perfect Chaos Orb", category: "currency", fallbackEx: 1455.2 },
  { name: "Greater Regal Orb", category: "currency", fallbackEx: 2.82 },
  { name: "Perfect Regal Orb", category: "currency", fallbackEx: 17.49 },
  { name: "Fracturing Orb", category: "currency", fallbackEx: 1282.9 },
  { name: "Hinekora's Lock", category: "currency", fallbackEx: 259187.3 },
  { name: "Mirror of Kalandra", category: "currency", fallbackEx: 1287735.1 },
  { name: "Vaal Orb", category: "currency", fallbackEx: 3.87 },
  { name: "Greater Jeweller's Orb", category: "currency", fallbackEx: 1.49 },
  { name: "Perfect Jeweller's Orb", category: "currency", fallbackEx: 111.3 },
  { name: "Artificer's Orb", category: "currency", fallbackEx: 1.22 },
  { name: "Gemcutter's Prism", category: "currency", fallbackEx: 3.73 },

  // Ritual omens (19)
  { name: "Omen of Whittling", category: "ritual", fallbackEx: 2398.9 },
  { name: "Omen of Light", category: "ritual", fallbackEx: 7980.9 },
  { name: "Omen of Abyssal Echoes", category: "ritual", fallbackEx: 964.8 },
  { name: "Omen of Sinistral Erasure", category: "ritual", fallbackEx: 3040.2 },
  { name: "Omen of Dextral Erasure", category: "ritual", fallbackEx: 2605.3 },
  { name: "Omen of Sinistral Exaltation", category: "ritual", fallbackEx: 20.89 },
  { name: "Omen of Dextral Exaltation", category: "ritual", fallbackEx: 10.95 },
  { name: "Omen of Sinistral Annulment", category: "ritual", fallbackEx: 2925.5 },
  { name: "Omen of Dextral Annulment", category: "ritual", fallbackEx: 2786.4 },
  { name: "Omen of Greater Exaltation", category: "ritual", fallbackEx: 4.61 },
  { name: "Omen of Catalysing Exaltation", category: "ritual", fallbackEx: 41.75 },
  { name: "Omen of Sinistral Crystallisation", category: "ritual", fallbackEx: 51.83 },
  { name: "Omen of Dextral Crystallisation", category: "ritual", fallbackEx: 117.3 },
  { name: "Omen of Sinistral Necromancy", category: "ritual", fallbackEx: 103.1 },
  { name: "Omen of Dextral Necromancy", category: "ritual", fallbackEx: 103.1 },
  { name: "Omen of the Hunt", category: "ritual", fallbackEx: 22361.6 },
  { name: "Omen of Sanctification", category: "ritual", fallbackEx: 252.5 },
  { name: "Omen of Chance", category: "ritual", fallbackEx: 3340.9 },
  { name: "Omen of Putrefaction", category: "ritual", fallbackEx: 7.65 },

  // Key crafting essences (20)
  { name: "Essence of Horror", category: "essences", fallbackEx: 426.2 },
  { name: "Essence of Delirium", category: "essences", fallbackEx: 15.95 },
  { name: "Essence of Hysteria", category: "essences", fallbackEx: 196.3 },
  { name: "Essence of Insanity", category: "essences", fallbackEx: 72.01 },
  { name: "Essence of the Abyss", category: "essences", fallbackEx: 13.56 },
  { name: "Essence of the Breach", category: "essences", fallbackEx: 59.35 },
  { name: "Perfect Essence of Battle", category: "essences", fallbackEx: 33.13 },
  { name: "Perfect Essence of Sorcery", category: "essences", fallbackEx: 3.33 },
  { name: "Perfect Essence of Haste", category: "essences", fallbackEx: 29.29 },
  { name: "Perfect Essence of Opulence", category: "essences", fallbackEx: 13.08 },
  { name: "Perfect Essence of Seeking", category: "essences", fallbackEx: 7.35 },
  { name: "Perfect Essence of Abrasion", category: "essences", fallbackEx: 7.75 },
  { name: "Perfect Essence of Ruin", category: "essences", fallbackEx: 2.72 },
  { name: "Perfect Essence of Enhancement", category: "essences", fallbackEx: 8.15 },
  { name: "Perfect Essence of Command", category: "essences", fallbackEx: 21.6 },
  { name: "Greater Essence of Battle", category: "essences", fallbackEx: 0.611 },
  { name: "Greater Essence of Sorcery", category: "essences", fallbackEx: 1.45 },
  { name: "Greater Essence of Haste", category: "essences", fallbackEx: 10.99 },
  { name: "Greater Essence of Opulence", category: "essences", fallbackEx: 24.45 },
  { name: "Greater Essence of Seeking", category: "essences", fallbackEx: 3.99 },

  // All 13 Liquid Emotions for /anoint/ and Delirium instilling
  { name: "Diluted Liquid Ire", category: "delirium", fallbackEx: 0.43 },
  { name: "Diluted Liquid Guilt", category: "delirium", fallbackEx: 1.51 },
  { name: "Diluted Liquid Greed", category: "delirium", fallbackEx: 1.88 },
  { name: "Liquid Paranoia", category: "delirium", fallbackEx: 7.01 },
  { name: "Liquid Envy", category: "delirium", fallbackEx: 4.59 },
  { name: "Liquid Disgust", category: "delirium", fallbackEx: 14.81 },
  { name: "Liquid Despair", category: "delirium", fallbackEx: 45.73 },
  { name: "Concentrated Liquid Fear", category: "delirium", fallbackEx: 133 },
  { name: "Concentrated Liquid Suffering", category: "delirium", fallbackEx: 396.8 },
  { name: "Concentrated Liquid Isolation", category: "delirium", fallbackEx: 1259.9 },
  { name: "Potent Liquid Melancholy", category: "delirium", fallbackEx: 9.46 },
  { name: "Potent Liquid Ferocity", category: "delirium", fallbackEx: 1503.5 },
  { name: "Potent Liquid Contempt", category: "delirium", fallbackEx: 49.67 },

  // Fragments, splinters & boss invitations (15)
  { name: "An Audience with the King", category: "fragments", fallbackEx: 163.7 },
  { name: "Kulemak's Invitation", category: "fragments", fallbackEx: 1351.5 },
  { name: "Simulacrum", category: "fragments", fallbackEx: 4401.5 },
  { name: "Breachstone", category: "fragments", fallbackEx: 345.3 },
  { name: "Ancient Crisis Fragment", category: "fragments", fallbackEx: 1544.4 },
  { name: "Faded Crisis Fragment", category: "fragments", fallbackEx: 1317.6 },
  { name: "Weathered Crisis Fragment", category: "fragments", fallbackEx: 1227 },
  { name: "Cowardly Fate", category: "fragments", fallbackEx: 74.46 },
  { name: "Deadly Fate", category: "fragments", fallbackEx: 103 },
  { name: "Victorious Fate", category: "fragments", fallbackEx: 90.35 },
  { name: "Breach Splinter", category: "fragments", fallbackEx: 0.868 },
  { name: "Simulacrum Splinter", category: "fragments", fallbackEx: 14.14 },
  { name: "Azmeri Reliquary Key", category: "fragments", fallbackEx: 99688.5 },
  { name: "Breachlord Sac", category: "fragments", fallbackEx: 2607.6 },
  { name: "Origin Core", category: "fragments", fallbackEx: 1590.8 },

  // Incursion / Vaal Temple (5)
  { name: "Ancient Infuser", category: "incursion", fallbackEx: 48.66 },
  { name: "Crystallised Corruption", category: "incursion", fallbackEx: 151.4 },
  { name: "Architect's Orb", category: "incursion", fallbackEx: 817.7 },
  { name: "Vaal Cultivation Orb", category: "incursion", fallbackEx: 494.3 },
  { name: "Orb of Extraction", category: "incursion", fallbackEx: 1116.2 },
];

function parseArgs(argv) {
  const opts = {
    live: false,
    requireLive: false,
    league: process.env.POE2_LEAGUE?.trim() || DEFAULT_LEAGUE,
    outPath: DEFAULT_OUT,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--live") opts.live = true;
    else if (arg === "--require-live") opts.requireLive = true;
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
    const results = await Promise.allSettled(
      categories.map((category) => fetchScoutCategory(league, category)),
    );
    results.forEach((result, idx) => {
      const category = categories[idx];
      if (result.status === "fulfilled" && result.value.size > 0) {
        liveCategories.push(category);
        for (const [name, priceEx] of result.value.entries()) {
          liveByName.set(name, priceEx);
        }
      } else {
        const msg =
          result.status === "rejected"
            ? (result.reason instanceof Error ? result.reason.message : String(result.reason))
            : "empty response";
        console.warn(`[build-live-prices] Falling back to snapshot for category "${category}": ${msg}`);
      }
    });
    if (liveCategories.length > 0) {
      source = liveCategories.length === categories.length ? "poe2scout" : "poe2scout-partial";
    }
  }

  if (opts.requireLive && source === "snapshot") {
    console.error(`[build-live-prices] --require-live set, but no poe2scout categories succeeded for "${league}".`);
    process.exit(1);
  }

  const divLive = liveByName.get("Divine Orb");
  if (opts.requireLive && !(typeof divLive === "number" && divLive > 0)) {
    console.error(`[build-live-prices] --require-live set, but live Divine Orb rate is missing for "${league}".`);
    process.exit(1);
  }
  const exPerDiv = roundPrice(typeof divLive === "number" && divLive > 0 ? divLive : DEFAULT_EX_PER_DIV);

  const prices = {};
  const skipped = [];
  const missingLive = [];
  for (const item of TRACKED_ITEMS) {
    if (!allowedItems.has(item.name)) {
      skipped.push(item.name);
      continue;
    }
    const hasLive = liveByName.has(item.name);
    if (opts.live && !hasLive) missingLive.push(item.name);
    const rawEx = hasLive ? liveByName.get(item.name) : item.fallbackEx;
    const ex = item.name === "Exalted Orb" ? 1 : roundPrice(rawEx);
    const div = item.name === "Divine Orb" ? 1 : exPerDiv > 0 ? roundPrice(ex / exPerDiv) : 0;
    prices[item.name] = {
      ex,
      div,
      category: item.category,
    };
  }

  if (skipped.length > 0) {
    console.warn(`[build-live-prices] Skipped ${skipped.length} item(s) not in live-catalog-1.0.json: ${skipped.join(", ")}`);
  }
  if (missingLive.length > 0) {
    console.warn(`[build-live-prices] Used snapshot fallback for ${missingLive.length} item(s): ${missingLive.join(", ")}`);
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
    `[build-live-prices] Wrote ${opts.outPath} (source=${source}, league="${league}", exPerDiv=${exPerDiv}, items=${Object.keys(prices).length}, liveCategories=${liveCategories.length})`,
  );
}

main().catch((err) => {
  console.error("[build-live-prices] Failed:", err);
  process.exit(1);
});
