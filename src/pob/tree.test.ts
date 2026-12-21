import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { auditPobBuild } from "./audit.js";
import { parsePobBuild } from "./parser.js";
import { analyzePobTree, clearTreeCache, planNextTreeNodes } from "./tree.js";

const DEADEYE_POB = resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-lightning-arrow.pob");
const STORMWEAVER_POB = resolve(process.cwd(), "src/eval/fixtures/pobs/stormweaver-ci-orb-of-storms.pob");

describe("pob/tree PoE2 1.0 passive tree decoder", () => {
  it("resolves class-switchable notables (Clean Shot/Stalk and Leap, Vile Wounds/Eagle Eye) and Ascendancy overrides (Abyssal Lich)", () => {
    clearTreeCache();
    const baseXml = (className: string, ascendancy: string, nodes: string) => `<PathOfBuilding2>
      <Build className="${className}" ascendClassName="${ascendancy}" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="${nodes}"/>
      </Tree>
    </PathOfBuilding2>`;

    const rangerTree = analyzePobTree(parsePobBuild(baseXml("Ranger", "Deadeye", "42781,30695,55193")));
    expect(rangerTree.notables.map((n) => n.name)).toEqual(["Clean Shot", "Vile Wounds", "Subterfuge Mask"]);
    expect(rangerTree.notables[0]!.stats).toEqual([
      "+15% Surpassing chance to Pierce a target",
      "15% increased Projectile Damage",
    ]);
    expect(rangerTree.notables[0]!.switched_for).toBeUndefined();

    const huntressTree = analyzePobTree(parsePobBuild(baseXml("Huntress", "Amazon", "42781,30695")));
    expect(huntressTree.notables.map((n) => n.name)).toEqual(["Stalk and Leap", "Eagle Eye"]);
    expect(huntressTree.notables[0]!.switched_for).toBe("Huntress");
    expect(huntressTree.notables[1]!.switched_for).toBe("Huntress");

    const lichTree = analyzePobTree(parsePobBuild(baseXml("Witch", "Lich", "2516,17788")));
    expect(lichTree.ascendancy_notables.map((n) => n.name)).toEqual(["Price of Power", "Crystalline Phylactery"]);
    expect(lichTree.jewel_sockets).toHaveLength(1);
    expect(lichTree.jewel_sockets[0]!.socket_name).toBe("Crystalline Phylactery");

    const abyssalTree = analyzePobTree(parsePobBuild(baseXml("Witch", "Abyssal Lich", "2516")));
    expect(abyssalTree.ascendancy_notables[0]!.name).not.toBe("Price of Power");
    expect(abyssalTree.ascendancy_notables[0]!.switched_for).toBe("Abyssal Lich");
  });

  it("counts Ascendancy points accurately (excluding isAscendancyStart and isFreeAllocate) and decodes VariantOverride", () => {
    const deadeyeXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="95"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="46990,3987,30,24295,5817,29871,42416,35801,59913">
          <Overrides>
            <VariantOverride nodeId="42416" effectId="59542"/>
          </Overrides>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;

    const tree = analyzePobTree(parsePobBuild(deadeyeXml));
    expect(tree.ascendancy_points_spent).toBe(8);
    expect(tree.ascendancy_small_count).toBe(4);
    expect(tree.ascendancy_notables.map((n) => n.name)).toEqual([
      "Gathering Winds",
      "Mirage Deadeye",
      "Far Shot",
      "Called Shots",
    ]);

    const bloodMageXml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Blood Mage" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="8415"/>
      </Tree>
    </PathOfBuilding2>`;
    const bmTree = analyzePobTree(parsePobBuild(bloodMageXml));
    expect(bmTree.ascendancy_points_spent).toBe(0);
    expect(bmTree.ascendancy_notables[0]).toMatchObject({ id: 8415, name: "Sanguimancy", is_free: true });
  });

  it("links <Socket> jewels regardless of attribute order, deduplicates, flags empty sockets, and skips removed skills", () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true" label="Ice Shot">
          <Gem nameSpec="Ice Shot" level="20" enabled="true"/>
        </Skill>
        <Skill enabled="true" removed="true" label="Ghost Skill">
          <Gem nameSpec="Ghost Skill" level="20" enabled="true"/>
        </Skill>
      </Skills>
      <Items>
        <Item variant="1" id="16">Rarity: RARE
Foe Splinter
Emerald
Item Level: 82
Implicits: 0
14% increased Attack Speed with Bows
15% increased Projectile Damage
        </Item>
        <Item id="3">Rarity: UNIQUE
Against the Darkness
Time-Lost Diamond
Item Level: 84
Implicits: 0
Notable Passive Skills in Radius also grant +8 to Spirit
        </Item>
      </Items>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="31683,60735,11184">
          <Sockets>
            <Socket itemId="16" nodeId="31683"/>
            <Socket nodeId="60735" itemId="3"/>
            <Socket itemId="3" nodeId="60735"/>
          </Sockets>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;

    const parsed = parsePobBuild(xml);
    expect(parsed.skillGroups.map((g) => g.label)).toEqual(["Ice Shot"]);
    expect(parsed.jewels).toHaveLength(2);

    const tree = analyzePobTree(parsed);
    expect(tree.jewel_sockets).toHaveLength(3);
    const s31683 = tree.jewel_sockets.find((s) => s.node_id === 31683);
    const s60735 = tree.jewel_sockets.find((s) => s.node_id === 60735);
    const s11184 = tree.jewel_sockets.find((s) => s.node_id === 11184);

    expect(s31683?.occupied).toBe(true);
    expect(s31683?.jewel?.name).toBe("Foe Splinter");
    expect(s60735?.occupied).toBe(true);
    expect(s60735?.jewel?.name).toBe("Against the Darkness");
    expect(s11184?.socket_name).toBe("Zarokh's Gift");
    expect(s11184?.occupied).toBe(false);
    expect(tree.empty_jewel_sockets).toBe(1);

    const audit = auditPobBuild(parsed);
    expect(audit.tree_summary.empty_jewel_sockets).toBe(1);
    expect(audit.bottlenecks.some((b) => /empty allocated Jewel Socket/i.test(b.issue))).toBe(true);
    expect(audit.jewel_summary.find((j) => j.node_id === 60735)?.socket_name).toBe("Jewel Socket");
  });

  it("decodes real PoB fixtures (Deadeye & Stormweaver) with valid notables and socketed jewels", () => {
    const deadeye = analyzePobTree(parsePobBuild(readFileSync(DEADEYE_POB, "utf8")));
    expect(deadeye.notables.some((n) => n.id === 55193 && n.name === "Subterfuge Mask")).toBe(true);
    expect(deadeye.regular_points_spent).toBeGreaterThan(20);

    const stormweaver = analyzePobTree(parsePobBuild(readFileSync(STORMWEAVER_POB, "utf8")));
    expect(stormweaver.total_nodes_allocated).toBeGreaterThan(20);
    expect(stormweaver.keystones.length + stormweaver.notables.length).toBeGreaterThan(3);
  });

  it("planNextTreeNodes computes exact BFS shortest paths and enforces PoE2 Weapon Set Jewel Socket blocking", () => {
    const wsBlockedXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="50459,34617">
          <WeaponSet1 nodes="34617"/>
          <WeaponSet2 nodes=""/>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;

    const wsBlocked = planNextTreeNodes({ code_or_xml: wsBlockedXml, max_distance: 2 });
    expect(wsBlocked.weapon_set_1_count).toBe(1);
    const blockedSocket = wsBlocked.blocked_jewel_or_keystone_paths.find((c) => c.node_id === 344);
    expect(blockedSocket).toBeDefined();
    expect(blockedSocket?.blocked_by_weapon_set).toBe(true);
    expect(wsBlocked.candidates.some((c) => c.node_id === 344)).toBe(false);

    const globalAllowedXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="34617">
          <WeaponSet1 nodes=""/>
          <WeaponSet2 nodes=""/>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;
    const allowed = planNextTreeNodes({ code_or_xml: globalAllowedXml, max_distance: 2, focus: "jewel" });
    const openSocket = allowed.candidates.find((c) => c.node_id === 344);
    expect(openSocket).toBeDefined();
    expect(openSocket?.blocked_by_weapon_set).toBe(false);
    expect(openSocket?.points_needed).toBe(1);
  });
});
