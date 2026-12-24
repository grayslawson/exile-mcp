#!/usr/bin/env node
/**
 * Build the weekly PoE 2 (1.0.1 Conquerors of Wraeclast) digest for exile-mcp.
 *
 * Outputs into --out <dir> (default: dist-digest):
 *   - digest.json
 *   - index.html
 *   - feed.xml (RSS 2.0)
 *
 * Optionally posts a concise embed to process.env.DISCORD_ANNOUNCEMENTS_WEBHOOK_URL
 * when --post-discord is passed (cleanly skips with exit 0 if unset).
 *
 * Zero runtime npm dependencies; Node.js >=24.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(__dirname, "..");

const DEFAULT_LEAGUE = "Conquerors of Wraeclast";
const DEFAULT_SITE_URL = "https://grayslawson.github.io/exile-mcp";
const DEFAULT_REPO = process.env.GITHUB_REPOSITORY || "grayslawson/exile-mcp";
const DEFAULT_PATCH = "1.0.1";
const DISCORD_URL = "https://discord.gg/s6dYqsBjGB";
const FETCH_TIMEOUT_MS = 12_000;
const SCOUT_CATEGORIES = ["currency", "ritual", "essences"];

// Mirrors .github/workflows/price-drift-pr.yml currency mapping.
const CURRENCY_KEY_MAP = {
  "Orb of Alchemy": "alchemyEx",
  "Greater Exalted Orb": "greaterExaltEx",
  "Perfect Exalted Orb": "perfectExaltEx",
  "Chaos Orb": "chaosEx",
  "Greater Chaos Orb": "greaterChaosEx",
  "Perfect Chaos Orb": "perfectChaosEx",
  "Orb of Annulment": "annulEx",
  "Fracturing Orb": "fracturingOrbEx",
  "Omen of Whittling": "whittlingEx",
  "Omen of Sinistral Exaltation": "sinistralExaltEx",
  "Omen of Dextral Exaltation": "dextralExaltEx",
  "Omen of Greater Exaltation": "greaterExaltOmenEx",
  "Omen of Catalysing Exaltation": "catalysingEx",
  "Omen of Sinistral Annulment": "sinistralAnnulEx",
  "Omen of Dextral Annulment": "dextralAnnulEx",
  "Omen of Sinistral Crystallisation": "sinistralCrystallisationEx",
  "Omen of Dextral Crystallisation": "dextralCrystallisationEx",
};

const SHORT_NAMES = {
  "Divine Orb": "div",
  "Exalted Orb": "ex",
  "Chaos Orb": "chaos",
  "Greater Chaos Orb": "Greater Chaos",
  "Perfect Chaos Orb": "Perfect Chaos",
  "Orb of Annulment": "annul",
  "Orb of Alchemy": "alch",
};

function parseArgs(argv) {
  const opts = {
    out: "dist-digest",
    dryRun: false,
    postDiscord: false,
    league: DEFAULT_LEAGUE,
    siteUrl: DEFAULT_SITE_URL,
    repo: DEFAULT_REPO,
    digestUrl: "",
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--post-discord") {
      opts.postDiscord = true;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.out = argv[++i];
    } else if (arg.startsWith("--out=")) {
      opts.out = arg.slice("--out=".length);
    } else if (arg === "--league" && argv[i + 1]) {
      opts.league = argv[++i];
    } else if (arg.startsWith("--league=")) {
      opts.league = arg.slice("--league=".length);
    } else if (arg === "--site-url" && argv[i + 1]) {
      opts.siteUrl = argv[++i].replace(/\/+$/, "");
    } else if (arg.startsWith("--site-url=")) {
      opts.siteUrl = arg.slice("--site-url=".length).replace(/\/+$/, "");
    } else if (arg === "--repo" && argv[i + 1]) {
      opts.repo = argv[++i];
    } else if (arg.startsWith("--repo=")) {
      opts.repo = arg.slice("--repo=".length);
    } else if (arg === "--digest-url" && argv[i + 1]) {
      opts.digestUrl = argv[++i];
    } else if (arg.startsWith("--digest-url=")) {
      opts.digestUrl = arg.slice("--digest-url=".length);
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/build-digest.mjs [--out <dir>] [--dry-run] [--post-discord] [--league <name>] [--site-url <url>] [--repo <owner/name>]",
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!opts.digestUrl) {
    opts.digestUrl = `https://github.com/${opts.repo}/releases/download/site-digest/index.html`;
  }
  return opts;
}

function loadBaselineDefaults() {
  let defaultExPerDiv = 266;
  let defaultExPerChaos = 11.79;
  const pricesByKey = {};

  const ratePath = join(REPO_ROOT, "src/economy/divineRate.ts");
  if (existsSync(ratePath)) {
    const src = readFileSync(ratePath, "utf8");
    const divMatch = src.match(/export const DEFAULT_EX_PER_DIV\s*=\s*([0-9]+(?:\.[0-9]+)?)/);
    if (divMatch) defaultExPerDiv = Number(divMatch[1]);
    const chaosMatch = src.match(/export const DEFAULT_EX_PER_CHAOS\s*=\s*([0-9]+(?:\.[0-9]+)?)/);
    if (chaosMatch) defaultExPerChaos = Number(chaosMatch[1]);
  }

  const sspPath = join(REPO_ROOT, "src/crafting/ssp.ts");
  if (existsSync(sspPath)) {
    const src = readFileSync(sspPath, "utf8");
    const blockMatch = src.match(/export const DEFAULT_CRAFT_PRICES[\s\S]*?=\s*\{([\s\S]*?)\};/);
    if (blockMatch) {
      for (const m of blockMatch[1].matchAll(/^\s*([A-Za-z0-9_]+)\s*:\s*([A-Za-z0-9_.]+)\s*,/gm)) {
        const key = m[1];
        const rawVal = m[2];
        if (rawVal === "DEFAULT_EX_PER_CHAOS") {
          pricesByKey[key] = defaultExPerChaos;
        } else if (Number.isFinite(Number(rawVal))) {
          pricesByKey[key] = Number(rawVal);
        }
      }
    }
  }

  return { defaultExPerDiv, defaultExPerChaos, pricesByKey };
}

function loadLocalCatalogMeta() {
  const catalogPath = join(REPO_ROOT, "data/live-catalog-1.0.json");
  if (!existsSync(catalogPath)) return null;
  try {
    const raw = JSON.parse(readFileSync(catalogPath, "utf8"));
    const categoryCounts = {};
    let totalItems = 0;
    if (raw?.categories && typeof raw.categories === "object") {
      for (const [k, v] of Object.entries(raw.categories)) {
        if (Array.isArray(v)) {
          categoryCounts[k] = v.length;
          totalItems += v.length;
        }
      }
    }
    return {
      source: "local_snapshot",
      patch: DEFAULT_PATCH,
      catalogVersion: String(raw.version || "1.0"),
      league: String(raw.league || DEFAULT_LEAGUE),
      publishedAt: String(raw.fetchedAt || new Date().toISOString()),
      totalCatalogItems: totalItems,
      categoryCounts,
    };
  } catch {
    return null;
  }
}

async function fetchJsonSafe(url, headers = {}) {
  try {
    const res = await fetch(url, {
      headers: {
        accept: "application/json",
        "user-agent": "exile-mcp-weekly-digest",
        ...headers,
      },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, data: null, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data, error: null };
  } catch (err) {
    return { ok: false, status: 0, data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

async function loadGlossaryChecker() {
  const distPath = join(REPO_ROOT, "dist/knowledge/glossary.js");
  if (existsSync(distPath)) {
    try {
      const mod = await import(pathToFileURL(distPath).href);
      if (typeof mod.checkPoe2Copy === "function") {
        return { fn: mod.checkPoe2Copy, source: "dist/knowledge/glossary.js" };
      }
    } catch {
      // Fall through to minimal built-in fallback checker.
    }
  }
  const fallbackRules = [
    { rule: "the-divine", re: /\bthe divines?\b(?!\s+(?:orb|crown|ledger|ire))/gi, suggestion: "div, ex per div" },
    { rule: "against-the-currency", re: /\bagainst (?:the )?(?:divine|exalt|exalted|chaos)(?: orbs?)?\b/gi, suggestion: "in div terms" },
    { rule: "per-divine", re: /\b(?:exalts?|exalted orbs?|ex) per (?:a )?divine\b/gi, suggestion: "ex per div" },
    { rule: "capitalised-plural", re: /(?<!(^\s*|[.!?]\s+|["'`>]))\b(Divines|Exalts)\b/g, suggestion: "divs, exalts (lowercase)" },
  ];
  return {
    source: "builtin_fallback",
    fn(text) {
      const issues = [];
      for (const r of fallbackRules) {
        r.re.lastIndex = 0;
        for (const m of text.matchAll(r.re)) {
          issues.push({ rule: r.rule, match: m[0], suggestion: r.suggestion });
        }
      }
      return { ok: issues.length === 0, issues };
    },
  };
}

async function fetchMarketSnapshot({ league, dryRun, baseline }) {
  if (dryRun) {
    return buildFixtureMarket(baseline, "dry_run_fixture", "Dry-run mode used bundled baseline prices from src/crafting/ssp.ts.");
  }

  const liveByName = new Map();
  const categoryErrors = [];
  let anyOk = false;

  for (const cat of SCOUT_CATEGORIES) {
    const url = new URL(`https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(league)}/Currencies/ByCategory`);
    url.searchParams.set("category", cat);
    url.searchParams.set("page", "1");
    url.searchParams.set("perPage", "250");
    url.searchParams.set("referenceCurrency", "exalted");

    const res = await fetchJsonSafe(url.toString());
    if (!res.ok) {
      categoryErrors.push(`${cat}: ${res.error}`);
      continue;
    }
    const list = Array.isArray(res.data)
      ? res.data
      : Array.isArray(res.data?.Items)
        ? res.data.Items
        : Array.isArray(res.data?.items)
          ? res.data.items
          : [];
    for (const row of list) {
      const name = String(row?.Text ?? row?.text ?? row?.Name ?? row?.name ?? "").trim();
      const price = Number(row?.CurrentPrice ?? row?.currentPrice ?? row?.Price ?? row?.price);
      if (name && Number.isFinite(price) && price > 0) {
        liveByName.set(name, Math.round(price * 100) / 100);
        anyOk = true;
      }
    }
  }

  if (!anyOk) {
    const reason = categoryErrors.length ? categoryErrors.join("; ") : "no currency rows returned";
    return buildFixtureMarket(baseline, "offline_fallback", `poe2scout unavailable (${reason}); fell back to baseline defaults.`);
  }

  const exPerDiv = liveByName.get("Divine Orb") ?? baseline.defaultExPerDiv;
  const exPerDivSource = liveByName.has("Divine Orb") ? "live_scout" : "baseline_fallback";
  const exPerChaos = liveByName.get("Chaos Orb") ?? baseline.defaultExPerChaos;
  const chaosPerDiv = exPerChaos > 0 ? Math.round((exPerDiv / exPerChaos) * 10) / 10 : null;

  const rows = [];
  for (const [name, key] of Object.entries(CURRENCY_KEY_MAP)) {
    const baselineEx = baseline.pricesByKey[key];
    const liveEx = liveByName.get(name);
    if (!Number.isFinite(liveEx)) continue;
    const deltaPct =
      Number.isFinite(baselineEx) && baselineEx > 0
        ? Math.round(((liveEx - baselineEx) / baselineEx) * 1000) / 10
        : null;
    rows.push({
      name,
      shortName: SHORT_NAMES[name] || name,
      key,
      priceEx: liveEx,
      priceChaos: exPerChaos > 0 ? Math.round((liveEx / exPerChaos) * 100) / 100 : null,
      priceDiv: exPerDiv > 0 ? Math.round((liveEx / exPerDiv) * 1000) / 1000 : null,
      baselineEx: Number.isFinite(baselineEx) ? baselineEx : null,
      deltaPct,
    });
  }

  const movers = rows
    .filter((r) => typeof r.deltaPct === "number")
    .sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct))
    .slice(0, 6);

  return {
    source: "poe2scout_live",
    note: categoryErrors.length ? `Partial fetch (${categoryErrors.join("; ")}).` : null,
    league,
    exPerDiv,
    exPerDivSource,
    exPerChaos,
    chaosPerDiv,
    currencyCount: liveByName.size,
    tracked: rows,
    topMovers: movers,
  };
}

function buildFixtureMarket(baseline, source, note) {
  const exPerDiv = baseline.defaultExPerDiv;
  const exPerChaos = baseline.pricesByKey.chaosEx ?? baseline.defaultExPerChaos;
  const chaosPerDiv = exPerChaos > 0 ? Math.round((exPerDiv / exPerChaos) * 10) / 10 : null;
  const tracked = [];
  for (const [name, key] of Object.entries(CURRENCY_KEY_MAP)) {
    const val = baseline.pricesByKey[key];
    if (!Number.isFinite(val)) continue;
    tracked.push({
      name,
      shortName: SHORT_NAMES[name] || name,
      key,
      priceEx: val,
      priceChaos: exPerChaos > 0 ? Math.round((val / exPerChaos) * 100) / 100 : null,
      priceDiv: Math.round((val / exPerDiv) * 1000) / 1000,
      baselineEx: val,
      deltaPct: 0,
    });
  }
  return {
    source,
    note,
    league: DEFAULT_LEAGUE,
    exPerDiv,
    exPerDivSource: "baseline_fixture",
    exPerChaos,
    chaosPerDiv,
    currencyCount: tracked.length,
    tracked,
    topMovers: [],
  };
}

async function fetchBuildIndexSummary({ repo, dryRun }) {
  if (dryRun) {
    return { source: "skipped_dry_run", reachable: false, league: null, leaguesFound: 0, buildsUpserted: 0, note: "Skipped in --dry-run mode." };
  }
  const url = `https://github.com/${repo}/releases/download/build-index/sync-summary.json`;
  const res = await fetchJsonSafe(url);
  if (!res.ok || !res.data || typeof res.data !== "object") {
    return {
      source: "unavailable",
      reachable: false,
      league: null,
      leaguesFound: 0,
      buildsUpserted: 0,
      note: `build-index sync-summary.json unavailable (${res.error || "invalid JSON"}).`,
    };
  }
  const countsBySource =
    res.data.countsBySource && typeof res.data.countsBySource === "object"
      ? res.data.countsBySource
      : null;
  const totalCharacters =
    Number(res.data.leagueOverviews?.[0]?.total ?? res.data.leaguesSynced?.[0]?.totalCharacters ?? 0) || null;
  return {
    source: "github_release_build_index",
    reachable: Boolean(res.data.reachable ?? true),
    league: res.data.league ? String(res.data.league) : null,
    leaguesFound: Number(res.data.leaguesFound || 0),
    buildsUpserted: Number(res.data.buildsUpserted || 0),
    totalCharacters,
    countsBySource,
    note: res.data.warning ? String(res.data.warning) : null,
  };
}

async function fetchDataChannelManifest({ repo, dryRun, localCatalog }) {
  if (dryRun) {
    return localCatalog
      ? { ...localCatalog, source: "local_snapshot_dry_run", note: "Using local data/live-catalog-1.0.json metadata in --dry-run mode." }
      : { source: "unavailable", patch: DEFAULT_PATCH, league: DEFAULT_LEAGUE, publishedAt: null, fileCount: 0, note: "No local catalog found." };
  }
  const url = `https://github.com/${repo}/releases/download/data-channel/data-manifest-1.0.json`;
  const res = await fetchJsonSafe(url);
  if (!res.ok || !res.data || typeof res.data !== "object") {
    if (localCatalog) {
      return { ...localCatalog, source: "local_snapshot_fallback", note: `Remote data-manifest-1.0.json unavailable (${res.error}); fell back to local snapshot.` };
    }
    return {
      source: "unavailable",
      patch: DEFAULT_PATCH,
      league: DEFAULT_LEAGUE,
      publishedAt: null,
      fileCount: 0,
      note: `Remote data-manifest-1.0.json unavailable (${res.error}).`,
    };
  }
  const files = res.data.files && typeof res.data.files === "object" ? Object.keys(res.data.files) : [];
  return {
    source: "github_release_data_channel",
    patch: String(res.data.patch || DEFAULT_PATCH),
    league: String(res.data.league || DEFAULT_LEAGUE),
    publishedAt: String(res.data.publishedAt || ""),
    schemaVersion: Number(res.data.schemaVersion || 1),
    fileCount: files.length,
    files,
    totalCatalogItems: localCatalog?.totalCatalogItems ?? null,
    note: null,
  };
}

async function loadCreatorPulseSafe({ dryRun }) {
  if (dryRun) {
    return { source: "skipped_dry_run", fetched: false, creatorsScanned: 0, videoCount: 0, breakoutBuilds: [], videos: [], note: "Skipped in --dry-run mode." };
  }
  const distPath = join(REPO_ROOT, "dist/meta/creators.js");
  if (!existsSync(distPath)) {
    return { source: "skipped_not_built", fetched: false, creatorsScanned: 0, videoCount: 0, breakoutBuilds: [], videos: [], note: "dist/meta/creators.js not built; skipping creator pulse." };
  }
  try {
    const mod = await import(pathToFileURL(distPath).href);
    if (typeof mod.fetchCreatorPulse !== "function") {
      return { source: "skipped_missing_export", fetched: false, creatorsScanned: 0, videoCount: 0, breakoutBuilds: [], videos: [], note: "fetchCreatorPulse export missing." };
    }
    const pulse = await mod.fetchCreatorPulse({ days: 7, maxCreators: 12, limit: 8 });
    return {
      source: pulse.source || "youtube_atom_rss",
      fetched: pulse.creatorsSucceeded > 0,
      creatorsScanned: Number(pulse.creatorsScanned || 0),
      creatorsSucceeded: Number(pulse.creatorsSucceeded || 0),
      videoCount: Number(pulse.videoCount || 0),
      breakoutBuilds: Array.isArray(pulse.breakoutBuilds)
        ? pulse.breakoutBuilds.slice(0, 5).map((b) => ({
            ascendancy: String(b.ascendancy),
            skill: String(b.skill),
            creators: Array.isArray(b.creators) ? b.creators.slice(0, 4) : [],
            videoCount: Number(b.videoCount || 0),
            maxViewsPerHour: Number(b.maxViewsPerHour || 0),
            sampleVideoUrl: String(b.sampleVideoUrl || ""),
          }))
        : [],
      videos: Array.isArray(pulse.videos)
        ? pulse.videos.slice(0, 6).map((v) => ({
            creator: String(v.creator),
            title: String(v.title),
            url: String(v.url),
            publishedAt: String(v.publishedAt),
            views: Number(v.views || 0),
            warnings: Array.isArray(v.warnings) ? v.warnings : [],
          }))
        : [],
      note: pulse.creatorsSucceeded === 0 ? "All creator Atom feeds were unreachable or returned non-200." : null,
    };
  } catch (err) {
    return {
      source: "unavailable",
      fetched: false,
      creatorsScanned: 0,
      videoCount: 0,
      breakoutBuilds: [],
      videos: [],
      note: `Creator pulse failed safely: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function getIsoWeekId(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d - yearStart) / 86400000 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`;
}

function formatNum(n, maxDecimals = 2) {
  return Number(n).toLocaleString("en-US", { maximumFractionDigits: maxDecimals });
}

function formatSignedPct(pct) {
  if (typeof pct !== "number" || !Number.isFinite(pct)) return "n/a";
  return `${pct > 0 ? "+" : ""}${pct.toFixed(1)}%`;
}

function formatPlayerPrice(row) {
  if (typeof row?.priceDiv === "number" && Number.isFinite(row.priceDiv) && row.priceDiv >= 0.5) {
    return `${formatNum(row.priceDiv, 2)} div`;
  }
  if (typeof row?.priceChaos === "number" && Number.isFinite(row.priceChaos)) {
    return `${formatNum(row.priceChaos, row.priceChaos >= 10 ? 0 : 1)} chaos`;
  }
  return `${formatNum(row?.priceEx ?? 0)} ex`;
}

function escHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escXml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildProse({ weekId, league, patch, market, buildIndex, dataChannel, creators }) {
  const title = `PoE 2 ${patch} Weekly Digest (${weekId}) — ${league}`;
  const isLiveMarket = market.source === "poe2scout_live";
  const rateLabel =
    typeof market.chaosPerDiv === "number" && Number.isFinite(market.chaosPerDiv)
      ? `${formatNum(market.chaosPerDiv, 1)} chaos per div`
      : `${formatNum(market.exPerDiv)} ex per div`;
  const rateLine = isLiveMarket
    ? `Live poe2scout exchange rate: ${rateLabel}.`
    : `Offline baseline reference: ${rateLabel}. Live poe2scout quotes were not fetched in this run.`;

  let moversSummary;
  if (isLiveMarket && market.topMovers.length > 0) {
    const top = market.topMovers
      .slice(0, 3)
      .map((m) => `${m.name} at ${formatPlayerPrice(m)} (${formatSignedPct(m.deltaPct)} vs baseline)`)
      .join("; ");
    moversSummary = `Biggest shifts vs src/crafting/ssp.ts defaults: ${top}.`;
  } else {
    moversSummary = "No live drift deltas recorded in this run; prices reflect bundled src/crafting/ssp.ts defaults.";
  }

  const sourceBreakdown =
    buildIndex.countsBySource && Object.keys(buildIndex.countsBySource).length > 0
      ? ` (${Object.entries(buildIndex.countsBySource)
          .map(([k, v]) => `${k}: ${formatNum(v, 0)}`)
          .join(", ")})`
      : "";
  const totalCharsLabel =
    typeof buildIndex.totalCharacters === "number" && buildIndex.totalCharacters > 0
      ? `; poe.ninja league overview tracks ${formatNum(buildIndex.totalCharacters, 0)} characters`
      : "";
  const indexLine = buildIndex.reachable || buildIndex.buildsUpserted > 0
    ? `Build-index snapshot holds ${formatNum(buildIndex.buildsUpserted, 0)} indexed row(s)${sourceBreakdown} across ${buildIndex.leaguesFound} league(s)${totalCharsLabel}.`
    : "poe.ninja build-index snapshot was skipped or unreachable during this run.";

  const dataLine = dataChannel.publishedAt
    ? `Hot-data channel (${dataChannel.source}) reports patch ${dataChannel.patch} for ${dataChannel.league}, snapshot timestamp ${dataChannel.publishedAt.slice(0, 10)}.`
    : `Hot-data channel metadata was unavailable during this run.`;

  const creatorLine =
    creators.fetched && creators.breakoutBuilds.length > 0
      ? `Creator pulse scanned ${creators.creatorsSucceeded}/${creators.creatorsScanned} feeds and found ${creators.videoCount} recent 1.0 video(s); top overlap: ${creators.breakoutBuilds
          .slice(0, 2)
          .map((b) => `${b.ascendancy} ${b.skill}`)
          .join(", ")}.`
      : creators.fetched
        ? `Creator pulse scanned ${creators.creatorsSucceeded}/${creators.creatorsScanned} feeds (${creators.videoCount} recent 1.0 video(s), no multi-creator breakout overlap yet).`
        : "Creator Atom feeds were skipped or unavailable during this run.";

  const summary = `${rateLine} ${moversSummary} ${indexLine} ${dataLine} ${creatorLine}`;
  return { title, rateLine, moversSummary, indexLine, dataLine, creatorLine, summary };
}

function renderHtml(digest) {
  const { prose, market, buildIndex, dataChannel, creators, generatedAt, weekId, siteUrl, repo } = digest;
  const isLiveMarket = market.source === "poe2scout_live";
  const badgeLabel = isLiveMarket ? "Live poe2scout" : "Baseline Fixture";
  const badgeClass = isLiveMarket ? "tag tag-keeper" : "tag tag-warn";

  const moverRows = (market.topMovers.length ? market.topMovers : market.tracked.slice(0, 8))
    .map((m) => {
      const deltaClass =
        m.deltaPct > 15 ? "delta-up" : m.deltaPct < -15 ? "delta-down" : "delta-flat";
      const chaosStr =
        typeof m.priceChaos === "number"
          ? `${formatNum(m.priceChaos, m.priceChaos >= 10 ? 0 : 1)} chaos`
          : "n/a";
      const divStr = typeof m.priceDiv === "number" ? `${formatNum(m.priceDiv, 3)} div` : "n/a";
      return `<tr>
        <td>${escHtml(m.name)}</td>
        <td class="num">${escHtml(chaosStr)}</td>
        <td class="num">${escHtml(divStr)}</td>
        <td class="num ${deltaClass}">${escHtml(m.deltaPct === null ? "n/a" : formatSignedPct(m.deltaPct))}</td>
      </tr>`;
    })
    .join("\n          ");

  const creatorItems = creators.breakoutBuilds.length
    ? creators.breakoutBuilds
        .map(
          (b) => `<li>
          <strong>${escHtml(b.ascendancy)} · ${escHtml(b.skill)}</strong>
          <span class="meta">${escHtml(b.creators.join(", "))} · ${b.videoCount} video(s) · max ${formatNum(b.maxViewsPerHour, 0)} views/hr</span>
          ${b.sampleVideoUrl ? `<a href="${escHtml(b.sampleVideoUrl)}" target="_blank" rel="noopener noreferrer">Sample video →</a>` : ""}
        </li>`,
        )
        .join("\n        ")
    : `<li><span class="meta">${escHtml(creators.note || "No creator breakout signals available for this run.")}</span></li>`;

  const videoItems = creators.videos.length
    ? creators.videos
        .map(
          (v) => `<li>
          <a href="${escHtml(v.url)}" target="_blank" rel="noopener noreferrer">${escHtml(v.title)}</a>
          <span class="meta">${escHtml(v.creator)} · ${escHtml(v.publishedAt.slice(0, 10))}</span>
        </li>`,
        )
        .join("\n        ")
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escHtml(prose.title)} — exile-mcp</title>
  <meta name="description" content="${escHtml(prose.summary.slice(0, 160))}">
  <meta name="theme-color" content="#07070b">
  <link rel="canonical" href="${escHtml(siteUrl)}/digest/">
  <link rel="alternate" type="application/rss+xml" title="exile-mcp Weekly PoE 2 Digest" href="feed.xml">
  <meta property="og:type" content="website">
  <meta property="og:title" content="${escHtml(prose.title)}">
  <meta property="og:description" content="${escHtml(prose.rateLine)}">
  <meta name="twitter:card" content="summary">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700&amp;family=JetBrains+Mono:wght@400;500;600;700&amp;family=Plus+Jakarta+Sans:wght@400;500;600;700&amp;display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../styles.css">
  <style>
    /* Standalone fallback palette so digest also renders cleanly when opened directly from a release asset */
    :root {
      color-scheme: dark;
      --obsidian: #07070b;
      --surface-core: #12141e;
      --parchment: #f3ecdd;
      --parchment-dim: #cfc5b0;
      --stone: #9e9eb0;
      --gold: #d6ad60;
      --gold-bright: #f2c977;
      --gold-line: rgba(214, 173, 96, 0.22);
      --hairline: rgba(243, 236, 221, 0.08);
      --poe-safe: #5ee68e;
      --poe-danger: #ff7b7b;
      --font-display: "Cinzel", Georgia, serif;
      --font-body: "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      --font-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
    }
    body { margin: 0; background: var(--obsidian); color: var(--parchment); font-family: var(--font-body); line-height: 1.65; }
    .digest-main { padding-block: 7rem 4rem; width: min(100% - 2.5rem, 68rem); margin-inline: auto; }
    .digest-head { margin-bottom: 2.25rem; }
    .digest-meta { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; margin-bottom: 1rem; font-family: var(--font-mono); font-size: 0.78rem; color: var(--stone); }
    .digest-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 1rem; margin-bottom: 1.5rem; }
    .stat-card { padding: 1.25rem 1.35rem; border-radius: 1rem; background: var(--surface-core); border: 1px solid var(--gold-line); }
    .stat-label { display: block; font-family: var(--font-mono); font-size: 0.72rem; text-transform: uppercase; letter-spacing: 0.08em; color: var(--stone); }
    .stat-val { display: block; margin-top: 0.35rem; font-family: var(--font-mono); font-size: 1.55rem; font-weight: 700; color: var(--gold-bright); font-variant-numeric: tabular-nums; }
    .stat-sub { display: block; margin-top: 0.25rem; font-size: 0.82rem; color: var(--parchment-dim); }
    .panel { padding: 1.5rem 1.6rem; border-radius: 1rem; background: var(--surface-core); border: 1px solid var(--hairline); margin-bottom: 1.25rem; }
    .panel h2 { font-size: 1.25rem; margin: 0 0 0.85rem; }
    table { width: 100%; border-collapse: collapse; font-family: var(--font-mono); font-size: 0.85rem; }
    th, td { padding: 0.6rem 0.5rem; border-bottom: 1px solid var(--hairline); text-align: left; }
    th { color: var(--stone); font-weight: 600; font-size: 0.74rem; text-transform: uppercase; letter-spacing: 0.06em; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .delta-up { color: var(--poe-danger); }
    .delta-down { color: var(--poe-safe); }
    .delta-flat { color: var(--stone); }
    .pulse-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.75rem; }
    .pulse-list li { display: grid; gap: 0.18rem; padding-bottom: 0.75rem; border-bottom: 1px solid var(--hairline); }
    .pulse-list li:last-child { border-bottom: 0; padding-bottom: 0; }
    .pulse-list .meta { font-size: 0.82rem; color: var(--stone); }
    .disclaimer { font-size: 0.82rem; color: var(--stone); margin-top: 0.75rem; }
    @media (max-width: 768px) { .digest-grid { grid-template-columns: 1fr; } .digest-main { padding-top: 5.5rem; } }
  </style>
</head>
<body>
  <header class="nav-dock">
    <div class="nav-island">
      <a class="brand" href="${escHtml(siteUrl)}/"><span>exile-mcp</span></a>
      <nav class="nav-links" aria-label="Primary navigation">
        <a href="${escHtml(siteUrl)}/">Home</a>
        <a href="${escHtml(siteUrl)}/blog/">Blog</a>
        <a href="feed.xml">RSS Feed</a>
        <a href="digest.json">JSON</a>
        <a href="https://discord.gg/s6dYqsBjGB" target="_blank" rel="noopener noreferrer">Discord</a>
        <a href="https://github.com/${escHtml(repo)}" target="_blank" rel="noopener noreferrer">GitHub</a>
      </nav>
    </div>
  </header>

  <main class="digest-main">
    <section class="digest-head">
      <div class="digest-meta">
        <span class="${badgeClass}">${escHtml(badgeLabel)}</span>
        <span>${escHtml(weekId)}</span>
        <span>Generated ${escHtml(generatedAt)}</span>
      </div>
      <h1>${escHtml(prose.title)}</h1>
      <p class="hero-sub">${escHtml(prose.rateLine)}</p>
    </section>

    <section class="digest-grid" aria-label="Digest highlights">
      <div class="stat-card">
        <span class="stat-label">Exchange Rate</span>
        <span class="stat-val">${escHtml(typeof market.chaosPerDiv === "number" ? `${formatNum(market.chaosPerDiv, 1)} chaos/div` : `${formatNum(market.exPerDiv)} ex/div`)}</span>
        <span class="stat-sub">Divine: ${escHtml(formatNum(market.exPerDiv))} ex · Chaos: ${escHtml(formatNum(market.exPerChaos))} ex (${escHtml(market.exPerDivSource)})</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Build Index</span>
        <span class="stat-val">${buildIndex.reachable ? escHtml(formatNum(buildIndex.buildsUpserted, 0)) : "Skipped"}</span>
        <span class="stat-sub">${buildIndex.reachable ? `${buildIndex.leaguesFound} league(s) indexed` : escHtml(buildIndex.note || "Unavailable")}</span>
      </div>
      <div class="stat-card">
        <span class="stat-label">Hot-Data Channel</span>
        <span class="stat-val">Patch ${escHtml(dataChannel.patch)}</span>
        <span class="stat-sub">${escHtml(dataChannel.source)}${dataChannel.publishedAt ? ` · ${escHtml(dataChannel.publishedAt.slice(0, 10))}` : ""}</span>
      </div>
    </section>

    <section class="panel" aria-labelledby="market-heading">
      <h2 id="market-heading">Crafting Currency Snapshot</h2>
      <p>${escHtml(prose.moversSummary)}</p>
      <table>
        <thead>
          <tr>
            <th>Currency / Omen</th>
            <th class="num">Price (chaos)</th>
            <th class="num">Price (div)</th>
            <th class="num">vs Baseline</th>
          </tr>
        </thead>
        <tbody>
          ${moverRows}
        </tbody>
      </table>
      ${market.note ? `<p class="disclaimer">Note: ${escHtml(market.note)}</p>` : ""}
    </section>

    <section class="panel" aria-labelledby="creator-heading">
      <h2 id="creator-heading">Creator Pulse (Last 7 Days)</h2>
      <p>${escHtml(prose.creatorLine)}</p>
      <ul class="pulse-list">
        ${creatorItems}
      </ul>
      ${videoItems ? `<h3 style="margin:1.25rem 0 0.65rem;font-size:1rem;">Recent 1.0 Videos</h3><ul class="pulse-list">${videoItems}</ul>` : ""}
    </section>

    <section class="panel" aria-labelledby="about-heading">
      <h2 id="about-heading">Sources &amp; Verification</h2>
      <p>${escHtml(prose.indexLine)} ${escHtml(prose.dataLine)}</p>
      <p class="disclaimer">Every generated paragraph passed <code>checkPoe2Copy()</code> (${escHtml(digest.glossaryCheck.source)}). Machine-readable output: <a href="digest.json">digest.json</a> · RSS 2.0: <a href="feed.xml">feed.xml</a>.</p>
    </section>
  </main>

  <footer class="site-footer">
    <div class="wrap footer-inner">
      <div class="footer-brand">
        <strong>exile-mcp</strong>
        <span>Independent MIT open-source project. Not affiliated with Grinding Gear Games.</span>
      </div>
      <nav class="footer-links" aria-label="Footer links">
        <a href="${escHtml(siteUrl)}/blog/">Engineering Blog</a>
        <a href="https://github.com/${escHtml(repo)}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a href="${DISCORD_URL}" target="_blank" rel="noopener noreferrer">Discord</a>
      </nav>
    </div>
  </footer>
</body>
</html>
`;
}

function renderRss(digest) {
  const { prose, generatedAt, weekId, digestUrl, siteUrl } = digest;
  const pubDate = new Date(generatedAt).toUTCString();
  const selfFeedUrl = `${siteUrl}/digest/feed.xml`;
  const guid = `urn:exile-mcp:digest:${weekId}`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>exile-mcp — PoE 2 Weekly Digest</title>
    <link>${escXml(siteUrl)}/</link>
    <atom:link href="${escXml(selfFeedUrl)}" rel="self" type="application/rss+xml"/>
    <description>Weekly Conquerors of Wraeclast 1.0.1 economy snapshot, hot-data status, and creator pulse generated by exile-mcp.</description>
    <language>en-us</language>
    <lastBuildDate>${escXml(pubDate)}</lastBuildDate>
    <item>
      <title>${escXml(prose.title)}</title>
      <link>${escXml(digestUrl)}</link>
      <guid isPermaLink="false">${escXml(guid)}</guid>
      <pubDate>${escXml(pubDate)}</pubDate>
      <description>${escXml(prose.summary)}</description>
    </item>
  </channel>
</rss>
`;
}

async function maybePostDiscord(digest, { postDiscord, dryRun }) {
  if (!postDiscord) return { posted: false, reason: "flag_not_set" };
  const webhookUrl = (process.env.DISCORD_ANNOUNCEMENTS_WEBHOOK_URL || "").trim();
  if (!webhookUrl) {
    console.log("DISCORD_ANNOUNCEMENTS_WEBHOOK_URL is unset; skipping Discord announcement.");
    return { posted: false, reason: "webhook_unset" };
  }
  if (dryRun) {
    console.log("Dry-run mode active; skipping Discord webhook POST.");
    return { posted: false, reason: "dry_run" };
  }

  let parsed;
  try {
    parsed = new URL(webhookUrl);
  } catch {
    throw new Error("DISCORD_ANNOUNCEMENTS_WEBHOOK_URL is not a valid URL.");
  }
  const allowedHosts = new Set([
    "discord.com",
    "canary.discord.com",
    "ptb.discord.com",
    "discordapp.com",
  ]);
  if (parsed.protocol !== "https:" || !allowedHosts.has(parsed.hostname) || !parsed.pathname.startsWith("/api/webhooks/")) {
    throw new Error("DISCORD_ANNOUNCEMENTS_WEBHOOK_URL must be a valid https://discord.com/api/webhooks/ URL.");
  }

  const moverFieldValue =
    digest.market.topMovers.length > 0
      ? digest.market.topMovers
          .slice(0, 4)
          .map((m) => `• **${m.name}**: ${formatPlayerPrice(m)} (${formatSignedPct(m.deltaPct)})`)
          .join("\n")
      : `Baseline reference only (${digest.market.source}).`;

  const payload = {
    embeds: [
      {
        title: digest.prose.title,
        url: digest.digestUrl,
        color: 0xd6ad60,
        description: digest.prose.rateLine,
        fields: [
          { name: "Top Shifts vs Baseline", value: moverFieldValue.slice(0, 1024), inline: false },
          { name: "Build Index", value: digest.buildIndex.reachable ? `${formatNum(digest.buildIndex.buildsUpserted, 0)} rows` : "Unavailable", inline: true },
          { name: "Data Channel", value: `Patch ${digest.dataChannel.patch} (${digest.dataChannel.source})`, inline: true },
        ],
        footer: { text: "exile-mcp · MIT open-source · GGG ToS-safe" },
        timestamp: digest.generatedAt,
      },
    ],
  };

  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "content-type": "application/json", "user-agent": "exile-mcp-weekly-digest" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`Discord webhook failed: HTTP ${res.status}`);
  }
  console.log(`Posted weekly digest embed to Discord (HTTP ${res.status}).`);
  return { posted: true, status: res.status };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const now = new Date();
  const generatedAt = now.toISOString();
  const weekId = getIsoWeekId(now);
  const baseline = loadBaselineDefaults();
  const localCatalog = loadLocalCatalogMeta();

  const [market, buildIndex, dataChannel, creators, glossary] = await Promise.all([
    fetchMarketSnapshot({ league: opts.league, dryRun: opts.dryRun, baseline }),
    fetchBuildIndexSummary({ repo: opts.repo, dryRun: opts.dryRun }),
    fetchDataChannelManifest({ repo: opts.repo, dryRun: opts.dryRun, localCatalog }),
    loadCreatorPulseSafe({ dryRun: opts.dryRun }),
    loadGlossaryChecker(),
  ]);

  const patch = dataChannel.patch || DEFAULT_PATCH;
  const prose = buildProse({
    weekId,
    league: opts.league,
    patch,
    market,
    buildIndex,
    dataChannel,
    creators,
  });

  const allCopyText = [
    prose.title,
    prose.rateLine,
    prose.moversSummary,
    prose.indexLine,
    prose.dataLine,
    prose.creatorLine,
    prose.summary,
  ].join("\n");
  const glossaryCheck = glossary.fn(allCopyText);
  if (!glossaryCheck.ok) {
    console.error("Glossary check failed on generated digest copy:", JSON.stringify(glossaryCheck.issues, null, 2));
    process.exit(1);
  }

  const digest = {
    schemaVersion: 1,
    generatedAt,
    weekId,
    patch,
    league: opts.league,
    dryRun: opts.dryRun,
    repo: opts.repo,
    siteUrl: opts.siteUrl,
    digestUrl: opts.digestUrl,
    dataSources: {
      market: market.source,
      buildIndex: buildIndex.source,
      dataChannel: dataChannel.source,
      creators: creators.source,
    },
    market,
    buildIndex,
    dataChannel,
    creators,
    prose,
    glossaryCheck: {
      ok: glossaryCheck.ok,
      source: glossary.source,
      issueCount: glossaryCheck.issues.length,
    },
  };

  const outDir = resolve(process.cwd(), opts.out);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "digest.json"), `${JSON.stringify(digest, null, 2)}\n`, "utf8");
  writeFileSync(join(outDir, "index.html"), renderHtml(digest), "utf8");
  writeFileSync(join(outDir, "feed.xml"), renderRss(digest), "utf8");

  console.log(`Wrote digest artifacts to ${outDir}: digest.json, index.html, feed.xml`);
  console.log(`Sources: market=${market.source}, buildIndex=${buildIndex.source}, dataChannel=${dataChannel.source}, creators=${creators.source}`);
  console.log(`Glossary check: ok=${glossaryCheck.ok} (${glossary.source}, ${glossaryCheck.issues.length} issues)`);

  await maybePostDiscord(digest, { postDiscord: opts.postDiscord, dryRun: opts.dryRun });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.stack || err.message : String(err));
  process.exit(1);
});
