import { describe, expect, it } from "vitest";
import { POE2_1_0_JEWEL_RULES, recommendJewels } from "./jewels.js";

function decodeTradeQuery(url: string): Record<string, unknown> {
  const parsed = new URL(url);
  const q = parsed.searchParams.get("q");
  expect(q).toBeTruthy();
  return JSON.parse(q!) as Record<string, unknown>;
}

function buildJewelXml(opts: {
  nodeId: number;
  itemText: string;
  className?: string;
  ascendancy?: string;
  skill?: string;
  extraNodes?: string;
}): string {
  const nodes = opts.extraNodes ? `${opts.nodeId},${opts.extraNodes}` : `${opts.nodeId}`;
  return `<PathOfBuilding2>
  <Build className="${opts.className ?? "Ranger"}" ascendClassName="${opts.ascendancy ?? "Deadeye"}" level="92" mainSocketGroup="1">
    <PlayerStat stat="Life" value="2500"/>
    <PlayerStat stat="EnergyShield" value="0"/>
  </Build>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" classId="2" ascendClassId="1" nodes="${nodes}">
      <Sockets>
        <Socket nodeId="${opts.nodeId}" itemId="1"/>
      </Sockets>
    </Spec>
  </Tree>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill enabled="true" slot="Weapon 1">
        <Gem nameSpec="${opts.skill ?? "Ice Shot"}" level="20" quality="20" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">
${opts.itemText.trim()}
    </Item>
  </Items>
</PathOfBuilding2>`;
}

describe("Timeless Jewel awareness (Heroic Tragedy & Undying Hate)", () => {
  it("documents Heroic Tragedy, Undying Hate, leaders, Sinister incompatibility, and desecration instability in POE2_1_0_JEWEL_RULES", () => {
    const joined = POE2_1_0_JEWEL_RULES.join("\n");
    expect(joined).toContain("Heroic Tragedy");
    expect(joined).toContain("Undying Hate");
    for (const leader of ["Vorana", "Medved", "Olroth", "Amanamu", "Kulemak", "Kurgal", "Tecrod", "Ulaman"]) {
      expect(joined).toContain(leader);
    }
    expect(joined).toMatch(/Sinister Jewel Sockets/i);
    expect(joined).toMatch(/unstable/i);
  });

  it("detects equipped Heroic Tragedy, extracts leader and seed, and leaves desecrated false", async () => {
    const xml = buildJewelXml({
      nodeId: 31683,
      itemText: `
Rarity: UNIQUE
Heroic Tragedy
Timeless Jewel
Limited to: 1
Implicits: 0
Remembrancing 1234 songworthy deeds by the line of Olroth
Passives in radius are Conquered by the Kalguur
`,
    });

    const res = await recommendJewels({ code_or_xml: xml, execute: false, live_prices: false });
    expect(res.equipped_jewels).toHaveLength(1);
    const jewel = res.equipped_jewels[0]!;
    expect(jewel.timeless_jewel).toEqual({
      kind: "heroic_tragedy",
      leader: "Olroth",
      seed: 1234,
      trade_stat_id: "explicit.stat_3418580811|23",
      desecrated: false,
    });
    expect(jewel.sinister_socket).toBeUndefined();
    expect(jewel.flags).not.toContain("timeless_jewel_sinister_socket_incompatible");
    expect(jewel.flags).not.toContain("undying_hate_desecrated_unstable_variance");
  });

  it("detects equipped Undying Hate without false-positiving on the intrinsic instability line", async () => {
    const xml = buildJewelXml({
      nodeId: 31683,
      itemText: `
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1
Implicits: 0
Glorifying the defilement of 5678 souls in tribute to Kulemak
Passives in radius are Conquered by the Abyssals
Desecration makes this item unstable
`,
    });

    const res = await recommendJewels({ code_or_xml: xml, execute: false, live_prices: false });
    const jewel = res.equipped_jewels[0]!;
    expect(jewel.timeless_jewel).toEqual({
      kind: "undying_hate",
      leader: "Kulemak",
      seed: 5678,
      trade_stat_id: "explicit.stat_3418580811|25",
      desecrated: false,
    });
    expect(jewel.flags).not.toContain("undying_hate_desecrated_unstable_variance");
    expect(res.warnings.some((w) => /carries desecrated modifiers/i.test(w))).toBe(false);
  });

  it("flags Undying Hate with desecrated modifiers and emits an instability warning", async () => {
    const xml = buildJewelXml({
      nodeId: 31683,
      itemText: `
Rarity: UNIQUE
Undying Hate
Timeless Jewel
Limited to: 1
Implicits: 0
Glorifying the defilement of 9012 souls in tribute to Amanamu
Passives in radius are Conquered by the Abyssals
Desecration makes this item unstable
{desecrated}12% increased Chaos Damage
`,
    });

    const res = await recommendJewels({ code_or_xml: xml, execute: false, live_prices: false });
    const jewel = res.equipped_jewels[0]!;
    expect(jewel.timeless_jewel).toEqual({
      kind: "undying_hate",
      leader: "Amanamu",
      seed: 9012,
      trade_stat_id: "explicit.stat_3418580811|24",
      desecrated: true,
    });
    expect(jewel.flags).toContain("undying_hate_desecrated_unstable_variance");
    expect(res.warnings.some((w) => /Undying Hate.*desecrated modifiers/i.test(w))).toBe(true);
    expect(res.warnings.some((w) => /unstable/i.test(w))).toBe(true);
  });

  it("flags Heroic Tragedy and Undying Hate socketed in a Sinister Jewel Socket (#11184 Zarokh's Gift)", async () => {
    for (const sample of [
      {
        name: "Heroic Tragedy",
        mod: "Remembrancing 4321 songworthy deeds by the line of Medved\nPassives in radius are Conquered by the Kalguur",
        expectedLeader: "Medved",
      },
      {
        name: "Undying Hate",
        mod: "Glorifying the defilement of 777 souls in tribute to Tecrod\nPassives in radius are Conquered by the Abyssals\nDesecration makes this item unstable",
        expectedLeader: "Tecrod",
      },
    ]) {
      const xml = buildJewelXml({
        nodeId: 11184,
        itemText: `
Rarity: UNIQUE
${sample.name}
Timeless Jewel
Limited to: 1
Implicits: 0
${sample.mod}
`,
      });

      const res = await recommendJewels({ code_or_xml: xml, execute: false, live_prices: false });
      const jewel = res.equipped_jewels[0]!;
      expect(jewel.sinister_socket).toBe(true);
      expect(jewel.status).toBe("weak");
      expect(jewel.flags).toContain("sinister_socket_rejects_unique");
      expect(jewel.flags).toContain("timeless_jewel_sinister_socket_incompatible");
      expect(jewel.timeless_jewel?.leader).toBe(sample.expectedLeader);
      expect(res.warnings.some((w) => /Sinister Jewel Socket #11184/i.test(w))).toBe(true);
    }
  });

  it("returns timeless_jewel_guidance with valid Trade2 URLs using explicit.stat_3418580811|21..28 and solvedexile pointer", async () => {
    const res = await recommendJewels({
      ascendancy: "Deadeye",
      skill: "Ice Shot",
      budget_div: 25,
      execute: false,
      live_prices: false,
    });

    const guidance = res.timeless_jewel_guidance;
    expect(guidance.seed_browser_url).toBe("https://app.solvedexile.com");
    expect(guidance.trade2_chunking_note).toMatch(/any_stats/i);
    expect(guidance.jewels.map((j) => j.name)).toEqual(["Heroic Tragedy", "Undying Hate"]);

    const heroic = guidance.jewels.find((j) => j.name === "Heroic Tragedy")!;
    expect(heroic.recommended_leaders).toContain("Olroth");
    expect(heroic.sinister_socket_compatible).toBe(false);
    expect(heroic.deterministic_seeds).toBe(true);
    expect(heroic.unresolved_trade_stats).toEqual([]);
    expect(heroic.trade_url).toMatch(/^https:\/\/www\.pathofexile\.com\/trade2\/search\//);

    const undying = guidance.jewels.find((j) => j.name === "Undying Hate")!;
    expect(undying.recommended_leaders).toContain("Ulaman");
    expect(undying.sinister_socket_compatible).toBe(false);
    expect(undying.deterministic_seeds).toBe(true);
    expect(undying.desecration_warning).toMatch(/unstable/i);
    expect(undying.unresolved_trade_stats).toEqual([]);
    expect(undying.trade_url).toMatch(/^https:\/\/www\.pathofexile\.com\/trade2\/search\//);

    const allLeaders = [...heroic.leaders, ...undying.leaders];
    expect(allLeaders).toHaveLength(8);
    const expectedStatIds = new Set([
      "explicit.stat_3418580811|21",
      "explicit.stat_3418580811|22",
      "explicit.stat_3418580811|23",
      "explicit.stat_3418580811|24",
      "explicit.stat_3418580811|25",
      "explicit.stat_3418580811|26",
      "explicit.stat_3418580811|27",
      "explicit.stat_3418580811|28",
    ]);
    expect(new Set(allLeaders.map((l) => l.stat_id))).toEqual(expectedStatIds);

    for (const leader of allLeaders) {
      expect(leader.unresolved_trade_stats).toEqual([]);
      expect(leader.trade_url).toMatch(/^https:\/\/www\.pathofexile\.com\/trade2\/search\//);
      const qJson = JSON.stringify(decodeTradeQuery(leader.trade_url));
      expect(qJson).toContain(leader.stat_id);
    }

    // Check archetype-specific leader selection for a spell/CI build and a physical warrior build.
    const caster = await recommendJewels({
      ascendancy: "Stormweaver",
      skill: "Spark",
      execute: false,
      live_prices: false,
    });
    expect(caster.timeless_jewel_guidance.jewels[0]!.recommended_leaders).toContain("Vorana");
    expect(caster.timeless_jewel_guidance.jewels[1]!.recommended_leaders).toContain("Kurgal");

    const slam = await recommendJewels({
      ascendancy: "Titan",
      skill: "Sunder",
      damage_focus: "physical",
      execute: false,
      live_prices: false,
    });
    expect(slam.timeless_jewel_guidance.jewels[0]!.recommended_leaders).toContain("Medved");
    expect(slam.timeless_jewel_guidance.jewels[1]!.recommended_leaders).toContain("Tecrod");
  });
});
