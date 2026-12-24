import { describe, expect, it } from "vitest";
import { pricePoe2Item } from "../economy/pricing.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { fetchBuildGuides } from "../meta/creators.js";
import { findBuildsWantingItem, loadBundledBuildsPack, searchIndexedBuilds } from "./builds.js";

describe("bundled PoE2 1.0 build index (builds-1.0.json)", () => {
  it("loads the bundled builds pack offline and searches by ascendancy or skill", () => {
    const pack = loadBundledBuildsPack();
    expect(pack.schemaVersion).toBe(1);
    expect(pack.builds.length).toBeGreaterThanOrEqual(8);

    const deadeye = searchIndexedBuilds({ ascendancy: "Deadeye" });
    expect(deadeye.count).toBeGreaterThanOrEqual(2);
    expect(deadeye.builds.some((b) => b.id === "lightning-arrow-deadeye")).toBe(true);

    const eviscerate = searchIndexedBuilds({ ascendancy: "Master at Arms", query: "Eviscerate" });
    expect(eviscerate.count).toBeGreaterThanOrEqual(1);
    const pure = eviscerate.builds.find((b) => b.id === "pure-eviscerate-master-at-arms-duelist")!;
    expect(pure).toBeDefined();
    expect(pure.provenance).toBe("confirmed_1_0");
    expect(pure.mainSkill).toBe("Eviscerate");
    expect(pure.keyUniques).toContain("Greentusk");
    expect(pure.why!.length).toBeLessThanOrEqual(240);
    const stageSkills = pure.stages?.[0]?.skills ?? [];
    expect(stageSkills.find((s) => s.name === "Eviscerate")?.supports).toEqual([
      "Rageforged II",
      "Brutality II",
      "Atalui's Bloodletting",
      "Close Combat II",
      "Heft",
    ]);
    expect(stageSkills.find((s) => s.name === "Engage")?.supports).toEqual(["Charge Profusion II"]);
    expect(stageSkills.find((s) => s.name === "Berserk")?.supports).toEqual(["Uhtred's Omen"]);
    expect(stageSkills.find((s) => s.name === "Scavenged Plating")?.supports).toEqual(["Prolonged Duration II"]);
    expect(stageSkills.find((s) => s.name === "Sandblast")?.supports).toEqual([
      "Eroding Sands",
      "Uruk's Smelting",
      "Zerphi's Infamy",
    ]);
    expect(stageSkills.find((s) => s.name === "War Banner")?.supports).toEqual(["Daresso's Passion"]);
    expect(stageSkills.some((s) => s.name === "Wind Dancer")).toBe(true);
    expect(stageSkills.some((s) => s.name === "Herald of Blood")).toBe(true);
    expect(stageSkills.some((s) => /Herald of Ash|Whispers of the Damned/i.test(s.name))).toBe(false);
    expect(pure.stages?.[0]?.gear.filter((g) => g.item === "Greentusk")).toHaveLength(2);
    expect(searchIndexedBuilds({ query: "Herald of Ash" }).builds.some((b) => b.id === pure.id)).toBe(false);
    expect(searchIndexedBuilds({ query: "Oro's Sacrifice" }).builds.some((b) => b.id === pure.id)).toBe(false);
  });

  it("matches indexed 1.0 builds wanting an item and surfaces them in pricePoe2Item", () => {
    const bowText = `Item Class: Bows
Rarity: Rare
Storm Song
Warmonger Bow
--------
Item Level: 82
--------
180% increased Physical Damage
Adds 24 to 48 Lightning Damage
+4 to Level of all Projectile Skills
22% increased Attack Speed`;

    const matches = findBuildsWantingItem({
      baseType: "Warmonger Bow",
      itemClass: "Bows",
      lines: [
        "180% increased Physical Damage",
        "Adds 24 to 48 Lightning Damage",
        "+4 to Level of all Projectile Skills",
        "22% increased Attack Speed",
      ],
    });
    expect(matches.length).toBeGreaterThan(0);

    const price = pricePoe2Item({ item_text: bowText, league_stage: "week1_2" });
    expect(price.metaDemandBuilds.some((b) => /Lightning Arrow|Ice Shot/i.test(b))).toBe(true);
    expect(price.metaDemandReasons.some((r) => /indexed 1\.0 build/i.test(r))).toBe(true);
  });

  it("serves instant offline results in fetchBuildGuides({ offline: true }) and MCP resource exile-mcp://builds/1.0", async () => {
    const res = await fetchBuildGuides({ ascendancy: "Deadeye", offline: true });
    expect(res.source).toBe("bundled_build_index");
    expect(res.indexedBuildCount).toBeGreaterThanOrEqual(2);
    expect(res.guides).toHaveLength(0);

    const handle = createExileMcpMcpHandler();
    const readRes = await handle({
      jsonrpc: "2.0",
      id: 42,
      method: "resources/read",
      params: { uri: "exile-mcp://builds/1.0" },
    });
    const text = (readRes?.result as { contents: Array<{ text: string }> }).contents[0]?.text ?? "";
    const parsed = JSON.parse(text) as { schemaVersion: number; builds: unknown[] };
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.builds.length).toBeGreaterThanOrEqual(8);
  });
});
