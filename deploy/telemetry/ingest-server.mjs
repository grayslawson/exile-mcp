#!/usr/bin/env node
/**
 * Zero-dependency privacy-first telemetry & sale-report ingest collector for exile-mcp.
 *
 * Security & privacy invariants:
 * - Binds to 127.0.0.1 by default (intended to sit behind Traefik/Caddy/Nginx TLS).
 * - Enforces a strict 16 KiB body cap (413) and strict schema validation (400).
 * - Applies an in-memory per-IP token bucket for abuse protection, then IMMEDIATELY discards
 *   the IP address — no IP addresses, User-Agents, or HTTP headers are ever written to disk.
 * - Appends validated records to daily-rotated JSONL files: events-YYYY-MM-DD.jsonl
 * - Counts anonymous daily update checks in RAM with a daily random 32-byte salt (wiped at
 *   UTC midnight) and persists only aggregate counters to update-checks-YYYY-MM-DD.json.
 */
import { createHash, randomBytes } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

export const MAX_BODY_BYTES = 16 * 1024;
export const ALLOWED_KINDS = new Set(["tool_outcome", "sale_report", "craft_outcome", "user_feedback", "overlay_action"]);
export const UPDATE_CHECKS_FILE_RE = /^update-checks-\d{4}-\d{2}-\d{2}\.json$/;
export const TELEMETRY_INDEX_FILENAME = "telemetry-index.sqlite";

/**
 * Optional built-in `node:sqlite` WAL event index mirroring validated JSONL records.
 * Fail-open: callers must continue writing daily JSONL even if SQLite cannot open.
 */
export function createTelemetryEventIndex(dataDir) {
  const resolvedDir = dataDir || path.resolve("./telemetry-data");
  const dbPath = path.join(resolvedDir, TELEMETRY_INDEX_FILENAME);
  let db = null;
  let stmtInsert = null;
  let stmtCount = null;
  let stmtSince = null;
  let stmtSinceKind = null;
  let closed = false;

  try {
    fs.mkdirSync(resolvedDir, { recursive: true });
    db = new DatabaseSync(dbPath);
    db.exec(
      "PRAGMA journal_mode = WAL;" +
        "PRAGMA synchronous = NORMAL;" +
        "PRAGMA busy_timeout = 3000;" +
        "CREATE TABLE IF NOT EXISTS telemetry_events (" +
        "id INTEGER PRIMARY KEY AUTOINCREMENT," +
        "kind TEXT NOT NULL," +
        "ts INTEGER NOT NULL," +
        "received_date TEXT NOT NULL," +
        "install_id TEXT NOT NULL," +
        "version TEXT NOT NULL," +
        "patch TEXT NOT NULL," +
        "internal INTEGER NOT NULL DEFAULT 0," +
        "event_json TEXT NOT NULL" +
        ");" +
        "CREATE INDEX IF NOT EXISTS idx_telemetry_events_kind_ts_install " +
        "ON telemetry_events (kind, ts, install_id);" +
        "CREATE INDEX IF NOT EXISTS idx_telemetry_events_ts " +
        "ON telemetry_events (ts);",
    );
    stmtInsert = db.prepare(
      "INSERT INTO telemetry_events (kind, ts, received_date, install_id, version, patch, internal, event_json) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    );
    stmtCount = db.prepare("SELECT COUNT(*) AS cnt FROM telemetry_events");
    stmtSince = db.prepare("SELECT event_json FROM telemetry_events WHERE ts >= ? ORDER BY ts ASC");
    stmtSinceKind = db.prepare("SELECT event_json FROM telemetry_events WHERE kind = ? AND ts >= ? ORDER BY ts ASC");
  } catch {
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
    }
    db = null;
    return null;
  }

  function insert(record) {
    if (closed || !db || !stmtInsert || !record || typeof record !== "object") return false;
    try {
      const parsedTs = Date.parse(String(record.receivedAt || ""));
      const ts = Number.isFinite(parsedTs) ? Math.trunc(parsedTs) : Date.now();
      const receivedDate = typeof record.receivedDate === "string" ? record.receivedDate : new Date(ts).toISOString().slice(0, 10);
      stmtInsert.run(
        String(record.kind || ""),
        ts,
        receivedDate,
        String(record.installId || ""),
        String(record.exileMcpVersion || ""),
        String(record.patch || ""),
        record.internal === true ? 1 : 0,
        JSON.stringify(record),
      );
      return true;
    } catch {
      return false;
    }
  }

  function count() {
    if (closed || !db || !stmtCount) return 0;
    try {
      const row = stmtCount.get();
      return Number(row?.cnt ?? 0);
    } catch {
      return 0;
    }
  }

  function queryEvents({ sinceMs = 0, kind = null } = {}) {
    if (closed || !db) return null;
    try {
      const floor = Number.isFinite(Number(sinceMs)) ? Math.trunc(Number(sinceMs)) : 0;
      const rows = kind ? stmtSinceKind.all(String(kind), floor) : stmtSince.all(floor);
      const events = [];
      for (const row of rows) {
        if (typeof row?.event_json !== "string") continue;
        try {
          events.push(JSON.parse(row.event_json));
        } catch {
          // ignore malformed row
        }
      }
      return events;
    } catch {
      return null;
    }
  }

  function close() {
    if (closed) return;
    closed = true;
    if (db) {
      try {
        db.close();
      } catch {
        // ignore
      }
      db = null;
    }
  }

  return { dbPath, insert, count, queryEvents, close };
}

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[A-Za-z0-9.]+)?$/;
const ALLOWED_OS = new Set(["win32", "darwin", "linux"]);
const MAX_VERSION_KEYS = 50;

const UUID_LIKE_RE = /^[a-f0-9-]{8,64}$/i;
const FORBIDDEN_KEY_RE =
  /^(poesessid|cookie|authorization|token|password|secret|email|accountname|charactername|seller|whisper|filter_text|item_text|code_or_xml|weighted_stats|any_stats|exclude_stats|pob_code|pob_url|ninja_url|query|stats|notes|build_json|zip_base64|ip_address|client_ip|raw_item|filepath|file_path|custompath|datapath)$/i;

export function stripForbiddenKeys(value, depth = 0) {
  if (depth > 8 || value === null || value === undefined || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripForbiddenKeys(item, depth + 1));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (FORBIDDEN_KEY_RE.test(k)) continue;
    out[k] = stripForbiddenKeys(v, depth + 1);
  }
  return out;
}

export function validateEnvelope(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  if (raw.schemaVersion !== 1) {
    return { ok: false, error: "Unsupported schemaVersion (expected 1)" };
  }
  if (typeof raw.kind !== "string" || !ALLOWED_KINDS.has(raw.kind)) {
    return { ok: false, error: "Unsupported event kind" };
  }
  if (typeof raw.installId !== "string" || !UUID_LIKE_RE.test(raw.installId)) {
    return { ok: false, error: "Invalid installId" };
  }
  if (typeof raw.exileMcpVersion !== "string" || raw.exileMcpVersion.length === 0 || raw.exileMcpVersion.length > 40) {
    return { ok: false, error: "Invalid exileMcpVersion" };
  }
  if (typeof raw.patch !== "string" || raw.patch.length === 0 || raw.patch.length > 24) {
    return { ok: false, error: "Invalid patch" };
  }
  if (!raw.payload || typeof raw.payload !== "object" || Array.isArray(raw.payload)) {
    return { ok: false, error: "Missing payload object" };
  }

  const now = new Date();
  const receivedDate = now.toISOString().slice(0, 10);
  // Allow-listed top-level shape only — strips any extra fields or headers.
  const record = {
    schemaVersion: 1,
    kind: raw.kind,
    receivedDate,
    receivedAt: now.toISOString(),
    installId: raw.installId,
    exileMcpVersion: raw.exileMcpVersion,
    patch: raw.patch,
    payload: stripForbiddenKeys(raw.payload),
    // Owner/dev traffic marker (EXILE_MCP_TELEMETRY_INTERNAL=1): stored, hidden by the dashboard by default.
    ...(raw.internal === true ? { internal: true } : {}),
  };
  return { ok: true, record, receivedDate };
}

export function scrubFeedbackText(raw, maxLen = 2000) {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/\bPOESESSID\s*=\s*["']?[^\s"'`;,&]+["']?/gi, "[redacted-poesessid]")
    .replace(/\b(?:cookie|set-cookie)\s*[:=]\s*[^\r\n;]+/gi, "[redacted-cookie]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9_]{12,}|github_pat_[A-Za-z0-9_]{16,})\b/g, "[redacted-token]")
    .replace(/\b(?:Bearer\s+|token=|api[_-]?key=)[A-Za-z0-9._~+/-]{8,}/gi, "[redacted-token]")
    .replace(/\b[a-f0-9]{32,}\b/gi, "[redacted-hex-token]")
    .replace(/(?:\/(?:home|Users)\/[^\s"'`<>]+)|(?:[A-Za-z]:\\[^\s"'`<>]+)/g, "[redacted-path]")
    .replace(/\beNrt[A-Za-z0-9_+/-]{24,}={0,2}\b/g, "[redacted-pob-code]")
    .replace(/\b(accountName|characterName)="[^"]*"/gi, '$1="[redacted]"')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim()
    .slice(0, maxLen);
}

async function forwardFeedbackToGitHub(record, { ghToken, ghRepo, fetchImpl }) {
  if (!ghToken || !ghRepo || typeof fetchImpl !== "function") return;
  const p = record.payload && typeof record.payload === "object" ? record.payload : {};
  const kindRaw = typeof p.feedbackKind === "string" ? p.feedbackKind.trim().toLowerCase() : "bug";
  const cleanKind = /^[a-z0-9_-]{2,24}$/.test(kindRaw) ? kindRaw : "bug";
  const cleanTitle = scrubFeedbackText(typeof p.title === "string" ? p.title : "Untitled feedback", 120) || "Untitled feedback";
  const cleanDesc = scrubFeedbackText(typeof p.description === "string" ? p.description : "", 2000);
  const cleanTool = typeof p.toolName === "string" ? scrubFeedbackText(p.toolName, 60) : "";
  const cleanRepro = typeof p.reproSummary === "string" ? scrubFeedbackText(p.reproSummary, 500) : "";

  const bodyLines = [
    `Submitted via opt-in \`exile-mcp\` user feedback (PII-scrubbed, no installId/IP retained).`,
    ``,
    `- **Kind:** ${cleanKind}`,
    `- **Version:** ${scrubFeedbackText(String(record.exileMcpVersion || "unknown"), 40)}`,
    `- **Patch:** ${scrubFeedbackText(String(record.patch || "unknown"), 24)}`,
    ...(cleanTool ? [`- **Tool:** \`${cleanTool}\``] : []),
    ``,
    `### Description`,
    cleanDesc || "_(no description provided)_",
    ...(cleanRepro ? ["", "### Repro Summary", cleanRepro] : []),
  ];

  const res = await fetchImpl(`https://api.github.com/repos/${ghRepo}/issues`, {
    method: "POST",
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${ghToken}`,
      "content-type": "application/json",
      "user-agent": "exile-mcp-telemetry-ingest",
    },
    body: JSON.stringify({
      title: `[user-feedback/${cleanKind}] ${cleanTitle}`,
      body: bodyLines.join("\n"),
      labels: ["user-feedback"],
    }),
    signal: AbortSignal.timeout(5_000),
  });
  // Status only: the payload never reaches the journal.
  if (res && !res.ok) console.error(`[exile-mcp-telemetry] GitHub issue forwarding failed: HTTP ${res.status}`);
}

/** EXILE_MCP_GH_TOKEN, else EXILE_MCP_GH_TOKEN_FILE, else the systemd credential `gh-token` (keeps the token out of the unit file). */
export function readGhToken(env = process.env) {
  if (env.EXILE_MCP_GH_TOKEN?.trim()) return env.EXILE_MCP_GH_TOKEN.trim();
  const file = env.EXILE_MCP_GH_TOKEN_FILE?.trim() || (env.CREDENTIALS_DIRECTORY ? path.join(env.CREDENTIALS_DIRECTORY, "gh-token") : "");
  try {
    return file ? fs.readFileSync(file, "utf8").trim() : "";
  } catch {
    return "";
  }
}

export const TRIAGE_ISSUE_LABEL = "telemetry-auto";
export const TRIAGE_DEFAULT_WINDOW_HOURS = 168;
export const TRIAGE_DEFAULT_ERROR_MIN = 3;
export const TRIAGE_DEFAULT_UNKNOWN_MOD_MIN = 2;
export const TRIAGE_DEFAULT_CRAFT_MIN = 2;
export const TRIAGE_DEFAULT_MIN_INSTALLS = 2;
export const TRIAGE_DEFAULT_MAX_NEW_PER_RUN = 5;
export const TRIAGE_DASHBOARD_URL = "https://exile-telemetry.possumden.net/";

/**
 * Normalize an error string into a stable grouping key: strip URLs, collapse
 * UUIDs and numbers, and cap length. Keep identical to
 * scripts/triage-telemetry.mjs and deploy/telemetry/dashboard/server.mjs.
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

/** Scrub text that will appear in a public GitHub issue (URLs, emails, tokens, paths). */
export function scrubTriagePublicText(raw, maxLen = 160) {
  const noUrls = String(raw || "")
    .replace(/https?:\/\/[^\s"'`<>]+/gi, "[url]")
    .replace(/\s+/g, " ")
    .trim();
  return scrubFeedbackText(noUrls, maxLen).replace(/\[url\](\s*\[url\])+/g, "[url]");
}

function triageTimestampMs(ev) {
  const raw = ev && (ev.receivedAt || ev.timestamp);
  if (typeof raw !== "string" || !raw) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

function fingerprintFor(key) {
  return createHash("sha256").update(key).digest("hex");
}

function normalizeTriageTitle(title) {
  return String(title || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function makeTriageCandidate(rec, extra) {
  const fp = fingerprintFor(rec.key);
  const marker = `<!-- telemetry-fp: ${fp} -->`;
  return {
    key: rec.key,
    fingerprint: fp,
    marker,
    kind: rec.kind,
    title: rec.title,
    count: rec.count,
    tool: rec.tool || null,
    signature: rec.signature || null,
    template: rec.template || null,
    actionToken: rec.actionToken || null,
    reasonCode: rec.reasonCode || null,
    status: rec.status || null,
    versions: [...rec.versions].sort(),
    installCount: rec.installs.size,
    firstSeenAt: rec.firstSeenAt,
    lastSeenAt: rec.lastSeenAt,
    ...extra,
  };
}

/**
 * Pure planner: inspect recent telemetry events and return signals that cross
 * the configured thresholds. Never returns installId values or raw URLs.
 */
export function planTriageIssues(events, nowMs, opts = {}) {
  const windowHours = Number.isFinite(Number(opts.windowHours)) ? Math.max(1, Number(opts.windowHours)) : TRIAGE_DEFAULT_WINDOW_HOURS;
  const errorMin = Number.isFinite(Number(opts.errorMinCount)) ? Math.max(1, Number(opts.errorMinCount)) : TRIAGE_DEFAULT_ERROR_MIN;
  const unknownMin = Number.isFinite(Number(opts.unknownModMinCount)) ? Math.max(1, Number(opts.unknownModMinCount)) : TRIAGE_DEFAULT_UNKNOWN_MOD_MIN;
  const craftMin = Number.isFinite(Number(opts.craftActionMinCount)) ? Math.max(1, Number(opts.craftActionMinCount)) : TRIAGE_DEFAULT_CRAFT_MIN;
  const rawMinInstalls = Number(opts.minInstalls ?? opts.minK);
  const minInstalls = Number.isFinite(rawMinInstalls) ? Math.max(2, Math.floor(rawMinInstalls)) : TRIAGE_DEFAULT_MIN_INSTALLS;
  const windowMs = windowHours * 3_600_000;
  const cutoff = nowMs - windowMs;
  const nowIso = new Date(nowMs).toISOString();

  const errorsMap = new Map();
  const unknownModsMap = new Map();
  const craftMap = new Map();

  const touch = (rec, ev, ts, version, installId) => {
    rec.count++;
    if (ts) {
      const iso = new Date(ts).toISOString();
      if (!rec.firstSeenAt || iso < rec.firstSeenAt) rec.firstSeenAt = iso;
      if (!rec.lastSeenAt || iso > rec.lastSeenAt) rec.lastSeenAt = iso;
    }
    if (version) rec.versions.add(version);
    if (installId) rec.installs.add(installId);
  };

  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev !== "object" || ev.internal === true) continue;
    if (ev.kind !== "tool_outcome") continue;
    const ts = triageTimestampMs(ev);
    if (ts && (ts < cutoff || ts > nowMs + 5 * 60_000)) continue;
    const payload = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
    const summary = payload.summary && typeof payload.summary === "object" ? payload.summary : {};
    const tool = typeof payload.tool === "string" && payload.tool ? payload.tool : "unknown";
    const version = typeof ev.exileMcpVersion === "string" ? ev.exileMcpVersion : "";
    const installId = typeof ev.installId === "string" ? ev.installId : "";
    const ok = payload.ok !== false;
    const expectedRefusal = summary.expected_refusal === true;

    if ((!ok || typeof summary.error === "string") && !expectedRefusal) {
      const rawErr = typeof summary.error === "string" && summary.error.trim() ? summary.error : "tool_error";
      const normalized = normalizeErrorKey(scrubTriagePublicText(rawErr, 300)) || "tool_error";
      const key = `error::${tool}::${normalized}`;
      const prev = errorsMap.get(key) || {
        key,
        kind: "error",
        tool,
        signature: normalized,
        title: `[telemetry] ${scrubTriagePublicText(tool, 60)}: ${scrubTriagePublicText(normalized, 160)}`,
        count: 0,
        versions: new Set(),
        installs: new Set(),
        firstSeenAt: null,
        lastSeenAt: null,
      };
      touch(prev, ev, ts, version, installId);
      errorsMap.set(key, prev);
    }

    if (Array.isArray(summary.unknownModTemplates)) {
      for (const tmpl of summary.unknownModTemplates) {
        if (typeof tmpl !== "string" || !tmpl.trim()) continue;
        const clean = scrubTriagePublicText(tmpl.trim(), 120);
        if (!clean) continue;
        const key = `unknown_mod::${clean}`;
        const prev = unknownModsMap.get(key) || {
          key,
          kind: "unknown_mod",
          template: clean,
          title: `[telemetry] Unknown mod template: ${clean}`,
          count: 0,
          versions: new Set(),
          installs: new Set(),
          firstSeenAt: null,
          lastSeenAt: null,
        };
        touch(prev, ev, ts, version, installId);
        unknownModsMap.set(key, prev);
      }
    }

    if (tool.startsWith("poe2_craft_") && typeof summary.actionToken === "string" && summary.actionToken) {
      const verdict =
        typeof summary.validationVerdict === "string"
          ? summary.validationVerdict
          : typeof summary.verdict === "string"
            ? summary.verdict
            : null;
      const reasonCode = typeof summary.reasonCode === "string" ? summary.reasonCode : "unknown";
      const status =
        verdict === "recommendation-replaced"
          ? "recommendation-replaced"
          : summary.actionToken === "other_unrecognized" || reasonCode === "unrecognized_action"
            ? "unrecognized"
            : "blocked";
      // poe2_craft_validate blocking a user-supplied illegal step (e.g. Fracturing Orb on
      // <4 non-Desecrated mods or a 2nd Essence past the crafted-mod cap) is expected rule
      // enforcement, not a bug. Still file `unrecognized_craft` for parser gaps and
      // `blocked_craft` for planner/advisor tools (poe2_craft_plan/next/coach).
      const isExpectedValidateBlock = tool === "poe2_craft_validate" && status === "blocked";
      if ((status === "unrecognized" || status === "blocked") && !isExpectedValidateBlock) {
        const token = scrubTriagePublicText(summary.actionToken, 80) || "other";
        const reason = scrubTriagePublicText(reasonCode, 80) || "unknown";
        const key = `craft::${tool}::${status}::${token}::${reason}`;
        const label = status === "unrecognized" ? "Unrecognized craft action" : "Blocked craft action";
        const prev = craftMap.get(key) || {
          key,
          kind: status === "unrecognized" ? "unrecognized_craft" : "blocked_craft",
          tool,
          actionToken: token,
          reasonCode: reason,
          status,
          title: `[telemetry] ${label}: ${scrubTriagePublicText(token, 80)}`,
          count: 0,
          versions: new Set(),
          installs: new Set(),
          firstSeenAt: null,
          lastSeenAt: null,
        };
        touch(prev, ev, ts, version, installId);
        craftMap.set(key, prev);
      }
    }
  }

  const candidates = [];
  for (const rec of errorsMap.values()) {
    if (rec.count >= errorMin && rec.installs.size >= minInstalls) candidates.push(makeTriageCandidate(rec));
  }
  for (const rec of unknownModsMap.values()) {
    if (rec.count >= unknownMin && rec.installs.size >= minInstalls) candidates.push(makeTriageCandidate(rec));
  }
  for (const rec of craftMap.values()) {
    if (rec.count >= craftMin && rec.installs.size >= minInstalls) candidates.push(makeTriageCandidate(rec));
  }
  candidates.sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  return candidates;
}

export function renderTriageIssueBody(candidate, { windowHours = TRIAGE_DEFAULT_WINDOW_HOURS, nowMs = Date.now(), dashboardUrl = TRIAGE_DASHBOARD_URL } = {}) {
  const lines = [
    `Automatically opened by \`exile-mcp\` telemetry triage. Counts are refreshed in place while this signal keeps recurring; no install IDs, IPs, or raw query URLs are included.`,
    ``,
    `- **Signal:** ${scrubTriagePublicText(candidate.kind, 40)}`,
  ];
  if (candidate.tool) lines.push(`- **Tool:** \`${scrubTriagePublicText(candidate.tool, 80)}\``);
  if (candidate.signature) lines.push(`- **Normalized error:** \`${scrubTriagePublicText(candidate.signature, 200)}\``);
  if (candidate.template) lines.push(`- **Template:** \`${scrubTriagePublicText(candidate.template, 120)}\``);
  if (candidate.actionToken) lines.push(`- **Action token:** \`${scrubTriagePublicText(candidate.actionToken, 80)}\``);
  if (candidate.reasonCode) lines.push(`- **Reason code:** \`${scrubTriagePublicText(candidate.reasonCode, 80)}\``);
  lines.push(
    `- **Occurrences (last ${windowHours}h):** ${candidate.count}`,
    `- **First seen:** ${candidate.firstSeenAt || "unknown"}`,
    `- **Last seen:** ${candidate.lastSeenAt || "unknown"}`,
    `- **Affected versions:** ${candidate.versions.length ? candidate.versions.map((v) => `\`${scrubTriagePublicText(v, 40)}\``).join(", ") : "unknown"}`,
    `- **Affected installs:** ${candidate.installCount}`,
    ``,
    `Dashboard: ${dashboardUrl}`,
    ``,
    candidate.marker,
  );
  return lines.join("\n");
}

function githubHeaders(ghToken, withContentType = false) {
  return {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${ghToken}`,
    "user-agent": "exile-mcp-telemetry-ingest",
    ...(withContentType ? { "content-type": "application/json" } : {}),
  };
}

function atomicWriteJson(filePath, value) {
  const tmp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o640 });
  fs.renameSync(tmp, filePath);
}

function readJsonSafe(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function listRecentEventsForTriage(dataDir, nowMs, windowHours) {
  const events = [];
  const cutoffDay = new Date(nowMs - windowHours * 3_600_000).toISOString().slice(0, 10);
  let names = [];
  try {
    names = fs.readdirSync(dataDir);
  } catch {
    return events;
  }
  for (const name of names) {
    if (!/^events-\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) continue;
    const day = name.slice(7, 17);
    if (day < cutoffDay) continue;
    try {
      const text = fs.readFileSync(path.join(dataDir, name), "utf8");
      for (const line of text.split("\n")) {
        if (!line.trim()) continue;
        try {
          events.push(JSON.parse(line));
        } catch {
          // Ignore malformed line
        }
      }
    } catch {
      // Ignore unreadable file
    }
  }
  return events;
}

/**
 * File/update deduplicated GitHub issues for telemetry problems. Failures are
 * swallowed and recorded in triage-state.json so ingest never breaks.
 */
export async function syncTriageIssues({
  dataDir,
  ghToken,
  ghRepo,
  fetchImpl,
  nowFn = () => Date.now(),
  windowHours = Number.isFinite(Number(process.env.EXILE_MCP_TRIAGE_WINDOW_HOURS)) ? Number(process.env.EXILE_MCP_TRIAGE_WINDOW_HOURS) : TRIAGE_DEFAULT_WINDOW_HOURS,
  errorMinCount = Number.isFinite(Number(process.env.EXILE_MCP_TRIAGE_ERROR_MIN)) ? Number(process.env.EXILE_MCP_TRIAGE_ERROR_MIN) : TRIAGE_DEFAULT_ERROR_MIN,
  unknownModMinCount = Number.isFinite(Number(process.env.EXILE_MCP_TRIAGE_UNKNOWN_MOD_MIN)) ? Number(process.env.EXILE_MCP_TRIAGE_UNKNOWN_MOD_MIN) : TRIAGE_DEFAULT_UNKNOWN_MOD_MIN,
  craftActionMinCount = Number.isFinite(Number(process.env.EXILE_MCP_TRIAGE_CRAFT_MIN)) ? Number(process.env.EXILE_MCP_TRIAGE_CRAFT_MIN) : TRIAGE_DEFAULT_CRAFT_MIN,
  minInstalls = Number.isFinite(Number(process.env.EXILE_MCP_TRIAGE_MIN_INSTALLS)) ? Number(process.env.EXILE_MCP_TRIAGE_MIN_INSTALLS) : TRIAGE_DEFAULT_MIN_INSTALLS,
  maxNewPerRun = Number.isFinite(Number(process.env.EXILE_MCP_TRIAGE_MAX_NEW_PER_RUN)) ? Number(process.env.EXILE_MCP_TRIAGE_MAX_NEW_PER_RUN) : TRIAGE_DEFAULT_MAX_NEW_PER_RUN,
  dashboardUrl = TRIAGE_DASHBOARD_URL,
  logger = console,
} = {}) {
  const nowMs = Number(nowFn());
  const statePath = dataDir ? path.join(dataDir, "triage-state.json") : null;
  const previousState = statePath ? readJsonSafe(statePath) : null;
  const lastRun = {
    at: new Date(nowMs).toISOString(),
    windowHours,
    candidates: 0,
    created: 0,
    updated: 0,
    reopened: 0,
    skippedClosed: 0,
    capped: 0,
    failed: 0,
    error: null,
  };
  const writeState = (openIssues) => {
    if (!statePath) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      atomicWriteJson(statePath, {
        schemaVersion: 1,
        updatedAt: new Date(nowMs).toISOString(),
        ghRepo: ghRepo || null,
        windowHours,
        openIssues,
        lastRun,
      });
    } catch (err) {
      logger?.warn?.(`[exile-mcp-telemetry] triage state write failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  const prevIssues = Array.isArray(previousState?.openIssues) ? previousState.openIssues : [];
  if (!dataDir || !ghToken || !ghRepo || typeof fetchImpl !== "function") {
    lastRun.error = "triage disabled or missing credentials";
    writeState(prevIssues);
    return { ok: false, skipped: true, reason: lastRun.error, ...lastRun, openIssues: prevIssues };
  }

  let candidates = [];
  try {
    const events = listRecentEventsForTriage(dataDir, nowMs, windowHours);
    candidates = planTriageIssues(events, nowMs, { windowHours, errorMinCount, unknownModMinCount, craftActionMinCount, minInstalls });
    lastRun.candidates = candidates.length;
  } catch (err) {
    lastRun.error = `event scan failed: ${err instanceof Error ? err.message : String(err)}`;
    lastRun.failed++;
    writeState(prevIssues);
    return { ok: false, ...lastRun, openIssues: prevIssues };
  }

  const openIssues = [];
  try {
    const openByFingerprint = new Map();
    const openByTitle = new Map();
    const closedByFingerprint = new Map();
    const closedByTitle = new Map();
    const allOpenExisting = [];
    for (let page = 1; page <= 10; page++) {
      const res = await fetchImpl(
        `https://api.github.com/repos/${ghRepo}/issues?state=all&labels=${encodeURIComponent(TRIAGE_ISSUE_LABEL)}&sort=updated&direction=desc&per_page=100&page=${page}`,
        { headers: githubHeaders(ghToken), signal: AbortSignal.timeout(8_000) },
      );
      if (!res || !res.ok) throw new Error(`list issues failed (HTTP ${res?.status ?? "unknown"})`);
      const list = await res.json();
      if (!Array.isArray(list) || list.length === 0) break;
      for (const issue of list) {
        if (!issue || typeof issue !== "object" || issue.pull_request) continue;
        const number = Number(issue.number) || null;
        if (!number) continue;
        const body = typeof issue.body === "string" ? issue.body : "";
        const match = body.match(/<!--\s*telemetry-fp:\s*([a-f0-9]{64})\s*-->/);
        const fingerprint = match ? match[1] : null;
        const title = typeof issue.title === "string" ? issue.title : "";
        const normTitle = normalizeTriageTitle(title);
        if (!fingerprint && !normTitle) continue;
        const state = typeof issue.state === "string" && issue.state.toLowerCase() === "closed" ? "closed" : "open";
        const closedAt = typeof issue.closed_at === "string" && issue.closed_at ? issue.closed_at : null;
        const closedAtMs = closedAt ? Date.parse(closedAt) : 0;
        const item = {
          number,
          url: typeof issue.html_url === "string" ? issue.html_url : null,
          title,
          fingerprint,
          state,
          closedAt,
          closedAtMs: Number.isFinite(closedAtMs) ? closedAtMs : 0,
        };
        if (state === "closed") {
          if (fingerprint) {
            const prev = closedByFingerprint.get(fingerprint);
            if (!prev || item.closedAtMs > prev.closedAtMs || (item.closedAtMs === prev.closedAtMs && item.number > prev.number)) {
              closedByFingerprint.set(fingerprint, item);
            }
          }
          if (normTitle) {
            const prev = closedByTitle.get(normTitle);
            if (!prev || item.closedAtMs > prev.closedAtMs || (item.closedAtMs === prev.closedAtMs && item.number > prev.number)) {
              closedByTitle.set(normTitle, item);
            }
          }
        } else {
          if (fingerprint) {
            allOpenExisting.push(item);
            if (!openByFingerprint.has(fingerprint)) openByFingerprint.set(fingerprint, item);
          }
          if (normTitle && !openByTitle.has(normTitle)) openByTitle.set(normTitle, item);
        }
      }
      if (list.length < 100) break;
    }

    let labelReady = false;
    const ensureLabel = async () => {
      if (labelReady) return;
      const getRes = await fetchImpl(`https://api.github.com/repos/${ghRepo}/labels/${TRIAGE_ISSUE_LABEL}`, {
        headers: githubHeaders(ghToken),
        signal: AbortSignal.timeout(5_000),
      });
      if (getRes && getRes.status === 404) {
        await fetchImpl(`https://api.github.com/repos/${ghRepo}/labels`, {
          method: "POST",
          headers: githubHeaders(ghToken, true),
          body: JSON.stringify({
            name: TRIAGE_ISSUE_LABEL,
            color: "d93f0b",
            description: "Opened automatically by exile-mcp telemetry",
          }),
          signal: AbortSignal.timeout(5_000),
        });
      }
      labelReady = true;
    };

    let created = 0;
    const seenFingerprints = new Set();
    const seenOpenIssueNumbers = new Set();
    for (const candidate of candidates) {
      seenFingerprints.add(candidate.fingerprint);
      const body = renderTriageIssueBody(candidate, { windowHours, nowMs, dashboardUrl });
      const titleKey = normalizeTriageTitle(candidate.title.slice(0, 200));
      const openMatch =
        openByFingerprint.get(candidate.fingerprint) ||
        (titleKey ? openByTitle.get(titleKey) : undefined);
      if (openMatch && openMatch.number) {
        seenOpenIssueNumbers.add(openMatch.number);
        try {
          const res = await fetchImpl(`https://api.github.com/repos/${ghRepo}/issues/${openMatch.number}`, {
            method: "PATCH",
            headers: githubHeaders(ghToken, true),
            body: JSON.stringify({ body }),
            signal: AbortSignal.timeout(8_000),
          });
          if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? "unknown"}`);
          lastRun.updated++;
          openIssues.push({
            number: openMatch.number,
            url: openMatch.url,
            title: openMatch.title || candidate.title,
            fingerprint: candidate.fingerprint,
            count: candidate.count,
            lastSeenAt: candidate.lastSeenAt,
          });
        } catch (err) {
          lastRun.failed++;
          logger?.warn?.(`[exile-mcp-telemetry] triage update #${openMatch.number} failed: ${err instanceof Error ? err.message : String(err)}`);
          openIssues.push({
            number: openMatch.number,
            url: openMatch.url,
            title: openMatch.title || candidate.title,
            fingerprint: candidate.fingerprint,
            count: candidate.count,
            lastSeenAt: candidate.lastSeenAt,
          });
        }
        continue;
      }

      const closedFpMatch = closedByFingerprint.get(candidate.fingerprint);
      const closedTitleMatch = titleKey ? closedByTitle.get(titleKey) : undefined;
      let closedMatch = closedFpMatch || closedTitleMatch;
      if (closedFpMatch && closedTitleMatch && closedFpMatch.number !== closedTitleMatch.number) {
        closedMatch = closedTitleMatch.closedAtMs > closedFpMatch.closedAtMs ? closedTitleMatch : closedFpMatch;
      }
      if (closedMatch && closedMatch.number) {
        const lastSeenMs = candidate.lastSeenAt ? Date.parse(candidate.lastSeenAt) : 0;
        const closedAtMs = Number.isFinite(closedMatch.closedAtMs) ? closedMatch.closedAtMs : 0;
        const recurredAfterClose =
          Number.isFinite(lastSeenMs) &&
          lastSeenMs > 0 &&
          Number.isFinite(closedAtMs) &&
          closedAtMs > 0 &&
          lastSeenMs > closedAtMs;
        if (!recurredAfterClose) {
          lastRun.skippedClosed++;
          continue;
        }
        try {
          const res = await fetchImpl(`https://api.github.com/repos/${ghRepo}/issues/${closedMatch.number}`, {
            method: "PATCH",
            headers: githubHeaders(ghToken, true),
            body: JSON.stringify({ state: "open", body }),
            signal: AbortSignal.timeout(8_000),
          });
          if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? "unknown"}`);
          lastRun.reopened++;
          seenOpenIssueNumbers.add(closedMatch.number);
          openIssues.push({
            number: closedMatch.number,
            url: closedMatch.url,
            title: closedMatch.title || candidate.title,
            fingerprint: candidate.fingerprint,
            count: candidate.count,
            lastSeenAt: candidate.lastSeenAt,
          });
        } catch (err) {
          lastRun.failed++;
          logger?.warn?.(`[exile-mcp-telemetry] triage reopen #${closedMatch.number} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
        continue;
      }

      if (created >= maxNewPerRun) {
        lastRun.capped++;
        continue;
      }
      try {
        await ensureLabel();
        const res = await fetchImpl(`https://api.github.com/repos/${ghRepo}/issues`, {
          method: "POST",
          headers: githubHeaders(ghToken, true),
          body: JSON.stringify({
            title: candidate.title.slice(0, 200),
            body,
            labels: [TRIAGE_ISSUE_LABEL],
          }),
          signal: AbortSignal.timeout(8_000),
        });
        if (!res || !res.ok) throw new Error(`HTTP ${res?.status ?? "unknown"}`);
        const createdIssue = await res.json();
        created++;
        lastRun.created++;
        openIssues.push({
          number: Number(createdIssue?.number) || null,
          url: typeof createdIssue?.html_url === "string" ? createdIssue.html_url : null,
          title: typeof createdIssue?.title === "string" ? createdIssue.title : candidate.title,
          fingerprint: candidate.fingerprint,
          count: candidate.count,
          lastSeenAt: candidate.lastSeenAt,
        });
      } catch (err) {
        lastRun.failed++;
        logger?.warn?.(`[exile-mcp-telemetry] triage create failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    // Preserve still-open auto issues whose signals did not cross threshold this run.
    const prevByFp = new Map(prevIssues.filter((it) => it && typeof it.fingerprint === "string").map((it) => [it.fingerprint, it]));
    for (const item of allOpenExisting) {
      if (seenOpenIssueNumbers.has(item.number)) continue;
      if (item.fingerprint && seenFingerprints.has(item.fingerprint)) continue;
      const prev = prevByFp.get(item.fingerprint);
      openIssues.push({
        number: item.number,
        url: item.url,
        title: item.title,
        fingerprint: item.fingerprint,
        count: Number.isFinite(prev?.count) ? prev.count : 0,
        lastSeenAt: typeof prev?.lastSeenAt === "string" ? prev.lastSeenAt : null,
      });
    }
  } catch (err) {
    lastRun.error = err instanceof Error ? err.message : String(err);
    lastRun.failed++;
  }

  const finalIssues = lastRun.error ? (openIssues.length ? openIssues : prevIssues) : openIssues;
  writeState(finalIssues);
  const line = `[exile-mcp-telemetry] triage: candidates=${lastRun.candidates} created=${lastRun.created} updated=${lastRun.updated} reopened=${lastRun.reopened} skippedClosed=${lastRun.skippedClosed} capped=${lastRun.capped} failed=${lastRun.failed}${lastRun.error ? ` error=${lastRun.error}` : ""}`;
  if (lastRun.error) logger?.warn?.(line);
  else logger?.log?.(line);
  return { ok: !lastRun.error, ...lastRun, openIssues: finalIssues };
}

function createRateLimiter(maxPerWindow, windowMs = 60_000) {
  const buckets = new Map();

  return function allow(key) {
    const now = Date.now();
    // Periodically prune stale buckets so memory stays bounded under scans.
    if (buckets.size > 10_000) {
      for (const [k, entry] of buckets) {
        if (now - entry.windowStart > windowMs) buckets.delete(k);
      }
    }
    const existing = buckets.get(key);
    if (!existing || now - existing.windowStart >= windowMs) {
      buckets.set(key, { count: 1, windowStart: now });
      return true;
    }
    if (existing.count >= maxPerWindow) return false;
    existing.count += 1;
    return true;
  };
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

function readBoundedBody(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        req.resume();
        const err = new Error(`Payload exceeds ${maxBytes} bytes`);
        err.statusCode = 413;
        fail(err);
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("aborted", () => {
      const err = new Error("Request aborted");
      err.statusCode = 400;
      fail(err);
    });
    req.on("error", (err) => fail(err));
  });
}

function sanitizeUpdateVersion(raw) {
  if (typeof raw !== "string") return "unknown";
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 40) return "unknown";
  return VERSION_RE.test(trimmed) ? trimmed : "unknown";
}

function sanitizeUpdateOs(raw) {
  if (typeof raw !== "string") return "other";
  const trimmed = raw.trim().toLowerCase();
  return ALLOWED_OS.has(trimmed) ? trimmed : "other";
}

function getClientIp(req, trustProxy) {
  const forwarded = trustProxy && typeof req.headers["x-forwarded-for"] === "string"
    ? req.headers["x-forwarded-for"].split(",")[0].trim()
    : "";
  return forwarded || req.socket.remoteAddress || "unknown";
}

/**
 * Privacy-preserving in-memory daily update-check counter.
 * Holds a 32-byte random salt strictly in RAM (rotated & wiped at UTC midnight)
 * and persists only aggregate counters to `update-checks-YYYY-MM-DD.json`.
 */
export function createUpdateCheckTracker({
  dataDir,
  maxUnique = 200_000,
  nowFn = () => Date.now(),
  flushDelayMs = 30_000,
} = {}) {
  const resolvedDir = dataDir || path.resolve("./telemetry-data");
  const uniqueCap = Number.isFinite(Number(maxUnique)) && Number(maxUnique) >= 0 ? Math.floor(Number(maxUnique)) : 200_000;
  const delayMs = Number.isFinite(Number(flushDelayMs)) && Number(flushDelayMs) >= 0 ? Number(flushDelayMs) : 30_000;

  let activeDate = null;
  let salt = randomBytes(32);
  const seen = new Set();
  let totalChecks = 0;
  let priorUnique = 0;
  let approxUniqueIps = 0;
  let byVersion = {};
  let byOs = {};
  let lastUpdatedAt = null;
  let dirty = false;
  let flushTimer = null;
  let closed = false;

  const getDayStr = () => new Date(nowFn()).toISOString().slice(0, 10);

  function addCount(map, key, delta) {
    map[key] = (map[key] || 0) + delta;
  }

  function loadExistingDay(dateStr) {
    const filePath = path.join(resolvedDir, `update-checks-${dateStr}.json`);
    if (!fs.existsSync(filePath)) return;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      const t = Number(parsed.totalChecks);
      const u = Number(parsed.approxUniqueIps);
      if (Number.isFinite(t) && t >= 0) totalChecks = Math.floor(t);
      if (Number.isFinite(u) && u >= 0) {
        priorUnique = Math.floor(u);
        approxUniqueIps = priorUnique;
      }
      if (parsed.byVersion && typeof parsed.byVersion === "object" && !Array.isArray(parsed.byVersion)) {
        for (const [rawVer, rawCount] of Object.entries(parsed.byVersion)) {
          const count = Number(rawCount);
          if (!Number.isFinite(count) || count <= 0) continue;
          const cleanVer = rawVer === "unknown" ? "unknown" : (rawVer === "other" ? "other" : sanitizeUpdateVersion(rawVer));
          const bucket = (Object.prototype.hasOwnProperty.call(byVersion, cleanVer) || Object.keys(byVersion).length < MAX_VERSION_KEYS)
            ? cleanVer
            : "other";
          addCount(byVersion, bucket, Math.floor(count));
        }
      }
      if (parsed.byOs && typeof parsed.byOs === "object" && !Array.isArray(parsed.byOs)) {
        for (const [rawOs, rawCount] of Object.entries(parsed.byOs)) {
          const count = Number(rawCount);
          if (!Number.isFinite(count) || count <= 0) continue;
          const cleanOs = sanitizeUpdateOs(rawOs);
          addCount(byOs, cleanOs, Math.floor(count));
        }
      }
      if (typeof parsed.updatedAt === "string" && parsed.updatedAt) {
        lastUpdatedAt = parsed.updatedAt;
      }
    } catch {
      // Ignore corrupt aggregate file
    }
  }

  function snapshot() {
    return {
      date: activeDate || getDayStr(),
      totalChecks,
      approxUniqueIps,
      byVersion: { ...byVersion },
      byOs: { ...byOs },
      updatedAt: lastUpdatedAt || new Date(nowFn()).toISOString(),
    };
  }

  function flush() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!activeDate || !dirty) return snapshot();
    const payload = {
      date: activeDate,
      totalChecks,
      approxUniqueIps,
      byVersion: { ...byVersion },
      byOs: { ...byOs },
      updatedAt: lastUpdatedAt || new Date(nowFn()).toISOString(),
    };
    fs.mkdirSync(resolvedDir, { recursive: true });
    const target = path.join(resolvedDir, `update-checks-${activeDate}.json`);
    const tmp = `${target}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    fs.writeFileSync(tmp, `${JSON.stringify(payload, null, 2)}\n`, { encoding: "utf8", mode: 0o640 });
    fs.renameSync(tmp, target);
    dirty = false;
    return payload;
  }

  function ensureCurrentDay() {
    const currentDay = getDayStr();
    if (activeDate === currentDay) return;
    if (activeDate !== null && dirty) {
      flush();
    }
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    seen.clear();
    salt.fill(0);
    salt = randomBytes(32);
    totalChecks = 0;
    priorUnique = 0;
    approxUniqueIps = 0;
    byVersion = {};
    byOs = {};
    lastUpdatedAt = null;
    dirty = false;
    activeDate = currentDay;
    loadExistingDay(currentDay);
  }

  // Initialize active UTC day and reload existing daily aggregates on startup
  ensureCurrentDay();

  function record({ ip, version, os } = {}) {
    if (closed) return snapshot();
    ensureCurrentDay();
    const cleanVer = sanitizeUpdateVersion(version);
    const cleanOs = sanitizeUpdateOs(os);
    totalChecks += 1;

    const ipInput = typeof ip === "string" && ip.length > 0 ? ip : "unknown";
    const hash = createHash("sha256").update(salt).update(":").update(ipInput).digest("hex");
    if (!seen.has(hash) && seen.size < uniqueCap) {
      seen.add(hash);
      // Conservative lower bound across mid-day restarts: only advance approxUniqueIps,
      // byVersion, and byOs once post-restart unique observations exceed priorUnique.
      const nextUnique = Math.max(priorUnique, seen.size);
      if (nextUnique > approxUniqueIps) {
        approxUniqueIps = nextUnique;
        const verBucket = (Object.prototype.hasOwnProperty.call(byVersion, cleanVer) || Object.keys(byVersion).length < MAX_VERSION_KEYS)
          ? cleanVer
          : "other";
        addCount(byVersion, verBucket, 1);
        addCount(byOs, cleanOs, 1);
      }
    }

    lastUpdatedAt = new Date(nowFn()).toISOString();
    dirty = true;
    if (delayMs === 0) {
      flush();
    } else if (!flushTimer) {
      flushTimer = setTimeout(() => {
        flushTimer = null;
        flush();
      }, delayMs);
      flushTimer.unref?.();
    }
    return snapshot();
  }

  function getToday() {
    ensureCurrentDay();
    return snapshot();
  }

  function close() {
    closed = true;
    flush();
    seen.clear();
    salt.fill(0);
  }

  return { record, flush, getToday, close };
}

export function createTelemetryIngestServer(opts = {}) {
  const dataDir = opts.dataDir || process.env.EXILE_MCP_TELEMETRY_DIR || path.resolve("./telemetry-data");
  const maxPerMinute = Number(opts.maxPerMinute ?? process.env.EXILE_MCP_TELEMETRY_RPM ?? 60);
  const effectiveRpm = Number.isFinite(maxPerMinute) && maxPerMinute > 0 ? maxPerMinute : 60;
  const trustProxy = Boolean(opts.trustProxy ?? process.env.EXILE_MCP_TRUST_PROXY === "1");
  const allowIp = createRateLimiter(effectiveRpm, 60_000);
  const allowLatestIp = createRateLimiter(Math.max(120, effectiveRpm * 2), 60_000);
  const maxFeedbackPerHour = Number(opts.maxFeedbackPerHour ?? process.env.EXILE_MCP_GH_MAX_PER_HOUR ?? 5);
  const allowFeedbackIssue = createRateLimiter(
    Number.isFinite(maxFeedbackPerHour) && maxFeedbackPerHour > 0 ? maxFeedbackPerHour : 5,
    3_600_000,
  );
  const ghRepo = (typeof opts.ghRepo === "string" ? opts.ghRepo : process.env.EXILE_MCP_GH_REPO || "grayslawson/exile-mcp").trim();
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const ghToken = (typeof opts.ghToken === "string" ? opts.ghToken : readGhToken()).trim();
  const npmLatestUrl = (typeof opts.npmLatestUrl === "string" && opts.npmLatestUrl.trim())
    || process.env.EXILE_MCP_NPM_LATEST_URL
    || "https://registry.npmjs.org/exile-mcp/latest";
  const rawLatestCacheMs = opts.latestCacheMs ?? Number(process.env.EXILE_MCP_LATEST_CACHE_MS || "900000");
  const latestCacheMs = Number.isFinite(rawLatestCacheMs) && rawLatestCacheMs >= 0 ? rawLatestCacheMs : 900_000;
  const rawCommunityCacheMs = opts.communityCacheMs ?? Number(process.env.EXILE_MCP_COMMUNITY_CACHE_MS || "3600000");
  const communityCacheMs = Number.isFinite(rawCommunityCacheMs) && rawCommunityCacheMs >= 0 ? rawCommunityCacheMs : 3_600_000;
  const communityWindowDays = Number.isFinite(Number(opts.communityWindowDays)) ? Math.max(0, Math.floor(Number(opts.communityWindowDays))) : 30;
  const communityMinK = Number.isFinite(Number(opts.communityMinK)) ? Math.max(5, Math.floor(Number(opts.communityMinK))) : 5;
  const buildCommunityFn = typeof opts.buildCommunityAggregates === "function" ? opts.buildCommunityAggregates : null;
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const rawTriageInterval = opts.triageIntervalMs ?? Number(process.env.EXILE_MCP_TRIAGE_INTERVAL_MS ?? 30 * 60 * 1000);
  const triageIntervalMs = Number.isFinite(rawTriageInterval) && rawTriageInterval >= 0 ? rawTriageInterval : 30 * 60 * 1000;
  const rawTriageDelay = opts.triageStartupDelayMs ?? Number(process.env.EXILE_MCP_TRIAGE_START_DELAY_MS ?? 10_000);
  const triageStartupDelayMs = Number.isFinite(rawTriageDelay) && rawTriageDelay >= 0 ? rawTriageDelay : 10_000;

  fs.mkdirSync(dataDir, { recursive: true });

  const envSqliteRaw = process.env.EXILE_MCP_TELEMETRY_SQLITE?.trim().toLowerCase();
  const enableSqliteIndex =
    opts.sqliteIndex !== undefined
      ? Boolean(opts.sqliteIndex)
      : envSqliteRaw !== "0" && envSqliteRaw !== "false" && envSqliteRaw !== "no";
  const eventIndex = enableSqliteIndex ? createTelemetryEventIndex(dataDir) : null;

  let triageStartupTimer = null;
  let triageIntervalTimer = null;
  let triageInFlight = false;
  const runTriage = () => {
    if (triageInFlight) return;
    const resolvedGhToken = (typeof opts.ghToken === "string" ? opts.ghToken : readGhToken()).trim();
    if (!resolvedGhToken) return;
    triageInFlight = true;
    void syncTriageIssues({ dataDir, ghToken: resolvedGhToken, ghRepo, fetchImpl, nowFn })
      .catch((err) => {
        console.warn(`[exile-mcp-telemetry] triage run failed: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        triageInFlight = false;
      });
  };
  if (triageIntervalMs > 0) {
    triageStartupTimer = setTimeout(() => {
      runTriage();
      triageIntervalTimer = setInterval(runTriage, triageIntervalMs);
      triageIntervalTimer.unref?.();
    }, triageStartupDelayMs);
    triageStartupTimer.unref?.();
  }

  const updateCheckTracker = opts.updateCheckTracker || createUpdateCheckTracker({
    dataDir,
    maxUnique: opts.maxUpdateCheckUnique ?? 200_000,
    nowFn,
    flushDelayMs: opts.updateCheckFlushDelayMs ?? 30_000,
  });

  let feedbackSaltDay = new Date(nowFn()).toISOString().slice(0, 10);
  let feedbackSalt = randomBytes(32);
  const hashFeedbackIp = (ip) => {
    const today = new Date(nowFn()).toISOString().slice(0, 10);
    if (today !== feedbackSaltDay) {
      feedbackSalt.fill(0);
      feedbackSalt = randomBytes(32);
      feedbackSaltDay = today;
    }
    return createHash("sha256").update(feedbackSalt).update(":").update(ip).digest("hex");
  };

  let latestCache = null;
  let inFlightLatest = null;
  let communityCache = null;
  let inFlightCommunity = null;
  let cachedBuilder = buildCommunityFn;

  async function resolveCommunityBuilder() {
    if (cachedBuilder) return cachedBuilder;
    try {
      const mod = await import("../../scripts/build-community-aggregates.mjs");
      if (typeof mod?.buildCommunityAggregates === "function") {
        cachedBuilder = mod.buildCommunityAggregates;
        return cachedBuilder;
      }
    } catch {
      // Fallback handled by prebuilt community.json in dataDir
    }
    return null;
  }

  async function getCommunityPayload() {
    const now = nowFn();
    if (communityCache && communityCacheMs > 0 && (now - communityCache.fetchedAtMs) < communityCacheMs) {
      return communityCache.json;
    }
    if (inFlightCommunity) {
      return await inFlightCommunity;
    }
    inFlightCommunity = (async () => {
      try {
        const builder = await resolveCommunityBuilder();
        if (builder) {
          const windowHours = communityWindowDays > 0 ? communityWindowDays * 24 : 3650 * 24;
          const sinceMs = communityWindowDays > 0 ? now - windowHours * 3_600_000 : 0;
          const indexedEvents = eventIndex && eventIndex.count() > 0 ? eventIndex.queryEvents({ sinceMs }) : null;
          const events = Array.isArray(indexedEvents)
            ? indexedEvents
            : listRecentEventsForTriage(dataDir, now, windowHours);
          const agg = builder(events, { days: communityWindowDays, minK: communityMinK, nowMs: now });
          const json = JSON.stringify(agg);
          communityCache = { json, fetchedAtMs: nowFn() };
          return json;
        }
        const prebuiltPath = path.join(dataDir, "community.json");
        if (fs.existsSync(prebuiltPath)) {
          const raw = JSON.parse(await fs.promises.readFile(prebuiltPath, "utf8"));
          if (raw && typeof raw === "object" && raw.schemaVersion === 1 && Number(raw.minK) >= 5) {
            const json = JSON.stringify(raw);
            communityCache = { json, fetchedAtMs: nowFn() };
            return json;
          }
        }
        return communityCache ? communityCache.json : null;
      } catch {
        return communityCache ? communityCache.json : null;
      } finally {
        inFlightCommunity = null;
      }
    })();
    return await inFlightCommunity;
  }

  async function getLatestVersionPayload() {
    const now = nowFn();
    if (latestCache && latestCacheMs > 0 && (now - latestCache.fetchedAtMs) < latestCacheMs) {
      return latestCache.data;
    }
    if (inFlightLatest) {
      return await inFlightLatest;
    }
    inFlightLatest = (async () => {
      try {
        if (typeof fetchImpl !== "function") {
          return latestCache ? latestCache.data : null;
        }
        const res = await fetchImpl(npmLatestUrl, {
          headers: { accept: "application/json", "user-agent": "exile-mcp-telemetry" },
          signal: AbortSignal.timeout(5_000),
        });
        if (!res || !res.ok) {
          return latestCache ? latestCache.data : null;
        }
        const body = await res.json();
        const ver = typeof body?.version === "string" ? body.version.trim().replace(/^v/i, "") : "";
        if (!ver) {
          return latestCache ? latestCache.data : null;
        }
        const checkedAt = new Date(nowFn()).toISOString();
        const data = {
          name: "exile-mcp",
          version: ver,
          checkedAt,
          source: "npm",
        };
        latestCache = { data, fetchedAtMs: nowFn() };
        return data;
      } catch {
        return latestCache ? latestCache.data : null;
      } finally {
        inFlightLatest = null;
      }
    })();
    return await inFlightLatest;
  }

  const server = http.createServer(async (req, res) => {
    try {
      let url;
      try {
        url = new URL(req.url || "/", "http://127.0.0.1");
      } catch {
        return sendJson(res, 400, { ok: false, error: "Malformed URL" });
      }
      const pathname = url.pathname;

      if (req.method === "GET" && pathname === "/health") {
        return sendJson(res, 200, {
          ok: true,
          service: "exile-mcp-telemetry",
          schemaVersion: 1,
        });
      }

      if (pathname === "/v1/latest.json" && (req.method === "GET" || req.method === "HEAD")) {
        if (req.method === "HEAD") {
          res.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=300",
          });
          res.end();
          return;
        }

        const clientIp = getClientIp(req, trustProxy);
        if (!allowLatestIp(clientIp)) {
          return sendJson(res, 429, { ok: false, error: "Rate limit exceeded" });
        }

        const latestPayload = await getLatestVersionPayload();
        if (!latestPayload) {
          return sendJson(res, 503, { error: "Upstream registry unavailable" });
        }

        const noCount = url.searchParams.get("nocount") === "1" || url.searchParams.get("nocount") === "true";
        if (!noCount) {
          updateCheckTracker.record({
            ip: clientIp,
            version: url.searchParams.get("v"),
            os: url.searchParams.get("os"),
          });
        }

        const body = JSON.stringify(latestPayload);
        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "content-length": Buffer.byteLength(body),
          "cache-control": "public, max-age=300",
        });
        res.end(body);
        return;
      }

      if (pathname === "/v1/community.json" && (req.method === "GET" || req.method === "HEAD")) {
        const clientIp = getClientIp(req, trustProxy);
        if (!allowLatestIp(clientIp)) {
          return sendJson(res, 429, { ok: false, error: "Rate limit exceeded" });
        }

        if (req.method === "HEAD") {
          res.writeHead(200, {
            "content-type": "application/json; charset=utf-8",
            "cache-control": "public, max-age=3600",
          });
          res.end();
          return;
        }

        const communityJson = await getCommunityPayload();
        if (!communityJson) {
          return sendJson(res, 503, { ok: false, error: "Community aggregates unavailable" });
        }

        res.writeHead(200, {
          "content-type": "application/json; charset=utf-8",
          "content-length": Buffer.byteLength(communityJson),
          "cache-control": "public, max-age=3600",
        });
        res.end(communityJson);
        return;
      }

      if (req.method === "POST" && pathname === "/v1/events") {
        const rateKey = getClientIp(req, trustProxy);
        if (!allowIp(rateKey)) {
          return sendJson(res, 429, { ok: false, error: "Rate limit exceeded" });
        }

        let rawText;
        try {
          rawText = await readBoundedBody(req, MAX_BODY_BYTES);
        } catch (err) {
          const code = err && typeof err === "object" && "statusCode" in err ? Number(err.statusCode) : 400;
          return sendJson(res, code || 400, { ok: false, error: err instanceof Error ? err.message : "Bad request" });
        }

        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          return sendJson(res, 400, { ok: false, error: "Invalid JSON" });
        }

        const validated = validateEnvelope(parsed);
        if (!validated.ok) {
          return sendJson(res, 400, { ok: false, error: validated.error });
        }

        const outFile = path.join(dataDir, `events-${validated.receivedDate}.jsonl`);
        await fs.promises.appendFile(outFile, `${JSON.stringify(validated.record)}\n`, {
          encoding: "utf8",
          mode: 0o640,
        });
        // Best-effort mirror into WAL-mode SQLite index for fast community aggregate queries.
        eventIndex?.insert(validated.record);

        // Optional PII-scrubbed user_feedback -> GitHub Issue forwarding (default disabled, fail-open).
        if (validated.record.kind === "user_feedback" && ghToken) {
          const hashedIp = hashFeedbackIp(rateKey);
          if (allowFeedbackIssue(hashedIp)) {
            void forwardFeedbackToGitHub(validated.record, {
              ghToken,
              ghRepo,
              fetchImpl,
            }).catch(() => {});
          }
        }

        return sendJson(res, 202, { ok: true, accepted: true });
      }

      return sendJson(res, 404, { ok: false, error: "Not found" });
    } catch {
      return sendJson(res, 500, { ok: false, error: "Internal server error" });
    }
  });

  server.on("close", () => {
    eventIndex?.close();
    updateCheckTracker.close();
    feedbackSalt.fill(0);
    if (triageStartupTimer) clearTimeout(triageStartupTimer);
    if (triageIntervalTimer) clearInterval(triageIntervalTimer);
  });

  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  return server;
}

/**
 * Read-only file server for the homelab dashboard (exile-telemetry), bound strictly
 * to the wg-home WireGuard site link port (8096, never exposed publicly).
 * Serves both append-only events-YYYY-MM-DD.jsonl and aggregate update-checks-YYYY-MM-DD.json.
 */
export function createTelemetryReadServer(opts = {}) {
  const dataDir = opts.dataDir || process.env.EXILE_MCP_TELEMETRY_DIR || path.resolve("./telemetry-data");
  const FILE_RE = /^(?:events-\d{4}-\d{2}-\d{2}\.jsonl|update-checks-\d{4}-\d{2}-\d{2}\.json|triage-state\.json)$/;

  const server = http.createServer(async (req, res) => {
    try {
      if (req.method !== "GET" && req.method !== "HEAD") {
        return sendJson(res, 405, { ok: false, error: "Method not allowed" });
      }
      let url;
      try {
        url = new URL(req.url || "/", "http://127.0.0.1");
      } catch {
        return sendJson(res, 400, { ok: false, error: "Invalid URL" });
      }
      const pathname = url.pathname;

      if (pathname === "/health") {
        return sendJson(res, 200, { ok: true, service: "exile-mcp-telemetry-read", schemaVersion: 1 });
      }

      if (pathname === "/v1/files") {
        let names = [];
        try {
          names = (await fs.promises.readdir(dataDir)).filter((n) => FILE_RE.test(n)).sort();
        } catch (err) {
          if (err && err.code !== "ENOENT") throw err;
        }
        const files = [];
        for (const name of names) {
          try {
            const st = await fs.promises.stat(path.join(dataDir, name));
            if (st.isFile()) {
              files.push({ name, size: st.size, mtimeMs: Math.trunc(st.mtimeMs) });
            }
          } catch {
            // Skip files rotated/removed mid-scan
          }
        }
        return sendJson(res, 200, { ok: true, files });
      }

      const match = pathname.match(/^\/v1\/files\/((?:events-\d{4}-\d{2}-\d{2}\.jsonl|update-checks-\d{4}-\d{2}-\d{2}\.json|triage-state\.json))$/);
      if (match) {
        const name = match[1];
        const filePath = path.join(dataDir, name);
        let st;
        try {
          st = await fs.promises.stat(filePath);
          if (!st.isFile()) return sendJson(res, 404, { ok: false, error: "Not found" });
        } catch {
          return sendJson(res, 404, { ok: false, error: "Not found" });
        }

        const isJson = name.endsWith(".json");
        const rawOffset = url.searchParams.get("offset");
        let start = 0;
        if (!isJson && rawOffset !== null && /^\d+$/.test(rawOffset)) {
          const parsedOffset = Number(rawOffset);
          if (Number.isSafeInteger(parsedOffset) && parsedOffset >= 0 && parsedOffset <= st.size) {
            start = parsedOffset;
          }
        }

        if (!isJson && start === st.size) {
          res.writeHead(204, {
            "x-file-size": String(st.size),
            "x-file-offset": String(start),
            "cache-control": "no-store",
          });
          res.end();
          return;
        }

        const length = st.size - start;
        res.writeHead(200, {
          "content-type": isJson ? "application/json; charset=utf-8" : "application/x-ndjson; charset=utf-8",
          "content-length": String(length),
          "x-file-size": String(st.size),
          "x-file-offset": String(start),
          "cache-control": "no-store",
        });
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        const stream = fs.createReadStream(filePath, { start, end: st.size - 1 });
        stream.on("error", () => {
          if (!res.headersSent) sendJson(res, 500, { ok: false, error: "Failed to read telemetry file" });
          else res.destroy();
        });
        stream.pipe(res);
        return;
      }

      return sendJson(res, 404, { ok: false, error: "Not found" });
    } catch {
      return sendJson(res, 500, { ok: false, error: "Internal server error" });
    }
  });

  server.requestTimeout = 15_000;
  server.headersTimeout = 5_000;
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const host = process.env.EXILE_MCP_TELEMETRY_HOST || "127.0.0.1";
  const port = Number(process.env.EXILE_MCP_TELEMETRY_PORT || "8095");
  const server = createTelemetryIngestServer();
  let readServer = null;
  const shutdown = () => {
    const finish = () => process.exit(0);
    server.close(() => {
      if (readServer) readServer.close(finish);
      else finish();
    });
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
  server.listen(port, host, () => {
    console.log(`[exile-mcp-telemetry] listening on http://${host}:${port} (IPs discarded in memory)`);
  });

  const readPortRaw = process.env.EXILE_MCP_TELEMETRY_READ_PORT;
  if (readPortRaw) {
    const readHost = process.env.EXILE_MCP_TELEMETRY_READ_HOST || "0.0.0.0";
    const readPort = Number(readPortRaw);
    readServer = createTelemetryReadServer();
    readServer.listen(readPort, readHost, () => {
      console.log(`[exile-mcp-telemetry] read endpoint listening on http://${readHost}:${readPort}`);
    });
  }
}
