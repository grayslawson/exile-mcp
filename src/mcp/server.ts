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
import {
  lookupAnointRecipe,
  lookupAscendancy,
  lookupBossEntity,
  lookupBossSkills,
  lookupGemScaling,
  lookupKeyword,
  lookupWorldArea,
  searchExtendedMods,
  searchGameDb,
  searchSpectres,
  searchVaalEnchants,
} from "../data/gamedb.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import {
  findBranchPathFromBuild,
  findMultiTargetPassivePath,
  findShortestPassivePath,
  inspectJewelSocketRadius,
} from "../data/treePath.js";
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

function lookupAscendancySmart(query: string) {
  const direct = lookupAscendancy(query);
  if (direct.ascendancy || direct.matchedNotables.length > 0) return direct;
  const qLower = query.toLowerCase();
  const known = lookupAscendancy("").matches;
  const named = known.find((name) => qLower.includes(name.toLowerCase()));
  if (named) return lookupAscendancy(named);
  const cleaned = qLower
    .replace(/\b(?:ascendancy|ascendancies|notables?|nodes?|passives?|class|skills?|points?|tree|list|all|of|the|for|what|are)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned && cleaned !== qLower.trim()) {
    const retry = lookupAscendancy(cleaned);
    if (retry.ascendancy || retry.matchedNotables.length > 0) return retry;
  }
  return direct;
}

function lookupBossEntitySmart(query: string) {
  const direct = lookupBossEntity(query);
  if (direct) return direct;
  const words = query
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-Z0-9'-]/g, ""))
    .filter((w) => w.length >= 2);
  const maxLen = Math.min(words.length, 4);
  for (let len = maxLen; len >= 1; len--) {
    for (let i = 0; i + len <= words.length; i++) {
      const phrase = words.slice(i, i + len).join(" ");
      if (phrase.length < 4) continue;
      if (/^(?:drops?|what|with|from|that|this|boss|pinnacle|arena|stats?|loot|keys?|core|sac|are|one|the|and|for)$/i.test(phrase)) {
        continue;
      }
      const hit = lookupBossEntity(phrase);
      if (hit) return hit;
    }
  }
  return null;
}

function searchSpectresSmart(query: string, limit: number) {
  const direct = searchSpectres(query, { limit });
  if (direct.length > 0) return direct;
  const cleaned = query
    .toLowerCase()
    .replace(/\b(?:bind|spectres?|spirit|costs?|reservation|reserve|how|much|list|top|all|for|of|the|what|is|are|monsters?|minions?)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned) {
    const retry = searchSpectres(cleaned, { limit });
    if (retry.length > 0) return retry;
    const tokens = cleaned.split(/\s+/).filter((t) => t.length >= 4);
    const seen = new Set<string>();
    const combined = [];
    for (const tok of tokens) {
      for (const s of searchSpectres(tok, { limit })) {
        if (seen.has(s.id)) continue;
        seen.add(s.id);
        combined.push(s);
        if (combined.length >= limit) return combined;
      }
    }
    if (combined.length > 0) return combined;
  }
  if (/\bspectres?\b/i.test(query)) {
    return searchSpectres("", { limit: Math.min(limit, 10) });
  }
  return direct;
}

const VAAL_SLOT_TERMS = [
  "body armour",
  "body armor",
  "quarterstaff",
  "crossbows",
  "crossbow",
  "helmets",
  "helmet",
  "amulets",
  "amulet",
  "rings",
  "ring",
  "belts",
  "belt",
  "boots",
  "gloves",
  "shields",
  "shield",
  "quivers",
  "quiver",
  "jewels",
  "jewel",
  "wands",
  "wand",
  "staves",
  "staff",
  "sceptre",
  "scepter",
  "focus",
  "bows",
  "bow",
  "chest",
  "helm",
  "mace",
  "sword",
  "axe",
  "dagger",
  "flail",
  "spear",
  "weapon",
  "weapons",
  "armour",
  "armor",
];

function searchVaalEnchantsSmart(query: string, limit: number) {
  const direct = searchVaalEnchants(query, limit);
  if (direct.results.length > 0) return direct;
  const qLower = query.toLowerCase();
  const matchedSlots: string[] = [];
  for (const term of VAAL_SLOT_TERMS) {
    const re = new RegExp(`\\b${term}\\b`, "i");
    if (re.test(qLower)) {
      const sub = searchVaalEnchants(term, limit);
      if (sub.resolvedSlot && !matchedSlots.includes(sub.resolvedSlot)) {
        matchedSlots.push(sub.resolvedSlot);
      }
    }
  }
  if (matchedSlots.length > 0) {
    const perSlot = Math.max(1, Math.ceil(limit / matchedSlots.length));
    const seen = new Set<string>();
    const results: typeof direct.results = [];
    for (const sl of matchedSlots) {
      for (const item of searchVaalEnchants(sl, perSlot).results) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        results.push(item);
        if (results.length >= limit) break;
      }
      if (results.length >= limit) break;
    }
    return {
      query: query.trim(),
      resolvedSlot: matchedSlots.join(", "),
      results,
    };
  }
  const cleaned = qLower
    .replace(/\b(?:vaal|orbs?|corrupted|corrupt|implicits?|enchants?|enchantments?|pools?|list|all|what|for|of|the|in|on)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned) {
    const retry = searchVaalEnchants(cleaned, limit);
    if (retry.results.length > 0) return retry;
  }
  if (/\bvaal\b/i.test(query)) {
    return searchVaalEnchants("", limit);
  }
  return direct;
}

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
      "Report exile-mcp version, patch, tools, memory, and Trade2 rate-limit stats.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "poe2_regex",
    description:
      "Compile 0-FP PoE2 stash, vendor, waystone, tablet, or relic search regex.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", enum: ["waystone", "vendor", "tablet", "relic", "stash", "item", "jewel"], description: "Search domain" },
        avoid_hazards: { type: "boolean", description: "Avoid hazards" },
        build_preset: { type: "string", description: "Build preset" },
        poe2_re_compatible: { type: "boolean", description: "poe2.re syntax" },
        round10: { type: "boolean", description: "Round down to 10s" },
        optimize_tokens: { type: "boolean", description: "Shorten tokens" },
        archetypes: { type: "array", items: { type: "string" }, description: "Build archetypes" },
        exclude: { type: "array", items: { type: "string" }, description: "Exclude terms" },
        include: { type: "array", items: { type: "string" }, description: "Include terms" },
        must_match: { type: "array", items: { type: "string" }, description: "AND terms" },
        any_match: { type: "array", items: { type: "string" }, description: "OR terms" },
        wanted_mods: { type: "array", items: { type: "string" }, description: "Wanted mods" },
        wanted_mods_match: { type: "string", enum: ["any", "all"], description: "Wanted match mode" },
        max_chars: { type: "integer", description: "Char limit" },
        min_tier: { type: "integer", description: "Min tier" },
        max_tier: { type: "integer", description: "Max tier" },
        min_revives: { type: "integer", description: "Min revives" },
        max_revives: { type: "integer", description: "Max revives" },
        rarity: { type: ["string", "array"], description: "Rarity" },
        corrupted: { type: "boolean", description: "Corrupted" },
        uncorrupted: { type: "boolean", description: "Uncorrupted" },
        min_pack_size: { type: "integer", description: "Min pack size%" },
        min_item_quantity: { type: "integer", description: "Min item qty%" },
        min_item_rarity: { type: "integer", description: "Min item rarity%" },
        min_waystone_drop: { type: "integer", description: "Min drop%" },
        min_monster_rarity: { type: "integer", description: "Min mob rarity%" },
        min_monster_effectiveness: { type: "integer", description: "Min mob eff%" },
        delirious: { type: "boolean", description: "Delirious" },
        tablet_types: { type: "array", items: { type: "string" }, description: "Tablet types" },
        min_uses: { type: "integer", description: "Min uses" },
        min_ilvl: { type: "integer", description: "Min ilvl" },
        max_ilvl: { type: "integer", description: "Max ilvl" },
        min_clvl: { type: "integer", description: "Min char lvl" },
        max_clvl: { type: "integer", description: "Max char lvl" },
        quality: { type: "boolean", description: "Quality%" },
        sockets: { type: "boolean", description: "Has sockets" },
        diagnose_regex: { type: "string", description: "Regex to diagnose" },
        test_items: { type: "array", items: { type: "string" }, description: "Test tooltips" },
      },
    },
  },
  {
    name: "poe2_explain_mechanic",
    description:
      "Look up PoE2 1.0 mechanics and anti-hallucination rules by topic.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", description: "Mechanic topic" },
      },
      required: ["topic"],
    },
  },
  {
    name: "poe2_search_knowledge",
    description:
      "Search PoE2 1.0 mechanics, crafting, and class facts by keyword.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        category: { type: "string", description: "Category" },
        limit: { type: "integer", description: "Max results" },
        include_wiki: { type: "boolean", description: "Fetch wiki summary" },
      },
      required: ["query"],
    },
  },
  {
    name: "poe2_parse_item",
    description:
      "Parse a PoE2 Ctrl+C item tooltip or file into structured JSON.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Input text" },
        render_svg: { type: "boolean", description: "Return SVG" },
        svg_out_path: { type: "string", description: "SVG output path" },
        include_sources: { type: "boolean", description: "Attach mod sources" },
      },
      required: ["text"],
    },
  },
  {
    name: "poe2_mod_pool",
    description:
      "Inspect bundled PoE2 1.0 mod tiers, sides, ilvls, and weights.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        base_type: { type: "string", description: "Base type" },
        side: { type: "string", enum: ["prefix", "suffix", "all"], description: "Affix side" },
        ilvl: { type: "integer", description: "Item level" },
        min_mod_level: { type: "integer", description: "Min mod ilvl" },
        influence: {
          type: "string",
          enum: ["all", "base", "desecrated", "kurgal", "amanamu", "ulaman"],
          description: "Influence/lineage",
        },
        query: { type: "string", description: "Search query" },
        limit: { type: "integer", description: "Max results" },
      },
      required: ["base_type"],
    },
  },
  {
    name: "poe2_craft_odds",
    description:
      "Compute conditional PoE2 crafting orb, omen, and catalyst hit odds.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string", description: "Base/class" },
        ilvl: { type: "integer", description: "Item level" },
        target: { type: "string", description: "Target mod" },
        lever: { type: "string", description: "Crafting orb/lever" },
        omen: { type: "string", description: "Omen name(s)" },
        omens: { type: "array", items: { type: "string" }, description: "Omens list" },
        catalyst: { type: "string", description: "Catalyst name" },
        quality: { type: "number", description: "Quality%" },
        compare_levers: { type: "boolean", description: "Compare orb tiers" },
        levers: { type: "array", items: { type: "string" }, description: "Levers to compare" },
        live_prices: { type: "boolean", description: "Use live prices" },
        prices: { type: "object", description: "Price overrides (ex)" },
        ex_per_div: { type: "number", description: "Ex per div" },
        existing_groups: { type: "array", items: { type: "string" }, description: "Existing mod groups" },
        open_prefixes: { type: "integer", description: "Open prefixes" },
        open_suffixes: { type: "integer", description: "Open suffixes" },
        min_tier: { type: "integer", description: "Min tier" },
        league: { type: "string", description: "League" },
      },
      required: ["base", "ilvl", "target"],
    },
  },
  {
    name: "poe2_craft_sweetspot",
    description:
      "Sweep ilvl 1..84 for peak crafting hit rate before mod dilution.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string", description: "Base/class" },
        targets: { type: "array", items: { type: "string" }, description: "Target mods" },
        lever: { type: "string", description: "Crafting orb/lever" },
        omen: { type: "string", description: "Omen name(s)" },
      },
      required: ["base", "targets"],
    },
  },
  {
    name: "poe2_craft_plan",
    description:
      "Plan MDP crafting with provisional Forgemarks for Castle Treasury Reforging.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string", description: "Base/class" },
        ilvl: { type: "integer", description: "Item level" },
        targets: { type: "array", items: { type: "string" }, description: "Target mods" },
        buy_exalted: { type: "number", description: "Market price (ex)" },
        buy_div: { type: "number", description: "Market price (div)" },
        divine_in_exalted: { type: "number", description: "Ex per div" },
        sims: { type: "integer", description: "Sim count" },
        include_essences: { type: "boolean", description: "Include Essences" },
        include_forgemarks: { type: "boolean", description: "Provisional Forgemarks (Castle Treasury Reforging)" },
        serle_triumph: { type: "boolean", description: "Serle's Triumph rules" },
        astrid_creativity: { type: "boolean", description: "Astrid's Creativity" },
        fractured_mods: {
          type: "array",
          items: { type: "string" },
          description: "Fractured mods",
        },
        quality: {
          type: "number",
          description: "Quality%",
        },
        partial_hit_resale_ex: {
          type: "number",
          description: "Partial resale (ex)",
        },
        prices: { type: "object", description: "Price overrides (ex)" },
      },
      required: ["base", "ilvl", "targets"],
    },
  },
  {
    name: "poe2_craft_next",
    description:
      "Advise next mid-craft step for a pasted Ctrl+C PoE2 item.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Ctrl+C item text" },
        base: { type: "string", description: "Base/class" },
        targets: { type: "array", items: { type: "string" }, description: "Target mods" },
        keep: { type: "array", items: { type: "string" }, description: "Keep flag" },
        catalyst: { type: "string", description: "Catalyst name" },
        quality: { type: "number", description: "Quality%" },
        buy_exalted: { type: "number", description: "Market price (ex)" },
        buy_div: { type: "number", description: "Market price (div)" },
        divine_in_exalted: { type: "number", description: "Ex per div" },
        ssf: { type: "boolean", description: "SSF mode" },
        prices: { type: "object", description: "Price overrides (ex)" },
      },
      required: ["item_text", "targets"],
    },
  },
  {
    name: "poe2_craft_coach",
    description:
      "End-to-end validated mid-craft coaching for a pasted Ctrl+C item.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Ctrl+C item text" },
        targets: { type: "array", items: { type: "string" }, description: "Target mods" },
        prices: { type: "object", description: "Price overrides (ex)" },
        ex_per_div: { type: "number", description: "Ex per div" },
        include_branching_guide: { type: "boolean", description: "Add branching guide" },
        finished_item_market_div: { type: "number", description: "Market price (div)" },
        bankroll_div: { type: "number", description: "Bankroll (div)" },
        render_svg: { type: "boolean", description: "Return SVG" },
        svg_out_path: { type: "string", description: "SVG output path" },
      },
      required: ["item_text", "targets"],
    },
  },
  {
    name: "poe2_craft_validate",
    description:
      "Validate an ordered PoE2 crafting sequence against item rules.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Ctrl+C item text" },
        item: {
          type: "object",
          description: "Structured item",
          properties: {
            itemClass: { type: "string", description: "Item class" },
            baseType: { type: "string", description: "Base type" },
            ilvl: { type: "integer", description: "Item level" },
            rarity: { type: "string", enum: ["normal", "magic", "rare", "Normal", "Magic", "Rare"], description: "Rarity" },
            corrupted: { type: "boolean", description: "Corrupted" },
            mirrored: { type: "boolean", description: "Mirrored" },
            serle_triumph: { type: "boolean", description: "Serle's Triumph rules" },
            mods: {
              type: "array",
              description: "Extra mods",
              items: {
                type: "object",
                properties: {
                  text: { type: "string", description: "Input text" },
                  side: { type: "string", enum: ["prefix", "suffix", "unknown"], description: "Affix side" },
                  fractured: { type: "boolean", description: "Fractured" },
                  desecrated: { type: "boolean", description: "Desecrated" },
                  keep: { type: "boolean", description: "Keep flag" },
                },
                required: ["text"],
              },
            },
          },
        },
        steps: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object" }] }, description: "Ordered steps" },
        keep: { type: "array", items: { type: "string" }, description: "Keep flag" },
      },
      required: ["steps"],
    },
  },
  {
    name: "poe2_pob_audit",
    description:
      "Audit a PoB2 code, XML, URL, or file for DPS, EHP, and bottlenecks.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_whatif",
    description:
      "Run real headless PoB2 what-if edits, compare items, or export XML.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        changes: {
          type: "array",
          description: "Edits (equip_item, allocate w/ weapon_set, gem, config)",
          items: {
            type: "object",
            properties: {
              type: {
                type: "string",
                enum: ["equip_item", "allocate", "unallocate", "gem", "socket_jewel", "config"],
                description: "Change type",
              },
              weapon_set: {
                type: "integer",
                enum: [0, 1, 2],
                description: "Weapon set (0/1/2)",
              },
            },
            required: ["type"],
          },
        },
        compare: {
          type: "array",
          description: "Candidate items",
          items: {
            type: "object",
            properties: {
              slot: { type: "string", description: "Gear slot" },
              item_text: { type: "string", description: "Ctrl+C item text" },
              trade_item: { type: "object", description: "Trade2 listing" },
            },
            required: ["slot"],
          },
        },
        skill_dps: { type: "boolean", description: "All skills DPS" },
        active_weapon_set: {
          type: "integer",
          enum: [1, 2],
          description: "Active weapon set",
        },
        main_skill: {
          type: ["string", "integer"],
          description: "Main skill",
        },
        export_code: {
          type: "boolean",
          description:
            "Export PoB2 code",
        },
        save_as: {
          type: "string",
          description:
            "Save .xml filename",
        },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_tree",
    description:
      "Decode PoB2 passive tree, pathfind nodes/targets, or inspect jewel radii.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        from: { type: "string", description: "BFS start node/class" },
        to: { type: "string", description: "BFS/branch target node" },
        targets: {
          type: "array",
          items: { type: "string", description: "Target node" },
          description: "Steiner targets",
        },
        socket: { type: "string", description: "Jewel socket ID/name/all" },
        radius: { type: "string", description: "Jewel radius tier/units" },
        branch_to: { type: "string", description: "Branch target from build" },
      },
    },
  },
  {
    name: "poe2_pob_spirit",
    description:
      "Solve 0/1 knapsack PoE2 Spirit reservation and breakpoints.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        max_spirit: { type: "integer", description: "Spirit override" },
        assume_quest_rewards: { type: "boolean", description: "Assume quest rewards" },
        reserved_spirit: { type: "integer", description: "Reserved spirit" },
        archetype: { type: "string", enum: ["minion", "caster", "attack", "bleed", "es", "balanced"], description: "Build archetype" },
        objective: { type: "string", enum: ["balanced", "dps", "ehp"], description: "Objective" },
      },
    },
  },
  {
    name: "poe2_pob_fix_gaps",
    description:
      "Fix PoE2 resist and attribute gaps with Runes and Soul Cores.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        fire_res: { type: "number", description: "Fire res%" },
        cold_res: { type: "number", description: "Cold res%" },
        lightning_res: { type: "number", description: "Lightning res%" },
        chaos_res: { type: "number", description: "Chaos res%" },
        str_deficit: { type: "number", description: "Str deficit" },
        dex_deficit: { type: "number", description: "Dex deficit" },
        int_deficit: { type: "number", description: "Int deficit" },
        available_sockets: { type: "integer", description: "Free sockets" },
      },
    },
  },
  {
    name: "poe2_pob_supports",
    description:
      "Rank legal PoE2 support gems for a build skill with Lineage caps.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        skill_name: { type: "string", description: "Skill name" },
        top: { type: "integer", description: "Top count" },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_tree_next",
    description:
      "Rank nearby unallocated PoB2 passives by DPS/EHP per point.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        max_distance: { type: "integer", minimum: 1, maximum: 10, description: "Max point distance" },
        focus: { type: "string", enum: ["balanced", "dps", "ehp", "jewel"], description: "Ranking focus" },
        weapon_set: { type: "integer", enum: [0, 1, 2], description: "Weapon set (0/1/2)" },
        limit: { type: "integer", minimum: 1, maximum: 40, description: "Max results" },
        main_skill: {
          type: ["string", "integer"],
          description: "Main skill",
        },
        config: {
          type: "object",
          additionalProperties: { type: ["string", "number", "boolean"] },
          description: "PoB config overrides",
        },
        render_svg: {
          type: "boolean",
          description: "Return SVG",
        },
        svg_mode: {
          type: "string",
          enum: ["cluster", "overview"],
          description: "SVG style",
        },
        svg_out_path: {
          type: "string",
          description: "SVG output path",
        },
      },
    },
  },
  {
    name: "poe2_anoint_plan",
    description:
      "Rank Amulet anoint Notables by PoB2 DPS/EHP gain and Emotion cost.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        notable: { type: "string", description: "Single notable name for direct 3-Liquid-Emotion anoint recipe lookup (no PoB2 code needed)." },
        league: { type: "string", description: "League" },
        focus: { type: "string", enum: ["balanced", "dps", "ehp"], description: "Ranking focus" },
        budget_ex: { type: "number", description: "Budget (ex)" },
        ex_per_div: { type: "number", description: "Ex per div" },
        execute: { type: "boolean", description: "Run live call" },
        limit: { type: "integer", minimum: 1, maximum: 25, description: "Max results" },
      },
    },
  },
  {
    name: "poe2_rune_compare",
    description:
      "Compare PoE2 Runes, Soul Cores, and Idols for weapon/armour sockets.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        slot: { type: "string", description: "Gear slot" },
        subslot: { type: "string", description: "Weapon subslot" },
        league: { type: "string", description: "League" },
        existing_local_phys_pct: { type: "number", description: "Local Phys%" },
        existing_extra_ele_pct: { type: "number", description: "Extra Ele%" },
        already_socketed_runes: { type: "array", items: { type: "string" }, description: "Socketed runes" },
        ex_per_div: { type: "number", description: "Ex per div" },
        execute: { type: "boolean", description: "Run live call" },
        limit: { type: "integer", minimum: 1, maximum: 40, description: "Max results" },
      },
    },
  },
  {
    name: "poe2_upgrade_efficiency",
    description:
      "Rank multi-slot Trade2 upgrades by PoB2 DPS and EHP per div.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        slots: { type: "array", items: { type: "string" }, description: "Gear slots" },
        budget_div: { type: "number", description: "Budget (div)" },
        league: { type: "string", description: "League" },
        ex_per_div: { type: "number", description: "Ex per div" },
        existing_extra_ele_pct: { type: "number", description: "Extra Ele%" },
        existing_inc_as_pct: { type: "number", description: "Attack speed%" },
        candidate_items_override: { type: "object", description: "Override items map" },
        execute: { type: "boolean", description: "Run live call" },
        limit_per_slot: { type: "integer", minimum: 1, maximum: 10, description: "Max per slot" },
        assume_quest_rewards: { type: "boolean", description: "Assume quest rewards" },
        defence_profile: {
          type: "string",
          enum: ["armour", "evasion", "es", "armour_evasion", "armour_es", "evasion_es", "armour_evasion_es", "any"],
          description: "Defence profile",
        },
        goal: {
          type: "string",
          enum: ["balanced", "bossing", "mapping", "mf_rarity"],
          description: "Ranking goal",
        },
        objective_weights: {
          type: "object",
          description: "Goal weights",
          properties: {
            dps: { type: "number", description: "DPS weight" },
            ehp: { type: "number", description: "EHP weight" },
            rarity: { type: "number", description: "Rarity" },
            move_speed: { type: "number", description: "Move speed weight" },
            chaos_res: { type: "number", description: "Chaos res%" },
          },
        },
        include_craft_comparison: {
          type: "boolean",
          description: "Add craft vs buy",
        },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_weights",
    description:
      "Compute build-specific stat weights via batched PoB2 perturbations.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        pob_code: { type: "string", description: "code_or_xml alias" },
        build_file: { type: "string", description: "code_or_xml alias" },
      },
    },
  },
  {
    name: "poe2_pob_compare",
    description:
      "Diff two PoB2 builds across DPS, EHP, gear, passives, and respec.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_a: { type: "string", description: "Baseline PoB2" },
        code_b: { type: "string", description: "Comparison PoB2" },
      },
      required: ["code_a", "code_b"],
    },
  },
  {
    name: "poe2_boss_ev",
    description:
      "Compare PoE2 Pinnacle boss entry cost vs drop EV from static estimates.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "poe2_boss_readiness",
    description:
      "Estimate PoE2 pinnacle boss TTK, defence checks, and readiness.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        boss: { type: "string", description: "Boss name" },
        character: {
          type: "object",
          description: "Character",
        },
        code_or_xml: {
          type: "string",
          description: "PoB2 code/XML/URL/path",
        },
        code_or_url: {
          type: "string",
          description: "code_or_xml alias",
        },
        pob_code: {
          type: "string",
          description: "code_or_xml alias",
        },
        build_file: {
          type: "string",
          description: "code_or_xml alias",
        },
        assume_quest_rewards: {
          type: "boolean",
          description: "Assume quest rewards",
        },
        record_outcome: {
          type: "object",
          description: "Log boss outcome",
        },
      },
      required: ["boss"],
    },
  },
  {
    name: "poe2_farming_strategy",
    description:
      "Rank PoE2 Atlas farming strategies from static baseline estimates.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        stage: { type: "string", description: "League stage" },
        budget: { type: "string", description: "Budget tier" },
        build_profile: {
          type: "object",
          description: "Build profile",
          properties: {
            ehp: { type: "number", description: "EHP weight" },
            max_phys_hit: { type: "number", description: "Max phys hit" },
            ci: { type: "boolean", description: "Chaos Inoculation" },
            leech_dependent: { type: "boolean", description: "Uses leech" },
            regen_dependent: { type: "boolean", description: "Uses regen" },
            clear_speed: { type: "string", enum: ["slow", "medium", "fast"], description: "Clear speed" },
            single_target_tier: { type: "string", enum: ["low", "medium", "high"], description: "Single-target tier" },
            brick_mods: { type: "array", items: { type: "string" }, description: "Brick mods" },
          },
        },
        live_rates: {
          type: "object",
          description: "Live price map",
        },
        budget_div: { type: "number", description: "Budget (div)" },
        maps_per_hour: { type: "number", description: "Maps/hr" },
      },
    },
  },
  {
    name: "poe2_farming_kit",
    description:
      "Generate a PoE2 Atlas farming kit with Trade2 URLs and regex.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        strategy: { type: "string", description: "Strategy preset" },
        league: { type: "string", description: "League" },
        avoid_hazards: { type: "array", items: { type: "string" }, description: "Avoid hazards" },
        min_waystone_tier: { type: "integer", description: "Min Waystone tier" },
        min_monster_rarity: { type: "number", description: "Min mob rarity%" },
        min_modifiers: { type: "integer", description: "Min mods" },
        corrupted_waystones: { type: "boolean", description: "Corrupted Waystones" },
      },
      required: ["strategy"],
    },
  },
  {
    name: "poe2_trade_url",
    description:
      "Build an offline PoE2 Trade2 search URL with item and stat filters.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        base_type: { type: "string", description: "Base type" },
        unique_name: { type: "string", description: "Unique name" },
        category: { type: "string", description: "Category" },
        rarity: { type: "string", description: "Rarity" },
        min_ilvl: { type: "integer", description: "Min ilvl" },
        max_ilvl: { type: "integer", description: "Max ilvl" },
        max_level_req: { type: "integer", description: "Max req lvl" },
        min_quality: { type: "integer", description: "Min quality%" },
        min_sockets: { type: "integer", description: "Min sockets" },
        min_rune_sockets: { type: "integer", description: "Min rune sockets" },
        min_total_augment_sockets: { type: "integer", description: "Min augment sockets" },
        min_dps: { type: "number", description: "Min DPS" },
        min_pdps: { type: "number", description: "Min pDPS" },
        min_edps: { type: "number", description: "Min eDPS" },
        min_armour: { type: "number", description: "Min armour" },
        min_evasion: { type: "number", description: "Min evasion" },
        min_es: { type: "number", description: "Min ES" },
        min_spirit: { type: "number", description: "Min spirit" },
        min_block: { type: "number", description: "Min block%" },
        min_ward: { type: "number", description: "Min ward" },
        min_charm_slots: { type: "integer", description: "Min charm slots" },
        open_prefixes: { type: "integer", description: "Open prefixes" },
        open_suffixes: { type: "integer", description: "Open suffixes" },
        open_affixes: { type: "integer", description: "Open affixes" },
        map_filters: TRADE2_MAP_FILTERS_SCHEMA_PROPERTY,
        stats: {
          type: "array",
          description: "AND stat filters",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
              fractured: { type: "boolean", description: "Fractured" },
              desecrated: { type: "boolean", description: "Desecrated" },
              implicit: { type: "boolean", description: "Implicit mod" },
            },
          },
        },
        any_stats: {
          type: "array",
          description: "OR stat filters",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        min_any_match: { type: "integer", description: "Min OR hits" },
        weighted_stats: {
          type: "array",
          description: "Weighted stats",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              weight: { type: "number", description: "Weight" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        min_weighted_sum: { type: "number", description: "Min weight sum" },
        weight_mode: { type: "string", enum: ["weight", "weight2"], description: "Weight mode" },
        exclude_stats: {
          type: "array",
          description: "NOT stat filters",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        corrupted: { type: "boolean", description: "Corrupted" },
        uncorrupted: { type: "boolean", description: "Uncorrupted" },
        twice_corrupted: { type: "boolean", description: "Twice corrupted" },
        fractured: { type: "boolean", description: "Fractured" },
        mirrored: { type: "boolean", description: "Mirrored" },
        non_mirrored: { type: "boolean", description: "Non-mirrored" },
        desecrated: { type: "boolean", description: "Desecrated" },
        sanctified: { type: "boolean", description: "Sanctified" },
        unrevealed: { type: "boolean", description: "Unrevealed" },
        exclude_locked_sockets: { type: "boolean", description: "No bound runes" },
        exclude_base_types: { type: "array", items: { type: "string" }, description: "Excluded bases" },
        indexed: { type: "string", description: "Listing age" },
        collapse: { type: "boolean", description: "Collapse seller" },
        sale_type: { type: "string", enum: ["any", "priced_with_info", "unpriced"], description: "Sale type" },
        max_price: { type: "string", description: "Max price" },
        status: { type: "string", description: "Status" },
        sort: {
          type: "string",
          enum: ["price_asc", "price_desc", "dps_desc", "pdps_desc", "edps_desc", "es_desc", "evasion_desc", "armour_desc", "weight_desc", "indexed_desc", "spirit_desc", "block_desc"],
          description: "Sort order",
        },
        live: { type: "boolean", description: "Live URL" },
      },
    },
  },
  {
    name: "poe2_trade_search",
    description:
      "Run a live PoE2 Trade2 search returning priced listings and URLs.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        base_type: { type: "string", description: "Base type" },
        unique_name: { type: "string", description: "Unique name" },
        category: { type: "string", description: "Category ID" },
        rarity: { type: "string", description: "Rarity" },
        min_ilvl: { type: "integer", description: "Min ilvl" },
        max_ilvl: { type: "integer", description: "Max ilvl" },
        max_level_req: { type: "integer", description: "Max req lvl" },
        min_quality: { type: "integer", description: "Min quality" },
        min_sockets: { type: "integer", description: "Min sockets" },
        min_rune_sockets: { type: "integer", description: "Min rune sockets" },
        min_total_augment_sockets: { type: "integer", description: "Min augment sockets" },
        min_dps: { type: "number", description: "Min DPS" },
        min_pdps: { type: "number", description: "Min pDPS" },
        min_edps: { type: "number", description: "Min eDPS" },
        min_armour: { type: "number", description: "Min armour" },
        min_evasion: { type: "number", description: "Min evasion" },
        min_es: { type: "number", description: "Min ES" },
        min_spirit: { type: "number", description: "Min spirit" },
        min_block: { type: "number", description: "Min block%" },
        min_ward: { type: "number", description: "Min ward" },
        min_charm_slots: { type: "integer", description: "Min charm slots" },
        open_prefixes: { type: "integer", description: "Open prefixes" },
        open_suffixes: { type: "integer", description: "Open suffixes" },
        open_affixes: { type: "integer", description: "Open affixes" },
        map_filters: TRADE2_MAP_FILTERS_SCHEMA_PROPERTY,
        stats: {
          type: "array",
          description: "AND stat filters",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
              fractured: { type: "boolean", description: "Fractured" },
              desecrated: { type: "boolean", description: "Desecrated" },
              implicit: { type: "boolean", description: "Implicit mod" },
            },
          },
        },
        any_stats: {
          type: "array",
          description: "OR stat filters",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        min_any_match: { type: "integer", description: "Min OR hits" },
        weighted_stats: {
          type: "array",
          description: "Weighted stats",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              weight: { type: "number", description: "Weight" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        min_weighted_sum: { type: "number", description: "Min weight sum" },
        weight_mode: { type: "string", enum: ["weight", "weight2"], description: "Weight mode" },
        exclude_stats: {
          type: "array",
          description: "NOT stat filters",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        corrupted: { type: "boolean", description: "Corrupted" },
        uncorrupted: { type: "boolean", description: "Uncorrupted" },
        twice_corrupted: { type: "boolean", description: "Twice corrupted" },
        fractured: { type: "boolean", description: "Fractured" },
        mirrored: { type: "boolean", description: "Mirrored" },
        non_mirrored: { type: "boolean", description: "Non-mirrored" },
        desecrated: { type: "boolean", description: "Desecrated" },
        sanctified: { type: "boolean", description: "Sanctified" },
        unrevealed: { type: "boolean", description: "Unrevealed" },
        exclude_locked_sockets: { type: "boolean", description: "No bound runes" },
        exclude_base_types: { type: "array", items: { type: "string" }, description: "Excluded bases" },
        indexed: { type: "string", description: "Listing age" },
        collapse: { type: "boolean", description: "Collapse seller" },
        sale_type: { type: "string", enum: ["any", "priced_with_info", "unpriced"], description: "Sale type" },
        max_price: { type: "string", description: "Max price" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Status" },
        sort: {
          type: "string",
          enum: ["price_asc", "price_desc", "dps_desc", "pdps_desc", "edps_desc", "es_desc", "evasion_desc", "armour_desc", "weight_desc", "indexed_desc", "spirit_desc", "block_desc"],
          description: "Sort order",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 10,
          description: "Max results",
        },
        max_wait_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 25000,
          description: "Rate-limit wait ms",
        },
        soft_timeout_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 25000,
          description: "Soft timeout ms",
        },
        drop_unresolved: {
          type: "boolean",
          description: "Drop bad stats",
        },
        zero_result_recovery: {
          type: "boolean",
          description: "Relax empty search",
        },
      },
    },
  },
  {
    name: "poe2_trade_bases",
    description:
      "Find PoE2 crafting bases with sweetspot ilvl and quality filters.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        base_type: { type: "string", description: "Base type" },
        category: { type: "string", description: "Category" },
        slot: { type: "string", description: "Gear slot" },
        target_ilvl: { type: "integer", description: "Target ilvl" },
        min_ilvl: { type: "integer", description: "Min ilvl" },
        max_ilvl: { type: "integer", description: "Max ilvl" },
        target_mods: { type: "array", items: { type: "string" }, description: "Target mods" },
        use_sweetspot: { type: "boolean", description: "Use sweetspot ilvl" },
        exceptional: { type: "boolean", description: "Exceptional base" },
        exceptional_mode: { type: "string", enum: ["sockets", "quality"], description: "Exceptional mode" },
        rarity: { type: "string", enum: ["nonunique", "normal", "magic", "rare"], description: "Rarity" },
        white_only: { type: "boolean", description: "Normal rarity only" },
        fractured_mod: { type: "string", description: "Fractured mod" },
        uncorrupted: { type: "boolean", description: "Uncorrupted" },
        non_mirrored: { type: "boolean", description: "Non-mirrored" },
        sanctified: { type: "boolean", description: "Sanctified" },
        min_quality: { type: "integer", description: "Min quality%" },
        min_rune_sockets: { type: "integer", description: "Min rune sockets" },
        min_charm_slots: { type: "integer", description: "Min charm slots" },
        min_armour: { type: "number", description: "Min armour" },
        min_evasion: { type: "number", description: "Min evasion" },
        min_es: { type: "number", description: "Min ES" },
        max_price: { type: "string", description: "Max price" },
        indexed: { type: "string", description: "Listing age" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Status" },
        sort: { type: "string", enum: ["price_asc", "price_desc", "es_desc", "evasion_desc", "armour_desc", "indexed_desc"], description: "Sort order" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Max results" },
        max_wait_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 25000,
          description: "Rate-limit wait ms",
        },
        execute: { type: "boolean", description: "Run live call" },
        live: { type: "boolean", description: "Live URL" },
      },
    },
  },
  {
    name: "poe2_trade_craft_snipe",
    description:
      "Snipe finish-me PoE2 rares with keeper mods and open affix slots.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        base_type: { type: "string", description: "Base type" },
        category: { type: "string", description: "Category" },
        slot: { type: "string", description: "Gear slot" },
        rarity: { type: "string", enum: ["rare", "magic", "nonunique"], description: "Rarity" },
        min_ilvl: { type: "integer", description: "Min ilvl" },
        keeper_mods: {
          type: "array",
          description: "Keeper mods",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
              fractured: { type: "boolean", description: "Fractured" },
            },
          },
        },
        optional_mods: {
          type: "array",
          description: "Bonus mods",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        min_optional_match: { type: "integer", description: "Min bonus hits" },
        fractured_mod: { type: "string", description: "Fractured mod" },
        open_prefixes: { type: "integer", description: "Open prefixes" },
        open_suffixes: { type: "integer", description: "Open suffixes" },
        open_affixes: { type: "integer", description: "Open affixes" },
        fractured: { type: "boolean", description: "Fractured" },
        desecrated: { type: "boolean", description: "Desecrated" },
        unrevealed: { type: "boolean", description: "Unrevealed" },
        uncorrupted: { type: "boolean", description: "Uncorrupted" },
        non_mirrored: { type: "boolean", description: "Non-mirrored" },
        sanctified: { type: "boolean", description: "Sanctified" },
        exclude_mods: {
          type: "array",
          description: "Excluded mods",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        min_dps: { type: "number", description: "Min DPS" },
        min_pdps: { type: "number", description: "Min pDPS" },
        min_es: { type: "number", description: "Min ES" },
        min_spirit: { type: "number", description: "Min spirit" },
        min_rune_sockets: { type: "integer", description: "Min rune sockets" },
        max_price: { type: "string", description: "Max price" },
        indexed: { type: "string", description: "Listing age" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Status" },
        sort: { type: "string", enum: ["price_asc", "price_desc", "dps_desc", "pdps_desc", "es_desc", "spirit_desc", "indexed_desc"], description: "Sort order" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Max results" },
        execute: { type: "boolean", description: "Run live call" },
        live: { type: "boolean", description: "Live URL" },
      },
    },
  },
  {
    name: "poe2_trade_craft_fix_snipe",
    description:
      "Snipe fixable PoE2 rares for Forgemark or Bloodvial repair.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        base_type: { type: "string", description: "Base type" },
        category: { type: "string", description: "Category" },
        slot: { type: "string", description: "Gear slot" },
        fix_method: { type: "string", enum: ["forgemark", "bloodvial", "any"], description: "Repair method" },
        forgemark_tier: { type: "string", enum: ["standard", "greater", "perfect"], description: "Forgemark tier" },
        min_ilvl: { type: "integer", description: "Min ilvl" },
        max_ilvl: { type: "integer", description: "Max ilvl" },
        keeper_mods: {
          type: "array",
          description: "Keeper mods",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        optional_mods: {
          type: "array",
          description: "Bonus mods",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        min_optional_match: { type: "integer", description: "Min bonus hits" },
        junk_mods: {
          type: "array",
          description: "Junk mods",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              text: { type: "string", description: "Input text" },
              min: { type: "number", description: "Min value" },
              max: { type: "number", description: "Max value" },
            },
          },
        },
        target_replacement_mods: { type: "array", items: { type: "string" }, description: "Replacement mods" },
        exclude_locked_sockets: { type: "boolean", description: "No bound runes" },
        exclude_base_types: { type: "array", items: { type: "string" }, description: "Excluded bases" },
        min_dps: { type: "number", description: "Min DPS" },
        min_pdps: { type: "number", description: "Min pDPS" },
        min_es: { type: "number", description: "Min ES" },
        min_spirit: { type: "number", description: "Min spirit" },
        min_rune_sockets: { type: "integer", description: "Min rune sockets" },
        max_price: { type: "string", description: "Max price" },
        indexed: { type: "string", description: "Listing age" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Status" },
        sort: { type: "string", description: "Sort order" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Max results" },
        execute: { type: "boolean", description: "Run live call" },
        live: { type: "boolean", description: "Live URL" },
      },
    },
  },
  {
    name: "poe2_bulk_craft",
    description:
      "Plan white-base bulk crafting EV with miss-resale break-even math.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        base_type: { type: "string", description: "Base type" },
        target_mods: { type: "array", items: { type: "string" }, description: "Target mods" },
        ilvl: { type: "integer", description: "Item level" },
        essence_name: { type: "string", description: "Essence name" },
        batch_size: { type: "integer", minimum: 1, maximum: 500, description: "Batch size" },
        league: { type: "string", description: "League" },
        ex_per_div: { type: "number", description: "Ex per div" },
        base_price_ex: { type: "number", description: "Base price (ex)" },
        essence_price_ex: { type: "number", description: "Essence price (ex)" },
        hit_resale_div: { type: "number", description: "Hit resale (div)" },
        miss_resale_ex: { type: "number", description: "Miss resale (ex)" },
        execute: { type: "boolean", description: "Run live call" },
      },
      required: ["base_type", "target_mods"],
    },
  },
  {
    name: "poe2_profit_craft",
    description:
      "Scan 12 meta PoE2 archetypes for profitable crafts via MDP EV.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        archetypes: {
          type: "array",
          items: { type: "string" },
          description: "Archetype ID filter",
        },
        max_bankroll_div: { type: "number", description: "Max bankroll (div)" },
        ex_per_div: { type: "number", description: "Ex per div" },
        execute: { type: "boolean", description: "Run live call" },
        resale_overrides: {
          type: "object",
          description: "Resale overrides",
        },
        sims: { type: "integer", minimum: 200, maximum: 2000, description: "Sim count" },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "Max results" },
      },
    },
  },
  {
    name: "poe2_trade_upgrade_search",
    description:
      "Find constraint-aware Trade2 gear upgrades from character stats.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        slot: {
          type: "string",
          enum: ["ring", "belt", "boots", "gloves", "helmet", "body_armour", "amulet", "bow", "quiver"],
          description: "Gear slot",
        },
        league: { type: "string", description: "League" },
        budget_div: { type: "number", description: "Budget (div)" },
        character: {
          type: "object",
          description:
            "Character",
        },
        current_item: {
          description:
            "Equipped item",
        },
        base_type: {
          type: "string",
          description: "Base type",
        },
        defence_profile: {
          type: "string",
          enum: ["armour", "evasion", "es", "armour_evasion", "armour_es", "evasion_es", "armour_evasion_es", "any"],
          description:
            "Defence profile",
        },
        preferences: {
          type: "object",
          description:
            "Filter opts (min_rarity, min_move_speed, dry_run)",
        },
        strict_constraints: {
          type: "boolean",
          description: "Hard-reject misses",
        },
        dual_pass: {
          type: "boolean",
          description: "Run power pass",
        },
        max_req_level: {
          type: "integer",
          description: "Max req lvl",
        },
        exclude_bases: {
          type: "array",
          items: { type: "string" },
          description: "Excluded bases",
        },
        exclude_mods: {
          type: "array",
          items: { type: "string" },
          description: "Excluded mods",
        },
        zero_dead_mods: {
          type: "boolean",
          description: "Reject dead mods",
        },
        swappable_rune_sockets: {
          type: "integer",
          description: "Free rune sockets",
        },
        resist_overcap: {
          type: "object",
          description: "Resist overcaps",
          properties: {
            fire: { type: "number", description: "Fire overcap%" },
            cold: { type: "number", description: "Cold overcap%" },
            lightning: { type: "number", description: "Lightning overcap%" },
            chaos: { type: "number", description: "Chaos overcap%" },
          },
        },
      },
      required: ["slot", "budget_div"],
    },
  },
  {
    name: "poe2_meta_snapshot",
    description:
      "Save, ingest, query, or compare local poe.ninja peer snapshots.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["save", "get", "compare", "list", "ingest", "peers"], description: "Action" },
        slug: { type: "string", description: "Snapshot slug" },
        cache_dir: { type: "string", description: "Cache dir" },
        league: { type: "string", description: "League" },
        class: { type: "string", description: "Base class" },
        ascendancy: { type: "string", description: "Ascendancy" },
        skill: { type: "string", description: "Main skill" },
        level_min: { type: "integer", description: "Min level" },
        level_max: { type: "integer", description: "Max level" },
        excluded_items: { type: "array", items: { type: "string" }, description: "Excluded items" },
        peers: {
          type: "array",
          description: "Peer builds",
          items: { type: "object" },
        },
        ninja_characters: {
          description: "poe.ninja JSON",
        },
        code_or_xml: {
          type: "string",
          description: "PoB2 code/XML/URL/path",
        },
        fetch_live: { type: "boolean", description: "Fetch live peers" },
        refresh: { type: "boolean", description: "Force refresh" },
        min_peers: { type: "integer", description: "Min cached peers" },
        limit: { type: "integer", description: "Max results" },
        ttl_hours: { type: "number", description: "TTL hours" },
        mine: { type: "object", description: "Your build" },
      },
      required: ["action"],
    },
  },
  {
    name: "poe2_jewel_recommend",
    description:
      "Audit equipped jewels and recommend PoE2 1.0 jewel upgrades.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        ascendancy: { type: "string", description: "Ascendancy" },
        skill: { type: "string", description: "Main skill" },
        damage_focus: { type: "string", description: "Damage focus" },
        focus: { type: "string", enum: ["dps", "ehp", "balanced"], description: "Ranking focus" },
        budget_div: { type: "number", description: "Budget (div)" },
        league: { type: "string", description: "League" },
        target_node_id: { type: "integer", description: "Jewel socket ID" },
        limit: { type: "integer", description: "Max results" },
        execute: { type: "boolean", description: "Run live call" },
        live_prices: { type: "boolean", description: "Use live prices" },
      },
    },
  },
  {
    name: "poe2_trade_upgrade",
    description:
      "Find PoB2-aware single-slot weighted Trade2 gear upgrades.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        pob_code: { type: "string", description: "code_or_xml alias" },
        pob_file: { type: "string", description: "code_or_xml alias" },
        slot: {
          type: "string",
          description: "Gear slot",
        },
        budget_div: { type: "number", description: "Budget (div)" },
        max_price: { type: "string", description: "Max price" },
        preset: {
          type: "string",
          enum: ["bow", "quiver", "subterfuge_helm", "spirit_hybrid_chest", "attack_ring", "amulet", "charm_belt", "jewel"],
          description: "Preset",
        },
        defence_profile: {
          type: "string",
          enum: ["armour", "evasion", "es", "armour_evasion", "armour_es", "evasion_es", "armour_evasion_es", "any"],
          description: "Defence profile",
        },
        league: { type: "string", description: "League" },
        include_resists: { type: "boolean", description: "Keep resist floors" },
        include_attributes: { type: "boolean", description: "Keep attr floors" },
        preserve_baseline: { type: "boolean", description: "Keep item baseline" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"], description: "Status" },
        rarity: { type: "string", enum: ["normal", "magic", "rare", "unique", "nonunique"], description: "Rarity" },
        sort: { type: "string", enum: ["weight_desc", "price_asc", "es_desc", "dps_desc", "spirit_desc", "indexed_desc"], description: "Sort order" },
        limit: { type: "integer", minimum: 1, maximum: 10, description: "Max results" },
        execute: { type: "boolean", description: "Run live call" },
        live: { type: "boolean", description: "Live URL" },
      },
      required: ["slot"],
    },
  },
  {
    name: "poe2_trade_exchange",
    description: "Build an offline PoE2 Currency Exchange bulk trade URL for currency pairs.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        want: { type: "array", items: { type: "string" }, description: "Currency to buy" },
        have: { type: "array", items: { type: "string" }, description: "Currency to pay" },
        min_stock: { type: "integer", description: "Min stock" },
      },
      required: ["want", "have"],
    },
  },
  {
    name: "poe2_econ_arbitrage",
    description: "Scan Currency Exchange bid-ask spreads and rank arbitrage by ex per 10k Gold.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        quotes: {
          type: "array",
          description: "Bid/ask quotes",
          items: {
            type: "object",
            properties: {
              pair: { type: "string", description: "Pair label" },
              base: { type: "string", description: "Base currency" },
              quote: { type: "string", description: "Quote currency" },
              bidEx: { type: "number", description: "Bid (ex)" },
              askEx: { type: "number", description: "Ask (ex)" },
              volume24h: { type: "number", description: "24h volume" },
              goldFeePerUnit: { type: "number", description: "Gold fee/unit" },
            },
          },
        },
        min_spread_pct: { type: "number", description: "Min spread%" },
        default_gold_fee: { type: "integer", description: "Fallback gold fee" },
        limit: { type: "integer", description: "Max results" },
      },
    },
  },
  {
    name: "poe2_price_item",
    description:
      "Price a PoE2 item via live Trade2 comps or labelled heuristic.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Ctrl+C item text" },
        league: { type: "string", description: "League" },
        league_stage: { type: "string", enum: ["day1_3", "week1_2", "mid_late"], description: "League stage" },
        divine_in_exalted: { type: "number", description: "Ex per div" },
        chaos_per_divine: { type: "number", description: "Chaos per div" },
        live_comps: { type: "boolean", description: "Use live comps" },
        allow_heuristic_guess: {
          type: "boolean",
          description:
            "Allow heuristic guess (default false)",
        },
        meta_context: {
          type: "object",
          description: "Meta context",
        },
      },
      required: ["item_text"],
    },
  },
  {
    name: "poe2_commander_plan",
    description:
      "Plan 1.0 NPC Commander dispatch via provisional heuristic ROI model.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        waystone_tier: { type: "integer", minimum: 1, maximum: 16, description: "Waystone tier" },
        waystone_mods: { type: "integer", minimum: 0, maximum: 8, description: "Explicit mod count" },
        has_lethal_hazards: { type: "boolean", description: "Has lethal hazards" },
        tablet_count: { type: "integer", minimum: 0, maximum: 3, description: "Tablet count" },
        input_cost_ex: { type: "number", description: "Input cost (ex)" },
        commander_power: { type: "integer", minimum: 1, maximum: 100, description: "Commander power" },
        troop_tier: {
          type: "string",
          enum: ["standard", "veteran", "elite"],
          description: "Troop tier",
        },
        offline_hours: { type: "number", minimum: 1, maximum: 24, description: "Offline hours" },
        commanders: { type: "integer", minimum: 1, maximum: 3, description: "Commanders" },
        stage: { type: "string", enum: ["day1_3", "week1_2", "mid_late"], description: "League stage" },
      },
      required: ["waystone_tier", "input_cost_ex"],
    },
  },
  {
    name: "poe2_pob_roadmap",
    description:
      "Solve multi-slot Pareto upgrade bundles across div budget tiers.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        baseline: { type: "object", description: "Char baseline" },
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        candidates: { type: "array", items: { type: "object" }, description: "Candidate items" },
        budget_div: { type: "number", description: "Budget (div)" },
        ele_cap: { type: "number", description: "Ele res cap%" },
        ehp_weight: { type: "number", description: "EHP weight" },
        beam_width: { type: "integer", description: "Beam width" },
        goal: {
          type: "string",
          enum: ["balanced", "bossing", "mapping", "mf_rarity"],
          description: "Ranking goal",
        },
        objective_weights: {
          type: "object",
          description: "Goal weights",
          properties: {
            dps: { type: "number", description: "DPS weight" },
            ehp: { type: "number", description: "EHP weight" },
            rarity: { type: "number", description: "Rarity" },
            move_speed: { type: "number", description: "Move speed weight" },
            chaos_res: { type: "number", description: "Chaos res%" },
          },
        },
      },
    },
  },
  {
    name: "poe2_meta_live",
    description:
      "Fetch live poe.ninja PoE2 ascendancy shares and top builds.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        mode: { type: "string", description: "Mode" },
        ascendancy: { type: "string", description: "Ascendancy" },
        skill: { type: "string", description: "Main skill" },
        min_level: { type: "integer", description: "Min level" },
        max_level: { type: "integer", description: "Max char level" },
        include_top_builds: { type: "boolean", description: "Include top builds" },
      },
    },
  },
  {
    name: "poe2_prices_live",
    description:
      "Fetch live poe2scout PoE2 currency, omen, and unique prices.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        category: { type: "string", description: "Category" },
        kind: { type: "string", description: "Kind" },
        categories: { type: "array", items: { type: "string" }, description: "Category list" },
        query: { type: "string", description: "Search query" },
        limit: { type: "integer", minimum: 1, maximum: 500, description: "Max results" },
      },
    },
  },
  {
    name: "poe2_hype_scan",
    description:
      "Scan Reddit, YouTube feeds, and transcripts for PoE2 build hype.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        subreddit: { type: "string", description: "Subreddit" },
        transcript_dir: { type: "string", description: "Transcript dir" },
        include_reddit: { type: "boolean", description: "Include Reddit" },
        include_creators: { type: "boolean", description: "Include creators" },
        days: { type: "integer", description: "Lookback days" },
        limit: { type: "integer", description: "Max results" },
      },
    },
  },
  {
    name: "poe2_creator_pulse",
    description:
      "Scan YouTube RSS feeds for PoE2 creator uploads and velocity.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        creators: { type: "array", items: { type: "string" }, description: "Creator filter" },
        days: { type: "integer", description: "Lookback days" },
        max_creators: { type: "integer", description: "Max creators" },
        limit: { type: "integer", description: "Max results" },
        include_all_patches: { type: "boolean", description: "Include old patches" },
      },
    },
  },
  {
    name: "poe2_build_guides",
    description:
      "Search indexed PoE2 1.0 builds and live creator guide links.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query" },
        ascendancy: { type: "string", description: "Ascendancy" },
        creators: { type: "array", items: { type: "string" }, description: "Creator filter" },
        days: { type: "integer", description: "Lookback days" },
        require_pob: { type: "boolean", description: "Require PoB link" },
        offline: { type: "boolean", description: "Offline only" },
        limit: { type: "integer", description: "Max results" },
      },
    },
  },
  {
    name: "poe2_creators_manage",
    description:
      "List, add, remove, or discover tracked PoE2 creator RSS feeds.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "add", "remove", "discover"], description: "Action" },
        name: { type: "string", description: "Name" },
        youtube: { type: "string", description: "YouTube handle/URL" },
        channel_id: { type: "string", description: "Channel ID (UC...)" },
        feed_url: { type: "string", description: "RSS feed URL" },
        focus: { type: "string", description: "Ranking focus" },
        guide_sites: { type: "array", items: { type: "string" }, description: "Guide domains" },
        query: { type: "string", description: "Search query" },
        subreddit: { type: "string", description: "Subreddit" },
        limit: { type: "integer", description: "Max results" },
      },
      required: ["action"],
    },
  },
  {
    name: "poe2_check_copy",
    description:
      "Lint PoE2 copy against player-natural glossary rules.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Input text" },
      },
      required: ["text"],
    },
  },
  {
    name: "poe2_report_outcome",
    description:
      "Report a confirmed PoE2 item sale to calibrate pricing models.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Ctrl+C item text" },
        sold_price: { type: "string", description: "Sold price" },
        league: { type: "string", description: "League" },
        league_stage: {
          type: "string",
          enum: ["day1_3", "week1_2", "mid_late"],
          description: "League stage",
        },
        divine_in_exalted: { type: "number", description: "Ex per div" },
        notes: { type: "string", description: "Notes" },
        dry_run: { type: "boolean", description: "Preview only" },
      },
      required: ["item_text", "sold_price"],
    },
  },
  {
    name: "poe2_import_build_file",
    description:
      "Parse and optionally save PoE2 .build JSON files or .zip bundles.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path" },
        build_json: { type: "string", description: ".build JSON" },
        zip_base64: { type: "string", description: "Base64 .zip" },
        bundle_name: { type: "string", description: "Bundle title" },
        save: { type: "boolean", description: "Save locally" },
      },
    },
  },
  {
    name: "poe2_filter_audit",
    description:
      "Audit a PoE2 .filter file for hidden valuables and clutter.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        filter_text: { type: "string", description: ".filter text or path" },
        strictness: {
          type: "string",
          enum: ["mapping", "juiced", "uber_juiced"],
          description: "Filter strictness",
        },
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        league: { type: "string", description: "League" },
        simulate_items: { type: "array", items: { type: "string" }, description: "Items to test" },
      },
      required: ["filter_text"],
    },
  },
  {
    name: "poe2_filter_patch",
    description:
      "Deterministically patch a PoE2 .filter to unhide bases or tiers.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        filter_text: { type: "string", description: ".filter text or path" },
        unhide_basetypes: { type: "array", items: { type: "string" }, description: "BaseTypes to unhide" },
        unhide_unidentified_tiers: {
          type: "array",
          description: "Unid tiers to show",
          items: {
            type: "object",
            properties: {
              rarity: { type: "string", enum: ["Magic", "Rare"], description: "Rarity" },
              min_tier: { type: "integer", description: "Min tier" },
              base_tier: { type: "string", enum: ["a", "b", "j", "all"], description: "Base tier" },
            },
            required: ["rarity", "min_tier"],
          },
        },
        rescue_crafting_bases: {
          type: "object",
          description: "Rescue base rule",
          properties: {
            min_ilvl: { type: "integer", description: "Min ilvl" },
            max_rarity: { type: "string", enum: ["Normal", "Magic", "Rare"], description: "Max rarity" },
            base_types: { type: "array", items: { type: "string" }, description: "BaseTypes" },
          },
          required: ["base_types"],
        },
        show_splinters: { type: "array", items: { type: "string" }, description: "Unhide splinters" },
        run_audit: { type: "boolean", description: "Audit patched output" },
      },
      required: ["filter_text"],
    },
  },
  {
    name: "poe2_price_batch",
    description:
      "Bulk price-check up to 25 pasted PoE2 items with Trade2 comps.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        items: {
          type: "array",
          items: { type: "string" },
          description: "Ctrl+C item texts",
        },
        league: { type: "string", description: "League" },
        live_comps: { type: "boolean", description: "Use live comps" },
        allow_heuristic_guess: {
          type: "boolean",
          description:
            "Allow heuristic guess (default false)",
        },
        highlight_min_div: { type: "number", description: "Highlight min div" },
        max_items: { type: "number", description: "Max items" },
        max_wait_ms: {
          type: "integer",
          minimum: 1000,
          maximum: 25000,
          description: "Rate-limit wait ms",
        },
      },
      required: ["items"],
    },
  },
  {
    name: "poe2_submit_feedback",
    description:
      "Send a sanitized bug, wrong-data, or feature report to maintainers.",
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        kind: {
          type: "string",
          enum: ["bug", "feature", "wrong_data"],
          description: "Kind",
        },
        title: { type: "string", description: "Title" },
        description: { type: "string", description: "Details" },
        tool_name: { type: "string", description: "Tool name" },
        repro_summary: { type: "string", description: "Repro summary" },
        dry_run: { type: "boolean", description: "Preview only" },
      },
      required: ["kind", "title", "description"],
    },
  },
  {
    name: "poe2_memory",
    description:
      "Manage local PoE2 player profile, notes, crafts, and upgrades.",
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
          description: "Action",
        },
        profile: {
          type: "object",
          description: "Profile fields",
        },
        character: {
          type: "string",
          description: "Character",
        },
        category: {
          type: "string",
          enum: ["goal", "preference", "gear", "craft", "farm", "general"],
          description: "Category",
        },
        text: { type: "string", description: "Input text" },
        tags: { type: "array", items: { type: "string" }, description: "Tags" },
        id: { type: "string", description: "ID" },
        query: { type: "string", description: "Search query" },
        limit: { type: "number", description: "Max results" },
        scope: { type: "string", enum: ["all", "profile", "notes"], description: "Reset scope" },
        confirm: { type: "boolean", description: "Confirm action" },
        status: {
          type: "string",
          enum: ["active", "completed", "abandoned", "archived"],
          description: "Status",
        },
        provenance: {
          type: "string",
          enum: ["user_stated", "client_log", "pob_sync", "overlay_equip"],
          description: "Entry source",
        },
        include_archived: {
          type: "boolean",
          description: "Include archived",
        },
        base: {
          type: "string",
          description: "Base/class",
        },
        ilvl: {
          type: "number",
          description: "Item level",
        },
        target_mods: {
          type: "array",
          items: { type: "string" },
          description: "Target mods",
        },
        spent_div: {
          type: "number",
          description: "Total spent (div)",
        },
        add_spent_div: {
          type: "number",
          description: "Added spend (div)",
        },
        bailout_div: {
          type: ["number", "null"],
          description: "Bailout (div)",
        },
        notes: {
          type: "string",
          description: "Notes",
        },
        slot: {
          type: "string",
          description: "Gear slot",
        },
        item_summary: {
          type: "string",
          description: "Item summary",
        },
        price_div: {
          type: "number",
          description: "Price paid (div)",
        },
        dps_delta_pct: {
          type: "number",
          description: "DPS delta%",
        },
        ehp_delta_pct: {
          type: "number",
          description: "EHP delta%",
        },
        strip_paths: {
          type: "boolean",
          description: "Strip local paths",
        },
        snapshot: {
          type: ["object", "string"],
          description: "Memory snapshot",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "poe2_ninja_builds",
    description:
      "Query the local indexed poe.ninja SQLite build database.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "League" },
        ascendancy: { type: "string", description: "Ascendancy" },
        main_skill: { type: "string", description: "Main skill" },
        include_uniques: {
          type: "array",
          items: { type: "string" },
          description: "Required uniques",
        },
        exclude_terms: {
          type: "array",
          items: { type: "string" },
          description: "Excluded terms",
        },
        min_dps: { type: "number", description: "Min DPS" },
        min_ehp: { type: "number", description: "Min EHP" },
        min_level: { type: "integer", description: "Min level" },
        preset: {
          type: "string",
          enum: ["sleeper", "dps", "tanky", "fast"],
          description: "Preset",
        },
        limit: { type: "integer", description: "Max results" },
        sync: { type: "boolean", description: "Sync DB first" },
        db_path: { type: "string", description: "SQLite path" },
      },
    },
  },
  {
    name: "poe2_pob_patch_impact",
    description:
      "Scan a PoB2 build for PoE2 1.0.1 patch changes and removals.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        pob_code: { type: "string", description: "code_or_xml alias" },
        pob_file: { type: "string", description: "code_or_xml alias" },
        build: { type: "object", description: "Parsed PoB2 build" },
        patch: { type: "string", description: "Patch label" },
      },
    },
  },
  {
    name: "poe2_map_clear",
    description:
      "Simulate PoE2 Waystone clear safety, TTK, and lethal mod flags.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        pob_code: { type: "string", description: "code_or_xml alias" },
        pob_file: { type: "string", description: "code_or_xml alias" },
        build: { type: "object", description: "Parsed PoB2 build" },
        waystone_text: { type: "string", description: "Waystone text/path" },
        tier: { type: "integer", description: "Waystone tier" },
        mods: {
          type: "array",
          items: { type: "string" },
          description: "Extra mods",
        },
        tablet_count: { type: "integer", description: "Tablet count" },
        hardcore: { type: "boolean", description: "Hardcore rules" },
      },
    },
  },
  {
    name: "poe2_explain_calc",
    description:
      "Break down a PoB2 stat from gear, rune, jewel, and quest sources.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        pob_code: { type: "string", description: "code_or_xml alias" },
        pob_file: { type: "string", description: "code_or_xml alias" },
        build: { type: "object", description: "Parsed PoB2 build" },
        stat: { type: "string", description: "Stat name" },
      },
      required: ["stat"],
    },
  },
  {
    name: "poe2_trade_joint_cart",
    description:
      "Optimize multi-slot upgrade carts within a div budget and caps.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        pob_code: { type: "string", description: "code_or_xml alias" },
        pob_file: { type: "string", description: "code_or_xml alias" },
        build: { type: "object", description: "Parsed PoB2 build" },
        candidates_by_slot: {
          type: "object",
          description: "Candidates by slot",
        },
        budget_div: { type: "number", description: "Budget (div)" },
        ex_per_div: { type: "number", description: "Ex per div" },
        goal: {
          type: "string",
          enum: ["balanced", "dps", "ehp", "mf_rarity"],
          description: "Ranking goal",
        },
        max_carts: { type: "integer", description: "Max carts" },
        include_unpriced: { type: "boolean", description: "Include unpriced" },
      },
      required: ["candidates_by_slot", "budget_div"],
    },
  },
  {
    name: "poe2_trade_semi_finished",
    description:
      "Compare finished Trade2 listings vs semi-finished craft EV.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        finished_listings: {
          type: "array",
          description: "Finished listings",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              label: { type: "string", description: "Label" },
              priceEx: { type: "number", description: "Price (ex)" },
              url: { type: "string", description: "Listing URL" },
            },
          },
        },
        semi_finished_listings: {
          type: "array",
          description: "Semi-finished items",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "ID" },
              label: { type: "string", description: "Label" },
              priceEx: { type: "number", description: "Price (ex)" },
              rawText: { type: "string", description: "Ctrl+C item text" },
              url: { type: "string", description: "Listing URL" },
            },
          },
        },
        targets: {
          type: "array",
          items: { type: "string" },
          description: "Target mods",
        },
        ex_per_div: { type: "number", description: "Ex per div" },
        prices: { type: "object", description: "Price overrides (ex)" },
        max_results: { type: "integer", description: "Max results" },
      },
      required: ["finished_listings", "semi_finished_listings", "targets"],
    },
  },
  {
    name: "poe2_filter_generate",
    description:
      "Generate a clean-room PoE2 1.0.1 .filter with theme and guards.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        strictness: {
          type: "string",
          enum: ["regular", "semi_strict", "strict", "very_strict", "uber_strict"],
          description: "Filter strictness",
        },
        theme: {
          type: "string",
          enum: ["obsidian_gold", "arcane_violet", "crimson_iron", "clean_minimal", "colorblind_safe"],
          description: "Color theme",
        },
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        pob_code: { type: "string", description: "code_or_xml alias" },
        pob_file: { type: "string", description: "code_or_xml alias" },
        build: { type: "object", description: "Parsed PoB2 build" },
        extra_priority_bases: {
          type: "array",
          items: { type: "string" },
          description: "Extra priority bases",
        },
        show_exceptional: { type: "boolean", description: "Show Exceptional" },
        min_waystone_tier: { type: "integer", description: "Min Waystone tier" },
        include_inflation_guard: { type: "boolean", description: "Guard 1.0.1 valuables" },
        gfn_safe: { type: "boolean", description: "GFN-safe output" },
        compact: { type: "boolean", description: "Compact output" },
        gfn_sound_mode: { type: "string", enum: ["optional", "builtin"], description: "GFN sound mode" },
      },
    },
  },
  {
    name: "poe2_filter_restyle",
    description:
      "Heal removed bases and restyle an existing PoE2 .filter file.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    inputSchema: {
      type: "object",
      properties: {
        filter_text: { type: "string", description: ".filter text or path" },
        theme: {
          type: "string",
          enum: ["obsidian_gold", "arcane_violet", "crimson_iron", "clean_minimal", "colorblind_safe"],
          description: "Color theme",
        },
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        code_or_url: { type: "string", description: "code_or_xml alias" },
        pob_code: { type: "string", description: "code_or_xml alias" },
        pob_file: { type: "string", description: "code_or_xml alias" },
        build: { type: "object", description: "Parsed PoB2 build" },
        heal_deprecated: { type: "boolean", description: "Heal removed bases" },
        fix_grammar: { type: "boolean", description: "Fix filter grammar" },
        inject_build_bases: { type: "boolean", description: "Highlight PoB bases" },
        extra_hide_below_ex: { type: "number", description: "Hide below (ex)" },
        gfn_safe: { type: "boolean", description: "GFN-safe output" },
        compact: { type: "boolean", description: "Compact output" },
        gfn_sound_mode: { type: "string", enum: ["optional", "builtin"], description: "GFN sound mode" },
      },
      required: ["filter_text"],
    },
  },
  {
    name: "poe2_client_log",
    description:
      "Parse a PoE2 Client.txt log into recent events and session state.",
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Input text" },
        path: { type: "string", description: "File path" },
        max_recent: { type: "integer", description: "Max events" },
      },
      required: [],
    },
  },
  {
    name: "poe2_entity",
    description: "Look up PoE2 1.0 entities, keywords, mods, areas, boss skills, or synergies.",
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
          enum: [
            "base",
            "unique",
            "gem",
            "mod",
            "ascendancy",
            "monster",
            "boss",
            "spectre",
            "vaal_enchant",
            "keyword",
            "extended_mod",
            "world_area",
            "boss_skill",
            "synergy",
            "all",
          ],
          description: "Entity kind",
        },
        query: {
          type: "string",
          description: "Search query",
        },
        ilvl: {
          type: "integer",
          minimum: 1,
          description: "Item level",
        },
        side: {
          type: "string",
          enum: ["prefix", "suffix", "all"],
          description: "Affix side",
        },
        influence: {
          type: "string",
          enum: ["all", "base", "desecrated", "kurgal", "amanamu", "ulaman"],
          description: "Influence/lineage",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 200,
          description: "Max results",
        },
        base_type: {
          type: "string",
          description: "Base type",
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
            const enriched: Record<string, unknown> = { ...(local as object) };
            const extraResults: typeof local.results = [];
            const qLower = query.toLowerCase();

            // 1. Ascendancy notables enrichment
            const hasAscNotables = local.results.some(
              (r) =>
                /\bnotables?\b/i.test(r.topic) && /\bascendanc/i.test(r.topic) ||
                /\bgathering winds|endless munitions|mirage deadeye|bullseye|called shots\b/i.test(
                  `${r.summary} ${r.rules.join(" ")}`,
                ),
            );
            if (!hasAscNotables && /\bascendanc(?:y|ies)\b|\bnotables?\b/i.test(qLower)) {
              const asc = lookupAscendancySmart(query);
              if (asc.ascendancy || asc.matchedNotables.length > 0) {
                enriched.ascendancy = asc;
                const ascName = asc.ascendancy?.name ?? asc.matches[0] ?? "Ascendancy";
                const notableLines = asc.matchedNotables.map(
                  (n) => `${n.node.name}: ${n.node.stats.join("; ")}`,
                );
                extraResults.push({
                  id: `gamedb-ascendancy-${ascName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
                  topic: `${ascName} Ascendancy Notables`,
                  category: "classes",
                  patch: "1.0.0",
                  summary: `${ascName} has ${asc.ascendancy?.notables.length ?? notableLines.length} ascendancy notables.`,
                  rules: notableLines.slice(0, 16),
                  poe1Traps: [],
                  keywords: [ascName.toLowerCase(), "ascendancy", "notables"],
                  sources: ["bundled:data/gamedb-1.0.json.gz"],
                });
              }
            }

            // 2. Bind Spectre Spirit cost enrichment
            if (/\bspectres?\b/i.test(qLower)) {
              const spectres = searchSpectresSmart(query, 10);
              if (spectres.length > 0) {
                const formatted = spectres.map((s) => ({
                  ...s,
                  spirit: `${s.spiritCost} Spirit`,
                }));
                enriched.spectres = formatted;
                extraResults.push({
                  id: "gamedb-spectre-spirit-costs",
                  topic: "Bind Spectre Spirit Reservation Costs",
                  category: "skills",
                  patch: "1.0.0",
                  summary: `Exact Bind Spectre Spirit costs for ${formatted.length} matching monsters (lower costs first).`,
                  rules: formatted.map((s) => `${s.name}: ${s.spiritCost} Spirit`),
                  poe1Traps: [],
                  keywords: ["bind spectre", "spectre", "spirit"],
                  sources: ["bundled:data/gamedb-1.0.json.gz"],
                });
              }
            }

            // 3. Vaal corrupted enchant pool enrichment
            if (/\bvaal\b/i.test(qLower) && /\b(?:enchant|enchants|enchantment|enchantments|corrupt|corrupted|implicit|implicits|pool)\b/i.test(qLower)) {
              const vaalPool = searchVaalEnchantsSmart(query, 15);
              if (vaalPool.results.length > 0) {
                const slotLabel = vaalPool.resolvedSlot ?? (query.trim() || "all slots");
                enriched.vaal_enchants = {
                  ...vaalPool,
                  summary: `${slotLabel} Vaal corrupted enchant / implicit pool (${vaalPool.results.length} weighted entries shown).`,
                };
                extraResults.push({
                  id: `gamedb-vaal-enchants-${slotLabel.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
                  topic: `${slotLabel} Vaal Corrupted Enchant Pool`,
                  category: "crafting",
                  patch: "1.0.0",
                  summary: `${slotLabel} Vaal corrupted enchant/implicit pool (${vaalPool.results.length} weighted entries shown).`,
                  rules: vaalPool.results.map(
                    (m) => (m.weight !== undefined ? `[w=${m.weight}] ${m.mod}` : m.mod),
                  ),
                  poe1Traps: [],
                  keywords: ["vaal", "corrupted", "enchant", "implicit", slotLabel.toLowerCase()],
                  sources: ["bundled:data/gamedb-1.0.json.gz"],
                });
              }
            }

            // 4. Standalone shortest passive tree path enrichment
            const pathMatch = query.match(
              /\b(?:shortest\s+)?(?:passive\s+(?:tree\s+)?)?(?:path|route)\s+(?:from\s+)?([a-z0-9' -]+?)\s+to\s+([a-z0-9' -]+?)\s*[?.!]*$/i,
            );
            if (pathMatch && pathMatch[1] && pathMatch[2]) {
              const from = pathMatch[1].trim();
              const to = pathMatch[2].trim();
              try {
                const pathRes = findShortestPassivePath({ from, to });
                enriched.passive_path = {
                  ...pathRes,
                  hops: pathRes.hop_count,
                  summary: `Shortest path from ${pathRes.from.name} to ${pathRes.to.name}: ${pathRes.point_count} passive points (${pathRes.hop_count} hops).`,
                };
                extraResults.push({
                  id: `treepath-${pathRes.from.id}-${pathRes.to.id}`,
                  topic: `Shortest Passive Tree Path: ${from} to ${to}`,
                  category: "tree",
                  patch: "1.0.0",
                  summary: `Shortest path from ${from} (${pathRes.from.id}) to ${to} (${pathRes.to.id}) is ${pathRes.point_count} passive points (${pathRes.hop_count} hops).`,
                  rules: [pathRes.path.map((n) => `${n.name} (${n.id})`).join(" -> ")],
                  poe1Traps: [],
                  keywords: ["passive path", "shortest path", from.toLowerCase(), to.toLowerCase()],
                  sources: ["bundled:data/tree-1.0.json.gz"],
                });
              } catch {
                // ignore non-resolvable path queries in general knowledge search
              }
            }

            const trailingResults: typeof local.results = [];
            // 5. Thin/empty fallback: official PoE2 keywords & cross-table GameDB synergy search
            if (local.results.length + extraResults.length < 2) {
              const cleanedKw = query
                .replace(/^(?:what\s+(?:is|does|are)|how\s+(?:does|do|is)|explain|define)\s+/i, "")
                .replace(/\s+(?:work|mean|do|in\s+poe2|in\s+path\s+of\s+exile\s+2)?\s*[?.!]*$/i, "")
                .trim();
              const kwLookup = lookupKeyword(query, { limit: 3 });
              const kwRes =
                kwLookup.keyword || !cleanedKw || cleanedKw.split(/\s+/).length > 4 || cleanedKw.length < 3
                  ? kwLookup
                  : lookupKeyword(cleanedKw, { limit: 3 });
              if (kwRes.keyword) {
                enriched.keyword = kwRes.keyword;
                enriched.keywords = kwRes.matches;
                trailingResults.push({
                  id: `gamedb-keyword-${kwRes.keyword.id.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
                  topic: `${kwRes.keyword.name} (Official PoE2 Keyword)`,
                  category: "mechanics",
                  patch: "1.0.1",
                  summary: kwRes.keyword.description,
                  rules: kwRes.matches.slice(0, 3).map((m) => `${m.name}: ${m.description}`),
                  poe1Traps: [],
                  keywords: [kwRes.keyword.name.toLowerCase(), kwRes.keyword.id.toLowerCase(), "keyword"],
                  sources: ["bundled:data/gamedb-1.0.json.gz"],
                });
              }

              const synQuery = kwRes.keyword ? kwRes.keyword.name : cleanedKw && cleanedKw.length >= 3 && cleanedKw.split(/\s+/).length <= 3 ? cleanedKw : query.trim();
              const syn = searchGameDb(synQuery, { limit: 3 });
              if (syn.totalMatches > 0) {
                enriched.synergy = syn;
                const synLines: string[] = [];
                if (syn.ascendancies.length > 0) {
                  synLines.push(
                    `Ascendancies: ${syn.ascendancies.map((a) => (a.node ? `${a.ascendancy} (${a.node.name})` : a.ascendancy)).join(", ")}`,
                  );
                }
                if (syn.gems.length > 0) synLines.push(`Gems: ${syn.gems.map((g) => g.name).join(", ")}`);
                if (syn.spectres.length > 0) {
                  synLines.push(`Spectres: ${syn.spectres.map((s) => `${s.name} (${s.spiritCost} Spirit)`).join(", ")}`);
                }
                if (syn.mods_extended.length > 0) {
                  synLines.push(
                    `Extended mods: ${syn.mods_extended.map((m) => `[${m.source}] ${m.name || m.text}`).join("; ")}`,
                  );
                }
                if (syn.vaal_enchants.length > 0) {
                  synLines.push(`Vaal enchants: ${syn.vaal_enchants.map((v) => v.mod).join("; ")}`);
                }
                if (syn.anoints.length > 0) {
                  synLines.push(`Anoints: ${syn.anoints.map((a) => `${a.name} (${a.emotionsShort.join("/")})`).join(", ")}`);
                }
                if (syn.boss_skills.length > 0) {
                  synLines.push(`Boss skills: ${syn.boss_skills.map((b) => b.name).join(", ")}`);
                }
                if (synLines.length > 0) {
                  trailingResults.push({
                    id: `gamedb-synergy-${synQuery.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
                    topic: `Cross-Table Synergies: ${synQuery}`,
                    category: "mechanics",
                    patch: "1.0.1",
                    summary: `Found ${syn.totalMatches} GameDB entries matching "${synQuery}" across tables.`,
                    rules: synLines,
                    poe1Traps: [],
                    keywords: [synQuery.toLowerCase(), "synergy", "gamedb"],
                    sources: ["bundled:data/gamedb-1.0.json.gz"],
                  });
                }
              }
            }

            if (extraResults.length > 0 || trailingResults.length > 0) {
              enriched.results = [...extraResults, ...local.results, ...trailingResults];
            }
            if (args.include_wiki === true) {
              const w = await fetchPoe2WikiSummary(query);
              enriched.wiki_summary = w ? { ...w, source: "poe2wiki.net (CC BY-NC-SA 3.0)" } : null;
            }
            return { jsonrpc: "2.0", id, result: textResult(enriched as unknown as typeof local, patch) };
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
            const rawCode = String(args.code_or_xml ?? args.code_or_url ?? "").trim();
            const fromArg = typeof args.from === "string" ? args.from.trim() : "";
            const toArg = typeof args.to === "string" ? args.to.trim() : "";
            const branchToArg = typeof args.branch_to === "string" ? args.branch_to.trim() : "";
            const targetsArg = Array.isArray(args.targets)
              ? args.targets.map((t) => String(t).trim()).filter(Boolean)
              : [];
            const socketArg =
              typeof args.socket === "string"
                ? args.socket.trim()
                : typeof args.socket === "number"
                  ? args.socket
                  : "";
            const radiusArg =
              typeof args.radius === "string" || typeof args.radius === "number"
                ? args.radius
                : undefined;

            if (socketArg !== "") {
              const radiusRes = inspectJewelSocketRadius({ socket: socketArg, radius: radiusArg });
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...radiusRes,
                    summary:
                      radiusRes.socket.name === "all"
                        ? `Inspected ${radiusRes.sockets?.length ?? 0} jewel sockets (${radiusRes.radius}, ${radiusRes.radius_units} units): ${radiusRes.counts.keystones} keystones, ${radiusRes.counts.notables} notables, ${radiusRes.counts.small} small nodes in radius.`
                        : `Jewel socket ${radiusRes.socket.name} (#${radiusRes.socket.id}, ${radiusRes.radius} / ${radiusRes.radius_units} units): ${radiusRes.counts.keystones} keystones, ${radiusRes.counts.notables} notables, ${radiusRes.counts.small} small nodes in radius.`,
                  },
                  patch,
                ),
              };
            }

            if (targetsArg.length > 0) {
              let allocated: number[] | undefined;
              let effectiveFrom = fromArg;
              if (rawCode) {
                const parsed = parsePobBuild(await resolvePobInput(rawCode));
                allocated = parsed.passiveNodeIds;
                if (!effectiveFrom) {
                  effectiveFrom = parsed.className || (allocated[0] ? String(allocated[0]) : "");
                }
              }
              if (!effectiveFrom) {
                throw new Error(
                  "poe2_pob_tree multi-target pathfinding requires from (class/node name) or code_or_xml.",
                );
              }
              const steinerRes = findMultiTargetPassivePath({
                from: effectiveFrom,
                targets: targetsArg,
                allocated,
              });
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...steinerRes,
                    summary: `Multi-target path from ${steinerRes.from.name} to ${steinerRes.targets.map((t) => t.name).join(", ")}: ${steinerRes.point_count} added passive points (${steinerRes.total_nodes} total nodes).`,
                  },
                  patch,
                ),
              };
            }

            if (rawCode && (branchToArg || toArg)) {
              const target = branchToArg || toArg;
              const parsed = parsePobBuild(await resolvePobInput(rawCode));
              const branchRes = findBranchPathFromBuild({
                allocated: parsed.passiveNodeIds,
                to: target,
              });
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...branchRes,
                    summary: branchRes.already_allocated
                      ? `${branchRes.to.name} (${branchRes.to.id}) is already allocated in this build.`
                      : `Branch from ${branchRes.branch_from.name} (${branchRes.branch_from.id}) to ${branchRes.to.name} (${branchRes.to.id}): ${branchRes.added_points} passive points.`,
                  },
                  patch,
                ),
              };
            }

            if (!rawCode && fromArg && toArg) {
              const pathRes = findShortestPassivePath({ from: fromArg, to: toArg });
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...pathRes,
                    hops: pathRes.hop_count,
                    summary: `Shortest path from ${pathRes.from.name} to ${pathRes.to.name}: ${pathRes.point_count} passive points (${pathRes.hop_count} hops).`,
                  },
                  patch,
                ),
              };
            }
            if (!rawCode) {
              throw new Error(
                "poe2_pob_tree requires code_or_xml (for a PoB2 build or branch_to), from+to, from+targets, or socket.",
              );
            }
            const resolved = await resolvePobInput(rawCode);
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
            const notableArg = typeof args.notable === "string" ? args.notable.trim() : "";
            if (!rawAnointInput && notableArg) {
              const lookup = lookupAnointRecipe(notableArg, opts.dataPath);
              if (!lookup.recipe) {
                throw new KnowledgeQueryError(`poe2_anoint_plan: no anoint recipe matched notable "${notableArg}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    notable: lookup.recipe.name,
                    recipe: lookup.recipe,
                    emotions: lookup.recipe.emotions,
                    emotionsShort: lookup.recipe.emotionsShort,
                    stats: lookup.recipe.stats,
                    matches: lookup.matches,
                    provenance: lookup.recipe.provenance,
                  },
                  patch,
                ),
              };
            }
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
            const rawKind = typeof args.kind === "string" ? args.kind.trim().toLowerCase().replace(/[\s-]+/g, "_") : "";
            const query = typeof args.query === "string" ? args.query : "";
            const limitArg = typeof args.limit === "number" ? args.limit : undefined;

            if (rawKind === "ascendancy" || rawKind === "ascendancies") {
              const asc = lookupAscendancySmart(query);
              if (!asc.ascendancy && asc.matchedNotables.length === 0 && asc.matches.length === 0) {
                throw new KnowledgeQueryError(`poe2_entity: no ascendancy matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    kind: "ascendancy",
                    query,
                    results: asc.ascendancy ? [asc.ascendancy] : asc.matchedNotables,
                    ...asc,
                    provenance: "bundled:data/gamedb-1.0.json.gz",
                  },
                  patch,
                  { toolName: name },
                ),
              };
            }
            if (rawKind === "monster" || rawKind === "monsters" || rawKind === "boss" || rawKind === "bosses") {
              const boss = lookupBossEntitySmart(query);
              if (!boss) {
                throw new KnowledgeQueryError(`poe2_entity: no boss or monster matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  { kind: rawKind.startsWith("monster") ? "monster" : "boss", query, boss, results: [boss], provenance: "bundled:data/gamedb-1.0.json.gz" },
                  patch,
                  { toolName: name },
                ),
              };
            }
            if (rawKind === "spectre" || rawKind === "spectres") {
              const spectres = searchSpectresSmart(query, limitArg ?? 15).map((s) => ({
                ...s,
                spirit: `${s.spiritCost} Spirit`,
              }));
              if (spectres.length === 0) {
                throw new KnowledgeQueryError(`poe2_entity: no spectre matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  { kind: "spectre", query, count: spectres.length, results: spectres, provenance: "bundled:data/gamedb-1.0.json.gz" },
                  patch,
                  { toolName: name },
                ),
              };
            }
            if (rawKind === "vaal_enchant" || rawKind === "vaal_enchants" || rawKind === "vaal") {
              const pool = searchVaalEnchantsSmart(query, limitArg ?? 20);
              if (pool.results.length === 0) {
                throw new KnowledgeQueryError(`poe2_entity: no vaal enchant matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  { kind: "vaal_enchant", ...pool, count: pool.results.length, provenance: "bundled:data/gamedb-1.0.json.gz" },
                  patch,
                  { toolName: name },
                ),
              };
            }

            if (rawKind === "keyword" || rawKind === "keywords") {
              const kw = lookupKeyword(query, { limit: limitArg ?? 10 });
              if (!kw.keyword && kw.matches.length === 0) {
                throw new KnowledgeQueryError(`poe2_entity: no keyword matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    kind: "keyword",
                    query,
                    count: kw.matches.length,
                    results: kw.matches,
                    ...kw,
                    provenance: "bundled:data/gamedb-1.0.json.gz",
                  },
                  patch,
                  { toolName: name },
                ),
              };
            }
            if (rawKind === "extended_mod" || rawKind === "extended_mods" || rawKind === "mods_extended") {
              const mods = searchExtendedMods(query, {
                limit: limitArg ?? 25,
                slot: typeof args.base_type === "string" && args.base_type.trim() ? args.base_type.trim() : undefined,
              });
              if (mods.length === 0) {
                throw new KnowledgeQueryError(`poe2_entity: no extended_mod matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  { kind: "extended_mod", query, count: mods.length, results: mods, provenance: "bundled:data/gamedb-1.0.json.gz" },
                  patch,
                  { toolName: name },
                ),
              };
            }
            if (rawKind === "world_area" || rawKind === "world_areas" || rawKind === "area" || rawKind === "areas") {
              const areas = lookupWorldArea(query, limitArg ?? 20);
              if (areas.length === 0) {
                throw new KnowledgeQueryError(`poe2_entity: no world_area matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  { kind: "world_area", query, count: areas.length, results: areas, provenance: "bundled:data/gamedb-1.0.json.gz" },
                  patch,
                  { toolName: name },
                ),
              };
            }
            if (rawKind === "boss_skill" || rawKind === "boss_skills") {
              const skills = lookupBossSkills(query, limitArg ?? 20);
              if (skills.length === 0) {
                throw new KnowledgeQueryError(`poe2_entity: no boss_skill matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  { kind: "boss_skill", query, count: skills.length, results: skills, provenance: "bundled:data/gamedb-1.0.json.gz" },
                  patch,
                  { toolName: name },
                ),
              };
            }
            if (rawKind === "synergy" || rawKind === "synergies") {
              const syn = searchGameDb(query, { limit: limitArg ?? 5 });
              if (syn.totalMatches === 0) {
                throw new KnowledgeQueryError(`poe2_entity: no synergy matched query "${query}".`);
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  { kind: "synergy", ...syn, provenance: "bundled:data/gamedb-1.0.json.gz" },
                  patch,
                  { toolName: name },
                ),
              };
            }

            const kind = normalizeEntityKind(args.kind);
            if (!kind) {
              throw new KnowledgeQueryError(
                `poe2_entity: kind "${String(args.kind)}" must be one of base, unique, gem, mod, ascendancy, monster, boss, spectre, vaal_enchant, keyword, extended_mod, world_area, boss_skill, synergy, or all.`,
              );
            }
            const result = lookupEntity({
              kind,
              query,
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
              limit: limitArg,
              base_type:
                typeof args.base_type === "string" ? args.base_type : undefined,
            });
            const enrichedResults = result.results.map((entry) => {
              if (entry.kind === "gem") {
                const scaling = lookupGemScaling(entry.name).gem;
                return scaling ? { ...entry, scaling } : entry;
              }
              return entry;
            });
            return {
              jsonrpc: "2.0",
              id,
              result: textResult({ ...result, results: enrichedResults }, patch, { toolName: name }),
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
