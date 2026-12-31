/**
 * Next-tool hints (H5): attach one or two concrete follow-up calls to errors
 * and empty results so clients recover without a second reasoning round-trip.
 *
 * Hints are additive: they never replace the original error text or payload
 * fields, and they are only attached when the client did not already receive
 * `next_tools` from the tool itself (e.g. poe2_module forwarding).
 */

export interface NextToolHint {
  tool: string;
  hint: string;
}

export interface NextToolHintOptions {
  isError?: boolean;
  errorText?: string;
}

interface NextToolHintRule {
  /** True when a structured payload came back empty (or fell back to a weaker method). */
  isEmpty?: (payload: Record<string, unknown>) => boolean;
  /** Follow-up calls for that empty payload. */
  emptyHints?: readonly NextToolHint[];
  /** Dynamic follow-up calls for non-empty structured results. */
  resultHints?: (payload: Record<string, unknown>) => NextToolHint[];
  /** Optional predicate on the error message; omit to match any error. */
  onError?: (message: string) => boolean;
  /** Follow-up calls when the tool errored. */
  errorHints?: readonly NextToolHint[];
}

function isEmptyArray(payload: Record<string, unknown>, key: string): boolean {
  const value = payload[key];
  return Array.isArray(value) && value.length === 0;
}

function isZero(payload: Record<string, unknown>, key: string): boolean {
  return typeof payload[key] === "number" && payload[key] === 0;
}

function isNull(payload: Record<string, unknown>, key: string): boolean {
  return payload[key] === null;
}

/** Headless PoB/LuaJIT missing or unavailable: route to offline alternatives. */
const ENGINE_UNAVAILABLE = /(calc engine|POB_ENGINE_URL|EXILE_MCP_POB_SRC|LUAJIT|pob engine|not configured|unavailable)/i;

export const NEXT_TOOL_HINT_RULES: Readonly<Record<string, NextToolHintRule>> = {
  // ---- knowledge -------------------------------------------------------
  poe2_search_knowledge: {
    isEmpty: (p) => isEmptyArray(p, "results"),
    emptyHints: [
      { tool: "poe2_explain_mechanic", hint: "exact named-topic lookup" },
      { tool: "poe2_module", hint: 'search tool names with action="search"' },
    ],
    errorHints: [{ tool: "poe2_explain_mechanic", hint: "exact named-topic lookup" }],
  },
  poe2_explain_mechanic: {
    isEmpty: (p) => isNull(p, "matched"),
    emptyHints: [{ tool: "poe2_search_knowledge", hint: "broader keyword search (include_wiki adds poe2wiki.net)" }],
    errorHints: [{ tool: "poe2_search_knowledge", hint: "broader keyword search" }],
  },
  poe2_entity: {
    errorHints: [
      { tool: "poe2_search_knowledge", hint: "broader keyword search across bundled data" },
      { tool: "poe2_mod_pool", hint: "list the full mod pool for an item base" },
    ],
  },
  poe2_check_copy: {},

  // ---- crafting --------------------------------------------------------
  poe2_parse_item: {
    errorHints: [
      { tool: "poe2_craft_next", hint: "coach the pasted item" },
      { tool: "poe2_price_item", hint: "price the pasted item" },
    ],
  },
  poe2_mod_pool: {
    errorHints: [
      { tool: "poe2_search_knowledge", hint: "confirm base or item class names" },
      { tool: "poe2_craft_odds", hint: "check required ilvl for the target tiers" },
    ],
  },
  poe2_craft_odds: {
    errorHints: [
      { tool: "poe2_craft_sweetspot", hint: "pick the best ilvl first" },
      { tool: "poe2_mod_pool", hint: "verify the mod is in the pool" },
    ],
  },
  poe2_craft_sweetspot: {
    isEmpty: (p) => isNull(p, "bestIlvl"),
    emptyHints: [
      { tool: "poe2_mod_pool", hint: "check which mod tiers roll at each ilvl" },
      { tool: "poe2_craft_odds", hint: "compute odds at a fixed ilvl" },
    ],
    errorHints: [
      { tool: "poe2_mod_pool", hint: "verify the mod is in the pool" },
      { tool: "poe2_craft_odds", hint: "compute odds at a fixed ilvl" },
    ],
  },
  poe2_craft_plan: {
    errorHints: [
      { tool: "poe2_craft_odds", hint: "single-step odds" },
      { tool: "poe2_craft_next", hint: "coach an existing item" },
    ],
  },
  poe2_craft_next: {
    errorHints: [
      { tool: "poe2_craft_plan", hint: "full from-scratch plan" },
      { tool: "poe2_parse_item", hint: "inspect the parsed item fields" },
    ],
  },
  poe2_craft_coach: {
    errorHints: [
      { tool: "poe2_craft_next", hint: "coach the parsed item" },
      { tool: "poe2_craft_plan", hint: "full from-scratch plan" },
    ],
  },
  poe2_craft_validate: {
    errorHints: [
      { tool: "poe2_craft_coach", hint: "get a validated next step" },
      { tool: "poe2_craft_plan", hint: "re-plan from scratch" },
    ],
  },

  // ---- pob -------------------------------------------------------------
  poe2_pob_audit: {
    errorHints: [
      { tool: "poe2_import_build_file", hint: "parse a local .build/.zip bundle instead" },
      { tool: "poe2_build_guides", hint: "find a shareable build link" },
    ],
  },
  poe2_whatif: {
    onError: (m) => ENGINE_UNAVAILABLE.test(m),
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit without the calc engine" },
      { tool: "poe2_import_build_file", hint: "parse a local build bundle" },
    ],
  },
  poe2_pob_tree: {
    errorHints: [
      { tool: "poe2_pob_tree_next", hint: "rank next passive nodes" },
      { tool: "poe2_pob_audit", hint: "get a build audit first" },
    ],
  },
  poe2_pob_spirit: {
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit sockets and supports" },
      { tool: "poe2_pob_tree", hint: "inspect allocated notables" },
    ],
  },
  poe2_pob_fix_gaps: {
    errorHints: [
      { tool: "poe2_rune_compare", hint: "compare socketables" },
      { tool: "poe2_pob_audit", hint: "extract resist/attribute deficits first" },
    ],
  },
  poe2_pob_supports: {
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit gem sockets and supports" },
      { tool: "poe2_pob_tree", hint: "inspect the passive tree" },
    ],
  },
  poe2_pob_tree_next: {
    isEmpty: (p) => isEmptyArray(p, "candidates"),
    emptyHints: [
      { tool: "poe2_pob_tree", hint: "inspect allocated notables and sockets" },
      { tool: "poe2_pob_audit", hint: "find the baseline bottlenecks" },
    ],
    errorHints: [{ tool: "poe2_pob_tree", hint: "inspect the tree offline" }],
  },
  poe2_pob_tree_build: {
    isEmpty: (p) => isEmptyArray(p, "global_nodes"),
    emptyHints: [
      { tool: "poe2_pob_tree", hint: "verify exact target passive names or IDs" },
      { tool: "poe2_search_knowledge", hint: "look up PoE2 1.0 class/ascendancy names" },
    ],
    errorHints: [
      { tool: "poe2_pob_tree", hint: "verify target node names or numeric IDs" },
      { tool: "poe2_pob_audit", hint: "audit an existing PoB2 tree instead" },
    ],
  },
  poe2_pob_peer_diff: {
    isEmpty: (p) => isEmptyArray(p, "peers_analyzed"),
    emptyHints: [
      { tool: "poe2_pob_tree_build", hint: "build a fresh Steiner passive tree from consensus targets" },
      { tool: "poe2_whatif", hint: "verify DPS and EHP after applying swaps" },
      { tool: "poe2_trade_search", hint: "shop exact missing gear slot mods" },
    ],
    resultHints: () => [
      { tool: "poe2_pob_tree_build", hint: "build a fresh Steiner passive tree from consensus_core_targets" },
      { tool: "poe2_whatif", hint: "verify the full updated build in headless PoB2" },
      { tool: "poe2_trade_search", hint: "shop exact slot gaps on Trade2" },
    ],
    errorHints: [
      { tool: "poe2_pob_compare", hint: "diff two PoB2 builds side by side" },
      { tool: "poe2_pob_tree_build", hint: "build a fresh passive tree from target nodes" },
      { tool: "poe2_trade_search", hint: "search Trade2 for upgrade slots" },
    ],
  },
  poe2_pob_mutate: {
    errorHints: [
      { tool: "poe2_pob_diff", hint: "diff original vs mutated PoB2 XML" },
      { tool: "poe2_pob_audit", hint: "audit the source build before mutating" },
    ],
  },
  poe2_pob_diff: {
    errorHints: [
      { tool: "poe2_pob_compare", hint: "compare stats/DPS side by side" },
      { tool: "poe2_pob_audit", hint: "audit one build at a time" },
    ],
  },
  poe2_anoint_plan: {
    isEmpty: (p) => isEmptyArray(p, "recommendations"),
    emptyHints: [
      { tool: "poe2_pob_tree_next", hint: "rank next passive nodes" },
      { tool: "poe2_pob_tree", hint: "inspect allocated notables" },
    ],
    errorHints: [
      { tool: "poe2_pob_tree_next", hint: "rank next passive nodes" },
      { tool: "poe2_pob_audit", hint: "audit the build first" },
    ],
  },
  poe2_rune_compare: {
    isEmpty: (p) => isEmptyArray(p, "comparisons"),
    emptyHints: [
      { tool: "poe2_pob_fix_gaps", hint: "solve resist/attribute gaps" },
      { tool: "poe2_pob_audit", hint: "confirm socket states" },
    ],
    errorHints: [
      { tool: "poe2_pob_fix_gaps", hint: "solve resist/attribute gaps" },
      { tool: "poe2_pob_audit", hint: "confirm socket states" },
    ],
  },
  poe2_jewel_recommend: {
    isEmpty: (p) => isEmptyArray(p, "recommendations"),
    emptyHints: [
      { tool: "poe2_pob_audit", hint: "inspect equipped jewels and sockets" },
      { tool: "poe2_whatif", hint: "test a specific jewel socket swap" },
    ],
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit the build and jewel sockets first" },
      { tool: "poe2_trade_url", hint: "build a jewel Trade2 URL manually" },
    ],
  },
  poe2_upgrade_efficiency: {
    errorHints: [
      { tool: "poe2_trade_upgrade", hint: "single-slot PoB upgrade search" },
      { tool: "poe2_trade_upgrade_search", hint: "no-build slot upgrade search" },
    ],
  },
  poe2_pob_weights: {
    onError: (m) => ENGINE_UNAVAILABLE.test(m),
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit the build first" },
      { tool: "poe2_trade_upgrade", hint: "PoB-aware slot upgrade search" },
    ],
  },
  poe2_pob_compare: {
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit one build at a time" },
      { tool: "poe2_whatif", hint: "compare before/after edits on one build" },
    ],
  },
  poe2_pob_patch_impact: {
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit the build first" },
      { tool: "poe2_import_build_file", hint: "parse a local build bundle" },
    ],
  },
  poe2_pob_roadmap: {
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit the baseline build first" },
      { tool: "poe2_import_build_file", hint: "parse a local build bundle" },
    ],
  },
  poe2_import_build_file: {
    errorHints: [
      { tool: "poe2_build_guides", hint: "find a shareable build link" },
      { tool: "poe2_pob_audit", hint: "audit a pasted build code or link" },
    ],
  },
  poe2_boss_ev: {},
  poe2_boss_readiness: {
    isEmpty: (p) => p.verdict === "unknown",
    emptyHints: [
      { tool: "poe2_pob_audit", hint: "supply a PoB2 export for build stats" },
      { tool: "poe2_boss_ev", hint: "boss EV without a build" },
    ],
    errorHints: [
      { tool: "poe2_boss_ev", hint: "boss EV without a build" },
      { tool: "poe2_pob_audit", hint: "get build stats first" },
    ],
  },
  poe2_map_clear: {
    errorHints: [
      { tool: "poe2_whatif", hint: "simulate a specific defensive swap" },
      { tool: "poe2_pob_audit", hint: "get a build audit first" },
    ],
  },
  poe2_explain_calc: {
    errorHints: [
      { tool: "poe2_pob_audit", hint: "audit the build first" },
      { tool: "poe2_explain_mechanic", hint: "look up the named mechanic instead" },
    ],
  },

  // ---- trade -----------------------------------------------------------
  poe2_trade_url: {},
  poe2_trade_search: {
    isEmpty: (p) => isEmptyArray(p, "items") && p.rate_limited !== true,
    emptyHints: [
      { tool: "poe2_trade_url", hint: "rebuild or loosen the query as a zero-API link" },
      { tool: "poe2_trade_bases", hint: "search for base items instead" },
    ],
    errorHints: [
      { tool: "poe2_trade_url", hint: "build or loosen the query as a zero-API link" },
      { tool: "poe2_module", hint: 'describe("poe2_trade_search") for stat syntax' },
    ],
  },
  poe2_trade_bases: {
    isEmpty: (p) => isEmptyArray(p, "listings"),
    emptyHints: [
      { tool: "poe2_craft_sweetspot", hint: "find the best ilvl sweetspot offline" },
      { tool: "poe2_trade_craft_snipe", hint: "snipe finish-me rares instead" },
    ],
    errorHints: [
      { tool: "poe2_trade_url", hint: "build the base query as a zero-API URL" },
      { tool: "poe2_craft_sweetspot", hint: "pick the ilvl sweetspot first" },
    ],
  },
  poe2_trade_craft_snipe: {
    isEmpty: (p) => isEmptyArray(p, "listings"),
    emptyHints: [
      { tool: "poe2_trade_craft_fix_snipe", hint: "rares with 1-2 fixable junk mods" },
      { tool: "poe2_trade_bases", hint: "broader base search" },
    ],
    errorHints: [
      { tool: "poe2_trade_craft_fix_snipe", hint: "rares with 1-2 fixable junk mods" },
      { tool: "poe2_trade_url", hint: "build the query as a zero-API URL" },
    ],
  },
  poe2_trade_craft_fix_snipe: {
    isEmpty: (p) => isEmptyArray(p, "listings"),
    emptyHints: [
      { tool: "poe2_trade_craft_snipe", hint: "rares with clean open affixes" },
      { tool: "poe2_trade_bases", hint: "white/fractured bases to craft from" },
    ],
    errorHints: [
      { tool: "poe2_trade_craft_snipe", hint: "rares with clean open affixes" },
      { tool: "poe2_trade_url", hint: "build the query as a zero-API URL" },
    ],
  },
  poe2_trade_upgrade_search: {
    isEmpty: (p) => isEmptyArray(p, "candidates"),
    emptyHints: [
      { tool: "poe2_trade_upgrade", hint: "PoB2-aware weighted slot upgrade" },
      { tool: "poe2_trade_url", hint: "loosen the query as a zero-API link" },
    ],
    errorHints: [
      { tool: "poe2_trade_url", hint: "build the query as a zero-API link" },
      { tool: "poe2_trade_search", hint: "run a manual live search" },
    ],
  },
  poe2_trade_upgrade: {
    errorHints: [
      { tool: "poe2_trade_upgrade_search", hint: "works without a PoB build" },
      { tool: "poe2_upgrade_efficiency", hint: "multi-slot simulation" },
    ],
  },
  poe2_trade_joint_cart: {
    isEmpty: (p) => isEmptyArray(p, "carts"),
    emptyHints: [
      { tool: "poe2_trade_upgrade", hint: "single-slot PoB upgrade search" },
      { tool: "poe2_trade_url", hint: "loosen the query as a zero-API link" },
    ],
    errorHints: [
      { tool: "poe2_trade_upgrade", hint: "single-slot PoB upgrade search" },
      { tool: "poe2_trade_url", hint: "build the query as a zero-API link" },
    ],
  },
  poe2_trade_semi_finished: {
    isEmpty: (p) => isEmptyArray(p, "ranked"),
    emptyHints: [
      { tool: "poe2_trade_bases", hint: "find semi-finished bases instead" },
      { tool: "poe2_craft_plan", hint: "plan the craft from scratch" },
    ],
    errorHints: [
      { tool: "poe2_trade_bases", hint: "find semi-finished bases instead" },
      { tool: "poe2_trade_url", hint: "build the query as a zero-API URL" },
    ],
  },
  poe2_trade_exchange: {
    errorHints: [
      { tool: "poe2_prices_live", hint: "fetch live Currency Exchange ratios" },
      { tool: "poe2_econ_arbitrage", hint: "scan bid-ask spreads" },
    ],
  },

  // ---- economy ---------------------------------------------------------
  poe2_price_item: {
    isEmpty: (p) =>
      p.priceStatus === "no_live_comps" ||
      p.priceStatus === "thin_market" ||
      p.pricingMethod === "heuristic_fallback",
    emptyHints: [
      { tool: "poe2_trade_search", hint: "run live comps for this item" },
      { tool: "poe2_price_batch", hint: "price many items in one pass" },
    ],
    errorHints: [
      { tool: "poe2_price_batch", hint: "price multiple items in one pass" },
      { tool: "poe2_trade_search", hint: "run the live comp search yourself" },
    ],
  },
  poe2_price_batch: {
    isEmpty: (p) => isEmptyArray(p, "items") && isEmptyArray(p, "results"),
    emptyHints: [
      { tool: "poe2_price_item", hint: "price a single item with more care" },
      { tool: "poe2_trade_search", hint: "run a live comp search" },
    ],
    errorHints: [
      { tool: "poe2_price_item", hint: "price a single item" },
      { tool: "poe2_module", hint: 'describe("poe2_price_batch") for input shape' },
    ],
  },
  poe2_econ_arbitrage: {
    isEmpty: (p) => isEmptyArray(p, "opportunities"),
    emptyHints: [
      { tool: "poe2_prices_live", hint: "fetch live Currency Exchange ratios" },
      { tool: "poe2_trade_exchange", hint: "build Currency Exchange links" },
    ],
    errorHints: [
      { tool: "poe2_prices_live", hint: "fetch live currency ratios" },
      { tool: "poe2_trade_exchange", hint: "build Currency Exchange links" },
    ],
  },
  poe2_profit_craft: {
    isEmpty: (p) => isEmptyArray(p, "opportunities"),
    emptyHints: [
      { tool: "poe2_bulk_craft", hint: "white-base batch EV" },
      { tool: "poe2_craft_plan", hint: "plan a specific craft" },
    ],
    errorHints: [
      { tool: "poe2_bulk_craft", hint: "white-base batch EV" },
      { tool: "poe2_craft_plan", hint: "plan a specific craft" },
    ],
  },
  poe2_bulk_craft: {
    isEmpty: (p) => isEmptyArray(p, "strategies"),
    emptyHints: [
      { tool: "poe2_profit_craft", hint: "scan meta profit-craft archetypes" },
      { tool: "poe2_price_batch", hint: "price the finished outcomes" },
    ],
    errorHints: [
      { tool: "poe2_craft_plan", hint: "plan a single craft" },
      { tool: "poe2_profit_craft", hint: "scan meta profit-craft archetypes" },
    ],
  },
  poe2_farming_strategy: {
    errorHints: [
      { tool: "poe2_farming_kit", hint: "ready-to-run kit for a strategy" },
      { tool: "poe2_boss_ev", hint: "boss EV without a build" },
    ],
  },
  poe2_farming_kit: {
    errorHints: [
      { tool: "poe2_farming_strategy", hint: "compare strategies first" },
      { tool: "poe2_trade_url", hint: "build the Waystone query as a URL" },
    ],
  },
  poe2_commander_plan: {
    errorHints: [
      { tool: "poe2_farming_kit", hint: "Waystone and Tablet search links" },
      { tool: "poe2_boss_ev", hint: "boss EV without a build" },
    ],
  },

  // ---- filter ----------------------------------------------------------
  poe2_regex: {
    errorHints: [
      { tool: "poe2_filter_audit", hint: "audit a full .filter file instead" },
      { tool: "poe2_module", hint: 'describe("poe2_regex") for pattern options' },
    ],
  },
  poe2_filter_audit: {
    errorHints: [
      { tool: "poe2_filter_patch", hint: "patch the filter to unhide valuables" },
      { tool: "poe2_filter_generate", hint: "generate a clean-room filter" },
    ],
  },
  poe2_filter_patch: {
    errorHints: [
      { tool: "poe2_filter_audit", hint: "audit first to find hidden valuables" },
      { tool: "poe2_filter_restyle", hint: "heal and restyle the filter" },
    ],
  },
  poe2_filter_generate: {
    errorHints: [
      { tool: "poe2_filter_audit", hint: "audit an existing filter" },
      { tool: "poe2_regex", hint: "test a stash regex separately" },
    ],
  },
  poe2_filter_restyle: {
    errorHints: [
      { tool: "poe2_filter_audit", hint: "audit before restyling" },
      { tool: "poe2_filter_generate", hint: "generate a clean-room filter" },
    ],
  },

  // ---- meta ------------------------------------------------------------
  poe2_meta_live: {
    isEmpty: (p) => isEmptyArray(p, "builds"),
    emptyHints: [
      { tool: "poe2_meta_snapshot", hint: "query the local peer/ladder cache" },
      { tool: "poe2_ninja_builds", hint: "search the local poe.ninja build DB" },
    ],
    errorHints: [
      { tool: "poe2_meta_snapshot", hint: "use the local peer/ladder cache" },
      { tool: "poe2_build_guides", hint: "search bundled creator guides" },
    ],
  },
  poe2_meta_snapshot: {
    errorHints: [
      { tool: "poe2_meta_live", hint: "fetch live poe.ninja meta" },
      { tool: "poe2_build_guides", hint: "search bundled creator guides" },
    ],
  },
  poe2_prices_live: {
    errorHints: [
      { tool: "poe2_trade_exchange", hint: "build Currency Exchange links" },
      { tool: "poe2_price_item", hint: "price via Trade2 comps instead" },
    ],
  },
  poe2_creator_pulse: {
    isEmpty: (p) => isZero(p, "videoCount"),
    emptyHints: [
      { tool: "poe2_build_guides", hint: "indexed guides with transcripts" },
      { tool: "poe2_creators_manage", hint: "add or check tracked creators" },
    ],
    errorHints: [
      { tool: "poe2_build_guides", hint: "indexed guides with transcripts" },
      { tool: "poe2_creators_manage", hint: "check tracked creators and feeds" },
    ],
  },
  poe2_build_guides: {
    isEmpty: (p) => isEmptyArray(p, "guides") && isEmptyArray(p, "indexedBuilds"),
    emptyHints: [
      { tool: "poe2_creator_pulse", hint: "latest creator uploads" },
      { tool: "poe2_ninja_builds", hint: "search the local poe.ninja build DB" },
    ],
    errorHints: [
      { tool: "poe2_creator_pulse", hint: "latest creator uploads" },
      { tool: "poe2_ninja_builds", hint: "search the local poe.ninja build DB" },
    ],
  },
  poe2_guide_import: {
    isEmpty: (p) => isEmptyArray(p, "mobalytics_variants") && isEmptyArray(p, "pob_links"),
    emptyHints: [
      { tool: "poe2_build_guides", hint: "search bundled creator guides" },
      { tool: "poe2_pob_peer_diff", hint: "pass exported PoB2 codes directly" },
    ],
    errorHints: [
      { tool: "poe2_build_guides", hint: "search bundled creator guides" },
      { tool: "poe2_creator_pulse", hint: "scan recent creator uploads" },
    ],
  },
  poe2_creators_manage: {
    errorHints: [
      { tool: "poe2_creator_pulse", hint: "scan the current tracked creators" },
      { tool: "poe2_build_guides", hint: "search indexed guides" },
    ],
  },
  poe2_hype_scan: {
    errorHints: [
      { tool: "poe2_creator_pulse", hint: "scan creator uploads directly" },
      { tool: "poe2_build_guides", hint: "search indexed guides" },
    ],
  },
  poe2_ninja_builds: {
    isEmpty: (p) => isZero(p, "count"),
    emptyHints: [
      { tool: "poe2_build_guides", hint: "curated creator guides" },
      { tool: "poe2_meta_live", hint: "live ladder ascendancy shares" },
    ],
    errorHints: [
      { tool: "poe2_build_guides", hint: "curated creator guides" },
      { tool: "poe2_meta_live", hint: "live ladder ascendancy shares" },
    ],
  },
  poe2_report_outcome: {
    errorHints: [{ tool: "poe2_submit_feedback", hint: "report a bug or wrong data instead" }],
  },
  poe2_submit_feedback: {},
  poe2_memory: {
    errorHints: [{ tool: "poe2_module", hint: 'describe("poe2_memory") for valid actions' }],
  },
  poe2_client_log: {
    isEmpty: (p) => isZero(p, "parsed") || isEmptyArray(p, "events"),
    emptyHints: [
      { tool: "poe2_memory", hint: "check saved paths or session preferences" },
      { tool: "poe2_pob_audit", hint: "audit a PoB2 build export instead" },
    ],
    resultHints: (p) => {
      const hints: NextToolHint[] = [];
      const state =
        p.state && typeof p.state === "object" && !Array.isArray(p.state)
          ? (p.state as Record<string, unknown>)
          : p;
      const deaths = typeof state.deaths === "number" ? state.deaths : 0;
      const deathsPerMap = typeof state.deathsPerMap === "number" ? state.deathsPerMap : 0;
      if (deaths > 0 || deathsPerMap >= 1) {
        hints.push(
          { tool: "poe2_map_clear", hint: "check lethal map mods and revive safety" },
          { tool: "poe2_pob_audit", hint: "audit defences after recent deaths" },
        );
      }
      if (
        p.suggested_profile_patch &&
        typeof p.suggested_profile_patch === "object" &&
        !Array.isArray(p.suggested_profile_patch)
      ) {
        hints.push({
          tool: "poe2_memory",
          hint: "save detected character profile with action='set_profile'",
        });
      }
      return hints;
    },
    errorHints: [
      { tool: "poe2_memory", hint: "check saved file paths and league profile" },
      { tool: "poe2_module", hint: 'describe("poe2_client_log") for input options' },
    ],
  },
};

/**
 * Choose follow-up hints for a tool result. Returns [] when nothing applies,
 * when the payload already carries `next_tools`, or when the hint tool would
 * just loop back to the same tool.
 */
export function computeNextToolHints(
  toolName: string,
  payload: unknown,
  opts: NextToolHintOptions = {},
): NextToolHint[] {
  const rule = NEXT_TOOL_HINT_RULES[toolName];
  const errorText = opts.errorText;
  if (opts.isError || errorText) {
    const message = errorText ?? "";
    if (rule?.errorHints?.length && (!rule.onError || rule.onError(message))) {
      return rule.errorHints.filter((h) => h.tool !== toolName);
    }
    if (/\bUnknown tool\b/i.test(message)) {
      return [{ tool: "poe2_module", hint: "list or search available tools" }];
    }
    return [];
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return [];
  const obj = payload as Record<string, unknown>;
  if ("next_tools" in obj) return [];
  const dynamicHints = rule?.resultHints?.(obj);
  if (dynamicHints && dynamicHints.length > 0) {
    return dynamicHints.filter((h) => h.tool !== toolName);
  }
  if (!rule?.isEmpty || !rule.emptyHints?.length) return [];
  if (!rule.isEmpty(obj)) return [];
  return rule.emptyHints.filter((h) => h.tool !== toolName);
}

/** One-line text rendering appended to plain-text error results. */
export function formatNextToolHints(hints: readonly NextToolHint[]): string {
  return `Next: ${hints.map((h) => `${h.tool} (${h.hint})`).join("; ")}`;
}
