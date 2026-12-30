import { describe, expect, it } from "vitest";
import { analyzeDeadPassives } from "./deadPassives.js";
import { parsePobBuild } from "./parser.js";

describe("analyzeDeadPassives", () => {
  it("flags Bolstering Presence (#64299) and Aura smalls (#12462, #50558) as dead when only Sandblast/Berserk/Scavenged Plating are active", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="50986,59779,42350,61438,28510,45969,25374,16168,54232,44659,36629,16725,27373,53405,17468,22616,51052,22558,55933,32194,50558,12462,64299">
          <WeaponSet2 nodes="50558,12462,64299"/>
        </Spec>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sandblast" level="20" quality="20" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Berserk" level="20" quality="0" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Scavenged Plating" level="20" quality="0" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Wind Dancer" level="20" quality="0" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Time of Need" level="20" quality="0" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Herald of Ice" level="20" quality="0" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Sword
One Hand Sword
Implicits: 0
100% increased Physical Damage</Item>
        <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
      </Items>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="EnergyShield" value="250"/>
    </PathOfBuilding2>`;

    const result = analyzeDeadPassives(parsePobBuild(xml));
    expect(result.dead_passive_count).toBe(3);
    expect(result.dead_passives.map((p) => p.node_id)).toEqual([64299, 12462, 50558]);
    expect(result.dead_passives[0]).toMatchObject({
      node_id: 64299,
      name: "Bolstering Presence",
      weapon_set: 2,
      is_connector: false,
    });
    expect(result.dead_passives[1]).toMatchObject({
      node_id: 12462,
      name: "Aura Effect",
      weapon_set: 2,
      is_connector: false,
    });
    expect(result.dead_passives[2]).toMatchObject({
      node_id: 50558,
      name: "Aura Effect",
      weapon_set: 2,
      is_connector: false,
    });
    expect(result.radius_jewel_passives).toEqual([]);
  });

  it("stops flagging Aura nodes when a real Aura or Banner skill is enabled (or Druid switches #64299 to Harbinger of Disaster)", () => {
    const withBanner = parsePobBuild(`<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="50558,12462,64299"/>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="War Banner" level="20" quality="0" enabled="true"/></Skill>
      </Skills>
    </PathOfBuilding2>`);
    expect(analyzeDeadPassives(withBanner).dead_passives).toEqual([]);

    const druidBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Druid" ascendClassName="Shaman" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="64299"/>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sandblast" level="20" quality="0" enabled="true"/></Skill>
      </Skills>
    </PathOfBuilding2>`);
    // For Druid, #64299 switches to Harbinger of Disaster (10% increased Damage / 10% increased Area Damage).
    expect(analyzeDeadPassives(druidBuild).dead_passives).toEqual([]);
  });

  it("classifies Banner nodes around jewel socket #20785 with Against the Darkness as radius_jewel_passives (not dead_passives)", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="50986,59779,42350,61438,28510,45969,25374,53589,48670,51299,35265,31903,37258,28304,21762,28175,48026,10835,53367,20785,4661,12821">
          <Sockets>
            <Socket nodeId="20785" itemId="1"/>
          </Sockets>
        </Spec>
      </Tree>
      <Items activeItemSet="1">
        <Item id="1">Rarity: UNIQUE
Against the Darkness
Time-Lost Diamond
Radius: Medium
Implicits: 0
Small Passive Skills in Radius also grant +4% to Cold Resistance
Small Passive Skills in Radius also grant +4% to Lightning Resistance</Item>
      </Items>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sandblast" level="20" quality="20" enabled="true"/></Skill>
        <Skill enabled="true"><Gem nameSpec="Berserk" level="20" quality="0" enabled="true"/></Skill>
      </Skills>
    </PathOfBuilding2>`;

    const result = analyzeDeadPassives(parsePobBuild(xml));
    expect(result.dead_passives).toEqual([]);
    const radiusIds = result.radius_jewel_passives.map((p) => p.node_id);
    expect(radiusIds).toContain(4661); // Inspiring Leader
    expect(radiusIds).toContain(12821); // Banner Glory Gained
    expect(radiusIds).toContain(53367); // Symbol of Defiance
    expect(radiusIds).toContain(10835); // Banner Duration
    expect(radiusIds).toContain(48026); // Banner Glory Gained
    const inspiring = result.radius_jewel_passives.find((p) => p.node_id === 4661);
    expect(inspiring).toMatchObject({
      node_id: 4661,
      name: "Inspiring Leader",
      covered_by_jewel: "Against the Darkness",
      socket_id: 20785,
    });
  });

  it("protects dead-stat connector nodes required to keep Jewel Socket #20785 connected from class start", () => {
    // Without Against the Darkness in #20785, nodes 48026 -> 10835 -> 53367 are mandatory
    // pathing connectors from 28175 to Jewel Socket 20785. Only leaf #4661 is freely refundable.
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="50986,59779,42350,61438,28510,45969,25374,53589,48670,51299,35265,31903,37258,28304,21762,28175,48026,10835,53367,20785,4661"/>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sandblast" level="20" quality="20" enabled="true"/></Skill>
      </Skills>
    </PathOfBuilding2>`;

    const result = analyzeDeadPassives(parsePobBuild(xml));
    expect(result.connector_node_ids).toEqual([10835, 48026, 53367]);
    expect(result.dead_passives.map((p) => p.node_id)).toEqual([4661]);
  });

  it("never flags hybrid nodes (e.g. Knight of Izaro, The Howling Primate, Enveloping Presence) or defensive Curse removal", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="9863,48734,65243,1502"/>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sandblast" level="20" quality="20" enabled="true"/></Skill>
      </Skills>
      <PlayerStat stat="Life" value="2800"/>
      <PlayerStat stat="EnergyShield" value="0"/>
    </PathOfBuilding2>`;

    const result = analyzeDeadPassives(parsePobBuild(xml));
    // 9863 (Knight of Izaro: Armour/Deflection + Banner), 48734 (Presence AoE + Aura + Int),
    // 65243 (Presence AoE + Aura), 1502 (Channelling Damage + Remove a Curse)
    expect(result.dead_passives).toEqual([]);
  });

  it("detects unequipped weapon, minion, totem, trap/grenade, curse, and 0 ES nodes without false positives", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="328,95,2174,4664,354,4061,12817,10881"/>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sandblast" level="20" quality="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1">
        <Item id="1">Rarity: RARE
Test Spear
Winged Spear
Implicits: 0
100% increased Physical Damage</Item>
        <ItemSet id="1"><Slot name="Weapon 1" itemId="1"/></ItemSet>
      </Items>
      <PlayerStat stat="Life" value="3000"/>
      <PlayerStat stat="EnergyShield" value="0"/>
    </PathOfBuilding2>`;

    const result = analyzeDeadPassives(parsePobBuild(xml));
    const ids = result.dead_passives.map((p) => p.node_id);
    expect(ids).toContain(328); // Bow Accuracy Rating
    expect(ids).toContain(95); // Minion Damage
    expect(ids).toContain(2174); // Totem Damage
    expect(ids).toContain(4664); // Trap Rearm Chance
    expect(ids).toContain(354); // Grenade CDR
    expect(ids).toContain(4061); // ES-only at 0 ES
    expect(ids).toContain(12817); // Shield-specific
    expect(ids).toContain(10881); // Focus-specific

    // Equipping a Bow in WS2 Swap makes Bow node active across weapon sets.
    const withSwapBow = parsePobBuild(
      xml.replace(
        '<Slot name="Weapon 1" itemId="1"/>',
        `<Slot name="Weapon 1" itemId="1"/><Slot name="Weapon 1 Swap" itemId="2"/>`,
      ).replace(
        "</ItemSet>",
        "</ItemSet><Item id=\"2\">Rarity: RARE\nSwap Bow\nDualstring Bow\nImplicits: 0\n100% increased Physical Damage</Item>",
      ),
    );
    expect(analyzeDeadPassives(withSwapBow).dead_passives.map((p) => p.node_id)).not.toContain(328);

    // Having Eldritch Battery (#57513) makes ES-only node active even when ES === 0.
    const withEb = parsePobBuild(
      xml.replace(
        'nodes="328,95,2174,4664,354,4061,12817,10881"',
        'nodes="328,95,2174,4664,354,4061,12817,10881,57513"',
      ),
    );
    expect(analyzeDeadPassives(withEb).dead_passives.map((p) => p.node_id)).not.toContain(4061);
  });

  it("flags pure Curse notable (#16499) when no Curse/Mark is active and clears it for Cast on Block -> Enfeeble", () => {
    const noCurse = parsePobBuild(`<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="16499"/>
      </Tree>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Sandblast" level="20" quality="0" enabled="true"/></Skill>
      </Skills>
    </PathOfBuilding2>`);
    expect(analyzeDeadPassives(noCurse).dead_passives.map((p) => p.node_id)).toEqual([16499]);

    const withCastOnBlock = parsePobBuild(`<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="16499"/>
      </Tree>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Cast on Block" level="20" quality="0" enabled="true"/>
          <Gem nameSpec="Enfeeble" level="20" quality="0" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`);
    expect(analyzeDeadPassives(withCastOnBlock).dead_passives).toEqual([]);
  });
});
