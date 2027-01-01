import { z } from "zod";
import { BuildConstraintsZodSchema } from "../memory/buildConstraints.js";
import { EXILE_MCP_MODULES } from "./profile.js";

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
    // Non-root `z.looseObject({})` emits empty `properties: {}`; omit to keep MCP schemas
    // compact and allow `{ type: ["string", "object"] }` union collapsing.
    if (!isRoot && key === "properties" && isPlainEmptyObject(value)) {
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
    code_or_xml: z.string().optional().describe("PoB2"),
    code_or_url: z.string().optional().describe("code_or_xml alias"),
    include_slot_impact: z.boolean().optional().describe("If-removed deltas"),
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
  avoid: z
    .array(z.string().describe("Term"))
    .optional()
    .describe("Avoid"),
  want: z
    .array(z.string().describe("Mod"))
    .optional()
    .describe("Want"),
  min_rarity: z.number().finite().optional().describe("Rarity%"),
  min_waystone_drop_chance: z.number().finite().optional().describe("Drop%"),
  max_chars: z.number().int().min(1).optional().describe("Char limit"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2TradeSearchArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  base_type: z.string().optional().describe("Base type"),
  unique_name: z.string().optional().describe("Unique name"),
  category: z.string().optional().describe("Category"),
  rarity: z.string().optional().describe("Rarity"),
  min_ilvl: z.number().int().optional().describe("Min ilvl"),
  max_price: z.string().optional().describe("Max price"),
  limit: z.number().int().optional().describe("Limit"),
  stats: z
    .array(z.looseObject({}).describe("Stat filter"))
    .optional()
    .describe("AND stat filters"),
  any_mod_source: z.boolean().optional().describe("OR mod sources"),
  include_fractured: z.boolean().optional().describe("OR fractured"),
  map_filters: z.looseObject({}).optional().describe("Map/misc"),
  filters: z.looseObject({}).optional().describe("Filters"),
});

export const Poe2ExplainMechanicArgsSchema = z.looseObject({
  topic: z.string().describe("Mechanic topic"),
});

export const Poe2SearchKnowledgeArgsSchema = z.looseObject({
  query: z.string().describe("Query"),
  category: z.string().optional().describe("Category"),
  limit: z.number().int().optional().describe("Limit"),
  include_wiki: z.boolean().optional().describe("Wiki"),
});

export const Poe2ModPoolArgsSchema = z.looseObject({
  base_type: z.string().describe("Base type"),
  side: z.enum(["prefix", "suffix", "all"]).optional().describe("Affix side"),
  ilvl: z.number().int().optional().describe("ilvl"),
  min_mod_level: z.number().int().optional().describe("Min mod ilvl"),
  influence: z
    .enum([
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
    ])
    .optional()
    .describe("Influence"),
  query: z.string().optional().describe("Query"),
  limit: z.number().int().optional().describe("Limit"),
});

export const Poe2CraftOddsArgsSchema = z.looseObject({
  base: z.string().describe("Base"),
  ilvl: z.number().int().describe("ilvl"),
  target: z.string().describe("Target"),
  lever: z.string().optional().describe("Lever"),
  omen: z.string().optional().describe("Omen"),
  active_influences: z.array(z.string()).optional().describe("Infl"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2CraftSweetspotArgsSchema = z.looseObject({
  base: z.string().describe("Base"),
  targets: z.array(z.string()).describe("Targets"),
  lever: z.string().optional().describe("Lever"),
  omen: z.string().optional().describe("Omen"),
  active_influences: z.array(z.string()).optional().describe("Infl"),
});

export const Poe2CraftPlanArgsSchema = z.looseObject({
  base: z.string().describe("Base"),
  ilvl: z.number().int().describe("ilvl"),
  targets: z.array(z.string()).describe("Targets"),
  buy_exalted: z.number().finite().optional().describe("Buy price (ex)"),
  include_forgemarks: z
    .boolean()
    .optional()
    .describe("Provisional Forgemarks (Castle Treasury Reforging)"),
  serle_triumph: z.boolean().optional().describe("Serle's Triumph"),
  astrid_creativity: z.boolean().optional().describe("Astrid's Creativity"),
  fractured_mods: z.array(z.string()).optional().describe("Fractured mods"),
  active_influences: z.array(z.string()).optional().describe("Rune infl"),
  quality: z.number().finite().optional().describe("Quality%"),
  partial_hit_resale_ex: z.number().finite().optional().describe("Resale (ex)"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2CraftNextArgsSchema = z.looseObject({
  item_text: z.string().describe("Item text"),
  targets: z.array(z.string()).describe("Targets"),
  buy_exalted: z.number().finite().optional().describe("Buy price (ex)"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2CraftCoachArgsSchema = z.looseObject({
  item_text: z.string().describe("Item text"),
  targets: z.array(z.string()).describe("Targets"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2WhatIfArgsSchema = z
  .looseObject({
    code_or_xml: z.string().describe("PoB2"),
    changes: z
      .array(
        z.looseObject({
          type: z
            .enum(["equip_item", "allocate", "unallocate", "gem", "socket_jewel", "config"])
            .describe("Change type"),
          weapon_set: z
            .union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)], {
              error: "weapon_set must be 0 (global), 1 (Weapon Set 1), 2 (Weapon Set 2), or 3 (Weapon Set 3)",
            })
            .optional()
            .describe("WS 0/1/2/3"),
        }),
      )
      .optional()
      .describe("Edits w/ weapon_set"),
    compare: z
      .array(z.looseObject({}).describe("Candidate"))
      .optional()
      .describe("Candidate items"),
    active_weapon_set: z
      .union([z.literal(1), z.literal(2), z.literal(3)], {
        error: "active_weapon_set must be 1 (Weapon Set 1), 2 (Weapon Set 2), or 3 (Weapon Set 3)",
      })
      .optional()
      .describe("Active WS"),
    main_skill: z
      .union([z.string(), z.number().int()])
      .optional()
      .describe("Main skill"),
    options: z.looseObject({}).optional().describe("Options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobTreeArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    from: z.string().optional().describe("Start"),
    to: z.string().optional().describe("End"),
    targets: z
      .array(z.string().describe("Node"))
      .optional()
      .describe("Targets"),
    socket: z.string().optional().describe("Socket"),
    radius: z.string().optional().describe("Radius"),
    branch_to: z.string().optional().describe("Branch"),
    compare_specs: z.boolean().optional().describe("Specs"),
    render_svg: z.boolean().optional().describe("SVG"),
    svg_mode: z.enum(["cluster", "overview"]).optional().describe("View"),
    svg_out_path: z.string().optional().describe("Path"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobSpiritArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    max_spirit: z.number().int().optional().describe("Spirit"),
    assume_quest_rewards: z.boolean().optional().describe("Quests"),
    reserved_spirit: z.number().int().optional().describe("Reserved"),
    archetype: z
      .enum(["minion", "caster", "attack", "bleed", "es", "balanced"])
      .optional()
      .describe("Archetype"),
    objective: z.enum(["balanced", "dps", "ehp"]).optional().describe("Goal"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobFixGapsArgsSchema = z.looseObject({
  fire_res: z.number().finite().optional().describe("Fire%"),
  cold_res: z.number().finite().optional().describe("Cold%"),
  lightning_res: z.number().finite().optional().describe("Light%"),
  chaos_res: z.number().finite().optional().describe("Chaos%"),
  str_deficit: z.number().finite().optional().describe("Str"),
  dex_deficit: z.number().finite().optional().describe("Dex"),
  int_deficit: z.number().finite().optional().describe("Int"),
  available_sockets: z.number().int().optional().describe("Sockets"),
});

export const Poe2PobTreeNextArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    max_distance: z.number().int().min(1).max(10).optional().describe("Dist"),
    focus: z.enum(["balanced", "dps", "ehp", "jewel"]).optional().describe("Focus"),
    mode: z.enum(["allocate", "respec", "both"]).optional().describe("Mode"),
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
      .describe("Metric"),
    limit: z.number().int().min(1).max(40).optional().describe("Limit"),
    render_svg: z.boolean().optional().describe("SVG"),
    svg_mode: z.enum(["cluster", "overview"]).optional().describe("View"),
    svg_out_path: z.string().optional().describe("Path"),
    options: z.looseObject({}).optional().describe("Options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobTreeBuildArgsSchema = z.looseObject({
  class_name: z.string().optional().describe("Class"),
  ascendancy: z.string().optional().describe("Ascendancy"),
  level: z.number().int().min(1).max(100).optional().describe("Level"),
  targets: z
    .array(z.union([z.string(), z.number().int()]).describe("Node"))
    .describe("Global targets"),
  weapon_set_1_targets: z
    .array(z.union([z.string(), z.number().int()]).describe("Node"))
    .optional()
    .describe("WS1 targets"),
  weapon_set_2_targets: z
    .array(z.union([z.string(), z.number().int()]).describe("Node"))
    .optional()
    .describe("WS2 targets"),
  weapon_set_3_targets: z
    .array(z.union([z.string(), z.number().int()]).describe("Node"))
    .optional()
    .describe("WS3 targets"),
  max_global_points: z.number().int().min(1).optional().describe("Max global"),
  max_weapon_set_points: z.number().int().min(0).optional().describe("Max WS"),
  exclude_nodes: z
    .array(z.union([z.string(), z.number().int()]).describe("Node"))
    .optional()
    .describe("Exclude"),
  preferred_attribute: z.enum(["str", "dex", "int"]).optional().describe("Pref attr"),
  search_stat: z.string().optional().describe("Stat regex"),
  base_code_or_xml: z.string().optional().describe("Base PoB2"),
});

export const Poe2PobPeerDiffArgsSchema = z.looseObject({
  code_or_xml: z.string().describe("Your PoB2"),
  peers: z
    .array(
      z
        .union([
          z.string().describe("Peer PoB2"),
          z
            .looseObject({
              label: z.string().optional().describe("Label"),
              code_or_xml: z.string().describe("Peer PoB2"),
            })
            .describe("Peer entry"),
        ])
        .describe("Peer"),
    )
    .optional()
    .describe("Peers"),
  youtube_urls: z
    .array(z.string().describe("YouTube URL"))
    .optional()
    .describe("Guide URLs"),
  consensus_threshold_pct: z.number().finite().min(1).max(100).optional().describe("Threshold%"),
  main_skill: z.string().optional().describe("Main skill"),
  require_uniques: z.array(z.string()).optional().describe("Req uniques"),
  min_crit_chance: z.number().finite().min(0).max(100).optional().describe("Min crit %"),
});

export const POB_MUTATION_TYPES = [
  "allocate_nodes",
  "unallocate_nodes",
  "add_support",
  "remove_support",
  "set_skill_weapon_sets",
  "disable_group",
  "clear_default_attack_supports",
  "swap_rune",
  "socket_jewel",
  "unsocket_jewel",
  "replace_slot_item",
  "set_config_input",
] as const;

export const Poe2PobMutateArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    mutations: z
      .array(
        z
          .looseObject({
            type: z.enum(POB_MUTATION_TYPES).describe("Type"),
          })
          .describe("Edit"),
      )
      .min(1)
      .describe("Edits"),
    save_to_path: z.string().optional().describe("Save"),
    overwrite: z.boolean().optional().describe("Force"),
    return_xml: z.boolean().optional().describe("XML"),
    skip_tree_validation: z.boolean().optional().describe("NoBFS"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobDiffArgsSchema = z.looseObject({
  build_a: z.string().describe("Build A"),
  build_b: z.string().describe("Build B"),
});

export const Poe2AnointPlanArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    notable: z.string().optional().describe("Notable name"),
    league: z.string().optional().describe("League"),
    focus: z.enum(["balanced", "dps", "ehp"]).optional().describe("Focus"),
    target_slot: z
      .enum(["auto", "Amulet", "Helmet"])
      .optional()
      .describe("Target slot"),
    budget_ex: z.number().finite().optional().describe("Budget (ex)"),
    ex_per_div: z.number().finite().optional().describe("Ex per div"),
    execute: z.boolean().optional().describe("Live"),
    limit: z.number().int().min(1).max(25).optional().describe("Limit"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2JewelRecommendArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    ascendancy: z.string().optional().describe("Ascendancy"),
    skill: z.string().optional().describe("Main skill"),
    damage_focus: z.string().optional().describe("Damage focus"),
    focus: z.enum(["dps", "ehp", "balanced"]).optional().describe("Focus"),
    budget_div: z.number().finite().optional().describe("Div"),
    league: z.string().optional().describe("League"),
    target_node_id: z.number().int().optional().describe("Socket ID"),
    limit: z.number().int().optional().describe("Limit"),
    execute: z.boolean().optional().describe("Live"),
    live_prices: z.boolean().optional().describe("Live prices"),
    historic_jewel: z.looseObject({}).optional().describe("Historic"),
    render_svg: z.boolean().optional().describe("SVG"),
    svg_mode: z.enum(["cluster", "overview"]).optional().describe("View"),
    svg_out_path: z.string().optional().describe("SVG path"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2TradeUpgradeArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    slot: z.string().describe("Slot"),
    budget_div: z.number().finite().optional().describe("Budget (div)"),
    max_price: z.string().optional().describe("Max price"),
    league: z.string().optional().describe("League"),
    execute: z.boolean().optional().describe("Live"),
    filters: z.looseObject({}).optional().describe("Filters"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobRoadmapArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    budget_div: z.number().finite().optional().describe("Budget (div)"),
    goal: z.enum(["balanced", "bossing", "mapping", "mf_rarity"]).optional().describe("Goal"),
    objective_weights: z.looseObject({}).optional().describe("Goal weights"),
    options: z.looseObject({}).optional().describe("Options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PriceItemArgsSchema = z.looseObject({
  item_text: z.string().describe("Item text"),
  league: z.string().optional().describe("League"),
  league_stage: z.enum(["day1_3", "week1_2", "mid_late"]).optional().describe("Stage"),
  divine_in_exalted: z.number().finite().optional().describe("Ex/div"),
  chaos_per_divine: z.number().finite().optional().describe("Chaos/div"),
  live_comps: z.boolean().optional().describe("Live"),
  allow_heuristic_guess: z.boolean().optional().describe("Heuristic (default false)"),
  meta_context: z.looseObject({}).optional().describe("Meta"),
});

export const Poe2CommanderPlanArgsSchema = z.looseObject({
  waystone_tier: z.number().int().min(1).max(16).describe("Waystone tier"),
  input_cost_ex: z.number().finite().describe("Input cost (ex)"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2PricesLiveArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  category: z.string().optional().describe("Category"),
  kind: z.string().optional().describe("Kind"),
  categories: z
    .array(z.string().describe("Category"))
    .optional()
    .describe("Category list"),
  query: z.string().optional().describe("Query"),
  limit: z.number().int().min(1).max(500).optional().describe("Limit"),
});

// ---------------------------------------------------------------------------
// Remaining 44 EXILE_MCP_TOOLS + poe2_module
// ---------------------------------------------------------------------------

const POB_COMPARE_ALIAS_KEYS = [
  "code_or_xml_a",
  "pob_a",
  "build_a",
  "file_a",
  "path_a",
  "xml_a",
  "code_or_xml_b",
  "pob_b",
  "build_b",
  "file_b",
  "path_b",
  "xml_b",
] as const;

function validateStringAliasKeys(
  data: Record<string, unknown>,
  keys: readonly string[],
  ctx: z.RefinementCtx,
): void {
  for (const key of keys) {
    if (data[key] !== undefined && typeof data[key] !== "string") {
      ctx.addIssue({
        code: "custom",
        path: [key],
        message: `Expected string, received ${typeof data[key]}`,
      });
    }
  }
}

export const ExileMcpStatusArgsSchema = z.looseObject({});

export const Poe2ParseItemArgsSchema = z.looseObject({
  text: z.string().describe("Input text"),
  render_svg: z.boolean().optional().describe("Return SVG"),
  svg_out_path: z.string().optional().describe("SVG output path"),
  include_sources: z.boolean().optional().describe("Mod sources"),
});

export const Poe2CraftValidateArgsSchema = z.looseObject({
  item_text: z.string().optional().describe("Item text"),
  item: z
    .looseObject({
      itemClass: z.string().optional().describe("Class"),
      baseType: z.string().optional().describe("Base"),
      ilvl: z.number().int().optional().describe("ilvl"),
      rarity: z.string().optional().describe("Rarity"),
      mods: z
        .array(z.looseObject({}).describe("Mod"))
        .optional()
        .describe("Mods"),
    })
    .optional()
    .describe("Structured item"),
  steps: z.array(z.union([z.string(), z.looseObject({})])).describe("Steps"),
  keep: z.array(z.string()).optional().describe("Keep"),
});

export const Poe2PobSupportsArgsSchema = z
  .looseObject({
    code_or_xml: z.string().describe("PoB2"),
    skill_name: z.string().optional().describe("Skill"),
    top: z.number().int().optional().describe("Top"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2RuneCompareArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    slot: z.string().optional().describe("Slot"),
    league: z.string().optional().describe("League"),
    execute: z.boolean().optional().describe("Live"),
    options: z.looseObject({}).optional().describe("Options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2UpgradeEfficiencyArgsSchema = z
  .looseObject({
    code_or_xml: z.string().describe("PoB2"),
    slots: z.array(z.string()).optional().describe("Slots"),
    budget_div: z.number().finite().optional().describe("Div"),
    league: z.string().optional().describe("League"),
    goal: z.enum(["balanced", "bossing", "mapping", "mf_rarity"]).optional().describe("Goal"),
    objective_weights: z.looseObject({}).optional().describe("Weights"),
    include_craft_comparison: z.boolean().optional().describe("Craft?"),
    execute: z.boolean().optional().describe("Live"),
    options: z.looseObject({}).optional().describe("Options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2PobWeightsArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
  })
  .superRefine((data, ctx) =>
    validateStringAliasKeys(data as Record<string, unknown>, [...POB_ALIAS_KEYS, "build_file"], ctx),
  );

export const Poe2PobCompareArgsSchema = z
  .looseObject({
  code_a: z.string().describe("PoB2 A"),
  code_b: z.string().describe("PoB2 B"),
  rank_swaps: z.boolean().optional().describe("Rank swaps"),
  goal: z.enum(["dps", "ehp", "life", "balanced"]).optional().describe("Goal"),
  max_swaps: z.number().int().optional().describe("Max"),
  })
  .superRefine((data, ctx) =>
    validateStringAliasKeys(data as Record<string, unknown>, POB_COMPARE_ALIAS_KEYS, ctx),
  );

export const Poe2BossEvArgsSchema = z.looseObject({});

export const Poe2BossReadinessArgsSchema = z
  .looseObject({
    boss: z.string().describe("Boss name"),
    character: z.looseObject({}).optional().describe("Character"),
    code_or_xml: z.string().optional().describe("PoB2"),
    assume_quest_rewards: z.boolean().optional().describe("Quest rewards"),
    record_outcome: z.looseObject({}).optional().describe("Log boss outcome"),
  })
  .superRefine((data, ctx) =>
    validateStringAliasKeys(data as Record<string, unknown>, [...POB_ALIAS_KEYS, "build_file"], ctx),
  );

export const Poe2FarmingStrategyArgsSchema = z.looseObject({
  stage: z.string().optional().describe("Stage"),
  budget: z.string().optional().describe("Budget tier"),
  budget_div: z.number().finite().optional().describe("Budget (div)"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2FarmingKitArgsSchema = z.looseObject({
  strategy: z.string().describe("Strategy preset"),
  league: z.string().optional().describe("League"),
  avoid_hazards: z.array(z.string()).optional().describe("Avoid hazards"),
  min_waystone_tier: z.number().int().optional().describe("Min tier"),
  min_monster_rarity: z.number().finite().optional().describe("Min mob rarity%"),
  min_modifiers: z.number().int().optional().describe("Min mods"),
  corrupted_waystones: z.boolean().optional().describe("Corrupted"),
});

export const Poe2TradeUrlArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  base_type: z.string().optional().describe("Base type"),
  unique_name: z.string().optional().describe("Unique name"),
  category: z.string().optional().describe("Category"),
  rarity: z.string().optional().describe("Rarity"),
  min_ilvl: z.number().int().optional().describe("Min ilvl"),
  max_price: z.string().optional().describe("Max price"),
  stats: z
    .array(
      z
        .union([
          z.string().describe("Stat text or ID"),
          z.looseObject({}).describe("Stat filter"),
        ])
        .describe("Stat filter"),
    )
    .optional()
    .describe("AND stat filters"),
  any_mod_source: z.boolean().optional().describe("OR mod sources"),
  include_fractured: z.boolean().optional().describe("OR fractured"),
  stat_groups: z
    .array(
      z.looseObject({
        type: z.string().optional().describe("Group type"),
        filters: z
          .array(
            z.union([
              z.string().describe("Stat text or ID"),
              z.looseObject({}).describe("Stat filter"),
            ]).describe("Stat filter"),
          )
          .optional()
          .describe("Stat filters"),
      }).describe("Stat group"),
    )
    .optional()
    .describe("Trade2 stats"),
  map_filters: z.looseObject({}).optional().describe("Map/misc"),
  filters: z.looseObject({}).optional().describe("Filters"),
  timeless_seeds: z.looseObject({}).optional().describe("Timeless seeds"),
});

export const Poe2TradeBasesArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  base_type: z.string().optional().describe("Base type"),
  slot: z.string().optional().describe("Slot"),
  min_ilvl: z.number().int().optional().describe("Min ilvl"),
  target_mods: z.array(z.string()).optional().describe("Target mods"),
  max_price: z.string().optional().describe("Max price"),
  execute: z.boolean().optional().describe("Live"),
  filters: z.looseObject({}).optional().describe("Filters"),
});

export const Poe2TradeCraftSnipeArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  base_type: z.string().optional().describe("Base type"),
  slot: z.string().optional().describe("Slot"),
  keeper_mods: z
    .array(z.looseObject({}).describe("Mod filter"))
    .optional()
    .describe("Keeper mods"),
  max_price: z.string().optional().describe("Max price"),
  execute: z.boolean().optional().describe("Live"),
  filters: z.looseObject({}).optional().describe("Filters"),
});

export const Poe2TradeCraftFixSnipeArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  base_type: z.string().optional().describe("Base type"),
  slot: z.string().optional().describe("Slot"),
  fix_method: z.enum(["forgemark", "bloodvial", "any"]).optional().describe("Repair method"),
  keeper_mods: z
    .array(z.looseObject({}).describe("Mod filter"))
    .optional()
    .describe("Keeper mods"),
  max_price: z.string().optional().describe("Max price"),
  execute: z.boolean().optional().describe("Live"),
  filters: z.looseObject({}).optional().describe("Filters"),
});

export const Poe2BulkCraftArgsSchema = z.looseObject({
  base_type: z.string().describe("Base type"),
  target_mods: z.array(z.string()).describe("Target mods"),
  ilvl: z.number().int().optional().describe("ilvl"),
  league: z.string().optional().describe("League"),
  execute: z.boolean().optional().describe("Live"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2ProfitCraftArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  archetypes: z.array(z.string()).optional().describe("Archetype"),
  max_bankroll_div: z.number().finite().optional().describe("Bankroll div"),
  ex_per_div: z.number().finite().optional().describe("Ex per div"),
  execute: z.boolean().optional().describe("Live"),
  resale_overrides: z.looseObject({}).optional().describe("Resale overrides"),
  sims: z.number().int().min(200).max(2000).optional().describe("Sim count"),
  limit: z.number().int().min(1).max(50).optional().describe("Limit"),
});

export const Poe2TradeUpgradeSearchArgsSchema = z.looseObject({
  slot: z
    .enum(["ring", "belt", "boots", "gloves", "helmet", "body_armour", "amulet", "bow", "quiver"])
    .describe("Slot"),
  league: z.string().optional().describe("League"),
  budget_div: z.number().finite().describe("Budget (div)"),
  character: z.looseObject({}).optional().describe("Character"),
  current_item: z.union([z.string(), z.looseObject({})]).optional().describe("Equipped item"),
  base_type: z.string().optional().describe("Base type"),
  preferences: z.looseObject({}).optional().describe("min_rarity, min_move_speed"),
  filters: z.looseObject({}).optional().describe("Filters"),
});

export const Poe2MetaSnapshotArgsSchema = z.looseObject({
  action: z.enum(["save", "get", "compare", "list", "ingest", "peers"]).describe("Action"),
  league: z.string().optional().describe("League"),
  ascendancy: z.string().optional().describe("Ascendancy"),
  skill: z.string().optional().describe("Main skill"),
  limit: z.number().int().optional().describe("Limit"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2TradeExchangeArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  want: z.array(z.string()).describe("Currency to buy"),
  have: z.array(z.string()).describe("Currency to pay"),
  min_stock: z.number().int().optional().describe("Min stock"),
});

export const Poe2EconArbitrageArgsSchema = z.looseObject({
  quotes: z
    .array(z.looseObject({}).describe("Quote"))
    .optional()
    .describe("Bid/ask quotes"),
  min_spread_pct: z.number().finite().optional().describe("Min spread%"),
  limit: z.number().int().optional().describe("Limit"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2MetaLiveArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  mode: z.string().optional().describe("Mode"),
  ascendancy: z.string().optional().describe("Ascendancy"),
  skill: z.string().optional().describe("Main skill"),
  min_level: z.number().int().optional().describe("Min level"),
  max_level: z.number().int().optional().describe("Max char level"),
  include_top_builds: z.boolean().optional().describe("Top builds"),
});

export const Poe2HypeScanArgsSchema = z.looseObject({
  query: z.string().optional().describe("Query"),
  subreddit: z.string().optional().describe("Subreddit"),
  transcript_dir: z.string().optional().describe("Transcript dir"),
  include_reddit: z.boolean().optional().describe("Include Reddit"),
  include_creators: z.boolean().optional().describe("Include creators"),
  days: z.number().int().optional().describe("Lookback days"),
  limit: z.number().int().optional().describe("Limit"),
});

export const Poe2CreatorPulseArgsSchema = z.looseObject({
  query: z.string().optional().describe("Query"),
  creators: z.array(z.string()).optional().describe("Creator filter"),
  days: z.number().int().optional().describe("Lookback days"),
  max_creators: z.number().int().optional().describe("Max creators"),
  limit: z.number().int().optional().describe("Limit"),
  include_all_patches: z.boolean().optional().describe("Old patches"),
});

export const Poe2BuildGuidesArgsSchema = z.looseObject({
  query: z.string().optional().describe("Query"),
  ascendancy: z.string().optional().describe("Ascendancy"),
  creators: z.array(z.string()).optional().describe("Creator filter"),
  days: z.number().int().optional().describe("Lookback days"),
  require_pob: z.boolean().optional().describe("Require PoB link"),
  offline: z.boolean().optional().describe("Offline only"),
  limit: z.number().int().optional().describe("Limit"),
});

export const Poe2GuideImportArgsSchema = z.looseObject({
  url: z.string().describe("Guide URL"),
  variant: z.string().optional().describe("Variant"),
  fetch_mobalytics: z.boolean().optional().describe("Fetch guide"),
});

export const Poe2CreatorsManageArgsSchema = z.looseObject({
  action: z.enum(["list", "add", "remove", "discover"]).describe("Action"),
  name: z.string().optional().describe("Name"),
  youtube: z.string().optional().describe("Handle/URL"),
  channel_id: z.string().optional().describe("Channel ID"),
  feed_url: z.string().optional().describe("RSS URL"),
  focus: z.string().optional().describe("Focus"),
  guide_sites: z.array(z.string()).optional().describe("Domains"),
  query: z.string().optional().describe("Query"),
  subreddit: z.string().optional().describe("Subreddit"),
  limit: z.number().int().optional().describe("Limit"),
});

export const Poe2CheckCopyArgsSchema = z.looseObject({
  text: z.string().describe("Input text"),
});

export const Poe2ReportOutcomeArgsSchema = z.looseObject({
  item_text: z.string().describe("Ctrl+C item text"),
  sold_price: z.string().describe("Sold price"),
  league: z.string().optional().describe("League"),
  league_stage: z.enum(["day1_3", "week1_2", "mid_late"]).optional().describe("League stage"),
  divine_in_exalted: z.number().finite().optional().describe("Ex per div"),
  notes: z.string().optional().describe("Notes"),
  dry_run: z.boolean().optional().describe("Preview only"),
});

export const Poe2ImportBuildFileArgsSchema = z.looseObject({
  path: z.string().optional().describe("File path"),
  build_json: z.string().optional().describe(".build JSON"),
  zip_base64: z.string().optional().describe("Base64 .zip"),
  bundle_name: z.string().optional().describe("Bundle title"),
  save: z.boolean().optional().describe("Save locally"),
});

export const Poe2FilterAuditArgsSchema = z
  .looseObject({
    filter_text: z.string().optional().describe(".filter"),
    strictness: z.enum(["mapping", "juiced", "uber_juiced"]).optional().describe("Strictness"),
    code_or_xml: z.string().optional().describe("PoB2"),
    league: z.string().optional().describe("League"),
    simulate_items: z.array(z.string()).optional().describe("Items to test"),
  })
  .superRefine((data, ctx) =>
    validateStringAliasKeys(data as Record<string, unknown>, [...POB_ALIAS_KEYS, "filter_path"], ctx),
  );

export const Poe2FilterPatchArgsSchema = z.looseObject({
  filter_text: z.string().describe(".filter"),
  unhide_basetypes: z.array(z.string()).optional().describe("Unhide"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2PriceBatchArgsSchema = z.looseObject({
  items: z.array(z.string()).describe("Items"),
  league: z.string().optional().describe("League"),
  live_comps: z.boolean().optional().describe("Live"),
  allow_heuristic_guess: z.boolean().optional().describe("Heuristic (default false)"),
  highlight_min_div: z.number().finite().optional().describe("Min div"),
  max_items: z.number().finite().optional().describe("Max"),
  max_wait_ms: z.number().int().min(1000).max(25000).optional().describe("Wait ms"),
});

export const Poe2SubmitFeedbackArgsSchema = z.looseObject({
  kind: z.enum(["bug", "feature", "wrong_data"]).describe("Kind"),
  title: z.string().describe("Title"),
  description: z.string().describe("Details"),
  tool_name: z.string().optional().describe("Tool"),
  repro_summary: z.string().optional().describe("Repro"),
  dry_run: z.boolean().optional().describe("Dry run"),
});

export const Poe2NinjaBuildsArgsSchema = z.looseObject({
  league: z.string().optional().describe("League"),
  ascendancy: z.string().optional().describe("Ascendancy"),
  main_skill: z.string().optional().describe("Skill"),
  preset: z.enum(["sleeper", "dps", "tanky", "fast"]).optional().describe("Preset"),
  limit: z.number().int().optional().describe("Limit"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2PobPatchImpactArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    build: z.looseObject({}).optional().describe("PoB2"),
    patch: z.string().optional().describe("Patch"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2MapClearArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    build: z.looseObject({}).optional().describe("PoB2"),
    waystone_text: z.string().optional().describe("Waystone"),
    tier: z.number().int().optional().describe("Tier"),
    mods: z.array(z.string()).optional().describe("Mods"),
    tablet_count: z.number().int().optional().describe("Tablets"),
    hardcore: z.boolean().optional().describe("HC"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2ExplainCalcArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    build: z.looseObject({}).optional().describe("PoB2"),
    stat: z.string().describe("Stat"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2TradeJointCartArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2"),
    candidates_by_slot: z.looseObject({}).describe("Cands"),
    budget_div: z.number().finite().describe("Div"),
    goal: z.enum(["balanced", "dps", "ehp", "mf_rarity"]).optional().describe("Goal"),
    options: z.looseObject({}).optional().describe("Options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2TradeSemiFinishedArgsSchema = z.looseObject({
  finished_listings: z
    .array(z.looseObject({}).describe("Listing"))
    .describe("Finished"),
  semi_finished_listings: z
    .array(z.looseObject({}).describe("Listing"))
    .describe("Semi-fin"),
  targets: z.array(z.string()).describe("Target mods"),
  options: z.looseObject({}).optional().describe("Options"),
});

export const Poe2FilterGenerateArgsSchema = z
  .looseObject({
    strictness: z
      .enum(["regular", "semi_strict", "strict", "very_strict", "uber_strict"])
      .optional()
      .describe("Strictness"),
    theme: z
      .enum(["obsidian_gold", "arcane_violet", "crimson_iron", "clean_minimal", "colorblind_safe"])
      .optional()
      .describe("Theme"),
    code_or_xml: z.string().optional().describe("PoB2"),
    options: z.looseObject({}).optional().describe("Options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2FilterRestyleArgsSchema = z
  .looseObject({
    filter_text: z.string().describe(".filter"),
    theme: z
      .enum(["obsidian_gold", "arcane_violet", "crimson_iron", "clean_minimal", "colorblind_safe"])
      .optional()
      .describe("Theme"),
    code_or_xml: z.string().optional().describe("PoB2"),
    options: z.looseObject({}).optional().describe("Options"),
  })
  .superRefine((data, ctx) => validatePobAliasKeys(data as Record<string, unknown>, ctx));

export const Poe2ClientLogArgsSchema = z.looseObject({
  text: z.string().optional().describe("Input text"),
  path: z.string().optional().describe("File path"),
  max_recent: z.number().int().optional().describe("Max events"),
});

export const POE2_ENTITY_KINDS = [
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
  "rune",
  "catalyst",
  "all",
] as const;

export const Poe2EntityArgsSchema = z.looseObject({
  kind: z.enum(POE2_ENTITY_KINDS).optional().describe("Kind"),
  query: z.string().optional().describe("Query"),
  ilvl: z.number().int().min(1).optional().describe("ilvl"),
  limit: z.number().int().min(1).max(200).optional().describe("Limit"),
  options: z.looseObject({}).optional().describe("Options"),
});

/**
 * Runtime schema for `poe2_entity`: keeps `kind` permissive so plural aliases
 * (e.g. `ascendancies`, `bosses`, `spectres`) and unknown-kind `invalid_input`
 * classification continue to flow through the existing handler logic, while
 * `POE2_ENTITY_INPUT_SCHEMA` publishes the canonical `kind` enum.
 */
export const Poe2EntityRuntimeArgsSchema = Poe2EntityArgsSchema.extend({
  kind: z.string().optional().describe("Kind"),
});

export const Poe2ModuleArgsSchema = z.looseObject({
  action: z.enum(["list", "search", "describe", "call", "batch"]).describe("Op"),
  module: z.enum(EXILE_MCP_MODULES).optional().describe("Module"),
  query: z.string().optional().describe("Keywords"),
  limit: z.number().finite().optional().describe("Max hits"),
  tool: z.string().optional().describe("Tool name"),
  args: z.looseObject({}).optional().describe("Tool args"),
  calls: z
    .array(
      z
        .looseObject({
          tool: z.string().describe("Tool"),
          args: z.looseObject({}).optional().describe("Args"),
        })
        .describe("Call"),
    )
    .max(8, { error: 'For action="batch", "calls" is capped at 8 entries.' })
    .optional()
    .describe("Batch (<=8)"),
  compact: z.boolean().optional().describe("Compact"),
});

/**
 * Registry mapping all 70 EXILE_MCP_TOOLS + poe2_module to their runtime Zod v4 schemas.
 */
export const TOOL_ZOD_SCHEMAS: ReadonlyMap<string, z.ZodType> = new Map<string, z.ZodType>([
  ["exile-mcp_status", ExileMcpStatusArgsSchema],
  ["poe2_anoint_plan", Poe2AnointPlanArgsSchema],
  ["poe2_boss_ev", Poe2BossEvArgsSchema],
  ["poe2_boss_readiness", Poe2BossReadinessArgsSchema],
  ["poe2_build_guides", Poe2BuildGuidesArgsSchema],
  ["poe2_guide_import", Poe2GuideImportArgsSchema],
  ["poe2_bulk_craft", Poe2BulkCraftArgsSchema],
  ["poe2_check_copy", Poe2CheckCopyArgsSchema],
  ["poe2_client_log", Poe2ClientLogArgsSchema],
  ["poe2_commander_plan", Poe2CommanderPlanArgsSchema],
  ["poe2_craft_coach", Poe2CraftCoachArgsSchema],
  ["poe2_craft_next", Poe2CraftNextArgsSchema],
  ["poe2_craft_odds", Poe2CraftOddsArgsSchema],
  ["poe2_craft_plan", Poe2CraftPlanArgsSchema],
  ["poe2_craft_sweetspot", Poe2CraftSweetspotArgsSchema],
  ["poe2_craft_validate", Poe2CraftValidateArgsSchema],
  ["poe2_creator_pulse", Poe2CreatorPulseArgsSchema],
  ["poe2_creators_manage", Poe2CreatorsManageArgsSchema],
  ["poe2_econ_arbitrage", Poe2EconArbitrageArgsSchema],
  ["poe2_entity", Poe2EntityRuntimeArgsSchema],
  ["poe2_explain_calc", Poe2ExplainCalcArgsSchema],
  ["poe2_explain_mechanic", Poe2ExplainMechanicArgsSchema],
  ["poe2_farming_kit", Poe2FarmingKitArgsSchema],
  ["poe2_farming_strategy", Poe2FarmingStrategyArgsSchema],
  ["poe2_filter_audit", Poe2FilterAuditArgsSchema],
  ["poe2_filter_generate", Poe2FilterGenerateArgsSchema],
  ["poe2_filter_patch", Poe2FilterPatchArgsSchema],
  ["poe2_filter_restyle", Poe2FilterRestyleArgsSchema],
  ["poe2_hype_scan", Poe2HypeScanArgsSchema],
  ["poe2_import_build_file", Poe2ImportBuildFileArgsSchema],
  ["poe2_jewel_recommend", Poe2JewelRecommendArgsSchema],
  ["poe2_map_clear", Poe2MapClearArgsSchema],
  ["poe2_memory", Poe2MemoryArgsSchema],
  ["poe2_meta_live", Poe2MetaLiveArgsSchema],
  ["poe2_meta_snapshot", Poe2MetaSnapshotArgsSchema],
  ["poe2_mod_pool", Poe2ModPoolArgsSchema],
  ["poe2_module", Poe2ModuleArgsSchema],
  ["poe2_ninja_builds", Poe2NinjaBuildsArgsSchema],
  ["poe2_parse_item", Poe2ParseItemArgsSchema],
  ["poe2_pob_audit", Poe2PobAuditArgsSchema],
  ["poe2_pob_compare", Poe2PobCompareArgsSchema],
  ["poe2_pob_diff", Poe2PobDiffArgsSchema],
  ["poe2_pob_fix_gaps", Poe2PobFixGapsArgsSchema],
  ["poe2_pob_mutate", Poe2PobMutateArgsSchema],
  ["poe2_pob_patch_impact", Poe2PobPatchImpactArgsSchema],
  ["poe2_pob_peer_diff", Poe2PobPeerDiffArgsSchema],
  ["poe2_pob_roadmap", Poe2PobRoadmapArgsSchema],
  ["poe2_pob_spirit", Poe2PobSpiritArgsSchema],
  ["poe2_pob_supports", Poe2PobSupportsArgsSchema],
  ["poe2_pob_tree", Poe2PobTreeArgsSchema],
  ["poe2_pob_tree_build", Poe2PobTreeBuildArgsSchema],
  ["poe2_pob_tree_next", Poe2PobTreeNextArgsSchema],
  ["poe2_pob_weights", Poe2PobWeightsArgsSchema],
  ["poe2_price_batch", Poe2PriceBatchArgsSchema],
  ["poe2_price_item", Poe2PriceItemArgsSchema],
  ["poe2_prices_live", Poe2PricesLiveArgsSchema],
  ["poe2_profit_craft", Poe2ProfitCraftArgsSchema],
  ["poe2_regex", Poe2RegexArgsSchema],
  ["poe2_report_outcome", Poe2ReportOutcomeArgsSchema],
  ["poe2_rune_compare", Poe2RuneCompareArgsSchema],
  ["poe2_search_knowledge", Poe2SearchKnowledgeArgsSchema],
  ["poe2_submit_feedback", Poe2SubmitFeedbackArgsSchema],
  ["poe2_trade_bases", Poe2TradeBasesArgsSchema],
  ["poe2_trade_craft_fix_snipe", Poe2TradeCraftFixSnipeArgsSchema],
  ["poe2_trade_craft_snipe", Poe2TradeCraftSnipeArgsSchema],
  ["poe2_trade_exchange", Poe2TradeExchangeArgsSchema],
  ["poe2_trade_joint_cart", Poe2TradeJointCartArgsSchema],
  ["poe2_trade_search", Poe2TradeSearchArgsSchema],
  ["poe2_trade_semi_finished", Poe2TradeSemiFinishedArgsSchema],
  ["poe2_trade_upgrade", Poe2TradeUpgradeArgsSchema],
  ["poe2_trade_upgrade_search", Poe2TradeUpgradeSearchArgsSchema],
  ["poe2_trade_url", Poe2TradeUrlArgsSchema],
  ["poe2_upgrade_efficiency", Poe2UpgradeEfficiencyArgsSchema],
  ["poe2_whatif", Poe2WhatIfArgsSchema],
]);

// Pre-computed JSON Schema objects so `tools/list` has zero per-call overhead.
export const EXILE_MCP_STATUS_INPUT_SCHEMA = zodToMcpInputSchema(ExileMcpStatusArgsSchema);
export const POE2_ANOINT_PLAN_INPUT_SCHEMA = zodToMcpInputSchema(Poe2AnointPlanArgsSchema);
export const POE2_BOSS_EV_INPUT_SCHEMA = zodToMcpInputSchema(Poe2BossEvArgsSchema);
export const POE2_BOSS_READINESS_INPUT_SCHEMA = zodToMcpInputSchema(Poe2BossReadinessArgsSchema);
export const POE2_BUILD_GUIDES_INPUT_SCHEMA = zodToMcpInputSchema(Poe2BuildGuidesArgsSchema);
export const POE2_GUIDE_IMPORT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2GuideImportArgsSchema);
export const POE2_BULK_CRAFT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2BulkCraftArgsSchema);
export const POE2_CHECK_COPY_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CheckCopyArgsSchema);
export const POE2_CLIENT_LOG_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ClientLogArgsSchema);
export const POE2_COMMANDER_PLAN_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CommanderPlanArgsSchema);
export const POE2_CRAFT_COACH_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftCoachArgsSchema);
export const POE2_CRAFT_NEXT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftNextArgsSchema);
export const POE2_CRAFT_ODDS_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftOddsArgsSchema);
export const POE2_CRAFT_PLAN_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftPlanArgsSchema);
export const POE2_CRAFT_SWEETSPOT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftSweetspotArgsSchema);
export const POE2_CRAFT_VALIDATE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CraftValidateArgsSchema);
export const POE2_CREATOR_PULSE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CreatorPulseArgsSchema);
export const POE2_CREATORS_MANAGE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2CreatorsManageArgsSchema);
export const POE2_ECON_ARBITRAGE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2EconArbitrageArgsSchema);
export const POE2_ENTITY_INPUT_SCHEMA = zodToMcpInputSchema(Poe2EntityArgsSchema);
export const POE2_EXPLAIN_CALC_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ExplainCalcArgsSchema);
export const POE2_EXPLAIN_MECHANIC_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ExplainMechanicArgsSchema);
export const POE2_FARMING_KIT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2FarmingKitArgsSchema);
export const POE2_FARMING_STRATEGY_INPUT_SCHEMA = zodToMcpInputSchema(Poe2FarmingStrategyArgsSchema);
export const POE2_FILTER_AUDIT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2FilterAuditArgsSchema);
export const POE2_FILTER_GENERATE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2FilterGenerateArgsSchema);
export const POE2_FILTER_PATCH_INPUT_SCHEMA = zodToMcpInputSchema(Poe2FilterPatchArgsSchema);
export const POE2_FILTER_RESTYLE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2FilterRestyleArgsSchema);
export const POE2_HYPE_SCAN_INPUT_SCHEMA = zodToMcpInputSchema(Poe2HypeScanArgsSchema);
export const POE2_IMPORT_BUILD_FILE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ImportBuildFileArgsSchema);
export const POE2_JEWEL_RECOMMEND_INPUT_SCHEMA = zodToMcpInputSchema(Poe2JewelRecommendArgsSchema);
export const POE2_MAP_CLEAR_INPUT_SCHEMA = zodToMcpInputSchema(Poe2MapClearArgsSchema);
export const POE2_MEMORY_INPUT_SCHEMA = zodToMcpInputSchema(Poe2MemoryArgsSchema);
export const POE2_META_LIVE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2MetaLiveArgsSchema);
export const POE2_META_SNAPSHOT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2MetaSnapshotArgsSchema);
export const POE2_MOD_POOL_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ModPoolArgsSchema);
export const POE2_MODULE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ModuleArgsSchema);
export const POE2_NINJA_BUILDS_INPUT_SCHEMA = zodToMcpInputSchema(Poe2NinjaBuildsArgsSchema);
export const POE2_PARSE_ITEM_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ParseItemArgsSchema);
export const POE2_POB_AUDIT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobAuditArgsSchema);
export const POE2_POB_COMPARE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobCompareArgsSchema);
export const POE2_POB_DIFF_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobDiffArgsSchema);
export const POE2_POB_FIX_GAPS_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobFixGapsArgsSchema);
export const POE2_POB_MUTATE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobMutateArgsSchema);
export const POE2_POB_PATCH_IMPACT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobPatchImpactArgsSchema);
export const POE2_POB_PEER_DIFF_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobPeerDiffArgsSchema);
export const POE2_POB_ROADMAP_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobRoadmapArgsSchema);
export const POE2_POB_SPIRIT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobSpiritArgsSchema);
export const POE2_POB_SUPPORTS_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobSupportsArgsSchema);
export const POE2_POB_TREE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobTreeArgsSchema);
export const POE2_POB_TREE_BUILD_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobTreeBuildArgsSchema);
export const POE2_POB_TREE_NEXT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobTreeNextArgsSchema);
export const POE2_POB_WEIGHTS_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobWeightsArgsSchema);
export const POE2_PRICE_BATCH_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PriceBatchArgsSchema);
export const POE2_PRICE_ITEM_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PriceItemArgsSchema);
export const POE2_PRICES_LIVE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PricesLiveArgsSchema);
export const POE2_PROFIT_CRAFT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ProfitCraftArgsSchema);
export const POE2_REGEX_INPUT_SCHEMA = zodToMcpInputSchema(Poe2RegexArgsSchema);
export const POE2_REPORT_OUTCOME_INPUT_SCHEMA = zodToMcpInputSchema(Poe2ReportOutcomeArgsSchema);
export const POE2_RUNE_COMPARE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2RuneCompareArgsSchema);
export const POE2_SEARCH_KNOWLEDGE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2SearchKnowledgeArgsSchema);
export const POE2_SUBMIT_FEEDBACK_INPUT_SCHEMA = zodToMcpInputSchema(Poe2SubmitFeedbackArgsSchema);
export const POE2_TRADE_BASES_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeBasesArgsSchema);
export const POE2_TRADE_CRAFT_FIX_SNIPE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeCraftFixSnipeArgsSchema);
export const POE2_TRADE_CRAFT_SNIPE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeCraftSnipeArgsSchema);
export const POE2_TRADE_EXCHANGE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeExchangeArgsSchema);
export const POE2_TRADE_JOINT_CART_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeJointCartArgsSchema);
export const POE2_TRADE_SEARCH_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeSearchArgsSchema);
export const POE2_TRADE_SEMI_FINISHED_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeSemiFinishedArgsSchema);
export const POE2_TRADE_UPGRADE_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeUpgradeArgsSchema);
export const POE2_TRADE_UPGRADE_SEARCH_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeUpgradeSearchArgsSchema);
export const POE2_TRADE_URL_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeUrlArgsSchema);
export const POE2_UPGRADE_EFFICIENCY_INPUT_SCHEMA = zodToMcpInputSchema(Poe2UpgradeEfficiencyArgsSchema);
export const POE2_WHATIF_INPUT_SCHEMA = zodToMcpInputSchema(Poe2WhatIfArgsSchema);
