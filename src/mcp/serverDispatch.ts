import { createHash } from "node:crypto";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from "node:fs";
import { dirname, resolve as resolvePath } from "node:path";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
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
  readTabletTabConfig,
  readTabletTabSnapshot,
  resolveTabletSnapshotPath,
} from "../overlay/tabletTab.js";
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
import { assessHighTierCraftableHeuristicRefusal, type LeaguePricingStage } from "../economy/pricing.js";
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
import {
  extractGuideBuildSources,
  fetchYoutubeGuidePobLinks,
  NINJA_BROWSER_EXPORT_HINT,
} from "../meta/guidePobExtractor.js";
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
import {
  auditPobBuild,
  auditPobBuildWithEngine,
  comparePobBuilds,
  comparePobBuildsWithEngine,
  type PobCompareGoal,
} from "../pob/audit.js";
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
import { diffBuildAgainstPeers, type PeerBuildInputEntry } from "../pob/peerDiff.js";
import {
  planBudgetTiers,
  planBuildRoadmap,
  type UpgradeGoalPreset,
  type UpgradeObjectiveWeights,
} from "../pob/roadmap.js";
import { compareRunes, solveResistAndAttrGaps, type CompareRunesParams } from "../pob/runes.js";
import { simulateUpgradeEfficiency, type UpgradeEfficiencyParams } from "../pob/simulator.js";
import { solveSpiritKnapsack } from "../pob/spirit.js";
import {
  OFFLINE_HEURISTIC_CAVEAT,
  POE2_REMOVED_SUPPORTS_1_0,
  POE2_SUPPORT_CATALOG,
  rankSupportGemsWithEngine,
  supportMisfit,
  type SupportSweepResult,
} from "../pob/supports.js";
import {
  analyzePobTree,
  compareTreeSpecs,
  rankNextTreeNodes,
  type TreeRankingMetric,
  type TreeRankingMode,
} from "../pob/tree.js";
import { diffPobBuilds } from "../pob/buildDiff.js";
import { buildFreshPassiveTree } from "../pob/treeBuilder.js";
import { computePobStatWeights } from "../pob/weights.js";
import { mutatePobXml, savePobBuildSafely, type PobXmlMutation } from "../pob/xmlMutator.js";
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
import {
  buildTimelessSeedTradeUrls,
  buildTrade2ExchangeUrl,
  buildTrade2SearchUrl,
  type TimelessSeedBatchParams,
} from "../trade/url.js";
import type { ModPoolSpec, ParsedPoe2Item } from "../types.js";
import { detectRadiusJewel } from "../pob/jewelRadius.js";
import {
  renderItemTooltipSvg,
  renderPassiveTreeClusterSvg,
  renderPassiveTreeOverviewSvg,
  type ItemRarity as SvgItemRarity,
  type ItemTooltipMod,
  type ItemTooltipOptions,
  type PassiveTreeJewelSocketOption,
} from "../visuals/renderSvg.js";
import {
  buildElicitationHint,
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
import {
  applyConstraintsToTradeParams,
  loadBuildConstraints,
  type BuildConstraints,
} from "../memory/buildConstraints.js";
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

import type { UpdateAvailableNotice } from "./upgrade.js";
import {
  buildModuleDescribePayload,
  buildModuleListPayload,
  buildModuleSearchPayload,
  type McpProfile,
} from "./profile.js";
import { computeNextToolHints, formatNextToolHints, type NextToolHint } from "./nextToolHints.js";
import { TOOL_GUIDE_RESOURCE_URI, buildToolGuideResource } from "./toolNotes.js";
import {
  BUILDS_HUB_URL,
  CRAFTING_HUB_URL,
  FARMING_HUB_URL,
  matchBuildWebsiteGuides,
  matchCraftingWebsiteGuides,
  matchFarmingWebsiteGuides,
  toWebsiteGuideCompact,
  type WebsiteGuideRef,
  type WebsiteGuidesBlock,
} from "./websiteGuides.js";

import { DEFAULT_GAME_PATCH, formatDataVintage, getDataVintage } from "../data/vintage.js";
import { EXILE_MCP_USER_AGENT } from "../net/userAgent.js";
import { EXILE_MCP_VERSION } from "../version.js";

import {
  ANTI_HALLUCINATION_MARKDOWN,
  buildCompletionResult,
  decodeUriSegment,
  EXILE_MCP_PROMPTS,
  EXILE_MCP_RESOURCES,
  EXILE_MCP_TOOLS,
  PROMPT_COMPLETION_VALUES,
  RESOURCE_ENTITY_KINDS,
  TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES,
  type McpToolDefinition,
} from "./schemas.js";
import { TOOL_ZOD_SCHEMAS } from "./zodSchemas.js";
import {
  computeProvenanceConfidence,
  getRecentToolTimings,
  isRulesEngineVerified,
  MAX_CLIENT_LOG_READ_BYTES,
  type ClassifiedToolError,
  type ExileMcpServerOptions,
  type JsonRpcRequest,
  type JsonRpcResponse,
  type ProvenanceConfidence,
  type RulesEngineCheckOptions,
  type ToolResultLike,
  type ToolTimingEntry,
} from "./server.js";

export interface ServerDispatchContext {
  opts: ExileMcpServerOptions;
  profile: McpProfile;
  allowLocalFiles: boolean;
  exposedTools: readonly McpToolDefinition[];
  patch: string;
  defaultLeague: string | undefined;
  resolveLocalText: (raw: string) => string;
  getClientInfo: () => { name?: string; version?: string };
  getLatestUpdateNotice: () => UpdateAvailableNotice | null;
  hasNotifiedUpdate: () => boolean;
  markUpdateNotified: () => void;
  classifyToolError: (tool: string, err: unknown) => ClassifiedToolError;
  attachUpdateAvailableNotice: (resObj: ToolResultLike, notice: UpdateAvailableNotice) => boolean;
  attachNextToolHints: (resObj: ToolResultLike, hints: readonly NextToolHint[]) => boolean;
  parseLeagueMode: (mode: unknown) => "sc" | "hc" | "ssf" | "hcssf" | undefined;
  recordToolTiming: (entry: ToolTimingEntry) => void;
  handleRecursive: (req: JsonRpcRequest) => Promise<JsonRpcResponse | null>;
}

export interface ServerDispatch {
  handleCompletionComplete: (id: string | number | null, req: JsonRpcRequest) => JsonRpcResponse;
  handleResourcesRead: (id: string | number | null, req: JsonRpcRequest) => JsonRpcResponse;
  handleToolsCall: (
    id: string | number | null,
    req: JsonRpcRequest,
    args: Record<string, unknown>,
    effectiveClientSupportsUi: boolean,
    effectiveElicitationCaps: ClientElicitationCapabilities,
  ) => Promise<JsonRpcResponse>;
}

function stripUiCardFromRecord(record: Record<string, unknown>): Record<string, unknown> {
  if (!("ui_card" in record)) return record;
  const copy = { ...record };
  delete copy.ui_card;
  return copy;
}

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

function extractActiveInfluencesArg(args: Record<string, unknown>): string[] | undefined {
  const optsObj =
    args.options && typeof args.options === "object" && !Array.isArray(args.options)
      ? (args.options as Record<string, unknown>)
      : undefined;
  const raw = args.active_influences ?? optsObj?.active_influences;
  if (!Array.isArray(raw)) return undefined;
  const out = raw
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((s) => s.length > 0);
  return out.length > 0 ? out : undefined;
}

const VALID_ENTITY_INFLUENCES: ReadonlySet<string> = new Set([
  "all",
  "base",
  "desecrated",
  "kurgal",
  "amanamu",
  "ulaman",
  "chronomancy",
  "soul",
  "berserking",
  "marksman",
  "decay",
  "destruction",
]);

function mergeGroupedArg(args: Record<string, unknown>, groupKey: string): Record<string, unknown> {
  const nested =
    args[groupKey] && typeof args[groupKey] === "object" && !Array.isArray(args[groupKey])
      ? (args[groupKey] as Record<string, unknown>)
      : null;
  if (!nested) return args;
  const merged: Record<string, unknown> = { ...nested };
  for (const [k, v] of Object.entries(args)) {
    if (k === groupKey || v === undefined) continue;
    merged[k] = v;
  }
  return merged;
}

function mergeTradeMapFiltersArg(args: Record<string, unknown>): Record<string, unknown> {
  return mergeGroupedArg(mergeGroupedArg(args, "filters"), "map_filters");
}

const TOOL_GROUP_KEYS: Readonly<Record<string, readonly string[]>> = {
  poe2_trade_url: ["filters", "map_filters"],
  poe2_trade_search: ["filters", "map_filters"],
  poe2_trade_bases: ["filters"],
  poe2_trade_craft_snipe: ["filters"],
  poe2_trade_craft_fix_snipe: ["filters"],
  poe2_trade_upgrade: ["filters"],
  poe2_trade_upgrade_search: ["filters"],
  poe2_memory: ["payload"],
  poe2_regex: ["options"],
  poe2_craft_plan: ["options"],
  poe2_craft_next: ["options"],
  poe2_craft_coach: ["options"],
  poe2_craft_odds: ["options"],
  poe2_upgrade_efficiency: ["options"],
  poe2_pob_roadmap: ["options"],
  poe2_meta_snapshot: ["options"],
  poe2_filter_generate: ["options"],
  poe2_filter_restyle: ["options"],
  poe2_filter_patch: ["options"],
  poe2_trade_semi_finished: ["options"],
  poe2_farming_strategy: ["options"],
  poe2_commander_plan: ["options"],
  poe2_bulk_craft: ["options"],
  poe2_trade_joint_cart: ["options"],
  poe2_ninja_builds: ["options"],
  poe2_rune_compare: ["options"],
  poe2_econ_arbitrage: ["options"],
  poe2_whatif: ["options"],
  poe2_pob_tree_next: ["options"],
  poe2_entity: ["options"],
};

const TRADE_COMMON_LEGACY_ARGS = [
  "max_ilvl",
  "max_level_req",
  "min_quality",
  "min_sockets",
  "min_rune_sockets",
  "min_total_augment_sockets",
  "min_dps",
  "min_pdps",
  "min_edps",
  "min_armour",
  "min_evasion",
  "min_es",
  "max_es",
  "min_spirit",
  "min_block",
  "min_ward",
  "min_charm_slots",
  "open_prefixes",
  "open_suffixes",
  "open_affixes",
  "any_stats",
  "min_any_match",
  "weighted_stats",
  "min_weighted_sum",
  "weight_mode",
  "exclude_stats",
  "corrupted",
  "uncorrupted",
  "twice_corrupted",
  "fractured",
  "mirrored",
  "non_mirrored",
  "desecrated",
  "sanctified",
  "unrevealed",
  "exclude_locked_sockets",
  "exclude_base_types",
  "indexed",
  "collapse",
  "sale_type",
  "status",
  "sort",
  "live",
] as const;

const LEGACY_GROUPED_TOOL_ARGS: Readonly<Record<string, readonly string[]>> = {
  poe2_trade_url: [...TRADE_COMMON_LEGACY_ARGS, ...Object.keys(TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES)],
  poe2_trade_search: [
    ...TRADE_COMMON_LEGACY_ARGS,
    ...Object.keys(TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES),
    "max_wait_ms",
    "soft_timeout_ms",
    "drop_unresolved",
    "zero_result_recovery",
  ],
  poe2_trade_bases: [
    "category",
    "target_ilvl",
    "max_ilvl",
    "use_sweetspot",
    "exceptional",
    "exceptional_mode",
    "rarity",
    "white_only",
    "fractured_mod",
    "uncorrupted",
    "non_mirrored",
    "sanctified",
    "min_quality",
    "min_rune_sockets",
    "min_charm_slots",
    "min_armour",
    "min_evasion",
    "min_es",
    "indexed",
    "status",
    "sort",
    "limit",
    "max_wait_ms",
    "live",
  ],
  poe2_trade_craft_snipe: [
    "category",
    "rarity",
    "min_ilvl",
    "optional_mods",
    "min_optional_match",
    "fractured_mod",
    "open_prefixes",
    "open_suffixes",
    "open_affixes",
    "fractured",
    "desecrated",
    "unrevealed",
    "uncorrupted",
    "non_mirrored",
    "sanctified",
    "exclude_mods",
    "min_dps",
    "min_pdps",
    "min_es",
    "min_spirit",
    "min_rune_sockets",
    "indexed",
    "status",
    "sort",
    "limit",
    "live",
  ],
  poe2_trade_craft_fix_snipe: [
    "category",
    "forgemark_tier",
    "min_ilvl",
    "max_ilvl",
    "optional_mods",
    "min_optional_match",
    "junk_mods",
    "target_replacement_mods",
    "exclude_locked_sockets",
    "exclude_base_types",
    "min_dps",
    "min_pdps",
    "min_es",
    "min_spirit",
    "min_rune_sockets",
    "indexed",
    "status",
    "sort",
    "limit",
    "live",
  ],
  poe2_trade_upgrade: [
    "preset",
    "defence_profile",
    "include_resists",
    "include_attributes",
    "preserve_baseline",
    "status",
    "rarity",
    "sort",
    "limit",
    "live",
  ],
  poe2_trade_upgrade_search: [
    "defence_profile",
    "strict_constraints",
    "dual_pass",
    "max_req_level",
    "exclude_bases",
    "exclude_mods",
    "zero_dead_mods",
    "swappable_rune_sockets",
    "resist_overcap",
  ],
  poe2_memory: [
    "profile",
    "category",
    "text",
    "tags",
    "id",
    "query",
    "limit",
    "scope",
    "status",
    "provenance",
    "include_archived",
    "base",
    "ilvl",
    "target_mods",
    "spent_div",
    "add_spent_div",
    "bailout_div",
    "notes",
    "slot",
    "item_summary",
    "price_div",
    "dps_delta_pct",
    "ehp_delta_pct",
    "strip_paths",
    "snapshot",
    "constraints",
    "merge",
    "locked_gems",
    "locked_slots",
    "min_rarity_pct",
    "banned_base_types",
    "min_armour",
    "min_life",
    "min_ele_overcap_pct",
    "never_divine",
  ],
  poe2_regex: [
    "avoid_hazards",
    "build_preset",
    "poe2_re_compatible",
    "round10",
    "optimize_tokens",
    "must_match",
    "any_match",
    "wanted_mods",
    "wanted_mods_match",
    "min_tier",
    "max_tier",
    "min_revives",
    "max_revives",
    "rarity",
    "corrupted",
    "uncorrupted",
    "min_pack_size",
    "min_item_quantity",
    "min_item_rarity",
    "min_rarity",
    "min_waystone_drop",
    "min_waystone_drop_chance",
    "avoid",
    "want",
    "min_monster_rarity",
    "min_monster_effectiveness",
    "delirious",
    "tablet_types",
    "min_uses",
    "min_ilvl",
    "max_ilvl",
    "min_clvl",
    "max_clvl",
    "quality",
    "sockets",
    "diagnose_regex",
    "test_items",
  ],
  poe2_craft_plan: ["buy_div", "divine_in_exalted", "sims", "include_essences", "prices"],
  poe2_craft_next: ["base", "keep", "catalyst", "quality", "buy_div", "divine_in_exalted", "ssf", "prices"],
  poe2_craft_coach: ["prices", "ex_per_div", "include_branching_guide", "finished_item_market_div", "bankroll_div", "render_svg", "svg_out_path"],
  poe2_craft_odds: ["omens", "catalyst", "quality", "compare_levers", "levers", "live_prices", "prices", "ex_per_div", "existing_groups", "open_prefixes", "open_suffixes", "min_tier", "league"],
  poe2_upgrade_efficiency: ["ex_per_div", "existing_extra_ele_pct", "existing_inc_as_pct", "candidate_items_override", "limit_per_slot", "assume_quest_rewards", "defence_profile"],
  poe2_pob_roadmap: ["baseline", "candidates", "ele_cap", "ehp_weight", "beam_width"],
  poe2_meta_snapshot: ["slug", "cache_dir", "class", "level_min", "level_max", "excluded_items", "peers", "ninja_characters", "code_or_xml", "fetch_live", "refresh", "min_peers", "ttl_hours", "mine"],
  poe2_filter_generate: ["build", "extra_priority_bases", "show_exceptional", "min_waystone_tier", "include_inflation_guard", "gfn_safe", "compact", "gfn_sound_mode"],
  poe2_filter_restyle: ["build", "heal_deprecated", "fix_grammar", "inject_build_bases", "extra_hide_below_ex", "gfn_safe", "compact", "gfn_sound_mode"],
  poe2_filter_patch: ["unhide_unidentified_tiers", "rescue_crafting_bases", "show_splinters", "run_audit"],
  poe2_trade_semi_finished: ["ex_per_div", "prices", "max_results"],
  poe2_farming_strategy: ["build_profile", "live_rates", "maps_per_hour"],
  poe2_commander_plan: ["waystone_mods", "has_lethal_hazards", "tablet_count", "commander_power", "troop_tier", "offline_hours", "commanders", "stage"],
  poe2_bulk_craft: ["essence_name", "batch_size", "ex_per_div", "base_price_ex", "essence_price_ex", "hit_resale_div", "miss_resale_ex"],
  poe2_trade_joint_cart: ["build", "ex_per_div", "max_carts", "include_unpriced", "candidatesBySlot", "budgetDiv"],
  poe2_ninja_builds: ["include_uniques", "exclude_terms", "min_dps", "min_ehp", "min_level", "sync", "db_path"],
  poe2_rune_compare: ["subslot", "existing_local_phys_pct", "existing_extra_ele_pct", "already_socketed_runes", "ex_per_div", "limit"],
  poe2_econ_arbitrage: ["default_gold_fee"],
  poe2_whatif: ["skill_dps", "export_code", "save_as"],
  poe2_pob_tree_next: ["weapon_set", "main_skill", "config"],
  poe2_entity: ["side", "influence", "base_type"],
};

const GLOBAL_ALLOWED_TOOL_ARGS = new Set(["include_ui_card", "verbose"]);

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
  const legacyKeys = LEGACY_GROUPED_TOOL_ARGS[toolName];
  if (legacyKeys) {
    for (const k of legacyKeys) allowed.add(k);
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
function canonicalJson(val: unknown): string {
  if (val === null || typeof val !== "object") return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalJson).join(",")}]`;
  const rec = val as Record<string, unknown>;
  const keys = Object.keys(rec).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(rec[k])}`).join(",")}}`;
}

function isUnchangedDiffLeaf(
  val: unknown,
): val is { before: number | null; after: number | null; delta: number | null; pct: number | null } {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  const rec = val as Record<string, unknown>;
  const keys = Object.keys(rec);
  if (keys.length !== 4) return false;
  if (!("before" in rec && "after" in rec && "delta" in rec && "pct" in rec)) return false;
  const { before, after, delta, pct } = rec;
  if (typeof after === "number" && typeof before === "number") {
    return before === after && delta === 0 && (pct === 0 || pct === null);
  }
  return before === null && after === null && delta === null && pct === null;
}

function collapseDiffMap(mapVal: unknown): unknown {
  if (!mapVal || typeof mapVal !== "object" || Array.isArray(mapVal)) return mapVal;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(mapVal as Record<string, unknown>)) {
    out[k] = isUnchangedDiffLeaf(v) ? v.after : v;
  }
  return out;
}

const COMPACT_DROP_EMPTY_ARRAY_KEYS = [
  "per_skill",
  "changes_applied",
  "invariant_regressions",
  "warnings",
] as const;

function compactWhatIfValue(copy: Record<string, unknown>): void {
  for (const section of ["defence", "resistances", "max_hit_taken"] as const) {
    if (section in copy) {
      copy[section] = collapseDiffMap(copy[section]);
    }
  }
  if (copy.attributes && typeof copy.attributes === "object" && !Array.isArray(copy.attributes)) {
    const attrs: Record<string, unknown> = {};
    for (const [k, rawAttr] of Object.entries(copy.attributes as Record<string, unknown>)) {
      if (rawAttr && typeof rawAttr === "object" && !Array.isArray(rawAttr)) {
        const aRec = { ...(rawAttr as Record<string, unknown>) };
        if (isUnchangedDiffLeaf(aRec.have)) aRec.have = aRec.have.after;
        if (isUnchangedDiffLeaf(aRec.required)) aRec.required = aRec.required.after;
        attrs[k] = aRec;
      } else {
        attrs[k] = rawAttr;
      }
    }
    copy.attributes = attrs;
  }
  if (copy.dps && typeof copy.dps === "object" && !Array.isArray(copy.dps)) {
    const dps: Record<string, unknown> = { ...(copy.dps as Record<string, unknown>) };
    if (Array.isArray(dps.per_skill) && dps.per_skill.length === 0) {
      delete dps.per_skill;
    }
    for (const metric of ["speed", "crit_chance", "crit_multiplier", "full_dps"] as const) {
      if (metric in dps && isUnchangedDiffLeaf(dps[metric])) {
        dps[metric] = dps[metric].after;
      }
    }
    copy.dps = dps;
  }
  if (copy.build_health && typeof copy.build_health === "object" && !Array.isArray(copy.build_health)) {
    const bh: Record<string, unknown> = { ...(copy.build_health as Record<string, unknown>) };
    for (const k of ["violations", "unbacked_config_flags", "suggested_fixes"] as const) {
      if (Array.isArray(bh[k]) && (bh[k] as unknown[]).length === 0) {
        delete bh[k];
      }
    }
    copy.build_health = bh;
  }
}

function compactBatchResultValue(val: unknown, toolName?: string): unknown {
  if (!val || typeof val !== "object" || Array.isArray(val)) return val;
  const copy = { ...(val as Record<string, unknown>) };
  delete copy.ui_card;
  delete copy.next_tools;
  delete copy.elicitation_hint;
  delete copy.feedback_hint;
  delete copy.pool_provenance;
  for (const k of COMPACT_DROP_EMPTY_ARRAY_KEYS) {
    if (Array.isArray(copy[k]) && (copy[k] as unknown[]).length === 0) {
      delete copy[k];
    }
  }
  if (
    copy.active_constraints &&
    typeof copy.active_constraints === "object" &&
    !Array.isArray(copy.active_constraints) &&
    Object.keys(copy.active_constraints as Record<string, unknown>).length === 0
  ) {
    delete copy.active_constraints;
  }
  const looksLikeWhatIf =
    toolName === "poe2_whatif" ||
    ("dps" in copy && "defence" in copy && "resistances" in copy && "max_hit_taken" in copy);
  if (looksLikeWhatIf) {
    compactWhatIfValue(copy);
  }
  return copy;
}

function hoistRepeatedBatchField(
  results: Array<{ tool: string; ok: boolean; result?: unknown; error?: string }>,
  field: "provenance" | "active_constraints",
  opts: {
    hoistSingleIfUniform?: boolean;
    matchOverride?: { verifiedByRulesEngine: boolean; confidence: ProvenanceConfidence };
  } = {},
): Record<string, unknown> | undefined {
  const counts = new Map<string, { value: Record<string, unknown>; indices: number[] }>();
  for (let i = 0; i < results.length; i++) {
    const entry = results[i];
    if (!entry || !entry.ok || !entry.result || typeof entry.result !== "object" || Array.isArray(entry.result)) {
      continue;
    }
    const rec = entry.result as Record<string, unknown>;
    const v = rec[field];
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const key = canonicalJson(v);
    const bucket = counts.get(key);
    if (bucket) {
      bucket.indices.push(i);
    } else {
      counts.set(key, { value: v as Record<string, unknown>, indices: [i] });
    }
  }
  if (counts.size === 0) return undefined;
  let best: { value: Record<string, unknown>; indices: number[] } | undefined;
  for (const bucket of counts.values()) {
    if (
      opts.matchOverride &&
      (bucket.value.verifiedByRulesEngine !== opts.matchOverride.verifiedByRulesEngine ||
        bucket.value.confidence !== opts.matchOverride.confidence)
    ) {
      continue;
    }
    if (!best || bucket.indices.length > best.indices.length) {
      best = bucket;
    }
  }
  if (!best) return undefined;
  const minCount = opts.hoistSingleIfUniform && counts.size === 1 ? 1 : 2;
  if (best.indices.length < minCount) return undefined;
  for (const i of best.indices) {
    const rec = results[i]!.result as Record<string, unknown>;
    delete rec[field];
  }
  return best.value;
}

function computePreHoistBatchProvenance(
  results: Array<{ tool: string; ok: boolean; result?: unknown; error?: string }>,
): { verifiedByRulesEngine: boolean; confidence: ProvenanceConfidence } {
  const allVerified =
    results.length > 0 &&
    results.every((entry) => {
      if (!entry || !entry.ok || !entry.result || typeof entry.result !== "object" || Array.isArray(entry.result)) {
        return false;
      }
      const prov = (entry.result as Record<string, unknown>).provenance;
      if (!prov || typeof prov !== "object" || Array.isArray(prov)) return false;
      return (prov as Record<string, unknown>).verifiedByRulesEngine === true;
    });
  return {
    verifiedByRulesEngine: allVerified,
    confidence: allVerified ? "authoritative" : "unverified",
  };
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

const POE2SCOUT_AUTO_EXPAND_CATEGORIES = [
  "ultimatum",
  "runes",
  "idol",
  "essences",
  "ritual",
  "delirium",
  "breach",
  "fragments",
  "expedition",
  "abyss",
  "incursion",
  "vaultkeys",
  "uncutgems",
  "lineagesupportgems",
  "accessory",
  "armour",
  "weapon",
  "jewel",
  "flask",
  "sanctum",
] as const;

const POE2SCOUT_AUTO_EXPAND_BATCH_SIZE = 4;

function isLiveTrade2BatchCall(
  tool: string,
  args: Record<string, unknown>,
  defaultLiveComps?: boolean,
): boolean {
  const filters =
    args.filters && typeof args.filters === "object" && !Array.isArray(args.filters)
      ? (args.filters as Record<string, unknown>)
      : null;
  const executeArg = args.execute !== undefined ? args.execute : filters?.execute;
  switch (tool) {
    case "poe2_trade_search":
    case "poe2_trade_upgrade_search":
    case "poe2_build_upgrade_plan":
      return true;
    case "poe2_trade_upgrade":
    case "poe2_trade_bases":
    case "poe2_trade_craft_snipe":
    case "poe2_trade_craft_fix_snipe":
      return executeArg !== false;
    case "poe2_price_item":
      return args.live_comps !== undefined
        ? args.live_comps !== false
        : (defaultLiveComps ?? process.env.EXILE_MCP_LIVE_COMPS !== "0");
    default:
      return false;
  }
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

const MAX_CACHED_SCOUT_LEAGUES = 32;
const SCOUT_MEMORY_CACHE_TTL_MS = 15 * 60_000;

interface CachedScoutLeagueEntry {
  prices: Map<string, number>;
  updatedAt: number;
}

const cachedScoutPricesByLeague = new Map<string, CachedScoutLeagueEntry>();

function recordCachedScoutItems(
  league: string | undefined,
  items: ReadonlyArray<{ name?: string; priceEx?: number | null }>,
): void {
  const key = (league?.trim() || process.env.POE2_LEAGUE?.trim() || process.env.POE_LEAGUE?.trim() || "").toLowerCase();
  const now = Date.now();
  let entry = lruGet(cachedScoutPricesByLeague, key);
  if (!entry || now - entry.updatedAt > SCOUT_MEMORY_CACHE_TTL_MS) {
    entry = { prices: new Map<string, number>(), updatedAt: now };
  } else {
    entry.updatedAt = now;
  }
  for (const it of items) {
    if (typeof it.name === "string" && typeof it.priceEx === "number" && Number.isFinite(it.priceEx) && it.priceEx > 0) {
      entry.prices.set(it.name.trim().toLowerCase(), it.priceEx);
    }
  }
  lruSet(cachedScoutPricesByLeague, key, entry, MAX_CACHED_SCOUT_LEAGUES);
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
  const now = Date.now();
  for (const lk of uniqueKeys) {
    const entry = lruGet(cachedScoutPricesByLeague, lk);
    if (!entry) continue;
    if (now - entry.updatedAt > SCOUT_MEMORY_CACHE_TTL_MS) {
      cachedScoutPricesByLeague.delete(lk);
      continue;
    }
    for (const [name, price] of entry.prices) {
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
  verifiedOverride?: { verifiedByRulesEngine: boolean; confidence: ProvenanceConfidence },
): Record<string, unknown> {
  const verifiedByRulesEngine =
    verifiedOverride?.verifiedByRulesEngine ?? isRulesEngineVerified(data, toolName, checkOpts);
  const confidence =
    verifiedOverride?.confidence ?? computeProvenanceConfidence(data, toolName, verifiedByRulesEngine, checkOpts);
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

function isVerboseMode(args?: Record<string, unknown>): boolean {
  return args?.verbose === true || process.env.EXILE_MCP_VERBOSE === "1";
}

function stripItemNoise(rawItem: unknown): unknown {
  if (!rawItem || typeof rawItem !== "object" || Array.isArray(rawItem)) return rawItem;
  const copy = { ...(rawItem as Record<string, unknown>) };
  delete copy.raw;
  delete copy.affixHints;
  delete copy.affixGroupIds;
  return copy;
}

function sampleGemScaling(rawScaling: unknown): unknown {
  if (!rawScaling || typeof rawScaling !== "object") return rawScaling;
  const pickKeys = (obj: Record<string, unknown>): Record<string, unknown> => {
    const keys = Object.keys(obj);
    if (keys.length <= 8) return obj;
    const numeric = keys.filter((k) => /^\d+$/.test(k)).sort((a, b) => Number(a) - Number(b));
    if (numeric.length <= 8) return obj;
    const maxKey = numeric[numeric.length - 1]!;
    const wanted = new Set(["1", "10", "20", "21", maxKey]);
    const out: Record<string, unknown> = {};
    for (const k of numeric) {
      if (wanted.has(k)) out[k] = obj[k];
    }
    return out;
  };
  const pickArr = (arr: unknown[]): unknown[] => {
    if (arr.length <= 8) return arr;
    const wantedLevels = new Set([1, 10, 20, 21]);
    const last = arr[arr.length - 1];
    const picked = arr.filter((entry, idx) => {
      const lvl =
        entry && typeof entry === "object" && "level" in entry
          ? Number((entry as { level?: unknown }).level)
          : idx + 1;
      return wantedLevels.has(lvl) || entry === last;
    });
    return picked.length > 0 ? picked : arr.slice(0, 5);
  };
  if (Array.isArray(rawScaling)) return pickArr(rawScaling);
  const sc = rawScaling as Record<string, unknown>;
  if (sc.levels && Array.isArray(sc.levels) && sc.levels.length > 8) {
    return { ...sc, levels: pickArr(sc.levels) };
  }
  if (sc.levels && typeof sc.levels === "object" && !Array.isArray(sc.levels)) {
    const lvls = sc.levels as Record<string, unknown>;
    if (Object.keys(lvls).length > 8) {
      return { ...sc, levels: pickKeys(lvls) };
    }
  }
  return pickKeys(sc);
}

function enrichFarmingStrategyWithWebsiteGuides<
  T extends { strategies: Array<{ id: string; name: string; mechanics: string[]; exilemcp_guide_url?: string }> },
>(ranked: T): T & { website_guides: WebsiteGuidesBlock } {
  const seen = new Set<string>();
  const topGuides: WebsiteGuideRef[] = [];
  const strategies = ranked.strategies.map((s) => {
    const match = matchFarmingWebsiteGuides([s.id, s.name, ...s.mechanics], 1)[0];
    if (match && !seen.has(match.slug) && topGuides.length < 4) {
      seen.add(match.slug);
      topGuides.push(match);
    }
    return match ? { ...s, exilemcp_guide_url: match.url } : s;
  });
  const guides =
    topGuides.length > 0
      ? topGuides
      : matchFarmingWebsiteGuides(["breach", "expedition", "abyss"], 3);
  return {
    ...ranked,
    strategies,
    website_guides: { hub: FARMING_HUB_URL, guides },
  };
}

function enrichBuildGuidesWithWebsiteGuides<
  T extends {
    indexedBuilds: Array<{ ascendancy: string | null; className: string | null; mainSkill: string | null; title: string }>;
    guides: Array<{ ascendancies: string[]; skills: string[]; title: string }>;
  },
>(out: T, query: { query?: string; ascendancy?: string }): T & { website_guides: WebsiteGuidesBlock } {
  const seen = new Set<string>();
  const topGuides: WebsiteGuideRef[] = [];
  const pushUnique = (ref: WebsiteGuideRef | undefined) => {
    if (ref && !seen.has(ref.slug) && topGuides.length < 4) {
      seen.add(ref.slug);
      topGuides.push(ref);
    }
  };
  for (const ref of matchBuildWebsiteGuides({ ascendancy: query.ascendancy, query: query.query }, 3)) {
    pushUnique(ref);
  }
  const indexedBuilds = out.indexedBuilds.map((b) => {
    const match = matchBuildWebsiteGuides(
      {
        ascendancy: b.ascendancy ?? undefined,
        className: b.className ?? undefined,
        skill: b.mainSkill ?? undefined,
        query: b.title,
      },
      1,
    )[0];
    pushUnique(match);
    return match ? { ...b, exilemcp_guide_url: match.url } : b;
  });
  const guides = out.guides.map((g) => {
    const match = matchBuildWebsiteGuides(
      {
        ascendancy: g.ascendancies.join(" ") || undefined,
        skill: g.skills.join(" ") || undefined,
        query: g.title,
      },
      1,
    )[0];
    pushUnique(match);
    return match ? { ...g, exilemcp_guide_url: match.url } : g;
  });
  return {
    ...out,
    indexedBuilds,
    guides,
    website_guides: { hub: BUILDS_HUB_URL, guides: topGuides },
  };
}

function buildCraftingWebsiteGuide(baseOrClass: string, targets?: readonly string[]) {
  const match = matchCraftingWebsiteGuides(baseOrClass, targets, 1)[0]!;
  return toWebsiteGuideCompact(match, CRAFTING_HUB_URL);
}

function compactToolPayload(toolName: string, data: unknown): unknown {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  const rec = data as Record<string, unknown>;

  switch (toolName) {
    case "poe2_craft_plan": {
      const out: Record<string, unknown> = { ...rec };
      delete out.alternatives;
      delete out.opening_comparison;

      if (out.finisher_summary && typeof out.finisher_summary === "object" && !Array.isArray(out.finisher_summary)) {
        const fs = out.finisher_summary as Record<string, unknown>;
        const aux = fs.auxiliary && typeof fs.auxiliary === "object" ? (fs.auxiliary as Record<string, unknown>) : null;
        const qual = aux?.quality && typeof aux.quality === "object" ? (aux.quality as Record<string, unknown>) : null;
        const sock = aux?.sockets && typeof aux.sockets === "object" ? (aux.sockets as Record<string, unknown>) : null;
        const vaal = fs.vaal && typeof fs.vaal === "object" ? (fs.vaal as Record<string, unknown>) : null;
        const sanct = fs.sanctification && typeof fs.sanctification === "object" ? (fs.sanctification as Record<string, unknown>) : null;
        out.finisher_summary = {
          ...(qual ? { quality: `${qual.targetQuality ?? 20}% via ${qual.orbsNeeded ?? 0}x ${qual.currencyName ?? "Catalyst"}` } : {}),
          ...(sock ? { sockets: `${sock.effectiveMaxSockets ?? sock.standardMaxSockets ?? 0} max (${sock.artificerOrbsNeeded ?? 0} Artificer)` } : {}),
          ...(typeof aux?.totalCostEx === "number" ? { aux_cost_ex: aux.totalCostEx } : {}),
          ...(typeof vaal?.actionCostEx === "number" ? { vaal_cost_ex: Math.round(vaal.actionCostEx * 10) / 10 } : {}),
          ...(typeof sanct?.actionCostEx === "number" ? { sanctification_cost_ex: Math.round(sanct.actionCostEx * 10) / 10 } : {}),
        };
      }

      if (Array.isArray(out.steps)) {
        const slimSteps = out.steps.map((s) => {
          if (!s || typeof s !== "object" || Array.isArray(s)) return s;
          const copy = { ...(s as Record<string, unknown>) };
          delete copy.rejected_alternatives;
          delete copy.price_breakdown;
          delete copy.matching_weight;
          delete copy.total_pool_weight;
          return copy;
        });
        out.steps = slimSteps;

        if (out.prices_used && typeof out.prices_used === "object" && !Array.isArray(out.prices_used)) {
          const stepsBlob = JSON.stringify(slimSteps).toLowerCase();
          const allPrices = out.prices_used as Record<string, unknown>;
          const kept: Record<string, unknown> = {};
          const PRICE_KEY_TOKENS: Record<string, string[]> = {
            baseEx: ["base"],
            transmuteEx: ["transmut"],
            augEx: ["augment"],
            regalEx: ["regal"],
            greaterRegalEx: ["greater regal"],
            perfectRegalEx: ["perfect regal"],
            alchemyEx: ["alchemy"],
            exaltEx: ["exalt"],
            greaterExaltEx: ["greater exalt"],
            perfectExaltEx: ["perfect exalt"],
            sinistralExaltEx: ["sinistral exalt"],
            dextralExaltEx: ["dextral exalt"],
            greaterExaltOmenEx: ["greater exaltation"],
            annulEx: ["annul"],
            sinistralAnnulEx: ["sinistral annul"],
            dextralAnnulEx: ["dextral annul"],
            chaosEx: ["chaos"],
            greaterChaosEx: ["greater chaos"],
            perfectChaosEx: ["perfect chaos"],
            whittlingEx: ["whittling"],
            divineEx: ["divine"],
            vaalEx: ["vaal"],
            fractureEx: ["fractur"],
            forgemarkEx: ["forgemark"],
            bloodvialEx: ["bloodvial"],
            blazingFluxEx: ["blazing flux"],
            freezingFluxEx: ["freezing flux"],
            sparkingFluxEx: ["sparking flux"],
            putrefactionEx: ["putrefaction"],
            sanctificationEx: ["sanctification"],
          };
          for (const [k, v] of Object.entries(allPrices)) {
            if (k === "baseEx" || k === "exaltEx") {
              kept[k] = v;
              continue;
            }
            const tokens = PRICE_KEY_TOKENS[k];
            if (tokens && tokens.some((tok) => stepsBlob.includes(tok))) {
              kept[k] = v;
            }
          }
          out.prices_used = kept;
        }
      }
      return out;
    }

    case "poe2_price_item": {
      const out: Record<string, unknown> = { ...rec };
      if ("item" in out) out.item = stripItemNoise(out.item);
      if (out.pricingMethod === "live_comps") {
        delete out.heuristicEstimate;
      }
      delete out.feedback_hint;
      if (Array.isArray(out.metaDemandBuilds) && out.metaDemandBuilds.length > 3) {
        out.metaDemandBuilds = out.metaDemandBuilds.slice(0, 3);
      }
      if (out.comps && typeof out.comps === "object" && !Array.isArray(out.comps)) {
        const comps = { ...(out.comps as Record<string, unknown>) };
        if (comps.searchUrl && comps.searchUrl === out.compSearchUrl) {
          delete comps.searchUrl;
        }
        if (Array.isArray(comps.listings)) {
          comps.listings = comps.listings.slice(0, 3).map((l) => {
            if (!l || typeof l !== "object" || Array.isArray(l)) return l;
            const item = l as Record<string, unknown>;
            return {
              ...(item.price !== undefined ? { price: item.price } : {}),
              ...(item.exEquivalent !== undefined ? { exEquivalent: item.exEquivalent } : {}),
              ...(item.chaosEquivalent !== undefined ? { chaosEquivalent: item.chaosEquivalent } : {}),
              ...(item.ilvl !== undefined ? { ilvl: item.ilvl } : {}),
              ...(Array.isArray(item.keyRolls) ? { keyRolls: item.keyRolls.slice(0, 3) } : {}),
              ...(item.ageLabel !== undefined ? { ageLabel: item.ageLabel } : {}),
              ...(item.directUrl !== undefined ? { directUrl: item.directUrl } : {}),
            };
          });
        }
        if (out.priceStatus === "live_verified") {
          delete comps.levels;
        }
        out.comps = comps;
      }
      return out;
    }

    case "poe2_explain_mechanic": {
      const out: Record<string, unknown> = { ...rec };
      if (Array.isArray(out.matches)) {
        out.matches = out.matches.map((m) => {
          if (!m || typeof m !== "object" || Array.isArray(m)) return m;
          const entry = m as Record<string, unknown>;
          return {
            ...(entry.id !== undefined ? { id: entry.id } : {}),
            ...(entry.topic !== undefined ? { topic: entry.topic } : {}),
            ...(entry.summary !== undefined ? { summary: entry.summary } : {}),
          };
        });
      }
      if (out.matched && typeof out.matched === "object" && !Array.isArray(out.matched)) {
        const m = { ...(out.matched as Record<string, unknown>) };
        delete m.keywords;
        out.matched = m;
      }
      if (Array.isArray(out.related)) {
        out.related = out.related.map((r) => {
          if (!r || typeof r !== "object" || Array.isArray(r)) return r;
          const entry = r as Record<string, unknown>;
          return {
            ...(entry.id !== undefined ? { id: entry.id } : {}),
            ...(entry.topic !== undefined ? { topic: entry.topic } : {}),
            ...(entry.summary !== undefined ? { summary: entry.summary } : {}),
          };
        });
      }
      return out;
    }

    case "poe2_search_knowledge": {
      const out: Record<string, unknown> = { ...rec };
      if (Array.isArray(out.results)) {
        out.results = out.results.map((r, idx) => {
          if (!r || typeof r !== "object" || Array.isArray(r)) return r;
          const entry = r as Record<string, unknown>;
          const rules = Array.isArray(entry.rules) ? (idx === 0 ? entry.rules : entry.rules.slice(0, 2)) : undefined;
          return {
            ...(entry.id !== undefined ? { id: entry.id } : {}),
            ...(entry.topic !== undefined ? { topic: entry.topic } : {}),
            ...(entry.summary !== undefined ? { summary: entry.summary } : {}),
            ...(rules !== undefined ? { rules } : {}),
            ...(Array.isArray(entry.poe1Traps) ? { poe1Traps: entry.poe1Traps } : {}),
          };
        });
      }
      if (out.vaal_enchants && typeof out.vaal_enchants === "object" && !Array.isArray(out.vaal_enchants)) {
        const ve = { ...(out.vaal_enchants as Record<string, unknown>) };
        if (Array.isArray(ve.results)) {
          ve.results = ve.results.map((e) => {
            if (!e || typeof e !== "object" || Array.isArray(e)) return e;
            const item = e as Record<string, unknown>;
            return { mod: item.mod, weight: item.weight };
          });
        }
        out.vaal_enchants = ve;
      }
      if (Array.isArray(out.spectres)) {
        out.spectres = out.spectres.map((s) => {
          if (!s || typeof s !== "object" || Array.isArray(s)) return s;
          const entry = s as Record<string, unknown>;
          const slim: Record<string, unknown> = {};
          for (const k of ["name", "spiritCost", "spirit", "lifeMult", "damageMult", "category", "damageTypes", "skillNames"] as const) {
            if (entry[k] !== undefined) slim[k] = entry[k];
          }
          return slim;
        });
      }
      return out;
    }

    case "poe2_farming_strategy": {
      const out: Record<string, unknown> = { ...rec };
      if (Array.isArray(out.strategies)) {
        out.strategies = out.strategies.map((s) => {
          if (!s || typeof s !== "object" || Array.isArray(s)) return s;
          const item = s as Record<string, unknown>;
          const slim: Record<string, unknown> = {};
          for (const k of [
            "id",
            "name",
            "stage",
            "budget",
            "atlasPointsNeeded",
            "estDivPerHour",
            "estDivPerHourLow",
            "estDivPerHourHigh",
            "mechanics",
            "summary",
            "entryCost",
            "exilemcp_guide_url",
          ] as const) {
            if (item[k] !== undefined) slim[k] = item[k];
          }
          return slim;
        });
      }
      if (Array.isArray(out.antiRecommendations)) {
        out.antiRecommendations = out.antiRecommendations.map((a) => {
          if (!a || typeof a !== "object" || Array.isArray(a)) return a;
          const item = a as Record<string, unknown>;
          return {
            ...(item.id !== undefined ? { id: item.id } : {}),
            ...(item.name !== undefined ? { name: item.name } : {}),
            ...(item.reason !== undefined ? { reason: item.reason } : {}),
          };
        });
      }
      return out;
    }

    case "poe2_craft_coach": {
      const out: Record<string, unknown> = { ...rec };
      if ("item" in out) out.item = stripItemNoise(out.item);
      if (Array.isArray(out.alternatives)) {
        out.alternatives = out.alternatives.slice(0, 3).map((a) => {
          if (!a || typeof a !== "object" || Array.isArray(a)) return a;
          const copy = { ...(a as Record<string, unknown>) };
          if (copy.validation && typeof copy.validation === "object" && !Array.isArray(copy.validation)) {
            const v = { ...(copy.validation as Record<string, unknown>) };
            delete v.reasons;
            delete v.risks;
            copy.validation = v;
          }
          return copy;
        });
      }
      if (out.odds && typeof out.odds === "object" && !Array.isArray(out.odds)) {
        const odds = out.odds as Record<string, unknown>;
        const slimOdds: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(odds)) {
          if (v && typeof v === "object" && !Array.isArray(v)) {
            const sub = { ...(v as Record<string, unknown>) };
            delete sub.matchedTiers;
            slimOdds[k] = sub;
          } else {
            slimOdds[k] = v;
          }
        }
        out.odds = slimOdds;
      }
      return out;
    }

    case "poe2_craft_next": {
      const out: Record<string, unknown> = { ...rec };
      if ("item" in out) out.item = stripItemNoise(out.item);
      if (Array.isArray(out.alternatives)) {
        out.alternatives = out.alternatives.map((a) => {
          if (!a || typeof a !== "object" || Array.isArray(a)) return a;
          const entry = a as Record<string, unknown>;
          return {
            ...(entry.action !== undefined ? { action: entry.action } : {}),
            ...(entry.cost_exalted !== undefined ? { cost_exalted: entry.cost_exalted } : {}),
            ...(entry.hit_prob !== undefined ? { hit_prob: entry.hit_prob } : {}),
            ...(entry.expected_remaining_exalted !== undefined ? { expected_remaining_exalted: entry.expected_remaining_exalted } : {}),
            ...(entry.ev_exalted !== undefined ? { ev_exalted: entry.ev_exalted } : {}),
          };
        });
      }
      return out;
    }

    case "poe2_craft_sweetspot": {
      const out: Record<string, unknown> = { ...rec };
      if (Array.isArray(out.curve) && out.curve.length > 3) {
        const curve = out.curve as Array<Record<string, unknown>>;
        const bestIlvl = out.bestIlvl;
        const bestPt = curve.find((p) => p.ilvl === bestIlvl);
        const ilvl82Pt = curve.find((p) => p.ilvl === 82);
        // First point after bestIlvl where hitProbability drops below bestHitProbability
        const bestHit = typeof out.bestHitProbability === "number" ? out.bestHitProbability : undefined;
        const breakpointPt =
          bestHit !== undefined
            ? curve.find((p) => typeof p.ilvl === "number" && p.ilvl > Number(bestIlvl ?? 0) && typeof p.hitProbability === "number" && p.hitProbability < bestHit)
            : undefined;
        const seen = new Set<unknown>();
        const pts: Array<Record<string, unknown>> = [];
        for (const pt of [bestPt, breakpointPt, ilvl82Pt]) {
          if (pt && !seen.has(pt.ilvl)) {
            seen.add(pt.ilvl);
            pts.push(pt);
          }
        }
        out.curve_points = pts;
        out.curve_omitted = curve.length - pts.length;
        delete out.curve;
      }
      return out;
    }

    case "poe2_entity": {
      const out: Record<string, unknown> = { ...rec };
      if (out.boss && Array.isArray(out.results) && out.results.length > 0) {
        const bossName =
          typeof out.boss === "object" && out.boss !== null && "name" in out.boss
            ? String((out.boss as { name?: unknown }).name ?? "")
            : "";
        const inResults = out.results.some((r) => {
          if (!r || typeof r !== "object") return false;
          const rName = String((r as { name?: unknown }).name ?? "");
          return !bossName || rName === bossName;
        });
        if (inResults) {
          delete out.boss;
        }
      }
      if (Array.isArray(out.results)) {
        out.results = out.results.map((r) => {
          if (!r || typeof r !== "object" || Array.isArray(r)) return r;
          const entry = r as Record<string, unknown>;
          if ("scaling" in entry) {
            return { ...entry, scaling: sampleGemScaling(entry.scaling) };
          }
          return entry;
        });
      }
      return out;
    }

    case "poe2_pob_audit": {
      const out: Record<string, unknown> = { ...rec };
      if (JSON.stringify(out).length <= 44_000) return out;

      // 1. Trim verbose equipped/swap mod lists while preserving names, bases, runes, and alerts.
      if (out.gear_summary && typeof out.gear_summary === "object" && !Array.isArray(out.gear_summary)) {
        const gs = { ...(out.gear_summary as Record<string, unknown>) };
        if (Array.isArray(gs.weapon_swap_items)) {
          gs.weapon_swap_items = gs.weapon_swap_items.map((w) => {
            if (!w || typeof w !== "object" || Array.isArray(w)) return w;
            const item = { ...(w as Record<string, unknown>) };
            delete item.key_mods;
            delete item.mods;
            return item;
          });
        }
        if (Array.isArray(gs.equipped)) {
          gs.equipped = gs.equipped.map((e) => {
            if (!e || typeof e !== "object" || Array.isArray(e)) return e;
            const item = { ...(e as Record<string, unknown>) };
            if (Array.isArray(item.key_mods) && item.key_mods.length > 4) {
              item.key_mods = item.key_mods.slice(0, 4);
            }
            if (Array.isArray(item.mods) && item.mods.length > 4) {
              item.mods = item.mods.slice(0, 4);
            }
            return item;
          });
        }
        out.gear_summary = gs;
      }
      if (JSON.stringify(out).length <= 44_000) return out;

      // 2. Trim verbose tree_summary lists (keep empty socket landmarks and counts).
      if (out.tree_summary && typeof out.tree_summary === "object" && !Array.isArray(out.tree_summary)) {
        const ts = { ...(out.tree_summary as Record<string, unknown>) };
        if (Array.isArray(ts.jewel_sockets)) {
          ts.jewel_sockets = ts.jewel_sockets.map((s) => {
            if (!s || typeof s !== "object" || Array.isArray(s)) return s;
            const sock = { ...(s as Record<string, unknown>) };
            if (sock.occupied === true) delete sock.nearby_notables;
            return sock;
          });
        }
        if (Array.isArray(ts.notables) && ts.notables.length > 20) {
          ts.notables_omitted = ts.notables.length - 20;
          ts.notables = ts.notables.slice(0, 20);
        }
        out.tree_summary = ts;
      }
      if (JSON.stringify(out).length <= 44_000) return out;

      // 3. Compact item_rarity sources if still large.
      if (out.item_rarity && typeof out.item_rarity === "object" && !Array.isArray(out.item_rarity)) {
        const ir = { ...(out.item_rarity as Record<string, unknown>) };
        if (Array.isArray(ir.sources) && ir.sources.length > 4) {
          ir.sources = ir.sources.slice(0, 4);
        }
        out.item_rarity = ir;
      }
      if (JSON.stringify(out).length <= 44_000) return out;

      // 4. Trim secondary verbose ledgers (not_counted, build_interactions, slot_constraints) as safeguard.
      for (const k of ["not_counted", "build_interactions", "slot_constraints", "scaling_profile"] as const) {
        if (JSON.stringify(out).length <= 44_000) break;
        const val = out[k];
        if (Array.isArray(val) && val.length > 4) {
          out[k] = val.slice(0, 4);
        } else if (val && typeof val === "object" && !Array.isArray(val)) {
          const obj = { ...(val as Record<string, unknown>) };
          for (const [subK, subV] of Object.entries(obj)) {
            if (Array.isArray(subV) && subV.length > 4) {
              obj[subK] = subV.slice(0, 4);
            }
          }
          out[k] = obj;
        }
      }
      if (JSON.stringify(out).length > 46_000 && "ui_card" in out) {
        delete out.ui_card;
      }
      return out;
    }

    default:
      return data;
  }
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
    verifiedOverride?: { verifiedByRulesEngine: boolean; confidence: ProvenanceConfidence };
  },
) {
  const verbose = isVerboseMode(metaOpts?.args);
  const includeWiki = metaOpts?.args?.include_wiki === true;
  const stamped = stampProvenance(
    data,
    patch,
    metaOpts?.toolName,
    { includeWiki },
    metaOpts?.extraProvenance,
    metaOpts?.verifiedOverride,
  );
  const ui = metaOpts?.toolName ? buildToolUiMeta(metaOpts.toolName, stamped) : null;
  const elicitation =
    metaOpts?.toolName && metaOpts.args
      ? buildElicitationHint(metaOpts.toolName, metaOpts.args, metaOpts.elicitationCaps ?? { form: false, url: false })
      : null;

  const enriched: Record<string, unknown> = {
    ...stamped,
    ...(ui ? { ui_card: ui.card } : {}),
    ...(elicitation?.request && (elicitation.supported || elicitation.url_supported || verbose)
      ? { elicitation_hint: elicitation }
      : {}),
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

function collectAllocatedNodeIdsFromBuild(parsed: ParsedPobBuild | null): number[] {
  if (!parsed) return [];
  return Array.from(
    new Set([
      ...parsed.passiveNodeIds,
      ...(parsed.weaponSet1NodeIds ?? []),
      ...(parsed.weaponSet2NodeIds ?? []),
      ...(parsed.weaponSet3NodeIds ?? []),
    ]),
  );
}

function buildJewelSocketSvgOptions(
  parsed: ParsedPobBuild | null,
  focusSocketIds?: number[],
  explicitRadii?: Map<number, number>,
): PassiveTreeJewelSocketOption[] {
  const byId = new Map<number, PassiveTreeJewelSocketOption>();
  if (parsed?.jewels) {
    for (const j of parsed.jewels) {
      if (!Number.isInteger(j.nodeId) || j.nodeId <= 0) continue;
      const radiusInfo = detectRadiusJewel(j);
      byId.set(j.nodeId, {
        id: j.nodeId,
        label: j.name || j.base || `Socket #${j.nodeId}`,
        ...(radiusInfo ? { radius: radiusInfo.radius_units } : {}),
      });
    }
  }
  if (focusSocketIds && focusSocketIds.length > 0) {
    const focused: PassiveTreeJewelSocketOption[] = [];
    for (const id of focusSocketIds) {
      if (!Number.isInteger(id) || id <= 0) continue;
      const existing = byId.get(id);
      const overrideRadius = explicitRadii?.get(id);
      focused.push({
        id,
        label: existing?.label ?? `Socket #${id}`,
        ...(overrideRadius !== undefined
          ? { radius: overrideRadius }
          : existing?.radius !== undefined
            ? { radius: existing.radius }
            : {}),
      });
    }
    return focused;
  }
  if (explicitRadii) {
    for (const [id, radius] of explicitRadii.entries()) {
      const existing = byId.get(id);
      byId.set(id, {
        id,
        label: existing?.label ?? `Socket #${id}`,
        radius,
      });
    }
  }
  return Array.from(byId.values());
}

function renderPassiveTreeSvgFields(params: {
  title: string;
  subtitle?: string;
  className?: string;
  ascendancy?: string;
  allocatedIds: number[];
  highlightPathIds?: number[];
  jewelSockets?: PassiveTreeJewelSocketOption[];
  svgMode?: unknown;
  outPathRaw?: unknown;
  allowLocalFiles: boolean;
  dataPath?: string;
}): SvgOutputFields {
  const svgRaw =
    params.svgMode === "overview"
      ? renderPassiveTreeOverviewSvg({
          title: params.title,
          subtitle: params.subtitle,
          className: params.className,
          ascendancy: params.ascendancy,
          allocatedIds: params.allocatedIds,
          highlightPathIds: params.highlightPathIds,
          dataPath: params.dataPath,
        })
      : renderPassiveTreeClusterSvg({
          title: params.title,
          subtitle: params.subtitle,
          allocatedIds: params.allocatedIds,
          highlightPathIds: params.highlightPathIds,
          jewelSockets: params.jewelSockets,
          dataPath: params.dataPath,
        });
  return maybeWriteSvgFile(svgRaw, params.outPathRaw, params.allowLocalFiles);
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
function getAutoHydratedProfile(): PlayerMemoryProfile | undefined {
  if (process.env.VITEST && !process.env.EXILE_MCP_MEMORY_PATH?.trim()) {
    return undefined;
  }
  return loadPlayerMemory().profile;
}

function getAutoLoadedBuildConstraints(): BuildConstraints | null {
  if (process.env.VITEST && !process.env.EXILE_MCP_MEMORY_PATH?.trim()) {
    return null;
  }
  return loadBuildConstraints();
}

const CONSTRAINTS_PAYLOAD_SAFE_BYTES = 47_500;

function attachConstraintsSafe(
  payload: Record<string, unknown>,
  activeConstraints: BuildConstraints | null,
  appliedConstraints: string[] = [],
): Record<string, unknown> {
  if (!activeConstraints && appliedConstraints.length === 0) return payload;
  const candidate: Record<string, unknown> = {
    ...payload,
    ...(activeConstraints ? { active_constraints: activeConstraints } : {}),
    ...(appliedConstraints.length > 0 ? { applied_constraints: appliedConstraints } : {}),
  };
  try {
    if (JSON.stringify(candidate).length < CONSTRAINTS_PAYLOAD_SAFE_BYTES) {
      return candidate;
    }
    if (appliedConstraints.length > 0) {
      const compactCandidate: Record<string, unknown> = {
        ...payload,
        applied_constraints: appliedConstraints,
      };
      if (JSON.stringify(compactCandidate).length < CONSTRAINTS_PAYLOAD_SAFE_BYTES) {
        return compactCandidate;
      }
    }
  } catch {
    // Never break tool output if serialization fails.
  }
  return payload;
}

export function mergeToolGroupedArgs(name: string, args: Record<string, unknown>): Record<string, unknown> {
  let merged = args;
  const groupKeys = TOOL_GROUP_KEYS[name];
  if (groupKeys) {
    for (const key of groupKeys) {
      merged = mergeGroupedArg(merged, key);
    }
  }
  return merged;
}

export function createServerDispatch(ctx: ServerDispatchContext): ServerDispatch {
  const {
    opts,
    profile,
    allowLocalFiles,
    exposedTools,
    patch,
    defaultLeague,
    resolveLocalText,
    getClientInfo,
    getLatestUpdateNotice,
    hasNotifiedUpdate,
    markUpdateNotified,
    classifyToolError,
    attachUpdateAvailableNotice,
    attachNextToolHints,
    parseLeagueMode,
    recordToolTiming,
    handleRecursive,
  } = ctx;
  const handle = handleRecursive;
  const resolveEffectiveDefaultLeague = (argsLeague: unknown): string | undefined => {
    if (typeof argsLeague === "string" && argsLeague.trim()) return defaultLeague;
    if (defaultLeague) return defaultLeague;
    return getAutoHydratedProfile()?.league;
  };
  const resolvePool = opts.resolvePool ?? ((base: string) => resolveBundledModPool(base, opts.dataPath));
  const assertValidCraftPrices = (raw: unknown) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
    const unknownPriceKeys = validateCraftPriceOverrides(raw);
    if (unknownPriceKeys.length > 0) {
      throw new Error(
        `Unknown prices key(s): ${unknownPriceKeys.join(", ")}. Both camelCase and snake_case are accepted. Valid names: ${VALID_CRAFT_PRICE_KEYS.join(", ")}`,
      );
    }
  };
  const needPool = (base: string): ModPoolSpec => {
    const p = resolvePool(base);
    if (!p) {
      throw new Error(formatMissingModPoolError(base, opts.dataPath));
    }
    return p;
  };

  const handleCompletionComplete = (id: string | number | null, req: JsonRpcRequest): JsonRpcResponse => {
      const ref =
        req.params?.ref && typeof req.params.ref === "object" && !Array.isArray(req.params.ref)
          ? (req.params.ref as Record<string, unknown>)
          : {};
      const arg =
        req.params?.argument && typeof req.params.argument === "object" && !Array.isArray(req.params.argument)
          ? (req.params.argument as Record<string, unknown>)
          : {};
      const argName = typeof arg.name === "string" ? arg.name.trim() : "";
      const argValue = typeof arg.value === "string" ? arg.value : "";
      const refType = typeof ref.type === "string" ? ref.type : "";
      let candidates: readonly string[] = [];

      if (refType === "ref/prompt") {
        if (argName === "base") {
          candidates = listBundledModPoolClasses(opts.dataPath);
        } else {
          candidates = PROMPT_COMPLETION_VALUES[argName] ?? [];
        }
      } else if (refType === "ref/resource") {
        if (argName === "base") {
          candidates = listBundledModPoolClasses(opts.dataPath);
        } else if (argName === "kind") {
          candidates = RESOURCE_ENTITY_KINDS;
        } else if (argName === "topic") {
          candidates = [
            ...POE2_MECHANICS_1_0.map((m) => m.id),
            ...POE2_MECHANICS_1_0.map((m) => m.topic),
          ];
        }
      }

      return { jsonrpc: "2.0", id, result: buildCompletionResult(candidates, argValue) };
  };

  const handleResourcesRead = (id: string | number | null, req: JsonRpcRequest): JsonRpcResponse => {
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
          text = renderPlayerMemoryContext(loadPlayerMemory(), loadBuildConstraints());
          break;
        case "exile-mcp://overlay/tablet-tab": {
          const snapshot = readTabletTabSnapshot();
          const config = readTabletTabConfig();
          text = JSON.stringify({
            available: Boolean(snapshot),
            snapshotPath: resolveTabletSnapshotPath(),
            config: {
              source: config.source,
              league: config.league,
              accountName: config.accountName || null,
              tabName: config.tabName,
              isQuad: config.isQuad,
            },
            snapshot,
            hint: snapshot
              ? "Use snapshot.tablets and snapshot.reforgeGroups to advise on which tablets to sell, alch, aug, regal, exalt, or 3-to-1 at the Forgemaster's Bench."
              : "No tablet tab snapshot captured yet. Configure your public unpriced stash tab (AccountName#1234 + tab name) in the exile-mcp overlay and click Refresh Tab (POST /api/stash/tablets/refresh).",
          });
          break;
        }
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
        default: {
          const modPoolMatch = uri.match(/^exile-mcp:\/\/mod-pool\/([^/?#]+)$/);
          if (modPoolMatch) {
            const base = decodeUriSegment(modPoolMatch[1]!);
            if (!base) {
              return { jsonrpc: "2.0", id, error: { code: -32602, message: `Invalid mod-pool URI: ${uri}` } };
            }
            try {
              const pool = inspectModPool({ base_type: base });
              text = JSON.stringify({ patch, ...pool });
            } catch {
              const customPool = resolvePool(base);
              if (!customPool) {
                return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown mod pool base: ${base}` } };
              }
              text = JSON.stringify({
                patch,
                resolved_class: customPool.itemClass,
                total_matching: customPool.tiers.length,
                mods: customPool.tiers.slice(0, 50),
              });
            }
            break;
          }

          const entityMatch = uri.match(/^exile-mcp:\/\/entity\/([^/?#]+)\/([^/?#]+)$/);
          if (entityMatch) {
            const rawKindDecoded = decodeUriSegment(entityMatch[1]!);
            const query = decodeUriSegment(entityMatch[2]!);
            if (!rawKindDecoded || !query) {
              return { jsonrpc: "2.0", id, error: { code: -32602, message: `Invalid entity URI: ${uri}` } };
            }
            const rawKind = rawKindDecoded.toLowerCase().replace(/[\s-]+/g, "_");
            try {
              if (rawKind === "notable" || rawKind === "notables" || rawKind === "anoint" || rawKind === "anoints") {
                const anoint = lookupAnointRecipe(query, opts.dataPath);
                if (!anoint.recipe && anoint.matches.length === 0) {
                  return { jsonrpc: "2.0", id, error: { code: -32602, message: `No ${rawKind} matched: ${query}` } };
                }
                text = JSON.stringify({ kind: rawKind.startsWith("anoint") ? "anoint" : "notable", query, ...anoint });
                break;
              }
              if (rawKind === "ascendancy" || rawKind === "ascendancies") {
                const asc = lookupAscendancySmart(query);
                if (!asc.ascendancy && asc.matchedNotables.length === 0 && asc.matches.length === 0) {
                  return { jsonrpc: "2.0", id, error: { code: -32602, message: `No ascendancy matched: ${query}` } };
                }
                text = JSON.stringify({ kind: "ascendancy", query, ...asc });
                break;
              }
              if (rawKind === "boss" || rawKind === "bosses" || rawKind === "monster" || rawKind === "monsters") {
                const boss = lookupBossEntitySmart(query);
                if (!boss) {
                  return { jsonrpc: "2.0", id, error: { code: -32602, message: `No boss matched: ${query}` } };
                }
                text = JSON.stringify({ kind: rawKind.startsWith("monster") ? "monster" : "boss", query, boss });
                break;
              }
              if (rawKind === "spectre" || rawKind === "spectres") {
                const spectres = searchSpectresSmart(query, 15);
                if (spectres.length === 0) {
                  return { jsonrpc: "2.0", id, error: { code: -32602, message: `No spectre matched: ${query}` } };
                }
                text = JSON.stringify({ kind: "spectre", query, count: spectres.length, results: spectres });
                break;
              }
              if (rawKind === "vaal_enchant" || rawKind === "vaal_enchants" || rawKind === "vaal") {
                const pool = searchVaalEnchantsSmart(query, 20);
                if (pool.results.length === 0) {
                  return { jsonrpc: "2.0", id, error: { code: -32602, message: `No vaal enchant matched: ${query}` } };
                }
                text = JSON.stringify({ kind: "vaal_enchant", ...pool });
                break;
              }
              if (rawKind === "keyword" || rawKind === "keywords") {
                const kw = lookupKeyword(query, { limit: 10 });
                if (!kw.keyword && kw.matches.length === 0) {
                  return { jsonrpc: "2.0", id, error: { code: -32602, message: `No keyword matched: ${query}` } };
                }
                text = JSON.stringify({ kind: "keyword", query, ...kw });
                break;
              }
              if (rawKind === "world_area" || rawKind === "world_areas" || rawKind === "area" || rawKind === "areas") {
                const areas = lookupWorldArea(query, 20);
                if (areas.length === 0) {
                  return { jsonrpc: "2.0", id, error: { code: -32602, message: `No area matched: ${query}` } };
                }
                text = JSON.stringify({ kind: "world_area", query, count: areas.length, results: areas });
                break;
              }
              const normalizedKind = normalizeEntityKind(rawKind);
              if (!normalizedKind) {
                return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown entity kind: ${rawKindDecoded}` } };
              }
              const lookedUp = lookupEntity({ kind: normalizedKind, query });
              const enriched = lookedUp.results.map((entry) => {
                if (entry.kind === "gem") {
                  const scaling = lookupGemScaling(entry.name).gem;
                  return scaling ? { ...entry, scaling } : entry;
                }
                return entry;
              });
              text = JSON.stringify({ ...lookedUp, results: enriched });
              break;
            } catch (err) {
              return {
                jsonrpc: "2.0",
                id,
                error: { code: -32602, message: err instanceof Error ? err.message : `Entity lookup failed: ${uri}` },
              };
            }
          }

          const mechanicMatch = uri.match(/^exile-mcp:\/\/mechanic\/([^/?#]+)$/);
          if (mechanicMatch) {
            const topic = decodeUriSegment(mechanicMatch[1]!);
            if (!topic) {
              return { jsonrpc: "2.0", id, error: { code: -32602, message: `Invalid mechanic URI: ${uri}` } };
            }
            const topicLower = topic.toLowerCase();
            const exact = POE2_MECHANICS_1_0.find((m) => m.id.toLowerCase() === topicLower);
            if (exact) {
              text = JSON.stringify({ patch, mechanic: exact });
              break;
            }
            const explained = explainMechanic(topic);
            if (!explained.matched && explained.matches.length === 0) {
              return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown mechanic topic: ${topic}` } };
            }
            text = JSON.stringify(explained);
            break;
          }

          return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown resource URI: ${uri}` } };
        }
      }
      return {
        jsonrpc: "2.0",
        id,
        result: { contents: [{ uri, mimeType, text }] },
      };
  };

  const handleToolsCall = async (
    id: string | number | null,
    req: JsonRpcRequest,
    args: Record<string, unknown>,
    effectiveClientSupportsUi: boolean,
    effectiveElicitationCaps: ClientElicitationCapabilities,
  ): Promise<JsonRpcResponse> => {
    const name = String(req.params?.name ?? "");
    const clientInfo = getClientInfo();
    const latestUpdateNotice = getLatestUpdateNotice();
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

        // Enforce compact-by-default projection, allowlist-by-default provenance, confidence tier, UI-capability gating, and EXILE_MCP_MAX_BYTES on content[0].text.
        if (effectiveOk && resObj?.structuredContent && typeof resObj.structuredContent === "object" && !Array.isArray(resObj.structuredContent)) {
          const compacted = isVerboseMode(args)
            ? resObj.structuredContent
            : (compactToolPayload(name, resObj.structuredContent) as Record<string, unknown>);
          resObj.structuredContent = compacted;
          const sc = compacted;
          const includeWiki = args.include_wiki === true;
          const isCompactedBatch =
            name === "poe2_module" &&
            args.action === "batch" &&
            args.compact === true &&
            Array.isArray(sc.results) &&
            sc.provenance &&
            typeof sc.provenance === "object" &&
            !Array.isArray(sc.provenance);
          const existingProv =
            sc.provenance && typeof sc.provenance === "object" && !Array.isArray(sc.provenance)
              ? (sc.provenance as Record<string, unknown>)
              : { engine: "exile-mcp", version: EXILE_MCP_VERSION, patch, data_vintage: formatDataVintage() };
          const verifiedByRulesEngine =
            isCompactedBatch && typeof existingProv.verifiedByRulesEngine === "boolean"
              ? existingProv.verifiedByRulesEngine
              : isRulesEngineVerified(sc, name, { includeWiki });
          const confidence =
            isCompactedBatch && typeof existingProv.confidence === "string"
              ? (existingProv.confidence as ProvenanceConfidence)
              : computeProvenanceConfidence(sc, name, verifiedByRulesEngine, { includeWiki });
          sc.provenance = { ...existingProv, verifiedByRulesEngine, confidence };
          const first = resObj.content?.[0];
          if (first && typeof first.text === "string" && first.text.startsWith("{")) {
            const emitUiInText = Boolean(effectiveClientSupportsUi || args.include_ui_card === true);
            const textObj = emitUiInText ? sc : stripUiCardFromRecord(sc);
            const maxBytes = parseMaxBytesEnv();
            if (maxBytes !== null) {
              const budgeted = applyResponseByteBudget(textObj, maxBytes);
              first.text = budgeted.json;
              if (budgeted.truncated) {
                resObj.structuredContent = budgeted.payload;
              }
            } else {
              first.text = JSON.stringify(textObj);
            }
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
          (!hasNotifiedUpdate() || name === "exile-mcp_status")
        ) {
          const attached = attachUpdateAvailableNotice(resObj, latestUpdateNotice);
          if (attached && name !== "exile-mcp_status") {
            markUpdateNotified();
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
        // Smart default for poe2_meta_snapshot when action is omitted:
        // default to "compare" when code_or_xml is provided, otherwise "list".
        if (name === "poe2_meta_snapshot") {
          const base = args && typeof args === "object" && !Array.isArray(args) ? args : {};
          const actionVal = base.action;
          const missingAction =
            actionVal === undefined ||
            actionVal === null ||
            (typeof actionVal === "string" && actionVal.trim() === "");
          if (missingAction) {
            const nestedOpts =
              base.options && typeof base.options === "object" && !Array.isArray(base.options)
                ? (base.options as Record<string, unknown>)
                : undefined;
            const codeCandidate = base.code_or_xml ?? nestedOpts?.code_or_xml;
            const hasCode = typeof codeCandidate === "string" && codeCandidate.trim().length > 0;
            args = { ...base, action: hasCode ? "compare" : "list" };
          }
        }
        const zodSchema = TOOL_ZOD_SCHEMAS.get(name);
        if (zodSchema) {
          const parsed = zodSchema.safeParse(args ?? {});
          if (!parsed.success) {
            const issueLines = parsed.error.issues.map((issue) => {
              const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
              return `${path}: ${issue.message}`;
            });
            const msg = `Invalid arguments for ${name}: ${issueLines.join("; ")}`;
            return finish(
              {
                jsonrpc: "2.0",
                id,
                result: {
                  isError: true,
                  content: [{ type: "text", text: `${msg}\n\n${FEEDBACK_HINT}` }],
                  structuredContent: {
                    error: "invalid_arguments",
                    tool: name,
                    message: msg,
                    issues: parsed.error.issues.map((issue) => ({
                      path: issue.path.join("."),
                      code: issue.code,
                      message: issue.message,
                    })),
                  },
                },
              },
              false,
              new Error(msg),
            );
          }
          if (parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)) {
            args = parsed.data as Record<string, unknown>;
          }
        }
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
                  release_channel: {
                    current: isNightlyVersion(EXILE_MCP_VERSION) ? "nightly" : "stable",
                    stable_cadence: "weekly",
                    nightly_cadence: "daily (05:00 UTC)",
                    summary: "Weekly stable releases (@latest) · Daily opt-in builds (@nightly, 05:00 UTC)",
                    switch_to_nightly: "npx -y exile-mcp@nightly",
                    switch_to_stable: "npx -y exile-mcp@latest",
                  },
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
          case "poe2_regex": {
            if (typeof args.diagnose_regex === "string" && args.diagnose_regex.length > 0) {
              const testItems = Array.isArray(args.test_items) ? args.test_items.map(String) : [];
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(diagnosePoe2Regex(args.diagnose_regex, testItems), patch),
              };
            }
            const toList = (v: unknown): string[] =>
              Array.isArray(v)
                ? v.map(String)
                : typeof v === "string" && v.trim()
                  ? [v]
                  : [];
            const regexInput: CompileRegexInput = { ...(args as CompileRegexInput) };
            if (args.avoid !== undefined) {
              const merged = [...toList(regexInput.exclude), ...toList(args.avoid)];
              if (merged.length > 0) regexInput.exclude = merged;
            }
            if (args.want !== undefined) {
              const merged = [...toList(regexInput.wanted_mods), ...toList(args.want)];
              if (merged.length > 0) regexInput.wanted_mods = merged;
            }
            if (regexInput.min_item_rarity === undefined && typeof args.min_rarity === "number") {
              regexInput.min_item_rarity = args.min_rarity;
            }
            if (
              regexInput.min_waystone_drop === undefined &&
              typeof args.min_waystone_drop_chance === "number"
            ) {
              regexInput.min_waystone_drop = args.min_waystone_drop_chance;
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(compilePoe2Regex(regexInput), patch, {
                toolName: name,
                args: regexInput as Record<string, unknown>,
                elicitationCaps: effectiveElicitationCaps,
              }),
            };
          }
          case "poe2_explain_mechanic":
            return { jsonrpc: "2.0", id, result: textResult(explainMechanic(String(args.topic ?? "")), patch) };
          case "poe2_search_knowledge": {
            const query = args.query as string;
            if (!query.trim()) {
              throw new KnowledgeQueryError(
                "poe2_search_knowledge requires a non-empty query (keyword, mechanic, item, or category).",
              );
            }
            const local = searchKnowledge(query, {
              category: args.category as string | undefined,
              limit: args.limit as number | undefined,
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
            const out = inspectModPool({
              base_type: args.base_type as string,
              side: args.side as "prefix" | "suffix" | "all" | undefined,
              ilvl: args.ilvl as number | undefined,
              min_mod_level: args.min_mod_level as number | undefined,
              influence: args.influence as ModPoolInfluenceFilter | undefined,
              query: args.query as string | undefined,
              limit: args.limit as number | undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_craft_odds": {
            assertValidCraftPrices(args.prices);
            const target = args.target as string;
            const pool = refineBasePoolForTargets(needPool(args.base as string), [target], opts.dataPath)!;
            if (Boolean(args.compare_levers)) {
              const omensList: string[] = [];
              const omenArg = args.omen as string | undefined;
              if (omenArg && omenArg.trim()) omensList.push(omenArg.trim());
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
                ilvl: args.ilvl as number,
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
            const activeInfluences = extractActiveInfluencesArg(args);
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                computeCraftOdds({
                  pool,
                  ilvl: args.ilvl as number,
                  target,
                  lever: args.lever as string | undefined,
                  omen: args.omen as string | undefined,
                  omens: Array.isArray(args.omens) ? args.omens.map(String) : undefined,
                  catalyst: typeof args.catalyst === "string" ? args.catalyst : undefined,
                  quality: typeof args.quality === "number" ? args.quality : undefined,
                  ...(activeInfluences ? { activeInfluences } : {}),
                }),
                patch,
              ),
            };
          }
          case "poe2_craft_sweetspot": {
            const targets = args.targets as string[];
            const pool = refineBasePoolForTargets(needPool(args.base as string), targets, opts.dataPath)!;
            const activeInfluences = extractActiveInfluencesArg(args);
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                computeIlvlSweetspot({
                  pool,
                  targets,
                  lever: args.lever as string | undefined,
                  omen: args.omen as string | undefined,
                  ...(activeInfluences ? { activeInfluences } : {}),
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
            const baseName = args.base as string;
            const ilvl = args.ilvl as number;
            const targets = args.targets as string[];
            const pool = refineBasePoolForTargets(needPool(baseName), targets, opts.dataPath)!;
            const serleTriumph = Boolean(args.serle_triumph);
            const astridCreativityEnabled = Boolean(args.astrid_creativity);
            const fracturedMods = args.fractured_mods as string[] | undefined;
            const activeInfluences = extractActiveInfluencesArg(args);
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
              ...(activeInfluences ? { activeInfluences } : {}),
              quality: args.quality as number | undefined,
              partialHitResaleEx: args.partial_hit_resale_ex as number | undefined,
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
                  website_guide: buildCraftingWebsiteGuide(baseName, targets),
                  strategic_flow:
                    "PoE 2 1.0 endgame flow: fracture key prefix/suffix (4+ fracturable mods, before Desecrating; Desecrated mods cannot be fractured) -> omen-guided Exalt/Chaos (Sinistral = prefix, Dextral = suffix) -> deterministic Perfect Essence/Alloy swap -> Desecrate last -> Divine within tier.",
                },
                patch,
                {
                  toolName: name,
                  args,
                  elicitationCaps: effectiveElicitationCaps,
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
            const itemText = resolveLocalText(args.item_text as string);
            const parsed = parsePoe2Item(itemText);
            const pool =
              (typeof args.base === "string" && args.base.trim() ? resolvePool(args.base.trim()) : null) ??
              (parsed.baseType ? resolvePool(parsed.baseType) : null) ??
              (parsed.itemClass ? resolvePool(parsed.itemClass) : null) ??
              needPool(String(args.base ?? parsed.baseType ?? parsed.itemClass ?? ""));
            const targets = args.targets as string[];
            const keep = Array.isArray(args.keep) ? args.keep.map(String) : undefined;
            const nextBaseForGuide =
              (typeof args.base === "string" && args.base.trim()) ||
              parsed.baseType ||
              parsed.itemClass ||
              "";
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  ...guardMidCraft(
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
                  website_guide: buildCraftingWebsiteGuide(nextBaseForGuide, targets),
                },
                patch,
                {
                  toolName: "poe2_craft_next",
                  args,
                  elicitationCaps: effectiveElicitationCaps,
                  extraProvenance: { price_source: priceSource },
                },
              ),
            };
          }
          case "poe2_craft_coach": {
            assertValidCraftPrices(args.prices);
            const itemText = resolveLocalText(args.item_text as string);
            const targets = args.targets as string[];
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
            const coachWebsiteGuide = buildCraftingWebsiteGuide(
              coachResult.item?.baseType || coachResult.item?.itemClass || "",
              targets,
            );
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                svgFields
                  ? { ...coachResult, ...svgFields, website_guide: coachWebsiteGuide }
                  : { ...coachResult, website_guide: coachWebsiteGuide },
                patch,
              ),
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
              (args.code_or_xml as string | undefined)?.trim() ||
              (args.code_or_url as string | undefined)?.trim() ||
              (args.pob_code as string | undefined)?.trim() ||
              (args.pob_file as string | undefined)?.trim() ||
              (args.pob_path as string | undefined)?.trim() ||
              (args.code as string | undefined)?.trim() ||
              "";
            const pobInput = explicitPob || (allowLocalFiles ? (getAutoHydratedProfile()?.pob_path ?? "") : "");
            const resolved = await resolvePobInput(pobInput);
            const includeSlotImpact = args.include_slot_impact === true;
            const engineMode = resolveEngine().mode;
            const audit =
              engineMode !== "none"
                ? await auditPobBuildWithEngine(resolved, { include_slot_impact: includeSlotImpact })
                : auditPobBuild(parsePobBuild(resolved), { include_slot_impact: includeSlotImpact });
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
                  elicitationCaps: effectiveElicitationCaps,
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
            const activeWeaponSet = args.active_weapon_set as 1 | 2 | 3 | undefined;
            const mainSkill = args.main_skill as string | number | undefined;
            const exportCode = args.export_code === true;
            const saveAs = args.save_as;
            const activeConstraints = getAutoLoadedBuildConstraints();
            const constraintsArg = activeConstraints ?? undefined;
            let out: Record<string, unknown>;
            if (changes.length || compare?.length || activeWeaponSet !== undefined || mainSkill !== undefined || exportCode || saveAs !== undefined) {
              out = await runWhatIf(input, changes, { compare, skillDps, activeWeaponSet, mainSkill, exportCode, saveAs, allowLocalFiles, constraints: constraintsArg });
            } else if (resolveEngine().mode !== "none") {
              const baseline = await runWhatIf(input, [], { skillDps, constraints: constraintsArg });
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
            out = attachConstraintsSafe(out, activeConstraints);
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_pob_tree": {
            const rawCode = String(args.code_or_xml ?? args.code_or_url ?? "").trim();
            const fromArg = (args.from as string | undefined)?.trim() ?? "";
            const toArg = (args.to as string | undefined)?.trim() ?? "";
            const branchToArg = (args.branch_to as string | undefined)?.trim() ?? "";
            const targetsArg = ((args.targets as string[] | undefined) ?? [])
              .map((t) => t.trim())
              .filter(Boolean);
            const socketArg = (args.socket as string | undefined)?.trim() ?? "";
            const radiusArg =
              typeof args.radius === "string" || typeof args.radius === "number"
                ? args.radius
                : undefined;

            const wantsSvg = args.render_svg === true || Boolean((args.svg_out_path as string | undefined)?.trim());

            if (socketArg !== "") {
              const radiusRes = inspectJewelSocketRadius({ socket: socketArg, radius: radiusArg });
              let svgFields: SvgOutputFields | undefined;
              if (wantsSvg) {
                const parsedForSvg = rawCode ? parsePobBuild(await resolvePobInput(rawCode)) : null;
                const targetSockets =
                  radiusRes.socket.name === "all"
                    ? (radiusRes.sockets ?? []).map((s) => s.socket.id)
                    : [radiusRes.socket.id];
                const radiiMap = new Map<number, number>(
                  targetSockets.map((sid) => [sid, radiusRes.radius_units]),
                );
                const jewelSockets = buildJewelSocketSvgOptions(parsedForSvg, targetSockets, radiiMap);
                const allocatedIds = parsedForSvg
                  ? collectAllocatedNodeIdsFromBuild(parsedForSvg)
                  : targetSockets;
                svgFields = renderPassiveTreeSvgFields({
                  title:
                    radiusRes.socket.name === "all"
                      ? `Jewel Sockets (${radiusRes.radius})`
                      : `Jewel Socket #${radiusRes.socket.id} (${radiusRes.radius})`,
                  subtitle: `${radiusRes.counts.notables} notables · ${radiusRes.counts.small} small passives in ${radiusRes.radius_units}u radius`,
                  className: parsedForSvg?.className || undefined,
                  ascendancy: parsedForSvg?.ascendancy || undefined,
                  allocatedIds,
                  jewelSockets,
                  svgMode: args.svg_mode,
                  outPathRaw: args.svg_out_path,
                  allowLocalFiles,
                  dataPath: opts.dataPath,
                });
              }
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...radiusRes,
                    ...(svgFields ?? {}),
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
              let parsedForSteiner: ParsedPobBuild | null = null;
              let effectiveFrom = fromArg;
              if (rawCode) {
                parsedForSteiner = parsePobBuild(await resolvePobInput(rawCode));
                allocated = parsedForSteiner.passiveNodeIds;
                if (!effectiveFrom) {
                  effectiveFrom = parsedForSteiner.className || (allocated[0] ? String(allocated[0]) : "");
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
              const steinerPathIds = steinerRes.path.map((n) => n.id);
              const svgFields = wantsSvg
                ? renderPassiveTreeSvgFields({
                    title: `Path to ${steinerRes.targets.map((t) => t.name).join(", ")}`,
                    subtitle: `${steinerRes.point_count} added points (${steinerRes.total_nodes} total nodes)`,
                    className: parsedForSteiner?.className || undefined,
                    ascendancy: parsedForSteiner?.ascendancy || undefined,
                    allocatedIds: parsedForSteiner ? collectAllocatedNodeIdsFromBuild(parsedForSteiner) : steinerPathIds,
                    highlightPathIds: steinerPathIds,
                    jewelSockets: buildJewelSocketSvgOptions(parsedForSteiner),
                    svgMode: args.svg_mode,
                    outPathRaw: args.svg_out_path,
                    allowLocalFiles,
                    dataPath: opts.dataPath,
                  })
                : undefined;
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...steinerRes,
                    ...(svgFields ?? {}),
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
              const svgFields = wantsSvg
                ? renderPassiveTreeSvgFields({
                    title: `Branch to ${branchRes.to.name}`,
                    subtitle: branchRes.already_allocated
                      ? "Already allocated"
                      : `${branchRes.added_points} passive points from ${branchRes.branch_from.name}`,
                    className: parsed.className || undefined,
                    ascendancy: parsed.ascendancy || undefined,
                    allocatedIds: collectAllocatedNodeIdsFromBuild(parsed),
                    highlightPathIds: branchRes.path.map((n) => n.id),
                    jewelSockets: buildJewelSocketSvgOptions(parsed),
                    svgMode: args.svg_mode,
                    outPathRaw: args.svg_out_path,
                    allowLocalFiles,
                    dataPath: opts.dataPath,
                  })
                : undefined;
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...branchRes,
                    ...(svgFields ?? {}),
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
              const shortPathIds = pathRes.path.map((n) => n.id);
              const svgFields = wantsSvg
                ? renderPassiveTreeSvgFields({
                    title: `Path: ${pathRes.from.name} → ${pathRes.to.name}`,
                    subtitle: `${pathRes.point_count} passive points (${pathRes.hop_count} hops)`,
                    allocatedIds: shortPathIds,
                    highlightPathIds: shortPathIds,
                    svgMode: args.svg_mode,
                    outPathRaw: args.svg_out_path,
                    allowLocalFiles,
                    dataPath: opts.dataPath,
                  })
                : undefined;
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...pathRes,
                    ...(svgFields ?? {}),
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
            const parsedTreeBuild = parsePobBuild(resolved);
            const analysis = analyzePobTree(parsedTreeBuild);
            const specComparison = args.compare_specs === true ? compareTreeSpecs(resolved, { dataPath: opts.dataPath }) : undefined;
            const svgFields = wantsSvg
              ? renderPassiveTreeSvgFields({
                  title: `${parsedTreeBuild.ascendancy || parsedTreeBuild.className || "Build"} Passive Tree`,
                  subtitle: `${analysis.regular_points_spent} passives · ${analysis.jewel_sockets.length} jewel sockets`,
                  className: parsedTreeBuild.className || undefined,
                  ascendancy: parsedTreeBuild.ascendancy || undefined,
                  allocatedIds: collectAllocatedNodeIdsFromBuild(parsedTreeBuild),
                  jewelSockets: buildJewelSocketSvgOptions(parsedTreeBuild),
                  svgMode: args.svg_mode ?? "overview",
                  outPathRaw: args.svg_out_path,
                  allowLocalFiles,
                  dataPath: opts.dataPath,
                })
              : undefined;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                {
                  ...analysis,
                  ...(specComparison ? { spec_comparison: specComparison } : {}),
                  ...(svgFields ?? {}),
                },
                patch,
              ),
            };
          }
          case "poe2_pob_spirit": {
            const rawPob =
              (args.code_or_xml as string | undefined) ??
              (typeof args.code_or_url === "string" ? args.code_or_url : "");
            const build = rawPob.trim()
              ? parsePobBuild(await resolvePobInput(rawPob), { assumeQuestRewards: args.assume_quest_rewards !== false })
              : undefined;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                solveSpiritKnapsack({
                  build,
                  maxSpirit: args.max_spirit as number | undefined,
                  reservedSpirit: args.reserved_spirit as number | undefined,
                  archetype: args.archetype as
                    | "minion"
                    | "caster"
                    | "attack"
                    | "bleed"
                    | "es"
                    | "balanced"
                    | undefined,
                  objective: (args.objective as "balanced" | "dps" | "ehp" | undefined) ?? "balanced",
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
                  fireRes: (args.fire_res as number | undefined) ?? 75,
                  coldRes: (args.cold_res as number | undefined) ?? 75,
                  lightningRes: (args.lightning_res as number | undefined) ?? 75,
                  chaosRes: (args.chaos_res as number | undefined) ?? 0,
                  strDeficit: args.str_deficit as number | undefined,
                  dexDeficit: args.dex_deficit as number | undefined,
                  intDeficit: args.int_deficit as number | undefined,
                  availableSockets: (args.available_sockets as number | undefined) ?? 8,
                }),
                patch,
              ),
            };
          case "poe2_pob_supports": {
            const resolved = await resolvePobInput(String(args.code_or_xml ?? args.code_or_url ?? ""));
            const supportResult = await rankSupportGemsWithEngine(resolved, {
              skill_name: args.skill_name as string | undefined,
              top: args.top as number | undefined,
            });
            let payload: SupportSweepResult & { catalog_excluded?: Array<Record<string, unknown>> } = supportResult;
            if (supportResult.calculation === "pob_engine_required") {
              const targetSkill = supportResult.target_skill ?? "";
              const isHeraldOfIce = /\bherald\s+of\s+ice\b/i.test(targetSkill);
              const parsed = parsePobBuild(resolved);
              const hintText = `${targetSkill} ${parsed.className} ${parsed.ascendancy}`.toLowerCase();
              const attackHintText = hintText.replace(/\b(?:blade vortex|ethereal knives|blade plunge|herald of ice)\b/gi, "");
              const inferredTags = new Set<string>();
              if (!isHeraldOfIce && /bow|arrow|snipe|spear|dagger|sword|blade|parry|slam|cyclone|strike|shot|slash|skewer|worldcutter|eviscerate|perforate|lash|duelist|knight|master at arms|infiltrator|trap|shattering spite|molten forge|blood rage|grenade|bolt|rounds|shards|ballista|sunder|fissure|flurry|assault|twister/i.test(attackHintText)) inferredTags.add("attack");
              if (/spark|arc|frost|fireball|essence drain|contagion|comet|spell|totem|blade vortex|ethereal knives|blade plunge|exsanguinate|dominate|grim pillars|skyfall|spirits of solerai|soul extraction/i.test(hintText)) inferredTags.add("spell");
              if (/poison|chaos|assassin|chayula|lich|viper|cobra|pestilent|decay|infiltrator|shadow|soul extraction/i.test(hintText)) inferredTags.add("chaos");
              if (/lightning|fire|cold|ice|frost|elemental|storm|deadeye|shattering spite|molten forge/i.test(hintText)) inferredTags.add("elemental");
              if (/cold|ice|frost|freeze|chill|glacial|shatter|herald of ice/i.test(hintText)) inferredTags.add("cold");
              if (/fire|ignite|combustion|molten forge|infernal/i.test(hintText)) inferredTags.add("fire");
              if (/phys|bleed|haemorrhage|skewer|eviscerate|perforate|titan|warbringer|duelist|knight|master at arms|ritualist|blood rage|blade vortex|ethereal knives|blade plunge/i.test(hintText)) inferredTags.add("physical");
              if (/bleed|haemorrhage|blood rage|blood reave|gouge/i.test(hintText)) inferredTags.add("bleed");
              if (/raging spirits|skeletal|summon|zombie|spectre|unearth|hound|minion|infernalist|lich/i.test(hintText)) inferredTags.add("minion");
              if (/\btrap\b/i.test(hintText)) inferredTags.add("trap");
              if (/\b(?:sword|blade)\b/i.test(attackHintText)) inferredTags.add("sword");
              if (/\bdagger\b/i.test(hintText)) inferredTags.add("dagger");
              if (/\b(?:assassin|crit)\b/i.test(hintText)) inferredTags.add("crit");
              if (/\bsnipe\b|channell?ing/i.test(hintText)) {
                inferredTags.add("channelling");
                inferredTags.add("perfect_timing");
              }
              if (/arrow|shot|bow|snipe|barrage|spear|lance|spark|fireball|projectile/i.test(hintText)) inferredTags.add("projectile");
              if (/herald of|ice shot|nova|explosion|blast|aoe|area|slam|rain|cascade|storm/i.test(hintText)) inferredTags.add("aoe");

              const hasBowEquipped = parsed.items.some((i) => /\bbow\b/i.test(i.base) && !/\bcrossbow\b/i.test(i.base));
              const isBowSkill =
                /\b(?:bow|arrow|snipe|barrage|quiver|rain of arrows|tornado shot|spiral volley|toxic domain|freezing salvo)\b/i.test(
                  hintText.replace(/\bcrossbow\b/gi, ""),
                ) ||
                (hasBowEquipped && !/\b(?:sword|dagger|axe|mace|slam|strike|eviscerate|sandblast|shock and awe)\b/i.test(targetSkill));
              const profile = {
                fire: inferredTags.has("fire"),
                freezes: inferredTags.has("cold") && !isHeraldOfIce,
                combo: !inferredTags.has("projectile"),
                bow: isBowSkill,
              };
              const removedSet = new Set(POE2_REMOVED_SUPPORTS_1_0.map((n) => n.toLowerCase()));
              const existingNames = new Set(supportResult.recommendations.map((r) => r.name.toLowerCase()));
              const genericTags = new Set(["support", "lineage", "endgame"]);
              const catalogExcluded: Array<Record<string, unknown>> = [];
              for (const cand of POE2_SUPPORT_CATALOG) {
                const lc = cand.name.toLowerCase();
                if (existingNames.has(lc) || removedSet.has(lc)) continue;
                const matchesSpecificTag = cand.tags.some((t) => !genericTags.has(t) && inferredTags.has(t));
                if (!matchesSpecificTag) continue;
                const misfit = supportMisfit(cand.notes, cand.tags, profile);
                if (!misfit) continue;
                catalogExcluded.push({
                  name: cand.name,
                  tier: cand.tier,
                  tags: cand.tags,
                  notes: cand.notes,
                  legal: false,
                  blocked_reason: misfit,
                  dps_source: "unverified_heuristic",
                  provisional: true,
                  dps_delta_pct: null,
                  ehp_delta_pct: null,
                  mana_cost_delta: null,
                  life_cost_delta: null,
                  caveat: OFFLINE_HEURISTIC_CAVEAT,
                });
              }
              payload = {
                ...supportResult,
                dps_source: "unverified_heuristic",
                provisional: true,
                caveat: supportResult.caveat ?? OFFLINE_HEURISTIC_CAVEAT,
                ...(catalogExcluded.length > 0 ? { catalog_excluded: catalogExcluded } : {}),
              };
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(payload, patch),
            };
          }
          case "poe2_pob_tree_next": {
            const rawTreeInput = args.code_or_xml ?? args.code_or_url;
            const resolvedTree = rawTreeInput ? await resolvePobInput(String(rawTreeInput)) : undefined;
            const wsRaw = typeof args.weapon_set === "number" ? args.weapon_set : undefined;
            const treeNextResult = await rankNextTreeNodes({
              code_or_xml: resolvedTree,
              max_distance: args.max_distance as number | undefined,
              focus: args.focus as "balanced" | "dps" | "ehp" | "jewel" | undefined,
              mode: args.mode as TreeRankingMode | undefined,
              metric: args.metric as TreeRankingMetric | undefined,
              weapon_set: wsRaw === 0 || wsRaw === 1 || wsRaw === 2 || wsRaw === 3 ? wsRaw : undefined,
              limit: args.limit as number | undefined,
              main_skill: typeof args.main_skill === "string" || typeof args.main_skill === "number" ? args.main_skill : undefined,
              config:
                args.config && typeof args.config === "object" && !Array.isArray(args.config)
                  ? (Object.fromEntries(
                      Object.entries(args.config as Record<string, unknown>).filter(([, v]) => ["string", "number", "boolean"].includes(typeof v)),
                    ) as Record<string, string | number | boolean>)
                  : undefined,
              dataPath: opts.dataPath,
            });
            const wantsSvg = args.render_svg === true || Boolean((args.svg_out_path as string | undefined)?.trim());
            let svgFields: SvgOutputFields | undefined;
            if (wantsSvg) {
              const parsedBuild = resolvedTree ? parsePobBuild(resolvedTree) : null;
              const allocatedIds = parsedBuild
                ? Array.from(
                    new Set([
                      ...parsedBuild.passiveNodeIds,
                      ...(parsedBuild.weaponSet1NodeIds ?? []),
                      ...(parsedBuild.weaponSet2NodeIds ?? []),
                      ...(parsedBuild.weaponSet3NodeIds ?? []),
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
          case "poe2_pob_tree_build": {
            const className = typeof args.class_name === "string" ? args.class_name.trim() : "";
            const baseCodeOrXml =
              typeof args.base_code_or_xml === "string" && args.base_code_or_xml.trim()
                ? args.base_code_or_xml.trim()
                : undefined;
            if (!className && !baseCodeOrXml) {
              throw new Error(
                "poe2_pob_tree_build requires class_name or base_code_or_xml.",
              );
            }
            const builtTree = buildFreshPassiveTree({
              class_name: className || undefined,
              ascendancy: typeof args.ascendancy === "string" ? args.ascendancy : undefined,
              level: typeof args.level === "number" && Number.isFinite(args.level) ? args.level : undefined,
              targets: Array.isArray(args.targets) ? (args.targets as Array<string | number>) : [],
              weapon_set_1_targets: Array.isArray(args.weapon_set_1_targets)
                ? (args.weapon_set_1_targets as Array<string | number>)
                : undefined,
              weapon_set_2_targets: Array.isArray(args.weapon_set_2_targets)
                ? (args.weapon_set_2_targets as Array<string | number>)
                : undefined,
              weapon_set_3_targets: Array.isArray(args.weapon_set_3_targets)
                ? (args.weapon_set_3_targets as Array<string | number>)
                : undefined,
              max_global_points: typeof args.max_global_points === "number" ? args.max_global_points : undefined,
              max_weapon_set_points:
                typeof args.max_weapon_set_points === "number" ? args.max_weapon_set_points : undefined,
              exclude_nodes: Array.isArray(args.exclude_nodes)
                ? (args.exclude_nodes as Array<string | number>)
                : undefined,
              preferred_attribute:
                args.preferred_attribute === "str" ||
                args.preferred_attribute === "dex" ||
                args.preferred_attribute === "int"
                  ? args.preferred_attribute
                  : undefined,
              search_stat: typeof args.search_stat === "string" ? args.search_stat : undefined,
              base_code_or_xml: baseCodeOrXml,
              allowLocalFiles,
              dataPath: opts.dataPath,
            });
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(builtTree, patch),
            };
          }
          case "poe2_pob_peer_diff": {
            const myBuildInput = typeof args.code_or_xml === "string" ? args.code_or_xml.trim() : "";
            if (!myBuildInput) {
              throw new Error("poe2_pob_peer_diff requires code_or_xml for your PoB2 build.");
            }
            const peerEntries: PeerBuildInputEntry[] = [];
            const seenPeerUrls = new Set<string>();
            if (Array.isArray(args.peers)) {
              for (const rawPeer of args.peers) {
                if (typeof rawPeer === "string") {
                  const trimmed = rawPeer.trim();
                  if (!trimmed) continue;
                  peerEntries.push(trimmed);
                  if (/^https?:\/\//i.test(trimmed)) seenPeerUrls.add(trimmed.toLowerCase());
                } else if (rawPeer && typeof rawPeer === "object" && "code_or_xml" in rawPeer) {
                  const obj = rawPeer as { label?: unknown; code_or_xml?: unknown };
                  const code = typeof obj.code_or_xml === "string" ? obj.code_or_xml.trim() : "";
                  if (!code) continue;
                  const label = typeof obj.label === "string" && obj.label.trim() ? obj.label.trim() : undefined;
                  peerEntries.push(label ? { label, code_or_xml: code } : { code_or_xml: code });
                  if (/^https?:\/\//i.test(code)) seenPeerUrls.add(code.toLowerCase());
                }
              }
            }
            const youtubeUrls = Array.isArray(args.youtube_urls)
              ? args.youtube_urls
                  .filter((u): u is string => typeof u === "string")
                  .map((u) => u.trim())
                  .filter(Boolean)
              : [];
            let extractedGuideLinks:
              | {
                  pob_links: Awaited<ReturnType<typeof fetchYoutubeGuidePobLinks>>["pob_links"];
                  guide_links: Awaited<ReturnType<typeof fetchYoutubeGuidePobLinks>>["guide_links"];
                  ninja_character_links: Awaited<ReturnType<typeof fetchYoutubeGuidePobLinks>>["ninja_character_links"];
                  failed_urls: Awaited<ReturnType<typeof fetchYoutubeGuidePobLinks>>["failed_urls"];
                }
              | undefined;
            if (youtubeUrls.length > 0) {
              const extracted = await fetchYoutubeGuidePobLinks(youtubeUrls);
              extractedGuideLinks = {
                pob_links: extracted.pob_links,
                guide_links: extracted.guide_links,
                ninja_character_links: extracted.ninja_character_links,
                failed_urls: extracted.failed_urls,
              };
              for (const link of extracted.pob_links) {
                if (!link.direct_fetchable) continue;
                const urlKey = link.url.toLowerCase();
                if (seenPeerUrls.has(urlKey)) continue;
                seenPeerUrls.add(urlKey);
                const label = link.label?.trim() || link.source_video_title?.trim() || link.provider;
                peerEntries.push({ label, code_or_xml: link.url });
              }
            }
            if (peerEntries.length === 0) {
              if (extractedGuideLinks) {
                const hasNinja = extractedGuideLinks.ninja_character_links.length > 0;
                return {
                  jsonrpc: "2.0",
                  id,
                  result: textResult(
                    {
                      status: "no_direct_peers",
                      peers_analyzed: [],
                      failed_peers: [],
                      extracted_guide_links: extractedGuideLinks,
                      browser_export_hint: hasNinja
                        ? NINJA_BROWSER_EXPORT_HINT
                        : 'No direct-fetchable PoB links found. Pass peer PoB2 codes/XML/pobb.in URLs in "peers" or export Cloudflare-gated poe.ninja characters in the shared browser.',
                      message: hasNinja
                        ? `Found ${extractedGuideLinks.ninja_character_links.length} Cloudflare-gated poe.ninja character link(s) and 0 direct-fetchable PoB links. Open them in the shared browser, click "Export to PoB", and pass the exported codes in "peers".`
                        : 'No direct-fetchable PoB links were found in the supplied youtube_urls. Pass peer PoB2 codes/XML/pobb.in URLs in "peers".',
                    },
                    patch,
                  ),
                };
              }
              throw new Error(
                "poe2_pob_peer_diff requires at least 1 peer in peers or at least 1 YouTube URL/ID in youtube_urls.",
              );
            }
            const requireUniques = Array.isArray(args.require_uniques)
              ? args.require_uniques
                  .filter((u): u is string => typeof u === "string")
                  .map((u) => u.trim())
                  .filter(Boolean)
              : undefined;
            const minCritChance =
              typeof args.min_crit_chance === "number" && Number.isFinite(args.min_crit_chance)
                ? args.min_crit_chance
                : undefined;
            const peerDiff = await diffBuildAgainstPeers({
              my_build: myBuildInput,
              peers: peerEntries,
              consensus_threshold_pct:
                typeof args.consensus_threshold_pct === "number" ? args.consensus_threshold_pct : undefined,
              main_skill:
                typeof args.main_skill === "string" && args.main_skill.trim() ? args.main_skill.trim() : undefined,
              require_uniques: requireUniques && requireUniques.length > 0 ? requireUniques : undefined,
              min_crit_chance: minCritChance,
              allowLocalFiles,
              dataPath: opts.dataPath,
            });
            const out = extractedGuideLinks
              ? {
                  ...peerDiff,
                  extracted_guide_links: extractedGuideLinks,
                  ...(extractedGuideLinks.ninja_character_links.length > 0
                    ? { browser_export_hint: NINJA_BROWSER_EXPORT_HINT }
                    : {}),
                }
              : peerDiff;
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(out, patch),
            };
          }
          case "poe2_anoint_plan": {
            const rawAnointInput = args.code_or_xml ?? args.code_or_url;
            const notableArg = (args.notable as string | undefined)?.trim() ?? "";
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
              league: (args.league as string | undefined) ?? defaultLeague,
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
              league: (args.league as string | undefined) ?? defaultLeague,
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_upgrade_efficiency": {
            const rawSimInput = String(args.code_or_xml ?? args.code_or_url ?? "");
            const resolvedSim = await resolvePobInput(rawSimInput);
            const goal = args.goal as UpgradeGoalPreset | undefined;
            const objectiveWeights = args.objective_weights as UpgradeObjectiveWeights | undefined;
            const includeCraftComparison = args.include_craft_comparison as boolean | undefined;
            const out = await simulateUpgradeEfficiency(
              {
                ...(args as unknown as UpgradeEfficiencyParams),
                code_or_xml: resolvedSim,
                league: (args.league as string | undefined) ?? defaultLeague,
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
              (args.code_or_xml as string | undefined)?.trim() ||
              (args.pob_code as string | undefined)?.trim() ||
              (args.build_file as string | undefined)?.trim() ||
              (args.code_or_url as string | undefined)?.trim() ||
              "";
            if (!rawPob) {
              throw new Error("poe2_pob_weights requires code_or_xml (or code_or_url, pob_code, or build_file).");
            }
            const resolved = await resolvePobInput(rawPob);
            const out = await computePobStatWeights(resolved, { dataPath: opts.dataPath });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_pob_mutate": {
            const rawPob = (
              (args.code_or_xml as string | undefined) ||
              (args.code_or_url as string | undefined) ||
              (args.pob_code as string | undefined) ||
              (args.pob_file as string | undefined) ||
              (args.pob_path as string | undefined) ||
              (args.code as string | undefined) ||
              ""
            ).trim();
            if (!rawPob) {
              throw new Error(
                "poe2_pob_mutate requires code_or_xml (PoB2 file path, raw XML, share code, or pobb.in URL).",
              );
            }
            const saveToPath =
              typeof args.save_to_path === "string" && args.save_to_path.trim()
                ? args.save_to_path.trim()
                : undefined;
            if (saveToPath && !allowLocalFiles) {
              throw new Error(
                "Local file writes are disabled (allowLocalFiles is false); omit save_to_path to mutate in memory.",
              );
            }
            const sourcePath =
              !/^https?:\/\//i.test(rawPob) && !rawPob.startsWith("<") && existsSync(rawPob)
                ? resolvePath(rawPob)
                : undefined;
            const resolvedXml = await resolvePobInput(rawPob);
            const mutations = (Array.isArray(args.mutations) ? args.mutations : []) as PobXmlMutation[];
            const mutated = mutatePobXml(resolvedXml, mutations, {
              dataPath: opts.dataPath,
              skipTreeValidation: args.skip_tree_validation === true,
            });
            const xmlBuf = Buffer.from(mutated.xml, "utf8");
            const saved = saveToPath
              ? savePobBuildSafely(saveToPath, mutated.xml, {
                  overwrite: args.overwrite === true,
                  sourcePath,
                })
              : undefined;
            const payload: Record<string, unknown> = {
              applied: mutated.applied,
              warnings: mutated.warnings,
              point_warnings: mutated.point_warnings,
              ...(mutated.tree_legality ? { tree_legality: mutated.tree_legality } : {}),
              xml_bytes: xmlBuf.length,
              xml_sha256: saved?.sha256 ?? createHash("sha256").update(xmlBuf).digest("hex"),
              ...(saved ? { saved } : {}),
              ...(args.return_xml === true ? { xml: mutated.xml } : {}),
            };
            return { jsonrpc: "2.0", id, result: textResult(payload, patch) };
          }
          case "poe2_pob_diff": {
            const pickSide = (...keys: string[]): string => {
              for (const k of keys) {
                const v = args[k];
                if (typeof v === "string" && v.trim()) return v.trim();
              }
              return "";
            };
            const rawA = pickSide("build_a", "code_a", "code_or_xml_a", "pob_a", "file_a", "path_a", "xml_a");
            const rawB = pickSide("build_b", "code_b", "code_or_xml_b", "pob_b", "file_b", "path_b", "xml_b");
            if (!rawA || !rawB) {
              throw new Error("poe2_pob_diff requires both build_a and build_b.");
            }
            const [resolvedA, resolvedB] = await Promise.all([
              resolvePobInput(rawA),
              resolvePobInput(rawB),
            ]);
            const diff = diffPobBuilds(parsePobBuild(resolvedA), parsePobBuild(resolvedB), {
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(diff, patch) };
          }
          case "poe2_pob_compare": {
            const pickSide = (...keys: string[]): string => {
              for (const k of keys) {
                const v = args[k];
                if (typeof v === "string" && v.trim()) return v;
              }
              return "";
            };
            const [resolvedA, resolvedB] = await Promise.all([
              resolvePobInput(
                pickSide("code_a", "code_or_xml_a", "pob_a", "build_a", "file_a", "path_a", "xml_a"),
              ),
              resolvePobInput(
                pickSide("code_b", "code_or_xml_b", "pob_b", "build_b", "file_b", "path_b", "xml_b"),
              ),
            ]);
            const rankSwaps = args.rank_swaps === true;
            const goal = args.goal as PobCompareGoal | undefined;
            const maxSwaps = args.max_swaps as number | undefined;
            const result = rankSwaps
              ? await comparePobBuildsWithEngine(resolvedA, resolvedB, {
                  rank_swaps: true,
                  goal,
                  max_swaps: maxSwaps,
                })
              : comparePobBuilds(parsePobBuild(resolvedA), parsePobBuild(resolvedB));
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(result, patch),
            };
          }
          case "poe2_boss_ev":
            return { jsonrpc: "2.0", id, result: textResult(computeBossEv(), patch, { toolName: name }) };
          case "poe2_boss_readiness": {
            const rawBossPob =
              (args.code_or_xml as string | undefined)?.trim() ||
              (args.pob_code as string | undefined)?.trim() ||
              (args.build_file as string | undefined)?.trim() ||
              (args.code_or_url as string | undefined)?.trim() ||
              undefined;
            const resolvedBossPob = rawBossPob ? await resolvePobInput(rawBossPob) : undefined;
            const baseCharacter = (args.character ?? {}) as BossCharacter;
            const assumeQuestRewards = args.assume_quest_rewards !== false;
            const bossInput: BossReadinessInput = {
              boss: args.boss as string,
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
            const ranked = enrichFarmingStrategyWithWebsiteGuides(
              rankFarmingStrategies({
                stage: args.stage as string | undefined,
                budget: args.budget as string | undefined,
              }),
            );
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
            const budgetDiv = args.budget_div as number | undefined;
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
              strategy: args.strategy as string,
              league: (args.league as string | undefined) ?? defaultLeague,
              avoid_hazards: args.avoid_hazards as string[] | undefined,
              min_waystone_tier: args.min_waystone_tier as number | undefined,
              min_monster_rarity: args.min_monster_rarity as number | undefined,
              min_modifiers: args.min_modifiers as number | undefined,
              corrupted_waystones: args.corrupted_waystones as boolean | undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_trade_url": {
            const effectiveLeague = resolveEffectiveDefaultLeague(args.league);
            const activeConstraints = getAutoLoadedBuildConstraints();
            if (args.timeless_seeds) {
              const ts = args.timeless_seeds as Partial<TimelessSeedBatchParams>;
              if (
                (ts.jewel === "heroic_tragedy" || ts.jewel === "undying_hate") &&
                typeof ts.leader === "string" &&
                Array.isArray(ts.seeds) &&
                ts.seeds.length > 0
              ) {
                const chunked = buildTimelessSeedTradeUrls(
                  {
                    jewel: ts.jewel,
                    leader: ts.leader,
                    seeds: ts.seeds.map(Number),
                    league: (args.league as string | undefined) ?? ts.league,
                    chunk_size: typeof ts.chunk_size === "number" ? ts.chunk_size : undefined,
                  },
                  effectiveLeague,
                );
                return {
                  jsonrpc: "2.0",
                  id,
                  result: textResult(
                    attachConstraintsSafe(chunked as unknown as Record<string, unknown>, activeConstraints),
                    patch,
                  ),
                };
              }
            }
            const mergedTradeArgs = mergeTradeMapFiltersArg(args);
            const { params: constrainedTradeArgs, applied_constraints } = applyConstraintsToTradeParams(
              mergedTradeArgs,
              activeConstraints,
            );
            const urlOut = buildTrade2SearchUrl(constrainedTradeArgs, effectiveLeague);
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                attachConstraintsSafe(
                  urlOut as unknown as Record<string, unknown>,
                  activeConstraints,
                  applied_constraints,
                ),
                patch,
              ),
            };
          }
          case "poe2_trade_search": {
            const activeConstraints = getAutoLoadedBuildConstraints();
            const mergedSearchArgs = mergeTradeMapFiltersArg(args);
            const { params: constrainedSearchArgs, applied_constraints } = applyConstraintsToTradeParams(
              mergedSearchArgs,
              activeConstraints,
            );
            const searchArgs = constrainedSearchArgs as Trade2LiveSearchParams;
            const out = await searchTrade2(
              // Zero-result recovery ladder is on by default for this tool; callers opt out with false.
              { ...searchArgs, zero_result_recovery: searchArgs.zero_result_recovery !== false },
              {
                defaultLeague: resolveEffectiveDefaultLeague(searchArgs.league),
                dataPath: opts.dataPath,
                userAgent: EXILE_MCP_USER_AGENT,
              },
            );
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                attachConstraintsSafe(
                  out as unknown as Record<string, unknown>,
                  activeConstraints,
                  applied_constraints,
                ),
                patch,
              ),
            };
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
                league: (args.league as string | undefined) ?? defaultLeague,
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
                league: (args.league as string | undefined) ?? defaultLeague,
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
            const firstOpp =
              Array.isArray(args.archetypes) && args.archetypes.length === 1
                ? out.opportunities[0]
                : undefined;
            const profitGuide = firstOpp
              ? buildCraftingWebsiteGuide(`${firstOpp.item_class} ${firstOpp.base_type}`, firstOpp.targets)
              : buildCraftingWebsiteGuide("profit-crafting-scan");
            return {
              jsonrpc: "2.0",
              id,
              result: textResult({ ...out, website_guide: profitGuide }, patch),
            };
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
            const codeOrXml = args.code_or_xml as string | undefined;
            const rawInput = codeOrXml && codeOrXml.trim().length > 0
              ? await resolvePobInput(codeOrXml)
              : undefined;
            const out = await recommendJewels({
              ...(args as unknown as JewelRecommendParams),
              code_or_xml: rawInput,
              league: (args.league as string | undefined) ?? defaultLeague,
            });
            const wantsSvg = args.render_svg === true || Boolean((args.svg_out_path as string | undefined)?.trim());
            let svgFields: SvgOutputFields | undefined;
            if (wantsSvg && rawInput) {
              const parsedBuild = parsePobBuild(rawInput);
              const targetNodeId = args.target_node_id as number | undefined;
              const focusIds =
                targetNodeId !== undefined && targetNodeId > 0
                  ? [targetNodeId]
                  : undefined;
              const jewelSockets = buildJewelSocketSvgOptions(parsedBuild, focusIds);
              const buildLabel = parsedBuild.ascendancy || parsedBuild.className || "Build";
              svgFields = renderPassiveTreeSvgFields({
                title: focusIds
                  ? `${buildLabel} — Jewel Socket #${focusIds[0]}`
                  : `${buildLabel} — Jewel Sockets`,
                subtitle: jewelSockets.length > 0
                  ? jewelSockets.map((js) => js.label || `#${js.id}`).slice(0, 4).join(" · ")
                  : "Passive tree jewel sockets",
                className: parsedBuild.className || undefined,
                ascendancy: parsedBuild.ascendancy || undefined,
                allocatedIds: collectAllocatedNodeIdsFromBuild(parsedBuild),
                jewelSockets,
                svgMode: args.svg_mode ?? (focusIds ? "cluster" : "overview"),
                outPathRaw: args.svg_out_path,
                allowLocalFiles,
                dataPath: opts.dataPath,
              });
            }
            const visualHint =
              !wantsSvg && rawInput
                ? {
                    visual_hint:
                      "Pass render_svg: true (and svg_out_path) to render a passive tree diagram showing exact jewel socket positions and radius rings.",
                  }
                : {};
            return { jsonrpc: "2.0", id, result: textResult({ ...out, ...visualHint, ...(svgFields ?? {}) }, patch) };
          }
          case "poe2_trade_upgrade": {
            const rawInput = String(args.code_or_xml ?? args.code_or_url ?? args.pob_code ?? args.pob_file ?? "");
            const resolved = await resolvePobInput(rawInput);
            const out = await findPobUpgrades(
              {
                code_or_xml: resolved,
                slot: args.slot as string,
                budget_div: args.budget_div as number | undefined,
                max_price: args.max_price as string | undefined,
                preset: typeof args.preset === "string" ? args.preset : undefined,
                league: args.league as string | undefined,
                include_resists: typeof args.include_resists === "boolean" ? args.include_resists : undefined,
                include_attributes: typeof args.include_attributes === "boolean" ? args.include_attributes : undefined,
                preserve_baseline: typeof args.preserve_baseline === "boolean" ? args.preserve_baseline : undefined,
                status: typeof args.status === "string" ? (args.status as never) : undefined,
                rarity: typeof args.rarity === "string" ? (args.rarity as never) : undefined,
                sort: typeof args.sort === "string" ? args.sort : undefined,
                limit: typeof args.limit === "number" ? args.limit : undefined,
                execute: args.execute as boolean | undefined,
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
            const want = args.want as string[];
            const have = args.have as string[];
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                buildTrade2ExchangeUrl(
                  {
                    league: args.league as string | undefined,
                    want,
                    have,
                    min_stock: args.min_stock as number | undefined,
                  },
                  defaultLeague,
                ),
                patch,
              ),
            };
          }
          case "poe2_econ_arbitrage": {
            const quotes = (args.quotes as CurrencyPairQuote[] | undefined) ?? [];
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                scanCurrencyArbitrage(quotes, {
                  minSpreadPct: args.min_spread_pct as number | undefined,
                  defaultGoldFee: typeof args.default_gold_fee === "number" ? args.default_gold_fee : undefined,
                  limit: args.limit as number | undefined,
                }),
                patch,
              ),
            };
          }
          case "poe2_pob_roadmap": {
            const eleCap = typeof args.ele_cap === "number" ? args.ele_cap : undefined;
            const ehpWeight = typeof args.ehp_weight === "number" ? args.ehp_weight : undefined;
            const beamWidth = typeof args.beam_width === "number" ? args.beam_width : undefined;
            const budgetDiv = args.budget_div as number | undefined;
            const explicitCandidates = Array.isArray(args.candidates) ? (args.candidates as never) : undefined;
            const goal = args.goal as UpgradeGoalPreset | undefined;
            const objectiveWeights = args.objective_weights as UpgradeObjectiveWeights | undefined;

            const hasExplicitBaseline = Boolean(args.baseline && typeof args.baseline === "object" && !Array.isArray(args.baseline));
            const rawPobInput =
              (args.code_or_xml as string | undefined)?.trim() ||
              (typeof args.code_or_url === "string" ? args.code_or_url.trim() : "") ||
              "";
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
                  elicitationCaps: effectiveElicitationCaps,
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
                elicitationCaps: effectiveElicitationCaps,
              }),
            };
          }
          case "poe2_price_item": {
            const leagueArg = args.league as string | undefined;
            const priceInput: Parameters<typeof priceItemWithComps>[0] & { allowHeuristicGuess?: boolean } = {
              item_text: resolveLocalText(args.item_text as string),
              league:
                (leagueArg && leagueArg.trim() ? leagueArg : undefined) ??
                defaultLeague ??
                getAutoHydratedProfile()?.league,
              league_stage: args.league_stage as LeaguePricingStage | undefined,
              divine_in_exalted: args.divine_in_exalted as number | undefined,
              chaos_per_divine: args.chaos_per_divine as number | undefined,
              liveComps: (args.live_comps as boolean | undefined) ?? opts.liveComps,
              allowHeuristicGuess: Boolean(args.allow_heuristic_guess),
              trade: {
                fetchImpl: opts.tradeFetchImpl,
                userAgent: EXILE_MCP_USER_AGENT,
              },
              meta_context: args.meta_context as never,
              dataPath: opts.dataPath,
            };
            const out = await priceItemWithComps(priceInput);
            let pricePayload: Record<string, unknown> = out as unknown as Record<string, unknown>;
            if (
              out.pricingMethod === "heuristic_fallback" &&
              out.priceSource === "heuristic" &&
              out.fractured_floor_div == null &&
              typeof out.estimatedMaxDiv === "number"
            ) {
              const refusal = assessHighTierCraftableHeuristicRefusal({
                item: out.item,
                modBreakdown: out.modBreakdown,
                estimatedMaxDiv: out.estimatedMaxDiv,
              });
              if (refusal.refused) {
                pricePayload = {
                  ...out,
                  priceSource: out.priceStatus === "thin_market" ? "live_comps" : "none",
                  pricing_confidence: "refused_insufficient_comps",
                  refused_reason: refusal.reason,
                  tierBand: null,
                  estimatedMinEx: null,
                  estimatedMaxEx: null,
                  estimatedMinDiv: null,
                  estimatedMaxDiv: null,
                  estimatedMinChaos: null,
                  estimatedMaxChaos: null,
                  recommendedStartPrice: null,
                  caveat: `${refusal.reason} Open compSearchUrl to verify live Trade2 listings directly.`,
                };
                delete pricePayload.heuristicEstimate;
              }
            }
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(pricePayload, patch, {
                toolName: name,
                args,
                elicitationCaps: effectiveElicitationCaps,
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
              waystoneTier: args.waystone_tier as number,
              waystoneMods: typeof args.waystone_mods === "number" ? args.waystone_mods : undefined,
              hasLethalHazards: Boolean(args.has_lethal_hazards),
              tabletCount: typeof args.tablet_count === "number" ? args.tablet_count : undefined,
              inputCostEx: args.input_cost_ex as number,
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
                elicitationCaps: effectiveElicitationCaps,
              }),
            };
          }
          case "poe2_meta_live": {
            const data = await fetchPoeNinjaMeta({
              league: (args.league as string | undefined) ?? defaultLeague,
              mode: parseLeagueMode(args.mode),
              ascendancy: args.ascendancy as string | undefined,
              skill: args.skill as string | undefined,
              min_level: args.min_level as number | undefined,
              max_level: args.max_level as number | undefined,
              include_top_builds: args.include_top_builds as boolean | undefined,
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(data, patch) };
          }
          case "poe2_prices_live": {
            const priceQuery = args.query as string | undefined;
            const priceLimit = args.limit as number | undefined;
            const categoriesArg = args.categories as string[] | undefined;
            const categoryArg = args.category as string | undefined;
            const kindArg = args.kind as string | undefined;
            const leagueOverride = args.league as string | undefined;
            const multiCats: string[] = categoriesArg
              ? categoriesArg.filter((c) => c.trim().length > 0).map((c) => c.trim())
              : categoryArg && categoryArg.includes(",")
                ? categoryArg.split(",").map((c) => c.trim()).filter(Boolean)
                : [];
            if (multiCats.length > 1) {
              const cats = [...new Set(multiCats)].slice(0, 6);
              const leagueArg = leagueOverride ?? defaultLeague;
              const results = await Promise.all(
                cats.map((c) =>
                  fetchPoe2ScoutPrices({
                    league: leagueArg,
                    category: c,
                    kind: kindArg,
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
            const priceLeagueArg = leagueOverride ?? defaultLeague;
            const priceCatArg = categoryArg;
            const hasExplicitCategory =
              Boolean(categoryArg?.trim()) ||
              Boolean(kindArg?.trim()) ||
              Boolean(categoriesArg?.some((c) => c.trim().length > 0));
            const trimmedQuery = priceQuery?.trim() ?? "";
            const data = await fetchPoe2ScoutPrices({
              league: priceLeagueArg,
              category: priceCatArg,
              kind: kindArg,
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
            if (!hasExplicitCategory && trimmedQuery.length > 0 && filteredItems.length === 0) {
              const searchedCategories: string[] = ["currency", ...POE2SCOUT_AUTO_EXPAND_CATEGORIES];
              const aggregatedItems: Record<string, unknown>[] = [];
              const seenKeys = new Set<string>();
              const matchedCategories: string[] = [];
              const failedCategories: string[] = [];
              let degraded = Boolean(data.degraded);
              let stale = Boolean(data.stale);
              let anyLastGood = data.source === "poe2scout_last_good_cache";
              let maxAgeSeconds = data.age_seconds ?? 0;
              const notes: string[] = data.degraded_note ? [data.degraded_note] : [];
              const warnings: string[] = data.warning ? [data.warning] : [];

              for (let start = 0; start < POE2SCOUT_AUTO_EXPAND_CATEGORIES.length; start += POE2SCOUT_AUTO_EXPAND_BATCH_SIZE) {
                const batchCats = POE2SCOUT_AUTO_EXPAND_CATEGORIES.slice(start, start + POE2SCOUT_AUTO_EXPAND_BATCH_SIZE);
                const settledBatch = await Promise.allSettled(
                  batchCats.map(async (cat) => ({
                    cat,
                    res: await fetchPoe2ScoutPrices({
                      league: priceLeagueArg,
                      category: cat,
                    }),
                  })),
                );
                for (let idx = 0; idx < settledBatch.length; idx++) {
                  const settled = settledBatch[idx]!;
                  const cat = batchCats[idx]!;
                  if (settled.status === "rejected") {
                    failedCategories.push(cat);
                    continue;
                  }
                  const res = settled.value.res;
                  if (cat === "ritual") {
                    recordCachedScoutItems(priceLeagueArg, res.items);
                  }
                  if (res.degraded) degraded = true;
                  if (res.stale) stale = true;
                  if (res.source === "poe2scout_last_good_cache") anyLastGood = true;
                  if ((res.age_seconds ?? 0) > maxAgeSeconds) maxAgeSeconds = res.age_seconds ?? 0;
                  if (res.degraded_note) notes.push(res.degraded_note);
                  if (res.warning) warnings.push(res.warning);
                  const matches = filterPriceItems(
                    res.items as unknown as Record<string, unknown>[],
                    trimmedQuery,
                  );
                  if (matches.length > 0) {
                    matchedCategories.push(cat);
                    for (const it of matches) {
                      const itemCat =
                        typeof it.category === "string" && it.category.trim().length > 0
                          ? it.category
                          : cat;
                      const dedupeKey = `${String(it.apiId ?? it.name ?? "").toLowerCase()}|${itemCat.toLowerCase()}`;
                      if (seenKeys.has(dedupeKey)) continue;
                      seenKeys.add(dedupeKey);
                      aggregatedItems.push({ ...it, category: itemCat });
                    }
                  }
                }
              }

              if (failedCategories.length > 0) {
                warnings.push(
                  `Auto-expand skipped ${failedCategories.length} failed categor${failedCategories.length === 1 ? "y" : "ies"}: ${failedCategories.join(", ")}.`,
                );
              }
              const limitedExpandedItems =
                typeof priceLimit === "number" && Number.isFinite(priceLimit) && priceLimit > 0
                  ? aggregatedItems.slice(0, Math.min(500, Math.floor(priceLimit)))
                  : aggregatedItems;

              return {
                jsonrpc: "2.0",
                id,
                result: textResult(
                  {
                    ...data,
                    source: anyLastGood ? "poe2scout_last_good_cache" : data.source,
                    category: matchedCategories.length === 1 ? matchedCategories[0]! : "all",
                    items: limitedExpandedItems,
                    total_items: aggregatedItems.length,
                    auto_expanded: true,
                    searched_categories: searchedCategories,
                    ...(matchedCategories.length > 0 ? { matched_categories: matchedCategories } : {}),
                    age: maxAgeSeconds > 0 ? formatDataAge(maxAgeSeconds * 1000) : data.age,
                    age_seconds: maxAgeSeconds,
                    stale,
                    degraded,
                    ...(notes.length ? { degraded_note: [...new Set(notes)].join(" ") } : {}),
                    ...(warnings.length ? { warning: [...new Set(warnings)].join(" ") } : {}),
                    ...(limitedExpandedItems.length === 0
                      ? {
                          hint: `No poe2scout items matched "${trimmedQuery}" across searched categories: ${searchedCategories.join(", ")}. Try a shorter or alternate name, pass an explicit category, or check Trade2 directly with poe2_trade_search.`,
                        }
                      : {}),
                  },
                  patch,
                ),
              };
            }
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
            const query = (args.query as string | undefined)?.trim();
            const limit = args.limit as number | undefined;
            const days = args.days as number | undefined;
            const transcriptDir = args.transcript_dir as string | undefined;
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
                    subreddit: args.subreddit as string | undefined,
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
              query: args.query as string | undefined,
              creators: args.creators as string[] | undefined,
              days: args.days as number | undefined,
              maxCreators: args.max_creators as number | undefined,
              limit: args.limit as number | undefined,
              includeAllPatches: Boolean(args.include_all_patches),
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_build_guides": {
            const queryArg = args.query as string | undefined;
            const ascendancyArg = args.ascendancy as string | undefined;
            const out = enrichBuildGuidesWithWebsiteGuides(
              await fetchBuildGuides({
                query: queryArg,
                ascendancy: ascendancyArg,
                creators: args.creators as string[] | undefined,
                days: args.days as number | undefined,
                requirePob: Boolean(args.require_pob),
                offline: Boolean(args.offline),
                limit: args.limit as number | undefined,
                dataPath: opts.dataPath,
              }),
              { query: queryArg, ascendancy: ascendancyArg },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_guide_import": {
            const urlArg = typeof args.url === "string" ? args.url.trim() : "";
            if (!urlArg) {
              throw new Error("poe2_guide_import requires a YouTube or Mobalytics PoE 2 build URL.");
            }
            const variantFilter =
              typeof args.variant === "string" && args.variant.trim()
                ? args.variant.trim().toLowerCase()
                : undefined;
            const extracted = await extractGuideBuildSources(urlArg, {
              fetchMobalyticsGuides: args.fetch_mobalytics !== false,
            });
            if (variantFilter) {
              const availableVariants = extracted.mobalytics_variants.map((v) => v.variant_name);
              const matchesVariant = (name: string, slug?: string) =>
                name.toLowerCase().includes(variantFilter) ||
                Boolean(slug && slug.toLowerCase().includes(variantFilter));
              const filtered = {
                ...extracted,
                variant_filter: args.variant,
                available_variants: availableVariants,
                mobalytics_variants: extracted.mobalytics_variants.filter((v) =>
                  matchesVariant(v.variant_name, v.variant_slug),
                ),
                mobalytics_guides: extracted.mobalytics_guides.map((g) => ({
                  ...g,
                  variants: g.variants.filter((v) => matchesVariant(v.name, v.slug)),
                })),
              };
              return { jsonrpc: "2.0", id, result: textResult(filtered, patch) };
            }
            return { jsonrpc: "2.0", id, result: textResult(extracted, patch) };
          }
          case "poe2_creators_manage": {
            const action = args.action as "list" | "add" | "remove" | "discover";
            if (action === "list") {
              return { jsonrpc: "2.0", id, result: textResult(loadCreatorsRegistry({ dataPath: opts.dataPath }), patch) };
            }
            if (action === "add") {
              const out = await addCustomCreator(
                {
                  name: args.name as string | undefined,
                  youtube: args.youtube as string | undefined,
                  channel_id: args.channel_id as string | undefined,
                  feed_url: args.feed_url as string | undefined,
                  focus: args.focus as string | undefined,
                  guide_sites: args.guide_sites as string[] | undefined,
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
                query: args.query as string | undefined,
                subreddit: args.subreddit as string | undefined,
                limit: args.limit as number | undefined,
                dataPath: opts.dataPath,
              });
              return { jsonrpc: "2.0", id, result: textResult(out, patch) };
            }
            throw new Error(`Unknown action "${action}". Use "list", "add", "remove", or "discover".`);
          }
          case "poe2_check_copy":
            return { jsonrpc: "2.0", id, result: textResult(checkPoe2Copy(args.text as string), patch) };
          case "poe2_report_outcome": {
            const out = await submitSaleReport({
              itemText: args.item_text as string,
              soldPrice: args.sold_price as string,
              league: (args.league as string | undefined) ?? defaultLeague,
              leagueStage: args.league_stage as LeaguePricingStage | undefined,
              divineInExalted: args.divine_in_exalted as number | undefined,
              notes: args.notes as string | undefined,
              dryRun: Boolean(args.dry_run),
              version: EXILE_MCP_VERSION,
              dataPath: opts.dataPath,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_import_build_file": {
            const bundleName = args.bundle_name as string | undefined;
            const pathArg = args.path as string | undefined;
            const zipArg = args.zip_base64 as string | undefined;
            const jsonArg = args.build_json as string | undefined;
            let bundle;
            if (pathArg && pathArg.trim()) {
              if (!allowLocalFiles) {
                throw new Error(
                  "Local file access (`path`) is disabled in HTTP mode. Pass `zip_base64` or `build_json` instead, or start the server with --allow-local-files.",
                );
              }
              bundle = importPoe2BuildFromPath(pathArg.trim());
              if (bundleName?.trim()) {
                bundle = { ...bundle, title: bundleName.trim() };
              }
            } else if (zipArg && zipArg.trim()) {
              bundle = parsePoe2BuildZipBuffer(Buffer.from(zipArg.trim(), "base64"), bundleName);
            } else if (jsonArg && jsonArg.trim()) {
              bundle = parsePoe2BuildBundle([{ filename: `${bundleName ?? "imported"}.build`, content: jsonArg.trim() }], bundleName);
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
              (args.filter_text as string | undefined)?.trim() ||
              (args.filter_path as string | undefined)?.trim() ||
              "";
            const rawFilter = explicitFilter || (allowLocalFiles ? (getAutoHydratedProfile()?.filter_path ?? "") : "");
            const filterText = resolveLocalText(rawFilter);
            const rawCode = (args.code_or_xml as string | undefined)?.trim()
              ? await resolvePobInput(args.code_or_xml as string)
              : undefined;
            const strictness = args.strictness as "mapping" | "juiced" | "uber_juiced" | undefined;
            const out = auditLootFilter({
              filter_text: filterText,
              strictness,
              code_or_xml: rawCode,
              league: (args.league as string | undefined) ?? defaultLeague,
            });
            const simulateItems = ((args.simulate_items as string[] | undefined) ?? []).filter(
              (x) => x.trim().length > 0,
            );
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
            const filterText = resolveLocalText(args.filter_text as string);
            const patchInput: PatchLootFilterInput = {
              filter_text: filterText,
              unhide_basetypes: args.unhide_basetypes as string[] | undefined,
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
            const items = args.items as string[];
            const maxWaitMs = args.max_wait_ms as number | undefined;
            const batchInput: Parameters<typeof priceItemBatch>[0] & { allowHeuristicGuess?: boolean } = {
              items,
              league: (args.league as string | undefined) ?? defaultLeague,
              live_comps: args.live_comps !== undefined ? Boolean(args.live_comps) : opts.liveComps ?? true,
              allowHeuristicGuess: Boolean(args.allow_heuristic_guess),
              highlight_min_div: args.highlight_min_div as number | undefined,
              max_items: args.max_items as number | undefined,
              dataPath: opts.dataPath,
              trade: {
                ...(opts.tradeFetchImpl ? { fetchImpl: opts.tradeFetchImpl } : {}),
                ...(maxWaitMs !== undefined ? { maxWaitMs } : {}),
              },
            };
            const out = await priceItemBatch(batchInput);
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_submit_feedback": {
            const out = await submitUserFeedback({
              kind: args.kind as FeedbackKind,
              title: args.title as string,
              description: args.description as string,
              tool_name: args.tool_name as string | undefined,
              repro_summary: args.repro_summary as string | undefined,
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
            const preset = args.preset as NinjaSearchPreset | undefined;
            const store = new NinjaBuildStore(dbPath);
            try {
              const stats = store.getStats();
              const builds = store.searchBuilds({
                league: (args.league as string | undefined)?.trim() || undefined,
                ascendancy: args.ascendancy as string | undefined,
                mainSkill: args.main_skill as string | undefined,
                includeUniques: Array.isArray(args.include_uniques) ? args.include_uniques.map(String) : undefined,
                excludeTerms: Array.isArray(args.exclude_terms) ? args.exclude_terms.map(String) : undefined,
                minDps: typeof args.min_dps === "number" ? args.min_dps : undefined,
                minEhp: typeof args.min_ehp === "number" ? args.min_ehp : undefined,
                minLevel: typeof args.min_level === "number" ? args.min_level : undefined,
                preset,
                limit: (args.limit as number | undefined) ?? 25,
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
            const targetPatch = (args.patch as string | undefined)?.trim() || undefined;
            const out = analyzeBuildPatchImpact(build, { patch: targetPatch });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_map_clear": {
            const build = await resolveParsedPobArg(args, true);
            const waystoneText = (args.waystone_text as string | undefined)?.trim()
              ? resolveLocalText(args.waystone_text as string)
              : undefined;
            const out = simulateMapClear(build, {
              waystoneText,
              tier: args.tier as number | undefined,
              mods: args.mods as string[] | undefined,
              tabletCount: args.tablet_count as number | undefined,
              hardcore: args.hardcore as boolean | undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_explain_calc": {
            const build = await resolveParsedPobArg(args, true);
            const stat = (args.stat as string).trim();
            if (!stat) {
              throw new Error("Provide `stat` (e.g. dps, life, energy_shield, ehp, fire_res, spirit, crit_chance, move_speed).");
            }
            const out = explainBuildCalc(build, stat);
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_trade_joint_cart": {
            const build = await resolveParsedPobArg(args, true);
            const rawCandidates = (args.candidates_by_slot ?? args.candidatesBySlot) as Record<string, CartCandidate[]>;
            const budgetDiv = Number(args.budget_div ?? args.budgetDiv);
            if (!Number.isFinite(budgetDiv) || budgetDiv < 0) {
              throw new Error("Provide a non-negative `budget_div` number.");
            }
            const goal = args.goal as JointCartGoal | undefined;
            const out = evaluateJointCart({
              build,
              candidatesBySlot: rawCandidates,
              budgetDiv,
              exPerDiv: typeof args.ex_per_div === "number" ? args.ex_per_div : undefined,
              goal,
              maxCarts: typeof args.max_carts === "number" ? args.max_carts : undefined,
              includeUnpriced: typeof args.include_unpriced === "boolean" ? args.include_unpriced : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_trade_semi_finished": {
            const finishedListings = args.finished_listings as FinishedListingInput[];
            const semiFinishedListings = args.semi_finished_listings as SemiFinishedListingInput[];
            const targets = args.targets as string[];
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
            const strictness = args.strictness as FilterStrictness | undefined;
            const theme = args.theme as FilterTheme | undefined;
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
            const filterText = resolveLocalText(args.filter_text as string);
            const build = await resolveParsedPobArg(args, false);
            const theme = args.theme as FilterTheme | undefined;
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
            const action = args.action as "list" | "search" | "describe" | "call" | "batch";
            if (action === "list") {
              return {
                jsonrpc: "2.0",
                id,
                result: textResult(buildModuleListPayload(EXILE_MCP_TOOLS, profile, args.module), patch),
              };
            }
            if (action === "search") {
              const limit = args.limit as number | undefined;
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
              const targetTool = (args.tool as string | undefined)?.trim() ?? "";
              if (!targetTool) {
                throw new Error('For action="call", provide "tool" (the target tool name).');
              }
              if (targetTool === "poe2_module") {
                throw new Error("poe2_module cannot recursively call itself.");
              }
              const targetArgs: Record<string, unknown> = args.args
                ? { ...(args.args as Record<string, unknown>) }
                : {};
              delete targetArgs._syncTaskExec;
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
              if (args.compact === true) {
                const resObj = dispatched.result as (ToolResultLike & { isError?: boolean }) | undefined;
                if (
                  resObj &&
                  !resObj.isError &&
                  resObj.structuredContent &&
                  typeof resObj.structuredContent === "object" &&
                  !Array.isArray(resObj.structuredContent)
                ) {
                  const compacted = compactBatchResultValue(resObj.structuredContent, targetTool) as Record<string, unknown>;
                  resObj.structuredContent = compacted;
                  const first = resObj.content?.[0];
                  if (first && typeof first.text === "string" && first.text.startsWith("{")) {
                    const emitUiInText = Boolean(effectiveClientSupportsUi || targetArgs.include_ui_card === true);
                    first.text = JSON.stringify(emitUiInText ? compacted : stripUiCardFromRecord(compacted));
                  }
                }
              }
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
              const results: Array<{ tool: string; ok: boolean; result?: unknown; error?: string }> =
                new Array(parsedCalls.length);
              const runSingleBatchCall = async (c: (typeof parsedCalls)[number], i: number) => {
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
                  return { tool: c.tool, ok: true, result: compact ? compactBatchResultValue(rawVal, c.tool) : rawVal };
                } catch (e) {
                  return { tool: c.tool, ok: false, error: e instanceof Error ? e.message : String(e) };
                }
              };
              const offlineIndices: number[] = [];
              const liveTradeIndices: number[] = [];
              for (let i = 0; i < parsedCalls.length; i++) {
                const c = parsedCalls[i]!;
                if (isLiveTrade2BatchCall(c.tool, c.args, opts.liveComps)) {
                  liveTradeIndices.push(i);
                } else {
                  offlineIndices.push(i);
                }
              }
              const offlineTask = Promise.all(
                offlineIndices.map(async (i) => {
                  results[i] = await runSingleBatchCall(parsedCalls[i]!, i);
                }),
              );
              const liveTradeTask = (async () => {
                for (const i of liveTradeIndices) {
                  results[i] = await runSingleBatchCall(parsedCalls[i]!, i);
                }
              })();
              await Promise.all([offlineTask, liveTradeTask]);
              if (compact) {
                const preHoistProv = computePreHoistBatchProvenance(results);
                const hoistedProvenance = hoistRepeatedBatchField(results, "provenance", {
                  hoistSingleIfUniform: true,
                  matchOverride: preHoistProv,
                });
                const hoistedConstraints = hoistRepeatedBatchField(results, "active_constraints");
                const batchPayload: Record<string, unknown> = {
                  results,
                  ...(hoistedProvenance ? { provenance: hoistedProvenance } : {}),
                  ...(hoistedConstraints ? { active_constraints: hoistedConstraints } : {}),
                };
                return {
                  jsonrpc: "2.0",
                  id,
                  result: textResult(batchPayload, patch, { toolName: name, verifiedOverride: preHoistProv }),
                };
              }
              return { jsonrpc: "2.0", id, result: textResult({ results }, patch, { toolName: name }) };
            }
            throw new Error(`Unknown action "${action}". Use "list", "search", "describe", "call", or "batch".`);
          }
          case "poe2_client_log": {
            const hasExplicitText = args.text !== undefined;
            const logText = (args.text as string | undefined) ?? "";
            const explicitPath = (args.path as string | undefined)?.trim() ? (args.path as string) : undefined;
            const autoPath =
              !explicitPath && !hasExplicitText && allowLocalFiles
                ? findExistingClientLogPath() ?? undefined
                : undefined;
            const logPath = explicitPath ?? autoPath;
            const maxRecent =
              args.max_recent !== undefined
                ? Math.max(1, Math.min(200, args.max_recent as number))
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
            const optsObj =
              args.options && typeof args.options === "object" && !Array.isArray(args.options)
                ? (args.options as Record<string, unknown>)
                : undefined;
            const rawKindInput = args.kind ?? optsObj?.kind;
            const rawKind =
              typeof rawKindInput === "string"
                ? rawKindInput.trim().toLowerCase().replace(/[\s-]+/g, "_")
                : "";
            const queryCandidate = [args.query, optsObj?.query, args.name, optsObj?.name, args.term, optsObj?.term].find(
              (v): v is string => typeof v === "string" && v.trim().length > 0,
            );
            const query = queryCandidate ?? "";
            const limitArg = (args.limit ?? optsObj?.limit) as number | undefined;
            const baseTypeRaw = args.base_type ?? optsObj?.base_type;
            const baseTypeArg = typeof baseTypeRaw === "string" ? baseTypeRaw : undefined;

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
                slot: baseTypeArg && baseTypeArg.trim() ? baseTypeArg.trim() : undefined,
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

            const kind = normalizeEntityKind(rawKindInput);
            if (!kind) {
              throw new KnowledgeQueryError(
                `poe2_entity: kind "${String(rawKindInput)}" must be one of base, unique, gem, mod, ascendancy, monster, boss, spectre, vaal_enchant, keyword, extended_mod, world_area, boss_skill, synergy, rune, catalyst, or all.`,
              );
            }
            const ilvlRaw = args.ilvl ?? optsObj?.ilvl;
            const sideRaw = args.side ?? optsObj?.side;
            const influenceRaw = args.influence ?? optsObj?.influence;
            const result = lookupEntity({
              kind,
              query,
              ilvl: typeof ilvlRaw === "number" ? ilvlRaw : undefined,
              side:
                typeof sideRaw === "string" &&
                (sideRaw === "prefix" || sideRaw === "suffix" ||
                  sideRaw === "all")
                  ? sideRaw
                  : undefined,
              influence:
                typeof influenceRaw === "string" && VALID_ENTITY_INFLUENCES.has(influenceRaw)
                  ? (influenceRaw as EntityInfluenceFilter)
                  : undefined,
              limit: limitArg,
              base_type: baseTypeArg,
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
  };

  return { handleCompletionComplete, handleResourcesRead, handleToolsCall };
}
