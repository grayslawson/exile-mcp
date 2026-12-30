import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import type { ModPoolSpec } from "../types.js";
// @ts-expect-error clean-room zero-dependency ESM script tested directly
import { createOraclePool } from "../../scripts/verify-craft-oracle.mjs";
import { computeCraftOdds } from "./odds.js";
import {
  ALDUR_TRANSFORM_RUNES,
  RUNE_INFLUENCE_NAMES,
  RUNE_INFLUENCE_SPECS,
  STRUCTURAL_CRAFTING_RUNES,
  activatePoolInfluences,
  detectCraftingRunesOnItem,
  findAldurTransformForTarget,
  getAldurEquivalentTargetQueries,
  getRuneForInfluence,
  getRunesForItemClass,
  inferRequiredRuneInfluencesForTargets,
  isRuneInfluence,
} from "./craftingRunes.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, "../..");

const liveCatalog = JSON.parse(readFileSync(resolve(ROOT, "data/live-catalog-1.0.json"), "utf8")) as {
  categories: Record<string, unknown>;
};
const runesData = JSON.parse(readFileSync(resolve(ROOT, "data/runes-1.0.json"), "utf8")) as {
  runes: Record<string, Record<string, { stats?: string[]; isSocketBound?: boolean; limit?: number }>>;
};
const modPools = JSON.parse(
  gunzipSync(readFileSync(resolve(ROOT, "data/mod-pools-1.0.json.gz"))).toString("utf8"),
) as { classes: Record<string, ModPoolSpec> };

const ALL_CATALOG_NAMES = new Set<string>();
for (const items of Object.values(liveCatalog.categories)) {
  const list = Array.isArray(items) ? items : Object.values(items as Record<string, unknown>);
  for (const it of list) {
    const name = typeof it === "string" ? it : (it as { name?: string; text?: string })?.name ?? "";
    if (name) ALL_CATALOG_NAMES.add(name);
  }
}

describe("craftingRunes registry & live-catalog verification", () => {
  const allRegistered = [...RUNE_INFLUENCE_SPECS, ...ALDUR_TRANSFORM_RUNES, ...STRUCTURAL_CRAFTING_RUNES];

  it("includes every rune in both data/live-catalog-1.0.json and data/runes-1.0.json", () => {
    expect(allRegistered).toHaveLength(15);
    for (const spec of allRegistered) {
      expect(ALL_CATALOG_NAMES.has(spec.runeName), `${spec.runeName} missing from live-catalog-1.0.json`).toBe(true);
      expect(runesData.runes[spec.runeName], `${spec.runeName} missing from runes-1.0.json`).toBeDefined();
      expect(spec.runeName).not.toMatch(/atziri|soul core|corruption|recombination/i);
    }
  });

  it("matches modText and socketBound metadata against runes-1.0.json", () => {
    for (const spec of allRegistered) {
      const slotEntries = Object.values(runesData.runes[spec.runeName]!);
      expect(slotEntries.length).toBeGreaterThan(0);
      for (const entry of slotEntries) {
        expect(entry.stats).toContain(spec.modText);
        expect(Boolean(entry.isSocketBound)).toBe(spec.socketBound);
      }
    }
  });

  it("supports isRuneInfluence, getRuneForInfluence, and getRunesForItemClass", () => {
    for (const name of RUNE_INFLUENCE_NAMES) {
      expect(isRuneInfluence(name)).toBe(true);
      expect(getRuneForInfluence(name.toLowerCase())?.influence).toBe(name);
    }
    expect(isRuneInfluence("Base")).toBe(false);
    expect(isRuneInfluence("Desecrated")).toBe(false);
    expect(isRuneInfluence(undefined)).toBe(false);
    expect(getRuneForInfluence("Unknown")).toBeNull();

    expect(getRunesForItemClass("Boots (STR/DEX)").map((r) => r.runeName)).toEqual(["Uhtred's Sidereus"]);
    expect(getRunesForItemClass("Body Armours (STR)").map((r) => r.runeName)).toEqual(["Medved's Tending"]);
    expect(getRunesForItemClass("Grasping Mail").map((r) => r.runeName)).toEqual(["Medved's Tending"]);
    expect(getRunesForItemClass("Helmets (INT)").map((r) => r.runeName)).toEqual(["Vorana's Carnage"]);
    expect(getRunesForItemClass("Gloves (DEX)").map((r) => r.runeName)).toEqual(["Kolr's Hunt", "Katla's Gloom"]);
    expect(getRunesForItemClass("Two Hand Swords").map((r) => r.runeName)).toEqual(["Thrud's Might"]);
    expect(getRunesForItemClass("Wands").map((r) => r.runeName)).toEqual(["Thrud's Might"]);
    expect(getRunesForItemClass("Rings")).toEqual([]);
    expect(getRunesForItemClass("Tower Shields")).toEqual([]);
    expect(getRunesForItemClass("Foci")).toEqual([]);
  });
});

describe("regenerated data/mod-pools-1.0.json.gz Runeforged influence pools", () => {
  it("contains Boots (STR/DEX) Chronomancy Skill Effect Duration with exact weights and ranges", () => {
    const boots = modPools.classes["Boots (STR/DEX)"]!;
    const duration = boots.tiers
      .filter((t) => t.influence === "Chronomancy" && t.id.startsWith("TimeInfluenceIncreasedDuration"))
      .sort((a, b) => a.ilvl - b.ilvl);

    expect(duration).toHaveLength(3);
    expect(duration.map((t) => ({ id: t.id, weight: t.weight, min: t.ranges?.[0]?.min, max: t.ranges?.[0]?.max, wk: t.weightKnown }))).toEqual([
      { id: "TimeInfluenceIncreasedDuration1", weight: 1000, min: 15, max: 19, wk: undefined },
      { id: "TimeInfluenceIncreasedDuration2", weight: 1000, min: 20, max: 29, wk: undefined },
      { id: "TimeInfluenceIncreasedDuration3", weight: 500, min: 30, max: 40, wk: undefined },
    ]);
  });

  it("loads all 6 Runeforged influences with known weights > 1 while keeping Desecrated weightKnown: false", () => {
    const checks: Array<[string, string]> = [
      ["Boots (STR/DEX)", "Chronomancy"],
      ["Body Armours (STR)", "Soul"],
      ["Helmets (STR)", "Berserking"],
      ["Gloves (DEX)", "Marksman"],
      ["Gloves (INT)", "Decay"],
      ["Two Hand Swords", "Destruction"],
      ["Wands", "Destruction"],
    ];

    for (const [clsName, inf] of checks) {
      const cls = modPools.classes[clsName]!;
      const tiers = cls.tiers.filter((t) => t.influence === inf);
      expect(tiers.length, `${clsName} should have ${inf} tiers`).toBeGreaterThan(0);
      expect(tiers.every((t) => t.weight > 1 && t.weightKnown !== false)).toBe(true);
    }

    const allDesecrated = Object.values(modPools.classes).flatMap((c) =>
      c.tiers.filter((t) => t.influence === "Desecrated"),
    );
    expect(allDesecrated.length).toBeGreaterThan(1000);
    expect(allDesecrated.every((t) => t.weightKnown === false)).toBe(true);
  });

  it("keeps oracle baseTiers strictly Base and groups Runeforged tiers under influenceTiers", () => {
    const oracle = createOraclePool();
    const boots = oracle.getClass("Boots (STR/DEX)");
    expect(boots.baseTiers.every((t: { influence: string }) => t.influence === "Base")).toBe(true);
    expect(boots.influenceTiers.Chronomancy.length).toBeGreaterThan(0);
    expect(boots.desecratedTiers.every((t: { influence: string }) => t.influence === "Desecrated")).toBe(true);
  });
});

describe("detectCraftingRunesOnItem", () => {
  it("detects influence runes by stat line or rune name (including curly apostrophes)", () => {
    const byStat = detectCraftingRunesOnItem(["Can roll Chronomancy modifiers", "+1 Suffix Modifier allowed"]);
    expect(byStat.influences).toEqual(["Chronomancy"]);
    expect(byStat.serleTriumph).toBe(true);
    expect(byStat.astridCreativity).toBe(false);
    expect(byStat.matchedRuneNames).toEqual(["Uhtred's Sidereus", "Serle's Triumph"]);

    const byName = detectCraftingRunesOnItem([
      "Thrud’s Might",
      "Passion of Aldur",
      "Can have 1 additional Crafted Modifier",
      "Destroys all Augment Sockets on the item to create a Jewel Socket",
      "Upgrades a socketed Rune",
      "Aldur's Legacy",
    ]);
    expect(byName.influences).toEqual(["Destruction"]);
    expect(byName.aldurRunes.map((r) => r.runeName)).toEqual(["Passion of Aldur"]);
    expect(byName.astridCreativity).toBe(true);
    expect(byName.cadiganEpiphany).toBe(true);
    expect(byName.masterworkRune).toBe(true);
    expect(byName.aldursLegacy).toBe(true);
  });
});

describe("inferRequiredRuneInfluencesForTargets & activatePoolInfluences", () => {
  it("infers Chronomancy via Uhtred's Sidereus for Skill Effect Duration on Boots", () => {
    const boots = modPools.classes["Boots (STR/DEX)"]!;
    const analysis = inferRequiredRuneInfluencesForTargets(
      boots,
      ["+# to maximum Life", "#% increased Skill Effect Duration"],
      82,
    );

    expect(analysis.baseTargets).toEqual(["+# to maximum Life"]);
    expect(analysis.requiredInfluences).toEqual(["Chronomancy"]);
    expect(analysis.requiredRunes.map((r) => r.runeName)).toEqual(["Uhtred's Sidereus"]);
    expect(analysis.targetToInfluence["#% increased Skill Effect Duration"]).toBe("Chronomancy");
    expect(analysis.conflicts).toEqual([]);
    expect(analysis.unmatchedTargets).toEqual([]);
  });

  it("reports ilvl-blocked Runeforged targets and multiple-influence conflicts", () => {
    const boots = modPools.classes["Boots (STR/DEX)"]!;
    const lowIlvl = inferRequiredRuneInfluencesForTargets(boots, ["#% increased Skill Effect Duration"], 40);
    expect(lowIlvl.requiredInfluences).toEqual([]);
    expect(lowIlvl.unmatchedTargets).toEqual(["#% increased Skill Effect Duration"]);
    expect(lowIlvl.notes[0]).toMatch(/ilvl 45\+/i);

    const gloves = modPools.classes["Gloves (DEX)"]!;
    const bothGloves = inferRequiredRuneInfluencesForTargets(
      gloves,
      ["#% increased Projectile Damage", "#% increased Ignite Magnitude"],
      82,
    );
    expect(bothGloves.requiredInfluences).toEqual(["Marksman", "Decay"]);
    expect(bothGloves.conflicts.length).toBeGreaterThan(0);
    expect(bothGloves.conflicts[0]).toMatch(/1-socket/i);
  });

  it("promotes only active influences in activatePoolInfluences and feeds exact weights to computeCraftOdds", () => {
    const boots = modPools.classes["Boots (STR/DEX)"]!;
    const unactivated = computeCraftOdds({
      pool: boots,
      ilvl: 82,
      target: "#% increased Skill Effect Duration",
      lever: "exalt",
      omen: "Omen of Dextral Exaltation",
    });
    expect(unactivated.hitProbability).toBe(0);

    const activatedPool = activatePoolInfluences(boots, ["Chronomancy"]);
    const durationTiers = activatedPool.tiers.filter((t) => t.id.startsWith("TimeInfluenceIncreasedDuration"));
    expect(durationTiers).toHaveLength(3);
    expect(durationTiers.every((t) => t.influence === "Base" && t.sourceInfluence === "Chronomancy")).toBe(true);
    expect(activatedPool.tiers.some((t) => isRuneInfluence(t.influence))).toBe(false);

    const activated = computeCraftOdds({
      pool: activatedPool,
      ilvl: 82,
      target: "#% increased Skill Effect Duration",
      lever: "exalt",
      omen: "Omen of Dextral Exaltation",
    });
    expect(activated.targetWeight).toBe(2500); // 1000 + 1000 + 500
    expect(activated.hitProbability).toBeGreaterThan(0);
    expect(activated.weightSource).not.toBe("desecrated_unknown");

    // Inactive influences on gloves must be excluded when only Marksman is activated
    const gloves = modPools.classes["Gloves (DEX)"]!;
    const marksmanOnly = activatePoolInfluences(gloves, ["Marksman"]);
    expect(marksmanOnly.tiers.some((t) => t.sourceInfluence === "Marksman")).toBe(true);
    expect(marksmanOnly.tiers.some((t) => t.sourceInfluence === "Decay" || t.influence === "Decay")).toBe(false);
  });
});

describe("Aldur element-transform rune helpers", () => {
  it("resolves the matching Aldur rune for weapon/caster single-element targets", () => {
    const passion = findAldurTransformForTarget("Wands", "+3 to Level of all Fire Spell Skills");
    expect(passion?.runeName).toBe("Passion of Aldur");
    expect(getAldurEquivalentTargetQueries("+3 to Level of all Fire Spell Skills", passion!)).toEqual([
      "+3 to Level of all Cold Spell Skills",
      "+3 to Level of all Lightning Spell Skills",
    ]);

    const breath = findAldurTransformForTarget("Bows", "T1 flat cold damage");
    expect(breath?.runeName).toBe("Breath of Aldur");
    expect(getAldurEquivalentTargetQueries("T1 flat cold damage", breath!)).toEqual([
      "T1 flat fire damage",
      "T1 flat lightning damage",
    ]);

    const ire = findAldurTransformForTarget("Staves", "LIGHTNING DAMAGE");
    expect(ire?.runeName).toBe("Ire of Aldur");
    expect(getAldurEquivalentTargetQueries("LIGHTNING DAMAGE", ire!)).toEqual([
      "FIRE DAMAGE",
      "COLD DAMAGE",
    ]);

    const betrayal = findAldurTransformForTarget("Two Hand Swords", "Adds Chaos Damage");
    expect(betrayal?.runeName).toBe("Betrayal of Aldur");
    expect(getAldurEquivalentTargetQueries("Adds Chaos Damage", betrayal!)).toEqual([
      "Adds Fire Damage",
      "Adds Cold Damage",
      "Adds Lightning Damage",
    ]);
  });

  it("returns null for ineligible slots, non-elemental targets, or multi-element targets", () => {
    expect(findAldurTransformForTarget("Boots (STR)", "Fire Damage")).toBeNull();
    expect(findAldurTransformForTarget("Rings", "Fire Damage")).toBeNull();
    expect(findAldurTransformForTarget("Tower Shields", "Fire Damage")).toBeNull();
    expect(findAldurTransformForTarget("Foci", "Fire Spell Skills")).toBeNull();
    expect(findAldurTransformForTarget("Wands", "Elemental Damage")).toBeNull();
    expect(findAldurTransformForTarget("Wands", "Fire and Cold Damage")).toBeNull();

    const passion = ALDUR_TRANSFORM_RUNES.find((r) => r.runeName === "Passion of Aldur")!;
    expect(getAldurEquivalentTargetQueries("Cold Damage", passion)).toEqual([]);
  });
});
