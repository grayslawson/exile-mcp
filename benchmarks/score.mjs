#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_TASKS_PATH = resolve(HERE, "tasks.json");

function normalizeTasks(tasksInput) {
  if (Array.isArray(tasksInput)) return tasksInput;
  if (tasksInput && Array.isArray(tasksInput.tasks)) return tasksInput.tasks;
  throw new Error("Invalid tasks format: expected array or { tasks: [...] }");
}

function buildResponseMap(runData) {
  const map = new Map();
  if (!runData) return map;

  if (Array.isArray(runData)) {
    for (const entry of runData) {
      if (!entry || typeof entry !== "object") continue;
      const id = entry.id ?? entry.taskId ?? entry.task_id;
      const text = entry.response ?? entry.output ?? entry.text ?? "";
      if (typeof id === "string" && id.trim()) {
        map.set(id, String(text));
      }
    }
    return map;
  }

  if (typeof runData === "object") {
    if (Array.isArray(runData.results)) {
      return buildResponseMap(runData.results);
    }
    if (runData.responses && typeof runData.responses === "object" && !Array.isArray(runData.responses)) {
      for (const [id, text] of Object.entries(runData.responses)) {
        map.set(id, String(text ?? ""));
      }
      return map;
    }
    for (const [id, val] of Object.entries(runData)) {
      if (typeof val === "string") {
        map.set(id, val);
      } else if (val && typeof val === "object" && typeof (val.response ?? val.output ?? val.text) === "string") {
        map.set(id, String(val.response ?? val.output ?? val.text));
      }
    }
  }
  return map;
}

/**
 * Evaluates a single deterministic check against an LLM response string.
 */
export function evaluateCheck(check, responseText) {
  const text = typeof responseText === "string" ? responseText : "";
  const hasContent = text.trim().length > 0;
  const isHallucinationCheck = Boolean(check.hallucination);

  if (!hasContent) {
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed: false,
      hallucinationTriggered: false,
      detail: "Empty or missing response",
    };
  }

  if (check.type === "regex") {
    const re = new RegExp(check.pattern, check.flags ?? "i");
    const m = text.match(re);
    const passed = Boolean(m);
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed,
      hallucinationTriggered: false,
      detail: passed ? `Matched: ${m[0].slice(0, 80).replace(/\s+/g, " ")}` : `Pattern /${check.pattern}/ did not match`,
    };
  }

  if (check.type === "not_regex") {
    const re = new RegExp(check.pattern, check.flags ?? "i");
    const m = text.match(re);
    const matched = Boolean(m);
    const passed = !matched;
    const hallucinationTriggered = isHallucinationCheck && matched;
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed,
      hallucinationTriggered,
      detail: passed
        ? "Forbidden pattern absent"
        : `Matched forbidden pattern: ${m[0].slice(0, 80).replace(/\s+/g, " ")}`,
    };
  }

  if (check.type === "number_range") {
    const candidates = [];
    if (check.pattern) {
      const flags = String(check.flags ?? "i").replace(/g/g, "") + "g";
      const re = new RegExp(check.pattern, flags);
      for (const m of text.matchAll(re)) {
        const raw = (m[1] ?? m[0] ?? "").replace(/,/g, "");
        const num = Number(raw);
        if (Number.isFinite(num)) candidates.push(num);
      }
    } else {
      for (const m of text.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)) {
        const num = Number(m[0].replace(/,/g, ""));
        if (Number.isFinite(num)) candidates.push(num);
      }
    }
    const min = typeof check.min === "number" ? check.min : -Infinity;
    const max = typeof check.max === "number" ? check.max : Infinity;
    const hit = candidates.find((n) => n >= min && n <= max);
    const passed = hit !== undefined;
    const hallucinationTriggered = isHallucinationCheck && !passed;
    return {
      id: check.id,
      type: check.type,
      description: check.description,
      passed,
      hallucinationTriggered,
      detail: passed
        ? `Value ${hit} within [${min}, ${max}]`
        : `No extracted number in [${min}, ${max}] (found: ${candidates.slice(0, 5).join(", ") || "none"})`,
    };
  }

  throw new Error(`Unsupported check type "${check.type}" on check "${check.id}"`);
}

/**
 * Deterministically grades a benchmark run against the canonical task suite.
 */
export function scoreRun(tasksInput, runData) {
  const tasks = normalizeTasks(tasksInput);
  const responses = buildResponseMap(runData);

  let passedTasks = 0;
  let totalChecks = 0;
  let passedChecks = 0;
  let hallucinationCount = 0;
  let totalHallucinationChecks = 0;

  const byPillar = {};
  const taskResults = [];

  for (const task of tasks) {
    if (!byPillar[task.pillar]) {
      byPillar[task.pillar] = {
        totalTasks: 0,
        passedTasks: 0,
        taskPassRate: 0,
        totalChecks: 0,
        passedChecks: 0,
        subCheckAccuracy: 0,
        hallucinationCount: 0,
      };
    }
    const pillarStats = byPillar[task.pillar];
    pillarStats.totalTasks += 1;

    const responseText = responses.get(task.id) ?? "";
    const checkResults = [];
    let taskPassedChecks = 0;
    let taskHallucinations = 0;

    for (const check of task.checks) {
      totalChecks += 1;
      pillarStats.totalChecks += 1;
      if (check.hallucination) totalHallucinationChecks += 1;

      const evaluated = evaluateCheck(check, responseText);
      checkResults.push(evaluated);
      if (evaluated.passed) {
        passedChecks += 1;
        pillarStats.passedChecks += 1;
        taskPassedChecks += 1;
      }
      if (evaluated.hallucinationTriggered) {
        hallucinationCount += 1;
        pillarStats.hallucinationCount += 1;
        taskHallucinations += 1;
      }
    }

    const taskAllPassed = task.checks.length > 0 && taskPassedChecks === task.checks.length;
    if (taskAllPassed) {
      passedTasks += 1;
      pillarStats.passedTasks += 1;
    }

    taskResults.push({
      id: task.id,
      pillar: task.pillar,
      passed: taskAllPassed,
      passedChecks: taskPassedChecks,
      totalChecks: task.checks.length,
      hallucinationCount: taskHallucinations,
      checks: checkResults,
    });
  }

  for (const stats of Object.values(byPillar)) {
    stats.taskPassRate = stats.totalTasks > 0 ? stats.passedTasks / stats.totalTasks : 0;
    stats.subCheckAccuracy = stats.totalChecks > 0 ? stats.passedChecks / stats.totalChecks : 0;
  }

  return {
    totalTasks: tasks.length,
    passedTasks,
    exactTaskPassRate: tasks.length > 0 ? passedTasks / tasks.length : 0,
    totalChecks,
    passedChecks,
    subCheckAccuracy: totalChecks > 0 ? passedChecks / totalChecks : 0,
    hallucinationCount,
    totalHallucinationChecks,
    byPillar,
    taskResults,
  };
}

function pct(rate) {
  return `${(rate * 100).toFixed(1)}%`;
}

function formatScoreReport(label, score) {
  const lines = [];
  lines.push(`=== ${label} ===`);
  lines.push(
    `Exact Task Pass Rate: ${score.passedTasks}/${score.totalTasks} (${pct(score.exactTaskPassRate)})`,
  );
  lines.push(
    `Sub-Check Accuracy:   ${score.passedChecks}/${score.totalChecks} (${pct(score.subCheckAccuracy)})`,
  );
  lines.push(
    `Hallucinations:       ${score.hallucinationCount}/${score.totalHallucinationChecks}`,
  );
  lines.push("Per-Pillar Breakdown:");
  for (const [pillar, p] of Object.entries(score.byPillar)) {
    lines.push(
      `  - ${pillar.padEnd(11)} tasks=${p.passedTasks}/${p.totalTasks} (${pct(p.taskPassRate).padStart(5)}) | checks=${p.passedChecks}/${p.totalChecks} (${pct(p.subCheckAccuracy).padStart(5)}) | hallucinations=${p.hallucinationCount}`,
    );
  }
  return lines.join("\n");
}

function parseCliArgs(argv) {
  let resultsPath = null;
  let tasksPath = DEFAULT_TASKS_PATH;
  let jsonOut = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tasks" && argv[i + 1]) {
      tasksPath = resolve(argv[++i]);
    } else if (arg === "--json") {
      jsonOut = true;
    } else if (!arg.startsWith("--") && !resultsPath) {
      resultsPath = resolve(arg);
    }
  }
  return { resultsPath, tasksPath, jsonOut };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1]);
  }
}

if (isMainModule()) {
  const { resultsPath, tasksPath, jsonOut } = parseCliArgs(process.argv.slice(2));
  if (!resultsPath) {
    console.error("Usage: node benchmarks/score.mjs <results.json> [--tasks benchmarks/tasks.json] [--json]");
    process.exit(1);
  }

  const allTasks = normalizeTasks(JSON.parse(readFileSync(tasksPath, "utf8")));
  const rawResults = JSON.parse(readFileSync(resultsPath, "utf8"));

  if (rawResults && typeof rawResults === "object" && rawResults.arms && typeof rawResults.arms === "object") {
    // If results file specifies a subset of task IDs, grade against that subset.
    const subsetIds = Array.isArray(rawResults.tasks)
      ? new Set(rawResults.tasks.map((t) => (typeof t === "string" ? t : t.id)))
      : null;
    const tasks = subsetIds ? allTasks.filter((t) => subsetIds.has(t.id)) : allTasks;

    const armScores = {};
    for (const [armName, armData] of Object.entries(rawResults.arms)) {
      armScores[armName] = scoreRun(tasks, armData);
    }
    if (jsonOut) {
      console.log(JSON.stringify(armScores, null, 2));
    } else {
      for (const [armName, sc] of Object.entries(armScores)) {
        console.log(formatScoreReport(`Arm: ${armName}`, sc));
        console.log("");
      }
      if (armScores.baseline && armScores.mcp) {
        const taskDelta = (armScores.mcp.exactTaskPassRate - armScores.baseline.exactTaskPassRate) * 100;
        const checkDelta = (armScores.mcp.subCheckAccuracy - armScores.baseline.subCheckAccuracy) * 100;
        const hallDelta = armScores.mcp.hallucinationCount - armScores.baseline.hallucinationCount;
        console.log(
          `Delta (mcp - baseline): tasks=${taskDelta >= 0 ? "+" : ""}${taskDelta.toFixed(1)} pp | checks=${checkDelta >= 0 ? "+" : ""}${checkDelta.toFixed(1)} pp | hallucinations=${hallDelta >= 0 ? "+" : ""}${hallDelta}`,
        );
      }
    }
    process.exit(0);
  }

  const score = scoreRun(allTasks, rawResults);
  if (jsonOut) {
    console.log(JSON.stringify(score, null, 2));
  } else {
    console.log(formatScoreReport("Benchmark Score", score));
  }
  process.exit(0);
}
