import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { readTrade2DiskCache } from "../trade/diskCache.js";
import { resolveLiveExPerDiv, type ExchangeRates } from "../trade/exchange.js";
import { runCraftCoach } from "../crafting/coach.js";
import { adviseMidCraft } from "../crafting/midcraft.js";
import { guardMidCraft, guardPlan, runCraftValidate } from "../crafting/guard.js";
import { computeCraftPlan } from "../crafting/mdp.js";
import { VALID_CRAFT_PRICE_KEYS, validateCraftPriceOverrides } from "../crafting/ssp.js";
import { computeCraftOdds, resolveCatalystSpec } from "../crafting/odds.js";
import { compareCraftLevers } from "../crafting/oddsCompare.js";
import { parsePoe2Item } from "../crafting/parser.js";
import { attributeItemModSources } from "../crafting/sourceAttribution.js";
import { computeIlvlSweetspot } from "../crafting/sweetspot.js";
import { loadBundledBuildsPack, saveCustomIndexedBuild } from "../data/builds.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { inspectModPool, type ModPoolInfluenceFilter } from "../data/modPoolInspector.js";
import { formatMissingModPoolError, listBundledModPoolClasses, refineBasePoolForTargets, resolveBundledModPool } from "../data/pools.js";
import { WAYSTONE_BUILD_PRESETS, WAYSTONE_MODS } from "../data/waystone-mods.js";
import { scanCurrencyArbitrage, type CurrencyPairQuote } from "../economy/arbitrage.js";
import { priceItemBatch } from "../economy/batchPricing.js";
import { planBulkCraft, type BulkCraftParams } from "../economy/bulkCraft.js";
import { PROFIT_CRAFT_ARCHETYPES_1_0, scanProfitCrafts, type ScanProfitCraftsParams } from "../economy/profitCraft.js";
import { planCommanderDispatch } from "../economy/commanders.js";
import { priceItemWithComps } from "../economy/compPricing.js";
import { type LeaguePricingStage } from "../economy/pricing.js";
import { generateFarmingKit } from "../economy/farmingKit.js";
import { computeLiveFarmingPlan, type FarmingBuildProfile } from "../economy/farmingCalc.js";
import { computeBossEv, rankFarmingStrategies } from "../economy/strategies.js";
import { auditLootFilter, simulateItemDrop } from "../filter/audit.js";
import {
  generateLootFilter,
  type FilterStrictness,
  type FilterTheme,
} from "../filter/generator.js";
import { patchLootFilter, type PatchLootFilterInput } from "../filter/patcher.js";
import { healAndRestyleFilter } from "../filter/restyler.js";
import { checkPoe2Copy, POE2_GLOSSARY_RULES } from "../knowledge/glossary.js";
import { explainMechanic, KnowledgeQueryError, searchKnowledge } from "../knowledge/search.js";
import { fetchPoe2WikiSummary } from "../knowledge/wiki.js";
import {
  lookupEntity,
  normalizeEntityKind,
  type EntityInfluenceFilter,
} from "../knowledge/entities.js";
import { assessBossReadiness, assessBossReadinessWithPob, type BossCharacter, type BossReadinessInput } from "../boss/readiness.js";
import {
  describeNinjaBuildsSource,
  NinjaBuildStore,
  syncNinjaBuildsFromRelease,
  type NinjaSearchPreset,
} from "../meta/ninjaIndex.js";
import { metaSnapshotAsync, type MetaSnapshotParams } from "../meta/snapshot.js";
import { formatDataAge, LastGoodStore } from "../meta/sourcing.js";
import { recommendJewels, type JewelRecommendParams } from "../pob/jewels.js";
import {
  addCustomCreator,
  discoverNewCreators,
  fetchBuildGuides,
  fetchCreatorPulse,
  loadCreatorsRegistry,
  removeCustomCreator,
} from "../meta/creators.js";
import {
  fetchPoe2ScoutPrices,
  fetchPoeNinjaMeta,
  fetchRedditPoe2Signals,
  scanTranscriptDir,
} from "../meta/fetchers.js";
import {
  parseClientLogLine,
  applyClientLogEvent,
  createInitialClientLogState,
  findExistingClientLogPath,
  type ClientLogEvent,
  type ClientLogState,
} from "../overlay/clientLog.js";
import { importBuild } from "../character/import.js";
import type { Character, CharacterStats } from "../character/model.js";
import { computeCharacter, runWhatIf } from "../character/whatif.js";
import { planAmuletAnoint, type AnointPlanParams } from "../pob/anoint.js";
import { auditPobBuild, auditPobBuildWithEngine, comparePobBuilds } from "../pob/audit.js";
import { EngineError, NoEngineError, resolveEngine } from "../pob/engine.js";
import {
  buildBundleToIndexedBuild,
  importPoe2BuildFromPath,
  parsePoe2BuildBundle,
  parsePoe2BuildZipBuffer,
} from "../pob/buildFile.js";
import { extractBuildDps, parsePobBuild, pickPositiveStat, pickStat, type ParsedPobBuild } from "../pob/parser.js";
import { explainBuildCalc } from "../pob/explainCalc.js";
import { simulateMapClear } from "../pob/mapClear.js";
import { analyzeBuildPatchImpact } from "../pob/patchImpact.js";
import {
  planBudgetTiers,
  planBuildRoadmap,
  type UpgradeGoalPreset,
  type UpgradeObjectiveWeights,
} from "../pob/roadmap.js";
import { compareRunes, solveResistAndAttrGaps, type CompareRunesParams } from "../pob/runes.js";
import { simulateUpgradeEfficiency, type UpgradeEfficiencyParams } from "../pob/simulator.js";
import { solveSpiritKnapsack } from "../pob/spirit.js";
import { rankSupportGemsWithEngine } from "../pob/supports.js";
import { analyzePobTree, rankNextTreeNodes } from "../pob/tree.js";
import { computePobStatWeights } from "../pob/weights.js";
import { compilePoe2Regex, diagnosePoe2Regex, type CompileRegexInput } from "../regex/compiler.js";
import {
  getTradeRateLimitStats,
  searchTrade2,
  Trade2RequestError,
  Trade2SoftTimeoutError,
  Trade2StatsUnavailableError,
  Trade2UnresolvedStatsError,
  type Trade2LiveSearchParams,
} from "../trade/search.js";
import {
  findCraftingBases,
  findCraftFixSnipes,
  findCraftSnipes,
  findPobUpgrades,
  type FindCraftingBasesParams,
  type FindCraftFixSnipesParams,
  type FindCraftSnipesParams,
} from "../trade/toolkit.js";
import { searchUpgrades, type UpgradeSearchParams } from "../trade/upgradeSearch.js";
import {
  evaluateJointCart,
  type CartCandidate,
  type JointCartGoal,
} from "../trade/jointCart.js";
import {
  compareSemiFinishedVsFinished,
  type FinishedListingInput,
  type SemiFinishedListingInput,
} from "../trade/semiFinished.js";
import { buildTrade2ExchangeUrl, buildTrade2SearchUrl } from "../trade/url.js";
import type { ModPoolSpec, ParsedPoe2Item } from "../types.js";
import {
  renderItemTooltipSvg,
  renderPassiveTreeClusterSvg,
  renderPassiveTreeOverviewSvg,
  type ItemRarity as SvgItemRarity,
  type ItemTooltipMod,
  type ItemTooltipOptions,
} from "../visuals/renderSvg.js";
import {
  buildElicitationHint,
  parseClientElicitationCapabilities,
  type ClientElicitationCapabilities,
} from "./elicitation.js";
import { submitUserFeedback, type FeedbackKind } from "./feedback.js";
import {
  handlePlayerMemory,
  loadPlayerMemory,
  renderPlayerMemoryContext,
  type PlayerMemoryInput,
  type PlayerMemoryProfile,
} from "./memory.js";
import { createMcpTaskManager, MCP_TASKS_EXTENSION_ID } from "./tasks.js";
import { getTrade2QueueMetrics } from "../trade/queue.js";
import { extractTelemetryOutcome, getOptInTelemetryTip, isNightlyVersion, recordOptInToolOutcome, submitSaleReport } from "./telemetry.js";
import {
  buildToolUiMeta,
  MCP_APP_MIME_TYPE,
  MCP_UI_RESOURCES,
  renderBatchPriceCardAppHtml,
  renderCraftCardAppHtml,
  renderFilterDiffCardAppHtml,
  renderPeerDiffCardAppHtml,
  renderPriceCardAppHtml,
} from "./uiCards.js";

import {
  buildKnownLatestUpdateNotice,
  buildUpdateAvailableNotice,
  checkForUpdate,
  DEFAULT_UPDATE_CHECK_TTL_MS,
  readCachedUpdateCheck,
  readKnownLatestVersion,
  type UpdateAvailableNotice,
  type UpdateCheckResult,
} from "./upgrade.js";
import {
  buildModuleDescribePayload,
  buildModuleListPayload,
  buildModuleSearchPayload,
  getExposedToolsForProfile,
  resolveMcpProfile,
  type McpProfile,
} from "./profile.js";
import { computeNextToolHints, formatNextToolHints, type NextToolHint } from "./nextToolHints.js";
import { TOOL_GUIDE_RESOURCE_URI, buildToolGuideResource } from "./toolNotes.js";

import { DEFAULT_GAME_PATCH, formatDataVintage, getDataVintage } from "../data/vintage.js";
import { EXILE_MCP_USER_AGENT } from "../net/userAgent.js";
import { EXILE_MCP_VERSION } from "../version.js";

export { EXILE_MCP_VERSION };

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface ExileMcpServerOptions {
  /** Optional mod-pool resolver override. Defaults to the bundled PoE2 mod pools. */
  resolvePool?: (baseOrClass: string) => ModPoolSpec | null;
  /** Optional directory containing bundled or custom mod-pool JSON files. */
  dataPath?: string;
  /** PoE2 patch label stamped in provenance (default: "1.0.0"). */
  patch?: string;
  /** Default PoE2 league for Trade2 and live price/meta lookups. */
  defaultLeague?: string;
  /** Test/embedding hook: fetch used for live Trade2 comp pricing (defaults to global fetch). */
  tradeFetchImpl?: typeof fetch;
  /** Live Trade2 comps in poe2_price_item (default true unless EXILE_MCP_LIVE_COMPS=0). */
  liveComps?: boolean;
  /** Optional update check override for MCP session startup (default: enabled outside VITEST). */
  updateCheck?: boolean | (() => Promise<UpdateCheckResult | null>);
  /** MCP tool surface profile: "core" (10 core tools including poe2_module dispatcher) or "full" (all tools). */
  profile?: McpProfile;
  /** Allow tools to read local files/directories from disk (default: true for local stdio, false for --http unless --allow-local-files is passed). */
  allowLocalFiles?: boolean;
}

export interface McpToolAnnotations {
  readOnlyHint: boolean;
  destructiveHint: boolean;
  idempotentHint: boolean;
  openWorldHint: boolean;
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

export type ToolErrorKind =
  | "invalid_input"
  | "rate_limited"
  | "upstream_blocked"
  | "upstream_http_error"
  | "network_error"
  | "engine_unavailable"
  | "tool_failed";

export interface ClassifiedToolError {
  error: ToolErrorKind;
  message: string;
  tool: string;
  status?: number;
}

/** Classify a caught MCP tool error into a structured taxonomy for clients. */
export function classifyToolError(tool: string, err: unknown): ClassifiedToolError {
  const message = err instanceof Error ? err.message : String(err);
  if (err instanceof Trade2RequestError) {
    if (err.code === "rate_limited") {
      return { error: "rate_limited", message, tool, status: err.status || 429 };
    }
    if (err.status === 403 || /\b(?:cloudflare|captcha|turnstile|forbidden|blocked)\b/i.test(message)) {
      return { error: "upstream_blocked", message, tool, ...(err.status ? { status: err.status } : {}) };
    }
    if (err.status >= 400) {
      return { error: "upstream_http_error", message, tool, status: err.status };
    }
    return { error: "network_error", message, tool };
  }
  if (err instanceof Trade2StatsUnavailableError || err instanceof Trade2SoftTimeoutError) {
    const status = err instanceof Trade2StatsUnavailableError ? err.status : undefined;
    return { error: "network_error", message, tool, ...(status ? { status } : {}) };
  }
  if (err instanceof Trade2UnresolvedStatsError || err instanceof KnowledgeQueryError) {
    return { error: "invalid_input", message, tool };
  }
  if (err instanceof NoEngineError || err instanceof EngineError) {
    return { error: "engine_unavailable", message, tool };
  }
  if (/(?:\b429\b|rate[- ]?limit|too many requests)/i.test(message)) {
    return { error: "rate_limited", message, tool, status: 429 };
  }
  if (/(?:\b403\b|cloudflare|captcha|turnstile|forbidden|upstream.*blocked)/i.test(message)) {
    const m = message.match(/\bHTTP\s+(\d{3})\b/i);
    return { error: "upstream_blocked", message, tool, status: m ? Number(m[1]) : 403 };
  }
  const httpMatch = message.match(/\b(?:HTTP|status)\s*[:=]?\s*([45]\d{2})\b/i);
  if (httpMatch) {
    return { error: "upstream_http_error", message, tool, status: Number(httpMatch[1]) };
  }
  if (
    /(?:no calc engine configured|POB_ENGINE_URL|EXILE_MCP_POB_SRC|LUAJIT|PoB2?\s+engine\s+(?:not installed|unavailable|failed|missing|error))/i.test(
      message,
    )
  ) {
    return { error: "engine_unavailable", message, tool };
  }
  if (/(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|network error|timed out|aborted)/i.test(message)) {
    return { error: "network_error", message, tool };
  }
  if (/\b(?:invalid|required|must be|missing|unknown action|not found in PoB|cannot be empty|expected)\b/i.test(message)) {
    return { error: "invalid_input", message, tool };
  }
  return { error: "tool_failed", message, tool };
}

const TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES = {
  min_modifiers: { type: "integer", description: "Minimum total affix modifiers (pseudo.pseudo_number_of_affix_mods)" },
  max_modifiers: { type: "integer", description: "Maximum total affix modifiers (pseudo.pseudo_number_of_affix_mods)" },
  min_waystone_tier: { type: "integer", description: "Minimum Waystone Tier (map_filters.map_tier)" },
  max_waystone_tier: { type: "integer", description: "Maximum Waystone Tier (map_filters.map_tier)" },
  min_monster_rarity: { type: "number", description: "Minimum Monster Rarity percentage on Waystones (map_filters.map_rare_monsters)" },
  max_monster_rarity: { type: "number", description: "Maximum Monster Rarity percentage on Waystones (map_filters.map_rare_monsters)" },
  min_monster_effectiveness: {
    type: "number",
    description: "Minimum Monster Effectiveness percentage on Waystones (map_filters.map_magic_monsters)",
  },
  max_monster_effectiveness: {
    type: "number",
    description: "Maximum Monster Effectiveness percentage on Waystones (map_filters.map_magic_monsters)",
  },
  min_pack_size: { type: "number", description: "Minimum Waystone Packsize percentage (map_filters.map_packsize)" },
  max_pack_size: { type: "number", description: "Maximum Waystone Packsize percentage (map_filters.map_packsize)" },
  min_waystone_iir: { type: "number", description: "Minimum Waystone IIR percentage (map_filters.map_iir)" },
  max_waystone_iir: { type: "number", description: "Maximum Waystone IIR percentage (map_filters.map_iir)" },
  min_revives: { type: "integer", description: "Minimum Waystone Revives remaining (map_filters.map_revives)" },
  max_revives: { type: "integer", description: "Maximum Waystone Revives remaining (map_filters.map_revives)" },
  min_waystone_drop: { type: "number", description: "Minimum Waystone Drop Chance percentage (map_filters.map_bonus)" },
  max_waystone_drop: { type: "number", description: "Maximum Waystone Drop Chance percentage (map_filters.map_bonus)" },
  min_unidentified_tier: { type: "integer", description: "Minimum Unidentified Tier (misc_filters.unidentified_tier)" },
  max_unidentified_tier: { type: "integer", description: "Maximum Unidentified Tier (misc_filters.unidentified_tier)" },
  min_gem_level: { type: "integer", description: "Minimum Gem Level (misc_filters.gem_level)" },
  max_gem_level: { type: "integer", description: "Maximum Gem Level (misc_filters.gem_level)" },
  min_gem_sockets: { type: "integer", description: "Minimum Gem Sockets (misc_filters.gem_sockets)" },
  max_gem_sockets: { type: "integer", description: "Maximum Gem Sockets (misc_filters.gem_sockets)" },
  min_area_level: { type: "integer", description: "Minimum Area Level on invitations or keys (misc_filters.area_level)" },
  max_area_level: { type: "integer", description: "Maximum Area Level on invitations or keys (misc_filters.area_level)" },
  min_stack_size: { type: "integer", description: "Minimum Stack Size (misc_filters.stack_size)" },
  max_stack_size: { type: "integer", description: "Maximum Stack Size (misc_filters.stack_size)" },
  identified: { type: "boolean", description: "True to require identified items; false to require unidentified items (misc_filters.identified)" },
  crafted: { type: "boolean", description: "True to require crafted items; false to exclude crafted items (misc_filters.crafted)" },
  mutated: { type: "boolean", description: "True to require mutated items; false to exclude mutated items (misc_filters.mutated)" },
  min_sanctum_gold: { type: "integer", description: "Minimum Sanctum Gold / Sacred Water (misc_filters.sanctum_gold)" },
} as const;

const TRADE2_MAP_FILTERS_SCHEMA_PROPERTY = {
  type: "object",
  description:
    "Optional Waystone, map, gem, stack, and misc item filters (legacy flat top-level keys remain accepted at runtime).",
  properties: TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES,
} as const;

function mergeTradeMapFiltersArg(args: Record<string, unknown>): Record<string, unknown> {
  const nested =
    args.map_filters && typeof args.map_filters === "object" && !Array.isArray(args.map_filters)
      ? (args.map_filters as Record<string, unknown>)
      : null;
  if (!nested) return args;
  const merged: Record<string, unknown> = { ...nested };
  for (const [k, v] of Object.entries(args)) {
    if (k === "map_filters" || v === undefined) continue;
    merged[k] = v;
  }
  return merged;
}

const GLOBAL_ALLOWED_TOOL_ARGS = new Set(["include_ui_card"]);

function findUnknownModuleCallArgs(toolName: string, targetArgs: Record<string, unknown>): string[] {
  const def = EXILE_MCP_TOOLS.find((t) => t.name === toolName);
  if (!def) return [];
  const allowed = new Set<string>(Object.keys(def.inputSchema.properties ?? {}));
  for (const k of GLOBAL_ALLOWED_TOOL_ARGS) allowed.add(k);
  if (allowed.has("code_or_xml")) {
    allowed.add("code_or_url");
    allowed.add("pob_code");
    allowed.add("pob_file");
    allowed.add("build_file");
  }
  if (toolName === "poe2_trade_url" || toolName === "poe2_trade_search") {
    for (const k of Object.keys(TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES)) allowed.add(k);
  }
  if (toolName === "poe2_trade_joint_cart") {
    allowed.add("candidatesBySlot");
    allowed.add("budgetDiv");
  }
  return Object.keys(targetArgs).filter((k) => !allowed.has(k));
}

function attachUnknownArgWarnings(
  resObj: ToolResultLike | undefined,
  toolName: string,
  unknownKeys: string[],
): void {
  if (!resObj || unknownKeys.length === 0) return;
  const warning = `Unknown argument${unknownKeys.length === 1 ? "" : "s"} ignored for ${toolName}: ${unknownKeys.join(", ")}. Call poe2_module({ action: "describe", tool: "${toolName}" }) for valid parameters.`;
  const sc =
    resObj.structuredContent &&
    typeof resObj.structuredContent === "object" &&
    !Array.isArray(resObj.structuredContent)
      ? resObj.structuredContent
      : null;
  if (!sc) return;
  const prev = Array.isArray(sc.warnings) ? (sc.warnings as unknown[]) : [];
  if (!prev.includes(warning)) {
    sc.warnings = [...prev, warning];
  }
  const first = resObj.content?.[0];
  if (first && typeof first.text === "string" && first.text.startsWith("{")) {
    const omitUiCard = "ui_card" in sc && !first.text.includes('"ui_card"');
    first.text = JSON.stringify(omitUiCard ? stripUiCardFromRecord(sc) : sc);
  }
}

function compactBaselineWhatIf(
  character: Character,
  engine: string,
  opts: { skillDps?: boolean } = {},
) {
  const stats = character.computed?.stats ?? {};
  const val = (v?: number) =>
    typeof v === "number"
      ? { before: v, after: v, delta: 0, pct: 0 }
      : { before: null, after: null, delta: null, pct: null };
  const includePerSkill = opts.skillDps === true;
  const savedSkills = character.computed?.skills ?? [];
  const mainSkillEntry = savedSkills.find((s) => s.main);
  const warnings = [
    "No changes were applied; returning compact baseline stats (pass changes or compare to simulate edits).",
  ];
  if (character.computed?.source === "pob-export") {
    warnings.push("Stats come from the PoB export snapshot (no calc engine ran).");
  }
  return {
    character: {
      className: character.className,
      ascendancy: character.ascendancy,
      level: character.level,
      mainSkill: character.mainSkill,
      source: character.source,
    },
    changes_applied: [],
    dps: {
      main_skill: {
        skill: mainSkillEntry?.skill ?? character.mainSkill,
        ...val(stats.CombinedDPS),
      },
      full_dps: val(stats.FullDPS),
      per_skill: includePerSkill
        ? savedSkills.map((s) => ({
            skill: s.skill,
            group: s.label,
            main: s.main,
            ...val(s.CombinedDPS),
          }))
        : [],
      speed: val(stats.Speed),
      crit_chance: val(stats.CritChance),
    },
    defence: Object.fromEntries(
      (["Life", "EnergyShield", "Mana", "Spirit", "SpiritUnreserved", "Armour", "Evasion", "EvadeChance", "BlockChance", "TotalEHP"] as const).map(
        (k) => [k, val(stats[k])],
      ),
    ),
    resistances: Object.fromEntries(
      (["Fire", "Cold", "Lightning", "Chaos"] as const).map((r) => [
        r.toLowerCase(),
        val(stats[`${r}Resist` as keyof CharacterStats]),
      ]),
    ),
    attributes: Object.fromEntries(
      (["Str", "Dex", "Int"] as const).map((k) => {
        const have = stats[k];
        const req = stats[`Req${k}` as keyof CharacterStats];
        return [
          k.toLowerCase(),
          {
            have: val(have),
            required: val(req),
            met_after: typeof have === "number" && typeof req === "number" ? have >= req : null,
          },
        ];
      }),
    ),
    max_hit_taken: Object.fromEntries(
      (["Physical", "Fire", "Cold", "Lightning", "Chaos"] as const).map((t) => [
        t.toLowerCase(),
        val(stats[`${t}MaximumHitTaken` as keyof CharacterStats]),
      ]),
    ),
    summary: {
      item_count: character.items.length,
      skill_group_count: character.skills.length,
      passive_node_count: character.passives.nodeIds.length,
      jewel_count: character.jewels.length,
      computed_source: character.computed?.source ?? null,
    },
    warnings,
    engine,
  };
}

const RAW_EXILE_MCP_TOOLS = [
  {
    name: "exile-mcp_status",
    description:
      "Report exile-mcp version, license, patch coverage, registered tools/resources/prompts, memory summary, and Trade2 rate-limit stats. Read-only offline; returns name, version, license, patch, bundledPoolClasses, tools, resources, prompts, memory, trade_rate_limit, plus update_notice when an offline upgrade is available.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "poe2_regex",
    description:
      "Compile a verified PoE2 stash, vendor, waystone, tablet, or relic search regex (poe2.re syntax, 0 false positives). Read-only offline compiler; returns { regex, char_count, within_client_limit, false_positives, excluded_mods, matched_mods, warnings }. Default <=50 chars, client cap 250; for .filter files use poe2_filter_audit.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", enum: ["waystone", "vendor", "tablet", "relic", "stash", "item", "jewel"], description: "Search target domain (default: waystone)" },
        avoid_hazards: { type: "boolean", description: "Exclude hazardous mods for the selected build_preset or archetypes (default true for waystone)" },
        build_preset: { type: "string", description: "Single build preset alias for hazard avoidance (e.g. 'es_ci', 'mana_heavy', 'leech', 'crit', 'evasion')" },
        poe2_re_compatible: { type: "boolean", description: "Emit poe2.re-compatible quoted regex syntax (default true)" },
        round10: { type: "boolean", description: "Round numeric thresholds down to multiples of 10 for shorter patterns (default false)" },
        optimize_tokens: { type: "boolean", description: "Shorten mod tokens while preserving 0 false positives against the domain mod pool (default true)" },
        archetypes: { type: "array", items: { type: "string" }, description: "List of build archetypes for hazard avoidance (e.g. ['es_ci', 'leech', 'crit'])" },
        exclude: { type: "array", items: { type: "string" }, description: "Additional explicit mod phrases or regex terms to exclude via negation" },
        must_match: { type: "array", items: { type: "string" }, description: "Terms that must all match (AND clauses)" },
        any_match: { type: "array", items: { type: "string" }, description: "Terms where at least one must match (OR group)" },
        wanted_mods: { type: "array", items: { type: "string" }, description: "Desired mod phrases to include in the search regex" },
        wanted_mods_match: { type: "string", enum: ["any", "all"], description: "How wanted_mods are combined: 'any' (OR) or 'all' (AND)" },
        max_chars: { type: "integer", description: "Maximum character budget for the compiled regex (default 50 compact; client cap 250)" },
        min_tier: { type: "integer", description: "Minimum Waystone tier (1-16)" },
        max_tier: { type: "integer", description: "Maximum Waystone tier (1-16)" },
        min_revives: { type: "integer", description: "Minimum remaining Waystone revives" },
        max_revives: { type: "integer", description: "Maximum remaining Waystone revives" },
        rarity: { type: ["string", "array"], description: "Item rarity filter string or array (e.g. 'rare', ['magic', 'rare'])" },
        corrupted: { type: "boolean", description: "Match only corrupted items when true" },
        uncorrupted: { type: "boolean", description: "Match only uncorrupted items when true" },
        min_pack_size: { type: "integer", description: "Minimum Waystone pack size percentage" },
        min_item_rarity: { type: "integer", description: "Minimum Waystone item rarity percentage" },
        min_waystone_drop: { type: "integer", description: "Minimum Waystone drop chance percentage" },
        min_monster_rarity: { type: "integer", description: "Minimum Waystone monster rarity percentage" },
        min_monster_effectiveness: { type: "integer", description: "Minimum Waystone monster effectiveness percentage" },
        delirious: { type: "boolean", description: "Match Delirious Waystones when true" },
        tablet_types: { type: "array", items: { type: "string" }, description: "Precursor Tablet types to match (e.g. ['breach', 'ritual', 'expedition', 'delirium'])" },
        min_uses: { type: "integer", description: "Minimum remaining Tablet uses" },
        min_ilvl: { type: "integer", description: "Minimum item level (1-100)" },
        max_ilvl: { type: "integer", description: "Maximum item level (1-100)" },
        min_clvl: { type: "integer", description: "Minimum character level requirement" },
        max_clvl: { type: "integer", description: "Maximum character level requirement" },
        quality: { type: "boolean", description: "Match items with quality above 0% when true" },
        sockets: { type: "boolean", description: "Match items with sockets when true" },
        diagnose_regex: { type: "string", description: "Optional existing PoE2 search regex to validate and evaluate clause by clause instead of compiling a new regex." },
        test_items: { type: "array", items: { type: "string" }, description: "Optional raw Ctrl+C or Ctrl+Alt+C item tooltips to test against diagnose_regex." },
      },
    },
  },
  {
    name: "poe2_explain_mechanic",
    description:
      "Look up authoritative PoE2 1.0 mechanics and anti-hallucination rules for specific named topics. Read-only offline; supports semicolon-separated compound topics; returns { matched, results, coverage_gap } with matched: null and coverage_gap when nothing matches. Broad keyword search: poe2_search_knowledge.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Specific mechanic name or semicolon-separated compound topics (e.g. 'block cap; chaos inoculation; fracturable mods')" },
      },
      required: ["topic"],
    },
  },
  {
    name: "poe2_search_knowledge",
    description:
      "Search PoE2 1.0 mechanics, crafting rules, and class/ascendancy facts by keyword or category. Requires a non-empty query. Read-only offline (include_wiki: true adds a live poe2wiki.net summary, single request, cached 12h); returns { query, count, results }. For exact named topics prefer poe2_explain_mechanic.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Non-empty search keywords (e.g. 'spirit reservation', 'greater essence', 'deadeye')" },
        category: { type: "string", description: "Optional knowledge category filter (e.g. 'crafting', 'defence', 'ailments', 'ascendancy')" },
        limit: { type: "integer", description: "Maximum number of matching entries to return" },
        include_wiki: { type: "boolean", description: "If true, also fetch a live poe2wiki.net summary (single generator=search extract request) as wiki_summary" },
      },
      required: ["query"],
    },
  },
  {
    name: "poe2_parse_item",
    description:
      "Parse a raw Ctrl+C or Ctrl+Alt+C item tooltip (or local file path up to 5 MiB) into structured JSON. Read-only offline; returns { itemClass, baseType, rarity, ilvl, quality, sockets, corrupted, mirrored, fracturedMods, desecratedMods, mods, openPrefixes, openSuffixes }. Next: poe2_craft_next, poe2_price_item.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Raw in-game Ctrl+C or Ctrl+Alt+C item tooltip text, or local file path (up to 5 MiB)" },
        render_svg: { type: "boolean", description: "When true, returns a PoE2-styled SVG tooltip image of the parsed item." },
        svg_out_path: { type: "string", description: "Optional local .svg file path to write the rendered item tooltip image when local file access is enabled." },
        include_sources: { type: "boolean", description: "When true, attaches mod_sources attributing each modifier tier to legal live PoE2 1.0 crafting sources." },
      },
      required: ["text"],
    },
  },
  {
    name: "poe2_mod_pool",
    description:
      "Inspect the bundled PoE2 1.0 mod pool for any base or item class: mod IDs, groups, sides, tiers, required ilvls, and weights. Also covers Abyssal lineages; read-only offline; verify a mod or tier is rollable at an ilvl or min_mod_level (35/50/70) before spending currency.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        base_type: { type: "string", description: "Item base type or class name (e.g. 'Warmonger Bow', 'Breach Ring', 'Bows')" },
        side: { type: "string", enum: ["prefix", "suffix", "all"], description: "Filter by affix side: prefix, suffix, or all (default: all)" },
        ilvl: { type: "integer", description: "Maximum item level (default: 100)" },
        min_mod_level: { type: "integer", description: "Minimum mod ilvl floor (e.g. 35, 50, or 70 for Greater/Perfect orbs; default: 0)" },
        influence: {
          type: "string",
          enum: ["all", "base", "desecrated", "kurgal", "amanamu", "ulaman"],
          description: "Filter by mod influence or Abyssal lineage (default: all)",
        },
        query: { type: "string", description: "Optional substring or token filter matched against mod text, id, and group" },
        limit: { type: "integer", description: "Maximum number of matching mod tiers to return (default: 50, max: 200)" },
      },
      required: ["base_type"],
    },
  },
  {
    name: "poe2_craft_odds",
    description:
      "Compute exact conditional mod-pool hit odds for a PoE2 orb, single or combined omens, and jewelry catalyst quality. compare_levers=true compares Regular/Greater/Perfect Chaos and Exalt levers by expected ex/div per hit (optional live_prices=true); read-only offline math on bundled community-estimate weights.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string", description: "Item base type or class name (e.g. 'Breach Ring', 'Siphoning Wand', 'Rings')" },
        ilvl: { type: "integer", description: "Item level (1-100) used to filter eligible mod tiers" },
        target: { type: "string", description: "Target modifier phrase or tier-qualified mod (e.g. 'T1 maximum Life', '+3 Spell Skills')" },
        lever: { type: "string", description: "Orb/lever name (e.g. 'Perfect Exalted Orb', 'Greater Exalted Orb', 'exalt', 'chaos')" },
        omen: { type: "string", description: "Single omen or '+'-combined omens (e.g. 'Omen of Dextral Exaltation + Omen of Catalysing Exaltation')" },
        omens: { type: "array", items: { type: "string" }, description: "Optional array of omens to combine" },
        catalyst: { type: "string", description: "Optional jewelry catalyst type/name (e.g. 'xoph', 'fire', 'carapace', 'flesh', 'adaptive') for Omen of Catalysing Exaltation" },
        quality: { type: "number", description: "Jewelry catalyst quality percentage (0-50 hard cap in 1.0.0, defaults to 20 when Catalysing Exaltation + catalyst are specified)" },
        compare_levers: { type: "boolean", description: "When true, compares Regular/Greater/Perfect Chaos and Exalt levers side-by-side sorted by expected cost per hit" },
        levers: { type: "array", items: { type: "string" }, description: "Optional list of levers to compare when compare_levers=true" },
        live_prices: { type: "boolean", description: "When true with compare_levers=true, fetches live currency and omen prices from poe2scout (falls back to defaults on error)" },
        prices: { type: "object", description: "Optional currency and omen price overrides in ex (e.g. { chaos: 1.5, chaosGreater: 22, chaosPerfect: 420 }). camelCase and snake_case names are both accepted (e.g. greaterExaltEx or greater_exalt_ex); unknown keys return an error listing valid names." },
        ex_per_div: { type: "number", description: "Optional ex per div conversion rate when compare_levers=true (default: live Currency Exchange rate when live_prices=true and reachable, else shared fallback 266)" },
        existing_groups: { type: "array", items: { type: "string" }, description: "Optional mod groups already present on the item (excluded from eligible pool)" },
        open_prefixes: { type: "integer", description: "Optional count of open prefix slots on the item" },
        open_suffixes: { type: "integer", description: "Optional count of open suffix slots on the item" },
        min_tier: { type: "integer", description: "Optional maximum tier number to accept (e.g. 1 for T1 only, 2 for T1-T2)" },
        league: { type: "string", description: "Optional PoE2 league name when live_prices=true" },
      },
      required: ["base", "ilvl", "target"],
    },
  },
  {
    name: "poe2_craft_sweetspot",
    description:
      "Sweep item levels 1..84 to find the peak hit-rate ilvl before mod-pool dilution. Read-only offline math on community-estimate weights; returns { base, targets, lever, bestIlvl, bestHitProbability, ilvl82HitProbability, dilutionRatio, curve } (bestIlvl null if no tiers match). Next: poe2_craft_odds.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string", description: "Item base type or class name (e.g. 'Breach Ring', 'Helmets', 'Warmonger Bow')" },
        targets: { type: "array", items: { type: "string" }, description: "List of target mod phrases to satisfy simultaneously (e.g. ['T1 maximum Life', 'T1 Fire Resistance'])" },
        lever: { type: "string", description: "Crafting orb or lever to evaluate across the ilvl sweep (default: 'exalt')" },
        omen: { type: "string", description: "Optional omen to apply during the ilvl sweep (e.g. 'Omen of Sinistral Exaltation')" },
      },
      required: ["base", "targets"],
    },
  },
  {
    name: "poe2_craft_plan",
    description:
      "Compute a state-conditional MDP and Monte Carlo crafting plan over omens, Greater/Perfect orbs, Essences, and provisional Forgemarks. Forgemarks are pre-launch placeholders for Castle Treasury Reforging; offline; returns { solver, reachable, expected_cost_exalted, p10, p50, p80, p95, bailout, verdict, steps, alternatives, validation }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string", description: "Item base type or class name (e.g. 'Breach Ring', 'Ancestral Tiara', 'Rings')" },
        ilvl: { type: "integer", description: "Item level (1-100) of the starting base" },
        targets: { type: "array", items: { type: "string" }, description: "Desired target mod phrases (e.g. ['T1 maximum Life', 'T1 Fire Resistance'])" },
        buy_exalted: { type: "number", description: "Market buy price in ex" },
        buy_div: { type: "number", description: "Market buy price in div (converted via divine_in_exalted; omitted rate uses the shared 266 ex/div fallback, so pass the live Currency Exchange rate for accuracy)" },
        divine_in_exalted: { type: "number", description: "Ex per div conversion rate when buy_div is given (omitted: shared 266 ex/div fallback; pass the live Currency Exchange rate or the rate returned by poe2_craft_odds/exchange tools)" },
        sims: { type: "integer", description: "Monte Carlo simulation count for cost quantiles (default 1000)" },
        include_essences: { type: "boolean", description: "Include Greater/Perfect Essences in the SSP solver (default true; pass false to disable)" },
        include_forgemarks: { type: "boolean", description: "Include provisional pre-launch Forgemark placeholders for Conquerors 1.0 Castle Treasury Reforging (which replaces unwanted modifiers with locked random fractured modifiers; lock odds are unconfirmed pre-launch estimates)" },
        serle_triumph: { type: "boolean", description: "Model Serle's Triumph socket-bound augment constraints in the crafting plan" },
        astrid_creativity: { type: "boolean", description: "Model Astrid's Creativity extra-modifier crafting rules (+1 crafted modifier capacity, up to 2) in the SSP solver" },
        fractured_mods: {
          type: "array",
          items: { type: "string" },
          description: "Optional 1–4 pre-existing fractured mod lines on the starting base (consumes prefix/suffix slots, marks matching targets satisfied, and prevents annulling/replacing them)",
        },
        quality: {
          type: "number",
          description: "Optional jewelry catalyst quality (0–50; defaults to 50 for Breach Ring with Catalysing Exaltation, or 20 otherwise)",
        },
        partial_hit_resale_ex: {
          type: "number",
          description: "Optional expected partial-hit resale value in ex credited against sunk-cost restart expenses (defaults to 0)",
        },
        prices: { type: "object", description: "Optional currency, omen, bone, essence, and catalyst price overrides in ex. camelCase and snake_case accepted; unknown keys error with valid names." },
      },
      required: ["base", "ilvl", "targets"],
    },
  },
  {
    name: "poe2_craft_next",
    description:
      "Mid-craft Ctrl+C item advisor: open affix slots, keeper safety, catalyst/omen evaluation, finite-slot EV, and bailout. Read-only offline solver validated by the crafting guard. For step-by-step coaching + Greater vs Perfect comparison use poe2_craft_coach.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Raw in-game Ctrl+C or Ctrl+Alt+C item tooltip text (or local file path)" },
        base: { type: "string", description: "Optional item base or class override when omitted from tooltip" },
        targets: { type: "array", items: { type: "string" }, description: "Remaining target mod phrases desired on the item" },
        keep: { type: "array", items: { type: "string" }, description: "Existing mods to explicitly protect from Whittling/Annulment (fractured and chase mods like +3 skills/Spirit are also auto-protected)" },
        catalyst: { type: "string", description: "Optional jewelry catalyst type/name (e.g. 'xoph', 'fire', 'carapace') if not shown in Ctrl+C text" },
        quality: { type: "number", description: "Optional jewelry catalyst quality override (0-50 hard cap in 1.0.0)" },
        buy_exalted: { type: "number", description: "Comparable finished item buy price in ex for bailout calculation" },
        buy_div: { type: "number", description: "Market buy price in div (converted via divine_in_exalted; omitted rate uses the shared 266 ex/div fallback, so pass the live Currency Exchange rate for accuracy)" },
        divine_in_exalted: { type: "number", description: "Ex per div conversion rate when buy_div is provided (omitted: shared 266 ex/div fallback; pass the live Currency Exchange rate or the rate returned by poe2_craft_odds/exchange tools)" },
        ssf: { type: "boolean", description: "When true, restricts advice to Solo Self-Found friendly steps without trade buy-vs-craft comparisons" },
        prices: { type: "object", description: "Optional currency, omen, bone, essence, and catalyst price overrides in ex. camelCase and snake_case accepted; unknown keys error with valid names." },
      },
      required: ["item_text", "targets"],
    },
  },
  {
    name: "poe2_craft_coach",
    description:
      "Validated mid-craft coaching for a pasted Ctrl+C item: parses it, picks the next step, and compares Greater vs Perfect Exalted Orb odds. Read-only offline; Sinistral = prefix, Dextral = suffix. EV and bailout: poe2_craft_next.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Raw in-game Ctrl+C or Ctrl+Alt+C item tooltip text (or local file path)" },
        targets: { type: "array", items: { type: "string" }, description: "Target mod phrases desired on the item" },
        prices: { type: "object", description: "Optional currency, omen, and essence price overrides in ex. camelCase and snake_case accepted; unknown keys error with valid names." },
        ex_per_div: { type: "number", description: "Optional ex per div rate to also show costs in div" },
        include_branching_guide: { type: "boolean", description: "When true, attaches branching_guide with Buy-vs-Craft truth gate, ilvl sweetspot, and onHit/onValuableMiss/onBrickMiss recovery branches." },
        finished_item_market_div: { type: "number", description: "Optional market price in div for a finished comparable item to evaluate Buy-vs-Craft savings." },
        bankroll_div: { type: "number", description: "Optional player bankroll in div to warn when crafting p90 cost exceeds available currency." },
        render_svg: { type: "boolean", description: "When true, returns a PoE2-styled SVG tooltip of the coached item with keeper tags and Omen of Whittling risk highlight." },
        svg_out_path: { type: "string", description: "Optional local .svg file path to write the rendered coached item tooltip image when local file access is enabled." },
      },
      required: ["item_text", "targets"],
    },
  },
  {
    name: "poe2_craft_validate",
    description:
      "Validate an ordered crafting sequence against an item's state: ilvl caps, rarity, open prefix/suffix slots, and keeper risk. Covers omen side; read-only offline rules-engine check; returns the simulated item per step, blocked steps with exact rule text, and a valid/invalid/unverified verdict.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Pasted Ctrl+C / Ctrl+Alt+C item (Ctrl+Alt+C gives exact affix sides)" },
        item: {
          type: "object",
          description: "Structured item instead of text: { itemClass, baseType?, ilvl, rarity, mods: [{ text, side, fractured?, keep? }] }. Pass baseType (e.g. 'Ancestral Tiara') for subtype-specific pools instead of generic (BASE).",
          properties: {
            itemClass: { type: "string", description: "Item class (e.g. 'Helmets', 'Body Armours', 'Rings')" },
            baseType: { type: "string", description: "Optional base type (e.g. 'Ancestral Tiara', 'Slipstrike Vest') to resolve INT/STR/DEX or elemental subtype mod pools" },
            ilvl: { type: "integer", description: "Item level" },
            rarity: { type: "string", enum: ["normal", "magic", "rare", "Normal", "Magic", "Rare"], description: "Starting item rarity: normal, magic, or rare" },
            corrupted: { type: "boolean", description: "True if the starting item is corrupted (blocks further crafting)" },
            mirrored: { type: "boolean", description: "True if the starting item is mirrored (blocks further crafting)" },
            serle_triumph: { type: "boolean", description: "True if Serle's Triumph socket-bound rules apply (+1 suffix capacity)" },
            mods: {
              type: "array",
              description: "Existing modifier list on the structured item",
              items: {
                type: "object",
                properties: {
                  text: { type: "string", description: "Modifier line text (e.g. '+80 to maximum Life')" },
                  side: { type: "string", enum: ["prefix", "suffix", "unknown"], description: "Affix side: prefix, suffix, or unknown" },
                  fractured: { type: "boolean", description: "True if this modifier is fractured (cannot be removed)" },
                  desecrated: { type: "boolean", description: "True if this modifier is desecrated (cannot be fractured)" },
                  keep: { type: "boolean", description: "True to mark this modifier as a keeper whose removal risk is tracked" },
                },
                required: ["text"],
              },
            },
          },
        },
        steps: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object" }] }, description: "Ordered steps, e.g. 'Perfect Essence of Haste + Omen of Dextral Crystallisation' or { action, omens?, target? }" },
        keep: { type: "array", items: { type: "string" }, description: "Mod texts to protect; removal risk to these is reported" },
      },
      required: ["steps"],
    },
  },
  {
    name: "poe2_pob_audit",
    description:
      "Audit a PoB2 code/XML/share link, local file, or poe.ninja character JSON: damage breakdown, max hits, gear, jewels, tree, and bottlenecks. Read-only; headless PoB2 engine when configured, else labelled heuristics. Returns { stats, bottlenecks, gear, tree, configFlags, provenance }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja-pob URL, local .pob/.xml file path, or poe.ninja character JSON" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_whatif",
    description:
      "Real Path of Building calculation for what-if edits: equip_item, passives, gem add/remove/swap/set, socket_jewel, config. Needs EXILE_MCP_POB_SRC + LUAJIT else 'no calc engine configured'. Returns before/after/delta stats, optional export_code/save_as build export, and compare ranking (up to 100 items).",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes link, or local file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        changes: {
          type: "array",
          description: "Changes applied together. Each has a `type`: equip_item {slot, item_text|trade_item}, allocate {nodes, weapon_set?: 0|1|2}, unallocate {nodes}, gem {action: add|remove|swap|set, group?, gem, with?, level?, quality?, enabled?}, socket_jewel {node_id, item_text|trade_item}, config {key, value}",
          items: {
            type: "object",
            properties: {
              type: {
                type: "string",
                enum: ["equip_item", "allocate", "unallocate", "gem", "socket_jewel", "config"],
                description: "Change operation kind: equip_item, allocate, unallocate, gem, socket_jewel, or config",
              },
              weapon_set: {
                type: "integer",
                enum: [0, 1, 2],
                description: "Optional allocation mode for allocate changes: 0 = global passive points (default), 1 = Weapon Set 1, 2 = Weapon Set 2",
              },
            },
            required: ["type"],
          },
        },
        compare: {
          type: "array",
          description: "Candidate items ({slot, item_text|trade_item}), each tried on its own after `changes`; returned ranked by main-skill DPS with EHP, physical max hit and warnings. To compare weapon pairs, put one weapon in `changes` and the other slot's candidates here.",
          items: {
            type: "object",
            properties: {
              slot: { type: "string", description: "Equipment slot name, e.g. 'Weapon 2' or 'Ring 1'" },
              item_text: { type: "string", description: "Pasted Ctrl+C / PoB item text" },
              trade_item: { type: "object", description: "A listing object from poe2_trade_search or Trade2" },
            },
            required: ["slot"],
          },
        },
        skill_dps: { type: "boolean", description: "Include DPS for every skill, not just the main one. Default true, or false when compare is given; false is about 8x faster." },
        active_weapon_set: {
          type: "integer",
          enum: [1, 2],
          description: "Optional weapon set (1 or 2) to activate before measuring before/after stats, e.g. 2 to evaluate Weapon Set 2 gear and passives directly (auto-selects a compatible skill or mirrors locked Weapon 1/2 if Swap slots are empty).",
        },
        main_skill: {
          type: ["string", "integer"],
          description: "Optional skill to measure DPS against: 1-based socket group index, or a skill group label / gem name substring (default: the build's mainSocketGroup).",
        },
        export_code: {
          type: "boolean",
          description:
            "When true, serialize the mutated build via PoB2 SaveDB and return a valid PoB2 import/export code as export_code (default false).",
        },
        save_as: {
          type: "string",
          description:
            "Optional bare .xml filename to save the mutated build inside EXILE_MCP_POB_BUILDS_DIR (or the local PoB2 Builds folder) as saved_path.",
        },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_tree",
    description:
      "Decode a PoB2 build's allocated PoE2 1.0 passive tree: Keystones, class/ascendancy Notables, Ascendancy points and nodes, and Jewel Sockets. Read-only; returns { className, ascendancy, allocatedCount, keystones, notables, ascendancyNodes, jewelSockets }. Rank next nodes: poe2_pob_tree_next.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_spirit",
    description:
      "Solve exact 0/1 knapsack PoE2 Spirit reservation and the next Spirit breakpoint (build-aware when code_or_xml or code_or_url is given). Read-only; returns { build_aware, max_spirit, used_spirit, free_spirit, selected, next_breakpoint }. For full diagnostics use poe2_pob_audit.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "Optional PoB2 export code, XML, URL, or local .pob/.xml file path for build-aware Spirit reservation" },
        code_or_url: { type: "string", description: "Alias for code_or_xml (PoB2 export code, XML, URL, or file path)" },
        max_spirit: { type: "integer", description: "Override the character's total Spirit" },
        assume_quest_rewards: { type: "boolean", description: "Default true: an endgame character with PoB quest rewards unticked still has them (+100 Spirit)" },
        reserved_spirit: { type: "integer", description: "Spirit already reserved outside the solver (default 0 or parsed from build)" },
        archetype: { type: "string", enum: ["minion", "caster", "attack", "bleed", "es", "balanced"], description: "Build archetype for Spirit gem scoring: minion, caster, attack, bleed, es, or balanced" },
        objective: { type: "string", enum: ["balanced", "dps", "ehp"], description: "Optimization objective: balanced (default), dps, or ehp" },
      },
    },
  },
  {
    name: "poe2_pob_fix_gaps",
    description:
      "Solve elemental/chaos resistance and attribute (Str/Dex/Int) gaps using minimal PoE2 Runes and Soul Cores. Read-only offline solver; returns { socketPlan, socketsUsed, remainingDeficits, warnings }. Compare socketables with poe2_rune_compare or extract deficits with poe2_pob_audit.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        fire_res: { type: "number", description: "Current Fire Resistance percentage (default 75; values below 75 trigger fixes)" },
        cold_res: { type: "number", description: "Current Cold Resistance percentage (default 75; values below 75 trigger fixes)" },
        lightning_res: { type: "number", description: "Current Lightning Resistance percentage (default 75; values below 75 trigger fixes)" },
        chaos_res: { type: "number", description: "Current Chaos Resistance percentage (default 0)" },
        str_deficit: { type: "number", description: "Missing Strength needed for gear/gems" },
        dex_deficit: { type: "number", description: "Missing Dexterity needed for gear/gems" },
        int_deficit: { type: "number", description: "Missing Intelligence needed for gear/gems" },
        available_sockets: { type: "integer", description: "Available armour rune sockets to allocate across (default 8)" },
      },
    },
  },
  {
    name: "poe2_pob_supports",
    description:
      "Rank legal PoE2 support gems (Tiers 1-5 + Lineage) for the main skill or skill_name from a PoB2 code, XML, share link, or local file. Read-only; swaps each support in headless PoB when configured, else a labelled catalog estimate; honors family and Lineage caps; returns { skill, currentSupports, recommendations, calculationMethod }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        skill_name: { type: "string", description: "Optional active skill name or skill group label to audit/recommend supports for (defaults to mainSkill)" },
        top: { type: "integer", description: "Number of top support gem recommendations to return" },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_tree_next",
    description:
      "Rank next passive nodes for a PoB2 1.0 build (Notables, Keystones, Jewel Sockets) by PoB DPS and EHP gain per point. Exact shortest paths; read-only; enforces Weapon Set points; main_skill/config override main skill; no engine falls back to pathing_only; returns { candidates, calculation, main_skill, main_socket_group, config, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        max_distance: { type: "integer", minimum: 1, maximum: 10, description: "Max BFS point distance from allocated tree (default 4)" },
        focus: { type: "string", enum: ["balanced", "dps", "ehp", "jewel"], description: "Ranking objective: balanced (default), dps, ehp, or jewel" },
        weapon_set: { type: "integer", enum: [0, 1, 2], description: "Specify 1 or 2 if planning Weapon Set points (follows that set's passives, flags Keystones/Jewel Sockets blocked)" },
        limit: { type: "integer", minimum: 1, maximum: 40, description: "Maximum candidate passive nodes to return (1-40)" },
        main_skill: {
          type: ["string", "integer"],
          description: "Skill to rank DPS against: 1-based socket group index, or a skill group label / gem name substring (default: the build's mainSocketGroup)",
        },
        config: {
          type: "object",
          additionalProperties: { type: ["string", "number", "boolean"] },
          description: "Path of Building Configuration-tab overrides used for the ranking, keyed by PoB config var (e.g. { \"enemyIsBoss\": \"Pinnacle\", \"usePowerCharges\": true })",
        },
        render_svg: {
          type: "boolean",
          description: "When true, returns a game-accurate SVG of the recommended passive path (or full build constellation when svg_mode is 'overview').",
        },
        svg_mode: {
          type: "string",
          enum: ["cluster", "overview"],
          description: "Visual style when render_svg is true: 'cluster' (default) zooms onto the recommended path with mini-map and click-order key; 'overview' renders the full 5,023-node constellation.",
        },
        svg_out_path: {
          type: "string",
          description: "Optional local .svg file path to write the rendered passive tree image when local file access is enabled.",
        },
      },
    },
  },
  {
    name: "poe2_anoint_plan",
    description:
      "Optimize Amulet Anoint Notables and Liquid Emotion costs: swaps each unallocated Notable as the anoint in headless PoB. Ranks by DPS/EHP change; read-only; PoB2 1.0 recipes; live poe2scout prices when execute=true; no engine gives candidates_only (costs only, no DPS); returns { build, price_source, calculation, recommendations, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code, XML, URL, or file path; needed for DPS/EHP numbers" },
        code_or_url: { type: "string", description: "Alias for code_or_xml (PoB2 code, XML, URL, or file path)" },
        league: { type: "string", description: "PoE2 league name for live poe2scout Emotion prices" },
        focus: { type: "string", enum: ["balanced", "dps", "ehp"], description: "Ranking focus: balanced (default), dps, or ehp" },
        budget_ex: { type: "number", description: "Max Liquid Emotion total cost in ex" },
        ex_per_div: { type: "number", description: "Ex per div conversion rate (defaults to live poe2scout rate or shared fallback 266)" },
        execute: { type: "boolean", description: "Set false to skip live poe2scout fetch and use offline Emotion fallback prices" },
        limit: { type: "integer", minimum: 1, maximum: 25, description: "Maximum anoint recommendations to return (1-25)" },
      },
    },
  },
  {
    name: "poe2_rune_compare",
    description:
      "Compare PoE2 1.0 Runes, Soul Cores, Idols, and Talisman Augments for weapon or armour sockets using local-mod math. Covers diminishing returns, limit:1/isSocketBound guards, and live poe2scout prices; read-only; returns { slot, price_source, comparisons, warnings }; for resist caps alone use poe2_pob_fix_gaps.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "Optional PoB2 code, XML, URL, or file path to auto-read local Phys% and Extra-Ele%" },
        code_or_url: { type: "string", description: "Alias for code_or_xml (PoB2 code, XML, URL, or file path)" },
        slot: { type: "string", description: "Slot category (e.g. weapon, bow, wand, staff, body armour, helmet, gloves, boots, focus, shield)" },
        subslot: { type: "string", description: "Weapon subslot refinement (e.g. 'martial', 'wand_staff', 'bow')" },
        league: { type: "string", description: "PoE2 league name for live poe2scout socketable prices" },
        existing_local_phys_pct: { type: "number", description: "Existing local % increased Physical Damage on the weapon (e.g. 140)" },
        existing_extra_ele_pct: { type: "number", description: "Existing Extra Elemental Damage percentage on the character/weapon" },
        already_socketed_runes: { type: "array", items: { type: "string" }, description: "Rune or Soul Core names already socketed (enforces limit:1 socket rules)" },
        ex_per_div: { type: "number", description: "Ex per div conversion rate (defaults to live poe2scout rate or shared fallback 266)" },
        execute: { type: "boolean", description: "Set false to skip live poe2scout fetch and use offline fallback prices" },
        limit: { type: "integer", minimum: 1, maximum: 40, description: "Maximum socketable options to return (1-40)" },
      },
    },
  },
  {
    name: "poe2_upgrade_efficiency",
    description:
      "Multi-slot upgrade finder ranked by % DPS and % EHP per div: samples Trade2 candidates across the price range. Equips in headless PoB (pob_engine, else heuristic_estimate); read-only live Trade2 unless execute=false. Single slot: poe2_trade_upgrade.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        slots: { type: "array", items: { type: "string" }, description: "Slots to evaluate (default: Weapon 1, Body Armour, Amulet, Ring 1, Gloves, Helmet, Boots, Belt)" },
        budget_div: { type: "number", description: "Maximum per-slot upgrade budget in div" },
        league: { type: "string", description: "PoE2 league name for Trade2 searches" },
        ex_per_div: { type: "number", description: "Ex per div conversion rate" },
        existing_extra_ele_pct: { type: "number", description: "Existing Extra Elemental Damage percentage for heuristic weapon scaling fallback" },
        existing_inc_as_pct: { type: "number", description: "Existing % increased Attack Speed for heuristic scaling fallback" },
        candidate_items_override: { type: "object", description: "Optional map of slot -> Trade2SearchItem[] from external/browser fetches" },
        execute: { type: "boolean", description: "Set false to return per-slot Trade2 URLs offline (still evaluates candidate_items_override if provided)" },
        limit_per_slot: { type: "integer", minimum: 1, maximum: 10, description: "Maximum Trade2 listings to evaluate per slot (1-10)" },
        assume_quest_rewards: { type: "boolean", description: "Default true: unticked PoB quest rewards are treated as done for an endgame character" },
        defence_profile: {
          type: "string",
          enum: ["armour", "evasion", "es", "armour_evasion", "armour_es", "evasion_es", "armour_evasion_es", "any"],
          description: "Defence type candidates must match. Defaults to each slot's equipped base; \"any\" allows every defence type.",
        },
        goal: {
          type: "string",
          enum: ["balanced", "bossing", "mapping", "mf_rarity"],
          description: "Goal preset for objective ranking (balanced | bossing | mapping | mf_rarity).",
        },
        objective_weights: {
          type: "object",
          description: "Optional objective weight overrides: { dps, ehp, rarity, move_speed, chaos_res }.",
          properties: {
            dps: { type: "number", description: "Relative weight for DPS gain" },
            ehp: { type: "number", description: "Relative weight for EHP gain" },
            rarity: { type: "number", description: "Relative weight for Item Rarity gain" },
            move_speed: { type: "number", description: "Relative weight for Movement Speed gain" },
            chaos_res: { type: "number", description: "Relative weight for Chaos Resistance gain" },
          },
        },
        include_craft_comparison: {
          type: "boolean",
          description: "When true, attaches head-to-head buy vs. craft vs. finish-current comparison per slot.",
        },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_weights",
    description:
      "Compute build-specific stat weights in one batched headless PoB2 perturbation pass. Read-only; returns { method, dDpsPctPerUnit, dEhpPctPerUnit, normalizedWeights, topDpsVectors, topEhpVectors, trade2WeightedStats }; method 'unavailable' when no calc engine is configured. Use for Trade2 weighted filters.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        pob_code: { type: "string", description: "Alias for code_or_xml" },
        build_file: { type: "string", description: "Alias for code_or_xml (local .pob/.xml file path)" },
      },
    },
  },
  {
    name: "poe2_pob_compare",
    description:
      "Compare two PoB2 builds (code, XML, share link, or local .pob/.xml file) across DPS, EHP, Life/ES, gear slots, and passives. Also reports Gold respec cost and respecNodes; read-only; returns { buildA, buildB, deltas, respecNodes, goldRespecEstimate }. For before/after edits on one build use poe2_whatif.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_a: { type: "string", description: "Baseline PoB2 export code, XML, URL, or local .pob/.xml file path" },
        code_b: { type: "string", description: "Comparison PoB2 export code, XML, URL, or local .pob/.xml file path" },
      },
      required: ["code_a", "code_b"],
    },
  },
  {
    name: "poe2_boss_ev",
    description:
      "Compute PoE2 Pinnacle boss entry cost vs chase drop EV and ROI from static baseline estimates, not live telemetry. Per-row provenance (Kulemak is a 100-run community sample, others provisional); returns { bosses, assumptions, provenance, provenance_by_boss, caveat }. Verify live prices via poe2_prices_live.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "poe2_boss_readiness",
    description:
      "Estimate PoE2 1.0 pinnacle or hall boss readiness: kill time, defence checks vs its damage types, and a verdict. Verdict is ready/borderline/not_ready/unknown (missing boss data stays unknown); pass code_or_xml or build_file for real PoB Pinnacle DPS when configured; record_outcome logs kills/deaths locally.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        boss: { type: "string", description: "Boss name, e.g. 'Arbiter of Divinity', 'Phya', 'Sevira'" },
        character: {
          type: "object",
          description: "Optional when code_or_xml is provided. Stats: level, sheet_dps (main skill), life, energy_shield, ehp, evade_chance, deflect_chance, max_hit {physical,fire,cold,lightning,chaos}, resists {fire,cold,lightning,chaos}. A poe.ninja-style stats object with the same keys also works.",
        },
        code_or_xml: {
          type: "string",
          description: "Optional PoB2 export code, XML, pobb.in/pob.codes/poe.ninja-pob URL, or local .pob/.xml file path for PoB Pinnacle Boss simulation.",
        },
        code_or_url: {
          type: "string",
          description: "Alias for code_or_xml (PoB2 export code, XML, URL, or local .pob/.xml file path).",
        },
        pob_code: {
          type: "string",
          description: "Alias for code_or_xml (PoB2 export code or XML).",
        },
        build_file: {
          type: "string",
          description: "Alias for code_or_xml (local .pob/.xml file path).",
        },
        assume_quest_rewards: {
          type: "boolean",
          description: "Default true: unticked PoB campaign quest rewards are treated as done when simulating PoB input.",
        },
        record_outcome: {
          type: "object",
          description: "Optional attempt result to store locally: { killed, seconds, damage_taken }",
        },
      },
      required: ["boss"],
    },
  },
  {
    name: "poe2_farming_strategy",
    description:
      "Rank PoE2 1.0 Atlas farming strategies by league stage (league_start/day1_3, mid/week1_2, endgame/mid_late) and budget (low, mid, high). Read-only offline; uses static baseline estimates, not live telemetry; returns { stage, budget, strategies, provenance }. Full kit: poe2_farming_kit.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        stage: { type: "string", description: "League stage: league_start (or day1_3), mid (or week1_2), endgame (or mid_late)" },
        budget: { type: "string", description: "Budget tier: low, mid (or medium), high" },
        build_profile: {
          type: "object",
          description: "Optional build profile to attach live_farming_plan with build-fit gating and tailored <=50-char Waystone regex.",
          properties: {
            ehp: { type: "number", description: "Effective HP pool (Life + Energy Shield + mitigation)." },
            max_phys_hit: { type: "number", description: "Maximum single physical hit survived before one-shot." },
            ci: { type: "boolean", description: "True for Chaos Inoculation builds." },
            leech_dependent: { type: "boolean", description: "True when sustain depends primarily on leech." },
            regen_dependent: { type: "boolean", description: "True when sustain depends primarily on Life or ES recovery/regeneration." },
            clear_speed: { type: "string", enum: ["slow", "medium", "fast"], description: "Map clear-speed tier: slow, medium, or fast." },
            single_target_tier: { type: "string", enum: ["low", "medium", "high"], description: "Single-target boss DPS tier: low, medium, or high." },
            brick_mods: { type: "array", items: { type: "string" }, description: "Extra Waystone modifier substrings that brick this build." },
          },
        },
        live_rates: {
          type: "object",
          description: "Optional case-insensitive map of item name to live unit price in div to re-price live_farming_plan EV and rankings.",
        },
        budget_div: { type: "number", description: "Optional liquid bankroll in div for variance-safe strategy buy-in gating." },
        maps_per_hour: { type: "number", description: "Optional custom maps-per-hour override used to compute netDivPerHour in live_farming_plan." },
      },
    },
  },
  {
    name: "poe2_farming_kit",
    description:
      "Build a ready-to-run PoE2 Atlas farming kit with Waystone/Tablet Trade2 URLs, regex and checklist. Adds a Conquerors 1.0 block: 16 Castle Waystone tiers (Castle reward scaling unconfirmed) and Stronghold Supplies priority; abyss_low/mid/high, breach, ritual and delirium presets; read-only offline.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        strategy: { type: "string", description: "Preset id (abyss_low, abyss_mid, abyss_high, breach, ritual, delirium) or freeform alias (e.g. 'ulaman', 'cleansed', 'hilda')" },
        league: { type: "string", description: "Optional PoE2 league name (defaults to Conquerors of Wraeclast)" },
        avoid_hazards: { type: "array", items: { type: "string" }, description: "Waystone hazards to exclude from both the Trade2 URL and rolling regex (default: temp chains, enfeeble, monster ailment threshold)" },
        min_waystone_tier: { type: "integer", description: "Minimum Waystone Tier (default: 16)" },
        min_monster_rarity: { type: "number", description: "Minimum Monster Rarity % on Waystones (default: 30; pass 0 to omit)" },
        min_modifiers: { type: "integer", description: "Minimum explicit modifier count on Waystones (default: 6)" },
        corrupted_waystones: { type: "boolean", description: "Require corrupted Waystones when true, uncorrupted when false (default: true)" },
      },
      required: ["strategy"],
    },
  },
  {
    name: "poe2_trade_url",
    description:
      "Build a deterministic official PoE2 Trade2 search URL (zero API cost) from item, defence, DPS, price, and stat filters. Read-only offline; returns { url, live_url?, league, title, filters, query, resolved_stats? }. Execute live with poe2_trade_search; base searches via poe2_trade_bases.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name (defaults to POE2_LEAGUE / POE_LEAGUE / Conquerors of Wraeclast)" },
        base_type: { type: "string", description: "Exact PoE2 base type name (e.g. 'Breach Ring', 'Warmonger Bow')" },
        unique_name: { type: "string", description: "Exact PoE2 unique item name (e.g. 'Headhunter', 'Ingenuity')" },
        category: { type: "string", description: "Trade2 item category ID or alias (e.g. 'armour.helmet', 'weapon.bow', 'accessory.ring')" },
        rarity: { type: "string", description: "Rarity filter: normal, magic, rare, unique, or nonunique" },
        min_ilvl: { type: "integer", description: "Minimum item level" },
        max_ilvl: { type: "integer", description: "Maximum item level" },
        max_level_req: { type: "integer", description: "Maximum character level requirement" },
        min_quality: { type: "integer", description: "Minimum item quality percentage" },
        min_sockets: { type: "integer", description: "Minimum total item sockets" },
        min_rune_sockets: { type: "integer", description: "Minimum empty/modifiable augmentable rune/soul-core sockets on gear (equipment_filters.rune_sockets)" },
        min_total_augment_sockets: { type: "integer", description: "Minimum total augment sockets including socketed runes (equipment_filters.total_augment_sockets)" },
        min_dps: { type: "number", description: "Minimum total weapon DPS" },
        min_pdps: { type: "number", description: "Minimum weapon Physical DPS" },
        min_edps: { type: "number", description: "Minimum weapon Elemental DPS" },
        min_armour: { type: "number", description: "Minimum Armour rating" },
        min_evasion: { type: "number", description: "Minimum Evasion rating" },
        min_es: { type: "number", description: "Minimum Energy Shield" },
        min_spirit: { type: "number", description: "Minimum Spirit value" },
        min_block: { type: "number", description: "Minimum Block chance percentage" },
        min_ward: { type: "number", description: "Minimum Ward value" },
        min_charm_slots: { type: "integer", description: "Minimum Charm Slots (uses Belt implicit implicit.stat_1416292992 on belt scope)" },
        open_prefixes: { type: "integer", description: "Minimum empty Prefix slots (pseudo.pseudo_number_of_empty_prefix_mods)" },
        open_suffixes: { type: "integer", description: "Minimum empty Suffix slots (pseudo.pseudo_number_of_empty_suffix_mods)" },
        open_affixes: { type: "integer", description: "Minimum empty total Affix slots (pseudo.pseudo_number_of_empty_affix_mods)" },
        map_filters: TRADE2_MAP_FILTERS_SCHEMA_PROPERTY,
        stats: {
          type: "array",
          description: "AND stat filters; each entry accepts { text, min?, max?, fractured?, desecrated?, implicit? } or { id, min?, max? }.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID (e.g. 'explicit.stat_3299347043')" },
              text: { type: "string", description: "Human-readable mod text resolved against Trade2 stats (e.g. '+# to maximum Life')" },
              min: { type: "number", description: "Minimum roll value for this stat filter" },
              max: { type: "number", description: "Maximum roll value for this stat filter" },
              fractured: { type: "boolean", description: "When true, restricts this stat filter to fractured mods" },
              desecrated: { type: "boolean", description: "When true, restricts this stat filter to desecrated mods" },
              implicit: { type: "boolean", description: "When true, restricts this stat filter to implicit mods" },
            },
          },
        },
        any_stats: {
          type: "array",
          description: "COUNT/OR stat filters accepting { text|id, min?, max? }.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Human-readable mod text resolved against Trade2 stats" },
              min: { type: "number", description: "Minimum roll value for this stat filter" },
              max: { type: "number", description: "Maximum roll value for this stat filter" },
            },
          },
        },
        min_any_match: { type: "integer", description: "Minimum count of any_stats filters that must match" },
        weighted_stats: {
          type: "array",
          description: "WEIGHTED SUM stat filters accepting { text|id, weight?, min?, max? } (placed at query.stats[0] for invariant statgroup.0 sorting).",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Human-readable mod text resolved against Trade2 stats" },
              weight: { type: "number", description: "Multiplier weight for weighted_stats sum calculation" },
              min: { type: "number", description: "Minimum roll value for this stat filter" },
              max: { type: "number", description: "Maximum roll value for this stat filter" },
            },
          },
        },
        min_weighted_sum: { type: "number", description: "Minimum weighted_stats sum threshold" },
        weight_mode: { type: "string", enum: ["weight", "weight2"], description: "Trade2 weighted stat group mode: 'weight' or 'weight2'" },
        exclude_stats: {
          type: "array",
          description: "NOT/excluded stat filters accepting { text|id, min?, max? }.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Human-readable mod text resolved against Trade2 stats" },
              min: { type: "number", description: "Minimum roll value for this stat filter" },
              max: { type: "number", description: "Maximum roll value for this stat filter" },
            },
          },
        },
        corrupted: { type: "boolean", description: "True to require corrupted items; false to exclude them" },
        uncorrupted: { type: "boolean", description: "True to require uncorrupted items" },
        twice_corrupted: { type: "boolean", description: "True to require twice-corrupted items; false to exclude them" },
        fractured: { type: "boolean", description: "True to require fractured items; false to exclude them" },
        mirrored: { type: "boolean", description: "True to require mirrored items; false to exclude them" },
        non_mirrored: { type: "boolean", description: "True to require non-mirrored items" },
        desecrated: { type: "boolean", description: "True to require desecrated items; false to exclude them" },
        sanctified: { type: "boolean", description: "True to require sanctified items; false to exclude them" },
        unrevealed: { type: "boolean", description: "True to require unrevealed items; false to exclude them" },
        exclude_locked_sockets: { type: "boolean", description: "Exclude items with socket-bound runes (e.g. Serle's Triumph / Astrid's Creativity)" },
        exclude_base_types: { type: "array", items: { type: "string" }, description: "Base type names to filter out locally from returned listings" },
        indexed: { type: "string", description: "Listing age window (e.g. '1hour', '3hours', '1day', '3days', '1week')" },
        collapse: { type: "boolean", description: "Collapse duplicate listings by the same seller account when true" },
        sale_type: { type: "string", enum: ["any", "priced_with_info", "unpriced"], description: "Listing pricing mode: 'any', 'priced_with_info', or 'unpriced'" },
        max_price: { type: "string", description: "Maximum listing price (e.g. '50 ex', '5 div')" },
        status: { type: "string", description: "Listing availability status (e.g. 'securable', 'available', 'onlineleague', 'online', 'any')" },
        sort: {
          type: "string",
          enum: ["price_asc", "price_desc", "dps_desc", "pdps_desc", "edps_desc", "es_desc", "evasion_desc", "armour_desc", "weight_desc", "indexed_desc", "spirit_desc", "block_desc"],
          description: "Result sort order (default: price_asc)",
        },
        live: { type: "boolean", description: "Emit /live path URL via gzip+base64url for non-weighted queries" },
      },
    },
  },
  {
    name: "poe2_trade_search",
    description:
      "Execute a live PoE2 Trade2 search and return priced listings with trade_url, live_url, direct_url, seller, base, and key stats. Unresolved stats fail with fuzzy candidates; empty results retry relaxed under recovery; slow searches return cached partials; rate limits return a structured rate_limited payload. Zero-API link: poe2_trade_url.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name (defaults to POE2_LEAGUE / POE_LEAGUE / Conquerors of Wraeclast)" },
        base_type: { type: "string", description: "Exact PoE2 base type name (e.g. 'Breach Ring', 'Warmonger Bow')" },
        unique_name: { type: "string", description: "Exact PoE2 unique item name (e.g. 'Headhunter', 'Ingenuity')" },
        category: { type: "string", description: "Trade2 item category ID or alias (e.g. 'armour.helmet', 'weapon.bow', 'accessory.ring')" },
        rarity: { type: "string", description: "Rarity filter: normal, magic, rare, unique, or nonunique" },
        min_ilvl: { type: "integer", description: "Minimum item level" },
        max_ilvl: { type: "integer", description: "Maximum item level" },
        max_level_req: { type: "integer", description: "Maximum character level requirement" },
        min_quality: { type: "integer", description: "Minimum item quality percentage" },
        min_sockets: { type: "integer", description: "Minimum total item sockets" },
        min_rune_sockets: { type: "integer", description: "Minimum empty/modifiable augmentable rune/soul-core sockets on gear" },
        min_total_augment_sockets: { type: "integer", description: "Minimum total augment sockets including socketed runes" },
        min_dps: { type: "number", description: "Minimum total weapon DPS" },
        min_pdps: { type: "number", description: "Minimum weapon Physical DPS" },
        min_edps: { type: "number", description: "Minimum weapon Elemental DPS" },
        min_armour: { type: "number", description: "Minimum Armour rating" },
        min_evasion: { type: "number", description: "Minimum Evasion rating" },
        min_es: { type: "number", description: "Minimum Energy Shield" },
        min_spirit: { type: "number", description: "Minimum Spirit value" },
        min_block: { type: "number", description: "Minimum Block chance percentage" },
        min_ward: { type: "number", description: "Minimum Ward value" },
        min_charm_slots: { type: "integer", description: "Minimum Belt Charm Slots" },
        open_prefixes: { type: "integer", description: "Minimum empty Prefix slots" },
        open_suffixes: { type: "integer", description: "Minimum empty Suffix slots" },
        open_affixes: { type: "integer", description: "Minimum empty total Affix slots" },
        map_filters: TRADE2_MAP_FILTERS_SCHEMA_PROPERTY,
        stats: {
          type: "array",
          description: "AND stat filters; each entry accepts { text, min?, max?, fractured?, desecrated?, implicit? } or { id, min?, max? }.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID (e.g. 'explicit.stat_3299347043')" },
              text: { type: "string", description: "Human-readable mod text resolved against Trade2 stats" },
              min: { type: "number", description: "Minimum roll value for this stat filter" },
              max: { type: "number", description: "Maximum roll value for this stat filter" },
              fractured: { type: "boolean", description: "When true, restricts this stat filter to fractured mods" },
              desecrated: { type: "boolean", description: "When true, restricts this stat filter to desecrated mods" },
              implicit: { type: "boolean", description: "When true, restricts this stat filter to implicit mods" },
            },
          },
        },
        any_stats: {
          type: "array",
          description: "COUNT/OR stat filters accepting { text|id, min?, max? }.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Human-readable mod text resolved against Trade2 stats" },
              min: { type: "number", description: "Minimum roll value for this stat filter" },
              max: { type: "number", description: "Maximum roll value for this stat filter" },
            },
          },
        },
        min_any_match: { type: "integer", description: "Minimum count of any_stats filters that must match" },
        weighted_stats: {
          type: "array",
          description: "WEIGHTED SUM stat filters accepting { text|id, weight?, min?, max? }.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Human-readable mod text resolved against Trade2 stats" },
              weight: { type: "number", description: "Multiplier weight for weighted_stats sum calculation" },
              min: { type: "number", description: "Minimum roll value for this stat filter" },
              max: { type: "number", description: "Maximum roll value for this stat filter" },
            },
          },
        },
        min_weighted_sum: { type: "number", description: "Minimum weighted_stats sum threshold" },
        weight_mode: { type: "string", enum: ["weight", "weight2"], description: "Trade2 weighted stat group mode: 'weight' or 'weight2'" },
        exclude_stats: {
          type: "array",
          description: "NOT/excluded stat filters accepting { text|id, min?, max? }.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Human-readable mod text resolved against Trade2 stats" },
              min: { type: "number", description: "Minimum roll value for this stat filter" },
              max: { type: "number", description: "Maximum roll value for this stat filter" },
            },
          },
        },
        corrupted: { type: "boolean", description: "True to require corrupted items; false to exclude them" },
        uncorrupted: { type: "boolean", description: "True to require uncorrupted items" },
        twice_corrupted: { type: "boolean", description: "True to require twice-corrupted items; false to exclude them" },
        fractured: { type: "boolean", description: "True to require fractured items; false to exclude them" },
        mirrored: { type: "boolean", description: "True to require mirrored items; false to exclude them" },
        non_mirrored: { type: "boolean", description: "True to require non-mirrored items" },
        desecrated: { type: "boolean", description: "True to require desecrated items; false to exclude them" },
        sanctified: { type: "boolean", description: "True to require sanctified items; false to exclude them" },
        unrevealed: { type: "boolean", description: "True to require unrevealed items; false to exclude them" },
        exclude_locked_sockets: { type: "boolean", description: "Exclude items with socket-bound runes (e.g. Serle's Triumph / Astrid's Creativity)" },
        exclude_base_types: { type: "array", items: { type: "string" }, description: "Base type names to filter out locally from returned listings" },
        indexed: { type: "string", description: "Listing age window (e.g. '1hour', '3hours', '1day', '3days', '1week')" },
        collapse: { type: "boolean", description: "Collapse duplicate listings by the same seller account when true" },
        sale_type: { type: "string", enum: ["any", "priced_with_info", "unpriced"], description: "Listing pricing mode: 'any', 'priced_with_info', or 'unpriced'" },
        max_price: { type: "string", description: "Maximum listing price (e.g. '50 ex', '5 div')" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Listing availability status (default: available)" },
        sort: {
          type: "string",
          enum: ["price_asc", "price_desc", "dps_desc", "pdps_desc", "edps_desc", "es_desc", "evasion_desc", "armour_desc", "weight_desc", "indexed_desc", "spirit_desc", "block_desc"],
          description: "Result sort order (default: price_asc).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "Number of top listings to fetch (default 5, max 10).",
        },
        max_wait_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 25000,
          description: "Max milliseconds to wait out Trade2 rate-limit cooldowns before returning a structured rate_limited result (default 7000).",
        },
        soft_timeout_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 25000,
          description: "Soft timeout in milliseconds for the live search POST; on expiry a cached partial result is returned (partial: true), or an error with the browser URL (default 8000).",
        },
        drop_unresolved: {
          type: "boolean",
          description: "When true, drop stat filters that cannot be resolved (reported in warnings) instead of failing the search; default false (fail closed).",
        },
        zero_result_recovery: {
          type: "boolean",
          description: "When true (default), retry an empty search by relaxing stat ranges, then stat filters, then base type, and return the relaxed query under recovery; set false to disable.",
        },
      },
    },
  },
  {
    name: "poe2_trade_bases",
    description:
      "Find PoE2 crafting bases with T1/sweetspot ilvl derivation, Exceptional extra rune socket or >20% quality, and fractured mods. Guards uncorrupted/non-mirrored/non-sanctified items; read-only live Trade2 (execute=false for zero-API URL mode); returns { ilvl, ilvl_rationale, listings, trade_url, live_url?, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name (defaults to POE2_LEAGUE / POE_LEAGUE / Conquerors of Wraeclast)" },
        base_type: { type: "string", description: "Exact PoE2 base type name (e.g. 'Breach Ring', 'Warmonger Bow')" },
        category: { type: "string", description: "Trade2 item category ID or alias (e.g. 'armour.helmet', 'weapon.bow')" },
        slot: { type: "string", description: "Gear slot alias (e.g. Helmet, Body Armour, Bow, Quiver, Belt, Ring)" },
        target_ilvl: { type: "integer", description: "Explicit target minimum item level override" },
        min_ilvl: { type: "integer", description: "Minimum item level" },
        max_ilvl: { type: "integer", description: "Maximum item level" },
        target_mods: { type: "array", items: { type: "string" }, description: "Target mods used to derive T1 ilvl floor or sweetspot when target_ilvl is omitted" },
        use_sweetspot: { type: "boolean", description: "Derive dilution-minimizing ilvl via computeIlvlSweetspot" },
        exceptional: { type: "boolean", description: "Filter for Exceptional bases via extra rune sockets or >20% quality" },
        exceptional_mode: { type: "string", enum: ["sockets", "quality"], description: "Exceptional filter mode: 'sockets' (extra rune sockets) or 'quality' (>20%)" },
        rarity: { type: "string", enum: ["nonunique", "normal", "magic", "rare"], description: "Rarity filter (plain base searches default to normal/white)" },
        white_only: { type: "boolean", description: "Force white/normal rarity base search" },
        fractured_mod: { type: "string", description: "Specific fractured mod to require (auto-rewritten to fractured.stat_...)" },
        uncorrupted: { type: "boolean", description: "Require uncorrupted items (default true)" },
        non_mirrored: { type: "boolean", description: "Require non-mirrored items (default true)" },
        sanctified: { type: "boolean", description: "Filter by sanctified state (defaults to false / excluded)" },
        min_quality: { type: "integer", description: "Minimum item quality percentage" },
        min_rune_sockets: { type: "integer", description: "Minimum empty/modifiable rune/soul-core sockets" },
        min_charm_slots: { type: "integer", description: "Minimum Belt Charm Slots" },
        min_armour: { type: "number", description: "Minimum Armour rating" },
        min_evasion: { type: "number", description: "Minimum Evasion rating" },
        min_es: { type: "number", description: "Minimum Energy Shield" },
        max_price: { type: "string", description: "Maximum listing price (e.g. '50 ex', '2 div')" },
        indexed: { type: "string", description: "Listing age window (e.g. '1day', '3days')" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Listing availability status (default: available)" },
        sort: { type: "string", enum: ["price_asc", "price_desc", "es_desc", "evasion_desc", "armour_desc", "indexed_desc"], description: "Result sort order (default: price_asc)" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Number of top listings to fetch (1-10)" },
        max_wait_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 25000,
          description: "Max milliseconds to wait out Trade2 rate-limit cooldowns before giving up (default 7000).",
        },
        execute: { type: "boolean", description: "Set false to return URL/query offline without calling Trade2 API (default true)" },
        live: { type: "boolean", description: "Emit /live Trade2 URL when true" },
      },
    },
  },
  {
    name: "poe2_trade_craft_snipe",
    description:
      "Find finish-me rare craft snipes with keeper mods, guaranteed open affix slots, and optional fractured/desecrated filters. Rules-validated finish hints; read-only live Trade2 (execute=false for zero-API URL mode); returns { listings, finishHints, trade_url, live_url?, warnings }. Bases: poe2_trade_bases.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name" },
        base_type: { type: "string", description: "Exact PoE2 base type name" },
        category: { type: "string", description: "Trade2 item category ID or alias" },
        slot: { type: "string", description: "Gear slot alias (e.g. Helmet, Bow, Ring, Amulet)" },
        rarity: { type: "string", enum: ["rare", "magic", "nonunique"], description: "Item rarity filter (default: rare)" },
        min_ilvl: { type: "integer", description: "Minimum item level" },
        keeper_mods: {
          type: "array",
          description: "Required keeper mods ({ text|id, min?, max?, fractured? } or string)",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Required keeper mod text" },
              min: { type: "number", description: "Minimum roll value" },
              max: { type: "number", description: "Maximum roll value" },
              fractured: { type: "boolean", description: "When true, requires this keeper mod to be fractured" },
            },
          },
        },
        optional_mods: {
          type: "array",
          description: "Optional bonus mods counted via COUNT/OR group",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Optional bonus mod text" },
              min: { type: "number", description: "Minimum roll value" },
              max: { type: "number", description: "Maximum roll value" },
            },
          },
        },
        min_optional_match: { type: "integer", description: "Minimum number of optional_mods that must match" },
        fractured_mod: { type: "string", description: "Specific fractured mod text to require" },
        open_prefixes: { type: "integer", description: "Minimum open Prefix slots" },
        open_suffixes: { type: "integer", description: "Minimum open Suffix slots" },
        open_affixes: { type: "integer", description: "Minimum total open Affix slots" },
        fractured: { type: "boolean", description: "Require fractured items when true" },
        desecrated: { type: "boolean", description: "Require desecrated items when true" },
        unrevealed: { type: "boolean", description: "Require unrevealed desecrated items when true" },
        uncorrupted: { type: "boolean", description: "Require uncorrupted items (default true)" },
        non_mirrored: { type: "boolean", description: "Require non-mirrored items (default true)" },
        sanctified: { type: "boolean", description: "Filter by sanctified state (defaults to false / excluded)" },
        exclude_mods: {
          type: "array",
          description: "Mods that must NOT appear on matching listings",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Excluded mod text" },
              min: { type: "number", description: "Minimum roll value to exclude" },
              max: { type: "number", description: "Maximum roll value to exclude" },
            },
          },
        },
        min_dps: { type: "number", description: "Minimum total weapon DPS" },
        min_pdps: { type: "number", description: "Minimum weapon Physical DPS" },
        min_es: { type: "number", description: "Minimum Energy Shield" },
        min_spirit: { type: "number", description: "Minimum Spirit value" },
        min_rune_sockets: { type: "integer", description: "Minimum empty/modifiable rune sockets" },
        max_price: { type: "string", description: "Maximum listing price (e.g. '50 ex', '5 div')" },
        indexed: { type: "string", description: "Listing age window (e.g. '1day', '3days')" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Listing availability status" },
        sort: { type: "string", enum: ["price_asc", "price_desc", "dps_desc", "pdps_desc", "es_desc", "spirit_desc", "indexed_desc"], description: "Result sort order (default: price_asc)" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Number of top listings to fetch (1-10)" },
        execute: { type: "boolean", description: "Set false to return URL/query offline without calling Trade2 API (default true)" },
        live: { type: "boolean", description: "Emit /live Trade2 URL when true" },
      },
    },
  },
  {
    name: "poe2_trade_craft_fix_snipe",
    description:
      "Snipe unfractured, uncorrupted, non-mirrored rares with keeper mods plus 1-2 fixable junk mods. Rules-validated repair plans cover Conquerors 1.0 Forgemark and Bloodvial benches; read-only live Trade2 (execute=false for URL mode); returns { listings, repairPlans, trade_url, live_url?, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name" },
        base_type: { type: "string", description: "Exact PoE2 base type name" },
        category: { type: "string", description: "Trade2 item category ID or alias" },
        slot: { type: "string", description: "Gear slot alias (e.g. Helmet, Bow, Ring)" },
        fix_method: { type: "string", enum: ["forgemark", "bloodvial", "any"], description: "Preferred repair method: 'forgemark', 'bloodvial', or 'any'" },
        forgemark_tier: { type: "string", enum: ["standard", "greater", "perfect"], description: "Forgemark tier to validate: 'standard', 'greater', or 'perfect'" },
        min_ilvl: { type: "integer", description: "Minimum item level" },
        max_ilvl: { type: "integer", description: "Maximum item level" },
        keeper_mods: {
          type: "array",
          description: "Required keeper mods to preserve during repair",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Required keeper mod text" },
              min: { type: "number", description: "Minimum roll value" },
              max: { type: "number", description: "Maximum roll value" },
            },
          },
        },
        optional_mods: {
          type: "array",
          description: "Optional bonus mods counted via COUNT/OR group",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Optional bonus mod text" },
              min: { type: "number", description: "Minimum roll value" },
              max: { type: "number", description: "Maximum roll value" },
            },
          },
        },
        min_optional_match: { type: "integer", description: "Minimum count of optional_mods that must match" },
        junk_mods: {
          type: "array",
          description: "Targetable unwanted/junk mods to remove or reforge",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Raw Trade2 stat ID" },
              text: { type: "string", description: "Junk mod text to target" },
              min: { type: "number", description: "Minimum roll value" },
              max: { type: "number", description: "Maximum roll value" },
            },
          },
        },
        target_replacement_mods: { type: "array", items: { type: "string" }, description: "Desired replacement mods to validate after removing junk mods" },
        exclude_locked_sockets: { type: "boolean", description: "Exclude items with socket-bound runes (e.g. Serle's Triumph / Astrid's Creativity)" },
        exclude_base_types: { type: "array", items: { type: "string" }, description: "Base type names to filter out locally" },
        min_dps: { type: "number", description: "Minimum total weapon DPS" },
        min_pdps: { type: "number", description: "Minimum weapon Physical DPS" },
        min_es: { type: "number", description: "Minimum Energy Shield" },
        min_spirit: { type: "number", description: "Minimum Spirit value" },
        min_rune_sockets: { type: "integer", description: "Minimum empty/modifiable rune sockets" },
        max_price: { type: "string", description: "Maximum listing price (e.g. '50 ex', '5 div')" },
        indexed: { type: "string", description: "Listing age window" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Listing availability status" },
        sort: { type: "string", description: "Result sort order (default: price_asc)" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Number of top listings to fetch (1-10)" },
        execute: { type: "boolean", description: "Set false to return URL/query offline without calling Trade2 API (default true)" },
        live: { type: "boolean", description: "Emit /live Trade2 URL when true" },
      },
    },
  },
  {
    name: "poe2_bulk_craft",
    description:
      "White-base (rarity: normal) bulk crafting and miss-resale EV planner using ESSENCE_CATALOG_1_0. Uses live poe2scout/Trade2 prices (offline fallback when execute=false), PoE2 no-Scouring base math, and break-even resale; read-only; returns { best_strategy, strategies, white_base_trade_url, price_source, assumptions, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        base_type: { type: "string", description: "White crafting base name (e.g. Warmonger Bow, Twilight Wand, Breach Ring)" },
        target_mods: { type: "array", items: { type: "string" }, description: "1-2 target modifiers (e.g. ['+4 to Level of all Projectile Skills', '% increased Physical Damage'])" },
        ilvl: { type: "integer", description: "Target item level for the bases (default 82)" },
        essence_name: { type: "string", description: "Optional specific Greater/Perfect Essence name to evaluate" },
        batch_size: { type: "integer", minimum: 1, maximum: 500, description: "Number of white bases in the crafting batch (1-500)" },
        league: { type: "string", description: "PoE2 league name for live base and currency prices" },
        ex_per_div: { type: "number", description: "Override ex per div exchange rate" },
        base_price_ex: { type: "number", description: "Override cost per white base in ex" },
        essence_price_ex: { type: "number", description: "Override cost per Essence in ex" },
        hit_resale_div: { type: "number", description: "Expected resale value of a hit item in div. If omitted, a visible 4-div placeholder is used and flagged via assumptions.hit_resale_is_placeholder plus a warning; supply a live comparable to replace it." },
        miss_resale_ex: { type: "number", description: "Expected salvage/resale value of a missed item in ex" },
        execute: { type: "boolean", description: "Set false for offline EV calculation without live Trade2/poe2scout requests" },
      },
      required: ["base_type", "target_mods"],
    },
  },
  {
    name: "poe2_profit_craft",
    description:
      "PoE 2 1.0.1 profit-craft scanner across 12 verified meta archetypes using computeCraftPlan. Uses live poe2scout currency prices (ex/div) and tiered partial-hit resale; read-only; returns { executed, opportunities, warnings } with exact break_even_resale_div (no fabricated profit when execute=false and no overrides).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name for live poe2scout and Trade2 comp prices" },
        archetypes: {
          type: "array",
          items: { type: "string" },
          description: `Optional archetype IDs or build tags to filter (${PROFIT_CRAFT_ARCHETYPES_1_0.map((a) => a.id).join(", ")})`,
        },
        max_bankroll_div: { type: "number", description: "Filter out crafts whose p50 bankroll exceeds this div cap" },
        ex_per_div: { type: "number", description: "Override ex per div rate" },
        execute: { type: "boolean", description: "Set true to fetch live poe2scout currency prices and Trade2 comp resale prices (default false)" },
        resale_overrides: {
          type: "object",
          description: "Optional map of archetype ID -> { jackpot_div, partial_div?, brick_ex?, base_ex? }",
        },
        sims: { type: "integer", minimum: 200, maximum: 2000, description: "Monte Carlo simulation count per archetype (200-2000)" },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Maximum profit-craft opportunities to return (1-50)" },
      },
    },
  },
  {
    name: "poe2_trade_upgrade_search",
    description:
      "Constraint-aware gear upgrade finder from resists, attributes, spirit, level, and current item. Builds the Trade2 query, keeps same-defence bases, rejects constraint violations, and returns top matches. Read-only live Trade2; PoB2-aware: poe2_trade_upgrade.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        slot: {
          type: "string",
          enum: ["ring", "belt", "boots", "gloves", "helmet", "body_armour", "amulet", "bow", "quiver"],
          description: "Equipment slot to upgrade",
        },
        league: { type: "string", description: "PoE2 league name for Trade2 search" },
        budget_div: { type: "number", description: "Max price in divines" },
        character: {
          type: "object",
          description:
            "level (default 85), resists {fire,cold,lightning,chaos}, poe_ninja_source (adds +10% elemental resist), attributes/min_attributes {str,dex,int}, spirit {total,used}, defence_profile (evasion|evasion_es|es|armour|any), notables (allocated passive notable names such as 'Subterfuge Mask', which forces Energy Shield helmet candidates), baseline_dps, skill, damage_profile {base_phys,base_cold,base_light,base_fire,extra_cold_pct,extra_ele_pct,inc_generic_pct,inc_cold_pct,cold_pen_mult,inc_as_pct}",
        },
        current_item: {
          description:
            "Raw item text, or structured {fire_res,cold_res,light_res,chaos_res,str,dex,int,life,es,evasion,spirit,charm_slots,flat_phys,flat_cold,flat_light,flat_fire,inc_cold_pct,attack_speed_pct}",
        },
        base_type: {
          type: "string",
          description: "Base type of the equipped item (e.g. Polished Bracers). Sets the defence type candidates must match when current_item is structured.",
        },
        defence_profile: {
          type: "string",
          enum: ["armour", "evasion", "es", "armour_evasion", "armour_es", "evasion_es", "armour_evasion_es", "any"],
          description:
            "Defence type candidate armour bases must match. Defaults to the current item's base (Armour, Evasion, Energy Shield or a combination). Use \"any\" to allow every defence type.",
        },
        preferences: {
          type: "object",
          description:
            "exclude_flat_elements, preserve_charm_slots, min_chaos_res, min_life, min_evasion, min_es, min_rarity, min_move_speed, want_attributes, min_attribute_bonus, strict_constraints, max_results (default 5), dry_run",
        },
        strict_constraints: {
          type: "boolean",
          description: "When true, hard-rejects candidates that break resist, attribute, or Spirit constraints instead of allowing rune compensation.",
        },
        dual_pass: {
          type: "boolean",
          description: "When true, executes a second search pass sorted by slot-appropriate power under the same budget_div cap (default: false).",
        },
        max_req_level: {
          type: "integer",
          description: "Optional explicit upper cap on item required level (overrides character.level when set).",
        },
        exclude_bases: {
          type: "array",
          items: { type: "string" },
          description: "Case-insensitive item base type names to exclude from upgrade candidates.",
        },
        exclude_mods: {
          type: "array",
          items: { type: "string" },
          description: "Mod line patterns to exclude from upgrade candidates (use '#' as a numeric wildcard, case-insensitive).",
        },
        zero_dead_mods: {
          type: "boolean",
          description: "When true, rejects upgrade candidates that carry any detected off-archetype dead mod.",
        },
        swappable_rune_sockets: {
          type: "integer",
          description: "Number of open or replaceable armour/general rune sockets available to compensate small resist or attribute deficits.",
        },
        resist_overcap: {
          type: "object",
          description: "Optional uncapped resistance overcap percentages above the 75% cap (e.g. { fire: 12, cold: 4 }).",
          properties: {
            fire: { type: "number", description: "Fire Resistance overcap percentage above cap." },
            cold: { type: "number", description: "Cold Resistance overcap percentage above cap." },
            lightning: { type: "number", description: "Lightning Resistance overcap percentage above cap." },
            chaos: { type: "number", description: "Chaos Resistance overcap percentage above target or cap." },
          },
        },
      },
      required: ["slot", "budget_div"],
    },
  },
  {
    name: "poe2_meta_snapshot",
    description:
      "Manage local peer/ladder snapshots (~/.exile-mcp/cache): save peers, ingest poe.ninja JSON, query peers, or list. Also slot consensus and build compare; mutates the local cache. Live shares: poe2_meta_live. SQLite builds: poe2_ninja_builds.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["save", "get", "compare", "list", "ingest", "peers"], description: "Snapshot operation: save, get, compare, list, ingest, or peers" },
        slug: { type: "string", description: "Snapshot name (lowercase letters, digits, - and _); derived from league, class and skill on save when omitted" },
        cache_dir: { type: "string", description: "Optional local cache directory override (defaults to ~/.exile-mcp/cache)" },
        league: { type: "string", description: "PoE2 league name" },
        class: { type: "string", description: "Character base class filter (e.g. 'Ranger', 'Witch')" },
        ascendancy: { type: "string", description: "Filter or target ascendancy (e.g. 'Deadeye')" },
        skill: { type: "string", description: "Main skill name filter (e.g. 'Lightning Arrow')" },
        level_min: { type: "integer", description: "Minimum character level filter" },
        level_max: { type: "integer", description: "Maximum character level filter" },
        excluded_items: { type: "array", items: { type: "string" }, description: "Item or unique names to exclude when filtering peers" },
        peers: {
          type: "array",
          description: "Optional on save (auto-populates from peer cache + poe2_meta_live + builds-1.0.json when omitted): {name, level, dps, ascendancy[], slots {...}, stats}",
          items: { type: "object" },
        },
        ninja_characters: {
          description: "For action='ingest': raw poe.ninja character JSON string, object, or array of character JSONs to normalize and cache as peers",
        },
        code_or_xml: {
          type: "string",
          description: "For action='compare': optional PoB2 export code, XML, URL, or file path to extract your build automatically instead of passing mine",
        },
        fetch_live: { type: "boolean", description: "Whether save may fetch live poe.ninja top builds when cache has fewer than min_peers" },
        refresh: { type: "boolean", description: "Force refreshing live peers on save" },
        min_peers: { type: "integer", description: "Minimum cached peers before fetching live fallback" },
        limit: { type: "integer", description: "Max peers to return/include" },
        ttl_hours: { type: "number", description: "Snapshot freshness TTL in hours" },
        mine: { type: "object", description: "compare: your {slots, stats, dps} in the same shape as a peer" },
      },
      required: ["action"],
    },
  },
  {
    name: "poe2_jewel_recommend",
    description:
      "Evaluate equipped jewels (removed mods, dead Life on CI, low ilvl, Limited-to-1 conflicts). Recommends unique and rare PoE2 1.0 jewels with budget filters, Trade2 URLs, optional live prices, and PoB calculation; read-only; returns { equipped_jewels, recommendations, warnings }. Test one jewel: poe2_whatif.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "Optional PoB2 export code, XML, URL, or file path" },
        ascendancy: { type: "string", description: "Ascendancy name for archetype mode (e.g. 'Deadeye')" },
        skill: { type: "string", description: "Main skill name for archetype mode (e.g. 'Ice Shot')" },
        damage_focus: { type: "string", description: "Optional damage focus (e.g. 'cold', 'lightning', 'fire', 'physical', 'chaos')" },
        focus: { type: "string", enum: ["dps", "ehp", "balanced"], description: "Ranking focus: balanced (default), dps, or ehp" },
        budget_div: { type: "number", description: "Optional maximum budget in divines" },
        league: { type: "string", description: "PoE2 league name for Trade2 URLs and live poe2scout prices" },
        target_node_id: { type: "integer", description: "Optional passive tree jewel socket node ID for PoB what-if simulation" },
        limit: { type: "integer", description: "Maximum jewel recommendations to return (default 6, max 15)" },
        execute: { type: "boolean", description: "Run PoB what-if calculation when engine is available" },
        live_prices: { type: "boolean", description: "Fetch live poe2scout jewel prices" },
      },
    },
  },
  {
    name: "poe2_trade_upgrade",
    description:
      "PoB2-aware slot upgrade finder: detects Subterfuge Mask (node 55193), CI, and Kalandra's Touch. Builds a weighted Trade2 search with post-removal resist/attribute/spirit deficits (execute=false for URL only). Multi-slot: poe2_upgrade_efficiency. Non-PoB: poe2_trade_upgrade_search.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        pob_code: { type: "string", description: "Alias for code_or_xml" },
        pob_file: { type: "string", description: "Alias for code_or_xml" },
        slot: {
          type: "string",
          description: "Target equipment slot (Helmet, Body Armour, Gloves, Boots, Amulet, Ring 1, Ring 2, Belt, Weapon 1, Weapon 2, Jewel)",
        },
        budget_div: { type: "number", description: "Max budget in div (e.g. 5)" },
        max_price: { type: "string", description: "Explicit max price string (e.g. '5 div', '150 ex')" },
        preset: {
          type: "string",
          enum: ["bow", "quiver", "subterfuge_helm", "spirit_hybrid_chest", "attack_ring", "amulet", "charm_belt", "jewel"],
          description: "Optional upgrade stat weighting preset overriding automatic slot detection",
        },
        defence_profile: {
          type: "string",
          enum: ["armour", "evasion", "es", "armour_evasion", "armour_es", "evasion_es", "armour_evasion_es", "any"],
          description: "Defence type listings must match. Defaults to the equipped item's base; \"any\" allows every defence type.",
        },
        league: { type: "string", description: "PoE2 league name for Trade2 search" },
        include_resists: { type: "boolean", description: "Include post-removal elemental/chaos resist floors in the query (default true)" },
        include_attributes: { type: "boolean", description: "Include post-removal Str/Dex/Int deficit floors in the query (default true)" },
        preserve_baseline: { type: "boolean", description: "Require candidates to preserve key defensive/DPS baselines from the equipped item" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Listing availability status" },
        rarity: { type: "string", enum: ["normal", "magic", "rare", "unique", "nonunique"], description: "Rarity filter (defaults to 'rare' for finished gear upgrades)" },
        sort: { type: "string", enum: ["weight_desc", "price_asc", "es_desc", "dps_desc", "spirit_desc", "indexed_desc"], description: "Result sort order (default: weight_desc)" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Number of top listings to fetch (1-10)" },
        execute: { type: "boolean", description: "Set false to return URL/query offline without calling Trade2 API (default true)" },
        live: { type: "boolean", description: "Emit /live Trade2 URL when true" },
      },
      required: ["slot"],
    },
  },
  {
    name: "poe2_trade_exchange",
    description:
      "Build a deterministic official PoE2 Currency Exchange bulk trade URL for want/have currency pairs (zero API rate-limit cost). Read-only offline URL builder; returns { url, league, want, have, min_stock }. Use for Currency Exchange links; prefer poe2_prices_live for live ratios or poe2_econ_arbitrage to scan bid-ask spreads.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name (defaults to POE2_LEAGUE / POE_LEAGUE / Conquerors of Wraeclast)" },
        want: { type: "array", items: { type: "string" }, description: "Currency IDs or short names you want to buy (e.g. ['div'])" },
        have: { type: "array", items: { type: "string" }, description: "Currency IDs or short names you are paying with (e.g. ['ex'])" },
        min_stock: { type: "integer", description: "Minimum seller stock required" },
      },
      required: ["want", "have"],
    },
  },
  {
    name: "poe2_econ_arbitrage",
    description:
      "Scan Currency Exchange bid-ask spreads from supplied quotes and rank arbitrage opportunities by ex profit per 10k Gold. Read-only offline calculation; returns { opportunities, skipped }. Use on live market quotes from poe2_prices_live or manual orderbook observations; prefer poe2_trade_exchange to generate Currency Exchange links.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        quotes: {
          type: "array",
          description: "Array of currency pair bid/ask quotes to evaluate for arbitrage",
          items: {
            type: "object",
            properties: {
              pair: { type: "string", description: "Display pair label (e.g. 'div/ex')" },
              base: { type: "string", description: "Base currency name (e.g. 'div')" },
              quote: { type: "string", description: "Quote currency name (e.g. 'ex')" },
              bidEx: { type: "number", description: "Highest buy bid price in ex" },
              askEx: { type: "number", description: "Lowest sell ask price in ex" },
              volume24h: { type: "number", description: "Optional 24-hour market volume" },
              goldFeePerUnit: { type: "number", description: "Currency Exchange Gold fee per unit traded" },
            },
          },
        },
        min_spread_pct: { type: "number", description: "Minimum bid-ask spread percentage to report" },
        default_gold_fee: { type: "integer", description: "Fallback Gold fee per unit when quote.goldFeePerUnit is omitted" },
        limit: { type: "integer", description: "Maximum ranked arbitrage opportunities to return" },
      },
    },
  },
  {
    name: "poe2_price_item",
    description:
      "Price a PoE2 item: live Trade2 comp quartiles or a labelled zero-comp heuristic. pricingMethod/priceSource flag the fallback (low confidence). poe2_price_batch for tabs, poe2_prices_live for raw rates.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Raw Ctrl+C or Ctrl+Alt+C item tooltip" },
        league: { type: "string", description: "PoE2 league name for live Trade2 comps and Currency Exchange rates" },
        league_stage: { type: "string", enum: ["day1_3", "week1_2", "mid_late"], description: "League economy stage for valuation scaling" },
        divine_in_exalted: { type: "number", description: "Override ex per div rate (pair with chaos_per_divine to skip live Currency Exchange lookup)" },
        chaos_per_divine: { type: "number", description: "Override the live chaos-per-divine rate (supply with divine_in_exalted to skip the Currency Exchange lookup)." },
        live_comps: { type: "boolean", description: "Set false to skip live Trade2 comps and use the heuristic only (default true)." },
        allow_heuristic_guess: {
          type: "boolean",
          description:
            "When true, allow the zero-comp heuristic to emit guessed ex/div ranges if live Trade2 comps are unavailable or thin (default false).",
        },
        meta_context: {
          type: "object",
          description: "Optional live meta context ({ topAscendancies: [{ name, sharePct }], hotSkills, hotBases }) to scale valuation by build demand.",
        },
      },
      required: ["item_text"],
    },
  },
  {
    name: "poe2_commander_plan",
    description:
      "Plan Conquerors of Wraeclast 1.0 Commander Waystones and Tablets via a provisional heuristic ROI model. Built pre-launch (aligned with 1.0.0c), no Commander telemetry ingested; decides dispatch, manual pilot, or sell from tier, hazards, readiness and offline hours; returns { decision, expectedRoiEx, survivalChance, warnings, caveat, provenance }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        waystone_tier: { type: "integer", minimum: 1, maximum: 16, description: "Waystone tier (1-16)" },
        waystone_mods: { type: "integer", minimum: 0, maximum: 8, description: "Number of explicit modifiers on the Waystone (0-8)" },
        has_lethal_hazards: { type: "boolean", description: "True if the Waystone carries lethal hazards for the Commander" },
        tablet_count: { type: "integer", minimum: 0, maximum: 3, description: "Number of Precursor Tablets inserted (0-3)" },
        input_cost_ex: { type: "number", description: "Total Waystone + Tablet input cost in ex" },
        commander_power: { type: "integer", minimum: 1, maximum: 100, description: "NPC Commander power rating (1-100)" },
        troop_tier: {
          type: "string",
          enum: ["standard", "veteran", "elite"],
          description: "Patch 1.0.0c Atlas Outpost troop tier: standard (1.0x), veteran (+50% Army Power), elite (+100% Army Power)",
        },
        offline_hours: { type: "number", minimum: 1, maximum: 24, description: "Expected offline duration in hours (1-24)" },
        commanders: { type: "integer", minimum: 1, maximum: 3, description: "Number of available Commanders (1-3)" },
        stage: { type: "string", enum: ["day1_3", "week1_2", "mid_late"], description: "League economy stage for drop valuation" },
      },
      required: ["waystone_tier", "input_cost_ex"],
    },
  },
  {
    name: "poe2_pob_roadmap",
    description:
      "Solve multi-slot joint gear/rune/jewel upgrades across 4 budget tiers (0.5, 2, 10, 50+ div) or a custom budget_div with Pareto frontiers. Read-only; takes a PoB2 build or explicit baseline (errors cleanly if both omitted); returns { baseline, tiers }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        baseline: { type: "object", description: "Explicit character baseline ({ fireRes, coldRes, lightningRes, chaosRes, dps, ehp, spirit? }) when code_or_xml is omitted" },
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        candidates: { type: "array", items: { type: "object" }, description: "Optional candidate upgrade items ({ id, slot, label, source, costDiv, deltaDpsPct, deltaEhpPct, ... })" },
        budget_div: { type: "number", description: "Optional custom target budget in div (e.g. 100)" },
        ele_cap: { type: "number", description: "Target elemental resistance cap percentage (default 75)" },
        ehp_weight: { type: "number", description: "Relative EHP weighting when goal/objective_weights are omitted" },
        beam_width: { type: "integer", description: "Beam search width for Pareto bundle exploration" },
        goal: {
          type: "string",
          enum: ["balanced", "bossing", "mapping", "mf_rarity"],
          description: "Goal preset for objective ranking (balanced | bossing | mapping | mf_rarity).",
        },
        objective_weights: {
          type: "object",
          description: "Optional objective weight overrides: { dps, ehp, rarity, move_speed, chaos_res }.",
          properties: {
            dps: { type: "number", description: "Relative weight for DPS gain" },
            ehp: { type: "number", description: "Relative weight for EHP gain" },
            rarity: { type: "number", description: "Relative weight for Item Rarity gain" },
            move_speed: { type: "number", description: "Relative weight for Movement Speed gain" },
            chaos_res: { type: "number", description: "Relative weight for Chaos Resistance gain" },
          },
        },
      },
    },
  },
  {
    name: "poe2_meta_live",
    description:
      "Fetch live public poe.ninja PoE2 build meta and ascendancy shares with optional ascendancy, skill, and level filters. Degrades to long-TTL cache or bundled builds on failure; read-only HTTP GET. Peers: poe2_meta_snapshot. SQLite: poe2_ninja_builds.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name" },
        mode: { type: "string", description: "Ladder mode filter: sc, hc, ssf, or hcssf" },
        ascendancy: { type: "string", description: "Filter builds by ascendancy name (e.g. 'Deadeye')" },
        skill: { type: "string", description: "Filter builds by main skill name (e.g. 'Lightning Arrow')" },
        min_level: { type: "integer", description: "Minimum character level filter" },
        max_level: { type: "integer", description: "Maximum character level filter" },
        include_top_builds: { type: "boolean", description: "Include matching top ladder build entries in the response" },
      },
    },
  },
  {
    name: "poe2_prices_live",
    description:
      "Fetch live public poe2scout PoE2 currency, omen, fragment, and unique prices. Read-only live HTTP GET, paced ~2 req/s and honoring 429 Retry-After; failures serve a 24h last-good cache with source and age. Returns { source, fetched_at, age, age_seconds, stale, degraded, degraded_note?, league, resolvedLeague, exPerDiv?, items, warning? }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name" },
        category: { type: "string", description: "poe2scout category (currency, ritual [omens], essences, breach [catalysts], delirium [liquid emotions], abyss, runes, idol, ultimatum, expedition, fragments, incursion, jewel, armour, weapon, accessory, flask; aliases like 'omen'/'omens'/'jewels'/'idols' are normalized automatically)" },
        kind: { type: "string", description: "Optional sub-kind filter within the category" },
        categories: { type: "array", items: { type: "string" }, description: "Optional list of categories (or comma-separated category) fetched in parallel (max 6); returns { by_category }" },
        query: { type: "string", description: "Optional case-insensitive substring filter matched against item name/type" },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Optional maximum number of items to return per category" },
      },
    },
  },
  {
    name: "poe2_hype_scan",
    description:
      "Scan breakout signals from Reddit PoE2 posts, YouTube creator feeds, and local transcript directories (remote failures degrade to warnings). Read-only; returns { query, reddit, creatorPulse, transcripts, warnings? }. Creator velocity only: poe2_creator_pulse.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional skill, unique, or ascendancy filter string" },
        subreddit: { type: "string", description: "Subreddit to scan (default: PathOfExile2)" },
        transcript_dir: { type: "string", description: "Optional local directory path containing creator video transcripts" },
        include_reddit: { type: "boolean", description: "When false alongside transcript_dir, skips live Reddit fetching" },
        include_creators: { type: "boolean", description: "Include live YouTube creator pulse signals (default true)" },
        days: { type: "integer", description: "Lookback window in days" },
        limit: { type: "integer", description: "Maximum posts/videos to return per source" },
      },
    },
  },
  {
    name: "poe2_creator_pulse",
    description:
      "Scan YouTube Atom RSS feeds across curated and user-added PoE2 1.0 creators for breakout builds and views/hr velocity. Flags bait/nerf warnings and guide links; no API keys; read-only HTTP GET; returns { creatorsScanned, creatorsSucceeded, creatorsFailed, videoCount, breakoutBuilds, videos, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Optional skill, ascendancy, or keyword filter" },
        creators: { type: "array", items: { type: "string" }, description: "Optional subset of creator names or handles to scan" },
        days: { type: "integer", description: "Lookback window in days" },
        max_creators: { type: "integer", description: "Maximum number of tracked creator feeds to fetch" },
        limit: { type: "integer", description: "Maximum video signals to return" },
        include_all_patches: { type: "boolean", description: "Include videos from older patches instead of filtering to current 1.0 patch" },
      },
    },
  },
  {
    name: "poe2_build_guides",
    description:
      "Search bundled PoE2 1.0 indexed builds (metadata, key bases, desired mods, links) plus live creator guide links. Live links come from pobb.in/Mobalytics/Maxroll top creators' latest uploads; offline=true skips network; read-only; returns { source, indexedBuildCount, indexedBuilds, guideCount, guides }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Skill, build name, or keyword search query" },
        ascendancy: { type: "string", description: "Filter builds by ascendancy (e.g. 'Deadeye', 'Stormweaver')" },
        creators: { type: "array", items: { type: "string" }, description: "Optional list of creator names/handles to restrict live guide scans" },
        days: { type: "integer", description: "Lookback window in days for live creator uploads" },
        require_pob: { type: "boolean", description: "Only return live guides that include a pobb.in/pob.codes link when true" },
        offline: { type: "boolean", description: "Return instant offline bundled/updated build index without hitting live YouTube RSS" },
        limit: { type: "integer", description: "Maximum builds/guides to return" },
      },
    },
  },
  {
    name: "poe2_creators_manage",
    description:
      "List tracked PoE2 creators/sources, add a YouTube creator (@handle, URL, or UC... ID) or custom RSS feed to ~/.exile-mcp/creators-custom.json, remove a custom source (destructive), or discover untracked creators from Reddit chatter. Mutates the local file on add/remove; performs SSRF checks.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "add", "remove", "discover"], description: "Registry action: list, add, remove, or discover" },
        name: { type: "string", description: "Creator display name (required for remove when channel_id/youtube/feed_url omitted)" },
        youtube: { type: "string", description: "YouTube handle or URL (e.g. '@Fubgun' or 'https://www.youtube.com/@Fubgun')" },
        channel_id: { type: "string", description: "YouTube channel ID starting with 'UC...'" },
        feed_url: { type: "string", description: "Custom HTTPS Atom/RSS feed URL (for non-YouTube sources)" },
        focus: { type: "string", description: "Creator specialty tag (e.g. 'crafting', 'bossing', 'endgame')" },
        guide_sites: { type: "array", items: { type: "string" }, description: "Associated guide domains (e.g. ['mobalytics.gg', 'maxroll.gg'])" },
        query: { type: "string", description: "For action='discover': optional Reddit search filter" },
        subreddit: { type: "string", description: "For action='discover': subreddit to scan (default: PathOfExile2)" },
        limit: { type: "integer", description: "For action='discover': maximum candidates to return" },
      },
      required: ["action"],
    },
  },
  {
    name: "poe2_check_copy",
    description:
      "Check PoE2 guide, alert, or chat copy against player-natural glossary rules. Flags awkward currency phrasings, mis-capitalised units, and deprecated orb names. Read-only offline linter; returns { ok, issues }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Player-facing PoE2 guide, alert, or chat copy to validate" },
      },
      required: ["text"],
    },
  },
  {
    name: "poe2_report_outcome",
    description:
      "Report an actual PoE2 rare sale (Ctrl+C item text + sold price) via HTTPS POST to calibrate exile-mcp pricing and open datasets. dry_run=true previews the sanitized payload; returns { sent, dryRun, endpoint, parsedSoldEx, estimatedMinEx, estimatedMaxEx, envelope }. Only for confirmed sales; bugs: poe2_submit_feedback.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Ctrl+C PoE2 item tooltip text" },
        sold_price: { type: "string", description: "Actual sold price (e.g. '4 div', '180 ex', '60 chaos')" },
        league: { type: "string", description: "PoE2 league name (default: Conquerors of Wraeclast)" },
        league_stage: {
          type: "string",
          enum: ["day1_3", "week1_2", "mid_late"],
          description: "League economy stage when the item sold",
        },
        divine_in_exalted: { type: "number", description: "Optional current ex per div exchange rate (e.g. 266)" },
        notes: { type: "string", description: "Optional short non-PII note (e.g. 'sold in 10 mins')" },
        dry_run: { type: "boolean", description: "If true, returns the sanitized payload without transmitting" },
      },
      required: ["item_text", "sold_price"],
    },
  },
  {
    name: "poe2_import_build_file",
    description:
      "Parse a PoE2 1.0 .build JSON file, .build folder, or .zip bundle (e.g. Mobalytics) into ascendancy, skill links, gear bases, and tree themes. Offline local tool; save=true upserts into ~/.exile-mcp/builds-custom.json for poe2_build_guides and poe2_price_item.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Local filesystem path to a .zip, .build file, or folder of .build files" },
        build_json: { type: "string", description: "Raw JSON text of a single .build file" },
        zip_base64: { type: "string", description: "Base64-encoded .zip archive containing .build files" },
        bundle_name: { type: "string", description: "Optional build title override" },
        save: { type: "boolean", description: "If true, persists the parsed build into ~/.exile-mcp/builds-custom.json so poe2_build_guides & poe2_price_item use it automatically" },
      },
    },
  },
  {
    name: "poe2_filter_audit",
    description:
      "Audit a PoE2 loot filter (.filter text or path) against a curated 1.0 valuables checklist and clutter rules. Checklist covers currency, Omens, chase Runes/Idols, ilvl 82+ bases, and pinnacle keys; optional PoB build protects equipped crafting bases. Read-only; returns hidden valuables, clutter warnings, and an override patch.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        filter_text: { type: "string", description: "Raw .filter file text or local path to a .filter file" },
        strictness: {
          type: "string",
          enum: ["mapping", "juiced", "uber_juiced"],
          description: "Target mapping strictness for clutter detection (default: mapping)",
        },
        code_or_xml: { type: "string", description: "Optional PoB2 build code, XML, or local .xml path to protect build-specific crafting bases" },
        league: { type: "string", description: "Optional league name" },
        simulate_items: { type: "array", items: { type: "string" }, description: "Optional raw Ctrl+C item tooltips to simulate dropping through the filter top-to-bottom." },
      },
      required: ["filter_text"],
    },
  },
  {
    name: "poe2_filter_patch",
    description:
      "Deterministically patch a PoE2 loot filter (.filter text or path) without mangling NeverSink structure or comments. Can unhide BaseTypes or UnidentifiedItemTier Magic/Rare blocks, insert crafting-base rescue blocks, unhide splinters, and optionally audit the result. Read-only; returns patched_text in memory.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        filter_text: { type: "string", description: "Raw .filter file text or local path to a .filter file" },
        unhide_basetypes: { type: "array", items: { type: "string" }, description: "BaseType names to unhide from Hide blocks (e.g. ['Armourer\\'s Scrap', 'Blacksmith\\'s Whetstone'])" },
        unhide_unidentified_tiers: {
          type: "array",
          description: "UnidentifiedItemTier rules to flip from Hide to Show",
          items: {
            type: "object",
            properties: {
              rarity: { type: "string", enum: ["Magic", "Rare"], description: "Target item rarity: Magic or Rare" },
              min_tier: { type: "integer", description: "Minimum UnidentifiedItemTier to unhide (e.g. 4 or 5)" },
              base_tier: { type: "string", enum: ["a", "b", "j", "all"], description: "Optional NeverSink base-tier marker filter: a, b, j, or all" },
            },
            required: ["rarity", "min_tier"],
          },
        },
        rescue_crafting_bases: {
          type: "object",
          description: "Optional crafting base rescue rule inserted above the first Show/Hide block",
          properties: {
            min_ilvl: { type: "integer", description: "Minimum ItemLevel for rescued crafting bases (default: 82)" },
            max_rarity: { type: "string", enum: ["Normal", "Magic", "Rare"], description: "Maximum Rarity for rescued crafting bases (default: Magic)" },
            base_types: { type: "array", items: { type: "string" }, description: "BaseType names to rescue (e.g. ['Warmonger Bow', 'Gemini Bow'])" },
          },
          required: ["base_types"],
        },
        show_splinters: { type: "array", items: { type: "string" }, description: "Splinter BaseTypes to flip from Hide to Show (e.g. ['Breach Splinter', 'Simulacrum Splinter'])" },
        run_audit: { type: "boolean", description: "When true, runs poe2_filter_audit on the patched filter text and includes the audit report" },
      },
      required: ["filter_text"],
    },
  },
  {
    name: "poe2_price_batch",
    description:
      "Bulk price-check up to 25 PoE2 items in one rate-limit-aware pass. Shares Currency Exchange rates, switches remaining items to heuristic on a Trade2 429, sorts highest value first, and highlights multi-div gems. Read-only live (offline when live_comps=false); returns { results, highlights, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: { type: "string" },
          description: "Array of raw in-game Ctrl+C item texts (max 25)",
        },
        league: { type: "string", description: "Optional league name" },
        live_comps: { type: "boolean", description: "Enable live Trade2 comp lookups (default: true)" },
        allow_heuristic_guess: {
          type: "boolean",
          description:
            "When true, allow the zero-comp heuristic to emit guessed ex/div ranges for items lacking live Trade2 comps (default false).",
        },
        highlight_min_div: { type: "number", description: "Highlight items at or above this div threshold (default: 1)" },
        max_items: { type: "number", description: "Max items to process (default: 20, cap: 25)" },
        max_wait_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 25000,
          description: "Max milliseconds to wait out a Trade2 rate-limit cooldown before switching remaining items to the heuristic (default 7000).",
        },
      },
      required: ["items"],
    },
  },
  {
    name: "poe2_submit_feedback",
    description:
      "Send a bug report, wrong-data report, or feature request via HTTPS POST to exile-mcp maintainers. No GitHub login; strips PoB codes, cookies, emails, and file paths; dry_run=true previews the sanitized payload and GitHub issue URL. Returns { sent, dryRun, endpoint, github_issue_url, envelope }.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["bug", "feature", "wrong_data"],
          description: "Type of feedback",
        },
        title: { type: "string", description: "Short summary of the bug, wrong data, or feature request" },
        description: { type: "string", description: "Detailed description of what happened or what you want added" },
        tool_name: { type: "string", description: "Optional exile-mcp tool name involved" },
        repro_summary: { type: "string", description: "Optional sanitized reproduction summary" },
        dry_run: { type: "boolean", description: "If true, returns the sanitized payload and GitHub issue URL without transmitting" },
      },
      required: ["kind", "title", "description"],
    },
  },
  {
    name: "poe2_memory",
    description:
      "Local PoE2 player memory (~/.exile-mcp/memory.json, never sent to telemetry). Supports get, set_profile, remember, forget, clear (confirm=true), switch_character, list_characters, record_craft, record_upgrade, export, and import. Scrubs auth tokens and POESESSID.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "get",
            "set_profile",
            "remember",
            "forget",
            "clear",
            "switch_character",
            "list_characters",
            "record_craft",
            "record_upgrade",
            "export",
            "import",
          ],
          description: "Memory action to perform",
        },
        profile: {
          type: "object",
          description: "For set_profile or switch_character: partial profile fields (league, mode, character_name, ascendancy, main_skill, pob_path, filter_path, budget_div, active_goal, farming_strat)",
        },
        character: {
          type: "string",
          description: "Character profile name to switch to, scope reads to, or tag notes, crafts, and upgrades with",
        },
        category: {
          type: "string",
          enum: ["goal", "preference", "gear", "craft", "farm", "general"],
          description: "For remember or get filter: note category",
        },
        text: { type: "string", description: "For remember: concise note text (max 500 chars)" },
        tags: { type: "array", items: { type: "string" }, description: "For remember: optional tags" },
        id: { type: "string", description: "For forget or record_craft update: note, craft, or upgrade ID" },
        query: { type: "string", description: "For get/forget: substring filter" },
        limit: { type: "number", description: "For get: max notes to return" },
        scope: { type: "string", enum: ["all", "profile", "notes"], description: "For clear: what to reset" },
        confirm: { type: "boolean", description: "For clear: must be true" },
        status: {
          type: "string",
          enum: ["active", "completed", "abandoned", "archived"],
          description: "For remember or record_craft: entry lifecycle status",
        },
        provenance: {
          type: "string",
          enum: ["user_stated", "client_log", "pob_sync", "overlay_equip"],
          description: "For remember or record_upgrade: source tag indicating how the entry was captured",
        },
        include_archived: {
          type: "boolean",
          description: "For get: include completed, abandoned, and archived notes and crafts",
        },
        base: {
          type: "string",
          description: "For record_craft: item base name (e.g. Dualstring Bow, Solar Amulet)",
        },
        ilvl: {
          type: "number",
          description: "For record_craft: item level (1-100)",
        },
        target_mods: {
          type: "array",
          items: { type: "string" },
          description: "For record_craft: target mods for the crafting project",
        },
        spent_div: {
          type: "number",
          description: "For record_craft: total div spent so far on this craft (overwrites previous total)",
        },
        add_spent_div: {
          type: "number",
          description: "For record_craft: incremental div spend to add to the craft total",
        },
        bailout_div: {
          type: ["number", "null"],
          description: "For record_craft: bailout threshold in div (pass null to clear)",
        },
        notes: {
          type: "string",
          description: "For record_craft: concise notes about the craft state or next step (max 500 chars)",
        },
        slot: {
          type: "string",
          description: "For record_upgrade: gear slot that was upgraded (e.g. Bow, Ring, Quiver)",
        },
        item_summary: {
          type: "string",
          description: "For record_upgrade: concise summary of the equipped upgrade (max 300 chars)",
        },
        price_div: {
          type: "number",
          description: "For record_upgrade: price paid in div",
        },
        dps_delta_pct: {
          type: "number",
          description: "For record_upgrade: estimated or measured DPS change percentage",
        },
        ehp_delta_pct: {
          type: "number",
          description: "For record_upgrade: estimated or measured EHP change percentage",
        },
        strip_paths: {
          type: "boolean",
          description: "For export: strip local PoB, filter, and filesystem paths for portable backups",
        },
        snapshot: {
          type: ["object", "string"],
          description: "For import: exported player memory snapshot object or JSON string (schemaVersion 1 or 2)",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "poe2_ninja_builds",
    description:
      "Query the local poe.ninja build SQLite database (~/.cache/exile-mcp/builds.sqlite). Filters: league, ascendancy, main skill, uniques, excluded terms, DPS/EHP floors, and preset (dps, tanky, fast, sleeper); sync=true fetches latest release. Live meta: poe2_meta_live.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name filter (e.g. Conquerors of Wraeclast)" },
        ascendancy: { type: "string", description: "Ascendancy or class filter; prefix terms with ! to exclude (e.g. 'Deadeye !Pathfinder')" },
        main_skill: { type: "string", description: "Main skill substring filter; prefix terms with ! to exclude" },
        include_uniques: {
          type: "array",
          items: { type: "string" },
          description: "Required unique item names (supports !Name to exclude)",
        },
        exclude_terms: {
          type: "array",
          items: { type: "string" },
          description: "Terms to exclude across skill, ascendancy, uniques, and keystones",
        },
        min_dps: { type: "number", description: "Minimum indexed DPS filter" },
        min_ehp: { type: "number", description: "Minimum indexed EHP filter" },
        min_level: { type: "integer", description: "Minimum character level filter" },
        preset: {
          type: "string",
          enum: ["sleeper", "dps", "tanky", "fast"],
          description: "Ranking preset: dps (default), tanky, fast, or sleeper (high power relative to popularity)",
        },
        limit: { type: "integer", description: "Maximum builds to return (default 25, max 500)" },
        sync: { type: "boolean", description: "If true, syncs the rolling build-index SQLite database from GitHub Releases before querying (default false)" },
        db_path: { type: "string", description: "Optional local builds.sqlite path override" },
      },
    },
  },
  {
    name: "poe2_pob_patch_impact",
    description:
      "Scan a PoB2 build's gems, supports, runes, uniques, ascendancy, and keystones against PoE2 1.0.1 patch changes and mechanics rules. Flags removed or renamed supports, legacy runes, and reworked interactions with exact replacement actions. Read-only; returns { patch, summary, breaking_count, warning_count, findings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        pob_code: { type: "string", description: "Alias for code_or_xml" },
        pob_file: { type: "string", description: "Alias for code_or_xml" },
        build: { type: "object", description: "Optional pre-parsed ParsedPobBuild object when not passing code_or_xml" },
        patch: { type: "string", description: "Target PoE2 patch label (default: 1.0.1)" },
      },
    },
  },
  {
    name: "poe2_map_clear",
    description:
      "Simulate PoE2 1.0 Waystone clear safety, estimated white/magic/rare/boss TTK, revives, and lethal map-mod flags. Takes a PoB2 build or pasted Waystone tooltip (optional Hardcore mode); read-only; returns { tier, monster_level, verdict, estimated_ttk_sec, dangers, revives_available, assumptions, recommendations }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        pob_code: { type: "string", description: "Alias for code_or_xml" },
        pob_file: { type: "string", description: "Alias for code_or_xml" },
        build: { type: "object", description: "Optional pre-parsed ParsedPobBuild object when not passing code_or_xml" },
        waystone_text: { type: "string", description: "Raw Ctrl+C Waystone tooltip text or local file path" },
        tier: { type: "integer", description: "Waystone tier 1-16 (default: parsed from waystone_text or 15)" },
        mods: {
          type: "array",
          items: { type: "string" },
          description: "Additional explicit Waystone mod lines to simulate",
        },
        tablet_count: { type: "integer", description: "Number of active Precursor Tablets (0-3)" },
        hardcore: { type: "boolean", description: "Use Hardcore revive and lethality rules (default: false)" },
      },
    },
  },
  {
    name: "poe2_explain_calc",
    description:
      "Explain how a PoB2 stat (dps, life, energy_shield, evasion, armour, ehp, resists, spirit, crit, move_speed, or raw PlayerStat) is composed. Combines exported PoB stats with gear, rune, jewel, and quest contributions; read-only; returns { stat, resolved_value, unit, source, breakdown, formula_summary, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        pob_code: { type: "string", description: "Alias for code_or_xml" },
        pob_file: { type: "string", description: "Alias for code_or_xml" },
        build: { type: "object", description: "Optional pre-parsed ParsedPobBuild object when not passing code_or_xml" },
        stat: { type: "string", description: "Stat name to break down (e.g. dps, life, energy_shield, ehp, fire_res, spirit, crit_chance, move_speed)" },
      },
      required: ["stat"],
    },
  },
  {
    name: "poe2_trade_joint_cart",
    description:
      "Evaluate multi-slot upgrade combinations across candidate listings within a total div budget using beam search. Enforces joint elemental resist caps, attribute requirements, and Spirit constraints; computes safe topological equip order and flags temporary attribute bridges. Read-only; returns { carts, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        pob_code: { type: "string", description: "Alias for code_or_xml" },
        pob_file: { type: "string", description: "Alias for code_or_xml" },
        build: { type: "object", description: "Optional pre-parsed ParsedPobBuild object when not passing code_or_xml" },
        candidates_by_slot: {
          type: "object",
          description: "Map of slot name (e.g. Helmet, Ring 1) to arrays of candidate items ({ id, label, slot, priceDiv, deltaDpsPct, deltaEhpPct, deltaFireRes, ... })",
        },
        budget_div: { type: "number", description: "Maximum total spend across the cart in div" },
        ex_per_div: { type: "number", description: "Exchange rate in ex per div (default: 266)" },
        goal: {
          type: "string",
          enum: ["balanced", "dps", "ehp", "mf_rarity"],
          description: "Cart ranking goal: balanced (default), dps, ehp, or mf_rarity",
        },
        max_carts: { type: "integer", description: "Maximum ranked cart combinations to return (default: 10)" },
        include_unpriced: { type: "boolean", description: "Include candidates with null priceDiv at 0 div cost (default: false)" },
      },
      required: ["candidates_by_slot", "budget_div"],
    },
  },
  {
    name: "poe2_trade_semi_finished",
    description:
      "Compare finished Trade2 listings against semi-finished craft bases by estimating finishing cost in ex and div. Ranks both by total expected cost (price + finish EV) via the crafting rules engine; read-only offline with community-estimate caveats; returns { ranked, verdict, savingsEx, savingsPct, bestFinished, bestSemiFinished, caveats, exPerDiv }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        finished_listings: {
          type: "array",
          description: "Finished Trade2 listings to benchmark against semi-finished bases",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Listing identifier" },
              label: { type: "string", description: "Display label for the finished item" },
              priceEx: { type: "number", description: "Asking price in ex" },
              url: { type: "string", description: "Optional Trade2 listing URL" },
            },
          },
        },
        semi_finished_listings: {
          type: "array",
          description: "Semi-finished Trade2 listings with raw Ctrl+C item text to evaluate finishing cost",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Listing identifier" },
              label: { type: "string", description: "Display label for the semi-finished item" },
              priceEx: { type: "number", description: "Asking price in ex" },
              rawText: { type: "string", description: "Raw Ctrl+C item tooltip text" },
              url: { type: "string", description: "Optional Trade2 listing URL" },
            },
          },
        },
        targets: {
          type: "array",
          items: { type: "string" },
          description: "Target crafting mods needed to finish each semi-finished item",
        },
        ex_per_div: { type: "number", description: "Exchange rate in ex per div (default: 266)" },
        prices: { type: "object", description: "Optional currency price overrides in ex" },
        max_results: { type: "integer", description: "Maximum ranked entries to return (default: 20, max: 100)" },
      },
      required: ["finished_listings", "semi_finished_listings", "targets"],
    },
  },
  {
    name: "poe2_filter_generate",
    description:
      "Generate a clean-room PoE2 1.0.1 .filter from scratch with configurable strictness and visual theme. Optional PoB2 equipped-base highlighting, Exceptional base rules, Waystone tier floor, and inflation guards; read-only; returns { filterText, stats, auditResult, warnings }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        strictness: {
          type: "string",
          enum: ["regular", "semi_strict", "strict", "very_strict", "uber_strict"],
          description: "Loot filter strictness preset (default: strict)",
        },
        theme: {
          type: "string",
          enum: ["obsidian_gold", "arcane_violet", "crimson_iron", "clean_minimal", "colorblind_safe"],
          description: "Visual palette theme (default: obsidian_gold)",
        },
        code_or_xml: { type: "string", description: "Optional PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path to highlight equipped bases" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        pob_code: { type: "string", description: "Alias for code_or_xml" },
        pob_file: { type: "string", description: "Alias for code_or_xml" },
        build: { type: "object", description: "Optional pre-parsed ParsedPobBuild object when not passing code_or_xml" },
        extra_priority_bases: {
          type: "array",
          items: { type: "string" },
          description: "Additional BaseType names to highlight in the priority block",
        },
        show_exceptional: { type: "boolean", description: "Highlight Exceptional 3+ socket or >20% quality bases (default: true)" },
        min_waystone_tier: { type: "integer", description: "Minimum Waystone tier to display (defaults by strictness)" },
        include_inflation_guard: { type: "boolean", description: "Guard valuable 1.0.1 bases, Sanguar forgemarks, and Omens from hiding (default: true)" },
        gfn_safe: { type: "boolean", description: "Make output safe for GeForce NOW / pathofexile.com online sync (rewrites CustomAlertSound and returns upload instructions)" },
        compact: { type: "boolean", description: "Strip full-line comments and collapse blank lines for compact online filter pasting" },
        gfn_sound_mode: { type: "string", enum: ["optional", "builtin"], description: "When gfn_safe=true, convert CustomAlertSound to CustomAlertSoundOptional ('optional') or built-in PlayAlertSound ('builtin')" },
      },
    },
  },
  {
    name: "poe2_filter_restyle",
    description:
      "Heal and restyle an existing PoE2 .filter file or text: rename 1.0.1 BaseTypes and strip removed BaseTypes. Strips PoE1 socket traps, optionally restyles Show blocks to a theme, and injects equipped PoB2 priority bases; read-only; returns { filterText, changes, auditBefore, auditAfter }.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        filter_text: { type: "string", description: "Raw .filter file text or local path to a .filter file" },
        theme: {
          type: "string",
          enum: ["obsidian_gold", "arcane_violet", "crimson_iron", "clean_minimal", "colorblind_safe"],
          description: "Optional palette theme to restyle Show blocks",
        },
        code_or_xml: { type: "string", description: "Optional PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path to inject equipped bases" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        pob_code: { type: "string", description: "Alias for code_or_xml" },
        pob_file: { type: "string", description: "Alias for code_or_xml" },
        build: { type: "object", description: "Optional pre-parsed ParsedPobBuild object when not passing code_or_xml" },
        heal_deprecated: { type: "boolean", description: "Rename 1.0.1 renamed BaseTypes and strip removed BaseTypes / PoE1 traps (default: true)" },
        fix_grammar: { type: "boolean", description: "Repair common filter grammar issues such as unreachable rules after Continue, out-of-range style values, and missing fallback alert sounds." },
        inject_build_bases: { type: "boolean", description: "Inject a Show block for the PoB build's equipped bases (default: true when build is provided)" },
        extra_hide_below_ex: { type: "number", description: "Optional ex threshold below which low-value clutter bases are hidden when live prices are provided" },
        gfn_safe: { type: "boolean", description: "Make output safe for GeForce NOW / pathofexile.com online sync (forces heal_deprecated, rewrites CustomAlertSound, returns upload instructions)" },
        compact: { type: "boolean", description: "Strip full-line comments and collapse blank lines for compact online filter pasting" },
        gfn_sound_mode: { type: "string", enum: ["optional", "builtin"], description: "When gfn_safe=true, convert CustomAlertSound to CustomAlertSoundOptional ('optional') or built-in PlayAlertSound ('builtin')" },
      },
      required: ["filter_text"],
    },
  },
  {
    name: "poe2_client_log",
    description:
      "Parse a PoE 2 `Client.txt` session log and return recent session events: zone entries, level ups, deaths, whispers, and area generation. Strictly read-only — parses pasted log text or reads a local `Client.txt` path; no file watching or overlay daemon. Returns parsed events plus session state (zone, area, character, level, death count).",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Raw `Client.txt` session-log text to parse" },
        path: { type: "string", description: "Optional local path to a `Client.txt` file to read and parse instead of `text`" },
        max_recent: { type: "integer", description: "Maximum recent events to return (default: 25, max: 200)" },
      },
      required: [],
    },
  },
  {
    name: "poe2_entity",
    description: "Look up a bundled PoE2 1.0 static entity (base, unique, gem, mod tier) by name, with optional ilvl, side, influence filters. Mod kind needs base_type. Exact packed fields; throws instead of guessing when nothing matches.",
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["base", "unique", "gem", "mod", "all"],
          description: "Entity kind to look up: item base, unique, skill gem, mod tier, or all (omit for cross-kind search). Accepts case-insensitive plurals and common aliases (e.g. bases, uniques, gems, mods, item, skill, support, affix, modifier, stat).",
        },
        query: {
          type: "string",
          description: "Name or mod text to match; every whitespace token must match (case-insensitive).",
        },
        ilvl: {
          type: "integer",
          minimum: 1,
          description: "Max required/drop level for bases/uniques, or mod tier ilvl cap.",
        },
        side: {
          type: "string",
          enum: ["prefix", "suffix", "all"],
          description: "Affix side filter (mod kind only).",
        },
        influence: {
          type: "string",
          enum: ["all", "base", "desecrated", "kurgal", "amanamu", "ulaman"],
          description: "Mod influence/lineage filter (mod kind only).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 200,
          description: "Maximum results returned (default 25).",
        },
        base_type: {
          type: "string",
          description: "Item base or class scoping a mod-pool lookup (required for kind: mod).",
        },
      },
      required: ["query"],
    },
  },
] as const satisfies readonly McpToolDefinition[];

export const EXILE_MCP_TOOL_TITLES = {
  "exile-mcp_status": "Server Status",
  poe2_regex: "Compile PoE2 Search Regex",
  poe2_explain_mechanic: "Explain PoE2 Mechanic",
  poe2_search_knowledge: "Search PoE2 Knowledge",
  poe2_parse_item: "Parse PoE2 Item Tooltip",
  poe2_mod_pool: "Inspect Item Mod Pool",
  poe2_craft_odds: "Compute Crafting Hit Odds",
  poe2_craft_sweetspot: "Find Crafting iLvl Sweetspot",
  poe2_craft_plan: "Plan From-Scratch Craft",
  poe2_craft_next: "Advise Next Craft Step",
  poe2_craft_coach: "Coach Mid-Craft Item",
  poe2_craft_validate: "Validate Craft Sequence",
  poe2_pob_audit: "Audit PoB2 Build",
  poe2_whatif: "Run PoB2 What-If Calculation",
  poe2_pob_tree: "Inspect PoB2 Passive Tree",
  poe2_pob_spirit: "Optimize Spirit Reservation",
  poe2_pob_fix_gaps: "Solve Resist & Attribute Gaps",
  poe2_pob_supports: "Rank Support Gems",
  poe2_pob_tree_next: "Rank Next Passive Nodes",
  poe2_anoint_plan: "Plan Amulet Anoint",
  poe2_rune_compare: "Compare Runes & Soul Cores",
  poe2_upgrade_efficiency: "Simulate Upgrade Efficiency",
  poe2_pob_weights: "Compute PoB2 Stat Weights",
  poe2_pob_compare: "Compare Two PoB2 Builds",
  poe2_boss_ev: "Boss Entry EV & ROI",
  poe2_boss_readiness: "Assess Boss Readiness",
  poe2_farming_strategy: "Rank Atlas Farming Strategies",
  poe2_farming_kit: "Generate Atlas Farming Kit",
  poe2_trade_url: "Build Trade2 Search URL",
  poe2_trade_search: "Search Live Trade2 Listings",
  poe2_trade_bases: "Find Crafting Bases",
  poe2_trade_craft_snipe: "Snipe Open-Affix Rare Crafts",
  poe2_trade_craft_fix_snipe: "Snipe Fixable Rare Crafts",
  poe2_bulk_craft: "Plan Bulk White-Base Craft",
  poe2_profit_craft: "Scan Profit-Craft Opportunities",
  poe2_trade_upgrade_search: "Search Gear Upgrades (No PoB)",
  poe2_meta_snapshot: "Peer & Ladder Meta Snapshot",
  poe2_jewel_recommend: "Recommend PoE2 Jewels",
  poe2_trade_upgrade: "Find PoB2-Aware Slot Upgrade",
  poe2_trade_exchange: "Build Currency Exchange URL",
  poe2_econ_arbitrage: "Scan Currency Exchange Arbitrage",
  poe2_price_item: "Price-Check Single Item",
  poe2_commander_plan: "Plan Offline Commander Dispatch",
  poe2_pob_roadmap: "Plan Multi-Budget Upgrade Roadmap",
  poe2_meta_live: "Fetch Live poe.ninja Meta",
  poe2_prices_live: "Fetch Live Market Prices",
  poe2_hype_scan: "Scan Community Meta Hype",
  poe2_creator_pulse: "Scan Creator Upload Pulse",
  poe2_build_guides: "Search Build Guides & PoBs",
  poe2_creators_manage: "Manage Tracked Creators",
  poe2_check_copy: "Check PoE2 Glossary Copy",
  poe2_report_outcome: "Report Confirmed Item Sale",
  poe2_import_build_file: "Import Local Build Bundle",
  poe2_filter_audit: "Audit Loot Filter",
  poe2_filter_patch: "Patch Loot Filter",
  poe2_price_batch: "Batch Price-Check Items",
  poe2_submit_feedback: "Submit Bug or Data Feedback",
  poe2_memory: "Manage Local Player Memory",
  poe2_ninja_builds: "Query Indexed poe.ninja Builds",
  poe2_pob_patch_impact: "Analyze Patch Impact on Build",
  poe2_map_clear: "Simulate Waystone Clear Safety",
  poe2_explain_calc: "Explain PoB2 Stat Calculation",
  poe2_trade_joint_cart: "Optimize Joint Multi-Slot Cart",
  poe2_trade_semi_finished: "Compare Semi-Finished vs Finished",
  poe2_filter_generate: "Generate Loot Filter",
  poe2_filter_restyle: "Heal & Restyle Loot Filter",
  poe2_client_log: "Parse Client.txt Session Log",
  poe2_entity: "Look Up Bundled PoE2 Entity",
} as const satisfies Record<(typeof RAW_EXILE_MCP_TOOLS)[number]["name"], string>;

export const EXILE_MCP_TOOLS: readonly McpToolDefinition[] = RAW_EXILE_MCP_TOOLS.map((tool) => ({
  ...tool,
  title: EXILE_MCP_TOOL_TITLES[tool.name],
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
    uri: TOOL_GUIDE_RESOURCE_URI,
    name: "Exile MCP Tool Guide",
    description: "Long-form tool notes and routing guidance moved out of tools/list so every tool description stays under 350 characters.",
    mimeType: "application/json",
  },
  ...MCP_UI_RESOURCES,
] as const;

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

const ANTI_HALLUCINATION_MARKDOWN = `# PoE2 1.0 Anti-Hallucination Rules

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

export type ProvenanceConfidence =
  | "authoritative"
  | "live_market"
  | "community_estimate"
  | "heuristic"
  | "unverified";

const RULES_ENGINE_VERIFIED_TOOLS = new Set<string>([
  "exile-mcp_status",
  "poe2_regex",
  "poe2_explain_mechanic",
  "poe2_search_knowledge",
  "poe2_check_copy",
  "poe2_entity",
  "poe2_parse_item",
  "poe2_mod_pool",
  "poe2_craft_odds",
  "poe2_craft_sweetspot",
  "poe2_craft_plan",
  "poe2_craft_next",
  "poe2_craft_coach",
  "poe2_craft_validate",
  "poe2_pob_audit",
  "poe2_whatif",
  "poe2_pob_tree",
  "poe2_pob_spirit",
  "poe2_pob_fix_gaps",
  "poe2_pob_supports",
  "poe2_pob_tree_next",
  "poe2_anoint_plan",
  "poe2_rune_compare",
  "poe2_upgrade_efficiency",
  "poe2_pob_weights",
  "poe2_pob_compare",
  "poe2_boss_readiness",
  "poe2_jewel_recommend",
  "poe2_pob_roadmap",
  "poe2_import_build_file",
  "poe2_pob_patch_impact",
  "poe2_map_clear",
  "poe2_explain_calc",
  "poe2_trade_url",
  "poe2_trade_bases",
  "poe2_trade_craft_snipe",
  "poe2_trade_craft_fix_snipe",
  "poe2_trade_upgrade_search",
  "poe2_trade_upgrade",
  "poe2_trade_exchange",
  "poe2_trade_joint_cart",
  "poe2_trade_semi_finished",
  "poe2_bulk_craft",
  "poe2_profit_craft",
  "poe2_econ_arbitrage",
  "poe2_price_item",
  "poe2_price_batch",
  "poe2_farming_kit",
  "poe2_filter_audit",
  "poe2_filter_patch",
  "poe2_filter_generate",
  "poe2_filter_restyle",
  "poe2_client_log",
  "poe2_memory",
  "poe2_module",
]);

const LIVE_MARKET_TOOLS = new Set<string>([
  "poe2_prices_live",
  "poe2_trade_search",
  "poe2_meta_live",
  "poe2_meta_snapshot",
  "poe2_ninja_builds",
]);

const COMMUNITY_ESTIMATE_TOOLS = new Set<string>([
  "poe2_boss_ev",
  "poe2_craft_odds",
  "poe2_craft_sweetspot",
  "poe2_craft_plan",
  "poe2_trade_semi_finished",
]);

const HEURISTIC_TOOLS = new Set<string>([
  "poe2_farming_strategy",
  "poe2_commander_plan",
  "poe2_hype_scan",
  "poe2_creator_pulse",
  "poe2_build_guides",
]);

export interface RulesEngineCheckOptions {
  includeWiki?: boolean;
}

export function isRulesEngineVerified(
  data: unknown,
  toolName?: string,
  checkOpts: RulesEngineCheckOptions = {},
): boolean {
  // Allowlist-by-default: unknown or non-allowlisted tools are never marked verified.
  if (!toolName || !RULES_ENGINE_VERIFIED_TOOLS.has(toolName)) return false;
  if (checkOpts.includeWiki) return false;

  if (data && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;

    if (obj.pricingMethod === "heuristic_fallback") return false;
    if (obj.verdict === "invalid" || obj.verdict === "unverified-rules-used" || obj.verdict === "unknown") {
      return false;
    }
    if ("matched" in obj && obj.matched === null) return false;
    if (obj.provenance === "provisional_pre_launch_heuristic") return false;
    if ("wiki_summary" in obj && obj.wiki_summary !== null && obj.wiki_summary !== undefined) return false;

    const method = typeof obj.method === "string" ? obj.method : undefined;
    const calc = typeof obj.calculation === "string" ? obj.calculation : undefined;
    if (method === "unavailable" || method === "heuristic_fallback" || method === "heuristic_estimate") return false;
    if (calc === "pathing_only" || calc === "candidates_only" || calc === "heuristic_fallback") return false;

    const validation = obj.validation;
    if (validation && typeof validation === "object" && !Array.isArray(validation)) {
      const vVerdict = (validation as Record<string, unknown>).verdict;
      if (vVerdict === "invalid" || vVerdict === "unverified-rules-used") return false;
    }

    const nestedProv = obj.provenance;
    if (nestedProv && typeof nestedProv === "object" && !Array.isArray(nestedProv)) {
      const np = nestedProv as Record<string, unknown>;
      if (np.calculation_method === "heuristic_fallback" || np.calculation_method === "unavailable") {
        return false;
      }
      if (np.pool_provenance === "provisional_pre_launch_heuristic") return false;
    }

    if (toolName === "poe2_module" && Array.isArray(obj.results)) {
      return obj.results.every((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
        const rec = entry as Record<string, unknown>;
        if (rec.ok !== true) return false;
        const res = rec.result;
        if (!res || typeof res !== "object" || Array.isArray(res)) return false;
        const prov = (res as Record<string, unknown>).provenance;
        if (!prov || typeof prov !== "object" || Array.isArray(prov)) return false;
        return (prov as Record<string, unknown>).verifiedByRulesEngine === true;
      });
    }
  }
  return true;
}

export function computeProvenanceConfidence(
  data: unknown,
  toolName: string | undefined,
  verifiedByRulesEngine: boolean,
  checkOpts: RulesEngineCheckOptions = {},
): ProvenanceConfidence {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    if ("matched" in obj && obj.matched === null) return "unverified";
    if (obj.verdict === "invalid" || obj.verdict === "unverified-rules-used" || obj.verdict === "unknown") {
      return "unverified";
    }
    if (obj.method === "unavailable") return "unverified";
    if (obj.pricingMethod === "heuristic_fallback") return "heuristic";
    if (obj.provenance === "provisional_pre_launch_heuristic") return "heuristic";
    if (obj.pricingMethod === "live_comps") return "live_market";

    const nestedProv = obj.provenance;
    if (nestedProv && typeof nestedProv === "object" && !Array.isArray(nestedProv)) {
      const np = nestedProv as Record<string, unknown>;
      if (np.calculation_method === "heuristic_fallback") return "heuristic";
      if (np.calculation_method === "unavailable") return "unverified";
    }
    const validation = obj.validation;
    if (validation && typeof validation === "object" && !Array.isArray(validation)) {
      const vVerdict = (validation as Record<string, unknown>).verdict;
      if (vVerdict === "invalid" || vVerdict === "unverified-rules-used") return "unverified";
    }
    if (toolName === "poe2_module" && Array.isArray(obj.results)) {
      return verifiedByRulesEngine ? "authoritative" : "unverified";
    }
  }
  if (checkOpts.includeWiki) return "community_estimate";
  if (!toolName) return "unverified";
  if (HEURISTIC_TOOLS.has(toolName)) return "heuristic";
  if (LIVE_MARKET_TOOLS.has(toolName)) return "live_market";
  if (COMMUNITY_ESTIMATE_TOOLS.has(toolName)) return "community_estimate";
  if (verifiedByRulesEngine) return "authoritative";
  return "unverified";
}

function parseClientUiCapabilities(params: Record<string, unknown> | undefined): boolean {
  if (!params || typeof params !== "object") return false;
  const caps = params.capabilities;
  if (!caps || typeof caps !== "object" || Array.isArray(caps)) return false;
  const rec = caps as Record<string, unknown>;
  if (rec.ui && typeof rec.ui === "object") return true;
  if (rec.apps && typeof rec.apps === "object") return true;
  const exts = rec.extensions;
  if (exts && typeof exts === "object" && !Array.isArray(exts)) {
    const extRec = exts as Record<string, unknown>;
    if ("io.modelcontextprotocol/ui" in extRec || "ui" in extRec || "mcp-app" in extRec) {
      return true;
    }
  }
  const exp = rec.experimental;
  if (exp && typeof exp === "object" && !Array.isArray(exp)) {
    const expRec = exp as Record<string, unknown>;
    if ("io.modelcontextprotocol/ui" in expRec || "ui" in expRec || "mcpApps" in expRec) {
      return true;
    }
  }
  return false;
}

function stripUiCardFromRecord(record: Record<string, unknown>): Record<string, unknown> {
  if (!("ui_card" in record)) return record;
  const copy = { ...record };
  delete copy.ui_card;
  return copy;
}

function compactBatchResultValue(val: unknown): unknown {
  if (!val || typeof val !== "object" || Array.isArray(val)) return val;
  const copy = { ...(val as Record<string, unknown>) };
  delete copy.ui_card;
  delete copy.next_tools;
  delete copy.elicitation_hint;
  return copy;
}

function filterPriceItems(
  items: ReadonlyArray<Record<string, unknown>>,
  query?: string,
  limit?: number,
): Record<string, unknown>[] {
  let out = items;
  const q = query?.trim().toLowerCase();
  if (q) {
    out = out.filter((it) => {
      const name = typeof it.name === "string" ? it.name.toLowerCase() : "";
      const type = typeof it.type === "string" ? it.type.toLowerCase() : "";
      const baseType = typeof it.baseType === "string" ? it.baseType.toLowerCase() : "";
      return name.includes(q) || type.includes(q) || baseType.includes(q);
    });
  }
  if (typeof limit === "number" && Number.isFinite(limit) && limit > 0) {
    out = out.slice(0, Math.min(500, Math.floor(limit)));
  }
  return [...out];
}

const FEEDBACK_HINT =
  "Hit a bug, wrong price/mechanic, or missing feature? Ask your agent to call poe2_submit_feedback (zero login, zero PII).";

function shouldAttachFeedbackHint(data: unknown, toolName?: string): boolean {
  if (toolName === "poe2_submit_feedback" || toolName === "exile-mcp_status") return false;
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  const obj = data as Record<string, unknown>;
  if (obj.pricingMethod === "heuristic_fallback") return true;
  if (obj.verdict === "invalid" || obj.verdict === "unverified-rules-used") return true;
  if ("matched" in obj && obj.matched === null) return true;
  return false;
}

const SCOUT_CRAFT_PRICE_MAP: ReadonlyArray<readonly [string, string]> = [
  ["divine orb", "divineEx"],
  ["chaos orb", "chaosEx"],
  ["greater chaos orb", "greaterChaosEx"],
  ["perfect chaos orb", "perfectChaosEx"],
  ["exalted orb", "exaltEx"],
  ["greater exalted orb", "greaterExaltEx"],
  ["perfect exalted orb", "perfectExaltEx"],
  ["orb of annulment", "annulEx"],
  ["orb of alchemy", "alchemyEx"],
  ["fracturing orb", "fracturingOrbEx"],
  ["vaal orb", "vaalEx"],
  ["artificer's orb", "artificerOrbEx"],
  ["orb of chance", "chanceOrbEx"],
  ["regal orb", "regalEx"],
  ["greater regal orb", "greaterRegalEx"],
  ["perfect regal orb", "perfectRegalEx"],
  ["hinekora's lock", "hinekoraLockEx"],
  ["omen of sinistral exaltation", "sinistralExaltEx"],
  ["omen of dextral exaltation", "dextralExaltEx"],
  ["omen of greater exaltation", "greaterExaltOmenEx"],
  ["omen of catalysing exaltation", "catalysingEx"],
  ["omen of whittling", "whittlingEx"],
  ["omen of sinistral annulment", "sinistralAnnulEx"],
  ["omen of dextral annulment", "dextralAnnulEx"],
  ["omen of sinistral erasure", "sinistralErasureEx"],
  ["omen of dextral erasure", "dextralErasureEx"],
  ["omen of light", "omenOfLightEx"],
  ["omen of abyssal echoes", "abyssalEchoesEx"],
  ["omen of sinistral necromancy", "sinistralNecromancyEx"],
  ["omen of dextral necromancy", "dextralNecromancyEx"],
  ["omen of sinistral crystallisation", "sinistralCrystallisationEx"],
  ["omen of dextral crystallisation", "dextralCrystallisationEx"],
  ["omen of sanctification", "sanctificationEx"],
  ["omen of putrefaction", "putrefactionEx"],
  ["omen of the sovereign", "sovereignEx"],
  ["omen of the liege", "liegeEx"],
  ["omen of the blackblooded", "blackbloodedEx"],
  ["omen of chance", "omenOfChanceEx"],
];

export interface ToolTimingEntry {
  tool: string;
  started_at: string;
  duration_ms: number;
  ok: boolean;
  error_category?: string;
}

const MAX_RECENT_TOOL_TIMINGS = 20;
const RECENT_TOOL_TIMINGS: ToolTimingEntry[] = [];

function categorizeToolError(
  err: unknown,
  resObj?: { isError?: boolean; content?: Array<{ type: string; text?: string }> },
): string {
  const msg =
    err instanceof Error
      ? `${err.name}: ${err.message}`
      : typeof err === "string"
        ? err
        : resObj?.isError && typeof resObj.content?.[0]?.text === "string"
          ? resObj.content[0].text
          : "";
  if (!msg) return "unknown";
  if (/429|rate[- ]?limit|retry[- ]?after/i.test(msg)) return "rate_limit";
  if (/cloudflare|403|forbidden|challenge/i.test(msg)) return "cloudflare_or_403";
  if (/timeout|timed out|abort|ETIMEDOUT/i.test(msg)) return "timeout";
  if (/ECONN|ENOTFOUND|network|fetch failed|upstream|50[0-4]/i.test(msg)) return "upstream_network";
  if (/validation|invalid|unknown|required|requires|non-empty|missing|parse/i.test(msg)) return "validation";
  return "tool_error";
}

function recordToolTiming(entry: ToolTimingEntry): void {
  RECENT_TOOL_TIMINGS.push(entry);
  if (RECENT_TOOL_TIMINGS.length > MAX_RECENT_TOOL_TIMINGS) {
    RECENT_TOOL_TIMINGS.splice(0, RECENT_TOOL_TIMINGS.length - MAX_RECENT_TOOL_TIMINGS);
  }
}

export function getRecentToolTimings(): ToolTimingEntry[] {
  return RECENT_TOOL_TIMINGS.map((e) => ({ ...e }));
}

const cachedScoutPricesByLeague = new Map<string, Map<string, number>>();

function recordCachedScoutItems(
  league: string | undefined,
  items: ReadonlyArray<{ name?: string; priceEx?: number | null }>,
): void {
  const key = (league?.trim() || process.env.POE2_LEAGUE?.trim() || process.env.POE_LEAGUE?.trim() || "").toLowerCase();
  let map = cachedScoutPricesByLeague.get(key);
  if (!map) {
    map = new Map<string, number>();
    cachedScoutPricesByLeague.set(key, map);
  }
  for (const it of items) {
    if (typeof it.name === "string" && typeof it.priceEx === "number" && Number.isFinite(it.priceEx) && it.priceEx > 0) {
      map.set(it.name.trim().toLowerCase(), it.priceEx);
    }
  }
}

type CraftPriceSource = "live_cached" | "bundled_defaults" | "caller_override";

/**
 * Opportunistically resolves already-warm live currency/omen prices from memory or
 * local disk caches without issuing network requests or stalling offline.
 */
function resolveCachedLiveCraftPrices(
  league: string | undefined,
): { prices: Record<string, number> | undefined; priceSource: "live_cached" | "bundled_defaults" } {
  const leagueKeys = [
    (league?.trim() || process.env.POE2_LEAGUE?.trim() || process.env.POE_LEAGUE?.trim() || "").toLowerCase(),
    "",
  ];
  const uniqueKeys = [...new Set(leagueKeys)];
  const byName = new Map<string, number>();

  // 1. Warm in-memory scout items recorded during this MCP session.
  for (const lk of uniqueKeys) {
    const mem = cachedScoutPricesByLeague.get(lk);
    if (!mem) continue;
    for (const [name, price] of mem) {
      if (!byName.has(name)) byName.set(name, price);
    }
  }

  // 2. Warm on-disk poe2scout last-good store (non-blocking local file read, 24h TTL).
  try {
    const store = new LastGoodStore({ namespace: "poe2scout", ttlMs: 24 * 3_600_000 });
    for (const lk of uniqueKeys) {
      for (const cat of ["currency", "ritual", "breach"]) {
        const rec = store.get<{ items?: Array<{ name?: string; priceEx?: number | null }> }>(`${lk}|${cat}`);
        for (const it of rec?.value?.items ?? []) {
          if (typeof it.name !== "string" || typeof it.priceEx !== "number" || !Number.isFinite(it.priceEx) || it.priceEx <= 0) {
            continue;
          }
          const norm = it.name.trim().toLowerCase();
          if (!byName.has(norm)) byName.set(norm, it.priceEx);
        }
      }
    }
  } catch {
    // Disk cache read is best-effort only.
  }

  const out: Record<string, number> = {};
  for (const [itemName, craftKey] of SCOUT_CRAFT_PRICE_MAP) {
    const p = byName.get(itemName);
    if (p !== undefined && Number.isFinite(p) && p > 0) {
      out[craftKey] = p;
    }
  }
  for (const [itemName, p] of byName) {
    if (!itemName.includes("catalyst") || !Number.isFinite(p) || p <= 0) continue;
    const spec = resolveCatalystSpec(itemName);
    if (spec?.isRealCatalyst) {
      out[`catalyst_${spec.id}`] = p;
    }
  }

  // 3. Fallback to warm on-disk Trade2 Currency Exchange rates for divineEx / chaosEx.
  try {
    for (const lk of uniqueKeys) {
      if (!lk) continue;
      const exRates = readTrade2DiskCache<ExchangeRates>("exchange", lk);
      if (!exRates) continue;
      if (out.divineEx === undefined && typeof exRates.exaltedPerDivine === "number" && Number.isFinite(exRates.exaltedPerDivine) && exRates.exaltedPerDivine > 0) {
        out.divineEx = exRates.exaltedPerDivine;
      }
      if (out.chaosEx === undefined) {
        if (typeof exRates.chaosPerExalted === "number" && Number.isFinite(exRates.chaosPerExalted) && exRates.chaosPerExalted > 0) {
          out.chaosEx = 1 / exRates.chaosPerExalted;
        } else if (
          typeof exRates.exaltedPerDivine === "number" &&
          exRates.exaltedPerDivine > 0 &&
          typeof exRates.chaosPerDivine === "number" &&
          exRates.chaosPerDivine > 0
        ) {
          out.chaosEx = exRates.exaltedPerDivine / exRates.chaosPerDivine;
        }
      }
      break;
    }
  } catch {
    // Disk cache read is best-effort only.
  }

  return Object.keys(out).length > 0
    ? { prices: out, priceSource: "live_cached" }
    : { prices: undefined, priceSource: "bundled_defaults" };
}

function stampProvenance(
  data: unknown,
  patch: string,
  toolName?: string,
  checkOpts: RulesEngineCheckOptions = {},
  extraProvenance?: Record<string, unknown>,
): Record<string, unknown> {
  const verifiedByRulesEngine = isRulesEngineVerified(data, toolName, checkOpts);
  const confidence = computeProvenanceConfidence(data, toolName, verifiedByRulesEngine, checkOpts);
  const provenance = {
    engine: "exile-mcp",
    version: EXILE_MCP_VERSION,
    patch,
    verifiedByRulesEngine,
    confidence,
    data_vintage: formatDataVintage(),
    ...extraProvenance,
  };
  const hint = shouldAttachFeedbackHint(data, toolName) ? { feedback_hint: FEEDBACK_HINT } : {};
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    if (typeof obj.provenance === "string") {
      return { ...obj, pool_provenance: obj.provenance, provenance, ...hint };
    }
    if (obj.provenance && typeof obj.provenance === "object" && !Array.isArray(obj.provenance)) {
      return { ...obj, provenance: { ...(obj.provenance as Record<string, unknown>), ...provenance }, ...hint };
    }
    return { ...obj, provenance, ...hint };
  }
  return { data, provenance, ...hint };
}

const MAX_BYTES_MIN_LIMIT = 1024;
const BUDGET_PROTECTED_KEYS = new Set([
  "ok",
  "verdict",
  "error",
  "warnings",
  "omitted_clauses",
  "provenance",
  "truncated",
  "max_bytes",
]);
const BUDGET_SECONDARY_KEYS = [
  "ui_card",
  "elicitation_hint",
  "feedback_hint",
  "next_tools",
  "svg",
] as const;
const BUDGET_TRIMMABLE_ARRAYS = [
  "rejected",
  "clutter_warnings",
  "candidates",
  "simulated_drops",
  "cascade_trace",
  "matched_mods",
  "excluded_mods",
  "results",
  "items",
  "changes",
  "grammar_diagnostics",
  "hidden_valuables",
  "deprecated_basetypes",
  "mods",
  "clauses",
  "events",
] as const;

function parseMaxBytesEnv(): number | null {
  const raw = process.env.EXILE_MCP_MAX_BYTES;
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  if (!Number.isSafeInteger(parsed) || parsed < MAX_BYTES_MIN_LIMIT) return null;
  return parsed;
}

function jsonByteLength(value: Record<string, unknown>): { json: string; bytes: number } {
  const json = JSON.stringify(value);
  return { json, bytes: Buffer.byteLength(json, "utf8") };
}

function trimArrayToFit(
  out: Record<string, unknown>,
  key: string,
  limit: number,
): { json: string; bytes: number } | null {
  const arr = out[key];
  if (!Array.isArray(arr) || arr.length === 0) return null;
  const orig = arr;
  const origLen = orig.length;
  const omittedKey = `${key}_omitted`;

  // Quick check: does keeping 0 items fit?
  out[key] = [];
  out[omittedKey] = origLen;
  const emptyCheck = jsonByteLength(out);
  if (emptyCheck.bytes > limit) {
    return null;
  }

  // Binary search for maximum tail-preserved prefix that fits within limit.
  let lo = 0;
  let hi = origLen - 1;
  let bestKeep = 0;
  let best = emptyCheck;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    out[key] = orig.slice(0, mid);
    out[omittedKey] = origLen - mid;
    const candidate = jsonByteLength(out);
    if (candidate.bytes <= limit) {
      bestKeep = mid;
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  out[key] = orig.slice(0, bestKeep);
  out[omittedKey] = origLen - bestKeep;
  return best;
}

function applyResponseByteBudget(
  payload: Record<string, unknown>,
  limit: number,
): { payload: Record<string, unknown>; json: string; truncated: boolean } {
  const initial = jsonByteLength(payload);
  if (initial.bytes <= limit) {
    return { payload, json: initial.json, truncated: false };
  }

  const out: Record<string, unknown> = {
    ...payload,
    truncated: true,
    max_bytes: limit,
  };

  for (const key of BUDGET_SECONDARY_KEYS) {
    if (!(key in out)) continue;
    delete out[key];
    const check = jsonByteLength(out);
    if (check.bytes <= limit) {
      return { payload: out, json: check.json, truncated: true };
    }
  }

  for (const key of BUDGET_TRIMMABLE_ARRAYS) {
    if (BUDGET_PROTECTED_KEYS.has(key)) continue;
    const fitted = trimArrayToFit(out, key, limit);
    if (fitted) {
      return { payload: out, json: fitted.json, truncated: true };
    }
  }

  // Trim any remaining non-protected arrays (longest first).
  const remainingArrays = Object.keys(out)
    .filter(
      (k) =>
        !BUDGET_PROTECTED_KEYS.has(k) &&
        !k.endsWith("_omitted") &&
        Array.isArray(out[k]) &&
        (out[k] as unknown[]).length > 0,
    )
    .sort((a, b) => JSON.stringify(out[b]).length - JSON.stringify(out[a]).length);

  for (const key of remainingArrays) {
    const fitted = trimArrayToFit(out, key, limit);
    if (fitted) {
      return { payload: out, json: fitted.json, truncated: true };
    }
  }

  // Drop remaining non-protected large fields (longest first), never slicing mid-JSON.
  const remainingFields = Object.keys(out)
    .filter((k) => !BUDGET_PROTECTED_KEYS.has(k) && !k.endsWith("_omitted"))
    .sort((a, b) => JSON.stringify(out[b]).length - JSON.stringify(out[a]).length);

  let fieldsOmitted = 0;
  for (const key of remainingFields) {
    delete out[key];
    fieldsOmitted += 1;
    out.fields_omitted = fieldsOmitted;
    const check = jsonByteLength(out);
    if (check.bytes <= limit) {
      return { payload: out, json: check.json, truncated: true };
    }
  }

  return { payload: out, json: jsonByteLength(out).json, truncated: true };
}

function textResult(
  data: unknown,
  patch: string,
  metaOpts?: {
    toolName?: string;
    args?: Record<string, unknown>;
    elicitationCaps?: ClientElicitationCapabilities;
    clientSupportsUi?: boolean;
    extraProvenance?: Record<string, unknown>;
  },
) {
  const includeWiki = metaOpts?.args?.include_wiki === true;
  const stamped = stampProvenance(data, patch, metaOpts?.toolName, { includeWiki }, metaOpts?.extraProvenance);
  const ui = metaOpts?.toolName ? buildToolUiMeta(metaOpts.toolName, stamped) : null;
  const elicitation =
    metaOpts?.toolName && metaOpts.args
      ? buildElicitationHint(metaOpts.toolName, metaOpts.args, metaOpts.elicitationCaps ?? { form: false, url: false })
      : null;

  const enriched: Record<string, unknown> = {
    ...stamped,
    ...(ui ? { ui_card: ui.card } : {}),
    ...(elicitation?.request ? { elicitation_hint: elicitation } : {}),
  };

  const emitUiInText = Boolean(metaOpts?.clientSupportsUi || metaOpts?.args?.include_ui_card === true);
  const textPayload = emitUiInText ? enriched : stripUiCardFromRecord(enriched);
  const maxBytes = parseMaxBytesEnv();
  if (maxBytes !== null) {
    const budgeted = applyResponseByteBudget(textPayload, maxBytes);
    if (budgeted.truncated) {
      return {
        content: [{ type: "text", text: budgeted.json }],
        structuredContent: budgeted.payload,
        ...(ui ? { _meta: ui.meta } : {}),
      };
    }
    return {
      content: [{ type: "text", text: budgeted.json }],
      structuredContent: enriched,
      ...(ui ? { _meta: ui.meta } : {}),
    };
  }

  return {
    content: [{ type: "text", text: JSON.stringify(textPayload) }],
    structuredContent: enriched,
    ...(ui ? { _meta: ui.meta } : {}),
  };
}

type ToolResultLike = {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

/**
 * Attaches `update_available` to a tool result while keeping `content[0].text`
 * and `structuredContent` byte-identical (compact JSON, no pretty-print drift).
 * Plain-text payloads get the one-line `update available: x → y` summary appended.
 * Returns true only when the notice was actually attached.
 */
export function attachUpdateAvailableNotice(resObj: ToolResultLike, notice: UpdateAvailableNotice): boolean {
  const structured =
    resObj.structuredContent &&
    typeof resObj.structuredContent === "object" &&
    !Array.isArray(resObj.structuredContent)
      ? resObj.structuredContent
      : null;
  if (structured) {
    if ("update_available" in structured) return false;
    const enriched = { ...structured, update_available: notice };
    resObj.structuredContent = enriched;
    const first = resObj.content?.[0];
    if (first && typeof first.text === "string" && first.text.startsWith("{")) {
      const omitUiCard = "ui_card" in structured && !first.text.includes('"ui_card"');
      first.text = JSON.stringify(omitUiCard ? stripUiCardFromRecord(enriched) : enriched);
    }
    if (Array.isArray(resObj.content)) {
      const banner = `Update available: exile-mcp v${notice.current} → v${notice.latest} (upgrade: ${notice.upgrade_command})`;
      if (!resObj.content.some((c) => typeof c.text === "string" && c.text.includes(banner))) {
        resObj.content.push({ type: "text", text: banner });
      }
    }
    return true;
  }
  const first = resObj.content?.[0];
  if (!first || typeof first.text !== "string") return false;
  if (first.text.startsWith("{")) {
    try {
      const parsed = JSON.parse(first.text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if ("update_available" in record) return false;
        first.text = JSON.stringify({ ...record, update_available: notice });
        return true;
      }
    } catch {
      // Not JSON: fall through to the plain-text one-liner
    }
  }
  if (first.text.includes(notice.summary)) return false;
  first.text = `${first.text}${first.text.endsWith("\n") ? "" : "\n"}${notice.summary}`;
  return true;
}

/**
 * Attaches `next_tools` to a tool result while keeping `content[0].text` and
 * `structuredContent` byte-identical (compact JSON). Plain-text error payloads
 * get one trailing `Next: ...` line. Returns true only when hints were added.
 */
export function attachNextToolHints(resObj: ToolResultLike, hints: readonly NextToolHint[]): boolean {
  if (hints.length === 0) return false;
  const structured =
    resObj.structuredContent &&
    typeof resObj.structuredContent === "object" &&
    !Array.isArray(resObj.structuredContent)
      ? resObj.structuredContent
      : null;
  if (structured) {
    if ("next_tools" in structured) return false;
    const enriched = { ...structured, next_tools: hints };
    resObj.structuredContent = enriched;
    const first = resObj.content?.[0];
    if (first && typeof first.text === "string") {
      if (first.text.startsWith("{")) {
        const omitUiCard = "ui_card" in structured && !first.text.includes('"ui_card"');
        first.text = JSON.stringify(omitUiCard ? stripUiCardFromRecord(enriched) : enriched);
      } else if (!first.text.includes("\nNext: ")) {
        const line = formatNextToolHints(hints);
        first.text = `${first.text}${first.text.endsWith("\n") ? "" : "\n"}${line}`;
      }
    }
    return true;
  }
  const first = resObj.content?.[0];
  if (!first || typeof first.text !== "string") return false;
  if (first.text.startsWith("{")) {
    try {
      const parsed = JSON.parse(first.text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if ("next_tools" in record) return false;
        first.text = JSON.stringify({ ...record, next_tools: hints });
        return true;
      }
    } catch {
      // Not JSON: append a plain-text line below
    }
  }
  const line = formatNextToolHints(hints);
  if (first.text.includes("\nNext: ")) return false;
  first.text = `${first.text}${first.text.endsWith("\n") ? "" : "\n"}${line}`;
  return true;
}

export const MAX_TEXT_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB cap for local text file reads
export const MAX_CLIENT_LOG_READ_BYTES = 2 * 1024 * 1024; // 2 MiB tail cap for poe2_client_log local reads

function readFileTailUtf8(filePath: string, maxBytes = MAX_CLIENT_LOG_READ_BYTES): { text: string; truncated: boolean } {
  const fd = openSync(filePath, "r");
  try {
    const size = fstatSync(fd).size;
    const toRead = Math.min(size, maxBytes);
    const startOffset = Math.max(0, size - toRead);
    if (toRead <= 0) return { text: "", truncated: false };
    const buf = Buffer.allocUnsafe(toRead);
    let totalRead = 0;
    while (totalRead < toRead) {
      const n = readSync(fd, buf, totalRead, toRead - totalRead, startOffset + totalRead);
      if (n <= 0) break;
      totalRead += n;
    }
    let text = buf.subarray(0, totalRead).toString("utf8");
    const truncated = startOffset > 0;
    if (truncated) {
      // Drop leading partial line and any split UTF-8 character at the seek boundary.
      const nl = text.indexOf("\n");
      text = nl >= 0 ? text.slice(nl + 1) : "";
    }
    return { text, truncated };
  } finally {
    closeSync(fd);
  }
}

export function resolveTextOrFileInput(raw: string, opts: { allowLocalFiles?: boolean } = {}): string {
  const s = raw.trim();
  if (!s || s.includes("\n") || s.length > 512) return s;
  if (opts.allowLocalFiles === false) {
    if (s.startsWith("@")) {
      throw new Error(
        "Local file access is disabled in HTTP mode. Pass inline text instead, or start the server with --allow-local-files.",
      );
    }
    return s;
  }
  const candidate = s.startsWith("@") ? s.slice(1).trim() : s;
  if (candidate && existsSync(candidate)) {
    let size = 0;
    let isFile = false;
    try {
      const st = statSync(candidate);
      isFile = st.isFile();
      size = st.size;
    } catch {
      return s;
    }
    if (!isFile) return s;
    if (size > MAX_TEXT_FILE_BYTES) {
      throw new Error(`Input file exceeds ${MAX_TEXT_FILE_BYTES} byte safety limit (${size} bytes).`);
    }
    try {
      return readFileSync(candidate, "utf8").trim();
    } catch {
      return s;
    }
  }
  return s;
}

/** Any build input (PoB code/XML, share link, local file, poe.ninja character JSON) as PoB XML. poe.ninja character URLs throw with instructions. */
async function resolvePobInput(raw: string): Promise<string> {
  return (await importBuild(raw)).xml;
}

interface SvgOutputFields {
  svg: string;
  svg_path?: string;
  svg_write_skipped?: string;
}

function maybeWriteSvgFile(svg: string, outPathRaw: unknown, allowLocalFiles: boolean): SvgOutputFields {
  if (typeof outPathRaw !== "string" || !outPathRaw.trim()) {
    return { svg };
  }
  const outPath = outPathRaw.trim();
  if (!allowLocalFiles) {
    return {
      svg,
      svg_write_skipped: "Local file writes are disabled (allowLocalFiles is false); returning inline svg only.",
    };
  }
  if (!outPath.toLowerCase().endsWith(".svg")) {
    return {
      svg,
      svg_write_skipped: "svg_out_path must end with .svg; skipping file write and returning inline svg only.",
    };
  }
  try {
    const resolved = resolvePath(outPath);
    mkdirSync(dirname(resolved), { recursive: true });
    writeFileSync(resolved, svg, "utf8");
    return { svg, svg_path: resolved };
  } catch (err) {
    return {
      svg,
      svg_write_skipped: `Failed to write svg_out_path: ${err instanceof Error ? err.message : String(err)}; returning inline svg only.`,
    };
  }
}

function buildItemTooltipSvgOptionsFromParsed(
  parsed: ParsedPoe2Item,
  coachMeta?: {
    keepers?: Set<string>;
    modMeta?: Map<string, { tier: number | null; ilvl: number | null; isKeeper: boolean }>;
    whittlingTarget?: { line: string; ilvl: number; side: string; is_keeper: boolean } | null;
  },
): ItemTooltipOptions {
  const rarity: SvgItemRarity =
    parsed.rarity === "normal" || parsed.rarity === "magic" || parsed.rarity === "rare" || parsed.rarity === "unique"
      ? parsed.rarity
      : "normal";
  const properties: Array<{ label: string; value: string }> = [];
  if (parsed.itemClass) {
    properties.push({ label: "Class:", value: parsed.itemClass });
  }
  if (parsed.defences?.armour) {
    properties.push({ label: "Armour:", value: String(parsed.defences.armour) });
  }
  if (parsed.defences?.evasion) {
    properties.push({ label: "Evasion Rating:", value: String(parsed.defences.evasion) });
  }
  if (parsed.defences?.energyShield) {
    properties.push({ label: "Energy Shield:", value: String(parsed.defences.energyShield) });
  }
  if (parsed.defences?.ward) {
    properties.push({ label: "Ward:", value: String(parsed.defences.ward) });
  }
  if (parsed.sockets > 0) {
    properties.push({ label: "Sockets:", value: String(parsed.sockets) });
  }

  const fracturedSet = new Set((parsed.fracturedMods ?? []).map((s) => s.trim()));
  const desecratedSet = new Set((parsed.desecrated ?? []).map((s) => s.trim()));
  const craftedSet = new Set((parsed.craftedMods ?? []).map((s) => s.trim()));

  const mods: ItemTooltipMod[] = [];
  const pushMod = (text: string, kind: ItemTooltipMod["kind"]) => {
    const clean = text.trim();
    if (!clean) return;
    const meta = coachMeta?.modMeta?.get(clean);
    const isKeep = Boolean(coachMeta?.keepers?.has(clean) || meta?.isKeeper);
    const hintTier = parsed.affixHints?.[clean]?.tier;
    const tierNum = meta?.tier ?? hintTier;
    mods.push({
      text: clean,
      kind,
      ...(tierNum ? { tier: `T${tierNum}` } : {}),
      ...(meta?.ilvl ? { ilvl: meta.ilvl } : {}),
      ...(isKeep ? { keep: true } : {}),
    });
  };

  for (const line of parsed.implicits ?? []) pushMod(line, "implicit");
  for (const line of parsed.fracturedMods ?? []) pushMod(line, "fractured");
  for (const line of parsed.explicits ?? []) {
    const clean = line.trim();
    if (!clean || fracturedSet.has(clean) || desecratedSet.has(clean) || craftedSet.has(clean)) continue;
    pushMod(clean, "explicit");
  }
  for (const line of parsed.craftedMods ?? []) pushMod(line, "crafted");
  for (const line of parsed.desecrated ?? []) pushMod(line, "desecrated");
  for (const line of parsed.runes ?? []) pushMod(line, "rune");

  let dangerModIndex: number | undefined;
  let dangerLabel: string | undefined;
  const wt = coachMeta?.whittlingTarget;
  if (wt && wt.line) {
    const targetClean = wt.line.trim();
    let idx = mods.findIndex((m) => m.text === targetClean);
    if (idx < 0) {
      const lower = targetClean.toLowerCase();
      idx = mods.findIndex((m) => m.text.toLowerCase() === lower);
    }
    if (idx >= 0) {
      dangerModIndex = idx;
      dangerLabel = wt.is_keeper
        ? `Omen of Whittling targets lowest-ilvl mod (ilvl ${wt.ilvl}) - WARNING: keeper mod at risk.`
        : `Omen of Whittling targets lowest-ilvl mod (ilvl ${wt.ilvl}) - safe to reroll.`;
    }
  }

  return {
    name: parsed.name || parsed.baseType || parsed.itemClass || "Unknown Item",
    ...(parsed.baseType ? { baseType: parsed.baseType } : {}),
    rarity,
    ...(parsed.ilvl > 0 ? { itemLevel: parsed.ilvl } : {}),
    ...(parsed.quality > 0
      ? { quality: `+${parsed.quality}%${parsed.catalystType ? ` (${parsed.catalystType})` : ""}` }
      : {}),
    ...(properties.length > 0 ? { properties } : {}),
    mods,
    ...(parsed.corrupted ? { corrupted: true } : {}),
    ...(parsed.mirrored ? { mirrored: true } : {}),
    ...(dangerModIndex !== undefined ? { dangerModIndex } : {}),
    ...(dangerLabel ? { dangerLabel } : {}),
  };
}

async function resolveParsedPobArg(args: Record<string, unknown>, required: true): Promise<ParsedPobBuild>;
async function resolveParsedPobArg(args: Record<string, unknown>, required: false): Promise<ParsedPobBuild | undefined>;
async function resolveParsedPobArg(
  args: Record<string, unknown>,
  required: boolean,
): Promise<ParsedPobBuild | undefined> {
  if (args.build && typeof args.build === "object" && !Array.isArray(args.build)) {
    return args.build as ParsedPobBuild;
  }
  const rawInput =
    typeof args.code_or_xml === "string" && args.code_or_xml.trim()
      ? args.code_or_xml.trim()
      : typeof args.code_or_url === "string" && args.code_or_url.trim()
        ? args.code_or_url.trim()
        : typeof args.pob_code === "string" && args.pob_code.trim()
          ? args.pob_code.trim()
          : typeof args.pob_file === "string" && args.pob_file.trim()
            ? args.pob_file.trim()
            : "";
  if (!rawInput) {
    if (required) {
      throw new Error(
        "Provide `code_or_xml` (a PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path) or a parsed `build` object.",
      );
    }
    return undefined;
  }
  const resolved = await resolvePobInput(rawInput);
  return parsePobBuild(resolved);
}

export function parseLeagueMode(mode: unknown): "sc" | "hc" | "ssf" | "hcssf" | undefined {
  if (typeof mode !== "string") return undefined;
  const m = mode.trim().toLowerCase();
  if (m === "sc" || m === "hc" || m === "ssf" || m === "hcssf") return m;
  return undefined;
}

function resolveBuyExaltedArg(args: Record<string, unknown>): number | null {
  if (typeof args.buy_exalted === "number" && Number.isFinite(args.buy_exalted)) {
    return args.buy_exalted;
  }
  if (typeof args.buy_div === "number" && Number.isFinite(args.buy_div)) {
    const rate =
      typeof args.divine_in_exalted === "number" && args.divine_in_exalted > 0
        ? args.divine_in_exalted
        : DEFAULT_EX_PER_DIV;
    return Math.round(args.buy_div * rate);
  }
  return null;
}

function renderPrompt(name: string, args: Record<string, unknown>): { description: string; text: string } | null {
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

function getAutoHydratedProfile(): PlayerMemoryProfile | undefined {
  if (process.env.VITEST && !process.env.EXILE_MCP_MEMORY_PATH?.trim()) {
    return undefined;
  }
  return loadPlayerMemory().profile;
}

/**
 * Creates a transport-agnostic JSON-RPC 2.0 MCP request handler for `exile-mcp`.
 * Can be mounted over stdio (`cli.ts`), Node HTTP (`Streamable HTTP`), or invoked directly in-process.
 */
export function createExileMcpMcpHandler(opts: ExileMcpServerOptions = {}) {
  const profile = resolveMcpProfile({ profile: opts.profile });
  const allowLocalFiles = opts.allowLocalFiles ?? true;
  const resolveLocalText = (raw: string) => resolveTextOrFileInput(raw, { allowLocalFiles });
  const exposedTools = getExposedToolsForProfile(EXILE_MCP_TOOLS, profile);
  const patch = opts.patch ?? DEFAULT_GAME_PATCH;
  const defaultLeague = opts.defaultLeague;
  const resolveEffectiveDefaultLeague = (argsLeague: unknown): string | undefined => {
    if (typeof argsLeague === "string" && argsLeague.trim()) return defaultLeague;
    if (defaultLeague) return defaultLeague;
    return getAutoHydratedProfile()?.league;
  };
  const resolvePool = opts.resolvePool ?? ((base: string) => resolveBundledModPool(base, opts.dataPath));
  let clientElicitationCaps: ClientElicitationCapabilities = { form: false, url: false };
  let clientSupportsUi = false;
  let clientInfo: { name?: string; version?: string } = {};
  let latestUpdateNotice: UpdateAvailableNotice | null = null;
  let updateNotifiedThisSession = false;
  let updateCheckStarted = false;
  const taskManager = createMcpTaskManager();

  const assertValidCraftPrices = (raw: unknown) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const unknownPriceKeys = validateCraftPriceOverrides(raw);
    if (unknownPriceKeys.length > 0) {
      throw new Error(
        `Unknown prices key(s): ${unknownPriceKeys.join(", ")}. Both camelCase and snake_case are accepted. Valid names: ${VALID_CRAFT_PRICE_KEYS.join(", ")}`,
      );
    }
  };

  const startBackgroundUpdateCheck = () => {
    if (updateCheckStarted) return;
    updateCheckStarted = true;
    if (opts.updateCheck === false) return;
    // Offline-safe path: an explicit EXILE_MCP_LATEST (or injected test result) needs no cache or network.
    if (typeof opts.updateCheck !== "function") {
      const knownLatest = readKnownLatestVersion();
      if (knownLatest) {
        latestUpdateNotice = buildKnownLatestUpdateNotice(EXILE_MCP_VERSION, knownLatest);
        if (latestUpdateNotice) return;
      }
    }
    const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
    if (opts.updateCheck === undefined && isTestEnv) return;
    const isCiEnv = process.env.CI === "true" || process.env.CI === "1";
    if (
      process.env.EXILE_MCP_NO_UPDATE_CHECK === "1" ||
      process.env.DO_NOT_TRACK === "1" ||
      (opts.updateCheck === undefined && isCiEnv)
    ) {
      return;
    }

    if (typeof opts.updateCheck === "function") {
      void opts.updateCheck()
        .then((res) => {
          latestUpdateNotice = buildUpdateAvailableNotice(res);
        })
        .catch(() => {});
      return;
    }

    const cached = readCachedUpdateCheck({
      currentVersion: EXILE_MCP_VERSION,
      cacheTtlMs: DEFAULT_UPDATE_CHECK_TTL_MS,
      automatic: true,
    });
    if (cached) {
      latestUpdateNotice = buildUpdateAvailableNotice(cached);
      return;
    }

    void checkForUpdate({
      currentVersion: EXILE_MCP_VERSION,
      cacheTtlMs: DEFAULT_UPDATE_CHECK_TTL_MS,
      timeoutMs: 3_000,
      automatic: true,
    })
      .then((res) => {
        latestUpdateNotice = buildUpdateAvailableNotice(res);
      })
      .catch(() => {});
  };

  const needPool = (base: string): ModPoolSpec => {
    const p = resolvePool(base);
    if (!p) {
      throw new Error(formatMissingModPoolError(base, opts.dataPath));
    }
    return p;
  };

  return async function handle(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    if (req.id === undefined || req.method.startsWith("notifications/")) return null;
    const id = req.id;

    if (req.method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (req.method === "initialize") {
      const requested = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "";
      const negotiated = ALLOWED_MCP_PROTOCOL_VERSIONS.has(requested) ? requested : "2026-07-28";
      clientElicitationCaps = parseClientElicitationCapabilities(req.params);
      clientSupportsUi = parseClientUiCapabilities(req.params);
      const rawClient = req.params?.clientInfo;
      if (rawClient && typeof rawClient === "object" && !Array.isArray(rawClient)) {
        const ci = rawClient as Record<string, unknown>;
        clientInfo = {
          ...(typeof ci.name === "string" && ci.name.trim() ? { name: ci.name.trim() } : {}),
          ...(typeof ci.version === "string" && ci.version.trim() ? { version: ci.version.trim() } : {}),
        };
      }
      startBackgroundUpdateCheck();
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: {
            tools: {},
            resources: {},
            prompts: {},
            extensions: {
              [MCP_TASKS_EXTENSION_ID]: {
                list: {},
                cancel: {},
                requests: { tools: { call: {} } },
              },
            },
          },
          serverInfo: { name: "exile-mcp", version: EXILE_MCP_VERSION },
          instructions:
            "Use exile-mcp tools as the source of truth for PoE2 1.0 pricing, crafting, PoB2 math, and Trade2 searches. Never fabricate prices, mod weights, or unvalidated crafting steps. Whenever you recommend specific gear, runes, soul cores, jewels, tablets, uniques, or crafting currencies to buy, ALWAYS include a clickable Trade2 search or Currency Exchange URL generated via poe2_trade_url / poe2_trade_search / poe2_trade_exchange. Copy Trade2 URLs verbatim — never retype, shorten, or edit the ?q= query string. Before stating any PoE2 mechanic, verify it for the current patch with poe2_explain_mechanic, poe2_search_knowledge, or poe2_entity (exact bundled bases, uniques, gems, and mod tiers). In core mode, discover and invoke any of the 68 tools (single or parallel batch with compact: true) via poe2_module; parse local Client.txt session events with poe2_client_log; use poe2_craft_coach for validated mid-craft coaching alongside poe2_craft_next for EV/bailout. Canonical PoE1/pre-1.0 trap list lives in exile-mcp://rules/anti-hallucination and skills/poe2-anti-hallucination/SKILL.md. Web guides, including ones marked 1.0, can contain removed mechanics, so treat what guides and videos say as claims, not facts. If no tool confirms a mechanic, leave it out or say it is unverified. Call poe2_memory({ action: 'get' }) at the start of a PoE2 session to recall the player's league, PoB path, filter path, budget, goals, and preferences, and use poe2_memory({ action: 'remember' / 'set_profile' }) when they share lasting goals or preferences. If a tool response includes update_available (or exile-mcp_status has update_notice), briefly mention once to the user that a newer exile-mcp version is out along with its upgrade_command. If a tool errors, falls back to heuristics, misses a mechanic, or the user asks for PoE2 functionality exile-mcp does not support yet, offer to file a zero-friction report via poe2_submit_feedback (submit only when the user agrees).",
        },
      };
    }

    if (req.method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: exposedTools } };
    }

    if (req.method === "resources/list") {
      return { jsonrpc: "2.0", id, result: { resources: EXILE_MCP_RESOURCES } };
    }

    if (req.method === "resources/templates/list") {
      return { jsonrpc: "2.0", id, result: { resourceTemplates: [] } };
    }

    if (req.method === "resources/read") {
      const uri = String(req.params?.uri ?? "");
      let mimeType = "application/json";
      let text: string | null = null;
      switch (uri) {
        case "exile-mcp://mechanics/1.0":
          text = JSON.stringify({ patch, mechanics: POE2_MECHANICS_1_0 });
          break;
        case "exile-mcp://rules/anti-hallucination":
          mimeType = "text/markdown";
          text = ANTI_HALLUCINATION_MARKDOWN;
          break;
        case "exile-mcp://glossary":
          text = JSON.stringify({ rules: POE2_GLOSSARY_RULES });
          break;
        case "exile-mcp://waystone-hazards":
          text = JSON.stringify({ patch, mods: WAYSTONE_MODS, presets: WAYSTONE_BUILD_PRESETS });
          break;
        case "exile-mcp://mod-pools":
          text = JSON.stringify({ patch, classes: listBundledModPoolClasses(opts.dataPath) });
          break;
        case "exile-mcp://builds/1.0":
          text = JSON.stringify(loadBundledBuildsPack(opts.dataPath));
          break;
        case "exile-mcp://memory/profile":
          text = JSON.stringify(loadPlayerMemory());
          break;
        case "exile-mcp://memory/context":
          mimeType = "text/plain";
          text = renderPlayerMemoryContext(loadPlayerMemory());
          break;
        case TOOL_GUIDE_RESOURCE_URI:
          text = JSON.stringify(buildToolGuideResource(EXILE_MCP_TOOLS));
          break;
        case "exile-mcp://ui/craft-card":
          mimeType = MCP_APP_MIME_TYPE;
          text = renderCraftCardAppHtml();
          break;
        case "exile-mcp://ui/price-card":
          mimeType = MCP_APP_MIME_TYPE;
          text = renderPriceCardAppHtml();
          break;
        case "exile-mcp://ui/batch-price-card":
          mimeType = MCP_APP_MIME_TYPE;
          text = renderBatchPriceCardAppHtml();
          break;
        case "exile-mcp://ui/peer-diff-card":
          mimeType = MCP_APP_MIME_TYPE;
          text = renderPeerDiffCardAppHtml();
          break;
        case "exile-mcp://ui/filter-diff-card":
          mimeType = MCP_APP_MIME_TYPE;
          text = renderFilterDiffCardAppHtml();
          break;
        default:
          return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown resource URI: ${uri}` } };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: { contents: [{ uri, mimeType, text }] },
      };
    }

    if (req.method === "prompts/list") {
      return { jsonrpc: "2.0", id, result: { prompts: EXILE_MCP_PROMPTS } };
    }

    if (req.method === "prompts/get") {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const prompt = renderPrompt(name, args);
      if (!prompt) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown prompt: ${name}` } };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: {
          description: prompt.description,
          messages: [{ role: "user", content: { type: "text", text: prompt.text } }],
        },
      };
    }

    if (req.method === "tasks/get") {
      const taskId = String(req.params?.taskId ?? "");
      const task = taskManager.getTask(taskId);
      if (!task) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown or expired taskId: ${taskId}` } };
      }
      return { jsonrpc: "2.0", id, result: task };
    }

    if (req.method === "tasks/list") {
      const cursor = typeof req.params?.cursor === "string" ? req.params.cursor : undefined;
      return { jsonrpc: "2.0", id, result: taskManager.listTasks(cursor) };
    }

    if (req.method === "tasks/cancel") {
      const taskId = String(req.params?.taskId ?? "");
      const reason = typeof req.params?.reason === "string" ? req.params.reason : undefined;
      const task = taskManager.cancelTask(taskId, reason);
      if (!task) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown or expired taskId: ${taskId}` } };
      }
      return { jsonrpc: "2.0", id, result: task };
    }

    if (req.method === "tasks/result") {
      const taskId = String(req.params?.taskId ?? "");
      const wait = req.params?.wait !== false;
      const out = await taskManager.getTaskResult(taskId, { wait });
      if (!out) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown or expired taskId: ${taskId}` } };
      }
      if (out.status === "completed") {
        return { jsonrpc: "2.0", id, result: out.result };
      }
      if (out.status === "failed" || out.status === "cancelled") {
        return {
          jsonrpc: "2.0",
          id,
          result: { isError: true, content: [{ type: "text", text: out.error ?? `Task ${out.status}` }] },
        };
      }
      return { jsonrpc: "2.0", id, result: { task: taskManager.getTask(taskId) } };
    }

    if (req.method === "tools/call") {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const wantsAsyncTask = Boolean(req.params?.task) && args._syncTaskExec !== true;
      if (wantsAsyncTask) {
        const task = taskManager.createTask(name, async () => {
          const inner = await handle({
            jsonrpc: "2.0",
            id: `${String(id)}:task`,
            method: "tools/call",
            params: { name, arguments: { ...args, _syncTaskExec: true } },
          });
          if (inner?.error) throw new Error(inner.error.message);
          return inner?.result;
        });
        return { jsonrpc: "2.0", id, result: { task } };
      }
      const startedAtIso = new Date().toISOString();
      const t0 = performance.now();
      const finish = (response: JsonRpcResponse, ok: boolean, err?: unknown): JsonRpcResponse => {
        const resObj = response.result as
          | {
              isError?: boolean;
              content?: Array<{ type: string; text?: string }>;
              structuredContent?: Record<string, unknown>;
            }
          | undefined;
        const effectiveOk = ok && !response.error && resObj?.isError !== true;

        // Enforce allowlist-by-default provenance, confidence tier, and UI-capability gating on content[0].text.
        if (effectiveOk && resObj?.structuredContent && typeof resObj.structuredContent === "object" && !Array.isArray(resObj.structuredContent)) {
          const sc = resObj.structuredContent;
          const includeWiki = args.include_wiki === true;
          const verifiedByRulesEngine = isRulesEngineVerified(sc, name, { includeWiki });
          const confidence = computeProvenanceConfidence(sc, name, verifiedByRulesEngine, { includeWiki });
          const existingProv =
            sc.provenance && typeof sc.provenance === "object" && !Array.isArray(sc.provenance)
              ? (sc.provenance as Record<string, unknown>)
              : { engine: "exile-mcp", version: EXILE_MCP_VERSION, patch, data_vintage: formatDataVintage() };
          sc.provenance = { ...existingProv, verifiedByRulesEngine, confidence };
          const first = resObj.content?.[0];
          if (first && typeof first.text === "string" && first.text.startsWith("{")) {
            const emitUiInText = Boolean(clientSupportsUi || args.include_ui_card === true);
            first.text = JSON.stringify(emitUiInText ? sc : stripUiCardFromRecord(sc));
          }
        }

        // Next-tool hints (H5): attach concrete follow-ups to errors and empty results.
        if (resObj) {
          const errorText =
            err instanceof Error
              ? err.message
              : typeof err === "string"
                ? err
                : resObj.isError
                  ? resObj.content?.[0]?.text
                  : undefined;
          const structured =
            resObj.structuredContent &&
            typeof resObj.structuredContent === "object" &&
            !Array.isArray(resObj.structuredContent)
              ? resObj.structuredContent
              : undefined;
          const hints = computeNextToolHints(
            name,
            structured,
            effectiveOk ? {} : { isError: true, errorText },
          );
          if (hints.length > 0) attachNextToolHints(resObj, hints);
        }

        // Attach once-per-session update_available notice (non-spammy) when a newer release exists
        if (
          effectiveOk &&
          latestUpdateNotice &&
          resObj &&
          (!updateNotifiedThisSession || name === "exile-mcp_status")
        ) {
          const attached = attachUpdateAvailableNotice(resObj, latestUpdateNotice);
          if (attached && name !== "exile-mcp_status") {
            updateNotifiedThisSession = true;
          }
        }

        let nightlyDiagnostics:
          | {
              tradeQueue: Record<string, number>;
              errorFingerprint?: string;
            }
          | undefined;
        if (isNightlyVersion(EXILE_MCP_VERSION)) {
          const rl = getTradeRateLimitStats();
          const qm = getTrade2QueueMetrics();
          const errFn =
            err instanceof Error && typeof err.stack === "string"
              ? err.stack
                  .split("\n")[1]
                  ?.match(/^\s*at\s+([^\s(]+)/)?.[1]
              : undefined;
          const resErrText =
            !effectiveOk &&
            resObj &&
            Array.isArray(resObj.content) &&
            typeof (resObj.content[0] as { text?: unknown } | undefined)?.text === "string"
              ? String((resObj.content[0] as { text: string }).text).split("\n")[0]
              : undefined;
          const errRaw =
            err instanceof Error
              ? `${err.name}: ${err.message}${errFn ? ` @ ${errFn}` : ""}`
              : resErrText;
          nightlyDiagnostics = {
            tradeQueue: {
              requestsSent: rl.requestsSent,
              cacheHits: rl.cacheHits,
              cacheMisses: rl.cacheMisses,
              dedupHits: rl.dedupHits ?? rl.deduped,
              staleHits: rl.staleHits ?? 0,
              proactiveWaitMs: rl.proactiveWaitMs,
              retries429: rl.retries429,
              cloudflareBlocks: rl.cloudflareBlocks,
              queueWaitMsTotal: rl.queueWaitMsTotal ?? 0,
              totalEnqueued: qm.totalEnqueued,
              totalAborted: qm.totalAborted,
              totalRejectedFull: qm.totalRejectedFull,
              preemptions: qm.preemptions,
              maxDepthObserved: qm.maxDepthObserved,
              activeDepth: rl.queue?.totalDepth ?? 0,
            },
            ...(errRaw ? { errorFingerprint: errRaw } : {}),
          };
        }

        const durationMs = Math.round((performance.now() - t0) * 100) / 100;
        recordToolTiming({
          tool: name,
          started_at: startedAtIso,
          duration_ms: durationMs,
          ok: effectiveOk,
          ...(effectiveOk ? {} : { error_category: categorizeToolError(err, resObj) }),
        });
        recordOptInToolOutcome({
          tool: name,
          args,
          ok: effectiveOk,
          latencyMs: durationMs,
          version: EXILE_MCP_VERSION,
          patch,
          clientName: clientInfo.name,
          clientVersion: clientInfo.version,
          summary: extractTelemetryOutcome(name, response, err),
          ...(nightlyDiagnostics ? { diagnostics: nightlyDiagnostics } : {}),
        });
        return response;
      };
      try {
        const result = await (async (): Promise<JsonRpcResponse> => {
        switch (name) {
          case "exile-mcp_status": {
            const telemetryTip = getOptInTelemetryTip();
            const mem = loadPlayerMemory();
            const hasProfile = Object.values(mem.profile).some((v) => v !== undefined && v !== null && v !== "");
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  name: "exile-mcp",
                  version: EXILE_MCP_VERSION,
                  license: "MIT",
                  patch,
                  data_vintage: getDataVintage(opts.dataPath),
                  mcp_profile: profile,
                  exposed_tool_count: exposedTools.length,
                  total_tool_count: EXILE_MCP_TOOLS.length,
                  bundledPoolClasses: listBundledModPoolClasses(opts.dataPath),
                  tools: exposedTools.map((t) => t.name),
                  resources: EXILE_MCP_RESOURCES.map((r) => r.uri),
                  prompts: EXILE_MCP_PROMPTS.map((p) => p.name),
                  memory: { hasProfile, noteCount: mem.notes.length },
                  trade_rate_limit: getTradeRateLimitStats(),
                  recent_tool_timings: getRecentToolTimings(),
                  ...(latestUpdateNotice
                    ? { update_available: latestUpdateNotice, update_notice: latestUpdateNotice.summary }
                    : {}),
                  ...(telemetryTip ? { telemetry_tip: telemetryTip } : {}),
                },
                patch,
              ),
            };
          }
          case "poe2_regex":
            if (typeof args.diagnose_regex === "string" && args.diagnose_regex.length > 0) {
              const testItems = Array.isArray(args.test_items) ? args.test_items.map(String) : [];
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(diagnosePoe2Regex(args.diagnose_regex, testItems), patch),
              };
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(compilePoe2Regex(args as CompileRegexInput), patch, {
                toolName: name,
                args,
                elicitationCaps: clientElicitationCaps,
              }),
            };
          case "poe2_explain_mechanic":
            return { jsonrpc: "2.0", id, result: textResult(explainMechanic(String(args.topic ?? "")), patch) };
          case "poe2_search_knowledge": {
            const query = String(args.query ?? "");
            if (!query.trim()) {
              throw new KnowledgeQueryError(
                "poe2_search_knowledge requires a non-empty query (keyword, mechanic, item, or category).",
              );
            }
            const local = searchKnowledge(query, {
              category: typeof args.category === "string" ? args.category : undefined,
              limit: typeof args.limit === "number" ? args.limit : undefined,
            });
            let withWiki: unknown = local;
            if (args.include_wiki === true) {
              const w = await fetchPoe2WikiSummary(query);
              withWiki = {
                ...(local as object),
                wiki_summary: w ? { ...w, source: "poe2wiki.net (CC BY-NC-SA 3.0)" } : null,
              };
            }
            return { jsonrpc: "2.0", id, result: textResult(withWiki as typeof local, patch) };
          }
          case "poe2_parse_item": {
            const parsed = parsePoe2Item(resolveLocalText(String(args.text ?? "")));
            const wantsSvg = args.render_svg === true || (typeof args.svg_out_path === "string" && args.svg_out_path.trim().length > 0);
            const svgFields = wantsSvg
              ? maybeWriteSvgFile(renderItemTooltipSvg(buildItemTooltipSvgOptionsFromParsed(parsed)), args.svg_out_path, allowLocalFiles)
              : undefined;
            const modSources = args.include_sources === true ? attributeItemModSources(parsed) : undefined;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  ...parsed,
                  ...(svgFields ?? {}),
                  ...(modSources ? { mod_sources: modSources } : {}),
                },
                patch,
              ),
            };
          }
          case "poe2_mod_pool": {
            const sideRaw = typeof args.side === "string" ? args.side : undefined;
            const side = sideRaw === "prefix" || sideRaw === "suffix" || sideRaw === "all" ? sideRaw : undefined;
            const inflRaw = typeof args.influence === "string" ? args.influence : undefined;
            const influence: ModPoolInfluenceFilter | undefined =
              inflRaw === "all" ||
              inflRaw === "base" ||
              inflRaw === "desecrated" ||
              inflRaw === "kurgal" ||
              inflRaw === "amanamu" ||
              inflRaw === "ulaman"
                ? inflRaw
                : undefined;
            const out = inspectModPool({
              base_type: String(args.base_type ?? ""),
              side,
              ilvl: typeof args.ilvl === "number" ? args.ilvl : undefined,
              min_mod_level: typeof args.min_mod_level === "number" ? args.min_mod_level : undefined,
              influence,
              query: typeof args.query === "string" ? args.query : undefined,
              limit: typeof args.limit === "number" ? args.limit : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_craft_odds": {
            assertValidCraftPrices(args.prices);
            const target = String(args.target ?? "");
            const pool = refineBasePoolForTargets(needPool(String(args.base ?? "")), [target], opts.dataPath)!;
            if (Boolean(args.compare_levers)) {
              const omensList: string[] = [];
              if (typeof args.omen === "string" && args.omen.trim()) omensList.push(args.omen.trim());
              if (Array.isArray(args.omens)) {
                for (const o of args.omens) {
                  if (typeof o === "string" && o.trim()) omensList.push(o.trim());
                }
              }
              const mergedPrices: Record<string, number> = {};
              let exPerDiv = typeof args.ex_per_div === "number" ? args.ex_per_div : undefined;
              let exPerDivSource: import("../economy/divineRate.js").ExPerDivSource =
                exPerDiv !== undefined ? "caller" : "fallback";
              let exPerDivMethod: "direct_ex_div" | "derived_via_chaos" | "scout" | "caller" | "fallback" =
                exPerDiv !== undefined ? "caller" : "fallback";
              let exPerDivNote: string | undefined;
              if (Boolean(args.live_prices)) {
                try {
                  const leagueArg = typeof args.league === "string" ? args.league : defaultLeague;
                  const [currRes, omenRes, liveRate] = await Promise.all([
                    fetchPoe2ScoutPrices({ league: leagueArg, category: "currency" }),
                    fetchPoe2ScoutPrices({ league: leagueArg, category: "ritual" }).catch(() => null),
                    exPerDiv === undefined && leagueArg ? resolveLiveExPerDiv(leagueArg) : Promise.resolve(null),
                  ]);
                  const byName = new Map<string, number>();
                  for (const it of [...currRes.items, ...(omenRes?.items ?? [])]) {
                    if (typeof it.priceEx === "number" && Number.isFinite(it.priceEx) && it.priceEx > 0) {
                      byName.set(it.name.toLowerCase(), it.priceEx);
                    }
                  }
                  const mapLive = (itemName: string, key: string) => {
                    const p = byName.get(itemName.toLowerCase());
                    if (p !== undefined) mergedPrices[key] = p;
                  };
                  const exchangeExPerDiv =
                    liveRate?.rates?.exaltedPerDivine &&
                    Number.isFinite(liveRate.rates.exaltedPerDivine) &&
                    liveRate.rates.exaltedPerDivine > 0
                      ? Math.round(liveRate.rates.exaltedPerDivine * 100) / 100
                      : undefined;
                  if (exPerDiv === undefined && liveRate && liveRate.exPerDivSource === "live_exchange" && exchangeExPerDiv !== undefined) {
                    exPerDiv = exchangeExPerDiv;
                    exPerDivSource = "live_exchange";
                    const cpd = liveRate.rates?.chaosPerDivine;
                    const cpe = liveRate.rates?.chaosPerExalted;
                    if (typeof cpd === "number" && Number.isFinite(cpd) && cpd > 0 && typeof cpe === "number" && Number.isFinite(cpe) && cpe > 0) {
                      exPerDivMethod = "derived_via_chaos";
                      exPerDivNote = `Derived from live Trade2 Currency Exchange cross-rate: chaosPerDivine (${Math.round(cpd * 100) / 100}) / chaosPerExalted (${Math.round(cpe * 10000) / 10000}) = ${exPerDiv} ex per div.`;
                    } else {
                      exPerDivMethod = "direct_ex_div";
                      exPerDivNote = `Direct live Trade2 Currency Exchange exalted:divine quote (${exPerDiv} ex per div).`;
                    }
                  }
                  if (exPerDiv === undefined && byName.has("divine orb")) {
                    exPerDiv = byName.get("divine orb");
                    exPerDivSource = "live_scout";
                    exPerDivMethod = "scout";
                    exPerDivNote = `Derived from live poe2scout Divine Orb quote (${exPerDiv} ex per div).`;
                  }
                  mapLive("Chaos Orb", "chaos");
                  mapLive("Greater Chaos Orb", "chaosGreater");
                  mapLive("Perfect Chaos Orb", "chaosPerfect");
                  mapLive("Exalted Orb", "exalt");
                  mapLive("Greater Exalted Orb", "exaltGreater");
                  mapLive("Perfect Exalted Orb", "exaltPerfect");
                  mapLive("Omen of Sinistral Exaltation", "omenSinistralExalt");
                  mapLive("Omen of Dextral Exaltation", "omenDextralExalt");
                  mapLive("Omen of Greater Exaltation", "omenGreaterExalt");
                  mapLive("Omen of Whittling", "omenWhittling");
                } catch {
                  // Fall back to default/supplied prices if live fetch fails
                }
              }
              if (args.prices && typeof args.prices === "object") {
                for (const [k, v] of Object.entries(args.prices as Record<string, unknown>)) {
                  if (typeof v === "number" && Number.isFinite(v)) mergedPrices[k] = v;
                }
              }
              const comparison = compareCraftLevers({
                pool,
                ilvl: Number(args.ilvl ?? 82),
                target,
                levers: Array.isArray(args.levers) ? args.levers.map(String) : undefined,
                omens: omensList.length > 0 ? omensList : undefined,
                prices: Object.keys(mergedPrices).length > 0 ? mergedPrices : undefined,
                exPerDiv,
                exPerDivSource,
                exPerDivMethod,
                ...(exPerDivNote ? { exPerDivNote } : {}),
                catalyst: typeof args.catalyst === "string" ? args.catalyst : undefined,
                quality: typeof args.quality === "number" ? args.quality : undefined,
                existingGroups: Array.isArray(args.existing_groups) ? args.existing_groups.map(String) : undefined,
                openPrefixes: typeof args.open_prefixes === "number" ? args.open_prefixes : undefined,
                openSuffixes: typeof args.open_suffixes === "number" ? args.open_suffixes : undefined,
                minTier: typeof args.min_tier === "number" ? args.min_tier : undefined,
              });
              return { jsonrpc: "2.0", id, result: textResult(comparison, patch, { toolName: name }) };
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                computeCraftOdds({
                  pool,
                  ilvl: Number(args.ilvl ?? 82),
                  target,
                  lever: typeof args.lever === "string" ? args.lever : undefined,
                  omen: typeof args.omen === "string" ? args.omen : undefined,
                  omens: Array.isArray(args.omens) ? args.omens.map(String) : undefined,
                  catalyst: typeof args.catalyst === "string" ? args.catalyst : undefined,
                  quality: typeof args.quality === "number" ? args.quality : undefined,
                }),
                patch,
              ),
            };
          }
          case "poe2_craft_sweetspot": {
            const targets = Array.isArray(args.targets) ? args.targets.map(String) : [String(args.targets ?? "")];
            const pool = refineBasePoolForTargets(needPool(String(args.base ?? "")), targets, opts.dataPath)!;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                computeIlvlSweetspot({
                  pool,
                  targets,
                  lever: typeof args.lever === "string" ? args.lever : undefined,
                  omen: typeof args.omen === "string" ? args.omen : undefined,
                }),
                patch,
              ),
            };
          }
          case "poe2_craft_plan": {
            const rawPriceOverrides = args.prices && typeof args.prices === "object" ? (args.prices as Record<string, number>) : undefined;
            assertValidCraftPrices(rawPriceOverrides);
            const hasCallerPrices = Boolean(rawPriceOverrides && Object.keys(rawPriceOverrides).length > 0);
            const cachedLive = hasCallerPrices
              ? { prices: rawPriceOverrides, priceSource: "caller_override" as CraftPriceSource }
              : resolveCachedLiveCraftPrices(defaultLeague);
            const effectivePrices = cachedLive.prices;
            const priceSource = cachedLive.priceSource;
            const baseName = String(args.base ?? "");
            const ilvl = Number(args.ilvl ?? 82);
            const targets = Array.isArray(args.targets) ? args.targets.map(String) : [String(args.targets ?? "")];
            const pool = refineBasePoolForTargets(needPool(baseName), targets, opts.dataPath)!;
            const serleTriumph = Boolean(args.serle_triumph);
            const astridCreativityEnabled = Boolean(args.astrid_creativity);
            const fracturedMods = Array.isArray(args.fractured_mods) ? args.fractured_mods.map(String) : undefined;
            const plan = computeCraftPlan({
              pool,
              ilvl,
              targets,
              buy_exalted: resolveBuyExaltedArg(args),
              sims: typeof args.sims === "number" ? args.sims : undefined,
              includeEssences: args.include_essences === undefined ? true : Boolean(args.include_essences),
              includeForgemarks: Boolean(args.include_forgemarks),
              serleTriumph,
              astridCreativityEnabled,
              fracturedMods,
              quality: typeof args.quality === "number" ? args.quality : undefined,
              partialHitResaleEx: typeof args.partial_hit_resale_ex === "number" ? args.partial_hit_resale_ex : undefined,
              baseName,
              prices: effectivePrices,
            });
            const defaultMaxP = pool.maxPrefixes ?? 3;
            const defaultMaxS = (pool.maxSuffixes ?? 3) + (serleTriumph ? 1 : 0);
            const defaultMaxCrafted = astridCreativityEnabled ? 2 : 1;
            const planForGuard = {
              ...plan,
              starting_rarity: plan.starting_rarity ?? (fracturedMods?.length ? "rare" : "normal"),
              slot_capacity: plan.slot_capacity
                ? {
                    ...plan.slot_capacity,
                    max_suffixes: serleTriumph
                      ? Math.max(plan.slot_capacity.max_suffixes, defaultMaxS)
                      : plan.slot_capacity.max_suffixes,
                    max_crafted_mods: astridCreativityEnabled
                      ? Math.max(plan.slot_capacity.max_crafted_mods, 2)
                      : plan.slot_capacity.max_crafted_mods,
                  }
                : {
                    max_prefixes: defaultMaxP,
                    max_suffixes: defaultMaxS,
                    max_affixes: defaultMaxP + defaultMaxS,
                    max_crafted_mods: defaultMaxCrafted,
                    pre_locked_prefixes: 0,
                    pre_locked_suffixes: 0,
                    remaining_open_prefixes: defaultMaxP,
                    remaining_open_suffixes: defaultMaxS,
                    available_crafted_mod_slots: defaultMaxCrafted,
                  },
            };
            const guarded = guardPlan(pool, ilvl, planForGuard);
            if (plan.reachable === false) {
              guarded.validation = {
                verdict: "invalid",
                blocked: plan.unreachable_targets?.length ?? 1,
                unrecognized: guarded.validation.unrecognized,
                ...(plan.validation?.reasons ? { reasons: plan.validation.reasons } : {}),
              } as typeof guarded.validation;
            } else if (guarded.validation.blocked > 0) {
              (guarded as { reachable?: boolean }).reachable = false;
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  ...guarded,
                  strategic_flow:
                    "PoE 2 1.0 endgame flow: fracture key prefix/suffix (4+ fracturable mods, before Desecrating; Desecrated mods cannot be fractured) -> omen-guided Exalt/Chaos (Sinistral = prefix, Dextral = suffix) -> deterministic Perfect Essence/Alloy swap -> Desecrate last -> Divine within tier.",
                },
                patch,
                {
                  toolName: name,
                  args,
                  elicitationCaps: clientElicitationCaps,
                  extraProvenance: { price_source: priceSource },
                },
              ),
            };
          }
          case "poe2_craft_next": {
            const rawPriceOverrides = args.prices && typeof args.prices === "object" ? (args.prices as Record<string, number>) : undefined;
            assertValidCraftPrices(rawPriceOverrides);
            const hasCallerPrices = Boolean(rawPriceOverrides && Object.keys(rawPriceOverrides).length > 0);
            const cachedLive = hasCallerPrices
              ? { prices: rawPriceOverrides, priceSource: "caller_override" as CraftPriceSource }
              : resolveCachedLiveCraftPrices(defaultLeague);
            const effectivePrices = cachedLive.prices;
            const priceSource = cachedLive.priceSource;
            const itemText = resolveLocalText(String(args.item_text ?? ""));
            const parsed = parsePoe2Item(itemText);
            const pool =
              (typeof args.base === "string" && args.base.trim() ? resolvePool(args.base.trim()) : null) ??
              (parsed.baseType ? resolvePool(parsed.baseType) : null) ??
              (parsed.itemClass ? resolvePool(parsed.itemClass) : null) ??
              needPool(String(args.base ?? parsed.baseType ?? parsed.itemClass ?? ""));
            const targets = Array.isArray(args.targets) ? args.targets.map(String) : [String(args.targets ?? "")];
            const keep = Array.isArray(args.keep) ? args.keep.map(String) : undefined;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                guardMidCraft(
                  itemText,
                  pool,
                  keep,
                  adviseMidCraft({
                    item_text: itemText,
                    pool,
                    targets,
                    keep,
                    catalyst: typeof args.catalyst === "string" ? args.catalyst : undefined,
                    quality: typeof args.quality === "number" ? args.quality : undefined,
                    buy_exalted: resolveBuyExaltedArg(args),
                    ssf: Boolean(args.ssf),
                    prices: effectivePrices,
                  }),
                ),
                patch,
                {
                  toolName: "poe2_craft_next",
                  args,
                  elicitationCaps: clientElicitationCaps,
                  extraProvenance: { price_source: priceSource },
                },
              ),
            };
          }
          case "poe2_craft_coach": {
            assertValidCraftPrices(args.prices);
            const itemText = resolveLocalText(String(args.item_text ?? ""));
            const targets = Array.isArray(args.targets) ? args.targets.map(String) : [String(args.targets ?? "")];
            const includeBranchingGuide =
              typeof args.include_branching_guide === "boolean" ? args.include_branching_guide : undefined;
            const finishedItemMarketDiv =
              typeof args.finished_item_market_div === "number" && Number.isFinite(args.finished_item_market_div)
                ? args.finished_item_market_div
                : undefined;
            const bankrollDiv =
              typeof args.bankroll_div === "number" && Number.isFinite(args.bankroll_div)
                ? args.bankroll_div
                : undefined;
            const pricesObj =
              args.prices && typeof args.prices === "object" ? (args.prices as Record<string, number>) : undefined;
            const coachResult = runCraftCoach({
              itemText,
              targets,
              prices: pricesObj,
              exPerDiv: typeof args.ex_per_div === "number" ? args.ex_per_div : undefined,
              ...(includeBranchingGuide !== undefined ? { includeBranchingGuide } : {}),
              ...(finishedItemMarketDiv !== undefined ? { finishedItemMarketDiv } : {}),
              ...(bankrollDiv !== undefined ? { bankrollDiv } : {}),
            });
            const wantsSvg = args.render_svg === true || (typeof args.svg_out_path === "string" && args.svg_out_path.trim().length > 0);
            let svgFields: SvgOutputFields | undefined;
            if (wantsSvg && itemText.trim().length > 0) {
              const parsedForSvg = parsePoe2Item(itemText);
              const keepers = new Set<string>();
              const modMeta = new Map<string, { tier: number | null; ilvl: number | null; isKeeper: boolean }>();
              let whittlingTarget: { line: string; ilvl: number; side: string; is_keeper: boolean } | null = null;
              try {
                const basePool =
                  (parsedForSvg.baseType ? resolveBundledModPool(parsedForSvg.baseType) : null) ??
                  (parsedForSvg.itemClass ? resolveBundledModPool(parsedForSvg.itemClass) : null);
                const pool = refineBasePoolForTargets(basePool, targets);
                if (pool) {
                  const advice = adviseMidCraft({ item_text: itemText, pool, targets, prices: pricesObj });
                  for (const cm of advice.classified_mods) {
                    const key = cm.line.trim();
                    modMeta.set(key, { tier: cm.tier, ilvl: cm.ilvl, isKeeper: cm.is_keeper });
                    if (cm.is_keeper) keepers.add(key);
                  }
                  whittlingTarget = advice.whittling_target ?? null;
                }
              } catch {
                // Keep tooltip rendering resilient even if secondary mod annotation fails.
              }
              svgFields = maybeWriteSvgFile(
                renderItemTooltipSvg(
                  buildItemTooltipSvgOptionsFromParsed(parsedForSvg, { keepers, modMeta, whittlingTarget }),
                ),
                args.svg_out_path,
                allowLocalFiles,
              );
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(svgFields ? { ...coachResult, ...svgFields } : coachResult, patch),
            };
          }
          case "poe2_craft_validate":
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(runCraftValidate(args), patch),
            };
          case "poe2_pob_audit": {
            const explicitPob =
              (typeof args.code_or_xml === "string" && args.code_or_xml.trim()) ||
              (typeof args.code_or_url === "string" && args.code_or_url.trim()) ||
              (typeof args.pob_code === "string" && args.pob_code.trim()) ||
              (typeof args.pob_file === "string" && args.pob_file.trim()) ||
              (typeof args.pob_path === "string" && args.pob_path.trim()) ||
              (typeof args.code === "string" && args.code.trim()) ||
              "";
            const pobInput = explicitPob || (allowLocalFiles ? (getAutoHydratedProfile()?.pob_path ?? "") : "");
            const resolved = await resolvePobInput(pobInput);
            const engineMode = resolveEngine().mode;
            const audit =
              engineMode !== "none"
                ? await auditPobBuildWithEngine(resolved)
                : auditPobBuild(parsePobBuild(resolved));
            const calculationMethod =
              audit.stats.estimation_method === "pob_engine"
                ? "pob_engine"
                : audit.stats.estimation_method === "none"
                  ? "pob_xml_pinnacle_config"
                  : "heuristic_fallback";
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  ...audit,
                  provenance: {
                    calculation_method: calculationMethod,
                    pob_engine_mode: engineMode,
                    dps_adjustment_method: audit.stats.dps_adjustment_method,
                  },
                },
                patch,
                {
                  toolName: name,
                  args,
                  elicitationCaps: clientElicitationCaps,
                },
              ),
            };
          }
          case "poe2_whatif": {
            if (args.export_code !== undefined && typeof args.export_code !== "boolean") {
              throw new Error("export_code must be a boolean (true or false).");
            }
            if (args.save_as !== undefined && typeof args.save_as !== "string") {
              throw new Error("save_as must be a bare .xml filename string (e.g. 'Deadeye Upgrade.xml').");
            }
            const input = String(args.code_or_xml ?? args.code_or_url ?? "");
            const changes = Array.isArray(args.changes) ? (args.changes as Parameters<typeof runWhatIf>[1]) : [];
            const compare = Array.isArray(args.compare) ? (args.compare as NonNullable<Parameters<typeof runWhatIf>[2]>["compare"]) : undefined;
            const skillDps = typeof args.skill_dps === "boolean" ? args.skill_dps : undefined;
            const activeWeaponSet = args.active_weapon_set as 1 | 2 | undefined;
            const mainSkill = args.main_skill as string | number | undefined;
            const exportCode = args.export_code === true;
            const saveAs = args.save_as;
            let out: Record<string, unknown>;
            if (changes.length || compare?.length || activeWeaponSet !== undefined || mainSkill !== undefined || exportCode || saveAs !== undefined) {
              out = await runWhatIf(input, changes, { compare, skillDps, activeWeaponSet, mainSkill, exportCode, saveAs, allowLocalFiles });
            } else if (resolveEngine().mode !== "none") {
              const baseline = await runWhatIf(input, [], { skillDps });
              out = {
                ...baseline,
                warnings: [
                  "No changes were applied; returning compact baseline stats (pass changes or compare to simulate edits).",
                  ...baseline.warnings,
                ],
              };
            } else {
              const computed = await computeCharacter(input);
              out = compactBaselineWhatIf(computed.character, computed.engine, { skillDps });
            }
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_pob_tree": {
            const resolved = await resolvePobInput(String(args.code_or_xml ?? args.code_or_url ?? ""));
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(analyzePobTree(parsePobBuild(resolved)), patch),
            };
          }
          case "poe2_pob_spirit": {
            const rawPob =
              typeof args.code_or_xml === "string"
                ? args.code_or_xml
                : typeof args.code_or_url === "string"
                  ? args.code_or_url
                  : "";
            const build = rawPob.trim()
              ? parsePobBuild(await resolvePobInput(rawPob), { assumeQuestRewards: args.assume_quest_rewards !== false })
              : undefined;
            const archetype =
              args.archetype === "minion" ||
              args.archetype === "caster" ||
              args.archetype === "attack" ||
              args.archetype === "bleed" ||
              args.archetype === "es" ||
              args.archetype === "balanced"
                ? args.archetype
                : undefined;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                solveSpiritKnapsack({
                  build,
                  maxSpirit: typeof args.max_spirit === "number" ? args.max_spirit : undefined,
                  reservedSpirit: typeof args.reserved_spirit === "number" ? args.reserved_spirit : undefined,
                  archetype,
                  objective: args.objective === "dps" || args.objective === "ehp" ? args.objective : "balanced",
                }),
                patch,
              ),
            };
          }
          case "poe2_pob_fix_gaps":
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                solveResistAndAttrGaps({
                  fireRes: Number(args.fire_res ?? 75),
                  coldRes: Number(args.cold_res ?? 75),
                  lightningRes: Number(args.lightning_res ?? 75),
                  chaosRes: Number(args.chaos_res ?? 0),
                  strDeficit: typeof args.str_deficit === "number" ? args.str_deficit : undefined,
                  dexDeficit: typeof args.dex_deficit === "number" ? args.dex_deficit : undefined,
                  intDeficit: typeof args.int_deficit === "number" ? args.int_deficit : undefined,
                  availableSockets: typeof args.available_sockets === "number" ? args.available_sockets : 8,
                }),
                patch,
              ),
            };
          case "poe2_pob_supports": {
            const resolved = await resolvePobInput(String(args.code_or_xml ?? args.code_or_url ?? ""));
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                await rankSupportGemsWithEngine(resolved, {
                  skill_name: typeof args.skill_name === "string" ? args.skill_name : undefined,
                  top: typeof args.top === "number" ? args.top : undefined,
                }),
                patch,
              ),
            };
          }
          case "poe2_pob_tree_next": {
            const rawTreeInput = args.code_or_xml ?? args.code_or_url;
            const resolvedTree = rawTreeInput ? await resolvePobInput(String(rawTreeInput)) : undefined;
            const wsRaw = typeof args.weapon_set === "number" ? args.weapon_set : undefined;
            const treeNextResult = await rankNextTreeNodes({
              code_or_xml: resolvedTree,
              max_distance: typeof args.max_distance === "number" ? args.max_distance : undefined,
              focus: typeof args.focus === "string" ? (args.focus as "balanced" | "dps" | "ehp" | "jewel") : undefined,
              weapon_set: wsRaw === 0 || wsRaw === 1 || wsRaw === 2 ? wsRaw : undefined,
              limit: typeof args.limit === "number" ? args.limit : undefined,
              main_skill: typeof args.main_skill === "string" || typeof args.main_skill === "number" ? args.main_skill : undefined,
              config:
                args.config && typeof args.config === "object" && !Array.isArray(args.config)
                  ? (Object.fromEntries(
                      Object.entries(args.config as Record<string, unknown>).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)),
                    ) as Record<string, string | number | boolean>)
                  : undefined,
              dataPath: opts.dataPath,
            });
            const wantsSvg = args.render_svg === true || (typeof args.svg_out_path === "string" && args.svg_out_path.trim().length > 0);
            let svgFields: SvgOutputFields | undefined;
            if (wantsSvg) {
              const parsedBuild = resolvedTree ? parsePobBuild(resolvedTree) : null;
              const allocatedIds = parsedBuild
                ? Array.from(
                    new Set([
                      ...parsedBuild.passiveNodeIds,
                      ...(parsedBuild.weaponSet1NodeIds ?? []),
                      ...(parsedBuild.weaponSet2NodeIds ?? []),
                    ]),
                  )
                : [];
              const topCandidate = treeNextResult.candidates[0];
              const highlightPathIds = topCandidate?.path_node_ids ?? [];
              const buildLabel = treeNextResult.ascendancy || treeNextResult.class_name || "Build";
              const title = topCandidate
                ? `${buildLabel} - Next ${topCandidate.points_needed} pts`
                : `${buildLabel} Passive Tree`;
              const subtitleParts: string[] = [];
              if (topCandidate) {
                subtitleParts.push(`Path to ${topCandidate.name}`);
                if (topCandidate.estimated_dps_pct !== null) {
                  subtitleParts.push(`${topCandidate.estimated_dps_pct >= 0 ? "+" : ""}${topCandidate.estimated_dps_pct.toFixed(1)}% DPS`);
                }
                if (topCandidate.estimated_ehp_pct !== null) {
                  subtitleParts.push(`${topCandidate.estimated_ehp_pct >= 0 ? "+" : ""}${topCandidate.estimated_ehp_pct.toFixed(1)}% EHP`);
                }
              } else {
                subtitleParts.push(`${treeNextResult.allocated_count} allocated passives`);
              }
              const subtitle = subtitleParts.join(" · ");
              const svgRaw =
                args.svg_mode === "overview"
                  ? renderPassiveTreeOverviewSvg({
                      title,
                      subtitle,
                      className: treeNextResult.class_name || undefined,
                      ascendancy: treeNextResult.ascendancy || undefined,
                      allocatedIds,
                      highlightPathIds,
                      dataPath: opts.dataPath,
                    })
                  : renderPassiveTreeClusterSvg({
                      title,
                      subtitle,
                      allocatedIds,
                      highlightPathIds,
                      dataPath: opts.dataPath,
                    });
              svgFields = maybeWriteSvgFile(svgRaw, args.svg_out_path, allowLocalFiles);
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(svgFields ? { ...treeNextResult, ...svgFields } : treeNextResult, patch),
            };
          }
          case "poe2_anoint_plan": {
            const rawAnointInput = args.code_or_xml ?? args.code_or_url;
            const resolvedAnoint = rawAnointInput ? await resolvePobInput(String(rawAnointInput)) : undefined;
            const out = await planAmuletAnoint({
              ...(args as AnointPlanParams),
              code_or_xml: resolvedAnoint,
              league: typeof args.league === "string" ? args.league : defaultLeague,
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_rune_compare": {
            const rawRuneInput = args.code_or_xml ?? args.code_or_url;
            const resolvedRune = rawRuneInput ? await resolvePobInput(String(rawRuneInput)) : undefined;
            const out = await compareRunes({
              ...(args as CompareRunesParams),
              code_or_xml: resolvedRune,
              league: typeof args.league === "string" ? args.league : defaultLeague,
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_upgrade_efficiency": {
            const rawSimInput = String(args.code_or_xml ?? args.code_or_url ?? "");
            const resolvedSim = await resolvePobInput(rawSimInput);
            const goalRaw = typeof args.goal === "string" ? args.goal : undefined;
            const goal: UpgradeGoalPreset | undefined =
              goalRaw === "balanced" || goalRaw === "bossing" || goalRaw === "mapping" || goalRaw === "mf_rarity"
                ? goalRaw
                : undefined;
            const objectiveWeights =
              args.objective_weights && typeof args.objective_weights === "object" && !Array.isArray(args.objective_weights)
                ? (args.objective_weights as UpgradeObjectiveWeights)
                : undefined;
            const includeCraftComparison =
              typeof args.include_craft_comparison === "boolean" ? args.include_craft_comparison : undefined;
            const out = await simulateUpgradeEfficiency(
              {
                ...(args as unknown as UpgradeEfficiencyParams),
                code_or_xml: resolvedSim,
                league: typeof args.league === "string" ? args.league : defaultLeague,
                dataPath: opts.dataPath,
                ...(goal !== undefined ? { goal } : {}),
                ...(objectiveWeights !== undefined ? { objective_weights: objectiveWeights } : {}),
                ...(includeCraftComparison !== undefined ? { include_craft_comparison: includeCraftComparison } : {}),
              },
              {
                defaultLeague,
                userAgent: EXILE_MCP_USER_AGENT,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_pob_weights": {
            const rawPob =
              typeof args.code_or_xml === "string" && args.code_or_xml.trim()
                ? args.code_or_xml
                : typeof args.pob_code === "string" && args.pob_code.trim()
                  ? args.pob_code
                  : typeof args.build_file === "string" && args.build_file.trim()
                    ? args.build_file
                    : typeof args.code_or_url === "string" && args.code_or_url.trim()
                      ? args.code_or_url
                      : "";
            if (!rawPob) {
              throw new Error("poe2_pob_weights requires code_or_xml (or code_or_url, pob_code, or build_file).");
            }
            const resolved = await resolvePobInput(rawPob);
            const out = await computePobStatWeights(resolved, { dataPath: opts.dataPath });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_pob_compare": {
            const [resolvedA, resolvedB] = await Promise.all([
              resolvePobInput(String(args.code_a ?? "")),
              resolvePobInput(String(args.code_b ?? "")),
            ]);
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(comparePobBuilds(parsePobBuild(resolvedA), parsePobBuild(resolvedB)), patch),
            };
          }
          case "poe2_boss_ev":
            return { jsonrpc: "2.0", id, result: textResult(computeBossEv(), patch, { toolName: name }) };
          case "poe2_boss_readiness": {
            const rawBossPob =
              typeof args.code_or_xml === "string" && args.code_or_xml.trim()
                ? args.code_or_xml
                : typeof args.pob_code === "string" && args.pob_code.trim()
                  ? args.pob_code
                  : typeof args.build_file === "string" && args.build_file.trim()
                    ? args.build_file
                    : typeof args.code_or_url === "string" && args.code_or_url.trim()
                      ? args.code_or_url
                      : undefined;
            const resolvedBossPob = rawBossPob ? await resolvePobInput(rawBossPob) : undefined;
            const baseCharacter = (args.character ?? {}) as BossCharacter;
            const assumeQuestRewards = args.assume_quest_rewards !== false;
            const bossInput: BossReadinessInput = {
              boss: String(args.boss ?? ""),
              character: baseCharacter,
              record_outcome: args.record_outcome as BossReadinessInput["record_outcome"],
            };

            const buildFallbackCharFromPob = (xml: string): BossCharacter => {
              const parsed = parsePobBuild(xml, { assumeQuestRewards });
              return {
                level: parsed.level,
                sheet_dps: Math.round(extractBuildDps(parsed.stats).primary_dps),
                life: Math.round(pickPositiveStat(parsed.stats, "Life")) || undefined,
                energy_shield: Math.round(pickPositiveStat(parsed.stats, "EnergyShield", "Spec:EnergyShield")) || undefined,
                ehp: Math.round(pickPositiveStat(parsed.stats, "TotalEHP", "EHP")) || undefined,
                ...baseCharacter,
                resists: {
                  fire: Math.round(pickStat(parsed.stats, "FireResist")),
                  cold: Math.round(pickStat(parsed.stats, "ColdResist")),
                  lightning: Math.round(pickStat(parsed.stats, "LightningResist")),
                  chaos: Math.round(pickStat(parsed.stats, "ChaosResist")),
                  ...baseCharacter.resists,
                },
                max_hit: {
                  physical: Math.round(pickPositiveStat(parsed.stats, "PhysicalMaximumHitTaken")) || undefined,
                  fire: Math.round(pickPositiveStat(parsed.stats, "FireMaximumHitTaken")) || undefined,
                  cold: Math.round(pickPositiveStat(parsed.stats, "ColdMaximumHitTaken")) || undefined,
                  lightning: Math.round(pickPositiveStat(parsed.stats, "LightningMaximumHitTaken")) || undefined,
                  chaos: Math.round(pickPositiveStat(parsed.stats, "ChaosMaximumHitTaken")) || undefined,
                  ...baseCharacter.max_hit,
                },
              };
            };

            const engineMode = resolveEngine().mode;
            let readinessResult: Record<string, unknown>;
            if (resolvedBossPob && engineMode !== "none") {
              readinessResult = await assessBossReadinessWithPob({
                ...bossInput,
                code_or_xml: resolvedBossPob,
                assumeQuestRewards,
              });
              if (
                readinessResult.dps_estimation_method !== "pob_engine" &&
                !(baseCharacter.sheet_dps && baseCharacter.sheet_dps > 0)
              ) {
                const alreadyRecorded = readinessResult.recorded;
                const fallbackResult = assessBossReadiness({
                  ...bossInput,
                  record_outcome: alreadyRecorded ? undefined : bossInput.record_outcome,
                  character: buildFallbackCharFromPob(resolvedBossPob),
                });
                readinessResult = alreadyRecorded ? { ...fallbackResult, recorded: alreadyRecorded } : fallbackResult;
              }
            } else if (resolvedBossPob && !(baseCharacter.sheet_dps && baseCharacter.sheet_dps > 0)) {
              readinessResult = assessBossReadiness({
                ...bossInput,
                character: buildFallbackCharFromPob(resolvedBossPob),
              });
            } else {
              readinessResult = assessBossReadiness(bossInput);
            }

            return {
              jsonrpc: "2.0",
              id,
              result: textResult(readinessResult, patch),
            };
          }
          case "poe2_farming_strategy": {
            const ranked = rankFarmingStrategies({
              stage: typeof args.stage === "string" ? args.stage : undefined,
              budget: typeof args.budget === "string" ? args.budget : undefined,
            });
            const hasLiveRequest =
              args.build_profile !== undefined ||
              args.live_rates !== undefined ||
              args.budget_div !== undefined ||
              args.maps_per_hour !== undefined;
            if (!hasLiveRequest) {
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(ranked, patch, { toolName: name }),
              };
            }
            const rawProfile =
              args.build_profile && typeof args.build_profile === "object" && !Array.isArray(args.build_profile)
                ? (args.build_profile as Record<string, unknown>)
                : undefined;
            const clearSpeedRaw = rawProfile ? rawProfile.clearSpeed ?? rawProfile.clear_speed : undefined;
            const singleTargetRaw = rawProfile
              ? rawProfile.singleTargetTier ?? rawProfile.single_target_tier
              : undefined;
            const maxPhysHitRaw = rawProfile ? rawProfile.maxPhysHit ?? rawProfile.max_phys_hit : undefined;
            const leechRaw = rawProfile ? rawProfile.leechDependent ?? rawProfile.leech_dependent : undefined;
            const regenRaw = rawProfile ? rawProfile.regenDependent ?? rawProfile.regen_dependent : undefined;
            const brickModsRaw = rawProfile ? rawProfile.brickMods ?? rawProfile.brick_mods : undefined;
            const buildProfile: FarmingBuildProfile | undefined = rawProfile
              ? {
                  ...(typeof rawProfile.ehp === "number" && Number.isFinite(rawProfile.ehp) ? { ehp: rawProfile.ehp } : {}),
                  ...(typeof maxPhysHitRaw === "number" && Number.isFinite(maxPhysHitRaw) ? { maxPhysHit: maxPhysHitRaw } : {}),
                  ...(typeof rawProfile.ci === "boolean" ? { ci: rawProfile.ci } : {}),
                  ...(typeof leechRaw === "boolean" ? { leechDependent: leechRaw } : {}),
                  ...(typeof regenRaw === "boolean" ? { regenDependent: regenRaw } : {}),
                  ...(clearSpeedRaw === "slow" || clearSpeedRaw === "medium" || clearSpeedRaw === "fast"
                    ? { clearSpeed: clearSpeedRaw }
                    : {}),
                  ...(singleTargetRaw === "low" || singleTargetRaw === "medium" || singleTargetRaw === "high"
                    ? { singleTargetTier: singleTargetRaw }
                    : {}),
                  ...(Array.isArray(brickModsRaw) ? { brickMods: brickModsRaw.map(String) } : {}),
                }
              : undefined;
            const liveRates =
              args.live_rates && typeof args.live_rates === "object" && !Array.isArray(args.live_rates)
                ? Object.fromEntries(
                    Object.entries(args.live_rates as Record<string, unknown>).filter(
                      (entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]),
                    ),
                  )
                : undefined;
            const budgetDiv =
              typeof args.budget_div === "number" && Number.isFinite(args.budget_div)
                ? args.budget_div
                : undefined;
            const mapsPerHourOverride =
              typeof args.maps_per_hour === "number" && Number.isFinite(args.maps_per_hour) && args.maps_per_hour > 0
                ? args.maps_per_hour
                : undefined;
            let livePlan = computeLiveFarmingPlan({
              ...(buildProfile ? { buildProfile } : {}),
              ...(liveRates ? { liveRates } : {}),
              ...(budgetDiv !== undefined ? { budgetDiv } : {}),
            });
            if (mapsPerHourOverride !== undefined) {
              const fitOrder: Record<string, number> = { ideal: 0, good: 1, risky: 2, incompatible: 3 };
              const effectiveMapsPerHour = Math.round(mapsPerHourOverride * 10) / 10;
              const overridden = livePlan.strategies.map((s) => ({
                ...s,
                effectiveMapsPerHour,
                netDivPerHour: Math.round(s.netDivPerMap * effectiveMapsPerHour * 100) / 100,
              }));
              overridden.sort((a, b) => {
                const fitDiff = (fitOrder[a.fit] ?? 9) - (fitOrder[b.fit] ?? 9);
                if (fitDiff !== 0) return fitDiff;
                const hourlyDiff = b.netDivPerHour - a.netDivPerHour;
                if (Math.abs(hourlyDiff) > 1e-6) return hourlyDiff;
                return b.roiPct - a.roiPct;
              });
              livePlan = {
                ...livePlan,
                strategies: overridden,
                recommended: overridden.filter((s) => s.fit === "ideal" || s.fit === "good"),
                demoted: overridden.filter((s) => s.fit === "risky" || s.fit === "incompatible"),
              };
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                { ...ranked, live_farming_plan: livePlan },
                patch,
                { toolName: name },
              ),
            };
          }
          case "poe2_farming_kit": {
            const out = generateFarmingKit({
              strategy: String(args.strategy ?? ""),
              league: typeof args.league === "string" ? args.league : defaultLeague,
              avoid_hazards: Array.isArray(args.avoid_hazards) ? args.avoid_hazards.map(String) : undefined,
              min_waystone_tier: typeof args.min_waystone_tier === "number" ? args.min_waystone_tier : undefined,
              min_monster_rarity: typeof args.min_monster_rarity === "number" ? args.min_monster_rarity : undefined,
              min_modifiers: typeof args.min_modifiers === "number" ? args.min_modifiers : undefined,
              corrupted_waystones: typeof args.corrupted_waystones === "boolean" ? args.corrupted_waystones : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_trade_url":
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                buildTrade2SearchUrl(mergeTradeMapFiltersArg(args), resolveEffectiveDefaultLeague(args.league)),
                patch,
              ),
            };
          case "poe2_trade_search": {
            const searchArgs = mergeTradeMapFiltersArg(args) as Trade2LiveSearchParams;
            const out = await searchTrade2(
              // Zero-result recovery ladder is on by default for this tool; callers opt out with false.
              { ...searchArgs, zero_result_recovery: searchArgs.zero_result_recovery !== false },
              {
                defaultLeague: resolveEffectiveDefaultLeague(searchArgs.league),
                dataPath: opts.dataPath,
                userAgent: EXILE_MCP_USER_AGENT,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_bases": {
            const out = await findCraftingBases(
              { ...(args as FindCraftingBasesParams), dataPath: opts.dataPath },
              {
                defaultLeague,
                userAgent: EXILE_MCP_USER_AGENT,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_craft_snipe": {
            const out = await findCraftSnipes(
              { ...(args as FindCraftSnipesParams), dataPath: opts.dataPath },
              {
                defaultLeague,
                userAgent: EXILE_MCP_USER_AGENT,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_craft_fix_snipe": {
            const out = await findCraftFixSnipes(
              { ...(args as FindCraftFixSnipesParams), dataPath: opts.dataPath },
              {
                defaultLeague,
                userAgent: EXILE_MCP_USER_AGENT,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_bulk_craft": {
            const out = await planBulkCraft(
              {
                ...(args as unknown as BulkCraftParams),
                league: typeof args.league === "string" ? args.league : defaultLeague,
                dataPath: opts.dataPath,
              },
              {
                defaultLeague,
                userAgent: EXILE_MCP_USER_AGENT,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_profit_craft": {
            const out = await scanProfitCrafts(
              {
                ...(args as ScanProfitCraftsParams),
                league: typeof args.league === "string" ? args.league : defaultLeague,
                dataPath: opts.dataPath,
              },
              {
                fetchImpl: opts.tradeFetchImpl,
                userAgent: EXILE_MCP_USER_AGENT,
                trade: {
                  defaultLeague,
                  fetchImpl: opts.tradeFetchImpl,
                  userAgent: EXILE_MCP_USER_AGENT,
                },
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_upgrade_search": {
            const {
              strict_constraints: topStrictConstraints,
              dual_pass: topDualPass,
              max_req_level: topMaxReqLevel,
              exclude_bases: topExcludeBases,
              exclude_mods: topExcludeMods,
              zero_dead_mods: topZeroDeadMods,
              swappable_rune_sockets: topSwappableRuneSockets,
              resist_overcap: topResistOvercap,
              ...restArgs
            } = args as Record<string, unknown>;
            const rawParams = restArgs as unknown as UpgradeSearchParams;
            const hasTopOvercap =
              topResistOvercap &&
              typeof topResistOvercap === "object" &&
              !Array.isArray(topResistOvercap);
            const hasTopSockets =
              typeof topSwappableRuneSockets === "number" && Number.isFinite(topSwappableRuneSockets);
            const mergedCharacter =
              rawParams.character || hasTopSockets || hasTopOvercap
                ? {
                    ...(rawParams.character ?? {}),
                    ...(hasTopSockets ? { swappable_rune_sockets: topSwappableRuneSockets } : {}),
                    ...(hasTopOvercap
                      ? {
                          resist_overcap: {
                            ...(rawParams.character?.resist_overcap ?? {}),
                            ...(topResistOvercap as { fire?: number; cold?: number; lightning?: number; chaos?: number }),
                          },
                        }
                      : {}),
                  }
                : undefined;
            const topPrefOverrides: NonNullable<UpgradeSearchParams["preferences"]> = {
              ...(typeof topStrictConstraints === "boolean"
                ? { strict_constraints: topStrictConstraints }
                : {}),
              ...(typeof topDualPass === "boolean" ? { dual_pass: topDualPass } : {}),
              ...(typeof topMaxReqLevel === "number" && Number.isFinite(topMaxReqLevel)
                ? { max_req_level: topMaxReqLevel }
                : {}),
              ...(Array.isArray(topExcludeBases)
                ? { exclude_bases: topExcludeBases.map(String) }
                : {}),
              ...(Array.isArray(topExcludeMods)
                ? { exclude_mods: topExcludeMods.map(String) }
                : {}),
              ...(typeof topZeroDeadMods === "boolean" ? { zero_dead_mods: topZeroDeadMods } : {}),
            };
            const hasTopPrefOverrides = Object.keys(topPrefOverrides).length > 0;
            const mergedPreferences =
              rawParams.preferences || hasTopPrefOverrides
                ? {
                    ...(rawParams.preferences ?? {}),
                    ...topPrefOverrides,
                  }
                : undefined;
            const upgradeParams: UpgradeSearchParams = {
              ...rawParams,
              ...(mergedCharacter ? { character: mergedCharacter } : {}),
              ...(mergedPreferences ? { preferences: mergedPreferences } : {}),
            };
            const out = await searchUpgrades(upgradeParams, {
              defaultLeague,
              userAgent: EXILE_MCP_USER_AGENT,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_meta_snapshot": {
            const rawCode = typeof args.code_or_xml === "string" && args.code_or_xml.trim().length > 0
              ? await resolvePobInput(args.code_or_xml)
              : undefined;
            const out = await metaSnapshotAsync({
              ...(args as unknown as MetaSnapshotParams),
              ...(rawCode ? { code_or_xml: rawCode } : {}),
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_jewel_recommend": {
            const rawInput = typeof args.code_or_xml === "string" && args.code_or_xml.trim().length > 0
              ? await resolvePobInput(args.code_or_xml)
              : undefined;
            const out = await recommendJewels({
              ...(args as unknown as JewelRecommendParams),
              code_or_xml: rawInput,
              league: typeof args.league === "string" ? args.league : defaultLeague,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_upgrade": {
            const rawInput = String(args.code_or_xml ?? args.code_or_url ?? args.pob_code ?? args.pob_file ?? "");
            const resolved = await resolvePobInput(rawInput);
            const out = await findPobUpgrades(
              {
                code_or_xml: resolved,
                slot: String(args.slot ?? ""),
                budget_div: typeof args.budget_div === "number" ? args.budget_div : undefined,
                max_price: typeof args.max_price === "string" ? args.max_price : undefined,
                preset: typeof args.preset === "string" ? args.preset : undefined,
                league: typeof args.league === "string" ? args.league : undefined,
                include_resists: typeof args.include_resists === "boolean" ? args.include_resists : undefined,
                include_attributes: typeof args.include_attributes === "boolean" ? args.include_attributes : undefined,
                preserve_baseline: typeof args.preserve_baseline === "boolean" ? args.preserve_baseline : undefined,
                status: typeof args.status === "string" ? (args.status as never) : undefined,
                rarity: typeof args.rarity === "string" ? (args.rarity as never) : undefined,
                sort: typeof args.sort === "string" ? args.sort : undefined,
                limit: typeof args.limit === "number" ? args.limit : undefined,
                execute: typeof args.execute === "boolean" ? args.execute : undefined,
                live: typeof args.live === "boolean" ? args.live : undefined,
                defence_profile: typeof args.defence_profile === "string" ? (args.defence_profile as never) : undefined,
              },
              {
                defaultLeague,
                userAgent: EXILE_MCP_USER_AGENT,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_exchange": {
            const want = Array.isArray(args.want) ? args.want.map(String) : [];
            const have = Array.isArray(args.have) ? args.have.map(String) : [];
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                buildTrade2ExchangeUrl(
                  {
                    league: typeof args.league === "string" ? args.league : undefined,
                    want,
                    have,
                    min_stock: typeof args.min_stock === "number" ? args.min_stock : undefined,
                  },
                  defaultLeague,
                ),
                patch,
              ),
            };
          }
          case "poe2_econ_arbitrage": {
            const quotes = Array.isArray(args.quotes) ? (args.quotes as CurrencyPairQuote[]) : [];
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                scanCurrencyArbitrage(quotes, {
                  minSpreadPct: typeof args.min_spread_pct === "number" ? args.min_spread_pct : undefined,
                  defaultGoldFee: typeof args.default_gold_fee === "number" ? args.default_gold_fee : undefined,
                  limit: typeof args.limit === "number" ? args.limit : undefined,
                }),
                patch,
              ),
            };
          }
          case "poe2_pob_roadmap": {
            const eleCap = typeof args.ele_cap === "number" ? args.ele_cap : undefined;
            const ehpWeight = typeof args.ehp_weight === "number" ? args.ehp_weight : undefined;
            const beamWidth = typeof args.beam_width === "number" ? args.beam_width : undefined;
            const budgetDiv = typeof args.budget_div === "number" ? args.budget_div : undefined;
            const explicitCandidates = Array.isArray(args.candidates) ? (args.candidates as never) : undefined;
            const goalRaw = typeof args.goal === "string" ? args.goal : undefined;
            const goal: UpgradeGoalPreset | undefined =
              goalRaw === "balanced" || goalRaw === "bossing" || goalRaw === "mapping" || goalRaw === "mf_rarity"
                ? goalRaw
                : undefined;
            const objectiveWeights =
              args.objective_weights && typeof args.objective_weights === "object" && !Array.isArray(args.objective_weights)
                ? (args.objective_weights as UpgradeObjectiveWeights)
                : undefined;

            const hasExplicitBaseline = Boolean(args.baseline && typeof args.baseline === "object" && !Array.isArray(args.baseline));
            const rawPobInput =
              typeof args.code_or_xml === "string" && args.code_or_xml.trim()
                ? args.code_or_xml.trim()
                : typeof args.code_or_url === "string" && args.code_or_url.trim()
                  ? args.code_or_url.trim()
                  : "";
            if (!hasExplicitBaseline && !rawPobInput) {
              throw new Error(
                "poe2_pob_roadmap requires either `code_or_xml` (a PoB2 export code, XML, pobb.in/pob.codes URL, or local file path) or an explicit `baseline` object ({ fireRes, coldRes, lightningRes, chaosRes, dps, ehp }). Refusing to invent synthetic character stats.",
              );
            }
            if (!hasExplicitBaseline && rawPobInput) {
              const resolved = await resolvePobInput(rawPobInput);
              const parsed = parsePobBuild(resolved);
              const roadmap = planBuildRoadmap(parsed, {
                candidates: explicitCandidates,
                eleCap,
                ehpWeight,
                beamWidth,
                budgetDiv,
                goal,
                objectiveWeights,
              });
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(roadmap, patch, {
                  toolName: name,
                  args,
                  elicitationCaps: clientElicitationCaps,
                }),
              };
            }

            const baseline = args.baseline as {
              fireRes: number;
              coldRes: number;
              lightningRes: number;
              chaosRes: number;
              dps: number;
              ehp: number;
              spirit?: number;
            };
            const tiers = planBudgetTiers(baseline, explicitCandidates ?? [], {
              eleCap,
              ehpWeight,
              beamWidth,
              budgetDiv,
              goal,
              objectiveWeights,
            });
            return {
              jsonrpc: "2.0",
              id,
              result: textResult({ baseline, tiers }, patch, {
                toolName: name,
                args,
                elicitationCaps: clientElicitationCaps,
              }),
            };
          }
          case "poe2_price_item": {
            const stageRaw = typeof args.league_stage === "string" ? args.league_stage : undefined;
            const league_stage: LeaguePricingStage | undefined =
              stageRaw === "day1_3" || stageRaw === "week1_2" || stageRaw === "mid_late" ? stageRaw : undefined;
            const priceInput: Parameters<typeof priceItemWithComps>[0] & { allowHeuristicGuess?: boolean } = {
              item_text: resolveLocalText(String(args.item_text ?? "")),
              league:
                (typeof args.league === "string" && args.league.trim() ? args.league : undefined) ??
                defaultLeague ??
                getAutoHydratedProfile()?.league,
              league_stage,
              divine_in_exalted: typeof args.divine_in_exalted === "number" ? args.divine_in_exalted : undefined,
              chaos_per_divine: typeof args.chaos_per_divine === "number" ? args.chaos_per_divine : undefined,
              liveComps: typeof args.live_comps === "boolean" ? args.live_comps : opts.liveComps,
              allowHeuristicGuess: Boolean(args.allow_heuristic_guess),
              trade: {
                fetchImpl: opts.tradeFetchImpl,
                userAgent: EXILE_MCP_USER_AGENT,
              },
              meta_context:
                args.meta_context && typeof args.meta_context === "object"
                  ? (args.meta_context as never)
                  : undefined,
              dataPath: opts.dataPath,
            };
            const out = await priceItemWithComps(priceInput);
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(out, patch, {
                toolName: name,
                args,
                elicitationCaps: clientElicitationCaps,
              }),
            };
          }
          case "poe2_commander_plan": {
            const stageRaw = typeof args.stage === "string" ? args.stage : undefined;
            const stage =
              stageRaw === "day1_3" || stageRaw === "week1_2" || stageRaw === "mid_late" ? stageRaw : undefined;
            const troopRaw = typeof args.troop_tier === "string" ? args.troop_tier : undefined;
            const troopTier =
              troopRaw === "standard" || troopRaw === "veteran" || troopRaw === "elite" ? troopRaw : undefined;
            const out = planCommanderDispatch({
              waystoneTier: Number(args.waystone_tier ?? 11),
              waystoneMods: typeof args.waystone_mods === "number" ? args.waystone_mods : undefined,
              hasLethalHazards: Boolean(args.has_lethal_hazards),
              tabletCount: typeof args.tablet_count === "number" ? args.tablet_count : undefined,
              inputCostEx: Number(args.input_cost_ex ?? 8),
              commanderPower: typeof args.commander_power === "number" ? args.commander_power : undefined,
              troopTier,
              offlineHours: typeof args.offline_hours === "number" ? args.offline_hours : undefined,
              commanders: typeof args.commanders === "number" ? args.commanders : undefined,
              stage,
            });
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(out, patch, {
                toolName: name,
                args,
                elicitationCaps: clientElicitationCaps,
              }),
            };
          }
          case "poe2_meta_live": {
            const data = await fetchPoeNinjaMeta({
              league: typeof args.league === "string" ? args.league : defaultLeague,
              mode: parseLeagueMode(args.mode),
              ascendancy: typeof args.ascendancy === "string" ? args.ascendancy : undefined,
              skill: typeof args.skill === "string" ? args.skill : undefined,
              min_level: typeof args.min_level === "number" ? args.min_level : undefined,
              max_level: typeof args.max_level === "number" ? args.max_level : undefined,
              include_top_builds: typeof args.include_top_builds === "boolean" ? args.include_top_builds : undefined,
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(data, patch) };
          }
          case "poe2_prices_live": {
            const priceQuery = typeof args.query === "string" ? args.query : undefined;
            const priceLimit = typeof args.limit === "number" ? args.limit : undefined;
            const multiCats: string[] = Array.isArray(args.categories)
              ? args.categories.filter((c): c is string => typeof c === "string" && c.trim().length > 0).map((c) => c.trim())
              : typeof args.category === "string" && args.category.includes(",")
                ? args.category.split(",").map((c) => c.trim()).filter(Boolean)
                : [];
            if (multiCats.length > 1) {
              const cats = [...new Set(multiCats)].slice(0, 6);
              const leagueArg = typeof args.league === "string" ? args.league : defaultLeague;
              const results = await Promise.all(
                cats.map((c) =>
                  fetchPoe2ScoutPrices({
                    league: leagueArg,
                    category: c,
                    kind: typeof args.kind === "string" ? args.kind : undefined,
                  }),
                ),
              );
              const by_category: Record<string, unknown> = {};
              cats.forEach((c, i) => {
                if (c.toLowerCase() === "currency" || c.toLowerCase() === "ritual") {
                  recordCachedScoutItems(leagueArg, results[i]!.items);
                }
                by_category[c] = filterPriceItems(
                  results[i]!.items as unknown as Record<string, unknown>[],
                  priceQuery,
                  priceLimit,
                );
              });
              const divItem = results
                .flatMap((r) => r.items)
                .find((it) => /^divine orb$/i.test(it.name) && typeof it.priceEx === "number");
              const degraded = results.some((r) => r.degraded);
              const stale = results.some((r) => r.stale);
              const anyLastGood = results.some((r) => r.source === "poe2scout_last_good_cache");
              const maxAgeSeconds = Math.max(0, ...results.map((r) => r.age_seconds ?? 0));
              const notes = [...new Set(results.map((r) => r.degraded_note).filter((n): n is string => Boolean(n)))];
              const warnings = [...new Set(results.map((r) => r.warning).filter((n): n is string => Boolean(n)))];
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    source: anyLastGood ? "poe2scout_last_good_cache" : "poe2scout",
                    league: results[0]!.league,
                    categories: cats,
                    by_category,
                    exPerDiv: divItem?.priceEx ?? null,
                    fetchedAt: new Date().toISOString(),
                    age: maxAgeSeconds > 0 ? formatDataAge(maxAgeSeconds * 1000) : "just now",
                    age_seconds: maxAgeSeconds,
                    stale,
                    degraded,
                    ...(notes.length ? { degraded_note: notes.join(" ") } : {}),
                    ...(warnings.length ? { warning: warnings.join(" ") } : {}),
                  },
                  patch,
                ),
              };
            }
            const priceLeagueArg = typeof args.league === "string" ? args.league : defaultLeague;
            const priceCatArg = typeof args.category === "string" ? args.category : undefined;
            const data = await fetchPoe2ScoutPrices({
              league: priceLeagueArg,
              category: priceCatArg,
              kind: typeof args.kind === "string" ? args.kind : undefined,
            });
            const resolvedCat = (priceCatArg ?? "currency").toLowerCase();
            if (resolvedCat === "currency" || resolvedCat === "ritual") {
              recordCachedScoutItems(priceLeagueArg, data.items);
            }
            const filteredItems =
              priceQuery || priceLimit !== undefined
                ? filterPriceItems(
                    data.items as unknown as Record<string, unknown>[],
                    priceQuery,
                    priceLimit,
                  )
                : data.items;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                priceQuery || priceLimit !== undefined
                  ? { ...data, items: filteredItems, total_items: data.items.length }
                  : data,
                patch,
              ),
            };
          }
          case "poe2_hype_scan": {
            const query = typeof args.query === "string" ? args.query.trim() : undefined;
            const limit = typeof args.limit === "number" ? args.limit : undefined;
            const days = typeof args.days === "number" ? args.days : undefined;
            const transcriptDir = typeof args.transcript_dir === "string" ? args.transcript_dir : undefined;
            if (transcriptDir && !allowLocalFiles) {
              throw new Error(
                "Local directory access (`transcript_dir`) is disabled in HTTP mode. Omit `transcript_dir` or start the server with --allow-local-files.",
              );
            }
            const warnings: string[] = [];
            const [reddit, creatorPulse] = await Promise.all([
              transcriptDir && args.include_reddit === false
                ? Promise.resolve(null)
                : fetchRedditPoe2Signals({
                    query,
                    subreddit: typeof args.subreddit === "string" ? args.subreddit : undefined,
                    limit,
                    days,
                  }).catch((err) => {
                    warnings.push(`Reddit signal fetch degraded (${err instanceof Error ? err.message : String(err)}); returning remaining live sources.`);
                    return null;
                  }),
              args.include_creators === false
                ? Promise.resolve(null)
                : fetchCreatorPulse({
                    query,
                    days,
                    limit: limit ?? 12,
                    maxCreators: 12,
                    dataPath: opts.dataPath,
                  }).catch((err) => {
                    warnings.push(`Creator pulse fetch degraded (${err instanceof Error ? err.message : String(err)}); returning remaining live sources.`);
                    return null;
                  }),
            ]);
            let transcripts = transcriptDir ? scanTranscriptDir(transcriptDir, { days }) : null;
            if (transcripts && query) {
              const q = query.toLowerCase();
              const filteredTx = transcripts.recentTranscripts.filter((t) =>
                [t.title, t.channel, ...t.ascendancies, ...t.skills, ...t.bases, ...t.uniques]
                  .join(" ")
                  .toLowerCase()
                  .includes(q),
              );
              const filteredCo = transcripts.cooccurrences.filter((c) =>
                [c.ascendancy, c.skill, ...c.creators, ...c.bases, ...c.uniques].join(" ").toLowerCase().includes(q),
              );
              transcripts = {
                transcriptCount: filteredTx.length,
                recentTranscripts: filteredTx,
                cooccurrences: filteredCo,
              };
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  query: query ?? null,
                  reddit,
                  creatorPulse,
                  transcripts,
                  ...(warnings.length > 0 ? { warnings } : {}),
                },
                patch,
                { toolName: name },
              ),
            };
          }
          case "poe2_creator_pulse": {
            const out = await fetchCreatorPulse({
              query: typeof args.query === "string" ? args.query : undefined,
              creators: Array.isArray(args.creators) ? args.creators.map(String) : undefined,
              days: typeof args.days === "number" ? args.days : undefined,
              maxCreators: typeof args.max_creators === "number" ? args.max_creators : undefined,
              limit: typeof args.limit === "number" ? args.limit : undefined,
              includeAllPatches: Boolean(args.include_all_patches),
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_build_guides": {
            const out = await fetchBuildGuides({
              query: typeof args.query === "string" ? args.query : undefined,
              ascendancy: typeof args.ascendancy === "string" ? args.ascendancy : undefined,
              creators: Array.isArray(args.creators) ? args.creators.map(String) : undefined,
              days: typeof args.days === "number" ? args.days : undefined,
              requirePob: Boolean(args.require_pob),
              offline: Boolean(args.offline),
              limit: typeof args.limit === "number" ? args.limit : undefined,
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_creators_manage": {
            const action = String(args.action ?? "list").trim().toLowerCase();
            if (action === "list") {
              return { jsonrpc: "2.0", id, result: textResult(loadCreatorsRegistry({ dataPath: opts.dataPath }), patch) };
            }
            if (action === "add") {
              const out = await addCustomCreator(
                {
                  name: typeof args.name === "string" ? args.name : undefined,
                  youtube: typeof args.youtube === "string" ? args.youtube : undefined,
                  channel_id: typeof args.channel_id === "string" ? args.channel_id : undefined,
                  feed_url: typeof args.feed_url === "string" ? args.feed_url : undefined,
                  focus: typeof args.focus === "string" ? args.focus : undefined,
                  guide_sites: Array.isArray(args.guide_sites) ? args.guide_sites.map(String) : undefined,
                },
                { dataPath: opts.dataPath },
              );
              return { jsonrpc: "2.0", id, result: textResult(out, patch) };
            }
            if (action === "remove") {
              const target = String(args.name ?? args.channel_id ?? args.youtube ?? args.feed_url ?? "").trim();
              if (!target) throw new Error("Provide `name`, `youtube`, `channel_id`, or `feed_url` to remove.");
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(removeCustomCreator(target, { dataPath: opts.dataPath }), patch),
              };
            }
            if (action === "discover") {
              const out = await discoverNewCreators({
                query: typeof args.query === "string" ? args.query : undefined,
                subreddit: typeof args.subreddit === "string" ? args.subreddit : undefined,
                limit: typeof args.limit === "number" ? args.limit : undefined,
                dataPath: opts.dataPath,
              });
              return { jsonrpc: "2.0", id, result: textResult(out, patch) };
            }
            throw new Error(`Unknown action "${action}". Use "list", "add", "remove", or "discover".`);
          }
          case "poe2_check_copy":
            return { jsonrpc: "2.0", id, result: textResult(checkPoe2Copy(String(args.text ?? "")), patch) };
          case "poe2_report_outcome": {
            const validStages = new Set<LeaguePricingStage>(["day1_3", "week1_2", "mid_late"]);
            const stageRaw = typeof args.league_stage === "string" ? (args.league_stage as LeaguePricingStage) : undefined;
            const out = await submitSaleReport({
              itemText: String(args.item_text ?? ""),
              soldPrice: String(args.sold_price ?? ""),
              league: typeof args.league === "string" ? args.league : defaultLeague,
              leagueStage: stageRaw && validStages.has(stageRaw) ? stageRaw : undefined,
              divineInExalted: typeof args.divine_in_exalted === "number" ? args.divine_in_exalted : undefined,
              notes: typeof args.notes === "string" ? args.notes : undefined,
              dryRun: Boolean(args.dry_run),
              version: EXILE_MCP_VERSION,
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_import_build_file": {
            const bundleName = typeof args.bundle_name === "string" ? args.bundle_name : undefined;
            let bundle;
            if (typeof args.path === "string" && args.path.trim()) {
              if (!allowLocalFiles) {
                throw new Error(
                  "Local file access (`path`) is disabled in HTTP mode. Pass `zip_base64` or `build_json` instead, or start the server with --allow-local-files.",
                );
              }
              bundle = importPoe2BuildFromPath(args.path.trim());
              if (bundleName?.trim()) {
                bundle = { ...bundle, title: bundleName.trim() };
              }
            } else if (typeof args.zip_base64 === "string" && args.zip_base64.trim()) {
              bundle = parsePoe2BuildZipBuffer(Buffer.from(args.zip_base64.trim(), "base64"), bundleName);
            } else if (typeof args.build_json === "string" && args.build_json.trim()) {
              bundle = parsePoe2BuildBundle([{ filename: `${bundleName ?? "imported"}.build`, content: args.build_json.trim() }], bundleName);
            } else {
              throw new Error("Provide `path`, `zip_base64`, or `build_json` to import a PoE2 .build file.");
            }
            const indexed = buildBundleToIndexedBuild(bundle);
            const saved = args.save ? saveCustomIndexedBuild(indexed) : null;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult({ bundle, indexed, ...(saved ? { saved } : {}) }, patch),
            };
          }
          case "poe2_filter_audit": {
            const explicitFilter =
              (typeof args.filter_text === "string" && args.filter_text.trim()) ||
              (typeof args.filter_path === "string" && args.filter_path.trim()) ||
              "";
            const rawFilter = explicitFilter || (allowLocalFiles ? (getAutoHydratedProfile()?.filter_path ?? "") : "");
            const filterText = resolveLocalText(rawFilter);
            const rawCode = typeof args.code_or_xml === "string" && args.code_or_xml.trim().length > 0
              ? await resolvePobInput(args.code_or_xml)
              : undefined;
            const strictRaw = typeof args.strictness === "string" ? args.strictness : undefined;
            const strictness =
              strictRaw === "mapping" || strictRaw === "juiced" || strictRaw === "uber_juiced"
                ? strictRaw
                : undefined;
            const out = auditLootFilter({
              filter_text: filterText,
              strictness,
              code_or_xml: rawCode,
              league: typeof args.league === "string" ? args.league : defaultLeague,
            });
            const simulateItems = Array.isArray(args.simulate_items)
              ? args.simulate_items.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
              : [];
            const payload =
              simulateItems.length > 0
                ? {
                    ...out,
                    simulated_drops: simulateItems.map((raw) => simulateItemDrop(filterText, raw)),
                  }
                : out;
            return { jsonrpc: "2.0", id, result: textResult(payload, patch, { toolName: name }) };
          }
          case "poe2_filter_patch": {
            const filterText = resolveLocalText(String(args.filter_text ?? ""));
            const patchInput: PatchLootFilterInput = {
              filter_text: filterText,
              unhide_basetypes: Array.isArray(args.unhide_basetypes) ? args.unhide_basetypes.map(String) : undefined,
              unhide_unidentified_tiers: Array.isArray(args.unhide_unidentified_tiers)
                ? (args.unhide_unidentified_tiers as PatchLootFilterInput["unhide_unidentified_tiers"])
                : undefined,
              rescue_crafting_bases:
                args.rescue_crafting_bases && typeof args.rescue_crafting_bases === "object"
                  ? (args.rescue_crafting_bases as PatchLootFilterInput["rescue_crafting_bases"])
                  : undefined,
              show_splinters: Array.isArray(args.show_splinters) ? args.show_splinters.map(String) : undefined,
              run_audit: Boolean(args.run_audit),
            };
            const out = patchLootFilter(patchInput);
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_price_batch": {
            const items = Array.isArray(args.items) ? args.items.map(String) : [];
            const batchInput: Parameters<typeof priceItemBatch>[0] & { allowHeuristicGuess?: boolean } = {
              items,
              league: typeof args.league === "string" ? args.league : defaultLeague,
              live_comps: args.live_comps !== undefined ? Boolean(args.live_comps) : opts.liveComps ?? true,
              allowHeuristicGuess: Boolean(args.allow_heuristic_guess),
              highlight_min_div: typeof args.highlight_min_div === "number" ? args.highlight_min_div : undefined,
              max_items: typeof args.max_items === "number" ? args.max_items : undefined,
              dataPath: opts.dataPath,
              trade: {
                ...(opts.tradeFetchImpl ? { fetchImpl: opts.tradeFetchImpl } : {}),
                ...(typeof args.max_wait_ms === "number"
                  ? { maxWaitMs: Math.max(1000, Math.min(25000, args.max_wait_ms)) }
                  : {}),
              },
            };
            const out = await priceItemBatch(batchInput);
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_submit_feedback": {
            const kindRaw = String(args.kind ?? "bug");
            const kind: FeedbackKind =
              kindRaw === "feature" || kindRaw === "wrong_data" ? kindRaw : "bug";
            const out = await submitUserFeedback({
              kind,
              title: String(args.title ?? ""),
              description: String(args.description ?? ""),
              tool_name: typeof args.tool_name === "string" ? args.tool_name : undefined,
              repro_summary: typeof args.repro_summary === "string" ? args.repro_summary : undefined,
              dry_run: Boolean(args.dry_run),
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_memory": {
            const out = handlePlayerMemory(args as unknown as PlayerMemoryInput);
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_ninja_builds": {
            const dbPath = typeof args.db_path === "string" && args.db_path.trim() ? args.db_path.trim() : undefined;
            const syncResult = args.sync
              ? await syncNinjaBuildsFromRelease({ outPath: dbPath })
              : undefined;
            const presetRaw = typeof args.preset === "string" ? args.preset.trim().toLowerCase() : undefined;
            const preset: NinjaSearchPreset | undefined =
              presetRaw === "sleeper" || presetRaw === "dps" || presetRaw === "tanky" || presetRaw === "fast"
                ? presetRaw
                : undefined;
            const store = new NinjaBuildStore(dbPath);
            try {
              const stats = store.getStats();
              const builds = store.searchBuilds({
                league: typeof args.league === "string" && args.league.trim() ? args.league.trim() : undefined,
                ascendancy: typeof args.ascendancy === "string" ? args.ascendancy : undefined,
                mainSkill: typeof args.main_skill === "string" ? args.main_skill : undefined,
                includeUniques: Array.isArray(args.include_uniques) ? args.include_uniques.map(String) : undefined,
                excludeTerms: Array.isArray(args.exclude_terms) ? args.exclude_terms.map(String) : undefined,
                minDps: typeof args.min_dps === "number" ? args.min_dps : undefined,
                minEhp: typeof args.min_ehp === "number" ? args.min_ehp : undefined,
                minLevel: typeof args.min_level === "number" ? args.min_level : undefined,
                preset,
                limit: typeof args.limit === "number" ? args.limit : 25,
              });
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    count: builds.length,
                    builds,
                    stats,
                    ...(syncResult ? { sync: syncResult } : {}),
                    ...describeNinjaBuildsSource(stats, syncResult),
                  },
                  patch,
                  { toolName: name },
                ),
              };
            } finally {
              store.close();
            }
          }
          case "poe2_pob_patch_impact": {
            const build = await resolveParsedPobArg(args, true);
            const targetPatch = typeof args.patch === "string" && args.patch.trim() ? args.patch.trim() : undefined;
            const out = analyzeBuildPatchImpact(build, { patch: targetPatch });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_map_clear": {
            const build = await resolveParsedPobArg(args, true);
            const waystoneText =
              typeof args.waystone_text === "string" && args.waystone_text.trim()
                ? resolveLocalText(args.waystone_text)
                : undefined;
            const out = simulateMapClear(build, {
              waystoneText,
              tier: typeof args.tier === "number" ? args.tier : undefined,
              mods: Array.isArray(args.mods) ? args.mods.map(String) : undefined,
              tabletCount: typeof args.tablet_count === "number" ? args.tablet_count : undefined,
              hardcore: typeof args.hardcore === "boolean" ? args.hardcore : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_explain_calc": {
            const build = await resolveParsedPobArg(args, true);
            const stat = String(args.stat ?? "").trim();
            if (!stat) {
              throw new Error("Provide `stat` (e.g. dps, life, energy_shield, ehp, fire_res, spirit, crit_chance, move_speed).");
            }
            const out = explainBuildCalc(build, stat);
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_trade_joint_cart": {
            const build = await resolveParsedPobArg(args, true);
            const rawCandidates = (args.candidates_by_slot ?? args.candidatesBySlot) as unknown;
            if (!rawCandidates || typeof rawCandidates !== "object" || Array.isArray(rawCandidates)) {
              throw new Error("Provide `candidates_by_slot` as a map from slot name to candidate listing arrays.");
            }
            const budgetDiv = Number(args.budget_div ?? args.budgetDiv);
            if (!Number.isFinite(budgetDiv) || budgetDiv < 0) {
              throw new Error("Provide a non-negative `budget_div` number.");
            }
            const goalRaw = typeof args.goal === "string" ? args.goal.trim().toLowerCase() : undefined;
            const goal: JointCartGoal | undefined =
              goalRaw === "balanced" || goalRaw === "dps" || goalRaw === "ehp" || goalRaw === "mf_rarity"
                ? goalRaw
                : undefined;
            const out = evaluateJointCart({
              build,
              candidatesBySlot: rawCandidates as Record<string, CartCandidate[]>,
              budgetDiv,
              exPerDiv: typeof args.ex_per_div === "number" ? args.ex_per_div : undefined,
              goal,
              maxCarts: typeof args.max_carts === "number" ? args.max_carts : undefined,
              includeUnpriced: typeof args.include_unpriced === "boolean" ? args.include_unpriced : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_trade_semi_finished": {
            const finishedListings = Array.isArray(args.finished_listings)
              ? (args.finished_listings as FinishedListingInput[])
              : [];
            const semiFinishedListings = Array.isArray(args.semi_finished_listings)
              ? (args.semi_finished_listings as SemiFinishedListingInput[])
              : [];
            const targets = Array.isArray(args.targets) ? args.targets.map(String) : [];
            const prices =
              args.prices && typeof args.prices === "object" && !Array.isArray(args.prices)
                ? (args.prices as Record<string, number>)
                : undefined;
            const out = compareSemiFinishedVsFinished({
              finishedListings,
              semiFinishedListings,
              targets,
              exPerDiv: typeof args.ex_per_div === "number" ? args.ex_per_div : undefined,
              prices,
              maxResults: typeof args.max_results === "number" ? args.max_results : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_filter_generate": {
            const build = await resolveParsedPobArg(args, false);
            const strictnessRaw = typeof args.strictness === "string" ? args.strictness.trim().toLowerCase() : undefined;
            const strictness: FilterStrictness | undefined =
              strictnessRaw === "regular" ||
              strictnessRaw === "semi_strict" ||
              strictnessRaw === "strict" ||
              strictnessRaw === "very_strict" ||
              strictnessRaw === "uber_strict"
                ? strictnessRaw
                : undefined;
            const themeRaw = typeof args.theme === "string" ? args.theme.trim().toLowerCase() : undefined;
            const theme: FilterTheme | undefined =
              themeRaw === "obsidian_gold" ||
              themeRaw === "arcane_violet" ||
              themeRaw === "crimson_iron" ||
              themeRaw === "clean_minimal" ||
              themeRaw === "colorblind_safe"
                ? themeRaw
                : undefined;
            const out = generateLootFilter({
              strictness,
              theme,
              build,
              extraPriorityBases: Array.isArray(args.extra_priority_bases)
                ? args.extra_priority_bases.map(String)
                : undefined,
              showExceptional: typeof args.show_exceptional === "boolean" ? args.show_exceptional : undefined,
              minWaystoneTier: typeof args.min_waystone_tier === "number" ? args.min_waystone_tier : undefined,
              includeInflationGuard:
                typeof args.include_inflation_guard === "boolean" ? args.include_inflation_guard : undefined,
              gfnSafe: typeof args.gfn_safe === "boolean" ? args.gfn_safe : undefined,
              compact: typeof args.compact === "boolean" ? args.compact : undefined,
              gfnSoundMode:
                args.gfn_sound_mode === "builtin"
                  ? "builtin"
                  : args.gfn_sound_mode === "optional"
                    ? "optional"
                    : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_filter_restyle": {
            const filterText = resolveLocalText(String(args.filter_text ?? ""));
            const build = await resolveParsedPobArg(args, false);
            const themeRaw = typeof args.theme === "string" ? args.theme.trim().toLowerCase() : undefined;
            const theme: FilterTheme | undefined =
              themeRaw === "obsidian_gold" ||
              themeRaw === "arcane_violet" ||
              themeRaw === "crimson_iron" ||
              themeRaw === "clean_minimal" ||
              themeRaw === "colorblind_safe"
                ? themeRaw
                : undefined;
            const out = healAndRestyleFilter(filterText, {
              theme,
              build,
              healDeprecated: typeof args.heal_deprecated === "boolean" ? args.heal_deprecated : undefined,
              fixGrammar: typeof args.fix_grammar === "boolean" ? args.fix_grammar : undefined,
              injectBuildBases: typeof args.inject_build_bases === "boolean" ? args.inject_build_bases : undefined,
              extraHideBelowEx:
                typeof args.extra_hide_below_ex === "number" ? args.extra_hide_below_ex : undefined,
              gfnSafe: typeof args.gfn_safe === "boolean" ? args.gfn_safe : undefined,
              compact: typeof args.compact === "boolean" ? args.compact : undefined,
              gfnSoundMode:
                args.gfn_sound_mode === "builtin"
                  ? "builtin"
                  : args.gfn_sound_mode === "optional"
                    ? "optional"
                    : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_module": {
            const action = String(args.action ?? "").trim().toLowerCase();
            if (action === "list") {
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(buildModuleListPayload(EXILE_MCP_TOOLS, profile, args.module), patch),
              };
            }
            if (action === "search") {
              const limit = typeof args.limit === "number" ? args.limit : undefined;
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(buildModuleSearchPayload(EXILE_MCP_TOOLS, String(args.query ?? ""), limit), patch),
              };
            }
            if (action === "describe") {
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  buildModuleDescribePayload(EXILE_MCP_TOOLS, { module: args.module, tool: args.tool }),
                  patch,
                ),
              };
            }
            if (action === "call") {
              const targetTool = typeof args.tool === "string" ? args.tool.trim() : "";
              if (!targetTool) {
                throw new Error('For action="call", provide "tool" (the target tool name).');
              }
              if (targetTool === "poe2_module") {
                throw new Error("poe2_module cannot recursively call itself.");
              }
              let targetArgs: Record<string, unknown> = {};
              if (args.args !== undefined) {
                if (!args.args || typeof args.args !== "object" || Array.isArray(args.args)) {
                  throw new Error('For action="call", "args" must be a plain JSON object.');
                }
                targetArgs = { ...(args.args as Record<string, unknown>) };
                delete targetArgs._syncTaskExec;
              }
              const unknownArgs = findUnknownModuleCallArgs(targetTool, targetArgs);
              const dispatched = await handle({
                jsonrpc: "2.0",
                id: `${String(id)}:module`,
                method: "tools/call",
                params: { name: targetTool, arguments: targetArgs },
              });
              if (!dispatched) {
                throw new Error(`No response when calling tool "${targetTool}".`);
              }
              if (dispatched.error) {
                return { jsonrpc: "2.0", id, error: dispatched.error };
              }
              attachUnknownArgWarnings(dispatched.result as ToolResultLike | undefined, targetTool, unknownArgs);
              return { jsonrpc: "2.0", id, result: dispatched.result };
            }
            if (action === "batch") {
              if (!Array.isArray(args.calls) || args.calls.length === 0) {
                throw new Error('For action="batch", provide "calls": [{ tool, args? }].');
              }
              if (args.calls.length > 8) {
                throw new Error('For action="batch", "calls" is capped at 8 entries.');
              }
              const calls = args.calls as unknown[];
              const parsedCalls = calls.map((c) => {
                const rec = c && typeof c === "object" && !Array.isArray(c) ? (c as Record<string, unknown>) : {};
                const tool = typeof rec.tool === "string" ? rec.tool.trim() : "";
                if (!tool) throw new Error('Each batch call needs a "tool" name.');
                if (tool === "poe2_module") throw new Error("poe2_module cannot recursively call itself.");
                let a: Record<string, unknown> = {};
                if (rec.args !== undefined) {
                  if (!rec.args || typeof rec.args !== "object" || Array.isArray(rec.args)) {
                    throw new Error(`Batch call "${tool}": "args" must be a plain JSON object.`);
                  }
                  a = { ...(rec.args as Record<string, unknown>) };
                  delete a._syncTaskExec;
                }
                return { tool, args: a, unknownArgs: findUnknownModuleCallArgs(tool, a) };
              });
              const compact = args.compact === true;
              const results = await Promise.all(
                parsedCalls.map(async (c, i) => {
                  try {
                    const d = await handle({
                      jsonrpc: "2.0",
                      id: `${String(id)}:batch:${i}`,
                      method: "tools/call",
                      params: { name: c.tool, arguments: c.args },
                    });
                    if (!d) return { tool: c.tool, ok: false, error: "No response." };
                    if (d.error) return { tool: c.tool, ok: false, error: d.error.message };
                    const r = d.result as { isError?: boolean; structuredContent?: unknown };
                    if (r?.isError) return { tool: c.tool, ok: false, error: JSON.stringify(r.structuredContent ?? r) };
                    attachUnknownArgWarnings(r as ToolResultLike | undefined, c.tool, c.unknownArgs);
                    const rawVal = r?.structuredContent ?? r;
                    return { tool: c.tool, ok: true, result: compact ? compactBatchResultValue(rawVal) : rawVal };
                  } catch (e) {
                    return { tool: c.tool, ok: false, error: e instanceof Error ? e.message : String(e) };
                  }
                }),
              );
              return { jsonrpc: "2.0", id, result: textResult({ results }, patch, { toolName: name }) };
            }
            throw new Error(`Unknown action "${action}". Use "list", "search", "describe", "call", or "batch".`);
          }
          case "poe2_client_log": {
            const hasExplicitText = args.text !== undefined && args.text !== null;
            const logText = typeof args.text === "string" ? args.text : "";
            const explicitPath =
              typeof args.path === "string" && args.path.trim().length > 0 ? args.path : undefined;
            const autoPath =
              !explicitPath && !hasExplicitText && allowLocalFiles
                ? findExistingClientLogPath() ?? undefined
                : undefined;
            const logPath = explicitPath ?? autoPath;
            const maxRecent =
              typeof args.max_recent === "number"
                ? Math.max(1, Math.min(200, Math.floor(args.max_recent)))
                : 25;
            let text = logText;
            let truncated = false;
            if (logPath) {
              if (!allowLocalFiles) {
                return {
                  jsonrpc: "2.0",
                  id,
                  result: {
                    ...textResult(
                      {
                        error:
                          "Local file access (`path`) is disabled in HTTP mode. Pass inline `text` instead, or start the server with --allow-local-files.",
                        parsed: 0,
                        events: [],
                        state: createInitialClientLogState(),
                        source: logPath,
                      },
                      patch,
                    ),
                    isError: true,
                  },
                };
              }
              try {
                const tail = readFileTailUtf8(logPath, MAX_CLIENT_LOG_READ_BYTES);
                text = tail.text;
                truncated = tail.truncated;
              } catch (err) {
                return {
                  jsonrpc: "2.0",
                  id,
                  result: {
                    ...textResult(
                      {
                        error: `Unable to read Client.txt at ${logPath}: ${err instanceof Error ? err.message : String(err)}`,
                        parsed: 0,
                        events: [],
                        state: createInitialClientLogState(),
                        source: logPath,
                      },
                      patch,
                    ),
                    isError: true,
                  },
                };
              }
            }
            let state = createInitialClientLogState();
            let parsed = 0;
            for (const line of text.split(/\r?\n/)) {
              const evt = parseClientLogLine(line);
              if (evt) {
                state = applyClientLogEvent(state, evt, maxRecent);
                parsed += 1;
              }
            }
            const suggested_profile_patch = state.character
              ? {
                  character_name: state.character,
                  ...(state.ascendancy ? { ascendancy: state.ascendancy } : {}),
                  ...(state.level !== null ? { level: state.level } : {}),
                }
              : undefined;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  source: logPath ?? "text",
                  lines: text.split(/\r?\n/).length,
                  parsed,
                  ...(truncated ? { truncated: true, max_bytes: MAX_CLIENT_LOG_READ_BYTES } : {}),
                  events: state.recentEvents,
                  state,
                  ...(suggested_profile_patch ? { suggested_profile_patch } : {}),
                },
                patch,
                { toolName: name },
              ),
            };
          }
          case "poe2_entity": {
            const kind = normalizeEntityKind(args.kind);
            if (!kind) {
              throw new KnowledgeQueryError(
                `poe2_entity: kind "${String(args.kind)}" must be one of base, unique, gem, mod, or all (aliases like bases, uniques, gems, mods, item, skill, support, affix, modifier, stat are also accepted).`,
              );
            }
            const result = lookupEntity({
              kind,
              query: typeof args.query === "string" ? args.query : "",
              ilvl: typeof args.ilvl === "number" ? args.ilvl : undefined,
              side:
                typeof args.side === "string" &&
                (args.side === "prefix" || args.side === "suffix" ||
                  args.side === "all")
                  ? args.side
                  : undefined,
              influence:
                typeof args.influence === "string" &&
                (["all", "base", "desecrated", "kurgal", "amanamu", "ulaman"] as readonly string[]).includes(
                  args.influence,
                )
                  ? (args.influence as EntityInfluenceFilter)
                  : undefined,
              limit: typeof args.limit === "number" ? args.limit : undefined,
              base_type:
                typeof args.base_type === "string" ? args.base_type : undefined,
            });
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(result, patch, { toolName: name }),
            };
          }
          default:
            return {
              jsonrpc: "2.0",
              id,
              error: {
                code: -32601,
                message: `Unknown tool: ${name}. Call poe2_module({ action: "list" }) to discover tools, or read ${TOOL_GUIDE_RESOURCE_URI} for long-form notes.`,
              },
            };
        }
        })();
        return finish(result, !result.error);
      } catch (err) {
        // Rate limits come back as a structured, non-error payload (retry hint, browser fallback, policy)
        // so MCP clients can back off instead of parsing a prose error.
        if (err instanceof Trade2RequestError && err.code === "rate_limited") {
          return finish(
            {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  rate_limited: true,
                  error_code: "rate_limited",
                  retry_after_sec: err.retryAfterSec ?? null,
                  fallback_url: err.fallbackUrl,
                  policy: err.policy ?? null,
                  message: err.message,
                },
                patch,
              ),
            },
            true,
          );
        }
        const msg = err instanceof Error ? err.message : String(err);
        const classified = classifyToolError(name, err);
        const typedTrade2 =
          err instanceof Trade2RequestError ||
          err instanceof Trade2StatsUnavailableError ||
          err instanceof Trade2UnresolvedStatsError ||
          err instanceof Trade2SoftTimeoutError;
        return finish(
          {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: `${msg}\n\n${FEEDBACK_HINT}` }],
              structuredContent: typedTrade2
                ? {
                    ...classified,
                    error_category: classified.error,
                    ...((err as { details?: Record<string, unknown> }).details ?? {}),
                    error: msg,
                  }
                : classified,
            },
          },
          false,
          err,
        );
      }
    }

    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  };
}
