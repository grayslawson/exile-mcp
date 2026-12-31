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

    it("emits pre_existing_constraint_violation warning instead of false rarity_floor_breach when rarity is unchanged or improved below min_rarity_pct", () => {
      const zeroRarity = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nPlain Ring\nIron Ring\nImplicits: 0\n+60 to maximum Life</Item>
          <ItemSet id="1"><Slot name="Ring 1" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;

      // No-op check at 0% with min_rarity_pct: 100 must NOT claim "dropped to 0% (was 0%)"
      const noopRegs = diffXml(zeroRarity, zeroRarity, { constraints: { min_rarity_pct: 100 } });
      expect(noopRegs.some((r) => r.id === "rarity_floor_breach")).toBe(false);
      expect(noopRegs.some((r) => /dropped to/i.test(r.message))).toBe(false);
      const preExisting = noopRegs.find((r) => r.id === "pre_existing_constraint_violation");
      expect(preExisting).toBeDefined();
      expect(preExisting!.severity).toBe("warning");
      expect(preExisting!.category).toBe("rarity");
      expect(preExisting!.message).toMatch(/0%.*unchanged.*100%/i);

      // Improving 40% -> 65% while still below 100% floor is also not a new regression
      const before40 = zeroRarity.replace("+60 to maximum Life", "40% increased Rarity of Items found");
      const after65 = zeroRarity.replace("+60 to maximum Life", "65% increased Rarity of Items found");
      const improvedRegs = diffXml(before40, after65, { constraints: { min_rarity_pct: 100 } });
      expect(improvedRegs.some((r) => r.id === "rarity_floor_breach")).toBe(false);
      expect(improvedRegs.some((r) => r.id === "pre_existing_constraint_violation" && r.severity === "warning" && /improved from 40% to 65%/i.test(r.message))).toBe(true);

      // Actual drop 65% -> 40% below explicit floor MUST still fire rarity_floor_breach error
      const dropRegs = diffXml(after65, before40, { constraints: { min_rarity_pct: 100 } });
      expect(dropRegs.some((r) => r.id === "rarity_floor_breach" && r.severity === "error" && /dropped to 40% \(was 65%, floor 100%\)/.test(r.message))).toBe(true);
    });

    it("reads rarity_pct cleanly in extractBuildInvariants with Kalandra's Touch and Rabbit Idol", () => {
      const xml = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nMF Ring\nGold Ring\nImplicits: 1\n14% increased Rarity of Items found\n30% increased Rarity of Items found</Item>
          <Item id="2">Rarity: UNIQUE\nKalandra's Touch\nRing\nImplicits: 0\nReflects your other Ring</Item>
          <Item id="3">Rarity: RARE\nMF Chest\nAstral Plate\nRune: Rabbit Idol\nImplicits: 0\n+90 to maximum Life</Item>
          <ItemSet id="1">
            <Slot name="Ring 1" itemId="1"/>
            <Slot name="Ring 2" itemId="2"/>
            <Slot name="Body Armour" itemId="3"/>
          </ItemSet>
        </Items>
      </PathOfBuilding2>`;

      // 44 (Ring 1) + 44 (Kalandra mirrored Ring 2) + 12 (Rabbit Idol in Body Armour) = 100%
      const snap = makeBuild(xml);
      expect(snap.rarity_pct).toBe(100);
      expect(diffBuildInvariants(snap, snap, { min_rarity_pct: 100 })).toEqual([]);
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

  describe("e) PoE2 1.0 tankiness, Exposure-overcap, self-sustain & ailment-charm regressions", () => {
    it("flags breaks_exposure_overcap with exact post-Exposure res and damage-taken multiplier", () => {
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="FireResistOverCap" value="30"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="ColdResistOverCap" value="40"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="LightningResistOverCap" value="32"/>
      </PathOfBuilding2>`;
      const after = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="FireResistOverCap" value="15"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="ColdResistOverCap" value="30"/>
        <PlayerStat stat="LightningResist" value="75"/>
        <PlayerStat stat="LightningResistOverCap" value="28"/>
      </PathOfBuilding2>`;

      const regs = diffXml(before, after).filter((r) => r.id === "breaks_exposure_overcap");
      expect(regs).toHaveLength(2);

      const fire = regs.find((r) => /Fire/.test(r.message))!;
      expect(fire.severity).toBe("error");
      expect(fire.category).toBe("overcap");
      expect(fire.message).toMatch(/90% vs 105%/);
      expect(fire.message).toMatch(/75% -> 60%/);
      expect(fire.message).toMatch(/1\.6x damage taken/);

      const light = regs.find((r) => /Lightning/.test(r.message))!;
      expect(light.severity).toBe("warning");
      expect(light.message).toMatch(/103% vs 105%/);
      expect(light.message).toMatch(/75% -> 73%/);
      expect(light.message).toMatch(/1\.08x damage taken/);
    });

    it("respects raised max res (e.g. 80% cap -> 110% threshold) and avoids false positives on improving/unchanged/overcapped swaps", () => {
      const base = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="FireResist" value="80"/>
        <PlayerStat stat="FireResistMax" value="80"/>
        <PlayerStat stat="FireResistTotal" value="110"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="ColdResistOverCap" value="10"/>
      </PathOfBuilding2>`;
      // Fire drops 110 -> 100 (below 110% threshold for 80% cap -> 80% -> 70%, 1.5x taken)
      // Cold improves 85 -> 95 (still below 105, but improved -> MUST NOT trigger!)
      const after = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="FireResist" value="80"/>
        <PlayerStat stat="FireResistMax" value="80"/>
        <PlayerStat stat="FireResistTotal" value="100"/>
        <PlayerStat stat="ColdResist" value="75"/>
        <PlayerStat stat="ColdResistOverCap" value="20"/>
      </PathOfBuilding2>`;

      const regs = diffXml(base, after).filter((r) => r.id === "breaks_exposure_overcap");
      expect(regs).toHaveLength(1);
      expect(regs[0]!.message).toMatch(/Fire/);
      expect(regs[0]!.message).toMatch(/100% vs 110%/);
      expect(regs[0]!.message).toMatch(/1\.5x damage taken/);
      expect(regs[0]!.severity).toBe("error");

      // Unchanged under-threshold res must not trigger
      expect(diffXml(base, base).filter((r) => r.id === "breaks_exposure_overcap")).toEqual([]);

      // Raising maxRes 75 -> 80 while staying at 108% uncapped improves post-Exposure res (75 -> 78)
      const capUpBefore = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="FireResist" value="75"/>
        <PlayerStat stat="FireResistMax" value="75"/>
        <PlayerStat stat="FireResistTotal" value="108"/>
      </PathOfBuilding2>`;
      const capUpAfter = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="FireResist" value="80"/>
        <PlayerStat stat="FireResistMax" value="80"/>
        <PlayerStat stat="FireResistTotal" value="108"/>
      </PathOfBuilding2>`;
      expect(diffXml(capUpBefore, capUpAfter).filter((r) => r.id === "breaks_exposure_overcap")).toEqual([]);
    });

    it("flags breaks_self_sustain for net Life drain, net Mana drain, and Cradle of Blood + Karui Artefacts", () => {
      const lifeBefore = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="Life" value="4000"/>
        <PlayerStat stat="LifePerSecondCost" value="1200"/>
        <PlayerStat stat="LifeLeechGainRate" value="1100"/>
        <PlayerStat stat="LifeRegenRecovery" value="250"/>
      </PathOfBuilding2>`;
      // Flips from +150/s surplus to -2,843/s net drain
      const lifeAfter = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="Life" value="4000"/>
        <PlayerStat stat="LifePerSecondCost" value="3500"/>
        <PlayerStat stat="LifeLeechGainRate" value="507"/>
        <PlayerStat stat="LifeRegenRecovery" value="150"/>
      </PathOfBuilding2>`;

      const lifeRegs = diffXml(lifeBefore, lifeAfter).filter((r) => r.id === "breaks_self_sustain");
      expect(lifeRegs).toHaveLength(1);
      expect(lifeRegs[0]!.severity).toBe("error");
      expect(lifeRegs[0]!.message).toMatch(/Life self-drain introduced.*-2,843\/s/);

      // Mana flipping from surplus to drain
      const manaBefore = `<PathOfBuilding2>
        <Build className="Witch" ascendClassName="Stormweaver" level="92"/>
        <PlayerStat stat="ManaPerSecondCost" value="120"/>
        <PlayerStat stat="ManaRegenRecovery" value="140"/>
      </PathOfBuilding2>`;
      const manaAfter = `<PathOfBuilding2>
        <Build className="Witch" ascendClassName="Stormweaver" level="92"/>
        <PlayerStat stat="ManaPerSecondCost" value="180"/>
        <PlayerStat stat="ManaRegenRecovery" value="90"/>
      </PathOfBuilding2>`;
      const manaRegs = diffXml(manaBefore, manaAfter).filter((r) => r.id === "breaks_self_sustain");
      expect(manaRegs).toHaveLength(1);
      expect(manaRegs[0]!.severity).toBe("error");
      expect(manaRegs[0]!.message).toMatch(/Mana self-drain introduced.*-90\/s/);

      // Cradle of Blood + Karui Artefacts pairing also emits breaks_self_sustain
      const cradleBefore = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="49874"/></Tree>
        <Items activeItemSet="1">
          <Item id="1">Rarity: MAGIC\nUltimate Mana Flask\nMana Flask\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Flask 2" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const cradleAfter = cradleBefore.replace(
        "Ultimate Mana Flask\nMana Flask\nImplicits: 0",
        "Cradle of Blood\nAnemic Flask\nImplicits: 0\nNo Mana Recovery",
      );
      expect(diffXml(cradleBefore, cradleAfter).some((r) => r.id === "breaks_self_sustain" && r.severity === "error")).toBe(true);

      // Clean improvement (drain shrinks) and partial stats (no recovery stats) must NOT trigger
      expect(diffXml(lifeAfter, lifeBefore).filter((r) => r.id === "breaks_self_sustain")).toEqual([]);
      const costOnlyBefore = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="LifePerSecondCost" value="400"/>
      </PathOfBuilding2>`;
      const costOnlyAfter = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <PlayerStat stat="LifePerSecondCost" value="600"/>
      </PathOfBuilding2>`;
      expect(diffXml(costOnlyBefore, costOnlyAfter).filter((r) => r.id === "breaks_self_sustain")).toEqual([]);
    });

    it("flags breaks_ailment_charm_coverage when Shock, Ignite, or Freeze charms are removed without replacement", () => {
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: MAGIC\nGrounding Charm\nGrounding Charm\nImplicits: 1\nUsed when you become Shocked</Item>
          <Item id="2">Rarity: MAGIC\nDousing Charm\nDousing Charm\nImplicits: 1\nUsed when you become Ignited</Item>
          <Item id="3">Rarity: MAGIC\nThawing Charm\nThawing Charm\nImplicits: 1\nUsed when you become Frozen</Item>
          <ItemSet id="1">
            <Slot name="Charm 1" itemId="1"/>
            <Slot name="Charm 2" itemId="2"/>
            <Slot name="Charm 3" itemId="3"/>
          </ItemSet>
        </Items>
      </PathOfBuilding2>`;

      // Replace Shock & Ignite with non-ailment charms, keep Freeze
      const afterMissing2 = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: MAGIC\nSilver Charm\nSilver Charm\nImplicits: 1\nUsed when you kill a Rare</Item>
          <Item id="2">Rarity: MAGIC\nRuby Charm\nRuby Charm\nImplicits: 1\nUsed when you take Fire damage</Item>
          <Item id="3">Rarity: MAGIC\nThawing Charm\nThawing Charm\nImplicits: 1\nUsed when you become Frozen</Item>
          <ItemSet id="1">
            <Slot name="Charm 1" itemId="1"/>
            <Slot name="Charm 2" itemId="2"/>
            <Slot name="Charm 3" itemId="3"/>
          </ItemSet>
        </Items>
      </PathOfBuilding2>`;

      const regs = diffXml(before, afterMissing2).filter((r) => r.id === "breaks_ailment_charm_coverage");
      expect(regs).toHaveLength(2);
      expect(regs.every((r) => r.severity === "error" && r.category === "ailment_charm")).toBe(true);
      expect(regs.some((r) => /Shock/.test(r.message))).toBe(true);
      expect(regs.some((r) => /Ignite/.test(r.message))).toBe(true);

      // With Time of Need active, removing Shock/Ignite downgrades to warning (Freeze stays error)
      const withTonBefore = before.replace(
        "</PathOfBuilding2>",
        '<Skills><Skill enabled="true"><Gem nameSpec="Time of Need" level="20" enabled="true"/></Skill></Skills></PathOfBuilding2>',
      );
      const withTonAfter = afterMissing2.replace(
        "</PathOfBuilding2>",
        '<Skills><Skill enabled="true"><Gem nameSpec="Time of Need" level="20" enabled="true"/></Skill></Skills></PathOfBuilding2>',
      );
      const tonRegs = diffXml(withTonBefore, withTonAfter).filter((r) => r.id === "breaks_ailment_charm_coverage");
      expect(tonRegs).toHaveLength(2);
      expect(tonRegs.every((r) => r.severity === "warning")).toBe(true);

      // Replacing Grounding Charm with The Black Cat or Immune to Elemental Ailments must NOT trigger
      const replaced = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: UNIQUE\nThe Black Cat\nGrounding Charm\nImplicits: 0</Item>
          <Item id="2">Rarity: RARE\nPurified Boots\nIron Greaves\nImplicits: 0\nImmune to Ignite\nImmune to Freeze</Item>
          <ItemSet id="1">
            <Slot name="Charm 1" itemId="1"/>
            <Slot name="Boots" itemId="2"/>
          </ItemSet>
        </Items>
      </PathOfBuilding2>`;
      expect(diffXml(before, replaced).filter((r) => r.id === "breaks_ailment_charm_coverage")).toEqual([]);
    });

    it("flags drops_ehp_or_armour_sharply for >=25% Armour/Evasion/EHP/Max-Hit loss while exempting Iron Reflexes Evasion conversion", () => {
      // Yesterday's Death Summary scenario: Iron Reflexes dropped 32,000 -> 7,415 Armour
      const irBefore = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="28492"/></Tree>
        <PlayerStat stat="Armour" value="32000"/>
        <PlayerStat stat="TotalEHP" value="48000"/>
        <PlayerStat stat="PhysicalMaximumHitTaken" value="22000"/>
      </PathOfBuilding2>`;
      const irAfter = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes=""/></Tree>
        <PlayerStat stat="Armour" value="7415"/>
        <PlayerStat stat="TotalEHP" value="33600"/>
        <PlayerStat stat="PhysicalMaximumHitTaken" value="14300"/>
      </PathOfBuilding2>`;

      const regs = diffXml(irBefore, irAfter).filter((r) => r.id === "drops_ehp_or_armour_sharply");
      expect(regs).toHaveLength(3);

      const armourReg = regs.find((r) => /Armour dropped 77%/.test(r.message))!;
      expect(armourReg.severity).toBe("error");
      expect(armourReg.category).toBe("tankiness");
      expect(armourReg.message).toMatch(/Iron Reflexes removed/);

      const ehpReg = regs.find((r) => /Total EHP dropped 30%/.test(r.message))!;
      expect(ehpReg.severity).toBe("warning");

      const maxHitReg = regs.find((r) => /Max hit taken dropped sharply/.test(r.message))!;
      expect(maxHitReg.severity).toBe("warning");
      expect(maxHitReg.message).toMatch(/Physical 22,000 -> 14,300 \(-35%\)/);

      // Taking Iron Reflexes intentionally converts Evasion -> Armour: MUST NOT flag Evasion drop
      const convBefore = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes=""/></Tree>
        <PlayerStat stat="Armour" value="2000"/>
        <PlayerStat stat="Evasion" value="24000"/>
      </PathOfBuilding2>`;
      const convAfter = `<PathOfBuilding2>
        <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="28492"/></Tree>
        <PlayerStat stat="Armour" value="26000"/>
        <PlayerStat stat="Evasion" value="0"/>
      </PathOfBuilding2>`;
      expect(diffXml(convBefore, convAfter).filter((r) => r.id === "drops_ehp_or_armour_sharply")).toEqual([]);

      // Small drop (<25%) must NOT trigger
      const mildAfter = irBefore.replace('value="32000"', 'value="26000"');
      expect(diffXml(irBefore, mildAfter).filter((r) => r.id === "drops_ehp_or_armour_sharply")).toEqual([]);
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

      // No-op check on a 0% rarity build with min_rarity_pct: 100 must pass invariants with a pre-existing warning
      const noopRarity = await runWhatIf(pobCode, [], { env, constraints: { min_rarity_pct: 100 } });
      expect(noopRarity.invariants_passed).toBe(true);
      expect(noopRarity.invariant_regressions.some((r) => r.id === "rarity_floor_breach")).toBe(false);
      expect(noopRarity.invariant_regressions.some((r) => r.id === "pre_existing_constraint_violation" && r.severity === "warning")).toBe(true);
    });
  });

  describe("f) Sand of the Dunes Stun Buildup & Bat Idol <-> Satiated invariants", () => {
    it("detects Stun Buildup sources across passives (Remorseless), runes (Stone/Greater Stone Rune), gear mods, and Stun/Stun II supports", () => {
      // 44605 = Remorseless (30% increased Stun Buildup against enemies within 2 metres)
      const passiveBuild = makeBuild(`<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="44605"/></Tree>
        <Skills><Skill enabled="true"><Gem nameSpec="Sand of the Dunes" level="20" enabled="true"/></Skill></Skills>
      </PathOfBuilding2>`);
      expect(passiveBuild.has_sand_of_the_dunes).toBe(true);
      expect(passiveBuild.stun_buildup_source_count).toBeGreaterThanOrEqual(1);
      expect(passiveBuild.stun_buildup_sources.some((s) => /Remorseless/i.test(s))).toBe(true);

      // Greater Stone Rune in weapon counts; Stone Rune in Wand does NOT (grants Stun Threshold instead)
      const runeBuild = makeBuild(`<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Skills><Skill enabled="true"><Gem nameSpec="Sand of the Dunes" level="20" enabled="true"/></Skill></Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nStun Mace\nGreat Mace\nRune: Greater Stone Rune\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`);
      expect(runeBuild.stun_buildup_sources.some((s) => /Greater Stone Rune/i.test(s))).toBe(true);

      const wandRuneBuild = makeBuild(`<PathOfBuilding2>
        <Build className="Witch" ascendClassName="Stormweaver" level="92"/>
        <Skills><Skill enabled="true"><Gem nameSpec="Sand of the Dunes" level="20" enabled="true"/></Skill></Skills>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nSpell Wand\nWithered Wand\nRune: Greater Stone Rune\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`);
      expect(wandRuneBuild.stun_buildup_source_count).toBe(0);

      // Gear explicit mod counts
      const gearModBuild = makeBuild(`<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nHeavy Maul\nForge Maul\nImplicits: 0\nCauses 35% increased Stun Buildup</Item>
          <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`);
      expect(gearModBuild.stun_buildup_source_count).toBeGreaterThanOrEqual(1);

      // Unwavering Stance ("Hits taken while Sprinting only cause 35% Heavy Stun buildup") must NOT count as offensive Stun Buildup
      const unwaveringBuild = makeBuild(`<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="14540"/></Tree>
      </PathOfBuilding2>`);
      expect(unwaveringBuild.stun_buildup_source_count).toBe(0);

      // Plain Stun support gem counts
      const stunGemBuild = makeBuild(`<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Skills>
          <Skill enabled="true">
            <Gem nameSpec="Sandblast" level="20" enabled="true"/>
            <Gem nameSpec="Stun" gemId="Metadata/Items/Gems/SupportGemStun" level="20" enabled="true"/>
          </Skill>
        </Skills>
      </PathOfBuilding2>`);
      expect(stunGemBuild.stun_buildup_source_count).toBeGreaterThanOrEqual(1);
      expect(stunGemBuild.stun_buildup_sources.some((s) => /Stun/i.test(s))).toBe(true);
    });

    it("emits critical error when removing Remorseless leaves Sand of the Dunes with 0 Stun Buildup sources", () => {
      const before = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="44605"/></Tree>
        <Skills><Skill enabled="true"><Gem nameSpec="Sand of the Dunes" level="20" enabled="true"/></Skill></Skills>
      </PathOfBuilding2>`;
      const after = before.replace('nodes="44605"', 'nodes=""');

      const regs = diffXml(before, after);
      const hit = regs.find((r) => /0 Stun Buildup sources found/i.test(r.message));
      expect(hit).toBeDefined();
      expect(hit!.severity).toBe("error");
      expect(hit!.category).toBe("trigger_chain");
      expect(hit!.message).toMatch(/Sand of the Dunes requires Heavy Stun to spawn disks.*Remorseless.*Greater Stone Rune/i);

      // Replacing Remorseless with Greater Stone Rune keeps >= 1 Stun Buildup source -> no regression
      const swappedToRune = after.replace(
        "</PathOfBuilding2>",
        `<Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nStun Mace\nGreat Mace\nRune: Greater Stone Rune\nImplicits: 0</Item>
          <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
        </Items></PathOfBuilding2>`,
      );
      expect(diffXml(before, swappedToRune).some((r) => /0 Stun Buildup sources found/i.test(r.message))).toBe(false);
    });

    it("protects Bat Idol as build-enabling invariant when Sanguine Rite or Vampiric Embrace is allocated, and warns on orphaned Bat Idol", () => {
      // 61197 = Sanguine Rite, 49467 = Vampiric Embrace
      const bothBefore = `<PathOfBuilding2>
        <Build className="Duelist" ascendClassName="Master at Arms" level="94"/>
        <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="61197,49467"/></Tree>
        <Items activeItemSet="1">
          <Item id="1">Rarity: RARE\nBlood Step\nVaal Greaves\nRune: Bat Idol\nImplicits: 1\nDrop Blood Ground while moving, dealing 25% of your maximum Life per second as Physical Damage</Item>
          <ItemSet id="1"><Slot name="Boots" itemId="1"/></ItemSet>
        </Items>
      </PathOfBuilding2>`;
      const dropBatIdol = bothBefore
        .replace("Rune: Bat Idol\n", "")
        .replace("Drop Blood Ground while moving, dealing 25% of your maximum Life per second as Physical Damage", "+60 to maximum Life");
      const removedBatRegs = diffXml(bothBefore, dropBatIdol);
      expect(
        removedBatRegs.some(
          (r) =>
            r.severity === "error" &&
            /Bat Idol/i.test(r.message) &&
            /Sanguine Rite|Vampiric Embrace/i.test(r.message),
        ),
      ).toBe(true);

      // Dropping both Sanguine Rite and Vampiric Embrace while keeping Bat Idol emits orphaned_bat_idol warning
      const dropPayoff = bothBefore.replace('nodes="61197,49467"', 'nodes=""');
      const orphanedRegs = diffXml(bothBefore, dropPayoff);
      expect(
        orphanedRegs.some(
          (r) =>
            r.id === "orphaned_bat_idol" &&
            r.severity === "warning" &&
            /Bat Idol/i.test(r.message) &&
            /Sanguine Rite.*Vampiric Embrace/i.test(r.message),
        ),
      ).toBe(true);

      // Keeping only Vampiric Embrace still protects Bat Idol
      const onlyVampiric = bothBefore.replace('nodes="61197,49467"', 'nodes="49467"');
      const dropWithVampiric = onlyVampiric
        .replace("Rune: Bat Idol\n", "")
        .replace("Drop Blood Ground while moving, dealing 25% of your maximum Life per second as Physical Damage", "+60 to maximum Life");
      expect(
        diffXml(onlyVampiric, dropWithVampiric).some(
          (r) => r.severity === "error" && /Bat Idol/i.test(r.message) && /Vampiric Embrace/i.test(r.message),
        ),
      ).toBe(true);
    });
  });
});
