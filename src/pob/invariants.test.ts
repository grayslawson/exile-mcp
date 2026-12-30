import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { runWhatIf } from "../character/whatif.js";
import {
  diffBuildInvariants,
  extractBuildInvariants,
  type BuildConstraints,
} from "./invariants.js";
import { encodeXmlToPobCode, parsePobBuild } from "./parser.js";

function makeBuild(xml: string, statsOverride?: Record<string, number>) {
  const parsed = parsePobBuild(xml);
  return extractBuildInvariants(parsed, statsOverride);
}

function diffXml(
  beforeXml: string,
  afterXml: string,
  opts?: {
    beforeStats?: Record<string, number>;
    afterStats?: Record<string, number>;
    constraints?: BuildConstraints;
  },
) {
  const before = makeBuild(beforeXml, opts?.beforeStats);
  const after = makeBuild(afterXml, opts?.afterStats);
  return diffBuildInvariants(before, after, opts?.constraints);
}

describe("pob build invariants & regression engine", () => {
  describe("a) weapon-class skill requirements (breaks_skill_weapon_req)", () => {
    it("flags putting a Greatsword on WS1 when Shroud loses its only Dagger", () => {
      const before = `<PathOfBuilding2>
        <Build className="Shadow" ascendClassName="Assassin" level="90"/>
        <Skills>
          <Skill enabled="true"><Gem nameSpec="Shroud" level="20" enabled="true"/></Skill>
        </Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nNight Fang\nRune Dagger\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const after = before.replace("Rune Dagger", "Vaal Greatsword");

      const regs = diffXml(before, after);
      expect(regs.some((r) => r.id === "breaks_skill_weapon_req" && r.severity === "error" && /Shroud/i.test(r.message))).toBe(true);
    });

    it("does not false-positive when Shroud is locked to WS2 and WS2 keeps its Dagger", () => {
      const before = `<PathOfBuilding2>
        <Build className="Shadow" ascendClassName="Assassin" level="90"/>
        <Skills>
          <Skill enabled="true" set1="false" set2="true"><Gem nameSpec="Shroud" level="20" enabled="true"/></Skill>
        </Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nMain Dagger\nRune Dagger\nImplicits: 0</Item>
          <Item id="2">Rarity: RARE\nSwap Dagger\nRune Dagger\nImplicits: 0</Item>
          <ItemSet id="1">
            <Slot name="Weapon 1" itemId="1"/>
            <Slot name="Weapon 1 Swap" itemId="2"/>
          </ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const after = before.replace("Main Dagger\nRune Dagger", "Main Sword\nVaal Greatsword");

      const regs = diffXml(before, after);
      expect(regs.some((r) => r.id === "breaks_skill_weapon_req")).toBe(false);
    });

    it("flags Hyrri's Draw when a Bow is replaced by a Crossbow", () => {
      const before = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
        <Skills>
          <Skill enabled="true">
            <Gem nameSpec="Lightning Arrow" level="20" enabled="true"/>
            <Gem nameSpec="Hyrri's Draw" gemId="Metadata/Items/Gems/SupportGemHyrrisDraw" level="20" enabled="true"/>
          </Skill>
        </Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nWind Bow\nDualstring Bow\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const after = before.replace("Dualstring Bow", "Dyad Crossbow");

      const regs = diffXml(before, after);
      expect(regs.some((r) => r.id === "breaks_skill_weapon_req" && /Hyrri's Draw/i.test(r.message))).toBe(true);
    });

    it("flags Raise Shield and Cast on Block (Svalinn) when the Shield is removed", () => {
      const before = `<PathOfBuilding2>
        <Build className="Warrior" ascendClassName="Titan" level="90"/>
        <Skills>
          <Skill enabled="true"><Gem nameSpec="Raise Shield" level="20" enabled="true"/></Skill>
          <Skill enabled="true"><Gem nameSpec="Cast on Block" level="20" enabled="true"/></Skill>
        </Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: UNIQUE\nSvalinn\nCrucible Tower Shield\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Weapon 2" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const after = before.replace("Crucible Tower Shield", "Arcane Focus").replace("Svalinn", "Rare Focus");

      const regs = diffXml(before, after);
      expect(regs.some((r) => r.id === "breaks_skill_weapon_req" && /Raise Shield.*Cast on Block|Cast on Block.*Raise Shield/i.test(r.message))).toBe(true);
    });
  });

  describe("b) cross-skill trigger / empower / charge chains", () => {
    it("flags removing Stun II on Sandblast while Sand of the Dunes is active", () => {
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
        <Skills>
          <Skill enabled="true"><Gem nameSpec="Sand of the Dunes" level="20" enabled="true"/></Skill>
          <Skill enabled="true">
            <Gem nameSpec="Sandblast" level="20" enabled="true"/>
            <Gem nameSpec="Stun II" gemId="Metadata/Items/Gems/SupportGemStunII" level="20" enabled="true"/>
          </Skill>
        </Skills>
      </PathOfBuilding2>`;
      const after = before.replace('<Gem nameSpec="Stun II" gemId="Metadata/Items/Gems/SupportGemStunII" level="20" enabled="true"/>', "");

      const regs = diffXml(before, after);
      expect(regs.some((r) => r.id === "breaks_trigger_chain" && r.severity === "error")).toBe(true);
    });

    it("flags Rageforged II when >= 2 Rage generation sources are dropped (small nodes + notable)", () => {
      // 589 = small Rage on Melee Hit, 7720 = small Rage on Ignite, 10873 = notable Bestial Rage
      const before = `<PathOfBuilding2>
        <Build className="Warrior" ascendClassName="Titan" level="90"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="589,7720,10873"/></Tree>
        <Skills>
          <Skill enabled="true">
            <Gem nameSpec="Eviscerate" level="20" enabled="true"/>
            <Gem nameSpec="Rageforged II" gemId="Metadata/Items/Gems/SupportGemRageforgedII" level="20" enabled="true"/>
          </Skill>
        </Skills>
      </PathOfBuilding2>`;
      const afterDrop2 = before.replace('nodes="589,7720,10873"', 'nodes="10873"');
      const afterDrop1 = before.replace('nodes="589,7720,10873"', 'nodes="7720,10873"');

      expect(diffXml(before, afterDrop2).some((r) => r.id === "breaks_empowerment" && r.severity === "error")).toBe(true);
      expect(diffXml(before, afterDrop1).some((r) => r.id === "breaks_empowerment")).toBe(false);
    });

    it("flags Rageforged II when sole Rage III / Raging Cry source is removed", () => {
      const before = `<PathOfBuilding2>
        <Build className="Warrior" ascendClassName="Titan" level="90"/>
        <Skills>
          <Skill enabled="true">
            <Gem nameSpec="Eviscerate" level="20" enabled="true"/>
            <Gem nameSpec="Rageforged II" gemId="Metadata/Items/Gems/SupportGemRageforgedII" level="20" enabled="true"/>
          </Skill>
          <Skill enabled="true">
            <Gem nameSpec="Raging Cry" level="20" enabled="true"/>
          </Skill>
        </Skills>
      </PathOfBuilding2>`;
      const after = before.replace('<Gem nameSpec="Raging Cry" level="20" enabled="true"/>', "");

      expect(diffXml(before, after).some((r) => r.id === "breaks_empowerment" && r.severity === "error")).toBe(true);
    });

    it("flags removing Engage or Greentusk on Eviscerate with useFrenzyCharges unless another generator exists", () => {
      const base = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Config><ConfigSet id="1"><Input name="useFrenzyCharges" boolean="true"/></ConfigSet></Config>
        <Skills>
          <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
          <Skill enabled="true"><Gem nameSpec="Engage" level="20" enabled="true"/></Skill>
        </Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: UNIQUE\nGreentusk\nTribal Belt\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Belt" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;

      const noEngage = base.replace('<Gem nameSpec="Engage" level="20" enabled="true"/>', "");
      expect(diffXml(base, noEngage).some((r) => r.id === "breaks_charge_generator" && r.severity === "error")).toBe(true);

      const noGreentusk = base.replace("Greentusk\nTribal Belt", "Rare Belt\nHeavy Belt");
      expect(diffXml(base, noGreentusk).some((r) => r.id === "breaks_charge_generator" && r.severity === "error")).toBe(true);

      // With Combat Frenzy backup, dropping Greentusk stays clean
      const withBackupBefore = base.replace("</Skills>", '<Skill enabled="true"><Gem nameSpec="Combat Frenzy" level="20" enabled="true"/></Skill></Skills>');
      const withBackupAfter = withBackupBefore.replace("Greentusk\nTribal Belt", "Rare Belt\nHeavy Belt");
      expect(diffXml(withBackupBefore, withBackupAfter).some((r) => r.id === "breaks_charge_generator")).toBe(false);
    });

    it("flags equipping Cradle of Blood when Karui Artefacts is allocated", () => {
      // 49874 = ascendancy Karui Artefacts
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="49874"/></Tree>
        <Items activeItemSet="1">
          <Item id="1">Rarity: MAGIC\nUltimate Mana Flask\nMana Flask\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Flask 2" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const after = before.replace(
        "Ultimate Mana Flask\nMana Flask\nImplicits: 0",
        "Cradle of Blood\nAnemic Flask\nImplicits: 0\nNo Mana Recovery",
      );

      const regs = diffXml(before, after);
      expect(regs.some((r) => r.id === "zeros_ascendancy_mechanic" && r.severity === "error")).toBe(true);
    });
  });

  describe("c) scaling-layer cliffs", () => {
    it("flags guts_scaling_layer when Armour collapses under >=40% Armour-to-Ele even if TotalEHP rises", () => {
      // 28492 = Iron Reflexes, 1861 = +20%, 18157 = +15%, 7716 = +5% => 40% Armour applies to Elemental Damage
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="28492,1861,18157,7716"/></Tree>
        <PlayerStat stat="Armour" value="28000"/>
        <PlayerStat stat="TotalEHP" value="40000"/>
      </PathOfBuilding2>`;
      const after = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="1861,18157,7716"/></Tree>
        <PlayerStat stat="Armour" value="9000"/>
        <PlayerStat stat="TotalEHP" value="55000"/>
      </PathOfBuilding2>`;

      const regs = diffXml(before, after);
      const hit = regs.find((r) => r.id === "guts_scaling_layer");
      expect(hit).toBeDefined();
      expect(hit!.severity).toBe("error");
      expect(hit!.message).toMatch(/Iron Reflexes.*Legacy of Granite/i);
    });

    it("flags guts_scaling_layer when Armour drops >= 40% even if remaining Armour is above 15,000", () => {
      const before = `<PathOfBuilding2>
        <Build className="Warrior" ascendClassName="Titan" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="1861,18157,7716"/></Tree>
        <PlayerStat stat="Armour" value="40000"/>
      </PathOfBuilding2>`;
      const after = before.replace('value="40000"', 'value="22000"');

      expect(diffXml(before, after).some((r) => r.id === "guts_scaling_layer" && r.severity === "error")).toBe(true);
    });

    it("flags guts_deflection warning when taking Iron Reflexes with >= 25% Deflect/Evade", () => {
      const before = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes=""/></Tree>
        <PlayerStat stat="EvadeChance" value="42"/>
      </PathOfBuilding2>`;
      const after = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="28492"/></Tree>
        <PlayerStat stat="EvadeChance" value="0"/>
      </PathOfBuilding2>`;

      const regs = diffXml(before, after);
      expect(regs.some((r) => r.id === "guts_deflection" && r.severity === "warning")).toBe(true);
    });
  });

  describe("d) hard floors, sustain, socket-bound runes & constraints", () => {
    it("flags rarity_floor_breach automatically when Rarity drops below 100%", () => {
      const before = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nMF Ring\nGold Ring\nImplicits: 1\n15% increased Rarity of Items found\n45% increased Rarity of Items found</Item>
          <Item id="2">Rarity: UNIQUE\nKalandra's Touch\nRing\nImplicits: 0</Item>
          <ItemSet id="1">
            <Slot name="Ring 1" itemId="1"/>
            <Slot name="Ring 2" itemId="2"/>
          </ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const after = before.replace("45% increased Rarity of Items found", "20% increased Rarity of Items found");

      const regs = diffXml(before, after);
      expect(regs.some((r) => r.id === "rarity_floor_breach" && r.severity === "error")).toBe(true);
    });

    it("flags exposure_overcap_regression below default 15% and respects explicit min_ele_overcap_pct", () => {
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="FireResistOverCap" value="28"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="ColdResistOverCap" value="30"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="LightningResistOverCap" value="30"/>
      </PathOfBuilding2>`;
      const after = before.replace('FireResistOverCap" value="28"', 'FireResistOverCap" value="10"');

      const defaultRegs = diffXml(before, after);
      expect(defaultRegs.some((r) => r.id === "exposure_overcap_regression" && r.severity === "warning" && /Fire/i.test(r.message))).toBe(true);

      const strictRegs = diffXml(before, after, { constraints: { min_ele_overcap_pct: 20 } });
      expect(strictRegs.some((r) => r.id === "exposure_overcap_regression" && r.severity === "error")).toBe(true);
    });

    it("flags sustain_regression when LifePerSecondCost rises >20% or LifeLeechGainRate drops >25%", () => {
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
        <PlayerStat stat="LifePerSecondCost" value="1000"/>
        <PlayerStat stat="LifeLeechGainRate" value="1200"/>
      </PathOfBuilding2>`;
      const after = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
        <PlayerStat stat="LifePerSecondCost" value="1300"/>
        <PlayerStat stat="LifeLeechGainRate" value="800"/>
      </PathOfBuilding2>`;

      const regs = diffXml(before, after).filter((r) => r.id === "sustain_regression");
      expect(regs).toHaveLength(2);
    });

    it("flags socket-bound runes removed (Astrid's Creativity, Legacy of Greymake, Raven-Touched Shard)", () => {
      const before = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nChest\nAstral Plate\nRune: Astrid's Creativity\nImplicits: 0</Item>
          <Item id="2">Rarity: RARE\nHelm\nClose Helm\nRune: Legacy of Greymake\nImplicits: 0</Item>
          <Item id="3">Rarity: RARE\nGloves\nTitan Gauntlets\nRune: Raven-Touched Shard\nImplicits: 0</Item>
          <ItemSet id="1">
            <Slot name="Body Armour" itemId="1"/>
            <Slot name="Helmet" itemId="2"/>
            <Slot name="Gloves" itemId="3"/>
          </ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const after = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nNew Chest\nAstral Plate\nImplicits: 0</Item>
          <Item id="2">Rarity: RARE\nNew Helm\nClose Helm\nImplicits: 0</Item>
          <Item id="3">Rarity: RARE\nNew Gloves\nTitan Gauntlets\nImplicits: 0</Item>
          <ItemSet id="1">
            <Slot name="Body Armour" itemId="1"/>
            <Slot name="Helmet" itemId="2"/>
            <Slot name="Gloves" itemId="3"/>
          </ItemSet>
        </Items>
      </PathOfBuilding2>`;

      const regs = diffXml(before, after).filter((r) => r.id === "socket_bound_rune_removed");
      expect(regs).toHaveLength(3);
    });

    it("enforces locked_gems, locked_slots, banned_base_types ('es' and explicit), min_armour, min_life", () => {
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Skills>
          <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
          <Skill enabled="true"><Gem nameSpec="Time of Need" level="20" enabled="true"/></Skill>
        </Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nOld Chest\nAstral Plate\nImplicits: 0</Item>
          <Item id="2">Rarity: RARE\nLocked Belt\nHeavy Belt\nImplicits: 0</Item>
          <ItemSet id="1">
            <Slot name="Body Armour" itemId="1"/>
            <Slot name="Belt" itemId="2"/>
          </ItemSet>
        </Items>
        <PlayerStat stat="Armour" value="20000"/>
        <PlayerStat stat="Life" value="3500"/>
      </PathOfBuilding2>`;
      const after = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Skills>
          <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
        </Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nES Robe\nSorcerer Robe\nEnergy Shield: 450\nImplicits: 0</Item>
          <Item id="2">Rarity: RARE\nOther Belt\nLeather Belt\nImplicits: 0</Item>
          <ItemSet id="1">
            <Slot name="Body Armour" itemId="1"/>
            <Slot name="Belt" itemId="2"/>
          </ItemSet>
        </Items>
        <PlayerStat stat="Armour" value="12000"/>
        <PlayerStat stat="Life" value="2800"/>
      </PathOfBuilding2>`;

      const regs = diffXml(before, after, {
        constraints: {
          locked_gems: ["Time of Need"],
          locked_slots: ["Belt"],
          banned_base_types: ["es"],
          min_armour: 15000,
          min_life: 3000,
        },
      });
      const ids = new Set(regs.map((r) => r.id));
      expect(ids.has("locked_gem_removed")).toBe(true);
      expect(ids.has("locked_slot_modified")).toBe(true);
      expect(ids.has("banned_base_type")).toBe(true);
      expect(ids.has("min_armour_breach")).toBe(true);
      expect(ids.has("min_life_breach")).toBe(true);
    });

    it("returns empty array when no invariants regress", () => {
      const xml = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="Armour" value="20000"/>
        <PlayerStat stat="Life" value="3500"/>
      </PathOfBuilding2>`;
      expect(diffXml(xml, xml)).toEqual([]);
    });
  });

  describe("runWhatIf integration", () => {
    let server: Server | undefined;

    afterEach(async () => {
      if (server) {
        await new Promise<void>((resolve) => server!.close(() => resolve()));
        server = undefined;
      }
    });

    it("attaches invariants_passed and invariant_regressions even without exportCode", async () => {
      const xml = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
        <Tree activeSpec="1"><Spec classId="4" ascendClassId="1" treeVersion="1_0" nodes="49874"/></Tree>
        <Skills>
          <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
        </Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: MAGIC\nUltimate Mana Flask\nMana Flask\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Flask 2" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const pobCode = encodeXmlToPobCode(xml);

      server = createServer((req, res) => {
        req.resume();
        req.on("end", () => {
          const snap = {
            stats: {
              CombinedDPS: 500000,
              TotalEHP: 30000,
              Life: 3500,
              FireResist: 75,
              ColdResist: 75,
              LightningResist: 75,
              ChaosResist: 75,
            },
            skills: {},
          };
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ ok: true, result: { before: snap, after: snap, warnings: [] } }));
        });
      });
      await new Promise<void>((resolve) => server!.listen(0, resolve));
      const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
      const env = { POB_ENGINE_URL: url };

      const bad = await runWhatIf(
        pobCode,
        [
          {
            type: "equip_item",
            slot: "Flask 2",
            item_text: "Rarity: UNIQUE\nCradle of Blood\nAnemic Flask\nImplicits: 0\nNo Mana Recovery",
          },
        ],
        { env },
      );
      expect(bad.invariants_passed).toBe(false);
      expect(bad.invariant_regressions.some((r) => r.id === "zeros_ascendancy_mechanic")).toBe(true);

      const good = await runWhatIf(pobCode, [], { env, constraints: { min_life: 3000 } });
      expect(good.invariants_passed).toBe(true);
      expect(good.invariant_regressions).toEqual([]);
    });
  });
});
