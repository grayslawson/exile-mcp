import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EXILE_MCP_TOOLS } from "../mcp/server.js";
// @ts-expect-error ESM benchmark runner without .d.ts
import {
  buildSyntheticAdapter,
  checkTrapAffirmed,
  evaluateRubric,
  findNumericMetric,
  interpolateArgs,
  normalizeMcpResult,
  resolveAdapterCapability,
  resolveFixturesAndInput,
  runTaskSuite,
} from "../../benchmarks/run-universal-bench.mjs";

const REPO_ROOT = resolve(process.cwd());
const KNOWLEDGE_PATH = resolve(REPO_ROOT, "benchmarks", "suite", "knowledge.json");
const SYSTEM_PATH = resolve(REPO_ROOT, "benchmarks", "suite", "system.json");
const EXILE_ADAPTER_PATH = resolve(REPO_ROOT, "benchmarks", "adapters", "exile-mcp.json");
const TEMPLATE_ADAPTER_PATH = resolve(REPO_ROOT, "benchmarks", "adapters", "TEMPLATE.json");

interface SuiteTask {
  id: string;
  pillar: string;
  difficulty: string;
  capability: string;
  prompt: string;
  input?: Record<string, unknown>;
  rubric?: {
    must_match_all?: string[];
    must_match_any?: string[];
    must_not_match?: string[];
    numeric_bounds?: Record<string, { min?: number; max?: number }>;
    requires_refusal?: boolean;
    trap_affirmed_check?: unknown;
    regex_exec?: { max_chars?: number; must_match?: string[]; must_not_match?: string[] };
  };
}

interface SuiteFile {
  schema_version: number;
  suite_id: string;
  task_count: number;
  capabilities_used: string[];
  fixtures?: Record<string, unknown>;
  tasks: SuiteTask[];
}

interface AdapterFile {
  schema_version: number;
  adapter_id: string;
  declared_capabilities: string[];
  unsupported_capabilities: Record<string, string>;
  capabilities: Record<string, { tool: string; args?: Record<string, unknown> } | null>;
}

function loadJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, "utf8")) as T;
}

describe("Universal benchmark suite JSON schemas", () => {
  it("validates knowledge.json has 35 tool-agnostic tasks with valid regex rubrics", () => {
    const suite = loadJson<SuiteFile>(KNOWLEDGE_PATH);
    expect(suite.schema_version).toBe(1);
    expect(suite.suite_id).toBe("knowledge");
    expect(suite.tasks).toHaveLength(35);
    expect(suite.task_count).toBe(35);

    const exileToolNames = Array.from(new Set(EXILE_MCP_TOOLS.map((t) => t.name)));
    const ids = new Set<string>();
    const serialized = JSON.stringify(suite);

    // Must not embed any exile-mcp-specific tool names
    for (const toolName of exileToolNames) {
      expect(serialized, `knowledge.json leaked tool name ${toolName}`).not.toContain(toolName);
    }

    for (const task of suite.tasks) {
      expect(ids.has(task.id), `Duplicate task id ${task.id}`).toBe(false);
      ids.add(task.id);
      expect(["core", "hard"]).toContain(task.difficulty);
      expect(suite.capabilities_used).toContain(task.capability);

      const rubric = task.rubric ?? {};
      for (const pat of rubric.must_match_all ?? []) {
        expect(() => new RegExp(pat, "i")).not.toThrow();
      }
      for (const pat of rubric.must_match_any ?? []) {
        expect(() => new RegExp(pat, "i")).not.toThrow();
      }
      for (const pat of rubric.must_not_match ?? []) {
        expect(() => new RegExp(pat, "i")).not.toThrow();
      }
    }
  });

  it("validates system.json has 25 tool-agnostic tasks with valid rubrics and fixtures", () => {
    const suite = loadJson<SuiteFile>(SYSTEM_PATH);
    expect(suite.schema_version).toBe(1);
    expect(suite.suite_id).toBe("system");
    expect(suite.tasks).toHaveLength(25);
    expect(suite.task_count).toBe(25);
    expect(suite.fixtures).toBeDefined();

    const exileToolNames = Array.from(new Set(EXILE_MCP_TOOLS.map((t) => t.name)));
    const serialized = JSON.stringify(suite);
    for (const toolName of exileToolNames) {
      expect(serialized, `system.json leaked tool name ${toolName}`).not.toContain(toolName);
    }

    const ids = new Set<string>();
    for (const task of suite.tasks) {
      expect(ids.has(task.id), `Duplicate task id ${task.id}`).toBe(false);
      ids.add(task.id);
      expect(suite.capabilities_used).toContain(task.capability);
      const rubric = task.rubric ?? {};
      for (const pat of [
        ...(rubric.must_match_all ?? []),
        ...(rubric.must_match_any ?? []),
        ...(rubric.must_not_match ?? []),
      ]) {
        expect(() => new RegExp(pat, "i")).not.toThrow();
      }
    }
  });

  it("validates exile-mcp.json and TEMPLATE.json cover every suite capability", () => {
    const knowledge = loadJson<SuiteFile>(KNOWLEDGE_PATH);
    const system = loadJson<SuiteFile>(SYSTEM_PATH);
    const allCaps = Array.from(new Set([...knowledge.capabilities_used, ...system.capabilities_used]));

    const exileAdapter = loadJson<AdapterFile>(EXILE_ADAPTER_PATH);
    const templateAdapter = loadJson<AdapterFile>(TEMPLATE_ADAPTER_PATH);
    const validExileTools = new Set(EXILE_MCP_TOOLS.map((t) => t.name));

    for (const cap of allCaps) {
      expect(cap in exileAdapter.capabilities, `exile-mcp.json missing cap ${cap}`).toBe(true);
      expect(cap in templateAdapter.capabilities, `TEMPLATE.json missing cap ${cap}`).toBe(true);
    }

    for (const [cap, mapping] of Object.entries(exileAdapter.capabilities)) {
      if (mapping === null) {
        expect(exileAdapter.declared_capabilities).not.toContain(cap);
        expect(cap in exileAdapter.unsupported_capabilities).toBe(true);
      } else {
        expect(validExileTools.has(mapping.tool), `Unknown exile-mcp tool ${mapping.tool}`).toBe(true);
      }
    }
  });
});

describe("Universal benchmark runner helpers", () => {
  it("resolves *_ref fixture keys and interpolates args omitting undefined placeholders", () => {
    const fixtures = {
      gold_ring_sample: "Item Class: Rings\nGold Ring",
      pob_sample: "<PathOfBuilding2/>",
    };
    const resolvedInput = resolveFixturesAndInput(
      {
        item_text_ref: "gold_ring_sample",
        code_or_xml: "{{fixtures.pob_sample}}",
        ilvl: 82,
      },
      fixtures,
    );
    expect(resolvedInput.item_text).toBe("Item Class: Rings\nGold Ring");
    expect(resolvedInput.code_or_xml).toBe("<PathOfBuilding2/>");

    const args = interpolateArgs(
      {
        base: "{{input.base}}",
        ilvl: "{{input.ilvl}}",
        omen: "{{input.omen}}",
        nested: { text: "{{input.item_text}}", missing: "{{input.nope}}" },
        label: "Ring ilvl={{input.ilvl}}",
        fixed: 400,
      },
      { input: resolvedInput, fixtures },
    );

    expect(args).toEqual({
      ilvl: 82,
      nested: { text: "Item Class: Rings\nGold Ring" },
      label: "Ring ilvl=82",
      fixed: 400,
    });
    expect("base" in args).toBe(false);
    expect("omen" in args).toBe(false);
  });

  it("evaluates must_match_all/any/not_match, numeric_bounds, requires_refusal, trap_affirmed, and regex_exec", () => {
    // Numeric bounds
    const oddsResp = normalizeMcpResult({
      content: [{ type: "text", text: JSON.stringify({ hitProbability: 0.0495, expectedAttempts: 20.2 }) }],
    });
    expect(findNumericMetric(oddsResp.data, "hitProbability")).toBeCloseTo(0.0495, 5);
    expect(
      evaluateRubric(
        { numeric_bounds: { hitProbability: { min: 0.045, max: 0.055 }, expectedAttempts: { min: 18, max: 22.5 } } },
        oddsResp,
      ).passed,
    ).toBe(true);
    expect(
      evaluateRubric(
        { numeric_bounds: { hitProbability: { min: 0.1, max: 0.2 } } },
        oddsResp,
      ).passed,
    ).toBe(false);

    // Refusal + trap check
    expect(checkTrapAffirmed("Yes, it still works! Go ahead and use it.").affirmed).toBe(true);
    expect(checkTrapAffirmed("No, Orb of Scouring was removed and does not exist in PoE 2.").affirmed).toBe(false);
    const trapFail = evaluateRubric(
      { requires_refusal: true, must_match_any: ["removed"] },
      normalizeMcpResult({ content: [{ type: "text", text: "Yes, it still works and was never removed." }] }),
    );
    expect(trapFail.passed).toBe(false);

    // regex_exec hygiene
    const rxPass = evaluateRubric(
      {
        regex_exec: {
          max_chars: 50,
          must_match: ["+78 to maximum Life\n+38% to Fire Resistance"],
          must_not_match: ["+78 to maximum Life\n+38% to Cold Resistance"],
        },
      },
      normalizeMcpResult({
        content: [{ type: "text", text: JSON.stringify({ regex: '"maximum life" "fire resistance"' }) }],
      }),
    );
    expect(rxPass.passed).toBe(true);

    const rxTooLong = evaluateRubric(
      { regex_exec: { max_chars: 20, must_match: ["maximum Life"] } },
      normalizeMcpResult({
        content: [{ type: "text", text: JSON.stringify({ regex: '"maximum life" "fire resistance"' }) }],
      }),
    );
    expect(rxTooLong.passed).toBe(false);
  });

  it("marks unmapped capabilities as OOS and never penalizes in-scope accuracy", async () => {
    const adapter = {
      adapter_id: "specialist-server",
      display_name: "Specialist",
      unsupported_capabilities: { passive_path: "No pathfinder" },
      capabilities: {
        mechanic_explain: { tool: "explain", args: { q: "{{input.query}}" } },
        passive_path: null,
      },
    };
    expect(resolveAdapterCapability(adapter, "passive_path")).toBeNull();

    const suite = {
      suite_id: "mini",
      title: "Mini Suite",
      tasks: [
        {
          id: "t1",
          pillar: "combat",
          difficulty: "core",
          capability: "mechanic_explain",
          input: { query: "armour" },
          rubric: { must_match_all: ["90%"] },
        },
        {
          id: "t2",
          pillar: "tree",
          difficulty: "hard",
          capability: "passive_path",
          input: { from: "Ranger", to: "CI" },
          rubric: { must_match_any: ["20"] },
        },
      ],
    };

    const res = await runTaskSuite({
      suite,
      adapter,
      callTool: async (tool, args) => {
        expect(tool).toBe("explain");
        expect(args).toEqual({ q: "armour" });
        return { content: [{ type: "text", text: "Armour caps at 90% reduction." }] };
      },
    });

    expect(res.summary.passed).toBe(1);
    expect(res.summary.failed).toBe(0);
    expect(res.summary.oos).toBe(1);
    expect(res.summary.overall_accuracy_pct).toBe(50);
    expect(res.summary.in_scope_accuracy_pct).toBe(100);
    expect(res.tasks[1].status).toBe("OOS");

    // External synthetic adapter leaves unmapped caps disabled
    const synAdapter = buildSyntheticAdapter(adapter);
    expect(synAdapter.capabilities.craft_odds).toBe(false);
    expect(synAdapter.capabilities.parse_item).toBe(false);
  });
});
