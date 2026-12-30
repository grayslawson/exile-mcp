import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { explainBuildCalc } from "./explainCalc.js";
import { simulateMapClear } from "./mapClear.js";
import { parsePobBuild, type ParsedPobBuild } from "./parser.js";
import { analyzeBuildPatchImpact } from "./patchImpact.js";
import { estimateWeaponRawCleanQ20Dps, resistViolations, simulateUpgradeEfficiency } from "./simulator.js";

const FIXTURE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "../eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml",
);

function loadDeadeyeFixture(): ParsedPobBuild {
  const xml = readFileSync(FIXTURE_PATH, "utf8");
  return parsePobBuild(xml);
}

function makeSyntheticBuild(overrides: Partial<ParsedPobBuild> = {}): ParsedPobBuild {
  return {
    className: "Witch",
    ascendancy: "Infernalist",
    level: 90,
    mainSkill: "Spark",
    mainSkillGroup: 0,
    stats: {
      CombinedDPS: 180_000,
      TotalDPS: 180_000,
      Life: 2200,
      EnergyShield: 800,
      TotalEHP: 18_000,
      Evasion: 1500,
      Armour: 1200,
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 60,
      Spirit: 160,
      SpiritUnreserved: 40,
      CritChance: 35,
      CritMultiplier: 3.1,
      EffectiveMovementSpeedMod: 1.3,
    },
    config: { enemyIsBoss: "Pinnacle" },
    items: [],
    skillGroups: [],
    passiveNodeIds: [],
    ...overrides,
  };
}

describe("analyzeBuildPatchImpact", () => {
  it("flags Volatility, Catharsis, renamed supports, and Cast on Freeze cleanly", () => {
    const build = makeSyntheticBuild({
      skillGroups: [
        {
          label: "Spark",
          enabled: true,
          gems: [
            { name: "Spark", level: 20, quality: 20, enabled: true, isSupport: false },
            { name: "Volatility", level: 1, quality: 0, enabled: true, isSupport: true },
            { name: "Catharsis", level: 1, quality: 0, enabled: true, isSupport: true },
            { name: "Arcane Tempo", level: 1, quality: 0, enabled: true, isSupport: true },
            { name: "Martial Tempo", level: 1, quality: 0, enabled: true, isSupport: true },
            { name: "Concentrated Effect", level: 1, quality: 0, enabled: true, isSupport: true },
            { name: "Primal Armament", level: 1, quality: 0, enabled: true, isSupport: true },
            { name: "Glaciation", level: 1, quality: 0, enabled: true, isSupport: true },
            { name: "Controlled Destruction", level: 1, quality: 0, enabled: true, isSupport: true },
          ],
        },
        {
          label: "Trigger",
          enabled: true,
          gems: [
            { name: "Cast on Freeze", level: 19, quality: 0, enabled: true, isSupport: false },
          ],
        },
      ],
    });

    const res = analyzeBuildPatchImpact(build);
    expect(res.breaking_count).toBeGreaterThanOrEqual(2);
    expect(res.warning_count).toBeGreaterThanOrEqual(6);

    const bySubject = (re: RegExp) => res.findings.find((f) => re.test(f.subject));
    expect(bySubject(/Volatility/i)?.severity).toBe("breaking");
    expect(bySubject(/Catharsis/i)?.severity).toBe("breaking");
    expect(bySubject(/Arcane Tempo/i)?.detail).toMatch(/Rapid Casting/i);
    expect(bySubject(/Martial Tempo/i)?.detail).toMatch(/Rapid Attacks/i);
    expect(bySubject(/Concentrated Effect/i)?.detail).toMatch(/Concentrated Area/i);
    expect(bySubject(/Primal Armament/i)?.detail).toMatch(/Elemental Armament/i);
    expect(bySubject(/Glaciation/i)?.detail).toMatch(/Freeze/i);
    expect(bySubject(/Cast on Freeze/i)?.detail).toMatch(/Cast on Elemental Ailment/i);
    expect(bySubject(/Controlled Destruction/i)?.severity).toBe("buff");
  });

  it("flags legacy Vision Rune but never false-flags Perfect Vision Rune or Tempered Runes", () => {
    const legacyBuild = makeSyntheticBuild({
      items: [
        {
          slot: "Helmet",
          name: "Old Circlet",
          base: "Kamasan Tiara",
          rarity: "rare",
          raw: "",
          runes: ["Vision Rune"],
        },
      ],
    });
    const liveBuild = makeSyntheticBuild({
      items: [
        {
          slot: "Helmet",
          name: "New Circlet",
          base: "Kamasan Tiara",
          rarity: "rare",
          raw: "",
          runes: ["Perfect Vision Rune"],
        },
        {
          slot: "Weapon 1",
          name: "Old Sword",
          base: "Longsword",
          rarity: "rare",
          raw: "",
          runes: ["Lesser Tempered Rune", "Tempered Rune", "Greater Tempered Rune"],
        },
      ],
    });

    const legacyRes = analyzeBuildPatchImpact(legacyBuild);
    expect(legacyRes.findings.some((f) => f.subject === "Vision Rune" && f.severity === "breaking")).toBe(true);

    const res = analyzeBuildPatchImpact(liveBuild);
    expect(res.findings.some((f) => /vision rune|tempered rune/i.test(f.subject))).toBe(false);
  });

  it("still flags actually removed runes (Legacy of Kingsguard Rune, Rune of the Ancients)", () => {
    const build = makeSyntheticBuild({
      items: [
        {
          slot: "Weapon 1",
          name: "Old Sword",
          base: "Longsword",
          rarity: "rare",
          raw: "",
          runes: ["Legacy of Kingsguard Rune", "Rune of the Ancients"],
        },
      ],
    });
    const res = analyzeBuildPatchImpact(build);
    for (const rune of ["Legacy of Kingsguard Rune", "Rune of the Ancients"]) {
      const finding = res.findings.find((f) => f.subject === rune);
      expect(finding?.severity).toBe("breaking");
    }
  });

  it("distinguishes Grim Feast on non-minion ES builds vs minion builds", () => {
    const esBuild = makeSyntheticBuild({
      stats: { Life: 1, EnergyShield: 6500, CombinedDPS: 150_000 },
      skillGroups: [
        {
          label: "Grim Feast",
          enabled: true,
          gems: [{ name: "Grim Feast", level: 20, quality: 0, enabled: true, isSupport: false }],
        },
      ],
    });
    const minionBuild = makeSyntheticBuild({
      stats: { Life: 2400, EnergyShield: 1200, MinionTotalDPS: 220_000 },
      skillGroups: [
        {
          label: "Minions",
          enabled: true,
          gems: [
            { name: "Skeletal Arsonists", level: 20, quality: 0, enabled: true, isSupport: false },
            { name: "Grim Feast", level: 20, quality: 0, enabled: true, isSupport: false },
          ],
        },
      ],
    });

    const esImpact = analyzeBuildPatchImpact(esBuild);
    const esGrim = esImpact.findings.find((f) => f.subject === "Grim Feast");
    expect(esGrim?.severity).toBe("breaking");
    expect(esGrim?.detail).toMatch(/no longer grants Energy Shield/i);

    const minionImpact = analyzeBuildPatchImpact(minionBuild);
    const minionGrim = minionImpact.findings.find((f) => f.subject === "Grim Feast");
    expect(minionGrim?.severity).toBe("changed");
    expect(minionGrim?.detail).toMatch(/Reviving Minions/i);
  });

  it("detects Fox Idol, Idols of Thruldana/Maxarius, Legacy of Lifesprig, and Quipolatl limit", () => {
    const build = makeSyntheticBuild({
      items: [
        {
          slot: "Body Armour",
          name: "Sacrificial Garb",
          base: "Vile Robe",
          rarity: "rare",
          raw: "",
          runes: ["Fox Idol", "Soul Core of Quipolatl"],
        },
        {
          slot: "Weapon 1",
          name: "Poison Fang",
          base: "Bladed Spear",
          rarity: "rare",
          raw: "",
          runes: ["Idol of Thruldana", "Legacy of Lifesprig Rune"],
        },
        {
          slot: "Weapon 2",
          name: "Spirit Sceptre",
          base: "Shrine Sceptre",
          rarity: "rare",
          raw: "",
          runes: ["Idol of Maxarius", "Soul Core of Quipolatl"],
        },
      ],
    });

    const res = analyzeBuildPatchImpact(build);
    expect(res.findings.find((f) => f.subject === "Fox Idol")?.severity).toBe("nerf");
    expect(res.findings.find((f) => f.subject === "Idol of Thruldana")?.detail).toMatch(/10% slower/i);
    expect(res.findings.find((f) => f.subject === "Idol of Maxarius")?.severity).toBe("buff");
    expect(res.findings.find((f) => f.subject === "Legacy of Lifesprig Rune")?.detail).toMatch(/no longer grants \+2/i);
    expect(res.findings.find((f) => f.subject === "Soul Core of Quipolatl")?.severity).toBe("breaking");
  });

  it("evaluates deadeye-ice-shot-lvl92.xml accurately without false-flagging legal 1.0 supports", () => {
    const deadeye = loadDeadeyeFixture();
    const res = analyzeBuildPatchImpact(deadeye);

    expect(res.breaking_count).toBe(0);
    expect(res.findings.some((f) => f.subject === "Supercritical" && f.severity === "nerf")).toBe(true);
    expect(res.findings.some((f) => f.subject === "Cadiro's Gambit" && f.severity === "nerf")).toBe(true);
    expect(res.findings.some((f) => f.subject === "Tornado Shot" && f.severity === "changed")).toBe(true);
    expect(res.findings.some((f) => /Rapid Attacks II|Elemental Armament II|Concentrated Area/i.test(f.subject))).toBe(
      false,
    );
  });
});

describe("simulateMapClear", () => {
  it("flags T15 lethal Waystone bricking a Chaos Inoculation build and computes PoE2 1.0 revives", () => {
    const ciBuild = makeSyntheticBuild({
      ascendancy: "Stormweaver",
      stats: {
        CombinedDPS: 300_000,
        TotalDPS: 300_000,
        Life: 1,
        EnergyShield: 7200,
        TotalEHP: 24_000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 100,
      },
    });

    const waystoneText = `Item Class: Waystones
Rarity: Rare
Blighted Pit
Waystone (Tier 15)
Revives Available: 2 (augmented)
Item Level: 79
--------
Players have 40% less Recovery Rate of Life and Energy Shield
Monster Damage Penetrates 15% Elemental Resistances
-8% maximum Player Resistances
Monsters deal 20% of Damage as Extra Chaos`;

    const res = simulateMapClear(ciBuild, { waystoneText });
    expect(res.tier).toBe(15);
    expect(res.monster_level).toBe(79);
    expect(res.revives_available).toBe(2);
    expect(res.verdict).toBe("brick");
    expect(res.dangers.some((d) => d.severity === "brick" && /less Recovery Rate/i.test(d.mod))).toBe(true);
    // CI is Chaos-immune so Extra Chaos must NOT be flagged as a danger.
    expect(res.dangers.some((d) => /Extra Chaos/i.test(d.mod))).toBe(false);
    expect(res.estimated_ttk_sec.white).toBeGreaterThan(0);
    expect(res.estimated_ttk_sec.unique_boss).toBeGreaterThan(res.estimated_ttk_sec.rare!);
    expect(res.assumptions.some((a) => /heuristic estimate/i.test(a))).toBe(true);
  });

  it("computes 0/2/4/6-mod revives (5/4/2/0) and 1 in Hardcore", () => {
    const tank = makeSyntheticBuild({
      stats: {
        CombinedDPS: 400_000,
        TotalDPS: 400_000,
        Life: 4500,
        EnergyShield: 500,
        TotalEHP: 35_000,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 75,
      },
    });

    expect(simulateMapClear(tank, { tier: 10, mods: [] }).revives_available).toBe(5);
    expect(simulateMapClear(tank, { tier: 10, mods: [] }).verdict).toBe("smooth");

    expect(
      simulateMapClear(tank, {
        tier: 10,
        mods: ["20% increased Monster Damage", "25% more Monster Life"],
      }).revives_available,
    ).toBe(4);

    expect(
      simulateMapClear(tank, {
        tier: 10,
        mods: [
          "20% increased Monster Damage",
          "25% more Monster Life",
          "Area has patches of Chilled Ground",
          "Monsters have 15% increased Attack, Cast and Movement Speed",
        ],
      }).revives_available,
    ).toBe(2);

    expect(
      simulateMapClear(tank, {
        tier: 10,
        mods: [
          "20% increased Monster Damage",
          "25% more Monster Life",
          "Area has patches of Chilled Ground",
          "Monsters have 15% increased Attack, Cast and Movement Speed",
          "Monsters are Armoured",
          "40% less effect of Curses on Monsters",
        ],
      }).revives_available,
    ).toBe(0);

    expect(
      simulateMapClear(tank, {
        tier: 10,
        mods: ["20% increased Monster Damage"],
        hardcore: true,
      }).revives_available,
    ).toBe(1);
  });

  it("flags Deadeye Ice Shot fixture uncapped Cold Resistance in T15 Waystone", () => {
    const deadeye = loadDeadeyeFixture();
    const res = simulateMapClear(deadeye, {
      tier: 15,
      mods: ["Monster Damage Penetrates 15% Elemental Resistances"],
    });

    expect(res.verdict).toBe("brick");
    expect(res.dangers.some((d) => /Cold/i.test(d.mod))).toBe(true);
    expect(res.estimated_ttk_sec.rare).toBeGreaterThan(0);
  });
});

describe("explainBuildCalc", () => {
  it("explains energy_shield and fire_res on deadeye-ice-shot-lvl92.xml with honest XML provenance", () => {
    const deadeye = loadDeadeyeFixture();

    const esCalc = explainBuildCalc(deadeye, "energy_shield");
    expect(esCalc.stat).toBe("energy_shield");
    expect(esCalc.resolved_value).toBe(1075);
    expect(esCalc.unit).toBe("ES");
    expect(esCalc.source).toBe("pob_xml_stats");
    expect(esCalc.breakdown.some((b) => /Spec:EnergyShieldInc/i.test(b.label) && b.value === "+84%")).toBe(true);
    expect(esCalc.breakdown.some((b) => /Local Armour Base ES/i.test(b.label) && b.value === 448)).toBe(true);
    expect(esCalc.warnings.some((w) => /LuaJIT PoB calculation engine/i.test(w))).toBe(true);

    const fireCalc = explainBuildCalc(deadeye, "fire_res");
    expect(fireCalc.stat).toBe("fire_res");
    expect(fireCalc.resolved_value).toBe(75);
    expect(fireCalc.unit).toBe("%");
    expect(fireCalc.source).toBe("pob_xml_stats");
    expect(fireCalc.breakdown.some((b) => /Campaign Quest Rewards/i.test(b.label))).toBe(true);

    const dpsCalc = explainBuildCalc(deadeye, "dps");
    expect(dpsCalc.resolved_value).toBe(123155);
    expect(dpsCalc.unit).toBe("DPS");

    const msCalc = explainBuildCalc(deadeye, "move_speed");
    expect(msCalc.resolved_value).toBe(140.6);
    expect(msCalc.unit).toBe("%");

    expect(explainBuildCalc(deadeye, "life").resolved_value).toBe(1545);
    expect(explainBuildCalc(deadeye, "evasion").resolved_value).toBe(14940);
    expect(explainBuildCalc(deadeye, "armour").resolved_value).toBe(0);
    expect(explainBuildCalc(deadeye, "ehp").resolved_value).toBe(13826);
    expect(explainBuildCalc(deadeye, "spirit").resolved_value).toBe(151);
    expect(explainBuildCalc(deadeye, "crit_chance").resolved_value).toBe(5.65);
    expect(explainBuildCalc(deadeye, "chaos_res").resolved_value).toBe(53);

    const unknownCalc = explainBuildCalc(deadeye, "nonexistent_stat");
    expect(unknownCalc.unit).toBe("unknown");
    expect(unknownCalc.warnings.some((w) => /Unsupported stat/i.test(w))).toBe(true);
  });

  it("supports es alias and pob_engine snapshot provenance when engine is attached", () => {
    const deadeye = loadDeadeyeFixture();
    const res = explainBuildCalc(deadeye, "es", {
      engine: {
        stats: { EnergyShield: 1290 },
      },
    });
    expect(res.stat).toBe("energy_shield");
    expect(res.resolved_value).toBe(1290);
    expect(res.source).toBe("pob_engine");
    expect(res.warnings.some((w) => /No active LuaJIT/i.test(w))).toBe(false);
  });
});

describe("additional edge cases (keystones, KB scan, evasion/reflect hazards)", () => {
  it("flags reworked keystones and scans POE2_MECHANICS_1_0 for matching ascendancy/uniques", () => {
    const build = makeSyntheticBuild({
      ascendancy: "Ritualist",
      customMods: ["Pain Attunement"],
      items: [
        {
          slot: "Weapon 2",
          name: "Redblade Banner",
          base: "Painted Tower Shield",
          rarity: "unique",
          raw: "",
        },
      ],
    });

    const res = analyzeBuildPatchImpact(build);
    expect(res.findings.some((f) => f.subject === "Pain Attunement" && f.category === "keystone")).toBe(true);
    expect(res.findings.some((f) => f.subject === "Ritualist" && f.source.startsWith("POE2_MECHANICS_1_0:"))).toBe(true);
    expect(res.findings.some((f) => f.subject === "Redblade Banner" && f.source.startsWith("POE2_MECHANICS_1_0:"))).toBe(true);
  });

  it("flags cannot evade on evasion builds and elemental reflect on hit builds", () => {
    const evaBuild = makeSyntheticBuild({
      stats: {
        CombinedDPS: 200_000,
        TotalDPS: 200_000,
        Life: 3200,
        Evasion: 18_000,
        EvadeChance: 68,
        Armour: 0,
        EffectiveBlockChance: 0,
        FireResist: 75,
        ColdResist: 75,
        LightningResist: 75,
        ChaosResist: 50,
      },
    });

    const evadeBrick = simulateMapClear(evaBuild, {
      tier: 14,
      mods: ["Players cannot Evade", "Monsters reflect Elemental Damage"],
    });
    expect(evadeBrick.verdict).toBe("brick");
    expect(evadeBrick.dangers.some((d) => /cannot Evade/i.test(d.mod) && d.severity === "brick")).toBe(true);
    expect(evadeBrick.dangers.some((d) => /reflect/i.test(d.mod) && d.severity === "brick")).toBe(true);
  });
});

describe("simulator ignored resists and PoB2 Item.lua Q20 weapon math", () => {
  it("ignores resistances listed in ignored_resists (e.g. Doryani's Prototype Lightning)", () => {
    const before = { fire: 75, cold: 75, lightning: -120 };
    const after = { fire: 70, cold: 75, lightning: -150 };
    expect(resistViolations(before, after)).toEqual([
      "fire resist drops below cap: 75% -> 70%",
      "lightning resist drops below cap: -120% -> -150%",
    ]);
    expect(resistViolations(before, after, ["LightningResist"])).toEqual([
      "fire resist drops below cap: 75% -> 70%",
    ]);
    expect(resistViolations({ fire: 75, cold: 75, lightning: -120 }, { fire: 75, cold: 75, lightning: -160 }, ["LightningResist"])).toEqual([]);
  });

  it("applies and inverts quality and local % phys as two separate multipliers matching Item.lua", () => {
    // base dmg avg = 100, aps = 1.5, localPhys = 100%, runePhys = 20%, quality = 10%
    // raw avg = 100 * (1 + 1.2) * 1.1 = 242 -> raw pdps = 363
    // clean Q20 = 100 * (1 + 1.0) * 1.2 * 1.5 = 360
    const res = estimateWeaponRawCleanQ20Dps({
      slot: "Weapon 1",
      name: "Test Bow",
      base: "Dualstring Bow",
      rarity: "rare",
      quality: 10,
      runes: ["Perfect Iron Rune"],
      implicits: [],
      explicits: ["100% increased Physical Damage"],
      raw: "Physical Dmg: 242-242\nAttacks per Second: 1.5",
    });
    expect(res.pdps).toBe(360);
    expect(res.dps).toBe(360);
  });
});

describe("simulateUpgradeEfficiency build_health", () => {
  it("attaches closed-loop 6-point build_health verification report", async () => {
    const xml = readFileSync(FIXTURE_PATH, "utf8");
    const res = await simulateUpgradeEfficiency({
      code_or_xml: xml,
      slots: ["Helmet"],
      execute: false,
      candidate_items_override: { Helmet: [] },
    });

    expect(res.build_health).toBeDefined();
    expect(typeof res.build_health!.passed).toBe("boolean");
    expect(typeof res.build_health!.violation_count).toBe("number");
    expect(typeof res.build_health!.warning_count).toBe("number");
    expect(Array.isArray(res.build_health!.violations)).toBe(true);
    expect(Array.isArray(res.build_health!.unbacked_config_flags)).toBe(true);
    expect(Array.isArray(res.build_health!.suggested_fixes)).toBe(true);
    // Deadeye fixture has uncapped resistances so build_health reports concrete errors & fixes.
    expect(res.build_health!.passed).toBe(false);
    expect(res.build_health!.violations.some((v) => v.category === "resistances")).toBe(true);
    expect(res.build_health!.suggested_fixes.length).toBeGreaterThan(0);
  });
});
