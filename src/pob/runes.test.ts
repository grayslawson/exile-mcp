import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveEngine } from "./engine.js";
import { canSocketLimitedRune, compareRunes, isRemovedRune, POE2_REMOVED_RUNES, POE2_RUNES_AND_CORES, solveResistAndAttrGaps } from "./runes.js";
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
      limit: 200,
    });

    expect(res.estimationMethod).toBe("pob_engine_required");
    expect(res.setup_hint).toBeTruthy();
    expect(res.price_source).toBe("override");
    const perfIron = res.candidates.find((c) => c.name === "Perfect Iron Rune");
    const greaterIron = res.candidates.find((c) => c.name === "Greater Iron Rune");
    const seske = res.candidates.find((c) => c.name === "Countess Seske's Rune of Archery");
    const saqawal = res.candidates.find((c) => c.name === "Saqawal's Rune of the Sky");

    expect(perfIron).toBeDefined();
    expect(greaterIron).toBeDefined();
    expect(seske).toBeDefined();
    expect(saqawal).toBeDefined();

    // Strict no-bluff: DPS/EHP deltas and combined score are null without PoB2 engine
    expect(perfIron!.estimated_dps_delta_pct).toBeNull();
    expect(perfIron!.estimated_ehp_delta_pct).toBeNull();
    expect(perfIron!.combined_score).toBeNull();
    expect(perfIron!.dps_pct_per_div).toBeNull();
    // Saqawal's is already socketed with limit:1 -> flagged blocked_by_limit and sorted below unblocked options
    expect(saqawal!.limit).toBe(1);
    expect(saqawal!.blocked_by_limit).toBe(true);
    expect(seske!.limit).toBe(1);
    expect(seske!.blocked_by_limit).toBe(false);
    expect(res.candidates.indexOf(seske!)).toBeLessThan(res.candidates.indexOf(saqawal!));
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

    // Utility/zero-delta runes must not be dropped; without engine all scores are null
    expect(res.candidates.length).toBeGreaterThan(20);
    expect(res.estimationMethod).toBe("pob_engine_required");
    for (const c of res.candidates) {
      expect(c.estimated_dps_delta_pct).toBeNull();
      expect(c.estimated_ehp_delta_pct).toBeNull();
      expect(c.combined_score).toBeNull();
    }
  });

  it("uses 1.0.0 Soul Core of Citaqualotl (+6% all ele) and picks the socket that closes the most elemental deficit", () => {
    const cita = POE2_RUNES_AND_CORES.find((r) => r.name === "Soul Core of Citaqualotl" && r.slot === "armour");
    expect(cita?.allEleRes).toBe(6);

    // 2 elements missing: fire=14, cold=2 -> Desert Rune (14) beats Citaqualotl (6+2=8)
    const twoEle = solveResistAndAttrGaps({
      fireRes: 61,
      coldRes: 73,
      lightningRes: 75,
      chaosRes: 75,
      availableSockets: 4,
    });
    expect(twoEle.all_capped).toBe(true);
    expect(twoEle.sockets_used).toBe(2);
    expect(twoEle.recommended_sockets.some((s) => /Desert Rune/i.test(s.rune))).toBe(true);
    expect(twoEle.recommended_sockets.some((s) => /Citaqualotl/i.test(s.rune))).toBe(false);

    // 3 elements missing (6 each) -> 1x Citaqualotl (18 total) caps all 3 in 1 socket
    const threeEle = solveResistAndAttrGaps({
      fireRes: 69,
      coldRes: 69,
      lightningRes: 69,
      chaosRes: 75,
      availableSockets: 3,
    });
    expect(threeEle.all_capped).toBe(true);
    expect(threeEle.sockets_used).toBe(1);
    expect(threeEle.recommended_sockets[0]?.rune).toContain("Soul Core of Citaqualotl");
    expect(threeEle.recommended_sockets[0]?.rune).toContain("+6%");
  });

  it("enforces case-insensitive POE2_SOCKETABLE_LIMITS and shared limitId groups (AncientAugment, AldursLegacyLimit1)", async () => {
    expect(canSocketLimitedRune("soul core of quipolatl", 0)).toBe(true);
    expect(canSocketLimitedRune("soul core of quipolatl", 1)).toBe(false);
    expect(canSocketLimitedRune("Astrid's Creativity (2 crafted mods)", 1)).toBe(false);

    const helmRes = await compareRunes({
      slot: "helmet",
      already_socketed_runes: ["Amanamu's Gaze"],
      execute: false,
      limit: 200,
    });
    const kurgal = helmRes.candidates.find((c) => c.name === "Kurgal's Gaze");
    const ulaman = helmRes.candidates.find((c) => c.name === "Ulaman's Gaze");
    expect(kurgal?.limit_id).toBe("AncientAugment");
    expect(kurgal?.blocked_by_limit).toBe(true);
    expect(kurgal?.notes.some((n) => /AncientAugment/i.test(n) && /Amanamu's Gaze/i.test(n))).toBe(true);
    expect(ulaman?.blocked_by_limit).toBe(true);

    const qsRes = await compareRunes({
      slot: "quarterstaff",
      already_socketed_runes: ["Legacy of Lifesprig"],
      execute: false,
      limit: 200,
    });
    const duality = qsRes.candidates.find((c) => c.name === "Legacy of Duality");
    expect(duality?.limit_id).toBe("AldursLegacyLimit1");
    expect(duality?.blocked_by_limit).toBe(true);
    expect(duality?.notes.some((n) => /AldursLegacyLimit1/i.test(n) && /Legacy of Lifesprig/i.test(n))).toBe(true);
  });

  it("handles Weapon Set 2 primary slot and martial weapon queries without falling back to bow", async () => {
    const swapXml = `<PathOfBuilding2>
      <Build className="Mercenary" ascendClassName="Witchhunter" level="90"/>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Blade
Longsword
Physical Dmg: 200-300
Implicits: 0
120% increased Physical Damage</Item>
        <ItemSet id="1" useSecondWeaponSet="true">
          <Slot name="Weapon 1 Swap" itemId="1"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;
    const res = await compareRunes({
      code_or_xml: swapXml,
      slot: "sword",
      execute: false,
      limit: 50,
    });
    expect(res.slot_category).toBe("sword");
    expect(res.model_assumptions.existing_local_phys_pct).toBe(120);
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
