import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
// @ts-expect-error clean-room zero-dependency ESM script tested directly
import {
  IllegalActionError,
  InvariantViolationError,
  applyAction,
  assertInvariants,
  comparePlans,
  createItem,
  createOraclePool,
  mulberry32,
  runSelfCheck,
  simulatePlan,
} from "../../scripts/verify-craft-oracle.mjs";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ORACLE_PATH = resolve(__dirname, "../../scripts/verify-craft-oracle.mjs");

const pool = createOraclePool();

describe("PoE 2 1.0.0c clean-room crafting oracle", () => {
  it("has zero imports from src/crafting/ and uses only built-in node modules", () => {
    const src = readFileSync(ORACLE_PATH, "utf8");
    const importLines = [...src.matchAll(/^\s*import\s+.+?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
    expect(importLines.length).toBeGreaterThan(0);
    for (const spec of importLines) {
      expect(spec.startsWith("node:")).toBe(true);
    }
    const dynamicImports = [...src.matchAll(/\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1]);
    expect(dynamicImports).toEqual([]);
  });

  it("loads data/mod-pools-1.0.json.gz and cleanly separates Desecrated (w<=1) from Base pools", () => {
    const summary = pool.summary();
    expect(summary.classCount).toBeGreaterThanOrEqual(100);
    expect(summary.baseTierCount).toBeGreaterThan(10000);
    expect(summary.desecratedTierCount).toBeGreaterThan(1000);

    const rings = pool.getClass("Breach Ring");
    expect(rings.itemClass).toBe("Rings");
    expect(rings.baseTiers.every((t: any) => t.influence !== "Desecrated" && t.weight >= 100)).toBe(true);
    expect(rings.desecratedTiers.every((t: any) => t.influence === "Desecrated" && t.weight <= 1)).toBe(true);
  });

  it("rejects all illegal actions cleanly with IllegalActionError", () => {
    const rng = mulberry32(42);
    const rings = pool.getClass("Rings");
    const pMods = rings.baseTiers.filter((t: any) => t.side === "prefix");
    const sMods = rings.baseTiers.filter((t: any) => t.side === "suffix");

    const pickDistinct = (list: any[], count: number) => {
      const out: any[] = [];
      const seen = new Set<string>();
      for (const t of list) {
        if (seen.has(t.group)) continue;
        seen.add(t.group);
        out.push({ ...t, source: "base", fractured: false });
        if (out.length === count) break;
      }
      return out;
    };

    // 1. Corrupted item cannot be modified
    const corruptedItem = createItem({ itemClass: "Rings", ilvl: 82, rarity: "rare", corrupted: true, mods: [] });
    expect(() => applyAction(corruptedItem, { type: "exalt" }, pool, rng)).toThrow(IllegalActionError);

    // 2. Exalt on full 6/6 Rare rejected
    const fullRare = createItem({
      itemClass: "Rings",
      ilvl: 82,
      rarity: "rare",
      mods: [...pickDistinct(pMods, 3), ...pickDistinct(sMods, 3)],
    });
    expect(() => applyAction(fullRare, { type: "exalt" }, pool, rng)).toThrow(IllegalActionError);
    expect(() => applyAction(fullRare, { type: "exalt", omens: ["sinistral_exaltation"] }, pool, rng)).toThrow(
      IllegalActionError,
    );

    // 3. Greater Essence (magic -> rare) rejected on Normal and Rare
    const normalRing = createItem({ itemClass: "Rings", ilvl: 82, rarity: "normal", mods: [] });
    expect(() =>
      applyAction(normalRing, { type: "essence_magic_to_rare", mod: sMods[0] }, pool, rng),
    ).toThrow(IllegalActionError);
    expect(() =>
      applyAction(fullRare, { type: "essence_magic_to_rare", mod: sMods[0] }, pool, rng),
    ).toThrow(IllegalActionError);

    // 4. Annul on all-fractured Rare rejected
    const allFractured = createItem({
      itemClass: "Rings",
      ilvl: 82,
      rarity: "rare",
      mods: pickDistinct(pMods, 2).map((m) => ({ ...m, fractured: true })),
    });
    expect(() => applyAction(allFractured, { type: "annul" }, pool, rng)).toThrow(IllegalActionError);

    // 5. Fracture Orb rejected when < 4 non-fractured, non-Desecrated mods (3 base + 1 Desecrated)
    const threePlusDesec = createItem({
      itemClass: "Rings",
      ilvl: 82,
      rarity: "rare",
      mods: [
        ...pickDistinct(pMods, 3),
        { ...rings.desecratedTiers[0], source: "desecrated", fractured: false },
      ],
    });
    expect(() => applyAction(threePlusDesec, { type: "fracture_orb" }, pool, rng)).toThrow(IllegalActionError);

    // 6. Forgemark rejected on Desecrated mod; Bloodvial rejected on prefix & count > 1
    const withDesec = createItem({
      itemClass: "Rings",
      ilvl: 82,
      rarity: "rare",
      mods: [
        ...pickDistinct(pMods, 1),
        ...pickDistinct(sMods, 2),
        { ...rings.desecratedTiers[0], source: "desecrated", fractured: false },
      ],
    });
    expect(() => applyAction(withDesec, { type: "apply_forgemark", modIndex: 3 }, pool, rng)).toThrow(
      IllegalActionError,
    );
    expect(() => applyAction(withDesec, { type: "apply_bloodvial", modIndex: 0 }, pool, rng)).toThrow(
      IllegalActionError,
    );

    const markedBv1 = applyAction(withDesec, { type: "apply_bloodvial", modIndex: 1 }, pool, rng).item;
    expect(() => applyAction(markedBv1, { type: "apply_bloodvial", modIndex: 2 }, pool, rng)).toThrow(
      IllegalActionError,
    );

    // 7. 2nd Reforge / Forgemark / Bloodvial rejected after reforgedOnce === true
    const reforged = applyAction(markedBv1, { type: "execute_reforge" }, pool, rng).item;
    expect(reforged.reforgedOnce).toBe(true);
    expect(() => applyAction(reforged, { type: "apply_forgemark", modIndex: 0 }, pool, rng)).toThrow(
      IllegalActionError,
    );
    expect(() => applyAction(reforged, { type: "apply_bloodvial", modIndex: 2 }, pool, rng)).toThrow(
      IllegalActionError,
    );
    expect(() => applyAction(reforged, { type: "execute_reforge" }, pool, rng)).toThrow(IllegalActionError);
  });

  it("asserts hard invariants with InvariantViolationError on corrupted transitions", () => {
    const rings = pool.getClass("Rings");
    const m0 = { ...rings.baseTiers[0], source: "base", fractured: true };
    const m1 = { ...rings.baseTiers[0], source: "base", fractured: false };
    const prev = createItem({ itemClass: "Rings", ilvl: 82, rarity: "rare", mods: [m0] });
    const badDuplicate = createItem({ itemClass: "Rings", ilvl: 82, rarity: "rare", mods: [m0, m1] });
    expect(() => assertInvariants(prev, badDuplicate, rings, [], "test")).toThrow(InvariantViolationError);

    const badFracturedDesec = createItem({
      itemClass: "Rings",
      ilvl: 82,
      rarity: "rare",
      mods: [{ ...rings.desecratedTiers[0], source: "desecrated", fractured: true }],
    });
    expect(() => assertInvariants(null, badFracturedDesec, rings, [], "test")).toThrow(InvariantViolationError);
  });

  it("supports multi-fracture batch k=4 Reforge (3 Forgemarks + 1 Bloodvial -> 4 fractured mods)", () => {
    const belts = pool.getClass("Belts");
    const seen = new Set<string>();
    const seedMods: any[] = [];
    for (const t of belts.baseTiers) {
      if (t.side !== "prefix" || t.reqIlvl > 80 || seen.has(t.group)) continue;
      seen.add(t.group);
      seedMods.push({ ...t, source: "base", fractured: false });
      if (seedMods.length === 3) break;
    }
    const suf = belts.baseTiers.find((t: any) => t.side === "suffix" && t.reqIlvl <= 80 && !seen.has(t.group));
    seedMods.push({ ...suf, source: "base", fractured: false });

    const sim = simulatePlan(
      {
        initialItem: { itemClass: "Belts", baseName: "Long Belt", ilvl: 80, rarity: "rare", mods: seedMods },
        steps: [
          { type: "apply_forgemark", modIndex: 0, tier: "greater" },
          { type: "apply_forgemark", modIndex: 1, tier: "greater" },
          { type: "apply_forgemark", modIndex: 2, tier: "greater" },
          { type: "apply_bloodvial", modIndex: 3, clan: "sevira" },
          { type: "execute_reforge" },
        ],
        isSuccess: (it: any) =>
          it.reforgedOnce === true &&
          it.mods.filter((m: any) => m.fractured).length === 4 &&
          it.mods.filter((m: any) => m.fractured && m.source === "forgemark").length === 3 &&
          it.mods.filter((m: any) => m.fractured && m.source === "bloodvial" && m.side === "suffix").length === 1,
      },
      { pool, trials: 300, seed: 9001 },
    );

    expect(sim.successRate).toBe(1);
    expect(sim.avgFracturedAtEnd).toBe(4);
    expect(sim.legalityErrors).toBe(0);
  });

  it("models Sanguar Upgrading Forgemark (ilvl <= 35) as +1 tier upgrade without randomizing or fracturing", () => {
    const rng = mulberry32(77);
    const belts = pool.getClass("Belts");
    const t7Life = belts.baseTiers.find((t: any) => t.group === "115" && t.reqIlvl <= 35 && t.tier === 7);
    expect(t7Life).toBeTruthy();

    const item0 = createItem({
      itemClass: "Belts",
      ilvl: 35,
      rarity: "rare",
      mods: [{ ...t7Life, source: "base", fractured: false }],
    });
    const marked = applyAction(item0, { type: "apply_upgrading_forgemark", modIndex: 0, variant: "sanguar_thread" }, pool, rng).item;
    const reforged = applyAction(marked, { type: "execute_reforge" }, pool, rng).item;

    expect(reforged.reforgedOnce).toBe(true);
    expect(reforged.mods).toHaveLength(1);
    expect(reforged.mods[0].group).toBe(t7Life.group);
    expect(reforged.mods[0].tier).toBe(6);
    expect(reforged.mods[0].fractured).toBe(false);
  });

  it("matches analytical vs Monte Carlo parity (Ring ilvl82 T1 Life Perfect Exalt 1000/48050 within 3σ)", () => {
    const trials = 25000;
    const pExpected = 1000 / 48050;
    const sigma = Math.sqrt((pExpected * (1 - pExpected)) / trials);

    const sim = simulatePlan(
      {
        initialItem: { itemClass: "Rings", baseName: "Breach Ring", ilvl: 82, rarity: "rare", mods: [] },
        steps: [{ type: "exalt", tier: "perfect" }],
        isSuccess: (it: any) => it.mods.some((m: any) => m.id === "IncreasedLife8"),
      },
      { pool, trials, seed: 4242 },
    );

    expect(sim.legalityErrors).toBe(0);
    expect(Math.abs(sim.successRate - pExpected)).toBeLessThanOrEqual(3 * sigma);
  });

  it("models Catalysing Exaltation (Breach Ring 40% = 9x) matching 73.529% analytical odds and consuming quality", () => {
    const trials = 8000;
    const pExpected = (5000 * 9) / (21200 - 5000 + 5000 * 9); // 45000 / 61200 = 0.735294
    const sigma = Math.sqrt((pExpected * (1 - pExpected)) / trials);

    const sim = simulatePlan(
      {
        initialItem: {
          itemClass: "Rings",
          baseName: "Breach Ring",
          ilvl: 79,
          rarity: "rare",
          quality: 40,
          maxQuality: 40,
          mods: [],
        },
        steps: [
          {
            type: "exalt",
            tier: "perfect",
            omens: ["sinistral_exaltation", "catalysing_exaltation"],
            catalyst: "neural",
          },
        ],
        isSuccess: (it: any) =>
          it.quality === 0 && it.mods.some((m: any) => m.tags?.includes("mana")),
      },
      { pool, trials, seed: 31415 },
    );

    expect(sim.legalityErrors).toBe(0);
    expect(Math.abs(sim.successRate - pExpected)).toBeLessThanOrEqual(3 * sigma);
  });

  it("simulates Whittling Chaos, Crystallisation Essence, Desecrate Echoes, and Essence of the Infinite hitProb", () => {
    const rng = mulberry32(12345);
    const rings = pool.getClass("Rings");
    const lowIlvlMod = rings.baseTiers.find((t: any) => t.side === "suffix" && t.reqIlvl <= 10);
    const highIlvlMod = rings.baseTiers.find((t: any) => t.side === "prefix" && t.reqIlvl >= 50);

    // Whittling removes lowest reqIlvl non-fractured mod
    const rareForWhittle = createItem({
      itemClass: "Rings",
      ilvl: 82,
      rarity: "rare",
      mods: [
        { ...highIlvlMod, source: "base", fractured: false },
        { ...lowIlvlMod, source: "base", fractured: false },
      ],
    });
    const whittled = applyAction(rareForWhittle, { type: "chaos", omens: ["whittling"] }, pool, rng);
    expect(whittled.event.removed).toHaveLength(1);
    expect(whittled.event.removed[0].id).toBe(lowIlvlMod.id);
    expect(whittled.item.mods.some((m: any) => m.id === highIlvlMod.id)).toBe(true);

    // Essence of the Infinite hitProb = 1/3 uniform over Str/Dex/Int
    const strMod = rings.baseTiers.find((t: any) => t.id === "Strength4");
    const dexMod = rings.baseTiers.find((t: any) => t.id === "Dexterity4");
    const intMod = rings.baseTiers.find((t: any) => t.id === "Intelligence4");
    const infSim = simulatePlan(
      {
        initialItem: { itemClass: "Rings", ilvl: 82, rarity: "magic", mods: [{ ...highIlvlMod, source: "base", fractured: false }] },
        steps: [{ type: "essence_magic_to_rare", outcomes: [strMod, dexMod, intMod] }],
        isSuccess: (it: any) => it.mods.some((m: any) => m.id === "Strength4"),
      },
      { pool, trials: 3000, seed: 555 },
    );
    const infSigma = Math.sqrt(((1 / 3) * (2 / 3)) / 3000);
    expect(Math.abs(infSim.successRate - 1 / 3)).toBeLessThanOrEqual(3 * infSigma);

    // Abyssal Echoes draws 6 distinct Desecrated mods
    const desecRes = applyAction(
      createItem({ itemClass: "Rings", ilvl: 82, rarity: "rare", mods: [{ ...highIlvlMod, source: "base", fractured: false }] }),
      { type: "desecrate", boneTier: "preserved", omens: ["dextral_necromancy", "abyssal_echoes"] },
      pool,
      rng,
    );
    expect(desecRes.event.details.drawCount).toBe(6);
    expect(new Set(desecRes.event.details.unveilChoices).size).toBe(6);
    expect(desecRes.item.mods.find((m: any) => m.source === "desecrated")?.fractured).toBe(false);
  });

  it("compares plans A/B via comparePlans and passes all 6 runSelfCheck scenarios", () => {
    const boots = pool.getClass("Boots (STR)");
    const ms = boots.baseTiers.find((t: any) => t.side === "prefix" && /Movement Speed/i.test(t.text) && t.tier === 1);
    const chaos = boots.baseTiers.find((t: any) => t.side === "suffix" && /to Chaos Resistance/i.test(t.text) && t.tier === 3);

    const cmp = comparePlans(
      {
        initialItem: { itemClass: "Boots (STR)", ilvl: 82, rarity: "magic", mods: [{ ...ms, source: "base", fractured: false }] },
        targets: [{ group: chaos.group }],
        stepSelector: (item: any) =>
          item.rarity === "magic" ? { type: "essence_magic_to_rare", mod: chaos } : { type: "restart" },
      },
      {
        initialItem: { itemClass: "Boots (STR)", ilvl: 82, rarity: "magic", mods: [{ ...ms, source: "base", fractured: false }] },
        targets: [{ group: chaos.group }],
        stepSelector: (item: any) => {
          if (item.rarity === "magic") return { type: "regal" };
          if (item.mods.filter((m: any) => m.side === "suffix").length < 3) {
            return { type: "exalt", omens: ["dextral_exaltation"] };
          }
          return { type: "restart" };
        },
      },
      { pool, trials: 500, seed: 888 },
    );

    expect(cmp.winner).toBe("A");
    expect(cmp.speedupRatio).toBeGreaterThan(10);
    expect(cmp.savingsPct).toBeGreaterThan(90);
    expect(cmp.a.legalityErrors).toBe(0);
    expect(cmp.b.legalityErrors).toBe(0);

    const selfCheck = runSelfCheck({ pool, trials: 200, oddsTrials: 10000, abTrials: 400, seed: 10001 });
    expect(selfCheck.allPassed).toBe(true);
    expect(selfCheck.scenarios).toHaveLength(6);
  });
});
