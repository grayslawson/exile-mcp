import { describe, expect, it } from "vitest";
import type { ParsedPobBuild } from "./parser.js";
import { analyzeBuildPatchImpact } from "./patchImpact.js";

function makeBuild(overrides: Partial<ParsedPobBuild> = {}): ParsedPobBuild {
  return {
    className: "Witch",
    ascendancy: "Stormweaver",
    level: 90,
    mainSkill: "Spark",
    mainSkillGroup: 0,
    stats: {
      CombinedDPS: 200_000,
      TotalDPS: 200_000,
      Life: 2500,
      EnergyShield: 1200,
      TotalEHP: 20_000,
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 60,
    },
    config: {},
    items: [],
    skillGroups: [],
    passiveNodeIds: [],
    ...overrides,
  };
}

describe("analyzeBuildPatchImpact", () => {
  it("strips trailing 'Support' unconditionally even when isSupport is false", () => {
    const build = makeBuild({
      skillGroups: [
        {
          label: "Main",
          enabled: true,
          gems: [
            { name: "Arcane Tempo Support", level: 20, quality: 0, enabled: true, isSupport: false },
            { name: "Supercritical Support", level: 20, quality: 0, enabled: true, isSupport: false },
            { name: "Volatility Support", level: 20, quality: 0, enabled: true, isSupport: false },
          ],
        },
      ],
    });

    const res = analyzeBuildPatchImpact(build);
    expect(res.findings.some((f) => f.subject === "Arcane Tempo Support" && f.severity === "changed")).toBe(true);
    expect(res.findings.some((f) => f.subject === "Supercritical Support" && f.severity === "nerf")).toBe(true);
    expect(res.findings.some((f) => f.subject === "Volatility Support" && f.severity === "breaking")).toBe(true);
  });

  it("keeps Volatility config finding when the Volatility gem is disabled, clears it when enabled", () => {
    const disabledGem = makeBuild({
      config: { conditionVolatility: true },
      skillGroups: [
        {
          label: "Disabled",
          enabled: true,
          gems: [{ name: "Volatility", level: 20, quality: 0, enabled: false, isSupport: true }],
        },
      ],
    });
    const resDisabled = analyzeBuildPatchImpact(disabledGem);
    expect(resDisabled.findings.some((f) => f.subject === "Volatility (Config / Custom Mods)")).toBe(true);

    const enabledGem = makeBuild({
      config: { conditionVolatility: true },
      skillGroups: [
        {
          label: "Enabled",
          enabled: true,
          gems: [{ name: "Volatility", level: 20, quality: 0, enabled: true, isSupport: true }],
        },
      ],
    });
    const resEnabled = analyzeBuildPatchImpact(enabledGem);
    expect(resEnabled.findings.some((f) => f.subject === "Volatility")).toBe(true);
    expect(resEnabled.findings.some((f) => f.subject === "Volatility (Config / Custom Mods)")).toBe(false);
  });

  it("flags Quiver +2 Projectile Skills as breaking and ignores +1", () => {
    const badQuiver = makeBuild({
      items: [
        {
          slot: "Weapon 2",
          name: "Eagle Point",
          base: "Volant Quiver",
          rarity: "rare",
          implicits: [],
          explicits: ["+2 to Level of all Projectile Skills"],
        },
      ],
    });
    expect(analyzeBuildPatchImpact(badQuiver).findings.some((f) => f.subject.includes("Quiver +2 Projectile Skills") && f.severity === "breaking")).toBe(true);

    const goodQuiver = makeBuild({
      items: [
        {
          slot: "Weapon 2",
          name: "Eagle Point",
          base: "Volant Quiver",
          rarity: "rare",
          implicits: [],
          explicits: ["+1 to Level of all Projectile Skills"],
        },
      ],
    });
    expect(analyzeBuildPatchImpact(goodQuiver).findings.some((f) => f.subject.includes("Quiver +2 Projectile Skills"))).toBe(false);
  });

  it("rates Fox Idol as nerf in Body Armour and changed elsewhere", () => {
    const inBody = makeBuild({
      items: [
        {
          slot: "Body Armour",
          name: "Test Chest",
          base: "Vaal Cuirass",
          rarity: "rare",
          implicits: [],
          explicits: [],
          runes: ["Fox Idol"],
        },
      ],
    });
    const inBodyFinding = analyzeBuildPatchImpact(inBody).findings.find((f) => f.subject === "Fox Idol");
    expect(inBodyFinding?.severity).toBe("nerf");

    const inHelm = makeBuild({
      items: [
        {
          slot: "Helmet",
          name: "Test Helm",
          base: "Greathelm",
          rarity: "rare",
          implicits: [],
          explicits: [],
          runes: ["Fox Idol"],
        },
      ],
    });
    const inHelmFinding = analyzeBuildPatchImpact(inHelm).findings.find((f) => f.subject === "Fox Idol");
    expect(inHelmFinding?.severity).toBe("changed");
  });

  it("flags duplicate Soul Core of Quipolatl as breaking and single copy as info", () => {
    const single = makeBuild({
      items: [
        { slot: "Helmet", name: "Helm", base: "Cap", rarity: "rare", implicits: [], explicits: [], runes: ["Soul Core of Quipolatl"] },
      ],
    });
    const singleFinding = analyzeBuildPatchImpact(single).findings.find((f) => f.subject === "Soul Core of Quipolatl");
    expect(singleFinding?.severity).toBe("info");

    const dup = makeBuild({
      items: [
        { slot: "Helmet", name: "Helm", base: "Cap", rarity: "rare", implicits: [], explicits: [], runes: ["Soul Core of Quipolatl"] },
        { slot: "Boots", name: "Boots", base: "Greaves", rarity: "rare", implicits: [], explicits: [], runes: ["Soul Core of Quipolatl"] },
      ],
    });
    const dupFinding = analyzeBuildPatchImpact(dup).findings.find((f) => f.subject === "Soul Core of Quipolatl");
    expect(dupFinding?.severity).toBe("breaking");
  });

  it("flags exact legacy Vision Rune only, never Perfect/Greater/Lesser Vision Rune or Tempered Runes", () => {
    const legacy = makeBuild({
      items: [
        { slot: "Helmet", name: "Helm", base: "Cap", rarity: "rare", implicits: [], explicits: [], runes: ["Vision Rune"] },
      ],
    });
    expect(analyzeBuildPatchImpact(legacy).findings.some((f) => f.subject === "Vision Rune" && f.severity === "breaking")).toBe(true);

    const live = makeBuild({
      items: [
        {
          slot: "Helmet",
          name: "Helm",
          base: "Cap",
          rarity: "rare",
          implicits: [],
          explicits: [],
          runes: ["Perfect Vision Rune", "Greater Vision Rune", "Lesser Vision Rune"],
        },
        {
          slot: "Weapon 1",
          name: "Sword",
          base: "Longsword",
          rarity: "rare",
          implicits: [],
          explicits: [],
          runes: ["Lesser Tempered Rune", "Tempered Rune", "Greater Tempered Rune"],
        },
      ],
    });
    expect(analyzeBuildPatchImpact(live).findings.some((f) => /Vision Rune|Tempered Rune/i.test(f.subject))).toBe(false);
  });

  it("reports Ascendancy patch impact across Blood Mage, Witch Hunter, Acolyte of Chayula, and Martial Artist", () => {
    const bm = analyzeBuildPatchImpact(makeBuild({ ascendancy: "Blood Mage" }));
    expect(bm.findings.some((f) => f.category === "ascendancy" && f.subject === "Blood Mage" && f.severity === "info")).toBe(true);

    const wh = analyzeBuildPatchImpact(makeBuild({ ascendancy: "Witch Hunter" }));
    expect(wh.findings.some((f) => f.subject === "Witch Hunter — Sorcery Ward" && f.severity === "nerf")).toBe(true);

    const aoc = analyzeBuildPatchImpact(makeBuild({ ascendancy: "Acolyte of Chayula" }));
    expect(aoc.findings.some((f) => f.subject === "Acolyte of Chayula" && f.severity === "changed")).toBe(true);

    const ma = analyzeBuildPatchImpact(makeBuild({ ascendancy: "Martial Artist" }));
    expect(ma.findings.some((f) => f.subject === "Martial Artist" && f.severity === "nerf")).toBe(true);
  });

  it("uses exact/word-boundary matching in scanMechanicsKb so short names do not collide as substrings", () => {
    const build = makeBuild({
      skillGroups: [
        {
          label: "Main",
          enabled: true,
          gems: [
            { name: "Supercritical", level: 20, quality: 0, enabled: true, isSupport: true },
          ],
        },
      ],
      items: [
        {
          slot: "Ring 1",
          name: "Crit",
          base: "Iron Ring",
          rarity: "unique",
          implicits: [],
          explicits: [],
        },
      ],
    });

    // "Crit" is a substring of "Supercritical" (not a whole word), so it must NOT be skipped.
    const res = analyzeBuildPatchImpact(build);
    expect(res.findings.some((f) => f.subject === "Supercritical")).toBe(true);
    expect(res.findings.some((f) => f.subject === "Crit" && f.category === "unique")).toBe(true);
  });
});
