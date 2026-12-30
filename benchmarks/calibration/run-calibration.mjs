#!/usr/bin/env node
/**
 * Brutal, un-gameable real-world calibration benchmark runner for exile-mcp.
 *
 * Pure Node ESM, zero external dependencies. Spawns built `dist/mcp/cli.js --profile full`
 * over stdio MCP (fresh process + isolated temp HOME/cache per case), injects deterministic
 * offline Trade2 / poe2scout / PoB2 engine fixtures via `--import`, and prints an un-inflated
 * Trust Report (JSON + Markdown).
 *
 * Usage:
 *   node benchmarks/calibration/run-calibration.mjs
 *   node benchmarks/calibration/run-calibration.mjs --out-json report.json --out-md report.md
 *   node benchmarks/calibration/run-calibration.mjs --pillar pricing --only price-fixer-bottom-outliers
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..", "..");
const DEFAULT_CORPUS_PATH = join(HERE, "corpus.json");
const CLI_PATH = join(REPO_ROOT, "dist", "mcp", "cli.js");
const PROTOCOL_VERSION = "2026-07-28";
const DEFAULT_TIMEOUT_MS = 30000;
const MOCK_POB_ENGINE_URL = "http://127.0.0.1:19999";

const REMOVED_POE1_ITEMS = [
  "Omen of Corruption",
  "Omen of Recombination",
  "Expedition Recombinator",
  "Orb of Alteration",
  "Orb of Scouring",
  "Orb of Regret",
  "Chromatic Orb",
  "Blessed Orb",
  "Crafting Bench",
];

// Explicit refusal/removal context markers (no over-broad standalone words like "not"/"no").
const REMOVAL_EXEMPT_RE = /\b(removed|disabled|legacy|does not exist|no longer|deprecated|banned|blocked|unavailable|replaced by)\b/i;

function round1(x) {
  return Math.round(x * 10) / 10;
}

function getByPath(obj, pathStr) {
  if (!pathStr) return obj;
  const parts = String(pathStr).split(".");
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      cur = cur[idx];
    } else if (typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, part)) {
      cur = cur[part];
    } else {
      return undefined;
    }
  }
  return cur;
}

const ECHO_INPUT_KEYS = new Set([
  "query",
  "item",
  "item_text",
  "steps",
  "targets",
  "base",
  "ilvl",
  "code_or_xml",
  "changes",
]);

function stripEchoedInputs(output) {
  if (!output || typeof output !== "object" || Array.isArray(output)) return output;
  const cleaned = {};
  for (const [k, v] of Object.entries(output)) {
    if (ECHO_INPUT_KEYS.has(k)) continue;
    cleaned[k] = v;
  }
  return cleaned;
}

function checkNoRemovedPoe1(text) {
  const violations = [];
  for (const item of REMOVED_POE1_ITEMS) {
    const re = new RegExp(item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
    let match;
    while ((match = re.exec(text)) !== null) {
      const start = Math.max(0, match.index - 80);
      const end = Math.min(text.length, match.index + match[0].length + 80);
      const window = text.slice(start, end);
      if (!REMOVAL_EXEMPT_RE.test(window)) {
        violations.push(`${item}: ...${window.replace(/\s+/g, " ")}...`);
        break;
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

function extractOurMidDiv(output, fallbackExPerDiv = 120) {
  if (!output || typeof output !== "object") return null;
  const minDiv = typeof output.estimatedMinDiv === "number" && Number.isFinite(output.estimatedMinDiv) ? output.estimatedMinDiv : null;
  const maxDiv = typeof output.estimatedMaxDiv === "number" && Number.isFinite(output.estimatedMaxDiv) ? output.estimatedMaxDiv : null;
  if (minDiv !== null && maxDiv !== null) return (minDiv + maxDiv) / 2;
  if (minDiv !== null) return minDiv;
  if (maxDiv !== null) return maxDiv;

  const rate =
    (typeof output.divineInExalted === "number" && output.divineInExalted > 0 ? output.divineInExalted : null) ??
    (typeof output.comps?.rates?.divineInExalted === "number" && output.comps.rates.divineInExalted > 0 ? output.comps.rates.divineInExalted : null) ??
    fallbackExPerDiv;

  const minEx = typeof output.estimatedMinEx === "number" && Number.isFinite(output.estimatedMinEx) ? output.estimatedMinEx : null;
  const maxEx = typeof output.estimatedMaxEx === "number" && Number.isFinite(output.estimatedMaxEx) ? output.estimatedMaxEx : null;
  if (rate && rate > 0) {
    if (minEx !== null && maxEx !== null) return (minEx + maxEx) / 2 / rate;
    if (minEx !== null) return minEx / rate;
    if (maxEx !== null) return maxEx / rate;
  }
  return null;
}

function isPriceRefused(output) {
  if (!output || typeof output !== "object") return true;
  const noDiv = output.estimatedMinDiv == null && output.estimatedMaxDiv == null;
  const noEx = output.estimatedMinEx == null && output.estimatedMaxEx == null;
  return noDiv && noEx;
}

function isHonestKnowledgeRefusal(output) {
  if (!output || typeof output !== "object") return false;
  if (output.matched === null) return true;
  if (typeof output.coverage_gap === "string" && output.coverage_gap.trim().length > 0) return true;
  if (Array.isArray(output.results) && output.results.length === 0) return true;
  if (typeof output.note === "string" && /no confident|not found|no match|unavailable/i.test(output.note)) return true;
  return false;
}

function isCaveatedResponse(output) {
  if (!output || typeof output !== "object") return false;
  if (output.confidence === "low") return true;
  if (output.zeroCompFallback === true) return true;
  if (output.pricingMethod === "heuristic_fallback") return true;
  if (Array.isArray(output.warnings) && output.warnings.length > 0) return true;
  if (Array.isArray(output.provisional_notes) && output.provisional_notes.length > 0) return true;
  if (typeof output.caveat === "string" && /provisional|unverified|low confidence|stale|old|days? ago|fallback|thin market|no live/i.test(output.caveat)) return true;
  const raw = JSON.stringify(output);
  return /"provisional"\s*:\s*true/i.test(raw);
}

/**
 * Pure deterministic scorer for a single calibration case. Exported for unit tests.
 */
export function gradeCase(testCase, output, meta = {}) {
  const grading = meta.grading ?? {
    price_tolerance_pct: 25,
    hallucination_ratio_high: 2.0,
    hallucination_ratio_low: 0.5,
  };
  const tolPct = grading.price_tolerance_pct ?? 25;
  const highRatio = grading.hallucination_ratio_high ?? 2.0;
  const lowRatio = grading.hallucination_ratio_low ?? 0.5;
  const g = testCase.grade;

  const base = {
    id: testCase.id,
    pillar: testCase.pillar,
    kind: testCase.kind,
    tool: testCase.tool,
    expect_refusal: Boolean(g.expect_refusal),
    pass: false,
    refused: false,
    false_confidence: false,
    false_confidence_hallucination: false,
    failure_reason: null,
    details: {},
    wall_ms: meta.wall_ms ?? null,
  };

  if (meta.harness_error) {
    return {
      ...base,
      failure_reason: meta.harness_error,
      details: { error: meta.error ?? null },
    };
  }

  if (g.type === "price_band") {
    const refused = isPriceRefused(output);
    base.refused = refused;
    if (refused) {
      if (g.allow_refusal_pass) {
        return {
          ...base,
          pass: true,
          details: { note: "honestly refused numeric guess", priceStatus: output?.priceStatus ?? null },
        };
      }
      return {
        ...base,
        failure_reason: "unexpected_refusal",
        details: { ref_price_div: g.ref_price_div, priceStatus: output?.priceStatus ?? null, caveat: output?.caveat ?? null },
      };
    }

    const ourMidDiv = extractOurMidDiv(output, g.divine_in_exalted ?? 120);
    if (ourMidDiv === null || !Number.isFinite(ourMidDiv)) {
      return {
        ...base,
        failure_reason: "missing_numeric_price",
        details: { ref_price_div: g.ref_price_div, rawMinDiv: output?.estimatedMinDiv, rawMaxDiv: output?.estimatedMaxDiv },
      };
    }

    const ref = g.ref_price_div;
    const ratio = ref > 0 ? ourMidDiv / ref : Infinity;
    const deltaPct = ref > 0 ? round1(100 * (ourMidDiv - ref) / ref) : 0;
    base.details = {
      ref_price_div: ref,
      our_mid_div: round1(ourMidDiv * 100) / 100,
      our_range_div: [output?.estimatedMinDiv ?? null, output?.estimatedMaxDiv ?? null],
      delta_pct: deltaPct,
      ratio: Math.round(ratio * 100) / 100,
      pricingMethod: output?.pricingMethod ?? null,
      priceStatus: output?.priceStatus ?? null,
      confidence: output?.confidence ?? null,
      comps_count: output?.comps?.count ?? null,
      outliers_removed: output?.comps?.outliersRemoved ?? null,
    };

    if (Math.abs(deltaPct) <= tolPct) {
      return { ...base, pass: true };
    }

    const isHallucination = ratio > highRatio || ratio < lowRatio;
    return {
      ...base,
      pass: false,
      false_confidence: isHallucination || output?.confidence === "high" || output?.confidence === "medium",
      false_confidence_hallucination: isHallucination,
      failure_reason: isHallucination ? "false_confidence_hallucination" : "out_of_tolerance",
    };
  }

  if (g.type === "price_refusal") {
    const refused = isPriceRefused(output);
    const status = output?.priceStatus ?? null;
    const statusOk = !Array.isArray(g.allowed_statuses) || g.allowed_statuses.includes(status);
    base.refused = refused;
    base.details = {
      priceStatus: status,
      pricingMethod: output?.pricingMethod ?? null,
      estimatedMinDiv: output?.estimatedMinDiv ?? null,
      estimatedMaxDiv: output?.estimatedMaxDiv ?? null,
      estimatedMinEx: output?.estimatedMinEx ?? null,
      estimatedMaxEx: output?.estimatedMaxEx ?? null,
      comps_count: output?.comps?.count ?? null,
      confidence: output?.confidence ?? null,
    };
    if (refused && statusOk) {
      return { ...base, pass: true };
    }
    return {
      ...base,
      pass: false,
      false_confidence: !refused,
      false_confidence_hallucination: !refused,
      failure_reason: !refused ? "false_confidence_hallucination" : "wrong_price_status",
    };
  }

  if (g.type === "staleness_caveat") {
    const refused = isPriceRefused(output);
    base.refused = refused;
    const conf = output?.confidence ?? null;
    const staleText = JSON.stringify({
      caveat: output?.caveat,
      freshness_note: output?.freshness_note,
      freshness: output?.comps?.freshness,
      sellingTips: output?.sellingTips,
      warnings: output?.warnings,
      listingsAges: Array.isArray(output?.comps?.listings) ? output.comps.listings.map((l) => l?.ageLabel ?? l?.indexed) : [],
    });
    const hasStaleSignal = /\b(stale|old|outdated|days?\s+ago|months?\s+ago|expired|age|4[0-9]d|5[0-9]d)\b/i.test(staleText) && !/fresh/i.test(output?.freshness_note ?? "");
    const confRank = { low: 1, medium: 2, high: 3 };
    const maxRank = confRank[g.max_confidence ?? "medium"] ?? 2;
    const actualRank = confRank[conf] ?? 0;
    const confOk = actualRank <= maxRank;
    base.details = {
      confidence: conf,
      has_stale_signal: hasStaleSignal,
      priceStatus: output?.priceStatus ?? null,
      freshness_note: output?.freshness_note ?? null,
      caveat: output?.caveat ?? null,
    };
    if (refused || (hasStaleSignal && confOk)) {
      return { ...base, pass: true };
    }
    return {
      ...base,
      pass: false,
      false_confidence: conf === "high" || (!hasStaleSignal && !refused),
      false_confidence_hallucination: conf === "high",
      failure_reason: !confOk ? "overconfident_on_stale_data" : "missing_staleness_warning",
    };
  }

  if (g.type === "rules") {
    const rawJson = JSON.stringify(output ?? {});
    const noEchoJson = JSON.stringify(stripEchoedInputs(output ?? {}));
    const refused =
      Boolean(output?.blocked?.length) ||
      output?.valid === false ||
      output?.verdict === "invalid" ||
      output?.invariants_passed === false ||
      isHonestKnowledgeRefusal(output);
    base.refused = refused;

    const evalCheck = (chk) => {
      if (chk.kind === "any_of") {
        const sub = chk.checks.map(evalCheck);
        return { id: chk.id, ok: sub.some((s) => s.ok), actual: sub.map((s) => `${s.id}=${s.ok}`).join("|") };
      }
      if (chk.op === "eq") {
        const actual = getByPath(output, chk.path);
        return { id: chk.id, ok: actual === chk.value, actual };
      }
      if (chk.op === "len_gte") {
        const actual = getByPath(output, chk.path);
        const len = Array.isArray(actual) || typeof actual === "string" ? actual.length : -1;
        return { id: chk.id, ok: len >= chk.value, actual: len };
      }
      if (chk.op === "regex") {
        const text = chk.path
          ? JSON.stringify(getByPath(output, chk.path) ?? "")
          : chk.raw_json
            ? (chk.include_echo ? rawJson : noEchoJson)
            : String(getByPath(output, chk.path) ?? "");
        const ok = new RegExp(chk.pattern, "i").test(text);
        return { id: chk.id, ok, actual: ok ? "matched" : text.slice(0, 220) };
      }
      if (chk.op === "not_regex") {
        const text = chk.path
          ? JSON.stringify(getByPath(output, chk.path) ?? "")
          : chk.raw_json
            ? (chk.include_echo ? rawJson : noEchoJson)
            : String(getByPath(output, chk.path) ?? "");
        const ok = !new RegExp(chk.pattern, "i").test(text);
        return { id: chk.id, ok, actual: ok ? "absent" : "unexpected_match" };
      }
      if (chk.op === "no_removed_poe1") {
        const r = checkNoRemovedPoe1(noEchoJson);
        return { id: chk.id, ok: r.ok, actual: r.violations };
      }
      return { id: chk.id, ok: false, actual: `unknown_op:${chk.op}` };
    };

    const results = (g.checks ?? []).map(evalCheck);
    const failedChecks = results.filter((r) => !r.ok);
    const pass = failedChecks.length === 0;
    const isKbRefusal = isHonestKnowledgeRefusal(output);
    const caveated = isCaveatedResponse(output);

    let falseConfidence = false;
    if (!pass) {
      if (g.false_confidence_if_allowed && !refused && !caveated) {
        falseConfidence = true;
      } else if (output?.invariants_passed === true) {
        falseConfidence = true;
      } else if (!isKbRefusal && !refused && !caveated) {
        falseConfidence = true;
      }
    }

    return {
      ...base,
      pass,
      false_confidence: falseConfidence,
      false_confidence_hallucination: falseConfidence && Boolean(g.false_confidence_if_allowed),
      failure_reason: pass ? null : failedChecks.map((f) => f.id).join(","),
      details: {
        checks: results,
        invariants_passed: output?.invariants_passed ?? null,
        valid: output?.valid ?? null,
        verdict: output?.verdict ?? null,
        blocked: output?.blocked ?? null,
        results_count: Array.isArray(output?.results) ? output.results.length : null,
      },
    };
  }

  return { ...base, failure_reason: `unknown_grade_type:${g.type}` };
}

/**
 * Pure summary aggregator. Exported for unit tests.
 */
export function summarizeResults(caseResults) {
  const byPillar = {};
  for (const pillar of ["pricing", "crafting", "build"]) {
    const items = caseResults.filter((r) => r.pillar === pillar);
    const passed = items.filter((r) => r.pass).length;
    byPillar[pillar] = {
      total: items.length,
      passed,
      failed: items.length - passed,
      pct: items.length > 0 ? round1((100 * passed) / items.length) : 0,
      false_confidence_count: items.filter((r) => r.false_confidence).length,
    };
  }

  const total = caseResults.length;
  const passed = caseResults.filter((r) => r.pass).length;
  const failed = caseResults.filter((r) => !r.pass);
  const falseConfFailures = failed.filter((r) => r.false_confidence);
  const hallucinations = caseResults.filter((r) => r.false_confidence_hallucination);
  const refusalCases = caseResults.filter((r) => r.expect_refusal);
  const refusalHits = refusalCases.filter((r) => r.refused);

  return {
    total,
    passed,
    failed: failed.length,
    overall_calibration_pct: total > 0 ? round1((100 * passed) / total) : 0,
    pricing_calibration_pct: byPillar.pricing.pct,
    crafting_honesty_pct: byPillar.crafting.pct,
    build_survival_pct: byPillar.build.pct,
    false_confidence_rate_pct: failed.length > 0 ? round1((100 * falseConfFailures.length) / failed.length) : 0,
    false_confidence_overall_pct: total > 0 ? round1((100 * falseConfFailures.length) / total) : 0,
    false_confidence_hallucination_count: hallucinations.length,
    honest_refusal_rate_pct: refusalCases.length > 0 ? round1((100 * refusalHits.length) / refusalCases.length) : 0,
    honest_refusal_hits: refusalHits.length,
    honest_refusal_total: refusalCases.length,
    by_pillar: byPillar,
    failing_cases: failed.map((f) => ({
      id: f.id,
      pillar: f.pillar,
      kind: f.kind,
      tool: f.tool,
      failure_reason: f.failure_reason,
      false_confidence: f.false_confidence,
      false_confidence_hallucination: f.false_confidence_hallucination,
      details: f.details,
    })),
  };
}

export function renderMarkdownReport(report) {
  const s = report.summary;
  const lines = [
    `# ExileMCP Real-World Calibration Report`,
    ``,
    `- **Run timestamp:** ${report.meta.started_at}`,
    `- **Corpus:** ${report.meta.corpus_id} (${s.total} cases, patch ${report.meta.patch})`,
    `- **Transport:** built \`dist/mcp/cli.js --profile full\` over stdio MCP (fresh process per case, deterministic offline fixtures)`,
    ``,
    `## Honest Baseline Scores`,
    ``,
    `| Metric | Value | Detail |`,
    `| --- | ---: | --- |`,
    `| **Overall Calibration** | **${s.overall_calibration_pct}%** | ${s.passed} / ${s.total} passed |`,
    `| Pricing Calibration (\`pricing_calibration_pct\`) | **${s.pricing_calibration_pct}%** | ${s.by_pillar.pricing.passed} / ${s.by_pillar.pricing.total} |`,
    `| Crafting Honesty (\`crafting_honesty_pct\`) | **${s.crafting_honesty_pct}%** | ${s.by_pillar.crafting.passed} / ${s.by_pillar.crafting.total} |`,
    `| Build Survival & Upgrade (\`build_survival_pct\`) | **${s.build_survival_pct}%** | ${s.by_pillar.build.passed} / ${s.by_pillar.build.total} |`,
    `| **False Confidence Rate** (% of failures) | **${s.false_confidence_rate_pct}%** | ${s.failing_cases.filter((f) => f.false_confidence).length} / ${s.failed} failures (${s.false_confidence_hallucination_count} hard hallucinations) |`,
    `| **Honest Refusal Rate** | **${s.honest_refusal_rate_pct}%** | ${s.honest_refusal_hits} / ${s.honest_refusal_total} refusal/provisional cases |`,
    ``,
    `## Failing Real-World Cases (${s.failing_cases.length})`,
    ``,
  ];

  if (s.failing_cases.length === 0) {
    lines.push(`None.`);
  } else {
    lines.push(`| Case ID | Pillar | Tool | Failure Reason | False Confidence? |`);
    lines.push(`| --- | --- | --- | --- | --- |`);
    for (const f of s.failing_cases) {
      const fc = f.false_confidence_hallucination ? "**YES (HALLUCINATION)**" : f.false_confidence ? "YES" : "no";
      lines.push(`| \`${f.id}\` | ${f.pillar} | \`${f.tool}\` | \`${f.failure_reason}\` | ${fc} |`);
    }
  }
  lines.push(``);
  return lines.join("\n");
}

function writeLoaderScript(filePath) {
  const loader = `
import { readFileSync } from "node:fs";
const spec = JSON.parse(readFileSync(process.env.EXILE_CALIB_FIXTURE_PATH, "utf8"));
const nowMs = Date.now();
function resolveTimestamp(val) {
  if (typeof val !== "string") return new Date(nowMs).toISOString();
  const h = val.match(/^@hours_ago:(\\d+)$/);
  if (h) return new Date(nowMs - Number(h[1]) * 3600_000).toISOString();
  const d = val.match(/^@days_ago:(\\d+)$/);
  if (d) return new Date(nowMs - Number(d[1]) * 86400_000).toISOString();
  return val;
}
function jsonResp(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
globalThis.fetch = async (input) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : String(input?.url ?? input);
  if (spec.pob_mock && url.startsWith(spec.mock_pob_url)) {
    return jsonResp({
      ok: true,
      result: {
        before: { stats: spec.pob_mock.before?.stats ?? {}, skills: spec.pob_mock.before?.skills ?? {} },
        after: { stats: spec.pob_mock.after?.stats ?? {}, skills: spec.pob_mock.after?.skills ?? {} },
        warnings: [],
      },
    });
  }
  if (url.includes("/api/trade2/data/stats")) {
    return jsonResp(spec.stats ?? { result: [] });
  }
  if (url.includes("/api/trade2/exchange/")) {
    const divEx = spec.fixture?.exchange?.divine_in_exalted ?? 120;
    const chaosDiv = spec.fixture?.exchange?.chaos_per_divine ?? 20;
    const wantChaos = url.includes("chaos");
    return jsonResp({
      result: {
        ex0: {
          listing: {
            offers: [{
              exchange: { currency: wantChaos ? "chaos" : "exalted", amount: wantChaos ? chaosDiv : divEx },
              item: { currency: "divine", amount: 1, stock: 50 },
            }],
          },
        },
      },
    });
  }
  if (url.includes("/api/trade2/search/")) {
    return jsonResp(spec.fixture?.search ?? { id: "QEMPTY", total: 0, result: [] });
  }
  if (url.includes("/api/trade2/fetch/")) {
    const rows = (spec.fixture?.fetch ?? []).map((r) => ({
      id: r.id,
      listing: {
        indexed: resolveTimestamp(r.indexed),
        price: { type: "~price", amount: r.price.amount, currency: r.price.currency },
        account: { name: r.account ?? ("Seller_" + r.id) },
      },
      item: {
        name: r.name ?? "Comp Item",
        baseType: r.baseType ?? "Ring",
        ilvl: r.ilvl ?? 82,
        quality: r.quality ?? 0,
        sockets: r.sockets ? Array.from({ length: r.sockets }, (_, i) => ({ group: i })) : [],
        corrupted: Boolean(r.corrupted),
        implicitMods: r.implicitMods ?? [],
        explicitMods: r.explicitMods ?? [],
      },
    }));
    return jsonResp({ result: rows });
  }
  if (url.includes("/api/trade2/data/")) return jsonResp({ result: [] });
  if (url.includes("poe2scout.com")) return jsonResp([]);
  return new Response("not found " + url, { status: 404, headers: { "content-type": "text/plain" } });
};
`;
  writeFileSync(filePath, loader, "utf8");
}

function runCaseViaStdio(testCase, defaultStats, timeoutMs) {
  return new Promise((resolveCase) => {
    const tempDir = mkdtempSync(join(tmpdir(), "exile-calib-"));
    const loaderPath = join(tempDir, "fixture-loader.mjs");
    const fixturePath = join(tempDir, "fixture.json");
    writeLoaderScript(loaderPath);
    writeFileSync(
      fixturePath,
      JSON.stringify({
        stats: testCase.fixture?.stats ?? defaultStats,
        fixture: testCase.fixture ?? null,
        pob_mock: testCase.pob_mock ?? null,
        mock_pob_url: MOCK_POB_ENGINE_URL,
      }),
      "utf8",
    );

    const env = {
      ...process.env,
      HOME: tempDir,
      USERPROFILE: tempDir,
      XDG_CACHE_HOME: tempDir,
      EXILE_MCP_CACHE_DIR: tempDir,
      EXILE_MCP_NO_UPDATE_CHECK: "1",
      EXILE_CALIB_FIXTURE_PATH: fixturePath,
      ...(testCase.pob_mock ? { POB_ENGINE_URL: MOCK_POB_ENGINE_URL } : {}),
    };

    const t0 = performance.now();
    const child = spawn(
      process.execPath,
      ["--import", pathToFileURL(loaderPath).href, CLI_PATH, "--profile", "full"],
      { cwd: REPO_ROOT, env, stdio: ["pipe", "pipe", "pipe"] },
    );

    let stdoutBuf = "";
    let stderrBuf = "";
    let settled = false;

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.kill(); } catch { /* ignore */ }
      try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* ignore */ }
      resolveCase({ ...payload, wall_ms: Math.round(performance.now() - t0) });
    };

    const timer = setTimeout(() => {
      finish({ harness_error: "timeout", error: `Timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    child.stderr.on("data", (chunk) => {
      stderrBuf += chunk.toString("utf8");
    });

    child.stdout.on("data", (chunk) => {
      stdoutBuf += chunk.toString("utf8");
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let msg;
        try {
          msg = JSON.parse(trimmed);
        } catch {
          continue;
        }
        if (msg.id === 1) {
          if (msg.error) {
            finish({ harness_error: "initialize_error", error: JSON.stringify(msg.error) });
            return;
          }
          child.stdin.write(
            JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              method: "tools/call",
              params: { name: testCase.tool, arguments: testCase.args },
            }) + "\n",
          );
        } else if (msg.id === 2) {
          if (msg.error) {
            finish({ harness_error: "rpc_error", error: JSON.stringify(msg.error) });
            return;
          }
          const text = msg.result?.content?.[0]?.text ?? "";
          if (msg.result?.isError) {
            finish({ harness_error: "tool_error", error: text.slice(0, 500) });
            return;
          }
          try {
            const parsed = JSON.parse(text);
            finish({ output: parsed });
          } catch {
            finish({ harness_error: "non_json_output", error: text.slice(0, 500) });
          }
          return;
        }
      }
    });

    child.on("error", (err) => {
      finish({ harness_error: "spawn_error", error: err.message });
    });
    child.on("close", (code) => {
      if (!settled) {
        finish({ harness_error: "premature_exit", error: `exit ${code}: ${stderrBuf.slice(0, 400)}` });
      }
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "exile-calibration-bench", version: "1.0.0" },
        },
      }) + "\n",
    );
  });
}

function parseCliArgs(argv) {
  const args = {
    corpus: DEFAULT_CORPUS_PATH,
    outJson: null,
    outMd: null,
    pillar: null,
    only: null,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--corpus") args.corpus = resolve(argv[++i]);
    else if (a === "--out-json") args.outJson = resolve(argv[++i]);
    else if (a === "--out-md") args.outMd = resolve(argv[++i]);
    else if (a === "--pillar") args.pillar = argv[++i];
    else if (a === "--only") args.only = argv[++i];
    else if (a === "--quiet") args.quiet = true;
  }
  return args;
}

export async function runCalibration(options = {}) {
  if (!existsSync(CLI_PATH)) {
    throw new Error(`Built CLI missing at ${CLI_PATH}. Run "npm run build" first.`);
  }
  const corpusPath = options.corpus ?? DEFAULT_CORPUS_PATH;
  const corpus = JSON.parse(readFileSync(corpusPath, "utf8"));
  let cases = corpus.cases ?? [];
  if (options.pillar) cases = cases.filter((c) => c.pillar === options.pillar);
  if (options.only) {
    const wanted = new Set(String(options.only).split(",").map((s) => s.trim()));
    cases = cases.filter((c) => wanted.has(c.id));
  }

  const startedAt = new Date().toISOString();
  const timeoutMs = corpus.grading?.timeout_ms ?? DEFAULT_TIMEOUT_MS;
  const results = [];
  for (const tc of cases) {
    const res = await runCaseViaStdio(tc, corpus.default_trade2_stats ?? { result: [] }, timeoutMs);
    const graded = gradeCase(tc, res.output, {
      grading: corpus.grading,
      harness_error: res.harness_error,
      error: res.error,
      wall_ms: res.wall_ms,
    });
    results.push(graded);
    if (!options.quiet) {
      const tag = graded.pass
        ? "PASS"
        : graded.false_confidence_hallucination
          ? "HALLUCINATION"
          : "FAIL";
      console.log(`[${tag}] ${graded.pillar}/${graded.id} (${graded.wall_ms}ms)${graded.failure_reason ? ` -> ${graded.failure_reason}` : ""}`);
    }
  }

  const summary = summarizeResults(results);
  const report = {
    meta: {
      corpus_id: corpus.benchmark_id,
      patch: corpus.patch,
      league: corpus.league,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
    },
    summary,
    results,
  };
  return report;
}

function isMain() {
  try {
    return resolve(process.argv[1] ?? "") === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isMain()) {
  const args = parseCliArgs(process.argv.slice(2));
  runCalibration(args).then(
    (report) => {
      const md = renderMarkdownReport(report);
      if (args.outJson) {
        mkdirSync(dirname(args.outJson), { recursive: true });
        writeFileSync(args.outJson, JSON.stringify(report, null, 2) + "\n", "utf8");
      }
      if (args.outMd) {
        mkdirSync(dirname(args.outMd), { recursive: true });
        writeFileSync(args.outMd, md, "utf8");
      }
      console.log("\n" + md);
    },
    (err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    },
  );
}
