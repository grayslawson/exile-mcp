#!/usr/bin/env node
/**
 * Zero-dependency telemetry triage script for exile-mcp JSONL event logs.
 *
 * Usage:
 *   node scripts/triage-telemetry.mjs --dir /var/lib/exile-mcp-telemetry --days 1 [--json] [--fixture-stub]
 *   cat events.jsonl | node scripts/triage-telemetry.mjs [--days 7] [--json] [--fixture-stub]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function parseArgs(argv) {
  let dir = null;
  let days = 1;
  let asJson = false;
  let fixtureStub = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") {
      asJson = true;
    } else if (a === "--fixture-stub") {
      fixtureStub = true;
    } else if (a === "--dir" && argv[i + 1]) {
      dir = argv[++i];
    } else if (a.startsWith("--dir=")) {
      dir = a.slice("--dir=".length);
    } else if (a === "--days" && argv[i + 1]) {
      const n = Number(argv[++i]);
      days = Number.isFinite(n) ? Math.max(0, n) : 1;
    } else if (a.startsWith("--days=")) {
      const n = Number(a.slice("--days=".length));
      days = Number.isFinite(n) ? Math.max(0, n) : 1;
    }
  }
  return { dir, days, asJson, fixtureStub };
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

/**
 * Normalize an error string into a stable grouping key: strip URLs, collapse
 * UUIDs and numbers, and cap length. Keep identical to
 * deploy/telemetry/dashboard/server.mjs and deploy/telemetry/ingest-server.mjs.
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
    if (!ev || typeof ev !== "object" || ev.internal === true) return false;
    if (cutoffMs <= 0) return true;
    const rawTs = getEventTimestamp(ev);
    const ts = rawTs ? Date.parse(rawTs) : NaN;
    return !Number.isFinite(ts) || ts >= cutoffMs;
  });

  const errorsMap = new Map();
  const heuristicFallbacks = { count: 0, totalPriceChecks: 0, reasons: new Map() };
  const rateLimits = { count: 0, recoveredCount: 0, unrecoveredCount: 0, byTool: new Map() };
  const zeroResultSearches = [];
  let zeroResultRecoveryFalseCount = 0;
  const unverifiedRules = [];
  const unmatchedMechanics = [];
  const calibrationMisses = [];
  const liveCalibrationDrift = [];
  const slowCalls = [];
  const userFeedback = [];
  const byTool = new Map();
  const byClient = new Map();
  const byVersion = new Map();
  const uniqueInstallIds = new Set();
  let expectedRefusalCount = 0;

  // New telemetry pipeline signals
  const unknownModsMap = new Map();
  let unknownModCount = 0;
  let totalCraftChecks = 0;
  let recommendationReplacedCount = 0;
  let invalidStepsRemovedCount = 0;
  let otherUnrecognizedCount = 0;
  let unrecognizedTokensCount = 0;
  const actionTokensMap = new Map();
  let campaignEarlyMapCount = 0;
  let campaignEarlyMapBailoutCount = 0;
  let totalCraftAdviceCount = 0;
  let totalBailoutCount = 0;
  let hasBudgetCount = 0;
  const solverCounts = new Map();
  let zeroCompFallbackCount = 0;
  let unknownPricingMethodCount = 0;
  const priceSourceCounts = new Map();
  const ratioBandCounts = new Map();
  let craftBeatBuyEvaluatedCount = 0;
  let craftBeatBuyCount = 0;
  let totalUpgradeCalls = 0;
  let pobEngineAvailableCount = 0;
  let resistViolationTotal = 0;
  let attrViolationTotal = 0;

  let toolOutcomeCount = 0;
  let saleReportCount = 0;
  let feedbackCount = 0;

  for (const ev of filtered) {
    const kind = ev.kind;
    const payload = ev.payload && typeof ev.payload === "object" ? ev.payload : {};
    const eventTs = getEventTimestamp(ev);
    if (typeof ev.installId === "string" && ev.installId.trim()) {
      uniqueInstallIds.add(ev.installId.trim());
    }
    if (typeof ev.exileMcpVersion === "string" && ev.exileMcpVersion.trim()) {
      const v = ev.exileMcpVersion.trim();
      byVersion.set(v, (byVersion.get(v) ?? 0) + 1);
    }

    if (kind === "tool_outcome") {
      toolOutcomeCount++;
      const tool = typeof payload.tool === "string" ? payload.tool : "unknown";
      const ok = payload.ok !== false;
      const latencyMs = typeof payload.latencyMs === "number" ? payload.latencyMs : 0;
      const summary = payload.summary && typeof payload.summary === "object" ? payload.summary : {};

      const toolStat = byTool.get(tool) ?? { count: 0, errors: 0, expectedRefusals: 0, maxLatencyMs: 0 };
      toolStat.count++;
      const expectedRefusal = summary.expected_refusal === true;
      if (expectedRefusal) {
        expectedRefusalCount++;
        toolStat.expectedRefusals++;
      }
      if (!ok && !expectedRefusal) toolStat.errors++;
      if (latencyMs > toolStat.maxLatencyMs) toolStat.maxLatencyMs = latencyMs;
      byTool.set(tool, toolStat);

      const envObj = payload.env && typeof payload.env === "object" ? payload.env : {};
      if (typeof envObj.clientName === "string" && envObj.clientName) {
        byClient.set(envObj.clientName, (byClient.get(envObj.clientName) ?? 0) + 1);
      }

      if (Array.isArray(summary.unknownModTemplates)) {
        for (const tmpl of summary.unknownModTemplates) {
          if (typeof tmpl !== "string" || !tmpl.trim()) continue;
          const cleanTmpl = tmpl.trim();
          unknownModCount++;
          const prev = unknownModsMap.get(cleanTmpl) ?? { template: cleanTmpl, count: 0, tools: new Set() };
          prev.count++;
          prev.tools.add(tool);
          unknownModsMap.set(cleanTmpl, prev);
        }
      }

      if (typeof summary.predictedToActualRatioBand === "string" && summary.predictedToActualRatioBand) {
        ratioBandCounts.set(
          summary.predictedToActualRatioBand,
          (ratioBandCounts.get(summary.predictedToActualRatioBand) ?? 0) + 1,
        );
      }

      if (typeof summary.craftBeatBuy === "boolean") {
        craftBeatBuyEvaluatedCount++;
        if (summary.craftBeatBuy) craftBeatBuyCount++;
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

      if ((!ok || typeof summary.error === "string") && !expectedRefusal) {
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
        const rawMethod = typeof summary.pricingMethod === "string" ? summary.pricingMethod.trim().toLowerCase() : "";
        const pricingMethod =
          rawMethod === "live_comps"
            ? "live_comps"
            : rawMethod === "heuristic_fallback" || rawMethod === "zero_comp_fundamental_heuristic"
              ? "heuristic_fallback"
              : null;
        const rawPriceSource = typeof summary.priceSource === "string" ? summary.priceSource.trim().toLowerCase() : "";
        const priceSource =
          rawPriceSource === "live_comps" || rawPriceSource === "heuristic" || rawPriceSource === "none"
            ? rawPriceSource
            : pricingMethod === "live_comps"
              ? "live_comps"
              : pricingMethod === "heuristic_fallback"
                ? "heuristic"
                : "unknown";
        priceSourceCounts.set(priceSource, (priceSourceCounts.get(priceSource) ?? 0) + 1);
        if (pricingMethod === "heuristic_fallback") {
          heuristicFallbacks.count++;
          const reason = typeof summary.fallbackReason === "string" ? summary.fallbackReason : "unspecified";
          heuristicFallbacks.reasons.set(reason, (heuristicFallbacks.reasons.get(reason) ?? 0) + 1);
        } else if (pricingMethod === null) {
          unknownPricingMethodCount++;
        }
        if (
          summary.zeroCompFallback === true ||
          rawMethod === "zero_comp_fundamental_heuristic" ||
          (pricingMethod === "heuristic_fallback" && summary.compCount === 0)
        ) {
          zeroCompFallbackCount++;
        }
      }

      if (tool.startsWith("poe2_trade_") && summary.total === 0) {
        const argsObj = payload.args && typeof payload.args === "object" ? payload.args : {};
        const zeroResultRecovery =
          typeof summary.zero_result_recovery === "boolean"
            ? summary.zero_result_recovery
            : typeof argsObj.zero_result_recovery === "boolean"
              ? argsObj.zero_result_recovery
              : null;
        if (zeroResultRecovery === false) zeroResultRecoveryFalseCount++;
        zeroResultSearches.push({
          tool,
          slot: summary.slot ?? null,
          usedFallback: Boolean(summary.usedFallback),
          zeroResultRecovery,
          timestamp: eventTs,
        });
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
          otherUnrecognizedCount++;
          unrecognizedTokensCount++;
        } else if (
          typeof summary.actionToken === "string" &&
          summary.actionToken &&
          (verdict === "unverified-rules-used" || verdict === "invalid-steps-removed" || verdict === "recommendation-replaced" || verdict === "invalid")
        ) {
          if (summary.reasonCode === "unrecognized_action") {
            unrecognizedTokensCount++;
          }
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
          const prev = actionTokensMap.get(key) ?? {
            tool,
            status,
            actionToken: summary.actionToken,
            reasonCode,
            validationVerdict: verdict,
            count: 0,
          };
          prev.count++;
          actionTokensMap.set(key, prev);
        }

        if (summary.unverifiedRulesUsed === true) {
          unverifiedRules.push({
            tool,
            base: summary.base ?? null,
            ilvl: summary.ilvl ?? null,
            verdict: summary.verdict ?? null,
            timestamp: eventTs,
          });
        }

        if (
          typeof summary.bailout === "boolean" ||
          typeof summary.tierBand === "string" ||
          typeof summary.hasBudget === "boolean" ||
          typeof summary.usedSolver === "string"
        ) {
          totalCraftAdviceCount++;
          if (summary.bailout === true) totalBailoutCount++;
          if (summary.hasBudget === true) hasBudgetCount++;
          if (typeof summary.usedSolver === "string" && summary.usedSolver) {
            solverCounts.set(summary.usedSolver, (solverCounts.get(summary.usedSolver) ?? 0) + 1);
          }
          if (summary.tierBand === "campaign" || summary.tierBand === "early_maps") {
            campaignEarlyMapCount++;
            if (summary.bailout === true) campaignEarlyMapBailoutCount++;
          }
        }
      }

      if (tool === "poe2_upgrade_efficiency" || tool === "poe2_trade_upgrade" || tool === "poe2_whatif") {
        totalUpgradeCalls++;
        if (summary.pobEngineAvailable === true) pobEngineAvailableCount++;
        if (typeof summary.resistViolationCount === "number" && Number.isFinite(summary.resistViolationCount)) {
          resistViolationTotal += summary.resistViolationCount;
        }
        if (typeof summary.attrViolationCount === "number" && Number.isFinite(summary.attrViolationCount)) {
          attrViolationTotal += summary.attrViolationCount;
        }
      }

      if (summary.rateLimited === true || (typeof summary.error === "string" && /\b429\b|rate[- ]?limit/i.test(summary.error))) {
        rateLimits.count++;
        if (ok) rateLimits.recoveredCount++;
        else rateLimits.unrecoveredCount++;
        rateLimits.byTool.set(tool, (rateLimits.byTool.get(tool) ?? 0) + 1);
      }

      if ((tool === "poe2_explain_mechanic" || tool === "poe2_search_knowledge") && summary.matched === false) {
        unmatchedMechanics.push({
          tool,
          query: typeof summary.topic === "string" && summary.topic.trim() ? summary.topic.trim() : null,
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
      if (typeof payload.predictedToActualRatioBand === "string" && payload.predictedToActualRatioBand) {
        ratioBandCounts.set(
          payload.predictedToActualRatioBand,
          (ratioBandCounts.get(payload.predictedToActualRatioBand) ?? 0) + 1,
        );
      }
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

  const unknownModTemplates = [...unknownModsMap.values()]
    .map((entry) => ({
      template: entry.template,
      count: entry.count,
      tools: [...entry.tools].sort(),
    }))
    .sort((a, b) => b.count - a.count || a.template.localeCompare(b.template));

  const blockedOrUnrecognizedActions = [...actionTokensMap.values()].sort(
    (a, b) => b.count - a.count || a.actionToken.localeCompare(b.actionToken),
  );

  const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);

  const topTools = [...byTool.entries()]
    .map(([tool, stat]) => ({ tool, ...stat }))
    .sort((a, b) => b.count - a.count || a.tool.localeCompare(b.tool));
  const versions = [...byVersion.entries()]
    .map(([version, count]) => ({ version, count }))
    .sort((a, b) => b.count - a.count || a.version.localeCompare(b.version));

  return {
    windowDays: days,
    totalEvents: filtered.length,
    uniqueInstalls: uniqueInstallIds.size,
    expectedRefusalCount,
    toolOutcomes: toolOutcomeCount,
    saleReports: saleReportCount,
    userFeedbackCount: feedbackCount,
    userFeedback: userFeedback.slice(0, 50),
    versions,
    topTools: topTools.slice(0, 25),
    clients: [...byClient.entries()].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
    liveCalibrationDriftCount: liveCalibrationDrift.length,
    liveCalibrationDrift: liveCalibrationDrift.slice(0, 25),
    errors,
    heuristicFallback: {
      count: heuristicFallbacks.count,
      totalPriceChecks: heuristicFallbacks.totalPriceChecks,
      ratePct: pct(heuristicFallbacks.count, heuristicFallbacks.totalPriceChecks),
      reasons: fallbackReasons,
    },
    pricingSanity: {
      totalPriceChecks: heuristicFallbacks.totalPriceChecks,
      zeroCompFallbackCount,
      zeroCompFallbackPct: pct(zeroCompFallbackCount, heuristicFallbacks.totalPriceChecks),
      unknownPricingMethodCount,
      unknownPricingMethodPct: pct(unknownPricingMethodCount, heuristicFallbacks.totalPriceChecks),
      priceSourceCounts: {
        live_comps: priceSourceCounts.get("live_comps") ?? 0,
        heuristic: priceSourceCounts.get("heuristic") ?? 0,
        none: priceSourceCounts.get("none") ?? 0,
        unknown: priceSourceCounts.get("unknown") ?? 0,
      },
      ratioBands: Object.fromEntries([...ratioBandCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))),
    },
    unknownModCount,
    unknownModTemplates: unknownModTemplates.slice(0, 25),
    craftValidation: {
      totalCraftChecks,
      recommendationReplacedCount,
      recommendationReplacedPct: pct(recommendationReplacedCount, totalCraftChecks),
      invalidStepsRemovedCount,
      otherUnrecognizedCount,
      unrecognizedTokensCount,
      blockedOrUnrecognizedActions: blockedOrUnrecognizedActions.slice(0, 25),
    },
    craftSanity: {
      totalCraftAdviceCount,
      campaignEarlyMapCount,
      campaignEarlyMapBailoutCount,
      campaignEarlyMapBailoutPct: pct(campaignEarlyMapBailoutCount, campaignEarlyMapCount),
      totalBailoutCount,
      bailoutPct: pct(totalBailoutCount, totalCraftAdviceCount),
      hasBudgetCount,
      usedSolvers: Object.fromEntries([...solverCounts.entries()].sort((a, b) => b[1] - a[1])),
      craftBeatBuyEvaluatedCount,
      craftBeatBuyCount,
      craftBeatBuyPct: pct(craftBeatBuyCount, craftBeatBuyEvaluatedCount),
    },
    upgradeFriction: {
      totalUpgradeCalls,
      pobEngineAvailableCount,
      resistViolationTotal,
      attrViolationTotal,
    },
    rateLimits: {
      count: rateLimits.count,
      recoveredCount: rateLimits.recoveredCount,
      unrecoveredCount: rateLimits.unrecoveredCount,
      byTool: rateLimitByTool,
    },
    zeroResultSearches: zeroResultSearches.slice(0, 25),
    zeroResultSearchCount: zeroResultSearches.length,
    zeroResultRecoveryFalseCount,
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

/**
 * Generates ready-to-paste Vitest regression test stubs for any recurring
 * unrecognized/blocked actionToken or unknownModTemplate observed in triage.
 */
export function buildRegressionFixtureStubs(summary, opts = {}) {
  const minCount = typeof opts.minCount === "number" && opts.minCount >= 1 ? opts.minCount : 1;
  const unknownMods = Array.isArray(summary?.unknownModTemplates)
    ? summary.unknownModTemplates.filter((m) => (m?.count ?? 0) >= minCount)
    : [];
  const actionIssues = Array.isArray(summary?.craftValidation?.blockedOrUnrecognizedActions)
    ? summary.craftValidation.blockedOrUnrecognizedActions.filter((a) => (a?.count ?? 0) >= minCount)
    : [];

  if (unknownMods.length === 0 && actionIssues.length === 0) {
    return "// No recurring unknownModTemplates or blocked/unrecognized actionTokens found.\n";
  }

  const lines = [
    'import { describe, expect, it } from "vitest";',
    "",
    'describe("telemetry regression stubs", () => {',
  ];

  for (const mod of unknownMods.slice(0, 10)) {
    const label = JSON.stringify(`parses unknown mod template (${mod.count}x): ${mod.template}`);
    const tmpl = JSON.stringify(mod.template);
    lines.push(
      `  it(${label}, () => {`,
      `    const template = ${tmpl};`,
      `    // TODO: feed a realistic item line matching template into parsePoe2Item / matchModLineToTier`,
      `    expect(template.length).toBeGreaterThan(0);`,
      `  });`,
      "",
    );
  }

  for (const act of actionIssues.slice(0, 10)) {
    const label = JSON.stringify(
      `handles ${act.status} actionToken=${act.actionToken} reason=${act.reasonCode} (${act.count}x in ${act.tool})`,
    );
    lines.push(
      `  it(${label}, () => {`,
      `    const fixture = ${JSON.stringify({
        tool: act.tool,
        status: act.status,
        actionToken: act.actionToken,
        reasonCode: act.reasonCode,
        validationVerdict: act.validationVerdict ?? null,
      })};`,
      `    // TODO: add craft validator / planner regression assertion for this actionToken & reasonCode`,
      `    expect(fixture.actionToken).toBeTruthy();`,
      `  });`,
      "",
    );
  }

  lines.push("});", "");
  return lines.join("\n");
}

export function formatTriageMarkdown(s) {
  const lines = [
    `# exile-mcp Telemetry Triage (last ${s.windowDays}d)`,
    ``,
    `- **Total events**: ${s.totalEvents} (${s.toolOutcomes} tool outcomes, ${s.saleReports} sale reports, ${s.userFeedbackCount ?? 0} user feedback)`,
    `- **Unique installs**: ${s.uniqueInstalls ?? 0}`,
    `- **Errors**: ${s.errors.reduce((a, e) => a + e.count, 0)} across ${s.errors.length} distinct signatures (${s.expectedRefusalCount ?? 0} expected refusals excluded)`,
    `- **Heuristic fallback rate**: ${s.heuristicFallback.count}/${s.heuristicFallback.totalPriceChecks} (${s.heuristicFallback.ratePct}%)`,
    `- **Zero-comp fallback rate**: ${s.pricingSanity?.zeroCompFallbackCount ?? 0}/${s.pricingSanity?.totalPriceChecks ?? 0} (${s.pricingSanity?.zeroCompFallbackPct ?? 0}%)`,
    `- **Live-vs-heuristic drift (>=2x or <=0.5x)**: ${s.liveCalibrationDriftCount ?? 0}`,
    `- **Craft recommendation-replaced**: ${s.craftValidation?.recommendationReplacedCount ?? 0}/${s.craftValidation?.totalCraftChecks ?? 0} (${s.craftValidation?.recommendationReplacedPct ?? 0}%)`,
    `- **Craft other_unrecognized tokens**: ${s.craftValidation?.otherUnrecognizedCount ?? 0}`,
    `- **Campaign/early-map bailout rate**: ${s.craftSanity?.campaignEarlyMapBailoutCount ?? 0}/${s.craftSanity?.campaignEarlyMapCount ?? 0} (${s.craftSanity?.campaignEarlyMapBailoutPct ?? 0}%)`,
    `- **Craft-beat-buy rate**: ${s.craftSanity?.craftBeatBuyCount ?? 0}/${s.craftSanity?.craftBeatBuyEvaluatedCount ?? 0} (${s.craftSanity?.craftBeatBuyPct ?? 0}%)`,
    `- **Unknown mod templates**: ${s.unknownModCount ?? 0}`,
    `- **Rate limits (429)**: ${s.rateLimits.count} (${s.rateLimits.recoveredCount ?? 0} recovered, ${s.rateLimits.unrecoveredCount ?? 0} failed)`,
    `- **Zero-result Trade2 searches**: ${s.zeroResultSearchCount} (${s.zeroResultRecoveryFalseCount ?? 0} with recovery disabled)`,
    `- **Unverified crafting rules**: ${s.unverifiedRulesCount}`,
    `- **Unmatched mechanics**: ${s.unmatchedMechanicsCount}`,
    `- **Sale calibration misses**: ${s.calibrationMissCount}`,
    `- **Slow calls (>=500ms)**: ${s.slowCallCount}`,
  ];

  if (Array.isArray(s.versions) && s.versions.length > 0) {
    lines.push("", "## Versions");
    for (const v of s.versions.slice(0, 15)) {
      lines.push(`- \`${v.version}\`: ${v.count}x`);
    }
  }
  if (Array.isArray(s.topTools) && s.topTools.length > 0) {
    lines.push("", "## Top Tools");
    for (const t of s.topTools.slice(0, 15)) {
      lines.push(`- \`${t.tool}\`: ${t.count}x (${t.errors} errors, ${t.expectedRefusals ?? 0} expected refusals, max ${t.maxLatencyMs}ms)`);
    }
  }

  if (Array.isArray(s.unknownModTemplates) && s.unknownModTemplates.length > 0) {
    lines.push("", "## Top Unknown Mod Templates");
    for (const m of s.unknownModTemplates.slice(0, 15)) {
      lines.push(`- \`${m.template}\` (${m.count}x, tools: ${m.tools.join(", ")})`);
    }
  }
  if (Array.isArray(s.craftValidation?.blockedOrUnrecognizedActions) && s.craftValidation.blockedOrUnrecognizedActions.length > 0) {
    lines.push("", "## Blocked / Unrecognized Craft Actions");
    for (const a of s.craftValidation.blockedOrUnrecognizedActions.slice(0, 15)) {
      lines.push(`- \`${a.tool}\` [${a.status}] \`${a.actionToken}\` (${a.reasonCode}): ${a.count}x`);
    }
  }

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
  const { dir, days, asJson, fixtureStub } = parseArgs(process.argv.slice(2));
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
  if (asJson) {
    const output = fixtureStub
      ? { ...summary, fixtureStubs: buildRegressionFixtureStubs(summary) }
      : summary;
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
  } else {
    let md = formatTriageMarkdown(summary);
    if (fixtureStub) {
      md += `\n## Vitest Regression Fixture Stubs\n\n\`\`\`ts\n${buildRegressionFixtureStubs(summary)}\`\`\`\n`;
    }
    process.stdout.write(md);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
