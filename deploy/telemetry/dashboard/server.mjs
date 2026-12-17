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
 *  - `ev.installId` equals SHA-256(`${rawId}:${YYYY-MM}`) for the event's UTC month, or the raw id itself
 *    (user_feedback events carry the unhashed installId).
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

function eventKey(ev) {
  const ts = eventTimestamp(ev) || "";
  const id = ev?.installId || "";
  const kind = ev?.kind || "";
  const p = ev?.payload || {};
  const tool = p.tool || p.title || p.baseType || "";
  const lat = p.latencyMs ?? p.soldPriceEx ?? "";
  return `${ts}|${id}|${kind}|${tool}|${lat}`;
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

  const byDay = new Map();
  const byHour = new Map();
  const byTool = new Map();
  const byVersion = new Map();
  const byClient = new Map();
  const byInstall = new Map();
  const errorsMap = new Map();

  const feedback = [];
  const saleReports = [];
  const calibrationDrift = [];
  const slowCalls = [];
  const allLatencies = [];

  let toolOutcomes = 0;
  let errorCount = 0;
  let priceCheckCount = 0;
  let heuristicFallbackCount = 0;
  let liveCompsCount = 0;
  let rateLimitCount = 0;
  let unverifiedRulesCount = 0;
  let unmatchedMechanicsCount = 0;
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

    // Daily buckets
    if (dayKey !== "unknown") {
      const d = byDay.get(dayKey) || { date: dayKey, total: 0, tool_outcome: 0, sale_report: 0, user_feedback: 0, errors: 0 };
      d.total++;
      if (kind === "tool_outcome") d.tool_outcome++;
      else if (kind === "sale_report") d.sale_report++;
      else if (kind === "user_feedback") d.user_feedback++;
      if (kind === "tool_outcome" && payload.ok === false) d.errors++;
      byDay.set(dayKey, d);
    }

    // Hourly buckets (for 24h view)
    if (hourKey !== "unknown") {
      const h = byHour.get(hourKey) || { hour: hourKey, total: 0, errors: 0 };
      h.total++;
      if (kind === "tool_outcome" && payload.ok === false) h.errors++;
      byHour.set(hourKey, h);
    }

    // Version adoption
    const vRec = byVersion.get(version) || { version, events: 0, installs: new Set(), lastSeen: ts };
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
        if (typeof env.clientName === "string" && env.clientName) inst.clientName = env.clientName;
        if (typeof env.platform === "string" && env.platform) inst.platform = env.platform;
        if (typeof env.hasPobEngine === "boolean") inst.hasPobEngine = env.hasPobEngine;
        if (typeof env.hasPoesessid === "boolean") inst.hasPoesessid = env.hasPoesessid;
      }
      byInstall.set(installId, inst);
    }

    if (kind === "tool_outcome") {
      toolOutcomes++;
      const tool = typeof payload.tool === "string" ? payload.tool : "unknown";
      const ok = payload.ok !== false;
      const latencyMs = typeof payload.latencyMs === "number" && Number.isFinite(payload.latencyMs) ? payload.latencyMs : null;
      const summary = payload.summary && typeof payload.summary === "object" ? payload.summary : {};
      const env = payload.env && typeof payload.env === "object" ? payload.env : {};

      if (typeof env.clientName === "string" && env.clientName) {
        const cKey = env.clientVersion ? `${env.clientName} ${env.clientVersion}` : env.clientName;
        byClient.set(cKey, (byClient.get(cKey) || 0) + 1);
      }

      const tRec = byTool.get(tool) || { tool, count: 0, errors: 0, latencies: [], slowCount: 0, lastAt: ts };
      tRec.count++;
      if (!ok) tRec.errors++;
      if (latencyMs !== null) {
        tRec.latencies.push(latencyMs);
        allLatencies.push(latencyMs);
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

      if (!ok || typeof summary.error === "string") {
        errorCount++;
        const errMsg = typeof summary.error === "string" && summary.error ? summary.error : "tool_error";
        const sig = `${tool}::${errMsg}`;
        const prev = errorsMap.get(sig) || { tool, error: errMsg, count: 0, latestAt: ts, version };
        prev.count++;
        if (ts && (!prev.latestAt || ts > prev.latestAt)) {
          prev.latestAt = ts;
          prev.version = version;
        }
        errorsMap.set(sig, prev);
      }

      if (tool === "poe2_price_item") {
        priceCheckCount++;
        if (summary.pricingMethod === "heuristic_fallback") {
          heuristicFallbackCount++;
          const reason = typeof summary.fallbackReason === "string" && summary.fallbackReason ? summary.fallbackReason : "unspecified";
          fallbackReasons.set(reason, (fallbackReasons.get(reason) || 0) + 1);
        } else if (summary.pricingMethod === "live_comps") {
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
        }
      }

      if (summary.rateLimited === true) rateLimitCount++;
      if (summary.unverifiedRulesUsed === true) unverifiedRulesCount++;
      if ((tool === "poe2_explain_mechanic" || tool === "poe2_search_knowledge") && summary.matched === false) {
        unmatchedMechanicsCount++;
      }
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

  const errors = [...errorsMap.values()].sort((a, b) => b.count - a.count || (b.latestAt || "").localeCompare(a.latestAt || ""));
  const timelineDaily = [...byDay.values()].sort((a, b) => a.date.localeCompare(b.date));
  const timelineHourly = [...byHour.values()].sort((a, b) => a.hour.localeCompare(b.hour)).slice(-24);

  const recentEvents = filtered.slice(0, 120).map((ev) => ({
    key: eventKey(ev),
    kind: ev.kind || "unknown",
    receivedAt: eventTimestamp(ev),
    version: ev.exileMcpVersion || "unknown",
    patch: ev.patch || "unknown",
    installShort: shortInstallId(ev.installId),
    payload: ev.payload || {},
  }));

  return {
    generatedAt: new Date(nowMs).toISOString(),
    window: windowLabel,
    includeSelf,
    excludedEvents,
    kpis: {
      totalEvents: filtered.length,
      allTimeEvents: sortedAll.length,
      toolOutcomes,
      uniqueInstalls: installs.length,
      feedbackCount: feedback.length,
      saleReportCount: saleReports.length,
      errorCount,
      errorRatePct: toolOutcomes > 0 ? Math.round((errorCount / toolOutcomes) * 1000) / 10 : 0,
      p50LatencyMs: percentile(allLatencies, 50),
      p95LatencyMs: percentile(allLatencies, 95),
      priceCheckCount,
      liveCompsCount,
      heuristicFallbackCount,
      heuristicFallbackPct: priceCheckCount > 0 ? Math.round((heuristicFallbackCount / priceCheckCount) * 1000) / 10 : 0,
      rateLimitCount,
      unverifiedRulesCount,
      unmatchedMechanicsCount,
      calibrationDriftCount: calibrationDrift.length,
    },
    timelineDaily,
    timelineHourly,
    tools,
    versions,
    clients,
    installs,
    feedback,
    saleReports,
    calibrationDrift: calibrationDrift.slice(0, 50),
    fallbackReasons: [...fallbackReasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    errors,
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

/**
 * Creates the local real-time telemetry dashboard HTTP + SSE server.
 */
export function createTelemetryDashboardServer(opts = {}) {
  const sshHost = opts.sshHost ?? "pd-vps01";
  const remoteDir = opts.remoteDir ?? "/var/lib/exile-mcp-telemetry";
  const localDir = opts.localDir ?? null;
  const syncIntervalSec = opts.syncIntervalSec ?? 45;
  const disableAutoStart = Boolean(opts.disableAutoStart);
  const isExcludedEvent = makeExcludeMatcher({
    excludeInstallIds: opts.excludeInstallIds ?? [],
    excludeRawIds: opts.excludeRawIds ?? [],
  });
  const wantsSelf = (u) => /^(1|true|yes)$/i.test(u.searchParams.get("includeSelf") || "");

  const eventMap = new Map();
  const sseClients = new Set();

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

      // Remote SSH sync (single fast round-trip: metadata header + JSONL contents)
      const remoteCmd = [
        `SVC=$(systemctl is-active exile-mcp-telemetry 2>/dev/null || echo unknown)`,
        `FILES=$(ls -1 ${remoteDir}/events-*.jsonl 2>/dev/null | wc -l)`,
        `BYTES=$(stat -c %s ${remoteDir}/events-*.jsonl 2>/dev/null | awk '{s+=$1} END {print s+0}')`,
        `echo "__META__|$SVC|$FILES|$BYTES"`,
        `cat ${remoteDir}/events-*.jsonl 2>/dev/null || true`,
      ].join("; ");

      const raw = await runCommandCapture("ssh", [
        "-o", "BatchMode=yes",
        "-o", "ConnectTimeout=8",
        sshHost,
        remoteCmd,
      ], 20_000);

      const firstNl = raw.indexOf("\n");
      const metaLine = firstNl >= 0 ? raw.slice(0, firstNl).trim() : raw.trim();
      const body = firstNl >= 0 ? raw.slice(firstNl + 1) : "";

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

  const heartbeatTimer = setInterval(() => {
    broadcastSse("heartbeat", { ts: new Date().toISOString(), total: eventMap.size });
  }, 20_000);
  heartbeatTimer.unref?.();

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = url.pathname;

      if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        const html = fs.readFileSync(HTML_PATH, "utf8");
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": Buffer.byteLength(html),
          "cache-control": "no-store",
        });
        res.end(html);
        return;
      }

      if (req.method === "GET" && pathname === "/api/health") {
        return sendJson(res, 200, { ok: true, status, totalEvents: eventMap.size });
      }

      if (req.method === "GET" && pathname === "/api/snapshot") {
        const win = url.searchParams.get("window") || "30d";
        const snap = buildDashboardSnapshot([...eventMap.values()], { window: win, includeSelf: wantsSelf(url), isExcludedEvent });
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

      if (req.method === "POST" && pathname === "/api/refresh") {
        const prevFiles = status.fileCount;
        const result = await syncAll();
        // If a new daily JSONL file appeared on the VPS (UTC rollover), restart tail so it follows the new file too
        if (!localDir && status.fileCount > prevFiles) {
          startLiveTail();
        }
        const win = url.searchParams.get("window") || "30d";
        const snap = buildDashboardSnapshot([...eventMap.values()], { window: win, includeSelf: wantsSelf(url), isExcludedEvent });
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
