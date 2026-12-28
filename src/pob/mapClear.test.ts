import { describe, expect, it } from "vitest";
import { simulateMapClear } from "./mapClear.js";
import type { ParsedPobBuild } from "./parser.js";

function makeBuild(overrides: Partial<ParsedPobBuild> = {}): ParsedPobBuild {
  return {
    className: "Witch",
    ascendancy: "Stormweaver",
    level: 90,
    mainSkill: "Spark",
    mainSkillGroup: 0,
    stats: {
      CombinedDPS: 250_000,
      TotalDPS: 250_000,
      Life: 3500,
      EnergyShield: 1200,
      TotalEHP: 22_000,
      Evasion: 1500,
      Armour: 1500,
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 75,
      Spirit: 160,
      SpiritUnreserved: 40,
      CritChance: 30,
      CritMultiplier: 3.0,
      EffectiveMovementSpeedMod: 1.25,
    },
    config: {},
    items: [],
    skillGroups: [],
    passiveNodeIds: [],
    ...overrides,
  };
}

describe("simulateMapClear", () => {
  it("does NOT treat non-CI builds with ChaosResist = 100 as Chaos Inoculation", () => {
    const nonCi = makeBuild({
      stats: {
        CombinedDPS: 250_000,
        TotalDPS: 250_000,
        Life: 3200,
        EnergyShield: 1000,
        TotalEHP: 20_000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 100,
      },
    });

    const res = simulateMapClear(nonCi, {
      tier: 15,
      mods: [
        "Monsters deal 20% of Damage as Extra Chaos",
        "Monsters inflict Bleeding on Hit",
        "Monsters inflict Poison on Hit",
      ],
    });

    // Non-CI hybrid ES build is NOT immune to Bleeding or Poison, and Extra Chaos is still checked.
    expect(res.dangers.some((d) => /Bleeding/i.test(d.mod))).toBe(true);
    expect(res.dangers.some((d) => /Poison/i.test(d.mod))).toBe(true);
    expect(res.dangers.some((d) => /Extra Chaos/i.test(d.mod))).toBe(true);

    // By contrast, true CI (Life = 1, ES >= 500) is immune to Chaos/Bleed/Poison.
    const trueCi = makeBuild({
      stats: {
        CombinedDPS: 250_000,
        TotalDPS: 250_000,
        Life: 1,
        EnergyShield: 6000,
        TotalEHP: 24_000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 100,
      },
    });
    const ciRes = simulateMapClear(trueCi, {
      tier: 15,
      mods: [
        "Monsters deal 20% of Damage as Extra Chaos",
        "Monsters inflict Bleeding on Hit",
        "Monsters inflict Poison on Hit",
      ],
    });
    expect(ciRes.dangers.some((d) => /Extra Chaos|Bleeding|Poison/i.test(d.mod))).toBe(false);
  });

  it("recognizes explicit Chaos Inoculation keystone from customMods", () => {
    const ciViaCustom = makeBuild({
      stats: {
        CombinedDPS: 250_000,
        TotalDPS: 250_000,
        Life: 400, // even if PoB snapshot hadn't refreshed Life=1
        EnergyShield: 5000,
        TotalEHP: 20_000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 100,
      },
      customMods: ["Chaos Inoculation"],
    });

    const res = simulateMapClear(ciViaCustom, {
      tier: 15,
      mods: ["Players have 40% less Recovery Rate of Life and Energy Shield"],
    });
    expect(res.dangers.some((d) => d.severity === "brick" && /less Recovery Rate/i.test(d.mod))).toBe(true);
  });

  it("retains bare post-separator known waystone mod lines (Enfeeble, Temporal Chains, Smothering)", () => {
    const waystoneText = `Item Class: Waystones
Rarity: Rare
Grim Sanctuary
Waystone (Tier 15)
Item Level: 79
--------
Enfeeble
Temporal Chains
Smothering`;

    const build = makeBuild();
    const res = simulateMapClear(build, { waystoneText });

    // 3 parsed mods -> 3 revives in PoE2 1.0
    expect(res.revives_available).toBe(3);
    // Smothering maps to less_recovery -> warning emitted
    expect(res.dangers.some((d) => /Smothering/i.test(d.mod))).toBe(true);
    // Enfeeble increases TTK vs clean baseline
    const clean = simulateMapClear(build, { tier: 15, mods: [] });
    expect(res.estimated_ttk_sec.rare!).toBeGreaterThan(clean.estimated_ttk_sec.rare!);
  });

  it("preserves parsedWaystone.revives even when extra opts.mods are passed", () => {
    const waystoneText = `Item Class: Waystones
Rarity: Rare
Sealed Basin
Waystone (Tier 14)
Revives Available: 2 (augmented)
--------
Monsters have 25% more Monster Life`;

    const res = simulateMapClear(makeBuild(), {
      waystoneText,
      mods: ["Monsters are Armoured"],
    });

    expect(res.revives_available).toBe(2);
  });

  it("guards NaN and Infinity opts.tier and opts.tabletCount", () => {
    const res = simulateMapClear(makeBuild(), {
      tier: Number.NaN,
      tabletCount: Number.POSITIVE_INFINITY,
      mods: [],
    });

    expect(res.tier).toBe(15); // fallback default
    expect(res.monster_level).toBe(79);
    expect(Number.isFinite(res.estimated_ttk_sec.white!)).toBe(true);
    expect(Number.isFinite(res.estimated_ttk_sec.unique_boss!)).toBe(true);
  });

  it("returns null TTK and recommendation when dps === 0", () => {
    const zeroDps = makeBuild({
      stats: {
        CombinedDPS: 0,
        TotalDPS: 0,
        Life: 4000,
        EnergyShield: 500,
        TotalEHP: 20_000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 75,
      },
    });

    const res = simulateMapClear(zeroDps, { tier: 10, mods: [] });
    expect(res.estimated_ttk_sec).toEqual({
      white: null,
      magic: null,
      rare: null,
      unique_boss: null,
    });
    expect(res.recommendations.some((r) => /0 DPS/i.test(r))).toBe(true);
  });

  it("flags compound CI brick (-max res + ele pen) and hazard warnings (reflect, cannot evade, spirit)", () => {
    const ciBuild = makeBuild({
      stats: {
        CombinedDPS: 250_000,
        TotalDPS: 250_000,
        Life: 1,
        EnergyShield: 8000,
        TotalEHP: 30_000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 100,
        Spirit: 100,
        SpiritUnreserved: -20,
      },
    });

    const compoundRes = simulateMapClear(ciBuild, {
      tier: 13,
      mods: [
        "-8% maximum Player Resistances",
        "Monster Damage Penetrates 10% Elemental Resistances",
      ],
    });
    expect(compoundRes.verdict).toBe("brick");
    expect(
      compoundRes.dangers.some(
        (d) => d.severity === "brick" && /Combined -Max Res \+ Elemental Penetration/i.test(d.mod),
      ),
    ).toBe(true);
    expect(compoundRes.dangers.some((d) => /Negative Unreserved Spirit/i.test(d.mod))).toBe(true);

    const evaBuild = makeBuild({
      stats: {
        CombinedDPS: 250_000,
        TotalDPS: 250_000,
        Life: 3500,
        EnergyShield: 0,
        TotalEHP: 20_000,
        Evasion: 12_000,
        EvadeChance: 65,
        Armour: 200,
        BlockChance: 0,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 75,
      },
    });
    const evadeRes = simulateMapClear(evaBuild, {
      tier: 12,
      mods: ["Players cannot evade", "Monsters reflect 15% of Elemental Damage"],
    });
    expect(evadeRes.verdict).toBe("brick");
    expect(evadeRes.dangers.some((d) => d.severity === "brick" && /cannot evade/i.test(d.mod))).toBe(true);
    expect(evadeRes.dangers.some((d) => d.severity === "brick" && /reflect/i.test(d.mod))).toBe(true);
  });
});
