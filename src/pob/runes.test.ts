import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveEngine } from "./engine.js";
import { compareRunes, isRemovedRune, POE2_REMOVED_RUNES } from "./runes.js";
import { loadRunesPack10 } from "../data/gamedata.js";

describe("poe2_rune_compare 1.0 Runes & Soul Cores comparator", () => {
  it("compares Saqawal's vs Seske's vs Greater/Perfect Iron Rune using local Phys%, Extra-Ele DR, and limit:1 enforcement", async () => {
    const res = await compareRunes({
      slot: "bow",
      existing_local_phys_pct: 160,
      existing_extra_ele_pct: 15,
      weapon_phys_share: 0.8,
      already_socketed_runes: ["Saqawal's Rune of the Sky"],
      prices_override: {
        "Perfect Iron Rune": 45,
        "Greater Iron Rune": 12,
        "Countess Seske's Rune of Archery": 240,
        "Saqawal's Rune of the Sky": 180,
      },
      ex_per_div: 120,
      limit: 60,
    });

    expect(res.estimationMethod).toBe("heuristic");
    expect(res.price_source).toBe("override");
    const perfIron = res.candidates.find((c) => c.name === "Perfect Iron Rune");
    const greaterIron = res.candidates.find((c) => c.name === "Greater Iron Rune");
    const seske = res.candidates.find((c) => c.name === "Countess Seske's Rune of Archery");
    const saqawal = res.candidates.find((c) => c.name === "Saqawal's Rune of the Sky");

    expect(perfIron).toBeDefined();
    expect(greaterIron).toBeDefined();
    expect(seske).toBeDefined();
    expect(saqawal).toBeDefined();

    // Perfect Iron adds 20 / 260 * 0.8 = 6.2% DPS > Greater Iron (5.5%)
    expect(perfIron!.estimated_dps_delta_pct).toBeGreaterThan(greaterIron!.estimated_dps_delta_pct);
    // Saqawal's is already socketed with limit:1 -> flagged blocked_by_limit and sorted below unblocked options
    expect(saqawal!.limit).toBe(1);
    expect(saqawal!.blocked_by_limit).toBe(true);
    expect(seske!.limit).toBe(1);
    expect(seske!.blocked_by_limit).toBe(false);
  });

  it("never suggests or loads removed Tempered Runes (not in the live 1.0 item pool)", async () => {
    const removed = ["Lesser Tempered Rune", "Tempered Rune", "Greater Tempered Rune"];
    const pack = loadRunesPack10();
    for (const name of removed) {
      expect(pack.runes[name]).toBeUndefined();
      expect(POE2_REMOVED_RUNES).toContain(name);
      expect(isRemovedRune(name)).toBe(true);
    }
    expect(pack.runes["Iron Rune"]).toBeDefined();

    for (const slot of ["weapon", "helmet"] as const) {
      const res = await compareRunes({ slot, execute: false, limit: 500 });
      expect(res.candidates.some((c) => /tempered/i.test(c.name))).toBe(false);
      expect(res.candidates.some((c) => c.name === "Iron Rune" || c.name === "Perfect Iron Rune")).toBe(true);
    }
  });

  it("retains utility/zero-score runes and does not score non-matching Totem/Warcry/Curse/Mark +level cores as universal DPS", async () => {
    const res = await compareRunes({
      slot: "bow",
      execute: false,
      limit: 80,
    });

    // Utility/zero-score runes must not be dropped
    expect(res.candidates.some((c) => c.combined_score === 0)).toBe(true);
    // Any Totem/Warcry/Curse/Mark +level rune must not score as universal DPS for a bow build
    for (const c of res.candidates) {
      if (c.stats.some((s) => /^\+\d+ to Level of.*\b(Totem|Warcry|Curse|Mark)\b/i.test(s))) {
        expect(c.estimated_dps_delta_pct).toBe(0);
      }
    }
  });

  it.skipIf(resolveEngine().mode === "none")(
    "uses batched M.runes PoB engine op when engine is available",
    { timeout: 60_000 },
    async () => {
      const xml = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");
      const res = await compareRunes({
        code_or_xml: xml,
        slot: "bow",
        execute: false,
        limit: 40,
      });

      expect(res.estimationMethod).toBe("pob_engine");
      const perfIron = res.candidates.find((c) => c.name === "Perfect Iron Rune");
      expect(perfIron).toBeDefined();
      expect(perfIron?.estimationMethod).toBe("pob_engine");
      expect(perfIron!.estimated_dps_delta_pct).toBeGreaterThan(0);
    },
  );
});
