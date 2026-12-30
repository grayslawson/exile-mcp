import { describe, expect, it } from "vitest";
import { verifyPobBuildInvariants } from "./buildVerifier.js";
import type { ParsedPobBuild } from "./parser.js";

function makeCleanBuild(overrides: Partial<ParsedPobBuild> = {}): ParsedPobBuild {
  return {
    className: "Ranger",
    ascendancy: "Deadeye",
    level: 92,
    mainSkill: "Ice Shot",
    mainSkillGroup: 0,
    activeWeaponSet: 1,
    stats: {
      Life: 2400,
      EnergyShield: 800,
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 75,
      Spirit: 160,
      SpiritUnreserved: 40,
      Str: 60,
      ReqStr: 50,
      Dex: 190,
      ReqDex: 160,
      Int: 110,
      ReqInt: 90,
    },
    config: { enemyIsBoss: "Pinnacle" },
    items: [
      {
        slot: "Weapon 1",
        name: "Gale Bow",
        base: "Gemini Bow",
        rarity: "rare",
        raw: "Requirements:\nLevel: 78, 150 Dex",
        runes: ["Greater Iron Rune"],
      },
      {
        slot: "Helmet",
        name: "Sightless Hood",
        base: "Kamasan Tiara",
        rarity: "rare",
        raw: "",
        runes: ["Perfect Vision Rune"],
      },
    ],
    skillGroups: [
      {
        label: "Ice Shot",
        enabled: true,
        gems: [
          { name: "Ice Shot", level: 20, quality: 20, enabled: true, isSupport: false },
          { name: "Rapid Attacks II", level: 20, quality: 0, enabled: true, isSupport: true },
          { name: "Elemental Armament II", level: 20, quality: 0, enabled: true, isSupport: true },
          { name: "Rakiata's Flow", level: 20, quality: 0, enabled: true, isSupport: true },
        ],
      },
    ],
    passiveNodeIds: [],
    ...overrides,
  };
}

describe("verifyPobBuildInvariants", () => {
  it("passes a clean legal PoE2 1.0.1 build with zero violations or warnings", () => {
    const report = verifyPobBuildInvariants(makeCleanBuild(), undefined, { skipTreeLookup: true });
    expect(report.passed).toBe(true);
    expect(report.violation_count).toBe(0);
    expect(report.warning_count).toBe(0);
    expect(report.violations).toEqual([]);
    expect(report.unbacked_config_flags).toEqual([]);
    expect(report.suggested_fixes).toEqual([]);
  });

  it("checks resistance caps, reports exact deficits, and recommends Soul Core of Tacati for Chaos Res", () => {
    const build = makeCleanBuild({
      stats: {
        ...makeCleanBuild().stats,
        FireResist: 61,
        ColdResist: 75,
        LightningResist: 70,
        ChaosResist: 42,
      },
    });
    const report = verifyPobBuildInvariants(build, undefined, { skipTreeLookup: true });
    expect(report.passed).toBe(false);
    expect(report.violation_count).toBe(3);

    const fire = report.violations.find((v) => v.id === "res_fire_below_cap");
    const light = report.violations.find((v) => v.id === "res_lightning_below_cap");
    const chaos = report.violations.find((v) => v.id === "res_chaos_below_cap");
    expect(fire?.deficit).toBe(14);
    expect(light?.deficit).toBe(5);
    expect(chaos?.deficit).toBe(33);
    expect(chaos?.fix).toMatch(/Soul Core of Tacati/i);
    expect(report.suggested_fixes.some((f) => /Soul Core of Tacati/i.test(f))).toBe(true);
  });

  it("exempts Chaos Resistance when Chaos Inoculation is active", () => {
    const ciBuild = makeCleanBuild({
      stats: {
        ...makeCleanBuild().stats,
        Life: 1,
        EnergyShield: 6200,
        ChaosResist: 0,
      },
    });
    const report = verifyPobBuildInvariants(ciBuild, undefined, { skipTreeLookup: true });
    expect(report.passed).toBe(true);
    expect(report.violations.some((v) => v.id === "res_chaos_below_cap")).toBe(false);
  });

  it("allows stat overrides passed as the second argument", () => {
    const build = makeCleanBuild();
    const report = verifyPobBuildInvariants(
      build,
      { FireResist: 50, SpiritUnreserved: -15 },
      { skipTreeLookup: true },
    );
    expect(report.passed).toBe(false);
    expect(report.violations.find((v) => v.id === "res_fire_below_cap")?.deficit).toBe(25);
    expect(report.violations.find((v) => v.id === "spirit_over_reserved")?.deficit).toBe(15);
  });

  it("flags negative unreserved Spirit as an error with exact deficit", () => {
    const build = makeCleanBuild({
      stats: {
        ...makeCleanBuild().stats,
        Spirit: 100,
        SpiritUnreserved: -30,
      },
    });
    const report = verifyPobBuildInvariants(build, undefined, { skipTreeLookup: true });
    expect(report.passed).toBe(false);
    const spiritV = report.violations.find((v) => v.category === "spirit");
    expect(spiritV?.severity).toBe("error");
    expect(spiritV?.deficit).toBe(30);
    expect(spiritV?.message).toMatch(/30/);
  });

  it("flags attribute shortfalls from stats and falls back to raw gear requirements", () => {
    const statShort = makeCleanBuild({
      stats: {
        ...makeCleanBuild().stats,
        Str: 42,
        ReqStr: 60,
        Int: 95,
        ReqInt: 112,
      },
    });
    const r1 = verifyPobBuildInvariants(statShort, undefined, { skipTreeLookup: true });
    expect(r1.passed).toBe(false);
    expect(r1.violations.find((v) => v.id === "attr_str_short")?.deficit).toBe(18);
    expect(r1.violations.find((v) => v.id === "attr_int_short")?.deficit).toBe(17);
    expect(r1.violations.find((v) => v.id === "attr_str_short")?.message).toMatch(/\+5 Str\/Dex\/Int/);

    const gearShort = makeCleanBuild({
      stats: {
        ...makeCleanBuild().stats,
        Dex: 120,
        ReqDex: undefined as unknown as number,
      },
      items: [
        {
          slot: "Weapon 1",
          name: "Heavy Bow",
          base: "Gemini Bow",
          rarity: "rare",
          raw: "Requirements:\nLevel: 78, 155 Dex",
        },
      ],
    });
    const r2 = verifyPobBuildInvariants(gearShort, undefined, { skipTreeLookup: true });
    expect(r2.violations.find((v) => v.id === "attr_dex_short")?.deficit).toBe(35);
  });

  it("flags removed 1.0 supports, duplicate Lineage supports, and removed runes (including Vision Rune, without false-flagging Perfect Vision Rune or Tempered Runes)", () => {
    const build = makeCleanBuild({
      items: [
        {
          slot: "Helmet",
          name: "Old Cap",
          base: "Kamasan Tiara",
          rarity: "rare",
          raw: "",
          runes: ["Vision Rune", "Perfect Vision Rune", "Legacy of Kingsguard Rune"],
        },
        {
          slot: "Weapon 1",
          name: "Old Bow",
          base: "Gemini Bow",
          rarity: "rare",
          raw: "",
          runes: ["Greater Tempered Rune", "Rune of the Ancients"],
        },
      ],
      skillGroups: [
        {
          label: "Main",
          enabled: true,
          gems: [
            { name: "Ice Shot", level: 20, quality: 20, enabled: true, isSupport: false },
            { name: "Volatility", level: 20, quality: 0, enabled: true, isSupport: true },
            { name: "Catharsis", level: 20, quality: 0, enabled: true, isSupport: true },
            { name: "Cold Penetration", level: 20, quality: 0, enabled: true, isSupport: true },
            { name: "Rakiata's Flow", level: 20, quality: 0, enabled: true, isSupport: true },
          ],
        },
        {
          label: "Secondary",
          enabled: true,
          gems: [
            { name: "Snipe", level: 20, quality: 20, enabled: true, isSupport: false },
            { name: "Rakiata's Flow", level: 20, quality: 0, enabled: true, isSupport: true },
          ],
        },
      ],
    });

    const report = verifyPobBuildInvariants(build, undefined, { skipTreeLookup: true });
    expect(report.passed).toBe(false);

    const subjects = report.violations.map((v) => v.subject);
    expect(subjects).toContain("Volatility");
    expect(subjects).toContain("Catharsis");
    expect(subjects).toContain("Cold Penetration");
    expect(subjects).toContain("Rakiata's Flow");
    expect(subjects).toContain("Legacy of Kingsguard Rune");
    expect(subjects).toContain("Rune of the Ancients");
    expect(subjects).toContain("Vision Rune");
    expect(subjects).not.toContain("Greater Tempered Rune");
    expect(subjects).not.toContain("Perfect Vision Rune");
    expect(report.violations.find((v) => v.id === "duplicate_lineage_support")?.deficit).toBe(1);
    expect(report.violations.find((v) => v.subject === "Cold Penetration")?.fix).toMatch(/Elemental Penetration/i);
  });

  it("enforces socketable limits (Soul Core of Quipolatl max 1)", () => {
    const build = makeCleanBuild({
      items: [
        { slot: "Helmet", name: "H", base: "Tiara", rarity: "rare", raw: "", runes: ["Soul Core of Quipolatl"] },
        { slot: "Boots", name: "B", base: "Greaves", rarity: "rare", raw: "", runes: ["Soul Core of Quipolatl"] },
      ],
    });
    const report = verifyPobBuildInvariants(build, undefined, { skipTreeLookup: true });
    expect(report.passed).toBe(false);
    expect(report.violations.find((v) => v.id === "socketable_limit_exceeded")?.subject).toBe(
      "Soul Core of Quipolatl",
    );
  });

  it("flags empty main skill, out-of-range mainSkillGroup, and invalid weapon-set references", () => {
    const build = makeCleanBuild({
      mainSkill: null,
      mainSkillGroup: 9,
      activeWeaponSet: 2,
      weaponSet2NodeIds: [1234, -5],
    });
    const report = verifyPobBuildInvariants(build, undefined, { skipTreeLookup: true });
    expect(report.passed).toBe(false);
    const ids = report.violations.map((v) => v.id);
    expect(ids).toContain("empty_main_skill");
    expect(ids).toContain("invalid_main_skill_group");
    expect(ids).toContain("empty_active_weapon_set");
    expect(ids).toContain("invalid_weapon_set_nodes");
  });

  it("flags unbacked combat buff config flags as warnings and passes backed ones", () => {
    const unbacked = makeCleanBuild({
      config: {
        enemyIsBoss: "Pinnacle",
        useFrenzyCharges: true,
        usePowerCharges: true,
        useEnduranceCharges: true,
        conditionEnemyShocked: true,
        conditionEnemyArmourBroken: true,
        conditionSurrounded: true,
        conditionEnemyParried: true,
        buffUnholyMight: true,
      },
    });
    const rUnbacked = verifyPobBuildInvariants(unbacked, undefined, { skipTreeLookup: true });
    // Config honesty flags are warnings, not hard errors.
    expect(rUnbacked.passed).toBe(true);
    expect(rUnbacked.violation_count).toBe(0);
    expect(rUnbacked.warning_count).toBe(8);
    expect(rUnbacked.unbacked_config_flags).toEqual([
      "useFrenzyCharges",
      "usePowerCharges",
      "useEnduranceCharges",
      "conditionEnemyShocked",
      "conditionEnemyArmourBroken",
      "conditionSurrounded",
      "conditionEnemyParried",
      "buffUnholyMight",
    ]);

    const backed = makeCleanBuild({
      ascendancy: "Acolyte of Chayula",
      config: {
        enemyIsBoss: "Pinnacle",
        useFrenzyCharges: true,
        conditionEnemyShocked: true,
        buffUnholyMight: true,
      },
      skillGroups: [
        {
          label: "Main",
          enabled: true,
          gems: [
            { name: "Ice Shot", level: 20, quality: 20, enabled: true, isSupport: false },
            { name: "Combat Frenzy", level: 20, quality: 0, enabled: true, isSupport: false },
            { name: "Herald of Thunder", level: 20, quality: 0, enabled: true, isSupport: false },
          ],
        },
      ],
    });
    const rBacked = verifyPobBuildInvariants(backed, undefined, { skipTreeLookup: true });
    expect(rBacked.passed).toBe(true);
    expect(rBacked.warning_count).toBe(0);
    expect(rBacked.unbacked_config_flags).toEqual([]);
  });

  it("recognizes Engage + Greentusk (including Weapon Set 3 swap slot) as a valid Frenzy Charge generator", () => {
    const withGreentuskSet3 = makeCleanBuild({
      ascendancy: "Master at Arms",
      config: { enemyIsBoss: "Pinnacle", useFrenzyCharges: true },
      items: [
        {
          slot: "Weapon 2 Set 3",
          name: "Greentusk",
          base: "Barricade Tower Shield",
          rarity: "unique",
          isSwap: true,
          raw: "",
        },
      ],
      skillGroups: [
        {
          label: "Engage",
          enabled: true,
          gems: [{ name: "Engage", level: 20, quality: 20, enabled: true, isSupport: false }],
        },
      ],
    });
    const rSet3 = verifyPobBuildInvariants(withGreentuskSet3, undefined, { skipTreeLookup: true });
    expect(rSet3.unbacked_config_flags).not.toContain("useFrenzyCharges");
    expect(rSet3.violations.some((v) => v.id === "unbacked_config_useFrenzyCharges")).toBe(false);

    const engageOnly = makeCleanBuild({
      ascendancy: "Master at Arms",
      config: { enemyIsBoss: "Pinnacle", useFrenzyCharges: true },
      items: [],
      skillGroups: [
        {
          label: "Engage",
          enabled: true,
          gems: [{ name: "Engage", level: 20, quality: 20, enabled: true, isSupport: false }],
        },
      ],
    });
    const rEngageOnly = verifyPobBuildInvariants(engageOnly, undefined, { skipTreeLookup: true });
    expect(rEngageOnly.unbacked_config_flags).toContain("useFrenzyCharges");
  });
});
