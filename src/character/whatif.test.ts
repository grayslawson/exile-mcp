import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { characterFromParsed, type Character } from "./model.js";
import { encodeXmlToPobCode, parsePobBuild } from "../pob/parser.js";
import { runWhatIf, whatIfGearChangeWarnings } from "./whatif.js";

describe("whatIfGearChangeWarnings", () => {
  it("excludes granted skills (Tree:, Item:, Default Attack) from the 9-slot cap when removing an Unset Ring", () => {
    const gemSkill = (i: number) => ({
      label: `Skill ${i}`,
      enabled: true,
      main: i === 1,
      gems: [{ name: `Active Gem ${i}`, level: 20, quality: 20, enabled: true, support: false }],
    });

    const character: Character = {
      schema: 1,
      source: { kind: "pob-xml" },
      className: "Ranger",
      ascendancy: "Deadeye",
      level: 90,
      mainSkill: "Active Gem 1",
      items: [
        {
          slot: "Ring 1",
          name: "Old Unset",
          base: "Unset Ring",
          rarity: "RARE",
          corrupted: false,
          runes: [],
          mods: {
            implicit: ["Grants 1 additional Skill Slot"],
            explicit: [],
            fractured: [],
            desecrated: [],
            crafted: [],
            enchant: [],
            rune: [],
          },
        },
      ],
      skills: [
        ...Array.from({ length: 8 }, (_, idx) => gemSkill(idx + 1)),
        {
          label: "Granted Tree Skill",
          source: "Tree:12345",
          enabled: true,
          main: false,
          gems: [{ name: "Tree Skill", level: 1, quality: 0, enabled: true, support: false }],
        },
        {
          label: "Granted Item Skill",
          source: "Item:1:Rare Wand",
          enabled: true,
          main: false,
          gems: [{ name: "Item Skill", level: 18, quality: 0, enabled: true, support: false }],
        },
      ],
      passives: {
        nodeIds: [],
        weaponSet1NodeIds: [],
        weaponSet2NodeIds: [],
        attributeOverrides: { str: [], dex: [], int: [] },
      },
      jewels: [],
      config: {},
    };

    const warnings = whatIfGearChangeWarnings(character, [
      {
        type: "equip_item",
        slot: "Ring 1",
        item_text: "Rarity: RARE\nNew Ring\nBreach Ring\nImplicits: 0\n+60 to maximum Life",
      },
    ]);
    expect(warnings.some((w) => /Skill Slot/i.test(w))).toBe(false);
  });

  it("preserves skill group source from ParsedPobBuild in characterFromParsed", () => {
    const parsed = parsePobBuild(`<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Infernalist" level="85"/>
      <Skills>
        <Skill enabled="true" source="Item:1:Sceptre">
          <Gem nameSpec="Skeletal Warrior" level="18" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`);
    const ch = characterFromParsed(parsed, { kind: "pob-xml" });
    expect(ch.skills[0]?.source).toBe("Item:1:Sceptre");
  });
});

describe("runWhatIf tankiness, exposure, sustain & charm invariants", () => {
  let server: Server | undefined;

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = undefined;
    }
  });

  async function mockEngine(beforeStats: Record<string, number>, afterStats: Record<string, number>) {
    server = createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            ok: true,
            result: {
              before: { stats: beforeStats, skills: [] },
              after: { stats: afterStats, skills: [] },
              warnings: [],
            },
          }),
        );
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, resolve));
    return { POB_ENGINE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` };
  }

  it("flags all four new regression invariants and keeps payload well under 48 KB", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492,49874"/></Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: MAGIC\nGrounding Charm\nGrounding Charm\nImplicits: 1\nUsed when you become Shocked</Item>
        <Item id="2">Rarity: MAGIC\nUltimate Mana Flask\nMana Flask\nImplicits: 0</Item>
        <ItemSet id="1">
          <Slot name="Charm 1" itemId="1"/>
          <Slot name="Flask 2" itemId="2"/>
        </ItemSet>
      </Items>
    </PathOfBuilding2>`;
    const pobCode = encodeXmlToPobCode(xml);
    const env = await mockEngine(
      {
        CombinedDPS: 1_000_000,
        TotalEHP: 48_000,
        Life: 4_000,
        Armour: 32_000,
        PhysicalMaximumHitTaken: 22_000,
        FireResist: 75,
        FireResistOverCap: 30,
        ColdResist: 75,
        ColdResistOverCap: 30,
        LightningResist: 75,
        LightningResistOverCap: 30,
        ChaosResist: 75,
        LifePerSecondCost: 1_200,
        LifeLeechGainRate: 1_100,
        LifeRegenRecovery: 200,
      },
      {
        CombinedDPS: 1_250_000,
        TotalEHP: 31_000,
        Life: 4_000,
        Armour: 7_415,
        PhysicalMaximumHitTaken: 13_000,
        FireResist: 75,
        FireResistOverCap: 10,
        ColdResist: 75,
        ColdResistOverCap: 30,
        LightningResist: 75,
        LightningResistOverCap: 12,
        ChaosResist: 75,
        LifePerSecondCost: 3_500,
        LifeLeechGainRate: 507,
        LifeRegenRecovery: 150,
      },
    );

    const res = await runWhatIf(
      pobCode,
      [
        { type: "unallocate", nodes: [28492] },
        {
          type: "equip_item",
          slot: "Charm 1",
          item_text: "Rarity: MAGIC\nSilver Charm\nSilver Charm\nImplicits: 1\nUsed when you kill a Rare",
        },
        {
          type: "equip_item",
          slot: "Flask 2",
          item_text: "Rarity: UNIQUE\nCradle of Blood\nAnemic Flask\nImplicits: 0\nNo Mana Recovery",
        },
      ],
      { env },
    );

    expect(res.invariants_passed).toBe(false);
    const ids = new Set(res.invariant_regressions.map((r) => r.id));
    expect(ids.has("breaks_exposure_overcap")).toBe(true);
    expect(ids.has("breaks_self_sustain")).toBe(true);
    expect(ids.has("breaks_ailment_charm_coverage")).toBe(true);
    expect(ids.has("drops_ehp_or_armour_sharply")).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(res), "utf8")).toBeLessThan(48 * 1024);
  });

  it("does not false-positive when a jewel swap improves or preserves tankiness, overcap, sustain, and immunity", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Tree activeSpec="1">
        <Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="28492">
          <Sockets><Socket nodeId="26725" itemId="1"/></Sockets>
        </Spec>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE\nShock Jewel\nRuby\nImplicits: 0\nImmune to Shock</Item>
        <ItemSet id="1"/>
      </Items>
    </PathOfBuilding2>`;
    const pobCode = encodeXmlToPobCode(xml);
    const env = await mockEngine(
      {
        CombinedDPS: 1_000_000,
        TotalEHP: 40_000,
        Life: 3_800,
        Armour: 24_000,
        PhysicalMaximumHitTaken: 18_000,
        FireResist: 75,
        FireResistOverCap: 20,
        ColdResist: 75,
        ColdResistOverCap: 35,
        LightningResist: 75,
        LightningResistOverCap: 35,
        ChaosResist: 75,
        LifePerSecondCost: 1_000,
        LifeLeechGainRate: 900,
        LifeRegenRecovery: 200,
      },
      {
        CombinedDPS: 1_080_000,
        TotalEHP: 46_000,
        Life: 4_000,
        Armour: 27_000,
        PhysicalMaximumHitTaken: 20_500,
        FireResist: 75,
        FireResistOverCap: 32,
        ColdResist: 75,
        ColdResistOverCap: 35,
        LightningResist: 75,
        LightningResistOverCap: 35,
        ChaosResist: 75,
        LifePerSecondCost: 1_000,
        LifeLeechGainRate: 1_100,
        LifeRegenRecovery: 220,
      },
    );

    const res = await runWhatIf(
      pobCode,
      [
        {
          type: "socket_jewel",
          node_id: 26725,
          item_text: "Rarity: RARE\nUpgraded Jewel\nRuby\nImplicits: 0\nImmune to Elemental Ailments\n+12% to Fire Resistance",
        },
      ],
      { env },
    );

    expect(res.invariants_passed).toBe(true);
    expect(res.invariant_regressions).toEqual([]);
  });
});
