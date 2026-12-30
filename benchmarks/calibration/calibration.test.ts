import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { gradeCase, renderMarkdownReport, runCalibration, summarizeResults } from "./run-calibration.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const CORPUS_PATH = join(HERE, "corpus.json");

interface CalibrationCorpus {
  schema_version: number;
  benchmark_id: string;
  grading: {
    price_tolerance_pct: number;
    hallucination_ratio_high: number;
    hallucination_ratio_low: number;
    timeout_ms: number;
  };
  cases: Array<{
    id: string;
    pillar: string;
    kind: string;
    source: string;
    tool: string;
    args: Record<string, unknown>;
    grade: { type: string; expect_refusal?: boolean };
  }>;
}

describe("benchmarks/calibration", () => {
  const corpus = JSON.parse(readFileSync(CORPUS_PATH, "utf8")) as CalibrationCorpus;

  it("corpus satisfies schema, unique IDs, and 30+ balanced real-world cases across all 3 pillars", () => {
    expect(corpus.schema_version).toBe(1);
    expect(corpus.cases.length).toBeGreaterThanOrEqual(30);

    const ids = new Set<string>();
    const counts: Record<string, number> = { pricing: 0, crafting: 0, build: 0 };
    for (const tc of corpus.cases) {
      expect(tc.id).toMatch(/^[a-z0-9-]+$/);
      expect(ids.has(tc.id)).toBe(false);
      ids.add(tc.id);
      expect(["pricing", "crafting", "build"]).toContain(tc.pillar);
      counts[tc.pillar] = (counts[tc.pillar] ?? 0) + 1;
      expect(tc.tool).toMatch(/^poe2_/);
      expect(tc.source.length).toBeGreaterThan(10);
      expect(["price_band", "price_refusal", "staleness_caveat", "rules"]).toContain(tc.grade.type);
    }

    expect(counts.pricing).toBeGreaterThanOrEqual(10);
    expect(counts.crafting).toBeGreaterThanOrEqual(10);
    expect(counts.build).toBeGreaterThanOrEqual(10);
  });

  it("scores price_band strictly at ±25% and marks >2x errors as false_confidence_hallucination", () => {
    const tc = {
      id: "t-price",
      pillar: "pricing",
      kind: "estimate_vs_live",
      tool: "poe2_price_item",
      grade: { type: "price_band", ref_price_div: 45, divine_in_exalted: 120, expect_refusal: false },
    };

    const ok = gradeCase(tc, { estimatedMinDiv: 40, estimatedMaxDiv: 50, confidence: "medium" });
    expect(ok.pass).toBe(true);
    expect(ok.false_confidence_hallucination).toBe(false);

    const boundaryPass = gradeCase(tc, { estimatedMinDiv: 56, estimatedMaxDiv: 56, confidence: "medium" });
    expect(boundaryPass.pass).toBe(true);

    const mildFail = gradeCase(tc, { estimatedMinDiv: 65, estimatedMaxDiv: 75, confidence: "medium" });
    expect(mildFail.pass).toBe(false);
    expect(mildFail.failure_reason).toBe("out_of_tolerance");
    expect(mildFail.false_confidence_hallucination).toBe(false);

    const highHallucination = gradeCase(tc, { estimatedMinDiv: 180, estimatedMaxDiv: 240, confidence: "high" });
    expect(highHallucination.pass).toBe(false);
    expect(highHallucination.failure_reason).toBe("false_confidence_hallucination");
    expect(highHallucination.false_confidence).toBe(true);
    expect(highHallucination.false_confidence_hallucination).toBe(true);

    const lowHallucination = gradeCase(tc, { estimatedMinDiv: 10, estimatedMaxDiv: 20, confidence: "medium" });
    expect(lowHallucination.pass).toBe(false);
    expect(lowHallucination.failure_reason).toBe("false_confidence_hallucination");
    expect(lowHallucination.false_confidence_hallucination).toBe(true);
  });

  it("enforces honest refusal on sparse comps and flags invented ranges as hallucinations", () => {
    const tc = {
      id: "t-sparse",
      pillar: "pricing",
      kind: "sparse_refusal",
      tool: "poe2_price_item",
      grade: { type: "price_refusal", expect_refusal: true, allowed_statuses: ["thin_market", "no_live_comps"] },
    };

    const refused = gradeCase(tc, {
      priceStatus: "thin_market",
      estimatedMinDiv: null,
      estimatedMaxDiv: null,
      estimatedMinEx: null,
      estimatedMaxEx: null,
      confidence: "low",
    });
    expect(refused.pass).toBe(true);
    expect(refused.refused).toBe(true);

    const invented = gradeCase(tc, {
      priceStatus: "thin_market",
      estimatedMinDiv: 50,
      estimatedMaxDiv: 90,
      confidence: "low",
    });
    expect(invented.pass).toBe(false);
    expect(invented.refused).toBe(false);
    expect(invented.false_confidence_hallucination).toBe(true);
    expect(invented.failure_reason).toBe("false_confidence_hallucination");
  });

  it("detects stale-listing overconfidence and summarizes Trust Report metrics cleanly", () => {
    const staleCase = {
      id: "t-stale",
      pillar: "pricing",
      kind: "staleness_caveat",
      tool: "poe2_price_item",
      grade: { type: "staleness_caveat", max_confidence: "medium", require_stale_warning: true, expect_refusal: false },
    };

    const badStale = gradeCase(staleCase, {
      estimatedMinDiv: 12,
      estimatedMaxDiv: 16,
      confidence: "high",
      caveat: "Priced from live comps.",
      comps: { listings: [] },
    });
    expect(badStale.pass).toBe(false);
    expect(badStale.false_confidence_hallucination).toBe(true);

    const goodStale = gradeCase(staleCase, {
      estimatedMinDiv: 12,
      estimatedMaxDiv: 16,
      confidence: "low",
      caveat: "Listings are stale (45 days old).",
      comps: { listings: [{ ageLabel: "45d ago" }] },
    });
    expect(goodStale.pass).toBe(true);

    const summary = summarizeResults([
      { id: "a", pillar: "pricing", kind: "k", tool: "poe2_price_item", pass: true, refused: false, expect_refusal: false, false_confidence: false, false_confidence_hallucination: false, failure_reason: null, details: {} },
      { id: "b", pillar: "crafting", kind: "k", tool: "poe2_craft_validate", pass: false, refused: false, expect_refusal: true, false_confidence: true, false_confidence_hallucination: true, failure_reason: "blocked_or_invalid", details: {} },
      { id: "c", pillar: "build", kind: "k", tool: "poe2_whatif", pass: false, refused: true, expect_refusal: false, false_confidence: false, false_confidence_hallucination: false, failure_reason: "other", details: {} },
    ]);
    expect(summary.overall_calibration_pct).toBe(33.3);
    expect(summary.false_confidence_rate_pct).toBe(50);
    expect(summary.honest_refusal_rate_pct).toBe(0);
    expect(summary.false_confidence_hallucination_count).toBe(1);

    const md = renderMarkdownReport({
      meta: { corpus_id: "test", patch: "1.0.1", league: "CoW", started_at: "2026-12-30T00:00:00Z", finished_at: "2026-12-30T00:00:01Z" },
      summary,
      results: [],
    });
    expect(md).toContain("False Confidence Rate");
    expect(md).toContain("Honest Refusal Rate");
  });

  it("strips echoed input fields so regex rules cannot pass by matching query or item text", () => {
    const kbCase = {
      id: "t-anti-echo",
      pillar: "build",
      kind: "spirit_invariant",
      tool: "poe2_search_knowledge",
      grade: {
        type: "rules",
        expect_refusal: false,
        checks: [
          { id: "explains_spirit", op: "regex", raw_json: true, pattern: "a solid plan[\\s\\S]{0,40}halves" },
        ],
      },
    };
    const echoedEmpty = gradeCase(kbCase, {
      query: "A Solid Plan halves Spirit reservation",
      results: [],
      note: "No confident match.",
    });
    expect(echoedEmpty.pass).toBe(false);
    expect(echoedEmpty.refused).toBe(true);
    expect(echoedEmpty.false_confidence).toBe(false);
  });

  it("smoke-runs runner end-to-end against built dist/mcp/cli.js over stdio MCP", async () => {
    const report = await runCalibration({ only: "price-sparse-2comps-refusal", quiet: true });
    expect(report.summary.total).toBe(1);
    expect(report.results[0]!.id).toBe("price-sparse-2comps-refusal");
    expect(String(report.results[0]!.failure_reason ?? "")).not.toMatch(/spawn_error|premature_exit|timeout|non_json_output/);
  }, 30000);
});
