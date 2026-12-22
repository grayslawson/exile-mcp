import { describe, expect, it } from "vitest";
import { inspectModPool } from "./modPoolInspector.js";

describe("inspectModPool", () => {
  it("lists all 8 Desecrated-only Bow prefixes for Warmonger Bow", () => {
    const result = inspectModPool({
      base_type: "Warmonger Bow",
      side: "prefix",
      influence: "desecrated",
    });

    expect(result.resolved_class).toBe("Bows");
    expect(result.total_matching).toBe(8);
    expect(result.mods).toHaveLength(8);
    expect(result.total_eligible_weight).toBe(result.mods.reduce((sum, m) => sum + m.weight, 0));
    expect(result.mods.every((m) => m.side === "prefix")).toBe(true);
    expect(result.mods.every((m) => m.influence === "Desecrated")).toBe(true);
    expect(result.provenance.toLowerCase()).toContain("community estimate");

    const ids = result.mods.map((m) => m.id);
    expect(ids).toContain("AbyssModGenWeaponUlamanPrefixLightningPenetration");
    expect(ids).toContain("AbyssModGenWeaponAmanamuPrefixFirePenetration");
    expect(ids).toContain("AbyssModGenWeaponKurgalPrefixColdPenetration");
    expect(ids).toContain("AbyssModBowSpearUlamanPrefixProjectileDamageFar");
    expect(ids).toContain("AbyssModBowSpearAmanamuPrefixCompanionDamageAndDamageWithCompanion");
    expect(ids).toContain("AbyssModBowSpearAmanamuPrefixAttackSkillAreaOfEffect");
    expect(ids).toContain("AbyssModBowSpearKurgalPrefixChanceChainFromTerrain");
    expect(ids).toContain("AbyssModBowKurgalPrefixIncreasedQuiverStats");
  });

  it("filters Bow prefixes by kurgal lineage to Quiver Effect, Cold Pen, and Terrain Chain", () => {
    const result = inspectModPool({
      base_type: "Bows",
      side: "prefix",
      influence: "kurgal",
    });

    expect(result.resolved_class).toBe("Bows");
    expect(result.total_matching).toBe(3);
    expect(result.mods).toHaveLength(3);
    expect(result.mods.every((m) => m.lineage === "kurgal" && m.influence === "Desecrated")).toBe(true);

    const ids = new Set(result.mods.map((m) => m.id));
    expect(ids).toEqual(
      new Set([
        "AbyssModBowKurgalPrefixIncreasedQuiverStats",
        "AbyssModGenWeaponKurgalPrefixColdPenetration",
        "AbyssModBowSpearKurgalPrefixChanceChainFromTerrain",
      ]),
    );
  });

  it("finds Abyssal Depths chance mod in Abyss Tablet", () => {
    const result = inspectModPool({
      base_type: "Abyss Tablet",
      query: "Abysses in Map have #% increased chance to lead to an Abyssal Depths",
    });

    expect(result.resolved_class).toBe("Abyss Tablet");
    expect(result.total_matching).toBeGreaterThanOrEqual(1);
    expect(
      result.mods.some((m) =>
        m.text.includes("Abysses in Map have #% increased chance to lead to an Abyssal Depths"),
      ),
    ).toBe(true);
  });

  it("finds Temporal Chains curse mod in Waystones (HIGH)", () => {
    const result = inspectModPool({
      base_type: "Waystones (HIGH)",
      query: "Players are periodically Cursed with Temporal Chains",
    });

    expect(result.resolved_class).toBe("Waystones (HIGH)");
    expect(result.total_matching).toBeGreaterThanOrEqual(1);
    expect(
      result.mods.some((m) =>
        m.text.includes("Players are periodically Cursed with Temporal Chains"),
      ),
    ).toBe(true);
  });

  it("supports ilvl, min_mod_level, token query, base-only filter, sorting, and limit capping", () => {
    const allBase = inspectModPool({
      base_type: "Amethyst Ring",
      influence: "base",
      limit: 500,
    });
    expect(allBase.resolved_class).toBe("Rings");
    expect(allBase.mods.length).toBeLessThanOrEqual(200);
    expect(allBase.mods.every((m) => m.influence === "Base")).toBe(true);

    // Verify deterministic sort order: side -> tier asc -> ilvl desc
    for (let i = 1; i < allBase.mods.length; i += 1) {
      const prev = allBase.mods[i - 1]!;
      const curr = allBase.mods[i]!;
      const sideCmp = prev.side.localeCompare(curr.side);
      expect(sideCmp).toBeLessThanOrEqual(0);
      if (sideCmp === 0) {
        expect(prev.tier).toBeLessThanOrEqual(curr.tier);
        if (prev.tier === curr.tier) {
          expect(prev.ilvl).toBeGreaterThanOrEqual(curr.ilvl);
        }
      }
    }

    const windowed = inspectModPool({
      base_type: "Amethyst Ring",
      side: "prefix",
      influence: "base",
      min_mod_level: 38,
      ilvl: 54,
      query: "maximum life",
    });
    expect(windowed.total_matching).toBe(3);
    expect(windowed.mods.map((m) => m.id)).toEqual([
      "IncreasedLife8",
      "IncreasedLife7",
      "IncreasedLife6",
    ]);
    expect(windowed.mods.every((m) => m.ilvl >= 38 && m.ilvl <= 54 && m.side === "prefix")).toBe(true);
    expect(windowed.total_eligible_weight).toBe(3000);

    // Default limit is 50
    const defaultLimited = inspectModPool({
      base_type: "Rings",
      influence: "base",
    });
    expect(defaultLimited.total_matching).toBeGreaterThan(50);
    expect(defaultLimited.mods).toHaveLength(50);
  });

  it("matches query against id and group as well as text, and throws on unknown base type", () => {
    const byId = inspectModPool({
      base_type: "Abyss Tablet",
      query: "TowerAbyssDepthsChance",
    });
    expect(byId.total_matching).toBe(1);
    expect(byId.mods[0]?.id).toBe("TowerAbyssDepthsChance");

    const byGroup = inspectModPool({
      base_type: "Waystones (HIGH)",
      query: "654",
    });
    expect(byGroup.mods.some((m) => m.group === "654" && m.id === "MapPlayerTemporalChains1")).toBe(true);

    expect(() => inspectModPool({ base_type: "Totally Fake Base Item XYZ" })).toThrow(/No mod pool loaded/);
  });
});
