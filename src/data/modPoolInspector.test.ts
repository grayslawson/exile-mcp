import { describe, expect, it } from "vitest";
import { computeCraftOdds } from "../crafting/odds.js";
import { inspectModPool, searchAllModPools } from "./modPoolInspector.js";
import { resolveBundledModPool } from "./pools.js";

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

  it("fails closed for unknown/invented two-word bases while resolving canonical PoE 2 classes and singulars", () => {
    const fakeBases = [
      "Zephyrite Greatsword",
      "Voidforged Ring",
      "Voidforged ES Ring",
      "Chronomancer's Bow",
      "Obsidian Wand",
      "Runic Amulet",
      "Shadowsteel Dagger",
      "Moonlight Focus",
      "Astral Sceptre",
      "Generic Helmet",
    ];
    for (const fake of fakeBases) {
      expect(resolveBundledModPool(fake), `should reject fake base: ${fake}`).toBeNull();
    }

    // Dragonscale Boots IS a genuine base in data/mod-pools-1.0.json.gz
    expect(resolveBundledModPool("Dragonscale Boots")?.itemClass).toBe("Boots (DEX)");

    const canonicalValid = [
      "Gold Ring",
      "Rings",
      "Ring",
      "Two Hand Swords",
      "Bows",
      "Bow",
      "Amulets",
      "Amulet",
      "Wands",
      "Wand",
      "Boots",
      "Body Armours",
      "Helmets",
      "Helmet",
      "Gloves",
      "Belts",
      "Belt",
      "Quivers",
      "Quiver",
      "Shields",
      "Shield",
      "Foci",
      "Focus",
      "Sceptres",
      "Sceptre",
      "Staves",
      "Staff",
      "Daggers",
      "Dagger",
      "Claws",
      "Crossbows",
      "Crossbow",
      "Quarterstaves",
      "Quarterstaff",
      "Spears",
      "Spear",
      "Maces",
      "Axes",
      "Swords",
      "Flails",
      "Bucklers",
      "Talismans",
      "Trap Tools",
      "ES Helmet",
      "EV/ES Boots",
    ];
    for (const valid of canonicalValid) {
      expect(resolveBundledModPool(valid), `should resolve canonical class/base: ${valid}`).not.toBeNull();
    }
  });

  it("rejects out-of-range ilvl values in computeCraftOdds", () => {
    const pool = resolveBundledModPool("Gold Ring")!;
    for (const badIlvl of [0, -5, 101, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect(
        () => computeCraftOdds({ pool, ilvl: badIlvl, target: "maximum Life" }),
        `should reject ilvl=${String(badIlvl)}`,
      ).toThrow(/Invalid item level/);
    }
  });

  it("searches across all bundled mod pools with deduplication and pool annotations", () => {
    const dex = searchAllModPools({ query: "dexterity", side: "suffix", limit: 10 });
    expect(dex.matched_pool_count).toBeGreaterThan(10);
    expect(dex.total_matching).toBeGreaterThanOrEqual(dex.mods.length);
    expect(dex.mods).toHaveLength(10);
    const t1 = dex.mods.find((m) => m.id === "Dexterity8");
    expect(t1).toBeDefined();
    expect(t1?.pool_count).toBeGreaterThan(10);
    expect(t1?.pools.length).toBeLessThanOrEqual(8);
    expect(t1?.base_pool).toBe(t1?.pools[0]);
    expect(dex.mods.every((m) => m.side === "suffix")).toBe(true);

    // No duplicate (side, id, tier, ilvl) keys across the returned list
    const keys = dex.mods.map((m) => `${m.side}|${m.id}|${m.tier}|${m.ilvl}`);
    expect(new Set(keys).size).toBe(keys.length);

    // Pool-specific mod returns only that pool
    const depths = searchAllModPools({ query: "TowerAbyssDepthsChance", limit: 5 });
    expect(depths.matched_pool_count).toBe(1);
    expect(depths.mods[0]?.base_pool).toBe("Abyss Tablet");
    expect(depths.mods[0]?.pool_count).toBe(1);
    expect(depths.mods[0]?.pools).toEqual(["Abyss Tablet"]);

    // Influence filter works cross-pool too (e.g. Runeforged chronomancy)
    const chrono = searchAllModPools({ influence: "chronomancy", query: "duration", limit: 5 });
    expect(chrono.mods.length).toBeGreaterThan(0);
    expect(chrono.mods.every((m) => m.influence === "Chronomancy" && m.required_rune === "Uhtred's Sidereus")).toBe(true);
    expect(chrono.provenance.toLowerCase()).toContain("community estimate");
  });
});
