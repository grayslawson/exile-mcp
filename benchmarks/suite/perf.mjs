/**
 * Suite 3: Performance, Protocol & Context-Budget Benchmark
 *
 * Tool-agnostic stdio JSON-RPC 2.0 MCP benchmark suite.
 * Zero external dependencies (Node built-ins only).
 *
 * Exports:
 *   - createStdioMcpClient({ command, args, cwd, env, timeoutMs, protocolVersion, clientInfo, onNotification })
 *   - runPerfSuite({ serverConfig, iterations = 8, concurrency = 10, coldStartRuns = 1, concurrencyLevels, runProtocolChecks = true, thresholds })
 *   - computePercentileStats(values)
 *   - measureSchemaTax(tools)
 *   - getProcessRssMb(pid)
 *   - DEFAULT_THRESHOLDS
 */

import { execFile, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

const DEFAULT_PROTOCOL_VERSION = "2025-03-26";
const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_FRAMING_SAMPLES = 20;
const MAX_FRAMING_SAMPLE_CHARS = 240;
const MAX_STDERR_BYTES = 16 * 1024;
const BLOAT_TOKEN_THRESHOLD = 5_000;

export const DEFAULT_THRESHOLDS = Object.freeze({
  default_profile_tokens: 12_000,
  cold_start_ms: 2_000,
  stdout_framing_clean: true,
  schema_description_coverage_pct: 95,
  warm_p95_ms: 1_000,
  max_payload_tokens: BLOAT_TOKEN_THRESHOLD,
  concurrency_success_pct: 100,
});

function round2(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

function estTokensFromBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.ceil(bytes / 4);
}

/**
 * Compute exact nearest-rank percentiles over numeric samples.
 */
export function computePercentileStats(values) {
  const valid = values
    .filter((v) => typeof v === "number" && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (valid.length === 0) {
    return {
      count: 0,
      min: null,
      p50: null,
      p95: null,
      p99: null,
      max: null,
      mean: null,
    };
  }
  const rank = (p) => {
    const idx = Math.min(valid.length - 1, Math.max(0, Math.ceil((p / 100) * valid.length) - 1));
    return round2(valid[idx]);
  };
  const sum = valid.reduce((acc, v) => acc + v, 0);
  return {
    count: valid.length,
    min: round2(valid[0]),
    p50: rank(50),
    p95: rank(95),
    p99: rank(99),
    max: round2(valid[valid.length - 1]),
    mean: round2(sum / valid.length),
  };
}

function execFileText(cmd, args, timeoutMs = 5_000) {
  return new Promise((res) => {
    execFile(
      cmd,
      args,
      { timeout: timeoutMs, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 },
      (err, stdout) => {
        if (err) return res(null);
        res(typeof stdout === "string" ? stdout : null);
      },
    );
  });
}

/**
 * Measure Resident Set Size (Working Set on Windows) in MB for a given PID.
 * Returns null gracefully if the platform lookup fails or the process has exited.
 */
export async function getProcessRssMb(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  const platform = os.platform();

  try {
    if (platform === "linux") {
      const status = await readFile(`/proc/${pid}/status`, "utf8");
      const match = status.match(/^VmRSS:\s+(\d+)\s+kB$/m);
      if (!match) return null;
      return round2(Number(match[1]) / 1024);
    }

    if (platform === "win32") {
      const psOut = await execFileText("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).WorkingSet64`,
      ]);
      if (psOut) {
        const bytes = Number(psOut.trim());
        if (Number.isFinite(bytes) && bytes > 0) {
          return round2(bytes / (1024 * 1024));
        }
      }
      const wmicOut = await execFileText("wmic", [
        "process",
        "where",
        `ProcessId=${pid}`,
        "get",
        "WorkingSetSize",
        "/value",
      ]);
      if (wmicOut) {
        const match = wmicOut.match(/WorkingSetSize=(\d+)/);
        if (match) {
          const bytes = Number(match[1]);
          if (Number.isFinite(bytes) && bytes > 0) {
            return round2(bytes / (1024 * 1024));
          }
        }
      }
      return null;
    }

    // macOS / BSD / other POSIX
    const psOut = await execFileText("ps", ["-o", "rss=", "-p", String(pid)]);
    if (psOut) {
      const kb = Number(psOut.trim());
      if (Number.isFinite(kb) && kb > 0) {
        return round2(kb / 1024);
      }
    }
    return null;
  } catch {
    return null;
  }
}

function truncateSample(line) {
  if (line.length <= MAX_FRAMING_SAMPLE_CHARS) return line;
  return `${line.slice(0, MAX_FRAMING_SAMPLE_CHARS)}...`;
}

/**
 * Create a line-delimited JSON-RPC 2.0 stdio MCP client with concurrent
 * in-flight request routing by ID, stdout framing integrity checks, RSS
 * sampling, and clean teardown.
 */
export function createStdioMcpClient({
  command,
  args = [],
  cwd,
  env,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  protocolVersion = DEFAULT_PROTOCOL_VERSION,
  clientInfo = { name: "poe2-perf-bench", version: "1.0.0" },
  onNotification,
} = {}) {
  if (!command || typeof command !== "string") {
    throw new Error("createStdioMcpClient requires a non-empty string 'command'.");
  }

  const spawnStartedAt = performance.now();
  const child = spawn(command, args, {
    cwd,
    env: env ? { ...process.env, ...env } : { ...process.env },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });

  let nextId = 1;
  let closed = false;
  let closePromise = null;
  let spawnError = null;
  let stdoutRemainder = Buffer.alloc(0);
  let stderrBytes = 0;
  const stderrChunks = [];

  /** @type {Map<number | string, { resolve: Function, reject: Function, timer: NodeJS.Timeout, sentAt: number }>} */
  const pending = new Map();

  const framing = {
    validJsonRpcLines: 0,
    serverNotifications: 0,
    nonJsonStdoutCount: 0,
    jsonParseErrors: 0,
    unmatchedResponses: 0,
    nonJsonStdoutLines: [],
  };

  function recordNonJsonLine(line, reason) {
    framing.nonJsonStdoutCount += 1;
    if (framing.nonJsonStdoutLines.length < MAX_FRAMING_SAMPLES) {
      framing.nonJsonStdoutLines.push({
        reason,
        bytes: Buffer.byteLength(line, "utf8"),
        sample: truncateSample(line),
      });
    }
  }

  function rejectAllPending(err) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      const enriched = err instanceof Error ? err : new Error(String(err));
      if (enriched.id === undefined) enriched.id = id;
      if (enriched.elapsedMs === undefined) enriched.elapsedMs = round2(performance.now() - entry.sentAt);
      entry.reject(enriched);
    }
    pending.clear();
  }

  function handleStdoutLine(lineBuf) {
    // Strip trailing CR if server emits CRLF
    let end = lineBuf.length;
    if (end > 0 && lineBuf[end - 1] === 0x0d) end -= 1;
    if (end === 0) return;

    const line = lineBuf.subarray(0, end).toString("utf8");
    const trimmed = line.trim();
    if (!trimmed) return;

    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      framing.jsonParseErrors += 1;
      recordNonJsonLine(trimmed, "json_parse_error");
      return;
    }

    if (
      parsed === null ||
      typeof parsed !== "object" ||
      Array.isArray(parsed) ||
      parsed.jsonrpc !== "2.0"
    ) {
      recordNonJsonLine(trimmed, "non_jsonrpc_object");
      return;
    }

    framing.validJsonRpcLines += 1;
    const hasId = Object.prototype.hasOwnProperty.call(parsed, "id");
    const hasMethod = typeof parsed.method === "string";

    if (hasMethod && !hasId) {
      framing.serverNotifications += 1;
      if (typeof onNotification === "function") {
        try {
          onNotification(parsed);
        } catch {
          // Ignore notification listener errors so protocol routing stays intact.
        }
      }
      return;
    }

    if (hasId && parsed.id !== null && pending.has(parsed.id)) {
      const entry = pending.get(parsed.id);
      pending.delete(parsed.id);
      clearTimeout(entry.timer);
      const elapsedMs = performance.now() - entry.sentAt;
      const rawBytes = Buffer.byteLength(line, "utf8");

      if (parsed.error !== undefined && parsed.error !== null) {
        const err = new Error(
          `JSON-RPC error ${parsed.error.code ?? "unknown"}: ${parsed.error.message ?? JSON.stringify(parsed.error)}`,
        );
        err.code = parsed.error.code;
        err.rpcError = parsed.error;
        err.id = parsed.id;
        err.elapsedMs = elapsedMs;
        err.rawBytes = rawBytes;
        err.response = parsed;
        entry.reject(err);
      } else {
        entry.resolve({
          id: parsed.id,
          result: parsed.result,
          response: parsed,
          elapsedMs,
          rawBytes,
        });
      }
      return;
    }

    framing.unmatchedResponses += 1;
  }

  const onStdoutData = (chunk) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const combined = stdoutRemainder.length > 0 ? Buffer.concat([stdoutRemainder, buf]) : buf;
    let start = 0;
    while (true) {
      const nlIdx = combined.indexOf(0x0a, start);
      if (nlIdx === -1) break;
      handleStdoutLine(combined.subarray(start, nlIdx));
      start = nlIdx + 1;
    }
    stdoutRemainder = start < combined.length ? combined.subarray(start) : Buffer.alloc(0);
  };

  const onStderrData = (chunk) => {
    if (stderrBytes >= MAX_STDERR_BYTES) return;
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    const remaining = MAX_STDERR_BYTES - stderrBytes;
    const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
    stderrChunks.push(slice);
    stderrBytes += slice.length;
  };

  const onChildError = (err) => {
    spawnError = err;
    rejectAllPending(new Error(`MCP server spawn/process error: ${err.message}`));
  };

  const onChildExit = (code, signal) => {
    if (stdoutRemainder.length > 0) {
      handleStdoutLine(stdoutRemainder);
      stdoutRemainder = Buffer.alloc(0);
    }
    if (pending.size > 0) {
      rejectAllPending(
        new Error(
          `MCP server exited unexpectedly (code=${code ?? "null"}, signal=${signal ?? "null"}).${
            stderrChunks.length > 0 ? ` stderr: ${Buffer.concat(stderrChunks).toString("utf8").trim()}` : ""
          }`,
        ),
      );
    }
  };

  child.stdout.on("data", onStdoutData);
  child.stderr.on("data", onStderrData);
  child.on("error", onChildError);
  child.on("exit", onChildExit);

  function getFramingSnapshot() {
    return {
      valid_json_rpc_lines: framing.validJsonRpcLines,
      server_notifications: framing.serverNotifications,
      non_json_stdout_count: framing.nonJsonStdoutCount,
      json_parse_errors: framing.jsonParseErrors,
      unmatched_responses: framing.unmatchedResponses,
      non_json_stdout_lines: framing.nonJsonStdoutLines.slice(),
      stdout_framing_clean:
        framing.nonJsonStdoutCount === 0 &&
        framing.jsonParseErrors === 0 &&
        framing.unmatchedResponses === 0,
    };
  }

  function request(method, params, opts = {}) {
    if (closed) {
      return Promise.reject(new Error(`Cannot send '${method}': MCP client is closed.`));
    }
    if (spawnError) {
      return Promise.reject(spawnError);
    }
    if (child.exitCode !== null) {
      return Promise.reject(
        new Error(`Cannot send '${method}': MCP server already exited with code ${child.exitCode}.`),
      );
    }

    const id = nextId++;
    const reqTimeoutMs = typeof opts.timeoutMs === "number" ? opts.timeoutMs : timeoutMs;
    const payload = { jsonrpc: "2.0", id, method };
    if (params !== undefined) payload.params = params;
    const wire = `${JSON.stringify(payload)}\n`;
    const sentAt = performance.now();

    return new Promise((res, rej) => {
      const timer = setTimeout(() => {
        if (!pending.has(id)) return;
        pending.delete(id);
        const err = new Error(`MCP request '${method}' (id=${id}) timed out after ${reqTimeoutMs}ms.`);
        err.isTimeout = true;
        err.id = id;
        err.elapsedMs = performance.now() - sentAt;
        rej(err);
      }, reqTimeoutMs);
      if (typeof timer.unref === "function") timer.unref();

      pending.set(id, { resolve: res, reject: rej, timer, sentAt });

      try {
        child.stdin.write(wire, "utf8", (writeErr) => {
          if (!writeErr) return;
          if (!pending.has(id)) return;
          pending.delete(id);
          clearTimeout(timer);
          const err = new Error(`Failed writing '${method}' (id=${id}) to stdin: ${writeErr.message}`);
          err.id = id;
          err.elapsedMs = performance.now() - sentAt;
          rej(err);
        });
      } catch (writeErr) {
        if (pending.has(id)) {
          pending.delete(id);
          clearTimeout(timer);
        }
        const err = new Error(
          `Failed writing '${method}' (id=${id}) to stdin: ${writeErr instanceof Error ? writeErr.message : String(writeErr)}`,
        );
        err.id = id;
        err.elapsedMs = performance.now() - sentAt;
        rej(err);
      }
    });
  }

  function notify(method, params) {
    if (closed || child.exitCode !== null || spawnError) return;
    const payload = { jsonrpc: "2.0", method };
    if (params !== undefined) payload.params = params;
    try {
      child.stdin.write(`${JSON.stringify(payload)}\n`, "utf8", () => {});
    } catch {
      // Ignore write failures during shutdown.
    }
  }

  function sendRaw(rawLine) {
    if (closed || child.exitCode !== null || spawnError) return false;
    try {
      const text = String(rawLine);
      const wire = text.endsWith("\n") ? text : `${text}\n`;
      child.stdin.write(wire, "utf8", () => {});
      return true;
    } catch {
      return false;
    }
  }

  async function initialize(opts = {}) {
    const initRes = await request(
      "initialize",
      {
        protocolVersion: opts.protocolVersion ?? protocolVersion,
        capabilities: opts.capabilities ?? {},
        clientInfo: opts.clientInfo ?? clientInfo,
      },
      opts,
    );
    const spawnToInitMs = performance.now() - spawnStartedAt;
    notify("notifications/initialized");
    return {
      result: initRes.result,
      spawn_to_init_ms: round2(spawnToInitMs),
      init_rtt_ms: round2(initRes.elapsedMs),
      raw_bytes: initRes.rawBytes,
    };
  }

  async function listTools(opts = {}) {
    const allTools = [];
    let cursor;
    let totalRttMs = 0;
    let totalRawBytes = 0;
    let pages = 0;

    while (true) {
      pages += 1;
      const params = cursor ? { cursor } : {};
      const res = await request("tools/list", params, opts);
      totalRttMs += res.elapsedMs;
      totalRawBytes += res.rawBytes;
      if (Array.isArray(res.result?.tools)) {
        allTools.push(...res.result.tools);
      }
      const nextCursor = res.result?.nextCursor;
      if (typeof nextCursor === "string" && nextCursor.length > 0 && pages < 50) {
        cursor = nextCursor;
      } else {
        break;
      }
    }

    return {
      tools: allTools,
      tools_list_ms: round2(totalRttMs),
      raw_response_bytes: totalRawBytes,
      pages,
    };
  }

  async function callTool(name, argsObj = {}, opts = {}) {
    return request("tools/call", { name, arguments: argsObj }, opts);
  }

  function waitForExit(ms) {
    if (child.exitCode !== null || child.signalCode !== null) {
      return Promise.resolve(true);
    }
    return new Promise((res) => {
      const timer = setTimeout(() => {
        child.removeListener("exit", onExit);
        res(false);
      }, ms);
      if (typeof timer.unref === "function") timer.unref();
      const onExit = () => {
        clearTimeout(timer);
        res(true);
      };
      child.once("exit", onExit);
    });
  }

  function close() {
    if (closePromise) return closePromise;
    closed = true;
    closePromise = (async () => {
      rejectAllPending(new Error("MCP client closed."));
      try {
        if (!child.stdin.destroyed) child.stdin.end();
      } catch {
        // Ignore.
      }

      const exitedGracefully = await waitForExit(1_000);
      if (!exitedGracefully && child.pid) {
        try {
          child.kill("SIGTERM");
        } catch {
          // Ignore.
        }
        const exitedAfterTerm = await waitForExit(1_000);
        if (!exitedAfterTerm && child.pid) {
          if (os.platform() === "win32") {
            await execFileText("taskkill", ["/pid", String(child.pid), "/T", "/F"], 3_000);
          } else {
            try {
              child.kill("SIGKILL");
            } catch {
              // Ignore.
            }
          }
          await waitForExit(500);
        }
      }

      child.stdout.removeListener("data", onStdoutData);
      child.stderr.removeListener("data", onStderrData);
      child.removeListener("error", onChildError);
      child.removeListener("exit", onChildExit);
    })();
    return closePromise;
  }

  return {
    get pid() {
      return child.pid ?? null;
    },
    get exitCode() {
      return child.exitCode;
    },
    get signalCode() {
      return child.signalCode;
    },
    get stderr() {
      return stderrChunks.length > 0 ? Buffer.concat(stderrChunks).toString("utf8") : "";
    },
    get framingStats() {
      return getFramingSnapshot();
    },
    spawnStartedAt,
    request,
    notify,
    sendRaw,
    initialize,
    listTools,
    callTool,
    getRssMb: () => getProcessRssMb(child.pid ?? null),
    close,
  };
}

function hasExplicitPropertyType(schema) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return false;
  if (typeof schema.type === "string" && schema.type.trim().length > 0) return true;
  if (
    Array.isArray(schema.type) &&
    schema.type.length > 0 &&
    schema.type.every((t) => typeof t === "string" && t.trim().length > 0)
  ) {
    return true;
  }
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return true;
  if (Array.isArray(schema.oneOf) && schema.oneOf.length > 0) return true;
  if (Array.isArray(schema.anyOf) && schema.anyOf.length > 0) return true;
  return false;
}

function recordDescription(rawDescription, metrics) {
  metrics.descriptionSlots += 1;
  if (typeof rawDescription === "string") {
    const trimmed = rawDescription.trim();
    if (trimmed.length > 0) {
      metrics.descriptionChars += trimmed.length;
      metrics.descriptionCount += 1;
      const normalized = trimmed.replace(/\s+/g, " ").toLowerCase();
      metrics.descriptionCounts.set(
        normalized,
        (metrics.descriptionCounts.get(normalized) ?? 0) + 1,
      );
      if (!metrics.descriptionOriginals.has(normalized)) {
        metrics.descriptionOriginals.set(normalized, trimmed);
      }
      return true;
    }
  }
  return false;
}

function inspectInputSchema(schema, counts, depth = 0, seen = new Set()) {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return depth;
  if (seen.has(schema)) return depth;
  seen.add(schema);

  let maxDepth = depth;

  if (schema.properties && typeof schema.properties === "object" && !Array.isArray(schema.properties)) {
    for (const prop of Object.values(schema.properties)) {
      counts.total += 1;
      if (recordDescription(prop?.description, counts)) {
        counts.described += 1;
      }
      if (hasExplicitPropertyType(prop)) {
        counts.typed += 1;
      }
      const subDepth = inspectInputSchema(prop, counts, depth + 1, seen);
      if (subDepth > maxDepth) maxDepth = subDepth;
    }
  }

  if (schema.items) {
    if (Array.isArray(schema.items)) {
      for (const item of schema.items) {
        const subDepth = inspectInputSchema(item, counts, depth + 1, seen);
        if (subDepth > maxDepth) maxDepth = subDepth;
      }
    } else if (typeof schema.items === "object") {
      const subDepth = inspectInputSchema(schema.items, counts, depth + 1, seen);
      if (subDepth > maxDepth) maxDepth = subDepth;
    }
  }

  for (const key of ["anyOf", "oneOf", "allOf"]) {
    if (Array.isArray(schema[key])) {
      for (const sub of schema[key]) {
        const subDepth = inspectInputSchema(sub, counts, depth + 1, seen);
        if (subDepth > maxDepth) maxDepth = subDepth;
      }
    }
  }

  seen.delete(schema);
  return maxDepth;
}

/**
 * Analyze a tools/list array for context-window schema token tax,
 * recursive inputSchema property description coverage, and schema quality metrics.
 */
export function measureSchemaTax(tools) {
  const list = Array.isArray(tools) ? tools : [];
  const schemaJson = JSON.stringify(list);
  const schemaBytes = Buffer.byteLength(schemaJson, "utf8");
  const schemaEstTokens = estTokensFromBytes(schemaBytes);
  const propCounts = {
    total: 0,
    described: 0,
    typed: 0,
    descriptionSlots: 0,
    descriptionCount: 0,
    descriptionChars: 0,
    descriptionCounts: new Map(),
    descriptionOriginals: new Map(),
  };
  let describedTools = 0;
  let maxSchemaDepth = 0;

  const toolSizes = list.map((tool) => {
    const serialized = JSON.stringify(tool);
    const bytes = Buffer.byteLength(serialized, "utf8");
    if (recordDescription(tool?.description, propCounts)) {
      describedTools += 1;
    }
    const toolDepth = inspectInputSchema(tool?.inputSchema, propCounts, 0);
    if (toolDepth > maxSchemaDepth) maxSchemaDepth = toolDepth;
    return {
      name: String(tool?.name ?? "<unnamed>"),
      bytes,
      est_tokens: estTokensFromBytes(bytes),
    };
  });

  toolSizes.sort((a, b) => b.bytes - a.bytes || a.name.localeCompare(b.name));

  let duplicateDescriptionCount = 0;
  const duplicateSamples = [];
  for (const [normalized, count] of propCounts.descriptionCounts.entries()) {
    if (count > 1) {
      duplicateDescriptionCount += count - 1;
      duplicateSamples.push({
        text: truncateSample(propCounts.descriptionOriginals.get(normalized) ?? normalized),
        count,
      });
    }
  }
  duplicateSamples.sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));

  return {
    tool_count: list.length,
    schema_bytes: schemaBytes,
    schema_est_tokens: schemaEstTokens,
    schema_tokens_per_tool: list.length === 0 ? 0 : round2(schemaEstTokens / list.length),
    described_tools: describedTools,
    tool_description_coverage_pct:
      list.length === 0 ? 100 : round2((describedTools / list.length) * 100),
    described_properties: propCounts.described,
    total_properties: propCounts.total,
    schema_description_coverage_pct:
      propCounts.total === 0 ? 100 : round2((propCounts.described / propCounts.total) * 100),
    avg_description_chars:
      propCounts.descriptionSlots === 0
        ? 0
        : round2(propCounts.descriptionChars / propCounts.descriptionSlots),
    description_count: propCounts.descriptionCount,
    total_description_slots: propCounts.descriptionSlots,
    duplicate_description_count: duplicateDescriptionCount,
    duplicate_description_samples: duplicateSamples.slice(0, 5),
    typed_property_pct:
      propCounts.total === 0 ? 100 : round2((propCounts.typed / propCounts.total) * 100),
    max_schema_depth: maxSchemaDepth,
    top_5_heaviest_tools: toolSizes.slice(0, 5),
  };
}

function extractToolPayloadText(result) {
  if (!result || typeof result !== "object") return "";
  if (Array.isArray(result.content) && result.content.length > 0) {
    const parts = [];
    for (const block of result.content) {
      if (block && typeof block === "object") {
        if (typeof block.text === "string") {
          parts.push(block.text);
        } else {
          parts.push(JSON.stringify(block));
        }
      }
    }
    return parts.join("");
  }
  return JSON.stringify(result);
}

function measureToolPayloadBytes(result) {
  if (!result || typeof result !== "object") return 0;
  return Buffer.byteLength(extractToolPayloadText(result), "utf8");
}

function analyzeToolResponsePayload(result) {
  const text = extractToolPayloadText(result);
  const bytes = result && typeof result === "object" ? Buffer.byteLength(text, "utf8") : 0;
  const estTokens = estTokensFromBytes(bytes);
  let jsonValid = false;
  let topLevelKeys = null;
  let bytesPerKey = null;

  const trimmed = text.trim();
  if (trimmed.length > 0) {
    try {
      const parsed = JSON.parse(trimmed);
      jsonValid = true;
      if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
        topLevelKeys = Object.keys(parsed).length;
        bytesPerKey = topLevelKeys > 0 ? round2(bytes / topLevelKeys) : null;
      }
    } catch {
      jsonValid = false;
    }
  }

  return {
    bytes,
    est_tokens: estTokens,
    json_valid: jsonValid,
    top_level_keys: topLevelKeys,
    bytes_per_key: bytesPerKey,
  };
}

function hasStackTraceLeak(text) {
  if (typeof text !== "string" || text.length === 0) return false;
  return (
    /\bat\s+[\w$.<>]+\s*\([^)]*:\d+:\d+\)/.test(text) ||
    /\bat\s+(?:file:\/\/|\/|[A-Za-z]:\\)[^\n]*:\d+:\d+/.test(text) ||
    /Traceback \(most recent call last\)/i.test(text) ||
    /(?:^|\n)\s*(?:[A-Za-z]*Error):[^\n]*\n\s+at\s+/.test(text)
  );
}

function normalizeColdStartRuns(raw) {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return 1;
  return Math.max(1, Math.floor(raw));
}

function normalizeConcurrencyLevels(concurrencyLevels, concurrency) {
  if (Array.isArray(concurrencyLevels)) {
    const valid = Array.from(
      new Set(
        concurrencyLevels
          .filter((n) => typeof n === "number" && Number.isFinite(n) && n >= 1)
          .map((n) => Math.floor(n)),
      ),
    ).sort((a, b) => a - b);
    return valid;
  }
  if (typeof concurrency === "number" && Number.isFinite(concurrency) && concurrency >= 1) {
    const c = Math.floor(concurrency);
    const derived = [1];
    const mid = Math.floor(c / 2);
    if (mid > 1) derived.push(mid);
    if (c > 1) derived.push(c);
    return Array.from(new Set(derived)).sort((a, b) => a - b);
  }
  return [];
}

async function runConcurrencyBurst({ client, level, probeCalls, concurrencyProbe, profileName }) {
  const beforeFraming = client.framingStats;
  const explicitConc = concurrencyProbe;
  const dispatchList = Array.from({ length: level }, (_, idx) => {
    if (explicitConc && typeof explicitConc === "object" && (explicitConc.tool || explicitConc.name)) {
      return {
        label: explicitConc.label ?? explicitConc.tool ?? explicitConc.name,
        tool: explicitConc.tool ?? explicitConc.name,
        args: explicitConc.args ?? explicitConc.arguments ?? {},
      };
    }
    return probeCalls[idx % probeCalls.length];
  });

  const stressStart = performance.now();
  const promises = dispatchList.map((probe) =>
    client.callTool(probe.tool, probe.args).then(
      (res) => ({
        ok: true,
        id: res.id,
        elapsedMs: res.elapsedMs,
        isError: res.result?.isError === true,
      }),
      (err) => ({
        ok: false,
        id: err?.id ?? null,
        elapsedMs: err?.elapsedMs ?? null,
        isTimeout: Boolean(err?.isTimeout),
        message: err instanceof Error ? err.message : String(err),
      }),
    ),
  );

  const settled = await Promise.all(promises);
  const wallMs = performance.now() - stressStart;
  const afterFraming = client.framingStats;

  const seenIds = new Set();
  let succeeded = 0;
  let matchedIds = 0;
  let failed = 0;
  let timeouts = 0;
  let isErrorResponses = 0;
  const reqLatencies = [];
  const failureSamples = [];

  for (const item of settled) {
    if (item.id !== null && item.id !== undefined && !seenIds.has(item.id)) {
      seenIds.add(item.id);
      matchedIds += 1;
    }
    if (item.ok) {
      succeeded += 1;
      if (item.isError) isErrorResponses += 1;
      if (typeof item.elapsedMs === "number") reqLatencies.push(item.elapsedMs);
    } else {
      failed += 1;
      if (item.isTimeout) timeouts += 1;
      if (failureSamples.length < 5) failureSamples.push(item.message);
    }
  }

  const deltaJsonErrors = afterFraming.json_parse_errors - beforeFraming.json_parse_errors;
  const deltaNonJson = afterFraming.non_json_stdout_count - beforeFraming.non_json_stdout_count;
  const deltaUnmatched = afterFraming.unmatched_responses - beforeFraming.unmatched_responses;
  const framingClean = deltaJsonErrors === 0 && deltaNonJson === 0 && deltaUnmatched === 0;
  const throughputRps = wallMs > 0 ? round2(succeeded / (wallMs / 1000)) : null;
  const perRequest = computePercentileStats(reqLatencies);
  const successPct = level > 0 ? round2((succeeded / level) * 100) : 0;
  const errorRatePct = level > 0 ? round2((failed / level) * 100) : 0;

  return {
    full: {
      skipped: false,
      profile: profileName,
      sent: level,
      succeeded,
      matched_ids: matchedIds,
      failed,
      timeouts,
      is_error_responses: isErrorResponses,
      json_parse_errors: deltaJsonErrors,
      non_json_stdout_lines: deltaNonJson,
      unmatched_responses: deltaUnmatched,
      wall_ms: round2(wallMs),
      throughput_rps: throughputRps,
      per_request_ms: perRequest,
      stdout_framing_clean: framingClean,
      all_matched:
        matchedIds === level &&
        succeeded === level &&
        timeouts === 0 &&
        framingClean,
      failure_samples: failureSamples,
    },
    tier: {
      level,
      sent: level,
      succeeded,
      failed,
      matched_ids: matchedIds,
      timeouts,
      is_error_responses: isErrorResponses,
      json_parse_errors: deltaJsonErrors,
      non_json_stdout_lines: deltaNonJson,
      unmatched_responses: deltaUnmatched,
      wall_ms: round2(wallMs),
      rps: throughputRps,
      throughput_rps: throughputRps,
      p50_ms: perRequest.p50,
      p95_ms: perRequest.p95,
      p99_ms: perRequest.p99,
      min_ms: perRequest.min,
      max_ms: perRequest.max,
      mean_ms: perRequest.mean,
      error_rate_pct: errorRatePct,
      success_pct: successPct,
      stdout_framing_clean: framingClean,
      all_matched:
        matchedIds === level &&
        succeeded === level &&
        timeouts === 0 &&
        framingClean,
    },
  };
}

async function runProtocolQualityChecks(spec) {
  const checkTimeoutMs = Math.min(Math.max(spec.timeoutMs ?? 5_000, 250), 5_000);
  const client = createStdioMcpClient(spec);
  let pingResult = { status: "skipped", supported: null, rtt_ms: null, error_code: null, error: null };
  let unknownToolResult = {
    status: "skipped",
    handled_cleanly: null,
    mode: null,
    error_code: null,
    server_alive: null,
    stack_trace_leak: null,
    rtt_ms: null,
    sample: null,
  };
  let malformedJsonResult = {
    status: "skipped",
    resilient: null,
    server_alive: null,
    next_request_ok: null,
    clean_close: null,
    next_request_rtt_ms: null,
    error: null,
  };

  try {
    await client.initialize({ timeoutMs: checkTimeoutMs });

    // 1. ping RTT (cleanly mark unsupported on -32601)
    try {
      const pingRes = await client.request("ping", {}, { timeoutMs: checkTimeoutMs });
      pingResult = {
        status: "ok",
        supported: true,
        rtt_ms: round2(pingRes.elapsedMs),
        error_code: null,
        error: null,
      };
    } catch (err) {
      if (err?.code === -32601) {
        pingResult = {
          status: "unsupported",
          supported: false,
          rtt_ms: null,
          error_code: -32601,
          error: err.message,
        };
      } else {
        pingResult = {
          status: "error",
          supported: null,
          rtt_ms: round2(err?.elapsedMs ?? null),
          error_code: typeof err?.code === "number" ? err.code : null,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    // 2. Unknown tool call error-envelope check (no crash, no raw stack trace leak)
    const unknownToolName = "__bench_nonexistent_tool__";
    try {
      const unknownRes = await client.callTool(unknownToolName, {}, { timeoutMs: checkTimeoutMs });
      const text = extractToolPayloadText(unknownRes.result);
      const leaked = hasStackTraceLeak(text);
      const isErr = unknownRes.result?.isError === true;
      const alive = client.exitCode === null && client.signalCode === null;
      unknownToolResult = {
        status: isErr ? (leaked ? "stack_trace_leak" : "clean_is_error") : "unexpected_ok",
        handled_cleanly: isErr && !leaked && alive,
        mode: isErr ? "isError" : "ok_response",
        error_code: null,
        server_alive: alive,
        stack_trace_leak: leaked,
        rtt_ms: round2(unknownRes.elapsedMs),
        sample: truncateSample(text),
      };
    } catch (err) {
      const alive = client.exitCode === null && client.signalCode === null;
      if (typeof err?.code === "number") {
        const errText = [
          err?.message ?? "",
          err?.rpcError?.data !== undefined ? JSON.stringify(err.rpcError.data) : "",
        ].join("\n");
        const leaked = hasStackTraceLeak(errText);
        unknownToolResult = {
          status: leaked ? "stack_trace_leak" : "clean_rpc_error",
          handled_cleanly: !leaked && alive,
          mode: "rpc_error",
          error_code: err.code,
          server_alive: alive,
          stack_trace_leak: leaked,
          rtt_ms: round2(err?.elapsedMs ?? null),
          sample: truncateSample(err?.message ?? ""),
        };
      } else {
        unknownToolResult = {
          status: "crash_or_timeout",
          handled_cleanly: false,
          mode: err?.isTimeout ? "timeout" : "crash",
          error_code: null,
          server_alive: alive,
          stack_trace_leak: false,
          rtt_ms: round2(err?.elapsedMs ?? null),
          sample: truncateSample(err instanceof Error ? err.message : String(err)),
        };
      }
    }

    // 3. Malformed JSON line resilience (server stays alive & answers next valid request,
    //    or cleanly closes without hanging).
    const sent = client.sendRaw("{this is not valid json");
    if (!sent) {
      malformedJsonResult = {
        status: "clean_close",
        resilient: true,
        server_alive: false,
        next_request_ok: false,
        clean_close: true,
        next_request_rtt_ms: null,
        error: "Server already closed before malformed JSON probe.",
      };
    } else {
      try {
        const followUp = await client.request("tools/list", {}, { timeoutMs: checkTimeoutMs });
        malformedJsonResult = {
          status: "resilient",
          resilient: true,
          server_alive: client.exitCode === null && client.signalCode === null,
          next_request_ok: true,
          clean_close: false,
          next_request_rtt_ms: round2(followUp.elapsedMs),
          error: null,
        };
      } catch (err) {
        const isTimeout = Boolean(err?.isTimeout);
        const alive = client.exitCode === null && client.signalCode === null;
        if (!isTimeout && !alive) {
          malformedJsonResult = {
            status: "clean_close",
            resilient: true,
            server_alive: false,
            next_request_ok: false,
            clean_close: true,
            next_request_rtt_ms: null,
            error: err instanceof Error ? err.message : String(err),
          };
        } else if (isTimeout) {
          malformedJsonResult = {
            status: "hung",
            resilient: false,
            server_alive: alive,
            next_request_ok: false,
            clean_close: false,
            next_request_rtt_ms: round2(err?.elapsedMs ?? null),
            error: err instanceof Error ? err.message : String(err),
          };
        } else {
          // Server answered with an RPC error or stayed alive after closing stream
          malformedJsonResult = {
            status: typeof err?.code === "number" ? "resilient_rpc_error" : "error",
            resilient: typeof err?.code === "number" && alive,
            server_alive: alive,
            next_request_ok: false,
            clean_close: false,
            next_request_rtt_ms: round2(err?.elapsedMs ?? null),
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (pingResult.status === "skipped") {
      pingResult = { status: "error", supported: null, rtt_ms: null, error_code: null, error: msg };
    }
    if (unknownToolResult.status === "skipped") {
      unknownToolResult = {
        status: "crash_or_timeout",
        handled_cleanly: false,
        mode: "init_failed",
        error_code: null,
        server_alive: client.exitCode === null && client.signalCode === null,
        stack_trace_leak: false,
        rtt_ms: null,
        sample: truncateSample(msg),
      };
    }
    if (malformedJsonResult.status === "skipped") {
      malformedJsonResult = {
        status: "error",
        resilient: false,
        server_alive: client.exitCode === null && client.signalCode === null,
        next_request_ok: false,
        clean_close: false,
        next_request_rtt_ms: null,
        error: msg,
      };
    }
  } finally {
    await client.close();
  }

  return {
    ping: pingResult,
    unknown_tool: unknownToolResult,
    malformed_json_line: malformedJsonResult,
  };
}

function normalizeProfiles(serverConfig) {
  const raw = serverConfig.profiles;
  if (!raw) {
    return [{ name: "default", isDefault: true, args: undefined, env: undefined, command: undefined, cwd: undefined }];
  }

  const list = Array.isArray(raw)
    ? raw.map((p, idx) => ({
        name: p.name ?? `profile_${idx}`,
        isDefault: Boolean(p.isDefault),
        command: p.command,
        args: p.args,
        cwd: p.cwd,
        env: p.env,
      }))
    : Object.entries(raw).map(([name, cfg]) => ({
        name,
        isDefault: Boolean(cfg?.isDefault),
        command: cfg?.command,
        args: cfg?.args,
        cwd: cfg?.cwd,
        env: cfg?.env,
      }));

  if (list.length === 0) {
    return [{ name: "default", isDefault: true, args: undefined, env: undefined, command: undefined, cwd: undefined }];
  }
  if (!list.some((p) => p.isDefault)) {
    list[0].isDefault = true;
  }
  return list;
}

function normalizeProbeCalls(serverConfig) {
  const raw = Array.isArray(serverConfig.probeCalls) ? serverConfig.probeCalls : [];
  return raw.map((probe, idx) => {
    const tool = probe.tool ?? probe.name;
    const args = probe.args ?? probe.arguments ?? {};
    const label = probe.label ?? tool ?? `probe_${idx}`;
    return {
      label: String(label),
      tool: String(tool ?? ""),
      args,
      profile: probe.profile ?? null,
    };
  });
}

function buildSpawnSpec(serverConfig, profile) {
  const baseArgs = Array.isArray(serverConfig.args) ? serverConfig.args : [];
  const profileArgs = Array.isArray(profile?.args) ? profile.args : null;
  // When a profile specifies args, append them to baseArgs unless profile.replaceArgs is set.
  const args = profileArgs ? [...baseArgs, ...profileArgs] : [...baseArgs];
  const env = {
    ...(serverConfig.env ?? {}),
    ...(profile?.env ?? {}),
  };
  return {
    command: profile?.command ?? serverConfig.command,
    args,
    cwd: profile?.cwd ?? serverConfig.cwd,
    env,
    timeoutMs: serverConfig.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    protocolVersion: serverConfig.protocolVersion ?? DEFAULT_PROTOCOL_VERSION,
  };
}

function computeGrade(checks) {
  const total = checks.length;
  const passed = checks.filter((c) => c.pass).length;
  const scorePct = total === 0 ? 100 : round2((passed / total) * 100);
  let letter = "F";
  if (scorePct === 100) letter = "A";
  else if (scorePct >= 85) letter = "B";
  else if (scorePct >= 70) letter = "C";
  else if (scorePct >= 50) letter = "D";
  return {
    pass: passed === total,
    passed_checks: passed,
    total_checks: total,
    score_pct: scorePct,
    grade: letter,
    checks,
  };
}

/**
 * Run Suite 3 (Performance, Protocol & Context-Budget) against any stdio MCP server.
 *
 * @param {object} params
 * @param {object} params.serverConfig - { name, command, args, cwd, env, timeoutMs, protocolVersion, profiles, probeProfile, probeCalls, concurrencyProbe }
 * @param {number} [params.iterations=8] - Warm latency iterations per probe
 * @param {number} [params.concurrency=10] - Parallel tools/call requests for stress test
 * @param {number} [params.coldStartRuns=1] - Number of cold-start handshake samples per profile
 * @param {number[]} [params.concurrencyLevels] - Optional multi-tier concurrency ramp levels (defaults from `concurrency`)
 * @param {boolean} [params.runProtocolChecks=true] - Run ping, unknown-tool, and malformed-JSON resilience checks
 * @param {object} [params.thresholds] - Optional grading threshold overrides
 */
export async function runPerfSuite({
  serverConfig,
  iterations = 8,
  concurrency = 10,
  coldStartRuns = 1,
  concurrencyLevels,
  runProtocolChecks = true,
  thresholds = {},
} = {}) {
  if (!serverConfig || typeof serverConfig !== "object" || !serverConfig.command) {
    throw new Error("runPerfSuite requires serverConfig with at least 'command'.");
  }

  const normalizedColdStartRuns = normalizeColdStartRuns(coldStartRuns);
  const rampLevels = normalizeConcurrencyLevels(concurrencyLevels, concurrency);
  const effectiveThresholds = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const profiles = normalizeProfiles(serverConfig);
  const probeCalls = normalizeProbeCalls(serverConfig);
  const defaultProfileName = profiles.find((p) => p.isDefault)?.name ?? profiles[0].name;

  const profileResults = {};
  const profileToolSets = {};
  const profileSpecs = {};

  // 1 & 2: Cold-Start Handshake (+ multi-run distribution) + Context-Window Schema Tax for EVERY configured profile
  for (const profile of profiles) {
    const spec = buildSpawnSpec(serverConfig, profile);
    profileSpecs[profile.name] = spec;

    const totalColdSamples = [];
    const spawnToInitSamples = [];
    const initRttSamples = [];
    const toolsListSamples = [];
    let firstSuccess = null;
    let lastError = null;
    let lastFraming = null;
    let lastRssMb = null;
    let allRunsFramingClean = true;
    let aggNonJsonStdoutCount = 0;
    let aggJsonParseErrors = 0;
    let aggUnmatchedResponses = 0;
    const aggNonJsonLines = [];

    for (let runIdx = 0; runIdx < normalizedColdStartRuns; runIdx += 1) {
      const client = createStdioMcpClient(spec);
      try {
        const initInfo = await client.initialize();
        const toolsInfo = await client.listTools();
        const totalColdMs = round2(performance.now() - client.spawnStartedAt);
        const rssMb = await client.getRssMb();
        const framing = client.framingStats;

        totalColdSamples.push(totalColdMs);
        spawnToInitSamples.push(initInfo.spawn_to_init_ms);
        initRttSamples.push(initInfo.init_rtt_ms);
        toolsListSamples.push(toolsInfo.tools_list_ms);
        lastFraming = framing;
        if (rssMb !== null) lastRssMb = rssMb;
        if (!framing.stdout_framing_clean) allRunsFramingClean = false;
        aggNonJsonStdoutCount += framing.non_json_stdout_count;
        aggJsonParseErrors += framing.json_parse_errors;
        aggUnmatchedResponses += framing.unmatched_responses;
        for (const line of framing.non_json_stdout_lines) {
          if (aggNonJsonLines.length < MAX_FRAMING_SAMPLES) aggNonJsonLines.push(line);
        }

        if (!firstSuccess) {
          firstSuccess = {
            initInfo,
            toolsInfo,
            totalColdMs,
            rssMb,
            framing,
            schemaTax: measureSchemaTax(toolsInfo.tools),
          };
        }
      } catch (err) {
        const framing = client.framingStats;
        lastError = err instanceof Error ? err.message : String(err);
        lastFraming = framing;
        const errRssMb = await client.getRssMb();
        if (errRssMb !== null) lastRssMb = errRssMb;
        if (!framing.stdout_framing_clean) allRunsFramingClean = false;
        aggNonJsonStdoutCount += framing.non_json_stdout_count;
        aggJsonParseErrors += framing.json_parse_errors;
        aggUnmatchedResponses += framing.unmatched_responses;
        for (const line of framing.non_json_stdout_lines) {
          if (aggNonJsonLines.length < MAX_FRAMING_SAMPLES) aggNonJsonLines.push(line);
        }
      } finally {
        await client.close();
      }
    }

    const coldStartStats = computePercentileStats(totalColdSamples);
    if (firstSuccess) {
      const { initInfo, toolsInfo, rssMb, schemaTax } = firstSuccess;
      profileToolSets[profile.name] = new Set(toolsInfo.tools.map((t) => t?.name).filter(Boolean));
      profileResults[profile.name] = {
        name: profile.name,
        is_default: profile.isDefault,
        cold_start: {
          spawn_to_init_ms:
            spawnToInitSamples.length === 1
              ? spawnToInitSamples[0]
              : computePercentileStats(spawnToInitSamples).p50,
          init_rtt_ms:
            initRttSamples.length === 1
              ? initRttSamples[0]
              : computePercentileStats(initRttSamples).p50,
          tools_list_ms:
            toolsListSamples.length === 1
              ? toolsListSamples[0]
              : computePercentileStats(toolsListSamples).p50,
          total_cold_ms:
            totalColdSamples.length === 1 ? totalColdSamples[0] : coldStartStats.p50,
          cold_start_runs: normalizedColdStartRuns,
          cold_start_samples_ms: totalColdSamples,
          cold_start_stats: coldStartStats,
          rss_mb: rssMb ?? lastRssMb,
          stdout_framing_clean: allRunsFramingClean,
          non_json_stdout_count: aggNonJsonStdoutCount,
          json_parse_errors: aggJsonParseErrors,
          unmatched_responses: aggUnmatchedResponses,
          non_json_stdout_lines: aggNonJsonLines,
          protocol_version_negotiated: initInfo.result?.protocolVersion ?? null,
          server_info: initInfo.result?.serverInfo ?? null,
        },
        schema_tax: {
          ...schemaTax,
          raw_list_response_bytes: toolsInfo.raw_response_bytes,
          pages: toolsInfo.pages,
        },
      };
    } else {
      profileToolSets[profile.name] = new Set();
      profileResults[profile.name] = {
        name: profile.name,
        is_default: profile.isDefault,
        error: lastError ?? "Cold start failed.",
        cold_start: {
          spawn_to_init_ms: null,
          init_rtt_ms: null,
          tools_list_ms: null,
          total_cold_ms: null,
          cold_start_runs: normalizedColdStartRuns,
          cold_start_samples_ms: [],
          cold_start_stats: coldStartStats,
          rss_mb: lastRssMb,
          stdout_framing_clean: lastFraming ? allRunsFramingClean : false,
          non_json_stdout_count: aggNonJsonStdoutCount,
          json_parse_errors: aggJsonParseErrors,
          unmatched_responses: aggUnmatchedResponses,
          non_json_stdout_lines: aggNonJsonLines,
          protocol_version_negotiated: null,
          server_info: null,
        },
        schema_tax: null,
      };
    }
  }

  // Choose the profile to run warm latency, payload efficiency, and concurrency probes against.
  let probeProfileName = serverConfig.probeProfile ?? null;
  if (!probeProfileName || !profileSpecs[probeProfileName]) {
    if (probeCalls.length > 0) {
      const defaultCoversAll = probeCalls.every((p) => profileToolSets[defaultProfileName]?.has(p.tool));
      if (defaultCoversAll) {
        probeProfileName = defaultProfileName;
      } else {
        const covering = profiles.find((prof) =>
          probeCalls.every((p) => profileToolSets[prof.name]?.has(p.tool)),
        );
        if (covering) {
          probeProfileName = covering.name;
        } else {
          // Pick the profile exposing the most tools
          probeProfileName = profiles
            .slice()
            .sort(
              (a, b) =>
                (profileToolSets[b.name]?.size ?? 0) - (profileToolSets[a.name]?.size ?? 0),
            )[0].name;
        }
      }
    } else {
      probeProfileName = defaultProfileName;
    }
  }

  // 3, 4 & 5: Warm Latency, Response Payload Efficiency, and Concurrency Stress
  const probeMetrics = [];
  const allWarmLatencies = [];
  const allPayloadBytes = [];
  const allRpcBytes = [];
  const allTopLevelKeys = [];
  const allBytesPerKey = [];
  let allJsonValidCount = 0;
  let allJsonTotalCount = 0;
  let totalWarmCalls = 0;
  let totalWarmOk = 0;
  let totalWarmErrors = 0;

  let concurrencyResult = {
    skipped: true,
    reason: "No probeCalls configured.",
    sent: 0,
    succeeded: 0,
    matched_ids: 0,
    failed: 0,
    timeouts: 0,
    is_error_responses: 0,
    json_parse_errors: 0,
    non_json_stdout_lines: 0,
    unmatched_responses: 0,
    wall_ms: 0,
    throughput_rps: 0,
    per_request_ms: computePercentileStats([]),
    stdout_framing_clean: true,
    all_matched: false,
  };
  const concurrencyRamp = [];

  let probeFraming = null;
  let idleRssMb = null;
  let postProbeRssMb = null;
  let postBurstRssMb = null;
  let probeRssAfterMb = null;

  if (probeCalls.length > 0) {
    const probeClient = createStdioMcpClient(profileSpecs[probeProfileName]);
    try {
      await probeClient.initialize();
      idleRssMb = await probeClient.getRssMb();

      // 3 & 4: Warm latency + payload efficiency + response structure stats
      for (const probe of probeCalls) {
        let warmupMs = null;
        let warmupError = null;
        try {
          const w = await probeClient.callTool(probe.tool, probe.args);
          warmupMs = round2(w.elapsedMs);
        } catch (err) {
          warmupError = err instanceof Error ? err.message : String(err);
        }

        const samplesMs = [];
        const payloadBytesList = [];
        const rpcBytesList = [];
        const topLevelKeysList = [];
        const bytesPerKeyList = [];
        let jsonValidCount = 0;
        const errors = [];
        let isErrorCount = 0;

        for (let i = 0; i < iterations; i += 1) {
          totalWarmCalls += 1;
          try {
            const res = await probeClient.callTool(probe.tool, probe.args);
            const ms = res.elapsedMs;
            const analysis = analyzeToolResponsePayload(res.result);
            samplesMs.push(ms);
            allWarmLatencies.push(ms);
            payloadBytesList.push(analysis.bytes);
            allPayloadBytes.push(analysis.bytes);
            rpcBytesList.push(res.rawBytes);
            allRpcBytes.push(res.rawBytes);
            allJsonTotalCount += 1;
            if (analysis.json_valid) {
              jsonValidCount += 1;
              allJsonValidCount += 1;
            }
            if (analysis.top_level_keys !== null) {
              topLevelKeysList.push(analysis.top_level_keys);
              allTopLevelKeys.push(analysis.top_level_keys);
            }
            if (analysis.bytes_per_key !== null) {
              bytesPerKeyList.push(analysis.bytes_per_key);
              allBytesPerKey.push(analysis.bytes_per_key);
            }

            if (res.result?.isError === true) {
              isErrorCount += 1;
            }
            totalWarmOk += 1;
          } catch (err) {
            totalWarmErrors += 1;
            errors.push({
              iteration: i + 1,
              message: err instanceof Error ? err.message : String(err),
              is_timeout: Boolean(err?.isTimeout),
            });
          }
        }

        const lat = computePercentileStats(samplesMs);
        const pay = computePercentileStats(payloadBytesList);
        const rpc = computePercentileStats(rpcBytesList);
        const keysStats = computePercentileStats(topLevelKeysList);
        const bpkStats = computePercentileStats(bytesPerKeyList);

        probeMetrics.push({
          label: probe.label,
          tool: probe.tool,
          profile: probeProfileName,
          iterations,
          ok_calls: samplesMs.length,
          error_calls: errors.length,
          is_error_count: isErrorCount,
          warmup_ms: warmupMs,
          warmup_error: warmupError,
          p50_ms: lat.p50,
          p95_ms: lat.p95,
          p99_ms: lat.p99,
          min_ms: lat.min,
          max_ms: lat.max,
          mean_ms: lat.mean,
          median_response_bytes: pay.p50,
          p95_response_bytes: pay.p95,
          max_response_bytes: pay.max,
          mean_response_bytes: pay.mean,
          median_est_tokens: pay.p50 !== null ? estTokensFromBytes(pay.p50) : null,
          p95_est_tokens: pay.p95 !== null ? estTokensFromBytes(pay.p95) : null,
          max_est_tokens: pay.max !== null ? estTokensFromBytes(pay.max) : null,
          median_rpc_bytes: rpc.p50,
          max_rpc_bytes: rpc.max,
          response_quality: {
            bytes: pay.p50,
            max_bytes: pay.max,
            est_tokens: pay.p50 !== null ? estTokensFromBytes(pay.p50) : null,
            json_valid: samplesMs.length > 0 && jsonValidCount === samplesMs.length,
            json_valid_pct:
              samplesMs.length > 0 ? round2((jsonValidCount / samplesMs.length) * 100) : null,
            top_level_keys: keysStats.p50,
            bytes_per_key: bpkStats.p50,
          },
          is_bloat: pay.max !== null && estTokensFromBytes(pay.max) > effectiveThresholds.max_payload_tokens,
          samples_ms: samplesMs.map((v) => round2(v)),
          errors: errors.slice(0, 5),
        });
      }

      postProbeRssMb = await probeClient.getRssMb();

      // 5: Multi-tier concurrency ramp & primary concurrency stress check
      let matchedPrimaryConcurrency = false;
      for (const level of rampLevels) {
        const burst = await runConcurrencyBurst({
          client: probeClient,
          level,
          probeCalls,
          concurrencyProbe: serverConfig.concurrencyProbe,
          profileName: probeProfileName,
        });
        concurrencyRamp.push(burst.tier);
        if (concurrency > 0 && level === concurrency) {
          concurrencyResult = burst.full;
          matchedPrimaryConcurrency = true;
        }
      }

      if (concurrency > 0 && !matchedPrimaryConcurrency) {
        const burst = await runConcurrencyBurst({
          client: probeClient,
          level: concurrency,
          probeCalls,
          concurrencyProbe: serverConfig.concurrencyProbe,
          profileName: probeProfileName,
        });
        concurrencyResult = burst.full;
      }

      probeFraming = probeClient.framingStats;
      postBurstRssMb = await probeClient.getRssMb();
      probeRssAfterMb = postBurstRssMb;
    } finally {
      await probeClient.close();
    }
  }

  const defaultProfile = profileResults[defaultProfileName];
  const overallLatency = computePercentileStats(allWarmLatencies);
  const overallPayload = computePercentileStats(allPayloadBytes);
  const overallRpc = computePercentileStats(allRpcBytes);
  const overallTopLevelKeys = computePercentileStats(allTopLevelKeys);
  const overallBytesPerKey = computePercentileStats(allBytesPerKey);

  // 6: Protocol & error-envelope quality checks (isolated client so malformed JSON
  //    never contaminates primary stdout_framing_clean grading!)
  const responseStats = {
    probe_count: probeMetrics.length,
    json_valid_pct:
      allJsonTotalCount > 0 ? round2((allJsonValidCount / allJsonTotalCount) * 100) : null,
    avg_bytes: overallPayload.mean,
    avg_est_tokens: overallPayload.mean !== null ? estTokensFromBytes(overallPayload.mean) : null,
    median_bytes: overallPayload.p50,
    median_est_tokens: overallPayload.p50 !== null ? estTokensFromBytes(overallPayload.p50) : null,
    avg_top_level_keys: overallTopLevelKeys.mean,
    avg_bytes_per_key: overallBytesPerKey.mean,
    per_probe: probeMetrics.map((p) => ({
      label: p.label,
      tool: p.tool,
      ...p.response_quality,
    })),
  };

  let protocolChecksResult;
  if (runProtocolChecks) {
    const activeProtocolChecks = await runProtocolQualityChecks(profileSpecs[probeProfileName]);
    protocolChecksResult = {
      skipped: false,
      profile: probeProfileName,
      ...activeProtocolChecks,
      response_stats: responseStats,
    };
  } else {
    protocolChecksResult = {
      skipped: true,
      profile: null,
      ping: null,
      unknown_tool: null,
      malformed_json_line: null,
      response_stats: responseStats,
    };
  }

  const effectiveIdleRssMb = idleRssMb ?? defaultProfile?.cold_start?.rss_mb ?? null;
  const probeRssDeltaMb =
    effectiveIdleRssMb !== null && postProbeRssMb !== null
      ? round2(postProbeRssMb - effectiveIdleRssMb)
      : null;
  const burstRssDeltaMb =
    postProbeRssMb !== null && postBurstRssMb !== null
      ? round2(postBurstRssMb - postProbeRssMb)
      : null;
  const rssGrowthMb =
    effectiveIdleRssMb !== null && postBurstRssMb !== null
      ? round2(postBurstRssMb - effectiveIdleRssMb)
      : null;
  const memoryTelemetry = {
    idle_rss_mb: effectiveIdleRssMb,
    post_probe_rss_mb: postProbeRssMb,
    post_burst_rss_mb: postBurstRssMb,
    probe_rss_delta_mb: probeRssDeltaMb,
    burst_rss_delta_mb: burstRssDeltaMb,
    rss_growth_mb: rssGrowthMb,
  };

  const validRampRps = concurrencyRamp
    .map((tier) => tier.rps)
    .filter((v) => typeof v === "number" && Number.isFinite(v));
  const peakRps = validRampRps.length > 0 ? round2(Math.max(...validRampRps)) : concurrencyResult.throughput_rps;

  const bloatedProbes = probeMetrics
    .filter((p) => p.is_bloat)
    .map((p) => ({ label: p.label, tool: p.tool, max_est_tokens: p.max_est_tokens }));

  const payloadEfficiency = {
    median_response_bytes: overallPayload.p50,
    p95_response_bytes: overallPayload.p95,
    max_response_bytes: overallPayload.max,
    mean_response_bytes: overallPayload.mean,
    median_est_tokens: overallPayload.p50 !== null ? estTokensFromBytes(overallPayload.p50) : null,
    p95_est_tokens: overallPayload.p95 !== null ? estTokensFromBytes(overallPayload.p95) : null,
    max_est_tokens: overallPayload.max !== null ? estTokensFromBytes(overallPayload.max) : null,
    median_rpc_bytes: overallRpc.p50,
    max_rpc_bytes: overallRpc.max,
    bloat_threshold_tokens: effectiveThresholds.max_payload_tokens,
    bloated_probes: bloatedProbes,
  };

  const allProfilesFramingClean = Object.values(profileResults).every(
    (p) => p.cold_start?.stdout_framing_clean === true,
  );
  const overallFramingClean =
    allProfilesFramingClean && (probeFraming ? probeFraming.stdout_framing_clean : true);

  // Build objective grading checks
  const checks = [
    {
      id: "cold_start_ms",
      label: `Default profile cold start <= ${effectiveThresholds.cold_start_ms}ms`,
      actual: defaultProfile?.cold_start?.total_cold_ms ?? null,
      threshold: `<= ${effectiveThresholds.cold_start_ms}`,
      pass:
        typeof defaultProfile?.cold_start?.total_cold_ms === "number" &&
        defaultProfile.cold_start.total_cold_ms <= effectiveThresholds.cold_start_ms,
    },
    {
      id: "stdout_framing_clean",
      label: "Stdout JSON-RPC framing clean (0 non-JSON lines, 0 parse errors)",
      actual: overallFramingClean,
      threshold: "=== true",
      pass: overallFramingClean === effectiveThresholds.stdout_framing_clean,
    },
    {
      id: "default_profile_tokens",
      label: `Default profile schema tax <= ${effectiveThresholds.default_profile_tokens} est. tokens`,
      actual: defaultProfile?.schema_tax?.schema_est_tokens ?? null,
      threshold: `<= ${effectiveThresholds.default_profile_tokens}`,
      pass:
        typeof defaultProfile?.schema_tax?.schema_est_tokens === "number" &&
        defaultProfile.schema_tax.schema_est_tokens <= effectiveThresholds.default_profile_tokens,
    },
    {
      id: "schema_description_coverage_pct",
      label: `Default profile inputSchema description coverage >= ${effectiveThresholds.schema_description_coverage_pct}%`,
      actual: defaultProfile?.schema_tax?.schema_description_coverage_pct ?? null,
      threshold: `>= ${effectiveThresholds.schema_description_coverage_pct}%`,
      pass:
        typeof defaultProfile?.schema_tax?.schema_description_coverage_pct === "number" &&
        defaultProfile.schema_tax.schema_description_coverage_pct >=
          effectiveThresholds.schema_description_coverage_pct,
    },
  ];

  if (probeCalls.length > 0) {
    checks.push(
      {
        id: "warm_p95_ms",
        label: `Overall warm call p95 <= ${effectiveThresholds.warm_p95_ms}ms`,
        actual: overallLatency.p95,
        threshold: `<= ${effectiveThresholds.warm_p95_ms}`,
        pass:
          typeof overallLatency.p95 === "number" &&
          totalWarmErrors === 0 &&
          overallLatency.p95 <= effectiveThresholds.warm_p95_ms,
      },
      {
        id: "max_payload_tokens",
        label: `Max tool response payload <= ${effectiveThresholds.max_payload_tokens} est. tokens`,
        actual: payloadEfficiency.max_est_tokens,
        threshold: `<= ${effectiveThresholds.max_payload_tokens}`,
        pass:
          typeof payloadEfficiency.max_est_tokens === "number" &&
          payloadEfficiency.max_est_tokens <= effectiveThresholds.max_payload_tokens,
      },
    );

    if (!concurrencyResult.skipped) {
      const successPct =
        concurrencyResult.sent > 0
          ? round2((concurrencyResult.succeeded / concurrencyResult.sent) * 100)
          : 0;
      checks.push({
        id: "concurrency_stress",
        label: `Concurrency ${concurrencyResult.sent}x: ${effectiveThresholds.concurrency_success_pct}% matched & clean framing`,
        actual: {
          success_pct: successPct,
          matched_ids: concurrencyResult.matched_ids,
          sent: concurrencyResult.sent,
          stdout_framing_clean: concurrencyResult.stdout_framing_clean,
        },
        threshold: `${effectiveThresholds.concurrency_success_pct}% matched, 0 framing errors`,
        pass:
          successPct >= effectiveThresholds.concurrency_success_pct &&
          concurrencyResult.all_matched === true,
      });
    }
  }

  return {
    suite: "perf",
    schema_version: 1,
    timestamp: new Date().toISOString(),
    server: {
      name: serverConfig.name ?? serverConfig.command,
      command: serverConfig.command,
      args: Array.isArray(serverConfig.args) ? serverConfig.args : [],
      default_profile: defaultProfileName,
      probe_profile: probeCalls.length > 0 ? probeProfileName : null,
    },
    environment: {
      node_version: process.version,
      platform: os.platform(),
      arch: os.arch(),
      cpus: os.cpus().length,
    },
    config: {
      iterations,
      concurrency,
      cold_start_runs: normalizedColdStartRuns,
      concurrency_levels: rampLevels,
      run_protocol_checks: Boolean(runProtocolChecks),
      thresholds: effectiveThresholds,
    },
    cold_start: defaultProfile?.cold_start ?? null,
    profiles: profileResults,
    warm_latency: {
      profile: probeCalls.length > 0 ? probeProfileName : null,
      iterations,
      total_calls: totalWarmCalls,
      ok_calls: totalWarmOk,
      error_calls: totalWarmErrors,
      overall: {
        p50_ms: overallLatency.p50,
        p95_ms: overallLatency.p95,
        p99_ms: overallLatency.p99,
        min_ms: overallLatency.min,
        max_ms: overallLatency.max,
        mean_ms: overallLatency.mean,
      },
      probes: probeMetrics,
      rss_after_probes_mb: probeRssAfterMb,
      framing_clean: probeFraming ? probeFraming.stdout_framing_clean : null,
    },
    payload_efficiency: payloadEfficiency,
    concurrency_stress: concurrencyResult,
    stdout_framing_clean: overallFramingClean,
    extended_metrics: {
      cold_start: {
        runs: normalizedColdStartRuns,
        samples_ms: defaultProfile?.cold_start?.cold_start_samples_ms ?? [],
        stats: defaultProfile?.cold_start?.cold_start_stats ?? computePercentileStats([]),
      },
      concurrency_ramp: concurrencyRamp,
      memory: memoryTelemetry,
      schema_quality: {
        avg_description_chars: defaultProfile?.schema_tax?.avg_description_chars ?? null,
        duplicate_description_count: defaultProfile?.schema_tax?.duplicate_description_count ?? null,
        typed_property_pct: defaultProfile?.schema_tax?.typed_property_pct ?? null,
        max_schema_depth: defaultProfile?.schema_tax?.max_schema_depth ?? null,
        schema_tokens_per_tool: defaultProfile?.schema_tax?.schema_tokens_per_tool ?? null,
      },
      protocol_checks: protocolChecksResult,
    },
    quality_summary: {
      cold_start_runs: normalizedColdStartRuns,
      cold_start_p50_ms:
        defaultProfile?.cold_start?.cold_start_stats?.p50 ??
        defaultProfile?.cold_start?.total_cold_ms ??
        null,
      cold_start_p95_ms:
        defaultProfile?.cold_start?.cold_start_stats?.p95 ??
        defaultProfile?.cold_start?.total_cold_ms ??
        null,
      schema_tokens_per_tool: defaultProfile?.schema_tax?.schema_tokens_per_tool ?? null,
      avg_description_chars: defaultProfile?.schema_tax?.avg_description_chars ?? null,
      duplicate_description_count: defaultProfile?.schema_tax?.duplicate_description_count ?? null,
      typed_property_pct: defaultProfile?.schema_tax?.typed_property_pct ?? null,
      max_schema_depth: defaultProfile?.schema_tax?.max_schema_depth ?? null,
      peak_rps: peakRps,
      concurrency_levels_tested: concurrencyRamp.map((r) => r.level),
      idle_rss_mb: memoryTelemetry.idle_rss_mb,
      post_probe_rss_mb: memoryTelemetry.post_probe_rss_mb,
      post_burst_rss_mb: memoryTelemetry.post_burst_rss_mb,
      rss_growth_mb: memoryTelemetry.rss_growth_mb,
      ping_status: protocolChecksResult.ping?.status ?? null,
      ping_rtt_ms: protocolChecksResult.ping?.rtt_ms ?? null,
      unknown_tool_clean: protocolChecksResult.unknown_tool?.handled_cleanly ?? null,
      unknown_tool_stack_trace_leak: protocolChecksResult.unknown_tool?.stack_trace_leak ?? null,
      malformed_json_resilient: protocolChecksResult.malformed_json_line?.resilient ?? null,
      response_json_valid_pct: responseStats.json_valid_pct,
      response_median_bytes: responseStats.median_bytes,
      response_avg_bytes_per_key: responseStats.avg_bytes_per_key,
    },
    grading: computeGrade(checks),
  };
}

// Optional standalone CLI entrypoint: node benchmarks/suite/perf.mjs --config <config.json>
function isMainModule() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  let configPath = null;
  let iterations = 8;
  let concurrency = 10;
  let coldStartRuns = 1;
  let concurrencyLevels;
  let runProtocolChecks = true;

  for (let i = 0; i < args.length; i += 1) {
    const a = args[i];
    if (a === "--config" && args[i + 1]) {
      configPath = args[++i];
    } else if (a.startsWith("--config=")) {
      configPath = a.slice("--config=".length);
    } else if (a === "--iterations" && args[i + 1]) {
      iterations = Number(args[++i]);
    } else if (a.startsWith("--iterations=")) {
      iterations = Number(a.slice("--iterations=".length));
    } else if (a === "--concurrency" && args[i + 1]) {
      concurrency = Number(args[++i]);
    } else if (a.startsWith("--concurrency=")) {
      concurrency = Number(a.slice("--concurrency=".length));
    } else if (a === "--cold-start-runs" && args[i + 1]) {
      coldStartRuns = Number(args[++i]);
    } else if (a.startsWith("--cold-start-runs=")) {
      coldStartRuns = Number(a.slice("--cold-start-runs=".length));
    } else if (a === "--concurrency-levels" && args[i + 1]) {
      concurrencyLevels = args[++i].split(",").map((v) => Number(v.trim()));
    } else if (a.startsWith("--concurrency-levels=")) {
      concurrencyLevels = a.slice("--concurrency-levels=".length).split(",").map((v) => Number(v.trim()));
    } else if (a === "--no-protocol-checks") {
      runProtocolChecks = false;
    } else if (a === "--help" || a === "-h") {
      process.stdout.write(
        "Usage: node benchmarks/suite/perf.mjs --config <server-config.json> [--iterations 8] [--concurrency 10] [--cold-start-runs 1] [--concurrency-levels 1,5,10,25] [--no-protocol-checks]\n",
      );
      process.exit(0);
    }
  }

  if (!configPath) {
    process.stderr.write("Error: --config <server-config.json> is required when running standalone.\n");
    process.exit(1);
  }

  const serverConfig = JSON.parse(readFileSync(resolve(configPath), "utf8"));
  const report = await runPerfSuite({
    serverConfig,
    iterations,
    concurrency,
    coldStartRuns,
    concurrencyLevels,
    runProtocolChecks,
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
}
