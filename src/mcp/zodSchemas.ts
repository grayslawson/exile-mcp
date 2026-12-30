import { z } from "zod";
import { BuildConstraintsZodSchema } from "../memory/buildConstraints.js";

export { BuildConstraintsZodSchema };

export interface McpInputSchema {
  type: "object";
  properties: Record<string, unknown>;
  required?: readonly string[];
  [key: string]: unknown;
}

const SAFE_INT_MIN = Number.MIN_SAFE_INTEGER;
const SAFE_INT_MAX = Number.MAX_SAFE_INTEGER;

function isPlainEmptyObject(value: unknown): boolean {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value as Record<string, unknown>).length === 0
  );
}

/**
 * Recursively trims Zod v4 JSON Schema noise that inflates MCP `tools/list`
 * token budgets or trips stricter MCP clients, while preserving explicit
 * constraints, enums, required keys, and every description string.
 */
function stripMcpSchemaNoise(node: unknown, isRoot: boolean): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => stripMcpSchemaNoise(item, false));
  }
  if (node === null || typeof node !== "object") {
    return node;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
    if (isRoot && key === "$schema") continue;
    // Loose objects emit `additionalProperties: {}` (or `true`); omit so schemas stay
    // compact while preserving explicit `additionalProperties: false` or typed schemas.
    if (key === "additionalProperties" && (value === true || isPlainEmptyObject(value))) {
      continue;
    }
    // Zod v4 emits JS safe-integer bounds on `z.number().int()`; omit default bounds.
    if (key === "minimum" && value === SAFE_INT_MIN) continue;
    if (key === "maximum" && value === SAFE_INT_MAX) continue;
    out[key] = stripMcpSchemaNoise(value, false);
  }
  // Collapse pure literal-integer unions (e.g. `z.union([z.literal(0), z.literal(1)])`)
  // into compact `{ type: "integer", enum: [...] }`, and pure primitive-type unions
  // (e.g. `z.union([z.string(), z.number().int()])`) into `{ type: [...] }`.
  if (Array.isArray(out.anyOf) && out.anyOf.length >= 2) {
    const branches = out.anyOf as Array<Record<string, unknown>>;
    if (
      branches.every(
        (b) =>
          b &&
          typeof b === "object" &&
          typeof b.const === "number" &&
          Number.isInteger(b.const) &&
          (b.type === "number" || b.type === "integer"),
      )
    ) {
      const enumVals = branches.map((b) => b.const as number);
      delete out.anyOf;
      out.type = "integer";
      out.enum = enumVals;
    } else if (
      branches.every(
        (b) =>
          b &&
          typeof b === "object" &&
          typeof b.type === "string" &&
          Object.keys(b).every((k) => k === "type" || k === "description"),
      )
    ) {
      const types = [...new Set(branches.map((b) => b.type as string))];
      delete out.anyOf;
      out.type = types.length === 1 ? types[0] : types;
    }
  }
  return out;
}

/**
 * Converts a Zod v4 object schema into a compact, MCP-friendly JSON Schema object.
 * - Strips top-level `$schema` noise.
 * - Guarantees `type: "object"` and `properties`.
 * - Preserves all `.describe(...)` strings recursively.
 */
export function zodToMcpInputSchema(schema: z.ZodType): McpInputSchema {
  const raw = z.toJSONSchema(schema, { unrepresentable: "any" });
  const cleaned = stripMcpSchemaNoise(raw, true) as Record<string, unknown>;
  const properties =
    cleaned.properties && typeof cleaned.properties === "object" && !Array.isArray(cleaned.properties)
      ? (cleaned.properties as Record<string, unknown>)
      : {};

  const result: McpInputSchema = {
    ...cleaned,
    type: "object",
    properties,
  };
  if (Array.isArray(cleaned.required) && cleaned.required.length > 0) {
    result.required = cleaned.required.map(String);
  } else {
    delete result.required;
  }
  return result;
}

export const POE2_MEMORY_ACTIONS = [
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
  "set_constraints",
  "get_constraints",
  "clear_constraints",
] as const;

export const Poe2MemoryArgsSchema = z.looseObject({
  action: z.enum(POE2_MEMORY_ACTIONS).describe("Action"),
  payload: z.looseObject({}).optional().describe("Action fields"),
  character: z.string().optional().describe("Character"),
  confirm: z.boolean().optional().describe("Confirm"),
  constraints: BuildConstraintsZodSchema.optional().describe("Build constraints"),
});

const POB_ALIAS_KEYS = ["pob_code", "pob_file", "pob_path", "code"] as const;

function validatePobAliasKeys(data: Record<string, unknown>, ctx: z.RefinementCtx): void {
  for (const key of POB_ALIAS_KEYS) {
    if (data[key] !== undefined && typeof data[key] !== "string") {
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `Expected string, received ${typeof data[key]}`,
      });
    }
  }
}

export const Poe2PobAuditArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    code_or_url: z.string().optional().describe("code_or_xml alias"),
    include_slot_impact: z.boolean().optional().describe("Include if_removed slot deltas"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2RegexArgsSchema = z.looseObject({
  domain: z
    .enum(["waystone", "vendor", "tablet", "relic", "stash", "item", "jewel"])
    .optional()
    .describe("Domain"),
  archetypes: z
    .array(z.string().describe("Archetype"))
    .optional()
    .describe("Archetypes"),
  include: z
    .array(z.string().describe("Include term"))
    .optional()
    .describe("Include terms"),
  exclude: z
    .array(z.string().describe("Exclude term"))
    .optional()
    .describe("Exclude terms"),
  max_chars: z.number().int().min(1).optional().describe("Char limit"),
  options: z.looseObject({}).optional().describe("Extra options"),
});

export const Poe2TradeSearchArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  base_type: z.string().optional().describe("Base type"),
  unique_name: z.string().optional().describe("Unique name"),
  category: z.string().optional().describe("Category"),
  rarity: z.string().optional().describe("Rarity"),
  min_ilvl: z.number().int().optional().describe("Min ilvl"),
  max_price: z.string().optional().describe("Max price"),
  limit: z.number().int().optional().describe("Max results"),
  stats: z
    .array(z.looseObject({}).describe("Stat filter"))
    .optional()
    .describe("AND stat filters"),
  map_filters: z.looseObject({}).optional().describe("Map/gem/misc filters"),
  filters: z.looseObject({}).optional().describe("Extra Trade2 filters"),
});

export const Poe2ExplainMechanicArgsSchema = z.looseObject({
  topic: z.string().describe("Mechanic topic"),
});

export const Poe2SearchKnowledgeArgsSchema = z.looseObject({
  query: z.string().describe("Search query"),
  category: z.string().optional().describe("Category"),
  limit: z.number().int().optional().describe("Max results"),
  include_wiki: z.boolean().optional().describe("Fetch wiki summary"),
});

export const Poe2ModPoolArgsSchema = z.looseObject({
  base_type: z.string().describe("Base type"),
  side: z.enum(["prefix", "suffix", "all"]).optional().describe("Affix side"),
  ilvl: z.number().int().optional().describe("Item level"),
  min_mod_level: z.number().int().optional().describe("Min mod ilvl"),
  influence: z
    .enum(["all", "base", "desecrated", "kurgal", "amanamu", "ulaman"])
    .optional()
    .describe("Influence/lineage"),
  query: z.string().optional().describe("Search query"),
  limit: z.number().int().optional().describe("Max results"),
});

export const Poe2CraftOddsArgsSchema = z.looseObject({
  base: z.string().describe("Base/class"),
  ilvl: z.number().int().describe("Item level"),
  target: z.string().describe("Target mod"),
  lever: z.string().optional().describe("Orb/lever"),
  omen: z.string().optional().describe("Omen name(s)"),
  options: z.looseObject({}).optional().describe("Extra options"),
});

export const Poe2CraftSweetspotArgsSchema = z.looseObject({
  base: z.string().describe("Base/class"),
  targets: z.array(z.string()).describe("Target mods"),
  lever: z.string().optional().describe("Crafting orb/lever"),
  omen: z.string().optional().describe("Omen name(s)"),
});

export const Poe2CraftPlanArgsSchema = z.looseObject({
  base: z.string().describe("Base"),
  ilvl: z.number().int().describe("Item level"),
  targets: z.array(z.string()).describe("Targets"),
  buy_exalted: z.number().finite().optional().describe("Buy price (ex)"),
  include_forgemarks: z
    .boolean()
    .optional()
    .describe("Provisional Forgemarks (Castle Treasury Reforging)"),
  serle_triumph: z.boolean().optional().describe("Serle's Triumph"),
  astrid_creativity: z.boolean().optional().describe("Astrid's Creativity"),
  fractured_mods: z.array(z.string()).optional().describe("Fractured mods"),
  quality: z.number().finite().optional().describe("Quality%"),
  partial_hit_resale_ex: z.number().finite().optional().describe("Resale (ex)"),
  options: z.looseObject({}).optional().describe("Extra options"),
});

export const Poe2CraftNextArgsSchema = z.looseObject({
  item_text: z.string().describe("Item text"),
  targets: z.array(z.string()).describe("Targets"),
  buy_exalted: z.number().finite().optional().describe("Buy price (ex)"),
  options: z.looseObject({}).optional().describe("Extra options"),
});

export const Poe2CraftCoachArgsSchema = z.looseObject({
  item_text: z.string().describe("Item text"),
  targets: z.array(z.string()).describe("Targets"),
  options: z.looseObject({}).optional().describe("Extra options"),
});

export const Poe2WhatIfArgsSchema = z
  .looseObject({
    code_or_xml: z.string().describe("PoB2 code/XML/URL/path"),
    changes: z
      .array(
        z.looseObject({
          type: z
            .enum(["equip_item", "allocate", "unallocate", "gem", "socket_jewel", "config"])
            .describe("Change type"),
          weapon_set: z
            .union([z.literal(0), z.literal(1), z.literal(2)], {
              error: "weapon_set must be 0 (global), 1 (Weapon Set 1), or 2 (Weapon Set 2)",
            })
            .optional()
            .describe("Weapon set (0/1/2)"),
        }),
      )
      .optional()
      .describe("Edits (equip_item, allocate w/ weapon_set, gem, config)"),
    compare: z
      .array(z.looseObject({}).describe("Candidate"))
      .optional()
      .describe("Candidate items"),
    active_weapon_set: z
      .union([z.literal(1), z.literal(2)], {
        error: "active_weapon_set must be 1 (Weapon Set 1) or 2 (Weapon Set 2)",
      })
      .optional()
      .describe("Active weapon set"),
    main_skill: z
      .union([z.string(), z.number().int()])
      .optional()
      .describe("Main skill"),
    options: z.looseObject({}).optional().describe("Extra options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobTreeArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    from: z.string().optional().describe("BFS start node/class"),
    to: z.string().optional().describe("BFS/branch target node"),
    targets: z
      .array(z.string().describe("Target node"))
      .optional()
      .describe("Steiner targets"),
    socket: z.string().optional().describe("Jewel socket ID/name/all"),
    radius: z.string().optional().describe("Jewel radius tier/units"),
    branch_to: z.string().optional().describe("Branch target from build"),
    compare_specs: z.boolean().optional().describe("Diff multi-spec progression"),
    render_svg: z
      .boolean()
      .optional()
      .describe("Render passive tree SVG highlighting jewel sockets, radius rings, and paths"),
    svg_mode: z
      .enum(["cluster", "overview"])
      .optional()
      .describe("Passive tree SVG view: zoomed cluster or full tree overview"),
    svg_out_path: z
      .string()
      .optional()
      .describe("Optional .svg file path to write the rendered passive tree diagram"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobSpiritArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    max_spirit: z.number().int().optional().describe("Spirit override"),
    assume_quest_rewards: z.boolean().optional().describe("Assume quest rewards"),
    reserved_spirit: z.number().int().optional().describe("Reserved spirit"),
    archetype: z
      .enum(["minion", "caster", "attack", "bleed", "es", "balanced"])
      .optional()
      .describe("Build archetype"),
    objective: z.enum(["balanced", "dps", "ehp"]).optional().describe("Objective"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobFixGapsArgsSchema = z.looseObject({
  fire_res: z.number().finite().optional().describe("Fire res%"),
  cold_res: z.number().finite().optional().describe("Cold res%"),
  lightning_res: z.number().finite().optional().describe("Lightning res%"),
  chaos_res: z.number().finite().optional().describe("Chaos res%"),
  str_deficit: z.number().finite().optional().describe("Str deficit"),
  dex_deficit: z.number().finite().optional().describe("Dex deficit"),
  int_deficit: z.number().finite().optional().describe("Int deficit"),
  available_sockets: z.number().int().optional().describe("Free sockets"),
});

export const Poe2PobTreeNextArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    max_distance: z.number().int().min(1).max(10).optional().describe("Max distance"),
    focus: z.enum(["balanced", "dps", "ehp", "jewel"]).optional().describe("Focus"),
    mode: z.enum(["allocate", "respec", "both"]).optional().describe("Allocate or respec mode"),
    metric: z
      .enum([
        "dps",
        "ehp",
        "life",
        "es",
        "phys_max_hit",
        "ele_max_hit",
        "dot_dps",
        "bleed_dps",
        "ignite_dps",
        "poison_dps",
        "crit",
        "block",
        "move_speed",
      ])
      .optional()
      .describe("Target ranking metric"),
    limit: z.number().int().min(1).max(40).optional().describe("Max results"),
    render_svg: z
      .boolean()
      .optional()
      .describe("Render passive tree SVG highlighting recommended path and jewel sockets"),
    svg_mode: z
      .enum(["cluster", "overview"])
      .optional()
      .describe("Passive tree SVG view: zoomed cluster or full tree overview"),
    svg_out_path: z
      .string()
      .optional()
      .describe("Optional .svg file path to write the rendered passive tree diagram"),
    options: z.looseObject({}).optional().describe("Extra options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2AnointPlanArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    notable: z.string().optional().describe("Notable name"),
    league: z.string().optional().describe("League"),
    focus: z.enum(["balanced", "dps", "ehp"]).optional().describe("Focus"),
    target_slot: z
      .enum(["auto", "Amulet", "Helmet"])
      .optional()
      .describe("Anoint target slot (auto detects Raven-Touched Helmet)"),
    budget_ex: z.number().finite().optional().describe("Budget (ex)"),
    ex_per_div: z.number().finite().optional().describe("Ex per div"),
    execute: z.boolean().optional().describe("Run live call"),
    limit: z.number().int().min(1).max(25).optional().describe("Max results"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2JewelRecommendArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    ascendancy: z.string().optional().describe("Ascendancy"),
    skill: z.string().optional().describe("Main skill"),
    damage_focus: z.string().optional().describe("Damage focus"),
    focus: z.enum(["dps", "ehp", "balanced"]).optional().describe("Ranking focus"),
    budget_div: z.number().finite().optional().describe("Budget (div)"),
    league: z.string().optional().describe("League"),
    target_node_id: z.number().int().optional().describe("Jewel socket ID"),
    limit: z.number().int().optional().describe("Max results"),
    execute: z.boolean().optional().describe("Run live call"),
    live_prices: z.boolean().optional().describe("Use live prices"),
    historic_jewel: z
      .looseObject({})
      .optional()
      .describe("Solve Heroic Tragedy or Undying Hate seeds for a socket"),
    render_svg: z
      .boolean()
      .optional()
      .describe("Render passive tree SVG highlighting target jewel socket and radius rings"),
    svg_mode: z
      .enum(["cluster", "overview"])
      .optional()
      .describe("Passive tree SVG view: zoomed cluster or full tree overview"),
    svg_out_path: z
      .string()
      .optional()
      .describe("Optional .svg file path to write the rendered jewel socket diagram"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2TradeUpgradeArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    slot: z.string().describe("Slot"),
    budget_div: z.number().finite().optional().describe("Budget (div)"),
    max_price: z.string().optional().describe("Max price"),
    league: z.string().optional().describe("League"),
    execute: z.boolean().optional().describe("Run live call"),
    filters: z.looseObject({}).optional().describe("Extra Trade2 filters"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobRoadmapArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    budget_div: z.number().finite().optional().describe("Budget (div)"),
    goal: z.enum(["balanced", "bossing", "mapping", "mf_rarity"]).optional().describe("Goal"),
    objective_weights: z.looseObject({}).optional().describe("Goal weights"),
    options: z.looseObject({}).optional().describe("Extra options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PriceItemArgsSchema = z.looseObject({
  item_text: z.string().describe("Ctrl+C item text"),
  league: z.string().optional().describe("League"),
  league_stage: z.enum(["day1_3", "week1_2", "mid_late"]).optional().describe("League stage"),
  divine_in_exalted: z.number().finite().optional().describe("Ex per div"),
  chaos_per_divine: z.number().finite().optional().describe("Chaos per div"),
  live_comps: z.boolean().optional().describe("Use live comps"),
  allow_heuristic_guess: z.boolean().optional().describe("Allow heuristic guess (default false)"),
  meta_context: z.looseObject({}).optional().describe("Meta context"),
});

export const Poe2CommanderPlanArgsSchema = z.looseObject({
  waystone_tier: z.number().int().min(1).max(16).describe("Waystone tier"),
  input_cost_ex: z.number().finite().describe("Input cost (ex)"),
  options: z.looseObject({}).optional().describe("Extra options"),
});

export const Poe2PricesLiveArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  category: z.string().optional().describe("Category"),
  kind: z.string().optional().describe("Kind"),
  categories: z
    .array(z.string().describe("Category"))
    .optional()
    .describe("Category list"),
  query: z.string().optional().describe("Search query"),
  limit: z.number().int().min(1).max(500).optional().describe("Max results"),
});

/**
 * Registry mapping migrated MCP tool names to their runtime Zod v4 schemas.
 */
export const TOOL_ZOD_SCHEMAS: ReadonlyMap<string, z.ZodType> = new Map<string, z.ZodType>([
  ["poe2_anoint_plan", Poe2AnointPlanArgsSchema],
  ["poe2_commander_plan", Poe2CommanderPlanArgsSchema],
  ["poe2_craft_coach", Poe2CraftCoachArgsSchema],
  ["poe2_craft_next", Poe2CraftNextArgsSchema],
  ["poe2_craft_odds", Poe2CraftOddsArgsSchema],
  ["poe2_craft_plan", Poe2CraftPlanArgsSchema],
  ["poe2_craft_sweetspot", Poe2CraftSweetspotArgsSchema],
  ["poe2_explain_mechanic", Poe2ExplainMechanicArgsSchema],
  ["poe2_jewel_recommend", Poe2JewelRecommendArgsSchema],
  ["poe2_memory", Poe2MemoryArgsSchema],
  ["poe2_mod_pool", Poe2ModPoolArgsSchema],
  ["poe2_pob_audit", Poe2PobAuditArgsSchema],
  ["poe2_pob_fix_gaps", Poe2PobFixGapsArgsSchema],
  ["poe2_pob_roadmap", Poe2PobRoadmapArgsSchema],
  ["poe2_pob_spirit", Poe2PobSpiritArgsSchema],
  ["poe2_pob_tree", Poe2PobTreeArgsSchema],
  ["poe2_pob_tree_next", Poe2PobTreeNextArgsSchema],
  ["poe2_price_item", Poe2PriceItemArgsSchema],
  ["poe2_prices_live", Poe2PricesLiveArgsSchema],
  ["poe2_regex", Poe2RegexArgsSchema],
  ["poe2_search_knowledge", Poe2SearchKnowledgeArgsSchema],
  ["poe2_trade_search", Poe2TradeSearchArgsSchema],
  ["poe2_trade_upgrade", Poe2TradeUpgradeArgsSchema],
  ["poe2_whatif", Poe2WhatIfArgsSchema],
]);

// Pre-computed JSON Schema objects so `tools/list` has zero per-call overhead.
export const POE2_ANOINT_PLAN_INPUT_SCHEMA = zodToMcpInputSchema(Poe2AnointPlanArgsSchema);
export const POE2_COMMANDER_PLAN_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CommanderPlanArgsSchema);
export const POE2_CRAFT_COACH_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftCoachArgsSchema);
export const POE2_CRAFT_NEXT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftNextArgsSchema);
export const POE2_CRAFT_ODDS_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftOddsArgsSchema);
export const POE2_CRAFT_PLAN_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftPlanArgsSchema);
export const POE2_CRAFT_SWEETSPOT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftSweetspotArgsSchema);
export const POE2_EXPLAIN_MECHANIC_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ExplainMechanicArgsSchema);
export const POE2_JEWEL_RECOMMEND_INPUT_SCHEMA = zodToMcpInputSchema(Poe2JewelRecommendArgsSchema);
export const POE2_MEMORY_INPUT_SCHEMA = zodToMcpInputSchema(Poe2MemoryArgsSchema);
export const POE2_MOD_POOL_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ModPoolArgsSchema);
export const POE2_POB_AUDIT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobAuditArgsSchema);
export const POE2_POB_FIX_GAPS_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobFixGapsArgsSchema);
export const POE2_POB_ROADMAP_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobRoadmapArgsSchema);
export const POE2_POB_SPIRIT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobSpiritArgsSchema);
export const POE2_POB_TREE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobTreeArgsSchema);
export const POE2_POB_TREE_NEXT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobTreeNextArgsSchema);
export const POE2_PRICE_ITEM_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PriceItemArgsSchema);
export const POE2_PRICES_LIVE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PricesLiveArgsSchema);
export const POE2_REGEX_INPUT_SCHEMA = zodToMcpInputSchema(Poe2RegexArgsSchema);
export const POE2_SEARCH_KNOWLEDGE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2SearchKnowledgeArgsSchema);
export const POE2_TRADE_SEARCH_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeSearchArgsSchema);
export const POE2_TRADE_UPGRADE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeUpgradeArgsSchema);
export const POE2_WHATIF_INPUT_SCHEMA = zodToMcpInputSchema(Poe2WhatIfArgsSchema);
