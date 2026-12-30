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
  POE2_ANOINT_PLAN_INPUT_SCHEMA,
  POE2_COMMANDER_PLAN_INPUT_SCHEMA,
  POE2_CRAFT_COACH_INPUT_SCHEMA,
  POE2_CRAFT_NEXT_INPUT_SCHEMA,
  POE2_CRAFT_ODDS_INPUT_SCHEMA,
  POE2_CRAFT_PLAN_INPUT_SCHEMA,
  POE2_CRAFT_SWEETSPOT_INPUT_SCHEMA,
  POE2_EXPLAIN_MECHANIC_INPUT_SCHEMA,
  POE2_JEWEL_RECOMMEND_INPUT_SCHEMA,
  POE2_MEMORY_ACTIONS,
  POE2_MEMORY_INPUT_SCHEMA,
  POE2_MOD_POOL_INPUT_SCHEMA,
  POE2_POB_AUDIT_INPUT_SCHEMA,
  POE2_POB_FIX_GAPS_INPUT_SCHEMA,
  POE2_POB_ROADMAP_INPUT_SCHEMA,
  POE2_POB_SPIRIT_INPUT_SCHEMA,
  POE2_POB_TREE_INPUT_SCHEMA,
  POE2_POB_TREE_NEXT_INPUT_SCHEMA,
  POE2_PRICE_ITEM_INPUT_SCHEMA,
  POE2_PRICES_LIVE_INPUT_SCHEMA,
  POE2_REGEX_INPUT_SCHEMA,
  POE2_SEARCH_KNOWLEDGE_INPUT_SCHEMA,
  POE2_TRADE_SEARCH_INPUT_SCHEMA,
  POE2_TRADE_UPGRADE_INPUT_SCHEMA,
  POE2_WHATIF_INPUT_SCHEMA,
  Poe2CommanderPlanArgsSchema,
  Poe2CraftPlanArgsSchema,
  Poe2MemoryArgsSchema,
  Poe2PobAuditArgsSchema,
  Poe2PobTreeArgsSchema,
  Poe2PriceItemArgsSchema,
  Poe2PricesLiveArgsSchema,
  Poe2RegexArgsSchema,
  Poe2SearchKnowledgeArgsSchema,
  Poe2TradeSearchArgsSchema,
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

  it("registers all 24 migrated tools in TOOL_ZOD_SCHEMAS and wires pre-computed schemas into EXILE_MCP_TOOLS", () => {
    const expectedEntries = [
      ["poe2_anoint_plan", POE2_ANOINT_PLAN_INPUT_SCHEMA],
      ["poe2_commander_plan", POE2_COMMANDER_PLAN_INPUT_SCHEMA],
      ["poe2_craft_coach", POE2_CRAFT_COACH_INPUT_SCHEMA],
      ["poe2_craft_next", POE2_CRAFT_NEXT_INPUT_SCHEMA],
      ["poe2_craft_odds", POE2_CRAFT_ODDS_INPUT_SCHEMA],
      ["poe2_craft_plan", POE2_CRAFT_PLAN_INPUT_SCHEMA],
      ["poe2_craft_sweetspot", POE2_CRAFT_SWEETSPOT_INPUT_SCHEMA],
      ["poe2_explain_mechanic", POE2_EXPLAIN_MECHANIC_INPUT_SCHEMA],
      ["poe2_jewel_recommend", POE2_JEWEL_RECOMMEND_INPUT_SCHEMA],
      ["poe2_memory", POE2_MEMORY_INPUT_SCHEMA],
      ["poe2_mod_pool", POE2_MOD_POOL_INPUT_SCHEMA],
      ["poe2_pob_audit", POE2_POB_AUDIT_INPUT_SCHEMA],
      ["poe2_pob_fix_gaps", POE2_POB_FIX_GAPS_INPUT_SCHEMA],
      ["poe2_pob_roadmap", POE2_POB_ROADMAP_INPUT_SCHEMA],
      ["poe2_pob_spirit", POE2_POB_SPIRIT_INPUT_SCHEMA],
      ["poe2_pob_tree", POE2_POB_TREE_INPUT_SCHEMA],
      ["poe2_pob_tree_next", POE2_POB_TREE_NEXT_INPUT_SCHEMA],
      ["poe2_price_item", POE2_PRICE_ITEM_INPUT_SCHEMA],
      ["poe2_prices_live", POE2_PRICES_LIVE_INPUT_SCHEMA],
      ["poe2_regex", POE2_REGEX_INPUT_SCHEMA],
      ["poe2_search_knowledge", POE2_SEARCH_KNOWLEDGE_INPUT_SCHEMA],
      ["poe2_trade_search", POE2_TRADE_SEARCH_INPUT_SCHEMA],
      ["poe2_trade_upgrade", POE2_TRADE_UPGRADE_INPUT_SCHEMA],
      ["poe2_whatif", POE2_WHATIF_INPUT_SCHEMA],
    ] as const;

    expect([...TOOL_ZOD_SCHEMAS.keys()].sort()).toEqual(expectedEntries.map(([name]) => name));

    const byName = new Map(EXILE_MCP_TOOLS.map((t) => [t.name, t]));
    for (const [toolName, schema] of expectedEntries) {
      expect(byName.get(toolName)?.inputSchema, `${toolName} inputSchema mismatch`).toBe(schema);
      expect(schema, `${toolName} must not leak $schema`).not.toHaveProperty("$schema");
      const descriptions: Array<{ path: string; desc: string }> = [];
      collectDescriptions(schema, toolName, descriptions);
      expect(descriptions.length, `${toolName} should have descriptions`).toBeGreaterThan(0);
      for (const { path, desc } of descriptions) {
        expect(desc.trim().length, `${path} empty description`).toBeGreaterThan(0);
        expect(checkPoe2Copy(desc), `${path} failed glossary check`).toEqual({ ok: true, issues: [] });
      }
    }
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
      }).success,
    ).toBe(false);
    expect(Poe2PobTreeArgsSchema.safeParse({ code_or_url: "https://pobb.in/abc", svg_mode: "cluster" }).success).toBe(
      true,
    );
    const badTreeAlias = Poe2PobTreeArgsSchema.safeParse({ pob_path: 123 });
    expect(badTreeAlias.success).toBe(false);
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
    } finally {
      if (prevMemPath === undefined) delete process.env.EXILE_MCP_MEMORY_PATH;
      else process.env.EXILE_MCP_MEMORY_PATH = prevMemPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});