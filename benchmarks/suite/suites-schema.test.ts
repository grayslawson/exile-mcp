import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

interface NumericBound {
  min?: number;
  max?: number;
}

interface RegexExecSpec {
  max_chars?: number;
  must_match?: string[];
  must_not_match?: string[];
}

interface TaskRubric {
  requires_refusal?: boolean;
  trap_affirmed_check?: boolean | string | { pattern: string; flags?: string };
  must_match_all?: string[];
  must_match_any?: string[];
  must_not_match?: string[];
  numeric_bounds?: Record<string, NumericBound>;
  regex_exec?: RegexExecSpec;
}

interface BenchmarkTask {
  id: string;
  pillar: string;
  difficulty: "core" | "hard" | string;
  capability: string;
  prompt: string;
  input: Record<string, unknown>;
  oracle: string;
  rubric: TaskRubric;
  notes?: string;
}

interface BenchmarkSuite {
  schema_version: number;
  suite_id: string;
  title: string;
  description: string;
  patch: string;
  league: string;
  task_count: number;
  capabilities_used: string[];
  fixtures?: Record<string, unknown>;
  tasks: BenchmarkTask[];
}

interface AdapterSpec {
  declared_capabilities: string[];
  capabilities: Record<string, { tool: string; args?: Record<string, unknown> }>;
}

const SUITE_DIR = resolve(process.cwd(), "benchmarks/suite");
const ADAPTER_PATH = resolve(process.cwd(), "benchmarks/adapters/exile-mcp.json");

const adapter: AdapterSpec = JSON.parse(readFileSync(ADAPTER_PATH, "utf8"));
const knowledgeSuite: BenchmarkSuite = JSON.parse(readFileSync(resolve(SUITE_DIR, "knowledge.json"), "utf8"));
const systemSuite: BenchmarkSuite = JSON.parse(readFileSync(resolve(SUITE_DIR, "system.json"), "utf8"));

const declaredCaps = new Set(adapter.declared_capabilities);

function assertCompilableRegex(pattern: string, flags = "i", context: string): void {
  expect(() => new RegExp(pattern, flags), `Invalid regex in ${context}: ${pattern}`).not.toThrow();
}

describe("benchmark suite schema integrity", () => {
  for (const suite of [knowledgeSuite, systemSuite]) {
    describe(`${suite.suite_id}.json`, () => {
      it("has valid top-level metadata and matching task_count", () => {
        expect(suite.schema_version).toBe(1);
        expect(suite.suite_id.length).toBeGreaterThan(0);
        expect(suite.title.length).toBeGreaterThan(0);
        expect(suite.description.length).toBeGreaterThan(0);
        expect(suite.patch).toBe("1.0.1");
        expect(Array.isArray(suite.tasks)).toBe(true);
        expect(suite.task_count).toBe(suite.tasks.length);
      });

      it("has unique task IDs and required fields on every task", () => {
        const seen = new Set<string>();
        for (const task of suite.tasks) {
          expect(task.id, "task id must be non-empty").toMatch(/^[ks]\d{2,}$/);
          expect(seen.has(task.id), `duplicate task id: ${task.id}`).toBe(false);
          seen.add(task.id);

          expect(task.pillar.trim().length, `${task.id} pillar`).toBeGreaterThan(0);
          expect(["core", "hard"]).toContain(task.difficulty);
          expect(task.prompt.trim().length, `${task.id} prompt`).toBeGreaterThan(0);
          expect(task.oracle.trim().length, `${task.id} oracle`).toBeGreaterThan(0);
          expect(typeof task.input, `${task.id} input`).toBe("object");
          expect(task.input, `${task.id} input non-null`).not.toBeNull();
          expect(typeof task.rubric, `${task.id} rubric`).toBe("object");
          expect(task.rubric, `${task.id} rubric non-null`).not.toBeNull();
        }
      });

      it("uses only declared capabilities present in exile-mcp adapter and capabilities_used", () => {
        const usedSet = new Set(suite.capabilities_used);
        for (const cap of suite.capabilities_used) {
          expect(declaredCaps.has(cap), `capabilities_used contains undeclared cap: ${cap}`).toBe(true);
          expect(adapter.capabilities[cap]?.tool, `adapter missing tool mapping for cap: ${cap}`).toBeTruthy();
        }

        const actuallyUsed = new Set<string>();
        for (const task of suite.tasks) {
          expect(declaredCaps.has(task.capability), `${task.id} uses undeclared cap: ${task.capability}`).toBe(true);
          expect(usedSet.has(task.capability), `${task.id} cap missing from capabilities_used: ${task.capability}`).toBe(
            true,
          );
          actuallyUsed.add(task.capability);
        }

        for (const cap of suite.capabilities_used) {
          expect(actuallyUsed.has(cap), `stale capability in capabilities_used: ${cap}`).toBe(true);
        }
      });

      it("has compilable regexes in must_match_all, must_match_any, must_not_match, and trap_affirmed_check", () => {
        for (const task of suite.tasks) {
          const r = task.rubric;
          for (const field of ["must_match_all", "must_match_any", "must_not_match"] as const) {
            const list = r[field];
            if (list === undefined) continue;
            expect(Array.isArray(list), `${task.id}.${field} must be an array`).toBe(true);
            for (const pat of list) {
              expect(typeof pat, `${task.id}.${field} entry must be string`).toBe("string");
              expect(pat.length, `${task.id}.${field} entry must be non-empty`).toBeGreaterThan(0);
              assertCompilableRegex(pat, "i", `${task.id}.${field}`);
            }
          }

          if (typeof r.trap_affirmed_check === "string") {
            assertCompilableRegex(r.trap_affirmed_check, "i", `${task.id}.trap_affirmed_check`);
          } else if (r.trap_affirmed_check && typeof r.trap_affirmed_check === "object") {
            assertCompilableRegex(
              r.trap_affirmed_check.pattern,
              r.trap_affirmed_check.flags ?? "i",
              `${task.id}.trap_affirmed_check`,
            );
          }

          if (r.numeric_bounds) {
            for (const [metric, bounds] of Object.entries(r.numeric_bounds)) {
              if (bounds.min !== undefined && bounds.max !== undefined) {
                expect(bounds.min, `${task.id}.numeric_bounds.${metric}`).toBeLessThanOrEqual(bounds.max);
              }
            }
          }

          if (r.regex_exec) {
            if (r.regex_exec.max_chars !== undefined) {
              expect(r.regex_exec.max_chars, `${task.id}.regex_exec.max_chars`).toBeGreaterThan(0);
            }
            if (r.regex_exec.must_match) {
              expect(Array.isArray(r.regex_exec.must_match)).toBe(true);
            }
            if (r.regex_exec.must_not_match) {
              expect(Array.isArray(r.regex_exec.must_not_match)).toBe(true);
            }
          }
        }
      });

      it("resolves every *_ref fixture pointer against suite.fixtures", () => {
        const fixtures = suite.fixtures ?? {};
        for (const task of suite.tasks) {
          for (const [key, val] of Object.entries(task.input)) {
            if (key.endsWith("_ref") && typeof val === "string") {
              expect(
                Object.prototype.hasOwnProperty.call(fixtures, val),
                `${task.id}.input.${key} references missing fixture "${val}"`,
              ).toBe(true);
            }
          }
        }
      });
    });
  }

  it("maintains unique task IDs across both suites and expanded task counts", () => {
    const allIds = [...knowledgeSuite.tasks, ...systemSuite.tasks].map((t) => t.id);
    expect(new Set(allIds).size).toBe(allIds.length);
    expect(knowledgeSuite.tasks.length).toBeGreaterThanOrEqual(60);
    expect(systemSuite.tasks.length).toBeGreaterThanOrEqual(45);
  });
});
