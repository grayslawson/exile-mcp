import { existsSync, readFileSync, statSync } from "node:fs";
import { adviseMidCraft } from "../crafting/midcraft.js";
import { guardMidCraft, guardPlan, runCraftValidate } from "../crafting/guard.js";
import { computeCraftPlan } from "../crafting/mdp.js";
import { computeCraftOdds } from "../crafting/odds.js";
import { parsePoe2Item } from "../crafting/parser.js";
import { computeIlvlSweetspot } from "../crafting/sweetspot.js";
import { loadBundledBuildsPack, saveCustomIndexedBuild } from "../data/builds.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { formatMissingModPoolError, listBundledModPoolClasses, refineBasePoolForTargets, resolveBundledModPool } from "../data/pools.js";
import { WAYSTONE_BUILD_PRESETS, WAYSTONE_MODS } from "../data/waystone-mods.js";
import { scanCurrencyArbitrage, type CurrencyPairQuote } from "../economy/arbitrage.js";
import { priceItemBatch } from "../economy/batchPricing.js";
import { planBulkCraft, type BulkCraftParams } from "../economy/bulkCraft.js";
import { PROFIT_CRAFT_ARCHETYPES_1_0, scanProfitCrafts, type ScanProfitCraftsParams } from "../economy/profitCraft.js";
import { planCommanderDispatch } from "../economy/commanders.js";
import { priceItemWithComps } from "../economy/compPricing.js";
import { type LeaguePricingStage } from "../economy/pricing.js";
import { computeBossEv, rankFarmingStrategies } from "../economy/strategies.js";
import { auditLootFilter } from "../filter/audit.js";
import { checkPoe2Copy, POE2_GLOSSARY_RULES } from "../knowledge/glossary.js";
import { explainMechanic, searchKnowledge } from "../knowledge/search.js";
import { assessBossReadiness, assessBossReadinessWithPob, type BossCharacter, type BossReadinessInput } from "../boss/readiness.js";
import { metaSnapshotAsync, type MetaSnapshotParams } from "../meta/snapshot.js";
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
import { importBuild } from "../character/import.js";
import { computeCharacter, runWhatIf } from "../character/whatif.js";
import { planAmuletAnoint, type AnointPlanParams } from "../pob/anoint.js";
import { auditPobBuild, auditPobBuildWithEngine, comparePobBuilds } from "../pob/audit.js";
import { resolveEngine } from "../pob/engine.js";
import {
  buildBundleToIndexedBuild,
  importPoe2BuildFromPath,
  parsePoe2BuildBundle,
  parsePoe2BuildZipBuffer,
} from "../pob/buildFile.js";
import { extractBuildDps, parsePobBuild, pickPositiveStat, pickStat } from "../pob/parser.js";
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
import { compilePoe2Regex, type CompileRegexInput } from "../regex/compiler.js";
import { getTradeRateLimitStats, searchTrade2, type Trade2LiveSearchParams } from "../trade/search.js";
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
import { buildTrade2ExchangeUrl, buildTrade2SearchUrl } from "../trade/url.js";
import type { ModPoolSpec } from "../types.js";
import {
  buildElicitationHint,
  parseClientElicitationCapabilities,
  type ClientElicitationCapabilities,
} from "./elicitation.js";
import { submitUserFeedback, type FeedbackKind } from "./feedback.js";
import { handlePlayerMemory, loadPlayerMemory, type PlayerMemoryInput } from "./memory.js";
import { createMcpTaskManager, MCP_TASKS_EXTENSION_ID } from "./tasks.js";
import { extractTelemetryOutcome, getOptInTelemetryTip, recordOptInToolOutcome, submitSaleReport } from "./telemetry.js";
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
  buildUpdateAvailableNotice,
  checkForUpdate,
  DEFAULT_UPDATE_CHECK_TTL_MS,
  readCachedUpdateCheck,
  type UpdateAvailableNotice,
  type UpdateCheckResult,
} from "./upgrade.js";

export const EXILE_MCP_VERSION = "0.2.0-alpha.1"; // x-release-please-version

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
}

export const EXILE_MCP_TOOLS = [
  {
    name: "exile-mcp_status",
    description: "Report exile-mcp version, license (MIT), patch coverage, bundled mod pools, and registered tools/resources/prompts.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "poe2_regex",
    description:
      "Compile a verified PoE2 stash, vendor, waystone, tablet, or relic search regex using exact poe2.re syntax (\"!term1|term2\" negation inside quotes, 0 false positives, default <=50c universal limit up to <=250c).",
    inputSchema: {
      type: "object",
      properties: {
        domain: { type: "string", enum: ["waystone", "vendor", "tablet", "relic", "stash", "item", "jewel"] },
        avoid_hazards: { type: "boolean" },
        build_preset: { type: "string" },
        poe2_re_compatible: { type: "boolean" },
        round10: { type: "boolean" },
        optimize_tokens: { type: "boolean" },
        archetypes: { type: "array", items: { type: "string" } },
        exclude: { type: "array", items: { type: "string" } },
        must_match: { type: "array", items: { type: "string" } },
        any_match: { type: "array", items: { type: "string" } },
        wanted_mods: { type: "array", items: { type: "string" } },
        wanted_mods_match: { type: "string", enum: ["any", "all"] },
        max_chars: { type: "integer" },
        min_tier: { type: "integer" },
        max_tier: { type: "integer" },
        min_revives: { type: "integer" },
        max_revives: { type: "integer" },
        rarity: { type: ["string", "array"] },
        corrupted: { type: "boolean" },
        uncorrupted: { type: "boolean" },
        min_pack_size: { type: "integer" },
        min_item_rarity: { type: "integer" },
        min_waystone_drop: { type: "integer" },
        min_monster_rarity: { type: "integer" },
        min_monster_effectiveness: { type: "integer" },
        delirious: { type: "boolean" },
        tablet_types: { type: "array", items: { type: "string" } },
        min_uses: { type: "integer" },
        min_ilvl: { type: "integer" },
        max_ilvl: { type: "integer" },
        min_clvl: { type: "integer" },
        max_clvl: { type: "integer" },
        quality: { type: "boolean" },
        sockets: { type: "boolean" },
      },
    },
  },
  {
    name: "poe2_explain_mechanic",
    description: "Look up authoritative PoE2 1.0 mechanics and anti-hallucination rules. Supports semicolon-separated compound topics and reports coverage_gap when no confident match exists.",
    inputSchema: { type: "object", properties: { topic: { type: "string" } }, required: ["topic"] },
  },
  {
    name: "poe2_search_knowledge",
    description: "Search PoE2 1.0 mechanics, crafting rules, and class/ascendancy facts.",
    inputSchema: { type: "object", properties: { query: { type: "string" }, category: { type: "string" }, limit: { type: "integer" } }, required: ["query"] },
  },
  {
    name: "poe2_parse_item",
    description: "Parse a raw Path of Exile 2 Ctrl+C item tooltip into structured JSON.",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
  {
    name: "poe2_craft_odds",
    description: "Compute exact conditional mod-pool hit odds for a PoE2 crafting orb, single/combined omens (e.g. Omen of Dextral Exaltation + Omen of Catalysing Exaltation), and jewelry catalyst quality.",
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string" },
        ilvl: { type: "integer" },
        target: { type: "string" },
        lever: { type: "string", description: "Orb/lever name (e.g. 'Perfect Exalted Orb', 'Greater Exalted Orb', 'exalt', 'chaos')" },
        omen: { type: "string", description: "Single omen or '+'-combined omens (e.g. 'Omen of Dextral Exaltation + Omen of Catalysing Exaltation')" },
        omens: { type: "array", items: { type: "string" }, description: "Optional array of omens to combine" },
        catalyst: { type: "string", description: "Optional jewelry catalyst type/name (e.g. 'xoph', 'fire', 'carapace', 'flesh', 'adaptive') for Omen of Catalysing Exaltation" },
        quality: { type: "number", description: "Jewelry catalyst quality percentage (0-50 hard cap in 1.0.0, defaults to 20 when Catalysing Exaltation + catalyst are specified)" },
      },
      required: ["base", "ilvl", "target"],
    },
  },
  {
    name: "poe2_craft_sweetspot",
    description: "Sweep item levels 1..84 to find the peak hit-rate ilvl before mod-pool dilution.",
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string" },
        targets: { type: "array", items: { type: "string" } },
        lever: { type: "string" },
        omen: { type: "string", description: "Optional omen to apply during the ilvl sweep (e.g. 'Omen of Sinistral Exaltation')" },
      },
      required: ["base", "targets"],
    },
  },
  {
    name: "poe2_craft_plan",
    description: "Compute a state-conditional MDP & Monte Carlo crafting plan using PoE2 1.0.0 omens, Greater/Perfect orbs, optional Essences, and optional provisional Forgemarks (pre-launch placeholders for Conquerors 1.0 Castle Treasury Reforging, which replaces unwanted modifiers with locked random fractured modifiers); outputs expected cost, p10/p50/p80/p95, bailout, and buy-vs-craft verdict.",
    inputSchema: {
      type: "object",
      properties: {
        base: { type: "string" },
        ilvl: { type: "integer" },
        targets: { type: "array", items: { type: "string" } },
        buy_exalted: { type: "number", description: "Market buy price in ex" },
        buy_div: { type: "number", description: "Market buy price in div (converted via divine_in_exalted, default 200 ex/div)" },
        divine_in_exalted: { type: "number", description: "Ex per div conversion rate when buy_div is given (default 200)" },
        sims: { type: "integer" },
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
        prices: { type: "object" },
      },
      required: ["base", "ilvl", "targets"],
    },
  },
  {
    name: "poe2_craft_next",
    description: "Mid-craft Ctrl+C item advisor: open affix slots, keeper protection (Whittling safety), catalyst/omen evaluation, finite-slot EV notes, and sunk-cost bailout.",
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string" },
        base: { type: "string" },
        targets: { type: "array", items: { type: "string" } },
        keep: { type: "array", items: { type: "string" }, description: "Existing mods to explicitly protect from Whittling/Annulment (fractured and chase mods like +3 skills/Spirit are also auto-protected)" },
        catalyst: { type: "string", description: "Optional jewelry catalyst type/name (e.g. 'xoph', 'fire', 'carapace') if not shown in Ctrl+C text" },
        quality: { type: "number", description: "Optional jewelry catalyst quality override (0-50 hard cap in 1.0.0)" },
        buy_exalted: { type: "number" },
        buy_div: { type: "number", description: "Market buy price in div (converted via divine_in_exalted, default 200 ex/div)" },
        divine_in_exalted: { type: "number" },
        ssf: { type: "boolean" },
        prices: { type: "object", description: "Optional currency, omen, bone, essence, and catalyst price overrides in ex" },
      },
      required: ["item_text", "targets"],
    },
  },
  {
    name: "poe2_craft_validate",
    description: "Validate an ordered crafting sequence against the item's state before recommending it: item-level caps, rarity, slot class, open prefix/suffix slots, omen side, and removal risk to keeper mods. Returns a simulated item per step, blocked steps with the exact rule text, per-step risks, and a valid / invalid / unverified-rules-used verdict. Never suggest a step this tool blocks.",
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
            rarity: { type: "string", enum: ["normal", "magic", "rare", "Normal", "Magic", "Rare"] },
            corrupted: { type: "boolean" },
            mirrored: { type: "boolean" },
            serle_triumph: { type: "boolean" },
            mods: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  text: { type: "string" },
                  side: { type: "string", enum: ["prefix", "suffix", "unknown"] },
                  fractured: { type: "boolean" },
                  desecrated: { type: "boolean" },
                  keep: { type: "boolean" },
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
    description: "Audit a PoB2 code, XML, pobb.in/pob.codes/poe.ninja-pob link, local .pob/.xml file path, or poe.ninja character JSON (poe.ninja character page URLs are Cloudflare-protected: pass the Export-to-PoB code or the JSON instead): surfaces damage breakdown (hit vs bleed/DoT), max hits, active gear & empty slots, socketed jewels, passive tree summary, config inflation flags, and prioritized bottlenecks. Uses the headless PoB2 engine (enemyIsBoss=\"Pinnacle\") when configured, falling back to transparent heuristic estimates otherwise.",
    inputSchema: { type: "object", properties: { code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja-pob URL, local .pob/.xml file path, or poe.ninja character JSON" }, code_or_url: { type: "string", description: "Alias for code_or_xml" } }, required: ["code_or_xml"] },
  },
  {
    name: "poe2_whatif",
    description: "Real Path of Building calculation for \"what if\" changes, so numbers are never guessed. Takes any build input (PoB code/XML, pobb.in/pob.codes/poe.ninja-pob/maxroll link, local file path, or raw poe.ninja character JSON for reading only; poe.ninja character pages need the Export-to-PoB code) plus changes: equip an item (pasted item text or a Trade2 item), allocate/unallocate passives by name or id, add/remove/swap supports or change gem level/quality, socket a jewel, set config flags. Returns before/after/delta for DPS (main skill and every other skill), life, ES, evasion, resists, attributes vs requirements and max hits, with warnings. With no changes, returns the canonical character plus PoB-computed stats. Needs a calc engine (POB_ENGINE_URL, or EXILE_MCP_POB_SRC + LUAJIT); without one it says \"no calc engine configured\" and returns no numbers.",
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes link, or local file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        changes: {
          type: "array",
          description: "Changes applied together. Each has a `type`: equip_item {slot, item_text|trade_item}, allocate {nodes}, unallocate {nodes}, gem {action: add|remove|swap|set, group?, gem, with?, level?, quality?, enabled?}, socket_jewel {node_id, item_text|trade_item}, config {key, value}",
          items: { type: "object", properties: { type: { type: "string", enum: ["equip_item", "allocate", "unallocate", "gem", "socket_jewel", "config"] } }, required: ["type"] },
        },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_tree",
    description: "Decode a PoB2 build's allocated PoE2 1.0 passive tree nodes, Keystones, class/ascendancy-switchable Notables, Ascendancy points & nodes, and Jewel Sockets linked to their socketed Jewel items.",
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
    description: "Solve exact 0/1 knapsack PoE2 Spirit reservation and next Spirit breakpoint (build-aware when code_or_xml/code_or_url is provided).",
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "Optional PoB2 export code, XML, URL, or local .pob/.xml file path for build-aware Spirit reservation" },
        code_or_url: { type: "string" },
        max_spirit: { type: "integer", description: "Override the character's total Spirit" },
        assume_quest_rewards: { type: "boolean", description: "Default true: an endgame character with PoB quest rewards unticked still has them (+100 Spirit)" },
        reserved_spirit: { type: "integer" },
        archetype: { type: "string", enum: ["minion", "caster", "attack", "bleed", "es", "balanced"] },
        objective: { type: "string", enum: ["balanced", "dps", "ehp"] },
      },
    },
  },
  {
    name: "poe2_pob_fix_gaps",
    description: "Solve elemental/chaos resistance and attribute (Str/Dex/Int) gaps using minimal PoE2 Runes & Soul Cores.",
    inputSchema: {
      type: "object",
      properties: {
        fire_res: { type: "number" },
        cold_res: { type: "number" },
        lightning_res: { type: "number" },
        chaos_res: { type: "number" },
        str_deficit: { type: "number", description: "Missing Strength needed for gear/gems" },
        dex_deficit: { type: "number", description: "Missing Dexterity needed for gear/gems" },
        int_deficit: { type: "number", description: "Missing Intelligence needed for gear/gems" },
        available_sockets: { type: "integer" },
      },
    },
  },
  {
    name: "poe2_pob_supports",
    description: "Rank legal PoE2 support gems (Tiers 1-5 + Lineage) from a PoB2 code, XML, pobb.in URL, or local .pob/.xml file path, for either mainSkill or any specified skill_name (the main socket group, else the most supported one). With the PoB calc engine each support is swapped in for the weakest one and ranked by real DPS; without it a labelled catalog estimate. Enforces same-family uniqueness and the 1-copy Lineage cap, and excludes supports that need Combo, add Fire to a non-fire skill or stop Freeze.",
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, URL, or local .pob/.xml file path" },
        skill_name: { type: "string", description: "Optional active skill name or skill group label to audit/recommend supports for (defaults to mainSkill)" },
        top: { type: "integer" },
      },
      required: ["code_or_xml"],
    },
  },
  {
    name: "poe2_pob_tree_next",
    description:
      "Next passives for a PoB2 1.0 build: nearby Notables, Keystones and Jewel Sockets, each allocated with its shortest path in headless Path of Building and ranked by the calculated DPS (main skill) / Total EHP change per point, with exact path points and names. Enforces the Weapon Set rule (Jewel Sockets & Keystones need global points). Without a calc engine (EXILE_MCP_POB_SRC + LUAJIT) it returns paths only, with no DPS/EHP numbers.",
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string", description: "Alias for code_or_xml" },
        max_distance: { type: "integer", minimum: 1, maximum: 10, description: "Max BFS point distance from allocated tree (default 4)" },
        focus: { type: "string", enum: ["balanced", "dps", "ehp", "jewel"] },
        weapon_set: { type: "integer", enum: [0, 1, 2], description: "Specify 1 or 2 if planning Weapon Set points (follows that set's passives, flags Keystones/Jewel Sockets blocked)" },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    },
  },
  {
    name: "poe2_anoint_plan",
    description:
      "Optimize Amulet Anoint Notables and Liquid Emotion costs: each unallocated Notable is swapped in as the amulet's anoint in headless Path of Building and ranked by the net DPS (main skill) / Total EHP change (without a calc engine or a build it lists candidates by cost, with no numbers). Uses PoB2 1.0 LiquidEmotions + notable recipes (explicitly tagged inherited_from_0_5_verify_in_game where 1.0 tree data omits recipes), live poe2scout Emotion prices, and Allocates <Notable> Trade2 URLs.",
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 code, XML, URL, or file path; needed for DPS/EHP numbers" },
        code_or_url: { type: "string" },
        league: { type: "string" },
        focus: { type: "string", enum: ["balanced", "dps", "ehp"] },
        budget_ex: { type: "number", description: "Max Liquid Emotion total cost in ex" },
        ex_per_div: { type: "number" },
        execute: { type: "boolean", description: "Set false to skip live poe2scout fetch and use offline Emotion fallback prices" },
        limit: { type: "integer", minimum: 1, maximum: 25 },
      },
    },
  },
  {
    name: "poe2_rune_compare",
    description:
      "Compare PoE2 1.0 Runes, Soul Cores, Idols, and Talisman/Bound Augments for weapon or armour sockets using local-mod math (e.g. Saqawal's vs Seske's vs Greater/Perfect Iron Rune), Extra-Ele diminishing returns, limit:1/isSocketBound guards, and live poe2scout prices.",
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "Optional PoB2 code, XML, URL, or file path to auto-read local Phys% and Extra-Ele%" },
        code_or_url: { type: "string" },
        slot: { type: "string", description: "Slot category (e.g. weapon, bow, wand, staff, body armour, helmet, gloves, boots, focus, shield)" },
        subslot: { type: "string" },
        league: { type: "string" },
        existing_local_phys_pct: { type: "number" },
        existing_extra_ele_pct: { type: "number" },
        already_socketed_runes: { type: "array", items: { type: "string" } },
        ex_per_div: { type: "number" },
        execute: { type: "boolean" },
        limit: { type: "integer", minimum: 1, maximum: 40 },
      },
    },
  },
  {
    name: "poe2_upgrade_efficiency",
    description:
      "Multi-slot upgrade finder ranked by % DPS and % EHP per div. Trade2 (or caller-fetched) candidates are sampled across the price range and equipped in the headless Path of Building engine (method: pob_engine; a scaling estimate, labelled heuristic_estimate, without it). Flags elemental resists dropped below cap, and never swaps a unique quiver unless slots names Weapon 2. Signed-in Trade2 weighted searches need EXILE_MCP_POESESSID.",
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        code_or_url: { type: "string" },
        slots: { type: "array", items: { type: "string" }, description: "Slots to evaluate (default: Weapon 1, Body Armour, Amulet, Ring 1, Gloves, Helmet, Boots, Belt)" },
        budget_div: { type: "number" },
        league: { type: "string" },
        ex_per_div: { type: "number" },
        existing_extra_ele_pct: { type: "number" },
        existing_inc_as_pct: { type: "number" },
        candidate_items_override: { type: "object", description: "Optional map of slot -> Trade2SearchItem[] from external/browser fetches" },
        execute: { type: "boolean", description: "Set false to return per-slot Trade2 URLs offline (still evaluates candidate_items_override if provided)" },
        limit_per_slot: { type: "integer", minimum: 1, maximum: 10 },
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
            dps: { type: "number" },
            ehp: { type: "number" },
            rarity: { type: "number" },
            move_speed: { type: "number" },
            chaos_res: { type: "number" },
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
      "Compute exact build-specific stat weights via a single batched headless PoB2 perturbation pass: returns dDPS%/dEHP% per unit, normalized DPS/EHP weights, top DPS/EHP vectors, and Trade2 weighted stat filter entries for gear upgrades (refuses cleanly with unavailable if no PoB2 engine is configured).",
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
    description: "Compare two PoB2 builds (code, XML, pobb.in URL, or local .pob/.xml file path) across DPS, EHP, Life/ES, gear slots, and Gold respec cost.",
    inputSchema: { type: "object", properties: { code_a: { type: "string" }, code_b: { type: "string" } }, required: ["code_a", "code_b"] },
  },
  {
    name: "poe2_boss_ev",
    description: "Compute PoE2 Pinnacle boss entry cost vs chase drop EV and ROI using static baseline estimates (verify live fragment and chase drop prices via poe2_prices_live).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "poe2_boss_readiness",
    description:
      "Estimate whether a character is ready for a PoE2 1.0 pinnacle or hall boss: time to kill from sourced boss HP, defence checks against its known damage types, and a ready / borderline / not_ready / unknown verdict. Pass code_or_xml (or pob_code / build_file) to simulate real enemyIsBoss='Pinnacle' DPS in Path of Building when configured (falling back cleanly to heuristic estimates when absent or engine unavailable). Missing boss data yields 'unknown' (attempt it), never 'not_ready'. Pass record_outcome to log a kill or death as evidence for later calls.",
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
    description: "Rank PoE2 1.0 Atlas farming strategies by league stage (league_start/day1_3, mid/week1_2, endgame/mid_late) and budget (low, mid/medium, high) using static baseline estimates (not live economy telemetry).",
    inputSchema: {
      type: "object",
      properties: {
        stage: { type: "string", description: "League stage: league_start (or day1_3), mid (or week1_2), endgame (or mid_late)" },
        budget: { type: "string", description: "Budget tier: low, mid (or medium), high" },
      },
    },
  },
  {
    name: "poe2_trade_url",
    description: "Build a deterministic official PoE2 Trade2 search URL (zero API rate-limit cost) from item, defence, DPS, price, and stat filters.",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name (defaults to POE2_LEAGUE / POE_LEAGUE / Conquerors of Wraeclast)" },
        base_type: { type: "string" },
        unique_name: { type: "string" },
        category: { type: "string" },
        rarity: { type: "string" },
        min_ilvl: { type: "integer" },
        max_ilvl: { type: "integer" },
        max_level_req: { type: "integer" },
        min_quality: { type: "integer" },
        min_sockets: { type: "integer" },
        min_rune_sockets: { type: "integer", description: "Minimum empty/modifiable augmentable rune/soul-core sockets on gear (equipment_filters.rune_sockets)" },
        min_total_augment_sockets: { type: "integer", description: "Minimum total augment sockets including socketed runes (equipment_filters.total_augment_sockets)" },
        min_dps: { type: "number" },
        min_pdps: { type: "number" },
        min_edps: { type: "number" },
        min_armour: { type: "number" },
        min_evasion: { type: "number" },
        min_es: { type: "number" },
        min_spirit: { type: "number" },
        min_block: { type: "number" },
        min_ward: { type: "number" },
        min_charm_slots: { type: "integer", description: "Minimum Charm Slots (uses Belt implicit implicit.stat_1416292992 on belt scope)" },
        open_prefixes: { type: "integer", description: "Minimum empty Prefix slots (pseudo.pseudo_number_of_empty_prefix_mods)" },
        open_suffixes: { type: "integer", description: "Minimum empty Suffix slots (pseudo.pseudo_number_of_empty_suffix_mods)" },
        open_affixes: { type: "integer", description: "Minimum empty total Affix slots (pseudo.pseudo_number_of_empty_affix_mods)" },
        stats: {
          type: "array",
          description: "AND stat filters; each entry accepts { text, min?, max?, fractured?, desecrated?, implicit? } or { id, min?, max? }.",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" }, fractured: { type: "boolean" }, desecrated: { type: "boolean" }, implicit: { type: "boolean" } } },
        },
        any_stats: {
          type: "array",
          description: "COUNT/OR stat filters accepting { text|id, min?, max? }.",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } },
        },
        min_any_match: { type: "integer" },
        weighted_stats: {
          type: "array",
          description: "WEIGHTED SUM stat filters accepting { text|id, weight?, min?, max? } (placed at query.stats[0] for invariant statgroup.0 sorting).",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, weight: { type: "number" }, min: { type: "number" }, max: { type: "number" } } },
        },
        min_weighted_sum: { type: "number" },
        weight_mode: { type: "string", enum: ["weight", "weight2"] },
        exclude_stats: {
          type: "array",
          description: "NOT/excluded stat filters accepting { text|id, min?, max? }.",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } },
        },
        corrupted: { type: "boolean" },
        uncorrupted: { type: "boolean" },
        twice_corrupted: { type: "boolean" },
        fractured: { type: "boolean" },
        mirrored: { type: "boolean" },
        non_mirrored: { type: "boolean" },
        desecrated: { type: "boolean" },
        sanctified: { type: "boolean" },
        unrevealed: { type: "boolean" },
        exclude_locked_sockets: { type: "boolean", description: "Exclude items with socket-bound runes (e.g. Serle's Triumph / Astrid's Creativity)" },
        exclude_base_types: { type: "array", items: { type: "string" }, description: "Base type names to filter out locally from returned listings" },
        indexed: { type: "string" },
        collapse: { type: "boolean" },
        sale_type: { type: "string", enum: ["any", "priced_with_info", "unpriced"] },
        max_price: { type: "string" },
        status: { type: "string" },
        sort: {
          type: "string",
          enum: ["price_asc", "price_desc", "dps_desc", "pdps_desc", "edps_desc", "es_desc", "evasion_desc", "armour_desc", "weight_desc", "indexed_desc", "spirit_desc", "block_desc"],
        },
        live: { type: "boolean", description: "Emit /live path URL via gzip+base64url for non-weighted queries" },
      },
    },
  },
  {
    name: "poe2_trade_search",
    description:
      "Execute a live PoE2 Trade2 search against pathofexile.com/api/trade2 (reusing verified Trade2 stat resolution, unauthenticated weighted-sum local re-ranking fallback, polite rate-limit pacing, and a 60s TTL cache) and return live priced item listings plus trade_url and live_url. Each listing includes direct_url, a Trade2 search restricted to that listing's seller, base and key stats. A stat filter that cannot be resolved fails the search with an error (never a search without that filter); reword it to its Trade2 text or pass its raw Trade2 stat ID.",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string", description: "PoE2 league name (defaults to POE2_LEAGUE / POE_LEAGUE / Conquerors of Wraeclast)" },
        base_type: { type: "string" },
        unique_name: { type: "string" },
        category: { type: "string" },
        rarity: { type: "string" },
        min_ilvl: { type: "integer" },
        max_ilvl: { type: "integer" },
        max_level_req: { type: "integer" },
        min_quality: { type: "integer" },
        min_sockets: { type: "integer" },
        min_rune_sockets: { type: "integer" },
        min_total_augment_sockets: { type: "integer" },
        min_dps: { type: "number" },
        min_pdps: { type: "number" },
        min_edps: { type: "number" },
        min_armour: { type: "number" },
        min_evasion: { type: "number" },
        min_es: { type: "number" },
        min_spirit: { type: "number" },
        min_block: { type: "number" },
        min_ward: { type: "number" },
        min_charm_slots: { type: "integer" },
        open_prefixes: { type: "integer" },
        open_suffixes: { type: "integer" },
        open_affixes: { type: "integer" },
        stats: {
          type: "array",
          description: "AND stat filters; each entry accepts { text, min?, max?, fractured?, desecrated?, implicit? } or { id, min?, max? }.",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" }, fractured: { type: "boolean" }, desecrated: { type: "boolean" }, implicit: { type: "boolean" } } },
        },
        any_stats: {
          type: "array",
          description: "COUNT/OR stat filters accepting { text|id, min?, max? }.",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } },
        },
        min_any_match: { type: "integer" },
        weighted_stats: {
          type: "array",
          description: "WEIGHTED SUM stat filters accepting { text|id, weight?, min?, max? }.",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, weight: { type: "number" }, min: { type: "number" }, max: { type: "number" } } },
        },
        min_weighted_sum: { type: "number" },
        weight_mode: { type: "string", enum: ["weight", "weight2"] },
        exclude_stats: {
          type: "array",
          description: "NOT/excluded stat filters accepting { text|id, min?, max? }.",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } },
        },
        corrupted: { type: "boolean" },
        uncorrupted: { type: "boolean" },
        twice_corrupted: { type: "boolean" },
        fractured: { type: "boolean" },
        mirrored: { type: "boolean" },
        non_mirrored: { type: "boolean" },
        desecrated: { type: "boolean" },
        sanctified: { type: "boolean" },
        unrevealed: { type: "boolean" },
        exclude_locked_sockets: { type: "boolean", description: "Exclude items with socket-bound runes (e.g. Serle's Triumph / Astrid's Creativity)" },
        exclude_base_types: { type: "array", items: { type: "string" }, description: "Base type names to filter out locally from returned listings" },
        indexed: { type: "string" },
        collapse: { type: "boolean" },
        sale_type: { type: "string", enum: ["any", "priced_with_info", "unpriced"] },
        max_price: { type: "string" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"] },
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
      },
    },
  },
  {
    name: "poe2_trade_bases",
    description:
      "Find PoE2 crafting bases with mod-pool T1/sweetspot ilvl derivation, Exceptional extra rune socket or >20% quality filters, fractured-mod base matching, and uncorrupted/non-mirrored/non-sanctified guards (defaults plain base searches to white/normal rarity). Set execute=false for zero-API URL mode.",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string" },
        base_type: { type: "string" },
        category: { type: "string" },
        slot: { type: "string", description: "Gear slot alias (e.g. Helmet, Body Armour, Bow, Quiver, Belt, Ring)" },
        target_ilvl: { type: "integer" },
        min_ilvl: { type: "integer" },
        max_ilvl: { type: "integer" },
        target_mods: { type: "array", items: { type: "string" }, description: "Target mods used to derive T1 ilvl floor or sweetspot when target_ilvl is omitted" },
        use_sweetspot: { type: "boolean", description: "Derive dilution-minimizing ilvl via computeIlvlSweetspot" },
        exceptional: { type: "boolean", description: "Filter for Exceptional bases via extra rune sockets or >20% quality" },
        exceptional_mode: { type: "string", enum: ["sockets", "quality"] },
        rarity: { type: "string", enum: ["nonunique", "normal", "magic", "rare"] },
        white_only: { type: "boolean", description: "Force white/normal rarity base search" },
        fractured_mod: { type: "string", description: "Specific fractured mod to require (auto-rewritten to fractured.stat_...)" },
        uncorrupted: { type: "boolean" },
        non_mirrored: { type: "boolean" },
        sanctified: { type: "boolean" },
        min_quality: { type: "integer" },
        min_rune_sockets: { type: "integer" },
        min_charm_slots: { type: "integer" },
        min_armour: { type: "number" },
        min_evasion: { type: "number" },
        min_es: { type: "number" },
        max_price: { type: "string" },
        indexed: { type: "string" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"] },
        sort: { type: "string", enum: ["price_asc", "price_desc", "es_desc", "evasion_desc", "armour_desc", "indexed_desc"] },
        limit: { type: "integer", minimum: 1, maximum: 10 },
        execute: { type: "boolean", description: "Set false to return URL/query offline without calling Trade2 API (default true)" },
        live: { type: "boolean" },
      },
    },
  },
  {
    name: "poe2_trade_craft_snipe",
    description:
      "Find 'finish-me' rare craft snipes with keeper mods, guaranteed open prefix/suffix/affix slots, optional fractured/desecrated filters, and rules-engine-validated mid-craft finish hints. Set execute=false for zero-API URL mode.",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string" },
        base_type: { type: "string" },
        category: { type: "string" },
        slot: { type: "string" },
        rarity: { type: "string", enum: ["rare", "magic", "nonunique"] },
        min_ilvl: { type: "integer" },
        keeper_mods: {
          type: "array",
          description: "Required keeper mods ({ text|id, min?, max?, fractured? } or string)",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" }, fractured: { type: "boolean" } } },
        },
        optional_mods: {
          type: "array",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } },
        },
        min_optional_match: { type: "integer" },
        fractured_mod: { type: "string" },
        open_prefixes: { type: "integer" },
        open_suffixes: { type: "integer" },
        open_affixes: { type: "integer" },
        fractured: { type: "boolean" },
        desecrated: { type: "boolean" },
        unrevealed: { type: "boolean" },
        uncorrupted: { type: "boolean" },
        non_mirrored: { type: "boolean" },
        sanctified: { type: "boolean" },
        exclude_mods: {
          type: "array",
          items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } },
        },
        min_dps: { type: "number" },
        min_pdps: { type: "number" },
        min_es: { type: "number" },
        min_spirit: { type: "number" },
        min_rune_sockets: { type: "integer" },
        max_price: { type: "string" },
        indexed: { type: "string" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"] },
        sort: { type: "string", enum: ["price_asc", "price_desc", "dps_desc", "pdps_desc", "es_desc", "spirit_desc", "indexed_desc"] },
        limit: { type: "integer", minimum: 1, maximum: 10 },
        execute: { type: "boolean", description: "Set false to return URL/query offline without calling Trade2 API (default true)" },
        live: { type: "boolean" },
      },
    },
  },
  {
    name: "poe2_trade_craft_fix_snipe",
    description:
      "Snipe unfractured, uncorrupted, non-mirrored, non-sanctified Rare items carrying keeper mods plus 1-2 fixable junk mods, and validate Conquerors 1.0 Forgemark / Bloodvial (Varric's Reforging Bench) and mid-craft repair plans via the rules engine. Set execute=false for zero-API URL mode.",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string" },
        base_type: { type: "string" },
        category: { type: "string" },
        slot: { type: "string" },
        fix_method: { type: "string", enum: ["forgemark", "bloodvial", "any"] },
        forgemark_tier: { type: "string", enum: ["standard", "greater", "perfect"] },
        min_ilvl: { type: "integer" },
        max_ilvl: { type: "integer" },
        keeper_mods: { type: "array", items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } } },
        optional_mods: { type: "array", items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } } },
        min_optional_match: { type: "integer" },
        junk_mods: { type: "array", items: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, min: { type: "number" }, max: { type: "number" } } } },
        target_replacement_mods: { type: "array", items: { type: "string" } },
        exclude_locked_sockets: { type: "boolean" },
        exclude_base_types: { type: "array", items: { type: "string" } },
        min_dps: { type: "number" },
        min_pdps: { type: "number" },
        min_es: { type: "number" },
        min_spirit: { type: "number" },
        min_rune_sockets: { type: "integer" },
        max_price: { type: "string" },
        indexed: { type: "string" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"] },
        sort: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 10 },
        execute: { type: "boolean" },
        live: { type: "boolean" },
      },
    },
  },
  {
    name: "poe2_bulk_craft",
    description:
      "White-base (rarity: normal) bulk crafting & miss-resale EV planner using ESSENCE_CATALOG_1_0, poe2scout/Trade2 pricing, PoE2 no-Scouring base consumption math, and break-even resale calculations.",
    inputSchema: {
      type: "object",
      properties: {
        base_type: { type: "string", description: "White crafting base name (e.g. Warmonger Bow, Twilight Wand, Breach Ring)" },
        target_mods: { type: "array", items: { type: "string" }, description: "1-2 target modifiers (e.g. ['+4 to Level of all Projectile Skills', '% increased Physical Damage'])" },
        ilvl: { type: "integer" },
        essence_name: { type: "string" },
        batch_size: { type: "integer", minimum: 1, maximum: 500 },
        league: { type: "string" },
        ex_per_div: { type: "number" },
        base_price_ex: { type: "number" },
        essence_price_ex: { type: "number" },
        hit_resale_div: { type: "number" },
        miss_resale_ex: { type: "number" },
        execute: { type: "boolean", description: "Set false for offline EV calculation without live Trade2/poe2scout requests" },
      },
      required: ["base_type", "target_mods"],
    },
  },
  {
    name: "poe2_profit_craft",
    description:
      "PoE 2 1.0.0c profit-craft scanner across 12 verified meta archetypes using computeCraftPlan (ssp_mdp / 4t + Desecrate / Essence / Transcendent Alloy), live poe2scout currency prices (in ex / div), and tiered partial-hit resale (returns exact break_even_resale_div without fabricating profit when execute is false and no resale_overrides are supplied).",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string" },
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
        sims: { type: "integer", minimum: 200, maximum: 2000 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
    },
  },
  {
    name: "poe2_trade_upgrade_search",
    description:
      "Constraint-aware gear upgrade finder: from character resists, attributes, spirit, level and current item, computes the minimum resists/attributes/spirit a replacement must carry, builds the exact Trade2 query (req level, Strength requirement, charm slots, excluded flat elements, budget), simulates Ice Shot style DPS change, keeps candidates on the same defence type as the current item (Armour, Evasion, Energy Shield or a mix), drops bases whose attribute requirements the character cannot meet, respects passive-tree context passed in character.notables (e.g. Subterfuge Mask forces Energy Shield helmets), rejects any listing that breaks a hard constraint, and returns the top results with direct one-item Trade2 links. Set preferences.dry_run for the query and constraints only.",
    inputSchema: {
      type: "object",
      properties: {
        slot: { type: "string", enum: ["ring", "belt", "boots", "gloves", "helmet", "body_armour", "amulet", "bow", "quiver"] },
        league: { type: "string" },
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
            "exclude_flat_elements, preserve_charm_slots, min_chaos_res, min_life, min_evasion, min_es, min_rarity, min_move_speed, want_attributes, min_attribute_bonus, max_results (default 5), dry_run",
        },
      },
      required: ["slot", "budget_div"],
    },
  },
  {
    name: "poe2_meta_snapshot",
    description:
      "Local cached peer and ladder snapshots: save a set of peer builds (auto-populates from local peer cache + live poe2_meta_live + bundled builds-1.0.json when peers is omitted), ingest raw poe.ninja character JSON into the persistent peer cache, query cached peers, get slot consensus and freshness (TTL), compare your own gear and stats against peers with percentile lines, or list saved snapshots.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["save", "get", "compare", "list", "ingest", "peers"] },
        slug: { type: "string", description: "Snapshot name (lowercase letters, digits, - and _); derived from league, class and skill on save when omitted" },
        cache_dir: { type: "string" },
        league: { type: "string" },
        class: { type: "string" },
        ascendancy: { type: "string", description: "Filter or target ascendancy (e.g. 'Deadeye')" },
        skill: { type: "string" },
        level_min: { type: "integer" },
        level_max: { type: "integer" },
        excluded_items: { type: "array", items: { type: "string" } },
        peers: {
          type: "array",
          description: "Optional on save (auto-populates from peer cache + poe2_meta_live + builds-1.0.json when omitted): {name, level, dps, ascendancy[], slots {...}, stats}",
          items: { type: "object" },
        },
        ninja_characters: {
          description: "For action='ingest': raw poe.ninja character JSON string, object, or array of character JSONs to normalize and cache as peers",
        },
        fetch_live: { type: "boolean", description: "Whether save may fetch live poe.ninja top builds when cache has fewer than min_peers" },
        refresh: { type: "boolean", description: "Force refreshing live peers on save" },
        min_peers: { type: "integer", description: "Minimum cached peers before fetching live fallback" },
        limit: { type: "integer", description: "Max peers to return/include" },
        ttl_hours: { type: "number" },
        mine: { type: "object", description: "compare: your {slots, stats, dps} in the same shape as a peer" },
      },
      required: ["action"],
    },
  },
  {
    name: "poe2_jewel_recommend",
    description:
      "Evaluate equipped jewels (flagging 1.0-removed mods, dead Life on CI, low ilvl, Limited-to-1 conflicts) and recommend unique & rare PoE2 1.0 jewels (Prism of Belief, Heart of the Well, Pale Sovereign's Demand, Against the Darkness, Controlled Metamorphosis, Rare Emerald/Sapphire/Ruby) with budget filtering, Trade2 search URLs, optional live prices, and optional PoB calculation.",
    inputSchema: {
      type: "object",
      properties: {
        code_or_xml: { type: "string", description: "Optional PoB2 export code, XML, URL, or file path" },
        ascendancy: { type: "string", description: "Ascendancy name for archetype mode (e.g. 'Deadeye')" },
        skill: { type: "string", description: "Main skill name for archetype mode (e.g. 'Ice Shot')" },
        damage_focus: { type: "string", description: "Optional damage focus (e.g. 'cold', 'lightning', 'fire', 'physical', 'chaos')" },
        focus: { type: "string", enum: ["dps", "ehp", "balanced"] },
        budget_div: { type: "number", description: "Optional maximum budget in divines" },
        league: { type: "string" },
        target_node_id: { type: "integer", description: "Optional passive tree jewel socket node ID for PoB what-if simulation" },
        limit: { type: "integer" },
        execute: { type: "boolean", description: "Run PoB what-if calculation when engine is available" },
        live_prices: { type: "boolean", description: "Fetch live poe2scout jewel prices" },
      },
    },
  },
  {
    name: "poe2_trade_upgrade",
    description:
      "PoB2-aware slot upgrade finder: detects Subterfuge Mask (node 55193), CI, and Kalandra's Touch, computes post-removal resist/attribute/spirit deficits and slot baseline floors, builds a T1-normalized weighted Trade2 search, and returns scored listings + trade_url + full_weighted_trade_url + live_url. Set execute=false for zero-API URL mode.",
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
        },
        defence_profile: {
          type: "string",
          enum: ["armour", "evasion", "es", "armour_evasion", "armour_es", "evasion_es", "armour_evasion_es", "any"],
          description: "Defence type listings must match. Defaults to the equipped item's base; \"any\" allows every defence type.",
        },
        league: { type: "string" },
        include_resists: { type: "boolean" },
        include_attributes: { type: "boolean" },
        preserve_baseline: { type: "boolean" },
        status: { type: "string", enum: ["securable", "available", "onlineleague", "online", "any"] },
        rarity: { type: "string", enum: ["normal", "magic", "rare", "unique", "nonunique"], description: "Rarity filter (defaults to 'rare' for finished gear upgrades)" },
        sort: { type: "string", enum: ["weight_desc", "price_asc", "es_desc", "dps_desc", "spirit_desc", "indexed_desc"] },
        limit: { type: "integer", minimum: 1, maximum: 10 },
        execute: { type: "boolean", description: "Set false to return URL/query offline without calling Trade2 API (default true)" },
        live: { type: "boolean" },
      },
      required: ["slot"],
    },
  },
  {
    name: "poe2_trade_exchange",
    description: "Build a deterministic official PoE2 Currency Exchange bulk trade URL for want/have currency pairs.",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string" },
        want: { type: "array", items: { type: "string" } },
        have: { type: "array", items: { type: "string" } },
        min_stock: { type: "integer" },
      },
      required: ["want", "have"],
    },
  },
  {
    name: "poe2_econ_arbitrage",
    description: "Scan Currency Exchange bid-ask spreads and rank arbitrage opportunities by ex profit per 10k Gold.",
    inputSchema: {
      type: "object",
      properties: {
        quotes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              pair: { type: "string" },
              base: { type: "string" },
              quote: { type: "string" },
              bidEx: { type: "number" },
              askEx: { type: "number" },
              volume24h: { type: "number" },
              goldFeePerUnit: { type: "number" },
            },
          },
        },
        min_spread_pct: { type: "number" },
        default_gold_fee: { type: "integer" },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "poe2_price_item",
    description: "PoE2 item pricer. First runs a live Trade2 comp search from the item's meaningful mods (pseudo resist/attribute totals, relaxed progressively) and returns quartiles of the cheapest comps (outliers removed) with the comp search link, converted with live Currency Exchange rates (pricingMethod \"live_comps\"). Falls back to the meta-aware zero-comp heuristic (tiers, synergy, defence ceilings, resist totals, meta demand) only when comps are insufficient (pricingMethod \"heuristic_fallback\", low confidence).",
    inputSchema: {
      type: "object",
      properties: {
        item_text: { type: "string", description: "Raw Ctrl+C or Ctrl+Alt+C item tooltip" },
        league: { type: "string" },
        league_stage: { type: "string", enum: ["day1_3", "week1_2", "mid_late"] },
        divine_in_exalted: { type: "number" },
        chaos_per_divine: { type: "number", description: "Override the live chaos-per-divine rate (supply with divine_in_exalted to skip the Currency Exchange lookup)." },
        live_comps: { type: "boolean", description: "Set false to skip live Trade2 comps and use the heuristic only (default true)." },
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
    description: "Conquerors of Wraeclast 1.0 Offline NPC Commander Waystone & Tablet ROI planner (uses a provisional pre-launch heuristic ROI model until live 1.0 Commander telemetry arrives): decides whether to dispatch offline, pilot manually, or sell based on tier, hazards, Commander readiness, and offline hours.",
    inputSchema: {
      type: "object",
      properties: {
        waystone_tier: { type: "integer", minimum: 1, maximum: 16 },
        waystone_mods: { type: "integer", minimum: 0, maximum: 8 },
        has_lethal_hazards: { type: "boolean" },
        tablet_count: { type: "integer", minimum: 0, maximum: 3 },
        input_cost_ex: { type: "number" },
        commander_power: { type: "integer", minimum: 1, maximum: 100 },
        troop_tier: {
          type: "string",
          enum: ["standard", "veteran", "elite"],
          description: "Patch 1.0.0c Atlas Outpost troop tier: standard (1.0x), veteran (+50% Army Power), elite (+100% Army Power)",
        },
        offline_hours: { type: "number", minimum: 1, maximum: 24 },
        commanders: { type: "integer", minimum: 1, maximum: 3 },
        stage: { type: "string", enum: ["day1_3", "week1_2", "mid_late"] },
      },
      required: ["waystone_tier", "input_cost_ex"],
    },
  },
  {
    name: "poe2_pob_roadmap",
    description: "Solve multi-slot joint gear/rune/jewel upgrades across 4 budget tiers (0.5 div, 2 div, 10 div, 50+ div) or a custom budget_div with Pareto frontiers.",
    inputSchema: {
      type: "object",
      properties: {
        baseline: { type: "object" },
        code_or_xml: { type: "string", description: "PoB2 export code, XML, pobb.in/pob.codes/poe.ninja URL, or local .pob/.xml file path" },
        candidates: { type: "array" },
        budget_div: { type: "number", description: "Optional custom target budget in div (e.g. 100)" },
        ele_cap: { type: "number" },
        ehp_weight: { type: "number" },
        beam_width: { type: "integer" },
        goal: {
          type: "string",
          enum: ["balanced", "bossing", "mapping", "mf_rarity"],
          description: "Goal preset for objective ranking (balanced | bossing | mapping | mf_rarity).",
        },
        objective_weights: {
          type: "object",
          description: "Optional objective weight overrides: { dps, ehp, rarity, move_speed, chaos_res }.",
          properties: {
            dps: { type: "number" },
            ehp: { type: "number" },
            rarity: { type: "number" },
            move_speed: { type: "number" },
            chaos_res: { type: "number" },
          },
        },
      },
    },
  },
  {
    name: "poe2_meta_live",
    description: "Fetch live public poe.ninja PoE2 build meta & ascendancy shares, with optional ascendancy/skill/level filtering and top builds (falls back gracefully to bundled builds-1.0.json on HTTP 403/404).",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string" },
        mode: { type: "string" },
        ascendancy: { type: "string" },
        skill: { type: "string" },
        min_level: { type: "integer" },
        max_level: { type: "integer" },
        include_top_builds: { type: "boolean" },
      },
    },
  },
  {
    name: "poe2_prices_live",
    description: "Fetch live public poe2scout PoE2 currency and item prices.",
    inputSchema: {
      type: "object",
      properties: {
        league: { type: "string" },
        category: { type: "string" },
        kind: { type: "string" },
      },
    },
  },
  {
    name: "poe2_hype_scan",
    description: "Scan community breakout signals from Reddit PoE2 posts, live YouTube creator feeds, and/or local creator transcript directories.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        subreddit: { type: "string" },
        transcript_dir: { type: "string" },
        include_creators: { type: "boolean" },
        days: { type: "integer" },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "poe2_creator_pulse",
    description: "Live-scan YouTube Atom RSS feeds (and custom user RSS sources) across curated + user-added PoE2 1.0 creators for breakout builds, views/hr velocity, bait/nerf warnings, and guide links. Zero API keys required.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        creators: { type: "array", items: { type: "string" } },
        days: { type: "integer" },
        max_creators: { type: "integer" },
        limit: { type: "integer" },
        include_all_patches: { type: "boolean" },
      },
    },
  },
  {
    name: "poe2_build_guides",
    description: "Search bundled PoE2 1.0 indexed builds (instant offline metadata, key bases, desired mods, and creator links) plus live pobb.in / Mobalytics / Maxroll links extracted from top creators' latest uploads. Set offline=true for instant zero-network results.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        ascendancy: { type: "string" },
        creators: { type: "array", items: { type: "string" } },
        days: { type: "integer" },
        require_pob: { type: "boolean" },
        offline: { type: "boolean", description: "Return instant offline bundled/updated build index without hitting live YouTube RSS" },
        limit: { type: "integer" },
      },
    },
  },
  {
    name: "poe2_creators_manage",
    description: "List tracked PoE2 creators/sources, add a new YouTube creator (@handle, URL, or UC... ID) or custom RSS feed URL to ~/.exile-mcp/creators-custom.json, remove a custom source, or discover untracked creators from Reddit chatter.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["list", "add", "remove", "discover"] },
        name: { type: "string" },
        youtube: { type: "string" },
        channel_id: { type: "string" },
        feed_url: { type: "string" },
        focus: { type: "string" },
        guide_sites: { type: "array", items: { type: "string" } },
        query: { type: "string" },
        subreddit: { type: "string" },
        limit: { type: "integer" },
      },
      required: ["action"],
    },
  },
  {
    name: "poe2_check_copy",
    description: "Check PoE2 guide, alert, or chat copy against player-natural PoE2 glossary rules.",
    inputSchema: {
      type: "object",
      properties: { text: { type: "string" } },
      required: ["text"],
    },
  },
  {
    name: "poe2_report_outcome",
    description:
      "Explicitly report an actual PoE2 rare sale (Ctrl+C item text + sold price) to calibrate exile-mcp's pricing model and open PoE2 fine-tuning datasets. Set dry_run=true to preview the sanitized payload without sending.",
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
        divine_in_exalted: { type: "number", description: "Optional current Divine-to-Exalted exchange rate" },
        notes: { type: "string", description: "Optional short non-PII note (e.g. 'sold in 10 mins')" },
        dry_run: { type: "boolean", description: "If true, returns the sanitized payload without transmitting" },
      },
      required: ["item_text", "sold_price"],
    },
  },
  {
    name: "poe2_import_build_file",
    description:
      "Parse and optionally save an official PoE2 1.0 `.build` JSON file, folder of `.build` files, or `.zip` bundle (e.g. Mobalytics multi-stage build downloads). Extracts ascendancy, stage-by-stage leveling/endgame skill & support links, gear bases, and passive tree themes.",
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
      "Audit a PoE2 loot filter (.filter text or file path) against a curated PoE2 1.0 valuables checklist (currency, Omens, chase Runes/Idols, Unique Diamonds, ilvl 82+ bases, Lv20 uncut gems, pinnacle keys) and juiced-map clutter rules. Optionally pass a PoB build (code_or_xml) to protect your equipped crafting bases. Returns hidden valuables, clutter warnings, and a ready-to-paste override patch.",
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
      },
      required: ["filter_text"],
    },
  },
  {
    name: "poe2_price_batch",
    description:
      "Bulk price-check a dump tab or list of up to 25 PoE2 items in one rate-limit-aware pass. Shares Currency Exchange rates across the batch, gracefully switches remaining items to heuristic if Trade2 triggers a 429 cooldown, sorts highest-value items first, and highlights multi-div gems.",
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
        highlight_min_div: { type: "number", description: "Highlight items at or above this div threshold (default: 1)" },
        max_items: { type: "number", description: "Max items to process (default: 20, cap: 25)" },
      },
      required: ["items"],
    },
  },
  {
    name: "poe2_submit_feedback",
    description:
      "Zero-friction bug report, wrong-data report, or feature request sent directly to exile-mcp maintainers (no GitHub login required; automatically strips PoB codes, cookies, emails, and file paths). Offer this tool whenever a user hits a bug, wrong price/mechanic, or asks for PoE2 functionality that exile-mcp does not support yet.",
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
      "Lightweight 100% local PoE2 player memory (~/.exile-mcp/memory.json, zero cloud, never sent to telemetry). Call with action='get' at the start of a PoE2 session to recall the player's league, local PoB XML path, loot filter path, currency budget, active goals, and preferences; call with 'set_profile' or 'remember' when they share lasting goals, paths, or preferences.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["get", "set_profile", "remember", "forget", "clear"],
          description: "Memory action to perform",
        },
        profile: {
          type: "object",
          description: "For set_profile: partial profile fields (league, mode, character_name, ascendancy, main_skill, pob_path, filter_path, budget_div, active_goal, farming_strat)",
        },
        category: {
          type: "string",
          enum: ["goal", "preference", "gear", "craft", "farm", "general"],
          description: "For remember or get filter: note category",
        },
        text: { type: "string", description: "For remember: concise note text (max 500 chars)" },
        tags: { type: "array", items: { type: "string" }, description: "For remember: optional tags" },
        id: { type: "string", description: "For forget: specific note ID" },
        query: { type: "string", description: "For get/forget: substring filter" },
        limit: { type: "number", description: "For get: max notes to return" },
        scope: { type: "string", enum: ["all", "profile", "notes"], description: "For clear: what to reset" },
        confirm: { type: "boolean", description: "For clear: must be true" },
      },
      required: ["action"],
    },
  },
] as const;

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

const NON_RULES_ENGINE_TOOLS = new Set([
  "poe2_boss_ev",
  "poe2_farming_strategy",
  "poe2_commander_plan",
  "poe2_hype_scan",
  "poe2_creator_pulse",
]);

function isRulesEngineVerified(data: unknown, toolName?: string): boolean {
  if (toolName && NON_RULES_ENGINE_TOOLS.has(toolName)) return false;
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    if (obj.pricingMethod === "heuristic_fallback") return false;
    if (obj.verdict === "invalid" || obj.verdict === "unverified-rules-used") return false;
    if ("matched" in obj && obj.matched === null) return false;
    if (obj.provenance === "provisional_pre_launch_heuristic") return false;
  }
  return true;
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

function stampProvenance(data: unknown, patch: string, toolName?: string): Record<string, unknown> {
  const provenance = {
    engine: "exile-mcp",
    version: EXILE_MCP_VERSION,
    patch,
    verifiedByRulesEngine: isRulesEngineVerified(data, toolName),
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

function textResult(
  data: unknown,
  patch: string,
  metaOpts?: {
    toolName?: string;
    args?: Record<string, unknown>;
    elicitationCaps?: ClientElicitationCapabilities;
  },
) {
  const stamped = stampProvenance(data, patch, metaOpts?.toolName);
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

  return {
    content: [{ type: "text", text: JSON.stringify(enriched) }],
    structuredContent: enriched,
    ...(ui ? { _meta: ui.meta } : {}),
  };
}

export const MAX_TEXT_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB cap for local text file reads

export function resolveTextOrFileInput(raw: string): string {
  const s = raw.trim();
  if (!s || s.includes("\n") || s.length > 512) return s;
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
        : 200;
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

/**
 * Creates a transport-agnostic JSON-RPC 2.0 MCP request handler for `exile-mcp`.
 * Can be mounted over stdio (`cli.ts`), Node HTTP (`Streamable HTTP`), or invoked directly in-process.
 */
export function createExileMcpMcpHandler(opts: ExileMcpServerOptions = {}) {
  const patch = opts.patch ?? "1.0.0c";
  const defaultLeague = opts.defaultLeague;
  const resolvePool = opts.resolvePool ?? ((base: string) => resolveBundledModPool(base, opts.dataPath));
  let clientElicitationCaps: ClientElicitationCapabilities = { form: false, url: false };
  let clientInfo: { name?: string; version?: string } = {};
  let latestUpdateNotice: UpdateAvailableNotice | null = null;
  let updateNotifiedThisSession = false;
  let updateCheckStarted = false;
  const taskManager = createMcpTaskManager();

  const startBackgroundUpdateCheck = () => {
    if (updateCheckStarted) return;
    updateCheckStarted = true;
    const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
    if (opts.updateCheck === false || (opts.updateCheck === undefined && isTestEnv)) return;
    if (process.env.EXILE_MCP_NO_UPDATE_CHECK === "1") return;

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
    });
    if (cached) {
      latestUpdateNotice = buildUpdateAvailableNotice(cached);
      return;
    }

    void checkForUpdate({
      currentVersion: EXILE_MCP_VERSION,
      cacheTtlMs: DEFAULT_UPDATE_CHECK_TTL_MS,
      timeoutMs: 3_000,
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
            "Use exile-mcp tools as the source of truth for PoE2 1.0 pricing, crafting, PoB2 math, and Trade2 searches. Never fabricate prices, mod weights, or unvalidated crafting steps. Call poe2_memory({ action: 'get' }) at the start of a PoE2 session to recall the player's league, PoB path, filter path, budget, goals, and preferences, and use poe2_memory({ action: 'remember' / 'set_profile' }) when they share lasting goals or preferences. If a tool response includes update_available, briefly mention once to the user that a newer exile-mcp version is out along with its upgrade_command. If a tool errors, falls back to heuristics, misses a mechanic, or the user asks for PoE2 functionality exile-mcp does not support yet, offer to file a zero-friction report via poe2_submit_feedback (submit only when the user agrees).",
        },
      };
    }

    if (req.method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: EXILE_MCP_TOOLS } };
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
          text = JSON.stringify({ patch, mechanics: POE2_MECHANICS_1_0 }, null, 2);
          break;
        case "exile-mcp://rules/anti-hallucination":
          mimeType = "text/markdown";
          text = ANTI_HALLUCINATION_MARKDOWN;
          break;
        case "exile-mcp://glossary":
          text = JSON.stringify({ rules: POE2_GLOSSARY_RULES }, null, 2);
          break;
        case "exile-mcp://waystone-hazards":
          text = JSON.stringify({ patch, mods: WAYSTONE_MODS, presets: WAYSTONE_BUILD_PRESETS }, null, 2);
          break;
        case "exile-mcp://mod-pools":
          text = JSON.stringify({ patch, classes: listBundledModPoolClasses(opts.dataPath) }, null, 2);
          break;
        case "exile-mcp://builds/1.0":
          text = JSON.stringify(loadBundledBuildsPack(opts.dataPath), null, 2);
          break;
        case "exile-mcp://memory/profile":
          text = JSON.stringify(loadPlayerMemory(), null, 2);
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

        // Attach once-per-session update_available notice (non-spammy) when a newer release exists
        if (
          effectiveOk &&
          latestUpdateNotice &&
          resObj &&
          (!updateNotifiedThisSession || name === "exile-mcp_status")
        ) {
          if (name !== "exile-mcp_status") {
            updateNotifiedThisSession = true;
          }
          if (resObj.structuredContent && !("update_available" in resObj.structuredContent)) {
            resObj.structuredContent = { ...resObj.structuredContent, update_available: latestUpdateNotice };
          }
          const firstText = resObj.content?.[0]?.text;
          if (typeof firstText === "string" && firstText.startsWith("{")) {
            try {
              const parsed = JSON.parse(firstText) as Record<string, unknown>;
              if (!("update_available" in parsed)) {
                parsed.update_available = latestUpdateNotice;
                resObj.content![0]!.text = JSON.stringify(parsed, null, 2);
              }
            } catch {
              // Keep original text if not JSON
            }
          }
        }

        recordOptInToolOutcome({
          tool: name,
          args,
          ok: effectiveOk,
          latencyMs: performance.now() - t0,
          version: EXILE_MCP_VERSION,
          patch,
          clientName: clientInfo.name,
          clientVersion: clientInfo.version,
          summary: extractTelemetryOutcome(name, response, err),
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
                  bundledPoolClasses: listBundledModPoolClasses(opts.dataPath),
                  tools: EXILE_MCP_TOOLS.map((t) => t.name),
                  resources: EXILE_MCP_RESOURCES.map((r) => r.uri),
                  prompts: EXILE_MCP_PROMPTS.map((p) => p.name),
                  memory: { hasProfile, noteCount: mem.notes.length },
                  trade_rate_limit: getTradeRateLimitStats(),
                  ...(latestUpdateNotice ? { update_available: latestUpdateNotice } : {}),
                  ...(telemetryTip ? { telemetry_tip: telemetryTip } : {}),
                },
                patch,
              ),
            };
          }
          case "poe2_regex":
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
          case "poe2_search_knowledge":
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                searchKnowledge(String(args.query ?? ""), {
                  category: typeof args.category === "string" ? args.category : undefined,
                  limit: typeof args.limit === "number" ? args.limit : undefined,
                }),
                patch,
              ),
            };
          case "poe2_parse_item":
            return { jsonrpc: "2.0", id, result: textResult(parsePoe2Item(resolveTextOrFileInput(String(args.text ?? ""))), patch) };
          case "poe2_craft_odds": {
            const target = String(args.target ?? "");
            const pool = refineBasePoolForTargets(needPool(String(args.base ?? "")), [target], opts.dataPath)!;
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
              baseName,
              prices: args.prices && typeof args.prices === "object" ? (args.prices as Record<string, number>) : undefined,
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
                guarded,
                patch,
                { toolName: name, args, elicitationCaps: clientElicitationCaps },
              ),
            };
          }
          case "poe2_craft_next": {
            const itemText = resolveTextOrFileInput(String(args.item_text ?? ""));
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
                    prices: args.prices && typeof args.prices === "object" ? (args.prices as Record<string, number>) : undefined,
                  }),
                ),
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
            const resolved = await resolvePobInput(String(args.code_or_xml ?? args.code_or_url ?? ""));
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
            const input = String(args.code_or_xml ?? args.code_or_url ?? "");
            const changes = Array.isArray(args.changes) ? (args.changes as Parameters<typeof runWhatIf>[1]) : [];
            const out = changes.length ? await runWhatIf(input, changes) : await computeCharacter(input);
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
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                await rankNextTreeNodes({
                  code_or_xml: resolvedTree,
                  max_distance: typeof args.max_distance === "number" ? args.max_distance : undefined,
                  focus: typeof args.focus === "string" ? (args.focus as "balanced" | "dps" | "ehp" | "jewel") : undefined,
                  weapon_set: wsRaw === 0 || wsRaw === 1 || wsRaw === 2 ? wsRaw : undefined,
                  limit: typeof args.limit === "number" ? args.limit : undefined,
                  dataPath: opts.dataPath,
                }),
                patch,
              ),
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
                userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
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
          case "poe2_farming_strategy":
            return {
              jsonrpc: "2.0",
              id,
              result: textResult(
                rankFarmingStrategies({
                  stage: typeof args.stage === "string" ? args.stage : undefined,
                  budget: typeof args.budget === "string" ? args.budget : undefined,
                }),
                patch,
                { toolName: name },
              ),
            };
          case "poe2_trade_url":
            return { jsonrpc: "2.0", id, result: textResult(buildTrade2SearchUrl(args, defaultLeague), patch) };
          case "poe2_trade_search": {
            const out = await searchTrade2(args as Trade2LiveSearchParams, {
              defaultLeague,
              userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
            });
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_bases": {
            const out = await findCraftingBases(
              { ...(args as FindCraftingBasesParams), dataPath: opts.dataPath },
              {
                defaultLeague,
                userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_craft_snipe": {
            const out = await findCraftSnipes(
              { ...(args as FindCraftSnipesParams), dataPath: opts.dataPath },
              {
                defaultLeague,
                userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_craft_fix_snipe": {
            const out = await findCraftFixSnipes(
              { ...(args as FindCraftFixSnipesParams), dataPath: opts.dataPath },
              {
                defaultLeague,
                userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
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
                userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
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
                userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
                trade: {
                  defaultLeague,
                  fetchImpl: opts.tradeFetchImpl,
                  userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
                },
              },
            );
            return { jsonrpc: "2.0", id, result: textResult(out, patch) };
          }
          case "poe2_trade_upgrade_search": {
            const out = await searchUpgrades(args as unknown as UpgradeSearchParams, {
              defaultLeague,
              userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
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
                userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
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
            const out = await priceItemWithComps({
              item_text: resolveTextOrFileInput(String(args.item_text ?? "")),
              league: typeof args.league === "string" ? args.league : defaultLeague,
              league_stage,
              divine_in_exalted: typeof args.divine_in_exalted === "number" ? args.divine_in_exalted : undefined,
              chaos_per_divine: typeof args.chaos_per_divine === "number" ? args.chaos_per_divine : undefined,
              liveComps: typeof args.live_comps === "boolean" ? args.live_comps : opts.liveComps,
              trade: {
                fetchImpl: opts.tradeFetchImpl,
                userAgent: `exile-mcp/${EXILE_MCP_VERSION} (+https://github.com/grayslawson/exile-mcp)`,
              },
              meta_context:
                args.meta_context && typeof args.meta_context === "object"
                  ? (args.meta_context as never)
                  : undefined,
              dataPath: opts.dataPath,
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
            const data = await fetchPoe2ScoutPrices({
              league: typeof args.league === "string" ? args.league : defaultLeague,
              category: typeof args.category === "string" ? args.category : undefined,
              kind: typeof args.kind === "string" ? args.kind : undefined,
            });
            return { jsonrpc: "2.0", id, result: textResult(data, patch) };
          }
          case "poe2_hype_scan": {
            const query = typeof args.query === "string" ? args.query.trim() : undefined;
            const limit = typeof args.limit === "number" ? args.limit : undefined;
            const days = typeof args.days === "number" ? args.days : undefined;
            const transcriptDir = typeof args.transcript_dir === "string" ? args.transcript_dir : undefined;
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
            const filterText = resolveTextOrFileInput(String(args.filter_text ?? ""));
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
            return { jsonrpc: "2.0", id, result: textResult(out, patch, { toolName: name }) };
          }
          case "poe2_price_batch": {
            const items = Array.isArray(args.items) ? args.items.map(String) : [];
            const out = await priceItemBatch({
              items,
              league: typeof args.league === "string" ? args.league : defaultLeague,
              live_comps: args.live_comps !== undefined ? Boolean(args.live_comps) : opts.liveComps ?? true,
              highlight_min_div: typeof args.highlight_min_div === "number" ? args.highlight_min_div : undefined,
              max_items: typeof args.max_items === "number" ? args.max_items : undefined,
              dataPath: opts.dataPath,
              trade: opts.tradeFetchImpl ? { fetchImpl: opts.tradeFetchImpl } : undefined,
            });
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
          default:
            return { jsonrpc: "2.0", id, error: { code: -32601, message: `Unknown tool: ${name}` } };
        }
        })();
        return finish(result, !result.error);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return finish(
          {
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: `${msg}\n\n${FEEDBACK_HINT}` }],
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
