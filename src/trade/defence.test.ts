import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  baseDefenceProfile,
  baseDefenceValues,
  baseSuitabilityReasons,
  baseTierWarning,
  defenceExclusionFilters,
  defenceRequiredFilters,
  defenceWarning,
  resolveDefenceProfile,
  topEndgameBasesFor,
} from "./defence.js";
import { searchTrade2, type Trade2SearchItem } from "./search.js";
import { searchUpgrades, type UpgradeSearchParams } from "./upgradeSearch.js";
import { findPobUpgrades } from "./toolkit.js";

// No network: every Trade2 call is served from this mock.
vi.mock("./search.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./search.js")>()),
  searchTrade2: vi.fn(),
}));

const listing = (baseType: string, overrides: Partial<Trade2SearchItem> = {}): Trade2SearchItem =>
  ({
    id: `id-${baseType}`,
    price: null,
    name: "",
    baseType,
    ilvl: 80,
    levelReq: 60,
    dps: null,
    pdps: null,
    edps: null,
    es: null,
    evasion: null,
    armour: null,
    sockets: 3,
    quality: 0,
    corrupted: false,
    implicits: [],
    fracturedMods: [],
    explicitMods: ["+60 to maximum Life"],
    desecratedMods: [],
    ...overrides,
  }) as Trade2SearchItem;

const mockedSearch = vi.mocked(searchTrade2);

const character = { level: 85, resists: { fire: 75, cold: 75, lightning: 75, chaos: 0 }, attributes: { str: 50, dex: 120, int: 40 } };

describe("base defence profiles", () => {
  it("derives the profile from the base's defence type", () => {
    expect(baseDefenceProfile("Polished Bracers")).toBe("evasion");
    expect(baseDefenceProfile("Knightly Mitts")).toBe("armour");
    expect(baseDefenceProfile("Steelmail Gauntlets")).toBe("armour_evasion");
    expect(baseDefenceProfile("Gold Circlet")).toBe("es");
    expect(baseDefenceProfile("Solid Mask")).toBe("evasion_es");
  });

  it("returns null for unknown bases and bases without defence", () => {
    expect(baseDefenceProfile("Riveted Mitts")).toBeNull();
    expect(baseDefenceProfile("Golden Hoop")).toBeNull();
    expect(baseDefenceProfile(undefined)).toBeNull();
  });

  it("exposes the base's own defence values", () => {
    expect(baseDefenceValues("Steelmail Gauntlets")).toEqual({ armour: 89, evasion: 81, energy_shield: 0 });
    expect(baseDefenceValues("Gold Circlet")).toEqual({ armour: 0, evasion: 0, energy_shield: 62 });
  });

  it("builds Trade2 exclusion filters for the defences a profile lacks", () => {
    expect(defenceExclusionFilters("evasion")).toEqual({ max_armour: 0, max_es: 0 });
    expect(defenceExclusionFilters("es")).toEqual({ max_armour: 0, max_evasion: 0 });
    expect(defenceExclusionFilters("armour_evasion")).toEqual({ max_es: 0 });
    expect(defenceExclusionFilters(null)).toEqual({});
  });

  it("builds Trade2 required defence filters for every defence type a profile carries", () => {
    expect(defenceRequiredFilters("armour_evasion")).toEqual({ min_armour: 1, min_evasion: 1 });
    expect(defenceRequiredFilters("evasion")).toEqual({ min_evasion: 1 });
    expect(defenceRequiredFilters("es")).toEqual({ min_es: 1 });
    expect(defenceRequiredFilters("armour_evasion_es")).toEqual({ min_armour: 1, min_evasion: 1, min_es: 1 });
    expect(defenceRequiredFilters(null)).toEqual({});
  });

  it("warns on low-tier armour and suboptimal 2H sword bases for endgame characters", () => {
    const lowGloves = baseTierWarning("Runemastered Goldcast Cuffs", 96, "armour_evasion");
    expect(lowGloves).toMatch(/Low-tier base for Lv 96/);
    expect(lowGloves).toMatch(/Blacksteel Gauntlets|Cultist Gauntlets|Commander Gauntlets/);
    expect(baseTierWarning("Blacksteel Gauntlets", 96, "armour_evasion")).toBeNull();
    expect(baseTierWarning("Commander Gauntlets", 96, "armour_evasion")).toBeNull();
    expect(baseTierWarning("Cultist Gauntlets", 96, "armour_evasion")).toBeNull();

    const litheWarn = baseTierWarning("Lithe Blade", 96, null);
    expect(litheWarn).toMatch(/118\.3 base pDPS/);
    expect(litheWarn).toMatch(/Greatsword \(135\.5 pDPS\)/);
    expect(baseTierWarning("Greatsword", 96, null)).toBeNull();
    expect(baseTierWarning("Holy Longsword", 96, null)).toBeNull();
    expect(baseTierWarning("Balanced Longsword", 96, null)).toBeNull();
    expect(topEndgameBasesFor("Two Hand Sword", null, 3).map((b) => b.name)).toEqual([
      "Greatsword",
      "Holy Longsword",
      "Balanced Longsword",
    ]);
  });

  it("warns only when a candidate's defence type differs from a known current profile", () => {
    expect(defenceWarning("Knightly Mitts", "evasion")).toMatch(/Defence type differs/);
    expect(defenceWarning("Fine Bracers", "evasion")).toBeNull();
    expect(defenceWarning("Knightly Mitts", null)).toBeNull();
  });
});

describe("defence and attribute suitability", () => {
  it("rejects a base of the wrong defence type and unknown bases when a profile is enforced", () => {
    expect(baseSuitabilityReasons("Knightly Mitts", "evasion")[0]).toMatch(/does not match Evasion/);
    expect(baseSuitabilityReasons("Riveted Mitts", "evasion")[0]).toMatch(/not in bases data/);
    expect(baseSuitabilityReasons("Riveted Mitts", null)).toEqual([]);
  });

  it("rejects bases whose attribute requirements exceed the character's attributes", () => {
    const reasons = baseSuitabilityReasons("Polished Bracers", "evasion", { dex: 50 });
    expect(reasons.join("|")).toMatch(/requires 101 DEX, character has 50/);
    expect(baseSuitabilityReasons("Polished Bracers", "evasion", { dex: 200 })).toEqual([]);
  });

  it("resolves the profile: override first, then the current base, and 'any' disables it", () => {
    expect(resolveDefenceProfile("any", "Polished Bracers")).toEqual({ profile: null, source: "override" });
    expect(resolveDefenceProfile("armour", "Polished Bracers")).toEqual({ profile: "armour", source: "override" });
    expect(resolveDefenceProfile(undefined, "Polished Bracers")).toEqual({ profile: "evasion", source: "current_item" });
    expect(resolveDefenceProfile(undefined, undefined)).toEqual({ profile: null, source: "none" });
  });

  it("rejects bases below minBaseLevel when specified", () => {
    expect(baseSuitabilityReasons("Plate Gauntlets", "armour_evasion", undefined, undefined, { minBaseLevel: 70 })[0]).toMatch(
      /requires level 45 < minimum base tier 70/,
    );
    expect(baseSuitabilityReasons("Commander Gauntlets", "armour_evasion", undefined, undefined, { minBaseLevel: 70 })).toEqual([]);
  });
});

describe("endgame Lv 90+ Armour/Evasion gloves filtering (no network)", () => {
  const duelist = {
    level: 96,
    resists: { fire: 75, cold: 75, lightning: 75, chaos: 0 },
    attributes: { str: 160, dex: 160, int: 40 },
    defence_profile: "armour_evasion" as const,
  };

  beforeEach(() => {
    mockedSearch.mockReset();
  });

  it("enforces min_armour, min_evasion, and max_es: 0 on Trade2 query from character.defence_profile", async () => {
    const res = await searchUpgrades(
      {
        slot: "gloves",
        budget_div: 5,
        character: duelist,
        base_type: "Goldcast Cuffs",
        preferences: { dry_run: true },
      },
      {},
    );
    expect(res.defence).toMatchObject({ applied_profile: "armour_evasion", applied_from: "character" });
    expect(res.constraints.min_base_level).toBe(70);
    const eq = (res.query as { query: { filters: { equipment_filters: { filters: Record<string, unknown> } } } })
      .query.filters.equipment_filters.filters;
    expect(eq.ar).toEqual({ min: 1 });
    expect(eq.ev).toEqual({ min: 1 });
    expect(eq.es).toEqual({ max: 0 });
  });

  it("rejects Goldcast Cuffs, Armour/ES cuffs, and low-tier gloves while keeping endgame Armour/Evasion gauntlets", async () => {
    mockedSearch.mockResolvedValueOnce({
      items: [
        listing("Goldcast Cuffs", { armour: 49, evasion: null, es: 15, ilvl: 82, levelReq: 33 }),
        listing("Runemastered Goldcast Cuffs", { armour: 77, evasion: null, es: 22, ilvl: 82, levelReq: 55 }),
        listing("Adherent Cuffs", { armour: 98, evasion: null, es: 27, ilvl: 82, levelReq: 80 }),
        listing("Plate Gauntlets", { armour: 64, evasion: 58, es: null, ilvl: 82, levelReq: 45 }),
        listing("Steelmail Gauntlets", { armour: 89, evasion: 81, es: null, ilvl: 82, levelReq: 65 }),
        listing("Knightly Mitts", { armour: 162, evasion: null, es: null, ilvl: 82, levelReq: 65 }),
        listing("Fine Bracers", { armour: null, evasion: 105, es: null, ilvl: 82, levelReq: 45 }),
        listing("Commander Gauntlets", { armour: 94, evasion: 85, es: null, ilvl: 82, levelReq: 70 }),
        listing("Cultist Gauntlets", { armour: 98, evasion: 90, es: null, ilvl: 82, levelReq: 75 }),
        listing("Blacksteel Gauntlets", { armour: 103, evasion: 94, es: null, ilvl: 82, levelReq: 80 }),
      ],
      total: 10,
      warnings: [],
    } as never);
    const res = await searchUpgrades(
      {
        slot: "gloves",
        budget_div: 5,
        character: duelist,
        preferences: { max_results: 10 },
      },
      {},
    );
    expect(res.candidates.map((c) => c.baseType)).toEqual([
      "Commander Gauntlets",
      "Cultist Gauntlets",
      "Blacksteel Gauntlets",
    ]);
    for (const c of res.candidates) {
      expect(c.defence_profile).toBe("armour_evasion");
      expect(c.tier_warning).toBeNull();
    }
    const rejectedNames = res.rejected.map((r) => r.name);
    for (const bad of [
      "Goldcast Cuffs",
      "Runemastered Goldcast Cuffs",
      "Adherent Cuffs",
      "Plate Gauntlets",
      "Steelmail Gauntlets",
      "Knightly Mitts",
      "Fine Bracers",
    ]) {
      expect(rejectedNames).toContain(bad);
    }
    expect(res.rejected.find((r) => r.name === "Goldcast Cuffs")?.reasons.join("|")).toMatch(/not in bases data/);
    expect(res.rejected.find((r) => r.name === "Runemastered Goldcast Cuffs")?.reasons.join("|")).toMatch(
      /Armour \+ Energy Shield does not match Armour \+ Evasion/,
    );
    expect(res.rejected.find((r) => r.name === "Plate Gauntlets")?.reasons.join("|")).toMatch(
      /requires level 45 < minimum base tier 70/,
    );
  });

  it("warns when equipped Runemastered Goldcast Cuffs conflicts with character.defence_profile", async () => {
    const res = await searchUpgrades(
      {
        slot: "gloves",
        budget_div: 5,
        character: duelist,
        base_type: "Runemastered Goldcast Cuffs",
        preferences: { dry_run: true },
      },
      {},
    );
    expect(res.warnings.join("|")).toMatch(/conflicts with character\.defence_profile \(Armour \+ Evasion\)/);
    expect(res.warnings.join("|")).toMatch(/Low-tier base for Lv 96: Runemastered Goldcast Cuffs/);
  });

  it("does not apply character.defence_profile restriction to single-archetype Focus slot", async () => {
    const res = await searchUpgrades(
      {
        slot: "focus",
        budget_div: 5,
        character: duelist,
        preferences: { dry_run: true },
      },
      {},
    );
    expect(res.defence).toMatchObject({ applied_profile: null, applied_from: "none" });
    expect(JSON.stringify(res.query)).not.toMatch(/"es":\{"max":0\}/);
  });

  it("allows lowering min_base_level explicitly via preferences", async () => {
    mockedSearch.mockResolvedValueOnce({
      items: [listing("Plate Gauntlets", { armour: 64, evasion: 58, ilvl: 75, levelReq: 45 })],
      total: 1,
      warnings: [],
    } as never);
    const res = await searchUpgrades(
      {
        slot: "gloves",
        budget_div: 1,
        character: duelist,
        preferences: { min_base_level: 0 },
      },
      {},
    );
    expect(res.candidates.map((c) => c.baseType)).toEqual(["Plate Gauntlets"]);
    expect(res.candidates[0]?.tier_warning).toMatch(/Low-tier base for Lv 96/);
  });
});

describe("poe2_trade_upgrade_search defence restriction (no network)", () => {
  const evasionGloveCurrent: UpgradeSearchParams = {
    slot: "gloves",
    budget_div: 5,
    character,
    current_item: { dex: 101, es: 0, evasion: 170 },
    base_type: "Polished Bracers",
  };
  const armourAndEvasionMix = ["Knightly Mitts", "Ornate Gauntlets", "Steelmail Gauntlets", "Riveted Mitts"];

  beforeEach(() => {
    mockedSearch.mockReset();
    mockedSearch.mockResolvedValue({
      items: [listing("Knightly Mitts"), listing("Ornate Gauntlets"), listing("Steelmail Gauntlets"), listing("Riveted Mitts"), listing("Fine Bracers")],
      total: 5,
      warnings: [],
    } as never);
  });

  it("never yields armour or unknown gloves for an evasion-only current item", async () => {
    const res = await searchUpgrades(evasionGloveCurrent, {});
    const names = res.candidates.map((c) => c.baseType);
    for (const bad of armourAndEvasionMix) expect(names).not.toContain(bad);
    expect(names).toEqual(["Fine Bracers"]);
    expect(res.defence).toMatchObject({ applied_profile: "evasion", applied_from: "current_item", current_base: "Polished Bracers" });
    for (const bad of armourAndEvasionMix) {
      expect(res.rejected.find((r) => r.name === bad)?.reasons.join("|")).toMatch(/defence type|not in bases data/);
    }
  });

  it("sends the wrong-defence exclusion as Trade2 max filters in the query", async () => {
    const res = await searchUpgrades({ ...evasionGloveCurrent, preferences: { dry_run: true } }, {});
    const q = JSON.stringify(res.query);
    expect(q).toMatch(/"ar":\{"max":0\}/);
    expect(q).toMatch(/"es":\{"max":0\}/);
  });

  it("keeps an ES helmet on ES bases", async () => {
    mockedSearch.mockResolvedValueOnce({
      items: [listing("Vermeil Circlet"), listing("Commander Greathelm"), listing("Corsair Cap")],
      total: 3,
      warnings: [],
    } as never);
    const res = await searchUpgrades({ slot: "helmet", budget_div: 3, character: { ...character, attributes: { str: 50, dex: 120, int: 100 } }, base_type: "Gold Circlet" }, {});
    expect(res.candidates.map((c) => c.baseType)).toEqual(["Vermeil Circlet"]);
    expect(res.candidates[0]).toMatchObject({ defence_profile: "es", base_defence: { energy_shield: 68 }, defence_warning: null });
    expect(res.rejected.map((r) => r.name).sort()).toEqual(["Commander Greathelm", "Corsair Cap"]);
  });

  it("override 'any' restores the old unrestricted behaviour and flags differing defence types", async () => {
    const res = await searchUpgrades(
      { ...evasionGloveCurrent, defence_profile: "any", character: { ...character, attributes: { str: 100, dex: 120, int: 40 } } },
      {},
    );
    expect(res.candidates.map((c) => c.baseType).sort()).toEqual([...armourAndEvasionMix, "Fine Bracers"].sort());
    expect(res.rejected).toEqual([]);
    expect(res.defence.applied_profile).toBeNull();
    const knightly = res.candidates.find((c) => c.baseType === "Knightly Mitts");
    expect(knightly?.defence_warning).toMatch(/Defence type differs/);
    expect(knightly?.base_defence).toEqual({ armour: 162, evasion: 0, energy_shield: 0 });
    const q = JSON.stringify(res.query);
    expect(q).not.toMatch(/"ar":\{"max":0\}/);
  });

  it("drops bases whose attribute requirements exceed the character's attributes", async () => {
    mockedSearch.mockResolvedValueOnce({ items: [listing("Titan Mitts"), listing("Fine Bracers")], total: 2, warnings: [] } as never);
    const res = await searchUpgrades({ ...evasionGloveCurrent, defence_profile: "any", character: { ...character, attributes: { str: 10, dex: 60, int: 0 } } }, {});
    expect(res.candidates.map((c) => c.baseType)).toEqual(["Fine Bracers"]);
    expect(res.rejected[0]?.reasons.join("|")).toMatch(/requires 67 STR, character has 10/);
  });

  it("warns when no current base is known for an armour slot", async () => {
    const res = await searchUpgrades({ slot: "gloves", budget_div: 5, character, current_item: { evasion: 170 }, preferences: { dry_run: true } }, {});
    expect(res.warnings.join("|")).toMatch(/defence type is not restricted/);
  });

  it("allocated Subterfuge Mask forces Energy Shield helmet candidates even when the current helmet is not ES", async () => {
    mockedSearch.mockResolvedValueOnce({
      items: [listing("Vermeil Circlet"), listing("Corsair Cap")],
      total: 2,
      warnings: [],
    } as never);
    const res = await searchUpgrades(
      {
        slot: "helmet",
        budget_div: 3,
        character: {
          ...character,
          attributes: { str: 50, dex: 120, int: 100 },
          defence_profile: "evasion",
          notables: ["Subterfuge Mask"],
        },
        base_type: "Solid Mask",
      },
      {},
    );
    expect(res.defence).toMatchObject({ applied_profile: "es", applied_from: "notable" });
    expect(res.warnings.join("|")).toMatch(/Subterfuge Mask allocated/);
    expect(res.candidates.map((c) => c.baseType)).toEqual(["Vermeil Circlet"]);
    expect(res.rejected.map((r) => r.name)).toEqual(["Corsair Cap"]);
    const dry = await searchUpgrades(
      {
        slot: "helmet",
        budget_div: 3,
        character: { ...character, attributes: { str: 50, dex: 120, int: 100 }, notables: ["Subterfuge Mask"] },
        base_type: "Solid Mask",
        preferences: { dry_run: true },
      },
      {},
    );
    expect(JSON.stringify(dry.query)).toMatch(/"ar":\{"max":0\}/);
    expect(JSON.stringify(dry.query)).toMatch(/"ev":\{"max":0\}/);
  });
});

describe("PoB upgrade path (poe2_trade_upgrade, poe2_upgrade_efficiency)", () => {
  // Fixture build wears Polished Bracers (evasion gloves).
  const WITCH_POB = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/witchhunter-galvanic-crossbow.pob"), "utf8");

  it("derives the defence type from the equipped gloves and drops armour gloves from live listings", async () => {
    mockedSearch.mockResolvedValueOnce({
      items: [listing("Knightly Mitts"), listing("Fine Bracers")],
      total: 2,
      warnings: [],
      trade_url: "https://example.invalid",
      full_weighted_trade_url: "https://example.invalid",
      live_url: null,
      league: "test",
      resolved_stats: [],
      unresolved_stats: [],
      provenance: {},
    } as never);
    const res = await findPobUpgrades(
      { code_or_xml: WITCH_POB, slot: "Gloves", limit: 5, include_resists: false, include_attributes: false },
      {},
    );
    expect(res.defence).toMatchObject({ applied_profile: "evasion", applied_from: "current_item", current_base: "Polished Bracers" });
    expect(res.items.map((i) => i.baseType)).toEqual(["Fine Bracers"]);
    expect(res.warnings.join("|")).toMatch(/Dropped 1 listing/);
    expect(JSON.stringify(res.query)).toMatch(/"ar":\{"max":0\}/);
  });

  it("override 'any' keeps armour gloves in the query", async () => {
    const res = await findPobUpgrades({ code_or_xml: WITCH_POB, slot: "Gloves", execute: false, defence_profile: "any" }, {});
    expect(res.defence.applied_profile).toBeNull();
    expect(JSON.stringify(res.query)).not.toMatch(/"ar":\{"max":0\}/);
  });
});
