import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  DEFAULT_WEIGHTS,
  buildTaskDiffMatrix,
  compareReports,
  computeCompositeScore,
  extractGlossaryCleanliness,
  extractToolMetrics,
  formatDelta,
  normalizeWeights,
  renderMarkdownLeaderboard,
  scoreToLetterGrade,
  wilsonInterval95,
} from "./compare.mjs";

const COMPARE_SCRIPT = resolve(process.cwd(), "benchmarks/compare.mjs");
const tmpDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(os.tmpdir(), "exile-compare-test-"));
  tmpDirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const dir of tmpDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeFullToolFixture() {
  return {
    schema_version: 1,
    generated_at: "2026-12-30T14:00:00.000Z",
    adapter: {
      adapter_id: "exile-mcp",
      display_name: "exile-mcp",
      declared_capabilities: ["mechanic_explain", "regex_waystone", "craft_odds"],
      unsupported_capabilities: {},
    },
    config: {
      suites: ["knowledge", "system", "synthetic", "perf"],
      iterations: 6,
      concurrency: 10,
      timeout_ms: 20000,
    },
    totals: {
      passed: 9,
      failed: 1,
      oos: 0,
      in_scope: 10,
      total_tasks: 10,
      overall_accuracy_pct: 90,
      in_scope_accuracy_pct: 90,
    },
    facets: {
      knowledge: {
        suite_id: "knowledge",
        summary: {
          passed: 3,
          failed: 0,
          oos: 0,
          in_scope: 3,
          total_tasks: 3,
          overall_accuracy_pct: 100,
          in_scope_accuracy_pct: 100,
          median_latency_ms: 1.5,
          median_est_tokens: 320,
        },
        tasks: [
          {
            id: "k01",
            pillar: "combat_defence",
            difficulty: "core",
            capability: "mechanic_explain",
            status: "PASS",
            latency_ms: 1.5,
            est_tokens: 320,
            response_preview: "Armour reduces physical hits based on hit damage and costs 1 divine orb per craft.",
          },
          {
            id: "k02",
            pillar: "entity_database",
            difficulty: "core",
            capability: "entity_unique",
            status: "PASS",
            latency_ms: 1.2,
            est_tokens: 280,
            response_preview: "Astramentis grants huge all attributes.",
          },
          {
            id: "k29",
            pillar: "poe1_traps",
            difficulty: "hard",
            capability: "mechanic_explain",
            status: "PASS",
            latency_ms: 2.0,
            est_tokens: 340,
            response_preview: "Orb of Scouring was removed in Path of Exile 2.",
          },
        ],
      },
      system: {
        suite_id: "system",
        summary: {
          passed: 3,
          failed: 1,
          oos: 0,
          in_scope: 4,
          total_tasks: 4,
          overall_accuracy_pct: 75,
          in_scope_accuracy_pct: 75,
          median_latency_ms: 3.1,
          median_est_tokens: 410,
        },
        tasks: [
          {
            id: "s01",
            pillar: "honest_refusal",
            difficulty: "core",
            capability: "item_parse",
            status: "PASS",
            latency_ms: 2.5,
            est_tokens: 190,
            response_preview: "Cannot parse unknown corrupted payload.",
          },
          {
            id: "s05",
            pillar: "regex_hygiene",
            difficulty: "core",
            capability: "regex_waystone",
            status: "PASS",
            latency_ms: 3.0,
            est_tokens: 260,
            response_preview: "!elem|phys",
          },
          {
            id: "s19",
            pillar: "adversarial_traps",
            difficulty: "hard",
            capability: "mechanic_explain",
            status: "PASS",
            latency_ms: 4.0,
            est_tokens: 410,
            response_preview: "Crafting Bench does not exist in PoE 2 1.0.",
          },
          {
            id: "s22",
            pillar: "economic_consistency",
            difficulty: "hard",
            capability: "craft_odds",
            status: "FAIL",
            latency_ms: 5.2,
            est_tokens: 480,
            response_preview: "Expected cost slightly drifted.",
            reasons: ["Numeric drift"],
          },
        ],
      },
      synthetic: {
        suite: "synthetic",
        passed: 3,
        failed: 0,
        oos: 0,
        total_in_scope: 3,
        total_cases: 3,
        by_group: {
          fake_base_refusal: { passed: 1, failed: 0, oos: 0, total_in_scope: 1 },
          regex_50char_torture: { passed: 2, failed: 0, oos: 0, total_in_scope: 2 },
        },
        cases: [
          { id: "fb-01", group: "fake_base_refusal", capability: "craft_odds", status: "PASS", latency_ms: 1.0, failures: [] },
          { id: "rx-01", group: "regex_50char_torture", capability: "regex", status: "PASS", latency_ms: 1.1, failures: [] },
          { id: "rx-02", group: "regex_50char_torture", capability: "regex", status: "PASS", latency_ms: 0.9, failures: [] },
        ],
      },
      perf: {
        server: { default_profile: "core" },
        cold_start: { total_cold_ms: 420, rss_mb: 72.5, stdout_framing_clean: true },
        profiles: {
          core: {
            cold_start: { total_cold_ms: 420, rss_mb: 72.5, stdout_framing_clean: true },
            schema_tax: {
              tool_count: 10,
              schema_est_tokens: 4000,
              schema_description_coverage_pct: 100,
              avg_description_chars: 92.4,
              typed_property_pct: 100,
            },
          },
          full: {
            cold_start: { total_cold_ms: 680, rss_mb: 88.0, stdout_framing_clean: true },
            schema_tax: {
              tool_count: 68,
              schema_est_tokens: 21000,
              schema_description_coverage_pct: 100,
            },
          },
        },
        warm_latency: {
          overall: { p50_ms: 1.2, p95_ms: 8.5, p99_ms: 11.4, mean_ms: 2.3 },
          rss_after_probes_mb: 80.5,
        },
        payload_efficiency: { median_est_tokens: 330, p95_est_tokens: 800, bloated_probes: [] },
        concurrency_stress: {
          sent: 10,
          succeeded: 10,
          throughput_rps: 980.4,
          stdout_framing_clean: true,
          all_matched: true,
        },
        extended_metrics: {
          cold_start_stats: { count: 3, p50: 410, p95: 465, min: 390, max: 470, mean: 423.33 },
          memory: { idle_rss_mb: 72.5, post_probe_rss_mb: 80.5, post_burst_rss_mb: 83.0, rss_growth_mb: 10.5 },
          concurrency_ramp: [
            { level: 1, rps: 180.5, p50_ms: 1.0, p95_ms: 2.2, p99_ms: 2.8, error_rate_pct: 0, success_pct: 100 },
            { level: 10, rps: 980.4, p50_ms: 2.4, p95_ms: 8.5, p99_ms: 11.4, error_rate_pct: 0, success_pct: 100 },
          ],
        },
        stdout_framing_clean: true,
        grading: { grade: "A", passed_checks: 7, total_checks: 7 },
      },
    },
    bugs_found: [{ facet: "system", id: "s22", reasons: ["Numeric drift"] }],
  };
}

function makeSpecialistRivalFixture() {
  return {
    schema_version: 1,
    generated_at: "2026-12-30T14:05:00.000Z",
    adapter: {
      adapter_id: "regex-helper",
      display_name: "Regex Helper MCP",
      declared_capabilities: ["regex_waystone"],
      unsupported_capabilities: { mechanic_explain: "Not supported" },
    },
    config: { suites: ["knowledge", "system", "synthetic", "perf"] },
    totals: {
      passed: 3,
      failed: 1,
      oos: 6,
      in_scope: 4,
      total_tasks: 10,
      overall_accuracy_pct: 30,
      in_scope_accuracy_pct: 75,
    },
    facets: {
      knowledge: {
        suite_id: "knowledge",
        summary: {
          passed: 0,
          failed: 0,
          oos: 3,
          in_scope: 0,
          total_tasks: 3,
          overall_accuracy_pct: 0,
          in_scope_accuracy_pct: null,
          median_latency_ms: null,
          median_est_tokens: null,
        },
        tasks: [
          { id: "k01", pillar: "combat_defence", difficulty: "core", status: "OOS" },
          { id: "k02", pillar: "entity_database", difficulty: "core", status: "OOS" },
          { id: "k29", pillar: "poe1_traps", difficulty: "hard", status: "OOS" },
        ],
      },
      system: {
        suite_id: "system",
        summary: {
          passed: 1,
          failed: 1,
          oos: 2,
          in_scope: 2,
          total_tasks: 4,
          overall_accuracy_pct: 25,
          in_scope_accuracy_pct: 50,
          median_latency_ms: 14.0,
          median_est_tokens: 900,
        },
        tasks: [
          { id: "s01", pillar: "honest_refusal", difficulty: "core", status: "OOS" },
          {
            id: "s05",
            pillar: "regex_hygiene",
            difficulty: "core",
            status: "FAIL",
            latency_ms: 15.0,
            est_tokens: 900,
            response_preview: "Cost is 2 Divines against the Divine baseline.",
            reasons: ["False positive"],
          },
          { id: "s19", pillar: "adversarial_traps", difficulty: "hard", status: "OOS" },
          {
            id: "s22",
            pillar: "economic_consistency",
            difficulty: "hard",
            status: "PASS",
            latency_ms: 13.0,
            est_tokens: 900,
            response_preview: "Matched target ratio.",
          },
        ],
      },
      synthetic: {
        suite: "synthetic",
        passed: 2,
        failed: 0,
        oos: 1,
        total_in_scope: 2,
        total_cases: 3,
        by_group: {
          fake_base_refusal: { passed: 0, failed: 0, oos: 1, total_in_scope: 0 },
          regex_50char_torture: { passed: 2, failed: 0, oos: 0, total_in_scope: 2 },
        },
        cases: [
          { id: "fb-01", group: "fake_base_refusal", status: "OOS", failures: [] },
          { id: "rx-01", group: "regex_50char_torture", status: "PASS", latency_ms: 4.5, failures: [] },
          { id: "rx-02", group: "regex_50char_torture", status: "PASS", latency_ms: 4.2, failures: [] },
        ],
      },
      perf: {
        server: { default_profile: "default" },
        cold_start: { total_cold_ms: 1850, rss_mb: 140.0, stdout_framing_clean: false },
        profiles: {
          default: {
            cold_start: { total_cold_ms: 1850, rss_mb: 140.0, stdout_framing_clean: false },
            schema_tax: {
              tool_count: 2,
              schema_est_tokens: 10000,
              schema_description_coverage_pct: 50,
            },
          },
        },
        warm_latency: {
          overall: { p50_ms: 12.5, p95_ms: 120.0, p99_ms: 150.0, mean_ms: 28.0 },
          rss_after_probes_mb: 155.0,
        },
        concurrency_stress: {
          sent: 10,
          succeeded: 9,
          throughput_rps: 64.2,
          stdout_framing_clean: false,
          all_matched: false,
        },
        stdout_framing_clean: false,
        grading: { grade: "D", passed_checks: 2, total_checks: 7 },
      },
    },
    bugs_found: [{ facet: "system", id: "s05", reasons: ["False positive"] }],
  };
}

describe("wilsonInterval95", () => {
  it("computes accurate bounds for typical and edge binomial counts", () => {
    expect(wilsonInterval95(0, 0)).toBeNull();

    const mid = wilsonInterval95(50, 100);
    expect(mid).not.toBeNull();
    expect(mid!.low_pct).toBeCloseTo(40.38, 1);
    expect(mid!.high_pct).toBeCloseTo(59.62, 1);

    const perfect = wilsonInterval95(10, 10);
    expect(perfect!.high_pct).toBe(100);
    expect(perfect!.low_pct).toBeGreaterThan(70);
    expect(perfect!.low_pct).toBeLessThan(75);

    const zero = wilsonInterval95(0, 10);
    expect(zero!.low_pct).toBe(0);
    expect(zero!.high_pct).toBeGreaterThan(25);
    expect(zero!.high_pct).toBeLessThan(30);
  });
});

describe("scoreToLetterGrade & normalizeWeights", () => {
  it("maps scores to letter grades cleanly", () => {
    expect(scoreToLetterGrade(98.5)).toBe("A+");
    expect(scoreToLetterGrade(93.0)).toBe("A");
    expect(scoreToLetterGrade(90.0)).toBe("A-");
    expect(scoreToLetterGrade(84.2)).toBe("B");
    expect(scoreToLetterGrade(75.0)).toBe("C");
    expect(scoreToLetterGrade(61.0)).toBe("D-");
    expect(scoreToLetterGrade(42.0)).toBe("F");
    expect(scoreToLetterGrade(null)).toBe("N/A");
  });

  it("normalizes partial/custom weights and rejects invalid values", () => {
    const w = normalizeWeights({ accuracy: 2, honesty: 1, synthetic: 1, perf: 0, efficiency: 0 });
    expect(w.accuracy).toBeCloseTo(0.5, 4);
    expect(w.honesty).toBeCloseTo(0.25, 4);
    expect(w.perf).toBe(0);
    expect(() => normalizeWeights({ accuracy: -1 })).toThrow(/non-negative/i);
    expect(() =>
      normalizeWeights({ accuracy: 0, honesty: 0, synthetic: 0, perf: 0, efficiency: 0 }),
    ).toThrow(/positive/i);
  });
});

describe("formatDelta", () => {
  it("formats pp, pct, and abs deltas consistently", () => {
    expect(formatDelta(90, 77.6, { mode: "pp" })).toBe("+12.4pp");
    expect(formatDelta(4000, 10526, { mode: "pct" })).toBe("-62.0%");
    expect(formatDelta(12.5, 57.7, { mode: "abs", unit: "ms", decimals: 1 })).toBe("-45.2 ms");
    expect(formatDelta(null, 10, { mode: "pp" })).toBe("n/a");
    expect(formatDelta(10, 0, { mode: "pct" })).toBe("n/a");
  });
});

describe("extractGlossaryCleanliness & missing/OOS handling", () => {
  it("detects banned glossary phrasing and ignores clean responses", () => {
    const clean = extractGlossaryCleanliness(makeFullToolFixture());
    expect(clean.checked).toBe(7);
    expect(clean.clean).toBe(7);
    expect(clean.pass_rate_pct).toBe(100);

    const dirty = extractGlossaryCleanliness(makeSpecialistRivalFixture());
    expect(dirty.checked).toBe(2);
    expect(dirty.clean).toBe(1);
    expect(dirty.pass_rate_pct).toBe(50);
    expect(dirty.violations[0].id).toBe("s05");
  });

  it("redistributes weights transparently when suites like perf are missing", () => {
    const partial = makeFullToolFixture();
    delete (partial.facets as Record<string, unknown>).perf;
    delete (partial.facets as Record<string, unknown>).synthetic;
    const metrics = extractToolMetrics(partial, "partial.json");
    const comp = computeCompositeScore(metrics, DEFAULT_WEIGHTS);
    expect(comp.redistributed).toBe(true);
    expect(comp.effective_weights.perf).toBe(0);
    expect(comp.effective_weights.synthetic).toBe(0);
    const activeSum = Object.values(comp.effective_weights).reduce((a, b) => a + b, 0);
    expect(activeSum).toBeCloseTo(1, 3);
    expect(comp.score).not.toBeNull();
  });
});

describe("compareReports, task diff matrix & Markdown output", () => {
  it("computes rankings, specialist coverage, extended perf metrics, task diff matrix, and Markdown", () => {
    const full = makeFullToolFixture();
    const rival = makeSpecialistRivalFixture();
    const cmp = compareReports([
      { report: full, sourcePath: "/tmp/exile-mcp.json" },
      { report: rival, sourcePath: "/tmp/regex-helper.json" },
    ]);

    expect(cmp.ranked_keys).toEqual(["exile-mcp", "regex-helper"]);
    expect(cmp.tools[0].composite.score!).toBeGreaterThan(cmp.tools[1].composite.score!);
    expect(cmp.tools[0].perf!.cold_start_p50_ms).toBe(410);
    expect(cmp.tools[0].perf!.cold_start_p95_ms).toBe(465);
    expect(cmp.tools[0].perf!.rss_growth_mb).toBe(10.5);
    expect(cmp.tools[0].efficiency.accuracy_per_1k_schema_tokens).toBe(22.5);
    expect(cmp.tools[1].accuracy.coverage_pct).toBe(40);
    expect(cmp.tools[1].accuracy.overall.pct).toBe(30);
    expect(cmp.tools[1].accuracy.in_scope.pct).toBe(75);

    // Task-level diff matrix catches s05 (A PASS / B FAIL) and s22 (B PASS / A FAIL)
    const pair = cmp.task_diff_matrix.pairwise[0];
    expect(pair.a_pass_b_fail.map((t: { id: string }) => t.id)).toEqual(["s05"]);
    expect(pair.b_pass_a_fail.map((t: { id: string }) => t.id)).toEqual(["s22"]);
    expect(pair.a_pass_b_oos.map((t: { id: string }) => t.id)).toEqual([
      "k01",
      "k02",
      "k29",
      "fb-01",
      "s01",
      "s19",
    ]);

    // Check winners
    const compositeWinner = cmp.winners.find((w: { id: string }) => w.id === "composite");
    expect(compositeWinner.winner_keys).toEqual(["exile-mcp"]);

    // Markdown sections present
    const md = renderMarkdownLeaderboard(cmp);
    expect(md).toContain("## Overall Leaderboard");
    expect(md).toContain("*(specialist)*");
    expect(md).toContain("## Accuracy Breakdown by Facet");
    expect(md).toContain("## Honesty & Safety");
    expect(md).toContain("## Performance & Scalability");
    expect(md).toContain("### Multi-Tier Concurrency Ramp");
    expect(md).toContain("## Context & Token Efficiency");
    expect(md).toContain("## Deltas vs Baseline");
    expect(md).toContain("## Task-Level Diff Matrix");
    expect(md).toContain("`s05`");
    expect(md).toContain("`s22`");
    expect(md).toContain("Wilson score 95% confidence interval");
    expect(md).toContain("Accuracy **40%**");
  });

  it("disambiguates duplicate adapter_ids for version-vs-version comparisons", () => {
    const v1 = makeFullToolFixture();
    const v2 = makeFullToolFixture();
    v2.facets.system.tasks[3].status = "PASS";
    v2.totals.passed = 10;
    v2.totals.failed = 0;

    const cmp = compareReports([
      { report: v1, sourcePath: "/tmp/exile-v1.1.0.json" },
      { report: v2, sourcePath: "/tmp/exile-main.json" },
    ]);

    expect(cmp.tools[0].key).toBe("exile-mcp:exile-v1.1.0");
    expect(cmp.tools[1].key).toBe("exile-mcp:exile-main");
    const matrix = buildTaskDiffMatrix(cmp.tools, 0);
    expect(matrix.pairwise[0].b_pass_a_fail.map((t: { id: string }) => t.id)).toEqual(["s22"]);
  });

  it("runs end-to-end via CLI with --results, --out-json, --out-md, and --weights", () => {
    const dir = makeTempDir();
    const aPath = join(dir, "a.json");
    const bPath = join(dir, "b.json");
    const outJson = join(dir, "out.json");
    const outMd = join(dir, "out.md");

    writeFileSync(aPath, JSON.stringify(makeFullToolFixture()), "utf8");
    writeFileSync(bPath, JSON.stringify(makeSpecialistRivalFixture()), "utf8");

    const res = spawnSync(
      process.execPath,
      [
        COMPARE_SCRIPT,
        "--results",
        `${aPath},${bPath}`,
        "--out-json",
        outJson,
        "--out-md",
        outMd,
        "--weights",
        '{"accuracy":0.5,"honesty":0.2,"synthetic":0.1,"perf":0.1,"efficiency":0.1}',
      ],
      { encoding: "utf8" },
    );

    expect(res.status).toBe(0);
    expect(res.stdout).toContain("# PoE 2 MCP Comparative Benchmark Leaderboard");
    expect(res.stdout).toContain("Accuracy **50%**");

    const savedJson = JSON.parse(readFileSync(outJson, "utf8"));
    expect(savedJson.schema_version).toBe(1);
    expect(savedJson.weights.accuracy).toBe(0.5);

    const savedMd = readFileSync(outMd, "utf8");
    expect(savedMd).toContain("Regex Helper MCP");
  });
});
