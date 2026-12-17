#!/usr/bin/env node
/**
 * Zero-dependency telemetry triage script for exile-mcp JSONL event logs.
 *
 * Usage:
 *   node scripts/triage-telemetry.mjs --dir /var/lib/exile-mcp-telemetry --days 1 [--json]
 *   cat events.jsonl | node scripts/triage-telemetry.mjs [--days 7] [--json]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function parseArgs(argv) {
  let dir = null;
  let days = 1;
  let asJson = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") {
      asJson = true;
    } else if (a === "--dir" && argv[i + 1]) {
      dir = argv[++i];
    } else if (a.startsWith("--dir=")) {
      dir = a.slice("--dir=".length);
    } else if (a === "--days" && argv[i + 1]) {
      days = Math.max(0, Number(argv[++i]) || 1);
    } else if (a.startsWith("--days=")) {
      days = Math.max(0, Number(a.slice("--days=".length)) || 1);
    }
  }
  return { dir, days, asJson };
}

function parseJsonlLines(raw) {
  const events = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object") events.push(parsed);
    } catch {
      // Skip malformed JSONL lines
    }
  }
  return events;
}

function readEventsFromDir(dir, cutoffMs) {
  if (!fs.existsSync(dir)) return [];
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".jsonl"))
    .sort();
  const events = [];
  for (const file of files) {
    const full = path.join(dir, file);
    try {
      const st = fs.statSync(full);
      if (cutoffMs > 0 && st.mtimeMs < cutoffMs - 24 * 60 * 60 * 1000) continue;
      const raw = fs.readFileSync(full, "utf8");
      events.push(...parseJsonlLines(raw));
    } catch {
      // Ignore unreadable files
    }
  }
  return events;
}

function normalizeErrorKey(err) {
  return String(err)
    .replace(/\b\d+(?:\.\d+)?\b/g, "<n>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

function getEventTimestamp(ev) {
  if (typeof ev.timestamp === "string" && ev.timestamp) return ev.timestamp;
  if (typeof ev.receivedAt === "string" && ev.receivedAt) return ev.receivedAt;
  return null;
}

/**
 * Aggregates raw exile-mcp telemetry envelopes into a ranked triage summary.
 */
export function triageTelemetryEvents(events, opts = {}) {
  const nowMs = opts.nowMs ?? Date.now();
  const days = opts.days ?? 1;
  const cutoffMs = days > 0 ? nowMs - days * 24 * 60 * 60 * 1000 : 0;

  const filtered = events.filter((ev) => {
    if (!ev || typeof ev !== "object") return false;
    if (cutoffMs <= 0) return true;
    const rawTs = getEventTimestamp(ev);
    const ts = rawTs ? Date.parse(rawTs) : NaN;
    return !Number.isFinite(ts) || ts >= cutoffMs;
  });

  const errorsMap = new Map();
  const heuristicFallbacks = { count: 0, totalPriceChecks: 0, reasons: new Map() };
  const rateLimits = { count: 0, byTool: new Map() };
  const zeroResultSearches = [];
  const unverifiedRules = [];
  const unmatchedMechanics = [];
  const calibrationMisses = [];
  const liveCalibrationDrift = [];
  const slowCalls = [];
  const userFeedback = [];
  const byTool = new Map();
  const byClient = new Map();

  let toolOutcomeCount = 0;
  let saleReportCount = 0;
  let feedbackCount = 0;

  for (const ev of filtered) {
    const kind = ev.kind;
    const payload = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
    const eventTs = getEventTimestamp(ev);

    if (kind === "tool_outcome") {
      toolOutcomeCount++;
      const tool = typeof payload.tool === "string" ? payload.tool : "unknown";
      const ok = payload.ok !== false;
      const latencyMs = typeof payload.latencyMs === "number" ? payload.latencyMs : 0;
      const summary = payload.summary && typeof payload.summary === "object" ? payload.summary : {};

      const toolStat = byTool.get(tool) ?? { count: 0, errors: 0, maxLatencyMs: 0 };
      toolStat.count++;
      if (!ok) toolStat.errors++;
      if (latencyMs > toolStat.maxLatencyMs) toolStat.maxLatencyMs = latencyMs;
      byTool.set(tool, toolStat);

      const envObj = payload.env && typeof payload.env === "object" ? payload.env : {};
      if (typeof envObj.clientName === "string" && envObj.clientName) {
        byClient.set(envObj.clientName, (byClient.get(envObj.clientName) ?? 0) + 1);
      }
      if (
        tool === "poe2_price_item" &&
        typeof summary.calibrationRatio === "number" &&
        (summary.calibrationRatio >= 2.0 || summary.calibrationRatio <= 0.5)
      ) {
        liveCalibrationDrift.push({
          itemClass: summary.itemClass ?? "unknown",
          baseType: summary.baseType ?? "unknown",
          liveMidDiv: summary.liveMidDiv ?? null,
          heuristicMidDiv: summary.heuristicMidDiv ?? null,
          calibrationRatio: summary.calibrationRatio,
          timestamp: eventTs,
        });
      }

      if (!ok || typeof summary.error === "string") {
        const rawErr = typeof summary.error === "string" ? summary.error : "tool_error";
        const key = `${tool}::${normalizeErrorKey(rawErr)}`;
        const prev = errorsMap.get(key) ?? { tool, error: rawErr, count: 0, latestAt: eventTs };
        prev.count++;
        if (eventTs && (!prev.latestAt || eventTs > prev.latestAt)) {
          prev.latestAt = eventTs;
        }
        errorsMap.set(key, prev);
      }

      if (tool === "poe2_price_item") {
        heuristicFallbacks.totalPriceChecks++;
        if (summary.pricingMethod === "heuristic_fallback") {
          heuristicFallbacks.count++;
          const reason = typeof summary.fallbackReason === "string" ? summary.fallbackReason : "unspecified";
          heuristicFallbacks.reasons.set(reason, (heuristicFallbacks.reasons.get(reason) ?? 0) + 1);
        }
      }

      if (summary.rateLimited === true || (typeof summary.error === "string" && /\b429\b|rate[- ]?limit/i.test(summary.error))) {
        rateLimits.count++;
        rateLimits.byTool.set(tool, (rateLimits.byTool.get(tool) ?? 0) + 1);
      }

      if (tool.startsWith("poe2_trade_") && summary.total === 0) {
        zeroResultSearches.push({
          tool,
          slot: summary.slot ?? null,
          usedFallback: Boolean(summary.usedFallback),
          timestamp: eventTs,
        });
      }

      if (tool.startsWith("poe2_craft_") && summary.unverifiedRulesUsed === true) {
        unverifiedRules.push({
          tool,
          base: summary.base ?? null,
          ilvl: summary.ilvl ?? null,
          verdict: summary.verdict ?? null,
          timestamp: eventTs,
        });
      }

      if ((tool === "poe2_explain_mechanic" || tool === "poe2_search_knowledge") && summary.matched === false) {
        const args = payload.args && typeof payload.args === "object" ? payload.args : {};
        unmatchedMechanics.push({
          tool,
          query: args.topic ?? args.query ?? null,
          timestamp: eventTs,
        });
      }

      if (latencyMs >= 500) {
        slowCalls.push({
          tool,
          latencyMs,
          ok,
          engineMode: summary.engineMode ?? null,
          timestamp: eventTs,
        });
      }
    } else if (kind === "sale_report") {
      saleReportCount++;
      const sold = typeof payload.soldPriceEx === "number" ? payload.soldPriceEx : null;
      const minEx = typeof payload.estimatedMinEx === "number" ? payload.estimatedMinEx : null;
      const maxEx = typeof payload.estimatedMaxEx === "number" ? payload.estimatedMaxEx : null;
      if (sold !== null && minEx !== null && maxEx !== null && (sold < minEx || sold > maxEx)) {
        const mid = (minEx + maxEx) / 2;
        const relError = mid > 0 ? Math.abs(sold - mid) / mid : 1;
        calibrationMisses.push({
          baseType: payload.baseType ?? "unknown",
          itemClass: payload.itemClass ?? "unknown",
          soldPriceEx: sold,
          estimatedMinEx: minEx,
          estimatedMaxEx: maxEx,
          relError: Math.round(relError * 100) / 100,
          timestamp: eventTs,
        });
      }
    } else if (kind === "user_feedback") {
      feedbackCount++;
      userFeedback.push({
        feedbackKind: payload.feedbackKind ?? "bug",
        title: payload.title ?? "(untitled)",
        description: payload.description ?? "",
        toolName: payload.toolName ?? null,
        reproSummary: payload.reproSummary ?? null,
        version: ev.exileMcpVersion ?? null,
        timestamp: eventTs,
      });
    }
  }

  const errors = [...errorsMap.values()].sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool));
  const fallbackReasons = [...heuristicFallbacks.reasons.entries()]
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);
  const rateLimitByTool = [...rateLimits.byTool.entries()]
    .map(([tool, count]) => ({ tool, count }))
    .sort((a, b) => b.count - a.count);
  slowCalls.sort((a, b) => b.latencyMs - a.latencyMs);
  calibrationMisses.sort((a, b) => b.relError - a.relError);

  return {
    windowDays: days,
    totalEvents: filtered.length,
    toolOutcomes: toolOutcomeCount,
    saleReports: saleReportCount,
    userFeedbackCount: feedbackCount,
    userFeedback: userFeedback.slice(0, 50),
    clients: [...byClient.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    liveCalibrationDriftCount: liveCalibrationDrift.length,
    liveCalibrationDrift: liveCalibrationDrift.slice(0, 25),
    errors,
    heuristicFallback: {
      count: heuristicFallbacks.count,
      totalPriceChecks: heuristicFallbacks.totalPriceChecks,
      ratePct:
        heuristicFallbacks.totalPriceChecks > 0
          ? Math.round((heuristicFallbacks.count / heuristicFallbacks.totalPriceChecks) * 1000) / 10
          : 0,
      reasons: fallbackReasons,
    },
    rateLimits: {
      count: rateLimits.count,
      byTool: rateLimitByTool,
    },
    zeroResultSearches: zeroResultSearches.slice(0, 25),
    zeroResultSearchCount: zeroResultSearches.length,
    unverifiedRules: unverifiedRules.slice(0, 25),
    unverifiedRulesCount: unverifiedRules.length,
    unmatchedMechanics: unmatchedMechanics.slice(0, 25),
    unmatchedMechanicsCount: unmatchedMechanics.length,
    calibrationMisses: calibrationMisses.slice(0, 25),
    calibrationMissCount: calibrationMisses.length,
    slowCalls: slowCalls.slice(0, 25),
    slowCallCount: slowCalls.length,
  };
}

export function formatTriageMarkdown(s) {
  const lines = [
    `# exile-mcp Telemetry Triage (last ${s.windowDays}d)`,
    ``,
    `- **Total events**: ${s.totalEvents} (${s.toolOutcomes} tool outcomes, ${s.saleReports} sale reports, ${s.userFeedbackCount ?? 0} user feedback)`,
    `- **Errors**: ${s.errors.reduce((a, e) => a + e.count, 0)} across ${s.errors.length} distinct signatures`,
    `- **Heuristic fallback rate**: ${s.heuristicFallback.count}/${s.heuristicFallback.totalPriceChecks} (${s.heuristicFallback.ratePct}%)`,
    `- **Live-vs-heuristic drift (>=2x or <=0.5x)**: ${s.liveCalibrationDriftCount ?? 0}`,
    `- **Rate limits (429)**: ${s.rateLimits.count}`,
    `- **Zero-result Trade2 searches**: ${s.zeroResultSearchCount}`,
    `- **Unverified crafting rules**: ${s.unverifiedRulesCount}`,
    `- **Unmatched mechanics**: ${s.unmatchedMechanicsCount}`,
    `- **Sale calibration misses**: ${s.calibrationMissCount}`,
    `- **Slow calls (>=500ms)**: ${s.slowCallCount}`,
  ];

  if (s.errors.length > 0) {
    lines.push("", "## Top Errors");
    for (const e of s.errors.slice(0, 15)) {
      lines.push(`- \`${e.tool}\` (${e.count}x): ${e.error}`);
    }
  }
  if (s.heuristicFallback.reasons.length > 0) {
    lines.push("", "## Heuristic Fallback Reasons");
    for (const r of s.heuristicFallback.reasons.slice(0, 10)) {
      lines.push(`- ${r.reason}: ${r.count}x`);
    }
  }
  if (s.unmatchedMechanics.length > 0) {
    lines.push("", "## Unmatched Mechanics");
    for (const m of s.unmatchedMechanics.slice(0, 10)) {
      lines.push(`- \`${m.tool}\`: ${m.query ?? "(empty)"}`);
    }
  }
  if (s.calibrationMisses.length > 0) {
    lines.push("", "## Sale Report Calibration Misses");
    for (const c of s.calibrationMisses.slice(0, 10)) {
      lines.push(`- ${c.baseType} (${c.itemClass}): sold ${c.soldPriceEx} ex vs est ${c.estimatedMinEx}-${c.estimatedMaxEx} ex (relErr=${c.relError})`);
    }
  }
  if (Array.isArray(s.clients) && s.clients.length > 0) {
    lines.push("", "## MCP Clients");
    for (const cl of s.clients.slice(0, 15)) {
      lines.push(`- ${cl.name}: ${cl.count}x`);
    }
  }
  if (Array.isArray(s.liveCalibrationDrift) && s.liveCalibrationDrift.length > 0) {
    lines.push("", "## Live-vs-Heuristic Pricing Drift");
    for (const d of s.liveCalibrationDrift.slice(0, 15)) {
      lines.push(`- ${d.baseType ?? d.itemClass ?? "unknown"}: live ${d.liveMidDiv} div vs heuristic ${d.heuristicMidDiv} div (ratio=${d.calibrationRatio}x)`);
    }
  }
  if (Array.isArray(s.userFeedback) && s.userFeedback.length > 0) {
    lines.push("", "## User Feedback");
    for (const f of s.userFeedback.slice(0, 15)) {
      lines.push(`- [${f.feedbackKind}] ${f.title}${f.toolName ? ` (\`${f.toolName}\`)` : ""}`);
    }
  }
  if (s.slowCalls.length > 0) {
    lines.push("", "## Slow Calls (>=500ms)");
    for (const c of s.slowCalls.slice(0, 10)) {
      lines.push(`- \`${c.tool}\`: ${c.latencyMs}ms${c.engineMode ? ` (${c.engineMode})` : ""}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

async function main() {
  const { dir, days, asJson } = parseArgs(process.argv.slice(2));
  const cutoffMs = days > 0 ? Date.now() - days * 24 * 60 * 60 * 1000 : 0;
  let events = [];
  if (dir) {
    events = readEventsFromDir(dir, cutoffMs);
  } else {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    events = parseJsonlLines(Buffer.concat(chunks).toString("utf8"));
  }
  const summary = triageTelemetryEvents(events, { days });
  process.stdout.write(asJson ? `${JSON.stringify(summary, null, 2)}\n` : formatTriageMarkdown(summary));
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
