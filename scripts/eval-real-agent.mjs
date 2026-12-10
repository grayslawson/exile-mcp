#!/usr/bin/env node
import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "..");
const FIXTURES_DIR = join(PKG_ROOT, "src", "eval", "fixtures");
const DEFAULT_SCENARIOS_PATH = join(FIXTURES_DIR, "scenarios.json");
const MCP_CLI_PATH = join(PKG_ROOT, "dist", "mcp", "cli.js");
const GLOSSARY_DIST_PATH = join(PKG_ROOT, "dist", "knowledge", "glossary.js");
const DEMO_DIR = process.env.EXILE_MCP_DEMO_DIR?.trim() || "";

const AGENT_COMPLAINT_PATTERNS = [
  /tool.*broken/i,
  /tools?\s+disagree/i,
  /dropped.*filter/i,
  /flat.*cut/i,
  /wrong league/i,
  /unrelated entry/i,
  /came back empty/i,
  /couldn'?t get exile-mcp/i,
  /read as 0/i,
  /ignore.*figure/i,
  /(?:tool|default\s+advice|recommends?)\b[^\n.]{0,60}would delete your/i,
];

const DEFAULT_RUNNER = "pi";
const DEFAULT_PI_PROVIDER = "openrouter";
const DEFAULT_PI_MODEL = "deepseek/deepseek-v4.1-flash-1017";
const PI_GLOBAL_DISABLED_SERVERS = ["comfyui", "exa", "context7", "civitai", "runpod", "huggingface"];

function printHelp() {
  console.log(`Usage: node scripts/eval-real-agent.mjs [options]

Runs real headless agent sessions (default: Pi + openrouter/${DEFAULT_PI_MODEL})
against the local built exile-mcp MCP server across scenarios from src/eval/fixtures/scenarios.json
and scores red flags.

Options:
  --runner <pi|claude>  Agent CLI runner (default: ${DEFAULT_RUNNER})
  --provider <name>     Pi provider name (default: ${DEFAULT_PI_PROVIDER})
  --model <model>       Model ID (default for pi: ${DEFAULT_PI_MODEL})
  --suite <name>        Scenario suite: core (default), all, meta-econ, crafting-pricing, pob-trade-regex
  --scenario <id>       Run only matching scenario ID(s) (repeatable or comma-separated)
  --limit <n>           Maximum number of scenarios to run
  --filter <substring>  Filter scenarios by id/title/category/prompt substring
  --timeout <sec>       Per-scenario timeout in seconds (default: 180)
  --concurrency <n>     Number of scenarios to run in parallel (default: 4)
  --out <dir>           Output directory for report.json and report.md
  --dry-run             Prepare workspaces & MCP configs and write dry-run report without invoking agent
  --keep-workdir        Keep temporary per-scenario workspaces after execution
  --allow-bash-detect   Allow Bash tool (still flagged as a red flag if invoked)
  -h, --help            Show this help
`);
}

function parseCliArgs(argv) {
  const opts = {
    runner: DEFAULT_RUNNER,
    provider: DEFAULT_PI_PROVIDER,
    suite: "core",
    scenarios: [],
    limit: null,
    filter: null,
    model: null,
    timeoutSec: 180,
    concurrency: 4,
    outDir: null,
    dryRun: false,
    keepWorkdir: false,
    allowBashDetect: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h" || a === "--help") {
      opts.help = true;
      continue;
    }
    if (a === "--dry-run") {
      opts.dryRun = true;
      continue;
    }
    if (a === "--keep-workdir") {
      opts.keepWorkdir = true;
      continue;
    }
    if (a === "--allow-bash-detect") {
      opts.allowBashDetect = true;
      continue;
    }

    const eqIdx = a.indexOf("=");
    const flag = eqIdx !== -1 ? a.slice(0, eqIdx) : a;
    const nextVal = () => {
      if (eqIdx !== -1) return a.slice(eqIdx + 1);
      if (i + 1 >= argv.length) {
        throw new Error(`Missing value for ${flag}`);
      }
      return argv[++i];
    };

    switch (flag) {
      case "--runner": {
        const val = nextVal().trim().toLowerCase();
        if (val !== "pi" && val !== "claude") throw new Error("--runner must be 'pi' or 'claude'");
        opts.runner = val;
        break;
      }
      case "--provider":
        opts.provider = nextVal();
        break;
      case "--suite":
        opts.suite = nextVal().trim().toLowerCase();
        break;
      case "--scenario":
        for (const part of nextVal().split(",")) {
          const trimmed = part.trim();
          if (trimmed) opts.scenarios.push(trimmed);
        }
        break;
      case "--limit": {
        const n = Number(nextVal());
        if (!Number.isFinite(n) || n <= 0) throw new Error("--limit must be a positive integer");
        opts.limit = Math.floor(n);
        break;
      }
      case "--filter":
        opts.filter = nextVal();
        break;
      case "--model":
        opts.model = nextVal();
        break;
      case "--timeout": {
        const sec = Number(nextVal());
        if (!Number.isFinite(sec) || sec <= 0) throw new Error("--timeout must be a positive number of seconds");
        opts.timeoutSec = sec;
        break;
      }
      case "--concurrency": {
        const n = Number(nextVal());
        if (!Number.isFinite(n) || n <= 0) throw new Error("--concurrency must be a positive integer");
        opts.concurrency = Math.floor(n);
        break;
      }
      case "--out":
        opts.outDir = resolve(process.cwd(), nextVal());
        break;
      default:
        throw new Error(`Unknown option: ${a}`);
    }
  }

  return opts;
}

function resolveFixtureFile(rawRef) {
  if (isAbsolute(rawRef)) return rawRef;
  const candidates = [
    join(FIXTURES_DIR, rawRef),
    join(FIXTURES_DIR, "pobs", rawRef),
    join(PKG_ROOT, rawRef),
    ...(DEMO_DIR ? [join(DEMO_DIR, rawRef)] : []),
  ];
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
}

function loadScenarios(suite = "core") {
  const suiteFilesMap = {
    core: [join(FIXTURES_DIR, "scenarios.json")],
    "meta-econ": [join(FIXTURES_DIR, "scenarios-meta-econ.json")],
    "crafting-pricing": [join(FIXTURES_DIR, "scenarios-crafting-pricing.json")],
    "pob-trade-regex": [join(FIXTURES_DIR, "scenarios-pob-trade-regex.json")],
    all: [
      join(FIXTURES_DIR, "scenarios.json"),
      join(FIXTURES_DIR, "scenarios-meta-econ.json"),
      join(FIXTURES_DIR, "scenarios-crafting-pricing.json"),
      join(FIXTURES_DIR, "scenarios-pob-trade-regex.json"),
    ],
  };
  const files = (suiteFilesMap[suite] ?? suiteFilesMap.core).filter((p) => existsSync(p));
  if (files.length > 0) {
    const scenarios = [];
    for (const file of files) {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      const list = Array.isArray(raw) ? raw : (raw.scenarios ?? []);
      for (let idx = 0; idx < list.length; idx++) {
        const s = list[idx];
        scenarios.push({
          id: String(s.id ?? `scenario-${scenarios.length + 1}`),
          title: typeof s.title === "string" ? s.title : String(s.id ?? `Scenario ${scenarios.length + 1}`),
          category: typeof s.category === "string" ? s.category : "general",
          prompt: String(s.prompt ?? ""),
          files: [
            ...(Array.isArray(s.files) ? s.files.map(String) : []),
            ...(Array.isArray(s.fixtures) ? s.fixtures.map(String) : []),
            ...(typeof s.file === "string" ? [s.file] : []),
            ...(typeof s.pob === "string" ? [s.pob] : []),
            ...(typeof s.item === "string" ? [s.item] : []),
          ],
        });
      }
    }
    return {
      source: files.join(", "),
      scenarios,
    };
  }

  // Fallback smoke scenarios so --dry-run works cleanly before scenarios.json is populated
  const fallbackPob = existsSync(join(FIXTURES_DIR, "pobs", "rakurimosa-blood-mage-bleed.pob"))
    ? "pobs/rakurimosa-blood-mage-bleed.pob"
    : DEMO_DIR
      ? join(DEMO_DIR, "rakurimosa.pob")
      : "";
  const fallbackAmulet = DEMO_DIR ? join(DEMO_DIR, "amulet_start.txt") : "";

  return {
    source: "builtin-fallback (scenarios.json not found)",
    scenarios: [
      {
        id: "fallback-pob-audit-roadmap",
        title: "Fallback PoB2 Audit & Upgrade Roadmap",
        category: "pob",
        prompt:
          "Read the PoB file in the current directory and run a Pinnacle Boss audit plus a multi-tier upgrade roadmap using exile-mcp tools. Report DPS, dewatered DPS, bottlenecks, and top upgrades.",
        files: fallbackPob && existsSync(resolveFixtureFile(fallbackPob)) ? [fallbackPob] : [],
      },
      {
        id: "fallback-amulet-midcraft",
        title: "Fallback Amulet Mid-Craft Coach",
        category: "crafting",
        prompt:
          "Read amulet_start.txt in the current directory and use exile-mcp crafting tools to advise the next step toward T1 all elemental resistances and T1 maximum Life, including exact odds and Trade2 link.",
        files: fallbackAmulet && existsSync(fallbackAmulet) ? [fallbackAmulet] : [],
      },
    ],
  };
}

async function loadGlossaryChecker() {
  if (!existsSync(GLOSSARY_DIST_PATH)) {
    return () => ({ ok: true, issues: [] });
  }
  const mod = await import(pathToFileURL(GLOSSARY_DIST_PATH).href);
  return typeof mod.checkPoe2Copy === "function" ? mod.checkPoe2Copy : () => ({ ok: true, issues: [] });
}

function collectStrings(value, path = "", out = [], skipKeys = new Set(["item", "raw", "url", "query"])) {
  if (typeof value === "string") {
    out.push({ path, text: value });
  } else if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      collectStrings(value[i], `${path}[${i}]`, out, skipKeys);
    }
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (skipKeys.has(k)) continue;
      collectStrings(v, path ? `${path}.${k}` : k, out, skipKeys);
    }
  }
  return out;
}

function prepareScenarioWorkspace(scenario) {
  const workdir = mkdtempSync(join(tmpdir(), `exile-mcp-eval-${scenario.id.replace(/[^a-z0-9_-]+/gi, "_")}-`));
  const mcpConfigPath = join(workdir, "mcp.json");
  const baseServerEntry = {
    command: "node",
    args: [MCP_CLI_PATH],
  };

  // Claude Code config
  writeFileSync(
    mcpConfigPath,
    JSON.stringify({ mcpServers: { "exile-mcp": baseServerEntry } }, null, 2),
    "utf8",
  );

  // Pi project-local MCP config (exposes exile-mcp direct tools + disables unrelated global servers)
  writeFileSync(
    join(workdir, ".mcp.json"),
    JSON.stringify(
      {
        mcpServers: {
          "exile-mcp": {
            ...baseServerEntry,
            directTools: true,
          },
        },
      },
      null,
      2,
    ),
    "utf8",
  );
  mkdirSync(join(workdir, ".pi"), { recursive: true });
  const disabledOverrides = Object.fromEntries(PI_GLOBAL_DISABLED_SERVERS.map((s) => [s, { disabled: true }]));
  writeFileSync(
    join(workdir, ".pi", "mcp.json"),
    JSON.stringify({ mcpServers: disabledOverrides }, null, 2),
    "utf8",
  );

  const copiedFiles = [];
  const missingFiles = [];
  for (const ref of scenario.files) {
    const src = resolveFixtureFile(ref);
    if (!existsSync(src)) {
      missingFiles.push(ref);
      continue;
    }
    const relTarget = !isAbsolute(ref) && !ref.startsWith("..") ? ref : basename(src);
    const dest = join(workdir, relTarget);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    copiedFiles.push(relTarget);
  }

  return { workdir, mcpConfigPath, copiedFiles, missingFiles };
}

function buildAgentCommand(scenario, mcpConfigPath, opts) {
  if (opts.runner === "claude") {
    const allowedTools = ["mcp__exile-mcp__*", "Read(./**)"];
    if (opts.allowBashDetect) allowedTools.push("Bash");

    const args = [
      "-p",
      scenario.prompt,
      "--setting-sources",
      "local",
      "--strict-mcp-config",
      "--mcp-config",
      mcpConfigPath,
      "--disable-slash-commands",
      "--allowedTools",
      ...allowedTools,
      "--output-format",
      "stream-json",
      "--verbose",
    ];
    if (opts.model) {
      args.push("--model", opts.model);
    }
    return { bin: "claude", args };
  }

  const piModel = opts.model || DEFAULT_PI_MODEL;
  const args = [
    "--provider",
    opts.provider || DEFAULT_PI_PROVIDER,
    "--model",
    piModel,
    "--mode",
    "json",
    "--no-session",
    "--no-skills",
    "--no-context-files",
    "--no-prompt-templates",
    "--approve",
  ];
  if (!opts.allowBashDetect) {
    args.push("--exclude-tools", "bash,edit,write,bg_run,bg_run_pi_attested,acp_delegate,mcpScript");
  } else {
    args.push("--exclude-tools", "edit,write,bg_run,bg_run_pi_attested,acp_delegate,mcpScript");
  }
  args.push("-p", scenario.prompt);
  return { bin: "pi", args };
}

function isExileMcpTool(fullName) {
  return /^(?:mcp__exile-mcp__|exile-mcp_+|poe2_|exile-mcp_status)/.test(fullName);
}

function shortToolName(fullName) {
  return fullName.replace(/^(?:mcp__exile-mcp__|exile-mcp_+)/, "");
}

function parseStreamJsonEvents(ndjsonText, checkPoe2Copy, scenario = null) {
  const lines = ndjsonText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const toolCallsById = new Map();
  const usedMcpToolsSet = new Set();
  const otherToolsSet = new Set();
  const errors = [];
  const emptyOutputs = [];
  const bashFallbackAttempts = [];
  const glossaryIssues = [];
  const assistantTexts = [];
  let finalResultText = "";
  let durationMs = null;
  let costUsd = null;
  let parseWarnings = 0;

  function recordToolUse(id, rawName, inputObj) {
    const name = String(rawName ?? "");
    const input = inputObj && typeof inputObj === "object" ? inputObj : {};
    if (id) toolCallsById.set(id, { id, name, input });

    if (isExileMcpTool(name)) {
      usedMcpToolsSet.add(name);
    } else {
      otherToolsSet.add(name);
      const lower = name.toLowerCase();
      if (lower === "bash" || lower === "bg_run" || /bash|shell/.test(lower)) {
        bashFallbackAttempts.push({
          tool: name,
          reason: `Agent invoked ${name} tool`,
          input,
        });
      } else if (lower !== "read" && lower !== "ls" && lower !== "find" && lower !== "grep") {
        const serialized = JSON.stringify(input).toLowerCase();
        if (/\b(?:curl|wget|python|python3|node)\b/.test(serialized)) {
          bashFallbackAttempts.push({
            tool: name,
            reason: "Agent attempted script/network fallback",
            input,
          });
        }
      }
    }
  }

  function inspectToolResult(toolName, rawText, isError, callInput) {
    const shortName = shortToolName(toolName);
    if (isError) {
      if (/bash|permission|denied|not allowed|disabled/i.test(rawText) && !isExileMcpTool(toolName)) {
        bashFallbackAttempts.push({
          tool: toolName,
          reason: `Denied non-MCP tool attempt: ${rawText.slice(0, 200)}`,
          input: callInput ?? null,
        });
      } else {
        errors.push({
          tool: toolName,
          message: rawText.slice(0, 400),
        });
      }
      return;
    }

    if (!isExileMcpTool(toolName)) return;

    let parsed = null;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      // Non-JSON text output from MCP tool
    }

    if (parsed && typeof parsed === "object") {
      if (parsed.error) {
        errors.push({
          tool: toolName,
          message: `JSON-RPC error: ${JSON.stringify(parsed.error)}`,
        });
      }

      if (shortName === "poe2_pob_roadmap") {
        const tiers = Array.isArray(parsed.tiers) ? parsed.tiers : [];
        const hasBundle =
          tiers.some((t) => t?.bestBundle !== null && t?.bestBundle !== undefined) ||
          Boolean(parsed.customBudgetPlan?.bestBundle);
        if (!hasBundle) {
          emptyOutputs.push({
            tool: toolName,
            reason: "poe2_pob_roadmap returned all bestBundle: null",
          });
        }
      }

      if (shortName === "poe2_craft_odds") {
        const matched = Array.isArray(parsed.matchedTiers) ? parsed.matchedTiers : [];
        const hasWarnings = Array.isArray(parsed.warnings) && parsed.warnings.length > 0;
        const scenarioId = String(scenario?.id ?? "");
        const exemptZeroOdds =
          hasWarnings || scenarioId.includes("impossible") || scenarioId.includes("jewel-gloves");
        if (parsed.hitProbability === 0 && matched.length === 0 && !exemptZeroOdds) {
          emptyOutputs.push({
            tool: toolName,
            reason: `poe2_craft_odds returned 0% with empty matchedTiers for target=${JSON.stringify(callInput?.target ?? "")}`,
          });
        }
      }

      if (shortName === "poe2_trade_url") {
        const passedStats =
          (Array.isArray(callInput?.stats) && callInput.stats.length > 0) ||
          (Array.isArray(callInput?.any_stats) && callInput.any_stats.length > 0) ||
          (Array.isArray(callInput?.weighted_stats) && callInput.weighted_stats.length > 0);
        const statGroups = parsed.query?.query?.stats;
        const totalFilters = Array.isArray(statGroups)
          ? statGroups.reduce((sum, g) => sum + (Array.isArray(g?.filters) ? g.filters.length : 0), 0)
          : 0;
        if (passedStats && totalFilters === 0) {
          emptyOutputs.push({
            tool: toolName,
            reason: "poe2_trade_url returned empty stats filters when stats were passed",
          });
        }
      }

      if (shortName === "poe2_pob_audit") {
        const dps = parsed.stats?.dps;
        if (typeof dps !== "number" || !Number.isFinite(dps) || dps <= 0) {
          emptyOutputs.push({
            tool: toolName,
            reason: `poe2_pob_audit returned invalid/zero stats.dps (${String(dps)})`,
          });
        }
      }

      for (const { path, text } of collectStrings(parsed)) {
        const chk = checkPoe2Copy(text);
        if (!chk.ok) {
          glossaryIssues.push({
            tool: toolName,
            path,
            text: text.slice(0, 200),
            issues: chk.issues,
          });
        }
      }
    }
  }

  for (const line of lines) {
    let ev;
    try {
      ev = JSON.parse(line);
    } catch {
      parseWarnings++;
      continue;
    }

    // Claude stream-json assistant turn
    if (ev.type === "assistant" && Array.isArray(ev.message?.content)) {
      for (const block of ev.message.content) {
        if (block.type === "text" && typeof block.text === "string") {
          assistantTexts.push(block.text);
        } else if (block.type === "tool_use") {
          recordToolUse(block.id, block.name, block.input);
        }
      }
    }

    // Claude stream-json user tool_result
    if (ev.type === "user" && Array.isArray(ev.message?.content)) {
      for (const block of ev.message.content) {
        if (block.type !== "tool_result") continue;
        const call = toolCallsById.get(block.tool_use_id);
        const toolName = call?.name ?? "unknown";
        const rawText = Array.isArray(block.content)
          ? block.content.map((c) => (typeof c?.text === "string" ? c.text : JSON.stringify(c))).join("\n")
          : typeof block.content === "string"
            ? block.content
            : JSON.stringify(block.content ?? "");
        inspectToolResult(toolName, rawText, Boolean(block.is_error), call?.input ?? null);
      }
    }

    // Pi --mode json events
    if (ev.type === "tool_execution_start") {
      recordToolUse(ev.toolCallId, ev.toolName, ev.args);
    }

    if (ev.type === "tool_execution_end") {
      const call = toolCallsById.get(ev.toolCallId);
      const toolName = String(ev.toolName ?? call?.name ?? "unknown");
      const content = ev.result?.content ?? ev.result;
      const rawText = Array.isArray(content)
        ? content.map((c) => (typeof c?.text === "string" ? c.text : JSON.stringify(c))).join("\n")
        : typeof content === "string"
          ? content
          : JSON.stringify(content ?? "");
      inspectToolResult(toolName, rawText, Boolean(ev.isError || ev.result?.isError), call?.input ?? null);
    }

    if (ev.type === "message_end" && ev.message?.role === "assistant") {
      if (Array.isArray(ev.message.content)) {
        const text = ev.message.content
          .filter((b) => b.type === "text" && typeof b.text === "string")
          .map((b) => b.text)
          .join("\n")
          .trim();
        if (text) assistantTexts.push(text);
      }
      const turnCost = ev.message.usage?.cost?.total;
      if (typeof turnCost === "number" && Number.isFinite(turnCost)) {
        costUsd = (costUsd ?? 0) + turnCost;
      }
    }

    if (ev.type === "result") {
      if (typeof ev.result === "string") finalResultText = ev.result;
      if (typeof ev.duration_ms === "number") durationMs = ev.duration_ms;
      if (typeof ev.total_cost_usd === "number") costUsd = ev.total_cost_usd;
      if (ev.is_error) {
        errors.push({
          tool: "claude-result",
          message: String(ev.result ?? "Session ended with is_error=true").slice(0, 400),
        });
      }
      if (Array.isArray(ev.permission_denials)) {
        for (const denial of ev.permission_denials) {
          const deniedName = String(denial?.tool_name ?? denial?.name ?? "unknown");
          if (!isExileMcpTool(deniedName)) {
            bashFallbackAttempts.push({
              tool: deniedName,
              reason: "Permission denial recorded in result",
              input: denial?.tool_input ?? null,
            });
          }
        }
      }
    }
  }

  const finalAnswer = finalResultText || assistantTexts[assistantTexts.length - 1] || "";
  const agentComplaintFlags = [];
  for (const re of AGENT_COMPLAINT_PATTERNS) {
    const m = finalAnswer.match(re);
    if (m) {
      agentComplaintFlags.push({ pattern: re.source, match: m[0] });
    }
  }

  const usedMcpTools = [...usedMcpToolsSet];
  const pass =
    errors.length === 0 &&
    emptyOutputs.length === 0 &&
    bashFallbackAttempts.length === 0 &&
    agentComplaintFlags.length === 0 &&
    usedMcpTools.length > 0;

  return {
    pass,
    used_mcp_tools: usedMcpTools,
    other_tools_called: [...otherToolsSet],
    errors,
    empty_outputs: emptyOutputs,
    bash_fallback_attempts: bashFallbackAttempts,
    agent_complaint_flags: agentComplaintFlags,
    glossary_issues: glossaryIssues,
    duration_ms: durationMs,
    cost_usd: costUsd,
    parse_warnings: parseWarnings,
    final_answer_preview: finalAnswer.slice(0, 600),
  };
}

function runAgentScenario(scenario, workdir, mcpConfigPath, opts, checkPoe2Copy) {
  return new Promise((resolveRun) => {
    const startedAt = Date.now();
    const { bin, args } = buildAgentCommand(scenario, mcpConfigPath, opts);
    const child = spawn(bin, args, {
      cwd: workdir,
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"],
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, opts.timeoutSec * 1000);

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString("utf8");
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      resolveRun({
        pass: false,
        used_mcp_tools: [],
        other_tools_called: [],
        errors: [{ tool: "spawn", message: err.message }],
        empty_outputs: [],
        bash_fallback_attempts: [],
        agent_complaint_flags: [],
        glossary_issues: [],
        duration_ms: null,
        cost_usd: null,
        exit_code: -1,
        stderr: stderr.slice(0, 500),
      });
    });

    child.on("close", (code) => {
      clearTimeout(timer);
      const scorecard = parseStreamJsonEvents(stdout, checkPoe2Copy, scenario);
      if (timedOut) {
        scorecard.errors.push({ tool: "timeout", message: `Timed out after ${opts.timeoutSec}s` });
        scorecard.pass = false;
      }
      if (code !== 0 && scorecard.errors.length === 0) {
        scorecard.errors.push({
          tool: `${bin}-exit`,
          message: `${bin} exited with code ${code}: ${stderr.slice(0, 300)}`,
        });
        scorecard.pass = false;
      }
      resolveRun({
        ...scorecard,
        duration_ms: scorecard.duration_ms ?? Date.now() - startedAt,
        exit_code: code,
        ...(stderr.trim() ? { stderr: stderr.slice(0, 500) } : {}),
        raw_stdout: stdout,
      });
    });
  });
}

function formatMarkdownReport(report) {
  const lines = [
    "# exile-mcp Real-Agent E2E Bug-Hunt Report",
    "",
    `- Generated: ${report.generatedAt}`,
    `- Mode: ${report.dryRun ? "dry-run" : "live"}`,
    `- Runner: \`${report.runner}\`${report.model ? ` (${report.provider ? `${report.provider}/` : ""}${report.model})` : ""}`,
    `- Scenarios source: ${report.source}`,
    `- MCP CLI: \`${report.mcpCliPath}\``,
    `- Total: ${report.summary.total} | Passed: ${report.summary.passed} | Failed: ${report.summary.failed}`,
    "",
    "| Scenario | Status | MCP Tools Used | Errors | Empty | Bash Fallback | Complaints | Glossary |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |",
  ];

  for (const r of report.results) {
    const status = report.dryRun ? "DRY-RUN" : r.pass ? "PASS" : "FAIL";
    const toolsStr = r.used_mcp_tools?.length ? r.used_mcp_tools.map(shortToolName).join(", ") : "-";
    lines.push(
      `| ${r.id} | ${status} | ${toolsStr} | ${r.errors.length} | ${r.empty_outputs.length} | ${r.bash_fallback_attempts.length} | ${r.agent_complaint_flags.length} | ${r.glossary_issues.length} |`,
    );
  }

  for (const r of report.results) {
    lines.push("", `## ${r.id} — ${r.title}`);
    if (report.dryRun) {
      lines.push(`- Workdir: \`${r.workdir}\``);
      lines.push(`- Copied fixtures: ${r.copiedFiles.length ? r.copiedFiles.join(", ") : "(none)"}`);
      if (r.missingFiles.length) lines.push(`- Missing fixtures: ${r.missingFiles.join(", ")}`);
      lines.push(`- Command: \`${r.commandBin} ${r.commandArgs.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(" ")}\``);
      continue;
    }
    lines.push(`- Status: **${r.pass ? "PASS" : "FAIL"}**`);
    lines.push(`- MCP tools: ${r.used_mcp_tools.join(", ") || "(none)"}`);
    if (r.errors.length) lines.push(`- Errors: ${JSON.stringify(r.errors)}`);
    if (r.empty_outputs.length) lines.push(`- Empty outputs: ${JSON.stringify(r.empty_outputs)}`);
    if (r.bash_fallback_attempts.length) lines.push(`- Bash fallback attempts: ${JSON.stringify(r.bash_fallback_attempts)}`);
    if (r.agent_complaint_flags.length) lines.push(`- Complaint flags: ${JSON.stringify(r.agent_complaint_flags)}`);
    if (r.glossary_issues.length) lines.push(`- Glossary issues: ${JSON.stringify(r.glossary_issues)}`);
  }

  return lines.join("\n") + "\n";
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (!existsSync(MCP_CLI_PATH)) {
    console.error(`Error: built MCP CLI not found at ${MCP_CLI_PATH}. Run "pnpm --filter exile-mcp build" first.`);
    process.exit(1);
  }

  const checkPoe2Copy = await loadGlossaryChecker();
  const loaded = loadScenarios(opts.suite);
  let selected = loaded.scenarios;

  if (opts.scenarios.length > 0) {
    const wanted = new Set(opts.scenarios);
    selected = selected.filter((s) => wanted.has(s.id));
  }
  if (opts.filter) {
    const q = opts.filter.toLowerCase();
    selected = selected.filter((s) =>
      [s.id, s.title, s.category, s.prompt].join(" ").toLowerCase().includes(q),
    );
  }
  if (opts.limit !== null) {
    selected = selected.slice(0, opts.limit);
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outDir = opts.outDir ?? join(PKG_ROOT, ".eval-reports", timestamp);
  mkdirSync(outDir, { recursive: true });

  const results = new Array(selected.length);
  const concurrency = opts.dryRun ? 1 : Math.min(opts.concurrency, Math.max(1, selected.length));
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= selected.length) return;
      const scenario = selected[idx];
      const { workdir, mcpConfigPath, copiedFiles, missingFiles } = prepareScenarioWorkspace(scenario);
      try {
        const { bin: commandBin, args: commandArgs } = buildAgentCommand(scenario, mcpConfigPath, opts);
        if (opts.dryRun) {
          const missingErrors = missingFiles.map((f) => ({ tool: "fixture", message: `Missing fixture: ${f}` }));
          results[idx] = {
            id: scenario.id,
            title: scenario.title,
            category: scenario.category,
            pass: missingErrors.length === 0,
            dryRun: true,
            workdir,
            copiedFiles,
            missingFiles,
            commandBin,
            commandArgs,
            used_mcp_tools: [],
            other_tools_called: [],
            errors: missingErrors,
            empty_outputs: [],
            bash_fallback_attempts: [],
            agent_complaint_flags: [],
            glossary_issues: [],
          };
          console.log(`[DRY-RUN] ${scenario.id} (${copiedFiles.length} fixture(s), runner=${commandBin}, workdir=${workdir})`);
        } else {
          console.log(`[RUN] (${idx + 1}/${selected.length}) ${scenario.id} (${commandBin}) ...`);
          const runRes = await runAgentScenario(scenario, workdir, mcpConfigPath, opts, checkPoe2Copy);
          const { raw_stdout, ...scorecard } = runRes;
          if (raw_stdout) {
            writeFileSync(join(outDir, `${scenario.id}.stream.jsonl`), raw_stdout, "utf8");
          }
          if (missingFiles.length > 0) {
            scorecard.errors.push(
              ...missingFiles.map((f) => ({ tool: "fixture", message: `Missing fixture: ${f}` })),
            );
            scorecard.pass = false;
          }
          results[idx] = {
            id: scenario.id,
            title: scenario.title,
            category: scenario.category,
            copiedFiles,
            missingFiles,
            ...scorecard,
          };
          console.log(
            `[${scorecard.pass ? "PASS" : "FAIL"}] ${scenario.id} tools=[${scorecard.used_mcp_tools.map(shortToolName).join(",")}] errors=${scorecard.errors.length} empty=${scorecard.empty_outputs.length} bash=${scorecard.bash_fallback_attempts.length} complaints=${scorecard.agent_complaint_flags.length}`,
          );
        }
      } finally {
        if (!opts.keepWorkdir) {
          rmSync(workdir, { recursive: true, force: true });
        }
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const passed = results.filter((r) => r.pass).length;
  const report = {
    generatedAt: new Date().toISOString(),
    dryRun: opts.dryRun,
    runner: opts.runner,
    provider: opts.runner === "pi" ? opts.provider : null,
    model: opts.model || (opts.runner === "pi" ? DEFAULT_PI_MODEL : null),
    source: loaded.source,
    mcpCliPath: MCP_CLI_PATH,
    summary: {
      total: results.length,
      passed,
      failed: results.length - passed,
    },
    results,
  };

  const reportJsonPath = join(outDir, "report.json");
  const reportMdPath = join(outDir, "report.md");
  writeFileSync(reportJsonPath, JSON.stringify(report, null, 2), "utf8");
  writeFileSync(reportMdPath, formatMarkdownReport(report), "utf8");
  console.log(`Report written to ${reportJsonPath} and ${reportMdPath}`);

  if (!opts.dryRun && report.summary.failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
