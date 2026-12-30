import { z } from "zod";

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

export const BuildConstraintsZodSchema = z.looseObject({
  locked_gems: z
    .array(z.string().describe("Gem name"))
    .optional()
    .describe("Gems that must stay socketed"),
  locked_slots: z
    .array(z.string().describe("Equipment slot"))
    .optional()
    .describe("Gear slots locked from swaps"),
  min_rarity_pct: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Minimum IIR% floor"),
  banned_base_types: z
    .array(z.string().describe("Base type"))
    .optional()
    .describe("Excluded base types"),
  min_armour: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Minimum Armour floor"),
  min_life: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Minimum Life floor"),
  min_ele_overcap_pct: z
    .number()
    .finite()
    .min(0)
    .optional()
    .describe("Min ele res overcap%"),
  never_divine: z
    .array(z.string().describe("Item or slot"))
    .optional()
    .describe("Items excluded from divine orb rolls"),
  notes: z
    .array(z.string().describe("Constraint note"))
    .optional()
    .describe("Constraint notes"),
});

export const Poe2MemoryArgsSchema = z.looseObject({
  action: z.enum(POE2_MEMORY_ACTIONS).describe("Action"),
  payload: z.looseObject({}).optional().describe("Action fields"),
  character: z.string().optional().describe("Character"),
  confirm: z.boolean().optional().describe("Confirm"),
  constraints: BuildConstraintsZodSchema.optional().describe("Build constraints"),
});

const POB_ALIAS_KEYS = ["pob_code", "pob_file", "pob_path", "code"] as const;

export const Poe2PobAuditArgsSchema = z
  .looseObject({
    code_or_xml: z.string().optional().describe("PoB2 code/XML/URL/path"),
    code_or_url: z.string().optional().describe("code_or_xml alias"),
    include_slot_impact: z.boolean().optional().describe("Include if_removed slot deltas"),
  })
  .superRefine((data, ctx) => {
    const rec = data as Record<string, unknown>;
    for (const key of POB_ALIAS_KEYS) {
      if (rec[key] !== undefined && typeof rec[key] !== "string") {
        ctx.addIssue({
          code: "custom",
          path: [key],
          message: `Expected string, received ${typeof rec[key]}`,
        });
      }
    }
  });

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

/**
 * Registry mapping migrated MCP tool names to their runtime Zod v4 schemas.
 */
export const TOOL_ZOD_SCHEMAS: ReadonlyMap<string, z.ZodType> = new Map<string, z.ZodType>([
  ["poe2_memory", Poe2MemoryArgsSchema],
  ["poe2_pob_audit", Poe2PobAuditArgsSchema],
  ["poe2_regex", Poe2RegexArgsSchema],
  ["poe2_trade_search", Poe2TradeSearchArgsSchema],
]);

// Pre-computed JSON Schema objects so `tools/list` has zero per-call overhead.
export const POE2_MEMORY_INPUT_SCHEMA = zodToMcpInputSchema(Poe2MemoryArgsSchema);
export const POE2_POB_AUDIT_INPUT_SCHEMA = zodToMcpInputSchema(Poe2PobAuditArgsSchema);
export const POE2_REGEX_INPUT_SCHEMA = zodToMcpInputSchema(Poe2RegexArgsSchema);
export const POE2_TRADE_SEARCH_INPUT_SCHEMA = zodToMcpInputSchema(Poe2TradeSearchArgsSchema);
