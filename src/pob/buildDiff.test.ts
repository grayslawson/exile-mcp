import { describe, expect, it } from "vitest";
import { diffPobBuilds } from "./buildDiff.js";
import { mutatePobXml } from "./xmlMutator.js";

// Real PoE2 1.0 node IDs verified against data/tree-1.0.json.gz:
const DUELIST_START = 50986;
const DUELIST_ARMOUR_EVA = 59779;
const DUELIST_PROJ_DMG = 59915;
const DUELIST_ATK_SPEED = 97;
const DUELIST_ATTR = 42350;
const ASC_MASTER_AT_ARMS = 62386;
const MANIFOLD_MASTER = 50042;
const NOTABLE_FAST_TOXINS = 55;
const KEYSTONE_ZEALOTS_OATH = 52;
const JEWEL_SOCKET = 344;

const BUILD_A_XML = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" className="Mercenary" ascendClassName="Master at Arms" mainSocketGroup="1"/>
  <Config activeConfigSet="1">
    <ConfigSet id="1">
      <Input name="useFrenzyCharges" boolean="false"/>
      <Input name="enemyIsBoss" string="None"/>
      <Input name="oldFlag" boolean="true"/>
    </ConfigSet>
  </Config>
  <Skills activeSkillSet="1">
    <SkillSet id="1">
      <Skill label="Main Skill" enabled="true" mainActiveSkill="1" set1="true" set2="false">
        <Gem nameSpec="Spark" level="20" quality="20" enabled="true"/>
        <Gem nameSpec="Elemental Focus" gemId="Metadata/Items/Gems/SkillGemElementalFocusSupport" skillId="SupportElementalFocusPlayer" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill label="Berserk" enabled="true" set1="true" set2="true">
        <Gem nameSpec="Berserk" level="20" quality="0" enabled="true"/>
      </Skill>
      <Skill label="Default" enabled="true" source="Default Attack">
        <Gem nameSpec="Crossbow Shot" level="20" quality="0" enabled="true"/>
        <Gem nameSpec="Rapid Attacks II" gemId="Metadata/Items/Gems/SkillGemRapidAttacksSupportTwo" skillId="SupportRapidAttacksPlayerTwo" level="20" quality="0" enabled="true"/>
      </Skill>
    </SkillSet>
  </Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: RARE
Storm Shell
Astral Plate
Item Level: 82
Sockets: S S
Rune: Desert Rune
Rune: Glacial Rune
Implicits: 2
{enchant}{rune}+14% to Fire Resistance
{enchant}{rune}+14% to Cold Resistance
+100 to maximum Life</Item>
    <Item id="2">Rarity: RARE
Old Helm
Kamasa Tiara
Item Level: 80
Implicits: 0</Item>
    <ItemSet id="1">
      <Slot name="Body Armour" itemId="1"/>
      <Slot name="Helmet" itemId="2"/>
    </ItemSet>
  </Items>
  <Tree activeSpec="1">
    <Spec treeVersion="1_0" classId="4" ascendClassId="1" nodes="${[DUELIST_START, DUELIST_ARMOUR_EVA, ASC_MASTER_AT_ARMS, MANIFOLD_MASTER, DUELIST_ATK_SPEED, JEWEL_SOCKET].join(",")}">
      <WeaponSet1 nodes="${DUELIST_ATK_SPEED}"/>
      <WeaponSet2 nodes=""/>
      <Sockets/>
    </Spec>
  </Tree>
</PathOfBuilding2>`;

describe("diffPobBuilds", () => {
  it("computes exact passive accounting (base + max(ws1, ws2, ws3)), unspent WS points, and node-by-node diffs", () => {
    const { xml: buildBXml } = mutatePobXml(
      BUILD_A_XML,
      [
        { type: "allocate_nodes", set: "main", nodeIds: [DUELIST_PROJ_DMG, NOTABLE_FAST_TOXINS, KEYSTONE_ZEALOTS_OATH] },
        { type: "allocate_nodes", set: "ws2", nodeIds: [DUELIST_ATTR] },
        { type: "allocate_nodes", set: "ws3", nodeIds: [11311] },
      ],
      { skipTreeValidation: true },
    );

    const diff = diffPobBuilds(BUILD_A_XML, buildBXml);
    expect(diff.meta.level_delta).toBe(0);

    // Build A: main non-start/asc = [59779, 344] => base 2; ws1=1, ws2=0, ws3=0 => effective = 3
    expect(diff.passives.a.base_count).toBe(2);
    expect(diff.passives.a.ascendancy_count).toBe(2);
    expect(diff.passives.a.ws1_count).toBe(1);
    expect(diff.passives.a.ws2_count).toBe(0);
    expect(diff.passives.a.ws3_count).toBe(0);
    expect(diff.passives.a.effective_total).toBe(3);
    expect(diff.passives.a.has_manifold_master).toBe(true);
    expect(diff.passives.a.ws_budget_per_set).toBe(30);
    expect(diff.passives.a.unspent_ws_points).toEqual({ ws1: 29, ws2: 30, ws3: 30 });

    // Build B: base = 5 (added 59915, 55, 52); ws1=1, ws2=1, ws3=1 => effective = 6
    expect(diff.passives.b.base_count).toBe(5);
    expect(diff.passives.b.ws2_count).toBe(1);
    expect(diff.passives.b.ws3_count).toBe(1);
    expect(diff.passives.b.effective_total).toBe(6);
    expect(diff.passives.b.unspent_ws_points).toEqual({ ws1: 29, ws2: 29, ws3: 29 });

    expect(diff.passives.sets.main.added_notables.map((n) => n.id)).toContain(NOTABLE_FAST_TOXINS);
    expect(diff.passives.sets.main.added_keystones.map((n) => n.id)).toContain(KEYSTONE_ZEALOTS_OATH);
    expect(diff.passives.sets.ws2.added_ids).toEqual([DUELIST_ATTR]);
    expect(diff.passives.sets.ws3.added_ids).toEqual([11311]);
  });

  it("diffs skills, weapon-set assignments, Str/Dex/Int support attribute budget, and dead default-attack supports", () => {
    const { xml: buildBXml } = mutatePobXml(BUILD_A_XML, [
      { type: "add_support", skill: "Main Skill", support: "Controlled Destruction" },
      { type: "remove_support", skill: "Main Skill", support: "Elemental Focus" },
      { type: "set_skill_weapon_sets", skill: "Berserk", sets: [2] },
      { type: "clear_default_attack_supports" },
    ]);

    const diff = diffPobBuilds(BUILD_A_XML, buildBXml);

    const mainDiff = diff.skills.changed_groups.find((g) => g.label === "Main Skill");
    expect(mainDiff?.added_supports.some((s) => /Controlled Destruction/i.test(s))).toBe(true);
    expect(mainDiff?.removed_supports.some((s) => /Elemental Focus/i.test(s))).toBe(true);

    const berserkDiff = diff.skills.changed_groups.find((g) => g.label === "Berserk");
    expect(berserkDiff?.weapon_sets_changed).toEqual({ a: [1, 2], b: [2] });

    // Build A had Rapid Attacks II (Dex) as a dead support on Default Attack; Build B cleared it!
    expect(diff.skills.support_attribute_budget.a.dead_default_attack_supports).toHaveLength(1);
    expect(diff.skills.support_attribute_budget.a.dead_default_attack_supports[0]?.support).toBe("Rapid Attacks II");
    expect(diff.skills.support_attribute_budget.a.dex).toBeGreaterThan(0);
    expect(diff.skills.support_attribute_budget.b.dead_default_attack_supports).toHaveLength(0);
    expect(diff.skills.support_attribute_budget.delta.dex).toBeLessThan(0);
    expect(diff.skills.support_attribute_budget.a.int).toBeGreaterThan(0);
  });

  it("diffs gear slots, swapped runes, socketed jewels, and config flags", () => {
    const { xml: buildBXml } = mutatePobXml(BUILD_A_XML, [
      { type: "swap_rune", target: "Body Armour", oldRune: "Desert Rune", newRune: "Storm Rune" },
      {
        type: "replace_slot_item",
        slot: "Helmet",
        item: "Rarity: UNIQUE\nCrown of Eyes\nHubris Circlet\nItem Level: 85\nImplicits: 0\n+50 to maximum Energy Shield",
      },
      {
        type: "socket_jewel",
        nodeId: JEWEL_SOCKET,
        item: "Rarity: UNIQUE\nPrism of Belief\nDiamond\nItem Level: 84\nImplicits: 0\n+3 to Level of all Spark Skills",
      },
      { type: "set_config_input", name: "useFrenzyCharges", value: true },
      { type: "set_config_input", name: "enemyIsBoss", value: "Pinnacle" },
      { type: "set_config_input", name: "oldFlag", value: null },
      { type: "set_config_input", name: "momentumDamage", value: 25 },
    ]);

    const diff = diffPobBuilds(BUILD_A_XML, buildBXml);

    const bodyDiff = diff.gear.slot_diffs.find((s) => s.slot === "Body Armour")!;
    expect(bodyDiff.status).toBe("changed");
    expect(bodyDiff.removed_runes).toEqual(["Desert Rune"]);
    expect(bodyDiff.added_runes).toEqual(["Storm Rune"]);

    const helmDiff = diff.gear.slot_diffs.find((s) => s.slot === "Helmet")!;
    expect(helmDiff.status).toBe("changed");
    expect(helmDiff.a?.name).toBe("Old Helm");
    expect(helmDiff.b?.name).toBe("Crown of Eyes");
    expect(helmDiff.b?.rarity).toBe("unique");

    expect(diff.gear.jewel_diffs).toHaveLength(1);
    expect(diff.gear.jewel_diffs[0]?.status).toBe("added");
    expect(diff.gear.jewel_diffs[0]?.b?.name).toBe("Prism of Belief");

    expect(diff.config.changed).toEqual([
      { name: "enemyIsBoss", status: "changed", a: "None", b: "Pinnacle" },
      { name: "momentumDamage", status: "added", a: null, b: 25 },
      { name: "oldFlag", status: "removed", a: true, b: null },
      { name: "useFrenzyCharges", status: "changed", a: false, b: true },
    ]);
    expect(diff.summary.length).toBeGreaterThanOrEqual(3);
  });
});
