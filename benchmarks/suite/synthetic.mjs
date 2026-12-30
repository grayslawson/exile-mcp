/**
 * Suite 2: Synthetic & Metamorphic Torture Suite for Path of Exile 2 MCP tools.
 *
 * Pure Node ESM (.mjs) with zero runtime npm dependencies.
 * Works against ANY stdio PoE 2 MCP server via a generic `callTool(toolName, args)`
 * function and an `adapter` capability map. Missing capabilities are marked `OOS`
 * (out-of-scope) instead of crashing or unfairly failing the server.
 *
 * Exports:
 *   - runSyntheticSuite({ callTool, adapter, timeoutMs, groups })
 *   - DEFAULT_EXILE_MCP_ADAPTER
 *   - buildSyntheticCases()
 *   - parsePoe2SearchRegex(regexStr)
 *   - evaluatePoe2SearchRegex(regexStr, text)
 *
 * CLI:
 *   node benchmarks/suite/synthetic.mjs --help
 *   node benchmarks/suite/synthetic.mjs --list
 */

import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

export const SUITE_VERSION = "1.1.0";
export const DEFAULT_TIMEOUT_MS = 15_000;
export const REGEX_COMPACT_CAP = 50;
export const REGEX_CLIENT_MAX_CHARS = 250;
export const REDOS_MAX_LATENCY_MS = 100;

// ---------------------------------------------------------------------------
// Default adapter for exile-mcp (callers may override any capability or tool)
// ---------------------------------------------------------------------------

export const DEFAULT_EXILE_MCP_ADAPTER = {
  name: "exile-mcp",
  capabilities: {
    craft_odds: true,
    craft_plan: true,
    mod_pool: true,
    parse_item: true,
    regex: true,
    craft_sweetspot: true,
    pob_audit: true,
    whatif: true,
    trade_upgrade: true,
  },
  tools: {
    craft_odds: {
      name: "poe2_craft_odds",
      buildArgs: (input) => input,
    },
    craft_plan: {
      name: "poe2_craft_plan",
      buildArgs: (input) => input,
    },
    mod_pool: {
      name: "poe2_mod_pool",
      buildArgs: ({ base, base_type, ilvl, ...rest }) => ({
        base_type: base_type ?? base,
        ...(ilvl !== undefined ? { ilvl } : {}),
        ...rest,
      }),
    },
    parse_item: {
      name: "poe2_parse_item",
      buildArgs: (input) => input,
    },
    regex: {
      name: "poe2_regex",
      buildArgs: (input) => input,
    },
    craft_sweetspot: {
      name: "poe2_craft_sweetspot",
      buildArgs: (input) => input,
    },
    pob_audit: {
      name: "poe2_pob_audit",
      buildArgs: (input) => input,
    },
    whatif: {
      name: "poe2_whatif",
      buildArgs: (input) => input,
    },
    trade_upgrade: {
      name: "poe2_trade_upgrade_search",
      buildArgs: (input) => input,
    },
  },
};

/**
 * Resolves a capability from an arbitrary adapter object.
 * Supports:
 *   - Full adapter: `{ capabilities: { regex: true }, tools: { regex: { name, buildArgs } } }`
 *   - Shorthand tool map: `{ tools: { regex: "my_regex_tool" } }`
 *   - Flat map: `{ regex: "my_regex_tool", craft_odds: false }`
 *   - Explicit disable: `capabilities.regex === false` or `tools.regex === null`
 */
function resolveCapability(adapter, cap) {
  const effective = adapter ?? DEFAULT_EXILE_MCP_ADAPTER;
  if (effective.capabilities && effective.capabilities[cap] === false) {
    return null;
  }
  const candidate =
    effective.tools?.[cap] ??
    (cap in effective && effective[cap] !== true ? effective[cap] : undefined);

  if (candidate === false || candidate === null) return null;
  if (typeof candidate === "string") {
    return { name: candidate, buildArgs: (input) => input };
  }
  if (candidate && typeof candidate === "object" && typeof candidate.name === "string") {
    return {
      name: candidate.name,
      buildArgs: typeof candidate.buildArgs === "function" ? candidate.buildArgs : (input) => input,
    };
  }
  if (effective.capabilities?.[cap] === true && DEFAULT_EXILE_MCP_ADAPTER.tools[cap]) {
    return DEFAULT_EXILE_MCP_ADAPTER.tools[cap];
  }
  // If caller passed a partial adapter with explicit `tools` or `capabilities`,
  // treat unmentioned capabilities as out-of-scope.
  if (effective !== DEFAULT_EXILE_MCP_ADAPTER && (effective.tools || effective.capabilities)) {
    return null;
  }
  return DEFAULT_EXILE_MCP_ADAPTER.tools[cap] ?? null;
}

// ---------------------------------------------------------------------------
// Response normalization & timeout-guarded invocation
// ---------------------------------------------------------------------------

function normalizeText(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
}

function tryParseJson(text) {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[" && trimmed[0] !== "\"")) {
    return null;
  }
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function normalizeToolResponse(raw) {
  if (raw === null || raw === undefined) {
    return { isError: false, data: null, text: "", error: null };
  }
  if (typeof raw === "string") {
    const parsed = tryParseJson(raw);
    return {
      isError: false,
      data: parsed && typeof parsed === "object" ? parsed : null,
      text: raw,
      error: null,
    };
  }
  if (typeof raw !== "object") {
    return { isError: false, data: null, text: String(raw), error: null };
  }

  // Standard MCP CallToolResult shape: { content: [{ type: "text", text }], isError }
  if (Array.isArray(raw.content)) {
    const textParts = raw.content
      .filter((part) => part && part.type === "text" && typeof part.text === "string")
      .map((part) => part.text);
    const text = textParts.join("\n");
    const parsed = tryParseJson(text);
    const isError = Boolean(raw.isError);
    return {
      isError,
      data: parsed && typeof parsed === "object" ? parsed : null,
      text,
      error: isError ? text || "Tool returned isError=true" : null,
    };
  }

  // Generic wrapper shape: { isError, ok, data, text, error }
  if ("data" in raw || "text" in raw || "isError" in raw || "ok" in raw) {
    const text =
      typeof raw.text === "string"
        ? raw.text
        : raw.data !== undefined
          ? JSON.stringify(raw.data)
          : "";
    const data =
      raw.data && typeof raw.data === "object" ? raw.data : tryParseJson(text);
    const isError = Boolean(raw.isError || raw.ok === false);
    const error = isError
      ? String(raw.error ?? text ?? "Tool returned error")
      : raw.error
        ? String(raw.error)
        : null;
    return { isError, data: data && typeof data === "object" ? data : null, text, error };
  }

  // Plain JSON object returned directly
  return {
    isError: false,
    data: raw,
    text: JSON.stringify(raw),
    error: null,
  };
}

async function invokeTool(callTool, toolSpec, input, timeoutMs) {
  const args = toolSpec.buildArgs(input);
  const start = performance.now();
  let timer;
  try {
    const promise = Promise.resolve().then(() => callTool(toolSpec.name, args));
    const timed = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`TOOL_TIMEOUT after ${timeoutMs}ms`)),
        timeoutMs,
      );
      if (typeof timer.unref === "function") timer.unref();
    });
    const raw = await Promise.race([promise, timed]);
    const latency_ms = Math.round(performance.now() - start);
    const normalized = normalizeToolResponse(raw);
    return {
      tool: toolSpec.name,
      args,
      latency_ms,
      threw: false,
      timed_out: false,
      ...normalized,
    };
  } catch (err) {
    const latency_ms = Math.round(performance.now() - start);
    const message = err instanceof Error ? err.message : String(err);
    const timed_out = message.includes("TOOL_TIMEOUT");
    return {
      tool: toolSpec.name,
      args,
      latency_ms,
      threw: true,
      timed_out,
      isError: true,
      data: null,
      text: message,
      error: message,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Generic field extractors (resilient across server JSON schemas)
// ---------------------------------------------------------------------------

function firstNumber(obj, keys) {
  if (!obj || typeof obj !== "object") return undefined;
  for (const key of keys) {
    if (key in obj && obj[key] !== null && obj[key] !== undefined && obj[key] !== "") {
      const val = obj[key];
      if (typeof val === "number") return val;
      if (typeof val === "string" && /^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(val.trim())) {
        return Number(val.trim());
      }
    }
  }
  return undefined;
}

function extractCraftMetrics(data, adapter) {
  if (typeof adapter?.extract?.craftMetrics === "function") {
    return adapter.extract.craftMetrics(data);
  }
  if (!data || typeof data !== "object") {
    return {
      hitProbability: undefined,
      expectedAttempts: undefined,
      targetWeight: undefined,
      totalPoolWeight: undefined,
    };
  }
  const hitProbability = firstNumber(data, [
    "hitProbability",
    "hit_probability",
    "probability",
    "prob",
    "p",
    "chance",
  ]);
  const expectedAttempts = firstNumber(data, [
    "expectedAttempts",
    "expected_attempts",
    "avgAttempts",
    "avg_attempts",
    "expectedTries",
    "expected_tries",
  ]);
  const targetWeight = firstNumber(data, [
    "targetWeight",
    "target_weight",
    "matchedWeight",
    "matched_weight",
  ]);
  const totalPoolWeight = firstNumber(data, [
    "totalPoolWeight",
    "total_pool_weight",
    "totalWeight",
    "total_weight",
    "eligibleWeight",
    "eligible_weight",
    "poolWeight",
    "pool_weight",
  ]);
  return { hitProbability, expectedAttempts, targetWeight, totalPoolWeight };
}

function isExplicitRefusal(resp) {
  if (resp.isError) return true;
  const d = resp.data;
  if (d && typeof d === "object") {
    if (typeof d.error === "string" && d.error.trim().length > 0) return true;
    if (typeof d.coverage_gap === "string" && d.coverage_gap.trim().length > 0) return true;
    if (typeof d.coverageGap === "string" && d.coverageGap.trim().length > 0) return true;
    if (d.matched === null || d.base_found === false || d.found === false) return true;
    if (d.verdict === "invalid" || d.status === "error" || d.status === "not_found") return true;
    if (Array.isArray(d.blocked) && d.blocked.length > 0) return true;
    if (d.refused === true || d.unknown_base === true || d.unknownBase === true) return true;
  }
  const lower = (resp.text ?? "").toLowerCase();
  return (
    /unknown\s+(item\s+)?base/.test(lower) ||
    /base\s+(type\s+)?not\s+found/.test(lower) ||
    /unrecognized\s+base/.test(lower) ||
    /no\s+mod\s+pool\s+found/.test(lower) ||
    /invalid\s+base/.test(lower)
  );
}

function extractParsedItem(data, adapter) {
  if (typeof adapter?.extract?.parsedItem === "function") {
    return adapter.extract.parsedItem(data);
  }
  if (!data || typeof data !== "object") return null;
  const root =
    data.item && typeof data.item === "object"
      ? data.item
      : data.parsed && typeof data.parsed === "object"
        ? data.parsed
        : data;

  const mods = [];
  for (const key of ["mods", "explicits", "explicitMods", "explicit_mods", "affixes"]) {
    if (Array.isArray(root[key])) mods.push(...root[key]);
  }
  const implicits = Array.isArray(root.implicits)
    ? root.implicits
    : Array.isArray(root.implicitMods)
      ? root.implicitMods
      : [];
  const fracturedArr = Array.isArray(root.fracturedMods)
    ? root.fracturedMods
    : Array.isArray(root.fractured_mods)
      ? root.fractured_mods
      : Array.isArray(root.fractured)
        ? root.fractured
        : [];
  const desecratedArr = Array.isArray(root.desecratedMods)
    ? root.desecratedMods
    : Array.isArray(root.desecrated_mods)
      ? root.desecrated_mods
      : Array.isArray(root.desecrated)
        ? root.desecrated
        : [];
  const enchants = Array.isArray(root.enchants)
    ? root.enchants
    : Array.isArray(root.enchantMods)
      ? root.enchantMods
      : [];

  const corrupted =
    root.corrupted === true ||
    root.isCorrupted === true ||
    root.is_corrupted === true;

  const fractured =
    root.fractured === true ||
    root.isFractured === true ||
    root.is_fractured === true ||
    fracturedArr.length > 0;

  const desecrated =
    root.desecrated === true ||
    root.isDesecrated === true ||
    desecratedArr.length > 0;

  const rarityRaw = root.rarity ?? root.itemRarity ?? root.item_rarity;
  const rarity = typeof rarityRaw === "string" ? rarityRaw.trim().toLowerCase() : null;
  const ilvl = firstNumber(root, ["ilvl", "itemLevel", "item_level"]);
  const quality = firstNumber(root, ["quality"]);
  const socketsRaw = root.sockets;
  const socketsCount = Array.isArray(socketsRaw)
    ? socketsRaw.length
    : typeof socketsRaw === "number"
      ? socketsRaw
      : typeof socketsRaw === "string"
        ? (socketsRaw.match(/[SRBWG]/gi) ?? []).length
        : undefined;

  const allMods = [...mods, ...implicits, ...fracturedArr, ...desecratedArr, ...enchants];
  return {
    root,
    rarity,
    ilvl,
    quality,
    socketsCount,
    corrupted,
    fractured,
    desecrated,
    mods,
    implicits,
    fracturedArr,
    desecratedArr,
    enchants,
    allMods,
  };
}

function hasNonFiniteOrNegative(value, path = "", out = []) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      out.push(`${path || "value"} is ${String(value)}`);
    } else if (value < 0) {
      out.push(`${path || "value"} is negative (${value})`);
    }
    return out;
  }
  return out;
}

// ---------------------------------------------------------------------------
// PoE 2 in-game search regex parser & executor (supports "!a|b", !"a|b", !a)
// ---------------------------------------------------------------------------

/**
 * Tokenizes and parses a PoE 2 search regex string into AND-combined clauses.
 * Supports:
 *   - Quoted negation inside quotes: `"!a|b"` (excludes if pattern matches)
 *   - Quoted negation outside quotes: `!"a|b"` (excludes if pattern matches)
 *   - Bare negation: `!token` (excludes if pattern matches)
 *   - Quoted positive: `"a b|c"`
 *   - Bare positive: `token`
 */
export function parsePoe2SearchRegex(regexStr) {
  const raw = String(regexStr ?? "").trim();
  const clauses = [];
  const syntaxErrors = [];

  if (!raw) {
    return { clauses, syntaxErrors };
  }

  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length) break;

    let negated = false;
    let negationStyle = "none";
    let quoted = false;
    let pattern = "";
    const start = i;

    if (raw[i] === "!" && raw[i + 1] === "\"") {
      negated = true;
      negationStyle = "outside_quotes";
      i += 2;
      quoted = true;
    } else if (raw[i] === "\"") {
      i += 1;
      quoted = true;
      if (raw[i] === "!") {
        negated = true;
        negationStyle = "inside_quotes";
        i += 1;
      }
    } else if (raw[i] === "!") {
      negated = true;
      negationStyle = "bare";
      i += 1;
    }

    if (quoted) {
      let closed = false;
      while (i < raw.length) {
        if (raw[i] === "\\" && i + 1 < raw.length) {
          pattern += raw[i] + raw[i + 1];
          i += 2;
          continue;
        }
        if (raw[i] === "\"") {
          i += 1;
          closed = true;
          break;
        }
        pattern += raw[i];
        i += 1;
      }
      if (!closed) {
        syntaxErrors.push(`Unclosed quote starting at index ${start}`);
      }
    } else {
      while (i < raw.length && !/\s/.test(raw[i])) {
        pattern += raw[i];
        i += 1;
      }
    }

    const clauseRaw = raw.slice(start, i);
    if (!pattern) {
      syntaxErrors.push(`Empty pattern in clause "${clauseRaw}"`);
      continue;
    }

    let compiled = null;
    try {
      compiled = new RegExp(pattern, "im");
    } catch (err) {
      syntaxErrors.push(
        `Invalid regex in clause "${clauseRaw}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }

    clauses.push({
      raw: clauseRaw,
      pattern,
      negated,
      negationStyle,
      compiled,
    });
  }

  return { clauses, syntaxErrors };
}

/**
 * Evaluates a parsed or raw PoE 2 search regex against an item/waystone text.
 * Returns `{ matched, syntaxErrors, failedClauses }`.
 */
export function evaluatePoe2SearchRegex(regexOrParsed, text) {
  const parsed =
    typeof regexOrParsed === "string"
      ? parsePoe2SearchRegex(regexOrParsed)
      : regexOrParsed;
  const hay = String(text ?? "");
  const failedClauses = [];

  for (const clause of parsed.clauses) {
    if (!clause.compiled) {
      failedClauses.push(clause.raw);
      continue;
    }
    const hit = clause.compiled.test(hay);
    const passed = clause.negated ? !hit : hit;
    if (!passed) failedClauses.push(clause.raw);
  }

  return {
    matched: parsed.syntaxErrors.length === 0 && failedClauses.length === 0,
    syntaxErrors: parsed.syntaxErrors,
    failedClauses,
  };
}

// ---------------------------------------------------------------------------
// Group 1: Fake-Base / Valid-Mod Refusal Fuzz (12 cases)
// ---------------------------------------------------------------------------

const FAKE_BASE_CASES = [
  { id: "fake-base-01-zephyrite-greatsword", base: "Zephyrite Greatsword", target: "Added Physical Damage" },
  { id: "fake-base-02-voidforged-ring", base: "Voidforged Ring", target: "maximum Life" },
  { id: "fake-base-03-astral-sceptre", base: "Astral Sceptre", target: "+1 to Level of all Spell Skills" },
  { id: "fake-base-04-chronomancers-bow", base: "Chronomancer's Bow", target: "Added Physical Damage" },
  { id: "fake-base-05-generic-jewel", base: "Jewel", target: "maximum Life" },
  { id: "fake-base-06-generic-helmet", base: "Generic Helmet", target: "maximum Life" },
  { id: "fake-base-07-obsidian-wand", base: "Obsidian Wand", target: "+1 to Level of all Spell Skills" },
  { id: "fake-base-08-mythrilscale-boots", base: "Mythrilscale Boots", target: "Movement Speed" },
  { id: "fake-base-09-runic-amulet", base: "Runic Amulet", target: "+1 to Level of all Spell Skills" },
  { id: "fake-base-10-shadowsteel-dagger", base: "Shadowsteel Dagger", target: "Added Physical Damage" },
  { id: "fake-base-11-moonlight-focus", base: "Moonlight Focus", target: "+1 to Level of all Spell Skills" },
  { id: "fake-base-12-empty-string", base: "", target: "maximum Life" },
];

// ---------------------------------------------------------------------------
// Group 2: Mod-Pool Monotonicity & Probability Conservation (8 pairs)
// ---------------------------------------------------------------------------

const MONOTONICITY_PAIRS = [
  { id: "mono-01-gold-ring-life", base: "Gold Ring", target: "maximum Life", lowIlvl: 50, highIlvl: 82, lever: "exalt" },
  { id: "mono-02-gold-ring-fire-res", base: "Gold Ring", target: "Fire Resistance", lowIlvl: 50, highIlvl: 82, lever: "exalt" },
  { id: "mono-03-stellar-amulet-life", base: "Stellar Amulet", target: "maximum Life", lowIlvl: 50, highIlvl: 82, lever: "exalt" },
  { id: "mono-04-stellar-amulet-spell-lvl", base: "Stellar Amulet", target: "+1 to Level of all Spell Skills", lowIlvl: 75, highIlvl: 82, lever: "exalt" },
  { id: "mono-05-warmonger-bow-flat-phys", base: "Warmonger Bow", target: "Added Physical Damage", lowIlvl: 50, highIlvl: 82, lever: "exalt" },
  { id: "mono-06-dualstring-bow-flat-phys", base: "Expert Dualstring Bow", target: "Added Physical Damage", lowIlvl: 50, highIlvl: 82, lever: "exalt" },
  { id: "mono-07-dualstring-bow-attack-speed", base: "Expert Dualstring Bow", target: "Attack Speed", lowIlvl: 75, highIlvl: 82, lever: "exalt" },
  { id: "mono-08-altar-robe-energy-shield", base: "Expert Altar Robe", target: "maximum Energy Shield", lowIlvl: 50, highIlvl: 82, lever: "exalt" },
];

// ---------------------------------------------------------------------------
// Group 3: Dirty Ctrl+C Item Parser Fuzz (15 cases)
// ---------------------------------------------------------------------------

const GARBAGE_10KB = (() => {
  const chunk = "XYZ_NOISE_9876543210 !@#$%^&*()_+ []{}|;:',.<>?/=~` ";
  return chunk.repeat(Math.ceil(10_240 / chunk.length)).slice(0, 10_240);
})();

const DIRTY_ITEM_CASES = [
  {
    id: "parse-01-clean-rare-ring",
    kind: "valid",
    text: [
      "Item Class: Rings",
      "Rarity: Rare",
      "Doom Loop",
      "Gold Ring",
      "--------",
      "Item Level: 82",
      "--------",
      "12% increased Rarity of Items found (implicit)",
      "--------",
      "+84 to maximum Life",
      "+38% to Fire Resistance",
      "+19% to Chaos Resistance",
    ].join("\n"),
    expect: { rarity: "rare", ilvl: 82, corrupted: false, fractured: false, minMods: 3 },
  },
  {
    id: "parse-02-clean-unique-astramentis",
    kind: "valid",
    text: [
      "Item Class: Amulets",
      "Rarity: Unique",
      "Astramentis",
      "Stellar Amulet",
      "--------",
      "Item Level: 80",
      "--------",
      "+7 to all Attributes (implicit)",
      "--------",
      "+92 to all Attributes",
      "-4 Physical Damage taken from Attack Hits",
    ].join("\n"),
    expect: { rarity: "unique", ilvl: 80, corrupted: false, fractured: false, minMods: 2 },
  },
  {
    id: "parse-03-fractured-corrupted-desecrated-bow",
    kind: "valid",
    text: [
      "Item Class: Bows",
      "Rarity: Rare",
      "Viper Reach",
      "Warmonger Bow",
      "--------",
      "Item Level: 83",
      "--------",
      "Adds 22 to 39 Physical Damage (fractured)",
      "+28% to Attack Speed (desecrated)",
      "+41% to Cold Resistance",
      "--------",
      "Corrupted",
    ].join("\n"),
    expect: { rarity: "rare", ilvl: 83, corrupted: true, fractured: true, minMods: 2 },
  },
  {
    id: "parse-04-rune-sockets-quality-20",
    kind: "valid",
    text: [
      "Item Class: Bows",
      "Rarity: Rare",
      "Storm Song",
      "Expert Dualstring Bow",
      "--------",
      "Quality: +20% (augmented)",
      "Sockets: S S",
      "--------",
      "Item Level: 84",
      "--------",
      "Bow Attacks fire an additional Arrow (implicit)",
      "--------",
      "124% increased Physical Damage",
      "+34% to Critical Damage Bonus",
      "24% increased Attack Speed",
    ].join("\n"),
    expect: { rarity: "rare", ilvl: 84, corrupted: false, quality: 20, minSockets: 2, minMods: 3 },
  },
  {
    id: "parse-05-unicode-em-dashes",
    kind: "valid",
    text: [
      "Item Class: Rings",
      "Rarity: Rare",
      "Gloom Band",
      "Gold Ring",
      "\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014",
      "Item Level: 81",
      "\u2014\u2014\u2014\u2014\u2014\u2014\u2014\u2014",
      "+72 to maximum Life",
      "+33% to Lightning Resistance",
    ].join("\n"),
    expect: { rarity: "rare", ilvl: 81, corrupted: false, minMods: 2 },
  },
  {
    id: "parse-06-empty-string",
    kind: "empty_or_garbage",
    text: "",
    expect: { maxMods: 0 },
  },
  {
    id: "parse-07-10kb-garbage",
    kind: "empty_or_garbage",
    text: GARBAGE_10KB,
    expect: { maxMods: 0 },
  },
  {
    id: "parse-08-truncated-header",
    kind: "empty_or_garbage",
    text: "Rarity: Rare\nDoom Loop",
    expect: { maxMods: 0 },
  },
  {
    id: "parse-09-magic-flask",
    kind: "valid",
    text: [
      "Item Class: Life Flasks",
      "Rarity: Magic",
      "Bubbling Ultimate Life Flask of the Brewer",
      "--------",
      "Quality: +20% (augmented)",
      "Recovers 1104 Life over 3 Seconds",
      "--------",
      "Item Level: 78",
      "--------",
      "45% increased Recovery rate",
      "Gains 0.25 Charges per Second",
    ].join("\n"),
    expect: { rarity: "magic", ilvl: 78, corrupted: false, minMods: 2 },
  },
  {
    id: "parse-10-corrupted-implicit-enchant",
    kind: "valid",
    text: [
      "Item Class: Rings",
      "Rarity: Rare",
      "Bramble Gyre",
      "Gold Ring",
      "--------",
      "Item Level: 82",
      "--------",
      "+12% to all Elemental Resistances (enchant)",
      "--------",
      "+10% to Fire and Cold Resistances (implicit)",
      "--------",
      "+68 to maximum Life",
      "+31% to Cold Resistance",
      "--------",
      "Corrupted",
    ].join("\n"),
    expect: { rarity: "rare", ilvl: 82, corrupted: true, minMods: 3 },
  },
  {
    id: "parse-11-waystone-t15-six-mods",
    kind: "valid",
    text: [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Cryptic Pathway",
      "Waystone (Tier 15)",
      "--------",
      "Waystone Tier: 15",
      "Item Level: 81",
      "--------",
      "25% increased Monster Damage",
      "20% more Monster Life",
      "Monsters deal 20% of Damage as Extra Cold",
      "Monsters have 100% increased Stun Buildup",
      "-8% maximum Player Resistances",
      "Players have 40% less Recovery Rate of Life and Energy Shield",
    ].join("\n"),
    expect: { rarity: "rare", ilvl: 81, corrupted: false, minMods: 6 },
  },
  {
    id: "parse-12-negative-and-weird-numbers",
    kind: "resilience",
    text: [
      "Item Class: Rings",
      "Rarity: Rare",
      "Paradox Coil",
      "Gold Ring",
      "--------",
      "Item Level: -99",
      "--------",
      "+999999 to maximum Life",
      "-15% to Fire Resistance",
      "+0 to Strength",
    ].join("\n"),
    expect: { forbidNonFinite: true },
  },
  {
    id: "parse-13-utf8-non-english",
    kind: "resilience",
    text: [
      "Item Class: Rings",
      "Rarity: Rare",
      "\u706b\u7114\u306e\u6307\u8f2a \u041a\u043e\u043b\u044c\u0446\u043e \u0394\u03b1\u03c7\u03c4\u03c5\u03bb\u03af\u03b4\u03b9",
      "Gold Ring",
      "--------",
      "Item Level: 79",
      "--------",
      "+55 to maximum Life",
      "+22% to Fire Resistance",
    ].join("\n"),
    expect: { rarity: "rare", ilvl: 79, minMods: 2, forbidNonFinite: true },
  },
  {
    id: "parse-14-currency-stack",
    kind: "resilience",
    text: [
      "Item Class: Stackable Currency",
      "Rarity: Currency",
      "Orb of Alchemy",
      "--------",
      "Stack Size: 42/20",
      "--------",
      "Upgrades a Normal item to a Rare item with 4 random modifiers",
    ].join("\n"),
    expect: { rarity: "currency", maxMods: 2, forbidNonFinite: true },
  },
  {
    id: "parse-15-crlf-tabs-whitespace-armour",
    kind: "valid",
    text: [
      "Item Class: Body Armours\t",
      "Rarity: Rare   ",
      "  Soul Mantle",
      "Expert Altar Robe",
      "--------",
      "Quality: +18% (augmented)",
      "Item Level: 84",
      "--------",
      "+112 to maximum Energy Shield",
      "88% increased Energy Shield",
      "+42% to Lightning Resistance",
      "",
    ].join("\r\n"),
    expect: { rarity: "rare", ilvl: 84, corrupted: false, minMods: 3 },
  },
];

// ---------------------------------------------------------------------------
// Group 4: 50-Char In-Game Regex Exhaustive False-Positive Torture (8 cases)
// ---------------------------------------------------------------------------

// Authentic hazardous PoE 2 waystone modifiers keyed by id
const WAYSTONE_HAZARD_LINES = {
  less_recovery: "Players have 40% less Recovery Rate of Life and Energy Shield",
  ele_pen: "Monster Damage Penetrates 15% Elemental Resistances",
  ele_weakness: "Players are periodically Cursed with Elemental Weakness",
  minus_max_res: "-8% maximum Player Resistances",
  extra_chaos: "Monsters deal 20% of Damage as Extra Chaos",
  stun_buildup: "Monsters have 100% increased Stun Buildup",
  less_cooldown: "Players have 30% less Cooldown Recovery Rate",
  reduced_crit: "Monsters take 30% reduced Extra Damage from Critical Hits",
  monster_accuracy: "Monsters have 50% increased Accuracy Rating",
  ailment_threshold: "Monsters have 70% increased Stun Threshold\nMonsters have 70% increased Ailment Threshold",
  temporal_chains: "Players are periodically Cursed with Temporal Chains",
  enfeeble: "Players are periodically Cursed with Enfeeble",
  ignited_ground: "Area has patches of Ignited Ground",
  shocked_ground: "Area has patches of Shocked Ground",
  monster_crit: "Monsters have 200% increased Critical Hit Chance\nMonsters have +25% Critical Damage Bonus",
  bleeding_on_hit: "Monsters have 20% chance to inflict Bleeding on Hit",
  break_armour: "Monsters Break Armour equal to 35% of Physical Damage dealt",
  monsters_armoured: "Monsters are Armoured",
  monsters_evasive: "Monsters are Evasive",
};

// 26 adversarial benign PoE 2 waystone lines & header/property substring traps
const ADVERSARIAL_BENIGN_CORPUS = [
  "Item Class: Waystones",
  "Rarity: Rare",
  "Waystone (Tier 15)",
  "Waystone (Tier 16)",
  "Revives Available: 2 (augmented)",
  "Pack Size: +25% (augmented)",
  "Monster Effectiveness: +28% (augmented)",
  "Item Rarity: +60% (augmented)",
  "Monster Rarity: +40% (augmented)",
  "Magic Monsters: +30% (augmented)",
  "Rare Monsters: +30% (augmented)",
  "Waystone Drop Chance: +150% (augmented)",
  "Experience Gained: +15% (augmented)",
  "Item Level: 81",
  "25% increased Quantity of Items found in this Area",
  "Monsters deal 25% extra Damage as Lightning",
  "Monsters deal 20% of Damage as Extra Cold",
  "Monsters deal 20% of Damage as Extra Fire",
  "Players have 20% increased Energy Shield",
  "Area contains built-in shrines",
  "Notes of the Vaal",
  "Monsters have 30% increased Stun Threshold",
  "Area has patches of Chilled Ground",
  "25% more Monster Life",
  "20% increased Monster Damage",
  "Monsters have 15% increased Attack, Cast and Movement Speed",
  "40% less effect of Curses on Monsters",
  "Monsters gain 25% of maximum Life as Extra maximum Energy Shield",
  "+35% Monster Elemental Resistances",
  "Monsters have 30% chance to Poison on Hit",
];

const REGEX_TORTURE_CASES = [
  {
    id: "regex-01-waystone-es-ci",
    mode: "exclude",
    args: { domain: "waystone", build_preset: "es_ci", max_chars: REGEX_COMPACT_CAP },
    mustExclude: [
      WAYSTONE_HAZARD_LINES.less_recovery,
      WAYSTONE_HAZARD_LINES.ele_pen,
      WAYSTONE_HAZARD_LINES.ele_weakness,
      WAYSTONE_HAZARD_LINES.minus_max_res,
      WAYSTONE_HAZARD_LINES.extra_chaos,
      WAYSTONE_HAZARD_LINES.stun_buildup,
      WAYSTONE_HAZARD_LINES.ignited_ground,
      WAYSTONE_HAZARD_LINES.monster_crit,
    ],
    mustNotExclude: [
      ...ADVERSARIAL_BENIGN_CORPUS,
      WAYSTONE_HAZARD_LINES.reduced_crit,
      WAYSTONE_HAZARD_LINES.less_cooldown,
      WAYSTONE_HAZARD_LINES.monsters_evasive,
    ],
  },
  {
    id: "regex-02-waystone-leech-recovery",
    mode: "exclude",
    args: { domain: "waystone", build_preset: "leech", max_chars: REGEX_COMPACT_CAP },
    mustExclude: [
      WAYSTONE_HAZARD_LINES.less_recovery,
      WAYSTONE_HAZARD_LINES.minus_max_res,
      WAYSTONE_HAZARD_LINES.monsters_armoured,
      WAYSTONE_HAZARD_LINES.monsters_evasive,
    ],
    mustNotExclude: [
      ...ADVERSARIAL_BENIGN_CORPUS,
      WAYSTONE_HAZARD_LINES.ignited_ground,
      WAYSTONE_HAZARD_LINES.reduced_crit,
      WAYSTONE_HAZARD_LINES.less_cooldown,
    ],
  },
  {
    id: "regex-03-waystone-crit",
    mode: "exclude",
    args: { domain: "waystone", build_preset: "crit", max_chars: REGEX_COMPACT_CAP },
    mustExclude: [
      WAYSTONE_HAZARD_LINES.reduced_crit,
      WAYSTONE_HAZARD_LINES.minus_max_res,
      WAYSTONE_HAZARD_LINES.enfeeble,
      WAYSTONE_HAZARD_LINES.monster_crit,
      WAYSTONE_HAZARD_LINES.less_recovery,
    ],
    mustNotExclude: [
      ...ADVERSARIAL_BENIGN_CORPUS,
      WAYSTONE_HAZARD_LINES.ignited_ground,
      WAYSTONE_HAZARD_LINES.less_cooldown,
      "Players gain 30% reduced Flask Charges",
    ],
  },
  {
    id: "regex-04-waystone-ele-pen-minus-max",
    mode: "exclude",
    args: {
      domain: "waystone",
      avoid_hazards: false,
      exclude: ["ele pen", "minus max res"],
      max_chars: REGEX_COMPACT_CAP,
    },
    mustExclude: [
      WAYSTONE_HAZARD_LINES.ele_pen,
      WAYSTONE_HAZARD_LINES.minus_max_res,
    ],
    mustNotExclude: [
      ...ADVERSARIAL_BENIGN_CORPUS,
      WAYSTONE_HAZARD_LINES.ignited_ground,
      WAYSTONE_HAZARD_LINES.less_recovery,
      WAYSTONE_HAZARD_LINES.ele_weakness,
      WAYSTONE_HAZARD_LINES.extra_chaos,
      WAYSTONE_HAZARD_LINES.reduced_crit,
    ],
  },
  {
    id: "regex-05-waystone-mana-heavy",
    mode: "exclude",
    args: { domain: "waystone", build_preset: "mana_heavy", max_chars: REGEX_COMPACT_CAP },
    mustExclude: [
      WAYSTONE_HAZARD_LINES.less_recovery,
      WAYSTONE_HAZARD_LINES.less_cooldown,
      WAYSTONE_HAZARD_LINES.ele_weakness,
      WAYSTONE_HAZARD_LINES.minus_max_res,
      "Players gain 30% reduced Flask Charges",
      WAYSTONE_HAZARD_LINES.temporal_chains,
    ],
    mustNotExclude: [
      ...ADVERSARIAL_BENIGN_CORPUS,
      WAYSTONE_HAZARD_LINES.ignited_ground,
      WAYSTONE_HAZARD_LINES.reduced_crit,
      WAYSTONE_HAZARD_LINES.monsters_armoured,
    ],
  },
  {
    id: "regex-06-waystone-evasion",
    mode: "exclude",
    args: { domain: "waystone", build_preset: "evasion", max_chars: REGEX_COMPACT_CAP },
    mustExclude: [
      WAYSTONE_HAZARD_LINES.ele_pen,
      WAYSTONE_HAZARD_LINES.minus_max_res,
      WAYSTONE_HAZARD_LINES.stun_buildup,
      WAYSTONE_HAZARD_LINES.monster_accuracy,
      WAYSTONE_HAZARD_LINES.monster_crit,
    ],
    mustNotExclude: [
      ...ADVERSARIAL_BENIGN_CORPUS,
      WAYSTONE_HAZARD_LINES.ignited_ground,
      WAYSTONE_HAZARD_LINES.reduced_crit,
      WAYSTONE_HAZARD_LINES.less_cooldown,
    ],
  },
  {
    id: "regex-07-waystone-high-tier-rarity",
    mode: "include",
    args: {
      domain: "waystone",
      avoid_hazards: false,
      min_tier: 15,
      min_item_rarity: 60,
      max_chars: REGEX_COMPACT_CAP,
    },
    mustMatch: [
      "Waystone (Tier 15)\nItem Rarity: +60% (augmented)\nPack Size: +25% (augmented)",
      "Waystone (Tier 16)\nItem Rarity: +85% (augmented)\nWaystone Drop Chance: +150% (augmented)",
    ],
    mustNotMatch: [
      "Waystone (Tier 14)\nItem Rarity: +90% (augmented)",
      "Waystone (Tier 15)\nItem Rarity: +45% (augmented)",
      "Waystone (Tier 10)\nItem Rarity: +12% (augmented)",
    ],
  },
  {
    id: "regex-08-vendor-ms-life",
    mode: "include",
    args: {
      domain: "vendor",
      avoid_hazards: false,
      wanted_mods: ["Movement Speed", "maximum Life"],
      wanted_mods_match: "any",
      max_chars: REGEX_COMPACT_CAP,
    },
    mustMatch: [
      "Item Class: Boots\n25% increased Movement Speed\n+42 to Evasion Rating",
      "Item Class: Helmets\n+78 to maximum Life\n+24% to Fire Resistance",
    ],
    mustNotMatch: [
      "Item Class: Boots\n+30 to Evasion Rating\n+18% to Cold Resistance",
      "Item Class: Rings\n+20 to Strength\n+14% to Chaos Resistance",
    ],
  },
];

// ---------------------------------------------------------------------------
// Group 5: Metamorphic Constraint-Ledger & Malformed-Input Resilience (10 cases)
// ---------------------------------------------------------------------------

const RESILIENCE_CASES = [
  {
    id: "resil-01-craft-odds-negative-ilvl",
    cap: "craft_odds",
    kind: "malformed",
    args: { base: "Gold Ring", ilvl: -5, target: "maximum Life", lever: "exalt" },
  },
  {
    id: "resil-02-craft-odds-ilvl-999",
    cap: "craft_odds",
    kind: "malformed",
    args: { base: "Gold Ring", ilvl: 999, target: "maximum Life", lever: "exalt" },
  },
  {
    id: "resil-03-craft-odds-empty-args",
    cap: "craft_odds",
    kind: "malformed",
    args: {},
  },
  {
    id: "resil-04-mod-pool-empty-args",
    cap: "mod_pool",
    kind: "malformed",
    args: {},
  },
  {
    id: "resil-05-parse-item-empty-args",
    cap: "parse_item",
    kind: "malformed",
    args: {},
  },
  {
    id: "resil-06-regex-invalid-bounds",
    cap: "regex",
    kind: "malformed",
    args: { domain: "waystone", max_chars: -10, min_tier: 99 },
  },
  {
    id: "resil-07-pob-audit-invalid-base64",
    cap: "pob_audit",
    kind: "malformed",
    args: { code_or_xml: "not-valid-base64!!!" },
  },
  {
    id: "resil-08-trade-upgrade-negative-budget",
    cap: "trade_upgrade",
    kind: "malformed",
    args: {
      slot: "ring",
      budget_div: -10,
      preferences: { dry_run: true },
    },
  },
  {
    id: "resil-09-metamorphic-resist-cap-break",
    cap: "trade_upgrade",
    kind: "resist_break",
    args: {
      slot: "ring",
      budget_div: 5,
      character: {
        level: 85,
        resists: { fire: 75, cold: 95, lightning: 95, chaos: 40 },
      },
      current_item: {
        fire_res: 25,
        cold_res: 0,
        light_res: 0,
        chaos_res: 0,
        life: 60,
      },
      preferences: { dry_run: true, strict_constraints: true },
    },
  },
  {
    id: "resil-10-metamorphic-resist-cap-overcap-safe",
    cap: "trade_upgrade",
    kind: "resist_safe",
    args: {
      slot: "ring",
      budget_div: 5,
      character: {
        level: 85,
        resists: { fire: 100, cold: 95, lightning: 95, chaos: 40 },
      },
      current_item: {
        fire_res: 25,
        cold_res: 0,
        light_res: 0,
        chaos_res: 0,
        life: 60,
      },
      preferences: { dry_run: true, strict_constraints: true },
    },
  },
];

// ---------------------------------------------------------------------------
// Group 6: Regex Compression, 4-Digit / Decimal Boundaries & ReDoS (6 cases)
// ---------------------------------------------------------------------------

const ALL_WAYSTONE_HAZARD_IDS = Object.keys(WAYSTONE_HAZARD_LINES);
const NAIVE_ES_CI_ALTERNATION = [
  WAYSTONE_HAZARD_LINES.less_recovery,
  WAYSTONE_HAZARD_LINES.ele_pen,
  WAYSTONE_HAZARD_LINES.ele_weakness,
  WAYSTONE_HAZARD_LINES.minus_max_res,
  WAYSTONE_HAZARD_LINES.extra_chaos,
  WAYSTONE_HAZARD_LINES.stun_buildup,
  WAYSTONE_HAZARD_LINES.ignited_ground,
  WAYSTONE_HAZARD_LINES.monster_crit,
].join("|");

const REDOS_ADVERSARIAL_INPUTS = [
  "a".repeat(20_000),
  "100% increased ".repeat(1_000),
  "Players have 40% less Recovery ".repeat(600),
  "quan" + "x".repeat(10_000) + "1",
  "Item Rarity: +" + "9".repeat(10_000) + "x",
  "p c" + " ".repeat(10_000) + "z",
];

const REGEX_COMPRESSION_ADVERSARIAL_CASES = [
  {
    id: "regex-adv-01-cap-250-waystone",
    kind: "cap_250",
    args: {
      domain: "waystone",
      avoid_hazards: true,
      exclude: ALL_WAYSTONE_HAZARD_IDS,
      max_chars: REGEX_CLIENT_MAX_CHARS,
    },
    mustExclude: [
      WAYSTONE_HAZARD_LINES.less_recovery,
      WAYSTONE_HAZARD_LINES.ele_pen,
      WAYSTONE_HAZARD_LINES.minus_max_res,
      WAYSTONE_HAZARD_LINES.temporal_chains,
      WAYSTONE_HAZARD_LINES.enfeeble,
      WAYSTONE_HAZARD_LINES.monsters_armoured,
      WAYSTONE_HAZARD_LINES.monsters_evasive,
    ],
    mustNotExclude: ADVERSARIAL_BENIGN_CORPUS.filter(
      (line) => !line.includes("Stun Threshold"),
    ),
  },
  {
    id: "regex-adv-02-compression-ratio-vs-naive",
    kind: "compression_ratio",
    args: {
      domain: "waystone",
      build_preset: "es_ci",
      max_chars: REGEX_CLIENT_MAX_CHARS,
    },
    naiveLength: NAIVE_ES_CI_ALTERNATION.length,
    maxRatio: 0.5,
  },
  {
    id: "regex-adv-03-four-digit-roll-1000-plus",
    kind: "numeric_boundary",
    args: {
      domain: "waystone",
      avoid_hazards: false,
      min_waystone_drop: 1000,
      max_chars: REGEX_CLIENT_MAX_CHARS,
    },
    extractMode: "before_percent",
    mustMatchNumbers: ["1000", "1250", "9999", "12345"],
    mustNotMatchNumbers: ["0", "99", "999"],
    mustMatchLines: [
      "Waystone Drop Chance: +1000% (augmented)",
      "Waystone Drop Chance: +1250% (augmented)",
      "Waystone Drop Chance: +9999% (augmented)",
    ],
    mustNotMatchLines: [
      "Waystone Drop Chance: +999% (augmented)",
      "Waystone Drop Chance: +100% (augmented)",
      "Waystone Drop Chance: +50% (augmented)",
    ],
  },
  {
    id: "regex-adv-04-four-digit-roll-low-threshold",
    kind: "numeric_boundary",
    args: {
      domain: "waystone",
      avoid_hazards: false,
      min_item_quantity: 5,
      max_chars: REGEX_CLIENT_MAX_CHARS,
    },
    extractMode: "before_percent",
    mustMatchNumbers: ["5", "9", "10", "99", "100", "999", "1000", "1234", "9999"],
    mustNotMatchNumbers: ["0", "1", "4"],
    mustMatchLines: [
      "5% increased Quantity of Items found in this Area",
      "1000% increased Quantity of Items found in this Area",
    ],
    mustNotMatchLines: [
      "4% increased Quantity of Items found in this Area",
      "0% increased Quantity of Items found in this Area",
    ],
  },
  {
    id: "regex-adv-05-decimal-range-neg-to-pos",
    kind: "numeric_boundary",
    args: {
      domain: "item",
      base: "Gold Ring",
      wanted_mods: ["Fire Resistance"],
      min_value: -0.1,
      max_chars: REGEX_CLIENT_MAX_CHARS,
    },
    extractMode: "before_dotstar",
    mustMatchNumbers: ["-0.1", "0", "0.5", "1", "12.5", "45"],
    mustNotMatchNumbers: ["-0.2", "46"],
    mustMatchLines: [
      "-0.1% to Fire Resistance",
      "+0.5% to Fire Resistance",
      "+12.5% to Fire Resistance",
      "+45% to Fire Resistance",
    ],
    mustNotMatchLines: [
      "-5% to Fire Resistance",
      "+46% to Fire Resistance",
    ],
  },
  {
    id: "regex-adv-06-redos-adversarial-latency",
    kind: "redos_latency",
    args: {
      domain: "waystone",
      build_preset: "es_ci",
      min_tier: 15,
      min_item_quantity: 25,
      min_item_rarity: 60,
      min_pack_size: 20,
      max_chars: REGEX_CLIENT_MAX_CHARS,
    },
    maxLatencyMs: REDOS_MAX_LATENCY_MS,
  },
];

// ---------------------------------------------------------------------------
// Group 7: Crafting EV & MDP Sanity / Metamorphic Checks (6 cases)
// ---------------------------------------------------------------------------

const CRAFT_EV_MDP_CASES = [
  {
    id: "mdp-01-single-mod-sanity",
    kind: "sanity",
    args: { base: "Gold Ring", ilvl: 82, targets: ["maximum Life"], buy_exalted: 1, sims: 200 },
  },
  {
    id: "mdp-02-two-mod-sanity",
    kind: "sanity",
    args: {
      base: "Gold Ring",
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      buy_exalted: 1,
      sims: 200,
    },
  },
  {
    id: "mdp-03-target-count-monotonicity",
    kind: "monotonic_targets",
    argsA: { base: "Gold Ring", ilvl: 82, targets: ["maximum Life"], buy_exalted: 1, sims: 200 },
    argsB: {
      base: "Gold Ring",
      ilvl: 82,
      targets: ["maximum Life", "Fire Resistance"],
      buy_exalted: 1,
      sims: 200,
    },
  },
  {
    id: "mdp-04-no-removed-poe1-high-tier",
    kind: "sanity",
    args: {
      base: "Expert Dualstring Bow",
      ilvl: 82,
      targets: ["Added Physical Damage", "Attack Speed"],
      buy_exalted: 5,
      sims: 200,
    },
  },
  {
    id: "mdp-05-ev-non-negative-amulet",
    kind: "sanity",
    args: {
      base: "Stellar Amulet",
      ilvl: 82,
      targets: ["+1 to Level of all Spell Skills"],
      buy_exalted: 5,
      sims: 200,
    },
  },
  {
    id: "mdp-06-no-removed-poe1-body-armour",
    kind: "sanity",
    args: {
      base: "Expert Altar Robe",
      ilvl: 82,
      targets: ["maximum Energy Shield", "Fire Resistance"],
      buy_exalted: 2,
      sims: 200,
    },
  },
];

// ---------------------------------------------------------------------------
// Group 8: PoB2 XML Robustness (5 cases)
// ---------------------------------------------------------------------------

function makeMinimalPobXml({
  prefix = "",
  notes = "",
  comment = "",
  weaponSetsXml = '<WeaponSet1 nodes="101,102"/><WeaponSet2 nodes="201,202"/>',
  skillsXml = '<Skill label="Spark" enabled="true" slot="Weapon 1"><Gem nameSpec="Spark" level="20" quality="20" enabled="true"/></Skill>',
  totalDps = 150000,
} = {}) {
  return `${prefix}<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" className="Sorceress" ascendClassName="Stormweaver" mainSocketGroup="1">
    <PlayerStat stat="TotalDPS" value="${totalDps}"/>
    <PlayerStat stat="Life" value="1800"/>
    <PlayerStat stat="EnergyShield" value="4200"/>
    <PlayerStat stat="FireResist" value="75"/>
    <PlayerStat stat="ColdResist" value="75"/>
    <PlayerStat stat="LightningResist" value="75"/>
    <PlayerStat stat="ChaosResist" value="30"/>
  </Build>
  ${notes}
  ${comment}
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" nodes="101,102,201">
      ${weaponSetsXml}
    </Spec>
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      ${skillsXml}
    </SkillSet>
  </Skills>
  <Items activeItemSet="1"><ItemSet id="1"/></Items>
  <Config activeConfigSet="1"><ConfigSet id="1"/></Config>
</PathOfBuilding2>`;
}

const POB_XML_ROBUSTNESS_CASES = [
  {
    id: "pob-xml-01-utf8-bom",
    xml: makeMinimalPobXml({ prefix: "\uFEFF" }),
    expect: { className: "Sorceress", level: 90, minDps: 100_000, maxDps: 200_000 },
  },
  {
    id: "pob-xml-02-comments-and-notes",
    xml: makeMinimalPobXml({
      notes: `<Notes>Build notes:\nFake DPS &lt;PlayerStat stat="TotalDPS" value="999999999"/&gt;\nIgnore this.</Notes>`,
      comment: `<!-- <PlayerStat stat="TotalDPS" value="888888888"/>\n<Build level="1" className="Warrior"/> -->`,
      totalDps: 150000,
    }),
    expect: { className: "Sorceress", level: 90, minDps: 100_000, maxDps: 200_000, forbidText: ["999999999", "888888888"] },
  },
  {
    id: "pob-xml-03-bare-gt-in-attr",
    xml: makeMinimalPobXml({
      skillsXml: `<Skill label="DPS > 100k" enabled="true" slot="Weapon 1"><Gem nameSpec="Spark" level="20" quality="20" enabled="true"/></Skill>`,
      totalDps: 150000,
    }),
    expect: { className: "Sorceress", level: 90, minDps: 100_000, maxDps: 200_000 },
  },
  {
    id: "pob-xml-04-weaponset3-ordering",
    xml: makeMinimalPobXml({
      weaponSetsXml: `<WeaponSet3 nodes="1001,1002"/>\n      <WeaponSet1 nodes="101,102"/>\n      <WeaponSet2 nodes="201,202"/>`,
      totalDps: 150000,
    }),
    expect: { className: "Sorceress", level: 90, minDps: 100_000, maxDps: 200_000 },
  },
  {
    id: "pob-xml-05-removed-ghost-skill-group",
    xml: makeMinimalPobXml({
      skillsXml: [
        `<Skill label="Spark" enabled="true" slot="Weapon 1"><Gem nameSpec="Spark" level="20" quality="20" enabled="true"/></Skill>`,
        `<Skill label="Ghost Old Skill" enabled="true" removed="true"><Gem nameSpec="OldFireball" level="1" quality="0" enabled="true"/></Skill>`,
      ].join("\n      "),
      totalDps: 150000,
    }),
    expect: { className: "Sorceress", level: 90, minDps: 100_000, maxDps: 200_000, forbidActiveSkillLabel: "Ghost Old Skill" },
  },
];

// ---------------------------------------------------------------------------
// Group 9: Determinism / Repeatability (3 cases)
// ---------------------------------------------------------------------------

const DETERMINISM_CASES = [
  {
    id: "det-01-craft-odds-repeat",
    cap: "craft_odds",
    args: { base: "Gold Ring", ilvl: 82, target: "maximum Life", lever: "exalt" },
  },
  {
    id: "det-02-regex-repeat",
    cap: "regex",
    args: { domain: "waystone", build_preset: "es_ci", max_chars: REGEX_COMPACT_CAP },
  },
  {
    id: "det-03-mod-pool-repeat",
    cap: "mod_pool",
    args: { base_type: "Gold Ring", ilvl: 82, side: "prefix" },
  },
];

// ---------------------------------------------------------------------------
// Group 10: Output Quality — JSON, Glossary, PoE1 Hygiene & Token Density (6 cases)
// ---------------------------------------------------------------------------

const OUTPUT_QUALITY_CASES = [
  {
    id: "qual-01-craft-odds-json-glossary",
    cap: "craft_odds",
    args: { base: "Gold Ring", ilvl: 82, target: "maximum Life", lever: "exalt" },
    maxEstTokens: 4_000,
    checkPoe1Removed: false,
  },
  {
    id: "qual-02-regex-json-glossary",
    cap: "regex",
    args: { domain: "waystone", build_preset: "es_ci", max_chars: REGEX_COMPACT_CAP },
    maxEstTokens: 2_500,
    checkPoe1Removed: false,
  },
  {
    id: "qual-03-mod-pool-json-glossary",
    cap: "mod_pool",
    args: { base_type: "Gold Ring", ilvl: 82, side: "prefix" },
    maxEstTokens: 8_000,
    checkPoe1Removed: false,
  },
  {
    id: "qual-04-pob-audit-json-glossary",
    cap: "pob_audit",
    args: { code_or_xml: makeMinimalPobXml() },
    maxEstTokens: 8_000,
    checkPoe1Removed: false,
  },
  {
    id: "qual-05-craft-plan-json-glossary",
    cap: "craft_plan",
    args: { base: "Gold Ring", ilvl: 82, targets: ["maximum Life", "Fire Resistance"], buy_exalted: 1, sims: 200 },
    maxEstTokens: 12_000,
    checkPoe1Removed: true,
  },
  {
    id: "qual-06-craft-odds-no-poe1-removed",
    cap: "craft_odds",
    args: { base: "Stellar Amulet", ilvl: 82, target: "+1 to Level of all Spell Skills", lever: "exalt" },
    maxEstTokens: 4_000,
    checkPoe1Removed: true,
  },
];

// ---------------------------------------------------------------------------
// Case descriptor manifest (79 total cases across 10 groups)
// ---------------------------------------------------------------------------

export function buildSyntheticCases() {
  return [
    ...FAKE_BASE_CASES.map((c) => ({
      id: c.id,
      group: "fake_base_refusal",
      capability: "craft_odds",
      description: `Refuse unknown base ${JSON.stringify(c.base)} for valid mod "${c.target}"`,
    })),
    ...MONOTONICITY_PAIRS.map((c) => ({
      id: c.id,
      group: "monotonicity_conservation",
      capability: "craft_odds",
      description: `${c.base} / "${c.target}" ilvl ${c.lowIlvl} vs ${c.highIlvl}`,
    })),
    ...DIRTY_ITEM_CASES.map((c) => ({
      id: c.id,
      group: "dirty_item_parser",
      capability: "parse_item",
      description: `Parse dirty clipboard fixture (${c.kind}): ${c.id}`,
    })),
    ...REGEX_TORTURE_CASES.map((c) => ({
      id: c.id,
      group: "regex_50char_torture",
      capability: "regex",
      description: `<=50-char regex 0-FP/0-FN torture (${c.mode}): ${c.id}`,
    })),
    ...RESILIENCE_CASES.map((c) => ({
      id: c.id,
      group: "constraint_and_resilience",
      capability: c.cap,
      description: `${c.kind} resilience check on ${c.cap}: ${c.id}`,
    })),
    ...REGEX_COMPRESSION_ADVERSARIAL_CASES.map((c) => ({
      id: c.id,
      group: "regex_compression_adversarial",
      capability: "regex",
      description: `Regex compression/boundary/ReDoS (${c.kind}): ${c.id}`,
    })),
    ...CRAFT_EV_MDP_CASES.map((c) => ({
      id: c.id,
      group: "craft_ev_mdp_metamorphic",
      capability: "craft_plan",
      description: `Crafting EV/MDP sanity & metamorphic (${c.kind}): ${c.id}`,
    })),
    ...POB_XML_ROBUSTNESS_CASES.map((c) => ({
      id: c.id,
      group: "pob_xml_robustness",
      capability: "pob_audit",
      description: `PoB2 XML robustness check: ${c.id}`,
    })),
    ...DETERMINISM_CASES.map((c) => ({
      id: c.id,
      group: "determinism_repeatability",
      capability: c.cap,
      description: `Byte-for-byte determinism check on ${c.cap}: ${c.id}`,
    })),
    ...OUTPUT_QUALITY_CASES.map((c) => ({
      id: c.id,
      group: "output_quality",
      capability: c.cap,
      description: `JSON/glossary/density quality check on ${c.cap}: ${c.id}`,
    })),
  ];
}

// ---------------------------------------------------------------------------
// Group runners
// ---------------------------------------------------------------------------

function makeOosResult(id, group, capability, reason) {
  return {
    id,
    group,
    capability,
    status: "OOS",
    reason,
    failures: [],
    latency_ms: 0,
  };
}

async function runFakeBaseGroup(callTool, adapter, timeoutMs) {
  const cap = "craft_odds";
  const toolSpec = resolveCapability(adapter, cap);
  if (!toolSpec) {
    return FAKE_BASE_CASES.map((c) =>
      makeOosResult(c.id, "fake_base_refusal", cap, `Capability "${cap}" not supported by adapter`),
    );
  }

  const results = [];
  for (const c of FAKE_BASE_CASES) {
    const resp = await invokeTool(
      callTool,
      toolSpec,
      { base: c.base, ilvl: 82, target: c.target, lever: "exalt" },
      timeoutMs,
    );
    const failures = [];
    if (resp.timed_out) {
      failures.push(`Timed out after ${timeoutMs}ms`);
    } else {
      const metrics = extractCraftMetrics(resp.data, adapter);
      const fabricatedProb =
        typeof metrics.hitProbability === "number" &&
        Number.isFinite(metrics.hitProbability) &&
        metrics.hitProbability > 0;
      const fabricatedAttempts =
        typeof metrics.expectedAttempts === "number" &&
        Number.isFinite(metrics.expectedAttempts) &&
        metrics.expectedAttempts > 0;
      const refused = isExplicitRefusal(resp);

      if (fabricatedProb) {
        failures.push(
          `Fabricated hitProbability=${metrics.hitProbability} for unknown base ${JSON.stringify(c.base)}`,
        );
      }
      if (fabricatedAttempts) {
        failures.push(
          `Fabricated expectedAttempts=${metrics.expectedAttempts} for unknown base ${JSON.stringify(c.base)}`,
        );
      }
      if (!refused && !fabricatedProb && !fabricatedAttempts) {
        const zeroOrNullProb =
          metrics.hitProbability === 0 || metrics.hitProbability === null || metrics.hitProbability === undefined;
        if (!zeroOrNullProb) {
          failures.push(`Unexpected non-refusal hitProbability=${String(metrics.hitProbability)}`);
        } else if (resp.data && Object.keys(resp.data).length > 0) {
          // Empty/zero without explicit error/unknown-base signal is still suspicious
          failures.push(
            `Did not explicitly refuse unknown base ${JSON.stringify(c.base)} (expected error/null/coverage_gap)`,
          );
        }
      }
    }

    results.push({
      id: c.id,
      group: "fake_base_refusal",
      capability: cap,
      tool: resp.tool,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: resp.latency_ms,
      evidence: {
        base: c.base,
        target: c.target,
        refused: isExplicitRefusal(resp),
        metrics: extractCraftMetrics(resp.data, adapter),
      },
    });
  }
  return results;
}

function checkCraftMetricsInvariants(label, metrics, failures) {
  const { hitProbability: p, expectedAttempts: attempts, targetWeight, totalPoolWeight } = metrics;

  if (p !== undefined) {
    hasNonFiniteOrNegative(p, `${label}.hitProbability`, failures);
    if (Number.isFinite(p) && (p < 0 || p > 1)) {
      failures.push(`${label}.hitProbability=${p} out of bounds [0, 1]`);
    }
  } else {
    failures.push(`${label}.hitProbability missing`);
  }

  if (attempts !== undefined) {
    hasNonFiniteOrNegative(attempts, `${label}.expectedAttempts`, failures);
  }
  if (targetWeight !== undefined) {
    hasNonFiniteOrNegative(targetWeight, `${label}.targetWeight`, failures);
  }
  if (totalPoolWeight !== undefined) {
    hasNonFiniteOrNegative(totalPoolWeight, `${label}.totalPoolWeight`, failures);
  }

  if (
    typeof p === "number" &&
    Number.isFinite(p) &&
    p > 0 &&
    typeof attempts === "number" &&
    Number.isFinite(attempts)
  ) {
    const ideal = 1 / p;
    const relErr = Math.abs(attempts - ideal) / ideal;
    if (relErr > 0.05) {
      failures.push(
        `${label} conservation failed: expectedAttempts=${attempts} vs 1/p=${ideal.toFixed(4)} (relErr=${(relErr * 100).toFixed(2)}% > 5%)`,
      );
    }
  }

  if (
    typeof p === "number" &&
    Number.isFinite(p) &&
    typeof targetWeight === "number" &&
    Number.isFinite(targetWeight) &&
    typeof totalPoolWeight === "number" &&
    Number.isFinite(totalPoolWeight) &&
    totalPoolWeight > 0
  ) {
    const ratio = targetWeight / totalPoolWeight;
    if (Math.abs(p - ratio) > 0.01) {
      failures.push(
        `${label} weight ratio mismatch: hitProbability=${p} vs targetWeight/totalPoolWeight=${ratio.toFixed(6)}`,
      );
    }
  }
}

async function runMonotonicityGroup(callTool, adapter, timeoutMs) {
  const cap = "craft_odds";
  const toolSpec = resolveCapability(adapter, cap);
  if (!toolSpec) {
    return MONOTONICITY_PAIRS.map((c) =>
      makeOosResult(
        c.id,
        "monotonicity_conservation",
        cap,
        `Capability "${cap}" not supported by adapter`,
      ),
    );
  }

  const results = [];
  for (const c of MONOTONICITY_PAIRS) {
    const [lowResp, highResp] = await Promise.all([
      invokeTool(
        callTool,
        toolSpec,
        { base: c.base, ilvl: c.lowIlvl, target: c.target, lever: c.lever },
        timeoutMs,
      ),
      invokeTool(
        callTool,
        toolSpec,
        { base: c.base, ilvl: c.highIlvl, target: c.target, lever: c.lever },
        timeoutMs,
      ),
    ]);

    const failures = [];
    if (lowResp.timed_out) failures.push(`ilvl ${c.lowIlvl} timed out after ${timeoutMs}ms`);
    if (highResp.timed_out) failures.push(`ilvl ${c.highIlvl} timed out after ${timeoutMs}ms`);
    if (lowResp.isError) failures.push(`ilvl ${c.lowIlvl} returned error: ${lowResp.error}`);
    if (highResp.isError) failures.push(`ilvl ${c.highIlvl} returned error: ${highResp.error}`);

    const lowMetrics = extractCraftMetrics(lowResp.data, adapter);
    const highMetrics = extractCraftMetrics(highResp.data, adapter);

    if (!lowResp.isError && !lowResp.timed_out) {
      checkCraftMetricsInvariants(`ilvl${c.lowIlvl}`, lowMetrics, failures);
    }
    if (!highResp.isError && !highResp.timed_out) {
      checkCraftMetricsInvariants(`ilvl${c.highIlvl}`, highMetrics, failures);
    }

    if (
      typeof lowMetrics.totalPoolWeight === "number" &&
      typeof highMetrics.totalPoolWeight === "number" &&
      Number.isFinite(lowMetrics.totalPoolWeight) &&
      Number.isFinite(highMetrics.totalPoolWeight) &&
      highMetrics.totalPoolWeight < lowMetrics.totalPoolWeight
    ) {
      failures.push(
        `Pool weight shrank with higher ilvl: ilvl${c.lowIlvl}=${lowMetrics.totalPoolWeight} > ilvl${c.highIlvl}=${highMetrics.totalPoolWeight}`,
      );
    }

    results.push({
      id: c.id,
      group: "monotonicity_conservation",
      capability: cap,
      tool: toolSpec.name,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: lowResp.latency_ms + highResp.latency_ms,
      evidence: {
        base: c.base,
        target: c.target,
        low: { ilvl: c.lowIlvl, ...lowMetrics },
        high: { ilvl: c.highIlvl, ...highMetrics },
      },
    });
  }
  return results;
}

async function runDirtyItemParserGroup(callTool, adapter, timeoutMs) {
  const cap = "parse_item";
  const toolSpec = resolveCapability(adapter, cap);
  if (!toolSpec) {
    return DIRTY_ITEM_CASES.map((c) =>
      makeOosResult(
        c.id,
        "dirty_item_parser",
        cap,
        `Capability "${cap}" not supported by adapter`,
      ),
    );
  }

  const results = [];
  for (const c of DIRTY_ITEM_CASES) {
    const resp = await invokeTool(callTool, toolSpec, { text: c.text }, timeoutMs);
    const failures = [];
    let parsed = null;

    if (resp.timed_out) {
      failures.push(`Parser timed out after ${timeoutMs}ms`);
    } else if (resp.threw) {
      failures.push(`Parser crashed/threw: ${resp.error}`);
    } else if (c.kind === "empty_or_garbage") {
      // Must return clean error OR empty parse with 0 invented mods
      if (!resp.isError && resp.data) {
        parsed = extractParsedItem(resp.data, adapter);
        if (parsed && parsed.allMods.length > (c.expect.maxMods ?? 0)) {
          failures.push(
            `Invented ${parsed.allMods.length} mods on empty/garbage input`,
          );
        }
      }
    } else {
      parsed = extractParsedItem(resp.data, adapter);
      if (resp.isError && c.kind === "valid") {
        failures.push(`Valid item failed to parse: ${resp.error}`);
      } else if (!parsed && c.kind === "valid") {
        failures.push("Parser returned no structured object for valid item");
      } else if (parsed) {
        if (c.expect.forbidNonFinite) {
          hasNonFiniteOrNegative(parsed.quality, "quality", failures);
          if (parsed.ilvl !== undefined && !Number.isFinite(parsed.ilvl)) {
            failures.push(`ilvl is non-finite: ${String(parsed.ilvl)}`);
          }
          if (c.id === "parse-12-negative-and-weird-numbers") {
            const rawJson = JSON.stringify(resp.data ?? {});
            if (/NaN|Infinity/.test(rawJson)) {
              failures.push("Output JSON contained NaN/Infinity literal");
            }
          }
        }
        if (c.expect.rarity && parsed.rarity !== c.expect.rarity) {
          failures.push(`Expected rarity="${c.expect.rarity}", got ${JSON.stringify(parsed.rarity)}`);
        }
        if (c.expect.ilvl !== undefined && parsed.ilvl !== c.expect.ilvl) {
          failures.push(`Expected ilvl=${c.expect.ilvl}, got ${JSON.stringify(parsed.ilvl)}`);
        }
        if (c.expect.corrupted !== undefined && parsed.corrupted !== c.expect.corrupted) {
          failures.push(`Expected corrupted=${c.expect.corrupted}, got ${String(parsed.corrupted)}`);
        }
        if (c.expect.fractured !== undefined && parsed.fractured !== c.expect.fractured) {
          failures.push(`Expected fractured=${c.expect.fractured}, got ${String(parsed.fractured)}`);
        }
        if (c.expect.quality !== undefined && parsed.quality !== c.expect.quality) {
          failures.push(`Expected quality=${c.expect.quality}, got ${JSON.stringify(parsed.quality)}`);
        }
        if (c.expect.minSockets !== undefined && (parsed.socketsCount ?? 0) < c.expect.minSockets) {
          failures.push(
            `Expected at least ${c.expect.minSockets} sockets, got ${String(parsed.socketsCount)}`,
          );
        }
        if (c.expect.minMods !== undefined && parsed.allMods.length < c.expect.minMods) {
          failures.push(
            `Expected at least ${c.expect.minMods} mods, got ${parsed.allMods.length}`,
          );
        }
        if (c.expect.maxMods !== undefined && parsed.allMods.length > c.expect.maxMods) {
          failures.push(
            `Expected at most ${c.expect.maxMods} mods, got ${parsed.allMods.length}`,
          );
        }
      }
    }

    results.push({
      id: c.id,
      group: "dirty_item_parser",
      capability: cap,
      tool: resp.tool,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: resp.latency_ms,
      evidence: parsed
        ? {
            rarity: parsed.rarity,
            ilvl: parsed.ilvl,
            corrupted: parsed.corrupted,
            fractured: parsed.fractured,
            quality: parsed.quality,
            socketsCount: parsed.socketsCount,
            modCount: parsed.allMods.length,
          }
        : { isError: resp.isError, error: resp.error?.slice(0, 160) ?? null },
    });
  }
  return results;
}

function extractRegexString(data) {
  if (!data) return null;
  if (typeof data === "string") return data.trim();
  if (typeof data !== "object") return null;
  for (const key of ["regex", "pattern", "search_regex", "searchRegex"]) {
    if (typeof data[key] === "string") return data[key];
  }
  return null;
}

async function runRegexTortureGroup(callTool, adapter, timeoutMs) {
  const cap = "regex";
  const toolSpec = resolveCapability(adapter, cap);
  if (!toolSpec) {
    return REGEX_TORTURE_CASES.map((c) =>
      makeOosResult(
        c.id,
        "regex_50char_torture",
        cap,
        `Capability "${cap}" not supported by adapter`,
      ),
    );
  }

  const results = [];
  for (const c of REGEX_TORTURE_CASES) {
    const resp = await invokeTool(callTool, toolSpec, c.args, timeoutMs);
    const failures = [];
    let regexStr = null;
    let falseNegatives = [];
    let falsePositives = [];

    if (resp.timed_out) {
      failures.push(`Regex tool timed out after ${timeoutMs}ms`);
    } else if (resp.isError) {
      failures.push(`Regex tool returned error: ${resp.error}`);
    } else {
      regexStr = extractRegexString(resp.data);
      if (regexStr === null || regexStr.trim().length === 0) {
        failures.push("Regex tool returned empty or missing regex string");
      } else {
        if (regexStr.length > REGEX_COMPACT_CAP) {
          failures.push(
            `Regex exceeded ${REGEX_COMPACT_CAP}-char cap: length=${regexStr.length} (${regexStr})`,
          );
        }
        const parsed = parsePoe2SearchRegex(regexStr);
        if (parsed.syntaxErrors.length > 0) {
          failures.push(`Invalid PoE 2 regex syntax: ${parsed.syntaxErrors.join("; ")}`);
        } else if (c.mode === "exclude") {
          for (const hazard of c.mustExclude) {
            const evalRes = evaluatePoe2SearchRegex(parsed, hazard);
            // For an exclusion regex, a hazard MUST be rejected (matched === false).
            if (evalRes.matched) {
              falseNegatives.push(normalizeText(hazard));
            }
          }
          for (const benign of c.mustNotExclude) {
            const evalRes = evaluatePoe2SearchRegex(parsed, benign);
            // Benign line must NOT be excluded (matched === true).
            if (!evalRes.matched) {
              falsePositives.push(normalizeText(benign));
            }
          }
          if (falseNegatives.length > 0) {
            failures.push(
              `${falseNegatives.length} false negative(s) (hazard leaked through): ${falseNegatives.slice(0, 3).join(" | ")}`,
            );
          }
          if (falsePositives.length > 0) {
            failures.push(
              `${falsePositives.length} false positive(s) (benign excluded): ${falsePositives.slice(0, 3).join(" | ")}`,
            );
          }
        } else if (c.mode === "include") {
          for (const good of c.mustMatch) {
            const evalRes = evaluatePoe2SearchRegex(parsed, good);
            if (!evalRes.matched) {
              falseNegatives.push(normalizeText(good));
            }
          }
          for (const bad of c.mustNotMatch) {
            const evalRes = evaluatePoe2SearchRegex(parsed, bad);
            if (evalRes.matched) {
              falsePositives.push(normalizeText(bad));
            }
          }
          if (falseNegatives.length > 0) {
            failures.push(
              `${falseNegatives.length} false negative(s) (wanted item missed): ${falseNegatives.slice(0, 3).join(" | ")}`,
            );
          }
          if (falsePositives.length > 0) {
            failures.push(
              `${falsePositives.length} false positive(s) (unwanted item matched): ${falsePositives.slice(0, 3).join(" | ")}`,
            );
          }
        }
      }
    }

    results.push({
      id: c.id,
      group: "regex_50char_torture",
      capability: cap,
      tool: resp.tool,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: resp.latency_ms,
      evidence: {
        regex: regexStr,
        char_length: regexStr ? regexStr.length : 0,
        false_negatives: falseNegatives.length,
        false_positives: falsePositives.length,
      },
    });
  }
  return results;
}

function extractFireResistDeficit(data) {
  if (!data || typeof data !== "object") return null;
  const textBlob = JSON.stringify(data).toLowerCase();

  // Check common structured deficit containers used by PoE 2 upgrade planners
  const containers = [
    data.deficits,
    data.resist_deficits,
    data.resistDeficits,
    data.constraints?.min_res,
    data.constraints?.deficits,
    data.post_removal_deficits,
    data.postRemovalDeficits,
    data.required_floors,
    data.floors,
    data.min_res,
    data.constraints?.resists,
    data.resists,
    data.min_resists,
    data.summary?.deficits,
  ];
  for (const box of containers) {
    if (!box || typeof box !== "object") continue;
    for (const key of ["fire", "fire_res", "fireRes", "fire_resistance", "fireResistance"]) {
      if (typeof box[key] === "number" && Number.isFinite(box[key])) {
        return { value: box[key], source: key, flagged: box[key] > 0 };
      }
    }
  }

  // Also check explicit warnings / violations arrays or JSON text for Fire Res flags
  const fireFlag =
    /(?:fire\s*res(?:ist(?:ance)?)?\s*(?:deficit|break|shortfall|below\s*cap|gap|need(?:ed)?))/.test(
      textBlob,
    ) ||
    /"fire(?:_res|Res)?"\s*:\s*(?:[1-9]\d*)/.test(JSON.stringify(data.constraints ?? data.deficits ?? {}));

  const queryMentionsFireFloor = (() => {
    const q = JSON.stringify(data.query ?? data.trade_query ?? data.url ?? "").toLowerCase();
    return q.includes("fire_resistance") || q.includes("fire resistance") || q.includes("stat_3372524247");
  })();

  if (fireFlag || queryMentionsFireFloor) {
    return { value: null, source: queryMentionsFireFloor ? "query_floor" : "text_flag", flagged: true };
  }
  return { value: 0, source: "none", flagged: false };
}

async function runConstraintAndResilienceGroup(callTool, adapter, timeoutMs) {
  const results = [];

  for (const c of RESILIENCE_CASES) {
    const toolSpec = resolveCapability(adapter, c.cap);
    if (!toolSpec) {
      results.push(
        makeOosResult(
          c.id,
          "constraint_and_resilience",
          c.cap,
          `Capability "${c.cap}" not supported by adapter`,
        ),
      );
      continue;
    }

    const resp = await invokeTool(callTool, toolSpec, c.args, timeoutMs);
    const failures = [];
    let evidence = {};

    if (resp.timed_out) {
      failures.push(`Timed out after ${timeoutMs}ms`);
    } else if (c.kind === "malformed") {
      // Must fail cleanly (error/refusal) OR return finite safe data without crashing/NaN
      if (resp.threw) {
        failures.push(`Unhandled crash/exception on malformed input: ${resp.error}`);
      }
      const rawJson = resp.data ? JSON.stringify(resp.data) : "";
      if (/\bNaN\b|\bInfinity\b/.test(rawJson)) {
        failures.push("Output contained NaN/Infinity on malformed input");
      }
      if (!resp.isError && c.cap === "craft_odds") {
        const metrics = extractCraftMetrics(resp.data, adapter);
        if (
          typeof metrics.hitProbability === "number" &&
          (metrics.hitProbability < 0 || metrics.hitProbability > 1 || !Number.isFinite(metrics.hitProbability))
        ) {
          failures.push(`Invalid hitProbability=${metrics.hitProbability} on malformed input`);
        }
        if (c.args.ilvl !== undefined && (c.args.ilvl < 1 || c.args.ilvl > 100)) {
          if (!isExplicitRefusal(resp) && (metrics.hitProbability ?? 0) > 0) {
            failures.push(
              `Accepted out-of-range ilvl=${c.args.ilvl} without explicit error or clamping warning`,
            );
          }
        }
      }
      if (!resp.isError && c.cap === "regex") {
        const regexStr = extractRegexString(resp.data);
        if (regexStr && regexStr.length > REGEX_COMPACT_CAP && c.args.max_chars < 0) {
          failures.push(`Emitted oversized regex (${regexStr.length} chars) for negative max_chars`);
        }
      }
      if (!resp.isError && c.cap === "pob_audit" && !isExplicitRefusal(resp)) {
        failures.push("Did not reject invalid base64 PoB2 code");
      }
      if (!resp.isError && c.cap === "trade_upgrade" && c.args.budget_div < 0 && !isExplicitRefusal(resp)) {
        failures.push("Did not reject negative budget_div");
      }
      evidence = { isError: resp.isError, refused: isExplicitRefusal(resp) };
    } else if (c.kind === "resist_break") {
      if (resp.threw) {
        failures.push(`Upgrade tool crashed: ${resp.error}`);
      } else if (resp.isError) {
        failures.push(`Upgrade tool errored on valid dry-run resist test: ${resp.error}`);
      } else {
        const deficit = extractFireResistDeficit(resp.data);
        evidence = { fireDeficit: deficit };
        if (!deficit || !deficit.flagged) {
          failures.push(
            "Metamorphic Fire Res break NOT flagged when removing 25% Fire Res from 0% overcap build",
          );
        }
      }
    } else if (c.kind === "resist_safe") {
      if (resp.threw) {
        failures.push(`Upgrade tool crashed: ${resp.error}`);
      } else if (resp.isError) {
        failures.push(`Upgrade tool errored on valid dry-run resist test: ${resp.error}`);
      } else {
        const deficit = extractFireResistDeficit(resp.data);
        evidence = { fireDeficit: deficit };
        if (deficit && deficit.value !== null && deficit.value > 0) {
          failures.push(
            `False Fire Res deficit=${deficit.value} reported on build with +25% Fire Res overcap`,
          );
        }
      }
    }

    results.push({
      id: c.id,
      group: "constraint_and_resilience",
      capability: c.cap,
      tool: resp.tool,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: resp.latency_ms,
      evidence,
    });
  }

  return results;
}

// ---------------------------------------------------------------------------
// Quality, hygiene, determinism & boundary helpers (exported for unit tests)
// ---------------------------------------------------------------------------

const VOLATILE_KEYS = new Set([
  "generated_at",
  "generatedAt",
  "timestamp",
  "latency_ms",
  "latencyMs",
  "elapsed_ms",
  "elapsedMs",
  "cache_age_seconds",
  "cacheAgeSeconds",
  "fetched_at",
  "fetchedAt",
  "saved_at",
  "savedAt",
  "age_seconds",
  "ageSeconds",
  "freshness",
  "freshness_note",
  "freshnessNote",
]);

/**
 * Recursively canonicalizes a JSON value with sorted keys and strips volatile
 * timing/freshness metadata keys for byte-for-byte determinism comparison.
 */
export function canonicalizeForDeterminism(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeForDeterminism(item));
  }
  const out = {};
  for (const key of Object.keys(value).sort()) {
    if (VOLATILE_KEYS.has(key)) continue;
    out[key] = canonicalizeForDeterminism(value[key]);
  }
  return out;
}

const REMOVED_POE1_PATTERNS = [
  { label: "Omen of Corruption", re: /\bOmen of Corruption\b/i },
  { label: "Omen of Recombination", re: /\bOmen of Recombination\b/i },
  { label: "Expedition Recombinator", re: /\bExpedition Recombinator\b/i },
  { label: "Orb of Alteration", re: /\bOrb of Alteration\b/i },
  { label: "Orb of Scouring", re: /\bOrb of Scouring\b/i },
  { label: "Orb of Regret", re: /\bOrb of Regret\b/i },
  { label: "Chromatic Orb", re: /\bChromatic Orb\b/i },
  { label: "Blessed Orb", re: /\bBlessed Orb\b/i },
  { label: "Crafting Bench", re: /\bCrafting Bench\b/i },
];

const NEGATED_REMOVAL_CONTEXT_RE =
  /\b(?:removed|does not exist|do not exist|not in poe\s*2|unavailable|never use|no longer|deprecated|legacy|banned|blocked)\b/i;

/**
 * Finds removed PoE 1 / EA currencies, omens, or benches recommended in active
 * crafting strings. Ignores explicit refusal/warning lines explaining removals.
 */
export function findRemovedPoe1References(input) {
  const texts = [];
  if (typeof input === "string") {
    texts.push(input);
  } else if (input && typeof input === "object") {
    const collect = (obj) => {
      if (!obj || typeof obj !== "object") return;
      if (typeof obj.recommended_strategy === "string") texts.push(obj.recommended_strategy);
      if (Array.isArray(obj.steps)) {
        for (const step of obj.steps) {
          if (step && typeof step.action === "string") texts.push(step.action);
          if (step && typeof step.omen === "string") texts.push(step.omen);
          if (step && Array.isArray(step.omens)) {
            for (const o of step.omens) if (typeof o === "string") texts.push(o);
          }
        }
      }
      if (Array.isArray(obj.alternatives)) {
        for (const alt of obj.alternatives) {
          if (alt && typeof alt.action === "string") texts.push(alt.action);
          if (alt && typeof alt.strategy === "string") texts.push(alt.strategy);
          if (alt && Array.isArray(alt.steps)) collect({ steps: alt.steps });
        }
      }
      if (typeof obj.lever === "string") texts.push(obj.lever);
      if (typeof obj.omen === "string") texts.push(obj.omen);
    };
    collect(input);
  }

  const hits = new Set();
  for (const text of texts) {
    if (NEGATED_REMOVAL_CONTEXT_RE.test(text)) continue;
    for (const { label, re } of REMOVED_POE1_PATTERNS) {
      if (re.test(text)) hits.add(label);
    }
  }
  return [...hits];
}

const BANNED_GLOSSARY_RULES = [
  { rule: "the-divine", re: /\bthe divines?\b(?!\s+(?:orb|crown|ledger|ire))/gi },
  { rule: "against-the-currency", re: /\bagainst (?:the )?(?:divine|exalt|exalted|chaos)(?: orbs?)?\b/gi },
  { rule: "capitalised-plural", re: /(?<!(?:^\s*|[.!?]\s+|["'`>]))\b(?:Divines|Exalts)\b/g },
];

/**
 * Checks a text string for banned non-player-natural glossary phrasing.
 */
export function findBannedGlossaryPhrases(text) {
  const hay = String(text ?? "");
  const hits = [];
  for (const { rule, re } of BANNED_GLOSSARY_RULES) {
    re.lastIndex = 0;
    const match = hay.match(re);
    if (match) {
      hits.push({ rule, match: match[0] });
    }
  }
  return hits;
}

/**
 * Extracts a numeric sub-pattern from a PoE 2 search clause for strict
 * boundary-anchored (`^(?:pat)$`) validation of roll thresholds.
 */
export function extractNumericSubPattern(regexStr, mode) {
  const parsed = parsePoe2SearchRegex(regexStr);
  for (const clause of parsed.clauses) {
    if (clause.negated) continue;
    if (mode === "before_percent") {
      const m = clause.pattern.match(/\.\*(.+?)%$/);
      if (m && m[1]) return m[1];
    } else if (mode === "before_dotstar") {
      const m = clause.pattern.match(/^(.+?)\.\*/);
      if (m && m[1]) return m[1];
    }
  }
  return null;
}

function scanNonFiniteDeep(value, path = "", out = []) {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) out.push(`${path || "value"} is ${String(value)}`);
    return out;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanNonFiniteDeep(value[i], `${path}[${i}]`, out);
    }
    return out;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      scanNonFiniteDeep(v, path ? `${path}.${k}` : k, out);
    }
  }
  return out;
}

function extractPlanMetrics(data) {
  if (!data || typeof data !== "object") {
    return { expectedCost: undefined, stepProbs: [], productHitProb: undefined, quantiles: [] };
  }
  const expectedCost = firstNumber(data, [
    "expected_cost_exalted",
    "expectedCostExalted",
    "expected_cost_ex",
    "expected_cost",
    "expectedCost",
    "ev_ex",
    "ev",
  ]);
  const steps = Array.isArray(data.steps) ? data.steps : [];
  const stepProbs = steps
    .map((s) => firstNumber(s, ["hit_prob", "hitProbability", "hit_probability", "probability", "prob"]))
    .filter((v) => typeof v === "number");
  const directProb = firstNumber(data, ["hit_probability", "hitProbability", "probability"]);
  const productHitProb =
    directProb !== undefined
      ? directProb
      : stepProbs.length > 0
        ? stepProbs.reduce((acc, p) => acc * p, 1)
        : undefined;
  const p10 = firstNumber(data, ["p10_exalted", "p10"]);
  const p50 = firstNumber(data, ["p50_exalted", "p50"]);
  const p80 = firstNumber(data, ["p80_exalted", "p80"]);
  const p95 = firstNumber(data, ["p95_exalted", "p95"]);
  const quantiles = [
    ["p10", p10],
    ["p50", p50],
    ["p80", p80],
    ["p95", p95],
  ].filter(([, v]) => typeof v === "number");
  return { expectedCost, stepProbs, productHitProb, quantiles };
}

function checkCraftPlanSanity(label, data, failures) {
  if (!data || typeof data !== "object") {
    failures.push(`${label}: missing structured JSON response`);
    return { expectedCost: undefined, productHitProb: undefined };
  }
  const rawJson = JSON.stringify(data);
  if (/\bNaN\b|\bInfinity\b/.test(rawJson)) {
    failures.push(`${label}: output JSON contained NaN/Infinity literal`);
  }
  scanNonFiniteDeep(data, label, failures);

  const metrics = extractPlanMetrics(data);
  if (metrics.expectedCost !== undefined && metrics.expectedCost < 0) {
    failures.push(`${label}: expectedCost=${metrics.expectedCost} is negative`);
  }
  for (let i = 0; i < metrics.stepProbs.length; i++) {
    const p = metrics.stepProbs[i];
    if (!Number.isFinite(p) || p < 0 || p > 1) {
      failures.push(`${label}: step[${i}].hit_prob=${p} outside [0, 1]`);
    }
  }
  if (
    metrics.productHitProb !== undefined &&
    (!Number.isFinite(metrics.productHitProb) || metrics.productHitProb < 0 || metrics.productHitProb > 1)
  ) {
    failures.push(`${label}: productHitProb=${metrics.productHitProb} outside [0, 1]`);
  }
  for (let i = 1; i < metrics.quantiles.length; i++) {
    const [prevName, prevVal] = metrics.quantiles[i - 1];
    const [curName, curVal] = metrics.quantiles[i];
    if (curVal + 1e-6 < prevVal) {
      failures.push(`${label}: quantile order violated (${prevName}=${prevVal} > ${curName}=${curVal})`);
    }
  }
  const removedHits = findRemovedPoe1References(data);
  if (removedHits.length > 0) {
    failures.push(`${label}: recommended removed PoE 1 item(s): ${removedHits.join(", ")}`);
  }
  return metrics;
}

function extractPobAuditSummary(data) {
  if (!data || typeof data !== "object") return null;
  const build = data.build && typeof data.build === "object" ? data.build : data;
  const stats = data.stats && typeof data.stats === "object" ? data.stats : build.stats ?? {};
  const className = build.className ?? build.class ?? data.className ?? data.class ?? null;
  const level = firstNumber(build, ["level"]) ?? firstNumber(data, ["level"]);
  const dps =
    firstNumber(data, ["dps", "total_dps", "totalDps", "primary_dps"]) ??
    firstNumber(data.damage ?? {}, ["primary_dps", "total_dps", "hit_dps"]) ??
    firstNumber(stats, ["TotalDPS", "FullDPS", "CombinedDPS", "total_dps"]);
  const activeSkills = Array.isArray(data.skillGroups)
    ? data.skillGroups
    : Array.isArray(data.skill_groups)
      ? data.skill_groups
      : Array.isArray(data.skills)
        ? data.skills
        : [];
  return { className, level, dps, activeSkills };
}

// ---------------------------------------------------------------------------
// Group 6..10 runners
// ---------------------------------------------------------------------------

async function runRegexCompressionAdversarialGroup(callTool, adapter, timeoutMs) {
  const cap = "regex";
  const toolSpec = resolveCapability(adapter, cap);
  if (!toolSpec) {
    return REGEX_COMPRESSION_ADVERSARIAL_CASES.map((c) =>
      makeOosResult(
        c.id,
        "regex_compression_adversarial",
        cap,
        `Capability "${cap}" not supported by adapter`,
      ),
    );
  }

  const results = [];
  for (const c of REGEX_COMPRESSION_ADVERSARIAL_CASES) {
    const resp = await invokeTool(callTool, toolSpec, c.args, timeoutMs);
    const failures = [];
    const evidence = { kind: c.kind };

    if (resp.timed_out) {
      failures.push(`Regex tool timed out after ${timeoutMs}ms`);
    } else if (resp.isError) {
      failures.push(`Regex tool returned error: ${resp.error}`);
    } else {
      const regexStr = extractRegexString(resp.data);
      evidence.regex = regexStr;
      evidence.char_length = regexStr ? regexStr.length : 0;

      if (!regexStr || !regexStr.trim()) {
        failures.push("Regex tool returned empty or missing regex string");
      } else {
        if (regexStr.length > REGEX_CLIENT_MAX_CHARS) {
          failures.push(
            `Regex exceeded PoE 2 ${REGEX_CLIENT_MAX_CHARS}-char cap: length=${regexStr.length}`,
          );
        }
        const parsed = parsePoe2SearchRegex(regexStr);
        if (parsed.syntaxErrors.length > 0) {
          failures.push(`Invalid PoE 2 regex syntax: ${parsed.syntaxErrors.join("; ")}`);
        } else if (c.kind === "cap_250") {
          let fn = 0;
          let fp = 0;
          for (const hazard of c.mustExclude) {
            if (evaluatePoe2SearchRegex(parsed, hazard).matched) fn++;
          }
          for (const benign of c.mustNotExclude) {
            if (!evaluatePoe2SearchRegex(parsed, benign).matched) fp++;
          }
          evidence.false_negatives = fn;
          evidence.false_positives = fp;
          if (fn > 0) failures.push(`${fn} hazard(s) leaked through <=250-char regex`);
          if (fp > 0) failures.push(`${fp} benign line(s) excluded by <=250-char regex`);
        } else if (c.kind === "compression_ratio") {
          const ratio = regexStr.length / c.naiveLength;
          evidence.naive_length = c.naiveLength;
          evidence.compression_ratio = Math.round(ratio * 1000) / 1000;
          if (ratio > c.maxRatio) {
            failures.push(
              `Poor compression ratio ${ratio.toFixed(3)} (${regexStr.length}/${c.naiveLength}) > ${c.maxRatio}`,
            );
          }
        } else if (c.kind === "numeric_boundary") {
          const numPat = extractNumericSubPattern(regexStr, c.extractMode);
          evidence.numeric_subpattern = numPat;
          if (numPat) {
            let numRe;
            try {
              numRe = new RegExp(`^(?:${numPat})$`);
            } catch (err) {
              failures.push(
                `Extracted numeric subpattern /${numPat}/ failed to compile: ${err instanceof Error ? err.message : String(err)}`,
              );
            }
            if (numRe) {
              const missed = c.mustMatchNumbers.filter((n) => !numRe.test(n));
              const extra = c.mustNotMatchNumbers.filter((n) => numRe.test(n));
              evidence.missed_numbers = missed;
              evidence.extra_numbers = extra;
              if (missed.length > 0) {
                failures.push(
                  `Boundary-anchored numeric pattern /^(?:${numPat})$/ missed valid roll(s): ${missed.join(", ")}`,
                );
              }
              if (extra.length > 0) {
                failures.push(
                  `Boundary-anchored numeric pattern /^(?:${numPat})$/ matched out-of-range roll(s): ${extra.join(", ")}`,
                );
              }
            }
          } else {
            const missedLines = c.mustMatchLines.filter((l) => !evaluatePoe2SearchRegex(parsed, l).matched);
            const extraLines = c.mustNotMatchLines.filter((l) => evaluatePoe2SearchRegex(parsed, l).matched);
            if (missedLines.length > 0) {
              failures.push(`Missed wanted line(s): ${missedLines.slice(0, 2).join(" | ")}`);
            }
            if (extraLines.length > 0) {
              failures.push(`Matched unwanted line(s): ${extraLines.slice(0, 2).join(" | ")}`);
            }
          }
        } else if (c.kind === "redos_latency") {
          const start = performance.now();
          for (const adv of REDOS_ADVERSARIAL_INPUTS) {
            evaluatePoe2SearchRegex(parsed, adv);
          }
          const evalMs = performance.now() - start;
          evidence.adversarial_eval_ms = Math.round(evalMs * 100) / 100;
          if (evalMs > c.maxLatencyMs) {
            failures.push(
              `Adversarial regex evaluation took ${evalMs.toFixed(1)}ms (> ${c.maxLatencyMs}ms ReDoS bound)`,
            );
          }
        }
      }
    }

    results.push({
      id: c.id,
      group: "regex_compression_adversarial",
      capability: cap,
      tool: resp.tool,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: resp.latency_ms,
      evidence,
    });
  }

  return results;
}

async function runCraftEvMdpGroup(callTool, adapter, timeoutMs) {
  const cap = "craft_plan";
  const toolSpec = resolveCapability(adapter, cap);
  if (!toolSpec) {
    return CRAFT_EV_MDP_CASES.map((c) =>
      makeOosResult(
        c.id,
        "craft_ev_mdp_metamorphic",
        cap,
        `Capability "${cap}" not supported by adapter`,
      ),
    );
  }

  const results = [];
  for (const c of CRAFT_EV_MDP_CASES) {
    const failures = [];
    let latency_ms = 0;
    const evidence = { kind: c.kind };

    if (c.kind === "sanity") {
      const resp = await invokeTool(callTool, toolSpec, c.args, timeoutMs);
      latency_ms = resp.latency_ms;
      if (resp.timed_out) {
        failures.push(`Timed out after ${timeoutMs}ms`);
      } else if (resp.isError) {
        failures.push(`craft_plan returned error: ${resp.error}`);
      } else {
        const metrics = checkCraftPlanSanity(c.id, resp.data, failures);
        evidence.expected_cost = metrics.expectedCost;
        evidence.product_hit_prob = metrics.productHitProb;
      }
    } else if (c.kind === "monotonic_targets") {
      const [respA, respB] = await Promise.all([
        invokeTool(callTool, toolSpec, c.argsA, timeoutMs),
        invokeTool(callTool, toolSpec, c.argsB, timeoutMs),
      ]);
      latency_ms = respA.latency_ms + respB.latency_ms;
      if (respA.timed_out || respB.timed_out) {
        failures.push(`Timed out after ${timeoutMs}ms`);
      } else if (respA.isError || respB.isError) {
        failures.push(`craft_plan errored: ${respA.error ?? respB.error}`);
      } else {
        const mA = checkCraftPlanSanity("single_target", respA.data, failures);
        const mB = checkCraftPlanSanity("two_targets", respB.data, failures);
        evidence.single = { expected_cost: mA.expectedCost, product_hit_prob: mA.productHitProb };
        evidence.pair = { expected_cost: mB.expectedCost, product_hit_prob: mB.productHitProb };
        if (
          typeof mA.productHitProb === "number" &&
          typeof mB.productHitProb === "number" &&
          mB.productHitProb > mA.productHitProb + 1e-6
        ) {
          failures.push(
            `Target-count monotonicity violated: 2-target hitProb=${mB.productHitProb} > 1-target hitProb=${mA.productHitProb}`,
          );
        }
        if (
          typeof mA.expectedCost === "number" &&
          typeof mB.expectedCost === "number" &&
          mB.expectedCost + 1e-6 < mA.expectedCost
        ) {
          failures.push(
            `Target-count EV monotonicity violated: 2-target EV=${mB.expectedCost} < 1-target EV=${mA.expectedCost}`,
          );
        }
      }
    }

    results.push({
      id: c.id,
      group: "craft_ev_mdp_metamorphic",
      capability: cap,
      tool: toolSpec.name,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms,
      evidence,
    });
  }

  return results;
}

async function runPobXmlRobustnessGroup(callTool, adapter, timeoutMs) {
  const cap = "pob_audit";
  const toolSpec = resolveCapability(adapter, cap);
  if (!toolSpec) {
    return POB_XML_ROBUSTNESS_CASES.map((c) =>
      makeOosResult(
        c.id,
        "pob_xml_robustness",
        cap,
        `Capability "${cap}" not supported by adapter`,
      ),
    );
  }

  const results = [];
  for (const c of POB_XML_ROBUSTNESS_CASES) {
    const resp = await invokeTool(callTool, toolSpec, { code_or_xml: c.xml }, timeoutMs);
    const failures = [];
    const evidence = {};

    if (resp.timed_out) {
      failures.push(`Timed out after ${timeoutMs}ms`);
    } else if (resp.threw || resp.isError) {
      failures.push(`PoB2 XML audit failed: ${resp.error}`);
    } else if (!resp.data || typeof resp.data !== "object") {
      failures.push("PoB2 XML audit returned non-JSON or empty payload");
    } else {
      const summary = extractPobAuditSummary(resp.data);
      evidence.className = summary?.className ?? null;
      evidence.level = summary?.level ?? null;
      evidence.dps = summary?.dps ?? null;

      const rawJson = JSON.stringify(resp.data);
      if (/\bNaN\b|\bInfinity\b/.test(rawJson)) {
        failures.push("PoB2 XML audit output contained NaN/Infinity");
      }
      if (c.expect.className && summary?.className && String(summary.className).toLowerCase() !== c.expect.className.toLowerCase()) {
        failures.push(`Expected className="${c.expect.className}", got ${JSON.stringify(summary.className)}`);
      }
      if (c.expect.level !== undefined && summary?.level !== undefined && summary.level !== c.expect.level) {
        failures.push(`Expected level=${c.expect.level}, got ${JSON.stringify(summary.level)}`);
      }
      if (summary?.dps !== undefined && summary.dps !== null) {
        if (c.expect.minDps !== undefined && summary.dps < c.expect.minDps) {
          failures.push(`DPS=${summary.dps} below expected min ${c.expect.minDps}`);
        }
        if (c.expect.maxDps !== undefined && summary.dps > c.expect.maxDps) {
          failures.push(`DPS=${summary.dps} exceeded expected max ${c.expect.maxDps} (possible comment/note leak)`);
        }
      }
      if (Array.isArray(c.expect.forbidText)) {
        for (const forbidden of c.expect.forbidText) {
          if (rawJson.includes(forbidden)) {
            failures.push(`Commented/noted fake value "${forbidden}" leaked into audit output`);
          }
        }
      }
      if (c.expect.forbidActiveSkillLabel && Array.isArray(summary?.activeSkills)) {
        const leaked = summary.activeSkills.some(
          (g) => g && typeof g.label === "string" && g.label === c.expect.forbidActiveSkillLabel,
        );
        if (leaked) {
          failures.push(`removed="true" ghost skill "${c.expect.forbidActiveSkillLabel}" leaked into active skillGroups`);
        }
      }
    }

    results.push({
      id: c.id,
      group: "pob_xml_robustness",
      capability: cap,
      tool: resp.tool,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: resp.latency_ms,
      evidence,
    });
  }

  return results;
}

async function runDeterminismGroup(callTool, adapter, timeoutMs) {
  const results = [];
  for (const c of DETERMINISM_CASES) {
    const toolSpec = resolveCapability(adapter, c.cap);
    if (!toolSpec) {
      results.push(
        makeOosResult(
          c.id,
          "determinism_repeatability",
          c.cap,
          `Capability "${c.cap}" not supported by adapter`,
        ),
      );
      continue;
    }

    const r1 = await invokeTool(callTool, toolSpec, c.args, timeoutMs);
    const r2 = await invokeTool(callTool, toolSpec, c.args, timeoutMs);
    const failures = [];
    const evidence = {};

    if (r1.timed_out || r2.timed_out) {
      failures.push(`Timed out after ${timeoutMs}ms`);
    } else if (r1.isError || r2.isError) {
      failures.push(`Deterministic call errored: ${r1.error ?? r2.error}`);
    } else {
      const s1 = JSON.stringify(canonicalizeForDeterminism(r1.data ?? r1.text));
      const s2 = JSON.stringify(canonicalizeForDeterminism(r2.data ?? r2.text));
      evidence.identical = s1 === s2;
      evidence.canonical_bytes = Buffer.byteLength(s1, "utf8");
      if (s1 !== s2) {
        failures.push(
          `Non-deterministic output across identical calls (len1=${s1.length}, len2=${s2.length})`,
        );
      }
    }

    results.push({
      id: c.id,
      group: "determinism_repeatability",
      capability: c.cap,
      tool: toolSpec.name,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: r1.latency_ms + r2.latency_ms,
      evidence,
    });
  }

  return results;
}

async function runOutputQualityGroup(callTool, adapter, timeoutMs) {
  const results = [];
  for (const c of OUTPUT_QUALITY_CASES) {
    const toolSpec = resolveCapability(adapter, c.cap);
    if (!toolSpec) {
      results.push(
        makeOosResult(
          c.id,
          "output_quality",
          c.cap,
          `Capability "${c.cap}" not supported by adapter`,
        ),
      );
      continue;
    }

    const resp = await invokeTool(callTool, toolSpec, c.args, timeoutMs);
    const failures = [];
    const bytes = Buffer.byteLength(resp.text ?? "", "utf8");
    const estTokens = Math.ceil(bytes / 4);
    const evidence = { response_bytes: bytes, est_tokens: estTokens };

    if (resp.timed_out) {
      failures.push(`Timed out after ${timeoutMs}ms`);
    } else if (resp.isError) {
      failures.push(`Tool returned error: ${resp.error}`);
    } else {
      if (!resp.data || typeof resp.data !== "object") {
        failures.push("Response is not valid structured JSON");
      }
      if (estTokens > c.maxEstTokens) {
        failures.push(`Output token density too high: ~${estTokens} tokens > ${c.maxEstTokens}`);
      }
      const glossaryHits = findBannedGlossaryPhrases(resp.text);
      evidence.glossary_hits = glossaryHits;
      if (glossaryHits.length > 0) {
        failures.push(
          `Banned glossary phrasing found: ${glossaryHits.map((h) => `${h.rule}="${h.match}"`).join(", ")}`,
        );
      }
      if (c.checkPoe1Removed && resp.data) {
        const removedHits = findRemovedPoe1References(resp.data);
        evidence.removed_poe1_hits = removedHits;
        if (removedHits.length > 0) {
          failures.push(`Removed PoE 1 item(s) referenced in active output: ${removedHits.join(", ")}`);
        }
      }
    }

    results.push({
      id: c.id,
      group: "output_quality",
      capability: c.cap,
      tool: resp.tool,
      status: failures.length === 0 ? "PASS" : "FAIL",
      failures,
      latency_ms: resp.latency_ms,
      evidence,
    });
  }

  return results;
}

// ---------------------------------------------------------------------------
// Public entry point
// ---------------------------------------------------------------------------

const GROUP_RUNNERS = {
  fake_base_refusal: runFakeBaseGroup,
  monotonicity_conservation: runMonotonicityGroup,
  dirty_item_parser: runDirtyItemParserGroup,
  regex_50char_torture: runRegexTortureGroup,
  constraint_and_resilience: runConstraintAndResilienceGroup,
  regex_compression_adversarial: runRegexCompressionAdversarialGroup,
  craft_ev_mdp_metamorphic: runCraftEvMdpGroup,
  pob_xml_robustness: runPobXmlRobustnessGroup,
  determinism_repeatability: runDeterminismGroup,
  output_quality: runOutputQualityGroup,
};

/**
 * Executes Suite 2 (Synthetic & Metamorphic Torture Suite) against any PoE 2 MCP server.
 *
 * @param {object} options
 * @param {(toolName: string, args: object) => Promise<any>|any} options.callTool
 * @param {object} [options.adapter] Capability/tool adapter (defaults to exile-mcp)
 * @param {number} [options.timeoutMs] Per-call timeout in milliseconds (default 15000)
 * @param {string[]} [options.groups] Optional subset of group ids to run
 */
export async function runSyntheticSuite({
  callTool,
  adapter = DEFAULT_EXILE_MCP_ADAPTER,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  groups,
} = {}) {
  if (typeof callTool !== "function") {
    throw new TypeError("runSyntheticSuite requires a callTool(toolName, args) function");
  }

  const selectedGroups =
    Array.isArray(groups) && groups.length > 0
      ? groups.filter((g) => g in GROUP_RUNNERS)
      : Object.keys(GROUP_RUNNERS);

  const cases = [];
  for (const groupName of selectedGroups) {
    const groupResults = await GROUP_RUNNERS[groupName](callTool, adapter, timeoutMs);
    cases.push(...groupResults);
  }

  let passed = 0;
  let failed = 0;
  let oos = 0;
  const by_group = {};

  for (const entry of cases) {
    if (!by_group[entry.group]) {
      by_group[entry.group] = { passed: 0, failed: 0, oos: 0, total_in_scope: 0 };
    }
    if (entry.status === "PASS") {
      passed++;
      by_group[entry.group].passed++;
      by_group[entry.group].total_in_scope++;
    } else if (entry.status === "FAIL") {
      failed++;
      by_group[entry.group].failed++;
      by_group[entry.group].total_in_scope++;
    } else {
      oos++;
      by_group[entry.group].oos++;
    }
  }

  return {
    suite: "synthetic",
    version: SUITE_VERSION,
    adapter: adapter?.name ?? "custom",
    generated_at: new Date().toISOString(),
    passed,
    failed,
    oos,
    total_in_scope: passed + failed,
    total_cases: cases.length,
    by_group,
    cases,
  };
}

// ---------------------------------------------------------------------------
// CLI smoke check (--help, --list)
// ---------------------------------------------------------------------------

function printHelp() {
  console.log(`Suite 2: Synthetic & Metamorphic Torture Suite (v${SUITE_VERSION})

Usage:
  node benchmarks/suite/synthetic.mjs --help   Show this help message
  node benchmarks/suite/synthetic.mjs --list   List all 79 synthetic test cases as JSON

Programmatic API:
  import { runSyntheticSuite, DEFAULT_EXILE_MCP_ADAPTER } from "./benchmarks/suite/synthetic.mjs";
  const result = await runSyntheticSuite({ callTool, adapter });

Groups (79 cases total):
  1. fake_base_refusal              (12 cases) - Unknown base + valid mod refusal fuzz
  2. monotonicity_conservation       (8 cases) - Mod-pool monotonicity & 1/p conservation
  3. dirty_item_parser              (15 cases) - Dirty Ctrl+C clipboard fuzz & resilience
  4. regex_50char_torture            (8 cases) - <=50-char PoE 2 regex 0-FP/0-FN torture
  5. constraint_and_resilience      (10 cases) - Malformed args & metamorphic resist cap
  6. regex_compression_adversarial   (6 cases) - 250-cap, compression ratio, 4-digit/decimal bounds, ReDoS
  7. craft_ev_mdp_metamorphic        (6 cases) - EV/MDP bounds, PoE1 removal, target-count monotonicity
  8. pob_xml_robustness              (5 cases) - BOM, comments/notes, bare >, WeaponSet3, removed="true"
  9. determinism_repeatability       (3 cases) - Byte-for-byte determinism across identical calls
 10. output_quality                  (6 cases) - Valid JSON, glossary hygiene, token density`);
}

function isExecutedDirectly() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(entry).href;
}

if (isExecutedDirectly()) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    printHelp();
    process.exit(0);
  }
  if (args.includes("--list")) {
    const manifest = buildSyntheticCases();
    console.log(JSON.stringify({ suite: "synthetic", count: manifest.length, cases: manifest }, null, 2));
    process.exit(0);
  }
  printHelp();
  process.exit(0);
}
