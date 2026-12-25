#!/usr/bin/env node
/**
 * Syncs sanctioned PoE 2 farming strategy data into a local SQLite database
 * (`farming.sqlite`, optionally `.gz` with `--gzip`):
 *   1. Curated farming strategies from `data/farming-1.0.json`
 *      (`snapshotName: "curated_farming_1.0"`).
 *   2. Public creator YouTube Atom RSS farming strategy videos via
 *      `dist/meta/creators.js` (`snapshotName: "creator_rss_farming"`),
 *      fail-open and deduplicated by canonical guide URL / video URL.
 *
 * Strictly polite: explicit User-Agent, rate-limited delays, zero anti-bot bypass.
 *
 * Usage:
 *   node scripts/sync-farming-index.mjs --gzip
 *   node scripts/sync-farming-index.mjs --out farming.sqlite --no-creators
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const DIST_MODULE = resolve(ROOT, "dist", "data", "farmingStrategies.js");
const CREATORS_DIST_MODULE = resolve(ROOT, "dist", "meta", "creators.js");
const CURATED_FARMING_PATH = resolve(ROOT, "data", "farming-1.0.json");

if (!existsSync(DIST_MODULE)) {
  console.error("Missing compiled dist/data/farmingStrategies.js. Run `npm run build` first.");
  process.exit(1);
}

const { FarmingStrategyStore, resolveFarmingDbPath } = await import(
  new URL(`file:///${DIST_MODULE.replace(/\\/g, "/")}`).href
);

const DEFAULT_LEAGUE = process.env.POE2_LEAGUE?.trim() || "Conquerors of Wraeclast";

const FARMING_TITLE_RE =
  /\b(farm(?:ing)?|currency\s+strat|div(?:ine)?s?\s*(?:\/|per)\s*h(?:ou)?r|money\s+mak|gold\s+farm|abyssal?\s+chest|grand\s+expedition|tablet\s+farm|castle\s+rush|temple\s+rush|boss\s+rush|atziri\s+farm|sekhema\s+farm|ritual\s+omen|breach\s+farm|delirium\s+farm|200%?\s*deli|currency\s+guide)\b/i;

const NOISE_TITLE_RE = /\b(drama|react(?:ing|ion)?|podcast|podcast\s+ep|tier\s*list\s+drama|patch\s+notes\s+read)\b/i;

const DIV_PER_HOUR_RE = /(\d+(?:\.\d+)?)\s*(?:[-–to]+\s*(\d+(?:\.\d+)?))?\s*\+?\s*div(?:ine)?s?\s*(?:\/|per)\s*h(?:ou)?r/i;

const MECHANIC_PATTERNS = [
  ["Abyss", /\babyss(?:al)?\b/i],
  ["Breach", /\bbreach(?:es|stones?)?\b/i],
  ["Ritual", /\britual\b/i],
  ["Delirium", /\bdelirium|simulacrum|deli\b/i],
  ["Expedition", /\bexpedition|logbook\b/i],
  ["Strongboxes", /\bstrongbox(?:es)?\b/i],
  ["Essence", /\bessence(?:s)?\b/i],
  ["Trial of the Sekhemas", /\bsekhema|sanctum|barya|zarokh\b/i],
  ["Trial of Chaos", /\btrial of chaos|ultimatum|soul core\b/i],
  ["Vaal Temple", /\bvaal temple|atziri\b/i],
  ["Castle Sieges", /\bcastle|sevira|stronghold|conquerors?\b/i],
  ["Citadels", /\bcitadel|crisis fragment\b/i],
  ["Anomaly Maps", /\banomaly|lineage\b/i],
  ["Gold", /\bgold\s+farm|\b\d+k\s*gold\b/i],
  ["Tablets", /\btablets?\b/i],
  ["Boss Rush", /\bboss\s*rush\b/i],
];

function parseArgs(argv) {
  const opts = {
    outPath: undefined,
    league: DEFAULT_LEAGUE,
    creators: true,
    gzip: false,
    days: 21,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--gzip") opts.gzip = true;
    else if (arg === "--no-creators") opts.creators = false;
    else if (arg === "--out" && argv[i + 1]) opts.outPath = argv[++i];
    else if (arg === "--league" && argv[i + 1]) opts.league = argv[++i];
    else if (arg === "--days" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(parsed) && parsed > 0) opts.days = Math.min(90, parsed);
    }
  }
  return opts;
}

function cleanUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    u.hash = "";
    return u.toString();
  } catch {
    return null;
  }
}

function extractMechanics(title) {
  const hits = [];
  for (const [label, re] of MECHANIC_PATTERNS) {
    if (re.test(title)) hits.push(label);
  }
  return hits;
}

function extractDivPerHour(title) {
  const m = DIV_PER_HOUR_RE.exec(title);
  if (!m) return { label: "See guide", low: null, high: null };
  const a = Number.parseFloat(m[1]);
  const b = m[2] ? Number.parseFloat(m[2]) : a;
  if (!Number.isFinite(a) || a <= 0 || a > 500) return { label: "See guide", low: null, high: null };
  const low = Math.min(a, Number.isFinite(b) && b > 0 && b <= 500 ? b : a);
  const high = Math.max(a, Number.isFinite(b) && b > 0 && b <= 500 ? b : a);
  return {
    label: low === high ? `~${low} div/hr (creator claim)` : `${low} - ${high} div/hr (creator claim)`,
    low,
    high,
  };
}

function inferStageAndBudget(title, high) {
  const t = title.toLowerCase();
  if (/\b(budget|starter|zero|0\s*div|cheap|alch|day\s*1|low\s*invest|league\s*start)\b/.test(t)) {
    return { stage: "league_start", budget: "low" };
  }
  if (/\b(juiced|200%|unforeseen|high\s*invest|endgame|100\s*div|mirror)\b/.test(t) || (high !== null && high >= 30)) {
    return { stage: "endgame", budget: "high" };
  }
  return { stage: "mid", budget: "mid" };
}

function loadCuratedStrategies(league, fallbackIso) {
  const warnings = [];
  if (!existsSync(CURATED_FARMING_PATH)) {
    warnings.push(`Curated farming file not found: ${CURATED_FARMING_PATH}`);
    return { records: [], antiRecommendations: [], warnings };
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(CURATED_FARMING_PATH, "utf8"));
  } catch (err) {
    warnings.push(`Failed to parse ${CURATED_FARMING_PATH}: ${err instanceof Error ? err.message : String(err)}`);
    return { records: [], antiRecommendations: [], warnings };
  }

  const list = Array.isArray(parsed?.strategies) ? parsed.strategies : [];
  const records = list
    .filter((s) => s && typeof s === "object" && s.id && s.title)
    .map((s) => ({
      ...s,
      league,
      snapshotName: "curated_farming_1.0",
      updatedAt: typeof s.updatedAt === "string" && s.updatedAt.trim() ? s.updatedAt : fallbackIso,
    }));
  const antiRecommendations = Array.isArray(parsed?.antiRecommendations) ? parsed.antiRecommendations : [];
  return { records, antiRecommendations, warnings };
}

async function fetchCreatorRssFarming(league, days, fallbackIso) {
  if (!existsSync(CREATORS_DIST_MODULE)) {
    return {
      records: [],
      creatorsScanned: 0,
      creatorsSucceeded: 0,
      creatorsFailed: 0,
      videoCount: 0,
      skipped: true,
      warning: `Compiled creator module missing at ${CREATORS_DIST_MODULE}; skipping creator RSS farming scan.`,
    };
  }

  const { fetchCreatorPulse } = await import(
    new URL(`file:///${CREATORS_DIST_MODULE.replace(/\\/g, "/")}`).href
  );

  let pulse;
  try {
    pulse = await fetchCreatorPulse({ days, limit: 200 });
  } catch (err) {
    return {
      records: [],
      creatorsScanned: 0,
      creatorsSucceeded: 0,
      creatorsFailed: 0,
      videoCount: 0,
      skipped: true,
      warning: `Creator RSS fetch failed gracefully: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const videos = Array.isArray(pulse?.videos) ? pulse.videos : [];
  const ranked = [...videos].sort((a, b) => {
    const viewDiff = (Number(b?.views) || 0) - (Number(a?.views) || 0);
    if (viewDiff !== 0) return viewDiff;
    return String(b?.publishedAt || "").localeCompare(String(a?.publishedAt || ""));
  });

  const seenKeys = new Set();
  const records = [];
  for (const v of ranked) {
    if (!v || typeof v !== "object") continue;
    const title = String(v.title || "").trim();
    if (!title || NOISE_TITLE_RE.test(title) || !FARMING_TITLE_RE.test(title)) continue;

    const mechanics = extractMechanics(title);
    if (mechanics.length === 0 && !DIV_PER_HOUR_RE.test(title)) continue;

    const videoUrl = cleanUrl(v.url);
    const guideLinks = Array.isArray(v.guideLinks) ? v.guideLinks.map(cleanUrl).filter(Boolean) : [];
    const primaryUrl = guideLinks[0] || videoUrl;
    const dedupeKey = primaryUrl
      ? `url::${primaryUrl.toLowerCase()}`
      : `title::${title.toLowerCase().replace(/[^a-z0-9]+/g, "")}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const div = extractDivPerHour(title);
    const { stage, budget } = inferStageAndBudget(title, div.high);
    const idHash = createHash("sha256")
      .update(`${v.creator || ""}|${v.videoId || primaryUrl || title}`)
      .digest("hex")
      .slice(0, 12);
    const publishedAt = typeof v.publishedAt === "string" && v.publishedAt.trim() ? v.publishedAt.trim() : fallbackIso;

    records.push({
      id: `rss-${idHash}`,
      title: title.slice(0, 140),
      creator: String(v.creator || "creator").trim(),
      source: "youtube_rss",
      url: primaryUrl,
      videoUrl,
      patch: "1.0.0",
      provenance: "community_estimate",
      stage,
      budget,
      atlasPointsNeeded: 0,
      master: null,
      biomes: [],
      mechanics: mechanics.length > 0 ? mechanics : ["General Currency"],
      bestBuilds: [],
      estDivPerHour: div.label,
      estDivPerHourLow: div.low,
      estDivPerHourHigh: div.high,
      entryCost: null,
      profitDrivers: [],
      requirements: [],
      tips: [],
      warnings: Array.isArray(v.warnings) ? v.warnings.map(String).filter(Boolean) : [],
      tags: ["creator-rss", ...mechanics.map((m) => m.toLowerCase().replace(/\s+/g, "-"))],
      summary: `${String(v.creator || "Creator").trim()} farming video (${publishedAt.slice(0, 10)}): ${title.slice(0, 160)}`.slice(0, 240),
      updatedAt: publishedAt,
      league,
      snapshotName: "creator_rss_farming",
      views: Number.isFinite(Number(v.views)) ? Number(v.views) : 0,
      viewsPerHour: Number.isFinite(Number(v.viewsPerHour)) ? Number(v.viewsPerHour) : 0,
    });
  }

  return {
    records,
    creatorsScanned: Number(pulse?.creatorsScanned || 0),
    creatorsSucceeded: Number(pulse?.creatorsSucceeded || 0),
    creatorsFailed: Number(pulse?.creatorsFailed || 0),
    videoCount: Number(pulse?.videoCount || 0),
    skipped: false,
    warning: null,
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const nowIso = new Date().toISOString();
  const dbPath = resolveFarmingDbPath(opts.outPath);
  const warnings = [];

  const curated = loadCuratedStrategies(opts.league, nowIso);
  warnings.push(...curated.warnings);

  const rss = opts.creators
    ? await fetchCreatorRssFarming(opts.league, opts.days, nowIso)
    : {
        records: [],
        creatorsScanned: 0,
        creatorsSucceeded: 0,
        creatorsFailed: 0,
        videoCount: 0,
        skipped: true,
        warning: null,
      };
  if (rss.warning) warnings.push(rss.warning);

  const allRecords = [...curated.records, ...rss.records];
  const store = new FarmingStrategyStore(dbPath);
  let stats;
  try {
    store.deleteSnapshot(opts.league, "curated_farming_1.0");
    if (!rss.skipped) store.deleteSnapshot(opts.league, "creator_rss_farming");
    store.upsertMany(allRecords);
    store.setMeta("league", opts.league);
    store.setMeta("updated_at", nowIso);
    store.setMeta("anti_recommendations_json", JSON.stringify(curated.antiRecommendations));
    stats = store.stats();
  } finally {
    store.close();
  }

  let gzipPath = null;
  if (opts.gzip && existsSync(dbPath)) {
    gzipPath = `${dbPath}.gz`;
    mkdirSync(dirname(gzipPath), { recursive: true });
    const tmp = `${gzipPath}.tmp-${process.pid}`;
    writeFileSync(tmp, gzipSync(readFileSync(dbPath)));
    renameSync(tmp, gzipPath);
  }

  const summary = {
    ok: allRecords.length > 0,
    league: opts.league,
    strategiesUpserted: allRecords.length,
    countsBySource: {
      curated_farming_1_0: curated.records.length,
      creator_rss_farming: rss.records.length,
    },
    antiRecommendationsCount: curated.antiRecommendations.length,
    creatorRss: {
      skipped: rss.skipped,
      creatorsScanned: rss.creatorsScanned,
      creatorsSucceeded: rss.creatorsSucceeded,
      creatorsFailed: rss.creatorsFailed,
      videoCount: rss.videoCount,
      rows: rss.records.length,
      warning: rss.warning,
    },
    dbPath,
    gzipPath,
    stats,
    warnings,
  };

  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
