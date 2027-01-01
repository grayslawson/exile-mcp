import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { BuildConstraintsZodSchema as SourceBuildConstraintsZodSchema } from "../memory/buildConstraints.js";
import { createExileMcpMcpHandler, EXILE_MCP_TOOLS } from "./server.js";
import {
  BuildConstraintsZodSchema,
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
  POE2_MEMORY_ACTIONS,
  POE2_MEMORY_INPUT_SCHEMA,
  POE2_META_LIVE_INPUT_SCHEMA,
  POE2_META_SNAPSHOT_INPUT_SCHEMA,
  POE2_MOD_POOL_INPUT_SCHEMA,
  POE2_MODULE_INPUT_SCHEMA,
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
  Poe2CommanderPlanArgsSchema,
  Poe2CraftOddsArgsSchema,
  Poe2CraftPlanArgsSchema,
  Poe2CraftSweetspotArgsSchema,
  Poe2CraftValidateArgsSchema,
  Poe2CreatorsManageArgsSchema,
  Poe2EntityArgsSchema,
  Poe2EntityRuntimeArgsSchema,
  Poe2FilterAuditArgsSchema,
  Poe2MemoryArgsSchema,
  Poe2MetaSnapshotArgsSchema,
  Poe2ModPoolArgsSchema,
  Poe2ModuleArgsSchema,
  Poe2PobAuditArgsSchema,
  Poe2PobCompareArgsSchema,
  Poe2PobPeerDiffArgsSchema,
  Poe2PobTreeArgsSchema,
  Poe2PobTreeBuildArgsSchema,
  Poe2PriceBatchArgsSchema,
  Poe2PriceItemArgsSchema,
  Poe2PricesLiveArgsSchema,
  Poe2ProfitCraftArgsSchema,
  Poe2RegexArgsSchema,
  Poe2SearchKnowledgeArgsSchema,
  Poe2SubmitFeedbackArgsSchema,
  Poe2TradeSearchArgsSchema,
  Poe2TradeUpgradeSearchArgsSchema,
  Poe2WhatIfArgsSchema,
  TOOL_ZOD_SCHEMAS,
  zodToMcpInputSchema,
} from "./zodSchemas.js";

function collectDescriptions(node: Record<string, unknown>, path: string, out: Array<{ path: string; desc: string }>) {
  const props = node.properties;
  if (props && typeof props === "object" && !Array.isArray(props)) {
    for (const [k, raw] of Object.entries(props as Record<string, unknown>)) {
      expect(raw, `${path}.${k} must be an object`).toBeTypeOf("object");
      const prop = raw as Record<string, unknown>;
      expect(typeof prop.description, `${path}.${k} missing description`).toBe("string");
      out.push({ path: `${path}.${k}`, desc: prop.description as string });
      collectDescriptions(prop, `${path}.${k}`, out);
    }
  }
  if (node.items && typeof node.items === "object" && !Array.isArray(node.items)) {
    const items = node.items as Record<string, unknown>;
    if (typeof items.description === "string") {
      out.push({ path: `${path}[]`, desc: items.description });
    }
    collectDescriptions(items, `${path}[]`, out);
  }
  for (const unionKey of ["anyOf", "oneOf", "allOf"] as const) {
    const union = node[unionKey];
    if (Array.isArray(union)) {
      union.forEach((sub, idx) => {
        if (sub && typeof sub === "object" && !Array.isArray(sub)) {
          collectDescriptions(sub as Record<string, unknown>, `${path}.${unionKey}[${idx}]`, out);
        }
      });
    }
  }
}

describe("zodToMcpInputSchema", () => {
  it("strips $schema, empty additionalProperties, and default safe-int bounds while preserving descriptions and explicit constraints", () => {
    const schema = z.looseObject({
      mode: z.enum(["fast", "safe"]).describe("Run mode"),
      count: z.number().int().min(1).describe("Item count"),
      unbounded_int: z.number().int().optional().describe("Unbounded integer"),
      nested: z
        .object({
          label: z.string().describe("Nested label"),
        })
        .strict()
        .optional()
        .describe("Strict nested object"),
      tags: z
        .array(z.string().describe("Tag value"))
        .optional()
        .describe("Tag list"),
      choice: z
        .union([
          z.object({ kind: z.literal("a").describe("Kind A") }).describe("Option A"),
          z.object({ kind: z.literal("b").describe("Kind B") }).describe("Option B"),
        ])
        .optional()
        .describe("Union field"),
    });

    const json = zodToMcpInputSchema(schema);
    expect(json).not.toHaveProperty("$schema");
    expect(json.type).toBe("object");
    expect(json.required).toEqual(["mode", "count"]);
    expect(json).not.toHaveProperty("additionalProperties");

    const props = json.properties as Record<string, Record<string, unknown>>;
    expect(props.mode).toEqual({ type: "string", enum: ["fast", "safe"], description: "Run mode" });
    expect(props.count.minimum).toBe(1);
    expect(props.count).not.toHaveProperty("maximum");
    expect(props.unbounded_int).not.toHaveProperty("minimum");
    expect(props.unbounded_int).not.toHaveProperty("maximum");
    // Explicit strict nested `additionalProperties: false` is preserved.
    expect(props.nested.additionalProperties).toBe(false);

    const descriptions: Array<{ path: string; desc: string }> = [];
    collectDescriptions(json, "root", descriptions);
    expect(descriptions.map((d) => d.desc)).toEqual(
      expect.arrayContaining([
        "Run mode",
        "Item count",
        "Unbounded integer",
        "Strict nested object",
        "Nested label",
        "Tag list",
        "Tag value",
        "Union field",
        "Kind A",
        "Kind B",
      ]),
    );
  });

  it("shares BuildConstraintsZodSchema as single source of truth with buildConstraints.ts", () => {
    expect(BuildConstraintsZodSchema).toBe(SourceBuildConstraintsZodSchema);
  });

  it("registers all 73 EXILE_MCP_TOOLS + poe2_module in TOOL_ZOD_SCHEMAS and wires pre-computed schemas into EXILE_MCP_TOOLS", () => {
    const expectedEntries = [
      ["exile-mcp_status", EXILE_MCP_STATUS_INPUT_SCHEMA],
      ["poe2_anoint_plan", POE2_ANOINT_PLAN_INPUT_SCHEMA],
      ["poe2_boss_ev", POE2_BOSS_EV_INPUT_SCHEMA],
      ["poe2_boss_readiness", POE2_BOSS_READINESS_INPUT_SCHEMA],
      ["poe2_build_guides", POE2_BUILD_GUIDES_INPUT_SCHEMA],
      ["poe2_guide_import", POE2_GUIDE_IMPORT_INPUT_SCHEMA],
      ["poe2_bulk_craft", POE2_BULK_CRAFT_INPUT_SCHEMA],
      ["poe2_check_copy", POE2_CHECK_COPY_INPUT_SCHEMA],
      ["poe2_client_log", POE2_CLIENT_LOG_INPUT_SCHEMA],
      ["poe2_commander_plan", POE2_COMMANDER_PLAN_INPUT_SCHEMA],
      ["poe2_craft_coach", POE2_CRAFT_COACH_INPUT_SCHEMA],
      ["poe2_craft_next", POE2_CRAFT_NEXT_INPUT_SCHEMA],
      ["poe2_craft_odds", POE2_CRAFT_ODDS_INPUT_SCHEMA],
      ["poe2_craft_plan", POE2_CRAFT_PLAN_INPUT_SCHEMA],
      ["poe2_craft_sweetspot", POE2_CRAFT_SWEETSPOT_INPUT_SCHEMA],
      ["poe2_craft_validate", POE2_CRAFT_VALIDATE_INPUT_SCHEMA],
      ["poe2_creator_pulse", POE2_CREATOR_PULSE_INPUT_SCHEMA],
      ["poe2_creators_manage", POE2_CREATORS_MANAGE_INPUT_SCHEMA],
      ["poe2_econ_arbitrage", POE2_ECON_ARBITRAGE_INPUT_SCHEMA],
      ["poe2_entity", POE2_ENTITY_INPUT_SCHEMA],
      ["poe2_explain_calc", POE2_EXPLAIN_CALC_INPUT_SCHEMA],
      ["poe2_explain_mechanic", POE2_EXPLAIN_MECHANIC_INPUT_SCHEMA],
      ["poe2_farming_kit", POE2_FARMING_KIT_INPUT_SCHEMA],
      ["poe2_farming_strategy", POE2_FARMING_STRATEGY_INPUT_SCHEMA],
      ["poe2_filter_audit", POE2_FILTER_AUDIT_INPUT_SCHEMA],
      ["poe2_filter_generate", POE2_FILTER_GENERATE_INPUT_SCHEMA],
      ["poe2_filter_patch", POE2_FILTER_PATCH_INPUT_SCHEMA],
      ["poe2_filter_restyle", POE2_FILTER_RESTYLE_INPUT_SCHEMA],
      ["poe2_hype_scan", POE2_HYPE_SCAN_INPUT_SCHEMA],
      ["poe2_import_build_file", POE2_IMPORT_BUILD_FILE_INPUT_SCHEMA],
      ["poe2_jewel_recommend", POE2_JEWEL_RECOMMEND_INPUT_SCHEMA],
      ["poe2_map_clear", POE2_MAP_CLEAR_INPUT_SCHEMA],
      ["poe2_memory", POE2_MEMORY_INPUT_SCHEMA],
      ["poe2_meta_live", POE2_META_LIVE_INPUT_SCHEMA],
      ["poe2_meta_snapshot", POE2_META_SNAPSHOT_INPUT_SCHEMA],
      ["poe2_mod_pool", POE2_MOD_POOL_INPUT_SCHEMA],
      ["poe2_ninja_builds", POE2_NINJA_BUILDS_INPUT_SCHEMA],
      ["poe2_parse_item", POE2_PARSE_ITEM_INPUT_SCHEMA],
      ["poe2_pob_audit", POE2_POB_AUDIT_INPUT_SCHEMA],
      ["poe2_pob_compare", POE2_POB_COMPARE_INPUT_SCHEMA],
      ["poe2_pob_diff", POE2_POB_DIFF_INPUT_SCHEMA],
      ["poe2_pob_fix_gaps", POE2_POB_FIX_GAPS_INPUT_SCHEMA],
      ["poe2_pob_mutate", POE2_POB_MUTATE_INPUT_SCHEMA],
      ["poe2_pob_patch_impact", POE2_POB_PATCH_IMPACT_INPUT_SCHEMA],
      ["poe2_pob_peer_diff", POE2_POB_PEER_DIFF_INPUT_SCHEMA],
      ["poe2_pob_roadmap", POE2_POB_ROADMAP_INPUT_SCHEMA],
      ["poe2_pob_spirit", POE2_POB_SPIRIT_INPUT_SCHEMA],
      ["poe2_pob_supports", POE2_POB_SUPPORTS_INPUT_SCHEMA],
      ["poe2_pob_tree", POE2_POB_TREE_INPUT_SCHEMA],
      ["poe2_pob_tree_build", POE2_POB_TREE_BUILD_INPUT_SCHEMA],
      ["poe2_pob_tree_next", POE2_POB_TREE_NEXT_INPUT_SCHEMA],
      ["poe2_pob_weights", POE2_POB_WEIGHTS_INPUT_SCHEMA],
      ["poe2_price_batch", POE2_PRICE_BATCH_INPUT_SCHEMA],
      ["poe2_price_item", POE2_PRICE_ITEM_INPUT_SCHEMA],
      ["poe2_prices_live", POE2_PRICES_LIVE_INPUT_SCHEMA],
      ["poe2_profit_craft", POE2_PROFIT_CRAFT_INPUT_SCHEMA],
      ["poe2_regex", POE2_REGEX_INPUT_SCHEMA],
      ["poe2_report_outcome", POE2_REPORT_OUTCOME_INPUT_SCHEMA],
      ["poe2_rune_compare", POE2_RUNE_COMPARE_INPUT_SCHEMA],
      ["poe2_search_knowledge", POE2_SEARCH_KNOWLEDGE_INPUT_SCHEMA],
      ["poe2_submit_feedback", POE2_SUBMIT_FEEDBACK_INPUT_SCHEMA],
      ["poe2_trade_bases", POE2_TRADE_BASES_INPUT_SCHEMA],
      ["poe2_trade_craft_fix_snipe", POE2_TRADE_CRAFT_FIX_SNIPE_INPUT_SCHEMA],
      ["poe2_trade_craft_snipe", POE2_TRADE_CRAFT_SNIPE_INPUT_SCHEMA],
      ["poe2_trade_exchange", POE2_TRADE_EXCHANGE_INPUT_SCHEMA],
      ["poe2_trade_joint_cart", POE2_TRADE_JOINT_CART_INPUT_SCHEMA],
      ["poe2_trade_search", POE2_TRADE_SEARCH_INPUT_SCHEMA],
      ["poe2_trade_semi_finished", POE2_TRADE_SEMI_FINISHED_INPUT_SCHEMA],
      ["poe2_trade_upgrade", POE2_TRADE_UPGRADE_INPUT_SCHEMA],
      ["poe2_trade_upgrade_search", POE2_TRADE_UPGRADE_SEARCH_INPUT_SCHEMA],
      ["poe2_trade_url", POE2_TRADE_URL_INPUT_SCHEMA],
      ["poe2_upgrade_efficiency", POE2_UPGRADE_EFFICIENCY_INPUT_SCHEMA],
      ["poe2_whatif", POE2_WHATIF_INPUT_SCHEMA],
    ] as const;

    const allRegistered = [...expectedEntries.map(([name]) => name), "poe2_module"].sort();
    expect([...TOOL_ZOD_SCHEMAS.keys()].sort()).toEqual(allRegistered);
    expect(TOOL_ZOD_SCHEMAS.size).toBe(74);

    const byName = new Map(EXILE_MCP_TOOLS.map((t) => [t.name, t]));
    expect(EXILE_MCP_TOOLS).toHaveLength(73);
    for (const [toolName, schema] of expectedEntries) {
      expect(byName.get(toolName)?.inputSchema, `${toolName} inputSchema mismatch`).toBe(schema);
      expect(schema, `${toolName} must not leak $schema`).not.toHaveProperty("$schema");
      const descriptions: Array<{ path: string; desc: string }> = [];
      collectDescriptions(schema, toolName, descriptions);
      if (toolName !== "exile-mcp_status" && toolName !== "poe2_boss_ev") {
        expect(descriptions.length, `${toolName} should have descriptions`).toBeGreaterThan(0);
      }
      for (const { path, desc } of descriptions) {
        expect(desc.trim().length, `${path} empty description`).toBeGreaterThan(0);
        expect(checkPoe2Copy(desc), `${path} failed glossary check`).toEqual({ ok: true, issues: [] });
      }
    }

    // Verify exported POE2_MODULE_INPUT_SCHEMA also satisfies Glama A checks and has no $schema leak.
    expect(POE2_MODULE_INPUT_SCHEMA).not.toHaveProperty("$schema");
    const moduleDescs: Array<{ path: string; desc: string }> = [];
    collectDescriptions(POE2_MODULE_INPUT_SCHEMA, "poe2_module", moduleDescs);
    expect(moduleDescs.length).toBeGreaterThanOrEqual(10);
  });

  it("collapses string|object unions cleanly by stripping empty non-root properties", () => {
    const stepsProp = (POE2_CRAFT_VALIDATE_INPUT_SCHEMA.properties as Record<string, { items?: unknown }>).steps;
    expect(stepsProp.items).toEqual({ type: ["string", "object"] });

    const currentItemProp = (
      POE2_TRADE_UPGRADE_SEARCH_INPUT_SCHEMA.properties as Record<string, Record<string, unknown>>
    ).current_item;
    expect(currentItemProp).toEqual({ type: ["string", "object"], description: "Equipped item" });

    const tradeUrlStatsProp = (
      POE2_TRADE_URL_INPUT_SCHEMA.properties as Record<string, { items?: unknown }>
    ).stats;
    expect(tradeUrlStatsProp.items).toEqual({ type: ["string", "object"], description: "Stat filter" });
  });
});

describe("Pilot Zod schemas validation", () => {
  it("validates poe2_memory actions, build constraints, and preserves legacy extra fields", () => {
    for (const action of POE2_MEMORY_ACTIONS) {
      expect(Poe2MemoryArgsSchema.safeParse({ action }).success).toBe(true);
    }

    const withConstraints = Poe2MemoryArgsSchema.safeParse({
      action: "set_constraints",
      character: "SparkStormweaver",
      constraints: {
        locked_gems: ["Spark", "Archmage"],
        locked_slots: ["Amulet"],
        min_rarity_pct: 60,
        banned_base_types: ["Energy Shield"],
        min_armour: 5000,
        min_life: 2500,
        min_ele_overcap_pct: 15,
        never_divine: ["Ring 1"],
        notes: ["Keep rarity cap"],
      },
      merge: true,
    });
    expect(withConstraints.success).toBe(true);
    expect((withConstraints.data as Record<string, unknown>).merge).toBe(true);

    // Invalid payloads
    expect(Poe2MemoryArgsSchema.safeParse({}).success).toBe(false);
    expect(Poe2MemoryArgsSchema.safeParse({ action: "delete_everything" }).success).toBe(false);
    expect(Poe2MemoryArgsSchema.safeParse({ action: "set_constraints", constraints: "nope" }).success).toBe(false);
    expect(Poe2MemoryArgsSchema.safeParse({ action: "set_constraints", constraints: { min_armour: -1 } }).success).toBe(
      false,
    );
    expect(
      Poe2MemoryArgsSchema.safeParse({ action: "set_constraints", constraints: { min_rarity_pct: Number.NaN } }).success,
    ).toBe(false);
    expect(Poe2MemoryArgsSchema.safeParse({ action: "set_constraints", constraints: { locked_gems: [42] } }).success).toBe(
      false,
    );
    expect(BuildConstraintsZodSchema.safeParse({ never_divine: "Ring 1" }).success).toBe(false);
    expect(Poe2MemoryArgsSchema.safeParse({ action: "clear", confirm: "yes" }).success).toBe(false);
  });

  it("validates poe2_pob_audit including empty auto-hydration and alias type checks", () => {
    expect(Poe2PobAuditArgsSchema.safeParse({}).success).toBe(true);
    expect(Poe2PobAuditArgsSchema.safeParse({ code_or_xml: "<PathOfBuilding2/>", include_slot_impact: true }).success).toBe(
      true,
    );
    expect(Poe2PobAuditArgsSchema.safeParse({ code_or_url: "https://pobb.in/abc" }).success).toBe(true);
    expect(Poe2PobAuditArgsSchema.safeParse({ pob_file: "build.xml" }).success).toBe(true);

    expect(Poe2PobAuditArgsSchema.safeParse({ code_or_xml: 123 }).success).toBe(false);
    expect(Poe2PobAuditArgsSchema.safeParse({ code_or_url: true }).success).toBe(false);
    expect(Poe2PobAuditArgsSchema.safeParse({ include_slot_impact: "yes" }).success).toBe(false);
    const badAlias = Poe2PobAuditArgsSchema.safeParse({ pob_code: 999 });
    expect(badAlias.success).toBe(false);
    if (!badAlias.success) {
      expect(badAlias.error.issues[0]?.path).toEqual(["pob_code"]);
    }
  });

  it("validates poe2_regex domains, limits, lists, and preserves legacy flat keys", () => {
    expect(
      Poe2RegexArgsSchema.safeParse({
        domain: "waystone",
        archetypes: ["es_ci"],
        include: ["pack"],
        exclude: ["reflect"],
        max_chars: 250,
        options: { round10: true },
        avoid_hazards: true,
      }).success,
    ).toBe(true);

    expect(Poe2RegexArgsSchema.safeParse({ domain: "invalid_domain" }).success).toBe(false);
    expect(Poe2RegexArgsSchema.safeParse({ max_chars: 0 }).success).toBe(false);
    expect(Poe2RegexArgsSchema.safeParse({ max_chars: 12.5 }).success).toBe(false);
    expect(Poe2RegexArgsSchema.safeParse({ archetypes: [123] }).success).toBe(false);
    expect(Poe2RegexArgsSchema.safeParse({ options: "bad" }).success).toBe(false);
  });

  it("validates poe2_trade_search filters, stats, and integer bounds while preserving legacy flat args", () => {
    expect(
      Poe2TradeSearchArgsSchema.safeParse({
        league: "Standard",
        base_type: "Breach Ring",
        min_ilvl: 82,
        limit: 10,
        stats: [{ id: "explicit.stat_1", min: 50 }],
        map_filters: { min_waystone_tier: 15 },
        filters: { uncorrupted: true },
        min_es: 200,
      }).success,
    ).toBe(true);

    expect(Poe2TradeSearchArgsSchema.safeParse({ min_ilvl: "82" }).success).toBe(false);
    expect(Poe2TradeSearchArgsSchema.safeParse({ limit: 3.5 }).success).toBe(false);
    expect(Poe2TradeSearchArgsSchema.safeParse({ stats: ["not-an-object"] }).success).toBe(false);
    expect(Poe2TradeSearchArgsSchema.safeParse({ map_filters: 42 }).success).toBe(false);
    expect(Poe2TradeSearchArgsSchema.safeParse({ filters: ["bad"] }).success).toBe(false);
    expect(
      Poe2TradeSearchArgsSchema.safeParse({
        account: "Seller#1234",
        max_level_req: 50,
        seller: "Alt#5678",
        max_level: 55,
        filters: {
          account: { input: "Seller#1234" },
          trade_filters: { filters: { account: { input: "Seller#1234" } } },
          req_filters: { filters: { lvl: { min: 10, max: 50 } } },
        },
      }).success,
    ).toBe(true);
  });

  it("validates newly migrated core and high-value tool schemas while preserving legacy aliases", () => {
    expect(Poe2SearchKnowledgeArgsSchema.safeParse({ query: "Spirit", limit: 5, include_wiki: true }).success).toBe(
      true,
    );
    expect(Poe2SearchKnowledgeArgsSchema.safeParse({ query: "Spirit", limit: 1.5 }).success).toBe(false);
    expect(Poe2SearchKnowledgeArgsSchema.safeParse({}).success).toBe(false);

    expect(
      Poe2CraftPlanArgsSchema.safeParse({
        base: "Breach Ring",
        ilvl: 82,
        targets: ["Life"],
        prices: { exalt: 1 },
      }).success,
    ).toBe(true);
    expect(Poe2CraftPlanArgsSchema.safeParse({ base: "Breach Ring", ilvl: 82.5, targets: ["Life"] }).success).toBe(
      false,
    );

    expect(Poe2PriceItemArgsSchema.safeParse({ item_text: "Rarity: Rare\nTest", league_stage: "week1_2" }).success).toBe(
      true,
    );
    expect(Poe2PriceItemArgsSchema.safeParse({ item_text: "Rarity: Rare", league_stage: "bad_stage" }).success).toBe(
      false,
    );

    expect(Poe2CommanderPlanArgsSchema.safeParse({ waystone_tier: 15, input_cost_ex: 10 }).success).toBe(true);
    expect(Poe2CommanderPlanArgsSchema.safeParse({ waystone_tier: 17, input_cost_ex: 10 }).success).toBe(false);

    expect(Poe2PricesLiveArgsSchema.safeParse({ categories: ["currency", "ritual"], limit: 50 }).success).toBe(true);
    expect(Poe2PricesLiveArgsSchema.safeParse({ limit: 501 }).success).toBe(false);

    expect(
      Poe2WhatIfArgsSchema.safeParse({
        code_or_xml: "<PathOfBuilding2/>",
        changes: [{ type: "allocate", weapon_set: 1, node_id: 42 }],
        main_skill: 2,
      }).success,
    ).toBe(true);
    expect(
      Poe2WhatIfArgsSchema.safeParse({
        code_or_xml: "<PathOfBuilding2/>",
        changes: [{ type: "allocate", weapon_set: 3 }],
        active_weapon_set: 3,
      }).success,
    ).toBe(true);
    expect(
      Poe2WhatIfArgsSchema.safeParse({
        code_or_xml: "<PathOfBuilding2/>",
        changes: [{ type: "allocate", weapon_set: 4 }],
      }).success,
    ).toBe(false);
    expect(Poe2PobTreeArgsSchema.safeParse({ code_or_url: "https://pobb.in/abc", svg_mode: "cluster" }).success).toBe(
      true,
    );
    const badTreeAlias = Poe2PobTreeArgsSchema.safeParse({ pob_path: 123 });
    expect(badTreeAlias.success).toBe(false);
  });

  it("validates the remaining 44 migrated tools + poe2_module schemas and alias handling", () => {
    expect(Poe2CraftValidateArgsSchema.safeParse({ steps: ["Transmute", { action: "Exalt" }] }).success).toBe(true);
    expect(Poe2CraftValidateArgsSchema.safeParse({ steps: [123] }).success).toBe(false);

    expect(Poe2PobCompareArgsSchema.safeParse({ code_a: "a", code_b: "b", goal: "dps", max_swaps: 5 }).success).toBe(
      true,
    );
    expect(Poe2PobCompareArgsSchema.safeParse({ code_a: "a", code_b: "b", pob_a: 123 }).success).toBe(false);

    expect(Poe2ProfitCraftArgsSchema.safeParse({ sims: 500, limit: 10 }).success).toBe(true);
    expect(Poe2ProfitCraftArgsSchema.safeParse({ sims: 50 }).success).toBe(false);
    expect(Poe2ProfitCraftArgsSchema.safeParse({ limit: 51 }).success).toBe(false);

    expect(
      Poe2TradeUpgradeSearchArgsSchema.safeParse({
        slot: "ring",
        budget_div: 5,
        current_item: "Rarity: Rare\nRuby Ring",
      }).success,
    ).toBe(true);
    expect(
      Poe2TradeUpgradeSearchArgsSchema.safeParse({
        slot: "ring",
        budget_div: 5,
        current_item: { base: "Ruby Ring" },
      }).success,
    ).toBe(true);
    expect(Poe2TradeUpgradeSearchArgsSchema.safeParse({ slot: "flask", budget_div: 5 }).success).toBe(false);

    expect(Poe2MetaSnapshotArgsSchema.safeParse({ action: "list" }).success).toBe(true);
    expect(Poe2MetaSnapshotArgsSchema.safeParse({ action: "bogus" }).success).toBe(false);

    expect(Poe2CreatorsManageArgsSchema.safeParse({ action: "discover", limit: 5 }).success).toBe(true);
    expect(Poe2CreatorsManageArgsSchema.safeParse({ action: "drop" }).success).toBe(false);

    expect(Poe2FilterAuditArgsSchema.safeParse({}).success).toBe(true);
    expect(Poe2FilterAuditArgsSchema.safeParse({ filter_path: "/tmp/loot.filter" }).success).toBe(true);
    expect(Poe2FilterAuditArgsSchema.safeParse({ filter_path: 42 }).success).toBe(false);

    expect(Poe2PriceBatchArgsSchema.safeParse({ items: ["a"], max_wait_ms: 5000 }).success).toBe(true);
    expect(Poe2PriceBatchArgsSchema.safeParse({ items: ["a"], max_wait_ms: 500 }).success).toBe(false);
    expect(Poe2PriceBatchArgsSchema.safeParse({ items: ["a"], max_wait_ms: 30000 }).success).toBe(false);

    expect(Poe2SubmitFeedbackArgsSchema.safeParse({ kind: "bug", title: "T", description: "D" }).success).toBe(true);
    expect(Poe2SubmitFeedbackArgsSchema.safeParse({ kind: "rant", title: "T", description: "D" }).success).toBe(false);

    // poe2_entity canonical schema exposes enum; runtime schema allows plural aliases & invalid_input classification.
    expect(Poe2EntityArgsSchema.safeParse({ kind: "gem", query: "Spark" }).success).toBe(true);
    expect(Poe2EntityArgsSchema.safeParse({ kind: "mod" }).success).toBe(true);
    expect(Poe2EntityArgsSchema.safeParse({}).success).toBe(true);
    expect(Poe2EntityArgsSchema.safeParse({ kind: "bogus", query: "Spark" }).success).toBe(false);
    expect(Poe2EntityRuntimeArgsSchema.safeParse({ kind: "ascendancies", query: "Deadeye" }).success).toBe(true);
    expect(Poe2EntityRuntimeArgsSchema.safeParse({ kind: "mod", base_type: "Rings" }).success).toBe(true);
    expect(Poe2EntityRuntimeArgsSchema.safeParse({ kind: "bogus", query: "Spark" }).success).toBe(true);
    expect(Poe2EntityRuntimeArgsSchema.safeParse({ query: "Spark", limit: 201 }).success).toBe(false);

    // poe2_module schema
    expect(Poe2ModuleArgsSchema.safeParse({ action: "list", module: "crafting" }).success).toBe(true);
    expect(Poe2ModuleArgsSchema.safeParse({ action: "batch", calls: [{ tool: "poe2_check_copy" }] }).success).toBe(
      true,
    );

    // Wave 5 tree builder & peer diff options
    expect(
      Poe2PobTreeBuildArgsSchema.safeParse({
        base_code_or_xml: "<PathOfBuilding2/>",
        level: 95,
        targets: ["Iron Reflexes"],
        weapon_set_3_targets: ["Remorseless", 20785],
      }).success,
    ).toBe(true);
    expect(
      Poe2PobTreeBuildArgsSchema.safeParse({
        class_name: "Duelist",
        level: 0,
        targets: ["Iron Reflexes"],
      }).success,
    ).toBe(false);
    expect(
      Poe2PobTreeBuildArgsSchema.safeParse({
        class_name: "Duelist",
        level: 101,
        targets: ["Iron Reflexes"],
      }).success,
    ).toBe(false);
    expect(
      Poe2PobTreeBuildArgsSchema.safeParse({
        class_name: "Duelist",
        targets: ["Iron Reflexes"],
        weapon_set_3_targets: [true],
      }).success,
    ).toBe(false);

    expect(
      Poe2PobPeerDiffArgsSchema.safeParse({
        code_or_xml: "<PathOfBuilding2/>",
        require_uniques: ["Constricting Command"],
        min_crit_chance: 20,
      }).success,
    ).toBe(true);
    expect(
      Poe2PobPeerDiffArgsSchema.safeParse({
        code_or_xml: "<PathOfBuilding2/>",
        min_crit_chance: -1,
      }).success,
    ).toBe(false);
    expect(
      Poe2PobPeerDiffArgsSchema.safeParse({
        code_or_xml: "<PathOfBuilding2/>",
        min_crit_chance: 101,
      }).success,
    ).toBe(false);
    expect(
      Poe2PobPeerDiffArgsSchema.safeParse({
        code_or_xml: "<PathOfBuilding2/>",
        require_uniques: [42],
      }).success,
    ).toBe(false);
    // Wave 6 Runeforged influence & entity kind schema checks
    for (const inf of ["chronomancy", "soul", "berserking", "marksman", "decay", "destruction"] as const) {
      expect(Poe2ModPoolArgsSchema.safeParse({ base_type: "Fortress Sabatons", influence: inf }).success).toBe(true);
    }
    expect(Poe2ModPoolArgsSchema.safeParse({ base_type: "Fortress Sabatons", influence: "bogus" }).success).toBe(false);
    expect(Poe2EntityArgsSchema.safeParse({ kind: "rune", query: "Bat Idol" }).success).toBe(true);
    expect(Poe2EntityArgsSchema.safeParse({ kind: "catalyst", query: "Chaos Catalyst" }).success).toBe(true);
    expect(
      Poe2CraftPlanArgsSchema.safeParse({
        base: "Fortress Sabatons",
        ilvl: 82,
        targets: ["35% increased Movement Speed"],
        active_influences: ["Chronomancy"],
      }).success,
    ).toBe(true);
    expect(
      Poe2CraftOddsArgsSchema.safeParse({
        base: "Fortress Sabatons",
        ilvl: 82,
        target: "#% increased Skill Effect Duration",
        active_influences: ["Chronomancy"],
      }).success,
    ).toBe(true);
    expect(
      Poe2CraftSweetspotArgsSchema.safeParse({
        base: "Fortress Sabatons",
        targets: ["30% increased Skill Effect Duration"],
        active_influences: ["Chronomancy"],
      }).success,
    ).toBe(true);
    expect(
      Poe2CraftOddsArgsSchema.safeParse({
        base: "Fortress Sabatons",
        ilvl: 82,
        target: "#% increased Skill Effect Duration",
        active_influences: [123],
      }).success,
    ).toBe(false);

    const overCalls = Poe2ModuleArgsSchema.safeParse({
      action: "batch",
      calls: Array.from({ length: 9 }, () => ({ tool: "poe2_check_copy" })),
    });
    expect(overCalls.success).toBe(false);
    if (!overCalls.success) {
      expect(overCalls.error.issues[0]?.message).toMatch(/capped at 8/);
    }
  });
});

describe("handleToolsCall Zod runtime validation", () => {
  it("returns structured MCP validation errors with field paths on bad inputs and allows valid calls through", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-zod-"));
    const memoryPath = join(dir, "memory.json");
    const prevMemPath = process.env.EXILE_MCP_MEMORY_PATH;
    process.env.EXILE_MCP_MEMORY_PATH = memoryPath;

    try {
      const handle = createExileMcpMcpHandler({ profile: "full" });

      // 1. Missing required action on poe2_memory
      const missingAction = await handle({
        jsonrpc: "2.0",
        id: "val-1",
        method: "tools/call",
        params: { name: "poe2_memory", arguments: {} },
      });
      const r1 = missingAction?.result as {
        isError?: boolean;
        content?: Array<{ text: string }>;
        structuredContent?: { error?: string; tool?: string; issues?: Array<{ path: string; message: string }> };
      };
      expect(r1.isError).toBe(true);
      expect(r1.structuredContent?.error).toBe("invalid_arguments");
      expect(r1.structuredContent?.tool).toBe("poe2_memory");
      expect(r1.structuredContent?.issues?.some((i) => i.path === "action")).toBe(true);
      expect(r1.content?.[0]?.text).toContain("Invalid arguments for poe2_memory");
      expect(r1.content?.[0]?.text).toContain("action:");

      // 2. Invalid nested constraints on poe2_memory (including via grouped `payload`)
      const badConstraints = await handle({
        jsonrpc: "2.0",
        id: "val-2",
        method: "tools/call",
        params: {
          name: "poe2_memory",
          arguments: {
            action: "set_constraints",
            payload: { constraints: { min_life: -100, locked_gems: [123] } },
          },
        },
      });
      const r2 = badConstraints?.result as {
        isError?: boolean;
        structuredContent?: { error?: string; issues?: Array<{ path: string }> };
      };
      expect(r2.isError).toBe(true);
      expect(r2.structuredContent?.error).toBe("invalid_arguments");
      const paths = (r2.structuredContent?.issues ?? []).map((i) => i.path);
      expect(paths).toContain("constraints.min_life");
      expect(paths).toContain("constraints.locked_gems.0");

      // 3. Invalid max_chars on poe2_regex via poe2_module call
      const badRegex = await handle({
        jsonrpc: "2.0",
        id: "val-3",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_regex",
            args: { domain: "waystone", max_chars: 0 },
          },
        },
      });
      const r3 = badRegex?.result as {
        isError?: boolean;
        structuredContent?: { error?: string; issues?: Array<{ path: string }> };
      };
      expect(r3.isError).toBe(true);
      expect(r3.structuredContent?.error).toBe("invalid_arguments");
      expect(r3.structuredContent?.issues?.some((i) => i.path === "max_chars")).toBe(true);

      // 4. Invalid types on poe2_pob_audit and poe2_trade_search
      const badPob = await handle({
        jsonrpc: "2.0",
        id: "val-4",
        method: "tools/call",
        params: { name: "poe2_pob_audit", arguments: { code_or_xml: 42 } },
      });
      expect((badPob?.result as { isError?: boolean; structuredContent?: { error?: string } }).isError).toBe(true);
      expect((badPob?.result as { structuredContent?: { error?: string } }).structuredContent?.error).toBe(
        "invalid_arguments",
      );

      const badTrade = await handle({
        jsonrpc: "2.0",
        id: "val-5",
        method: "tools/call",
        params: { name: "poe2_trade_search", arguments: { min_ilvl: "high", stats: "bad" } },
      });
      const r5 = badTrade?.result as {
        isError?: boolean;
        structuredContent?: { error?: string; issues?: Array<{ path: string }> };
      };
      expect(r5.isError).toBe(true);
      expect(r5.structuredContent?.error).toBe("invalid_arguments");
      expect((r5.structuredContent?.issues ?? []).map((i) => i.path)).toEqual(
        expect.arrayContaining(["min_ilvl", "stats"]),
      );

      // 5. Valid calls pass straight through
      const setRes = await handle({
        jsonrpc: "2.0",
        id: "ok-1",
        method: "tools/call",
        params: {
          name: "poe2_memory",
          arguments: {
            action: "set_constraints",
            constraints: { min_life: 2000, locked_slots: ["Belt"] },
          },
        },
      });
      expect((setRes?.result as { isError?: boolean }).isError).toBeUndefined();

      const getRes = await handle({
        jsonrpc: "2.0",
        id: "ok-2",
        method: "tools/call",
        params: { name: "poe2_memory", arguments: { action: "get_constraints" } },
      });
      expect(
        (getRes?.result as { structuredContent?: { constraints?: { min_life?: number } } }).structuredContent
          ?.constraints?.min_life,
      ).toBe(2000);

      const clearRes = await handle({
        jsonrpc: "2.0",
        id: "ok-3",
        method: "tools/call",
        params: { name: "poe2_memory", arguments: { action: "clear_constraints" } },
      });
      expect((clearRes?.result as { isError?: boolean }).isError).toBeUndefined();

      const okRegex = await handle({
        jsonrpc: "2.0",
        id: "ok-4",
        method: "tools/call",
        params: {
          name: "poe2_regex",
          arguments: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 100 },
        },
      });
      expect((okRegex?.result as { isError?: boolean }).isError).toBeUndefined();

      // 6. Newly migrated tool bounds check (poe2_price_batch.max_wait_ms)
      const badBatch = await handle({
        jsonrpc: "2.0",
        id: "val-6",
        method: "tools/call",
        params: { name: "poe2_price_batch", arguments: { items: ["item"], max_wait_ms: 100 } },
      });
      const r6 = badBatch?.result as {
        isError?: boolean;
        structuredContent?: { error?: string; issues?: Array<{ path: string }> };
      };
      expect(r6.isError).toBe(true);
      expect(r6.structuredContent?.error).toBe("invalid_arguments");
      expect((r6.structuredContent?.issues ?? []).map((i) => i.path)).toContain("max_wait_ms");

      // 7. poe2_entity keeps invalid_input classification for unknown kind while validating limit bounds via Zod
      const bogusEntity = await handle({
        jsonrpc: "2.0",
        id: "val-7",
        method: "tools/call",
        params: { name: "poe2_entity", arguments: { kind: "bogus", query: "Spark" } },
      });
      expect((bogusEntity?.result as { structuredContent?: { error?: string } }).structuredContent?.error).toBe(
        "invalid_input",
      );
      const badEntityLimit = await handle({
        jsonrpc: "2.0",
        id: "val-8",
        method: "tools/call",
        params: { name: "poe2_entity", arguments: { kind: "gem", query: "Spark", limit: 999 } },
      });
      expect((badEntityLimit?.result as { structuredContent?: { error?: string } }).structuredContent?.error).toBe(
        "invalid_arguments",
      );

      // 8. poe2_pob_tree_build is reachable via poe2_module (pob lazy module) and validated by Zod
      const badTreeBuild = await handle({
        jsonrpc: "2.0",
        id: "val-9",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: { action: "call", tool: "poe2_pob_tree_build", args: { class_name: "Duelist" } },
        },
      });
      expect((badTreeBuild?.result as { structuredContent?: { error?: string } }).structuredContent?.error).toBe(
        "invalid_arguments",
      );

      const okTreeBuild = await handle({
        jsonrpc: "2.0",
        id: "ok-5",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_tree_build",
            args: {
              class_name: "Duelist",
              ascendancy: "Master at Arms",
              targets: ["Giant's Blood", "Iron Reflexes", "Prolonged Assault"],
            },
          },
        },
      });
      const tbSc = (
        okTreeBuild?.result as {
          isError?: boolean;
          structuredContent?: { connectivity_verified?: boolean; start_node_id?: number; global_nodes?: number[] };
        }
      );
      expect(tbSc.isError).toBeUndefined();
      expect(tbSc.structuredContent?.connectivity_verified).toBe(true);
      expect(tbSc.structuredContent?.start_node_id).toBe(50986);
      expect(tbSc.structuredContent?.global_nodes).toEqual(expect.arrayContaining([32349, 28492, 19442]));

      // Missing both class_name and base_code_or_xml produces a clear error
      const missingClassAndBase = await handle({
        jsonrpc: "2.0",
        id: "val-9b",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: { action: "call", tool: "poe2_pob_tree_build", args: { targets: ["Giant's Blood"] } },
        },
      });
      const mcRes = missingClassAndBase?.result as { isError?: boolean; content?: Array<{ text: string }> };
      expect(mcRes.isError).toBe(true);
      expect(mcRes.content?.[0]?.text).toContain("class_name or base_code_or_xml");

      // Omit class_name when base_code_or_xml is provided; forward level & weapon_set_3_targets
      const baseTreeXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Duelist" ascendClassName="Master at Arms"/>
  <Tree activeSpec="1">
    <Spec treeVersion="0_4" classId="4" ascendClassId="1" nodes="50986,62386,34463,50042" secondaryAscendClassId="0"/>
  </Tree>
</PathOfBuilding2>`;
      const splicedTreeBuild = await handle({
        jsonrpc: "2.0",
        id: "ok-5b",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_tree_build",
            args: {
              base_code_or_xml: baseTreeXml,
              level: 95,
              targets: ["Iron Reflexes"],
              weapon_set_3_targets: ["Remorseless"],
            },
          },
        },
      });
      const spSc = splicedTreeBuild?.result as {
        isError?: boolean;
        structuredContent?: {
          class_name?: string;
          ws3_point_count?: number;
          point_budget?: { level?: number; ws3_points?: number };
          patched_xml?: string;
        };
      };
      expect(spSc.isError).toBeUndefined();
      expect(spSc.structuredContent?.class_name).toBe("Duelist");
      expect(spSc.structuredContent?.point_budget?.level).toBe(95);
      expect((spSc.structuredContent?.ws3_point_count ?? 0)).toBeGreaterThan(0);
      expect(spSc.structuredContent?.patched_xml).toContain("<PathOfBuilding2>");

      // 9. poe2_pob_peer_diff is reachable via poe2_module (pob lazy module), validated by Zod,
      // and handles Cloudflare-gated poe.ninja YouTube guide links without crashing.
      const badPeerDiff = await handle({
        jsonrpc: "2.0",
        id: "val-10",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: { action: "call", tool: "poe2_pob_peer_diff", args: { peers: [] } },
        },
      });
      expect((badPeerDiff?.result as { structuredContent?: { error?: string } }).structuredContent?.error).toBe(
        "invalid_arguments",
      );

      const badPeerThreshold = await handle({
        jsonrpc: "2.0",
        id: "val-11",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_peer_diff",
            args: { code_or_xml: "<PathOfBuilding2/>", consensus_threshold_pct: 150 },
          },
        },
      });
      expect((badPeerThreshold?.result as { structuredContent?: { error?: string } }).structuredContent?.error).toBe(
        "invalid_arguments",
      );

      const minimalXmlA = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Ranger" ascendClassName="Deadeye">
    <PlayerStat stat="Life" value="2500"/>
    <PlayerStat stat="CombinedDPS" value="100000"/>
  </Build>
  <Tree activeSpec="1"><Spec nodes="32349,28492"/></Tree>
  <Skills><Skill mainActiveSkill="1" enabled="true" label="Ice Shot"><Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/></Skill></Skills>
  <Items/>
</PathOfBuilding2>`;
      const minimalXmlB = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="94" className="Ranger" ascendClassName="Deadeye">
    <PlayerStat stat="Life" value="3100"/>
    <PlayerStat stat="CombinedDPS" value="150000"/>
  </Build>
  <Tree activeSpec="1"><Spec nodes="32349,28492,19442"/></Tree>
  <Skills><Skill mainActiveSkill="1" enabled="true" label="Ice Shot"><Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/></Skill></Skills>
  <Items/>
</PathOfBuilding2>`;

      const okPeerDiff = await handle({
        jsonrpc: "2.0",
        id: "ok-6",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_peer_diff",
            args: {
              code_or_xml: minimalXmlA,
              peers: [{ label: "Ladder Peer", code_or_xml: minimalXmlB }],
              consensus_threshold_pct: 50,
            },
          },
        },
      });
      const pdSc = okPeerDiff?.result as {
        isError?: boolean;
        structuredContent?: {
          peers_analyzed?: Array<{ label: string }>;
          passive_consensus?: { consensus_core_targets?: Array<{ node_id: number }> };
        };
      };
      expect(pdSc.isError).toBeUndefined();
      expect(pdSc.structuredContent?.peers_analyzed?.map((p) => p.label)).toEqual(["Ladder Peer"]);
      expect(pdSc.structuredContent?.passive_consensus?.consensus_core_targets?.length).toBeGreaterThan(0);

      // Wave 5 peerDiff options: require_uniques (trimmed) + min_crit_chance
      const critUniqueXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="95" className="Ranger" ascendClassName="Deadeye">
    <PlayerStat stat="Life" value="3200"/>
    <PlayerStat stat="CombinedDPS" value="250000"/>
    <PlayerStat stat="CritChance" value="55"/>
  </Build>
  <Tree activeSpec="1"><Spec nodes="32349,28492,19442"/></Tree>
  <Skills><Skill mainActiveSkill="1" enabled="true" label="Ice Shot"><Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/></Skill></Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: UNIQUE
Constricting Command
Viper Cap</Item>
    <ItemSet id="1"><Slot name="Helmet" itemId="1"/></ItemSet>
  </Items>
</PathOfBuilding2>`;
      const lowCritXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="93" className="Ranger" ascendClassName="Deadeye">
    <PlayerStat stat="Life" value="3000"/>
    <PlayerStat stat="CombinedDPS" value="120000"/>
    <PlayerStat stat="CritChance" value="12"/>
  </Build>
  <Tree activeSpec="1"><Spec nodes="32349,28492"/></Tree>
  <Skills><Skill mainActiveSkill="1" enabled="true" label="Ice Shot"><Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/></Skill></Skills>
  <Items/>
</PathOfBuilding2>`;
      const filteredPeerDiff = await handle({
        jsonrpc: "2.0",
        id: "ok-6b",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: {
            action: "call",
            tool: "poe2_pob_peer_diff",
            args: {
              code_or_xml: minimalXmlA,
              peers: [
                { label: "Crit Unique Peer", code_or_xml: critUniqueXml },
                { label: "Low Crit Peer", code_or_xml: lowCritXml },
              ],
              require_uniques: ["  Constricting Command  ", ""],
              min_crit_chance: 30,
            },
          },
        },
      });
      const fpSc = filteredPeerDiff?.result as {
        isError?: boolean;
        structuredContent?: {
          peers_analyzed?: Array<{ label: string }>;
          filtered_out_peers?: Array<{ label: string; reasons: string[] }>;
          peer_filter?: { require_uniques: string[]; min_crit_chance: number | null; peers_after_filter: number };
        };
      };
      expect(fpSc.isError).toBeUndefined();
      expect(fpSc.structuredContent?.peers_analyzed?.map((p) => p.label)).toEqual(["Crit Unique Peer"]);
      expect(fpSc.structuredContent?.filtered_out_peers?.map((p) => p.label)).toEqual(["Low Crit Peer"]);
      expect(fpSc.structuredContent?.peer_filter).toMatchObject({
        require_uniques: ["Constricting Command"],
        min_crit_chance: 30,
        peers_after_filter: 1,
      });

      const origFetch = globalThis.fetch;
      globalThis.fetch = (async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("youtube.com/watch")) {
          return new Response(
            `<html><head><title>Ice Shot Guide - YouTube</title></head><body><script>var ytInitialPlayerResponse = {"videoDetails":{"title":"Ice Shot Guide","author":"Tester","shortDescription":"Profile: https://poe.ninja/poe2/profile/acc-123/character/IceShotHero"}};</script></body></html>`,
            { status: 200, headers: { "content-type": "text/html" } },
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;
      try {
        const ninjaOnly = await handle({
          jsonrpc: "2.0",
          id: "ok-7",
          method: "tools/call",
          params: {
            name: "poe2_module",
            arguments: {
              action: "call",
              tool: "poe2_pob_peer_diff",
              args: {
                code_or_xml: minimalXmlA,
                youtube_urls: ["https://www.youtube.com/watch?v=dQw4w9WgXcQ"],
              },
            },
          },
        });
        const njSc = ninjaOnly?.result as {
          isError?: boolean;
          structuredContent?: {
            status?: string;
            browser_export_hint?: string;
            extracted_guide_links?: { ninja_character_links?: Array<{ url: string; browser_export_hint: string }> };
          };
        };
        expect(njSc.isError).toBeUndefined();
        expect(njSc.structuredContent?.status).toBe("no_direct_peers");
        expect(njSc.structuredContent?.browser_export_hint).toContain("Export to PoB");
        expect(njSc.structuredContent?.extracted_guide_links?.ninja_character_links?.[0]?.url).toContain(
          "poe.ninja/poe2/profile/acc-123/character/IceShotHero",
        );
      } finally {
        globalThis.fetch = origFetch;
      }
    } finally {
      if (prevMemPath === undefined) delete process.env.EXILE_MCP_MEMORY_PATH;
      else process.env.EXILE_MCP_MEMORY_PATH = prevMemPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});