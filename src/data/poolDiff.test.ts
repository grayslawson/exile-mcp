import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  CORE_BENCHMARK_BASES,
  CORE_POE2_CLASSES,
  diffModPoolPacks,
  formatModPoolDiffMarkdown,
  validateModPoolPack,
} from "./poolDiff.js";
import type { BundledModPoolPack } from "./pools.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const BUNDLED_POOL_PATH = resolve(__dirname, "../../data/mod-pools-1.0.json.gz");

function loadRealBundledPack(): BundledModPoolPack {
  const gz = readFileSync(BUNDLED_POOL_PATH);
  return JSON.parse(gunzipSync(gz).toString("utf8")) as BundledModPoolPack;
}

function makeSyntheticPack(opts: {
  sourceVersion: string;
  extraClasses?: Record<string, Array<{ id: string; name: string; weight: number; ilvl: number; influence?: string }>>;
  extraBases?: Record<string, string>;
  omitClass?: string;
  overrideWandWeights?: Record<string, number>;
}): BundledModPoolPack {
  const classes: BundledModPoolPack["classes"] = {};
  for (const cls of CORE_POE2_CLASSES) {
    if (opts.omitClass === cls) continue;
    classes[cls] = {
      itemClass: cls,
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: [
        {
          id: `${cls.toLowerCase().replace(/[^a-z0-9]/g, "_")}_t1`,
          group: "PrimaryGroup",
          name: "Tier 1 Mod",
          text: "+100 Primary Stat",
          side: "prefix",
          ilvl: 82,
          weight: cls === "Wands" && opts.overrideWandWeights?.["t1"] !== undefined ? opts.overrideWandWeights["t1"] : 1000,
          tier: 1,
        },
        {
          id: `${cls.toLowerCase().replace(/[^a-z0-9]/g, "_")}_t2`,
          group: "PrimaryGroup",
          name: "Tier 2 Mod",
          text: "+70 Primary Stat",
          side: "suffix",
          ilvl: 68,
          weight: cls === "Wands" && opts.overrideWandWeights?.["t2"] !== undefined ? opts.overrideWandWeights["t2"] : 500,
          tier: 2,
        },
      ],
    };
  }

  for (const [cls, rawTiers] of Object.entries(opts.extraClasses ?? {})) {
    classes[cls] = {
      itemClass: cls,
      maxPrefixes: 3,
      maxSuffixes: 3,
      tiers: rawTiers.map((t, idx) => ({
        id: t.id,
        group: `Group_${idx}`,
        name: t.name,
        text: t.name,
        side: idx % 2 === 0 ? "prefix" : "suffix",
        ilvl: t.ilvl,
        weight: t.weight,
        tier: idx + 1,
        ...(t.influence ? { influence: t.influence } : {}),
      })),
    };
  }

  const baseClassByName: Record<string, string> = {};
  const baseTargetClass = classes["Wands"] ? "Wands" : Object.keys(classes)[0]!;
  for (const b of CORE_BENCHMARK_BASES) {
    baseClassByName[b] = baseTargetClass;
  }
  for (let i = 0; i < 105; i++) {
    baseClassByName[`Synthetic Base ${i}`] = baseTargetClass;
  }
  for (const [b, c] of Object.entries(opts.extraBases ?? {})) {
    baseClassByName[b] = c;
  }

  return {
    patch: "1.0",
    sourceVersion: opts.sourceVersion,
    classes,
    baseClassByName,
  };
}

describe("poolDiff & mod-pool validation", () => {
  it("validates the real bundled data/mod-pools-1.0.json.gz with ok: true and zero errors", () => {
    const pack = loadRealBundledPack();
    const result = validateModPoolPack(pack);

    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
    expect(result.stats.classes).toBeGreaterThanOrEqual(100);
    expect(result.stats.tiers).toBeGreaterThan(10000);
    expect(result.stats.bases).toBeGreaterThanOrEqual(1000);

    for (const cls of CORE_POE2_CLASSES) {
      expect(pack.classes[cls]?.tiers.length).toBeGreaterThan(0);
    }
    for (const base of CORE_BENCHMARK_BASES) {
      expect(pack.baseClassByName[base]).toBeTruthy();
    }
  });

  it("diffs synthetic prev/next packs with added Traps/Swords classes, new bases, and weight shifts", () => {
    // Include 30 tiers on Wands that shift weight to verify top-25 truncation and sorting
    const manyPrevTiers = Array.from({ length: 30 }, (_, i) => ({
      id: `shift_tier_${i + 1}`,
      name: `Shift Tier ${i + 1}`,
      weight: 1000,
      ilvl: 50 + (i % 30),
    }));
    const manyNextTiers = manyPrevTiers.map((t, i) => ({
      ...t,
      weight: 1000 + (i + 1) * 50, // +5% .. +150%
    }));

    const prev = makeSyntheticPack({
      sourceVersion: "0.5.5.10",
      extraClasses: {
        LegacyClass: [{ id: "old_1", name: "Old Mod", weight: 200, ilvl: 40 }],
        FocusExtras: manyPrevTiers,
      },
      extraBases: {
        "Deprecated Relic": "LegacyClass",
      },
      overrideWandWeights: { t1: 1000, t2: 500 },
    });

    const next = makeSyntheticPack({
      sourceVersion: "1.0.0",
      extraClasses: {
        Traps: [{ id: "trap_throw_speed_1", name: "Trap Throwing Speed", weight: 800, ilvl: 78 }],
        Swords: [{ id: "sword_local_phys_1", name: "Tyrannical", weight: 25, ilvl: 82 }],
        FocusExtras: manyNextTiers,
      },
      extraBases: {
        "Conqueror's Blade": "Swords",
        "Wraeclast Trap": "Traps",
      },
      overrideWandWeights: { t1: 250, t2: 1500 }, // -75% and +200%
    });

    const diff = diffModPoolPacks(prev, next);

    expect(diff.prevVersion).toBe("0.5.5.10");
    expect(diff.nextVersion).toBe("1.0.0");
    expect(diff.addedClasses).toEqual(["Swords", "Traps"]);
    expect(diff.removedClasses).toEqual(["LegacyClass"]);
    expect(diff.addedBases).toEqual(["Conqueror's Blade", "Wraeclast Trap"]);
    expect(diff.removedBases).toEqual(["Deprecated Relic"]);
    expect(diff.nextClassCount).toBe(diff.prevClassCount + 1);
    expect(diff.nextBaseCount).toBe(diff.prevBaseCount + 1);

    // Capped to top 25 largest |deltaPct| changes
    expect(diff.weightChanges).toHaveLength(25);
    expect(diff.weightChanges[0]).toEqual({
      itemClass: "Wands",
      tierId: "wands_t2",
      name: "Tier 2 Mod",
      prevWeight: 500,
      nextWeight: 1500,
      deltaPct: 200,
    });
    expect(diff.weightChanges[1]?.tierId).toBe("shift_tier_30");
    expect(diff.weightChanges[1]?.deltaPct).toBe(150);
  });

  it("catches dropped core classes, NaN/negative weights, invalid ilvls, duplicate keys, and bad bases", () => {
    const missingCore = makeSyntheticPack({
      sourceVersion: "1.0.0-broken",
      omitClass: "Wands",
    });
    const missingRes = validateModPoolPack(missingCore);
    expect(missingRes.ok).toBe(false);
    expect(missingRes.errors.some((e) => e.includes('Missing core item class "Wands"'))).toBe(true);

    const corrupted = makeSyntheticPack({
      sourceVersion: "1.0.0-corrupt",
      extraClasses: {
        Traps: [
          { id: "dup_mod", name: "Bad Weight", weight: Number.NaN, ilvl: 50 },
          { id: "dup_mod", name: "Neg Weight", weight: -10, ilvl: -5 },
        ],
      },
      extraBases: {
        "Ghost Base": "NonexistentClass",
      },
    });
    // Also reduce baseCount below 100
    corrupted.baseClassByName = { "Ghost Base": "NonexistentClass" };

    const corruptRes = validateModPoolPack(corrupted);
    expect(corruptRes.ok).toBe(false);
    expect(corruptRes.errors.some((e) => e.includes("NaN, negative, or non-finite weight"))).toBe(true);
    expect(corruptRes.errors.some((e) => e.includes("NaN, negative, or non-finite ilvl"))).toBe(true);
    expect(corruptRes.errors.some((e) => e.includes("duplicate (itemClass, id, influence)"))).toBe(true);
    expect(corruptRes.errors.some((e) => e.includes("at least 100 mapped bases"))).toBe(true);
    expect(corruptRes.errors.some((e) => e.includes("mapped to missing class"))).toBe(true);
  });

  it("formats a crisp Markdown report for diff and validation results", () => {
    const prev = makeSyntheticPack({
      sourceVersion: "0.5.5.10",
      overrideWandWeights: { t1: 1000, t2: 500 },
    });
    const next = makeSyntheticPack({
      sourceVersion: "1.0.0",
      extraClasses: {
        Traps: [{ id: "trap_1", name: "Trap Speed", weight: 500, ilvl: 75 }],
        Swords: [{ id: "sword_1", name: "Merciless", weight: 25, ilvl: 82 }],
        "One Hand Swords": [{ id: "1h_sword_1", name: "Tempered", weight: 400, ilvl: 75 }],
        "Two Hand Swords": [{ id: "2h_sword_1", name: "Tyrannical", weight: 250, ilvl: 82 }],
        Daggers: [{ id: "dagger_1", name: "Spell Crit", weight: 400, ilvl: 75 }],
        Spears: [{ id: "spear_1", name: "Impaling", weight: 400, ilvl: 75 }],
        "Tower Shields": [{ id: "tower_1", name: "Stalwart", weight: 400, ilvl: 75 }],
        "Crest Shields": [{ id: "crest_1", name: "Aegis", weight: 400, ilvl: 75 }],
        Targes: [{ id: "targe_1", name: "Parrying", weight: 400, ilvl: 75 }],
      },
      extraBases: {
        "Conqueror's Blade": "Swords",
        "Bladed Spear": "Spears",
      },
      overrideWandWeights: { t1: 600, t2: 500 },
    });

    const diff = diffModPoolPacks(prev, next);
    const validation = validateModPoolPack(next);
    const md = formatModPoolDiffMarkdown(diff, validation);

    expect(md).toContain("## PoE2 Mod-Pool Cutover Report (0.5.5.10 -> 1.0.0)");
    expect(md).toContain("**Validation:** PASS (0 errors, 0 warnings)");
    expect(md).toContain("`Swords`");
    expect(md).toContain("`Traps`");
    expect(md).toContain("`Conqueror's Blade`");
    expect(md).toContain("-40.00%");
  });
});
