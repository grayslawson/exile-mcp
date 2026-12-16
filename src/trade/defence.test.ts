import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  baseDefenceProfile,
  baseDefenceValues,
  baseSuitabilityReasons,
  defenceExclusionFilters,
  defenceWarning,
  resolveDefenceProfile,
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
