#!/usr/bin/env node
/**
 * Syncs sanctioned PoE 2 build data into a local SQLite database
 * (`builds.sqlite`, optionally `.gz` with `--gzip`):
 *   1. Public poe.ninja PoE2 `build-index-state` league overviews (totals,
 *      ascendancy percentages, trend values) stored in `meta.league_overviews_json`.
 *   2. Curated builds from `data/builds-1.0.json` (`snapshotName: "curated_builds_1.0"`).
 *   3. Public creator YouTube Atom RSS build guides via `dist/meta/creators.js`
 *      (`snapshotName: "creator_rss_guides"`), fail-open with extracted links in
 *      `meta.creator_guides_json`.
 *   4. Optional GGG public PoE 2 ladder endpoint (`snapshotName: "ggg_ladder"`),
 *      attempted politely and skipped immediately with no bypass on 401/403/429/challenge.
 *   5. Optional poe.ninja snapshot search ONLY when `lb.version` is explicitly present.
 *
 * Strictly polite: explicit User-Agent, rate-limited delays, zero Cloudflare/auth bypass.
 *
 * Usage:
 *   node scripts/sync-ninja-builds.mjs
 *   node scripts/sync-ninja-builds.mjs --out builds.sqlite --gzip
 *   node scripts/sync-ninja-builds.mjs --league "Conquerors of Wraeclast" --ladder-limit 500 --gzip
 *   node scripts/sync-ninja-builds.mjs --no-creators
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const DIST_MODULE = resolve(ROOT, "dist", "meta", "ninjaIndex.js");
const CREATORS_DIST_MODULE = resolve(ROOT, "dist", "meta", "creators.js");
const CURATED_BUILDS_PATH = resolve(ROOT, "data", "builds-1.0.json");

if (!existsSync(DIST_MODULE)) {
  console.error("Missing compiled dist/meta/ninjaIndex.js. Run `npm run build` first.");
  process.exit(1);
}

const {
  NinjaBuildStore,
  fetchNinjaBuildIndexState,
  parseNinjaSearchResultProtobuf,
  resolveBuildsDbPath,
} = await import(new URL(`file:///${DIST_MODULE.replace(/\\/g, "/")}`).href);

const DEFAULT_USER_AGENT =
  "exile-mcp-sync/1.0 (+https://github.com/grayslawson/exile-mcp)";
const DEFAULT_LEAGUE = process.env.POE2_LEAGUE?.trim() || "Conquerors of Wraeclast";
const GGG_LEAGUE_LIST_URL = "https://api.pathofexile.com/league?type=poe2";
const GGG_LADDER_BASE_URL = "https://www.pathofexile.com/api/ladders";
const REQUEST_TIMEOUT_MS = 15_000;
const GGG_PAGE_SIZE = 50;
const GGG_MAX_RETRY_AFTER_MS = 15_000;
const GGG_MAX_RATE_LIMIT_RETRIES = 2;

function parseArgs(argv) {
  const opts = {
    outPath: undefined,
    league: DEFAULT_LEAGUE,
    maxLeagues: 1,
    rateMs: 1_000,
    ladderLimit: 500,
    creators: true,
    gzip: false,
    userAgent: DEFAULT_USER_AGENT,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--gzip") {
      opts.gzip = true;
    } else if (arg === "--no-creators") {
      opts.creators = false;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outPath = argv[++i];
    } else if (arg === "--league" && argv[i + 1]) {
      opts.league = argv[++i];
    } else if (arg === "--max-leagues" && argv[i + 1]) {
      opts.maxLeagues = Math.max(1, Math.min(10, Number.parseInt(argv[++i], 10) || 1));
    } else if (arg === "--rate-ms" && argv[i + 1]) {
      opts.rateMs = Math.max(250, Number.parseInt(argv[++i], 10) || 1_000);
    } else if (arg === "--ladder-limit" && argv[i + 1]) {
      const parsed = Number.parseInt(argv[++i], 10);
      opts.ladderLimit = Number.isFinite(parsed) ? Math.max(0, Math.min(15_000, parsed)) : 500;
    } else if (arg === "--user-agent" && argv[i + 1]) {
      opts.userAgent = argv[++i];
    }
  }
  return opts;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function normalizeSlug(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function selectTargetLeagues(leagueBuilds, preferredLeague, maxLeagues) {
  const active = leagueBuilds.filter((lb) => !lb.overview?.frozen);
  const pool = active.length > 0 ? active : leagueBuilds;
  const wantSlug = normalizeSlug(preferredLeague);

  const selected = [];
  const exact = pool.find(
    (lb) =>
      normalizeSlug(lb.leagueName) === wantSlug ||
      normalizeSlug(lb.leagueUrl) === wantSlug,
  );
  if (exact) selected.push(exact);

  const sorted = [...pool].sort(
    (a, b) => (b.overview?.total ?? 0) - (a.overview?.total ?? 0),
  );
  for (const lb of sorted) {
    if (selected.length >= maxLeagues) break;
    if (!selected.some((s) => s.leagueName === lb.leagueName)) {
      selected.push(lb);
    }
  }
  return selected.slice(0, maxLeagues);
}

function finiteOrZero(val) {
  return typeof val === "number" && Number.isFinite(val) ? val : 0;
}

function loadCuratedBuilds(leagueName, fallbackFetchedAt) {
  const warnings = [];
  if (!existsSync(CURATED_BUILDS_PATH)) {
    warnings.push(`Curated builds file not found: ${CURATED_BUILDS_PATH}`);
    return { records: [], warnings };
  }

  let parsed;
  try {
    parsed = JSON.parse(readFileSync(CURATED_BUILDS_PATH, "utf8"));
  } catch (err) {
    warnings.push(
      `Failed to parse ${CURATED_BUILDS_PATH}: ${err instanceof Error ? err.message : String(err)}`,
    );
    return { records: [], warnings };
  }

  const list = Array.isArray(parsed?.builds) ? parsed.builds : [];
  const fileTimestamp =
    typeof parsed?.generatedAt === "string" && parsed.generatedAt.trim()
      ? parsed.generatedAt.trim()
      : fallbackFetchedAt;

  const records = [];
  for (const b of list) {
    if (!b || typeof b !== "object") continue;
    const character = String(b.title ?? b.id ?? "").trim();
    const account = String(b.creator ?? b.source ?? "curated").trim() || "curated";
    if (!character) continue;

    const uniqueSet = new Set();
    if (Array.isArray(b.keyUniques)) {
      for (const u of b.keyUniques) {
        const clean = String(u || "").trim();
        if (clean) uniqueSet.add(clean);
      }
    }
    if (Array.isArray(b.uniques)) {
      for (const u of b.uniques) {
        const clean = String(u || "").trim();
        if (clean) uniqueSet.add(clean);
      }
    }

    const keystones = Array.isArray(b.keystones)
      ? b.keystones.map((k) => String(k || "").trim()).filter(Boolean)
      : [];

    records.push({
      account,
      character,
      league: leagueName,
      level: finiteOrZero(b.level),
      className: String(b.className ?? "").trim(),
      ascendancy: String(b.ascendancy ?? "").trim(),
      mainSkill: String(b.mainSkill ?? b.skill ?? "").trim(),
      dps: finiteOrZero(b.dps),
      ehp: finiteOrZero(b.ehp),
      life: finiteOrZero(b.life),
      es: finiteOrZero(b.es),
      moveSpeed: finiteOrZero(b.moveSpeed),
      uniques: [...uniqueSet],
      keystones,
      snapshotName: "curated_builds_1.0",
      fetchedAt:
        typeof b.updatedAt === "string" && b.updatedAt.trim()
          ? b.updatedAt.trim()
          : fileTimestamp,
    });
  }

  return { records, warnings };
}

function sanitizeAccountName(name) {
  const clean = String(name ?? "")
    .replace(/[\x00-\x1f\x7f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 64);
  return clean || "creator";
}

function buildCreatorCharacterKey(videoId, skill, ascendancy) {
  const rawId = String(videoId ?? "").trim();
  const safeId = rawId.replace(/[^A-Za-z0-9_-]+/g, "");
  const idPart =
    safeId && safeId.length <= 24 && safeId === rawId.replace(/\s+/g, "")
      ? safeId
      : createHash("sha256").update(rawId || `${ascendancy}:${skill}`).digest("hex").slice(0, 12);

  const label = [ascendancy, skill]
    .map((part) =>
      String(part ?? "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 20),
    )
    .filter(Boolean)
    .join("-");

  return label ? `yt-${idPart}-${label}` : `yt-${idPart}`;
}

async function fetchCreatorRssGuides(leagueName, fallbackFetchedAt) {
  const empty = {
    records: [],
    guides: [],
    fetchedAt: null,
    creatorsScanned: 0,
    creatorsSucceeded: 0,
    creatorsFailed: 0,
    videoCount: 0,
    guidesWithPob: 0,
    guidesWithLinks: 0,
    skipped: false,
    warning: null,
  };

  if (!existsSync(CREATORS_DIST_MODULE)) {
    return {
      ...empty,
      skipped: true,
      warning: `Compiled dist/meta/creators.js not found (${CREATORS_DIST_MODULE}); skipping creator RSS build guides.`,
    };
  }

  let fetchCreatorPulse;
  try {
    const mod = await import(new URL(`file:///${CREATORS_DIST_MODULE.replace(/\\/g, "/")}`).href);
    fetchCreatorPulse = mod?.fetchCreatorPulse;
  } catch (err) {
    return {
      ...empty,
      skipped: true,
      warning: `Failed to import dist/meta/creators.js: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (typeof fetchCreatorPulse !== "function") {
    return {
      ...empty,
      skipped: true,
      warning: "dist/meta/creators.js does not export fetchCreatorPulse; skipping creator RSS build guides.",
    };
  }

  let pulse;
  try {
    pulse = await fetchCreatorPulse({ days: 45, maxCreators: 30, limit: 80 });
  } catch (err) {
    return {
      ...empty,
      skipped: true,
      warning: `Creator RSS feed sync failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const videos = Array.isArray(pulse?.videos) ? pulse.videos : [];
  const records = [];
  const guides = [];
  const seenKeys = new Set();

  const NOISE_TITLE_RE =
    /patch\s*notes|patch\s*\d+\.\d+|hideout\s+only|zero\s+to\s+mirror|race\s+to\s+100|get\s+rich|get\s+strong|\[live\]|campaign\s+leveling\s+showcase|best\s+poe\s*2?\s+builds?\s+at\s+every\s+budget|this\s+armor\s+is\s+great/i;
  const cleanGuideUrl = (rawUrl) => {
    try {
      const u = new URL(String(rawUrl).trim());
      if (u.protocol !== "https:" && u.protocol !== "http:") return null;
      // Strip common copy-paste word glued onto end of YouTube description links
      if (/\/builds\/[^/]+below$/i.test(u.pathname)) {
        u.pathname = u.pathname.replace(/below$/i, "");
      }
      u.hash = "";
      return u.toString().replace(/\/+$/, "");
    } catch {
      return null;
    }
  };

  // Prefer higher-view, newer videos when deduplicating by canonical guide URL
  const rankedVideos = [...videos].sort((a, b) => {
    const viewDiff = (Number(b?.views) || 0) - (Number(a?.views) || 0);
    if (viewDiff !== 0) return viewDiff;
    return String(b?.publishedAt || "").localeCompare(String(a?.publishedAt || ""));
  });

  const seenGuideUrls = new Set();
  for (const v of rankedVideos) {
    if (!v || typeof v !== "object") continue;
    const title = String(v.title ?? "").trim();
    if (NOISE_TITLE_RE.test(title)) continue;

    const pobLinks = Array.isArray(v.pobLinks)
      ? [...new Set(v.pobLinks.map(cleanGuideUrl).filter(Boolean))]
      : [];
    const guideLinks = Array.isArray(v.guideLinks)
      ? [...new Set(v.guideLinks.map(cleanGuideUrl).filter(Boolean))]
      : [];
    const ascendancies = Array.isArray(v.ascendancies) ? v.ascendancies.map(String).filter(Boolean) : [];
    const skills = Array.isArray(v.skills) ? v.skills.map(String).filter(Boolean) : [];
    const isBuildGuide =
      (Boolean(v.isGuide) || pobLinks.length > 0 || guideLinks.length > 0) &&
      (ascendancies.length > 0 || skills.length > 0);
    if (!isBuildGuide) continue;

    const canonicalKey = guideLinks[0]
      ? `guide::${guideLinks[0].toLowerCase()}`
      : pobLinks[0]
        ? `pob::${pobLinks[0].toLowerCase()}`
        : null;
    if (canonicalKey) {
      if (seenGuideUrls.has(canonicalKey)) continue;
      seenGuideUrls.add(canonicalKey);
    }

    const ascendancy = ascendancies[0] || "";
    const mainSkill = skills[0] || title.slice(0, 60).trim();
    const account = sanitizeAccountName(v.creator);
    const character = buildCreatorCharacterKey(v.videoId || v.url || title, skills[0] || "", ascendancy);
    const dedupeKey = `${leagueName}::${account}::${character}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const publishedAt =
      typeof v.publishedAt === "string" && v.publishedAt.trim()
        ? v.publishedAt.trim()
        : fallbackFetchedAt;

    records.push({
      account,
      character,
      league: leagueName,
      level: 1,
      className: "",
      ascendancy,
      mainSkill,
      dps: 0,
      ehp: 0,
      life: 0,
      es: 0,
      moveSpeed: 0,
      uniques: [],
      keystones: [],
      snapshotName: "creator_rss_guides",
      fetchedAt: publishedAt,
    });

    guides.push({
      videoId: String(v.videoId ?? ""),
      creator: String(v.creator ?? account),
      title,
      url: String(v.url ?? ""),
      publishedAt,
      views: finiteOrZero(v.views),
      viewsPerHour: finiteOrZero(v.viewsPerHour),
      ascendancies,
      skills,
      pobLinks,
      guideLinks,
      warnings: Array.isArray(v.warnings) ? v.warnings.map(String).filter(Boolean) : [],
    });
  }

  const guidesWithPob = guides.filter((g) => g.pobLinks.length > 0).length;
  const guidesWithLinks = guides.filter((g) => g.guideLinks.length > 0).length;
  const creatorsScanned = finiteOrZero(pulse?.creatorsScanned);
  const creatorsSucceeded = finiteOrZero(pulse?.creatorsSucceeded);
  const creatorsFailed = finiteOrZero(pulse?.creatorsFailed);
  const warning =
    creatorsScanned > 0 && creatorsSucceeded === 0
      ? `All ${creatorsScanned} creator RSS feeds failed or were unreachable; skipping creator RSS build guides.`
      : null;

  return {
    records,
    guides,
    fetchedAt: typeof pulse?.fetchedAt === "string" ? pulse.fetchedAt : fallbackFetchedAt,
    creatorsScanned,
    creatorsSucceeded,
    creatorsFailed,
    videoCount: finiteOrZero(pulse?.videoCount),
    guidesWithPob,
    guidesWithLinks,
    skipped: false,
    warning,
  };
}

function isChallengeResponse(res, bodyText) {
  const cfMitigated = (res.headers.get("cf-mitigated") || "").toLowerCase();
  if (cfMitigated.includes("challenge")) return true;
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  if (ctype.includes("text/html")) {
    const sample = bodyText.slice(0, 2000).toLowerCase();
    if (
      sample.includes("just a moment") ||
      sample.includes("cf-browser-verification") ||
      sample.includes("challenge-platform") ||
      sample.includes("captcha")
    ) {
      return true;
    }
  }
  return false;
}

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return null;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.min(GGG_MAX_RETRY_AFTER_MS, Math.ceil(secs * 1000));
  }
  const dateMs = Date.parse(headerVal);
  if (Number.isFinite(dateMs)) {
    return Math.min(GGG_MAX_RETRY_AFTER_MS, Math.max(0, dateMs - Date.now()));
  }
  return null;
}

function mapGggLadderEntriesToRecords(entries, leagueName, fetchedAt) {
  const records = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const ch = entry.character && typeof entry.character === "object" ? entry.character : {};
    const acct = entry.account && typeof entry.account === "object" ? entry.account : {};
    const character = String(ch.name ?? "").trim();
    const account = String(acct.name ?? character).trim();
    if (!character) continue;

    const ascendancy = String(ch.class ?? "").trim();
    records.push({
      account: account || character,
      character,
      league: leagueName,
      level: finiteOrZero(ch.level),
      className: String(ch.baseClass ?? "").trim(),
      ascendancy,
      mainSkill: "",
      dps: 0,
      ehp: 0,
      life: 0,
      es: 0,
      moveSpeed: 0,
      uniques: [],
      keystones: [],
      snapshotName: "ggg_ladder",
      fetchedAt,
    });
  }
  return records;
}

async function fetchGggLadderBuilds(leagueName, { userAgent, rateMs, ladderLimit, fetchedAt }) {
  if (ladderLimit <= 0) {
    return {
      records: [],
      url: GGG_LEAGUE_LIST_URL,
      status: null,
      skipped: true,
      warning: "GGG ladder ingestion skipped (--ladder-limit 0).",
    };
  }

  const politeDelayMs = Math.max(1_000, rateMs);
  let probeRes;
  let probeText = "";
  try {
    probeRes = await fetch(GGG_LEAGUE_LIST_URL, {
      headers: {
        accept: "application/json",
        "user-agent": userAgent,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    probeText = await probeRes.text();
  } catch (err) {
    const warning = `GGG public PoE 2 league probe failed (${GGG_LEAGUE_LIST_URL}): ${err instanceof Error ? err.message : String(err)}`;
    return { records: [], url: GGG_LEAGUE_LIST_URL, status: 0, skipped: true, warning };
  }

  if (
    probeRes.status === 401 ||
    probeRes.status === 403 ||
    probeRes.status === 429 ||
    isChallengeResponse(probeRes, probeText)
  ) {
    const reason = isChallengeResponse(probeRes, probeText)
      ? "challenge/CAPTCHA detected"
      : "unauthenticated request blocked";
    const warning = `GGG public PoE 2 endpoint ${GGG_LEAGUE_LIST_URL} returned HTTP ${probeRes.status} (${reason}); stopping immediately with zero bypass and skipping GGG ladder ingestion.`;
    return {
      records: [],
      url: GGG_LEAGUE_LIST_URL,
      status: probeRes.status,
      skipped: true,
      warning,
    };
  }

  if (!probeRes.ok) {
    const warning = `GGG public PoE 2 endpoint ${GGG_LEAGUE_LIST_URL} returned HTTP ${probeRes.status}; skipping GGG ladder ingestion.`;
    return {
      records: [],
      url: GGG_LEAGUE_LIST_URL,
      status: probeRes.status,
      skipped: true,
      warning,
    };
  }

  let leaguePayload;
  try {
    leaguePayload = JSON.parse(probeText);
  } catch {
    const warning = `GGG public PoE 2 endpoint ${GGG_LEAGUE_LIST_URL} returned non-JSON body; skipping GGG ladder ingestion.`;
    return {
      records: [],
      url: GGG_LEAGUE_LIST_URL,
      status: probeRes.status,
      skipped: true,
      warning,
    };
  }

  const available = Array.isArray(leaguePayload?.leagues)
    ? leaguePayload.leagues
    : Array.isArray(leaguePayload)
      ? leaguePayload
      : [];
  const wantSlug = normalizeSlug(leagueName);
  const matchedLeague = available.find((l) => normalizeSlug(l?.id ?? l?.name) === wantSlug);
  const targetId = String(matchedLeague?.id ?? matchedLeague?.name ?? leagueName).trim();

  const records = [];
  let offset = 0;
  let lastStatus = probeRes.status;
  let warnings = [];

  while (records.length < ladderLimit) {
    await sleep(politeDelayMs);
    const limit = Math.min(GGG_PAGE_SIZE, ladderLimit - records.length);
    const url = `${GGG_LADDER_BASE_URL}?offset=${offset}&limit=${limit}&type=league&id=${encodeURIComponent(targetId)}`;

    let pageRes;
    let pageText = "";
    let rateRetries = 0;
    while (true) {
      try {
        pageRes = await fetch(url, {
          headers: {
            accept: "application/json",
            "user-agent": userAgent,
          },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        pageText = await pageRes.text();
        lastStatus = pageRes.status;
      } catch (err) {
        warnings.push(`GGG ladder page offset=${offset} failed: ${err instanceof Error ? err.message : String(err)}`);
        pageRes = null;
        break;
      }

      if (pageRes.status === 429 && rateRetries < GGG_MAX_RATE_LIMIT_RETRIES) {
        rateRetries++;
        const waitMs = parseRetryAfterMs(pageRes.headers.get("retry-after")) ?? politeDelayMs * (rateRetries + 1);
        warnings.push(`GGG ladder HTTP 429 at offset=${offset}; backing off ${waitMs}ms (retry ${rateRetries}/${GGG_MAX_RATE_LIMIT_RETRIES}).`);
        await sleep(waitMs);
        continue;
      }
      break;
    }

    if (!pageRes) break;

    if (
      pageRes.status === 401 ||
      pageRes.status === 403 ||
      pageRes.status === 429 ||
      isChallengeResponse(pageRes, pageText)
    ) {
      warnings.push(
        `GGG ladder ${url} returned HTTP ${pageRes.status}; stopping pagination immediately with zero bypass.`,
      );
      break;
    }

    if (!pageRes.ok) {
      warnings.push(`GGG ladder ${url} returned HTTP ${pageRes.status}; stopping pagination.`);
      break;
    }

    let data;
    try {
      data = JSON.parse(pageText);
    } catch {
      warnings.push(`GGG ladder ${url} returned non-JSON body; stopping pagination.`);
      break;
    }

    const entries = Array.isArray(data?.entries) ? data.entries : [];
    if (entries.length === 0) break;

    records.push(...mapGggLadderEntriesToRecords(entries, targetId, fetchedAt));
    offset += entries.length;
    if (entries.length < limit) break;
    if (typeof data?.total === "number" && offset >= data.total) break;
  }

  return {
    records,
    url: `${GGG_LADDER_BASE_URL}?type=league&id=${encodeURIComponent(targetId)}`,
    status: lastStatus,
    skipped: false,
    warning: warnings.length > 0 ? warnings.join(" ") : null,
  };
}

function mapJsonCharactersToRecords(raw, leagueName, snapshotName, fetchedAt) {
  const list = Array.isArray(raw?.characters)
    ? raw.characters
    : Array.isArray(raw?.builds)
      ? raw.builds
      : [];

  const records = [];
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const character = String(row.name ?? row.character ?? "").trim();
    const account = String(row.account ?? row.accountName ?? character).trim();
    if (!character && !account) continue;
    records.push({
      account: account || character,
      character: character || account,
      league: leagueName,
      level: finiteOrZero(row.level),
      className: String(row.class ?? row.className ?? ""),
      ascendancy: String(row.ascendancy ?? row.ascendancyClass ?? row.class ?? ""),
      mainSkill: String(row.mainSkill ?? row.skills?.[0] ?? ""),
      dps: finiteOrZero(row.dps),
      ehp: finiteOrZero(row.ehp),
      life: finiteOrZero(row.life),
      es: finiteOrZero(row.es),
      moveSpeed: finiteOrZero(row.moveSpeed),
      uniques: Array.isArray(row.uniques) ? row.uniques.map(String) : [],
      keystones: Array.isArray(row.keystones) ? row.keystones.map(String) : [],
      snapshotName,
      fetchedAt,
    });
  }
  return records;
}

async function fetchOptionalNinjaSnapshotBuilds(lb, { userAgent, rateMs, fetchedAt }) {
  const warnings = [];
  if (!lb.version || !lb.snapshotName) {
    const msg = `poe.ninja build-index-state omitted version/snapshotName for "${lb.leagueName}"; skipping snapshot character search (overview stats and ascendancy percentages captured).`;
    warnings.push(msg);
    console.error(`[sync-ninja-builds] WARNING: ${msg}`);
    return { records: [], sourceUrl: null, warnings };
  }

  const url = `https://poe.ninja/poe2/api/builds/${encodeURIComponent(lb.version)}/search?overview=${encodeURIComponent(lb.snapshotName)}&type=exp`;
  await sleep(rateMs);
  let res;
  try {
    res = await fetch(url, {
      headers: {
        accept: "application/json, application/x-protobuf",
        "user-agent": userAgent,
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    warnings.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
    return { records: [], sourceUrl: null, warnings };
  }

  if (!res.ok) {
    warnings.push(`${url}: HTTP ${res.status}`);
    return { records: [], sourceUrl: null, warnings };
  }

  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  const buf = new Uint8Array(await res.arrayBuffer());
  if (
    ctype.includes("protobuf") ||
    ctype.includes("octet-stream") ||
    (buf.length >= 4 &&
      buf[0] === 0x4e &&
      buf[1] === 0x44 &&
      buf[2] === 0x49 &&
      buf[3] === 0x43)
  ) {
    const decoded = parseNinjaSearchResultProtobuf(buf, {
      league: lb.leagueName,
      snapshotName: lb.snapshotName,
      fetchedAt,
    });
    if (decoded.warning) warnings.push(`${url}: ${decoded.warning}`);
    if (decoded.builds.length > 0) {
      return { records: decoded.builds, sourceUrl: url, warnings };
    }
    return { records: [], sourceUrl: null, warnings };
  }

  try {
    const json = JSON.parse(Buffer.from(buf).toString("utf8"));
    const records = mapJsonCharactersToRecords(
      json,
      lb.leagueName,
      lb.snapshotName,
      fetchedAt,
    );
    if (records.length > 0) {
      return { records, sourceUrl: url, warnings };
    }
    warnings.push(`${url}: 200 OK with 0 character rows`);
  } catch (err) {
    warnings.push(`${url}: JSON parse error (${err instanceof Error ? err.message : String(err)})`);
  }

  return { records: [], sourceUrl: null, warnings };
}

function buildLeagueOverviews(targets) {
  return targets.map((lb) => ({
    leagueName: lb.leagueName,
    leagueUrl: lb.leagueUrl,
    snapshotName: lb.snapshotName ?? null,
    version: lb.version ?? null,
    total: lb.overview?.total ?? null,
    hardcore: lb.overview?.hardcore ?? false,
    frozen: lb.overview?.frozen ?? false,
    status: lb.overview?.status ?? null,
    category: lb.overview?.category ?? null,
    statisticsCount: lb.overview?.statistics?.length ?? 0,
    statistics: Array.isArray(lb.overview?.statistics)
      ? lb.overview.statistics.map((s) => ({
          ...(s.class !== undefined ? { class: s.class } : {}),
          ...(s.ascendancy !== undefined ? { ascendancy: s.ascendancy } : {}),
          ...(s.count !== undefined ? { count: s.count } : {}),
          ...(s.percentage !== undefined ? { percentage: s.percentage } : {}),
          ...(s.trend !== undefined ? { trend: s.trend } : {}),
        }))
      : [],
  }));
}

function writeGzipAtomic(srcPath, gzPath) {
  mkdirSync(dirname(gzPath), { recursive: true });
  const tmpPath = `${gzPath}.tmp.${process.pid}.${Date.now()}`;
  try {
    const compressed = gzipSync(readFileSync(srcPath), { level: 9 });
    writeFileSync(tmpPath, compressed);
    renameSync(tmpPath, gzPath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dbPath = resolveBuildsDbPath(opts.outPath);
  const warnings = [];

  const indexState = await fetchNinjaBuildIndexState({
    userAgent: opts.userAgent,
  });

  if (indexState.warning) {
    warnings.push(indexState.warning);
    console.error(`[sync-ninja-builds] WARNING: ${indexState.warning}`);
  }

  const poeNinjaReachable = indexState.leagueBuilds.length > 0;
  const targets = poeNinjaReachable
    ? selectTargetLeagues(indexState.leagueBuilds, opts.league, opts.maxLeagues)
    : [];
  const primaryLeague = targets[0]?.leagueName ?? opts.league;
  const leagueOverviews = buildLeagueOverviews(targets);

  const store = new NinjaBuildStore({ dbPath });
  let closed = false;
  let totalUpserted = 0;
  const countsBySource = {};

  try {
    if (poeNinjaReachable) {
      store.setMeta("build_index_fetched_at", indexState.fetchedAt);
      store.setMeta("build_index_source", indexState.source);
      store.setMeta("active_league", primaryLeague);
      store.setMeta("league_overviews_json", JSON.stringify(leagueOverviews));
    }

    // 1. Seed curated PoE 2 1.0 builds from data/builds-1.0.json
    const curated = loadCuratedBuilds(primaryLeague, indexState.fetchedAt);
    warnings.push(...curated.warnings);
    if (curated.records.length > 0) {
      const res = store.upsertBuilds(curated.records);
      totalUpserted += res.upserted;
      countsBySource["curated_builds_1.0"] = (countsBySource["curated_builds_1.0"] ?? 0) + res.upserted;
    } else {
      countsBySource["curated_builds_1.0"] = 0;
    }

    // 2. Public creator YouTube Atom RSS build guides (fail-open; zero fake stats)
    let creatorRss = {
      records: [],
      guides: [],
      fetchedAt: null,
      creatorsScanned: 0,
      creatorsSucceeded: 0,
      creatorsFailed: 0,
      videoCount: 0,
      guidesWithPob: 0,
      guidesWithLinks: 0,
      skipped: true,
      warning: "Creator RSS build guide ingestion skipped (--no-creators).",
    };
    if (opts.creators) {
      creatorRss = await fetchCreatorRssGuides(primaryLeague, indexState.fetchedAt);
    }
    if (creatorRss.warning) {
      warnings.push(creatorRss.warning);
      console.error(`[sync-ninja-builds] WARNING: ${creatorRss.warning}`);
    }
    if (creatorRss.records.length > 0) {
      const res = store.upsertBuilds(creatorRss.records);
      totalUpserted += res.upserted;
      countsBySource.creator_rss_guides = (countsBySource.creator_rss_guides ?? 0) + res.upserted;
      store.setMeta("creator_guides_json", JSON.stringify(creatorRss.guides));
      if (creatorRss.fetchedAt) {
        store.setMeta("creator_guides_fetched_at", creatorRss.fetchedAt);
      }
    } else {
      countsBySource.creator_rss_guides = 0;
    }

    // 3. Politely probe GGG public PoE 2 ladder endpoint (zero bypass on 401/403/429/challenge)
    const ggg = await fetchGggLadderBuilds(primaryLeague, {
      userAgent: opts.userAgent,
      rateMs: opts.rateMs,
      ladderLimit: opts.ladderLimit,
      fetchedAt: indexState.fetchedAt,
    });
    if (ggg.warning) {
      warnings.push(ggg.warning);
      console.error(`[sync-ninja-builds] WARNING: ${ggg.warning}`);
    }
    if (ggg.records.length > 0) {
      const res = store.upsertBuilds(ggg.records);
      totalUpserted += res.upserted;
      countsBySource.ggg_ladder = (countsBySource.ggg_ladder ?? 0) + res.upserted;
    } else {
      countsBySource.ggg_ladder = 0;
    }

    // 3. Optional poe.ninja snapshot character search (only if lb.version is ever provided)
    let ninjaCharRows = 0;
    for (const lb of targets) {
      const snap = await fetchOptionalNinjaSnapshotBuilds(lb, {
        userAgent: opts.userAgent,
        rateMs: opts.rateMs,
        fetchedAt: indexState.fetchedAt,
      });
      warnings.push(...snap.warnings);
      if (snap.records.length > 0) {
        const res = store.upsertBuilds(snap.records);
        totalUpserted += res.upserted;
        ninjaCharRows += res.upserted;
      }
    }
    if (ninjaCharRows > 0) {
      countsBySource.poe_ninja = ninjaCharRows;
    }

    const stats = store.getStats();

    if (typeof store.prepareForExport === "function") {
      store.prepareForExport();
      store.close();
      closed = true;
    } else {
      store.close();
      closed = true;
      if (existsSync(dbPath)) {
        const exportDb = new DatabaseSync(dbPath);
        try {
          exportDb.exec("PRAGMA wal_checkpoint(TRUNCATE);");
          exportDb.exec("PRAGMA journal_mode = DELETE;");
        } finally {
          exportDb.close();
        }
      }
    }

    let gzipPath = null;
    if (opts.gzip && totalUpserted > 0 && stats.count > 0) {
      gzipPath = `${dbPath}.gz`;
      writeGzipAtomic(dbPath, gzipPath);
    }

    console.log(
      JSON.stringify(
        {
          ok: totalUpserted > 0,
          reachable: poeNinjaReachable,
          skipped: totalUpserted === 0,
          league: primaryLeague,
          snapshotName: targets[0]?.snapshotName ?? null,
          leaguesFound: indexState.leagueBuilds.length,
          leaguesSynced: targets.map((t) => ({
            leagueName: t.leagueName,
            leagueUrl: t.leagueUrl,
            snapshotName: t.snapshotName,
            totalCharacters: t.overview?.total ?? 0,
          })),
          leagueOverviews,
          buildsUpserted: totalUpserted,
          countsBySource,
          creatorGuidesWithPob: creatorRss.guidesWithPob,
          creatorGuidesWithLinks: creatorRss.guidesWithLinks,
          creatorRss: {
            skipped: creatorRss.skipped,
            creatorsScanned: creatorRss.creatorsScanned,
            creatorsSucceeded: creatorRss.creatorsSucceeded,
            creatorsFailed: creatorRss.creatorsFailed,
            videoCount: creatorRss.videoCount,
            rows: creatorRss.records.length,
            guidesWithPob: creatorRss.guidesWithPob,
            guidesWithLinks: creatorRss.guidesWithLinks,
            warning: creatorRss.warning,
          },
          gggLadder: {
            url: ggg.url,
            status: ggg.status,
            skipped: ggg.skipped,
            rows: ggg.records.length,
            warning: ggg.warning,
          },
          dbPath,
          gzipPath,
          stats,
          warnings,
        },
        null,
        2,
      ),
    );
  } finally {
    if (!closed) store.close();
  }
}

await main();
