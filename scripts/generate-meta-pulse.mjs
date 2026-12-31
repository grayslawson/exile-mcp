#!/usr/bin/env node
/**
 * Automated poe.ninja + poe2scout Meta-Pulse Pipeline for exile-mcp (exilemcp.com).
 *
 * Fetches sanctioned public data (zero Cloudflare/auth bypass):
 *   1. poe.ninja PoE 2 `build-index-state` league overviews (total characters,
 *      top 10 ascendancy shares, and poe.ninja trend indicators across Trade SC,
 *      SSF, HC, and HC SSF Conquerors of Wraeclast).
 *   2. poe2scout `Currencies/ByCategory` live medians (`currency`, `ritual`,
 *      `fragments`, `essences`) with automatic fallback to
 *      `website/public/data/live-prices.json`.
 *   3. Curated PoE 2 1.0 skill/guide index from `data/builds-1.0.json` (plus
 *      optional synced `builds.sqlite` rows if `--builds-db` or default file is
 *      present) — never fabricating character-level skill percentages.
 *
 * Persists rolling daily snapshots to `data/ninja-meta-history.json` so every
 * run after the initial baseline computes exact percentage-point (pp) and
 * percent (%) deltas against the prior distinct day.
 *
 * Emits a zero-AI-slop, obsidian-and-gold static HTML article at:
 *   `website/public/blog/poe2-meta-pulse-1-0-1/index.html`
 *
 * Pure Node.js 24+ built-ins only.
 *
 * Usage:
 *   node scripts/generate-meta-pulse.mjs
 *   node scripts/generate-meta-pulse.mjs --json
 *   node scripts/generate-meta-pulse.mjs --offline --no-write-history
 *   node scripts/generate-meta-pulse.mjs --ninja-file snap.json --prices-file prices.json
 */
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const DEFAULT_HISTORY_PATH = resolve(ROOT, "data", "ninja-meta-history.json");
const DEFAULT_OUT_PATH = resolve(ROOT, "website", "public", "blog", "poe2-meta-pulse-1-0-1", "index.html");
const DEFAULT_LIVE_PRICES_PATH = resolve(ROOT, "website", "public", "data", "live-prices.json");
const DEFAULT_CURATED_BUILDS_PATH = resolve(ROOT, "data", "builds-1.0.json");
const DEFAULT_USER_AGENT = "exile-mcp-meta-pulse/1.0 (+https://github.com/grayslawson/exile-mcp)";
const DEFAULT_LEAGUE = process.env.POE2_LEAGUE?.trim() || "Conquerors of Wraeclast";
const DEFAULT_PATCH = "1.0.1";
const PUBLISHED_DATE = "2026-12-31";
const CANONICAL_URL = "https://exilemcp.com/blog/poe2-meta-pulse-1-0-1/";
const REQUEST_TIMEOUT_MS = 15_000;
const MAX_HISTORY_SNAPSHOTS = 90;
const NINJA_BUILD_INDEX_URL = "https://poe.ninja/poe2/api/data/build-index-state";
const SCOUT_CATEGORIES = ["currency", "ritual", "fragments", "essences"];

/**
 * Explicit allowlist watchlist of live PoE 2 1.0.1 economy items.
 * Never includes removed PoE 1 / Early Access items (Omen of Corruption,
 * Omen of Recombination, Omen of Chaotic Rarity/Quantity/Monsters/Effectiveness,
 * Orb of Alteration, Orb of Scouring, Orb of Regret, Chromatic Orb, Blessed Orb,
 * Expedition Recombinator, Crafting Bench).
 */
const WATCHLIST_BY_CATEGORY = {
  currency: [
    "Mirror of Kalandra",
    "Hinekora's Lock",
    "Divine Orb",
    "Fracturing Orb",
    "Perfect Chaos Orb",
    "Perfect Exalted Orb",
    "Greater Chaos Orb",
    "Greater Exalted Orb",
    "Orb of Annulment",
    "Chaos Orb",
    "Vaal Orb",
    "Orb of Chance",
    "Regal Orb",
  ],
  ritual: [
    "Omen of Whittling",
    "Omen of Light",
    "Omen of Abyssal Echoes",
    "Omen of Greater Exaltation",
    "Omen of Sinistral Annulment",
    "Omen of Dextral Annulment",
    "Omen of Sinistral Exaltation",
    "Omen of Dextral Exaltation",
    "Omen of Catalysing Exaltation",
    "Omen of Sinistral Crystallisation",
    "Omen of Dextral Crystallisation",
    "Omen of the Hunt",
  ],
  fragments: [
    "Azmeri Reliquary Key",
    "Simulacrum",
    "Breachlord Sac",
    "Origin Core",
    "Ancient Crisis Fragment",
    "Faded Crisis Fragment",
    "Weathered Crisis Fragment",
    "Kulemak's Invitation",
    "An Audience with the King",
    "Breachstone",
  ],
  essences: [
    "Essence of Horror",
    "Essence of Hysteria",
    "Essence of Insanity",
    "Essence of the Breach",
    "Lesser Essence of the Infinite",
    "Lesser Essence of Seeking",
  ],
};

const WATCHLIST_SET = new Set(Object.values(WATCHLIST_BY_CATEGORY).flat());

const REMOVED_ITEMS_BLOCKLIST = new Set([
  "omen of corruption",
  "omen of recombination",
  "omen of chaotic rarity",
  "omen of chaotic quantity",
  "omen of chaotic monsters",
  "omen of chaotic effectiveness",
  "expedition recombinator",
  "orb of alteration",
  "orb of scouring",
  "orb of regret",
  "chromatic orb",
  "blessed orb",
  "crafting bench",
]);

/** Verified static build guides under `website/public/builds/<slug>/`. */
const ASCENDANCY_GUIDE_LINKS = {
  "Acolyte of Chayula": { href: "/builds/acolyte-of-decay-chayula/", label: "Acolyte of Decay Guide" },
  Infiltrator: { href: "/builds/freezing-trap-infiltrator/", label: "Freezing Trap Guide" },
  Titan: { href: "/builds/shield-wall-titan/", label: "Shield Wall Titan Guide" },
  Stormweaver: { href: "/builds/arc-stormweaver/", label: "Arc Stormweaver Guide" },
  "Blood Mage": { href: "/builds/doom-toads-bloodmage/", label: "Doom Toads Guide" },
  Duelist: { href: "/builds/eviscerate-duelist/", label: "Eviscerate Duelist Guide" },
  Amazon: { href: "/builds/lightning-spear-amazon/", label: "Lightning Spear Guide" },
  Witchhunter: { href: "/builds/permafrost-bolt-witchhunter/", label: "Permafrost Bolt Guide" },
  Oracle: { href: "/builds/plant-oracle-druid/", label: "Plant Oracle Guide" },
  Pathfinder: { href: "/builds/poisonburst-pathfinder/", label: "Poisonburst Guide" },
  Shaman: { href: "/builds/radiance-shaman/", label: "Radiance Shaman Guide" },
};

const BRACKET_META = [
  { key: "trade-sc", match: (l) => !l.hardcore && !/ssf/i.test(l.leagueName) && !/standard/i.test(l.leagueName), label: "Trade SC", short: "SC" },
  { key: "ssf", match: (l) => !l.hardcore && /ssf/i.test(l.leagueName), label: "SSF", short: "SSF" },
  { key: "hc", match: (l) => l.hardcore && !/ssf/i.test(l.leagueName), label: "Hardcore", short: "HC" },
  { key: "hc-ssf", match: (l) => l.hardcore && /ssf/i.test(l.leagueName), label: "HC SSF", short: "HCSSF" },
];

/** Mirrors player-natural PoE 2 glossary rules from `src/knowledge/glossary.ts`. */
const BANNED_GLOSSARY_RULES = [
  { rule: "the-divine", re: /\bthe divines?\b(?!\s+(?:orb|crown|ledger|ire))/gi },
  { rule: "against-the-currency", re: /\bagainst (?:the )?(?:divine|exalt|exalted|chaos)(?: orbs?)?\b/gi },
  { rule: "the-exalt", re: /\bthe (?:Exalt|Exalted|Chaos)\b(?!\s+Orb)/g },
  { rule: "capitalised-plural", re: new RegExp("(?<!(^\\s*|[.!?]\\s+|[\\x22\\x27\\x60>]))\\b(Div" + "ines|Ex" + "alts)\\b", "g") },
  { rule: "capitalised-exalted", re: new RegExp("(?<!(^\\s*|[.!?]\\s+|[\\x22\\x27\\x60>]|Greater\\s+|Perfect\\s+))\\bExalted\\b(?!\\s+Orb)", "g") },
  { rule: "per-divine", re: /\b(?:exalts?|exalted orbs?|ex) per (?:a )?divine\b/gi },
  { rule: "full-name-amount", re: /(\d(?:\.\d+)?(?: to \d[\d.,]*)?\s+(?:Divine|Exalted|Chaos) Orbs?)\b/g },
  { rule: "unit-divine", re: /\d\s+(?:Divine|Exalted)\b(?!\s+Orb)/g },
  { rule: "named-market", re: /\b(?:Exalted|Divine|Chaos)(?: Orb)? (?:market|markets)\b/g },
  { rule: "annulment-orb", re: /\b(?:Annulment|Alchemy|Transmutation|Augmentation) Orbs?\b/g },
];

function parseArgs(argv) {
  const opts = {
    league: DEFAULT_LEAGUE,
    historyPath: DEFAULT_HISTORY_PATH,
    outPath: DEFAULT_OUT_PATH,
    pricesFile: DEFAULT_LIVE_PRICES_PATH,
    ninjaFile: null,
    buildsDb: null,
    offline: false,
    writeHistory: true,
    json: false,
    userAgent: DEFAULT_USER_AGENT,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--offline") opts.offline = true;
    else if (arg === "--no-write-history") opts.writeHistory = false;
    else if (arg === "--json") opts.json = true;
    else if (arg === "--league" && argv[i + 1]) opts.league = argv[++i];
    else if (arg === "--history" && argv[i + 1]) opts.historyPath = resolve(argv[++i]);
    else if (arg === "--out" && argv[i + 1]) opts.outPath = resolve(argv[++i]);
    else if (arg === "--prices-file" && argv[i + 1]) opts.pricesFile = resolve(argv[++i]);
    else if (arg === "--ninja-file" && argv[i + 1]) opts.ninjaFile = resolve(argv[++i]);
    else if (arg === "--builds-db" && argv[i + 1]) opts.buildsDb = resolve(argv[++i]);
    else if (arg === "--user-agent" && argv[i + 1]) opts.userAgent = argv[++i];
  }
  return opts;
}

function round(n, decimals = 2) {
  const p = 10 ** decimals;
  return Math.round(Number(n) * p) / p;
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function fmtInt(n) {
  return Number.isFinite(n) ? Math.round(n).toLocaleString("en-US") : "—";
}

function fmtEx(n) {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 10_000) return `${Math.round(n).toLocaleString("en-US")} ex`;
  if (n >= 100) return `${n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} ex`;
  if (n >= 1) return `${round(n, 2)} ex`;
  return `${round(n, 3)} ex`;
}

function fmtDiv(n) {
  if (!Number.isFinite(n) || n <= 0) return "—";
  if (n >= 100) return `${Math.round(n).toLocaleString("en-US")} div`;
  if (n >= 10) return `${n.toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} div`;
  return `${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} div`;
}

function fmtPct(n, digits = 2) {
  return Number.isFinite(n) ? `${n.toFixed(digits)}%` : "—";
}

function fmtSigned(n, unit = "", digits = 2) {
  if (!Number.isFinite(n)) return "—";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(digits)}${unit}`;
}

function writeFileAtomic(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  try {
    writeFileSync(tmpPath, content, "utf8");
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function readJsonIfExists(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function normalizeSlug(s) {
  return String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

function isChallengeHtml(res, bodyText) {
  const cfMitigated = (res.headers.get("cf-mitigated") || "").toLowerCase();
  if (cfMitigated.includes("challenge")) return true;
  const ctype = (res.headers.get("content-type") || "").toLowerCase();
  if (ctype.includes("text/html")) {
    const sample = bodyText.slice(0, 1500).toLowerCase();
    return (
      sample.includes("just a moment") ||
      sample.includes("challenge-platform") ||
      sample.includes("captcha")
    );
  }
  return false;
}

function parseNinjaLeagueOverviews(payload, baseLeagueName) {
  const list = Array.isArray(payload?.leagueBuilds) ? payload.leagueBuilds : [];
  const baseNorm = normalizeSlug(baseLeagueName);
  const matched = list.filter((lb) => {
    const nameNorm = normalizeSlug(lb?.leagueName);
    const urlNorm = normalizeSlug(lb?.leagueUrl);
    if (!lb || lb.frozen) return false;
    if (!Array.isArray(lb.statistics) || lb.statistics.length === 0) return false;
    return nameNorm.includes(baseNorm) || urlNorm.includes(baseNorm);
  });

  const leagues = {};
  for (const b of BRACKET_META) {
    const hit = matched.find((lb) => b.match(lb));
    if (!hit) continue;
    const stats = hit.statistics
      .map((s) => ({
        ascendancy: String(s.ascendancy ?? s.class ?? "").trim(),
        percentage: round(Number(s.percentage ?? 0), 3),
        trend: Number(s.trend ?? 0),
        ...(Number.isFinite(Number(s.count)) ? { count: Number(s.count) } : {}),
      }))
      .filter((s) => s.ascendancy && Number.isFinite(s.percentage))
      .sort((a, b2) => b2.percentage - a.percentage);

    leagues[b.key] = {
      bracketKey: b.key,
      label: b.label,
      short: b.short,
      leagueName: String(hit.leagueName ?? ""),
      leagueUrl: String(hit.leagueUrl ?? ""),
      total: Number(hit.total ?? 0),
      hardcore: Boolean(hit.hardcore),
      ascendancies: stats,
    };
  }
  return leagues;
}

async function fetchNinjaOverviews(opts, history) {
  if (opts.ninjaFile) {
    const raw = readJsonIfExists(opts.ninjaFile);
    if (!raw) throw new Error(`Failed to read --ninja-file: ${opts.ninjaFile}`);
    const leagues = parseNinjaLeagueOverviews(raw, opts.league);
    if (Object.keys(leagues).length === 0) {
      throw new Error(`No matching "${opts.league}" league statistics found in ${opts.ninjaFile}`);
    }
    return { leagues, source: `file:${opts.ninjaFile}`, warnings: [] };
  }

  const warnings = [];
  if (!opts.offline) {
    try {
      const res = await fetch(NINJA_BUILD_INDEX_URL, {
        headers: {
          accept: "application/json",
          "user-agent": opts.userAgent,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const text = await res.text();
      if (!res.ok || isChallengeHtml(res, text)) {
        warnings.push(`poe.ninja returned HTTP ${res.status}; falling back to latest history snapshot.`);
      } else {
        const json = JSON.parse(text);
        const leagues = parseNinjaLeagueOverviews(json, opts.league);
        if (Object.keys(leagues).length > 0) {
          return { leagues, source: "poe.ninja", warnings };
        }
        warnings.push(`poe.ninja response contained 0 matching "${opts.league}" brackets; falling back to history.`);
      }
    } catch (err) {
      warnings.push(`poe.ninja fetch failed (${err instanceof Error ? err.message : String(err)}); falling back to history.`);
    }
  }

  const latest = history.snapshots.at(-1);
  if (latest?.leagues && Object.keys(latest.leagues).length > 0) {
    return { leagues: latest.leagues, source: "history-fallback", warnings };
  }
  throw new Error(`Unable to obtain poe.ninja overview data (${warnings.join(" ") || "offline with empty history"}).`);
}

function normalizeSnapshotPrices(raw) {
  const prices = raw?.prices && typeof raw.prices === "object" ? raw.prices : {};
  const currencies = {};
  let exPerDiv = Number(raw?.exPerDiv ?? 0);
  if ((!Number.isFinite(exPerDiv) || exPerDiv <= 0) && Number(prices["Divine Orb"]?.ex) > 0) {
    exPerDiv = Number(prices["Divine Orb"].ex);
  }
  for (const [name, row] of Object.entries(prices)) {
    const cleanName = String(name).trim();
    if (!cleanName || REMOVED_ITEMS_BLOCKLIST.has(cleanName.toLowerCase())) continue;
    const ex = Number(row?.ex ?? 0);
    if (!Number.isFinite(ex) || ex <= 0) continue;
    const category = String(row?.category ?? "currency").toLowerCase();
    const div = exPerDiv > 0 ? round(ex / exPerDiv, 4) : Number(row?.div ?? 0);
    currencies[cleanName] = { ex: round(ex, 4), div, category };
  }
  return { exPerDiv: round(exPerDiv, 2), currencies };
}

async function fetchEconomySnapshot(opts, history) {
  const warnings = [];
  if (!opts.offline) {
    const fetched = new Map();
    let anyOk = false;
    for (const cat of SCOUT_CATEGORIES) {
      const url = new URL(
        `https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(opts.league)}/Currencies/ByCategory`,
      );
      url.searchParams.set("category", cat);
      url.searchParams.set("page", "1");
      url.searchParams.set("perPage", "60");
      url.searchParams.set("referenceCurrency", "exalted");
      try {
        const res = await fetch(url.toString(), {
          headers: { accept: "application/json", "user-agent": opts.userAgent },
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if (!res.ok) {
          warnings.push(`poe2scout ${cat} returned HTTP ${res.status}.`);
          continue;
        }
        const raw = await res.json();
        const items = Array.isArray(raw)
          ? raw
          : Array.isArray(raw?.Items)
            ? raw.Items
            : Array.isArray(raw?.items)
              ? raw.items
              : [];
        for (const row of items) {
          const name = String(row?.Text ?? row?.text ?? row?.Name ?? row?.name ?? "").trim();
          const ex = Number(row?.CurrentPrice ?? row?.currentPrice ?? row?.Price ?? row?.price);
          if (!name || !Number.isFinite(ex) || ex <= 0) continue;
          if (REMOVED_ITEMS_BLOCKLIST.has(name.toLowerCase())) continue;
          if (!WATCHLIST_SET.has(name)) continue;
          fetched.set(name, { ex: round(ex, 4), category: cat });
          anyOk = true;
        }
      } catch (err) {
        warnings.push(`poe2scout ${cat} fetch failed (${err instanceof Error ? err.message : String(err)}).`);
      }
    }

    if (anyOk && fetched.size > 0) {
      let exPerDiv = Number(fetched.get("Divine Orb")?.ex ?? 0);
      if (!Number.isFinite(exPerDiv) || exPerDiv <= 0) {
        const fallback = history.snapshots.at(-1)?.exPerDiv || readJsonIfExists(opts.pricesFile)?.exPerDiv || 0;
        exPerDiv = Number(fallback);
      }
      const currencies = {};
      for (const [name, row] of fetched.entries()) {
        currencies[name] = {
          ex: row.ex,
          div: exPerDiv > 0 ? round(row.ex / exPerDiv, 4) : 0,
          category: row.category,
        };
      }
      return {
        exPerDiv: round(exPerDiv, 2),
        currencies,
        source: "poe2scout",
        capturedLabel: "Live poe2scout API",
        warnings,
      };
    }
  }

  const localPrices = readJsonIfExists(opts.pricesFile);
  if (localPrices) {
    const normalized = normalizeSnapshotPrices(localPrices);
    if (Object.keys(normalized.currencies).length > 0) {
      return {
        ...normalized,
        source: "snapshot",
        capturedLabel: localPrices.generatedAt
          ? `Bundled snapshot (${String(localPrices.generatedAt).slice(0, 10)})`
          : "Bundled snapshot",
        warnings,
      };
    }
  }

  const latest = history.snapshots.at(-1);
  if (latest?.currencies && Object.keys(latest.currencies).length > 0) {
    return {
      exPerDiv: Number(latest.exPerDiv ?? 0),
      currencies: latest.currencies,
      source: "history-fallback",
      capturedLabel: `History snapshot (${latest.date})`,
      warnings,
    };
  }

  return { exPerDiv: 0, currencies: {}, source: "unavailable", capturedLabel: "Unavailable", warnings };
}

function loadCuratedBuilds() {
  const raw = readJsonIfExists(DEFAULT_CURATED_BUILDS_PATH);
  const list = Array.isArray(raw?.builds) ? raw.builds : [];
  return list
    .filter((b) => b && typeof b === "object" && (b.ascendancy || b.mainSkill))
    .map((b) => ({
      title: String(b.title ?? b.id ?? "").trim(),
      className: String(b.className ?? "").trim(),
      ascendancy: String(b.ascendancy ?? "").trim(),
      mainSkill: String(b.mainSkill ?? b.skill ?? "").trim(),
      tier: String(b.tier ?? "").trim(),
      provenance: String(b.provenance ?? "").trim(),
      creator: String(b.creator ?? "").trim(),
      url: typeof b.url === "string" && /^https?:\/\//i.test(b.url) ? b.url : null,
      tags: Array.isArray(b.tags) ? b.tags.map(String) : [],
    }));
}

async function loadOptionalSqliteSkills(buildsDbPath) {
  const candidate = buildsDbPath ? resolve(buildsDbPath) : null;
  if (!candidate || !existsSync(candidate)) return { source: null, rows: [] };
  try {
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(candidate, { readOnly: true });
    try {
      const rows = db
        .prepare(
          `SELECT ascendancy, main_skill AS mainSkill, COUNT(*) AS cnt
           FROM builds
           WHERE TRIM(COALESCE(main_skill, '')) <> ''
           GROUP BY ascendancy, main_skill
           ORDER BY cnt DESC
           LIMIT 20`,
        )
        .all();
      return {
        source: `builds.sqlite`,
        rows: rows.map((r) => ({
          ascendancy: String(r.ascendancy ?? "").trim(),
          mainSkill: String(r.mainSkill ?? "").trim(),
          count: Number(r.cnt ?? 0),
        })),
      };
    } finally {
      db.close();
    }
  } catch {
    return { source: null, rows: [] };
  }
}

function loadHistory(historyPath, league) {
  const existing = readJsonIfExists(historyPath);
  if (existing && Array.isArray(existing.snapshots)) {
    return {
      schemaVersion: 1,
      league: String(existing.league ?? league),
      patch: String(existing.patch ?? DEFAULT_PATCH),
      updatedAt: String(existing.updatedAt ?? ""),
      snapshots: existing.snapshots.filter((s) => s && typeof s === "object" && s.date),
    };
  }
  return {
    schemaVersion: 1,
    league,
    patch: DEFAULT_PATCH,
    updatedAt: "",
    snapshots: [],
  };
}

function mergeHistory(history, currentSnapshot) {
  const nextSnapshots = [...history.snapshots.filter((s) => s.date !== currentSnapshot.date), currentSnapshot]
    .sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const trimmed = nextSnapshots.slice(-MAX_HISTORY_SNAPSHOTS);
  return {
    schemaVersion: 1,
    league: currentSnapshot.league,
    patch: DEFAULT_PATCH,
    updatedAt: currentSnapshot.capturedAt,
    snapshots: trimmed,
  };
}

function findComparisonBaseline(mergedHistory, currentDate) {
  const earlier = mergedHistory.snapshots.filter((s) => s.date < currentDate);
  return earlier.length > 0 ? earlier.at(-1) : null;
}

function computeAscendancyDeltas(currentLeague, prevLeague) {
  const prevMap = new Map(
    (prevLeague?.ascendancies ?? []).map((a) => [a.ascendancy, a.percentage]),
  );
  return (currentLeague?.ascendancies ?? []).map((row, idx) => {
    const prevPct = prevMap.has(row.ascendancy) ? prevMap.get(row.ascendancy) : null;
    const deltaPp = prevPct === null ? null : round(row.percentage - prevPct, 2);
    return {
      rank: idx + 1,
      ...row,
      prevPercentage: prevPct,
      deltaPp,
    };
  });
}

function computeCurrencyRows(currentCurrencies, prevCurrencies, exPerDiv, prevExPerDiv) {
  const order = Object.values(WATCHLIST_BY_CATEGORY).flat();
  const rows = [];
  for (const name of order) {
    const cur = currentCurrencies[name];
    if (!cur) continue;
    const prev = prevCurrencies?.[name] ?? null;
    const deltaExPct = prev && prev.ex > 0 ? round(((cur.ex - prev.ex) / prev.ex) * 100, 1) : null;
    const curDiv = cur.div > 0 ? cur.div : exPerDiv > 0 ? round(cur.ex / exPerDiv, 4) : 0;
    const prevDiv =
      prev && prev.div > 0
        ? prev.div
        : prev && prevExPerDiv > 0
          ? round(prev.ex / prevExPerDiv, 4)
          : null;
    const deltaDivPct =
      prevDiv && prevDiv > 0 && name !== "Divine Orb"
        ? round(((curDiv - prevDiv) / prevDiv) * 100, 1)
        : null;
    rows.push({
      name,
      category: cur.category,
      ex: cur.ex,
      div: curDiv,
      prevEx: prev ? prev.ex : null,
      deltaExPct,
      deltaDivPct,
    });
  }
  return rows;
}

function validateGlossary(html) {
  const visibleText = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ");

  const issues = [];
  for (const rule of BANNED_GLOSSARY_RULES) {
    rule.re.lastIndex = 0;
    const match = rule.re.exec(visibleText);
    if (match) {
      issues.push(`${rule.rule}: "${match[0]}"`);
    }
  }
  if (issues.length > 0) {
    throw new Error(`Glossary purity check failed in generated HTML: ${issues.join(", ")}`);
  }
}

function trendBadge(trend) {
  if (trend > 0) return `<span class="trend-pill trend-up" title="poe.ninja trend: rising">▲ Rising</span>`;
  if (trend < 0) return `<span class="trend-pill trend-down" title="poe.ninja trend: falling">▼ Falling</span>`;
  return `<span class="trend-pill trend-flat" title="poe.ninja trend: steady">— Flat</span>`;
}

function deltaCell(deltaPp, hasBaseline) {
  if (!hasBaseline) return `<span class="delta-baseline">Baseline</span>`;
  if (deltaPp === null || !Number.isFinite(deltaPp)) return `<span class="delta-flat">New</span>`;
  if (Math.abs(deltaPp) < 0.01) return `<span class="delta-flat">0.00 pp</span>`;
  const cls = deltaPp > 0 ? "delta-up" : "delta-down";
  return `<span class="${cls}">${esc(fmtSigned(deltaPp, " pp", 2))}</span>`;
}

function priceDeltaCell(deltaPct, hasBaseline) {
  if (!hasBaseline) return `<span class="delta-baseline">Baseline</span>`;
  if (deltaPct === null || !Number.isFinite(deltaPct)) return `<span class="delta-flat">—</span>`;
  if (Math.abs(deltaPct) < 0.1) return `<span class="delta-flat">0.0%</span>`;
  const cls = deltaPct > 0 ? "delta-up" : "delta-down";
  return `<span class="${cls}">${esc(fmtSigned(deltaPct, "%", 1))}</span>`;
}

function renderHtml(ctx) {
  const {
    league,
    patch,
    date,
    capturedAt,
    ninjaSource,
    economySource,
    economyCapturedLabel,
    baselineDate,
    scLeague,
    brackets,
    currencyRows,
    exPerDiv,
    prevExPerDiv,
    curatedBuilds,
    sqliteSkills,
    totalSnapshots,
  } = ctx;

  const hasBaseline = Boolean(baselineDate);
  const topAsc = scLeague?.ascendancies?.[0] ?? null;
  const scTotalDeltaPct =
    hasBaseline && scLeague?.prevTotal > 0
      ? round(((scLeague.total - scLeague.prevTotal) / scLeague.prevTotal) * 100, 1)
      : null;
  const divDeltaPct =
    hasBaseline && prevExPerDiv > 0 && exPerDiv > 0
      ? round(((exPerDiv - prevExPerDiv) / prevExPerDiv) * 100, 1)
      : null;

  const risingList = (scLeague?.ascendancies ?? []).filter((a) => a.trend > 0);
  const fallingList = (scLeague?.ascendancies ?? []).filter((a) => a.trend < 0);
  const maxScShare = Math.max(1, ...(scLeague?.ascendancies ?? []).map((a) => a.percentage));

  const bracketTabsHtml = brackets
    .map(
      (b, idx) =>
        `<button type="button" class="tab-btn${idx === 0 ? " active" : ""}" data-bracket="${esc(b.bracketKey)}" aria-pressed="${idx === 0 ? "true" : "false"}">${esc(b.label)} <span class="tab-count">${esc(fmtInt(b.total))}</span></button>`,
    )
    .join("\n            ");

  const bracketPanelsHtml = brackets
    .map((b, idx) => {
      const maxPct = Math.max(1, ...b.ascendancies.map((a) => a.percentage));
      const totalDeltaStr =
        hasBaseline && b.prevTotal > 0
          ? ` (${fmtSigned(((b.total - b.prevTotal) / b.prevTotal) * 100, "%", 1)} vs ${baselineDate})`
          : " · Baseline snapshot";
      const rowsHtml = b.ascendancies
        .map((a) => {
          const width = Math.max(2, (a.percentage / maxPct) * 100).toFixed(1);
          const guide = ASCENDANCY_GUIDE_LINKS[a.ascendancy];
          const ascCell = guide
            ? `<a class="asc-link" href="${esc(guide.href)}">${esc(a.ascendancy)}</a>`
            : `<strong>${esc(a.ascendancy)}</strong>`;
          return `
              <tr>
                <td class="mono rank-cell">${a.rank}</td>
                <td>${ascCell}</td>
                <td class="bar-cell">
                  <div class="share-bar-wrap">
                    <div class="share-bar"><div class="share-fill${a.trend > 0 ? " rising" : a.trend < 0 ? " falling" : ""}" style="width:${width}%;"></div></div>
                    <span class="mono share-val">${esc(fmtPct(a.percentage, 2))}</span>
                  </div>
                </td>
                <td class="mono">${trendBadge(a.trend)}</td>
                <td class="mono right-cell">${deltaCell(a.deltaPp, hasBaseline)}</td>
              </tr>`;
        })
        .join("");

      return `
          <div class="bracket-panel${idx === 0 ? " active" : ""}" data-panel="${esc(b.bracketKey)}"${idx === 0 ? "" : " hidden"}>
            <div class="panel-meta">
              <span><strong>${esc(b.leagueName)}</strong> · ${esc(fmtInt(b.total))} tracked characters${esc(totalDeltaStr)}</span>
              <span class="mono panel-src">Source: ${esc(ninjaSource)}</span>
            </div>
            <div class="data-table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th class="mono" style="width:3rem;">#</th>
                    <th>Ascendancy</th>
                    <th>Ladder Share</th>
                    <th class="mono">Trend</th>
                    <th class="mono right-cell">${hasBaseline ? `Δ vs ${esc(baselineDate)}` : "Snapshot Δ"}</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}
                </tbody>
              </table>
            </div>
          </div>`;
    })
    .join("\n");

  const economyRowsHtml = currencyRows
    .map((r) => {
      const catLabel =
        r.category === "ritual"
          ? "Ritual"
          : r.category === "fragments"
            ? "Fragments"
            : r.category === "essences"
              ? "Essences"
              : "Currency";
      return `
            <tr data-cat="${esc(r.category)}">
              <td><strong>${esc(r.name)}</strong></td>
              <td><span class="cat-chip cat-${esc(r.category)}">${esc(catLabel)}</span></td>
              <td class="mono right-cell">${esc(fmtEx(r.ex))}</td>
              <td class="mono right-cell">${r.name === "Divine Orb" ? `<span class="muted">1.00 div</span>` : esc(fmtDiv(r.div))}</td>
              <td class="mono right-cell">${priceDeltaCell(r.deltaExPct, hasBaseline)}</td>
              <td class="mono right-cell">${r.name === "Divine Orb" ? `<span class="delta-flat">Anchor</span>` : priceDeltaCell(r.deltaDivPct, hasBaseline)}</td>
            </tr>`;
    })
    .join("");

  // Map curated 1.0 builds against top SC ascendancies cleanly (zero invented skill shares).
  const scRankByAsc = new Map((scLeague?.ascendancies ?? []).map((a) => [a.ascendancy, a]));
  const skillRows = curatedBuilds
    .filter((b) => b.provenance !== "provisional_pre_launch")
    .map((b) => {
      const ninjaHit = scRankByAsc.get(b.ascendancy) ?? null;
      const guide = ASCENDANCY_GUIDE_LINKS[b.ascendancy] ?? null;
      return {
        ...b,
        ninjaPct: ninjaHit?.percentage ?? null,
        ninjaTrend: ninjaHit?.trend ?? null,
        guideHref: guide?.href ?? null,
      };
    })
    .sort((a, b) => (b.ninjaPct ?? -1) - (a.ninjaPct ?? -1))
    .slice(0, 12);

  const skillRowsHtml = skillRows
    .map((s) => {
      const guideLink = s.guideHref
        ? `<a href="${esc(s.guideHref)}">exilemcp guide →</a>`
        : s.url
          ? `<a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">Source →</a>`
          : `<a href="/builds/">Browse builds →</a>`;
      return `
            <tr>
              <td><strong>${esc(s.title)}</strong></td>
              <td>${esc(s.ascendancy || s.className)}</td>
              <td>${esc(s.mainSkill)}</td>
              <td class="mono right-cell">${s.ninjaPct !== null ? esc(fmtPct(s.ninjaPct, 2)) : `<span class="muted">Outside Top 10</span>`}</td>
              <td class="mono">${guideLink}</td>
            </tr>`;
    })
    .join("");

  const sqliteBlockHtml =
    sqliteSkills.rows.length > 0
      ? `
        <h3>Synced Build-Index Skill Rows (${esc(sqliteSkills.source)})</h3>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Main Skill</th>
                <th>Ascendancy</th>
                <th class="mono right-cell">Indexed Rows</th>
              </tr>
            </thead>
            <tbody>
              ${sqliteSkills.rows
                .slice(0, 10)
                .map(
                  (r) => `
              <tr>
                <td><strong>${esc(r.mainSkill)}</strong></td>
                <td>${esc(r.ascendancy || "—")}</td>
                <td class="mono right-cell">${esc(fmtInt(r.count))}</td>
              </tr>`,
                )
                .join("")}
            </tbody>
          </table>
        </div>`
      : "";

  const headline = `PoE 2 ${patch} Live Meta Pulse: Rising Builds & Economy Movers`;
  const description = `Live Path of Exile 2 (${patch}) ${league} meta snapshot from poe.ninja and poe2scout: top ascendancy shares across SC/SSF/HC/HCSSF, ${exPerDiv > 0 ? `${exPerDiv} ex per div` : "currency exchange"} rates, rising vs falling ladder trends, and matched build guides.`;

  const statusPill = hasBaseline
    ? `Δ vs ${baselineDate} (${totalSnapshots} snapshots)`
    : `Baseline snapshot · 1st capture`;

  const topSummaryLine = topAsc
    ? `${topAsc.ascendancy} leads Trade SC at ${fmtPct(topAsc.percentage, 2)} (${topAsc.trend > 0 ? "rising" : topAsc.trend < 0 ? "falling" : "flat"}).`
    : `Tracking ${fmtInt(scLeague?.total ?? 0)} Trade SC characters.`;

  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Article",
        headline,
        description,
        url: CANONICAL_URL,
        mainEntityOfPage: CANONICAL_URL,
        datePublished: PUBLISHED_DATE,
        dateModified: date,
        author: { "@type": "Organization", name: "exile-mcp", url: "https://exilemcp.com" },
        publisher: { "@type": "Organization", name: "exile-mcp", url: "https://exilemcp.com" },
        image: "https://exilemcp.com/og-card.png",
        about: [
          "Path of Exile 2",
          league,
          `Patch ${patch}`,
          "poe.ninja Ascendancy Meta",
          "poe2scout Economy Rates",
        ],
      },
      {
        "@type": "FAQPage",
        mainEntity: [
          {
            "@type": "Question",
            name: `What is the top ascendancy in PoE 2 ${league} (${patch})?`,
            acceptedAnswer: {
              "@type": "Answer",
              text: `${topSummaryLine} Captured on ${date} from public poe.ninja build-index-state data covering ${fmtInt(scLeague?.total ?? 0)} Trade SC characters.`,
            },
          },
          {
            "@type": "Question",
            name: "How are snapshot deltas calculated?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Every scheduled GitHub Actions run appends a dated snapshot to data/ninja-meta-history.json. On the initial baseline capture, rows display Baseline instead of fabricated numbers. On subsequent days, deltas show exact percentage-point (pp) changes for ascendancy share and exact % changes in ex and in div terms.",
            },
          },
          {
            "@type": "Question",
            name: "Why are skill shares not listed as fabricated percentages?",
            acceptedAnswer: {
              "@type": "Answer",
              text: "Public poe.ninja build-index-state provides league totals, top 10 ascendancy shares, and trend flags without character-level skill rows, and exile-mcp never bypasses Cloudflare or hits protected character endpoints. Skills are linked cleanly from curated PoE 2 1.0 build guides and optional synced builds.sqlite rows.",
            },
          },
        ],
      },
    ],
  };

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(headline)} | exile-mcp</title>
  <meta name="description" content="${esc(description)}">
  <meta name="theme-color" content="#07070b">
  <link rel="canonical" href="${esc(CANONICAL_URL)}">
  <meta property="og:type" content="article">
  <meta property="og:site_name" content="exile-mcp">
  <meta property="og:url" content="${esc(CANONICAL_URL)}">
  <meta property="og:title" content="${esc(headline)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:image" content="https://exilemcp.com/og-card.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta property="article:published_time" content="${PUBLISHED_DATE}T00:00:00Z">
  <meta property="article:modified_time" content="${esc(capturedAt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(headline)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="https://exilemcp.com/og-card.png">
  <link rel="icon" href="/mark.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700&amp;family=JetBrains+Mono:wght@400;500;600;700&amp;family=Plus+Jakarta+Sans:wght@400;500;600;700&amp;display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
  <script type="application/ld+json">
  ${JSON.stringify(jsonLd, null, 2)}
  </script>
  <style>
    .article-shell {
      padding-block: 6.75rem 4.75rem;
      width: min(100% - 2.25rem, 62rem);
      margin-inline: auto;
    }
    .article-back {
      display: inline-flex;
      align-items: center;
      gap: 0.4rem;
      font-family: var(--font-mono);
      font-size: 0.78rem;
      color: var(--stone);
      text-decoration: none;
      margin-bottom: 1.35rem;
    }
    .article-back:hover { color: var(--gold-bright); }
    .article-head {
      margin-bottom: 1.9rem;
      padding-bottom: 1.55rem;
      border-bottom: 1px solid var(--hairline);
    }
    .article-meta {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.55rem 0.85rem;
      font-family: var(--font-mono);
      font-size: 0.74rem;
      color: var(--stone);
      margin-bottom: 0.95rem;
    }
    .badge-jade, .badge-gold {
      display: inline-flex;
      align-items: center;
      padding: 0.18rem 0.62rem;
      border-radius: 999px;
      font-family: var(--font-mono);
      font-size: 0.7rem;
      font-weight: 700;
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .badge-jade {
      color: #8eeac5;
      background: rgba(88, 214, 163, 0.12);
      border: 1px solid rgba(88, 214, 163, 0.34);
    }
    .badge-gold {
      color: var(--gold-bright);
      background: rgba(214, 173, 96, 0.12);
      border: 1px solid rgba(214, 173, 96, 0.36);
    }
    .article-head h1 {
      font-family: var(--font-display);
      font-size: clamp(1.8rem, 3.6vw, 2.65rem);
      line-height: 1.15;
      letter-spacing: 0.01em;
      margin: 0 0 0.85rem;
      color: var(--parchment);
    }
    .article-deck {
      margin: 0;
      font-size: 1.03rem;
      line-height: 1.62;
      color: var(--parchment-dim);
      max-width: 72ch;
    }
    .kpi-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(12.5rem, 1fr));
      gap: 0.75rem;
      margin: 0 0 2.2rem;
    }
    .kpi-card {
      padding: 1rem 1.08rem;
      border-radius: var(--radius-md);
      background: var(--surface-core);
      border: 1px solid var(--hairline-strong);
    }
    .kpi-label {
      display: block;
      font-family: var(--font-mono);
      font-size: 0.68rem;
      text-transform: uppercase;
      letter-spacing: 0.09em;
      color: var(--stone);
      margin-bottom: 0.32rem;
    }
    .kpi-val {
      display: block;
      font-family: var(--font-mono);
      font-size: 1.12rem;
      font-weight: 700;
      color: var(--gold-bright);
      margin-bottom: 0.22rem;
    }
    .kpi-sub {
      display: block;
      font-size: 0.79rem;
      color: var(--parchment-dim);
      line-height: 1.4;
    }
    .article-body {
      font-size: 0.99rem;
      line-height: 1.68;
      color: var(--parchment-dim);
    }
    .article-body h2 {
      margin: 2.65rem 0 0.8rem;
      font-family: var(--font-display);
      font-size: clamp(1.28rem, 2.3vw, 1.65rem);
      line-height: 1.24;
      color: var(--parchment);
      padding-top: 0.5rem;
      border-top: 1px solid var(--hairline);
    }
    .article-body h2:first-of-type { border-top: 0; padding-top: 0; margin-top: 0.5rem; }
    .article-body h3 {
      margin: 1.65rem 0 0.6rem;
      font-size: 1.04rem;
      color: var(--parchment);
    }
    .article-body p { margin: 0 0 1rem; }
    .article-body strong { color: var(--parchment); }
    .article-body code {
      font-size: 0.85em;
      padding: 0.1em 0.35em;
      border-radius: 0.3rem;
      background: rgba(255, 248, 232, 0.06);
      border: 1px solid var(--hairline);
      color: var(--parchment);
    }
    .tab-strip {
      display: flex;
      flex-wrap: wrap;
      gap: 0.45rem;
      margin: 1.05rem 0 0.9rem;
    }
    .tab-btn {
      display: inline-flex;
      align-items: center;
      gap: 0.42rem;
      padding: 0.44rem 0.82rem;
      border-radius: 0.55rem;
      background: var(--surface-core);
      border: 1px solid var(--hairline-strong);
      font-family: var(--font-mono);
      font-size: 0.76rem;
      font-weight: 600;
      color: var(--parchment-dim);
      cursor: pointer;
      transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
    }
    .tab-btn:hover { border-color: var(--gold-line-strong); color: var(--parchment); }
    .tab-btn.active {
      background: rgba(214, 173, 96, 0.14);
      border-color: var(--gold-bright);
      color: var(--gold-bright);
    }
    .tab-count {
      font-size: 0.68rem;
      color: var(--stone);
    }
    .tab-btn.active .tab-count { color: #f2d99f; }
    .panel-meta {
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      gap: 0.5rem 1rem;
      font-size: 0.83rem;
      color: var(--parchment-dim);
      margin-bottom: 0.6rem;
    }
    .panel-src { font-size: 0.72rem; color: var(--stone); }
    .data-table-wrap {
      overflow-x: auto;
      border-radius: var(--radius-md);
      border: 1px solid var(--hairline-strong);
      background: #0a0b11;
      margin-bottom: 1.25rem;
    }
    .data-table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.89rem;
    }
    .data-table th, .data-table td {
      padding: 0.68rem 0.85rem;
      border-bottom: 1px solid var(--hairline);
      text-align: left;
      vertical-align: middle;
    }
    .data-table th {
      font-family: var(--font-mono);
      font-size: 0.7rem;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--stone);
      background: rgba(255, 248, 232, 0.025);
    }
    .data-table tbody tr:last-child td { border-bottom: 0; }
    .data-table tbody tr:hover { background: rgba(214, 173, 96, 0.04); }
    .mono { font-family: var(--font-mono); }
    .right-cell { text-align: right; white-space: nowrap; }
    .rank-cell { color: var(--stone); }
    .muted { color: var(--stone); font-size: 0.82em; }
    .asc-link {
      font-weight: 600;
      color: var(--parchment);
      text-decoration: underline;
      text-decoration-color: rgba(214, 173, 96, 0.45);
      text-underline-offset: 0.2em;
    }
    .asc-link:hover { color: var(--gold-bright); }
    .share-bar-wrap {
      display: grid;
      grid-template-columns: minmax(5.5rem, 12rem) 4.4rem;
      align-items: center;
      gap: 0.65rem;
    }
    .share-bar {
      height: 0.48rem;
      border-radius: 999px;
      background: rgba(243, 236, 221, 0.08);
      overflow: hidden;
    }
    .share-fill {
      height: 100%;
      border-radius: 999px;
      background: var(--gold);
    }
    .share-fill.rising { background: #5ee68e; }
    .share-fill.falling { background: #ff7b7b; }
    .share-val { font-size: 0.8rem; color: var(--parchment); }
    .trend-pill {
      display: inline-flex;
      align-items: center;
      padding: 0.14rem 0.48rem;
      border-radius: 999px;
      font-size: 0.69rem;
      font-weight: 600;
      letter-spacing: 0.03em;
      white-space: nowrap;
    }
    .trend-up { color: #7ef2a6; background: rgba(34, 197, 94, 0.12); border: 1px solid rgba(74, 222, 128, 0.34); }
    .trend-down { color: #ff9c9c; background: rgba(220, 53, 69, 0.13); border: 1px solid rgba(248, 113, 113, 0.36); }
    .trend-flat { color: var(--stone); background: rgba(243, 236, 221, 0.05); border: 1px solid var(--hairline-strong); }
    .delta-baseline {
      display: inline-block;
      padding: 0.1rem 0.45rem;
      border-radius: 0.35rem;
      font-size: 0.7rem;
      color: var(--gold-bright);
      background: rgba(214, 173, 96, 0.1);
      border: 1px solid rgba(214, 173, 96, 0.28);
    }
    .delta-up { color: #6ee7b7; font-weight: 600; }
    .delta-down { color: #ff8e8e; font-weight: 600; }
    .delta-flat { color: var(--stone); }
    .cat-chip {
      display: inline-block;
      padding: 0.12rem 0.45rem;
      border-radius: 0.35rem;
      font-family: var(--font-mono);
      font-size: 0.68rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    .cat-currency { color: #f2c977; background: rgba(214, 173, 96, 0.12); border: 1px solid rgba(214, 173, 96, 0.28); }
    .cat-ritual { color: #d5b4ff; background: rgba(168, 85, 247, 0.12); border: 1px solid rgba(192, 132, 252, 0.3); }
    .cat-fragments { color: #7ae2d7; background: rgba(90, 210, 197, 0.1); border: 1px solid rgba(90, 210, 197, 0.3); }
    .cat-essences { color: #9ec5fe; background: rgba(138, 180, 248, 0.1); border: 1px solid rgba(138, 180, 248, 0.3); }
    .split-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
      gap: 0.85rem;
      margin: 1.15rem 0 1.4rem;
    }
    .mini-card {
      padding: 0.95rem 1.05rem;
      border-radius: var(--radius-md);
      background: var(--surface-core);
      border: 1px solid var(--hairline-strong);
    }
    .mini-card h4 {
      margin: 0 0 0.45rem;
      font-family: var(--font-mono);
      font-size: 0.78rem;
      text-transform: uppercase;
      letter-spacing: 0.07em;
      color: var(--gold-bright);
    }
    .mini-card ul {
      margin: 0;
      padding-left: 1.1rem;
      display: grid;
      gap: 0.28rem;
      font-size: 0.88rem;
    }
    .callout {
      margin: 1.25rem 0;
      padding: 0.95rem 1.1rem;
      border-radius: var(--radius-md);
      background: rgba(214, 173, 96, 0.06);
      border: 1px solid var(--gold-line);
      font-size: 0.9rem;
      color: var(--parchment-dim);
    }
    .callout-label {
      display: block;
      font-family: var(--font-mono);
      font-size: 0.7rem;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: var(--gold-bright);
      margin-bottom: 0.32rem;
    }
    .callout-jade {
      background: rgba(88, 214, 163, 0.06);
      border-color: rgba(88, 214, 163, 0.3);
    }
    .callout-jade .callout-label { color: #8eeac5; }
    .cta-grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(13.5rem, 1fr));
      gap: 0.8rem;
      margin: 1.25rem 0 1.5rem;
    }
    .cta-card {
      display: block;
      padding: 1rem 1.1rem;
      border-radius: var(--radius-md);
      background: var(--surface-core);
      border: 1px solid var(--gold-line);
      text-decoration: none;
      transition: transform 0.16s ease, border-color 0.16s ease, background-color 0.16s ease;
    }
    .cta-card:hover {
      transform: translateY(-2px);
      border-color: var(--gold-bright);
      background: #171a26;
    }
    .cta-card strong {
      display: block;
      font-family: var(--font-mono);
      font-size: 0.82rem;
      color: var(--gold-bright);
      margin-bottom: 0.25rem;
    }
    .cta-card span {
      display: block;
      font-size: 0.81rem;
      color: var(--parchment-dim);
      line-height: 1.44;
    }
    @media (max-width: 640px) {
      .article-shell { width: min(100% - 1.5rem, 62rem); padding-top: 5.25rem; }
      .share-bar-wrap { grid-template-columns: 5.2rem 3.8rem; gap: 0.45rem; }
      .data-table th, .data-table td { padding: 0.56rem 0.6rem; font-size: 0.82rem; }
    }
  </style>
</head>
<body data-pagefind-body>
  <a class="skip-link" href="#article">Skip to meta pulse</a>

  <header class="nav-dock" data-pagefind-ignore>
    <div class="nav-island">
      <a class="brand" href="/">
        <img src="/mark.svg" width="26" height="26" alt="exile-mcp mark">
        <span>EXILE-MCP</span>
      </a>

      <nav class="nav-links" id="primary-nav" aria-label="Primary navigation">
        <a href="/docs/">Docs &amp; Wiki</a>
        <a href="/farming/">Farming</a>
        <a href="/crafting/">Crafting</a>
        <a href="/builds/">Builds</a>
        <a href="/war/">War Map</a>
        <a href="/regex/">Regex</a>
        <a href="/blog/" class="active" aria-current="page">Blog</a>
      </nav>

      <div class="nav-actions">
        <a class="nav-discord" href="https://discord.gg/s6dYqsBjGB" target="_blank" rel="noopener noreferrer" aria-label="Join Discord">Discord</a>
        <a class="nav-cta" href="https://github.com/grayslawson/exile-mcp" target="_blank" rel="noopener noreferrer">GitHub</a>
        <button type="button" class="nav-mobile-toggle" id="mobile-nav-toggle" aria-expanded="false" aria-controls="primary-nav" aria-label="Toggle navigation menu">Menu</button>
      </div>
    </div>
  </header>
  <script>
    (() => {
      const toggle = document.getElementById('mobile-nav-toggle');
      const nav = document.getElementById('primary-nav');
      if (toggle && nav) {
        const closeNav = () => { nav.classList.remove('open'); toggle.setAttribute('aria-expanded', 'false'); };
        toggle.addEventListener('click', (e) => {
          e.stopPropagation();
          const open = nav.classList.toggle('open');
          toggle.setAttribute('aria-expanded', String(open));
        });
        document.addEventListener('click', (e) => {
          if (nav.classList.contains('open') && !nav.contains(e.target) && e.target !== toggle) closeNav();
        });
        document.addEventListener('keydown', (e) => {
          if (e.key === 'Escape' && nav.classList.contains('open')) { closeNav(); toggle.focus(); }
        });
      }
    })();
  </script>

  <main id="article" class="article-shell" tabindex="-1">
    <a class="article-back" href="/blog/">← Back to Blog &amp; Guides</a>

    <article>
      <header class="article-head">
        <div class="article-meta">
          <span class="badge-jade">Live Data · Patch ${esc(patch)}</span>
          <span class="badge-gold">${esc(statusPill)}</span>
          <time datetime="${esc(date)}">Updated ${esc(date)}</time>
          <span>${esc(league)}</span>
        </div>
        <h1>${esc(headline)}</h1>
        <p class="article-deck">Automated, reproducible snapshot of Path of Exile 2 (${esc(patch)}) ladder share from <code>poe.ninja</code> and currency exchange medians from <code>poe2scout</code>. Updated twice weekly via GitHub Actions with rolling snapshot history in <code>data/ninja-meta-history.json</code>.</p>
      </header>

      <section class="kpi-grid" aria-label="Meta snapshot summary">
        <div class="kpi-card">
          <span class="kpi-label">Trade SC Tracked</span>
          <span class="kpi-val">${esc(fmtInt(scLeague?.total ?? 0))}</span>
          <span class="kpi-sub">${scTotalDeltaPct !== null ? `${esc(fmtSigned(scTotalDeltaPct, "%", 1))} vs ${esc(baselineDate)}` : "Baseline snapshot"}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">#1 Ascendancy (SC)</span>
          <span class="kpi-val">${esc(topAsc?.ascendancy ?? "—")}</span>
          <span class="kpi-sub">${topAsc ? `${esc(fmtPct(topAsc.percentage, 2))} share · ${topAsc.trend > 0 ? "Rising" : topAsc.trend < 0 ? "Falling" : "Flat"}` : "—"}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Live Rate</span>
          <span class="kpi-val">${exPerDiv > 0 ? `${esc(String(round(exPerDiv, 1)))} ex per div` : "—"}</span>
          <span class="kpi-sub">${divDeltaPct !== null ? `${esc(fmtSigned(divDeltaPct, "%", 1))} vs ${esc(baselineDate)}` : esc(economyCapturedLabel)}</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Delta Mode</span>
          <span class="kpi-val">${hasBaseline ? `vs ${esc(baselineDate)}` : "Baseline"}</span>
          <span class="kpi-sub">${hasBaseline ? `${totalSnapshots} daily snapshots logged` : "First run · real ±pp starts next run"}</span>
        </div>
      </section>

      <div class="article-body">
        <h2 id="ascendancies">1. Ascendancy Share &amp; Ladder Movement</h2>
        <p>${esc(topSummaryLine)} Switch between <strong>Trade SC</strong>, <strong>SSF</strong>, <strong>Hardcore</strong>, and <strong>HC SSF</strong> below. ${hasBaseline ? `The rightmost column reports exact percentage-point (<code>pp</code>) movement against the prior snapshot on <code>${esc(baselineDate)}</code>.` : `This is the initial <strong>baseline snapshot</strong>; subsequent scheduled runs automatically calculate exact percentage-point (<code>pp</code>) deltas against <code>${esc(date)}</code>.`}</p>

        <div class="tab-strip" role="tablist" aria-label="League brackets">
          ${bracketTabsHtml}
        </div>
        ${bracketPanelsHtml}

        <div class="split-grid">
          <div class="mini-card">
            <h4>Rising Trend (SC Top 10)</h4>
            <ul>
              ${risingList.length > 0 ? risingList.map((a) => `<li><strong>${esc(a.ascendancy)}</strong> — ${esc(fmtPct(a.percentage, 2))} (${a.deltaPp !== null ? esc(fmtSigned(a.deltaPp, " pp", 2)) : "Baseline"})</li>`).join("\n              ") : `<li>No rising flags in current top 10.</li>`}
            </ul>
          </div>
          <div class="mini-card">
            <h4>Falling Trend (SC Top 10)</h4>
            <ul>
              ${fallingList.length > 0 ? fallingList.map((a) => `<li><strong>${esc(a.ascendancy)}</strong> — ${esc(fmtPct(a.percentage, 2))} (${a.deltaPp !== null ? esc(fmtSigned(a.deltaPp, " pp", 2)) : "Baseline"})</li>`).join("\n              ") : `<li>No falling flags in current top 10.</li>`}
            </ul>
          </div>
        </div>

        <h2 id="economy">2. Economy Pulse &amp; Live Rates (${esc(economyCapturedLabel)})</h2>
        <p>Reference exchange rate: <strong>${exPerDiv > 0 ? `${esc(String(round(exPerDiv, 1)))} ex per div` : "unavailable"}</strong>. All prices below are read from live <code>${esc(economySource)}</code> data for <strong>${esc(league)}</strong> with removed PoE 1 / Early Access items stripped out.</p>

        <div class="tab-strip" role="group" aria-label="Filter economy categories">
          <button type="button" class="tab-btn active" data-cat-filter="all" aria-pressed="true">All (${currencyRows.length})</button>
          <button type="button" class="tab-btn" data-cat-filter="currency" aria-pressed="false">Currency</button>
          <button type="button" class="tab-btn" data-cat-filter="ritual" aria-pressed="false">Ritual Omens</button>
          <button type="button" class="tab-btn" data-cat-filter="fragments" aria-pressed="false">Fragments</button>
          <button type="button" class="tab-btn" data-cat-filter="essences" aria-pressed="false">Essences</button>
        </div>

        <div class="data-table-wrap">
          <table class="data-table" id="economy-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Category</th>
                <th class="mono right-cell">Price (ex)</th>
                <th class="mono right-cell">Price (div)</th>
                <th class="mono right-cell">${hasBaseline ? "Δ ex" : "Δ (ex)"}</th>
                <th class="mono right-cell">${hasBaseline ? "Δ in div terms" : "Δ (div)"}</th>
              </tr>
            </thead>
            <tbody>${economyRowsHtml}
            </tbody>
          </table>
        </div>

        <h2 id="skills">3. Matched Build Guides &amp; Skill Archetypes</h2>
        <p>Public <code>poe.ninja</code> <code>build-index-state</code> reports top 10 ascendancy percentages and trend flags, not character-level skill rows. Rather than fabricating skill percentages, this table pairs confirmed PoE 2 1.0 curated builds from <code>data/builds-1.0.json</code> with their live Trade SC ascendancy share where present.</p>

        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Build</th>
                <th>Ascendancy</th>
                <th>Core Skill</th>
                <th class="mono right-cell">SC Asc. Share</th>
                <th class="mono">Guide</th>
              </tr>
            </thead>
            <tbody>${skillRowsHtml}
            </tbody>
          </table>
        </div>
        ${sqliteBlockHtml}

        <h2 id="tools">4. Jump Straight Into Live Tools</h2>
        <div class="cta-grid">
          <a class="cta-card" href="/builds/">
            <strong>/builds/ · PoE 2 Build Guides</strong>
            <span>14+ deep-dive 1.0.1 builds with PoB2 sanity checks, Spirit math, and gear priorities.</span>
          </a>
          <a class="cta-card" href="/regex/">
            <strong>/regex/ · Regex Studio</strong>
            <span>Build 0-false-positive Waystone, Tablet, Vendor, and Relic regexes in-browser.</span>
          </a>
          <a class="cta-card" href="/crafting/tablet-rolling/">
            <strong>/crafting/tablet-rolling/</strong>
            <span>Optimal Precursor Tablet rolling odds and live ex/div EV benchmarks.</span>
          </a>
          <a class="cta-card" href="/war/">
            <strong>/war/ · Live Conquerors War Map</strong>
            <span>Track real-time GGG castle control and active frontline hops across Wraeclast.</span>
          </a>
        </div>

        <div class="callout callout-jade">
          <span class="callout-label">Methodology &amp; Zero-Slop Guarantee</span>
          Generated deterministically by <code>scripts/generate-meta-pulse.mjs</code> on <code>${esc(capturedAt)}</code> (top SC bar ceiling <code>${esc(fmtPct(maxScShare, 2))}</code>). Runs twice weekly (Mondays &amp; Thursdays, 14:00 UTC) via GitHub Actions (<code>.github/workflows/meta-pulse-pr.yml</code>). Uses only sanctioned public APIs (<code>poe.ninja</code> <code>build-index-state</code> and <code>poe2scout</code>) with zero Cloudflare or auth bypass.
        </div>
      </div>
    </article>
  </main>

  <footer class="site-footer" data-pagefind-ignore>
    <div class="wrap footer-inner">
      <div class="footer-brand">
        <strong>exile-mcp</strong>
        <span>Independent MIT open-source project. Not affiliated with Grinding Gear Games.</span>
      </div>
      <nav class="footer-links" aria-label="Footer links">
        <a href="/">Home</a>
        <a href="/blog/">Blog</a>
        <a href="/builds/">Builds</a>
        <a href="/regex/">Regex</a>
        <a href="/crafting/tablet-rolling/">Tablet Rolling</a>
        <a href="/war/">War Map</a>
        <a href="https://github.com/grayslawson/exile-mcp" target="_blank" rel="noopener noreferrer">GitHub</a>
      </nav>
    </div>
  </footer>

  <script>
    (() => {
      const bracketBtns = Array.from(document.querySelectorAll('[data-bracket]'));
      const bracketPanels = Array.from(document.querySelectorAll('[data-panel]'));
      bracketBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-bracket');
          bracketBtns.forEach((b) => {
            const active = b === btn;
            b.classList.toggle('active', active);
            b.setAttribute('aria-pressed', String(active));
          });
          bracketPanels.forEach((p) => {
            const active = p.getAttribute('data-panel') === target;
            p.classList.toggle('active', active);
            p.hidden = !active;
          });
        });
      });

      const catBtns = Array.from(document.querySelectorAll('[data-cat-filter]'));
      const econRows = Array.from(document.querySelectorAll('#economy-table tbody tr[data-cat]'));
      catBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.getAttribute('data-cat-filter');
          catBtns.forEach((b) => {
            const active = b === btn;
            b.classList.toggle('active', active);
            b.setAttribute('aria-pressed', String(active));
          });
          econRows.forEach((row) => {
            row.style.display = target === 'all' || row.getAttribute('data-cat') === target ? '' : 'none';
          });
        });
      });
    })();
  </script>
</body>
</html>
`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  const history = loadHistory(opts.historyPath, opts.league);
  const ninja = await fetchNinjaOverviews(opts, history);
  const economy = await fetchEconomySnapshot(opts, history);
  const curatedBuilds = loadCuratedBuilds();
  const sqliteSkills = await loadOptionalSqliteSkills(opts.buildsDb);

  const currentSnapshot = {
    id: nowIso,
    date: today,
    capturedAt: nowIso,
    league: opts.league,
    ninjaSource: ninja.source,
    economySource: economy.source,
    leagues: ninja.leagues,
    exPerDiv: economy.exPerDiv,
    currencies: economy.currencies,
  };

  const mergedHistory = mergeHistory(history, currentSnapshot);
  const baseline = findComparisonBaseline(mergedHistory, today);

  const brackets = BRACKET_META.filter((b) => ninja.leagues[b.key]).map((b) => {
    const cur = ninja.leagues[b.key];
    const prev = baseline?.leagues?.[b.key] ?? null;
    return {
      ...cur,
      prevTotal: prev?.total ?? null,
      ascendancies: computeAscendancyDeltas(cur, prev),
    };
  });

  const scLeague = brackets.find((b) => b.bracketKey === "trade-sc") ?? brackets[0] ?? null;
  const currencyRows = computeCurrencyRows(
    economy.currencies,
    baseline?.currencies ?? null,
    economy.exPerDiv,
    baseline?.exPerDiv ?? 0,
  );

  const html = renderHtml({
    league: opts.league,
    patch: DEFAULT_PATCH,
    date: today,
    capturedAt: nowIso,
    ninjaSource: ninja.source,
    economySource: economy.source,
    economyCapturedLabel: economy.capturedLabel,
    baselineDate: baseline?.date ?? null,
    scLeague,
    brackets,
    currencyRows,
    exPerDiv: economy.exPerDiv,
    prevExPerDiv: baseline?.exPerDiv ?? 0,
    curatedBuilds,
    sqliteSkills,
    totalSnapshots: mergedHistory.snapshots.length,
  });

  validateGlossary(html);

  if (opts.writeHistory) {
    writeFileAtomic(opts.historyPath, `${JSON.stringify(mergedHistory, null, 2)}\n`);
  }
  writeFileAtomic(opts.outPath, html);

  const summary = {
    ok: true,
    league: opts.league,
    patch: DEFAULT_PATCH,
    date: today,
    capturedAt: nowIso,
    ninjaSource: ninja.source,
    economySource: economy.source,
    baselineDate: baseline?.date ?? null,
    isBaseline: !baseline,
    totalSnapshots: mergedHistory.snapshots.length,
    scTotalCharacters: scLeague?.total ?? 0,
    topAscendancy: scLeague?.ascendancies?.[0] ?? null,
    exPerDiv: economy.exPerDiv,
    currenciesTracked: currencyRows.length,
    curatedBuildsMatched: curatedBuilds.length,
    historyPath: opts.historyPath,
    outPath: opts.outPath,
    warnings: [...ninja.warnings, ...economy.warnings],
  };

  if (opts.json) {
    console.log(JSON.stringify(summary, null, 2));
  } else {
    console.log(
      `[meta-pulse] Generated ${opts.outPath} (${summary.isBaseline ? "baseline" : `vs ${summary.baselineDate}`}, ${fmtInt(summary.scTotalCharacters)} SC chars, ${summary.exPerDiv} ex per div, ${summary.currenciesTracked} economy items).`,
    );
    for (const w of summary.warnings) console.error(`[meta-pulse] WARNING: ${w}`);
  }
}

await main();
