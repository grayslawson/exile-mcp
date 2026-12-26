import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { explainMechanic, searchKnowledge } from "../knowledge/search.js";
import { POE2_MECHANICS_1_0 } from "./mechanics-1.0.js";

const NEW_1_0_1_IDS = [
  "waystone-liquid-emotion-instilling-removed",
  "delirium-simulacrum-splinters-prerequisites-1-0",
  "genesis-tree-wombgifts-breach-passives-1-0",
  "rarity-socketable-traps-1-0",
  "patch-1-0-1-notable-updates",
] as const;

describe("PoE2 1.0.1 mechanics & anti-hallucination entries", () => {
  it("contains all five verified entries with unique ids and clean glossary copy", () => {
    const ids = POE2_MECHANICS_1_0.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const id of NEW_1_0_1_IDS) {
      const entry = POE2_MECHANICS_1_0.find((e) => e.id === id);
      expect(entry, `missing entry ${id}`).toBeDefined();
      const text = [entry!.topic, entry!.summary, ...entry!.rules, ...entry!.poe1Traps].join("\n");
      const check = checkPoe2Copy(text);
      expect(check.issues, `glossary violation in ${id}: ${JSON.stringify(check.issues)}`).toEqual([]);
      expect(entry!.sources?.length ?? 0).toBeGreaterThan(0);
    }
  });

  it("blocks recommending removed PoE1/EA crafting levers in new entries", () => {
    const forbidden =
      /Orb of Scouring|Orb of Alteration|Orb of Regret|Chromatic Orb|Blessed Orb|Crafting Bench|Omen of Corruption|Omen of Recombination|Expedition Recombinator/i;

    for (const id of NEW_1_0_1_IDS) {
      const entry = POE2_MECHANICS_1_0.find((e) => e.id === id)!;
      const body = [entry.topic, entry.summary, ...entry.rules].join("\n");
      expect(body, `unexpected removed item in ${id}`).not.toMatch(forbidden);
    }
  });

  it.each([
    ["instill waystone with Liquid Paranoia", "waystone-liquid-emotion-instilling-removed"],
    ["waystone liquid emotions removed", "waystone-liquid-emotion-instilling-removed"],
    ["Is this about me or you Simulacrum splinters", "delirium-simulacrum-splinters-prerequisites-1-0"],
    ["Delirium Simulacrum prerequisite splinter notable", "delirium-simulacrum-splinters-prerequisites-1-0"],
    ["Genesis Tree Wombgifts Growing Wealth Diverse Control", "genesis-tree-wombgifts-breach-passives-1-0"],
    ["Exquisite Design Amulet Womb Hiveblood", "genesis-tree-wombgifts-breach-passives-1-0"],
    ["Rabbit Idol Limited to 1 Soul Core of Azcapa rarity", "rarity-socketable-traps-1-0"],
    ["Bloodvial of Eldra shield focus buckler 1.0.1", "patch-1-0-1-notable-updates"],
    ["Winter's Bite guaranteed freeze once per enemy", "patch-1-0-1-notable-updates"],
    ["Sevira Sovereign of Silas 1.0.1 rework unlimited revives", "patch-1-0-1-notable-updates"],
  ])("discovers %s -> %s via searchKnowledge and explainMechanic", (query, expectedId) => {
    const sr = searchKnowledge(query);
    expect(sr.coverage_gap).toBeUndefined();
    expect(sr.results[0]?.id, `searchKnowledge("${query}")`).toBe(expectedId);

    const ex = explainMechanic(query);
    expect(ex.matched?.id, `explainMechanic("${query}")`).toBe(expectedId);
  });

  it("encodes verified 1.0/1.0.1 facts and anti-hallucination traps accurately", () => {
    const byId = (id: string) => POE2_MECHANICS_1_0.find((e) => e.id === id)!;

    const waystone = [byId("waystone-liquid-emotion-instilling-removed").summary, ...byId("waystone-liquid-emotion-instilling-removed").rules].join(" ");
    expect(waystone).toMatch(/Liquid Paranoia/i);
    expect(waystone).toMatch(/0\.4\.0/);
    expect(waystone).toMatch(/Delirium Tablets/i);

    const del = byId("delirium-simulacrum-splinters-prerequisites-1-0");
    expect(del.rules.join(" ")).toMatch(/Is this about me\.\.\. or you\?/);
    expect(del.rules.join(" ")).toMatch(/Complete a Simulacrum before/i);
    expect(del.poe1Traps.join(" ")).toMatch(/100% more splinters from Delirium bosses/i);

    const genesis = byId("genesis-tree-wombgifts-breach-passives-1-0");
    expect(genesis.rules.join(" ")).toMatch(/Diverse Control grants \+2/i);
    expect(genesis.rules.join(" ")).toMatch(/Growing Wealth grants \+5/i);
    expect(genesis.rules.join(" ")).toMatch(/Exquisite Design grants \+5/i);
    expect(genesis.rules.join(" ")).toMatch(/100,000/);

    const rarity = byId("rarity-socketable-traps-1-0");
    expect(rarity.rules.join(" ")).toMatch(/Rabbit Idol \(limit: 1\)/i);
    expect(rarity.rules.join(" ")).toMatch(/12% increased Rarity of Items found/i);
    expect(rarity.rules.join(" ")).toMatch(/15% increased Spirit/i);
    expect(rarity.rules.join(" ")).toMatch(/Soul Core of Azcapa.*NO Item Rarity/i);
    expect(rarity.rules.join(" ")).toMatch(/10% increased Quantity of Gold Dropped by Slain Enemies/i);

    const p101 = byId("patch-1-0-1-notable-updates");
    expect(p101.patch).toBe("1.0.1");
    expect(p101.rules.join(" ")).toMatch(/Bloodvial of Eldra.*Shield, Focus, and Buckler/i);
    expect(p101.rules.join(" ")).toMatch(/Winter's Bite.*guaranteed freeze on each enemy ONCE/i);
    expect(p101.rules.join(" ")).toMatch(/Sevira.*50% more Life.*Corrupted Blood.*unlimited revives.*pausing is disabled/i);
  });
});
