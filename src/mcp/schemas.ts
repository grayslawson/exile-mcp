import { compactAnnotations } from "./profile.js";
import { MCP_TASKS_EXTENSION_ID } from "./tasks.js";
import { TOOL_GUIDE_RESOURCE_URI } from "./toolNotes.js";
import { MCP_APP_MIME_TYPE, MCP_UI_RESOURCES } from "./uiCards.js";

export interface McpToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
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

export const TRADE2_MAP_AND_MOD_SCHEMA_PROPERTIES = {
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
        domain: { type: "string", enum: ["waystone", "vendor", "tablet", "relic", "stash", "item", "jewel"], description: "Domain" },
        archetypes: { type: "array", items: { type: "string" }, description: "Archetypes" },
        include: { type: "array", items: { type: "string" }, description: "Include terms" },
        exclude: { type: "array", items: { type: "string" }, description: "Exclude terms" },
        max_chars: { type: "integer", description: "Char limit" },
        options: { type: "object", description: "Extra options" },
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
        lever: { type: "string", description: "Orb/lever" },
        omen: { type: "string", description: "Omen name(s)" },
        options: { type: "object", description: "Extra options" },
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
        base: { type: "string", description: "Base" },
        ilvl: { type: "integer", description: "Item level" },
        targets: { type: "array", items: { type: "string" }, description: "Targets" },
        buy_exalted: { type: "number", description: "Buy price (ex)" },
        include_forgemarks: { type: "boolean", description: "Provisional Forgemarks (Castle Treasury Reforging)" },
        serle_triumph: { type: "boolean", description: "Serle's Triumph" },
        astrid_creativity: { type: "boolean", description: "Astrid's Creativity" },
        fractured_mods: { type: "array", items: { type: "string" }, description: "Fractured mods" },
        quality: { type: "number", description: "Quality%" },
        partial_hit_resale_ex: { type: "number", description: "Resale (ex)" },
        options: { type: "object", description: "Extra options" },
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
        item_text: { type: "string", description: "Item text" },
        targets: { type: "array", items: { type: "string" }, description: "Targets" },
        buy_exalted: { type: "number", description: "Buy price (ex)" },
        options: { type: "object", description: "Extra options" },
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
        item_text: { type: "string", description: "Item text" },
        targets: { type: "array", items: { type: "string" }, description: "Targets" },
        options: { type: "object", description: "Extra options" },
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
        item_text: { type: "string", description: "Item text" },
        item: {
          type: "object",
          description: "Structured item",
          properties: {
            itemClass: { type: "string", description: "Class" },
            baseType: { type: "string", description: "Base" },
            ilvl: { type: "integer", description: "Item level" },
            rarity: { type: "string", description: "Rarity" },
            mods: { type: "array", items: { type: "object", description: "Mod" }, description: "Mods" },
          },
        },
        steps: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object" }] }, description: "Steps" },
        keep: { type: "array", items: { type: "string" }, description: "Keep mods" },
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
        include_slot_impact: { type: "boolean", description: "Include if_removed slot deltas" },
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
            description: "Candidate",
          },
        },
        active_weapon_set: {
          type: "integer",
          enum: [1, 2],
          description: "Active weapon set",
        },
        main_skill: {
          type: ["string", "integer"],
          description: "Main skill",
        },
        options: { type: "object", description: "Extra options" },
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
        compare_specs: { type: "boolean", description: "Diff multi-spec progression" },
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
        max_distance: { type: "integer", minimum: 1, maximum: 10, description: "Max distance" },
        focus: { type: "string", enum: ["balanced", "dps", "ehp", "jewel"], description: "Focus" },
        mode: { type: "string", enum: ["allocate", "respec", "both"], description: "Allocate or respec mode" },
        metric: {
          type: "string",
          enum: ["dps", "ehp", "life", "es", "phys_max_hit", "ele_max_hit", "dot_dps", "bleed_dps", "ignite_dps", "poison_dps", "crit", "block", "move_speed"],
          description: "Target ranking metric",
        },
        limit: { type: "integer", minimum: 1, maximum: 40, description: "Max results" },
        render_svg: { type: "boolean", description: "Return SVG" },
        svg_mode: { type: "string", enum: ["cluster", "overview"], description: "SVG style" },
        svg_out_path: { type: "string", description: "SVG output path" },
        options: { type: "object", description: "Extra options" },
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
        notable: { type: "string", description: "Notable name" },
        league: { type: "string", description: "League" },
        focus: { type: "string", enum: ["balanced", "dps", "ehp"], description: "Focus" },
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
        slot: { type: "string", description: "Slot" },
        league: { type: "string", description: "League" },
        execute: { type: "boolean", description: "Run live call" },
        options: { type: "object", description: "Extra options" },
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
        slots: { type: "array", items: { type: "string" }, description: "Slots" },
        budget_div: { type: "number", description: "Budget (div)" },
        league: { type: "string", description: "League" },
        goal: { type: "string", enum: ["balanced", "bossing", "mapping", "mf_rarity"], description: "Goal" },
        objective_weights: { type: "object", description: "Goal weights" },
        include_craft_comparison: { type: "boolean", description: "Craft vs buy" },
        execute: { type: "boolean", description: "Run live call" },
        options: { type: "object", description: "Extra options" },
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
        rank_swaps: { type: "boolean", description: "Rank single-slot swaps" },
        goal: { type: "string", enum: ["dps", "ehp", "life", "balanced"], description: "Swap ranking goal" },
        max_swaps: { type: "integer", description: "Max swaps to evaluate" },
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
        character: { type: "object", description: "Character" },
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        assume_quest_rewards: { type: "boolean", description: "Assume quest rewards" },
        record_outcome: { type: "object", description: "Log boss outcome" },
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
        stage: { type: "string", description: "Stage" },
        budget: { type: "string", description: "Budget tier" },
        budget_div: { type: "number", description: "Budget (div)" },
        options: { type: "object", description: "Extra options" },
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
        max_price: { type: "string", description: "Max price" },
        stats: { type: "array", description: "AND stat filters", items: { type: "object", description: "Stat filter" } },
        map_filters: { type: "object", description: "Map/gem/misc filters" },
        filters: { type: "object", description: "Extra Trade2 filters" },
        timeless_seeds: { type: "object", description: "Chunked timeless jewel seeds (jewel, leader, seeds, chunk_size)" },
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
        category: { type: "string", description: "Category" },
        rarity: { type: "string", description: "Rarity" },
        min_ilvl: { type: "integer", description: "Min ilvl" },
        max_price: { type: "string", description: "Max price" },
        limit: { type: "integer", description: "Max results" },
        stats: { type: "array", description: "AND stat filters", items: { type: "object", description: "Stat filter" } },
        map_filters: { type: "object", description: "Map/gem/misc filters" },
        filters: { type: "object", description: "Extra Trade2 filters" },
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
        slot: { type: "string", description: "Slot" },
        min_ilvl: { type: "integer", description: "Min ilvl" },
        target_mods: { type: "array", items: { type: "string" }, description: "Target mods" },
        max_price: { type: "string", description: "Max price" },
        execute: { type: "boolean", description: "Run live call" },
        filters: { type: "object", description: "Extra Trade2 filters" },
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
        slot: { type: "string", description: "Slot" },
        keeper_mods: { type: "array", description: "Keeper mods", items: { type: "object", description: "Mod filter" } },
        max_price: { type: "string", description: "Max price" },
        execute: { type: "boolean", description: "Run live call" },
        filters: { type: "object", description: "Extra Trade2 filters" },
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
        slot: { type: "string", description: "Slot" },
        fix_method: { type: "string", enum: ["forgemark", "bloodvial", "any"], description: "Repair method" },
        keeper_mods: { type: "array", description: "Keeper mods", items: { type: "object", description: "Mod filter" } },
        max_price: { type: "string", description: "Max price" },
        execute: { type: "boolean", description: "Run live call" },
        filters: { type: "object", description: "Extra Trade2 filters" },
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
        league: { type: "string", description: "League" },
        execute: { type: "boolean", description: "Run live call" },
        options: { type: "object", description: "Extra options" },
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
          description: "Slot",
        },
        league: { type: "string", description: "League" },
        budget_div: { type: "number", description: "Budget (div)" },
        character: { type: "object", description: "Character" },
        current_item: { type: ["string", "object"], description: "Equipped item" },
        base_type: { type: "string", description: "Base type" },
        preferences: { type: "object", description: "Filter opts (min_rarity, min_move_speed, dry_run)" },
        filters: { type: "object", description: "Extra Trade2 filters" },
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
        league: { type: "string", description: "League" },
        ascendancy: { type: "string", description: "Ascendancy" },
        skill: { type: "string", description: "Main skill" },
        limit: { type: "integer", description: "Max results" },
        options: { type: "object", description: "Extra options" },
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
        historic_jewel: { type: "object", description: "Solve Heroic Tragedy or Undying Hate seeds for a socket" },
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
        slot: { type: "string", description: "Slot" },
        budget_div: { type: "number", description: "Budget (div)" },
        max_price: { type: "string", description: "Max price" },
        league: { type: "string", description: "League" },
        execute: { type: "boolean", description: "Run live call" },
        filters: { type: "object", description: "Extra Trade2 filters" },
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
        quotes: { type: "array", description: "Bid/ask quotes", items: { type: "object", description: "Quote" } },
        min_spread_pct: { type: "number", description: "Min spread%" },
        limit: { type: "integer", description: "Max results" },
        options: { type: "object", description: "Extra options" },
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
        input_cost_ex: { type: "number", description: "Input cost (ex)" },
        options: { type: "object", description: "Extra options" },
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
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        budget_div: { type: "number", description: "Budget (div)" },
        goal: { type: "string", enum: ["balanced", "bossing", "mapping", "mf_rarity"], description: "Goal" },
        objective_weights: { type: "object", description: "Goal weights" },
        options: { type: "object", description: "Extra options" },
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
        filter_text: { type: "string", description: ".filter text/path" },
        unhide_basetypes: { type: "array", items: { type: "string" }, description: "BaseTypes to unhide" },
        options: { type: "object", description: "Extra options" },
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
      "Manage local PoE2 player profile, notes, crafts, upgrades, and build constraints.",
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
            "set_constraints",
            "get_constraints",
            "clear_constraints",
          ],
          description: "Action",
        },
        payload: { type: "object", description: "Action fields" },
        character: { type: "string", description: "Character" },
        confirm: { type: "boolean", description: "Confirm" },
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
        preset: { type: "string", enum: ["sleeper", "dps", "tanky", "fast"], description: "Preset" },
        limit: { type: "integer", description: "Max results" },
        options: { type: "object", description: "Extra options" },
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
        build: { type: "object", description: "Parsed PoB2 build" },
        waystone_text: { type: "string", description: "Waystone text/path" },
        tier: { type: "integer", description: "Waystone tier" },
        mods: { type: "array", items: { type: "string" }, description: "Extra mods" },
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
        candidates_by_slot: { type: "object", description: "Candidates by slot" },
        budget_div: { type: "number", description: "Budget (div)" },
        goal: { type: "string", enum: ["balanced", "dps", "ehp", "mf_rarity"], description: "Goal" },
        options: { type: "object", description: "Extra options" },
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
        finished_listings: { type: "array", description: "Finished listings", items: { type: "object", description: "Listing" } },
        semi_finished_listings: { type: "array", description: "Semi-finished items", items: { type: "object", description: "Listing" } },
        targets: { type: "array", items: { type: "string" }, description: "Target mods" },
        options: { type: "object", description: "Extra options" },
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
        strictness: { type: "string", enum: ["regular", "semi_strict", "strict", "very_strict", "uber_strict"], description: "Strictness" },
        theme: { type: "string", enum: ["obsidian_gold", "arcane_violet", "crimson_iron", "clean_minimal", "colorblind_safe"], description: "Theme" },
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        options: { type: "object", description: "Extra options" },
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
        filter_text: { type: "string", description: ".filter text/path" },
        theme: { type: "string", enum: ["obsidian_gold", "arcane_violet", "crimson_iron", "clean_minimal", "colorblind_safe"], description: "Theme" },
        code_or_xml: { type: "string", description: "PoB2 code/XML/URL/path" },
        options: { type: "object", description: "Extra options" },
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
          description: "Kind",
        },
        query: { type: "string", description: "Query" },
        ilvl: { type: "integer", minimum: 1, description: "Item level" },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Max results" },
        options: { type: "object", description: "Extra options" },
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
  annotations: compactAnnotations(tool.annotations),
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
    uri: "exile-mcp://overlay/tablet-tab",
    name: "Live Tablet Stash Tab Snapshot (GeForce NOW & Local)",
    description: "Latest evaluated Precursor Tablet stash tab snapshot (prices, Alch/Aug/Regal/Exalt verdicts, and Forgemaster's Bench 3-to-1 triple groups with grid coordinates) persisted by the exile-mcp overlay.",
    mimeType: "application/json",
  },
  {
    uri: TOOL_GUIDE_RESOURCE_URI,
    name: "Exile MCP Tool Guide",
    description: "Long-form tool notes and routing guidance moved out of tools/list so every tool description stays under 350 characters.",
    mimeType: "application/json",
  },
  ...MCP_UI_RESOURCES,
] as const;

export const EXILE_MCP_RESOURCE_TEMPLATES = [
  {
    uriTemplate: "exile-mcp://mod-pool/{base}",
    name: "Mod Pool by Base",
    description: "PoE 2 1.0 mod pool weights and tier ilvls for a base item or class",
    mimeType: "application/json",
  },
  {
    uriTemplate: "exile-mcp://entity/{kind}/{query}",
    name: "PoE 2 Entity Lookup",
    description: "Lookup a PoE 2 1.0 gem, unique, notable, ascendancy, boss, or spectre",
    mimeType: "application/json",
  },
  {
    uriTemplate: "exile-mcp://mechanic/{topic}",
    name: "PoE 2 Mechanic Rule Card",
    description: "Authoritative PoE 2 1.0 mechanic rule card and PoE 1 trap guard",
    mimeType: "application/json",
  },
] as const;

export type McpResourceDefinition = (typeof EXILE_MCP_RESOURCES)[number];
export type McpResourceTemplateDefinition = (typeof EXILE_MCP_RESOURCE_TEMPLATES)[number];

export const MCP_LIST_CACHE_TTL_MS = 300_000;
export const MCP_LIST_CACHE_SCOPE = "global" as const;

export const SERVER_CAPABILITIES = {
  tools: {},
  resources: {},
  prompts: {},
  completions: {},
  extensions: {
    [MCP_TASKS_EXTENSION_ID]: {
      list: {},
      cancel: {},
      requests: { tools: { call: {} } },
    },
    "io.modelcontextprotocol/ui": {
      mimeTypes: [MCP_APP_MIME_TYPE],
    },
  },
} as const;

export const SERVER_INSTRUCTIONS =
  "Use exile-mcp for PoE2 1.0 pricing, crafting, PoB2 math, and Trade2 URLs (copy ?q= verbatim). Verify mechanics; if unconfirmed, say it is unverified. Verify-Before-Recommend: check poe2_whatif invariant_regressions and respect poe2_memory active_constraints before tree/gem/gear swaps. Core exposes 68 tools via poe2_module. Call poe2_memory({ action: 'get' }) at start. Mention update_available once. Guides: exile-mcp://rules/anti-hallucination and exile-mcp://tools/guide. Report gaps via poe2_submit_feedback.";

export const COMPLETION_LIMIT = 20;
export const PROMPT_COMPLETION_VALUES: Readonly<Record<string, readonly string[]>> = {
  stage: ["campaign", "early_maps", "mid_maps", "endgame", "pinnacle"],
  budget: ["low", "medium", "high", "mirror"],
  strictness: ["regular", "semi_strict", "strict", "very_strict", "uber_strict"],
  theme: ["dark", "classic", "gold", "high_contrast", "neon"],
};
export const RESOURCE_ENTITY_KINDS: readonly string[] = [
  "gem",
  "unique",
  "notable",
  "ascendancy",
  "boss",
  "spectre",
  "keyword",
  "area",
  "anoint",
];

export function decodeUriSegment(raw: string): string | null {
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return null;
  }
}

export function buildCompletionResult(candidates: readonly string[], rawValue: string) {
  const prefix = rawValue.trim().toLowerCase();
  const seen = new Set<string>();
  const matches: string[] = [];
  for (const item of candidates) {
    if (seen.has(item)) continue;
    seen.add(item);
    if (!prefix || item.toLowerCase().startsWith(prefix)) {
      matches.push(item);
    }
  }
  return {
    completion: {
      values: matches.slice(0, COMPLETION_LIMIT),
      total: matches.length,
      hasMore: matches.length > COMPLETION_LIMIT,
    },
  };
}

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

export type McpPromptDefinition = (typeof EXILE_MCP_PROMPTS)[number];

export const ANTI_HALLUCINATION_MARKDOWN = `# PoE2 1.0 Anti-Hallucination Rules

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

export function renderPrompt(name: string, args: Record<string, unknown>): { description: string; text: string } | null {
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
