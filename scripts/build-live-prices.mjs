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
const DEFAULT_HISTORY_OUT = resolve(ROOT, "website", "public", "data", "price-history.json");
const DEFAULT_LEAGUE = "Conquerors of Wraeclast";
const DEFAULT_PATCH = "1.0.1";
const DEFAULT_EX_PER_DIV = 356.5;
const USER_AGENT = "exile-mcp-site-builder/1.0 (+https://exilemcp.com)";
const FETCH_TIMEOUT_MS = 10_000;
const MAX_HISTORY_POINTS = 48;
const MAX_ROLLING_HISTORY_POINTS = 360;
const ONE_HOUR_MS = 3_600_000;
const ONE_DAY_MS = 86_400_000;
const MAX_PAIR_DIFF_MS = 36 * ONE_HOUR_MS;

const BENCHMARK_ITEMS = [
  "Omen of Whittling",
  "Fracturing Orb",
  "Omen of Light",
  "Perfect Exalted Orb",
  "Hinekora's Lock",
  "Mirror of Kalandra",
];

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
    historyOutPath: DEFAULT_HISTORY_OUT,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--live") opts.live = true;
    else if (arg === "--require-live") opts.requireLive = true;
    else if (arg === "--league" && argv[i + 1]) opts.league = argv[++i];
    else if (arg === "--out" && argv[i + 1]) opts.outPath = resolve(argv[++i]);
    else if (arg === "--history-out" && argv[i + 1]) opts.historyOutPath = resolve(argv[++i]);
  }
  return opts;
}

function roundPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 100) return Math.round(value * 10) / 10;
  if (value >= 1) return Math.round(value * 100) / 100;
  return Math.round(value * 1000) / 1000;
}

function round1(value) {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function downsampleSeries(points, maxPoints) {
  if (points.length <= maxPoints) return points;
  if (maxPoints <= 1) return points.slice(-1);
  const out = [];
  const lastIdx = points.length - 1;
  for (let i = 0; i < maxPoints; i++) {
    out.push(points[Math.round((i * lastIdx) / (maxPoints - 1))]);
  }
  return out;
}

function normalizePriceLogs(rawLogs, { forceValue = null, maxPoints = MAX_HISTORY_POINTS } = {}) {
  if (!Array.isArray(rawLogs) || rawLogs.length === 0) return [];
  const byMs = new Map();
  for (const entry of rawLogs) {
    if (!entry || typeof entry !== "object") continue;
    const rawTime = entry.Time ?? entry.time ?? entry.t;
    const ms = Date.parse(String(rawTime ?? ""));
    if (!Number.isFinite(ms)) continue;
    const rawPrice = entry.Price ?? entry.price ?? entry.ex;
    const numPrice = Number(rawPrice);
    if (!Number.isFinite(numPrice) || numPrice <= 0) continue;
    const ex = forceValue !== null ? forceValue : roundPrice(numPrice);
    if (!(ex > 0)) continue;
    byMs.set(ms, { ms, t: new Date(ms).toISOString(), ex });
  }
  const sorted = [...byMs.values()].sort((a, b) => a.ms - b.ms);
  const sampled = downsampleSeries(sorted, maxPoints);
  return sampled.map(({ t, ex }) => ({ t, ex }));
}

function computeChanges(history) {
  if (!Array.isArray(history) || history.length < 2) {
    return { change24hPct: null, change7dPct: null };
  }
  const first = history[0];
  const latest = history[history.length - 1];
  const latestMs = Date.parse(latest.t);
  const firstMs = Date.parse(first.t);

  const change7dPct =
    first.ex > 0 ? round1(((latest.ex - first.ex) / first.ex) * 100) : null;

  let ref24h = first;
  if (Number.isFinite(latestMs) && Number.isFinite(firstMs) && latestMs - firstMs >= ONE_DAY_MS) {
    const targetMs = latestMs - ONE_DAY_MS;
    let bestDiff = Infinity;
    for (let i = 0; i < history.length - 1; i++) {
      const candidate = history[i];
      const ms = Date.parse(candidate.t);
      if (!Number.isFinite(ms)) continue;
      const diff = Math.abs(ms - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        ref24h = candidate;
      }
    }
  }
  const change24hPct =
    ref24h && ref24h.ex > 0 ? round1(((latest.ex - ref24h.ex) / ref24h.ex) * 100) : null;

  return { change24hPct, change7dPct };
}

function computeRateHistory(divHistory, chaosHistory) {
  const exPerDiv = Array.isArray(divHistory)
    ? divHistory
        .filter((p) => p && typeof p.t === "string" && Number.isFinite(p.ex) && p.ex > 0)
        .map((p) => ({ t: p.t, v: p.ex }))
    : [];

  const chaosParsed = Array.isArray(chaosHistory)
    ? chaosHistory
        .map((p) => ({ ms: Date.parse(p?.t ?? ""), ex: Number(p?.ex) }))
        .filter((p) => Number.isFinite(p.ms) && Number.isFinite(p.ex) && p.ex > 0)
    : [];

  const chaosPerDiv = [];
  if (chaosParsed.length > 0) {
    for (const dp of exPerDiv) {
      const divMs = Date.parse(dp.t);
      if (!Number.isFinite(divMs)) continue;
      let nearest = null;
      let bestDiff = Infinity;
      for (const cp of chaosParsed) {
        const diff = Math.abs(cp.ms - divMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          nearest = cp;
        }
      }
      if (nearest && bestDiff <= MAX_PAIR_DIFF_MS && nearest.ex > 0) {
        const ratio = round1(dp.v / nearest.ex);
        if (ratio !== null && ratio > 0) {
          chaosPerDiv.push({ t: dp.t, v: ratio });
        }
      }
    }
  }

  return { exPerDiv, chaosPerDiv };
}

function mergeRollingSeries(existingPoints, incomingPoints, valueKey, maxPoints = MAX_ROLLING_HISTORY_POINTS) {
  const byBucket = new Map();
  const addList = (list) => {
    if (!Array.isArray(list)) return;
    for (const pt of list) {
      if (!pt || typeof pt !== "object") continue;
      const ms = Date.parse(String(pt.t ?? ""));
      const val = Number(pt[valueKey]);
      if (!Number.isFinite(ms) || !Number.isFinite(val) || val <= 0) continue;
      const bucket = Math.floor(ms / ONE_HOUR_MS);
      const prev = byBucket.get(bucket);
      if (!prev || ms >= prev.ms) {
        byBucket.set(bucket, { ms, t: new Date(ms).toISOString(), [valueKey]: val });
      }
    }
  };
  addList(existingPoints);
  addList(incomingPoints);

  return [...byBucket.values()]
    .sort((a, b) => a.ms - b.ms)
    .slice(-maxPoints)
    .map(({ ms: _ms, ...rest }) => rest);
}

function readJsonSafe(filePath) {
  try {
    if (!existsSync(filePath)) return null;
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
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
      const priceLogs = Array.isArray(row.PriceLogs)
        ? row.PriceLogs
        : Array.isArray(row.priceLogs)
          ? row.priceLogs
          : [];
      map.set(name, { priceEx, priceLogs });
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

  const existingPayload = readJsonSafe(opts.outPath);
  const existingPrices =
    existingPayload && existingPayload.prices && typeof existingPayload.prices === "object"
      ? existingPayload.prices
      : {};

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
        for (const [name, entry] of result.value.entries()) {
          liveByName.set(name, entry);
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

  const divEntry = liveByName.get("Divine Orb");
  const divLive = divEntry?.priceEx;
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
    const liveEntry = liveByName.get(item.name);
    const hasLive = Boolean(liveEntry);
    if (opts.live && !hasLive) missingLive.push(item.name);
    const rawEx = hasLive ? liveEntry.priceEx : item.fallbackEx;
    const ex = item.name === "Exalted Orb" ? 1 : roundPrice(rawEx);
    const div = item.name === "Divine Orb" ? 1 : exPerDiv > 0 ? roundPrice(ex / exPerDiv) : 0;

    let history = hasLive
      ? normalizePriceLogs(liveEntry.priceLogs, {
          forceValue: item.name === "Exalted Orb" ? 1 : null,
        })
      : [];
    if (history.length === 0 && Array.isArray(existingPrices[item.name]?.history)) {
      history = normalizePriceLogs(existingPrices[item.name].history, {
        forceValue: item.name === "Exalted Orb" ? 1 : null,
      });
    }
    const { change24hPct, change7dPct } = computeChanges(history);

    prices[item.name] = {
      ex,
      div,
      category: item.category,
      change24hPct,
      change7dPct,
      history,
    };
  }

  if (skipped.length > 0) {
    console.warn(`[build-live-prices] Skipped ${skipped.length} item(s) not in live-catalog-1.0.json: ${skipped.join(", ")}`);
  }
  if (missingLive.length > 0) {
    console.warn(`[build-live-prices] Used snapshot fallback for ${missingLive.length} item(s): ${missingLive.join(", ")}`);
  }

  const generatedAt = new Date().toISOString();
  let rateHistory = computeRateHistory(
    prices["Divine Orb"]?.history,
    prices["Chaos Orb"]?.history,
  );
  if (
    rateHistory.exPerDiv.length === 0 &&
    existingPayload?.rateHistory &&
    typeof existingPayload.rateHistory === "object"
  ) {
    rateHistory = {
      exPerDiv: Array.isArray(existingPayload.rateHistory.exPerDiv)
        ? existingPayload.rateHistory.exPerDiv
        : [],
      chaosPerDiv: Array.isArray(existingPayload.rateHistory.chaosPerDiv)
        ? existingPayload.rateHistory.chaosPerDiv
        : [],
    };
  }

  const payload = {
    generatedAt,
    league,
    patch: DEFAULT_PATCH,
    source,
    catalogFetchedAt: typeof catalog?.fetchedAt === "string" ? catalog.fetchedAt : null,
    exPerDiv,
    rateHistory,
    prices,
  };

  mkdirSync(dirname(opts.outPath), { recursive: true });
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  writeFileSync(opts.outPath, serialized, "utf8");
  console.log(
    `[build-live-prices] Wrote ${opts.outPath} (source=${source}, league="${league}", exPerDiv=${exPerDiv}, items=${Object.keys(prices).length}, liveCategories=${liveCategories.length}, bytes=${Buffer.byteLength(serialized, "utf8")}, ratePoints=${rateHistory.exPerDiv.length}/${rateHistory.chaosPerDiv.length})`,
  );

  // Merge rolling price-history.json snapshots (1-hour bucket dedup, capped at 360 points)
  const existingHistory = readJsonSafe(opts.historyOutPath);
  const existingBenchmarks =
    existingHistory?.benchmarks && typeof existingHistory.benchmarks === "object"
      ? existingHistory.benchmarks
      : {};

  const incomingExPerDiv = [...rateHistory.exPerDiv];
  const incomingChaosPerDiv = [...rateHistory.chaosPerDiv];
  if (source !== "snapshot" && exPerDiv > 0) {
    incomingExPerDiv.push({ t: generatedAt, v: exPerDiv });
    const chaosEx = prices["Chaos Orb"]?.ex;
    if (Number.isFinite(chaosEx) && chaosEx > 0) {
      const liveRatio = round1(exPerDiv / chaosEx);
      if (liveRatio !== null && liveRatio > 0) {
        incomingChaosPerDiv.push({ t: generatedAt, v: liveRatio });
      }
    }
  }

  const mergedRateHistory = {
    exPerDiv: mergeRollingSeries(
      existingHistory?.rateHistory?.exPerDiv,
      incomingExPerDiv,
      "v",
    ),
    chaosPerDiv: mergeRollingSeries(
      existingHistory?.rateHistory?.chaosPerDiv,
      incomingChaosPerDiv,
      "v",
    ),
  };

  const mergedBenchmarks = {};
  for (const name of BENCHMARK_ITEMS) {
    const incomingPts = Array.isArray(prices[name]?.history)
      ? [...prices[name].history]
      : [];
    if (source !== "snapshot" && liveByName.has(name) && prices[name]?.ex > 0) {
      incomingPts.push({ t: generatedAt, ex: prices[name].ex });
    }
    mergedBenchmarks[name] = mergeRollingSeries(
      existingBenchmarks[name],
      incomingPts,
      "ex",
    );
  }

  const historyPayload = {
    updatedAt: generatedAt,
    league,
    patch: DEFAULT_PATCH,
    maxPoints: MAX_ROLLING_HISTORY_POINTS,
    bucket: "1h",
    rateHistory: mergedRateHistory,
    benchmarks: mergedBenchmarks,
  };

  mkdirSync(dirname(opts.historyOutPath), { recursive: true });
  const historySerialized = `${JSON.stringify(historyPayload, null, 2)}\n`;
  writeFileSync(opts.historyOutPath, historySerialized, "utf8");
  console.log(
    `[build-live-prices] Wrote ${opts.historyOutPath} (bytes=${Buffer.byteLength(historySerialized, "utf8")}, exPerDivPts=${mergedRateHistory.exPerDiv.length}, chaosPerDivPts=${mergedRateHistory.chaosPerDiv.length}, benchmarks=${Object.keys(mergedBenchmarks).length})`,
  );
}

main().catch((err) => {
  console.error("[build-live-prices] Failed:", err);
  process.exit(1);
});
