import type { McpToolDefinition } from "./server.js";
import { EXILE_MCP_TOOL_LONG_DESCRIPTIONS, TOOL_GUIDE_RESOURCE_URI } from "./toolNotes.js";

export type McpProfile = "core" | "full";

export const EXILE_MCP_MODULES = [
  "knowledge",
  "crafting",
  "pob",
  "trade",
  "economy",
  "filter",
  "meta",
  "memory",
] as const;

export type ExileMcpModule = (typeof EXILE_MCP_MODULES)[number];

const MODULE_DESCRIPTIONS: Record<ExileMcpModule, string> = {
  knowledge: "PoE2 1.0 mechanics, glossary rules, and copy validation",
  crafting: "Item tooltip parsing, crafting odds, MDP plans, mid-craft coaching, and step validation",
  pob: "PoB2 build audits, passive trees, spirit/rune/support optimization, boss readiness, and roadmaps",
  trade: "Trade2 search URLs, live searches, crafting base/snipe finders, upgrade searches, and currency exchange",
  economy: "Item and dump-tab pricing, profit crafting, arbitrage, farming strategies, and boss EV",
  filter: "Loot filter audits and zero-false-positive poe2.re search regex compilation",
  meta: "Server status, live meta snapshots, creator guides, hype scans, module dispatch, and feedback",
  memory: "Local player profile and session notes stored in ~/.exile-mcp/memory.json",
};

/** Ready-to-copy invocations surfaced in poe2_module list/describe so low-traffic tools stay discoverable. */
const MODULE_EXAMPLES: Partial<Record<ExileMcpModule, string[]>> = {
  filter: [
    'poe2_regex({ domain: "waystone", build_preset: "es_ci" }) — zero-false-positive in-game stash/waystone regex',
    'poe2_filter_audit({ filter_text: "@filter.filter" }) — hidden valuables + patch plan',
    'poe2_filter_restyle({ filter_text: "@filter.filter", theme: "clean_minimal" }) — heal 1.0 removed bases, restyle',
    'poe2_filter_patch({ filter_text: "@filter.filter", unhide_basetypes: ["Armourer\'s Scrap"] }) — targeted unhide patch',
    'poe2_filter_generate({ strictness: "strict", theme: "obsidian_gold" }) — generate a clean-room 1.0 filter',
  ],
};

export const CORE_TOOL_NAMES = [
  "exile-mcp_status",
  "poe2_search_knowledge",
  "poe2_craft_next",
  "poe2_craft_plan",
  "poe2_pob_audit",
  "poe2_price_item",
  "poe2_trade_search",
  "poe2_memory",
  "poe2_module",
  "poe2_craft_coach",
] as const;

const CORE_TOOL_NAME_SET = new Set<string>(CORE_TOOL_NAMES);
const MODULE_NAME_SET = new Set<string>(EXILE_MCP_MODULES);

const TOOL_MODULE_MAP: Readonly<Record<string, ExileMcpModule>> = {
  // knowledge
  poe2_explain_mechanic: "knowledge",
  poe2_search_knowledge: "knowledge",
  poe2_check_copy: "knowledge",
  poe2_entity: "knowledge",

  // crafting
  poe2_parse_item: "crafting",
  poe2_mod_pool: "crafting",
  poe2_craft_odds: "crafting",
  poe2_craft_sweetspot: "crafting",
  poe2_craft_plan: "crafting",
  poe2_craft_next: "crafting",
  poe2_craft_validate: "crafting",
  poe2_craft_coach: "crafting",

  // pob
  poe2_pob_audit: "pob",
  poe2_whatif: "pob",
  poe2_pob_tree: "pob",
  poe2_pob_spirit: "pob",
  poe2_pob_fix_gaps: "pob",
  poe2_pob_supports: "pob",
  poe2_pob_tree_next: "pob",
  poe2_anoint_plan: "pob",
  poe2_rune_compare: "pob",
  poe2_upgrade_efficiency: "pob",
  poe2_pob_weights: "pob",
  poe2_pob_compare: "pob",
  poe2_boss_readiness: "pob",
  poe2_jewel_recommend: "pob",
  poe2_pob_roadmap: "pob",
  poe2_import_build_file: "pob",
  poe2_pob_patch_impact: "pob",
  poe2_map_clear: "pob",
  poe2_explain_calc: "pob",

  // trade
  poe2_trade_url: "trade",
  poe2_trade_search: "trade",
  poe2_trade_bases: "trade",
  poe2_trade_craft_snipe: "trade",
  poe2_trade_craft_fix_snipe: "trade",
  poe2_trade_upgrade_search: "trade",
  poe2_trade_upgrade: "trade",
  poe2_trade_exchange: "trade",
  poe2_trade_joint_cart: "trade",
  poe2_trade_semi_finished: "trade",

  // economy
  poe2_boss_ev: "economy",
  poe2_farming_strategy: "economy",
  poe2_farming_kit: "economy",
  poe2_bulk_craft: "economy",
  poe2_profit_craft: "economy",
  poe2_econ_arbitrage: "economy",
  poe2_price_item: "economy",
  poe2_commander_plan: "economy",
  poe2_prices_live: "economy",
  poe2_report_outcome: "economy",
  poe2_price_batch: "economy",

  // filter
  poe2_regex: "filter",
  poe2_filter_audit: "filter",
  poe2_filter_patch: "filter",
  poe2_filter_generate: "filter",
  poe2_filter_restyle: "filter",

  // meta
  "exile-mcp_status": "meta",
  poe2_module: "meta",
  poe2_meta_snapshot: "meta",
  poe2_meta_live: "meta",
  poe2_ninja_builds: "meta",
  poe2_hype_scan: "meta",
  poe2_creator_pulse: "meta",
  poe2_build_guides: "meta",
  poe2_creators_manage: "meta",
  poe2_submit_feedback: "meta",
  poe2_client_log: "meta",

  // memory
  poe2_memory: "memory",
};

/**
 * Deterministically maps any tool name (including newly added tools) to an exile-mcp module.
 */
export function classifyToolModule(toolName: string): ExileMcpModule {
  const mapped = TOOL_MODULE_MAP[toolName];
  if (mapped) return mapped;

  const lower = toolName.trim().toLowerCase();
  if (lower.includes("memory")) return "memory";
  if (lower.includes("regex") || lower.includes("filter")) return "filter";
  if (lower.includes("trade")) return "trade";
  if (lower.includes("craft") || lower.includes("parse_item")) return "crafting";
  if (
    lower.includes("pob") ||
    lower.includes("anoint") ||
    lower.includes("rune") ||
    lower.includes("whatif") ||
    lower.includes("jewel") ||
    lower.includes("boss_readiness") ||
    lower.includes("upgrade_efficiency") ||
    lower.includes("import_build") ||
    lower.includes("map_clear") ||
    lower.includes("explain_calc")
  ) {
    return "pob";
  }
  if (
    lower.includes("price") ||
    lower.includes("econ") ||
    lower.includes("profit") ||
    lower.includes("bulk") ||
    lower.includes("boss_ev") ||
    lower.includes("farming") ||
    lower.includes("commander") ||
    lower.includes("report_outcome")
  ) {
    return "economy";
  }
  if (lower.includes("knowledge") || lower.includes("explain") || lower.includes("check_copy")) {
    return "knowledge";
  }
  return "meta";
}

export const POE2_MODULE_TOOL_DEF: McpToolDefinition = {
  name: "poe2_module",
  description:
    "List, search, describe, or call exile-mcp tools without loading every schema upfront. Actions: list (compact summaries grouped by module), search (keyword), describe (full schema and long notes for a tool or module), call (run a tool by name), batch (up to 8 calls). Read exile-mcp://tools/guide for full tool notes and routing.",
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
  inputSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ["list", "search", "describe", "call", "batch"],
        description:
          "Module operation: 'list' returns modules with tool counts and 1-line summaries; 'describe' returns full schemas for a module or single tool; 'call' invokes a named tool with args.",
      },
      module: {
        type: "string",
        enum: [...EXILE_MCP_MODULES],
        description:
          "Optional module name to filter 'list' or inspect with 'describe' (knowledge, crafting, pob, trade, economy, filter, meta, memory).",
      },
      query: { type: "string", description: "Keywords for action='search' (matched against tool name, module, and description)." },
      limit: { type: "number", description: "Max results for action='search' (default 10)." },
      tool: {
        type: "string",
        description: "Tool name for action='describe' (single tool schema) or action='call' (target tool to invoke).",
      },
      args: {
        type: "object",
        description: "JSON object of input arguments forwarded to the target tool when action='call'.",
      },
      calls: {
        type: "array",
        maxItems: 8,
        description: "For action='batch': up to 8 independent tool calls run in parallel; returns { results: [{ tool, ok, result?, error? }] }.",
        items: {
          type: "object",
          description: "A single tool invocation inside a batch request.",
          properties: {
            tool: {
              type: "string",
              description: "Target tool name to invoke inside the batch (cannot be poe2_module).",
            },
            args: {
              type: "object",
              description: "Optional JSON object of input arguments forwarded to the target tool.",
            },
          },
          required: ["tool"],
        },
      },
      compact: {
        type: "boolean",
        description: "For action='batch': when true, strips redundant ui_card, next_tools, and elicitation_hint fields from inner results.",
      },
    },
    required: ["action"],
  },
};

export interface ResolveMcpProfileOptions {
  profile?: string;
  cliArgs?: readonly string[];
  env?: NodeJS.ProcessEnv;
}

export function parseMcpProfileValue(raw: unknown, sourceLabel: string): McpProfile | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "string") {
    throw new Error(`Invalid MCP profile from ${sourceLabel}. Expected "core" or "full".`);
  }
  const normalized = raw.trim().toLowerCase();
  if (!normalized) return undefined;
  if (normalized === "core" || normalized === "full") return normalized;
  throw new Error(`Invalid MCP profile "${raw}" from ${sourceLabel}. Expected "core" or "full".`);
}

function extractProfileCliArg(cliArgs: readonly string[]): string | undefined {
  for (let i = 0; i < cliArgs.length; i++) {
    const arg = cliArgs[i]!;
    if (arg === "--") break;
    if (arg.startsWith("--profile=")) {
      const val = arg.slice("--profile=".length).trim();
      if (!val) {
        throw new Error('Missing value for --profile. Expected "core" or "full".');
      }
      return val;
    }
    if (arg === "--profile") {
      const next = cliArgs[i + 1];
      if (!next || next.startsWith("-")) {
        throw new Error('Missing value for --profile. Expected "core" or "full".');
      }
      return next;
    }
  }
  return undefined;
}

/**
 * Resolves the active MCP profile in precedence order:
 * explicit option -> --profile CLI arg -> EXILE_MCP_PROFILE env var -> default "core".
 */
export function resolveMcpProfile(opts: ResolveMcpProfileOptions = {}): McpProfile {
  const fromExplicit = parseMcpProfileValue(opts.profile, "options.profile");
  if (fromExplicit) return fromExplicit;

  const cliArgs = opts.cliArgs ?? process.argv.slice(2);
  const cliRaw = extractProfileCliArg(cliArgs);
  const fromCli = parseMcpProfileValue(cliRaw, "--profile");
  if (fromCli) return fromCli;

  const env = opts.env ?? process.env;
  const fromEnv = parseMcpProfileValue(env.EXILE_MCP_PROFILE, "EXILE_MCP_PROFILE");
  if (fromEnv) return fromEnv;

  return "core";
}

export function getExposedToolsForProfile(
  allTools: readonly McpToolDefinition[],
  profile: McpProfile,
): McpToolDefinition[] {
  if (profile === "full") {
    return [...allTools];
  }
  const byName = new Map<string, McpToolDefinition>(allTools.map((t) => [t.name, t]));
  byName.set(POE2_MODULE_TOOL_DEF.name, POE2_MODULE_TOOL_DEF);
  const coreTools: McpToolDefinition[] = [];
  for (const name of CORE_TOOL_NAMES) {
    const def = byName.get(name);
    if (def) coreTools.push(def);
  }
  return coreTools;
}

function summarizeDescription(description: string): string {
  const normalized = description.replace(/\s+/g, " ").trim();
  const sentenceEnd = normalized.search(/\.\s/);
  const first = sentenceEnd !== -1 ? normalized.slice(0, sentenceEnd + 1) : normalized;
  if (first.length <= 140) return first;
  return `${first.slice(0, 137)}...`;
}

/** Compact parameter hint: names with a trailing `*` when required. */
function compactParams(tool: McpToolDefinition): string[] {
  const schema = tool.inputSchema as { properties?: Record<string, unknown>; required?: string[] };
  const req = new Set(schema.required ?? []);
  return Object.keys(schema.properties ?? {}).map((k) => (req.has(k) ? `${k}*` : k));
}

export function parseModuleName(raw: unknown): ExileMcpModule {
  const value = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (MODULE_NAME_SET.has(value)) {
    return value as ExileMcpModule;
  }
  throw new Error(`Unknown module "${String(raw ?? "")}". Valid modules: ${EXILE_MCP_MODULES.join(", ")}.`);
}

export function buildModuleListPayload(allTools: readonly McpToolDefinition[], profile: McpProfile, moduleFilter?: unknown) {
  const filterModule = moduleFilter !== undefined && moduleFilter !== "" ? parseModuleName(moduleFilter) : null;
  const grouped = new Map<ExileMcpModule, McpToolDefinition[]>();
  for (const mod of EXILE_MCP_MODULES) {
    grouped.set(mod, []);
  }
  for (const tool of allTools) {
    const mod = classifyToolModule(tool.name);
    grouped.get(mod)!.push(tool);
  }

  const targetModules = filterModule ? [filterModule] : EXILE_MCP_MODULES;
  const modules = targetModules.map((mod) => {
    const tools = grouped.get(mod)!;
    const examples = MODULE_EXAMPLES[mod];
    return {
      module: mod,
      description: MODULE_DESCRIPTIONS[mod],
      ...(examples ? { examples } : {}),
      tool_count: tools.length,
      tools: tools.map((t) => ({
        name: t.name,
        summary: summarizeDescription(t.description),
        core: CORE_TOOL_NAME_SET.has(t.name),
        params: compactParams(t),
      })),
    };
  });

  return {
    action: "list",
    profile,
    total_tools: allTools.length,
    guide_resource: TOOL_GUIDE_RESOURCE_URI,
    modules,
  };
}

export function buildModuleDescribePayload(
  allTools: readonly McpToolDefinition[],
  params: { module?: unknown; tool?: unknown },
) {
  const toolName = typeof params.tool === "string" ? params.tool.trim() : "";
  if (toolName) {
    const found =
      toolName === POE2_MODULE_TOOL_DEF.name
        ? POE2_MODULE_TOOL_DEF
        : allTools.find((t) => t.name === toolName);
    if (!found) {
      throw new Error(`Unknown tool "${toolName}". Call poe2_module({ action: "list" }) to see available tools.`);
    }
    const longDescription = EXILE_MCP_TOOL_LONG_DESCRIPTIONS[found.name];
    return {
      action: "describe",
      module: classifyToolModule(found.name),
      tool: found.name,
      definition: found,
      ...(longDescription ? { long_description: longDescription } : {}),
      tools: [found],
    };
  }

  if (params.module !== undefined && params.module !== "") {
    const mod = parseModuleName(params.module);
    const moduleTools = allTools.filter((t) => classifyToolModule(t.name) === mod);
    const examples = MODULE_EXAMPLES[mod];
    return {
      action: "describe",
      module: mod,
      description: MODULE_DESCRIPTIONS[mod],
      ...(examples ? { examples } : {}),
      tool_count: moduleTools.length,
      tools: moduleTools,
    };
  }

  throw new Error('For action="describe", provide either "tool" or "module".');
}

export function buildModuleSearchPayload(allTools: readonly McpToolDefinition[], query: string, limit = 10) {
  const tokens = String(query ?? "")
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter(Boolean);
  const max = Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : 10;
  const scored = allTools.map((t) => {
    const name = t.name.toLowerCase();
    const mod = classifyToolModule(t.name);
    const desc = t.description.toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (name.includes(tok)) score += 4;
      if (mod.includes(tok)) score += 2;
      if (desc.includes(tok)) score += 1;
    }
    return { name: t.name, module: mod, score, summary: summarizeDescription(t.description), params: compactParams(t) };
  });
  const matches = scored
    .filter((m) => m.score > 0)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
    .slice(0, max);
  return { action: "search", query, total_tools: allTools.length, matches };
}