import { compactAnnotations } from "./profile.js";
import { MCP_TASKS_EXTENSION_ID } from "./tasks.js";
import { TOOL_GUIDE_RESOURCE_URI } from "./toolNotes.js";
import { MCP_APP_MIME_TYPE, MCP_UI_RESOURCES } from "./uiCards.js";
import {
  EXILE_MCP_STATUS_INPUT_SCHEMA,
  POE2_ANOINT_PLAN_INPUT_SCHEMA,
  POE2_BOSS_EV_INPUT_SCHEMA,
  POE2_BOSS_READINESS_INPUT_SCHEMA,
  POE2_BUILD_GUIDES_INPUT_SCHEMA,
  POE2_BULK_CRAFT_INPUT_SCHEMA,
  POE2_CHECK_COPY_INPUT_SCHEMA,
  POE2_CLIENT_LOG_INPUT_SCHEMA,
  POE2_COMMANDER_PLAN_INPUT_SCHEMA,
  POE2_CRAFT_COACH_INPUT_SCHEMA,
  POE2_CRAFT_NEXT_INPUT_SCHEMA,
  POE2_CRAFT_ODDS_INPUT_SCHEMA,
  POE2_CRAFT_PLAN_INPUT_SCHEMA,
  POE2_CRAFT_SWEETSPOT_INPUT_SCHEMA,
  POE2_CRAFT_VALIDATE_INPUT_SCHEMA,
  POE2_CREATOR_PULSE_INPUT_SCHEMA,
  POE2_CREATORS_MANAGE_INPUT_SCHEMA,
  POE2_ECON_ARBITRAGE_INPUT_SCHEMA,
  POE2_ENTITY_INPUT_SCHEMA,
  POE2_EXPLAIN_CALC_INPUT_SCHEMA,
  POE2_EXPLAIN_MECHANIC_INPUT_SCHEMA,
  POE2_FARMING_KIT_INPUT_SCHEMA,
  POE2_FARMING_STRATEGY_INPUT_SCHEMA,
  POE2_FILTER_AUDIT_INPUT_SCHEMA,
  POE2_FILTER_GENERATE_INPUT_SCHEMA,
  POE2_FILTER_PATCH_INPUT_SCHEMA,
  POE2_FILTER_RESTYLE_INPUT_SCHEMA,
  POE2_GUIDE_IMPORT_INPUT_SCHEMA,
  POE2_HYPE_SCAN_INPUT_SCHEMA,
  POE2_IMPORT_BUILD_FILE_INPUT_SCHEMA,
  POE2_JEWEL_RECOMMEND_INPUT_SCHEMA,
  POE2_MAP_CLEAR_INPUT_SCHEMA,
  POE2_MEMORY_INPUT_SCHEMA,
  POE2_META_LIVE_INPUT_SCHEMA,
  POE2_META_SNAPSHOT_INPUT_SCHEMA,
  POE2_MOD_POOL_INPUT_SCHEMA,
  POE2_NINJA_BUILDS_INPUT_SCHEMA,
  POE2_PARSE_ITEM_INPUT_SCHEMA,
  POE2_POB_AUDIT_INPUT_SCHEMA,
  POE2_POB_COMPARE_INPUT_SCHEMA,
  POE2_POB_DIFF_INPUT_SCHEMA,
  POE2_POB_FIX_GAPS_INPUT_SCHEMA,
  POE2_POB_MUTATE_INPUT_SCHEMA,
  POE2_POB_PATCH_IMPACT_INPUT_SCHEMA,
  POE2_POB_PEER_DIFF_INPUT_SCHEMA,
  POE2_POB_ROADMAP_INPUT_SCHEMA,
  POE2_POB_SPIRIT_INPUT_SCHEMA,
  POE2_POB_SUPPORTS_INPUT_SCHEMA,
  POE2_POB_TREE_BUILD_INPUT_SCHEMA,
  POE2_POB_TREE_INPUT_SCHEMA,
  POE2_POB_TREE_NEXT_INPUT_SCHEMA,
  POE2_POB_WEIGHTS_INPUT_SCHEMA,
  POE2_PRICE_BATCH_INPUT_SCHEMA,
  POE2_PRICE_ITEM_INPUT_SCHEMA,
  POE2_PRICES_LIVE_INPUT_SCHEMA,
  POE2_PROFIT_CRAFT_INPUT_SCHEMA,
  POE2_REGEX_INPUT_SCHEMA,
  POE2_REPORT_OUTCOME_INPUT_SCHEMA,
  POE2_RUNE_COMPARE_INPUT_SCHEMA,
  POE2_SEARCH_KNOWLEDGE_INPUT_SCHEMA,
  POE2_SUBMIT_FEEDBACK_INPUT_SCHEMA,
  POE2_TRADE_BASES_INPUT_SCHEMA,
  POE2_TRADE_CRAFT_FIX_SNIPE_INPUT_SCHEMA,
  POE2_TRADE_CRAFT_SNIPE_INPUT_SCHEMA,
  POE2_TRADE_EXCHANGE_INPUT_SCHEMA,
  POE2_TRADE_JOINT_CART_INPUT_SCHEMA,
  POE2_TRADE_SEARCH_INPUT_SCHEMA,
  POE2_TRADE_SEMI_FINISHED_INPUT_SCHEMA,
  POE2_TRADE_UPGRADE_INPUT_SCHEMA,
  POE2_TRADE_UPGRADE_SEARCH_INPUT_SCHEMA,
  POE2_TRADE_URL_INPUT_SCHEMA,
  POE2_UPGRADE_EFFICIENCY_INPUT_SCHEMA,
  POE2_WHATIF_INPUT_SCHEMA,
} from "./zodSchemas.js";

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface McpToolDefinition {
  name: string;
  title?: string;
  description: string;
  annotations: McpToolAnnotations;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: readonly string[];
  };
}

export const TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES = {
  min_modifiers: { type: "integer", description: "Min mods" },
  max_modifiers: { type: "integer", description: "Max mods" },
  min_waystone_tier: { type: "integer", description: "Min tier" },
  max_waystone_tier: { type: "integer", description: "Max tier" },
  min_monster_rarity: { type: "number", description: "Min rar%" },
  max_monster_rarity: { type: "number", description: "Max rar%" },
  min_monster_effectiveness: {
    type: "number",
    description: "Min eff%",
  },
  max_monster_effectiveness: {
    type: "number",
    description: "Max eff%",
  },
  min_pack_size: { type: "number", description: "Min pack%" },
  max_pack_size: { type: "number", description: "Max pack%" },
  min_waystone_iir: { type: "number", description: "Min IIR%" },
  max_waystone_iir: { type: "number", description: "Max IIR%" },
  min_revives: { type: "integer", description: "Min rev" },
  max_revives: { type: "integer", description: "Max rev" },
  min_waystone_drop: { type: "number", description: "Min drop%" },
  max_waystone_drop: { type: "number", description: "Max drop%" },
  min_unidentified_tier: { type: "integer", description: "Min unid" },
  max_unidentified_tier: { type: "integer", description: "Max unid" },
  min_gem_level: { type: "integer", description: "Min lvl" },
  max_gem_level: { type: "integer", description: "Max lvl" },
  min_gem_sockets: { type: "integer", description: "Min sock" },
  max_gem_sockets: { type: "integer", description: "Max sock" },
  min_area_level: { type: "integer", description: "Min area" },
  max_area_level: { type: "integer", description: "Max area" },
  min_stack_size: { type: "integer", description: "Min stack" },
  max_stack_size: { type: "integer", description: "Max stack" },
  identified: { type: "boolean", description: "ID'd" },
  crafted: { type: "boolean", description: "Crafted" },
  mutated: { type: "boolean", description: "Mutated" },
  min_sanctum_gold: { type: "integer", description: "Min water" },
} as const;

const TRADE2_MAP_FILTERS_SCHEMA_PROPERTY = {
  type: "object",
  description: "Map/gem/misc",
  properties: TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES,
} as const;

const RAW_EXILE_MCP_TOOLS = [
  {
    name: "exile-mcp_status",
    description:
      "Report exile-mcp version, patch, tools, memory, and Trade2 rate-limit stats.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: EXILE_MCP_STATUS_INPUT_SCHEMA,
  },
  {
    name: "poe2_regex",
    description:
      "Compile 0-FP PoE2 stash, vendor, or waystone regex.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_REGEX_INPUT_SCHEMA,
  },
  {
    name: "poe2_explain_mechanic",
    description:
      "Look up PoE2 1.0 mechanics and anti-hallucination rules.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_EXPLAIN_MECHANIC_INPUT_SCHEMA,
  },
  {
    name: "poe2_search_knowledge",
    description:
      "Search PoE2 1.0 mechanics and crafting facts.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_SEARCH_KNOWLEDGE_INPUT_SCHEMA,
  },
  {
    name: "poe2_parse_item",
    description:
      "Parse a PoE2 Ctrl+C item tooltip into JSON.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_PARSE_ITEM_INPUT_SCHEMA,
  },
  {
    name: "poe2_mod_pool",
    description:
      "Inspect bundled PoE2 1.0 mod tiers and weights.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_MOD_POOL_INPUT_SCHEMA,
  },
  {
    name: "poe2_craft_odds",
    description:
      "Compute PoE2 orb, omen, and catalyst hit odds.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_CRAFT_ODDS_INPUT_SCHEMA,
  },
  {
    name: "poe2_craft_sweetspot",
    description:
      "Find peak ilvl before mod-pool dilution occurs.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_CRAFT_SWEETSPOT_INPUT_SCHEMA,
  },
  {
    name: "poe2_craft_plan",
    description:
      "Plan MDP crafting with provisional Forgemarks for Castle Treasury Reforging.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_CRAFT_PLAN_INPUT_SCHEMA,
  },
  {
    name: "poe2_craft_next",
    description:
      "Advise next mid-craft step for a Ctrl+C item.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_CRAFT_NEXT_INPUT_SCHEMA,
  },
  {
    name: "poe2_craft_coach",
    description:
      "Validated mid-craft coach for a Ctrl+C item.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_CRAFT_COACH_INPUT_SCHEMA,
  },
  {
    name: "poe2_craft_validate",
    description:
      "Validate an ordered PoE2 crafting sequence.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_CRAFT_VALIDATE_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_audit",
    description:
      "Audit PoB2 for DPS, EHP, and bottlenecks.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_AUDIT_INPUT_SCHEMA,
  },
  {
    name: "poe2_whatif",
    description:
      "Run headless PoB2 what-if edits or export XML.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_WHATIF_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_tree",
    description:
      "Decode PoB2 tree, pathfind, or check jewel radii.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_TREE_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_spirit",
    description:
      "Optimize PoE2 Spirit reservation and breakpoints.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_SPIRIT_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_fix_gaps",
    description:
      "Fix resist and attribute gaps with Runes.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_POB_FIX_GAPS_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_supports",
    description:
      "Rank legal PoE2 supports with Lineage caps.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_SUPPORTS_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_tree_next",
    description:
      "Rank nearby PoB2 passives by DPS/EHP per point.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_TREE_NEXT_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_tree_build",
    description:
      "Build a legal PoE2 1.0 passive tree from targets.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_POB_TREE_BUILD_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_peer_diff",
    description:
      "Diff PoB2 vs peers and YouTube guide PoB links for consensus.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_PEER_DIFF_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_mutate",
    description:
      "Mutate PoB2 XML atomically (tree, gems, gear).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    inputSchema: POE2_POB_MUTATE_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_diff",
    description:
      "Diff two PoB2 builds (tree, skills, gear, config).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_POB_DIFF_INPUT_SCHEMA,
  },
  {
    name: "poe2_anoint_plan",
    description:
      "Rank Amulet anoints by DPS/EHP and Emotion cost.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_ANOINT_PLAN_INPUT_SCHEMA,
  },
  {
    name: "poe2_rune_compare",
    description:
      "Compare Runes, Soul Cores, and Idols for sockets.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_RUNE_COMPARE_INPUT_SCHEMA,
  },
  {
    name: "poe2_upgrade_efficiency",
    description:
      "Rank multi-slot upgrades by DPS/EHP per div.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_UPGRADE_EFFICIENCY_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_weights",
    description:
      "Compute stat weights via PoB2 perturbations.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_WEIGHTS_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_compare",
    description:
      "Diff two PoB2 builds (DPS, EHP, gear, respec).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_COMPARE_INPUT_SCHEMA,
  },
  {
    name: "poe2_boss_ev",
    description:
      "Compare boss entry cost vs static drop EV.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_BOSS_EV_INPUT_SCHEMA,
  },
  {
    name: "poe2_boss_readiness",
    description:
      "Estimate pinnacle boss TTK and readiness.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_BOSS_READINESS_INPUT_SCHEMA,
  },
  {
    name: "poe2_farming_strategy",
    description:
      "Rank Atlas farming strategies (static estimates).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_FARMING_STRATEGY_INPUT_SCHEMA,
  },
  {
    name: "poe2_farming_kit",
    description:
      "Generate Atlas kit with Trade2 URLs and regex.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_FARMING_KIT_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_url",
    description:
      "Build an offline PoE2 Trade2 search link.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_TRADE_URL_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_search",
    description:
      "Run a live PoE2 Trade2 search with listings.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_TRADE_SEARCH_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_bases",
    description:
      "Find PoE2 crafting bases with sweetspot ilvl.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_TRADE_BASES_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_craft_snipe",
    description:
      "Snipe PoE2 rares with open affix slots now.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_TRADE_CRAFT_SNIPE_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_craft_fix_snipe",
    description:
      "Snipe fixable PoE2 rares for quick repair.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_TRADE_CRAFT_FIX_SNIPE_INPUT_SCHEMA,
  },
  {
    name: "poe2_bulk_craft",
    description:
      "Plan white-base bulk PoE2 crafting EV math.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_BULK_CRAFT_INPUT_SCHEMA,
  },
  {
    name: "poe2_profit_craft",
    description:
      "Scan meta archetypes for PoE2 profit crafts.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_PROFIT_CRAFT_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_upgrade_search",
    description:
      "Find Trade2 upgrades from character stats.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_TRADE_UPGRADE_SEARCH_INPUT_SCHEMA,
  },
  {
    name: "poe2_meta_snapshot",
    description:
      "Save or query local poe.ninja peer snapshots.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_META_SNAPSHOT_INPUT_SCHEMA,
  },
  {
    name: "poe2_jewel_recommend",
    description:
      "Audit jewels and suggest PoE2 1.0 upgrades.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_JEWEL_RECOMMEND_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_upgrade",
    description:
      "Find PoB2-aware Trade2 single-slot upgrades.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_TRADE_UPGRADE_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_exchange",
    description: "Build offline PoE2 Currency Exchange URL.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_TRADE_EXCHANGE_INPUT_SCHEMA,
  },
  {
    name: "poe2_econ_arbitrage",
    description: "Scan Exchange spreads by ex per 10k Gold.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_ECON_ARBITRAGE_INPUT_SCHEMA,
  },
  {
    name: "poe2_price_item",
    description:
      "Price an item via Trade2 comps or heuristic.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_PRICE_ITEM_INPUT_SCHEMA,
  },
  {
    name: "poe2_commander_plan",
    description:
      "Plan Commander dispatch (provisional heuristic ROI).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_COMMANDER_PLAN_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_roadmap",
    description:
      "Plan Pareto upgrades across div budget tiers.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_ROADMAP_INPUT_SCHEMA,
  },
  {
    name: "poe2_meta_live",
    description:
      "Fetch live poe.ninja meta and top builds.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_META_LIVE_INPUT_SCHEMA,
  },
  {
    name: "poe2_prices_live",
    description:
      "Fetch live poe2scout PoE2 currency prices.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_PRICES_LIVE_INPUT_SCHEMA,
  },
  {
    name: "poe2_hype_scan",
    description:
      "Scan Reddit, feeds, and transcripts for hype.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_HYPE_SCAN_INPUT_SCHEMA,
  },
  {
    name: "poe2_creator_pulse",
    description:
      "Scan YouTube RSS feeds for creator uploads.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_CREATOR_PULSE_INPUT_SCHEMA,
  },
  {
    name: "poe2_build_guides",
    description:
      "Search indexed builds and creator guides.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_BUILD_GUIDES_INPUT_SCHEMA,
  },
  {
    name: "poe2_guide_import",
    description:
      "Import YouTube or Mobalytics guide variants.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_GUIDE_IMPORT_INPUT_SCHEMA,
  },
  {
    name: "poe2_creators_manage",
    description:
      "List, add, or remove tracked creator feeds.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_CREATORS_MANAGE_INPUT_SCHEMA,
  },
  {
    name: "poe2_check_copy",
    description:
      "Lint PoE2 copy against 1.0 glossary rules.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_CHECK_COPY_INPUT_SCHEMA,
  },
  {
    name: "poe2_report_outcome",
    description:
      "Report confirmed sale to calibrate pricing.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_REPORT_OUTCOME_INPUT_SCHEMA,
  },
  {
    name: "poe2_import_build_file",
    description:
      "Parse or save .build JSON or .zip bundles.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_IMPORT_BUILD_FILE_INPUT_SCHEMA,
  },
  {
    name: "poe2_filter_audit",
    description:
      "Audit a .filter file for hidden valuables.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_FILTER_AUDIT_INPUT_SCHEMA,
  },
  {
    name: "poe2_filter_patch",
    description:
      "Patch a .filter to unhide bases or tiers.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_FILTER_PATCH_INPUT_SCHEMA,
  },
  {
    name: "poe2_price_batch",
    description:
      "Batch price-check up to 25 pasted PoE2 items.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_PRICE_BATCH_INPUT_SCHEMA,
  },
  {
    name: "poe2_submit_feedback",
    description:
      "Send sanitized bug or data feedback report.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_SUBMIT_FEEDBACK_INPUT_SCHEMA,
  },
  {
    name: "poe2_memory",
    description:
      "Manage player profile, notes, crafts, and constraints.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: POE2_MEMORY_INPUT_SCHEMA,
  },
  {
    name: "poe2_ninja_builds",
    description:
      "Query local poe.ninja SQLite build database.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: POE2_NINJA_BUILDS_INPUT_SCHEMA,
  },
  {
    name: "poe2_pob_patch_impact",
    description:
      "Check PoB2 for 1.0.1 changes and removals.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_POB_PATCH_IMPACT_INPUT_SCHEMA,
  },
  {
    name: "poe2_map_clear",
    description:
      "Simulate Waystone clear safety, TTK, and mods.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_MAP_CLEAR_INPUT_SCHEMA,
  },
  {
    name: "poe2_explain_calc",
    description:
      "Break down a PoB2 stat from all build sources.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_EXPLAIN_CALC_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_joint_cart",
    description:
      "Optimize multi-slot upgrade carts in budget.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_TRADE_JOINT_CART_INPUT_SCHEMA,
  },
  {
    name: "poe2_trade_semi_finished",
    description:
      "Compare finished vs semi-finished craft EV.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_TRADE_SEMI_FINISHED_INPUT_SCHEMA,
  },
  {
    name: "poe2_filter_generate",
    description:
      "Generate a PoE2 1.0.1 .filter with theme.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_FILTER_GENERATE_INPUT_SCHEMA,
  },
  {
    name: "poe2_filter_restyle",
    description:
      "Heal removed bases and restyle a .filter.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: POE2_FILTER_RESTYLE_INPUT_SCHEMA,
  },
  {
    name: "poe2_client_log",
    description:
      "Parse Client.txt events and session state.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: POE2_CLIENT_LOG_INPUT_SCHEMA,
  },
  {
    name: "poe2_entity",
    description: "Look up bundled 1.0 entities, mods, or areas.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: POE2_ENTITY_INPUT_SCHEMA,
  },
] as const satisfies readonly McpToolDefinition[];

export const EXILE_MCP_TOOL_TITLES = {
  "exile-mcp_status": "Status",
  poe2_regex: "Search Regex",
  poe2_explain_mechanic: "Explain Mechanic",
  poe2_search_knowledge: "Search Knowledge",
  poe2_parse_item: "Parse Item",
  poe2_mod_pool: "Mod Pool",
  poe2_craft_odds: "Craft Odds",
  poe2_craft_sweetspot: "iLvl Sweetspot",
  poe2_craft_plan: "Craft Plan",
  poe2_craft_next: "Next Craft Step",
  poe2_craft_coach: "Craft Coach",
  poe2_craft_validate: "Validate Craft",
  poe2_pob_audit: "Audit PoB2",
  poe2_whatif: "PoB2 What-If",
  poe2_pob_tree: "PoB2 Tree",
  poe2_pob_spirit: "Spirit Solver",
  poe2_pob_fix_gaps: "Fix Gaps",
  poe2_pob_supports: "Rank Supports",
  poe2_pob_tree_next: "Next Passives",
  poe2_pob_tree_build: "Build Tree",
  poe2_pob_peer_diff: "Peer Diff",
  poe2_pob_mutate: "Mutate PoB2 XML",
  poe2_pob_diff: "Diff PoB2 Builds",
  poe2_anoint_plan: "Amulet Anoint",
  poe2_rune_compare: "Compare Runes",
  poe2_upgrade_efficiency: "Upgrade Efficiency",
  poe2_pob_weights: "Stat Weights",
  poe2_pob_compare: "Compare PoB2",
  poe2_boss_ev: "Boss EV",
  poe2_boss_readiness: "Boss Readiness",
  poe2_farming_strategy: "Farming Strategies",
  poe2_farming_kit: "Farming Kit",
  poe2_trade_url: "Trade2 URL",
  poe2_trade_search: "Trade2 Search",
  poe2_trade_bases: "Crafting Bases",
  poe2_trade_craft_snipe: "Open-Affix Snipe",
  poe2_trade_craft_fix_snipe: "Fixable Snipe",
  poe2_bulk_craft: "Bulk Craft",
  poe2_profit_craft: "Profit Crafts",
  poe2_trade_upgrade_search: "Upgrade Search",
  poe2_meta_snapshot: "Meta Snapshot",
  poe2_jewel_recommend: "Recommend Jewels",
  poe2_trade_upgrade: "PoB2 Slot Upgrade",
  poe2_trade_exchange: "Exchange URL",
  poe2_econ_arbitrage: "Exchange Arbitrage",
  poe2_price_item: "Price Item",
  poe2_commander_plan: "Commander Plan",
  poe2_pob_roadmap: "Upgrade Roadmap",
  poe2_meta_live: "Live Meta",
  poe2_prices_live: "Live Prices",
  poe2_hype_scan: "Hype Scan",
  poe2_creator_pulse: "Creator Pulse",
  poe2_build_guides: "Build Guides",
  poe2_guide_import: "Import Guide",
  poe2_creators_manage: "Manage Creators",
  poe2_check_copy: "Check Copy",
  poe2_report_outcome: "Report Sale",
  poe2_import_build_file: "Import Build",
  poe2_filter_audit: "Audit Filter",
  poe2_filter_patch: "Patch Filter",
  poe2_price_batch: "Batch Price",
  poe2_submit_feedback: "Submit Feedback",
  poe2_memory: "Player Memory",
  poe2_ninja_builds: "Ninja Builds",
  poe2_pob_patch_impact: "Patch Impact",
  poe2_map_clear: "Map Clear",
  poe2_explain_calc: "Explain Calc",
  poe2_trade_joint_cart: "Joint Cart",
  poe2_trade_semi_finished: "Semi-Finished EV",
  poe2_filter_generate: "Generate Filter",
  poe2_filter_restyle: "Restyle Filter",
  poe2_client_log: "Client Log",
  poe2_entity: "Lookup Entity",
} as const satisfies Record<(typeof RAW_EXILE_MCP_TOOLS)[number]["name"], string>;

export const EXILE_MCP_TOOLS: readonly McpToolDefinition[] = RAW_EXILE_MCP_TOOLS.map((tool) => ({
  ...tool,
  title: EXILE_MCP_TOOL_TITLES[tool.name],
  annotations: compactAnnotations(tool.annotations),
}));

export const EXILE_MCP_RESOURCES = [
  {
    uri: "exile-mcp://mechanics/1.0",
    name: "PoE2 1.0 Mechanics Reference",
    description: "Authoritative Path of Exile 2 (1.0) combat, defence, crafting, and class/ascendancy reference.",
    mimeType: "application/json",
  },
  {
    uri: "exile-mcp://rules/anti-hallucination",
    name: "PoE2 Anti-Hallucination Rules",
    description: "Critical PoE1 vs PoE2 differences that prevent invalid build or crafting advice.",
    mimeType: "text/markdown",
  },
  {
    uri: "exile-mcp://glossary",
    name: "PoE2 Player-Natural Glossary Rules",
    description: "Player-natural currency, crafting, and trade copy conventions for PoE2.",
    mimeType: "application/json",
  },
  {
    uri: "exile-mcp://waystone-hazards",
    name: "PoE2 Waystone Hazard & Benign Mod Pool",
    description: "Curated Waystone explicit mod pool used for 0-false-positive regex compilation.",
    mimeType: "application/json",
  },
  {
    uri: "exile-mcp://mod-pools",
    name: "Bundled PoE2 Mod Pool Classes",
    description: "Item classes and base types included in exile-mcp's bundled offline mod-pool database.",
    mimeType: "application/json",
  },
  {
    uri: "exile-mcp://builds/1.0",
    name: "Bundled PoE2 1.0 Build Index",
    description: "Structured PoE2 1.0 build index (ascendancy, main skill, key bases, desired mods, and creator links; hot-updated via exile-mcp update-data).",
    mimeType: "application/json",
  },
  {
    uri: "exile-mcp://memory/profile",
    name: "Local PoE2 Player Memory Profile",
    description: "100% local player profile and saved notes (~/.exile-mcp/memory.json) for league, PoB path, filter path, budget, goals, and preferences.",
    mimeType: "application/json",
  },
  {
    uri: "exile-mcp://memory/context",
    name: "Active Player Memory Context",
    description: "Compact secret-scrubbed summary of the active player profile, crafts, upgrades, and notes for session startup.",
    mimeType: "text/plain",
  },
  {
    uri: "exile-mcp://overlay/tablet-tab",
    name: "Live Tablet Stash Tab Snapshot (GeForce NOW & Local)",
    description: "Latest evaluated Precursor Tablet stash tab snapshot (prices, Alch/Aug/Regal/Exalt verdicts, and Forgemaster's Bench 3-to-1 triple groups with grid coordinates) persisted by the exile-mcp overlay.",
    mimeType: "application/json",
  },
  {
    uri: TOOL_GUIDE_RESOURCE_URI,
    name: "Exile MCP Tool Guide",
    description: "Long-form tool notes and routing guidance moved out of tools/list so every tool description stays under 350 characters.",
    mimeType: "application/json",
  },
  ...MCP_UI_RESOURCES,
] as const;

export const EXILE_MCP_RESOURCE_TEMPLATES = [
  {
    uriTemplate: "exile-mcp://mod-pool/{base}",
    name: "Mod Pool by Base",
    description: "PoE 2 1.0 mod pool weights and tier ilvls for a base item or class",
    mimeType: "application/json",
  },
  {
    uriTemplate: "exile-mcp://entity/{kind}/{query}",
    name: "PoE 2 Entity Lookup",
    description: "Lookup a PoE 2 1.0 gem, unique, notable, ascendancy, boss, or spectre",
    mimeType: "application/json",
  },
  {
    uriTemplate: "exile-mcp://mechanic/{topic}",
    name: "PoE 2 Mechanic Rule Card",
    description: "Authoritative PoE 2 1.0 mechanic rule card and PoE 1 trap guard",
    mimeType: "application/json",
  },
] as const;

export type McpResourceDefinition = (typeof EXILE_MCP_RESOURCES)[number];
export type McpResourceTemplateDefinition = (typeof EXILE_MCP_RESOURCE_TEMPLATES)[number];

export const MCP_LIST_CACHE_TTL_MS = 300_000;
export const MCP_LIST_CACHE_SCOPE = "public" as const;
export const MCP_LIST_RESULT_TYPE = "complete" as const;

export const SERVER_CAPABILITIES = {
  tools: {},
  resources: {},
  prompts: {},
  completions: {},
  extensions: {
    [MCP_TASKS_EXTENSION_ID]: {
      list: {},
      cancel: {},
      requests: { tools: { call: {} } },
    },
    "io.modelcontextprotocol/ui": {
      mimeTypes: [MCP_APP_MIME_TYPE],
    },
  },
} as const;

export const SERVER_INSTRUCTIONS =
  "Use exile-mcp for PoE2 1.0 pricing, crafting, PoB2 math, and Trade2 URLs (copy ?q= verbatim). Verify mechanics; if unconfirmed, say it is unverified. Verify-Before-Recommend: check poe2_whatif invariant_regressions and respect poe2_memory active_constraints before tree/gem/gear swaps. Core exposes 70 tools via poe2_module. Call poe2_memory({ action: 'get' }) at start. Mention update_available once. Guides: exile-mcp://rules/anti-hallucination and exile-mcp://tools/guide. Report gaps via poe2_submit_feedback.";

export const COMPLETION_LIMIT = 20;
export const PROMPT_COMPLETION_VALUES: Readonly<Record<string, readonly string[]>> = {
  stage: ["campaign", "early_maps", "mid_maps", "endgame", "pinnacle"],
  budget: ["low", "medium", "high", "mirror"],
  strictness: ["regular", "semi_strict", "strict", "very_strict", "uber_strict"],
  theme: ["dark", "classic", "gold", "high_contrast", "neon"],
};
export const RESOURCE_ENTITY_KINDS: readonly string[] = [
  "gem",
  "unique",
  "notable",
  "ascendancy",
  "boss",
  "spectre",
  "keyword",
  "area",
  "anoint",
];

export function decodeUriSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return null;
  }
}

export function buildCompletionResult(candidates: readonly string[], rawValue: string) {
  const prefix = rawValue.trim().toLowerCase();
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const item of candidates) {
    if (seen.has(item)) continue;
    seen.add(item);
    if (!prefix || item.toLowerCase().startsWith(prefix)) {
      matches.push(item);
    }
  }
  return {
    completion: {
      values: matches.slice(0, COMPLETION_LIMIT),
      total: matches.length,
      hasMore: matches.length > COMPLETION_LIMIT,
    },
  };
}

export const EXILE_MCP_PROMPTS = [
  {
    name: "plan-craft",
    description: "Find ilvl sweetspot, compute MDP crafting plan with quantiles/bailout, and compare against trade buy price.",
    arguments: [
      { name: "base", description: "Item base or class (e.g. Breach Ring, Siphoning Wand, Rings)", required: true },
      { name: "targets", description: "Comma-separated target mods (e.g. T1 maximum Life, T1 Fire Resistance)", required: true },
      { name: "ilvl", description: "Item level (default 82)", required: false },
      { name: "buy_exalted", description: "Comparable trade buy price in ex (optional)", required: false },
    ],
  },
  {
    name: "mid-craft-coach",
    description: "Parse a Ctrl+C PoE2 item tooltip, inspect open prefix/suffix slots, and advise the next collateral-safe Omen/Exalt step.",
    arguments: [
      { name: "item_text", description: "Raw Ctrl+C PoE2 item tooltip", required: true },
      { name: "targets", description: "Comma-separated target mods", required: true },
      { name: "buy_exalted", description: "Comparable trade buy price in ex (optional)", required: false },
    ],
  },
  {
    name: "audit-build",
    description: "Run a Pinnacle Boss dewatering audit, legal support check, resistance/rune gap solve, and Spirit knapsack on a PoB2 build.",
    arguments: [
      { name: "code_or_xml", description: "PoB2 export code, XML, or pobb.in URL", required: true },
    ],
  },
  {
    name: "waystone-regex",
    description: "Compile a verified 0-false-positive PoE2 waystone or stash search regex within the client character limit.",
    arguments: [
      { name: "archetypes", description: "Comma-separated archetypes (es_ci, mana_heavy, leech, crit, evasion)", required: false },
      { name: "max_chars", description: "Character budget (50 compact or 250 client max)", required: false },
    ],
  },
  {
    name: "league-start-plan",
    description: "Rank PoE2 1.0 Atlas farming strategies and Pinnacle boss EV for a league stage and budget.",
    arguments: [
      { name: "stage", description: "league_start, mid, or endgame", required: false },
      { name: "budget", description: "low, mid, or high", required: false },
    ],
  },
  {
    name: "hype-breakout-scan",
    description: "Scan community breakout chatter (Reddit + optional local transcripts) and cross-check against live poe.ninja meta and poe2scout prices.",
    arguments: [
      { name: "query", description: "Skill, unique, or ascendancy to investigate", required: false },
      { name: "transcript_dir", description: "Optional path to local creator transcripts", required: false },
    ],
  },
] as const;

export type McpPromptDefinition = (typeof EXILE_MCP_PROMPTS)[number];

export const ANTI_HALLUCINATION_MARKDOWN = `# PoE2 1.0 Anti-Hallucination Rules

1. **Block Cap**: PoE2 caps Block Chance at **50%** by default (NOT 75% like PoE1) and unifies Attack + Spell Block. Deflection is Evasion's parallel 40% hit-reduction stat.
2. **Energy Shield & Chaos**: Chaos hits deal **2x damage to Energy Shield** (they do NOT bypass ES). Poison and Bleed DoT bypass ES, while **Chaos Inoculation (CI)** grants immunity to Chaos and Bleeding.
3. **Crafting Tiers**: **T1 is ALWAYS the best tier** in PoE2.
4. **Removed PoE1 Crafting Levers**: PoE2 has NO Orb of Scouring, NO Orb of Alteration, NO Crafting Bench (no metacrafts), NO Fossils/Resonators, and NO Harvest Reforge.
5. **Tiered Currency, Fracturing & Omens**: Greater Transmute/Aug = lvl 44; Perfect Transmute/Aug = lvl 70; Greater Regal/Chaos/Exalt = lvl 35; Perfect Regal/Chaos/Exalt = lvl 50. Fracturing Orb requires a Rare with **4+ fracturable mods** (Desecrated mods cannot be Fractured and do not count toward the 4; no 1-in-3 Desecrate trick). Omens (\`Whittling\`, \`Sinistral/Dextral Exaltation\`, \`Greater Exaltation\`, \`Sinistral/Dextral Erasure\`, \`Crystallisation\` which also applies to Alloys) replace metacrafts; \`Omen of Chaotic Rarity\`, \`Quantity\`, \`Monsters\`, and \`Effectiveness\` are no longer obtainable.
6. **Spell Gem Levels, Conversion & Quality**: \`+Level of Spell Skills\` on Staves (\`+4\` all / \`+5\` specific), Wands (\`+3\` all / \`+4\` specific), and Foci (\`+1\` all) are **Prefixes** (use \`Omen of Sinistral Exaltation\`, not Dextral), and spell/elemental damage prefixes grant \`more\` damage. Single-step conversion scales ONLY with the **final** damage type. Item Quality is a local **MORE** multiplier capped at **50%** (was 40%); \`Essence of the Breach\` adds \`+20% to Maximum Quality\` as a Fractured mod.
7. **Ailments, Crit, Jewels, Charms & Roster**: Bleed is **30% pre-mitigation Physical hit damage / 8s on Monsters**; Poison is **4s** (+ Necrotic Poison); Ignite is **5s**; Exposure is **-30%**; Withered is **5% increased Damage over Time taken**; Volatility is removed; max **6 Charm slots**. Weapon Crit is local \`% increased Critical Hit Chance\`; Gloves gained Crit Chance and lost Crit Damage Bonus; Jewels lost Crit Chance, Bleed/Poison on hit, Blind, Daze, and Incision. Standard tiered Support Gems can be reused across different skills on any class/ascendancy (no duplicate support or same-family tiers on the same skill; +5 Str/Dex/Int requirement per socketed Red/Green/Blue support; **Lineage Supports** remain 1 copy per character). Core Atlas is **75 points**; League Pinnacle Bosses grant **3 Atlas points** (Expedition unchanged). Roster has **10 classes / 27 ascendancies** (Duelist: Knight, Master at Arms; Shadow: Assassin, Infiltrator; Shields split into Tower Shields, Crest Shields, Targes). Avoid deprecated "Expert ..." base prefixes.
`;

export const ALLOWED_MCP_PROTOCOL_VERSIONS = new Set([
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);

export function renderPrompt(name: string, args: Record<string, unknown>): { description: string; text: string } | null {
  const str = (k: string, fallback = "") => (typeof args[k] === "string" ? args[k]!.trim() : fallback);
  switch (name) {
    case "plan-craft":
      return {
        description: "Plan an optimal PoE2 1.0.0 craft with ilvl sweetspot, MDP cost quantiles, and Trade2 comparison.",
        text: [
          `Plan a PoE2 1.0.0 craft for base="${str("base", "Rings")}" at ilvl=${str("ilvl", "82")} targeting [${str("targets", "T1 maximum Life, T1 Fire Resistance")}]${str("buy_exalted") ? ` with market buy price ${str("buy_exalted")} ex` : ""}.`,
          "Follow these steps strictly:",
          "1. Call `poe2_craft_sweetspot` to check if a lower item level avoids mod-pool dilution.",
          "2. Call `poe2_craft_plan` to compute Bellman SSP MDP steps, p10/p50/p80/p95 cost in ex, bailout threshold, and CRAFT vs BUY verdict (note any `include_forgemarks` steps are provisional pre-launch placeholders for Castle Treasury Reforging).",
          "3. Call `poe2_trade_url` to build a zero-cost Trade2 search link for the base and finished comp.",
          "4. Enforce 1.0.0 crafting rules: Fracturing Orb needs 4+ fracturable mods (Desecrated mods cannot be Fractured or counted), `+Level of Spell Skills` on Staves/Wands/Foci are Prefixes (use `Omen of Sinistral Exaltation`), hard item Quality cap is 50%, and `poe2_check_copy` passes player-natural PoE2 terms (e.g. ex, div, Orb of Annulment).",
        ].join("\n"),
      };
    case "mid-craft-coach":
      return {
        description: "Analyze a Ctrl+C PoE2 item and recommend the safest next 1.0.0 crafting action.",
        text: [
          `Coach the player on this mid-craft item (PoE2 1.0.0):\n\n${str("item_text", "(paste Ctrl+C item)")}\n\nTargets: ${str("targets", "T1 maximum Life")}${str("buy_exalted") ? ` (buy price ${str("buy_exalted")} ex)` : ""}.`,
          "1. Call `poe2_parse_item` to verify rarity, ilvl, open prefixes/suffixes, and fractured/desecrated mods.",
          "2. Call `poe2_craft_next` to evaluate collateral-safe Omen/Exalt/Whittling moves and sunk-cost bailout (remember `+Level of Spell Skills` on Staves/Wands/Foci are now Prefixes so target with `Omen of Sinistral Exaltation`, `Crystallisation` also applies to Alloys, and Quality caps at 50%).",
          "3. State exact hit odds: Fracturing Orb requires 4+ fracturable mods (Desecrated mods cannot be Fractured and do not count), never recommend removed PoE1 levers (Scouring, Alteration, Crafting Bench, Fossils) or unobtainable Ritual Omens (`Omen of Chaotic Rarity`, `Quantity`, `Monsters`, `Effectiveness`).",
        ].join("\n"),
      };
    case "audit-build":
      return {
        description: "Perform a PoE2 1.0.0 Pinnacle Boss dewatering audit and bottleneck fix plan on a PoB2 build.",
        text: [
          `Audit this PoB2 build against PoE2 1.0.0 rules: ${str("code_or_xml", "(provide PoB2 code, XML, or pobb.in URL)")}`,
          "1. Call `poe2_pob_audit` (and `poe2_pob_tree` for full Notable/Keystone/Jewel Socket breakdown) to uncover inflated PoB-warrior config flags and top-5 bottlenecks (verify 50% block cap, 2x Chaos damage to ES, max 6 Charm slots, local `% increased Critical Hit Chance` on Weapons, Crit Chance on Gloves with no Crit Damage Bonus, and Jewel exclusions for Crit Chance, Bleed/Poison on hit, Blind, Daze, and Incision).",
          "2. Call `poe2_pob_supports` (optionally with `skill_name` for secondary skills like Herald of Ice or Snipe) to check for same-skill/same-family support conflicts, Lineage Support 1-copy-per-character violations, and top legal Tier 1-5 / Lineage upgrades (note Volatility is removed; Herald of Ice's explosion cannot freeze so Elemental Focus is optimal unless using Polcirkeln or Herald of Thunder shock-chaining; Ascendancy/weapon-granted skills cannot take Jeweller's Orbs).",
          "3. Call `poe2_pob_fix_gaps` using the audited resistances and `poe2_pob_spirit` for Spirit reservation breakpoints.",
        ].join("\n"),
      };
    case "waystone-regex":
      return {
        description: "Compile a verified 0-false-positive Waystone search regex.",
        text: [
          `Compile a PoE2 Waystone regex for archetypes=[${str("archetypes", "es_ci")}] with max_chars=${str("max_chars", "50")}.`,
          "1. Call `poe2_regex` with `domain: \"waystone\"`, `avoid_hazards: true`, and the requested archetypes/char limit.",
          "2. Confirm `false_positives === 0` and `within_client_limit === true`, and never hand-edit the returned regex.",
        ].join("\n"),
      };
    case "league-start-plan":
      return {
        description: "Rank PoE2 1.0 league-start or endgame Atlas strategies and boss EV.",
        text: [
          `Recommend PoE2 1.0 farming strategies for stage="${str("stage", "league_start")}" and budget="${str("budget", "low")}" (75-point Core Atlas tree; League Pinnacle Bosses grant 3 Atlas points, Expedition unchanged).`,
          "1. Call `poe2_farming_strategy` filtered by stage and budget (if recommending `poe2_commander_plan`, disclose it uses a provisional pre-launch heuristic ROI model).",
          "2. Call `poe2_boss_ev` and `poe2_prices_live` if current Pinnacle entry/chase prices are relevant.",
          "3. Ensure all currency copy uses player-natural units (ex, div, chaos, ex per div) via `poe2_check_copy`.",
        ].join("\n"),
      };
    case "hype-breakout-scan":
      return {
        description: "Scan Reddit and optional local creator transcripts, then verify against live meta/prices.",
        text: [
          `Investigate PoE2 breakout signals${str("query") ? ` for "${str("query")}"` : ""}${str("transcript_dir") ? ` including transcripts in "${str("transcript_dir")}"` : ""}.`,
          "1. Call `poe2_hype_scan` to gather community/transcript signals.",
          "2. Call `poe2_meta_live` (poe.ninja) and `poe2_prices_live` (poe2scout) to verify whether ladder share and prices back up the hype.",
          "3. Call out any inflated PoB claims and link Trade2 searches via `poe2_trade_url`.",
        ].join("\n"),
      };
    default:
      return null;
  }
}
