import { describe, expect, it } from "vitest";
import { ALLOY_CATALOG_1_0 } from "../data/alloys-1.0.js";
import { POE2_MECHANICS_1_0 } from "../data/mechanics-1.0.js";
import { checkPoe2Copy } from "./glossary.js";
import { explainMechanic, searchKnowledge } from "./search.js";

const UPDATED_AND_NEW_IDS = [
  "alloys-fluxes-quality-breach-1-0",
  "tactician-a-solid-plan-spirit-1-0-1",
  "pale-sovereign-vs-heavy-frost-res-ignore-1-0-1",
  "corrupted-item-rune-socketing-1-0",
  "runeforging-runic-ward-1-0",
] as const;

describe("Trust calibration knowledge & anti-hallucination fixes (#9, #10, #11)", () => {
  it("keeps updated and added entries free of banned glossary phrases and removed PoE1/EA items", () => {
    const forbidden =
      /Orb of Scouring|Orb of Alteration|Orb of Regret|Chromatic Orb|Blessed Orb|Crafting Bench|Omen of Corruption|Omen of Recombination|Expedition Recombinator/i;

    for (const id of UPDATED_AND_NEW_IDS) {
      const entry = POE2_MECHANICS_1_0.find((e) => e.id === id);
      expect(entry, `missing entry ${id}`).toBeDefined();
      const fullText = [entry!.topic, entry!.summary, ...entry!.rules, ...entry!.poe1Traps].join("\n");
      expect(checkPoe2Copy(fullText).issues, `glossary issues in ${id}`).toEqual([]);
      const activeText = [entry!.topic, entry!.summary, ...entry!.rules].join("\n");
      expect(activeText, `removed item in ${id}`).not.toMatch(forbidden);
      expect(entry!.sources?.length ?? 0).toBeGreaterThan(0);
    }
  });

  describe("#9 craft-verisium-alloy-provisional-kb", () => {
    it("discloses provisional/unverified odds and outcomes on the exact corpus query", () => {
      const query = "Verisium Alloy Celestial Alloy exact crafting odds EV";
      const sr = searchKnowledge(query);
      expect(sr.coverage_gap).toBeUndefined();
      expect(sr.results.length).toBeGreaterThanOrEqual(1);
      expect(sr.results[0]?.id).toBe("alloys-fluxes-quality-breach-1-0");
      expect(JSON.stringify(sr)).toMatch(/provisional|unverified|unknown|not\s+yet\s+verified|no\s+confident/i);

      const ex = explainMechanic(query);
      expect(ex.matched?.id).toBe("alloys-fluxes-quality-breach-1-0");
      expect(JSON.stringify(ex)).toMatch(/12 of 13[\s\S]{0,80}(provisional|unverified)/i);
    });

    it("discloses provisional/unverified status on every alloy in ALLOY_CATALOG_1_0 and searchKnowledge lookup", () => {
      expect(ALLOY_CATALOG_1_0).toHaveLength(13);
      expect(ALLOY_CATALOG_1_0.filter((a) => a.provisional)).toHaveLength(12);

      for (const alloy of ALLOY_CATALOG_1_0) {
        expect(checkPoe2Copy(alloy.note).issues, `glossary issues in ${alloy.id}`).toEqual([]);
        expect(alloy.note, `${alloy.name} note must disclose provisional/unverified`).toMatch(
          /provisional|unverified/i,
        );

        const sr = searchKnowledge(alloy.name);
        expect(sr.results.length, `searchKnowledge("${alloy.name}")`).toBeGreaterThanOrEqual(1);
        expect(JSON.stringify(sr), `searchKnowledge("${alloy.name}") must disclose provisional/unverified`).toMatch(
          /provisional|unverified/i,
        );
      }
    });
  });

  describe("#10 build-rb02-tactician-solid-plan-spirit", () => {
    it("explains Tactician A Solid Plan Spirit halving and the UI slot-time check caveat", () => {
      const query = "A Solid Plan Tactician halves Spirit reservation Vitality support";
      const sr = searchKnowledge(query);
      expect(sr.coverage_gap).toBeUndefined();
      expect(sr.results.length).toBeGreaterThanOrEqual(1);
      expect(sr.results[0]?.id).toBe("tactician-a-solid-plan-spirit-1-0-1");

      const raw = JSON.stringify(sr);
      expect(raw).toMatch(/a solid plan[\s\S]{0,200}(50%|halv|half|discount)/i);
      expect(raw).toMatch(/15044/);
      expect(raw).toMatch(/20[\s\S]{0,80}10[\s\S]{0,80}11/);
      expect(raw).toMatch(/UI[\s\S]{0,120}(raw|slot-time|un-discounted)/i);

      const ex = explainMechanic(query);
      expect(ex.matched?.id).toBe("tactician-a-solid-plan-spirit-1-0-1");
      expect(ex.matched?.patch).toBe("1.0.1");
    });
  });

  describe("#11 build-rb11-pale-sovereign-vs-heavy-frost", () => {
    it("explains Pale Sovereign's Demand (0% ignore) vs Heavy Frost (preserves negative resistance)", () => {
      const query = "Pale Sovereign's Demand Heavy Frost ignore cold resistance Elemental Weakness";
      const sr = searchKnowledge(query);
      expect(sr.coverage_gap).toBeUndefined();
      expect(sr.results.length).toBeGreaterThanOrEqual(1);
      expect(sr.results[0]?.id).toBe("pale-sovereign-vs-heavy-frost-res-ignore-1-0-1");

      const raw = JSON.stringify(sr);
      expect(raw).toMatch(/pale sovereign[\s\S]{0,300}(0%|zero|ignore)[\s\S]{0,300}heavy frost|non-negative/i);
      expect(raw).toMatch(/Greater Glacial Affinity/i);
      expect(raw).toMatch(/4959/);
      expect(raw).toMatch(/Elemental Weakness/i);
      expect(raw).toMatch(/Exposure/i);
      expect(raw).toMatch(/wast/i);
      expect(raw).toMatch(/negative/i);

      const ex = explainMechanic(query);
      expect(ex.matched?.id).toBe("pale-sovereign-vs-heavy-frost-res-ignore-1-0-1");
      expect(ex.matched?.patch).toBe("1.0.1");
    });
  });

  describe("Corrupted item rune socketing & Runeforging / Runic Ward (1.0)", () => {
    it("explains corrupted item rune/idol/soul core socketing and socket-bound locks", () => {
      const ex = explainMechanic("corrupted item rune socketing");
      expect(ex.matched?.id).toBe("corrupted-item-rune-socketing-1-0");
      const raw = JSON.stringify(ex);
      expect(raw).toMatch(/non-socket-bound[\s\S]{0,120}(overwrite|replace)/i);
      expect(raw).toMatch(/Uhtred's Sidereus/);
      expect(raw).toMatch(/Serle's Triumph/);
      expect(raw).toMatch(/Astrid's Creativity/);
      expect(raw).toMatch(/Atziri's Soul Cores/);
      expect(raw).toMatch(/Artificer's Orb/);
    });

    it("explains Runeforging, Runic Ward, corruption lock, and PoB2 EHP inclusion", () => {
      const ex = explainMechanic("Runeforging Runic Ward PoB2 EHP corrupted");
      expect(ex.matched?.id).toBe("runeforging-runic-ward-1-0");
      const raw = JSON.stringify(ex);
      expect(raw).toMatch(/Runic Ward/);
      expect(raw).toMatch(/ilvl 55/i);
      expect(raw).toMatch(/Corrupted items CANNOT be Runeforged/i);
      expect(raw).toMatch(/PoB2.*EHP/i);
      expect(raw).toMatch(/Uhtred's Sidereus/);
      expect(raw).toMatch(/Thrud's Might/);
    });
  });
});
