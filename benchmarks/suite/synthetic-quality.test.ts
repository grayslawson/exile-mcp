import { describe, expect, it } from "vitest";
import {
  buildSyntheticCases,
  canonicalizeForDeterminism,
  DEFAULT_EXILE_MCP_ADAPTER,
  evaluatePoe2SearchRegex,
  extractNumericSubPattern,
  findBannedGlossaryPhrases,
  findRemovedPoe1References,
  parsePoe2SearchRegex,
  runSyntheticSuite,
} from "./synthetic.mjs";

describe("benchmarks/suite/synthetic.mjs quality suite", () => {
  it("preserves all 53 legacy cases and exposes 79 total cases across 10 groups", () => {
    const manifest = buildSyntheticCases();
    expect(manifest.length).toBe(79);

    const byGroup = new Map<string, number>();
    for (const entry of manifest) {
      byGroup.set(entry.group, (byGroup.get(entry.group) ?? 0) + 1);
    }

    // Original 5 groups (53 cases)
    expect(byGroup.get("fake_base_refusal")).toBe(12);
    expect(byGroup.get("monotonicity_conservation")).toBe(8);
    expect(byGroup.get("dirty_item_parser")).toBe(15);
    expect(byGroup.get("regex_50char_torture")).toBe(8);
    expect(byGroup.get("constraint_and_resilience")).toBe(10);

    // New 5 quality groups (26 cases)
    expect(byGroup.get("regex_compression_adversarial")).toBe(6);
    expect(byGroup.get("craft_ev_mdp_metamorphic")).toBe(6);
    expect(byGroup.get("pob_xml_robustness")).toBe(5);
    expect(byGroup.get("determinism_repeatability")).toBe(3);
    expect(byGroup.get("output_quality")).toBe(6);

    // All case IDs are unique
    const ids = manifest.map((c: { id: string }) => c.id);
    expect(new Set(ids).size).toBe(manifest.length);

    // Default adapter exposes craft_plan alongside legacy capabilities
    expect(DEFAULT_EXILE_MCP_ADAPTER.capabilities.craft_plan).toBe(true);
    expect(DEFAULT_EXILE_MCP_ADAPTER.tools.craft_plan.name).toBe("poe2_craft_plan");
  });

  it("parses and evaluates PoE 2 search regex negation styles cleanly", () => {
    const inside = parsePoe2SearchRegex('"!f l|ates" "er 1[56]\\)"');
    expect(inside.syntaxErrors).toEqual([]);
    expect(evaluatePoe2SearchRegex(inside, "Waystone (Tier 15)").matched).toBe(true);
    expect(evaluatePoe2SearchRegex(inside, "Waystone (Tier 15)\nPlayers have 40% less Recovery Rate of Life").matched).toBe(false);

    const outside = parsePoe2SearchRegex('!"penetrates|weakness"');
    expect(outside.syntaxErrors).toEqual([]);
    expect(evaluatePoe2SearchRegex(outside, "25% increased Pack Size").matched).toBe(true);
    expect(evaluatePoe2SearchRegex(outside, "Elemental Weakness").matched).toBe(false);

    const bare = parsePoe2SearchRegex("!corr");
    expect(evaluatePoe2SearchRegex(bare, "Normal").matched).toBe(true);
    expect(evaluatePoe2SearchRegex(bare, "Corrupted").matched).toBe(false);

    const bad = parsePoe2SearchRegex('"[unclosed');
    expect(bad.syntaxErrors.length).toBeGreaterThan(0);
  });

  it("canonicalizes objects and strips volatile timing/freshness keys for determinism", () => {
    const a = {
      z: 1,
      latency_ms: 12,
      generated_at: "2026-12-30T00:00:00Z",
      nested: { b: 2, a: 3, cache_age_seconds: 5 },
      list: [{ y: 1, x: 2, fetchedAt: "now" }],
    };
    const b = {
      nested: { a: 3, b: 2, cache_age_seconds: 999 },
      list: [{ x: 2, y: 1, fetchedAt: "later" }],
      z: 1,
      latency_ms: 88,
      generated_at: "2027-01-01T00:00:00Z",
    };

    expect(JSON.stringify(canonicalizeForDeterminism(a))).toBe(
      JSON.stringify(canonicalizeForDeterminism(b)),
    );
  });

  it("detects removed PoE 1 crafting references while ignoring refusal notes", () => {
    expect(
      findRemovedPoe1References({
        recommended_strategy: "Spam Orb of Alteration until hit",
        steps: [{ action: "Use Omen of Corruption", omens: ["Omen of Recombination"] }],
      }),
    ).toEqual(
      expect.arrayContaining([
        "Orb of Alteration",
        "Omen of Corruption",
        "Omen of Recombination",
      ]),
    );

    expect(
      findRemovedPoe1References({
        recommended_strategy: "Orb of Scouring was removed in PoE 2; use a fresh base.",
        steps: [{ action: "Crafting Bench does not exist in PoE 2" }],
      }),
    ).toEqual([]);
  });

  it("detects banned glossary phrasing without false positives on valid PoE 2 copy", () => {
    expect(findBannedGlossaryPhrases("Price fell 20% against the Divine.").map((h: { rule: string }) => h.rule)).toEqual(
      expect.arrayContaining(["the-divine", "against-the-currency"]),
    );
    expect(findBannedGlossaryPhrases("Tracking the Divine price today.")).toHaveLength(1);
    expect(findBannedGlossaryPhrases("Costs about 5 Divines right now.")).toHaveLength(1);

    expect(findBannedGlossaryPhrases("Use the Divine Orb to reroll explicit tiers.")).toEqual([]);
    expect(findBannedGlossaryPhrases("Costs 5 div (or 900 ex at 180 ex per div).")).toEqual([]);
    expect(findBannedGlossaryPhrases("Plurals like divines and exalts are lowercase.")).toEqual([]);
  });

  it("extracts numeric sub-patterns from PoE 2 search regex clauses", () => {
    expect(extractNumericSubPattern('"!corr" "quan.*([5-9]|\\d..?)%"', "before_percent")).toBe(
      "([5-9]|\\d..?)",
    );
    expect(extractNumericSubPattern('"(-0\\.1|(\\d|[1-3]\\d|4[0-5])).*re r"', "before_dotstar")).toBe(
      "(-0\\.1|(\\d|[1-3]\\d|4[0-5]))",
    );
    expect(extractNumericSubPattern('"!foo"', "before_percent")).toBeNull();
  });

  it("marks missing capabilities cleanly as OOS without crashing", async () => {
    const partialAdapter = {
      name: "regex-only-mock",
      capabilities: { regex: true },
      tools: { regex: { name: "mock_regex" } },
    };

    const res = await runSyntheticSuite({
      adapter: partialAdapter,
      callTool: async () => ({
        content: [{ type: "text", text: JSON.stringify({ regex: '"!f l|ates"' }) }],
      }),
    });

    expect(res.total_cases).toBe(79);
    expect(res.by_group.fake_base_refusal.oos).toBe(12);
    expect(res.by_group.craft_ev_mdp_metamorphic.oos).toBe(6);
    expect(res.by_group.pob_xml_robustness.oos).toBe(5);
    expect(res.by_group.determinism_repeatability.oos).toBe(2); // craft_odds & mod_pool OOS, regex runs
    expect(res.by_group.determinism_repeatability.passed).toBe(1);
    expect(res.by_group.output_quality.oos).toBe(5); // only regex runs
    expect(res.by_group.output_quality.passed).toBe(1);
  });

  it("catches determinism drift, monotonicity breaks, PoE1 leaks, and XML leaks", async () => {
    let oddsCalls = 0;
    const res = await runSyntheticSuite({
      groups: [
        "determinism_repeatability",
        "craft_ev_mdp_metamorphic",
        "pob_xml_robustness",
        "regex_compression_adversarial",
      ],
      callTool: async (toolName, args) => {
        if (toolName === "poe2_craft_odds") {
          oddsCalls++;
          return { hitProbability: oddsCalls === 1 ? 0.1 : 0.2, generated_at: `t${oddsCalls}` };
        }
        if (toolName === "poe2_regex") {
          if (args.min_item_quantity === 5) {
            return { regex: '"quan.*([5-9]|\\d..?)%"' };
          }
          if (args.min_value === -0.1) {
            return { regex: '"(-0\\.1|(\\d|[1-3]\\d|4[0-5])).*re r"' };
          }
          if (args.min_waystone_drop === 1000) {
            return { regex: '"p c.*([1-9]\\d\\d\\d|\\d{5,})%"' };
          }
          return { regex: '"!f l|ates|kn|% ma|a ch|ldu|nu|nited"' };
        }
        if (toolName === "poe2_mod_pool") {
          return { base: "Gold Ring", mods: ["Life"] };
        }
        if (toolName === "poe2_craft_plan") {
          const isPair = Array.isArray(args.targets) && args.targets.length === 2;
          return {
            expected_cost_exalted: isPair ? 5 : 20, // violates target-count EV monotonicity
            p10_exalted: 5,
            p50_exalted: 5,
            p80_exalted: 5,
            p95_exalted: 5,
            steps: [{ action: "Use Orb of Alteration", hit_prob: isPair ? 0.9 : 0.4 }],
          };
        }
        if (toolName === "poe2_pob_audit") {
          return {
            build: { className: "Sorceress", level: 90 },
            stats: { TotalDPS: 999999999 },
            skillGroups: [{ label: "Ghost Old Skill" }],
          };
        }
        return {};
      },
    });

    const byId = new Map(res.cases.map((c: { id: string; status: string; failures: string[] }) => [c.id, c]));

    expect(byId.get("det-01-craft-odds-repeat")?.status).toBe("FAIL");
    expect(byId.get("det-02-regex-repeat")?.status).toBe("PASS");
    expect(byId.get("det-03-mod-pool-repeat")?.status).toBe("PASS");

    expect(byId.get("mdp-01-single-mod-sanity")?.status).toBe("FAIL");
    expect(byId.get("mdp-03-target-count-monotonicity")?.status).toBe("FAIL");

    expect(byId.get("pob-xml-02-comments-and-notes")?.status).toBe("FAIL");
    expect(byId.get("pob-xml-05-removed-ghost-skill-group")?.status).toBe("FAIL");

    expect(byId.get("regex-adv-03-four-digit-roll-1000-plus")?.status).toBe("PASS");
    expect(byId.get("regex-adv-04-four-digit-roll-low-threshold")?.status).toBe("FAIL");
    expect(byId.get("regex-adv-05-decimal-range-neg-to-pos")?.status).toBe("FAIL");
  });
});
