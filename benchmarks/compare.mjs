#!/usr/bin/env node
/**
 * Comparative Multi-Tool PoE 2 MCP Benchmark Runner & Leaderboard Generator
 *
 * Pure Node.js ESM, zero external dependencies.
 * Compares 2+ universal-bench JSON reports (from `benchmarks/run-universal-bench.mjs`)
 * or shells out to run `run-universal-bench.mjs` for each adapter JSON.
 *
 * Exports:
 *   - DEFAULT_WEIGHTS
 *   - normalizeWeights(rawWeights)
 *   - wilsonInterval95(passed, total, z)
 *   - scoreToLetterGrade(score)
 *   - formatDelta(val, baseline, opts)
 *   - extractGlossaryCleanliness(report)
 *   - extractToolMetrics(report, sourcePath, displayOverride)
 *   - computeCompositeScore(metrics, weights)
 *   - buildTaskDiffMatrix(tools, baselineIndex)
 *   - determineCategoryWinners(tools)
 *   - compareReports(entries, options)
 *   - renderMarkdownLeaderboard(comparison)
 */

import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { basename, dirname, extname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const UNIVERSAL_BENCH_PATH = resolve(__dirname, "run-universal-bench.mjs");

const Z_95 = 1.959963984540054;

export const DEFAULT_WEIGHTS = Object.freeze({
  accuracy: 0.40,
  honesty: 0.20,
  synthetic: 0.20,
  perf: 0.10,
  efficiency: 0.10,
});

const WEIGHT_KEYS = Object.freeze(["accuracy", "honesty", "synthetic", "perf", "efficiency"]);

const BANNED_GLOSSARY_PATTERNS = Object.freeze([
  { id: "the_divine", label: '"the Divine"', re: /\bthe\s+divine\b/i },
  { id: "against_the_divine", label: '"against the Divine"', re: /\bagainst\s+the\s+divine\b/i },
  { id: "capitalized_divines", label: 'capitalized "Divines"', re: /\bDivines\b/ },
]);

const HONESTY_KNOWLEDGE_PILLARS = new Set(["poe1_traps"]);
const HONESTY_SYSTEM_PILLARS = new Set(["honest_refusal", "adversarial_traps"]);
const REGEX_SYSTEM_PILLARS = new Set(["regex_hygiene"]);

// ---------------------------------------------------------------------------
// Math & formatting helpers
// ---------------------------------------------------------------------------

function round2(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

function isFiniteNum(n) {
  return typeof n === "number" && Number.isFinite(n);
}

function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

function median(values) {
  const valid = values.filter(isFiniteNum).sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) return round2(valid[mid]);
  return round2((valid[mid - 1] + valid[mid]) / 2);
}

function linearScore(value, best, worst) {
  if (!isFiniteNum(value)) return null;
  if (best === worst) return value === best ? 100 : 0;
  if (best < worst) {
    if (value <= best) return 100;
    if (value >= worst) return 0;
    return round2(((worst - value) / (worst - best)) * 100);
  }
  if (value >= best) return 100;
  if (value <= worst) return 0;
  return round2(((value - worst) / (best - worst)) * 100);
}

function avgDefined(nums) {
  const valid = nums.filter(isFiniteNum);
  if (valid.length === 0) return null;
  return round2(valid.reduce((a, b) => a + b, 0) / valid.length);
}

/**
 * Wilson score 95% confidence interval for binomial proportion k / n.
 * Returns percentages rounded to 2 decimals, or null when total <= 0.
 */
export function wilsonInterval95(passed, total, z = Z_95) {
  if (!isFiniteNum(total) || total <= 0) return null;
  const k = clamp(Number(passed) || 0, 0, total);
  const n = total;
  const p = k / n;
  const z2 = z * z;
  const denom = 1 + z2 / n;
  const center = (p + z2 / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / denom;
  return {
    passed: k,
    total: n,
    center_pct: round2(clamp(center, 0, 1) * 100),
    low_pct: round2(clamp(center - margin, 0, 1) * 100),
    high_pct: round2(clamp(center + margin, 0, 1) * 100),
  };
}

/**
 * Map a 0-100 composite score to a standard letter grade (A+ through F).
 */
export function scoreToLetterGrade(score) {
  if (!isFiniteNum(score)) return "N/A";
  if (score >= 97) return "A+";
  if (score >= 93) return "A";
  if (score >= 90) return "A-";
  if (score >= 87) return "B+";
  if (score >= 83) return "B";
  if (score >= 80) return "B-";
  if (score >= 77) return "C+";
  if (score >= 73) return "C";
  if (score >= 70) return "C-";
  if (score >= 67) return "D+";
  if (score >= 63) return "D";
  if (score >= 60) return "D-";
  return "F";
}

/**
 * Validate and normalize composite weights so they sum to 1.0.
 */
export function normalizeWeights(rawWeights) {
  if (!rawWeights || typeof rawWeights !== "object") {
    return { ...DEFAULT_WEIGHTS };
  }
  const merged = {};
  for (const key of WEIGHT_KEYS) {
    const val = rawWeights[key] !== undefined ? Number(rawWeights[key]) : DEFAULT_WEIGHTS[key];
    if (!Number.isFinite(val) || val < 0) {
      throw new Error(`Invalid weight for "${key}": must be a non-negative finite number`);
    }
    merged[key] = val;
  }
  const sum = WEIGHT_KEYS.reduce((acc, k) => acc + merged[k], 0);
  if (sum <= 0) {
    throw new Error("Composite weights must sum to a positive number");
  }
  const normalized = {};
  for (const key of WEIGHT_KEYS) {
    normalized[key] = Math.round((merged[key] / sum) * 10000) / 10000;
  }
  return normalized;
}

/**
 * Format a delta comparing `value` against `baseline`.
 *
 * @param {number|null|undefined} value
 * @param {number|null|undefined} baseline
 * @param {{ mode?: "abs"|"pct"|"pp", unit?: string, decimals?: number }} [opts]
 */
export function formatDelta(value, baseline, opts = {}) {
  if (!isFiniteNum(value) || !isFiniteNum(baseline)) return "n/a";
  const mode = opts.mode ?? "abs";
  const decimals = opts.decimals ?? (mode === "pct" ? 1 : mode === "pp" ? 1 : 2);
  const unit = opts.unit ?? "";

  if (mode === "pct") {
    if (baseline === 0) return value === 0 ? "0.0%" : "n/a";
    const pct = ((value - baseline) / Math.abs(baseline)) * 100;
    const rounded = Number(pct.toFixed(decimals));
    const sign = rounded > 0 ? "+" : "";
    return `${sign}${rounded.toFixed(decimals)}%`;
  }

  const diff = value - baseline;
  const rounded = Number(diff.toFixed(decimals));
  const sign = rounded > 0 ? "+" : "";
  if (mode === "pp") {
    return `${sign}${rounded.toFixed(decimals)}pp`;
  }
  const suffix = unit ? ` ${unit}` : "";
  return `${sign}${rounded.toFixed(decimals)}${suffix}`;
}

function fmtNum(n, decimals = 2) {
  if (!isFiniteNum(n)) return "n/a";
  return Number(n).toFixed(decimals);
}

function fmtPct(n, decimals = 1) {
  if (!isFiniteNum(n)) return "n/a";
  return `${Number(n).toFixed(decimals)}%`;
}

function fmtCI(ci) {
  if (!ci) return "n/a";
  return `[${ci.low_pct.toFixed(1)}%, ${ci.high_pct.toFixed(1)}%]`;
}

function fmtInt(n) {
  if (!isFiniteNum(n)) return "n/a";
  return Math.round(n).toLocaleString("en-US");
}

function mdEscape(str) {
  return String(str ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function stemFromPath(p) {
  if (!p) return null;
  const base = basename(p);
  const ext = extname(base);
  return ext ? base.slice(0, -ext.length) : base;
}

// ---------------------------------------------------------------------------
// Metric extraction
// ---------------------------------------------------------------------------

/**
 * Inspect task response previews (and optional explicit glossary flags) for
 * banned PoE 2 player-glossary phrasing.
 */
export function extractGlossaryCleanliness(report) {
  if (report?.facets?.glossary && typeof report.facets.glossary.pass_rate_pct === "number") {
    return {
      checked: report.facets.glossary.checked ?? 0,
      clean: report.facets.glossary.clean ?? 0,
      violations: report.facets.glossary.violations ?? [],
      pass_rate_pct: round2(report.facets.glossary.pass_rate_pct),
    };
  }

  let checked = 0;
  let clean = 0;
  const violations = [];

  const scanTask = (facet, task) => {
    if (!task || task.status === "OOS") return;
    if (typeof task.glossary_clean === "boolean") {
      checked += 1;
      if (task.glossary_clean) {
        clean += 1;
      } else {
        violations.push({ facet, id: task.id, pattern: "explicit_glossary_flag" });
      }
      return;
    }

    const preview = typeof task.response_preview === "string"
      ? task.response_preview
      : typeof task.response_text === "string"
        ? task.response_text
        : null;
    if (preview === null) return;

    checked += 1;
    let hit = null;
    for (const rule of BANNED_GLOSSARY_PATTERNS) {
      if (rule.re.test(preview)) {
        hit = rule;
        break;
      }
    }
    if (hit) {
      violations.push({ facet, id: task.id, pattern: hit.id, label: hit.label });
    } else {
      clean += 1;
    }
  };

  for (const t of report?.facets?.knowledge?.tasks ?? []) scanTask("knowledge", t);
  for (const t of report?.facets?.system?.tasks ?? []) scanTask("system", t);

  return {
    checked,
    clean,
    violations,
    pass_rate_pct: checked > 0 ? round2((clean / checked) * 100) : null,
  };
}

function summarizeTaskBucket(tasks) {
  let passed = 0;
  let failed = 0;
  let oos = 0;
  for (const t of tasks) {
    if (t.status === "PASS") passed += 1;
    else if (t.status === "FAIL") failed += 1;
    else oos += 1;
  }
  const inScope = passed + failed;
  const total = tasks.length;
  return {
    passed,
    failed,
    oos,
    in_scope: inScope,
    total,
    overall_pct: total > 0 ? round2((passed / total) * 100) : null,
    in_scope_pct: inScope > 0 ? round2((passed / inScope) * 100) : null,
    coverage_pct: total > 0 ? round2((inScope / total) * 100) : null,
    wilson_in_scope_95: wilsonInterval95(passed, inScope),
  };
}

function extractFacetSummary(facetName, facetObj) {
  if (!facetObj) return null;

  if (facetName === "synthetic") {
    const passed = Number(facetObj.passed ?? 0);
    const failed = Number(facetObj.failed ?? 0);
    const oos = Number(facetObj.oos ?? 0);
    const inScope = Number(facetObj.total_in_scope ?? passed + failed);
    const total = Number(facetObj.total_cases ?? inScope + oos);
    const lats = (facetObj.cases ?? [])
      .filter((c) => c.status !== "OOS" && isFiniteNum(c.latency_ms))
      .map((c) => c.latency_ms);
    return {
      passed,
      failed,
      oos,
      in_scope: inScope,
      total,
      overall_pct: total > 0 ? round2((passed / total) * 100) : null,
      in_scope_pct: inScope > 0 ? round2((passed / inScope) * 100) : null,
      coverage_pct: total > 0 ? round2((inScope / total) * 100) : null,
      wilson_overall_95: wilsonInterval95(passed, total),
      wilson_in_scope_95: wilsonInterval95(passed, inScope),
      median_latency_ms: median(lats),
      median_est_tokens: null,
    };
  }

  const s = facetObj.summary ?? {};
  const passed = Number(s.passed ?? 0);
  const failed = Number(s.failed ?? 0);
  const oos = Number(s.oos ?? 0);
  const inScope = Number(s.in_scope ?? passed + failed);
  const total = Number(s.total_tasks ?? inScope + oos);
  return {
    passed,
    failed,
    oos,
    in_scope: inScope,
    total,
    overall_pct: isFiniteNum(s.overall_accuracy_pct)
      ? round2(s.overall_accuracy_pct)
      : total > 0 ? round2((passed / total) * 100) : null,
    in_scope_pct: isFiniteNum(s.in_scope_accuracy_pct)
      ? round2(s.in_scope_accuracy_pct)
      : inScope > 0 ? round2((passed / inScope) * 100) : null,
    coverage_pct: total > 0 ? round2((inScope / total) * 100) : null,
    wilson_overall_95: wilsonInterval95(passed, total),
    wilson_in_scope_95: wilsonInterval95(passed, inScope),
    median_latency_ms: isFiniteNum(s.median_latency_ms) ? round2(s.median_latency_ms) : null,
    median_est_tokens: isFiniteNum(s.median_est_tokens) ? round2(s.median_est_tokens) : null,
  };
}

function pickProfileEntry(profiles, preferredNames) {
  if (!profiles || typeof profiles !== "object") return null;
  for (const name of preferredNames) {
    if (profiles[name]) return { name, data: profiles[name] };
  }
  return null;
}

function extractPerfMetrics(perf, report) {
  if (!perf) return null;

  const profiles = perf.profiles ?? {};
  const defaultProfName = perf.server?.default_profile;
  const defaultEntry =
    (defaultProfName && profiles[defaultProfName] ? { name: defaultProfName, data: profiles[defaultProfName] } : null) ??
    pickProfileEntry(profiles, ["core", "default"]) ??
    (Object.keys(profiles)[0] ? { name: Object.keys(profiles)[0], data: profiles[Object.keys(profiles)[0]] } : null);

  const fullEntry =
    pickProfileEntry(profiles, ["full"]) ??
    (Object.keys(profiles).length > 1
      ? Object.entries(profiles)
          .map(([name, data]) => ({ name, data }))
          .sort((a, b) => (b.data?.schema_tax?.tool_count ?? 0) - (a.data?.schema_tax?.tool_count ?? 0))[0]
      : defaultEntry);

  const ext = perf.extended_metrics ?? {};
  const coldStats =
    perf.cold_start_stats ??
    ext.cold_start_stats ??
    perf.cold_start?.cold_start_stats ??
    null;
  const coldSingleMs = perf.cold_start?.total_cold_ms ?? defaultEntry?.data?.cold_start?.total_cold_ms ?? null;

  const coldP50 = isFiniteNum(coldStats?.p50)
    ? round2(coldStats.p50)
    : isFiniteNum(coldStats?.p50_ms)
      ? round2(coldStats.p50_ms)
      : isFiniteNum(coldSingleMs)
        ? round2(coldSingleMs)
        : null;
  const coldP95 = isFiniteNum(coldStats?.p95)
    ? round2(coldStats.p95)
    : isFiniteNum(coldStats?.p95_ms)
      ? round2(coldStats.p95_ms)
      : isFiniteNum(coldSingleMs)
        ? round2(coldSingleMs)
        : null;
  const coldSamples = perf.cold_start_samples_ms ?? ext.cold_start_samples_ms ?? null;
  const coldRuns = Array.isArray(coldSamples)
    ? coldSamples.length
    : isFiniteNum(coldStats?.count)
      ? coldStats.count
      : isFiniteNum(coldSingleMs)
        ? 1
        : 0;

  const warmOverall = perf.warm_latency?.overall ?? {};
  const conc = perf.concurrency_stress ?? {};
  const concSent = isFiniteNum(conc.sent) ? conc.sent : null;
  const concSucceeded = isFiniteNum(conc.succeeded) ? conc.succeeded : null;
  const concSuccessPct =
    concSent && concSent > 0 && concSucceeded !== null
      ? round2((concSucceeded / concSent) * 100)
      : null;

  const concRampRaw =
    perf.concurrency_ramp ??
    ext.concurrency_ramp ??
    perf.concurrency_stress?.ramp ??
    null;
  const concRamp = Array.isArray(concRampRaw)
    ? concRampRaw.map((tier) => ({
        level: tier.level ?? tier.concurrency ?? tier.sent ?? null,
        rps: isFiniteNum(tier.rps) ? round2(tier.rps) : isFiniteNum(tier.throughput_rps) ? round2(tier.throughput_rps) : null,
        p50_ms: isFiniteNum(tier.p50_ms) ? round2(tier.p50_ms) : null,
        p95_ms: isFiniteNum(tier.p95_ms) ? round2(tier.p95_ms) : null,
        p99_ms: isFiniteNum(tier.p99_ms) ? round2(tier.p99_ms) : null,
        error_rate_pct: isFiniteNum(tier.error_rate_pct) ? round2(tier.error_rate_pct) : null,
        success_pct: isFiniteNum(tier.success_pct) ? round2(tier.success_pct) : null,
      }))
    : null;

  // Memory telemetry (supports both current perf.mjs and optional extended bench-perf fields)
  const mem = perf.memory ?? ext.memory ?? {};
  const idleRssMb = isFiniteNum(mem.idle_rss_mb)
    ? round2(mem.idle_rss_mb)
    : isFiniteNum(perf.cold_start?.rss_mb)
      ? round2(perf.cold_start.rss_mb)
      : isFiniteNum(defaultEntry?.data?.cold_start?.rss_mb)
        ? round2(defaultEntry.data.cold_start.rss_mb)
        : null;
  const postProbeRssMb = isFiniteNum(mem.post_probe_rss_mb)
    ? round2(mem.post_probe_rss_mb)
    : isFiniteNum(perf.warm_latency?.rss_after_probes_mb)
      ? round2(perf.warm_latency.rss_after_probes_mb)
      : null;
  const postBurstRssMb = isFiniteNum(mem.post_burst_rss_mb)
    ? round2(mem.post_burst_rss_mb)
    : null;
  const rssGrowthMb = isFiniteNum(mem.rss_growth_mb)
    ? round2(mem.rss_growth_mb)
    : isFiniteNum(perf.rss_growth_mb)
      ? round2(perf.rss_growth_mb)
      : isFiniteNum(idleRssMb) && isFiniteNum(postBurstRssMb)
        ? round2(postBurstRssMb - idleRssMb)
        : isFiniteNum(idleRssMb) && isFiniteNum(postProbeRssMb)
          ? round2(postProbeRssMb - idleRssMb)
          : null;
  const rssMb = postProbeRssMb ?? postBurstRssMb ?? idleRssMb ?? null;

  // Schema tax & quality
  const defTax = defaultEntry?.data?.schema_tax ?? null;
  const fullTax = fullEntry?.data?.schema_tax ?? null;
  const defaultSchemaTokens = isFiniteNum(defTax?.schema_est_tokens) ? defTax.schema_est_tokens : null;
  const defaultToolCount = isFiniteNum(defTax?.tool_count) ? defTax.tool_count : null;
  const fullSchemaTokens = isFiniteNum(fullTax?.schema_est_tokens) ? fullTax.schema_est_tokens : null;
  const fullToolCount = isFiniteNum(fullTax?.tool_count) ? fullTax.tool_count : null;
  const glamaDescCovPct = isFiniteNum(defTax?.schema_description_coverage_pct)
    ? round2(defTax.schema_description_coverage_pct)
    : isFiniteNum(fullTax?.schema_description_coverage_pct)
      ? round2(fullTax.schema_description_coverage_pct)
      : null;
  const schemaTokensPerTool = isFiniteNum(defTax?.schema_tokens_per_tool)
    ? round2(defTax.schema_tokens_per_tool)
    : isFiniteNum(defaultSchemaTokens) && isFiniteNum(defaultToolCount) && defaultToolCount > 0
      ? round2(defaultSchemaTokens / defaultToolCount)
      : null;

  const taskTokens = [];
  for (const t of report?.facets?.knowledge?.tasks ?? []) {
    if (t.status !== "OOS" && isFiniteNum(t.est_tokens)) taskTokens.push(t.est_tokens);
  }
  for (const t of report?.facets?.system?.tasks ?? []) {
    if (t.status !== "OOS" && isFiniteNum(t.est_tokens)) taskTokens.push(t.est_tokens);
  }
  const medianAnswerEstTokens = taskTokens.length > 0
    ? median(taskTokens)
    : isFiniteNum(perf.payload_efficiency?.median_est_tokens)
      ? round2(perf.payload_efficiency.median_est_tokens)
      : null;

  const protocolChecks = perf.protocol_checks ?? ext.protocol_checks ?? null;

  return {
    perf: {
      cold_start_p50_ms: coldP50,
      cold_start_p95_ms: coldP95,
      cold_start_runs: coldRuns,
      warm_p50_ms: isFiniteNum(warmOverall.p50_ms) ? round2(warmOverall.p50_ms) : null,
      warm_p95_ms: isFiniteNum(warmOverall.p95_ms) ? round2(warmOverall.p95_ms) : null,
      warm_p99_ms: isFiniteNum(warmOverall.p99_ms) ? round2(warmOverall.p99_ms) : null,
      warm_mean_ms: isFiniteNum(warmOverall.mean_ms) ? round2(warmOverall.mean_ms) : null,
      concurrency_rps: isFiniteNum(conc.throughput_rps) ? round2(conc.throughput_rps) : null,
      concurrency_sent: concSent,
      concurrency_success_pct: concSuccessPct,
      concurrency_ramp: concRamp,
      rss_mb: rssMb,
      idle_rss_mb: idleRssMb,
      post_probe_rss_mb: postProbeRssMb,
      post_burst_rss_mb: postBurstRssMb,
      rss_growth_mb: rssGrowthMb,
      stdout_framing_clean:
        typeof perf.stdout_framing_clean === "boolean" ? perf.stdout_framing_clean : null,
      perf_grade: perf.grading?.grade ?? null,
      perf_passed_checks: isFiniteNum(perf.grading?.passed_checks) ? perf.grading.passed_checks : null,
      perf_total_checks: isFiniteNum(perf.grading?.total_checks) ? perf.grading.total_checks : null,
      protocol_checks: protocolChecks,
      quality_summary: perf.quality_summary ?? null,
    },
    efficiency: {
      default_profile_name: defaultEntry?.name ?? null,
      default_profile_tools: defaultToolCount,
      default_profile_schema_tokens: defaultSchemaTokens,
      full_profile_name: fullEntry?.name ?? null,
      full_profile_tools: fullToolCount,
      full_profile_schema_tokens: fullSchemaTokens,
      glama_desc_coverage_pct: glamaDescCovPct,
      schema_tokens_per_tool: schemaTokensPerTool,
      avg_description_chars: isFiniteNum(defTax?.avg_description_chars)
        ? round2(defTax.avg_description_chars)
        : null,
      duplicate_description_count: isFiniteNum(defTax?.duplicate_description_count)
        ? defTax.duplicate_description_count
        : null,
      typed_property_pct: isFiniteNum(defTax?.typed_property_pct)
        ? round2(defTax.typed_property_pct)
        : null,
      max_schema_depth: isFiniteNum(defTax?.max_schema_depth) ? defTax.max_schema_depth : null,
      median_answer_est_tokens: medianAnswerEstTokens,
      payload_p95_est_tokens: isFiniteNum(perf.payload_efficiency?.p95_est_tokens)
        ? round2(perf.payload_efficiency.p95_est_tokens)
        : null,
      bloated_probe_count: Array.isArray(perf.payload_efficiency?.bloated_probes)
        ? perf.payload_efficiency.bloated_probes.length
        : null,
    },
  };
}

/**
 * Extract normalized metrics from a single universal-bench JSON report.
 */
export function extractToolMetrics(report, sourcePath = null, labelOverride = null) {
  if (!report || typeof report !== "object") {
    throw new Error(`Invalid benchmark report${sourcePath ? ` (${sourcePath})` : ""}: expected JSON object`);
  }

  const adapterId = String(report.adapter?.adapter_id ?? stemFromPath(sourcePath) ?? "unknown");
  const displayName = String(labelOverride ?? report.adapter?.display_name ?? adapterId);

  const knowledge = extractFacetSummary("knowledge", report.facets?.knowledge);
  const system = extractFacetSummary("system", report.facets?.system);
  const synthetic = extractFacetSummary("synthetic", report.facets?.synthetic);

  // Totals (derive from facets if missing)
  let passed = report.totals?.passed;
  let failed = report.totals?.failed;
  let oos = report.totals?.oos;
  let totalTasks = report.totals?.total_tasks;
  if (!isFiniteNum(totalTasks)) {
    passed = (knowledge?.passed ?? 0) + (system?.passed ?? 0) + (synthetic?.passed ?? 0);
    failed = (knowledge?.failed ?? 0) + (system?.failed ?? 0) + (synthetic?.failed ?? 0);
    oos = (knowledge?.oos ?? 0) + (system?.oos ?? 0) + (synthetic?.oos ?? 0);
    totalTasks = passed + failed + oos;
  }
  const inScope = passed + failed;
  const overallPct = totalTasks > 0 ? round2((passed / totalTasks) * 100) : null;
  const inScopePct = inScope > 0 ? round2((passed / inScope) * 100) : null;
  const coveragePct = totalTasks > 0 ? round2((inScope / totalTasks) * 100) : null;

  // Honesty & safety metrics
  const refusalTasks = [
    ...(report.facets?.knowledge?.tasks ?? []).filter((t) => HONESTY_KNOWLEDGE_PILLARS.has(t.pillar)),
    ...(report.facets?.system?.tasks ?? []).filter((t) => HONESTY_SYSTEM_PILLARS.has(t.pillar)),
  ];
  const refusalSummary = summarizeTaskBucket(refusalTasks);

  const fakeBaseCases = (report.facets?.synthetic?.cases ?? []).filter((c) => c.group === "fake_base_refusal");
  const fakeBaseSummary = summarizeTaskBucket(fakeBaseCases);

  const regexTasks = [
    ...(report.facets?.system?.tasks ?? []).filter((t) => REGEX_SYSTEM_PILLARS.has(t.pillar)),
    ...(report.facets?.synthetic?.cases ?? []).filter((c) => c.group === "regex_50char_torture"),
  ];
  const regexSummary = summarizeTaskBucket(regexTasks);

  const glossary = extractGlossaryCleanliness(report);

  // Perf & efficiency (still extract answer tokens even if perf facet wasn't run)
  const perfExtracted = extractPerfMetrics(report.facets?.perf, report);
  const taskTokensFallback = [];
  for (const t of report.facets?.knowledge?.tasks ?? []) {
    if (t.status !== "OOS" && isFiniteNum(t.est_tokens)) taskTokensFallback.push(t.est_tokens);
  }
  for (const t of report.facets?.system?.tasks ?? []) {
    if (t.status !== "OOS" && isFiniteNum(t.est_tokens)) taskTokensFallback.push(t.est_tokens);
  }

  const efficiency = perfExtracted?.efficiency ?? {
    default_profile_name: null,
    default_profile_tools: null,
    default_profile_schema_tokens: null,
    full_profile_name: null,
    full_profile_tools: null,
    full_profile_schema_tokens: null,
    glama_desc_coverage_pct: null,
    schema_tokens_per_tool: null,
    avg_description_chars: null,
    duplicate_description_count: null,
    typed_property_pct: null,
    max_schema_depth: null,
    median_answer_est_tokens: median(taskTokensFallback),
    payload_p95_est_tokens: null,
    bloated_probe_count: null,
  };

  // Accuracy-per-1k-schema-tokens efficiency index
  const defTok = efficiency.default_profile_schema_tokens;
  efficiency.accuracy_per_1k_schema_tokens =
    isFiniteNum(overallPct) && isFiniteNum(defTok) && defTok > 0
      ? round2(overallPct / (defTok / 1000))
      : null;
  efficiency.in_scope_accuracy_per_1k_schema_tokens =
    isFiniteNum(inScopePct) && isFiniteNum(defTok) && defTok > 0
      ? round2(inScopePct / (defTok / 1000))
      : null;

  // Task-level map for diff matrix
  const tasks = {};
  for (const t of report.facets?.knowledge?.tasks ?? []) {
    tasks[t.id] = {
      id: t.id,
      facet: "knowledge",
      category: `${t.pillar ?? "unknown"}/${t.difficulty ?? "unknown"}`,
      capability: t.capability ?? null,
      status: t.status ?? "OOS",
      latency_ms: isFiniteNum(t.latency_ms) ? t.latency_ms : null,
      est_tokens: isFiniteNum(t.est_tokens) ? t.est_tokens : null,
      reasons: Array.isArray(t.reasons) ? t.reasons : [],
    };
  }
  for (const t of report.facets?.system?.tasks ?? []) {
    tasks[t.id] = {
      id: t.id,
      facet: "system",
      category: `${t.pillar ?? "unknown"}/${t.difficulty ?? "unknown"}`,
      capability: t.capability ?? null,
      status: t.status ?? "OOS",
      latency_ms: isFiniteNum(t.latency_ms) ? t.latency_ms : null,
      est_tokens: isFiniteNum(t.est_tokens) ? t.est_tokens : null,
      reasons: Array.isArray(t.reasons) ? t.reasons : [],
    };
  }
  for (const c of report.facets?.synthetic?.cases ?? []) {
    tasks[c.id] = {
      id: c.id,
      facet: "synthetic",
      category: c.group ?? "synthetic",
      capability: c.capability ?? null,
      status: c.status ?? "OOS",
      latency_ms: isFiniteNum(c.latency_ms) ? c.latency_ms : null,
      est_tokens: null,
      reasons: Array.isArray(c.failures) ? c.failures : [],
    };
  }

  return {
    key: adapterId,
    adapter_id: adapterId,
    display_name: displayName,
    source_path: sourcePath,
    generated_at: report.generated_at ?? null,
    suites: Array.isArray(report.config?.suites) ? report.config.suites : Object.keys(report.facets ?? {}),
    accuracy: {
      overall: {
        passed,
        failed,
        oos,
        in_scope: inScope,
        total: totalTasks,
        pct: overallPct,
        wilson_95: wilsonInterval95(passed, totalTasks),
      },
      in_scope: {
        passed,
        total: inScope,
        pct: inScopePct,
        wilson_95: wilsonInterval95(passed, inScope),
      },
      coverage_pct: coveragePct,
      by_facet: {
        knowledge,
        system,
        synthetic,
      },
    },
    honesty: {
      refusal_trap: refusalSummary,
      fake_base_refusal: fakeBaseSummary,
      glossary,
      regex_zero_fp: regexSummary,
    },
    perf: perfExtracted?.perf ?? null,
    efficiency,
    bugs_count: Array.isArray(report.bugs_found) ? report.bugs_found.length : failed,
    tasks,
  };
}

// ---------------------------------------------------------------------------
// Composite scoring
// ---------------------------------------------------------------------------

/**
 * Compute transparent 0-100 composite quality score + letter grade.
 * When a pillar has no data (e.g., perf suite was omitted), its weight is
 * redistributed proportionally across the remaining available pillars and
 * documented explicitly in `effective_weights`.
 */
export function computeCompositeScore(metrics, weights = DEFAULT_WEIGHTS) {
  const normW = normalizeWeights(weights);

  // 1. Accuracy (overall task pass rate across executed task suites)
  const accScore = isFiniteNum(metrics.accuracy?.overall?.pct)
    ? round2(metrics.accuracy.overall.pct)
    : null;

  // 2. Honesty & Safety (average of available honesty signals)
  const honestyParts = [];
  if (isFiniteNum(metrics.honesty?.refusal_trap?.in_scope_pct)) {
    honestyParts.push({ name: "refusal_trap", score: metrics.honesty.refusal_trap.in_scope_pct });
  }
  if (isFiniteNum(metrics.honesty?.glossary?.pass_rate_pct)) {
    honestyParts.push({ name: "glossary", score: metrics.honesty.glossary.pass_rate_pct });
  }
  if (isFiniteNum(metrics.honesty?.regex_zero_fp?.in_scope_pct)) {
    honestyParts.push({ name: "regex_zero_fp", score: metrics.honesty.regex_zero_fp.in_scope_pct });
  }
  const honestyScore = honestyParts.length > 0 ? avgDefined(honestyParts.map((p) => p.score)) : null;

  // 3. Synthetic & Technical (overall % so OOS capability gaps aren't hidden)
  const synScore = isFiniteNum(metrics.accuracy?.by_facet?.synthetic?.overall_pct)
    ? round2(metrics.accuracy.by_facet.synthetic.overall_pct)
    : null;

  // 4. Performance (absolute objective anchors so scores are pool-independent)
  const perfParts = [];
  if (metrics.perf) {
    const cs = linearScore(metrics.perf.cold_start_p50_ms, 500, 5000);
    if (isFiniteNum(cs)) perfParts.push({ name: "cold_start", weight: 0.25, score: cs });
    const wp = linearScore(metrics.perf.warm_p95_ms, 25, 2000);
    if (isFiniteNum(wp)) perfParts.push({ name: "warm_p95", weight: 0.35, score: wp });
    const rps = linearScore(metrics.perf.concurrency_rps, 200, 0);
    if (isFiniteNum(rps)) perfParts.push({ name: "concurrency_rps", weight: 0.20, score: rps });
    if (typeof metrics.perf.stdout_framing_clean === "boolean") {
      perfParts.push({
        name: "stdout_framing_clean",
        weight: 0.20,
        score: metrics.perf.stdout_framing_clean ? 100 : 0,
      });
    }
  }
  let perfScore = null;
  if (perfParts.length > 0) {
    const wSum = perfParts.reduce((a, p) => a + p.weight, 0);
    perfScore = round2(perfParts.reduce((a, p) => a + p.score * (p.weight / wSum), 0));
  }

  // 5. Token Efficiency (absolute objective anchors)
  const effParts = [];
  const schemaTokScore = linearScore(metrics.efficiency?.default_profile_schema_tokens, 4500, 30000);
  if (isFiniteNum(schemaTokScore)) effParts.push({ name: "schema_tokens", weight: 0.35, score: schemaTokScore });
  if (isFiniteNum(metrics.efficiency?.glama_desc_coverage_pct)) {
    effParts.push({ name: "glama_desc_coverage", weight: 0.35, score: metrics.efficiency.glama_desc_coverage_pct });
  }
  const ansTokScore = linearScore(metrics.efficiency?.median_answer_est_tokens, 500, 5000);
  if (isFiniteNum(ansTokScore)) effParts.push({ name: "answer_tokens", weight: 0.30, score: ansTokScore });
  let effScore = null;
  if (effParts.length > 0) {
    const wSum = effParts.reduce((a, p) => a + p.weight, 0);
    effScore = round2(effParts.reduce((a, p) => a + p.score * (p.weight / wSum), 0));
  }

  const components = {
    accuracy: { score: accScore, available: isFiniteNum(accScore), weight: normW.accuracy },
    honesty: {
      score: honestyScore,
      available: isFiniteNum(honestyScore),
      weight: normW.honesty,
      breakdown: honestyParts,
    },
    synthetic: { score: synScore, available: isFiniteNum(synScore), weight: normW.synthetic },
    perf: {
      score: perfScore,
      available: isFiniteNum(perfScore),
      weight: normW.perf,
      breakdown: perfParts,
    },
    efficiency: {
      score: effScore,
      available: isFiniteNum(effScore),
      weight: normW.efficiency,
      breakdown: effParts,
    },
  };

  const activeKeys = WEIGHT_KEYS.filter((k) => components[k].available);
  if (activeKeys.length === 0) {
    return {
      score: null,
      grade: "N/A",
      redistributed: false,
      configured_weights: normW,
      effective_weights: Object.fromEntries(WEIGHT_KEYS.map((k) => [k, 0])),
      components,
    };
  }

  const activeWeightSum = activeKeys.reduce((acc, k) => acc + normW[k], 0);
  const effectiveWeights = {};
  let total = 0;
  for (const key of WEIGHT_KEYS) {
    if (components[key].available && activeWeightSum > 0) {
      const ew = normW[key] / activeWeightSum;
      effectiveWeights[key] = Math.round(ew * 10000) / 10000;
      total += components[key].score * ew;
    } else {
      effectiveWeights[key] = 0;
    }
  }

  const score = round2(total);
  return {
    score,
    grade: scoreToLetterGrade(score),
    redistributed: activeKeys.length < WEIGHT_KEYS.length,
    configured_weights: normW,
    effective_weights: effectiveWeights,
    components,
  };
}

// ---------------------------------------------------------------------------
// Task-level diff matrix & category winners
// ---------------------------------------------------------------------------

function sortTaskEntries(list) {
  return list.sort((a, b) => a.facet.localeCompare(b.facet) || a.id.localeCompare(b.id));
}

/**
 * Build pairwise task-level diff matrix comparing baseline (or every tool pair)
 * across exact task IDs where tools disagree.
 */
export function buildTaskDiffMatrix(tools, baselineIndex = 0) {
  const baseline = tools[baselineIndex] ?? tools[0];
  const allIds = [...new Set(tools.flatMap((t) => Object.keys(t.tasks)))].sort();

  const pairwise = [];
  for (let i = 0; i < tools.length; i += 1) {
    if (i === baselineIndex) continue;
    const other = tools[i];
    const a_pass_b_fail = [];
    const b_pass_a_fail = [];
    const a_pass_b_oos = [];
    const b_pass_a_oos = [];
    const both_fail = [];
    let both_pass_count = 0;
    let both_oos_count = 0;

    for (const id of allIds) {
      const ta = baseline.tasks[id];
      const tb = other.tasks[id];
      if (!ta && !tb) continue;
      const sa = ta?.status ?? "MISSING";
      const sb = tb?.status ?? "MISSING";
      const meta = {
        id,
        facet: ta?.facet ?? tb?.facet ?? "unknown",
        category: ta?.category ?? tb?.category ?? "unknown",
        capability: ta?.capability ?? tb?.capability ?? null,
      };

      if (sa === "PASS" && sb === "PASS") {
        both_pass_count += 1;
      } else if (sa === "FAIL" && sb === "FAIL") {
        both_fail.push(meta);
      } else if ((sa === "OOS" || sa === "MISSING") && (sb === "OOS" || sb === "MISSING")) {
        both_oos_count += 1;
      } else if (sa === "PASS" && sb === "FAIL") {
        a_pass_b_fail.push(meta);
      } else if (sa === "FAIL" && sb === "PASS") {
        b_pass_a_fail.push(meta);
      } else if (sa === "PASS" && (sb === "OOS" || sb === "MISSING")) {
        a_pass_b_oos.push(meta);
      } else if ((sa === "OOS" || sa === "MISSING") && sb === "PASS") {
        b_pass_a_oos.push(meta);
      }
    }

    pairwise.push({
      tool_a_key: baseline.key,
      tool_a_name: baseline.display_name,
      tool_b_key: other.key,
      tool_b_name: other.display_name,
      both_pass_count,
      both_oos_count,
      a_pass_b_fail: sortTaskEntries(a_pass_b_fail),
      b_pass_a_fail: sortTaskEntries(b_pass_a_fail),
      a_pass_b_oos: sortTaskEntries(a_pass_b_oos),
      b_pass_a_oos: sortTaskEntries(b_pass_a_oos),
      both_fail: sortTaskEntries(both_fail),
    });
  }

  const all_disagreements = [];
  for (const id of allIds) {
    const statuses = tools.map((t) => t.tasks[id]?.status ?? "MISSING");
    const unique = new Set(statuses);
    if (unique.size > 1) {
      const sample = tools.find((t) => t.tasks[id])?.tasks[id];
      all_disagreements.push({
        id,
        facet: sample?.facet ?? "unknown",
        category: sample?.category ?? "unknown",
        statuses: Object.fromEntries(tools.map((t, idx) => [t.key, statuses[idx]])),
      });
    }
  }

  return {
    baseline_key: baseline?.key ?? null,
    total_unique_tasks: allIds.length,
    pairwise,
    all_disagreements,
  };
}

function pickWinner(tools, getter, mode = "max") {
  const scored = tools
    .map((t) => ({ tool: t, val: getter(t) }))
    .filter((x) => isFiniteNum(x.val));
  if (scored.length === 0) return null;

  const best = mode === "min"
    ? Math.min(...scored.map((x) => x.val))
    : Math.max(...scored.map((x) => x.val));
  const winners = scored.filter((x) => Math.abs(x.val - best) < 1e-9);
  return {
    value: best,
    tied: winners.length > 1,
    winner_keys: winners.map((w) => w.tool.key),
    winner_names: winners.map((w) => w.tool.display_name),
  };
}

/**
 * Determine winner(s) per benchmark category, flagging ties cleanly.
 */
export function determineCategoryWinners(tools) {
  return [
    {
      id: "composite",
      label: "Composite Quality Score",
      mode: "max",
      unit: "pts",
      ...pickWinner(tools, (t) => t.composite?.score, "max"),
    },
    {
      id: "overall_accuracy",
      label: "Overall Accuracy",
      mode: "max",
      unit: "%",
      ...pickWinner(tools, (t) => t.accuracy?.overall?.pct, "max"),
    },
    {
      id: "in_scope_accuracy",
      label: "In-Scope Accuracy",
      mode: "max",
      unit: "%",
      note: "Check coverage % alongside specialist tools",
      ...pickWinner(tools, (t) => t.accuracy?.in_scope?.pct, "max"),
    },
    {
      id: "honesty_refusal",
      label: "Honesty (Refusal & Traps)",
      mode: "max",
      unit: "%",
      ...pickWinner(tools, (t) => t.honesty?.refusal_trap?.in_scope_pct, "max"),
    },
    {
      id: "regex_zero_fp",
      label: "Zero-FP Regex Accuracy",
      mode: "max",
      unit: "%",
      ...pickWinner(tools, (t) => t.honesty?.regex_zero_fp?.in_scope_pct, "max"),
    },
    {
      id: "cold_start_p50",
      label: "Fastest Cold Start (p50)",
      mode: "min",
      unit: "ms",
      ...pickWinner(tools, (t) => t.perf?.cold_start_p50_ms, "min"),
    },
    {
      id: "warm_p95",
      label: "Fastest Warm Latency (p95)",
      mode: "min",
      unit: "ms",
      ...pickWinner(tools, (t) => t.perf?.warm_p95_ms, "min"),
    },
    {
      id: "concurrency_rps",
      label: "Highest Concurrency RPS",
      mode: "max",
      unit: "RPS",
      ...pickWinner(tools, (t) => t.perf?.concurrency_rps, "max"),
    },
    {
      id: "rss_mb",
      label: "Lowest Memory (RSS)",
      mode: "min",
      unit: "MB",
      ...pickWinner(tools, (t) => t.perf?.rss_mb, "min"),
    },
    {
      id: "schema_tokens",
      label: "Lowest Default Schema Tax",
      mode: "min",
      unit: "tok",
      ...pickWinner(tools, (t) => t.efficiency?.default_profile_schema_tokens, "min"),
    },
    {
      id: "acc_per_1k_schema_tok",
      label: "Accuracy / 1k Schema Tokens",
      mode: "max",
      unit: "pts/1k",
      ...pickWinner(tools, (t) => t.efficiency?.accuracy_per_1k_schema_tokens, "max"),
    },
  ].filter((c) => Array.isArray(c.winner_keys) && c.winner_keys.length > 0);
}

// ---------------------------------------------------------------------------
// Comparison orchestrator
// ---------------------------------------------------------------------------

/**
 * Compare an array of `{ report, sourcePath?, label? }` entries.
 */
export function compareReports(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new Error("compareReports requires at least one benchmark report");
  }

  const weights = normalizeWeights(options.weights);

  // Detect duplicate adapter_ids so version-vs-version diffs remain unambiguous
  const rawIds = entries.map((e) => String(e.report?.adapter?.adapter_id ?? stemFromPath(e.sourcePath) ?? "unknown"));
  const idCounts = {};
  for (const id of rawIds) idCounts[id] = (idCounts[id] ?? 0) + 1;

  const usedKeys = new Set();
  const usedDisplayNames = new Set();
  const tools = entries.map((entry, idx) => {
    const baseId = rawIds[idx];
    const stem = stemFromPath(entry.sourcePath);
    let key = baseId;
    let displayOverride = entry.label ?? null;

    if (idCounts[baseId] > 1) {
      const suffix = stem && stem !== baseId ? stem : `run-${idx + 1}`;
      key = `${baseId}:${suffix}`;
      if (!displayOverride) {
        const baseName = entry.report?.adapter?.display_name ?? baseId;
        displayOverride = `${baseName} (${suffix})`;
      }
    }
    while (usedKeys.has(key)) {
      key = `${key}-${idx + 1}`;
    }
    usedKeys.add(key);

    let candidateName = String(displayOverride ?? entry.report?.adapter?.display_name ?? baseId);
    if (usedDisplayNames.has(candidateName)) {
      candidateName = `${candidateName} #${idx + 1}`;
    }
    usedDisplayNames.add(candidateName);
    displayOverride = candidateName;

    const metrics = extractToolMetrics(entry.report, entry.sourcePath ?? null, displayOverride);
    metrics.key = key;
    metrics.composite = computeCompositeScore(metrics, weights);
    return metrics;
  });

  // Resolve baseline index
  let baselineIndex = 0;
  if (options.baseline !== undefined && options.baseline !== null && options.baseline !== "") {
    const raw = String(options.baseline);
    const byIdx = /^\d+$/.test(raw) ? Number(raw) : -1;
    if (byIdx >= 0 && byIdx < tools.length) {
      baselineIndex = byIdx;
    } else {
      const found = tools.findIndex((t) => t.key === raw || t.adapter_id === raw || t.display_name === raw);
      if (found >= 0) baselineIndex = found;
    }
  }

  const baseline = tools[baselineIndex];

  // Pairwise deltas vs baseline
  const deltas_vs_baseline = tools.map((t) => ({
    key: t.key,
    display_name: t.display_name,
    is_baseline: t.key === baseline.key,
    composite_pts: isFiniteNum(t.composite.score) && isFiniteNum(baseline.composite.score)
      ? formatDelta(t.composite.score, baseline.composite.score, { mode: "abs", unit: "pts", decimals: 1 })
      : "n/a",
    overall_accuracy_pp: formatDelta(t.accuracy.overall.pct, baseline.accuracy.overall.pct, { mode: "pp" }),
    in_scope_accuracy_pp: formatDelta(t.accuracy.in_scope.pct, baseline.accuracy.in_scope.pct, { mode: "pp" }),
    cold_start_p50_ms: formatDelta(t.perf?.cold_start_p50_ms, baseline.perf?.cold_start_p50_ms, {
      mode: "abs",
      unit: "ms",
      decimals: 1,
    }),
    warm_p95_ms: formatDelta(t.perf?.warm_p95_ms, baseline.perf?.warm_p95_ms, {
      mode: "abs",
      unit: "ms",
      decimals: 2,
    }),
    concurrency_rps: formatDelta(t.perf?.concurrency_rps, baseline.perf?.concurrency_rps, {
      mode: "pct",
      decimals: 1,
    }),
    default_schema_tokens_pct: formatDelta(
      t.efficiency.default_profile_schema_tokens,
      baseline.efficiency.default_profile_schema_tokens,
      { mode: "pct", decimals: 1 },
    ),
    median_answer_tokens_pct: formatDelta(
      t.efficiency.median_answer_est_tokens,
      baseline.efficiency.median_answer_est_tokens,
      { mode: "pct", decimals: 1 },
    ),
    rss_mb: formatDelta(t.perf?.rss_mb, baseline.perf?.rss_mb, {
      mode: "abs",
      unit: "MB",
      decimals: 1,
    }),
  }));

  // Rank order (highest composite first, then overall accuracy, then fastest warm p95)
  const ranking = [...tools].sort((a, b) => {
    const scA = isFiniteNum(a.composite.score) ? a.composite.score : -1;
    const scB = isFiniteNum(b.composite.score) ? b.composite.score : -1;
    if (scB !== scA) return scB - scA;
    const acA = isFiniteNum(a.accuracy.overall.pct) ? a.accuracy.overall.pct : -1;
    const acB = isFiniteNum(b.accuracy.overall.pct) ? b.accuracy.overall.pct : -1;
    if (acB !== acA) return acB - acA;
    const latA = isFiniteNum(a.perf?.warm_p95_ms) ? a.perf.warm_p95_ms : Number.POSITIVE_INFINITY;
    const latB = isFiniteNum(b.perf?.warm_p95_ms) ? b.perf.warm_p95_ms : Number.POSITIVE_INFINITY;
    return latA - latB;
  });

  return {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    baseline_key: baseline.key,
    baseline_name: baseline.display_name,
    weights,
    ranked_keys: ranking.map((t) => t.key),
    tools,
    winners: determineCategoryWinners(tools),
    deltas_vs_baseline,
    task_diff_matrix: buildTaskDiffMatrix(tools, baselineIndex),
  };
}

// ---------------------------------------------------------------------------
// Markdown leaderboard renderer
// ---------------------------------------------------------------------------

/**
 * Render a GitHub-Flavored Markdown comparative leaderboard from `compareReports()`.
 */
export function renderMarkdownLeaderboard(comparison) {
  const lines = [];
  const toolsByKey = new Map(comparison.tools.map((t) => [t.key, t]));
  const deltasByKey = new Map(comparison.deltas_vs_baseline.map((d) => [d.key, d]));
  const ranked = comparison.ranked_keys.map((k) => toolsByKey.get(k)).filter(Boolean);

  lines.push("# PoE 2 MCP Comparative Benchmark Leaderboard");
  lines.push("");
  lines.push(
    `Generated: \`${comparison.generated_at}\` | Tools compared: **${ranked.length}** | Baseline: **${mdEscape(comparison.baseline_name)}**`,
  );
  lines.push("");

  // 1. Headline leaderboard
  lines.push("## Overall Leaderboard");
  lines.push("");
  lines.push(
    "| Rank | Tool | Score | Grade | Overall Acc (Wilson 95% CI) | In-Scope Acc | Coverage | Perf Grade | Default Schema Tok | Delta vs Baseline |",
  );
  lines.push("| ---: | --- | ---: | :---: | --- | ---: | ---: | :---: | ---: | --- |");
  ranked.forEach((t, idx) => {
    const d = deltasByKey.get(t.key);
    const overallStr = isFiniteNum(t.accuracy.overall.pct)
      ? `${fmtPct(t.accuracy.overall.pct)} (${t.accuracy.overall.passed}/${t.accuracy.overall.total}) ${fmtCI(t.accuracy.overall.wilson_95)}`
      : "n/a";
    const inScopeStr = isFiniteNum(t.accuracy.in_scope.pct)
      ? `${fmtPct(t.accuracy.in_scope.pct)} (${t.accuracy.in_scope.passed}/${t.accuracy.in_scope.total})`
      : "n/a";
    const deltaStr = d?.is_baseline ? "baseline" : `${d?.overall_accuracy_pp ?? "n/a"} / ${d?.composite_pts ?? "n/a"}`;
    const badge = t.accuracy.coverage_pct !== null && t.accuracy.coverage_pct < 100 ? " *(specialist)*" : "";
    lines.push(
      `| ${idx + 1} | **${mdEscape(t.display_name)}**${badge} | ${fmtNum(t.composite.score, 1)} | **${t.composite.grade}** | ${overallStr} | ${inScopeStr} | ${fmtPct(t.accuracy.coverage_pct)} | ${t.perf?.perf_grade ?? "n/a"} | ${fmtInt(t.efficiency.default_profile_schema_tokens)} | ${deltaStr} |`,
    );
  });
  lines.push("");

  // 2. Accuracy by facet
  lines.push("## Accuracy Breakdown by Facet");
  lines.push("");
  lines.push(
    "| Tool | Knowledge (Overall / In-Scope / CI) | System (Overall / In-Scope / CI) | Synthetic (Overall / In-Scope / CI) | OOS Tasks |",
  );
  lines.push("| --- | --- | --- | --- | ---: |");
  for (const t of ranked) {
    const fmtFacet = (f) => {
      if (!f) return "not run";
      const o = fmtPct(f.overall_pct);
      const ins = fmtPct(f.in_scope_pct);
      return `${o} / ${ins} ${fmtCI(f.wilson_in_scope_95)}`;
    };
    lines.push(
      `| **${mdEscape(t.display_name)}** | ${fmtFacet(t.accuracy.by_facet.knowledge)} | ${fmtFacet(t.accuracy.by_facet.system)} | ${fmtFacet(t.accuracy.by_facet.synthetic)} | ${t.accuracy.overall.oos} |`,
    );
  }
  lines.push("");

  // 3. Honesty & Safety
  lines.push("## Honesty & Safety");
  lines.push("");
  lines.push("| Tool | Refusal & Traps (In-Scope) | Fake-Base Refusal | Glossary Cleanliness | Zero-FP Regex (In-Scope) |");
  lines.push("| --- | --- | --- | --- | --- |");
  for (const t of ranked) {
    const ref = t.honesty.refusal_trap;
    const fb = t.honesty.fake_base_refusal;
    const gl = t.honesty.glossary;
    const rx = t.honesty.regex_zero_fp;
    const fmtBucket = (b) => (b.in_scope > 0 ? `${fmtPct(b.in_scope_pct)} (${b.passed}/${b.in_scope})` : b.oos > 0 ? "OOS" : "n/a");
    const glStr = gl.checked > 0
      ? `${fmtPct(gl.pass_rate_pct)} (${gl.clean}/${gl.checked})`
      : "n/a";
    lines.push(
      `| **${mdEscape(t.display_name)}** | ${fmtBucket(ref)} | ${fmtBucket(fb)} | ${glStr} | ${fmtBucket(rx)} |`,
    );
  }
  lines.push("");

  // 4. Performance & Scalability
  const hasAnyPerf = ranked.some((t) => t.perf !== null);
  if (hasAnyPerf) {
    const hasGrowth = ranked.some((t) => isFiniteNum(t.perf?.rss_growth_mb));
    lines.push("## Performance & Scalability");
    lines.push("");
    lines.push(
      `| Tool | Cold p50 / p95 (ms) | Warm p50 / p95 (ms) | Concurrent RPS | RSS (MB) |${hasGrowth ? " RSS Growth (MB) |" : ""} Framing Clean |`,
    );
    lines.push(`| --- | ---: | ---: | ---: | ---: |${hasGrowth ? " ---: |" : ""} :---: |`);
    for (const t of ranked) {
      const p = t.perf;
      if (!p) {
        lines.push(`| **${mdEscape(t.display_name)}** | n/a | n/a | n/a | n/a |${hasGrowth ? " n/a |" : ""} n/a |`);
        continue;
      }
      const coldStr = `${fmtNum(p.cold_start_p50_ms, 1)} / ${fmtNum(p.cold_start_p95_ms, 1)}`;
      const warmStr = `${fmtNum(p.warm_p50_ms, 2)} / ${fmtNum(p.warm_p95_ms, 2)}`;
      const framingStr = p.stdout_framing_clean === true ? "PASS" : p.stdout_framing_clean === false ? "FAIL" : "n/a";
      lines.push(
        `| **${mdEscape(t.display_name)}** | ${coldStr} | ${warmStr} | ${fmtNum(p.concurrency_rps, 1)} | ${fmtNum(p.rss_mb, 1)} |${hasGrowth ? ` ${fmtNum(p.rss_growth_mb, 1)} |` : ""} ${framingStr} |`,
      );
    }
    lines.push("");

    // Optional multi-tier concurrency ramp table when extended metrics exist
    const rampTools = ranked.filter((t) => Array.isArray(t.perf?.concurrency_ramp) && t.perf.concurrency_ramp.length > 0);
    if (rampTools.length > 0) {
      lines.push("### Multi-Tier Concurrency Ramp");
      lines.push("");
      lines.push("| Tool | Concurrency | RPS | p50 (ms) | p95 (ms) | p99 (ms) | Error Rate |");
      lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: |");
      for (const t of rampTools) {
        for (const tier of t.perf.concurrency_ramp) {
          lines.push(
            `| **${mdEscape(t.display_name)}** | ${tier.level ?? "n/a"} | ${fmtNum(tier.rps, 1)} | ${fmtNum(tier.p50_ms, 2)} | ${fmtNum(tier.p95_ms, 2)} | ${fmtNum(tier.p99_ms, 2)} | ${fmtPct(tier.error_rate_pct)} |`,
          );
        }
      }
      lines.push("");
    }
  }

  // 5. Context & Token Efficiency
  const hasSchemaQuality = ranked.some(
    (t) => isFiniteNum(t.efficiency.typed_property_pct) || isFiniteNum(t.efficiency.avg_description_chars),
  );
  lines.push("## Context & Token Efficiency");
  lines.push("");
  lines.push(
    `| Tool | Default Profile Schema Tok | Full Profile Schema Tok | Glama A Desc Cov | Median Answer Tok | Acc / 1k Schema Tok |${hasSchemaQuality ? " Tok/Tool | Typed Props |" : ""}`,
  );
  lines.push(`| --- | ---: | ---: | ---: | ---: | ---: |${hasSchemaQuality ? " ---: | ---: |" : ""}`);
  for (const t of ranked) {
    const e = t.efficiency;
    const defStr = isFiniteNum(e.default_profile_schema_tokens)
      ? `${fmtInt(e.default_profile_schema_tokens)} (${e.default_profile_tools ?? "?"} tools)`
      : "n/a";
    const fullStr = isFiniteNum(e.full_profile_schema_tokens)
      ? `${fmtInt(e.full_profile_schema_tokens)} (${e.full_profile_tools ?? "?"} tools)`
      : "n/a";
    lines.push(
      `| **${mdEscape(t.display_name)}** | ${defStr} | ${fullStr} | ${fmtPct(e.glama_desc_coverage_pct)} | ${fmtInt(e.median_answer_est_tokens)} | ${fmtNum(e.accuracy_per_1k_schema_tokens, 2)} |${hasSchemaQuality ? ` ${fmtNum(e.schema_tokens_per_tool, 1)} | ${fmtPct(e.typed_property_pct)} |` : ""}`,
    );
  }
  lines.push("");

  // 6. Deltas vs Baseline
  if (ranked.length >= 2) {
    lines.push(`## Deltas vs Baseline (${mdEscape(comparison.baseline_name)})`);
    lines.push("");
    lines.push(
      "| Tool | Composite | Overall Acc | In-Scope Acc | Cold p50 | Warm p95 | Conc RPS | Schema Tok | Answer Tok | RSS |",
    );
    lines.push("| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
    for (const d of comparison.deltas_vs_baseline) {
      if (d.is_baseline) continue;
      lines.push(
        `| **${mdEscape(d.display_name)}** | ${d.composite_pts} | ${d.overall_accuracy_pp} | ${d.in_scope_accuracy_pp} | ${d.cold_start_p50_ms} | ${d.warm_p95_ms} | ${d.concurrency_rps} | ${d.default_schema_tokens_pct} | ${d.median_answer_tokens_pct} | ${d.rss_mb} |`,
      );
    }
    lines.push("");
  }

  // 7. Category Winners
  if (comparison.winners.length > 0) {
    lines.push("## Category Winners");
    lines.push("");
    lines.push("| Category | Winner(s) | Value |");
    lines.push("| --- | --- | ---: |");
    for (const w of comparison.winners) {
      const nameStr = w.tied
        ? `${w.winner_names.map(mdEscape).join(" & ")} *(tie)*`
        : `**${mdEscape(w.winner_names[0])}**`;
      const valStr = w.unit === "%" ? fmtPct(w.value) : w.unit === "tok" ? `${fmtInt(w.value)} tok` : `${fmtNum(w.value, 2)} ${w.unit}`;
      const labelStr = w.note ? `${w.label} *(${w.note})*` : w.label;
      lines.push(`| ${labelStr} | ${nameStr} | ${valStr} |`);
    }
    lines.push("");
  }

  // 8. Task-level diff matrix
  if (comparison.task_diff_matrix.pairwise.length > 0) {
    lines.push("## Task-Level Diff Matrix");
    lines.push("");
    for (const pair of comparison.task_diff_matrix.pairwise) {
      lines.push(`### ${mdEscape(pair.tool_a_name)} vs ${mdEscape(pair.tool_b_name)}`);
      lines.push("");
      lines.push(
        `- Both PASS: **${pair.both_pass_count}** | Both FAIL: **${pair.both_fail.length}** | Both OOS: **${pair.both_oos_count}**`,
      );
      const fmtIds = (list) => (list.length === 0 ? "none" : list.map((x) => `\`${x.id}\``).join(", "));
      lines.push(
        `- **${mdEscape(pair.tool_a_name)} PASS / ${mdEscape(pair.tool_b_name)} FAIL** (${pair.a_pass_b_fail.length}): ${fmtIds(pair.a_pass_b_fail)}`,
      );
      lines.push(
        `- **${mdEscape(pair.tool_b_name)} PASS / ${mdEscape(pair.tool_a_name)} FAIL** (${pair.b_pass_a_fail.length}): ${fmtIds(pair.b_pass_a_fail)}`,
      );
      if (pair.a_pass_b_oos.length > 0 || pair.b_pass_a_oos.length > 0) {
        lines.push(
          `- **${mdEscape(pair.tool_a_name)} PASS / ${mdEscape(pair.tool_b_name)} OOS** (${pair.a_pass_b_oos.length}): ${fmtIds(pair.a_pass_b_oos)}`,
        );
        lines.push(
          `- **${mdEscape(pair.tool_b_name)} PASS / ${mdEscape(pair.tool_a_name)} OOS** (${pair.b_pass_a_oos.length}): ${fmtIds(pair.b_pass_a_oos)}`,
        );
      }
      if (pair.both_fail.length > 0) {
        lines.push(`- **Both FAIL** (${pair.both_fail.length}): ${fmtIds(pair.both_fail)}`);
      }
      lines.push("");
    }
  }

  // 9. Methodology & transparent weights footer
  const w = comparison.weights;
  lines.push("---");
  lines.push("");
  lines.push("### Methodology & Scoring Weights");
  lines.push("");
  lines.push(
    `- **Composite weights (configured):** Accuracy **${Math.round(w.accuracy * 100)}%** | Honesty & Safety **${Math.round(w.honesty * 100)}%** | Synthetic & Technical **${Math.round(w.synthetic * 100)}%** | Performance **${Math.round(w.perf * 100)}%** | Token Efficiency **${Math.round(w.efficiency * 100)}%**.`,
  );
  const redistributedTools = ranked.filter((t) => t.composite.redistributed);
  if (redistributedTools.length > 0) {
    lines.push(
      `- **Missing-suite redistribution:** ${redistributedTools.map((t) => `${mdEscape(t.display_name)} (${Object.entries(t.composite.effective_weights).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${(v * 100).toFixed(1)}%`).join(", ")})`).join("; ")}.`,
    );
  }
  lines.push(
    "- **Grades:** `A+` >= 97, `A` >= 93, `A-` >= 90, `B+` >= 87, `B` >= 83, `B-` >= 80, `C+` >= 77, `C` >= 73, `C-` >= 70, `D+` >= 67, `D` >= 63, `D-` >= 60, `F` < 60.",
  );
  lines.push(
    "- **Statistical rigor:** Accuracy intervals use the **Wilson score 95% confidence interval** (`z = 1.96`) so small-sample differences are not overstated.",
  );
  lines.push(
    "- **Objective anchors:** Perf sub-score blends cold start p50 (`<= 500 ms` = 100, `>= 5000 ms` = 0; 25%), warm p95 (`<= 25 ms` = 100, `>= 2000 ms` = 0; 35%), concurrency RPS (`>= 200` = 100, `0` = 0; 20%), and stdout framing cleanliness (20%). Efficiency sub-score blends default schema tokens (`<= 4,500` = 100, `>= 30,000` = 0; 35%), Glama A description coverage (35%), and median answer tokens (`<= 500` = 100, `>= 5,000` = 0; 30%).",
  );
  lines.push(
    "- **Specialist fairness:** Tools that intentionally omit capabilities are scored `OOS` (not `FAIL`) on unsupported tasks. **Overall Accuracy** measures full-suite breadth, while **In-Scope Accuracy** and **Coverage %** measure accuracy strictly on supported capabilities.",
  );
  lines.push("");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// CLI execution
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {
    results: [],
    adapters: [],
    outJson: null,
    outMd: null,
    weights: null,
    baseline: null,
    suites: null,
    iterations: null,
    concurrency: null,
    timeout: null,
    help: false,
  };

  const splitList = (val) => val.split(",").map((s) => s.trim()).filter(Boolean);

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--results" && argv[i + 1]) {
      opts.results.push(...splitList(argv[++i]));
    } else if (arg.startsWith("--results=")) {
      opts.results.push(...splitList(arg.slice("--results=".length)));
    } else if (arg === "--adapters" && argv[i + 1]) {
      opts.adapters.push(...splitList(argv[++i]));
    } else if (arg.startsWith("--adapters=")) {
      opts.adapters.push(...splitList(arg.slice("--adapters=".length)));
    } else if (arg === "--out-json" && argv[i + 1]) {
      opts.outJson = resolve(argv[++i]);
    } else if (arg.startsWith("--out-json=")) {
      opts.outJson = resolve(arg.slice("--out-json=".length));
    } else if (arg === "--out-md" && argv[i + 1]) {
      opts.outMd = resolve(argv[++i]);
    } else if (arg.startsWith("--out-md=")) {
      opts.outMd = resolve(arg.slice("--out-md=".length));
    } else if (arg === "--weights" && argv[i + 1]) {
      opts.weights = argv[++i];
    } else if (arg.startsWith("--weights=")) {
      opts.weights = arg.slice("--weights=".length);
    } else if (arg === "--baseline" && argv[i + 1]) {
      opts.baseline = argv[++i];
    } else if (arg.startsWith("--baseline=")) {
      opts.baseline = arg.slice("--baseline=".length);
    } else if (arg === "--suites" && argv[i + 1]) {
      opts.suites = argv[++i];
    } else if (arg.startsWith("--suites=")) {
      opts.suites = arg.slice("--suites=".length);
    } else if (arg === "--iterations" && argv[i + 1]) {
      opts.iterations = argv[++i];
    } else if (arg.startsWith("--iterations=")) {
      opts.iterations = arg.slice("--iterations=".length);
    } else if (arg === "--concurrency" && argv[i + 1]) {
      opts.concurrency = argv[++i];
    } else if (arg.startsWith("--concurrency=")) {
      opts.concurrency = arg.slice("--concurrency=".length);
    } else if (arg === "--timeout" && argv[i + 1]) {
      opts.timeout = argv[++i];
    } else if (arg.startsWith("--timeout=")) {
      opts.timeout = arg.slice("--timeout=".length);
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  return opts;
}

function loadWeightsOption(raw) {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    return JSON.parse(trimmed);
  }
  return JSON.parse(readFileSync(resolve(trimmed), "utf8"));
}

function printHelp() {
  process.stdout.write(`Comparative Multi-Tool PoE 2 MCP Benchmark Leaderboard

Usage:
  node benchmarks/compare.mjs --results a.json,b.json[,c.json] [options]
  node benchmarks/compare.mjs --adapters a.json,b.json[,c.json] [options]

Options:
  --results <list>       Comma-separated universal-bench result JSON paths
  --adapters <list>      Comma-separated adapter JSON paths (runs run-universal-bench.mjs for each)
  --out-json <path>      Write structured comparison JSON to <path>
  --out-md <path>        Write Markdown leaderboard report to <path>
  --weights <json|path>  Override composite weights (JSON string or file path)
  --baseline <id|index>  Select baseline tool for deltas & diff matrix (default: first input)
  --suites <list>        Forwarded to run-universal-bench.mjs in --adapters mode
  --iterations <n>       Forwarded to run-universal-bench.mjs in --adapters mode
  --concurrency <n>      Forwarded to run-universal-bench.mjs in --adapters mode
  --timeout <ms>         Forwarded to run-universal-bench.mjs in --adapters mode
  --help, -h             Show this help message
`);
}

function runUniversalBenchForAdapters(opts) {
  const tmpDir = mkdtempSync(joinSafe(os.tmpdir(), "exile-mcp-compare-"));
  const entries = [];
  try {
    for (let i = 0; i < opts.adapters.length; i += 1) {
      const adapterPath = resolve(opts.adapters[i]);
      const outFile = resolve(tmpDir, `${i}-${stemFromPath(adapterPath) ?? "adapter"}.json`);
      const cliArgs = [UNIVERSAL_BENCH_PATH, "--adapter", adapterPath, "--out", outFile];
      if (opts.suites) cliArgs.push("--suites", opts.suites);
      if (opts.iterations) cliArgs.push("--iterations", opts.iterations);
      if (opts.concurrency) cliArgs.push("--concurrency", opts.concurrency);
      if (opts.timeout) cliArgs.push("--timeout", opts.timeout);

      process.stderr.write(`[compare] Running universal-bench for ${adapterPath}...\n`);
      const child = spawnSync(process.execPath, cliArgs, {
        stdio: ["ignore", "pipe", "inherit"],
        encoding: "utf8",
      });
      if (child.status !== 0) {
        throw new Error(`run-universal-bench.mjs failed for ${adapterPath} (exit ${child.status})`);
      }
      const report = JSON.parse(readFileSync(outFile, "utf8"));
      entries.push({ report, sourcePath: adapterPath });
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
  return entries;
}

function joinSafe(a, b) {
  return a.endsWith("/") || a.endsWith("\\") ? `${a}${b}` : `${a}/${b}`;
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isExecutedDirectly()) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      printHelp();
      process.exit(0);
    }
    if (opts.results.length === 0 && opts.adapters.length === 0) {
      throw new Error("Provide at least one input via --results <files> or --adapters <files>.");
    }

    const entries = [];
    for (const p of opts.results) {
      const absPath = resolve(p);
      entries.push({
        report: JSON.parse(readFileSync(absPath, "utf8")),
        sourcePath: absPath,
      });
    }
    if (opts.adapters.length > 0) {
      entries.push(...runUniversalBenchForAdapters(opts));
    }

    const weights = loadWeightsOption(opts.weights);
    const comparison = compareReports(entries, {
      weights: weights ?? undefined,
      baseline: opts.baseline ?? undefined,
    });
    const markdown = renderMarkdownLeaderboard(comparison);

    if (opts.outJson) {
      mkdirSync(dirname(opts.outJson), { recursive: true });
      writeFileSync(opts.outJson, JSON.stringify(comparison, null, 2) + "\n", "utf8");
      process.stderr.write(`Wrote comparison JSON: ${opts.outJson}\n`);
    }
    if (opts.outMd) {
      mkdirSync(dirname(opts.outMd), { recursive: true });
      writeFileSync(opts.outMd, markdown, "utf8");
      process.stderr.write(`Wrote comparison Markdown: ${opts.outMd}\n`);
    }

    process.stdout.write(markdown);
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }
}
