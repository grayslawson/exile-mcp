import { describe, expect, it } from "vitest";
import { compareRunes } from "./runes.js";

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
});
