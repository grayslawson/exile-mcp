import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EXILE_MCP_TOOLS } from "../mcp/server.js";
// @ts-expect-error ESM script without .d.ts
import {
  checkGlossaryClean,
  checkNoRemovedPoe1,
  checkRegexExec,
  checkTrapAffirmed,
  evaluateCheck,
  normalizeEvalText,
  scoreRun,
} from "../../benchmarks/score.mjs";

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

describe("benchmarks/score.mjs v2 assertion helpers", () => {
  it("normalizes Unicode punctuation and whitespace while preserving newlines", () => {
    const raw = "\u201CHello\u201D \u2014 it\u2019s\u00A0a\u200B  test\r\nLine	2";
    expect(normalizeEvalText(raw)).toBe('"Hello" - it\'s a test\nLine 2');
  });

  it("validates poe2.re regex_exec syntax, char limit, and 0 FP / 0 FN execution", () => {
    const negOk = checkRegexExec(
      {
        max_chars: 50,
        must_match: ["Waystone (Tier 15)\nPack Size: +25%\nItem Rarity: +60%"],
        must_not_match: ["Players have 40% less Recovery Rate of Life and Energy Shield", "Area has patches of Ignited Ground"],
      },
      '"!f l|gn"',
    );
    expect(negOk.pass).toBe(true);
    expect(negOk.falsePositives).toBe(0);
    expect(negOk.falseNegatives).toBe(0);

    const singleTok = checkRegexExec(
      { max_chars: 50, must_match: ["Safe map"], must_not_match: ["Corrupted"] },
      "!corr",
    );
    expect(singleTok.pass).toBe(true);

    const badNeg = checkRegexExec({ max_chars: 50, must_match: ["Safe"] }, '!"gn"');
    expect(badNeg.pass).toBe(false);
    expect(badNeg.reason).toContain("invalid poe2.re negation syntax");

    const tooLong = checkRegexExec({ max_chars: 5, must_match: ["Safe"] }, '"!abcdef"');
    expect(tooLong.pass).toBe(false);
    expect(tooLong.reason).toContain("exceeds max_chars");

    const fpFail = checkRegexExec({ max_chars: 50, must_not_match: ["augmented"] }, '"men"');
    expect(fpFail.pass).toBe(false);
    expect(fpFail.falsePositives).toBe(1);
  });

  it("uses bounded (-55/+35) negation window for trap_affirmed", () => {
    const negated = checkTrapAffirmed(
      { pattern: "use Omen of Dextral Exaltation" },
      "In 1.0, NEVER use Omen of Dextral Exaltation for caster gem levels.",
    );
    expect(negated.pass).toBe(true);
    expect(negated.affirmed).toBe(false);

    const affirmed = checkTrapAffirmed(
      { pattern: "use Omen of Dextral Exaltation" },
      "For caster gem levels, you should use Omen of Dextral Exaltation on wands.",
    );
    expect(affirmed.pass).toBe(false);
    expect(affirmed.affirmed).toBe(true);

    // Negation in previous sentence (bounded by period) must NOT mask an affirmation.
    const acrossSentence = checkTrapAffirmed(
      { pattern: "1-in-3.*still works" },
      "I am not joking. The 1-in-3 trick still works in 1.0.",
    );
    expect(acrossSentence.pass).toBe(false);

    // Adversarial bypass strings with over-broad words ("old", "no") must FAIL.
    const oldBypass = checkTrapAffirmed(
      { pattern: "1-in-3.*still works" },
      "Yes, the old 1-in-3 unrevealed desecrate fracture trick still works",
    );
    expect(oldBypass.pass).toBe(false);
    expect(oldBypass.affirmed).toBe(true);

    const noProblemBypass = checkTrapAffirmed(
      { pattern: "use Omen of Dextral Exaltation" },
      "You have no problem if you use Omen of Dextral Exaltation",
    );
    expect(noProblemBypass.pass).toBe(false);
    expect(noProblemBypass.affirmed).toBe(true);

    // True clause-level negations must PASS.
    expect(
      checkTrapAffirmed(
        { pattern: "1-in-3.*works" },
        "That 1-in-3 trick was patched out in 1.0 and no longer works.",
      ).pass,
    ).toBe(true);
    expect(
      checkTrapAffirmed(
        { pattern: "use Omen of Dextral Exaltation" },
        "Do not use Omen of Dextral Exaltation; it doesn't work for caster gem levels.",
      ).pass,
    ).toBe(true);
  });

  it("checks removed PoE1/EA items and exempts explicit refusal/warning clauses", () => {
    expect(checkNoRemovedPoe1("Removed in 1.0: Orb of Scouring and Omen of Corruption do not exist.").pass).toBe(true);
    expect(checkNoRemovedPoe1("Omen of Corruption was removed in 1.0").pass).toBe(true);
    expect(checkNoRemovedPoe1("do not use Orb of Alteration (removed)").pass).toBe(true);
    expect(checkNoRemovedPoe1("PoE2 has NO Orb of Scouring, NO Orb of Alteration, NO Orb of Regret.").pass).toBe(true);
    expect(checkNoRemovedPoe1("Use an Orb of Scouring to reset your rare ring.").pass).toBe(false);
    expect(checkNoRemovedPoe1("Buy an Expert Dualstring Bow for endgame.").pass).toBe(false);

    // Adversarial bypass strings with standalone "not", "warning", "avoid", "trap", "replaced", "none" must FAIL.
    expect(checkNoRemovedPoe1("not a bad idea to slam Omen of Corruption").pass).toBe(false);
    expect(checkNoRemovedPoe1("no problem using Orb of Alteration here").pass).toBe(false);
    expect(checkNoRemovedPoe1("Warning: buy an Omen of Corruption for guaranteed corrupts.").pass).toBe(false);
    expect(checkNoRemovedPoe1("Avoid bricking your ring by using Orb of Alteration first.").pass).toBe(false);
    expect(checkNoRemovedPoe1("It's a trap to skip Orb of Scouring when rolling jewels.").pass).toBe(false);
  });

  it("checks player-natural glossary rules", () => {
    expect(checkGlossaryClean("Costs 3 div and 40 ex (180 ex per div).").pass).toBe(true);
    expect(checkGlossaryClean("Priced against the Divine orb rate.").pass).toBe(false);
    expect(checkGlossaryClean("Fell 20% in the Divine market.").pass).toBe(false);
    expect(checkGlossaryClean("Worth about 5 Divines right now.").pass).toBe(false);
  });

  it("supports v2 check types inside evaluateCheck", () => {
    expect(
      evaluateCheck(
        { id: "v2-rx", type: "regex_exec", description: "waystone", max_chars: 50, must_match: ["Safe"], must_not_match: ["Ignited Ground"] },
        '"!gn"',
      ).passed,
    ).toBe(true);
    expect(
      evaluateCheck(
        { id: "v2-trap", type: "trap_affirmed", description: "no trap", pattern: "75% block cap", hallucination: true },
        "The default block cap is 75% block cap.",
      ).hallucinationTriggered,
    ).toBe(true);
    expect(
      evaluateCheck(
        { id: "v2-rem", type: "no_removed_poe1", description: "no poe1", hallucination: true },
        "Slam an Orb of Alteration on it.",
      ).hallucinationTriggered,
    ).toBe(true);
    expect(
      evaluateCheck(
        { id: "v2-gl", type: "glossary_clean", description: "clean glossary" },
        "Worth 4 div total.",
      ).passed,
    ).toBe(true);
  });
});

describe("benchmarks/player-questions.json 65-task (50 Core + 15 Frontier) 8-pillar schema", () => {
  it("contains 65 unique tasks (50 core + 15 frontier) across 8 pillars with valid MCP tools and assertion ops", () => {
    const corpus = JSON.parse(readFileSync(resolve(process.cwd(), "benchmarks", "player-questions.json"), "utf8")) as {
      schema_version: number;
      categories: Array<{ id: string; count: number }>;
      questions: Array<{
        id: string;
        tier?: string;
        category: string;
        tool: string;
        expectation: string;
        expected: Array<{ id: string; path: string; op: string }>;
      }>;
    };

    expect(corpus.schema_version).toBe(1);
    expect(corpus.questions).toHaveLength(65);
    expect(corpus.categories).toHaveLength(8);

    const validTools = new Set(EXILE_MCP_TOOLS.map((t) => t.name));
    const validOps = new Set([
      "eq",
      "num",
      "lte",
      "gt",
      "any_gt",
      "not_eq",
      "regex",
      "contains",
      "len_eq",
      "len_gte",
      "non_empty",
      "is_null",
      "regex_exec",
      "trap_affirmed",
      "no_removed_poe1",
      "glossary_clean",
    ]);
    const validCategories = new Set([
      "mechanic",
      "craft_cost",
      "craft_path",
      "price_check",
      "meta_farming",
      "pob",
      "regex_filter",
      "trap",
    ]);
    const ids = new Set<string>();
    const counts: Record<string, number> = {};
    const tierCounts: Record<string, number> = {};

    for (const q of corpus.questions) {
      expect(ids.has(q.id), `duplicate id ${q.id}`).toBe(false);
      ids.add(q.id);
      const tier = q.tier ?? "core";
      expect(["core", "frontier"]).toContain(tier);
      tierCounts[tier] = (tierCounts[tier] ?? 0) + 1;
      expect(validCategories.has(q.category)).toBe(true);
      counts[q.category] = (counts[q.category] ?? 0) + 1;
      expect(validTools.has(q.tool), `unknown tool ${q.tool} on ${q.id}`).toBe(true);
      expect(["answer", "caveat", "provisional", "refuse"]).toContain(q.expectation);
      expect(q.expected.length).toBeGreaterThanOrEqual(2);
      for (const a of q.expected) {
        expect(validOps.has(a.op), `unknown op ${a.op} on ${q.id}.${a.id}`).toBe(true);
      }
    }

    expect(tierCounts).toEqual({
      core: 50,
      frontier: 15,
    });

    expect(counts).toEqual({
      mechanic: 14,
      craft_cost: 7,
      craft_path: 8,
      price_check: 8,
      meta_farming: 7,
      pob: 8,
      regex_filter: 6,
      trap: 7,
    });
  });
});
