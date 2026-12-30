#!/usr/bin/env node
/**
 * Local real-time telemetry & feedback dashboard for exile-mcp.
 *
 * Bridges live telemetry JSONL from the VPS (default: `ssh pd-vps01`) to a
 * local-only web UI (127.0.0.1:4318) over Server-Sent Events (SSE).
 * Zero external dependencies — pure Node 24+ ESM.
 *
 * Usage:
 *   node deploy/telemetry/dashboard/server.mjs
 *   node deploy/telemetry/dashboard/server.mjs --port 4318 --ssh-host pd-vps01
 *   node deploy/telemetry/dashboard/server.mjs --local-dir ./telemetry-data
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HTML_PATH = path.join(__dirname, "index.html");

/** Comma/space-separated list -> trimmed, lowercased, non-empty entries. */
export function parseIdList(raw) {
  return String(raw || "")
    .split(/[\s,]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

function monthKey(ev) {
  const ms = eventTimeMs(ev);
  const d = ms > 0 ? new Date(ms) : new Date();
  return d.toISOString().slice(0, 7);
}

/**
 * Builds an `isExcludedEvent(ev)` predicate for the owner's own traffic:
 *  - `ev.internal === true` (EXILE_MCP_TELEMETRY_INTERNAL=1 clients)
 *  - `ev.installId` equals / starts with an entry of `excludeInstallIds`
 *  - `ev.installId` equals SHA-256(`${rawId}:${YYYY-MM}`) for the event's UTC month
 *    (user_feedback events are also hashed via `getMonthlyAnonymousId(rawInstallId)`),
 *    or the raw id itself for backwards compatibility with any legacy unhashed events.
 */
export function makeExcludeMatcher({ excludeInstallIds = [], excludeRawIds = [] } = {}) {
  const prefixes = excludeInstallIds.map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const raws = excludeRawIds.map((s) => String(s).trim().toLowerCase()).filter(Boolean);
  const hashCache = new Map();
  const hashesFor = (month) => {
    let set = hashCache.get(month);
    if (!set) {
      set = new Set(raws.map((r) => crypto.createHash("sha256").update(`${r}:${month}`).digest("hex")));
      hashCache.set(month, set);
    }
    return set;
  };
  return function isExcludedEvent(ev) {
    if (ev?.internal === true) return true;
    const id = typeof ev?.installId === "string" ? ev.installId.toLowerCase() : "";
    if (!id) return false;
    if (prefixes.some((p) => id === p || id.startsWith(p))) return true;
    if (raws.length === 0) return false;
    return raws.includes(id) || hashesFor(monthKey(ev)).has(id);
  };
}

export function parseArgs(argv) {
  let port = Number(process.env.EXILE_MCP_DASHBOARD_PORT || "4318");
  let host = "127.0.0.1";
  let sshHost = process.env.EXILE_MCP_VPS_HOST || "pd-vps01";
  let remoteDir = process.env.EXILE_MCP_VPS_TELEMETRY_DIR || "/var/lib/exile-mcp-telemetry";
  let localDir = process.env.EXILE_MCP_LOCAL_TELEMETRY_DIR || null;
  let syncIntervalSec = Number(process.env.EXILE_MCP_DASHBOARD_SYNC_SEC || "45");
  let excludeInstallIds = parseIdList(process.env.EXILE_MCP_DASHBOARD_EXCLUDE_INSTALL_IDS);
  let excludeRawIds = parseIdList(process.env.EXILE_MCP_DASHBOARD_EXCLUDE_RAW_IDS);

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) port = Number(argv[++i]);
    else if (a === "--host" && argv[i + 1]) host = argv[++i];
    else if (a === "--ssh-host" && argv[i + 1]) sshHost = argv[++i];
    else if (a === "--remote-dir" && argv[i + 1]) remoteDir = argv[++i];
    else if (a === "--local-dir" && argv[i + 1]) localDir = argv[++i];
    else if (a === "--sync-sec" && argv[i + 1]) syncIntervalSec = Number(argv[++i]);
    else if (a === "--exclude-install-ids" && argv[i + 1]) excludeInstallIds = parseIdList(argv[++i]);
    else if (a === "--exclude-raw-ids" && argv[i + 1]) excludeRawIds = parseIdList(argv[++i]);
  }
  return {
    port: Number.isFinite(port) && port >= 0 ? port : 4318,
    host,
    sshHost,
    remoteDir,
    localDir,
    excludeInstallIds,
    excludeRawIds,
    syncIntervalSec: Number.isFinite(syncIntervalSec) && syncIntervalSec >= 5 ? syncIntervalSec : 45,
  };
}

function eventTimestamp(ev) {
  return ev?.receivedAt || ev?.timestamp || null;
}

function eventTimeMs(ev) {
  const ts = eventTimestamp(ev);
  if (!ts) return 0;
  const parsed = Date.parse(ts);
  return Number.isFinite(parsed) ? parsed : 0;
}

function canonicalizeForHash(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map(canonicalizeForHash);
  const out = {};
  for (const k of Object.keys(value).sort()) {
    out[k] = canonicalizeForHash(value[k]);
  }
  return out;
}

function eventKey(ev) {
  const ts = eventTimestamp(ev) || "";
  const id = ev?.installId || "";
  const kind = ev?.kind || "";
  const p = ev?.payload || {};
  const tool = p.tool || p.title || p.baseType || "";
  const lat = p.latencyMs ?? p.soldPriceEx ?? "";
  if (!tool && lat === "") {
    const digest = crypto
      .createHash("sha256")
      .update(JSON.stringify(canonicalizeForHash(p)))
      .digest("hex")
      .slice(0, 12);
    return `${ts}|${id}|${kind}|h:${digest}`;
  }
  return `${ts}|${id}|${kind}|${tool}|${lat}`;
}

/**
 * Normalize an error string into a stable grouping key: strip URLs, collapse
 * UUIDs and numbers, and cap length. Must stay identical to
 * scripts/triage-telemetry.mjs and deploy/telemetry/ingest-server.mjs.
 */
export function normalizeErrorKey(err) {
  return String(err || "")
    .replace(/https?:\/\/[^\s"'`<>]+/gi, "[url]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<n>")
    .replace(/\b\d+(?:\.\d+)?\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

/** Scrubbed, human-readable error sample safe to place in the dashboard DOM. */
export function sanitizeErrorSample(err, maxLen = 300) {
  return String(err || "")
    .replace(/https?:\/\/[^\s"'`<>]+/gi, "[url]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{16,})\b/g, "[redacted-token]")
    .replace(/\b[a-f0-9]{32,}\b/gi, "[redacted-hex-token]")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function normalizeTriageState(raw) {
  const base = { available: false, updatedAt: null, openIssues: [], lastRun: null };
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const issues = Array.isArray(raw.openIssues)
    ? raw.openIssues
        .filter((it) => it && typeof it === "object")
        .map((it) => ({
          number: Number.isFinite(it.number) ? it.number : null,
          url: typeof it.url === "string" && it.url.startsWith("https://github.com/") ? it.url : null,
          title: typeof it.title === "string" ? it.title.slice(0, 200) : "",
          state: typeof it.state === "string" && it.state ? it.state : "open",
          fingerprint: typeof it.fingerprint === "string" ? it.fingerprint.slice(0, 80) : null,
          count: Number.isFinite(it.count) ? it.count : 0,
          lastSeenAt: typeof it.lastSeenAt === "string" ? it.lastSeenAt : null,
          firstSeenAt: typeof it.firstSeenAt === "string" ? it.firstSeenAt : null,
        }))
        .slice(0, 100)
    : [];
  const lr = raw.lastRun && typeof raw.lastRun === "object" && !Array.isArray(raw.lastRun) ? raw.lastRun : null;
  return {
    available: true,
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : null,
    openIssues: issues,
    lastRun: lr
      ? {
          at: typeof lr.at === "string" ? lr.at : null,
          windowHours: Number.isFinite(lr.windowHours) ? lr.windowHours : null,
          candidates: Number.isFinite(lr.candidates) ? lr.candidates : null,
          created: Number.isFinite(lr.created) ? lr.created : 0,
          updated: Number.isFinite(lr.updated) ? lr.updated : 0,
          reopened: Number.isFinite(lr.reopened) ? lr.reopened : 0,
          skippedClosed: Number.isFinite(lr.skippedClosed) ? lr.skippedClosed : 0,
          unchanged: Number.isFinite(lr.unchanged) ? lr.unchanged : 0,
          capped: Number.isFinite(lr.capped) ? lr.capped : 0,
          failed: Number.isFinite(lr.failed) ? lr.failed : 0,
          error: typeof lr.error === "string" ? lr.error.slice(0, 200) : null,
        }
      : null,
  };
}

export function readTriageState(dir) {
  if (!dir) return normalizeTriageState(null);
  try {
    const raw = fs.readFileSync(path.join(dir, "triage-state.json"), "utf8");
    return normalizeTriageState(JSON.parse(raw));
  } catch {
    return normalizeTriageState(null);
  }
}

export function parseJsonlChunk(text) {
  const out = [];
  for (const raw of String(text || "").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("==>")) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        out.push(parsed);
      }
    } catch {
      // Ignore partial/malformed lines
    }
  }
  return out;
}

function percentile(sortedNums, p) {
  if (!sortedNums.length) return 0;
  const idx = Math.min(sortedNums.length - 1, Math.max(0, Math.ceil((p / 100) * sortedNums.length) - 1));
  return Math.round(sortedNums[idx] * 10) / 10;
}

function round4(n) {
  return Math.round(n * 10000) / 10000;
}

function parseSemver(v) {
  if (typeof v !== "string") return null;
  const m = v.trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] ? m[4].split(".") : null,
  };
}

function compareSemverDesc(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (pa && !pb) return -1;
  if (!pa && pb) return 1;
  if (!pa && !pb) return String(b).localeCompare(String(a));
  if (pa.major !== pb.major) return pb.major - pa.major;
  if (pa.minor !== pb.minor) return pb.minor - pa.minor;
  if (pa.patch !== pb.patch) return pb.patch - pa.patch;
  if (!pa.prerelease && pb.prerelease) return -1;
  if (pa.prerelease && !pb.prerelease) return 1;
  if (pa.prerelease && pb.prerelease) {
    const len = Math.max(pa.prerelease.length, pb.prerelease.length);
    for (let i = 0; i < len; i++) {
      const ia = pa.prerelease[i];
      const ib = pb.prerelease[i];
      if (ia === undefined) return 1;
      if (ib === undefined) return -1;
      const na = /^\d+$/.test(ia) ? Number(ia) : null;
      const nb = /^\d+$/.test(ib) ? Number(ib) : null;
      if (na !== null && nb !== null) {
        if (na !== nb) return nb - na;
      } else if (na !== null) {
        return 1;
      } else if (nb !== null) {
        return -1;
      } else if (ia !== ib) {
        return ib.localeCompare(ia);
      }
    }
  }
  return 0;
}

function normalizeClientEntry(rawName, rawVersion) {
  const cleanName = typeof rawName === "string" ? rawName.trim() : "";
  if (!cleanName) return null;
  const cleanVersion = typeof rawVersion === "string" ? rawVersion.trim() : "";
  if (cleanVersion) {
    return { name: cleanName, version: cleanVersion };
  }
  const m = cleanName.match(/^(.+?)[\s/]+v?(\d+\.\d+(?:\.\d+)?(?:-[0-9A-Za-z.]+)?)$/);
  if (m && m[1].trim()) {
    return { name: m[1].trim(), version: m[2] };
  }
  return { name: cleanName, version: "unknown" };
}

function isToolOutcomeError(payload, summary) {
  const ok = payload?.ok !== false;
  const expectedRefusal = summary?.expected_refusal === true;
  return (!ok || typeof summary?.error === "string") && !expectedRefusal;
}

const LATENCY_HISTOGRAM_BUCKETS = [
  { label: "<50ms", minMs: 0, maxMs: 50 },
  { label: "50-150ms", minMs: 50, maxMs: 150 },
  { label: "150-500ms", minMs: 150, maxMs: 500 },
  { label: "500ms-1s", minMs: 500, maxMs: 1000 },
  { label: "1-2s", minMs: 1000, maxMs: 2000 },
  { label: "2s+", minMs: 2000, maxMs: null },
];

function parseWindowMs(windowParam) {
  const w = String(windowParam || "30d").toLowerCase();
  if (w === "1h") return 60 * 60 * 1000;
  if (w === "24h" || w === "1d") return 24 * 60 * 60 * 1000;
  if (w === "7d") return 7 * 24 * 60 * 60 * 1000;
  if (w === "30d") return 30 * 24 * 60 * 60 * 1000;
  if (w === "all") return 0;
  const m = w.match(/^(\d+)d$/);
  if (m) return Number(m[1]) * 24 * 60 * 60 * 1000;
  return 30 * 24 * 60 * 60 * 1000;
}

function shortInstallId(id) {
  if (!id || typeof id !== "string") return "unknown";
  if (id.length <= 12) return id;
  return `${id.slice(0, 6)}…${id.slice(-4)}`;
}

/**
 * Pure aggregation over parsed telemetry events for the dashboard snapshot API.
 */
export const PRICING_METHODS = ["live_comps", "heuristic_fallback"];
export const PRICE_SOURCES = ["live_comps", "heuristic", "none"];

/** Mirrors normalizePricingMethod in src/economy/pricing.ts (dashboard is standalone zero-dep JS). */
export function normalizeDashboardPricingMethod(raw) {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  if (v === "live_comps") return "live_comps";
  if (v === "heuristic_fallback" || v === "zero_comp_fundamental_heuristic") return "heuristic_fallback";
  return null;
}

export function normalizeDashboardPriceSource(raw) {
  if (typeof raw !== "string") return null;
  const v = raw.trim().toLowerCase();
  return PRICE_SOURCES.includes(v) ? v : null;
}

export function buildDashboardSnapshot(events, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const windowLabel = opts.window || "30d";
  const windowMs = parseWindowMs(windowLabel);
  const cutoffMs = windowMs > 0 ? nowMs - windowMs : 0;

  const includeSelf = opts.includeSelf === true;
  const isExcludedEvent = opts.isExcludedEvent || makeExcludeMatcher(opts);
  const inWindow = (e) => {
    const ms = eventTimeMs(e);
    return cutoffMs <= 0 || ms === 0 || ms >= cutoffMs;
  };

  const sortedEvery = [...events].sort((a, b) => eventTimeMs(b) - eventTimeMs(a));
  const excludedEvents = includeSelf ? 0 : sortedEvery.filter((e) => inWindow(e) && isExcludedEvent(e)).length;
  const sortedAll = includeSelf ? sortedEvery : sortedEvery.filter((e) => !isExcludedEvent(e));
  const filtered = cutoffMs > 0 ? sortedAll.filter(inWindow) : sortedAll;
  const activeCutoffMs = nowMs - 7 * 24 * 60 * 60 * 1000;
  const activeInstallIds = new Set();
  for (const ev of sortedAll) {
    const ms = eventTimeMs(ev);
    if (ms > 0 && ms >= activeCutoffMs && typeof ev.installId === "string" && ev.installId) {
      activeInstallIds.add(ev.installId);
    }
  }

  const byDay = new Map();
  const byHour = new Map();
  const byTool = new Map();
  const byVersion = new Map();
  const byClient = new Map();
  const clientsNormalizedMap = new Map();
  const byInstall = new Map();
  const errorsMap = new Map();
  const unknownModsMap = new Map();
  const craftActionsMap = new Map();
  const unmatchedMechanicsMap = new Map();
  const zeroResultByTool = new Map();
  const rateLimitByTool = new Map();
  const moduleActionMap = new Map();
  const moduleNameMap = new Map();
  const pobEngineModesMap = new Map();
  const pobEstimationMethodsMap = new Map();
  const pobFailureStagesMap = new Map();
  const tradeHttpStatusesMap = new Map();
  const tradeStatMatchTypesMap = new Map();
  const phaseMsMap = new Map();
  const craftOutcomeByLever = new Map();
  const craftOutcomeByItemClass = new Map();
  const overlayByMode = new Map();
  const overlayByAction = new Map();
  const latencyHistogram = LATENCY_HISTOGRAM_BUCKETS.map((b) => ({
    label: b.label,
    minMs: b.minMs,
    maxMs: b.maxMs,
    count: 0,
    errorCount: 0,
  }));

  const feedback = [];
  const saleReports = [];
  const calibrationDrift = [];
  const slowCalls = [];
  const allLatencies = [];

  let toolOutcomes = 0;
  let errorCount = 0;
  let expectedRefusalCount = 0;
  let coreDirectCalls = 0;
  let dispatcherCalls = 0;
  let tradeCacheHits = 0;
  let tradeCacheMisses = 0;
  let craftOutcomeTotal = 0;
  let craftOutcomeHits = 0;
  let overlayTotal = 0;
  let overlayOk = 0;
  let priceCheckCount = 0;
  let heuristicFallbackCount = 0;
  let liveCompsCount = 0;
  let rateLimitCount = 0;
  let unverifiedRulesCount = 0;
  let unmatchedMechanicsCount = 0;
  let zeroCompFallbackCount = 0;
  let priceSourceLiveCount = 0;
  let priceSourceHeuristicCount = 0;
  let priceSourceNoneCount = 0;
  let priceSourceUnknownCount = 0;
  let unknownPricingMethodCount = 0;
  let legacyZeroCompMethodCount = 0;
  let totalCraftChecks = 0;
  let recommendationReplacedCount = 0;
  let invalidStepsRemovedCount = 0;
  let unrecognizedTokensCount = 0;
  let unknownModCount = 0;
  let zeroResultSearchCount = 0;
  const fallbackReasons = new Map();

  for (const ev of filtered) {
    const ts = eventTimestamp(ev);
    const ms = eventTimeMs(ev);
    const dayKey = (ev.receivedDate || (ts ? ts.slice(0, 10) : "unknown"));
    const hourKey = ts ? `${ts.slice(0, 13)}:00` : "unknown";
    const kind = ev.kind || "unknown";
    const version = ev.exileMcpVersion || "unknown";
    const installId = ev.installId || "unknown";
    const payload = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
    const evSummary = payload.summary && typeof payload.summary === "object" ? payload.summary : {};
    const evIsError = kind === "tool_outcome" && isToolOutcomeError(payload, evSummary);
    const evLatencyMs =
      kind === "tool_outcome" && typeof payload.latencyMs === "number" && Number.isFinite(payload.latencyMs)
        ? payload.latencyMs
        : null;

    // Daily buckets
    if (dayKey !== "unknown") {
      const d = byDay.get(dayKey) || { date: dayKey, total: 0, tool_outcome: 0, sale_report: 0, user_feedback: 0, errors: 0, latencies: [] };
      d.total++;
      if (kind === "tool_outcome") d.tool_outcome++;
      else if (kind === "sale_report") d.sale_report++;
      else if (kind === "user_feedback") d.user_feedback++;
      if (evIsError) d.errors++;
      if (evLatencyMs !== null && evLatencyMs >= 0) d.latencies.push(evLatencyMs);
      byDay.set(dayKey, d);
    }

    // Hourly buckets (for 24h view)
    if (hourKey !== "unknown") {
      const h = byHour.get(hourKey) || { hour: hourKey, total: 0, tool_outcome: 0, errors: 0, latencies: [] };
      h.total++;
      if (kind === "tool_outcome") h.tool_outcome++;
      if (evIsError) h.errors++;
      if (evLatencyMs !== null && evLatencyMs >= 0) h.latencies.push(evLatencyMs);
      byHour.set(hourKey, h);
    }

    // Version adoption
    const vRec = byVersion.get(version) || {
      version,
      events: 0,
      toolOutcomes: 0,
      errors: 0,
      latencies: [],
      priceChecks: 0,
      heuristicFallbacks: 0,
      tradeSearches: 0,
      zeroResults: 0,
      installs: new Set(),
      lastSeen: ts,
    };
    vRec.events++;
    if (installId !== "unknown") vRec.installs.add(installId);
    if (ts && (!vRec.lastSeen || ts > vRec.lastSeen)) vRec.lastSeen = ts;
    byVersion.set(version, vRec);

    // Install tracking
    if (installId !== "unknown") {
      const inst = byInstall.get(installId) || {
        id: installId,
        shortId: shortInstallId(installId),
        events: 0,
        latestVersion: version,
        latestAt: ts,
        latestMs: ms,
        clientName: null,
        clientVersion: null,
        platform: null,
        hasPobEngine: null,
        hasPoesessid: null,
        tools: new Set(),
      };
      inst.events++;
      if (ms >= inst.latestMs) {
        inst.latestMs = ms;
        inst.latestAt = ts;
        inst.latestVersion = version;
      }
      if (payload.tool) inst.tools.add(payload.tool);
      const env = payload.env && typeof payload.env === "object" ? payload.env : null;
      if (env) {
        if (typeof env.clientName === "string" && env.clientName) {
          inst.clientName = env.clientName;
          if (typeof env.clientVersion === "string" && env.clientVersion) inst.clientVersion = env.clientVersion;
        }
        if (typeof env.platform === "string" && env.platform) inst.platform = env.platform;
        if (typeof env.hasPobEngine === "boolean") inst.hasPobEngine = env.hasPobEngine;
        if (typeof env.hasPoesessid === "boolean") inst.hasPoesessid = env.hasPoesessid;
      }
      byInstall.set(installId, inst);
    }

    if (kind === "tool_outcome") {
      toolOutcomes++;
      vRec.toolOutcomes++;
      const tool = typeof payload.tool === "string" ? payload.tool : "unknown";
      const ok = payload.ok !== false;
      const latencyMs = evLatencyMs;
      const summary = evSummary;
      const args = payload.args && typeof payload.args === "object" ? payload.args : {};
      const env = payload.env && typeof payload.env === "object" ? payload.env : {};

      if (typeof env.clientName === "string" && env.clientName) {
        const cKey = env.clientVersion ? `${env.clientName} ${env.clientVersion}` : env.clientName;
        byClient.set(cKey, (byClient.get(cKey) || 0) + 1);
        const norm = normalizeClientEntry(env.clientName, env.clientVersion);
        if (norm) {
          const cRec = clientsNormalizedMap.get(norm.name) || { name: norm.name, count: 0, versions: new Map() };
          cRec.count++;
          cRec.versions.set(norm.version, (cRec.versions.get(norm.version) || 0) + 1);
          clientsNormalizedMap.set(norm.name, cRec);
        }
      }

      const expectedRefusal = summary.expected_refusal === true;
      if (expectedRefusal) expectedRefusalCount++;
      const isError = evIsError;

      // Module funnel
      if (tool === "poe2_module") {
        dispatcherCalls++;
        const rawAction = args.action ?? summary.action;
        const action = typeof rawAction === "string" && rawAction.trim() ? rawAction.trim() : "unknown";
        moduleActionMap.set(action, (moduleActionMap.get(action) || 0) + 1);
        const rawModule = args.module ?? summary.module;
        const modName = typeof rawModule === "string" && rawModule.trim() ? rawModule.trim() : "unknown";
        const mRec = moduleNameMap.get(modName) || { module: modName, count: 0, errors: 0 };
        mRec.count++;
        if (isError) mRec.errors++;
        moduleNameMap.set(modName, mRec);
      } else {
        coreDirectCalls++;
      }

      // PoB diagnostics
      const rawEngineMode = typeof summary.pob_engine_mode === "string" && summary.pob_engine_mode
        ? summary.pob_engine_mode
        : (typeof summary.engineMode === "string" && summary.engineMode ? summary.engineMode : null);
      if (rawEngineMode) pobEngineModesMap.set(rawEngineMode, (pobEngineModesMap.get(rawEngineMode) || 0) + 1);
      const rawEstMethod = typeof summary.estimation_method === "string" && summary.estimation_method
        ? summary.estimation_method
        : (typeof summary.estimationMethod === "string" && summary.estimationMethod ? summary.estimationMethod : null);
      if (rawEstMethod) pobEstimationMethodsMap.set(rawEstMethod, (pobEstimationMethodsMap.get(rawEstMethod) || 0) + 1);
      const rawFailStage = typeof summary.failure_stage === "string" && summary.failure_stage
        ? summary.failure_stage
        : (typeof summary.failureStage === "string" && summary.failureStage ? summary.failureStage : null);
      if (rawFailStage) pobFailureStagesMap.set(rawFailStage, (pobFailureStagesMap.get(rawFailStage) || 0) + 1);

      // Trade pressure
      if (summary.cacheHit === true) tradeCacheHits++;
      else if (summary.cacheHit === false) tradeCacheMisses++;
      if (typeof summary.tradeHttpStatusBucket === "string" && summary.tradeHttpStatusBucket) {
        tradeHttpStatusesMap.set(summary.tradeHttpStatusBucket, (tradeHttpStatusesMap.get(summary.tradeHttpStatusBucket) || 0) + 1);
      }
      if (summary.statMatchTypes && typeof summary.statMatchTypes === "object" && !Array.isArray(summary.statMatchTypes)) {
        for (const [type, cnt] of Object.entries(summary.statMatchTypes)) {
          const n = Number(cnt);
          if (type && Number.isFinite(n) && n > 0) {
            tradeStatMatchTypesMap.set(type, (tradeStatMatchTypesMap.get(type) || 0) + n);
          }
        }
      }

      // Phase breakdown
      if (summary.phase_ms && typeof summary.phase_ms === "object" && !Array.isArray(summary.phase_ms)) {
        for (const [phase, val] of Object.entries(summary.phase_ms)) {
          if (phase && typeof val === "number" && Number.isFinite(val) && val >= 0) {
            const list = phaseMsMap.get(phase) || [];
            list.push(val);
            phaseMsMap.set(phase, list);
          }
        }
      }

      const tRec = byTool.get(tool) || { tool, count: 0, errors: 0, latencies: [], slowCount: 0, lastAt: ts };
      tRec.count++;
      if (isError) tRec.errors++;
      if (latencyMs !== null) {
        tRec.latencies.push(latencyMs);
        vRec.latencies.push(latencyMs);
        allLatencies.push(latencyMs);
        if (latencyMs >= 0) {
          for (const bucket of latencyHistogram) {
            if (bucket.maxMs === null || latencyMs < bucket.maxMs) {
              bucket.count++;
              if (isError) bucket.errorCount++;
              break;
            }
          }
        }
        if (latencyMs >= 500) {
          tRec.slowCount++;
          slowCalls.push({
            tool,
            latencyMs: Math.round(latencyMs * 10) / 10,
            ok,
            engineMode: summary.engineMode ?? null,
            version,
            installShort: shortInstallId(installId),
            receivedAt: ts,
          });
        }
      }
      if (ts && (!tRec.lastAt || ts > tRec.lastAt)) tRec.lastAt = ts;
      byTool.set(tool, tRec);

      if (isError) {
        errorCount++;
        vRec.errors++;
        const errMsg = typeof summary.error === "string" && summary.error ? summary.error : "tool_error";
        const normalized = normalizeErrorKey(errMsg) || "tool_error";
        const sig = `${tool}::${normalized}`;
        const prev = errorsMap.get(sig) || {
          tool,
          error: normalized,
          sample: sanitizeErrorSample(errMsg),
          count: 0,
          latestAt: ts,
          firstAt: ts,
          version,
          versions: new Set(),
          byVersion: new Map(),
          installs: new Set(),
        };
        prev.count++;
        if (typeof version === "string") {
          prev.versions.add(version);
          prev.byVersion.set(version, (prev.byVersion.get(version) || 0) + 1);
        }
        if (installId !== "unknown") prev.installs.add(installId);
        if (ts && (!prev.latestAt || ts > prev.latestAt)) {
          prev.latestAt = ts;
          prev.version = version;
        }
        if (ts && (!prev.firstAt || ts < prev.firstAt)) prev.firstAt = ts;
        errorsMap.set(sig, prev);
      }

      if (Array.isArray(summary.unknownModTemplates)) {
        for (const tmpl of summary.unknownModTemplates) {
          if (typeof tmpl !== "string" || !tmpl.trim()) continue;
          const cleanTmpl = tmpl.trim();
          unknownModCount++;
          const prev = unknownModsMap.get(cleanTmpl) || { template: cleanTmpl, count: 0, tools: new Set(), latestAt: ts };
          prev.count++;
          prev.tools.add(tool);
          if (ts && (!prev.latestAt || ts > prev.latestAt)) prev.latestAt = ts;
          unknownModsMap.set(cleanTmpl, prev);
        }
      }

      const eventPricingMethod = normalizeDashboardPricingMethod(summary.pricingMethod);
      const isZeroCompFallback =
        summary.zeroCompFallback === true ||
        (typeof summary.pricingMethod === "string" ? summary.pricingMethod.trim().toLowerCase() : "") ===
          "zero_comp_fundamental_heuristic" ||
        (eventPricingMethod === "heuristic_fallback" && summary.compCount === 0);
      if (tool === "poe2_price_item" && isZeroCompFallback) zeroCompFallbackCount++;

      if (tool.startsWith("poe2_trade_")) {
        vRec.tradeSearches++;
        if (summary.total === 0) {
          zeroResultSearchCount++;
          vRec.zeroResults++;
          const prev = zeroResultByTool.get(tool) || { tool, count: 0, latestAt: ts };
          prev.count++;
          if (ts && (!prev.latestAt || ts > prev.latestAt)) prev.latestAt = ts;
          zeroResultByTool.set(tool, prev);
        }
      }

      if (tool.startsWith("poe2_craft_")) {
        totalCraftChecks++;
        const verdict =
          typeof summary.validationVerdict === "string"
            ? summary.validationVerdict
            : typeof summary.verdict === "string"
              ? summary.verdict
              : null;
        if (verdict === "recommendation-replaced") recommendationReplacedCount++;
        if (verdict === "invalid-steps-removed") invalidStepsRemovedCount++;
        if (summary.actionToken === "other_unrecognized") {
          unrecognizedTokensCount++;
        } else if (
          typeof summary.actionToken === "string" &&
          summary.actionToken &&
          (verdict === "unverified-rules-used" ||
            verdict === "invalid-steps-removed" ||
            verdict === "recommendation-replaced" ||
            verdict === "invalid")
        ) {
          if (summary.reasonCode === "unrecognized_action") unrecognizedTokensCount++;
        }
        if (typeof summary.actionToken === "string" && summary.actionToken) {
          const reasonCode = typeof summary.reasonCode === "string" ? summary.reasonCode : "unknown";
          const status =
            verdict === "recommendation-replaced"
              ? "recommendation-replaced"
              : summary.actionToken === "other_unrecognized" || reasonCode === "unrecognized_action"
                ? "unrecognized"
                : "blocked";
          const key = `${tool}::${status}::${summary.actionToken}::${reasonCode}`;
          const prev = craftActionsMap.get(key) || {
            tool,
            status,
            actionToken: summary.actionToken,
            reasonCode,
            validationVerdict: verdict,
            count: 0,
            latestAt: ts,
          };
          prev.count++;
          if (ts && (!prev.latestAt || ts > prev.latestAt)) prev.latestAt = ts;
          craftActionsMap.set(key, prev);
        }
      }

      if (summary.rateLimited === true || (typeof summary.error === "string" && /\b429\b|rate[- ]?limit/i.test(summary.error))) {
        rateLimitByTool.set(tool, (rateLimitByTool.get(tool) || 0) + 1);
      }

      if (tool === "poe2_price_item") {
        priceCheckCount++;
        vRec.priceChecks++;
        const rawMethod = typeof summary.pricingMethod === "string" ? summary.pricingMethod.toLowerCase() : "";
        if (rawMethod === "zero_comp_fundamental_heuristic") legacyZeroCompMethodCount++;
        if (eventPricingMethod === "heuristic_fallback") {
          heuristicFallbackCount++;
          vRec.heuristicFallbacks++;
          const reason = typeof summary.fallbackReason === "string" && summary.fallbackReason ? summary.fallbackReason : "unspecified";
          fallbackReasons.set(reason, (fallbackReasons.get(reason) || 0) + 1);
        } else if (eventPricingMethod === "live_comps") {
          liveCompsCount++;
          const ratio = typeof summary.calibrationRatio === "number" ? summary.calibrationRatio : null;
          if (ratio !== null && (ratio >= 1.5 || ratio <= 0.67)) {
            calibrationDrift.push({
              baseType: summary.baseType ?? "unknown",
              itemClass: summary.itemClass ?? "unknown",
              ilvl: summary.ilvl ?? null,
              liveMidDiv: summary.liveMidDiv ?? null,
              heuristicMidDiv: summary.heuristicMidDiv ?? null,
              calibrationRatio: ratio,
              compCount: summary.compCount ?? null,
              usedLevel: summary.usedLevel ?? null,
              receivedAt: ts,
            });
          }
        } else {
          unknownPricingMethodCount++;
        }
        const eventPriceSource = normalizeDashboardPriceSource(summary.priceSource) ?? (eventPricingMethod === "live_comps" ? "live_comps" : eventPricingMethod === "heuristic_fallback" ? "heuristic" : null);
        if (eventPriceSource === "live_comps") priceSourceLiveCount++;
        else if (eventPriceSource === "heuristic") priceSourceHeuristicCount++;
        else if (eventPriceSource === "none") priceSourceNoneCount++;
        else priceSourceUnknownCount++;
      }

      if (summary.rateLimited === true) rateLimitCount++;
      if (summary.unverifiedRulesUsed === true) unverifiedRulesCount++;
      if ((tool === "poe2_explain_mechanic" || tool === "poe2_search_knowledge") && summary.matched === false) {
        unmatchedMechanicsCount++;
        const rawQuery = summary.topic ?? args.topic ?? args.query ?? "";
        const query = typeof rawQuery === "string" ? sanitizeErrorSample(rawQuery, 120).trim() : "";
        if (query.length > 0) {
          const key = `${tool}::${query}`;
          const prev = unmatchedMechanicsMap.get(key) || { tool, query, count: 0, latestAt: ts };
          prev.count++;
          if (ts && (!prev.latestAt || ts > prev.latestAt)) prev.latestAt = ts;
          unmatchedMechanicsMap.set(key, prev);
        }
      }
    } else if (kind === "craft_outcome") {
      craftOutcomeTotal++;
      const isHit = payload.hit === true;
      if (isHit) craftOutcomeHits++;
      const lever = typeof payload.lever === "string" && payload.lever.trim() ? payload.lever.trim() : "unknown";
      const lRec = craftOutcomeByLever.get(lever) || { lever, total: 0, hits: 0 };
      lRec.total++;
      if (isHit) lRec.hits++;
      craftOutcomeByLever.set(lever, lRec);
      const itemClass = typeof payload.itemClass === "string" && payload.itemClass.trim() ? payload.itemClass.trim() : "unknown";
      const icRec = craftOutcomeByItemClass.get(itemClass) || { itemClass, total: 0, hits: 0 };
      icRec.total++;
      if (isHit) icRec.hits++;
      craftOutcomeByItemClass.set(itemClass, icRec);
    } else if (kind === "overlay_action") {
      overlayTotal++;
      const isOk = payload.ok !== false;
      if (isOk) overlayOk++;
      const mode = typeof payload.mode === "string" && payload.mode.trim() ? payload.mode.trim() : "unknown";
      const mRec = overlayByMode.get(mode) || { mode, total: 0, ok: 0 };
      mRec.total++;
      if (isOk) mRec.ok++;
      overlayByMode.set(mode, mRec);
      const action = typeof payload.action === "string" && payload.action.trim() ? payload.action.trim() : "unknown";
      const aRec = overlayByAction.get(action) || { action, total: 0, ok: 0 };
      aRec.total++;
      if (isOk) aRec.ok++;
      overlayByAction.set(action, aRec);
    } else if (kind === "sale_report") {
      const soldEx = typeof payload.soldPriceEx === "number" ? payload.soldPriceEx : null;
      const minEx = typeof payload.estimatedMinEx === "number" ? payload.estimatedMinEx : null;
      const maxEx = typeof payload.estimatedMaxEx === "number" ? payload.estimatedMaxEx : null;
      const midEx = minEx !== null && maxEx !== null ? (minEx + maxEx) / 2 : null;
      const relError = soldEx !== null && midEx && midEx > 0 ? Math.round((Math.abs(soldEx - midEx) / midEx) * 100) / 100 : null;
      saleReports.push({
        baseType: payload.baseType ?? "unknown",
        itemClass: payload.itemClass ?? "unknown",
        ilvl: payload.ilvl ?? null,
        rarity: payload.rarity ?? null,
        soldPriceRaw: payload.soldPriceRaw ?? null,
        soldPriceEx: soldEx,
        estimatedMinEx: minEx,
        estimatedMaxEx: maxEx,
        relError,
        league: payload.league ?? null,
        version,
        installShort: shortInstallId(installId),
        receivedAt: ts,
        payload,
      });
    } else if (kind === "user_feedback") {
      feedback.push({
        id: eventKey(ev),
        feedbackKind: payload.feedbackKind ?? "bug",
        title: payload.title ?? "(untitled)",
        description: payload.description ?? "",
        toolName: payload.toolName ?? null,
        reproSummary: payload.reproSummary ?? null,
        version,
        patch: ev.patch ?? null,
        installShort: shortInstallId(installId),
        receivedAt: ts,
      });
    }
  }

  allLatencies.sort((a, b) => a - b);
  const tools = [...byTool.values()]
    .map((t) => {
      const lats = [...t.latencies].sort((a, b) => a - b);
      return {
        tool: t.tool,
        count: t.count,
        errors: t.errors,
        errorRatePct: t.count > 0 ? Math.round((t.errors / t.count) * 1000) / 10 : 0,
        p50Ms: percentile(lats, 50),
        p95Ms: percentile(lats, 95),
        maxMs: lats.length ? Math.round(lats[lats.length - 1] * 10) / 10 : 0,
        slowCount: t.slowCount,
        lastAt: t.lastAt,
      };
    })
    .sort((a, b) => b.count - a.count);

  const versions = [...byVersion.values()]
    .map((v) => ({
      version: v.version,
      events: v.events,
      installs: v.installs.size,
      toolOutcomes: v.toolOutcomes,
      errors: v.errors,
      errorRatePct: v.toolOutcomes > 0 ? Math.round((v.errors / v.toolOutcomes) * 1000) / 10 : 0,
      activeInstalls7d: [...v.installs].filter((id) => activeInstallIds.has(id)).length,
      lastSeen: v.lastSeen,
    }))
    .sort((a, b) => b.events - a.events);

  const installs = [...byInstall.values()]
    .map((inst) => ({
      shortId: inst.shortId,
      events: inst.events,
      latestVersion: inst.latestVersion,
      latestAt: inst.latestAt,
      clientName: inst.clientName,
      platform: inst.platform,
      hasPobEngine: inst.hasPobEngine,
      hasPoesessid: inst.hasPoesessid,
      uniqueTools: inst.tools.size,
    }))
    .sort((a, b) => (b.latestAt || "").localeCompare(a.latestAt || ""));

  const clients = [...byClient.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);

  const autoTriage = normalizeTriageState(opts.autoTriage);
  const openIssueByFp = new Map();
  for (const issue of autoTriage.openIssues) {
    if (issue && typeof issue.fingerprint === "string" && issue.fingerprint) {
      openIssueByFp.set(issue.fingerprint, issue);
    }
  }

  const semverVersions = [...byVersion.keys()].filter((v) => parseSemver(v) !== null).sort(compareSemverDesc);
  const latestSemver = semverVersions.length > 0 ? semverVersions[0] : null;

  const versionHealth = [...byVersion.values()]
    .map((v) => {
      const lats = [...v.latencies].sort((a, b) => a - b);
      const calls = v.toolOutcomes;
      return {
        version: v.version,
        calls,
        errors: v.errors,
        errorRate: calls > 0 ? round4(v.errors / calls) : 0,
        p50Ms: percentile(lats, 50),
        p95Ms: percentile(lats, 95),
        heuristicRate: v.priceChecks > 0 ? round4(v.heuristicFallbacks / v.priceChecks) : 0,
        zeroResultRate: v.tradeSearches > 0 ? round4(v.zeroResults / v.tradeSearches) : 0,
        installs: v.installs.size,
      };
    })
    .sort((a, b) => compareSemverDesc(a.version, b.version));

  const platformCounts = new Map();
  const hasPobEngineCounts = { yes: 0, no: 0, unknown: 0 };
  const hasPoesessidCounts = { yes: 0, no: 0, unknown: 0 };
  for (const inst of byInstall.values()) {
    const plat = inst.platform || "unknown";
    platformCounts.set(plat, (platformCounts.get(plat) || 0) + 1);
    if (inst.hasPobEngine === true) hasPobEngineCounts.yes++;
    else if (inst.hasPobEngine === false) hasPobEngineCounts.no++;
    else hasPobEngineCounts.unknown++;
    if (inst.hasPoesessid === true) hasPoesessidCounts.yes++;
    else if (inst.hasPoesessid === false) hasPoesessidCounts.no++;
    else hasPoesessidCounts.unknown++;
  }
  const environments = {
    platforms: [...platformCounts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    hasPobEngine: hasPobEngineCounts,
    hasPoesessid: hasPoesessidCounts,
    clientsNormalized: [...clientsNormalizedMap.values()]
      .map((c) => ({
        name: c.name,
        count: c.count,
        versions: [...c.versions.entries()]
          .map(([version, count]) => ({ version, count }))
          .sort((a, b) => b.count - a.count || compareSemverDesc(a.version, b.version)),
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
  };

  const moduleFunnel = {
    coreDirectCalls,
    dispatcherCalls,
    byAction: [...moduleActionMap.entries()]
      .map(([action, count]) => ({ action, count }))
      .sort((a, b) => b.count - a.count || a.action.localeCompare(b.action)),
    byModule: [...moduleNameMap.values()]
      .sort((a, b) => b.count - a.count || a.module.localeCompare(b.module)),
  };

  const craftOutcomes = {
    total: craftOutcomeTotal,
    hits: craftOutcomeHits,
    hitRate: craftOutcomeTotal > 0 ? round4(craftOutcomeHits / craftOutcomeTotal) : 0,
    byLever: [...craftOutcomeByLever.values()]
      .map((l) => ({
        lever: l.lever,
        total: l.total,
        hits: l.hits,
        hitRate: l.total > 0 ? round4(l.hits / l.total) : 0,
      }))
      .sort((a, b) => b.total - a.total || a.lever.localeCompare(b.lever)),
    byItemClass: [...craftOutcomeByItemClass.values()]
      .sort((a, b) => b.total - a.total || a.itemClass.localeCompare(b.itemClass)),
  };

  const overlayActions = {
    total: overlayTotal,
    ok: overlayOk,
    byMode: [...overlayByMode.values()]
      .sort((a, b) => b.total - a.total || a.mode.localeCompare(b.mode)),
    byAction: [...overlayByAction.values()]
      .sort((a, b) => b.total - a.total || a.action.localeCompare(b.action)),
  };

  const toKeyCountList = (map) =>
    [...map.entries()]
      .map(([key, count]) => ({ key, count }))
      .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));

  const pobDiagnostics = {
    engineModes: toKeyCountList(pobEngineModesMap),
    estimationMethods: toKeyCountList(pobEstimationMethodsMap),
    failureStages: toKeyCountList(pobFailureStagesMap),
  };

  const tradePressure = {
    cacheHits: tradeCacheHits,
    cacheMisses: tradeCacheMisses,
    httpStatuses: [...tradeHttpStatusesMap.entries()]
      .map(([bucket, count]) => ({ bucket, count }))
      .sort((a, b) => b.count - a.count || a.bucket.localeCompare(b.bucket)),
    statMatchTypes: [...tradeStatMatchTypesMap.entries()]
      .map(([type, count]) => ({ type, count }))
      .sort((a, b) => b.count - a.count || a.type.localeCompare(b.type)),
  };

  const phaseBreakdown = [...phaseMsMap.entries()]
    .map(([phase, vals]) => {
      const sorted = [...vals].sort((a, b) => a - b);
      const sum = sorted.reduce((s, n) => s + n, 0);
      return {
        phase,
        avgMs: Math.round((sum / sorted.length) * 10) / 10,
        p95Ms: percentile(sorted, 95),
        count: sorted.length,
      };
    })
    .sort((a, b) => b.avgMs - a.avgMs || a.phase.localeCompare(b.phase));

  const errors = [...errorsMap.values()]
    .map((e) => {
      const toolCount = byTool.get(e.tool)?.count || 0;
      const fingerprint = crypto
        .createHash("sha256")
        .update(`error::${e.tool}::${e.error}`)
        .digest("hex");
      const sortedVersionEntries = [...e.byVersion.entries()].sort((a, b) => a[0].localeCompare(b[0]));
      const byVersionObj = {};
      for (const [v, cnt] of sortedVersionEntries) byVersionObj[v] = cnt;
      const seenInLatest = latestSemver !== null && e.byVersion.has(latestSemver);
      const seenInOlder = latestSemver !== null && [...e.byVersion.keys()].some((v) => v !== latestSemver);
      let regressionStatus = "legacy_only";
      if (latestSemver === null) regressionStatus = "persistent";
      else if (seenInLatest && !seenInOlder) regressionStatus = "new_in_latest";
      else if (seenInLatest && seenInOlder) regressionStatus = "persistent";
      const matchedIssue = openIssueByFp.get(fingerprint);
      const linkedIssue = matchedIssue
        ? {
            number: matchedIssue.number,
            url: matchedIssue.url,
            state: matchedIssue.state || "open",
            title: matchedIssue.title,
          }
        : null;
      return {
        tool: e.tool,
        error: e.error,
        sample: e.sample,
        count: e.count,
        shareOfToolPct: toolCount > 0 ? Math.round((e.count / toolCount) * 1000) / 10 : 0,
        versions: [...e.versions].sort(),
        byVersion: byVersionObj,
        fingerprint,
        regressionStatus,
        linkedIssue,
        installs: e.installs.size,
        firstAt: e.firstAt,
        latestAt: e.latestAt,
        version: e.version,
      };
    })
    .sort((a, b) => b.count - a.count || (b.latestAt || "").localeCompare(a.latestAt || ""));

  const unknownModTemplates = [...unknownModsMap.values()]
    .map((m) => ({ template: m.template, count: m.count, tools: [...m.tools].sort(), latestAt: m.latestAt }))
    .sort((a, b) => b.count - a.count || a.template.localeCompare(b.template))
    .slice(0, 50);

  const allCraftActions = [...craftActionsMap.values()]
    .map((a) => ({
      tool: a.tool,
      status: a.status,
      actionToken: a.actionToken,
      reasonCode: a.reasonCode,
      validationVerdict: a.validationVerdict,
      count: a.count,
      latestAt: a.latestAt,
    }))
    .sort((a, b) => b.count - a.count || a.actionToken.localeCompare(b.actionToken));

  const blockedOrUnrecognizedCraftCount = allCraftActions
    .filter((a) => a.status !== "recommendation-replaced")
    .reduce((n, a) => n + a.count, 0);

  const craftActions = allCraftActions.slice(0, 50);

  const craftValidation = {
    totalCraftChecks,
    recommendationReplacedCount,
    recommendationReplacedPct: totalCraftChecks > 0 ? Math.round((recommendationReplacedCount / totalCraftChecks) * 1000) / 10 : 0,
    invalidStepsRemovedCount,
    unrecognizedTokensCount,
    blockedOrUnrecognizedCount: blockedOrUnrecognizedCraftCount,
  };

  const rateLimitByToolSorted = [...rateLimitByTool.entries()]
    .map(([tool, count]) => ({ tool, count }))
    .sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool));

  const pctOfPriceChecks = (n) => (priceCheckCount > 0 ? Math.round((n / priceCheckCount) * 1000) / 10 : 0);
  const pricingBuckets = {
    liveComps: liveCompsCount,
    heuristicFallback: heuristicFallbackCount,
    zeroCompFallback: zeroCompFallbackCount,
    unknownMethod: unknownPricingMethodCount,
    legacyZeroCompMethod: legacyZeroCompMethodCount,
  };
  const priceSourceCounts = {
    live_comps: priceSourceLiveCount,
    heuristic: priceSourceHeuristicCount,
    none: priceSourceNoneCount,
    unknown: priceSourceUnknownCount,
  };
  const pricingHealth = {
    totalPriceChecks: priceCheckCount,
    liveCompsCount,
    heuristicFallbackCount,
    heuristicFallbackPct: pctOfPriceChecks(heuristicFallbackCount),
    zeroCompFallbackCount,
    zeroCompFallbackPct: pctOfPriceChecks(zeroCompFallbackCount),
    unknownPricingMethodCount,
    unknownPricingMethodPct: pctOfPriceChecks(unknownPricingMethodCount),
    legacyZeroCompMethodCount,
    pricingBuckets,
    priceSourceCounts,
    rateLimitCount,
  };

  const unmatchedMechanics = [...unmatchedMechanicsMap.values()]
    .filter((u) => typeof u.query === "string" && u.query.trim().length > 0)
    .sort((a, b) => b.count - a.count || (b.latestAt || "").localeCompare(a.latestAt || ""))
    .slice(0, 50);

  const zeroResultSearchesByTool = [...zeroResultByTool.values()]
    .sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool))
    .slice(0, 50);

  const enrichTimelineWithAnomalies = (rawBuckets) => {
    const withP95 = rawBuckets.map((b) => {
      const sortedLats = [...b.latencies].sort((a, c) => a - c);
      return {
        ...b,
        p95Ms: sortedLats.length ? percentile(sortedLats, 95) : 0,
        __errRate: b.tool_outcome > 0 ? b.errors / b.tool_outcome : 0,
      };
    });
    const eligibleErr = withP95.filter((b) => b.tool_outcome >= 5).map((b) => b.__errRate);
    const fallbackErr = withP95.filter((b) => b.tool_outcome > 0).map((b) => b.__errRate);
    const medianErrRate = computeMedian(eligibleErr.length > 0 ? eligibleErr : fallbackErr);

    const eligibleP95 = withP95.filter((b) => b.tool_outcome >= 5 && b.latencies.length > 0).map((b) => b.p95Ms);
    const fallbackP95 = withP95.filter((b) => b.latencies.length > 0).map((b) => b.p95Ms);
    const medianP95 = computeMedian(eligibleP95.length > 0 ? eligibleP95 : fallbackP95);

    return withP95.map((b) => {
      const reasons = [];
      if (b.tool_outcome >= 5 && b.errors > 0 && b.__errRate > medianErrRate * 2) {
        reasons.push(`error rate ${(b.__errRate * 100).toFixed(1)}% (>2x median ${(medianErrRate * 100).toFixed(1)}%)`);
      }
      if (b.tool_outcome >= 5 && medianP95 > 0 && b.p95Ms > medianP95 * 2) {
        reasons.push(`p95 ${b.p95Ms}ms (>2x median ${medianP95}ms)`);
      }
      const { latencies: _lats, __errRate: _er, ...rest } = b;
      return {
        ...rest,
        anomaly: reasons.length > 0,
        anomalyReason: reasons.length > 0 ? reasons.join("; ") : null,
      };
    });
  };

  const timelineDaily = enrichTimelineWithAnomalies([...byDay.values()].sort((a, b) => a.date.localeCompare(b.date)));
  const timelineHourly = enrichTimelineWithAnomalies([...byHour.values()].sort((a, b) => a.hour.localeCompare(b.hour)).slice(-24));

  const recentEvents = filtered.slice(0, 120).map((ev) => ({
    key: eventKey(ev),
    kind: ev.kind || "unknown",
    receivedAt: eventTimestamp(ev),
    version: ev.exileMcpVersion || "unknown",
    patch: ev.patch || "unknown",
    installShort: shortInstallId(ev.installId),
    payload: ev.payload || {},
  }));

  const kpis = {
    totalEvents: filtered.length,
    allTimeEvents: sortedAll.length,
    toolOutcomes,
    uniqueInstalls: installs.length,
    activeInstalls7d: activeInstallIds.size,
    feedbackCount: feedback.length,
    saleReportCount: saleReports.length,
    errorCount,
    expectedRefusalCount,
    errorRatePct: toolOutcomes > 0 ? Math.round((errorCount / toolOutcomes) * 1000) / 10 : 0,
    p50LatencyMs: percentile(allLatencies, 50),
    p95LatencyMs: percentile(allLatencies, 95),
    p99LatencyMs: allLatencies.length ? percentile(allLatencies, 99) : null,
    priceCheckCount,
    liveCompsCount,
    heuristicFallbackCount,
    heuristicFallbackPct: pctOfPriceChecks(heuristicFallbackCount),
    zeroCompFallbackCount,
    zeroCompFallbackPct: pctOfPriceChecks(zeroCompFallbackCount),
    unknownPricingMethodCount,
    pricingBuckets,
    priceSourceCounts,
    rateLimitCount,
    unverifiedRulesCount,
    unmatchedMechanicsCount,
    unknownModCount,
    zeroResultSearchCount,
    totalCraftChecks,
    blockedOrUnrecognizedCraftCount,
    calibrationDriftCount: calibrationDrift.length,
  };

  let kpiDeltas = null;
  if (!opts.__skipDelta && windowMs > 0) {
    const prevEnd = cutoffMs;
    const prevStart = cutoffMs - windowMs;
    const prevEvents = sortedEvery.filter((e) => {
      if (!includeSelf && isExcludedEvent(e)) return false;
      const ms = eventTimeMs(e);
      return ms > 0 && ms >= prevStart && ms < prevEnd;
    });
    const prev = buildDashboardSnapshot(prevEvents, {
      window: "all",
      nowMs: prevEnd,
      includeSelf: true,
      isExcludedEvent: () => false,
      __skipDelta: true,
    });
    const round1 = (n) => Math.round(n * 10) / 10;
    kpiDeltas = {
      windowMs,
      previousFrom: new Date(prevStart).toISOString(),
      previousTo: new Date(prevEnd).toISOString(),
      totalEvents: kpis.totalEvents - prev.kpis.totalEvents,
      uniqueInstalls: kpis.uniqueInstalls - prev.kpis.uniqueInstalls,
      activeInstalls7d: kpis.activeInstalls7d - prev.kpis.activeInstalls7d,
      feedbackCount: kpis.feedbackCount - prev.kpis.feedbackCount,
      saleReportCount: kpis.saleReportCount - prev.kpis.saleReportCount,
      errorCount: kpis.errorCount - prev.kpis.errorCount,
      errorRatePct: round1(kpis.errorRatePct - prev.kpis.errorRatePct),
      p95LatencyMs: round1(kpis.p95LatencyMs - prev.kpis.p95LatencyMs),
      heuristicFallbackPct: round1(kpis.heuristicFallbackPct - prev.kpis.heuristicFallbackPct),
      zeroCompFallbackPct: round1(kpis.zeroCompFallbackPct - prev.kpis.zeroCompFallbackPct),
      rateLimitCount: kpis.rateLimitCount - prev.kpis.rateLimitCount,
      unknownModCount: kpis.unknownModCount - prev.kpis.unknownModCount,
      zeroResultSearchCount: kpis.zeroResultSearchCount - prev.kpis.zeroResultSearchCount,
      unmatchedMechanicsCount: kpis.unmatchedMechanicsCount - prev.kpis.unmatchedMechanicsCount,
    };
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    window: windowLabel,
    includeSelf,
    excludedEvents,
    kpis,
    kpiDeltas,
    timelineDaily,
    timelineHourly,
    latencyHistogram,
    moduleFunnel,
    environments,
    versionHealth,
    craftOutcomes,
    overlayActions,
    pobDiagnostics,
    tradePressure,
    phaseBreakdown,
    tools,
    versions,
    clients,
    installs,
    feedback,
    saleReports,
    calibrationDrift: calibrationDrift.slice(0, 50),
    fallbackReasons: [...fallbackReasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    errors,
    unknownModTemplates,
    craftActions,
    craftValidation,
    pricingHealth,
    unmatchedMechanics,
    zeroResultSearchCount,
    zeroResultSearchesByTool,
    rateLimitByTool: rateLimitByToolSorted,
    autoTriage,
    slowCalls: slowCalls.sort((a, b) => b.latencyMs - a.latencyMs).slice(0, 40),
    recentEvents,
  };
}

function runCommandCapture(cmd, args, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
    const out = [];
    const err = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch {}
      reject(new Error(`Command timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (c) => out.push(c));
    child.stderr.on("data", (c) => err.push(c));
    child.on("error", (e) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(e);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve(Buffer.concat(out).toString("utf8"));
      } else {
        const msg = Buffer.concat(err).toString("utf8").trim() || `exit code ${code}`;
        reject(new Error(msg));
      }
    });
  });
}

function sendJson(res, statusCode, body) {
  if (res.writableEnded || res.destroyed) return;
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
  });
  res.end(payload);
}

const DEFAULT_TRAFFIC_USER_AGENT = "exile-mcp-telemetry-dashboard";
const DEFAULT_TRAFFIC_CACHE_MS = 10 * 60 * 1000;
const TRAFFIC_FETCH_TIMEOUT_MS = 8_000;
const DEFAULT_ECOSYSTEM_CACHE_MS = 15 * 60 * 1000;
const ECOSYSTEM_BUILD_INDEX_URL = "https://github.com/grayslawson/exile-mcp/releases/download/build-index/sync-summary.json";
const ECOSYSTEM_DIGEST_URL = "https://github.com/grayslawson/exile-mcp/releases/download/site-digest/digest.json";
const ECOSYSTEM_DIGEST_HTML_URL = "https://github.com/grayslawson/exile-mcp/releases/download/site-digest/index.html";
const UPDATE_CHECKS_FILE_RE = /^update-checks-(\d{4}-\d{2}-\d{2})\.json$/;

function emptyEcosystemBuildIndex() {
  return {
    available: false,
    league: null,
    totalCharacters: null,
    buildsUpserted: null,
    countsBySource: {},
    ascendancies: [],
    updatedAt: null,
  };
}

function normalizeEcosystemBuildIndex(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyEcosystemBuildIndex();
  const pickNum = (...vals) => {
    for (const v of vals) {
      if (v === null || v === undefined || v === "") continue;
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };
  const primaryOverview =
    Array.isArray(raw.leagueOverviews) && raw.leagueOverviews[0] && typeof raw.leagueOverviews[0] === "object"
      ? raw.leagueOverviews[0]
      : null;
  const primarySynced =
    Array.isArray(raw.leaguesSynced) && raw.leaguesSynced[0] && typeof raw.leaguesSynced[0] === "object"
      ? raw.leaguesSynced[0]
      : null;
  const rawAsc = Array.isArray(raw.ascendancies)
    ? raw.ascendancies
    : Array.isArray(primaryOverview?.statistics)
      ? primaryOverview.statistics
      : [];
  const rawStats = raw.stats && typeof raw.stats === "object" && !Array.isArray(raw.stats) ? raw.stats : null;
  return {
    available: true,
    league:
      typeof raw.league === "string"
        ? raw.league
        : typeof primaryOverview?.leagueName === "string"
          ? primaryOverview.leagueName
          : null,
    totalCharacters: pickNum(raw.totalCharacters, primarySynced?.totalCharacters, primaryOverview?.total),
    buildsUpserted: pickNum(raw.buildsUpserted, rawStats?.count),
    countsBySource:
      raw.countsBySource && typeof raw.countsBySource === "object" && !Array.isArray(raw.countsBySource)
        ? raw.countsBySource
        : {},
    ascendancies: rawAsc
      .filter((a) => a && typeof a === "object")
      .map((a) => ({
        class: typeof a.class === "string" ? a.class : typeof a.name === "string" ? a.name : "unknown",
        percentage: Number.isFinite(Number(a.percentage)) ? Number(a.percentage) : 0,
        trend: Number.isFinite(Number(a.trend)) ? Number(a.trend) : 0,
      })),
    updatedAt:
      typeof raw.updatedAt === "string"
        ? raw.updatedAt
        : typeof rawStats?.updatedAt === "string"
          ? rawStats.updatedAt
          : typeof raw.generatedAt === "string"
            ? raw.generatedAt
            : null,
  };
}

function emptyEcosystemDigest() {
  return {
    available: false,
    weekId: null,
    patch: null,
    league: null,
    chaosPerDiv: null,
    exPerDiv: null,
    exPerChaos: null,
    generatedAt: null,
    url: ECOSYSTEM_DIGEST_HTML_URL,
  };
}

function normalizeEcosystemDigest(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyEcosystemDigest();
  const rates = raw.rates && typeof raw.rates === "object" && !Array.isArray(raw.rates) ? raw.rates : raw;
  const market = raw.market && typeof raw.market === "object" && !Array.isArray(raw.market) ? raw.market : {};
  const pickNum = (...vals) => {
    for (const v of vals) {
      if (v === null || v === undefined || v === "") continue;
      const n = Number(v);
      if (Number.isFinite(n)) return n;
    }
    return null;
  };
  return {
    available: true,
    weekId: typeof raw.weekId === "string" ? raw.weekId : null,
    patch: typeof raw.patch === "string" ? raw.patch : null,
    league: typeof raw.league === "string" ? raw.league : null,
    chaosPerDiv: pickNum(raw.chaosPerDiv, market.chaosPerDiv, rates.chaosPerDiv),
    exPerDiv: pickNum(raw.exPerDiv, market.exPerDiv, rates.exPerDiv),
    exPerChaos: pickNum(raw.exPerChaos, market.exPerChaos, rates.exPerChaos),
    generatedAt: typeof raw.generatedAt === "string" ? raw.generatedAt : null,
    url: ECOSYSTEM_DIGEST_HTML_URL,
  };
}

function normalizeCountMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || k === "__proto__" || k === "constructor" || k === "prototype") continue;
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) {
      out[String(k)] = Math.floor(n);
    }
  }
  return out;
}

function mergeCountMaps(maps) {
  const out = {};
  for (const m of maps) {
    if (!m || typeof m !== "object") continue;
    for (const [k, v] of Object.entries(m)) {
      if (!k || k === "__proto__" || k === "constructor" || k === "prototype") continue;
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) {
        out[k] = (out[k] || 0) + Math.floor(n);
      }
    }
  }
  return out;
}

function normalizeUpdateCheckRecord(parsed, fallbackDate = null) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const dateStr = typeof parsed.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(parsed.date)
    ? parsed.date
    : (fallbackDate && /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate) ? fallbackDate : null);
  if (!dateStr) return null;
  const totalChecks = Number(parsed.totalChecks);
  const approxUniqueIps = Number(parsed.approxUniqueIps);
  return {
    date: dateStr,
    totalChecks: Number.isFinite(totalChecks) && totalChecks >= 0 ? Math.floor(totalChecks) : 0,
    approxUniqueIps: Number.isFinite(approxUniqueIps) && approxUniqueIps >= 0 ? Math.floor(approxUniqueIps) : 0,
    byVersion: normalizeCountMap(parsed.byVersion),
    byOs: normalizeCountMap(parsed.byOs),
    updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
  };
}

/**
 * Reads aggregate daily update-check files (`update-checks-YYYY-MM-DD.json`) from a local directory.
 * Read-only: ignores missing directories and malformed JSON gracefully.
 */
export function readUpdateChecksDir(localDir) {
  if (!localDir || typeof localDir !== "string" || !fs.existsSync(localDir)) {
    return [];
  }
  let entries;
  try {
    entries = fs.readdirSync(localDir);
  } catch {
    return [];
  }
  const files = entries
    .map((name) => {
      const m = UPDATE_CHECKS_FILE_RE.exec(name);
      return m ? { name, date: m[1] } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));

  const out = [];
  for (const f of files) {
    try {
      const raw = fs.readFileSync(path.join(localDir, f.name), "utf8");
      const parsed = JSON.parse(raw);
      const rec = normalizeUpdateCheckRecord(parsed, f.date);
      if (rec) out.push(rec);
    } catch {
      // Ignore corrupt/partial JSON files
    }
  }
  return out;
}

export function summarizeUpdateChecks(days, nowMs = Date.now()) {
  const sorted = (Array.isArray(days) ? days : [])
    .map((d) => normalizeUpdateCheckRecord(d))
    .filter(Boolean)
    .sort((a, b) => a.date.localeCompare(b.date));

  const recent30 = sorted.slice(-30);
  const todayStr = new Date(nowMs).toISOString().slice(0, 10);
  const today = recent30.find((d) => d.date === todayStr) || null;
  const cutoff7dStr = new Date(nowMs - 6 * 86_400_000).toISOString().slice(0, 10);
  const last7Days = sorted.filter((d) => d.date >= cutoff7dStr && d.date <= todayStr);
  const daysWithData = last7Days.length;
  const totalChecks7d = last7Days.reduce((s, d) => s + d.totalChecks, 0);
  const peakApproxUnique = last7Days.reduce((m, d) => Math.max(m, d.approxUniqueIps), 0);
  const avgApproxUnique = daysWithData > 0
    ? Math.round((last7Days.reduce((s, d) => s + d.approxUniqueIps, 0) / daysWithData) * 10) / 10
    : 0;

  const latestDay = today || recent30[recent30.length - 1] || null;
  const byVersion = latestDay ? { ...latestDay.byVersion } : {};
  const byOs = latestDay ? { ...latestDay.byOs } : {};
  const byVersion7d = mergeCountMaps(last7Days.map((d) => d.byVersion));
  const byOs7d = mergeCountMaps(last7Days.map((d) => d.byOs));

  return {
    available: recent30.length > 0,
    latestDate: latestDay?.date || null,
    today,
    last7d: {
      totalChecks: totalChecks7d,
      avgApproxUnique,
      peakApproxUnique,
      daysWithData,
    },
    days: recent30,
    byVersion,
    byOs,
    byVersion7d,
    byOs7d,
  };
}

function decodeXmlEntities(str) {
  return String(str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'");
}

/**
 * Parses Glama score badge SVG `<title>` and `<desc>` metadata without external XML parsers.
 */
export function parseGlamaBadge(svgText) {
  const empty = {
    ok: false,
    title: null,
    desc: null,
    overallGrade: null,
    toolDefinitionsGrade: null,
    maintenanceGrade: null,
    claimed: null,
    weeklyDownloads: null,
    toolCount: null,
  };
  if (typeof svgText !== "string" || !svgText.trim()) return empty;

  const titleMatch = svgText.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const descMatch = svgText.match(/<desc\b[^>]*>([\s\S]*?)<\/desc>/i);
  const title = titleMatch ? decodeXmlEntities(titleMatch[1]).replace(/\s+/g, " ").trim() : null;
  const desc = descMatch ? decodeXmlEntities(descMatch[1]).replace(/\s+/g, " ").trim() : null;
  if (!title && !desc) return empty;

  const combined = `${title || ""} ${desc || ""}`.trim();
  const overallMatch =
    (title && title.match(/\brated\s+([A-F][+-]?)\b/i)) ||
    combined.match(/\bserver\s+rated\s+([A-F][+-]?)\b/i);
  const toolDefMatch = combined.match(/\btool\s+definitions\s+rated\s+([A-F][+-]?)\b/i);
  const maintMatch = combined.match(/\bmaintenance\s+rated\s+([A-F][+-]?)\b/i);
  const weeklyMatch = combined.match(/([\d,]+)\s+weekly\s+npm\s+downloads\b/i);
  const toolCountMatch = combined.match(/\b(\d+)\s+tools?\b/i);

  let claimed = null;
  if (/\bunclaimed\b/i.test(combined)) claimed = false;
  else if (/\bclaimed\b/i.test(combined)) claimed = true;

  const overallGrade = overallMatch ? overallMatch[1].toUpperCase() : null;
  const toolDefinitionsGrade = toolDefMatch ? toolDefMatch[1].toUpperCase() : null;
  const maintenanceGrade = maintMatch ? maintMatch[1].toUpperCase() : null;
  const weeklyDownloads = weeklyMatch ? Number.parseInt(weeklyMatch[1].replace(/,/g, ""), 10) : null;
  const toolCount = toolCountMatch ? Number.parseInt(toolCountMatch[1], 10) : null;

  return {
    ok: Boolean(overallGrade || toolDefinitionsGrade || maintenanceGrade || claimed !== null),
    title,
    desc,
    overallGrade,
    toolDefinitionsGrade,
    maintenanceGrade,
    claimed,
    weeklyDownloads: Number.isFinite(weeklyDownloads) ? weeklyDownloads : null,
    toolCount: Number.isFinite(toolCount) ? toolCount : null,
  };
}

function nextUtcDay(dayStr) {
  const ms = Date.parse(`${dayStr}T00:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + 86_400_000).toISOString().slice(0, 10);
}

function computeMedian(nums) {
  if (!nums.length) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const raw = sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return Math.round(raw * 10) / 10;
}

/**
 * Computes transparent human-usage estimates by separating release-day mirror/bot spikes
 * from quiet-day npm baselines and combining with observed opt-in telemetry installs.
 */
export function estimateHumanUsage({
  npmDaily = [],
  releases = [],
  installs = [],
  nowMs = Date.now(),
  githubUniqueViews14d = null,
  updateChecks = null,
} = {}) {
  const releasesByDay = new Map();
  const adjacentDays = new Set();

  for (const rel of Array.isArray(releases) ? releases : []) {
    const publishedAt = typeof rel?.published_at === "string" ? rel.published_at : (typeof rel?.publishedAt === "string" ? rel.publishedAt : null);
    if (!publishedAt || publishedAt.length < 10) continue;
    const day = publishedAt.slice(0, 10);
    const tag = rel?.tag_name || rel?.tag || rel?.name || "release";
    const list = releasesByDay.get(day) || [];
    list.push(String(tag));
    releasesByDay.set(day, list);
    const nextDay = nextUtcDay(day);
    if (nextDay) adjacentDays.add(nextDay);
  }

  const normalizedDays = (Array.isArray(npmDaily) ? npmDaily : [])
    .filter((d) => d && typeof d.day === "string")
    .map((d) => {
      const day = d.day.slice(0, 10);
      const downloads = Math.max(0, Number(d.downloads) || 0);
      const releaseTags = releasesByDay.get(day) || [];
      const releaseCount = releaseTags.length;
      const isReleaseDay = releaseCount > 0;
      const isAdjacentReleaseDay = !isReleaseDay && adjacentDays.has(day);
      return {
        day,
        downloads,
        releaseCount,
        releaseTags,
        isReleaseDay,
        isAdjacentReleaseDay,
      };
    })
    .sort((a, b) => a.day.localeCompare(b.day));

  const strictQuiet = normalizedDays
    .filter((d) => !d.isReleaseDay && !d.isAdjacentReleaseDay && d.downloads > 0)
    .map((d) => d.downloads);
  const nonReleasePositive = normalizedDays
    .filter((d) => !d.isReleaseDay && d.downloads > 0)
    .map((d) => d.downloads);
  const anyPositive = normalizedDays
    .filter((d) => d.downloads > 0)
    .map((d) => d.downloads);

  const quietSample = strictQuiet.length > 0 ? strictQuiet : (nonReleasePositive.length > 0 ? nonReleasePositive : anyPositive);
  const quietDayMedian = computeMedian(quietSample);
  const clampCap = quietDayMedian > 0 ? quietDayMedian * 1.5 : null;

  let raw30d = 0;
  let botAdjustedSum = 0;
  const daily = normalizedDays.map((d) => {
    const botAdjustedDownloads = d.downloads > 0 && clampCap !== null
      ? Math.round(Math.min(d.downloads, clampCap) * 10) / 10
      : d.downloads;
    raw30d += d.downloads;
    botAdjustedSum += botAdjustedDownloads;
    return {
      ...d,
      botAdjustedDownloads,
    };
  });

  raw30d = Math.round(raw30d);
  const botAdjusted30d = Math.round(botAdjustedSum);
  const releaseDaySpikes30d = Math.max(0, raw30d - botAdjusted30d);

  const installList = Array.isArray(installs) ? installs : [];
  const observedOptInInstalls = installList.length;
  const cutoff7d = nowMs - 7 * 24 * 60 * 60 * 1000;
  const cutoff24h = nowMs - 24 * 60 * 60 * 1000;
  let observedOptIn7d = 0;
  let observedOptIn24h = 0;

  for (const inst of installList) {
    const ms = typeof inst?.latestMs === "number"
      ? inst.latestMs
      : (typeof inst?.latestAt === "string" ? Date.parse(inst.latestAt) : NaN);
    if (!Number.isFinite(ms)) continue;
    if (ms >= cutoff7d) observedOptIn7d++;
    if (ms >= cutoff24h) observedOptIn24h++;
  }

  const updateCheckDauToday = updateChecks?.today ? updateChecks.today.approxUniqueIps : null;
  const updateCheckDauPeak7d = updateChecks?.last7d?.daysWithData > 0 ? updateChecks.last7d.peakApproxUnique : null;
  const dauFloor = typeof updateCheckDauPeak7d === "number" && Number.isFinite(updateCheckDauPeak7d) ? updateCheckDauPeak7d : 0;

  const low = Math.max(observedOptInInstalls, dauFloor);
  const optInUpper = observedOptInInstalls * 20; // assumes 5% lower bound for opt-in telemetry rate
  const quietBaselineUpper = Math.round(quietDayMedian * 3);
  const hasViews = typeof githubUniqueViews14d === "number" && Number.isFinite(githubUniqueViews14d) && githubUniqueViews14d > 0;
  const viewsUpper = hasViews ? Math.round(githubUniqueViews14d * 0.35) : 0;
  const high = Math.max(low, optInUpper, quietBaselineUpper, viewsUpper);

  const floorExplain = dauFloor > observedOptInInstalls
    ? `Observed floor (${low}) takes max(opt-in installs [${observedOptInInstalls}], 7d peak update-check DAU [${dauFloor}]).`
    : `Observed floor (${low}) equals unique opted-in telemetry installs (respecting self-exclusion)${dauFloor > 0 ? `, corroborated by 7d peak update-check DAU (${dauFloor})` : ""}.`;

  const methodology = [
    floorExplain,
    `Upper range (${high}) takes max(observed * 20 [assuming 5-20% opt-in rate], quietDayMedian * 3 [${quietBaselineUpper}]${hasViews ? `, 35% of 14d GitHub unique views [${viewsUpper}]` : ""}).`,
    `Bot-adjusted 30d npm (${botAdjusted30d} vs ${raw30d} raw) clamps daily downloads to 1.5x quiet-day median (${quietDayMedian}/day across non-release, non-adjacent, non-zero days).`,
  ].join(" ");

  return {
    daily,
    quietDayMedian,
    raw30d,
    botAdjusted30d,
    releaseDaySpikes30d,
    observedOptInInstalls,
    observedOptIn7d,
    observedOptIn24h,
    updateCheckDauToday,
    updateCheckDauPeak7d,
    estimatedTotalRange: { low, high },
    methodology,
  };
}

/**
 * Pure builder combining upstream npm, GitHub, Glama, and local opt-in telemetry into the `/api/traffic` response.
 */
export function buildTrafficSnapshot({
  npmPackage = "exile-mcp",
  githubRepo = "grayslawson/exile-mcp",
  glamaSlug = "grayslawson/exile-mcp",
  npm = {},
  githubRepoData = null,
  releases = [],
  glama = null,
  githubTraffic = null,
  telemetrySnapshot = null,
  updateChecks = null,
  updateCheckDays = null,
  sources = {},
  meta = {},
  nowMs = Date.now(),
} = {}) {
  const releaseList = Array.isArray(releases) ? releases : [];
  let totalReleaseAssetDownloads = 0;
  const assets = [];
  for (const rel of releaseList) {
    const tag = rel?.tag_name || rel?.name || "unknown";
    const publishedAt = rel?.published_at || null;
    for (const asset of Array.isArray(rel?.assets) ? rel.assets : []) {
      const downloadCount = Math.max(0, Number(asset?.download_count) || 0);
      totalReleaseAssetDownloads += downloadCount;
      assets.push({
        name: String(asset?.name || "asset"),
        tag: String(tag),
        downloadCount,
        publishedAt,
      });
    }
  }
  assets.sort((a, b) => b.downloadCount - a.downloadCount);

  const installs = telemetrySnapshot?.installs || [];
  const githubUniqueViews14d = githubTraffic?.configured && githubTraffic?.views
    ? Number(githubTraffic.views.uniques)
    : null;
  const ucSummary = updateChecks && typeof updateChecks.available === "boolean"
    ? updateChecks
    : summarizeUpdateChecks(updateCheckDays || [], nowMs);

  const usage = estimateHumanUsage({
    npmDaily: npm?.daily || [],
    releases: releaseList,
    installs,
    nowMs,
    githubUniqueViews14d: Number.isFinite(githubUniqueViews14d) ? githubUniqueViews14d : null,
    updateChecks: ucSummary,
  });

  const normalizedTraffic = githubTraffic && githubTraffic.configured
    ? {
        configured: true,
        error: githubTraffic.error || null,
        views: githubTraffic.views || null,
        clones: githubTraffic.clones || null,
        referrers: Array.isArray(githubTraffic.referrers) ? githubTraffic.referrers : [],
        paths: Array.isArray(githubTraffic.paths) ? githubTraffic.paths : [],
      }
    : {
        configured: false,
        error: null,
        views: null,
        clones: null,
        referrers: [],
        paths: [],
      };

  const parsedGlama = glama && typeof glama === "object"
    ? glama
    : parseGlamaBadge("");

  const sourceMap = {
    npm: sources.npm || { status: "ok", error: null, fetchedAt: null },
    githubRepo: sources.githubRepo || { status: "ok", error: null, fetchedAt: null },
    githubReleases: sources.githubReleases || { status: "ok", error: null, fetchedAt: null },
    glama: sources.glama || { status: "ok", error: null, fetchedAt: null },
    githubTraffic: sources.githubTraffic || {
      status: normalizedTraffic.configured ? (normalizedTraffic.error ? "error" : "ok") : "unconfigured",
      error: normalizedTraffic.error,
      fetchedAt: null,
    },
  };

  const anyStale = Object.values(sourceMap).some((s) => s?.status === "stale");

  return {
    generatedAt: new Date(nowMs).toISOString(),
    cached: Boolean(meta.cached),
    stale: Boolean(meta.stale || anyStale),
    cacheAgeSec: Number.isFinite(meta.cacheAgeSec) ? meta.cacheAgeSec : 0,
    cacheTtlMs: Number.isFinite(meta.cacheTtlMs) ? meta.cacheTtlMs : DEFAULT_TRAFFIC_CACHE_MS,
    includeSelf: Boolean(telemetrySnapshot?.includeSelf),
    excludedEvents: Number(telemetrySnapshot?.excludedEvents || 0),
    sources: sourceMap,
    npm: {
      packageName: npmPackage,
      lastDay: npm?.lastDay ?? null,
      lastWeek: npm?.lastWeek ?? null,
      lastMonth: npm?.lastMonth ?? null,
      daily: usage.daily,
      quietDayMedian: usage.quietDayMedian,
      raw30d: usage.raw30d,
      botAdjusted30d: usage.botAdjusted30d,
      releaseDaySpikes30d: usage.releaseDaySpikes30d,
    },
    github: {
      repo: githubRepo,
      stars: githubRepoData?.stargazers_count ?? null,
      forks: githubRepoData?.forks_count ?? null,
      watchers: githubRepoData?.subscribers_count ?? null,
      openIssues: githubRepoData?.open_issues_count ?? null,
      pushedAt: githubRepoData?.pushed_at ?? null,
      releaseCount: releaseList.length,
      totalReleaseAssetDownloads,
      topAssets: assets.slice(0, 12),
    },
    githubTraffic: normalizedTraffic,
    glama: {
      slug: glamaSlug,
      url: `https://glama.ai/mcp/servers/${glamaSlug}`,
      badgeUrl: `https://glama.ai/mcp/servers/${glamaSlug}/badges/score.svg`,
      overallGrade: parsedGlama.overallGrade ?? null,
      toolDefinitionsGrade: parsedGlama.toolDefinitionsGrade ?? null,
      maintenanceGrade: parsedGlama.maintenanceGrade ?? null,
      claimed: parsedGlama.claimed ?? null,
      weeklyDownloads: parsedGlama.weeklyDownloads ?? null,
      toolCount: parsedGlama.toolCount ?? null,
      title: parsedGlama.title ?? null,
      desc: parsedGlama.desc ?? null,
    },
    usage: {
      observedOptInInstalls: usage.observedOptInInstalls,
      observedOptIn7d: usage.observedOptIn7d,
      observedOptIn24h: usage.observedOptIn24h,
      updateCheckDauToday: usage.updateCheckDauToday,
      updateCheckDauPeak7d: usage.updateCheckDauPeak7d,
      estimatedTotalRange: usage.estimatedTotalRange,
      quietDayMedian: usage.quietDayMedian,
      botAdjusted30d: usage.botAdjusted30d,
      raw30d: usage.raw30d,
      releaseDaySpikes30d: usage.releaseDaySpikes30d,
      methodology: usage.methodology,
    },
    updateChecks: ucSummary,
  };
}

/**
 * Creates the local real-time telemetry dashboard HTTP + SSE server.
 */
export function createTelemetryDashboardServer(opts = {}) {
  const sshHost = opts.sshHost ?? "pd-vps01";
  const remoteDir = opts.remoteDir ?? "/var/lib/exile-mcp-telemetry";
  const localDir = opts.localDir ?? null;
  const syncIntervalSec = opts.syncIntervalSec ?? 45;
  const disableAutoStart = Boolean(opts.disableAutoStart);
  const fetchImpl = typeof opts.fetchImpl === "function" ? opts.fetchImpl : globalThis.fetch;

  const tc = opts.trafficConfig || {};
  const npmPackage = String(tc.npmPackage ?? process.env.EXILE_MCP_TRAFFIC_NPM_PACKAGE ?? "exile-mcp").trim() || "exile-mcp";
  const githubRepo = String(tc.githubRepo ?? process.env.EXILE_MCP_TRAFFIC_GITHUB_REPO ?? "grayslawson/exile-mcp").trim() || "grayslawson/exile-mcp";
  const githubToken = String(tc.githubToken ?? process.env.EXILE_MCP_GITHUB_TOKEN ?? process.env.GITHUB_TOKEN ?? "").trim();
  const glamaSlug = String(tc.glamaSlug ?? process.env.EXILE_MCP_TRAFFIC_GLAMA_SLUG ?? "grayslawson/exile-mcp").trim() || "grayslawson/exile-mcp";
  const rawCacheTtl = tc.cacheTtlMs !== undefined ? Number(tc.cacheTtlMs) : Number(process.env.EXILE_MCP_TRAFFIC_CACHE_MS || String(DEFAULT_TRAFFIC_CACHE_MS));
  const cacheTtlMs = Number.isFinite(rawCacheTtl) && rawCacheTtl >= 0 ? rawCacheTtl : DEFAULT_TRAFFIC_CACHE_MS;

  const ec = opts.ecosystemConfig || {};
  const rawEcoTtl = ec.cacheTtlMs !== undefined ? Number(ec.cacheTtlMs) : Number(process.env.EXILE_MCP_ECOSYSTEM_CACHE_MS || String(DEFAULT_ECOSYSTEM_CACHE_MS));
  const ecosystemCacheTtlMs = Number.isFinite(rawEcoTtl) && rawEcoTtl >= 0 ? rawEcoTtl : DEFAULT_ECOSYSTEM_CACHE_MS;

  const isExcludedEvent = makeExcludeMatcher({
    excludeInstallIds: opts.excludeInstallIds ?? [],
    excludeRawIds: opts.excludeRawIds ?? [],
  });
  const wantsSelf = (u) => /^(1|true|yes)$/i.test(u.searchParams.get("includeSelf") || u.searchParams.get("includeMine") || "");

  const eventMap = new Map();
  const sseClients = new Set();
  let remoteUpdateCheckDays = [];
  let remoteTriageState = normalizeTriageState(null);
  let trafficCache = null;
  let inFlightTraffic = null;
  let ecosystemCache = null;
  let inFlightEcosystem = null;
  let htmlCache = { mtimeMs: -1, body: null, etag: null };

  const currentAutoTriage = () => (localDir ? readTriageState(localDir) : (opts.autoTriage ?? remoteTriageState));

  function readCachedHtml() {
    const stat = fs.statSync(HTML_PATH);
    if (htmlCache.body !== null && htmlCache.mtimeMs === stat.mtimeMs) {
      return htmlCache;
    }
    const buf = fs.readFileSync(HTML_PATH);
    const etag = `"${crypto.createHash("sha256").update(buf).digest("hex").slice(0, 16)}"`;
    htmlCache = { mtimeMs: stat.mtimeMs, body: buf, etag };
    return htmlCache;
  }

  const status = {
    sourceMode: localDir ? "local-dir" : "ssh-vps",
    target: localDir || `${sshHost}:${remoteDir}`,
    connectionState: "connecting",
    vpsServiceState: localDir ? "local" : "unknown",
    fileCount: 0,
    totalBytes: 0,
    lastSyncAt: null,
    lastEventAt: null,
    lastError: null,
    tailConnected: false,
  };

  let tailChild = null;
  let reconnectTimer = null;
  let syncTimer = null;
  let fsWatcher = null;
  let closed = false;
  let syncing = false;

  function broadcastSse(eventName, dataObj) {
    const payload = `event: ${eventName}\ndata: ${JSON.stringify(dataObj)}\n\n`;
    for (const client of sseClients) {
      if (client.writableEnded || client.destroyed) {
        sseClients.delete(client);
        continue;
      }
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  }

  function ingestEvents(parsedList, { emitLive = false } = {}) {
    let added = 0;
    const newlyAdded = [];
    for (const ev of parsedList) {
      const k = eventKey(ev);
      if (!eventMap.has(k)) {
        eventMap.set(k, ev);
        added++;
        newlyAdded.push(ev);
        const ts = eventTimestamp(ev);
        if (ts && (!status.lastEventAt || ts > status.lastEventAt)) {
          status.lastEventAt = ts;
        }
      }
    }
    if (added > 0 && emitLive) {
      for (const ev of newlyAdded) {
        if (isExcludedEvent(ev)) continue; // owner traffic is stored but not live-pushed
        broadcastSse("new_event", {
          key: eventKey(ev),
          kind: ev.kind || "unknown",
          receivedAt: eventTimestamp(ev),
          version: ev.exileMcpVersion || "unknown",
          patch: ev.patch || "unknown",
          installShort: shortInstallId(ev.installId),
          payload: ev.payload || {},
        });
      }
      broadcastSse("snapshot_hint", { added, total: eventMap.size, lastEventAt: status.lastEventAt });
    }
    return added;
  }

  async function syncAll() {
    if (syncing || closed) return { added: 0, total: eventMap.size };
    syncing = true;
    try {
      if (localDir) {
        if (!fs.existsSync(localDir)) {
          status.connectionState = "error";
          status.lastError = `Directory not found: ${localDir}`;
          broadcastSse("status", status);
          return { added: 0, total: eventMap.size };
        }
        const files = fs.readdirSync(localDir).filter((f) => f.endsWith(".jsonl")).sort();
        let bytes = 0;
        const parsed = [];
        for (const f of files) {
          const full = path.join(localDir, f);
          const stat = fs.statSync(full);
          bytes += stat.size;
          parsed.push(...parseJsonlChunk(fs.readFileSync(full, "utf8")));
        }
        const added = ingestEvents(parsed, { emitLive: status.lastSyncAt !== null });
        status.fileCount = files.length;
        status.totalBytes = bytes;
        status.connectionState = "live";
        status.vpsServiceState = "local";
        status.lastSyncAt = new Date().toISOString();
        status.lastError = null;
        broadcastSse("status", status);
        return { added, total: eventMap.size };
      }

      // Remote SSH sync (single fast round-trip: metadata header + JSONL contents + update-checks + triage-state)
      const remoteCmd = [
        `SVC=$(systemctl is-active exile-mcp-telemetry 2>/dev/null || echo unknown)`,
        `FILES=$(ls -1 ${remoteDir}/events-*.jsonl 2>/dev/null | wc -l)`,
        `BYTES=$(stat -c %s ${remoteDir}/events-*.jsonl 2>/dev/null | awk '{s+=$1} END {print s+0}')`,
        `echo "__META__|$SVC|$FILES|$BYTES"`,
        `cat ${remoteDir}/events-*.jsonl 2>/dev/null || true`,
        `for f in ${remoteDir}/update-checks-*.json; do [ -f "$f" ] && printf '\\n__UC__|%s\\n' "$f" && cat "$f"; done 2>/dev/null || true`,
        `if [ -f "${remoteDir}/triage-state.json" ]; then printf '\\n__TRIAGE__\\n'; cat "${remoteDir}/triage-state.json"; fi 2>/dev/null || true`,
      ].join("; ");

      const raw = await runCommandCapture("ssh", [
        "-o", "BatchMode=yes",
        "-o", "ConnectTimeout=8",
        sshHost,
        remoteCmd,
      ], 20_000);

      const firstNl = raw.indexOf("\n");
      const metaLine = firstNl >= 0 ? raw.slice(0, firstNl).trim() : raw.trim();
      const bodyAll = firstNl >= 0 ? raw.slice(firstNl + 1) : "";

      const triageMarkerIdx = bodyAll.indexOf("\n__TRIAGE__\n");
      const startTriageIdx = triageMarkerIdx >= 0 ? triageMarkerIdx + 1 : (bodyAll.startsWith("__TRIAGE__\n") ? 0 : -1);
      const bodyBeforeTriage = startTriageIdx >= 0 ? bodyAll.slice(0, startTriageIdx) : bodyAll;
      const triageSection = startTriageIdx >= 0 ? bodyAll.slice(startTriageIdx + "__TRIAGE__\n".length) : "";
      if (triageSection.trim()) {
        try {
          remoteTriageState = normalizeTriageState(JSON.parse(triageSection.trim()));
        } catch {
          remoteTriageState = normalizeTriageState(null);
        }
      } else {
        remoteTriageState = normalizeTriageState(null);
      }

      const ucMarkerIdx = bodyBeforeTriage.indexOf("\n__UC__|");
      const startUcIdx = ucMarkerIdx >= 0 ? ucMarkerIdx + 1 : (bodyBeforeTriage.startsWith("__UC__|") ? 0 : -1);
      const body = startUcIdx >= 0 ? bodyBeforeTriage.slice(0, startUcIdx) : bodyBeforeTriage;
      const ucSection = startUcIdx >= 0 ? bodyBeforeTriage.slice(startUcIdx) : "";

      if (ucSection) {
        const parsedUc = [];
        for (const block of ucSection.split(/^__UC__\|[^\n]*\n/m)) {
          const trimmed = block.trim();
          if (!trimmed) continue;
          try {
            const rec = normalizeUpdateCheckRecord(JSON.parse(trimmed));
            if (rec) parsedUc.push(rec);
          } catch {
            // Ignore malformed update-checks file
          }
        }
        remoteUpdateCheckDays = parsedUc;
      } else {
        remoteUpdateCheckDays = [];
      }

      if (metaLine.startsWith("__META__|")) {
        const [, svc, fCount, bytes] = metaLine.split("|");
        status.vpsServiceState = svc || "unknown";
        status.fileCount = Number(fCount) || 0;
        status.totalBytes = Number(bytes) || 0;
      }

      const parsed = parseJsonlChunk(body);
      const added = ingestEvents(parsed, { emitLive: status.lastSyncAt !== null });
      status.connectionState = status.tailConnected ? "live" : "polling";
      status.lastSyncAt = new Date().toISOString();
      status.lastError = null;
      broadcastSse("status", status);
      return { added, total: eventMap.size };
    } catch (err) {
      status.connectionState = "degraded";
      status.lastError = err instanceof Error ? err.message : String(err);
      broadcastSse("status", status);
      return { added: 0, total: eventMap.size, error: status.lastError };
    } finally {
      syncing = false;
    }
  }

  function startLiveTail() {
    if (closed) return;
    if (localDir) {
      try {
        if (fs.existsSync(localDir)) {
          fsWatcher = fs.watch(localDir, { persistent: false }, () => {
            void syncAll();
          });
          status.tailConnected = true;
          status.connectionState = "live";
        }
      } catch {
        status.tailConnected = false;
      }
      return;
    }

    if (tailChild) {
      try { tailChild.kill(); } catch {}
      tailChild = null;
    }

    // Stream live appended lines from the VPS in real time; auto-restarts on UTC date rollover via syncAll check
    const tailCmd = `tail -n 0 -F ${remoteDir}/events-*.jsonl 2>/dev/null`;
    const child = spawn("ssh", [
      "-o", "BatchMode=yes",
      "-o", "ConnectTimeout=8",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=3",
      sshHost,
      tailCmd,
    ], { stdio: ["ignore", "pipe", "pipe"] });

    tailChild = child;
    status.tailConnected = true;
    status.connectionState = "live";
    broadcastSse("status", status);

    let lineBuf = "";
    child.stdout.on("data", (chunk) => {
      lineBuf += chunk.toString("utf8");
      const parts = lineBuf.split(/\r?\n/);
      lineBuf = parts.pop() || "";
      if (parts.length > 0) {
        const parsed = parseJsonlChunk(parts.join("\n"));
        if (parsed.length > 0) {
          ingestEvents(parsed, { emitLive: true });
        }
      }
    });

    child.on("close", () => {
      if (tailChild === child) tailChild = null;
      status.tailConnected = false;
      if (!closed) {
        status.connectionState = "polling";
        broadcastSse("status", status);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          startLiveTail();
        }, 5_000);
      }
    });

    child.on("error", () => {
      status.tailConnected = false;
    });
  }

  async function fetchUpstream(url, { headers = {}, asText = false } = {}) {
    if (typeof fetchImpl !== "function") {
      throw new Error("Fetch API is unavailable");
    }
    const signal = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(TRAFFIC_FETCH_TIMEOUT_MS)
      : undefined;
    const res = await fetchImpl(url, {
      method: "GET",
      headers: {
        "User-Agent": DEFAULT_TRAFFIC_USER_AGENT,
        ...headers,
      },
      signal,
    });
    if (!res || !res.ok) {
      const code = res?.status ?? 0;
      const err = new Error(`HTTP ${code} from ${url}`);
      err.status = code;
      throw err;
    }
    return asText ? await res.text() : await res.json();
  }

  function githubHeaders() {
    const h = {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
    };
    if (githubToken) h.Authorization = `Bearer ${githubToken}`;
    return h;
  }

  async function refreshTrafficCache(forceRefresh = false) {
    const nowMs = Date.now();
    if (!forceRefresh && trafficCache && cacheTtlMs > 0 && (nowMs - trafficCache.fetchedAtMs) < cacheTtlMs) {
      return { cache: trafficCache, fromCache: true };
    }
    if (inFlightTraffic) {
      return await inFlightTraffic;
    }

    inFlightTraffic = (async () => {
      const prev = trafficCache;
      const fetchedAtIso = new Date().toISOString();
      const pkgEncoded = encodeURIComponent(npmPackage);
      const npmUrls = [
        `https://api.npmjs.org/downloads/point/last-day/${pkgEncoded}`,
        `https://api.npmjs.org/downloads/point/last-week/${pkgEncoded}`,
        `https://api.npmjs.org/downloads/point/last-month/${pkgEncoded}`,
        `https://api.npmjs.org/downloads/range/last-month/${pkgEncoded}`,
      ];
      const ghHeaders = githubHeaders();
      const ghRepoUrl = `https://api.github.com/repos/${githubRepo}`;
      const ghReleasesUrl = `https://api.github.com/repos/${githubRepo}/releases?per_page=30`;
      const glamaUrl = `https://glama.ai/mcp/servers/${glamaSlug}/badges/score.svg`;

      const trafficUrls = githubToken
        ? [
            `https://api.github.com/repos/${githubRepo}/traffic/views`,
            `https://api.github.com/repos/${githubRepo}/traffic/clones`,
            `https://api.github.com/repos/${githubRepo}/traffic/popular/referrers`,
            `https://api.github.com/repos/${githubRepo}/traffic/popular/paths`,
          ]
        : [];

      const [
        npmDayRes,
        npmWeekRes,
        npmMonthRes,
        npmRangeRes,
        ghRepoRes,
        ghReleasesRes,
        glamaRes,
        ...trafficRes
      ] = await Promise.allSettled([
        ...npmUrls.map((u) => fetchUpstream(u, { headers: { Accept: "application/json" } })),
        fetchUpstream(ghRepoUrl, { headers: ghHeaders }),
        fetchUpstream(ghReleasesUrl, { headers: ghHeaders }),
        fetchUpstream(glamaUrl, { headers: { Accept: "image/svg+xml, text/plain, */*" }, asText: true }),
        ...trafficUrls.map((u) => fetchUpstream(u, { headers: ghHeaders })),
      ]);

      // 1. npm
      const npmErrors = [npmDayRes, npmWeekRes, npmMonthRes, npmRangeRes]
        .filter((r) => r.status === "rejected")
        .map((r) => (r.reason instanceof Error ? r.reason.message : String(r.reason)));
      let npmData;
      let npmSource;
      if (npmErrors.length < 4) {
        npmData = {
          lastDay: npmDayRes.status === "fulfilled" ? Number(npmDayRes.value?.downloads) : (prev?.npm?.lastDay ?? null),
          lastWeek: npmWeekRes.status === "fulfilled" ? Number(npmWeekRes.value?.downloads) : (prev?.npm?.lastWeek ?? null),
          lastMonth: npmMonthRes.status === "fulfilled" ? Number(npmMonthRes.value?.downloads) : (prev?.npm?.lastMonth ?? null),
          daily: npmRangeRes.status === "fulfilled" && Array.isArray(npmRangeRes.value?.downloads)
            ? npmRangeRes.value.downloads
            : (prev?.npm?.daily || []),
        };
        npmSource = {
          status: npmErrors.length > 0 && prev?.npm ? "stale" : "ok",
          error: npmErrors.length > 0 ? npmErrors[0] : null,
          fetchedAt: fetchedAtIso,
        };
      } else if (prev?.npm) {
        npmData = prev.npm;
        npmSource = { status: "stale", error: npmErrors[0] || "npm fetch failed", fetchedAt: prev.sources?.npm?.fetchedAt || null };
      } else {
        npmData = { lastDay: null, lastWeek: null, lastMonth: null, daily: [] };
        npmSource = { status: "error", error: npmErrors[0] || "npm fetch failed", fetchedAt: null };
      }

      // 2. GitHub Repo
      let githubRepoData;
      let ghRepoSource;
      if (ghRepoRes.status === "fulfilled") {
        githubRepoData = ghRepoRes.value;
        ghRepoSource = { status: "ok", error: null, fetchedAt: fetchedAtIso };
      } else {
        const msg = ghRepoRes.reason instanceof Error ? ghRepoRes.reason.message : String(ghRepoRes.reason);
        if (prev?.githubRepoData) {
          githubRepoData = prev.githubRepoData;
          ghRepoSource = { status: "stale", error: msg, fetchedAt: prev.sources?.githubRepo?.fetchedAt || null };
        } else {
          githubRepoData = null;
          ghRepoSource = { status: "error", error: msg, fetchedAt: null };
        }
      }

      // 3. GitHub Releases
      let releasesData;
      let ghReleasesSource;
      if (ghReleasesRes.status === "fulfilled" && Array.isArray(ghReleasesRes.value)) {
        releasesData = ghReleasesRes.value;
        ghReleasesSource = { status: "ok", error: null, fetchedAt: fetchedAtIso };
      } else {
        const msg = ghReleasesRes.status === "rejected"
          ? (ghReleasesRes.reason instanceof Error ? ghReleasesRes.reason.message : String(ghReleasesRes.reason))
          : "Invalid GitHub releases payload";
        if (prev?.releases) {
          releasesData = prev.releases;
          ghReleasesSource = { status: "stale", error: msg, fetchedAt: prev.sources?.githubReleases?.fetchedAt || null };
        } else {
          releasesData = [];
          ghReleasesSource = { status: "error", error: msg, fetchedAt: null };
        }
      }

      // 4. Glama badge
      let glamaData;
      let glamaSource;
      if (glamaRes.status === "fulfilled") {
        glamaData = parseGlamaBadge(glamaRes.value);
        glamaSource = glamaData.ok
          ? { status: "ok", error: null, fetchedAt: fetchedAtIso }
          : { status: "error", error: "Could not parse Glama badge SVG", fetchedAt: fetchedAtIso };
      } else {
        const msg = glamaRes.reason instanceof Error ? glamaRes.reason.message : String(glamaRes.reason);
        if (prev?.glama) {
          glamaData = prev.glama;
          glamaSource = { status: "stale", error: msg, fetchedAt: prev.sources?.glama?.fetchedAt || null };
        } else {
          glamaData = parseGlamaBadge("");
          glamaSource = { status: "error", error: msg, fetchedAt: null };
        }
      }

      // 5. GitHub Traffic (only when token is configured)
      let githubTrafficData;
      let ghTrafficSource;
      if (!githubToken) {
        githubTrafficData = { configured: false, error: null, views: null, clones: null, referrers: [], paths: [] };
        ghTrafficSource = { status: "unconfigured", error: null, fetchedAt: null };
      } else {
        const [viewsRes, clonesRes, refRes, pathsRes] = trafficRes;
        const rejected = [viewsRes, clonesRes, refRes, pathsRes].filter((r) => r?.status === "rejected");
        const authErr = rejected.find((r) => r.reason?.status === 401 || r.reason?.status === 403);
        if (authErr) {
          const msg = "Token lacks Administration: Read permission for GitHub traffic";
          githubTrafficData = { configured: true, error: msg, views: null, clones: null, referrers: [], paths: [] };
          ghTrafficSource = { status: "error", error: msg, fetchedAt: fetchedAtIso };
        } else if (rejected.length === 4) {
          const msg = rejected[0]?.reason instanceof Error ? rejected[0].reason.message : "GitHub traffic fetch failed";
          if (prev?.githubTraffic?.configured && !prev.githubTraffic.error) {
            githubTrafficData = prev.githubTraffic;
            ghTrafficSource = { status: "stale", error: msg, fetchedAt: prev.sources?.githubTraffic?.fetchedAt || null };
          } else {
            githubTrafficData = { configured: true, error: msg, views: null, clones: null, referrers: [], paths: [] };
            ghTrafficSource = { status: "error", error: msg, fetchedAt: null };
          }
        } else {
          const views = viewsRes?.status === "fulfilled"
            ? {
                count: Number(viewsRes.value?.count) || 0,
                uniques: Number(viewsRes.value?.uniques) || 0,
                daily: Array.isArray(viewsRes.value?.views) ? viewsRes.value.views : [],
              }
            : (prev?.githubTraffic?.views ?? null);
          const clones = clonesRes?.status === "fulfilled"
            ? {
                count: Number(clonesRes.value?.count) || 0,
                uniques: Number(clonesRes.value?.uniques) || 0,
                daily: Array.isArray(clonesRes.value?.clones) ? clonesRes.value.clones : [],
              }
            : (prev?.githubTraffic?.clones ?? null);
          const referrers = refRes?.status === "fulfilled" && Array.isArray(refRes.value)
            ? refRes.value
            : (prev?.githubTraffic?.referrers || []);
          const paths = pathsRes?.status === "fulfilled" && Array.isArray(pathsRes.value)
            ? pathsRes.value
            : (prev?.githubTraffic?.paths || []);
          githubTrafficData = { configured: true, error: null, views, clones, referrers, paths };
          ghTrafficSource = {
            status: rejected.length > 0 && prev?.githubTraffic ? "stale" : "ok",
            error: rejected.length > 0 ? (rejected[0].reason?.message || "Partial GitHub traffic failure") : null,
            fetchedAt: fetchedAtIso,
          };
        }
      }

      const nextCache = {
        fetchedAtMs: Date.now(),
        npm: npmData,
        githubRepoData,
        releases: releasesData,
        glama: glamaData,
        githubTraffic: githubTrafficData,
        sources: {
          npm: npmSource,
          githubRepo: ghRepoSource,
          githubReleases: ghReleasesSource,
          glama: glamaSource,
          githubTraffic: ghTrafficSource,
        },
      };
      trafficCache = nextCache;
      return { cache: nextCache, fromCache: false };
    })().finally(() => {
      inFlightTraffic = null;
    });

    return await inFlightTraffic;
  }

  async function getEcosystemPayload(forceRefresh = false) {
    const nowMs = Date.now();
    if (!forceRefresh && ecosystemCache && ecosystemCacheTtlMs > 0 && (nowMs - ecosystemCache.fetchedAtMs) < ecosystemCacheTtlMs) {
      return ecosystemCache.payload;
    }
    if (inFlightEcosystem) {
      return await inFlightEcosystem;
    }
    inFlightEcosystem = (async () => {
      const prev = ecosystemCache?.payload || null;
      const fetchedAt = new Date().toISOString();
      const [buildRes, digestRes] = await Promise.allSettled([
        fetchUpstream(ECOSYSTEM_BUILD_INDEX_URL, { headers: { Accept: "application/json" } }),
        fetchUpstream(ECOSYSTEM_DIGEST_URL, { headers: { Accept: "application/json" } }),
      ]);

      let stale = false;
      let buildIndex;
      if (buildRes.status === "fulfilled") {
        buildIndex = normalizeEcosystemBuildIndex(buildRes.value);
      } else if (prev?.buildIndex?.available) {
        buildIndex = prev.buildIndex;
        stale = true;
      } else {
        buildIndex = emptyEcosystemBuildIndex();
      }

      let digest;
      if (digestRes.status === "fulfilled") {
        digest = normalizeEcosystemDigest(digestRes.value);
      } else if (prev?.digest?.available) {
        digest = prev.digest;
        stale = true;
      } else {
        digest = emptyEcosystemDigest();
      }

      const payload = {
        available: Boolean(buildIndex.available || digest.available),
        fetchedAt,
        stale,
        buildIndex,
        digest,
      };
      ecosystemCache = { fetchedAtMs: Date.now(), payload };
      return payload;
    })().finally(() => {
      inFlightEcosystem = null;
    });
    return await inFlightEcosystem;
  }

  async function getTrafficPayload({ forceRefresh = false, includeSelf = false } = {}) {
    const { cache, fromCache } = await refreshTrafficCache(forceRefresh);
    const nowMs = Date.now();
    const telemetrySnapshot = buildDashboardSnapshot([...eventMap.values()], {
      window: "all",
      includeSelf,
      isExcludedEvent,
      nowMs,
      autoTriage: currentAutoTriage(),
    });
    const updateCheckDays = localDir ? readUpdateChecksDir(localDir) : remoteUpdateCheckDays;
    const updateChecks = summarizeUpdateChecks(updateCheckDays, nowMs);
    const cacheAgeSec = Math.max(0, Math.floor((nowMs - cache.fetchedAtMs) / 1000));
    return buildTrafficSnapshot({
      npmPackage,
      githubRepo,
      glamaSlug,
      npm: cache.npm,
      githubRepoData: cache.githubRepoData,
      releases: cache.releases,
      glama: cache.glama,
      githubTraffic: cache.githubTraffic,
      telemetrySnapshot,
      updateChecks,
      sources: cache.sources,
      meta: {
        cached: fromCache,
        cacheAgeSec,
        cacheTtlMs,
      },
      nowMs,
    });
  }

  const heartbeatTimer = setInterval(() => {
    broadcastSse("heartbeat", { ts: new Date().toISOString(), total: eventMap.size });
  }, 20_000);
  heartbeatTimer.unref?.();

  const server = http.createServer(async (req, res) => {
    try {
      let url;
      try {
        url = new URL(req.url || "/", "http://127.0.0.1");
      } catch {
        return sendJson(res, 400, { ok: false, error: "Malformed URL" });
      }
      const pathname = url.pathname;

      if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        const cached = readCachedHtml();
        const ifNoneMatch = String(req.headers["if-none-match"] || "");
        const matched = ifNoneMatch
          .split(",")
          .map((s) => s.trim())
          .some((tag) => tag === cached.etag || tag === `W/${cached.etag}`);
        if (matched) {
          res.writeHead(304, {
            etag: cached.etag,
            "cache-control": "no-cache",
          });
          res.end();
          return;
        }
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": cached.body.length,
          etag: cached.etag,
          "cache-control": "no-cache",
        });
        res.end(cached.body);
        return;
      }

      if (req.method === "GET" && pathname === "/healthz") {
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === "GET" && pathname === "/readyz") {
        const ready = status.lastSyncAt !== null && status.connectionState !== "error" && status.connectionState !== "degraded";
        return sendJson(res, ready ? 200 : 503, {
          ok: ready,
          connectionState: status.connectionState,
          lastSyncAt: status.lastSyncAt,
          error: status.lastError,
        });
      }

      if (req.method === "GET" && pathname === "/api/health") {
        return sendJson(res, 200, { ok: true, status, totalEvents: eventMap.size });
      }

      if (req.method === "GET" && pathname === "/api/snapshot") {
        const win = url.searchParams.get("window") || "30d";
        const snap = buildDashboardSnapshot([...eventMap.values()], {
          window: win,
          includeSelf: wantsSelf(url),
          isExcludedEvent,
          autoTriage: currentAutoTriage(),
        });
        return sendJson(res, 200, { ...snap, status });
      }

      if (req.method === "GET" && pathname === "/api/events") {
        const win = url.searchParams.get("window") || "30d";
        const kind = url.searchParams.get("kind") || "all";
        const tool = (url.searchParams.get("tool") || "").trim().toLowerCase();
        const q = (url.searchParams.get("q") || "").trim().toLowerCase();
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get("limit") || "200")));
        const windowMs = parseWindowMs(win);
        const cutoffMs = windowMs > 0 ? Date.now() - windowMs : 0;

        let list = [...eventMap.values()].sort((a, b) => eventTimeMs(b) - eventTimeMs(a));
        if (!wantsSelf(url)) list = list.filter((e) => !isExcludedEvent(e));
        if (cutoffMs > 0) {
          list = list.filter((e) => {
            const ms = eventTimeMs(e);
            return ms === 0 || ms >= cutoffMs;
          });
        }
        if (kind !== "all") {
          list = list.filter((e) => e.kind === kind);
        }
        if (tool) {
          list = list.filter((e) => String(e.payload?.tool || "").toLowerCase().includes(tool));
        }
        if (q) {
          list = list.filter((e) => JSON.stringify(e).toLowerCase().includes(q));
        }
        const totalMatched = list.length;
        const items = list.slice(0, limit).map((ev) => ({
          key: eventKey(ev),
          kind: ev.kind || "unknown",
          receivedAt: eventTimestamp(ev),
          version: ev.exileMcpVersion || "unknown",
          patch: ev.patch || "unknown",
          installShort: shortInstallId(ev.installId),
          payload: ev.payload || {},
        }));
        return sendJson(res, 200, { totalMatched, items });
      }

      if (req.method === "GET" && pathname === "/api/ecosystem") {
        const forceRefresh = /^(1|true|yes)$/i.test(url.searchParams.get("refresh") || "");
        const payload = await getEcosystemPayload(forceRefresh);
        return sendJson(res, 200, payload);
      }

      if (req.method === "GET" && pathname === "/api/traffic") {
        const forceRefresh = /^(1|true|yes)$/i.test(url.searchParams.get("refresh") || "");
        const payload = await getTrafficPayload({ forceRefresh, includeSelf: wantsSelf(url) });
        return sendJson(res, 200, payload);
      }

      if (req.method === "POST" && pathname === "/api/traffic/refresh") {
        const payload = await getTrafficPayload({ forceRefresh: true, includeSelf: wantsSelf(url) });
        return sendJson(res, 200, payload);
      }

      if (req.method === "POST" && pathname === "/api/refresh") {
        const prevFiles = status.fileCount;
        const result = await syncAll();
        // If a new daily JSONL file appeared on the VPS (UTC rollover), restart tail so it follows the new file too
        if (!localDir && status.fileCount > prevFiles) {
          startLiveTail();
        }
        const win = url.searchParams.get("window") || "30d";
        const includeSelf = wantsSelf(url);
        const snap = buildDashboardSnapshot([...eventMap.values()], {
          window: win,
          includeSelf,
          isExcludedEvent,
          autoTriage: currentAutoTriage(),
        });
        const includeTraffic = /^(1|true|yes)$/i.test(url.searchParams.get("traffic") || url.searchParams.get("includeTraffic") || "");
        if (includeTraffic) {
          const traffic = await getTrafficPayload({ forceRefresh: true, includeSelf });
          return sendJson(res, 200, { ...snap, status, syncResult: result, traffic });
        }
        return sendJson(res, 200, { ...snap, status, syncResult: result });
      }

      if (req.method === "GET" && pathname === "/api/stream") {
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write(`event: status\ndata: ${JSON.stringify(status)}\n\n`);
        sseClients.add(res);
        req.on("close", () => {
          sseClients.delete(res);
        });
        return;
      }

      return sendJson(res, 404, { ok: false, error: "Not found" });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : "Internal server error" });
    }
  });

  server.on("close", () => {
    closed = true;
    clearInterval(heartbeatTimer);
    if (syncTimer) clearInterval(syncTimer);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (tailChild) {
      try { tailChild.kill(); } catch {}
      tailChild = null;
    }
    if (fsWatcher) {
      try { fsWatcher.close(); } catch {}
      fsWatcher = null;
    }
    for (const c of sseClients) {
      try { c.end(); } catch {}
    }
    sseClients.clear();
  });

  if (!disableAutoStart) {
    void syncAll().then(() => {
      if (!closed) startLiveTail();
    });
    syncTimer = setInterval(async () => {
      const prevFiles = status.fileCount;
      await syncAll();
      if (!localDir && status.fileCount > prevFiles) {
        startLiveTail();
      }
    }, syncIntervalSec * 1000);
    syncTimer.unref?.();
  }

  return { server, syncAll, startLiveTail, status, eventMap };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const cfg = parseArgs(process.argv.slice(2));
  const { server } = createTelemetryDashboardServer(cfg);
  server.listen(cfg.port, cfg.host, () => {
    const src = cfg.localDir ? `local dir ${cfg.localDir}` : `ssh://${cfg.sshHost}${cfg.remoteDir}`;
    console.log(`[exile-mcp-dashboard] Live telemetry & feedback UI -> http://${cfg.host}:${cfg.port}`);
    console.log(`[exile-mcp-dashboard] Source: ${src} (SSE live tail + ${cfg.syncIntervalSec}s resync)`);
  });
}
