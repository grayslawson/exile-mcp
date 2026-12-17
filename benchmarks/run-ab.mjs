#!/usr/bin/env node
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreRun } from "./score.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, "..");
const DEFAULT_TASKS_PATH = resolve(HERE, "tasks.json");
const DEFAULT_OUT_PATH = resolve(HERE, "results", "claude-ab.json");
const MCP_CLI_PATH = resolve(REPO_ROOT, "dist", "mcp", "cli.js");

function parseArgs(argv) {
  const opts = {
    arm: "both",
    provider: "claude-cli",
    model: undefined,
    limit: undefined,
    stratified: false,
    tasksPath: DEFAULT_TASKS_PATH,
    outPath: DEFAULT_OUT_PATH,
    concurrency: 3,
    timeoutMs: 120_000,
    claudeBin: process.env.CLAUDE_BIN || undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--arm" && argv[i + 1]) opts.arm = argv[++i];
    else if (arg === "--provider" && argv[i + 1]) opts.provider = argv[++i];
    else if (arg === "--model" && argv[i + 1]) opts.model = argv[++i];
    else if (arg === "--limit" && argv[i + 1]) opts.limit = Number(argv[++i]);
    else if (arg === "--stratified") opts.stratified = true;
    else if (arg === "--tasks" && argv[i + 1]) opts.tasksPath = resolve(argv[++i]);
    else if (arg === "--out" && argv[i + 1]) opts.outPath = resolve(argv[++i]);
    else if (arg === "--concurrency" && argv[i + 1]) opts.concurrency = Math.max(1, Number(argv[++i]) || 1);
    else if (arg === "--timeout-ms" && argv[i + 1]) opts.timeoutMs = Math.max(5000, Number(argv[++i]) || 120_000);
    else if (arg === "--claude-bin" && argv[i + 1]) opts.claudeBin = argv[++i];
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node benchmarks/run-ab.mjs [--arm baseline|mcp|both] [--provider claude-cli] [--model <m>] [--limit <N>] [--stratified] [--concurrency <N>] [--out <path>]",
      );
      process.exit(0);
    }
  }

  if (!["baseline", "mcp", "both"].includes(opts.arm)) {
    throw new Error(`Invalid --arm "${opts.arm}". Expected baseline, mcp, or both.`);
  }
  if (opts.provider !== "claude-cli") {
    throw new Error(`Unsupported --provider "${opts.provider}". Only "claude-cli" is currently supported.`);
  }
  return opts;
}

function resolveClaudeBin(explicitBin) {
  const candidates = [
    explicitBin,
    "claude",
    process.platform === "win32" ? join(process.env.USERPROFILE || "", ".local", "bin", "claude.exe") : null,
  ].filter(Boolean);

  for (const bin of candidates) {
    const probe = spawnSync(bin, ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    if (!probe.error && probe.status === 0) {
      return { bin, version: (probe.stdout || "").trim() };
    }
  }
  throw new Error(
    `Could not find a working "claude" CLI binary (checked: ${candidates.join(", ")}). Pass --claude-bin <path> or set CLAUDE_BIN.`,
  );
}

function selectTasks(allTasks, limit, stratified) {
  if (!limit || !Number.isFinite(limit) || limit <= 0 || limit >= allTasks.length) {
    return allTasks;
  }
  if (!stratified) {
    return allTasks.slice(0, limit);
  }
  const byPillar = new Map();
  for (const t of allTasks) {
    if (!byPillar.has(t.pillar)) byPillar.set(t.pillar, []);
    byPillar.get(t.pillar).push(t);
  }
  const picked = [];
  const pillars = [...byPillar.keys()];
  let round = 0;
  while (picked.length < limit) {
    let addedInRound = false;
    for (const p of pillars) {
      if (picked.length >= limit) break;
      const list = byPillar.get(p);
      if (round < list.length) {
        picked.push(list[round]);
        addedInRound = true;
      }
    }
    if (!addedInRound) break;
    round += 1;
  }
  return picked;
}

function runClaudePrompt({ claudeBin, model, mcpConfigPath, cwd, prompt, isMcpArm, timeoutMs }) {
  return new Promise((resolvePromise) => {
    const args = [
      "-p",
      "--tools",
      "",
      "--strict-mcp-config",
      "--mcp-config",
      mcpConfigPath,
      "--no-session-persistence",
      "--output-format",
      "text",
    ];
    if (isMcpArm) {
      args.push("--dangerously-skip-permissions");
    }
    if (model) {
      args.push("--model", model);
    }

    const fullPrompt = isMcpArm
      ? `You have exile-mcp tools attached for Path of Exile 2 (1.0.0c). Call the relevant exile-mcp tool(s) to verify all numbers, item/gem names, mechanics, regexes, PoB stats, prices, and filter findings before answering.\n\n${prompt}`
      : prompt;

    const start = Date.now();
    const child = spawn(claudeBin, args, {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolvePromise({
        exitCode: -1,
        durationMs: Date.now() - start,
        response: "",
        stderr: stderr.trim(),
        error: err.message,
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      resolvePromise({
        exitCode: code ?? -1,
        durationMs: Date.now() - start,
        response: stdout.trim(),
        stderr: stderr.trim(),
        ...(timedOut ? { error: `Timed out after ${timeoutMs}ms` } : {}),
      });
    });

    child.stdin.write(fullPrompt, "utf8");
    child.stdin.end();
  });
}

async function runArm({ armName, tasks, claudeBin, model, mcpConfigPath, cwd, concurrency, timeoutMs }) {
  const isMcpArm = armName === "mcp";
  const results = new Array(tasks.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx;
      nextIdx += 1;
      if (idx >= tasks.length) break;
      const task = tasks[idx];
      const run = await runClaudePrompt({
        claudeBin,
        model,
        mcpConfigPath,
        cwd,
        prompt: task.prompt,
        isMcpArm,
        timeoutMs,
      });
      const singleScore = scoreRun([task], [{ id: task.id, response: run.response }]);
      const taskGrade = singleScore.taskResults[0];
      results[idx] = {
        id: task.id,
        pillar: task.pillar,
        arm: armName,
        passed: taskGrade.passed,
        passedChecks: taskGrade.passedChecks,
        totalChecks: taskGrade.totalChecks,
        hallucinationCount: taskGrade.hallucinationCount,
        durationMs: run.durationMs,
        exitCode: run.exitCode,
        ...(run.error ? { error: run.error } : {}),
        ...(run.stderr ? { stderr: run.stderr } : {}),
        response: run.response,
        checks: taskGrade.checks,
      };
      console.error(
        `[${armName}] ${idx + 1}/${tasks.length} ${task.id} -> ${taskGrade.passed ? "PASS" : "FAIL"} (${taskGrade.passedChecks}/${taskGrade.totalChecks}, ${run.durationMs}ms)`,
      );
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, tasks.length) }, () => worker());
  await Promise.all(workers);

  const summary = scoreRun(tasks, results);
  return { summary, results };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const rawTasks = JSON.parse(readFileSync(opts.tasksPath, "utf8"));
  const allTasks = Array.isArray(rawTasks) ? rawTasks : rawTasks.tasks;
  const selectedTasks = selectTasks(allTasks, opts.limit, opts.stratified);

  if ((opts.arm === "mcp" || opts.arm === "both") && !existsSync(MCP_CLI_PATH)) {
    throw new Error(`Missing built MCP CLI at ${MCP_CLI_PATH}. Run "npm run build" first.`);
  }

  const { bin: claudeBin, version: claudeVersion } = resolveClaudeBin(opts.claudeBin);
  const workDir = mkdtempSync(join(tmpdir(), "exile-mcp-ab-"));

  try {
    const baselineCfgPath = join(workDir, "baseline-mcp.json");
    const mcpCfgPath = join(workDir, "exile-mcp.json");
    writeFileSync(baselineCfgPath, JSON.stringify({ mcpServers: {} }, null, 2), "utf8");
    writeFileSync(
      mcpCfgPath,
      JSON.stringify(
        {
          mcpServers: {
            "exile-mcp": {
              command: "node",
              args: [MCP_CLI_PATH.replace(/\\/g, "/")],
            },
          },
        },
        null,
        2,
      ),
      "utf8",
    );

    const arms = {};
    const armOrder = opts.arm === "both" ? ["baseline", "mcp"] : [opts.arm];
    for (const armName of armOrder) {
      arms[armName] = await runArm({
        armName,
        tasks: selectedTasks,
        claudeBin,
        model: opts.model,
        mcpConfigPath: armName === "mcp" ? mcpCfgPath : baselineCfgPath,
        cwd: workDir,
        concurrency: opts.concurrency,
        timeoutMs: opts.timeoutMs,
      });
    }

    const totalChecks = selectedTasks.reduce((acc, t) => acc + t.checks.length, 0);
    const payload = {
      meta: {
        benchmark: "exile-mcp-ab",
        patch: rawTasks.patch ?? "1.0.0c",
        provider: opts.provider,
        claudeVersion,
        model: opts.model ?? "default",
        arm: opts.arm,
        stratified: opts.stratified,
        taskCount: selectedTasks.length,
        totalChecks,
        generatedAt: new Date().toISOString(),
      },
      tasks: selectedTasks.map((t) => ({ id: t.id, pillar: t.pillar, title: t.title })),
      arms,
    };

    mkdirSync(dirname(opts.outPath), { recursive: true });
    writeFileSync(opts.outPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
    console.log(`Saved A/B benchmark results to ${opts.outPath}`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
