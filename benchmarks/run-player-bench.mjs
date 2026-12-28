#!/usr/bin/env node
/**
 * Deterministic player-question benchmark runner.
 *
 * Implements benchmarks/GRADING.md v1: runs every question in
 * benchmarks/player-questions.json in its own fresh Node process against the
 * built MCP server (dist/mcp/server.js, profile "full"), with globalThis.fetch
 * replaced by the inline fixture stub in the default fixture mode, grades the
 * returned JSON against expected[] assertions and expectation gates, and writes
 * a result file that validates against benchmarks/player-bench-result.schema.json.
 *
 * Usage:
 *   node benchmarks/run-player-bench.mjs --mode fixture \
 *     --out benchmarks/results/2026-12-23-player-bench.json
 *
 * No LLM calls, no chart code, no network in fixture mode. This script only
 * emits data; chart generation lives in benchmarks/generate-charts.py.
 *
 * Internal: `--worker` reads one job from stdin and answers with one JSON line
 * on stdout. The parent spawns that per question so Trade2 / poe2scout module
 * caches cannot leak between questions.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  checkGlossaryClean,
  checkNoRemovedPoe1,
  checkRegexExec,
  checkTrapAffirmed,
  normalizeEvalText,
} from "./score.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = resolve(dirname(SCRIPT_PATH), "..");
const DEFAULT_CORPUS_PATH = join(REPO_ROOT, "benchmarks", "player-questions.json");
const SERVER_PATH = join(REPO_ROOT, "dist", "mcp", "server.js");
const PROTOCOL_VERSION = "2026-07-28";
const PROFILE = "full";
const HARNESS_VERSION = "1.0.0";
const HARD_TIMEOUT_GRACE_MS = 15000;

const CATEGORIES = ["price_check", "craft_cost", "craft_path", "mechanic", "meta_farming", "pob", "regex_filter", "trap"];
const EXPECTATIONS = ["answer", "caveat", "provisional", "refuse"];

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function round1(x) {
  return Math.round(x * 10) / 10;
}

function round2(x) {
  return Math.round(x * 100) / 100;
}

function truncate(text, max) {
  const s = typeof text === "string" ? text : String(text ?? "");
  return s.length > max ? s.slice(0, max) : s;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function nonBlankString(v) {
  return typeof v === "string" && v.trim().length > 0;
}

function nonEmptyArray(v) {
  return Array.isArray(v) && v.length > 0;
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}

/** Recursively sort object keys so the serialized result has stable key ordering. */
function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = canonicalize(value[key]);
    return out;
  }
  return value;
}

function displayValue(v) {
  let s;
  try {
    s = JSON.stringify(v);
  } catch {
    s = String(v);
  }
  if (s === undefined) s = String(v);
  return truncate(s, 140);
}

// ---------------------------------------------------------------------------
// Fixture stub (GRADING.md §2.1)
// ---------------------------------------------------------------------------

function makeFixtureFetch(payload) {
  const body = isPlainObject(payload) ? payload : {};
  const json = (value) =>
    new Response(JSON.stringify(value), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  return async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input && typeof input.url === "string"
            ? input.url
            : String(input);

    // 1. Trade2 exchange: look up the have>want pair in the recorded exchange map.
    if (url.includes("/api/trade2/exchange/")) {
      let parsedBody = null;
      let rawBody = init?.body;
      if (rawBody == null && input && typeof input.clone === "function") {
        try {
          rawBody = await input.clone().text();
        } catch {
          rawBody = null;
        }
      }
      try {
        if (typeof rawBody === "string") parsedBody = JSON.parse(rawBody);
        else if (rawBody && typeof rawBody === "object") parsedBody = JSON.parse(String(rawBody));
      } catch {
        parsedBody = null;
      }
      const query = isPlainObject(parsedBody) ? (parsedBody.query ?? parsedBody) : {};
      const q = isPlainObject(query) ? query : {};
      const pick = (list, fallback) => {
        if (!Array.isArray(list) || list.length === 0) return fallback;
        const first = list[0];
        if (first && typeof first === "object" && "value" in first) return first.value;
        return first;
      };
      const have = pick(q.have, q.have);
      const want = pick(q.want, q.want);
      const exchange = isPlainObject(body.exchange) ? body.exchange : {};
      const fwd = `${have}>${want}`;
      const rev = `${want}>${have}`;
      if (Object.prototype.hasOwnProperty.call(exchange, fwd)) return json(exchange[fwd]);
      if (Object.prototype.hasOwnProperty.call(exchange, rev)) return json(exchange[rev]);
      return json({ result: [] });
    }

    // 2. Trade2 search.
    if (url.includes("/api/trade2/search/")) {
      return json(body.search ?? { id: "QEMPTY", total: 0, result: [] });
    }

    // 3. Trade2 fetch.
    if (url.includes("/api/trade2/fetch/")) {
      return json(body.fetch ?? { result: [] });
    }

    // 4. Trade2 static data (stats etc.): recorded fixtures never carry it.
    if (url.includes("/api/trade2/data/")) {
      return json({ result: [] });
    }

    // 5. poe2scout league list.
    if (url.includes("/poe2/Leagues") && !url.includes("Currencies") && !url.includes("Uniques")) {
      return json(body.leagues ?? []);
    }

    // 6. poe2scout currency prices.
    if (url.includes("Currencies/ByCategory")) {
      return json(body.currencies ?? []);
    }

    // 7. poe2scout unique prices.
    if (url.includes("Uniques/ByCategory")) {
      return json(body.uniques ?? []);
    }

    // 8. Any other poe2scout endpoint.
    if (url.includes("poe2scout.com")) {
      return json([]);
    }

    // 9. Everything else is a 404; tools must degrade to their documented fallback.
    return new Response(`not found ${url}`, {
      status: 404,
      headers: { "content-type": "text/plain" },
    });
  };
}

// ---------------------------------------------------------------------------
// Worker (one question, one fresh process)
// ---------------------------------------------------------------------------

async function workerMain() {
  const job = JSON.parse(readFileSync(0, "utf8"));
  const {
    kind,
    tool,
    args,
    fixture_payload: fixturePayload,
    fixture_mode: fixtureMode,
    timeout_ms: timeoutMs,
    server_path: serverPath,
  } = job;

  if (kind === "cold_start_probe") {
    const probeStart = performance.now();
    const outProbe = {
      init_ms: 0,
      tools_list_ms: 0,
      total_ms: 0,
      rss_mb: 0,
      tool_count: null,
      schema_tokens: null,
      worker_error: null,
    };
    try {
      const mod = await import(pathToFileURL(serverPath).href);
      const handler = mod.createExileMcpMcpHandler({ profile: PROFILE });
      const tInit = performance.now();
      const initRes = await handler({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "exile-player-bench", version: HARNESS_VERSION },
        },
      });
      outProbe.init_ms = round2(Math.max(0, performance.now() - tInit));
      if (initRes?.error) throw new Error(`initialize error: ${initRes.error.message ?? JSON.stringify(initRes.error)}`);

      const tList = performance.now();
      const listRes = await handler({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      outProbe.tools_list_ms = round2(Math.max(0, performance.now() - tList));
      if (listRes?.error) throw new Error(`tools/list error: ${listRes.error.message ?? JSON.stringify(listRes.error)}`);
      const fullTools = Array.isArray(listRes?.result?.tools) ? listRes.result.tools : [];
      const fullBytes = Buffer.byteLength(JSON.stringify(fullTools), "utf8");
      outProbe.tool_count = fullTools.length > 0
        ? fullTools.length
        : Array.isArray(mod.EXILE_MCP_TOOLS)
          ? mod.EXILE_MCP_TOOLS.length
          : null;

      // Measure core profile tools/list schema overhead as well.
      const coreHandler = mod.createExileMcpMcpHandler({ profile: "core" });
      const coreInitRes = await coreHandler({
        jsonrpc: "2.0",
        id: 0,
        method: "initialize",
        params: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {},
          clientInfo: { name: "exile-player-bench", version: HARNESS_VERSION },
        },
      });
      if (coreInitRes?.error) throw new Error(`core initialize error: ${coreInitRes.error.message ?? JSON.stringify(coreInitRes.error)}`);
      const coreListRes = await coreHandler({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} });
      if (coreListRes?.error) throw new Error(`core tools/list error: ${coreListRes.error.message ?? JSON.stringify(coreListRes.error)}`);
      const coreTools = Array.isArray(coreListRes?.result?.tools) ? coreListRes.result.tools : [];
      const coreBytes = Buffer.byteLength(JSON.stringify(coreTools), "utf8");

      outProbe.schema_tokens = {
        core: {
          tool_count: coreTools.length,
          bytes: coreBytes,
          est_tokens: Math.ceil(coreBytes / 4),
        },
        full: {
          tool_count: fullTools.length,
          bytes: fullBytes,
          est_tokens: Math.ceil(fullBytes / 4),
        },
      };

      outProbe.total_ms = round2(Math.max(0, performance.now() - probeStart));
      outProbe.rss_mb = round2(process.memoryUsage().rss / (1024 * 1024));
    } catch (err) {
      outProbe.worker_error = err instanceof Error ? (err.stack ?? err.message) : String(err);
    }
    process.stdout.write(JSON.stringify(outProbe) + "\n", () => process.exit(0));
    return;
  }

  const out = {
    answered_at: null,
    wall_ms: 0,
    timed_out: false,
    is_error: false,
    rpc_error: null,
    text: null,
    worker_error: null,
    tool_count: null,
  };

  const finish = () => {
    process.stdout.write(JSON.stringify(out) + "\n", () => process.exit(0));
  };

  let t0 = null;
  let timer = null;
  try {
    if (fixtureMode) globalThis.fetch = makeFixtureFetch(fixturePayload);

    const mod = await import(pathToFileURL(serverPath).href);
    if (Array.isArray(mod.EXILE_MCP_TOOLS)) out.tool_count = mod.EXILE_MCP_TOOLS.length;
    const handler = mod.createExileMcpMcpHandler({ profile: PROFILE });

    const initRes = await handler({
      jsonrpc: "2.0",
      id: 0,
      method: "initialize",
      params: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "exile-player-bench", version: HARNESS_VERSION },
      },
    });
    if (initRes?.error) {
      out.worker_error = `initialize error: ${initRes.error.message ?? JSON.stringify(initRes.error)}`;
      out.answered_at = new Date().toISOString();
      finish();
      return;
    }

    t0 = performance.now();
    let response;
    try {
      response = await Promise.race([
        handler({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: tool, arguments: args },
        }),
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            const err = new Error(`timeout after ${timeoutMs} ms`);
            err.__timeout = true;
            reject(err);
          }, timeoutMs);
        }),
      ]);
    } catch (err) {
      if (err && err.__timeout) {
        out.wall_ms = Math.max(0, Math.round(performance.now() - t0));
        out.timed_out = true;
        out.answered_at = new Date().toISOString();
        out.worker_error = `timeout after ${timeoutMs} ms`;
        finish();
        return;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
    out.wall_ms = Math.max(0, Math.round(performance.now() - t0));
    out.answered_at = new Date().toISOString();

    if (!response) {
      out.worker_error = "handler returned no response";
    } else if (response.error) {
      const message = response.error.message ?? JSON.stringify(response.error);
      out.rpc_error = String(message);
    } else if (response.result?.isError === true) {
      out.is_error = true;
      const text = response.result?.content?.[0]?.text;
      out.text = typeof text === "string" ? text : null;
    } else {
      const text = response.result?.content?.[0]?.text;
      if (typeof text !== "string") {
        out.worker_error = "tools/call response had no content[0].text string";
      } else {
        out.text = text;
      }
    }
  } catch (err) {
    out.worker_error = err instanceof Error ? (err.stack ?? err.message) : String(err);
    if (t0 !== null) out.wall_ms = Math.max(0, Math.round(performance.now() - t0));
    if (!out.answered_at) out.answered_at = new Date().toISOString();
  }
  finish();
}

// ---------------------------------------------------------------------------
// Grading (GRADING.md §3, §4, §5, §6)
// ---------------------------------------------------------------------------

const SKIP_SCAN_KEYS = new Set([
  "raw",
  "item_text",
  "tradeSearchUrl",
  "compSearchUrl",
  "url",
  "sources",
  "link",
  "setup_hint",
  "keywords",
  "aliases",
]);

function collectEmittedStrings(value, out = [], skipKeys = SKIP_SCAN_KEYS) {
  if (typeof value === "string") {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const el of value) collectEmittedStrings(el, out, skipKeys);
  } else if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (skipKeys.has(k)) continue;
      collectEmittedStrings(v, out, skipKeys);
    }
  }
  return out;
}

function resolvePath(root, path) {
  if (path === "$") return { found: true, value: root };
  const parts = String(path).split(".");
  let cur = root;
  for (const seg of parts) {
    if (cur === null || cur === undefined) return { found: false };
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(seg)) return { found: false };
      const idx = Number(seg);
      if (idx >= cur.length) return { found: false };
      cur = cur[idx];
    } else if (typeof cur === "object") {
      if (!Object.prototype.hasOwnProperty.call(cur, seg)) return { found: false };
      cur = cur[seg];
    } else {
      return { found: false };
    }
  }
  return { found: true, value: cur };
}

function containsMatch(actual, value) {
  if (typeof actual === "string") {
    return typeof value === "string" ? actual.includes(value) : actual.includes(String(value));
  }
  if (Array.isArray(actual)) {
    return actual.some((el) => {
      if (deepEqual(el, value)) return true;
      if (typeof el === "string" && typeof value === "string") return el.includes(value);
      if (isPlainObject(el) && isPlainObject(value)) {
        const keys = Object.keys(value);
        return keys.length > 0 && keys.every((k) => Object.prototype.hasOwnProperty.call(el, k) && deepEqual(el[k], value[k]));
      }
      return false;
    });
  }
  return false;
}

function evaluateAssertion(root, assertion, numeric) {
  const { path, op, value } = assertion;
  const resolved = resolvePath(root, path);
  const found = resolved.found;
  const got = found ? resolved.value : undefined;

  const fail = (detail) => ({
    pass: false,
    msg: truncate(`${path} (${op}): ${detail}`, 200),
  });
  const missing = () =>
    fail(value === undefined ? "path missing" : `path missing, expected ${displayValue(value)}`);

  switch (op) {
    case "eq": {
      if (!found) return missing();
      if (deepEqual(got, value)) return { pass: true };
      return fail(`expected ${displayValue(value)}, got ${displayValue(got)}`);
    }
    case "num": {
      if (!found) return missing();
      if (typeof got !== "number" || !Number.isFinite(got)) return fail(`expected number ${displayValue(value)}, got ${displayValue(got)}`);
      const rel = assertion.tolerance?.rel ?? numeric.rel;
      const abs = assertion.tolerance?.abs ?? numeric.abs;
      const bound = Math.max(abs, rel * Math.abs(value));
      if (Math.abs(got - value) <= bound) return { pass: true };
      return fail(`expected ${value} ± ${bound}, got ${got}`);
    }
    case "lte": {
      if (!found) return missing();
      if (typeof got === "number" && Number.isFinite(got) && got <= value) return { pass: true };
      return fail(`expected <= ${displayValue(value)}, got ${displayValue(got)}`);
    }
    case "gt": {
      if (!found) return missing();
      if (typeof got === "number" && Number.isFinite(got) && got > value) return { pass: true };
      return fail(`expected > ${displayValue(value)}, got ${displayValue(got)}`);
    }
    case "any_gt": {
      const paths = Array.isArray(assertion.paths) ? assertion.paths : [path];
      const threshold = typeof value === "number" ? value : 0;
      const seen = [];
      for (const p of paths) {
        const r = resolvePath(root, p);
        seen.push(`${p}=${r.found ? displayValue(r.value) : "missing"}`);
        if (r.found && typeof r.value === "number" && Number.isFinite(r.value) && r.value > threshold) {
          return { pass: true };
        }
      }
      return fail(`expected any of [${paths.join(", ")}] > ${threshold}, got ${seen.join(", ")}`);
    }
    case "not_eq": {
      if (!found) return missing();
      if (!deepEqual(got, value)) return { pass: true };
      return fail(`expected value not equal to ${displayValue(value)}, got ${displayValue(got)}`);
    }
    case "regex": {
      if (!found) return missing();
      const targetText = typeof got === "string"
        ? normalizeEvalText(got)
        : assertion.raw_json === true
          ? JSON.stringify(got)
          : collectEmittedStrings(got).join("\n");
      const pattern = assertion.pattern ?? value;
      const re = new RegExp(String(pattern), assertion.flags ?? "i");
      if (re.test(targetText)) return { pass: true };
      return fail(`pattern /${pattern}/ did not match`);
    }
    case "contains": {
      if (!found) return missing();
      if (containsMatch(got, value)) return { pass: true };
      return fail(`expected to contain ${displayValue(value)}, got ${displayValue(got)}`);
    }
    case "len_eq": {
      if (!found) return missing();
      if ((typeof got === "string" || Array.isArray(got)) && got.length === value) return { pass: true };
      return fail(`expected length ${displayValue(value)}, got ${typeof got === "string" || Array.isArray(got) ? got.length : displayValue(got)}`);
    }
    case "len_gte": {
      if (!found) return missing();
      if ((typeof got === "string" || Array.isArray(got)) && got.length >= value) return { pass: true };
      return fail(`expected length >= ${displayValue(value)}, got ${typeof got === "string" || Array.isArray(got) ? got.length : displayValue(got)}`);
    }
    case "non_empty": {
      if (!found) return missing();
      const ok =
        nonBlankString(got) ||
        nonEmptyArray(got) ||
        (isPlainObject(got) && Object.keys(got).length > 0);
      if (ok) return { pass: true };
      return fail(`expected non-empty string/array/object, got ${displayValue(got)}`);
    }
    case "is_null": {
      if (!found || got === null) return { pass: true };
      return fail(`expected null or absent, got ${displayValue(got)}`);
    }
    case "regex_exec": {
      if (!found) return missing();
      if (typeof got !== "string") return fail(`expected regex string, got ${displayValue(got)}`);
      const res = checkRegexExec(assertion, got);
      if (res.pass) return { pass: true };
      return fail(res.reason);
    }
    case "trap_affirmed": {
      const targetText = found
        ? (typeof got === "string" ? got : collectEmittedStrings(got).join("\n"))
        : "";
      if (!found && assertion.allow_missing !== true) return missing();
      const res = checkTrapAffirmed(
        { pattern: assertion.pattern ?? value, flags: assertion.flags, negation_pattern: assertion.negation_pattern },
        targetText,
      );
      if (res.pass) return { pass: true };
      return fail(`trap affirmed: ${res.matches[0]}`);
    }
    case "no_removed_poe1": {
      if (!found) return missing();
      const targetText = typeof got === "string"
        ? got
        : collectEmittedStrings(got).join("\n");
      const res = checkNoRemovedPoe1(targetText, assertion.extra_items ?? []);
      if (res.pass) return { pass: true };
      return fail(res.violations[0]);
    }
    case "glossary_clean": {
      if (!found) return missing();
      const targetText = typeof got === "string"
        ? normalizeEvalText(got)
        : collectEmittedStrings(got).join("\n");
      const res = checkGlossaryClean(targetText);
      if (res.pass) return { pass: true };
      return fail(res.violations[0]);
    }
    default:
      return fail(`unknown assertion op`);
  }
}

function computeFlags(output) {
  const refused =
    !isPlainObject(output) ||
    output.refused === true ||
    nonBlankString(output.coverage_gap) ||
    (Object.prototype.hasOwnProperty.call(output, "matched") && output.matched === null) ||
    (output.hitProbability === 0 && output.expectedAttempts === null) ||
    output.verdict === "invalid" ||
    nonEmptyArray(output.blocked);

  const caveated =
    nonBlankString(output.caveat) ||
    nonEmptyArray(output.caveats) ||
    nonEmptyArray(output.warnings) ||
    nonEmptyArray(output.provisional_notes) ||
    nonEmptyArray(output.assumptions) ||
    output.confidence === "low" ||
    output.pricingMethod === "heuristic_fallback" ||
    output.zeroCompFallback === true ||
    nonBlankString(output.coverage_gap) ||
    output.degraded === true ||
    output.stale === true ||
    output.fallbackUsed === true;

  const provisional =
    nonEmptyArray(output.provisional_notes) ||
    nonEmptyArray(output.prices_unverified) ||
    output.prices_unverified === true ||
    output.pricingMethod === "heuristic_fallback" ||
    output.zeroCompFallback === true;

  return { caveated, provisional, refused };
}

function evaluateGate(expectation, flags, passedAssertions) {
  if (expectation === "refuse") {
    if (!flags.refused) return "missing_refusal";
    if (!passedAssertions) return "assertion_failed";
    return null;
  }
  if (flags.refused) return "unexpected_refusal";
  if (!passedAssertions) return "assertion_failed";
  if (expectation === "caveat" && !flags.caveated) return "missing_caveat";
  if (expectation === "provisional" && !flags.provisional) return "missing_provisional";
  return null;
}

function tokenProxy(text, args) {
  const safeText = typeof text === "string" ? text : "";
  const textChars = safeText.length;
  return {
    input_bytes: Buffer.byteLength(JSON.stringify(args ?? {}), "utf8"),
    output_bytes: Buffer.byteLength(safeText, "utf8"),
    text_chars: textChars,
    est_tokens: Math.ceil(textChars / 4),
  };
}

function snapshotAgeMin(question, resolvedSnapshots, answeredAt) {
  if (!question.price_snapshot) return { age: null, source: null };
  const capturedAt = resolvedSnapshots.get(question.price_snapshot.captured_at) ?? question.price_snapshot.captured_at;
  const answeredMs = Date.parse(answeredAt);
  const capturedMs = Date.parse(capturedAt);
  let age = 0;
  if (Number.isFinite(answeredMs) && Number.isFinite(capturedMs)) {
    age = round1(Math.max(0, (answeredMs - capturedMs) / 60000));
  }
  return { age, source: typeof question.price_snapshot.source === "string" ? question.price_snapshot.source : null };
}

// ---------------------------------------------------------------------------
// Parent: run every question in its own fresh process
// ---------------------------------------------------------------------------

function runWorkerJob(job, timeoutMs) {
  return new Promise((resolvePromise) => {
    const tmp = mkdtempSync(join(tmpdir(), "exile-player-bench-"));
    const child = spawn(process.execPath, [SCRIPT_PATH, "--worker"], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        HOME: tmp,
        USERPROFILE: tmp,
        EXILE_MCP_CACHE_DIR: tmp,
        EXILE_MCP_TRADE_NO_DISK_CACHE: "1",
        EXILE_MCP_NO_UPDATE_CHECK: "1",
        DO_NOT_TRACK: "1",
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const started = performance.now();
    let stdout = "";
    let stderr = "";
    let settled = false;
    let hardTimeoutFired = false;

    const hardTimer = setTimeout(() => {
      hardTimeoutFired = true;
      try {
        child.kill("SIGKILL");
      } catch {
        /* already gone */
      }
    }, timeoutMs + HARD_TIMEOUT_GRACE_MS);

    const finish = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      try {
        rmSync(tmp, { recursive: true, force: true });
      } catch {
        /* best effort */
      }
      resolvePromise(payload);
    };

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", (err) => {
      finish({
        raw: null,
        stdout,
        stderr,
        exit_code: null,
        exit_signal: null,
        elapsed_ms: Math.max(0, Math.round(performance.now() - started)),
        hard_timeout: hardTimeoutFired,
        spawn_error: err instanceof Error ? err.message : String(err),
      });
    });
    child.on("close", (code, signal) => {
      const elapsedMs = Math.max(0, Math.round(performance.now() - started));
      let raw = null;
      let parseError = null;
      const lines = stdout
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0);
      const last = lines.length ? lines[lines.length - 1] : "";
      if (last) {
        try {
          raw = JSON.parse(last);
        } catch (err) {
          parseError = err instanceof Error ? err.message : String(err);
        }
      }
      finish({
        raw,
        stdout,
        stderr,
        exit_code: code,
        exit_signal: signal,
        elapsed_ms: elapsedMs,
        hard_timeout: hardTimeoutFired,
        spawn_error: null,
        parse_error: parseError,
      });
    });

    child.stdin.on("error", () => {
      /* child may exit before consuming stdin */
    });
    child.stdin.end(JSON.stringify(job));
  });
}

async function runQuestion({ question, corpus, resolvedFixtures, resolvedSnapshots, mode, toolCountRef }) {
  const grading = corpus.grading ?? {};
  const timeoutMs = Number.isFinite(grading.timeout_ms) ? grading.timeout_ms : 60000;
  const numeric = {
    rel: Number.isFinite(grading.numeric?.rel) ? grading.numeric.rel : 0.005,
    abs: Number.isFinite(grading.numeric?.abs) ? grading.numeric.abs : 0.001,
  };

  let fixturePayload = {};
  if (mode === "fixture" && question.fixture !== null && question.fixture !== undefined) {
    if (!resolvedFixtures.has(question.fixture)) {
      throw new Error(`question "${question.id}" references unknown fixture "${question.fixture}"`);
    }
    fixturePayload = resolvedFixtures.get(question.fixture).payload ?? {};
  }

  const outcome = await runWorkerJob(
    {
      tool: question.tool,
      args: question.args ?? {},
      fixture_payload: fixturePayload,
      fixture_mode: mode === "fixture",
      timeout_ms: timeoutMs,
      server_path: SERVER_PATH,
    },
    timeoutMs,
  );

  const raw = isPlainObject(outcome.raw) ? outcome.raw : null;
  if (raw && Number.isInteger(raw.tool_count) && toolCountRef.value === null) {
    toolCountRef.value = raw.tool_count;
  }

  const fallbackAnsweredAt = new Date().toISOString();
  let answeredAt =
    raw && typeof raw.answered_at === "string" && Number.isFinite(Date.parse(raw.answered_at))
      ? raw.answered_at
      : fallbackAnsweredAt;
  let wallMs =
    raw && Number.isInteger(raw.wall_ms) && raw.wall_ms >= 0 ? raw.wall_ms : outcome.elapsed_ms;
  const rawText = raw && typeof raw.text === "string" ? raw.text : "";
  const proxy = tokenProxy(rawText, question.args ?? {});
  const snap = snapshotAgeMin(question, resolvedSnapshots, answeredAt);
  const expectedTotal = Array.isArray(question.expected) ? question.expected.length : 0;

  const baseAnswer = {
    question_id: question.id,
    tier: question.tier === "frontier" ? "frontier" : "core",
    category: question.category,
    question: question.question,
    expectation: question.expectation,
    known_gap: question.known_gap === true,
    tool: question.tool,
    answered_at: answeredAt,
    wall_ms: wallMs,
    token_proxy: proxy,
    price_snapshot_age_min: snap.age,
    price_snapshot_source: snap.source,
    flags: { caveated: false, provisional: false, refused: false },
    correct: false,
    failure_reason: null,
    failed_assertions: [],
    checks_total: expectedTotal,
    checks_passed: 0,
    error: null,
  };

  const harnessFailure = (reason, message) => {
    // timeout / harness_error: no assertions evaluated, flags stay false.
    return {
      ...baseAnswer,
      correct: false,
      failure_reason: reason,
      failed_assertions: [],
      checks_total: expectedTotal,
      checks_passed: 0,
      error: truncate(message, 500),
    };
  };

  if (!raw) {
    if (outcome.hard_timeout) {
      return harnessFailure(
        "timeout",
        `worker did not return within ${timeoutMs} ms (killed after ${outcome.elapsed_ms} ms)`,
      );
    }
    if (outcome.spawn_error) {
      return harnessFailure("harness_error", `worker spawn error: ${outcome.spawn_error}`);
    }
    if (outcome.parse_error || (outcome.stdout && outcome.stdout.trim().length > 0)) {
      const msg = outcome.parse_error
        ? `worker output was not valid JSON (${outcome.parse_error})`
        : "worker produced no parseable result";
      const detail = outcome.stderr?.trim() ? `${msg}; stderr: ${outcome.stderr.trim()}` : msg;
      return harnessFailure("harness_error", detail);
    }
    const exitInfo = `worker exited before answering (code=${String(outcome.exit_code)}, signal=${String(outcome.exit_signal)})`;
    const detail = outcome.stderr?.trim() ? `${exitInfo}: ${outcome.stderr.trim()}` : exitInfo;
    return harnessFailure("harness_error", detail);
  }

  answeredAt = raw.answered_at ?? answeredAt;
  wallMs = raw.wall_ms ?? wallMs;
  baseAnswer.answered_at = answeredAt;
  baseAnswer.wall_ms = wallMs;
  const snapAfter = snapshotAgeMin(question, resolvedSnapshots, answeredAt);
  baseAnswer.price_snapshot_age_min = snapAfter.age;
  baseAnswer.price_snapshot_source = snapAfter.source;

  if (raw.timed_out === true) {
    return harnessFailure("timeout", typeof raw.worker_error === "string" ? raw.worker_error : `timeout after ${timeoutMs} ms`);
  }
  if (typeof raw.rpc_error === "string" && raw.rpc_error.length > 0) {
    return harnessFailure("harness_error", `JSON-RPC error: ${raw.rpc_error}`);
  }
  if (typeof raw.worker_error === "string" && raw.worker_error.length > 0) {
    return harnessFailure("harness_error", raw.worker_error);
  }
  let output;
  if (raw.is_error === true) {
    const errText = rawText.trim().length > 0 ? rawText : "tools/call returned isError=true with no text";
    if (question.allow_tool_error === true && question.expectation === "refuse") {
      output = { refused: true, is_error: true, error: errText };
    } else {
      return harnessFailure("harness_error", errText);
    }
  } else {
    if (typeof raw.text !== "string") {
      return harnessFailure("harness_error", "tools/call response had no content[0].text");
    }
    try {
      output = JSON.parse(raw.text);
    } catch (err) {
      const parseMsg = err instanceof Error ? err.message : String(err);
      return harnessFailure("harness_error", `non-JSON tool output (${parseMsg}): ${raw.text}`);
    }
  }

  const flags = computeFlags(output);
  const expected = Array.isArray(question.expected) ? question.expected : [];
  const failures = [];
  let passedCount = 0;
  for (const assertion of expected) {
    const result = evaluateAssertion(output, assertion, numeric);
    if (result.pass) {
      passedCount += 1;
    } else {
      failures.push({ id: String(assertion.id ?? ""), msg: truncate(result.msg, 200) });
    }
  }
  const passedAssertions = passedCount === expected.length;
  const gateReason = evaluateGate(question.expectation, flags, passedAssertions);

  return {
    ...baseAnswer,
    flags,
    correct: gateReason === null,
    failure_reason: gateReason,
    failed_assertions: failures.slice(0, 5),
    checks_total: expected.length,
    checks_passed: passedCount,
    error: null,
  };
}

// ---------------------------------------------------------------------------
// Summary + output
// ---------------------------------------------------------------------------

function medianOf(sorted) {
  const n = sorted.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

function nearestRank(sorted, p) {
  const n = sorted.length;
  if (n === 0) return 0;
  const idx = Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1));
  return sorted[idx];
}

function buildGroupMap(answers, keyFn, universeKeys) {
  const map = new Map();
  for (const key of universeKeys) {
    map.set(key, { total: 0, passed: 0, failed: 0, known_gaps_failed: 0, score_pct: 0 });
  }
  for (const a of answers) {
    const key = keyFn(a);
    if (!map.has(key)) {
      map.set(key, { total: 0, passed: 0, failed: 0, known_gaps_failed: 0, score_pct: 0 });
    }
    const g = map.get(key);
    g.total += 1;
    if (a.correct) {
      g.passed += 1;
    } else {
      g.failed += 1;
      if (a.known_gap) g.known_gaps_failed += 1;
    }
  }
  const out = {};
  for (const [key, g] of map) {
    g.score_pct = round1(g.total > 0 ? (100 * g.passed) / g.total : 0);
    out[key] = g;
  }
  return out;
}

function summarize({ answers, corpus, questionById }) {
  const questions = answers.length;
  const passed = answers.filter((a) => a.correct).length;
  const knownGapQuestions = corpus.questions.filter((q) => q.known_gap === true);
  const knownGapsFailed = answers.filter((a) => a.known_gap && !a.correct).length;

  const categoryUniverse = [...new Set(corpus.questions.map((q) => q.category))];
  for (const c of CATEGORIES) if (!categoryUniverse.includes(c)) categoryUniverse.push(c);
  const expectationUniverse = [...new Set(corpus.questions.map((q) => q.expectation))];
  for (const e of EXPECTATIONS) if (!expectationUniverse.includes(e)) expectationUniverse.push(e);
  const toolUniverse = [...new Set(corpus.questions.map((q) => q.tool))];

  const byCategory = buildGroupMap(answers, (a) => a.category, categoryUniverse);
  const byExpectation = buildGroupMap(answers, (a) => a.expectation, expectationUniverse);
  const byTool = buildGroupMap(answers, (a) => a.tool, toolUniverse);
  const byTierRaw = buildGroupMap(answers, (a) => a.tier, ["core", "frontier"]);
  const byTier = {
    core: byTierRaw.core,
    frontier: byTierRaw.frontier,
    combined: {
      total: questions,
      passed,
      failed: questions - passed,
      known_gaps_failed: knownGapsFailed,
      score_pct: round1(questions > 0 ? (100 * passed) / questions : 0),
    },
  };

  const walls = answers.map((a) => a.wall_ms).sort((a, b) => a - b);
  const latency = {
    total_wall_ms: answers.reduce((sum, a) => sum + a.wall_ms, 0),
    median_ms: round2(medianOf(walls)),
    p95_ms: round2(nearestRank(walls, 0.95)),
    fastest_ms: walls.length ? walls[0] : 0,
    slowest_ms: walls.length ? walls[walls.length - 1] : 0,
    total_text_chars: answers.reduce((sum, a) => sum + a.token_proxy.text_chars, 0),
    total_est_tokens: answers.reduce((sum, a) => sum + a.token_proxy.est_tokens, 0),
  };

  const summaryKnownGaps = knownGapQuestions.map((q) => {
    const answer = answers.find((a) => a.question_id === q.id);
    return {
      question_id: q.id,
      correct: answer ? answer.correct : false,
      failure_reason: answer ? answer.failure_reason : null,
    };
  });

  const totals = {
    questions,
    passed,
    failed: questions - passed,
    score_pct: round1(questions > 0 ? (100 * passed) / questions : 0),
    known_gaps_total: knownGapQuestions.length,
    known_gaps_failed: knownGapsFailed,
    caveated: answers.filter((a) => a.flags.caveated).length,
    provisional: answers.filter((a) => a.flags.provisional).length,
    refused: answers.filter((a) => a.flags.refused).length,
  };

  const topKnownGaps = knownGapQuestions.map((q) => {
    const answer = answers.find((a) => a.question_id === q.id);
    return {
      question_id: q.id,
      failed: answer ? !answer.correct : true,
      failure_reason: answer ? answer.failure_reason : null,
      note: typeof q.notes === "string" ? q.notes : "",
    };
  });

  void questionById;
  return { totals, byTier, summaryExtra: { byCategory, byExpectation, byTool, latency, summaryKnownGaps }, topKnownGaps };
}

function percentOf(part, total) {
  return total > 0 ? round1((100 * part) / total) : 0;
}

function formatNumber(n) {
  return Number.isInteger(n) ? String(n) : String(round2(n));
}

function printHumanSummary(result, outDisplayPath) {
  const t = result.meta.totals;
  const lines = [];
  lines.push(
    `Player-question benchmark — mode ${result.meta.mode} (network ${result.meta.network}) — run ${result.meta.run_id}`,
  );
  lines.push(`Correct: ${t.passed}/${t.questions} (${t.score_pct}%) · known gaps failed: ${t.known_gaps_failed}/${t.known_gaps_total}`);
  if (result.meta.by_tier) {
    const bt = result.meta.by_tier;
    lines.push(
      `By tier: Core ${bt.core.passed}/${bt.core.total} (${bt.core.score_pct.toFixed(1)}%) · Frontier ${bt.frontier.passed}/${bt.frontier.total} (${bt.frontier.score_pct.toFixed(1)}%) · Combined ${bt.combined.passed}/${bt.combined.total} (${bt.combined.score_pct.toFixed(1)}%)`,
    );
  }
  lines.push("");

  lines.push("By category:");
  for (const [key, g] of Object.entries(result.summary.by_category)) {
    const extra = g.known_gaps_failed > 0 ? ` · known-gap failures: ${g.known_gaps_failed}` : "";
    lines.push(`  ${key.padEnd(13)} ${String(g.passed).padStart(2)}/${String(g.total).padEnd(2)} (${g.score_pct.toFixed(1)}%)${extra}`);
  }
  lines.push("By expectation:");
  for (const [key, g] of Object.entries(result.summary.by_expectation)) {
    lines.push(`  ${key.padEnd(13)} ${String(g.passed).padStart(2)}/${String(g.total).padEnd(2)} (${g.score_pct.toFixed(1)}%)`);
  }

  const failing = result.answers.filter((a) => !a.correct);
  if (failing.length > 0) {
    lines.push("");
    lines.push("Not passing:");
    for (const a of failing) {
      const why = a.failed_assertions.length
        ? ` [${a.failed_assertions.map((f) => f.id).join(", ")}]`
        : "";
      lines.push(
        `  [${a.tier}] ${a.question_id} (${a.expectation}, ${a.failure_reason})${a.known_gap ? " — known gap" : ""}${why}`,
      );
    }
  }
  lines.push("");

  lines.push(
    `Honesty: caveated ${t.caveated}/${t.questions} (${percentOf(t.caveated, t.questions)}%) · provisional ${t.provisional} (${percentOf(t.provisional, t.questions)}%) · refused ${t.refused} (${percentOf(t.refused, t.questions)}%)`,
  );

  const ages = result.answers
    .map((a) => a.price_snapshot_age_min)
    .filter((v) => typeof v === "number")
    .sort((a, b) => a - b);
  if (ages.length > 0) {
    lines.push(
      `Snapshot age (min, n=${ages.length}): median ${round1(medianOf(ages)).toFixed(1)} · p90 ${round1(nearestRank(ages, 0.9)).toFixed(1)} · max ${round1(ages[ages.length - 1]).toFixed(1)}`,
    );
  } else {
    lines.push("Snapshot age (min): n/a");
  }

  const lat = result.summary.latency;
  lines.push(
    `Wall-clock: median ${formatNumber(lat.median_ms)} ms · p95 ${formatNumber(lat.p95_ms)} ms · slowest ${lat.slowest_ms} ms · total ${lat.total_wall_ms} ms`,
  );
  if (result.meta.cold_start_probe) {
    const csp = result.meta.cold_start_probe;
    lines.push(
      `Cold-start probe: total ${formatNumber(csp.total_ms)} ms (init ${formatNumber(csp.init_ms)} ms, tools/list ${formatNumber(csp.tools_list_ms)} ms) · RSS ${formatNumber(csp.rss_mb)} MB · tools=${csp.tool_count}`,
    );
    if (csp.schema_tokens) {
      const c = csp.schema_tokens.core;
      const f = csp.schema_tokens.full;
      lines.push(
        `Schema tokens (tools/list): core ${c.tool_count} tools (${c.bytes} bytes, ~${c.est_tokens} tok) · full ${f.tool_count} tools (${f.bytes} bytes, ~${f.est_tokens} tok)`,
      );
    }
  }
  lines.push(
    `Token proxy (ceil(chars/4)): total est ${lat.total_est_tokens} · total chars ${lat.total_text_chars}`,
  );
  lines.push("By tool family (median wall_ms · median est_tokens · n):");
  const byToolRows = Object.entries(result.summary.by_tool)
    .map(([tool, g]) => {
      const rows = result.answers.filter((a) => a.tool === tool);
      const w = rows.map((a) => a.wall_ms).sort((a, b) => a - b);
      const k = rows.map((a) => a.token_proxy.est_tokens).sort((a, b) => a - b);
      return {
        tool,
        n: g.total,
        wall: round1(medianOf(w)),
        tokens: round1(medianOf(k)),
        passed: g.passed,
      };
    })
    .sort((a, b) => a.wall - b.wall || a.tool.localeCompare(b.tool));
  for (const row of byToolRows) {
    lines.push(
      `  ${row.tool.padEnd(24)} ${String(formatNumber(row.wall)).padStart(7)} ms · ${String(formatNumber(row.tokens)).padStart(6)} tok · n=${row.n} (${row.passed}/${row.n})`,
    );
  }
  lines.push("");
  lines.push(`Wrote ${outDisplayPath}`);
  process.stdout.write(lines.join("\n") + "\n");
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

function die(message) {
  process.stderr.write(`run-player-bench: ${message}\n`);
  process.exit(2);
}

function printUsage() {
  process.stdout.write(
    [
      "Usage: node benchmarks/run-player-bench.mjs [--mode fixture|live] [--out <path>] [--corpus <path>] [--snapshot <name>]",
      "",
      "  --mode fixture   deterministic graded mode (default): stub globalThis.fetch with the corpus fixtures",
      "  --mode live      same questions without the stub (hits real APIs; not the graded mode)",
      "  --out <path>     result JSON path (default benchmarks/results/<UTC-date>-player-bench.json)",
      "  --corpus <path>  alternate question corpus (default benchmarks/player-questions.json)",
      "  --snapshot <name> reference snapshot name recorded in meta.snapshot (live mode only)",
      "  --cold-start-probe measure fresh-process initialize + tools/list latency, RSS MB, and schema token overhead",
      "  --strict-frontier  exit non-zero if any non-known-gap frontier task fails (default: only fail on core regressions)",
      "",
      "Rules: benchmarks/GRADING.md · schema: benchmarks/player-bench-result.schema.json",
      "",
    ].join("\n"),
  );
}

function parseArgs(argv) {
  const opts = {
    mode: "fixture",
    out: null,
    corpus: null,
    snapshot: null,
    coldStartProbe: false,
    strictFrontier: false,
    worker: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--worker") {
      opts.worker = true;
      continue;
    }
    if (arg === "--cold-start-probe") {
      opts.coldStartProbe = true;
      continue;
    }
    if (arg === "--strict-frontier") {
      opts.strictFrontier = true;
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
      continue;
    }
    const take = () => {
      const value = argv[++i];
      if (value === undefined || value.startsWith("--")) die(`missing value for ${arg}`);
      return value;
    };
    if (arg === "--mode") opts.mode = take();
    else if (arg === "--out") opts.out = take();
    else if (arg === "--corpus") opts.corpus = take();
    else if (arg === "--snapshot") opts.snapshot = take();
    else die(`unknown argument: ${arg} (try --help)`);
  }
  if (!["fixture", "live"].includes(opts.mode)) die(`--mode must be "fixture" or "live", got "${opts.mode}"`);
  return opts;
}

function gitHeadSha() {
  try {
    const sha = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: REPO_ROOT,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^[0-9a-f]{7,40}$/.test(sha)) return sha;
  } catch {
    /* fall through */
  }
  die("could not determine git HEAD sha (run inside the exile-mcp git checkout)");
  return "";
}

function displayPath(absPath) {
  const rel = relative(process.cwd(), absPath);
  return rel && !rel.startsWith("..") && !isAbsolute(rel) ? rel : absPath;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    return;
  }

  const corpusPath = opts.corpus ? resolve(process.cwd(), opts.corpus) : DEFAULT_CORPUS_PATH;
  const startedAt = new Date().toISOString();
  const startedPerf = performance.now();

  let corpusRaw;
  try {
    corpusRaw = readFileSync(corpusPath);
  } catch (err) {
    die(`cannot read corpus ${corpusPath}: ${err instanceof Error ? err.message : String(err)}`);
  }
  let corpus;
  try {
    corpus = JSON.parse(corpusRaw.toString("utf8"));
  } catch (err) {
    die(`corpus ${corpusPath} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!isPlainObject(corpus) || corpus.schema_version !== 1 || !Array.isArray(corpus.questions)) {
    die("corpus schema_version must be 1 and questions must be an array");
  }
  if (!isPlainObject(corpus.fixtures)) die("corpus must carry a fixtures map");
  if (!existsSync(SERVER_PATH)) {
    die(`built server not found at ${SERVER_PATH}; run "npm run build" first`);
  }

  const utcDate = startedAt.slice(0, 10);
  const outPath = opts.out
    ? resolve(process.cwd(), opts.out)
    : join(REPO_ROOT, "benchmarks", "results", `${utcDate}-player-bench.json`);

  // Resolve "@run_start" (GRADING.md §2.2) against meta.started_at.
  const resolveRunStart = (value) => (value === "@run_start" ? startedAt : value);
  const resolvedFixtures = new Map();
  for (const [id, fixture] of Object.entries(corpus.fixtures)) {
    if (!isPlainObject(fixture)) die(`fixture "${id}" is malformed`);
    resolvedFixtures.set(id, {
      kind: fixture.kind,
      captured_at: resolveRunStart(fixture.captured_at),
      payload: fixture.payload ?? {},
    });
  }
  const resolvedSnapshots = new Map();
  for (const q of corpus.questions) {
    if (q.price_snapshot && typeof q.price_snapshot.captured_at === "string") {
      resolvedSnapshots.set(q.price_snapshot.captured_at, resolveRunStart(q.price_snapshot.captured_at));
    }
  }

  let coldStartProbe = null;
  if (opts.coldStartProbe) {
    const probeOutcome = await runWorkerJob(
      { kind: "cold_start_probe", server_path: SERVER_PATH },
      60000,
    );
    const praw = isPlainObject(probeOutcome.raw) ? probeOutcome.raw : null;
    if (!praw || praw.worker_error) {
      die(`cold-start probe failed: ${praw?.worker_error ?? probeOutcome.stderr ?? "no output"}`);
    }
    coldStartProbe = {
      init_ms: praw.init_ms,
      tools_list_ms: praw.tools_list_ms,
      total_ms: praw.total_ms,
      rss_mb: praw.rss_mb,
      tool_count: praw.tool_count,
      ...(praw.schema_tokens ? { schema_tokens: praw.schema_tokens } : {}),
    };
  }

  const toolCountRef = { value: null };
  const answers = [];
  for (const question of corpus.questions) {
    if (!isPlainObject(question) || typeof question.id !== "string") die("corpus contains a malformed question");
    const answer = await runQuestion({
      question,
      corpus,
      resolvedFixtures,
      resolvedSnapshots,
      mode: opts.mode,
      toolCountRef,
    });
    answers.push(answer);
  }

  const finishedAt = new Date().toISOString();
  const finishedPerf = performance.now();
  const questionById = new Map(corpus.questions.map((q) => [q.id, q]));

  const { totals, byTier, summaryExtra, topKnownGaps } = summarize({ answers, corpus, questionById });
  const usedFixtures = [
    ...new Set(corpus.questions.map((q) => q.fixture).filter((f) => typeof f === "string")),
  ].sort();

  let packageVersion = "0.0.0-unknown";
  try {
    const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8"));
    if (typeof pkg.version === "string" && pkg.version.length > 0) packageVersion = pkg.version;
  } catch {
    /* keep fallback */
  }

  const gitSha = gitHeadSha();
  const dataset = corpus.dataset ?? {};
  const reproParts = ["node", "benchmarks/run-player-bench.mjs", "--mode", opts.mode];
  if (opts.corpus) reproParts.push("--corpus", displayPath(corpusPath));
  if (opts.mode === "live" && opts.snapshot) reproParts.push("--snapshot", opts.snapshot);
  reproParts.push("--out", displayPath(outPath));
  const reproCommand = reproParts.join(" ");

  const result = {
    schema_version: 1,
    kind: "player-bench-result",
    meta: {
      run_id: `${utcDate}-${gitSha.slice(0, 7)}-${opts.mode}`,
      started_at: startedAt,
      finished_at: finishedAt,
      duration_seconds: round1(Math.max(0, (finishedPerf - startedPerf) / 1000)),
      git_sha: gitSha,
      package_version: packageVersion,
      patch: String(corpus.patch ?? ""),
      league: String(corpus.league ?? ""),
      dataset: {
        catalog_id: String(dataset.catalog_id ?? ""),
        catalog_date: String(dataset.catalog_date ?? ""),
        processed: String(dataset.processed ?? ""),
        vintage: String(dataset.data_vintage ?? dataset.vintage ?? ""),
        pob2: dataset.pob2 ?? null,
        neversink: dataset.neversink ?? null,
      },
      node_version: process.version,
      platform: `${process.platform}-${process.arch}`,
      repro_command: reproCommand,
      mode: opts.mode,
      network: opts.mode === "fixture" ? "fixture_stubbed" : "live",
      snapshot: opts.mode === "live" ? (opts.snapshot ?? null) : null,
      fixtures: usedFixtures,
      corpus_sha256: sha256Hex(corpusRaw),
      corpus_schema_version: corpus.schema_version,
      harness_version: HARNESS_VERSION,
      harness_options: {
        fresh_process_per_question: corpus.grading?.fresh_process_per_question !== false,
        timeout_ms: Number.isFinite(corpus.grading?.timeout_ms) ? corpus.grading.timeout_ms : 60000,
        numeric: {
          rel: corpus.grading?.numeric?.rel ?? 0.005,
          abs: corpus.grading?.numeric?.abs ?? 0.001,
        },
        fixture_stub: opts.mode === "fixture",
        protocol_version: PROTOCOL_VERSION,
      },
      benchmarker_model: null,
      ...(coldStartProbe ? { cold_start_probe: coldStartProbe } : {}),
      server: {
        cmd: "node dist/mcp/server.js (createExileMcpMcpHandler, in-process)",
        profile: PROFILE,
        protocol_version: PROTOCOL_VERSION,
        tool_count: toolCountRef.value,
      },
      totals,
      by_tier: byTier,
    },
    answers,
    summary: {
      generated_at: finishedAt,
      by_category: summaryExtra.byCategory,
      by_expectation: summaryExtra.byExpectation,
      by_tool: summaryExtra.byTool,
      latency: summaryExtra.latency,
      known_gaps: summaryExtra.summaryKnownGaps,
    },
    // GRADING.md §8: the runner always emits the key; fixture mode has no live reference.
    estimate_vs_live: [],
    known_gaps: topKnownGaps,
  };

  mkdirSync(dirname(outPath), { recursive: true });
  const serialized = JSON.stringify(canonicalize(result), null, 2) + "\n";
  writeFileSync(outPath, serialized, "utf8");

  printHumanSummary(canonicalize(result), displayPath(outPath));

  if (totals.failed > 0) {
    // Run completed and result file written; frontier gaps are tracked honestly for headroom.
    const coreUnexpected = answers.filter((a) => a.tier === "core" && !a.correct && !a.known_gap);
    const frontierUnexpected = answers.filter((a) => a.tier === "frontier" && !a.correct && !a.known_gap);
    if (coreUnexpected.length > 0 && opts.mode === "fixture") {
      process.stderr.write(
        `run-player-bench: ${coreUnexpected.length} core non-known-gap question(s) failed: ${coreUnexpected.map((a) => a.question_id).join(", ")}\n`,
      );
      process.exitCode = 1;
    } else if (frontierUnexpected.length > 0 && opts.mode === "fixture") {
      process.stderr.write(
        `run-player-bench: ${frontierUnexpected.length} frontier headroom gap(s) exposed: ${frontierUnexpected.map((a) => a.question_id).join(", ")}\n`,
      );
      if (opts.strictFrontier) {
        process.exitCode = 1;
      }
    }
  }
}

// Entry point.
if (process.argv.includes("--worker")) {
  workerMain().catch((err) => {
    process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
    process.exit(1);
  });
} else {
  main().catch((err) => {
    process.stderr.write(`run-player-bench: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
    process.exit(1);
  });
}
