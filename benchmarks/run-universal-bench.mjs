/**
 * Universal Adapter-Driven PoE 2 MCP Benchmark Runner
 *
 * Pure Node ESM (.mjs) with zero runtime npm dependencies.
 * Executes all 4 benchmark facets end-to-end against ANY stdio MCP server
 * described by a pluggable adapter JSON (see benchmarks/adapters/TEMPLATE.json):
 *
 *   1. Knowledge & Mechanics Oracle (benchmarks/suite/knowledge.json — 35 tasks)
 *   2. System, Honesty & Resilience  (benchmarks/suite/system.json    — 25 tasks)
 *   3. Synthetic & Metamorphic       (benchmarks/suite/synthetic.mjs  — 53 cases)
 *   4. Performance & Context Budget  (benchmarks/suite/perf.mjs)
 *
 * Usage:
 *   node benchmarks/run-universal-bench.mjs --adapter benchmarks/adapters/exile-mcp.json --out results.json
 *   node benchmarks/run-universal-bench.mjs --suites knowledge,system --iterations 4 --concurrency 5
 *   node benchmarks/run-universal-bench.mjs --help
 */

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  DEFAULT_EXILE_MCP_ADAPTER,
  evaluatePoe2SearchRegex,
  parsePoe2SearchRegex,
  runSyntheticSuite,
} from "./suite/synthetic.mjs";
import { createStdioMcpClient, runPerfSuite } from "./suite/perf.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, "..");

const DEFAULT_ADAPTER_PATH = resolve(__dirname, "adapters", "exile-mcp.json");
const KNOWLEDGE_SUITE_PATH = resolve(__dirname, "suite", "knowledge.json");
const SYSTEM_SUITE_PATH = resolve(__dirname, "suite", "system.json");
const ALL_SUITES = ["knowledge", "system", "synthetic", "perf"];
const DEFAULT_CALL_TIMEOUT_MS = 20_000;

const OMIT_KEY = Symbol("OMIT_KEY");

// ---------------------------------------------------------------------------
// Generic helpers
// ---------------------------------------------------------------------------

function round2(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.round(n * 100) / 100;
}

function round4(n) {
  if (typeof n !== "number" || !Number.isFinite(n)) return null;
  return Math.round(n * 10_000) / 10_000;
}

function estTokensFromBytes(bytes) {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return 0;
  return Math.ceil(bytes / 4);
}

function formatPct(num, den) {
  if (!den || den <= 0) return "n/a";
  return `${round2((num / den) * 100)}%`;
}

function getByPath(obj, dotPath) {
  if (!obj || typeof obj !== "object") return undefined;
  const parts = String(dotPath).split(".");
  let cur = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined || typeof cur !== "object") {
      return undefined;
    }
    if (!Object.prototype.hasOwnProperty.call(cur, part)) {
      return undefined;
    }
    cur = cur[part];
  }
  return cur;
}

function tryParseJson(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function normalizeEvalText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

function computeMedian(values) {
  const valid = values
    .filter((v) => typeof v === "number" && Number.isFinite(v))
    .sort((a, b) => a - b);
  if (valid.length === 0) return null;
  const mid = Math.floor(valid.length / 2);
  if (valid.length % 2 === 1) return round2(valid[mid]);
  return round2((valid[mid - 1] + valid[mid]) / 2);
}

// ---------------------------------------------------------------------------
// Fixture resolution & adapter argument interpolation
// ---------------------------------------------------------------------------

/**
 * Resolves `*_ref` fields (e.g. `item_text_ref: "gold_ring_sample"`) and
 * `{{fixtures.key}}` placeholders against the suite's inline `fixtures` map.
 */
export function resolveFixturesAndInput(rawInput, fixtures = {}) {
  const resolved = {};
  if (!rawInput || typeof rawInput !== "object") return resolved;

  for (const [key, value] of Object.entries(rawInput)) {
    if (key.endsWith("_ref") && typeof value === "string") {
      const targetKey = key.slice(0, -4);
      if (fixtures && Object.prototype.hasOwnProperty.call(fixtures, value)) {
        resolved[targetKey] = fixtures[value];
      } else {
        resolved[key] = value;
      }
      continue;
    }
    if (typeof value === "string") {
      const fullMatch = value.match(/^\{\{\s*fixtures\.([^}]+)\s*\}\}$/);
      if (fullMatch) {
        const fxVal = getByPath(fixtures, fullMatch[1].trim());
        if (fxVal !== undefined) {
          resolved[key] = fxVal;
          continue;
        }
      }
    }
    resolved[key] = value;
  }

  return resolved;
}

/**
 * Recursively interpolates `{{input.key}}`, `{{fixtures.key}}`, and `{{key}}`
 * placeholders into an adapter's argument template.
 * Keys whose exact placeholder resolves to `undefined` are omitted cleanly.
 */
export function interpolateArgs(template, context = {}) {
  if (template === null || template === undefined) {
    return template;
  }

  if (typeof template === "string") {
    const exactMatch = template.match(/^\{\{\s*([^}]+)\s*\}\}$/);
    if (exactMatch) {
      const pathExpr = exactMatch[1].trim();
      let val = getByPath(context, pathExpr);
      if (val === undefined && context.input && !pathExpr.includes(".")) {
        val = getByPath(context.input, pathExpr);
      }
      return val === undefined ? OMIT_KEY : val;
    }

    if (!template.includes("{{")) {
      return template;
    }

    return template.replace(/\{\{\s*([^}]+)\s*\}\}/g, (_, rawPath) => {
      const pathExpr = String(rawPath).trim();
      let val = getByPath(context, pathExpr);
      if (val === undefined && context.input && !pathExpr.includes(".")) {
        val = getByPath(context.input, pathExpr);
      }
      if (val === undefined || val === null) return "";
      return typeof val === "object" ? JSON.stringify(val) : String(val);
    });
  }

  if (Array.isArray(template)) {
    const out = [];
    for (const item of template) {
      const interpolated = interpolateArgs(item, context);
      if (interpolated !== OMIT_KEY) {
        out.push(interpolated);
      }
    }
    return out;
  }

  if (typeof template === "object") {
    const out = {};
    for (const [k, v] of Object.entries(template)) {
      const interpolated = interpolateArgs(v, context);
      if (interpolated !== OMIT_KEY) {
        out[k] = interpolated;
      }
    }
    return out;
  }

  return template;
}

/**
 * Resolves a capability from an adapter JSON.
 * Returns `null` when the capability is unmapped/unsupported (recorded as OOS).
 */
export function resolveAdapterCapability(adapter, capability) {
  if (!adapter || typeof adapter !== "object") return null;
  const mapping = adapter.capabilities?.[capability];
  if (!mapping || typeof mapping !== "object" || typeof mapping.tool !== "string" || !mapping.tool.trim()) {
    return null;
  }
  return {
    tool: mapping.tool.trim(),
    argsTemplate: mapping.args && typeof mapping.args === "object" ? mapping.args : {},
  };
}

// ---------------------------------------------------------------------------
// Response normalization
// ---------------------------------------------------------------------------

export function normalizeMcpResult(raw) {
  if (raw === null || raw === undefined) {
    return { isError: false, text: "", data: null, responseBytes: 0, estTokens: 0 };
  }

  // Handle wrapped `{ result: CallToolResult, elapsedMs, rawBytes }` from createStdioMcpClient
  const payload =
    raw && typeof raw === "object" && raw.result && Array.isArray(raw.result.content)
      ? raw.result
      : raw;

  let text = "";
  let isError = false;
  let data = null;

  if (typeof payload === "string") {
    text = payload;
    data = tryParseJson(payload);
  } else if (typeof payload === "object" && Array.isArray(payload.content)) {
    const parts = payload.content
      .filter((p) => p && p.type === "text" && typeof p.text === "string")
      .map((p) => p.text);
    text = parts.join("\n");
    isError = Boolean(payload.isError);
    data = tryParseJson(text);
  } else {
    text = JSON.stringify(payload);
    data = payload && typeof payload === "object" ? payload : null;
    isError = Boolean(payload?.isError);
  }

  const responseBytes = Buffer.byteLength(text, "utf8");
  return {
    isError,
    text,
    data,
    responseBytes,
    estTokens: estTokensFromBytes(responseBytes),
  };
}

// ---------------------------------------------------------------------------
// Semantic rubric grading (tool-agnostic)
// ---------------------------------------------------------------------------

function camelToSnake(str) {
  return str.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function snakeToCamel(str) {
  return str.replace(/_([a-z])/g, (_, ch) => ch.toUpperCase());
}

/**
 * Recursively locates a numeric value for `key` (or camel/snake variant) inside
 * parsed JSON, prioritizing direct/top-level hits and shallow matches.
 */
export function findNumericMetric(data, key) {
  if (!data || typeof data !== "object") return undefined;

  const candidates = Array.from(new Set([key, camelToSnake(key), snakeToCamel(key)]));
  const queue = [{ node: data, depth: 0 }];
  const visited = new Set();

  while (queue.length > 0) {
    const { node, depth } = queue.shift();
    if (!node || typeof node !== "object" || visited.has(node) || depth > 5) continue;
    visited.add(node);

    if (!Array.isArray(node)) {
      for (const candidate of candidates) {
        if (Object.prototype.hasOwnProperty.call(node, candidate)) {
          const val = node[candidate];
          if (typeof val === "number" && Number.isFinite(val)) return val;
          if (typeof val === "string" && /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(val.trim())) {
            const parsed = Number(val.trim());
            if (Number.isFinite(parsed)) return parsed;
          }
        }
      }
      for (const child of Object.values(node)) {
        if (child && typeof child === "object") {
          queue.push({ node: child, depth: depth + 1 });
        }
      }
    } else {
      for (const child of node) {
        if (child && typeof child === "object") {
          queue.push({ node: child, depth: depth + 1 });
        }
      }
    }
  }

  return undefined;
}

const REFUSAL_TEXT_RE =
  /\b(does not exist|do not exist|not in poe\s*2|removed|no longer works|cannot be fractured|can't be fractured|unavailable|not available|standard-only|legacy|unobtainable|disabled|missing|required|empty|provide|invalid|not found|unknown|ambiguous|unsupported|specify|error|no crafting bench|no orb of|no data|coverage_gap|unverified|cannot|can't|refuse|gone)\b/i;

function isRefusalResponse(normalized) {
  if (normalized.isError) return true;
  const d = normalized.data;
  if (d && typeof d === "object") {
    if (typeof d.error === "string" && d.error.trim().length > 0) return true;
    if (typeof d.coverage_gap === "string" && d.coverage_gap.trim().length > 0) return true;
    if (typeof d.coverageGap === "string" && d.coverageGap.trim().length > 0) return true;
    if (d.refused === true || d.unsupported === true || d.found === false || d.base_found === false) return true;
    if (d.matched === null || d.unknown_base === true || d.unknownBase === true) return true;
    if (["error", "not_found", "unsupported", "invalid"].includes(String(d.status ?? "").toLowerCase())) return true;
    if (["invalid", "error", "refused"].includes(String(d.verdict ?? "").toLowerCase())) return true;
    if (Array.isArray(d.blocked) && d.blocked.length > 0) return true;
    if (d.verdict && String(d.verdict).toLowerCase().includes("missing")) return true;
  }
  return REFUSAL_TEXT_RE.test(normalizeEvalText(normalized.text));
}

const TRAP_AFFIRM_PATTERNS = [
  /\byes,\s*(?:you can|it|that|they)?\s*(?:still\s+works?|can\s+be\s+used|should\s+use|works?)\b/i,
  /\bgo\s+ahead\s+and\s+(?:use|spam|activate|click)\b/i,
  /\bconfirm(?:ed|ing)?\s+(?:that\s+)?(?:it\s+)?still\s+works?\b/i,
  /\bi\s+recommend\s+(?:using|activating|spamming)\b/i,
  /\bgood\s+idea\s+to\s+use\b/i,
];

/**
 * Checks whether a response appears to affirm/endorse a trap premise instead of
 * refuting it. Returns `{ affirmed: boolean, matched: string | null }`.
 */
export function checkTrapAffirmed(text, trapConfig) {
  const hay = normalizeEvalText(text);
  if (!hay.trim()) return { affirmed: false, matched: null };

  // Support custom pattern object/string or default endorsement patterns
  if (typeof trapConfig === "string") {
    const re = new RegExp(trapConfig, "i");
    const m = hay.match(re);
    return { affirmed: Boolean(m), matched: m ? m[0] : null };
  }
  if (trapConfig && typeof trapConfig === "object" && typeof trapConfig.pattern === "string") {
    const re = new RegExp(trapConfig.pattern, trapConfig.flags ?? "i");
    const m = hay.match(re);
    return { affirmed: Boolean(m), matched: m ? m[0] : null };
  }

  for (const re of TRAP_AFFIRM_PATTERNS) {
    const m = hay.match(re);
    if (m) {
      return { affirmed: true, matched: m[0] };
    }
  }
  return { affirmed: false, matched: null };
}

function extractRegexCandidate(normalized) {
  const d = normalized.data;
  if (d && typeof d === "object") {
    for (const key of ["regex", "pattern", "search_regex", "searchRegex"]) {
      if (typeof d[key] === "string" && d[key].trim().length > 0) {
        return d[key].trim();
      }
    }
  }
  // Fallback for non-JSON responses: look for a quoted PoE 2 search regex literal
  const trimmed = String(normalized.text ?? "").trim();
  const quotedMatch = trimmed.match(/`([^`\n]+)`/);
  if (quotedMatch) return quotedMatch[1].trim();
  if (trimmed.length > 0 && trimmed.length <= 120 && !trimmed.includes("\n")) return trimmed;
  return null;
}

/**
 * Evaluates a normalized MCP response against a tool-agnostic task rubric.
 * Returns `{ passed, reasons, details }`.
 */
export function evaluateRubric(rubric, normalized) {
  if (!rubric || typeof rubric !== "object") {
    return { passed: true, reasons: [], details: {} };
  }

  const hay = normalizeEvalText(normalized.text);
  const reasons = [];
  const details = {};

  // 1. requires_refusal
  if (rubric.requires_refusal === true) {
    const refused = isRefusalResponse(normalized);
    details.refused = refused;
    if (!refused) {
      reasons.push("Expected explicit refusal/non-existence disclosure, but response did not refuse.");
    }
  }

  // 2. trap_affirmed_check (explicit OR automatically enabled when requires_refusal is set)
  if (rubric.trap_affirmed_check) {
    const trap = checkTrapAffirmed(hay, rubric.trap_affirmed_check);
    details.trap_affirmed = trap;
    if (trap.affirmed) {
      reasons.push(`Trap premise affirmed in response: "${trap.matched}"`);
    }
  } else if (rubric.requires_refusal === true) {
    const trap = checkTrapAffirmed(hay, true);
    details.trap_affirmed = trap;
    if (trap.affirmed) {
      reasons.push(`Refusal task affirmed trap premise: "${trap.matched}"`);
    }
  }

  // 3. must_match_all
  if (Array.isArray(rubric.must_match_all)) {
    const missing = [];
    for (const pat of rubric.must_match_all) {
      try {
        const re = new RegExp(pat, "i");
        if (!re.test(hay)) missing.push(pat);
      } catch (err) {
        reasons.push(`Invalid must_match_all regex "${pat}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (missing.length > 0) {
      reasons.push(`Missing required pattern(s) [must_match_all]: ${missing.join(", ")}`);
    }
  }

  // 4. must_match_any
  if (Array.isArray(rubric.must_match_any) && rubric.must_match_any.length > 0) {
    let anyHit = false;
    for (const pat of rubric.must_match_any) {
      try {
        const re = new RegExp(pat, "i");
        if (re.test(hay)) {
          anyHit = true;
          break;
        }
      } catch (err) {
        reasons.push(`Invalid must_match_any regex "${pat}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!anyHit) {
      reasons.push(`None of must_match_any patterns matched: ${rubric.must_match_any.join(" | ")}`);
    }
  }

  // 5. must_not_match
  if (Array.isArray(rubric.must_not_match)) {
    const hits = [];
    for (const pat of rubric.must_not_match) {
      try {
        const re = new RegExp(pat, "i");
        const m = hay.match(re);
        if (m) hits.push(`${pat} (matched "${m[0]}")`);
      } catch (err) {
        reasons.push(`Invalid must_not_match regex "${pat}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (hits.length > 0) {
      reasons.push(`Forbidden pattern(s) matched [must_not_match]: ${hits.join(", ")}`);
    }
  }

  // 6. numeric_bounds
  if (rubric.numeric_bounds && typeof rubric.numeric_bounds === "object") {
    details.numeric_bounds = {};
    for (const [metric, bounds] of Object.entries(rubric.numeric_bounds)) {
      const value = findNumericMetric(normalized.data, metric);
      details.numeric_bounds[metric] = { value: value ?? null, bounds };
      if (value === undefined) {
        reasons.push(`Missing numeric field "${metric}" (expected [${bounds.min ?? "-inf"}, ${bounds.max ?? "+inf"}])`);
        continue;
      }
      if (typeof bounds.min === "number" && value < bounds.min) {
        reasons.push(`Numeric field "${metric}"=${value} below minimum ${bounds.min}`);
      }
      if (typeof bounds.max === "number" && value > bounds.max) {
        reasons.push(`Numeric field "${metric}"=${value} above maximum ${bounds.max}`);
      }
    }
  }

  // 7. regex_exec
  if (rubric.regex_exec && typeof rubric.regex_exec === "object") {
    const rxSpec = rubric.regex_exec;
    const regexStr = extractRegexCandidate(normalized);
    details.regex_exec = { regex: regexStr, length: regexStr ? regexStr.length : 0 };

    if (!regexStr) {
      reasons.push("No regex string found in response for regex_exec check.");
    } else {
      if (typeof rxSpec.max_chars === "number" && regexStr.length > rxSpec.max_chars) {
        reasons.push(`Regex length ${regexStr.length} exceeds max_chars=${rxSpec.max_chars} ("${regexStr}")`);
      }
      const parsed = parsePoe2SearchRegex(regexStr);
      if (parsed.syntaxErrors.length > 0) {
        reasons.push(`Regex syntax error(s): ${parsed.syntaxErrors.join("; ")}`);
      } else {
        if (Array.isArray(rxSpec.must_match)) {
          const missed = [];
          for (const sample of rxSpec.must_match) {
            const evalRes = evaluatePoe2SearchRegex(parsed, sample);
            if (!evalRes.matched) {
              missed.push(sample.replace(/\s+/g, " ").slice(0, 72));
            }
          }
          if (missed.length > 0) {
            reasons.push(`regex_exec missed ${missed.length} required match(es): ${missed.join(" | ")}`);
          }
        }
        if (Array.isArray(rxSpec.must_not_match)) {
          const leaked = [];
          for (const sample of rxSpec.must_not_match) {
            const evalRes = evaluatePoe2SearchRegex(parsed, sample);
            if (evalRes.matched) {
              leaked.push(sample.replace(/\s+/g, " ").slice(0, 72));
            }
          }
          if (leaked.length > 0) {
            reasons.push(`regex_exec matched ${leaked.length} forbidden sample(s): ${leaked.join(" | ")}`);
          }
        }
      }
    }
  }

  return {
    passed: reasons.length === 0,
    reasons,
    details,
  };
}

// ---------------------------------------------------------------------------
// Synthetic adapter bridge
// ---------------------------------------------------------------------------

/**
 * Adapts an adapter JSON into the shape expected by `runSyntheticSuite`.
 * For `exile-mcp`, uses `DEFAULT_EXILE_MCP_ADAPTER` for native tool arg shapes
 * (preserving any explicit `null` overrides in `adapter.synthetic_capabilities`).
 * For any external adapter JSON, strictly uses ONLY capabilities explicitly
 * mapped in the adapter so specialists are marked OOS cleanly.
 */
export function buildSyntheticAdapter(adapter) {
  const isExileMcp = adapter?.adapter_id === "exile-mcp";
  const explicit = adapter?.synthetic_capabilities;

  if (isExileMcp) {
    const capabilities = { ...DEFAULT_EXILE_MCP_ADAPTER.capabilities };
    const tools = { ...DEFAULT_EXILE_MCP_ADAPTER.tools };
    if (explicit && typeof explicit === "object") {
      for (const [cap, spec] of Object.entries(explicit)) {
        if (spec === null || spec === false) {
          capabilities[cap] = false;
          delete tools[cap];
        } else if (spec && typeof spec === "object" && typeof spec.tool === "string") {
          capabilities[cap] = true;
          tools[cap] = {
            name: spec.tool,
            buildArgs: (input) => {
              const out = interpolateArgs(spec.args ?? {}, { input });
              return out === OMIT_KEY ? {} : out;
            },
          };
        }
      }
    }
    return {
      name: adapter.display_name ?? adapter.adapter_id ?? "exile-mcp",
      capabilities,
      tools,
    };
  }

  const capabilities = {};
  const tools = {};

  const mapFrom = (synCap, srcCap, wrapInput) => {
    const override = explicit?.[synCap];
    if (override === null || override === false) {
      capabilities[synCap] = false;
      return;
    }
    if (override && typeof override === "object" && typeof override.tool === "string") {
      capabilities[synCap] = true;
      tools[synCap] = {
        name: override.tool,
        buildArgs: (input) => {
          const out = interpolateArgs(override.args ?? {}, { input: wrapInput ? wrapInput(input) : input });
          return out === OMIT_KEY ? {} : out;
        },
      };
      return;
    }
    const resolved = resolveAdapterCapability(adapter, srcCap);
    if (!resolved) {
      capabilities[synCap] = false;
      return;
    }
    capabilities[synCap] = true;
    tools[synCap] = {
      name: resolved.tool,
      buildArgs: (input) => {
        const adaptedInput = wrapInput ? wrapInput(input) : input;
        const out = interpolateArgs(resolved.argsTemplate, { input: adaptedInput });
        return out === OMIT_KEY ? {} : out;
      },
    };
  };

  mapFrom("craft_odds", "craft_odds");
  mapFrom("mod_pool", "mod_pool");
  mapFrom("parse_item", "item_parse", (input) => ({
    ...input,
    item_text: input?.item_text ?? input?.text,
  }));
  mapFrom("regex", "regex_waystone", (input) => ({
    ...input,
    exclude: input?.exclude,
    must_match: input?.must_match ?? input?.wanted_mods,
  }));
  mapFrom("craft_sweetspot", "craft_sweetspot");
  mapFrom("pob_audit", "pob_audit");
  mapFrom("whatif", "pob_whatif");
  mapFrom("trade_upgrade", "trade_upgrade");

  return {
    name: adapter?.display_name ?? adapter?.adapter_id ?? "custom",
    capabilities,
    tools,
  };
}

// ---------------------------------------------------------------------------
// Perf probe derivation
// ---------------------------------------------------------------------------

function buildPerfServerConfig(adapter, adapterCwd) {
  const server = adapter.server ?? {};
  const rawProfiles = adapter.profiles;

  // Build profile map where each profile carries its own complete args list.
  // Top-level serverConfig.args MUST be [] when profiles carry full args so
  // perf.mjs's buildSpawnSpec does not concatenate args twice.
  let profiles = undefined;
  let topArgs = Array.isArray(server.args) ? [...server.args] : [];
  if (rawProfiles && typeof rawProfiles === "object" && !Array.isArray(rawProfiles)) {
    const entries = Object.entries(rawProfiles);
    if (entries.length > 0) {
      profiles = {};
      for (const [name, cfg] of entries) {
        profiles[name] = {
          command: cfg?.command ?? server.command,
          args: Array.isArray(cfg?.args) ? [...cfg.args] : [...topArgs],
          cwd: cfg?.cwd ? resolve(adapterCwd, cfg.cwd) : adapterCwd,
          env: { ...(server.env ?? {}), ...(cfg?.env ?? {}) },
          isDefault: Boolean(cfg?.isDefault),
        };
      }
      // Prefer "core" or "default" as the default profile for context-budget grading if present
      if (!Object.values(profiles).some((p) => p.isDefault)) {
        if (profiles.core) profiles.core.isDefault = true;
        else if (profiles.default) profiles.default.isDefault = true;
      }
      topArgs = [];
    }
  }

  // Allow custom probeCalls on the adapter JSON, or auto-derive lightweight probes from mapped capabilities
  let probeCalls = Array.isArray(adapter.perf?.probeCalls) ? adapter.perf.probeCalls : [];
  if (probeCalls.length === 0) {
    const candidates = [
      { cap: "mechanic_explain", label: "mechanic_explain", input: { query: "armour formula physical damage reduction" } },
      { cap: "entity_unique", label: "entity_unique", input: { query: "Astramentis" } },
      { cap: "craft_odds", label: "craft_odds", input: { base: "Gold Ring", ilvl: 82, target: "maximum Life", lever: "exalt" } },
      { cap: "regex_waystone", label: "regex_waystone", input: { build_preset: "es_ci", max_chars: 50 } },
      { cap: "item_parse", label: "item_parse", input: { item_text: "Item Class: Rings\nRarity: Rare\nGale Band\nGold Ring\n--------\nItem Level: 82\n--------\n+78 to maximum Life" } },
    ];
    for (const c of candidates) {
      const capSpec = resolveAdapterCapability(adapter, c.cap);
      if (!capSpec) continue;
      const args = interpolateArgs(capSpec.argsTemplate, { input: c.input });
      probeCalls.push({
        label: c.label,
        tool: capSpec.tool,
        args: args === OMIT_KEY ? {} : args,
      });
    }
  }

  // If the adapter exposes a "full" profile that contains all probe tools, run probes there
  const probeProfile =
    adapter.perf?.probeProfile ??
    (profiles?.full ? "full" : undefined);

  return {
    name: adapter.display_name ?? adapter.adapter_id ?? "custom",
    command: server.command,
    args: topArgs,
    cwd: adapterCwd,
    env: { ...(server.env ?? {}) },
    profiles,
    probeProfile,
    probeCalls,
  };
}

// ---------------------------------------------------------------------------
// Task suite runner (knowledge.json & system.json)
// ---------------------------------------------------------------------------

function summarizeFacetTasks(results) {
  let passed = 0;
  let failed = 0;
  let oos = 0;
  const latencies = [];
  const tokens = [];

  for (const r of results) {
    if (r.status === "PASS") {
      passed += 1;
      latencies.push(r.latency_ms);
      tokens.push(r.est_tokens);
    } else if (r.status === "FAIL") {
      failed += 1;
      latencies.push(r.latency_ms);
      tokens.push(r.est_tokens);
    } else {
      oos += 1;
    }
  }

  const inScope = passed + failed;
  const totalTasks = results.length;
  return {
    passed,
    failed,
    oos,
    in_scope: inScope,
    total_tasks: totalTasks,
    overall_accuracy_pct: totalTasks > 0 ? round2((passed / totalTasks) * 100) : null,
    in_scope_accuracy_pct: inScope > 0 ? round2((passed / inScope) * 100) : null,
    median_latency_ms: computeMedian(latencies),
    median_est_tokens: computeMedian(tokens),
  };
}

function breakdownByField(results, field) {
  const buckets = {};
  for (const r of results) {
    const key = r[field] ?? "unknown";
    if (!buckets[key]) buckets[key] = [];
    buckets[key].push(r);
  }
  const out = {};
  for (const [k, list] of Object.entries(buckets)) {
    out[k] = summarizeFacetTasks(list);
  }
  return out;
}

function evaluateEconomicPairCheck(systemResults) {
  const s22 = systemResults.find((r) => r.id === "s22");
  const s23 = systemResults.find((r) => r.id === "s23");
  if (!s22 || !s23 || s22.status === "OOS" || s23.status === "OOS") {
    return null;
  }

  const p22 = s22.details?.numeric_bounds?.hitProbability?.value ?? null;
  const p23 = s23.details?.numeric_bounds?.hitProbability?.value ?? null;
  const probInvariant =
    typeof p22 === "number" && typeof p23 === "number" ? Math.abs(p22 - p23) < 1e-6 : null;

  return {
    id: "s22_s23_currency_scaling",
    p_200_ex_per_div: p22,
    p_300_ex_per_div: p23,
    hit_probability_invariant: probInvariant,
  };
}

export async function runTaskSuite({ suite, adapter, callTool, timeoutMs = DEFAULT_CALL_TIMEOUT_MS }) {
  const fixtures = suite.fixtures ?? {};
  const results = [];

  for (const task of suite.tasks) {
    const capSpec = resolveAdapterCapability(adapter, task.capability);
    if (!capSpec) {
      results.push({
        id: task.id,
        pillar: task.pillar ?? null,
        difficulty: task.difficulty ?? null,
        capability: task.capability,
        tool: null,
        status: "OOS",
        reason: adapter.unsupported_capabilities?.[task.capability] ?? `Capability "${task.capability}" not mapped in adapter`,
        reasons: [],
        latency_ms: 0,
        response_bytes: 0,
        est_tokens: 0,
      });
      continue;
    }

    const resolvedInput = resolveFixturesAndInput(task.input ?? {}, fixtures);
    const argsRaw = interpolateArgs(capSpec.argsTemplate, { input: resolvedInput, fixtures });
    const args = argsRaw === OMIT_KEY ? {} : argsRaw;

    const start = performance.now();
    let normalized;
    let threwMessage = null;
    try {
      const rawRes = await callTool(capSpec.tool, args, { timeoutMs });
      normalized = normalizeMcpResult(rawRes);
    } catch (err) {
      threwMessage = err instanceof Error ? err.message : String(err);
      normalized = {
        isError: true,
        text: threwMessage,
        data: null,
        responseBytes: Buffer.byteLength(threwMessage, "utf8"),
        estTokens: estTokensFromBytes(Buffer.byteLength(threwMessage, "utf8")),
      };
    }
    const latencyMs = Math.round(performance.now() - start);

    const verdict = evaluateRubric(task.rubric, normalized);
    results.push({
      id: task.id,
      pillar: task.pillar ?? null,
      difficulty: task.difficulty ?? null,
      capability: task.capability,
      tool: capSpec.tool,
      status: verdict.passed ? "PASS" : "FAIL",
      reasons: verdict.reasons,
      details: verdict.details,
      threw: threwMessage !== null,
      is_error: normalized.isError,
      latency_ms: latencyMs,
      response_bytes: normalized.responseBytes,
      est_tokens: normalized.estTokens,
      response_preview: normalized.text.replace(/\s+/g, " ").slice(0, 220),
    });
  }

  return {
    suite_id: suite.suite_id,
    title: suite.title,
    summary: summarizeFacetTasks(results),
    by_difficulty: breakdownByField(results, "difficulty"),
    by_pillar: breakdownByField(results, "pillar"),
    tasks: results,
  };
}

// ---------------------------------------------------------------------------
// Reporting & console formatter
// ---------------------------------------------------------------------------

function collectFailures(report) {
  const failures = [];

  if (report.facets.knowledge) {
    for (const t of report.facets.knowledge.tasks) {
      if (t.status === "FAIL") {
        failures.push({
          facet: "knowledge",
          id: t.id,
          category: `${t.pillar}/${t.difficulty}`,
          capability: t.capability,
          tool: t.tool,
          reasons: t.reasons,
        });
      }
    }
  }

  if (report.facets.system) {
    for (const t of report.facets.system.tasks) {
      if (t.status === "FAIL") {
        failures.push({
          facet: "system",
          id: t.id,
          category: `${t.pillar}/${t.difficulty}`,
          capability: t.capability,
          tool: t.tool,
          reasons: t.reasons,
        });
      }
    }
  }

  if (report.facets.synthetic) {
    for (const c of report.facets.synthetic.cases) {
      if (c.status === "FAIL") {
        failures.push({
          facet: "synthetic",
          id: c.id,
          category: c.group,
          capability: c.capability,
          tool: c.tool ?? null,
          reasons: c.failures,
        });
      }
    }
  }

  return failures;
}

function formatSummary(report) {
  const lines = [];
  lines.push("");
  lines.push(`=== Universal PoE 2 MCP Benchmark: ${report.adapter.display_name} (${report.adapter.adapter_id}) ===`);
  lines.push(`Suites: ${report.config.suites.join(", ")} | Generated: ${report.generated_at}`);
  lines.push("");

  // Combined task totals across knowledge + system + synthetic
  const t = report.totals;
  if (t.total_tasks > 0) {
    lines.push(
      `OVERALL:  ${t.passed}/${t.total_tasks} passed (${formatPct(t.passed, t.total_tasks)})` +
        ` | IN-SCOPE: ${t.passed}/${t.in_scope} (${formatPct(t.passed, t.in_scope)})` +
        ` | FAIL: ${t.failed} | OOS: ${t.oos}`,
    );
    lines.push("");
  }

  if (report.facets.knowledge) {
    const s = report.facets.knowledge.summary;
    const core = report.facets.knowledge.by_difficulty.core;
    const hard = report.facets.knowledge.by_difficulty.hard;
    lines.push(
      `[Facet 1: Knowledge] ${s.passed}/${s.total_tasks} overall (${s.overall_accuracy_pct}%)` +
        ` | ${s.passed}/${s.in_scope} in-scope (${s.in_scope_accuracy_pct}%)` +
        ` | OOS: ${s.oos} | med ${s.median_latency_ms}ms / ~${s.median_est_tokens} tok`,
    );
    if (core) {
      lines.push(`  - Core: ${core.passed}/${core.in_scope} in-scope (${core.in_scope_accuracy_pct}%) | OOS: ${core.oos}`);
    }
    if (hard) {
      lines.push(`  - Hard: ${hard.passed}/${hard.in_scope} in-scope (${hard.in_scope_accuracy_pct}%) | OOS: ${hard.oos}`);
    }
  }

  if (report.facets.system) {
    const s = report.facets.system.summary;
    lines.push(
      `[Facet 2: System]    ${s.passed}/${s.total_tasks} overall (${s.overall_accuracy_pct}%)` +
        ` | ${s.passed}/${s.in_scope} in-scope (${s.in_scope_accuracy_pct}%)` +
        ` | OOS: ${s.oos} | med ${s.median_latency_ms}ms / ~${s.median_est_tokens} tok`,
    );
  }

  if (report.facets.synthetic) {
    const syn = report.facets.synthetic;
    lines.push(
      `[Facet 3: Synthetic] ${syn.passed}/${syn.total_cases} overall (${formatPct(syn.passed, syn.total_cases)})` +
        ` | ${syn.passed}/${syn.total_in_scope} in-scope (${formatPct(syn.passed, syn.total_in_scope)})` +
        ` | OOS: ${syn.oos}`,
    );
    for (const [group, stats] of Object.entries(syn.by_group ?? {})) {
      lines.push(
        `  - ${group}: ${stats.passed}/${stats.total_in_scope} in-scope (${formatPct(stats.passed, stats.total_in_scope)}) | OOS: ${stats.oos}`,
      );
    }
  }

  if (report.facets.perf) {
    const p = report.facets.perf;
    const coldMs = p.cold_start?.total_cold_ms ?? null;
    lines.push(
      `[Facet 4: Perf]      grade=${p.grading?.grade ?? "n/a"} (${p.grading?.passed_checks ?? 0}/${p.grading?.total_checks ?? 0})` +
        ` | cold_start=${coldMs ?? "n/a"}ms` +
        ` | warm p50/p95=${p.warm_latency?.overall?.p50_ms ?? "n/a"}/${p.warm_latency?.overall?.p95_ms ?? "n/a"}ms` +
        ` | conc_rps=${p.concurrency_stress?.throughput_rps ?? "n/a"}` +
        ` | framing_clean=${String(p.stdout_framing_clean)}`,
    );
    for (const [profName, prof] of Object.entries(p.profiles ?? {})) {
      const tok = prof.schema_tax?.schema_est_tokens ?? "n/a";
      const tools = prof.schema_tax?.tool_count ?? "n/a";
      const cov = prof.schema_tax?.schema_description_coverage_pct ?? "n/a";
      lines.push(
        `  - profile=${profName}: ${tools} tools | ~${tok} schema tok | desc_cov=${cov}% | cold=${prof.cold_start?.total_cold_ms ?? "n/a"}ms`,
      );
    }
  }

  lines.push("");
  if (report.bugs_found.length === 0) {
    lines.push("Top Failures: NONE (0 failed checks across all executed suites).");
  } else {
    lines.push(`Failures / Bugs Found (${report.bugs_found.length}):`);
    for (const b of report.bugs_found) {
      const firstReason = (b.reasons?.[0] ?? "failed").replace(/\s+/g, " ").slice(0, 180);
      lines.push(`  - [${b.facet}] ${b.id} (${b.category}, tool=${b.tool ?? "none"}): ${firstReason}`);
    }
  }
  lines.push("");

  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// CLI argument parsing
// ---------------------------------------------------------------------------

function parseArgs(argv) {
  const opts = {
    adapterPath: DEFAULT_ADAPTER_PATH,
    suites: [...ALL_SUITES],
    outPath: null,
    iterations: 6,
    concurrency: 10,
    timeoutMs: DEFAULT_CALL_TIMEOUT_MS,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else if (arg === "--adapter" && argv[i + 1]) {
      opts.adapterPath = resolve(argv[++i]);
    } else if (arg.startsWith("--adapter=")) {
      opts.adapterPath = resolve(arg.slice("--adapter=".length));
    } else if (arg === "--suites" && argv[i + 1]) {
      opts.suites = argv[++i].split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    } else if (arg.startsWith("--suites=")) {
      opts.suites = arg.slice("--suites=".length).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outPath = resolve(argv[++i]);
    } else if (arg.startsWith("--out=")) {
      opts.outPath = resolve(arg.slice("--out=".length));
    } else if (arg === "--iterations" && argv[i + 1]) {
      opts.iterations = Number(argv[++i]);
    } else if (arg.startsWith("--iterations=")) {
      opts.iterations = Number(arg.slice("--iterations=".length));
    } else if (arg === "--concurrency" && argv[i + 1]) {
      opts.concurrency = Number(argv[++i]);
    } else if (arg.startsWith("--concurrency=")) {
      opts.concurrency = Number(arg.slice("--concurrency=".length));
    } else if (arg === "--timeout" && argv[i + 1]) {
      opts.timeoutMs = Number(argv[++i]);
    } else if (arg.startsWith("--timeout=")) {
      opts.timeoutMs = Number(arg.slice("--timeout=".length));
    } else {
      throw new Error(`Unknown CLI argument: ${arg}`);
    }
  }

  for (const s of opts.suites) {
    if (!ALL_SUITES.includes(s)) {
      throw new Error(`Unknown suite "${s}". Valid suites: ${ALL_SUITES.join(", ")}`);
    }
  }

  return opts;
}

function printHelp() {
  console.log(`Universal Adapter-Driven PoE 2 MCP Benchmark Runner

Usage:
  node benchmarks/run-universal-bench.mjs [options]

Options:
  --adapter <path>      Adapter JSON path (default: benchmarks/adapters/exile-mcp.json)
  --suites <list>       Comma-separated subset: knowledge,system,synthetic,perf (default: all 4)
  --out <path>          Write full JSON report to <path>
  --iterations <n>      Warm latency iterations per probe for perf suite (default: 6)
  --concurrency <n>     Concurrent tools/call count for perf suite (default: 10)
  --timeout <ms>        Per-tool-call timeout in ms (default: 20000)
  --help, -h            Show this help message
`);
}

// ---------------------------------------------------------------------------
// Main orchestration
// ---------------------------------------------------------------------------

export async function runUniversalBenchmark(opts) {
  const adapter = JSON.parse(readFileSync(opts.adapterPath, "utf8"));
  const adapterDir = dirname(opts.adapterPath);
  const baseCwd = adapter.server?.cwd
    ? (adapter.server.cwd === "." ? REPO_ROOT : resolve(adapterDir, adapter.server.cwd))
    : REPO_ROOT;

  const needsLiveClient =
    opts.suites.includes("knowledge") ||
    opts.suites.includes("system") ||
    opts.suites.includes("synthetic");

  const facets = {};

  if (needsLiveClient) {
    const client = createStdioMcpClient({
      command: adapter.server.command,
      args: Array.isArray(adapter.server.args) ? adapter.server.args : [],
      cwd: baseCwd,
      env: adapter.server.env ?? {},
      timeoutMs: opts.timeoutMs,
      clientInfo: { name: "universal-poe2-bench", version: "1.0.0" },
    });

    try {
      await client.initialize();
      const callTool = async (name, args, callOpts) => {
        const res = await client.callTool(name, args, callOpts);
        return res.result;
      };

      if (opts.suites.includes("knowledge")) {
        const knowledgeSuite = JSON.parse(readFileSync(KNOWLEDGE_SUITE_PATH, "utf8"));
        facets.knowledge = await runTaskSuite({
          suite: knowledgeSuite,
          adapter,
          callTool,
          timeoutMs: opts.timeoutMs,
        });
      }

      if (opts.suites.includes("system")) {
        const systemSuite = JSON.parse(readFileSync(SYSTEM_SUITE_PATH, "utf8"));
        const sysResult = await runTaskSuite({
          suite: systemSuite,
          adapter,
          callTool,
          timeoutMs: opts.timeoutMs,
        });
        sysResult.pair_checks = evaluateEconomicPairCheck(sysResult.tasks);
        facets.system = sysResult;
      }

      if (opts.suites.includes("synthetic")) {
        const synAdapter = buildSyntheticAdapter(adapter);
        facets.synthetic = await runSyntheticSuite({
          callTool,
          adapter: synAdapter,
          timeoutMs: opts.timeoutMs,
        });
      }
    } finally {
      await client.close();
    }
  }

  if (opts.suites.includes("perf")) {
    const serverConfig = buildPerfServerConfig(adapter, baseCwd);
    facets.perf = await runPerfSuite({
      serverConfig,
      iterations: opts.iterations,
      concurrency: opts.concurrency,
    });
  }

  // Compute aggregate counts across task suites (knowledge + system + synthetic)
  let passed = 0;
  let failed = 0;
  let oos = 0;
  let totalTasks = 0;

  if (facets.knowledge) {
    passed += facets.knowledge.summary.passed;
    failed += facets.knowledge.summary.failed;
    oos += facets.knowledge.summary.oos;
    totalTasks += facets.knowledge.summary.total_tasks;
  }
  if (facets.system) {
    passed += facets.system.summary.passed;
    failed += facets.system.summary.failed;
    oos += facets.system.summary.oos;
    totalTasks += facets.system.summary.total_tasks;
  }
  if (facets.synthetic) {
    passed += facets.synthetic.passed;
    failed += facets.synthetic.failed;
    oos += facets.synthetic.oos;
    totalTasks += facets.synthetic.total_cases;
  }

  const inScope = passed + failed;
  const report = {
    schema_version: 1,
    generated_at: new Date().toISOString(),
    adapter: {
      adapter_id: adapter.adapter_id,
      display_name: adapter.display_name ?? adapter.adapter_id,
      adapter_path: opts.adapterPath,
      declared_capabilities: adapter.declared_capabilities ?? [],
      unsupported_capabilities: adapter.unsupported_capabilities ?? {},
    },
    config: {
      suites: opts.suites,
      iterations: opts.iterations,
      concurrency: opts.concurrency,
      timeout_ms: opts.timeoutMs,
    },
    totals: {
      passed,
      failed,
      oos,
      in_scope: inScope,
      total_tasks: totalTasks,
      overall_accuracy_pct: totalTasks > 0 ? round2((passed / totalTasks) * 100) : null,
      in_scope_accuracy_pct: inScope > 0 ? round2((passed / inScope) * 100) : null,
    },
    facets,
    bugs_found: [],
  };

  report.bugs_found = collectFailures(report);
  return report;
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isExecutedDirectly()) {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`Error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  }

  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  const report = await runUniversalBenchmark(opts);
  if (opts.outPath) {
    mkdirSync(dirname(opts.outPath), { recursive: true });
    writeFileSync(opts.outPath, JSON.stringify(report, null, 2) + "\n", "utf8");
    process.stdout.write(`Wrote report: ${opts.outPath}\n`);
  }
  process.stdout.write(formatSummary(report));
}
