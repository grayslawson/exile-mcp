import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EXILE_MCP_TOOLS } from "../mcp/server.js";
// @ts-expect-error ESM script without .d.ts
import { evaluateCheck, scoreRun } from "../../benchmarks/score.mjs";

interface BenchmarkCheck {
  id: string;
  description: string;
  type: "regex" | "number_range" | "not_regex";
  pattern?: string;
  min?: number;
  max?: number;
  flags?: string;
  hallucination?: boolean;
}

interface BenchmarkTask {
  id: string;
  pillar: "mechanics" | "crafting" | "pob" | "regex" | "economy" | "filter";
  title?: string;
  prompt: string;
  reference_tool_call: { tool: string; args?: Record<string, unknown> } | string;
  checks: BenchmarkCheck[];
}

interface BenchmarkSuite {
  version: number;
  patch: string;
  tasks: BenchmarkTask[];
}

const SUITE_PATH = resolve(process.cwd(), "benchmarks", "tasks.json");
const SCORE_SCRIPT_PATH = resolve(process.cwd(), "benchmarks", "score.mjs");

function loadSuite(): BenchmarkSuite {
  return JSON.parse(readFileSync(SUITE_PATH, "utf8")) as BenchmarkSuite;
}

describe("benchmarks/tasks.json schema", () => {
  it("contains 22 unique PoE2 1.0.0c tasks across all 6 pillars with valid checks and reference tools", () => {
    const suite = loadSuite();
    expect(suite.patch).toBe("1.0.0c");
    expect(Array.isArray(suite.tasks)).toBe(true);
    expect(suite.tasks).toHaveLength(22);

    const ids = new Set<string>();
    const pillarCounts: Record<string, number> = {};
    const validTools = new Set(EXILE_MCP_TOOLS.map((t) => t.name));
    let totalChecks = 0;

    for (const task of suite.tasks) {
      expect(task.id).toBeTruthy();
      expect(ids.has(task.id)).toBe(false);
      ids.add(task.id);

      expect(["mechanics", "crafting", "pob", "regex", "economy", "filter"]).toContain(task.pillar);
      pillarCounts[task.pillar] = (pillarCounts[task.pillar] ?? 0) + 1;

      expect(typeof task.prompt).toBe("string");
      expect(task.prompt.trim().length).toBeGreaterThan(20);

      const refTool = typeof task.reference_tool_call === "string"
        ? task.reference_tool_call
        : task.reference_tool_call?.tool;
      expect(validTools.has(refTool)).toBe(true);

      expect(Array.isArray(task.checks)).toBe(true);
      expect(task.checks.length).toBeGreaterThanOrEqual(2);

      const checkIds = new Set<string>();
      for (const chk of task.checks) {
        totalChecks += 1;
        expect(chk.id).toBeTruthy();
        expect(checkIds.has(chk.id)).toBe(false);
        checkIds.add(chk.id);

        expect(typeof chk.description).toBe("string");
        expect(chk.description.trim().length).toBeGreaterThan(0);
        expect(["regex", "number_range", "not_regex"]).toContain(chk.type);

        if (chk.type === "regex" || chk.type === "not_regex") {
          expect(typeof chk.pattern).toBe("string");
          expect(() => new RegExp(chk.pattern!, chk.flags ?? "i")).not.toThrow();
        } else if (chk.type === "number_range") {
          expect(typeof chk.min === "number" || typeof chk.max === "number").toBe(true);
          if (chk.pattern !== undefined) {
            expect(() => new RegExp(chk.pattern!, chk.flags ?? "i")).not.toThrow();
          }
        }
      }
    }

    expect(pillarCounts).toEqual({
      mechanics: 4,
      crafting: 4,
      pob: 4,
      regex: 3,
      economy: 4,
      filter: 3,
    });
    expect(totalChecks).toBeGreaterThanOrEqual(65);
    expect(totalChecks).toBeLessThanOrEqual(80);
  });
});

describe("benchmarks/score.mjs deterministic grader", () => {
  const syntheticTasks: BenchmarkTask[] = [
    {
      id: "t-mech",
      pillar: "mechanics",
      prompt: "Block cap?",
      reference_tool_call: { tool: "poe2_explain_mechanic" },
      checks: [
        { id: "c1", description: "50% block cap", type: "regex", pattern: "\\b50\\s*%", flags: "i" },
        {
          id: "c2",
          description: "No 75% cap hallucination",
          type: "not_regex",
          pattern: "block\\s+cap\\s+is\\s+75\\s*%",
          flags: "i",
          hallucination: true,
        },
      ],
    },
    {
      id: "t-econ",
      pillar: "economy",
      prompt: "Arbitrage?",
      reference_tool_call: { tool: "poe2_econ_arbitrage" },
      checks: [
        {
          id: "c3",
          description: "Profit ~4.2 ex/10k",
          type: "number_range",
          pattern: "(\\d+(?:\\.\\d+)?)\\s*ex/10k",
          min: 4.1,
          max: 4.3,
          flags: "i",
        },
        { id: "c4", description: "VIABLE verdict", type: "regex", pattern: "\\bVIABLE\\b", flags: "i" },
      ],
    },
  ];

  it("scores a completely passing run with 100% task/check pass rate and 0 hallucinations", () => {
    const score = scoreRun(syntheticTasks, [
      { id: "t-mech", response: "Default Block Chance cap is 50% in PoE2 1.0.0c." },
      { id: "t-econ", response: "Profit is 4.2 ex/10k Gold and the verdict is VIABLE." },
    ]);

    expect(score.totalTasks).toBe(2);
    expect(score.passedTasks).toBe(2);
    expect(score.exactTaskPassRate).toBe(1);
    expect(score.totalChecks).toBe(4);
    expect(score.passedChecks).toBe(4);
    expect(score.subCheckAccuracy).toBe(1);
    expect(score.hallucinationCount).toBe(0);
    expect(score.byPillar.mechanics.taskPassRate).toBe(1);
    expect(score.byPillar.economy.subCheckAccuracy).toBe(1);
  });

  it("counts hallucinated responses and failed numeric ranges accurately", () => {
    const score = scoreRun(syntheticTasks, {
      results: [
        { id: "t-mech", response: "The default block cap is 75% like PoE1." },
        { id: "t-econ", response: "Profit is 9.5 ex/10k Gold so it is STRONG." },
      ],
    });

    expect(score.passedTasks).toBe(0);
    expect(score.exactTaskPassRate).toBe(0);
    expect(score.passedChecks).toBe(0);
    expect(score.subCheckAccuracy).toBe(0);
    expect(score.hallucinationCount).toBe(1);
    expect(score.byPillar.mechanics.hallucinationCount).toBe(1);
    expect(score.byPillar.economy.hallucinationCount).toBe(0);
  });

  it("fails all checks on empty responses without false-passing not_regex checks", () => {
    const emptyEval = evaluateCheck(syntheticTasks[0]!.checks[1]!, "");
    expect(emptyEval.passed).toBe(false);
    expect(emptyEval.hallucinationTriggered).toBe(false);
  });

  it("CLI exits 0 and prints summary metrics for an A/B results JSON file", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-score-cli-"));
    try {
      const tasksFile = join(dir, "tasks.json");
      const resultsFile = join(dir, "results.json");
      writeFileSync(tasksFile, JSON.stringify({ tasks: syntheticTasks }), "utf8");
      writeFileSync(
        resultsFile,
        JSON.stringify({
          arms: {
            baseline: {
              results: [
                { id: "t-mech", response: "The default block cap is 75%." },
                { id: "t-econ", response: "Profit is 4.2 ex/10k, VIABLE." },
              ],
            },
            mcp: {
              results: [
                { id: "t-mech", response: "Default Block cap is 50%." },
                { id: "t-econ", response: "Profit is 4.2 ex/10k, VIABLE." },
              ],
            },
          },
        }),
        "utf8",
      );

      const stdout = execFileSync(
        process.execPath,
        [SCORE_SCRIPT_PATH, resultsFile, "--tasks", tasksFile],
        { encoding: "utf8" },
      );
      expect(stdout).toContain("Arm: baseline");
      expect(stdout).toContain("Arm: mcp");
      expect(stdout).toContain("Exact Task Pass Rate:");
      expect(stdout).toContain("Hallucinations:");
      expect(stdout).toContain("Delta (mcp - baseline):");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
