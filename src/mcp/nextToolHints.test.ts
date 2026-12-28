import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  computeNextToolHints,
  formatNextToolHints,
  NEXT_TOOL_HINT_RULES,
} from "./nextToolHints.js";
import { EXILE_MCP_TOOLS } from "./server.js";

describe("nextToolHints", () => {
  it("covers every poe2_* tool exposed by EXILE_MCP_TOOLS", () => {
    const poe2Tools = EXILE_MCP_TOOLS.map((t) => t.name).filter((n) => n.startsWith("poe2_"));
    const missing = poe2Tools.filter((name) => !(name in NEXT_TOOL_HINT_RULES));
    expect(missing).toEqual([]);
  });

  it("only references valid tools, never self-loops, and passes glossary checks", () => {
    const known = new Set([...EXILE_MCP_TOOLS.map((t) => t.name), "poe2_module"]);
    for (const [tool, rule] of Object.entries(NEXT_TOOL_HINT_RULES)) {
      expect(known.has(tool), `unknown rule key: ${tool}`).toBe(true);
      for (const hint of [...(rule.emptyHints ?? []), ...(rule.errorHints ?? [])]) {
        expect(known.has(hint.tool), `${tool} references unknown tool ${hint.tool}`).toBe(true);
        expect(hint.tool, `${tool} self-loops`).not.toBe(tool);
        expect(hint.hint.trim().length, `${tool} -> ${hint.tool} empty hint`).toBeGreaterThan(3);
        expect(
          checkPoe2Copy(hint.hint),
          `${tool} -> ${hint.tool} hint failed checkPoe2Copy(): ${hint.hint}`,
        ).toEqual({ ok: true, issues: [] });
      }
    }
  });

  it("emits empty-result and error hints for newly added and high-traffic tools", () => {
    expect(
      computeNextToolHints("poe2_boss_readiness", { verdict: "unknown" }).map((h) => h.tool),
    ).toEqual(["poe2_pob_audit", "poe2_boss_ev"]);
    expect(computeNextToolHints("poe2_boss_readiness", { verdict: "ready" })).toEqual([]);
    expect(
      computeNextToolHints("poe2_boss_readiness", {}, { isError: true, errorText: "bad boss" }).map((h) => h.tool),
    ).toEqual(["poe2_boss_ev", "poe2_pob_audit"]);

    expect(
      computeNextToolHints("poe2_jewel_recommend", { recommendations: [] }).map((h) => h.tool),
    ).toEqual(["poe2_pob_audit", "poe2_whatif"]);
    expect(
      computeNextToolHints("poe2_jewel_recommend", { recommendations: [{ name: "Ruby" }] }),
    ).toEqual([]);
    expect(
      computeNextToolHints("poe2_jewel_recommend", {}, { isError: true, errorText: "boom" }).map((h) => h.tool),
    ).toEqual(["poe2_pob_audit", "poe2_trade_url"]);

    expect(
      computeNextToolHints("poe2_client_log", { parsed: 0, events: [] }).map((h) => h.tool),
    ).toEqual(["poe2_memory", "poe2_pob_audit"]);
    expect(
      computeNextToolHints("poe2_client_log", { parsed: 2, events: [{ type: "zone" }] }),
    ).toEqual([]);
    expect(
      computeNextToolHints("poe2_client_log", {}, { isError: true, errorText: "ENOENT" }).map((h) => h.tool),
    ).toEqual(["poe2_memory", "poe2_module"]);

    expect(
      computeNextToolHints("poe2_entity", {}, { isError: true, errorText: "No matching entity" }).map((h) => h.tool),
    ).toEqual(["poe2_search_knowledge", "poe2_mod_pool"]);

    for (const tool of [
      "poe2_pob_spirit",
      "poe2_pob_supports",
      "poe2_anoint_plan",
      "poe2_pob_compare",
      "poe2_pob_roadmap",
      "poe2_pob_patch_impact",
      "poe2_trade_joint_cart",
      "poe2_trade_semi_finished",
      "poe2_hype_scan",
      "poe2_commander_plan",
      "poe2_craft_validate",
    ]) {
      expect(
        computeNextToolHints(tool, {}, { isError: true, errorText: "failure" }).length,
        `${tool} missing error hints`,
      ).toBeGreaterThan(0);
    }

    expect(
      computeNextToolHints("poe2_pob_weights", {}, { isError: true, errorText: "invalid input" }),
    ).toEqual([]);
    expect(
      computeNextToolHints("poe2_pob_weights", {}, { isError: true, errorText: "POB_ENGINE_URL not configured" }).map(
        (h) => h.tool,
      ),
    ).toEqual(["poe2_pob_audit", "poe2_trade_upgrade"]);

    expect(
      computeNextToolHints("poe2_trade_joint_cart", { carts: [] }).map((h) => h.tool),
    ).toEqual(["poe2_trade_upgrade", "poe2_trade_url"]);
    expect(
      computeNextToolHints("poe2_trade_semi_finished", { ranked: [] }).map((h) => h.tool),
    ).toEqual(["poe2_trade_bases", "poe2_craft_plan"]);
  });

  it("handles unknown tool fallback, existing next_tools suppression, and formatting", () => {
    expect(
      computeNextToolHints("poe2_nonexistent", {}, { isError: true, errorText: "Unknown tool: poe2_nonexistent" }),
    ).toEqual([{ tool: "poe2_module", hint: "list or search available tools" }]);

    expect(
      computeNextToolHints("poe2_boss_readiness", {
        verdict: "unknown",
        next_tools: [{ tool: "poe2_pob_audit", hint: "already provided" }],
      }),
    ).toEqual([]);

    expect(
      formatNextToolHints([
        { tool: "poe2_pob_audit", hint: "audit first" },
        { tool: "poe2_boss_ev", hint: "boss EV" },
      ]),
    ).toBe("Next: poe2_pob_audit (audit first); poe2_boss_ev (boss EV)");
  });

  it("emits poe2_client_log hints for deaths, deathsPerMap, and suggested_profile_patch", () => {
    const deathHints = computeNextToolHints("poe2_client_log", {
      parsed: 2,
      events: [{ kind: "death" }],
      state: { deaths: 1, deathsPerMap: 0 },
    });
    expect(deathHints.map((h) => h.tool)).toEqual(["poe2_map_clear", "poe2_pob_audit"]);

    const patchHints = computeNextToolHints("poe2_client_log", {
      parsed: 2,
      events: [{ kind: "level_up" }],
      state: { deaths: 0, deathsPerMap: 1 },
      suggested_profile_patch: { character_name: "Exile", level: 90 },
    });
    expect(patchHints.map((h) => h.tool)).toEqual(["poe2_map_clear", "poe2_pob_audit", "poe2_memory"]);

    const profileOnly = computeNextToolHints("poe2_client_log", {
      parsed: 1,
      events: [{ kind: "level_up" }],
      state: { deaths: 0, deathsPerMap: 0 },
      suggested_profile_patch: { character_name: "Exile", level: 90 },
    });
    expect(profileOnly.map((h) => h.tool)).toEqual(["poe2_memory"]);

    for (const h of patchHints) {
      expect(checkPoe2Copy(h.hint)).toEqual({ ok: true, issues: [] });
    }
  });
});
