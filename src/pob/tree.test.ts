import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { auditPobBuild } from "./audit.js";
import { parsePobBuild } from "./parser.js";
import {
  analyzePobTree,
  clearTreeCache,
  compareTreeSpecs,
  decodeVariantOverrides,
  detectConditionalStatLine,
  lookupTreeNode,
  lookupTreeNodesById,
  MANIFOLD_MASTER_NODE_ID,
  planNextTreeNodes,
  rankNextTreeNodes,
  resolveBuildConditionState,
  scoreStatsForMetric,
  validateTreeLegality,
} from "./tree.js";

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

describe("pob/tree validateTreeLegality & Weapon Set 3", () => {
  const dir = mkdtempSync(join(tmpdir(), "exile-tree-legality-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  const ICE_SHOT_XML = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");

  function writeSyntheticTree(filename: string, payload: unknown): string {
    const p = join(dir, filename);
    writeFileSync(p, gzipSync(JSON.stringify(payload)));
    return p;
  }

  it("passes legality on a valid PoE2 1.0 dual-weapon-set build (deadeye-ice-shot-lvl92.xml)", () => {
    const build = parsePobBuild(ICE_SHOT_XML);
    const analysis = analyzePobTree(build);
    expect(analysis.legality.legal).toBe(true);
    expect(analysis.legality.has_manifold_master).toBe(false);
    expect(analysis.legality.violations).toEqual([]);
    expect(analysis.legality.ws1_count).toBe(22);
    expect(analysis.legality.ws2_count).toBe(22);
    expect(analysis.legality.ws3_count).toBe(0);
    expect(analysis.legality.weapon_set_budgets.ws1).toMatchObject({
      regular_nodes: 22,
      regular_budget: 24,
      weapon_mastery_nodes: 0,
      weapon_mastery_budget: 0,
      max_total_nodes: 24,
      within_budget: true,
    });
  });

  it("detects illegal Weapon Set nodes bridging between Global nodes", () => {
    // 1 (DUELIST start, Global) -- 2 (WS1 bridge!) -- 3 (Global notable)
    const dataPath = writeSyntheticTree("bridge.json.gz", {
      version: "1_0",
      nodeCount: 3,
      classes: { Duelist: { integerId: 3, ascendancies: ["Master at Arms"] } },
      classStartIds: [1],
      nodes: {
        "1": { n: "DUELIST", k: "small" },
        "2": { n: "Bridge Small", k: "small" },
        "3": { n: "Island Notable", k: "notable" },
      },
      smallNodeIds: [1, 2],
      adj: { "1": [2], "2": [1, 3], "3": [2] },
    });

    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="90"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="1,2,3">
          <WeaponSet1 nodes="2"/>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;

    const build = parsePobBuild(xml);
    const report = validateTreeLegality(build, { dataPath });
    expect(report.legal).toBe(false);
    expect(report.global_disconnected_node_ids).toEqual([3]);
    expect(report.ws_bridge_node_ids).toEqual([2]);
    expect(report.violations.some((v) => v.code === "ws_bridge")).toBe(true);

    const analysis = analyzePobTree(build, { dataPath });
    expect(analysis.legality.legal).toBe(false);
    expect(analysis.warnings.some((w) => w.includes("[Legality: ws_bridge]"))).toBe(true);
  });

  it("detects WS1/WS2 overlap, explicit Global/WS overlap, and disconnected WS islands", () => {
    const dataPath = writeSyntheticTree("overlap.json.gz", {
      version: "1_0",
      nodeCount: 5,
      classes: { Duelist: { integerId: 3, ascendancies: ["Master at Arms"] } },
      classStartIds: [1],
      nodes: {
        "1": { n: "DUELIST", k: "small" },
        "2": { n: "Shared Small", k: "small" },
        "3": { n: "WS2 Notable", k: "notable" },
        "4": { n: "Disconnected WS2", k: "small" },
      },
      smallNodeIds: [1, 2, 4],
      adj: { "1": [2], "2": [1, 3], "3": [2], "4": [] },
    });

    const report = validateTreeLegality(
      {
        className: "Duelist",
        globalNodeIds: [1, 2],
        weaponSet1NodeIds: [2],
        weaponSet2NodeIds: [2, 3, 4],
        weaponSet3NodeIds: [],
      },
      { dataPath },
    );

    expect(report.legal).toBe(false);
    expect(report.overlaps.global_ws1).toEqual([2]);
    expect(report.overlaps.global_ws2).toEqual([2]);
    expect(report.overlaps.ws1_ws2).toEqual([2]);
    expect(report.ws_disconnected_node_ids.ws2).toEqual([4]);
    expect(report.violations.some((v) => v.code === "ws_overlap")).toBe(true);
    expect(report.violations.some((v) => v.code === "global_ws_overlap")).toBe(true);
    expect(report.violations.some((v) => v.code === "ws_disconnected")).toBe(true);
  });

  it("detects Keystones and Jewel Sockets allocated inside Weapon Sets", () => {
    const dataPath = writeSyntheticTree("keystone-socket.json.gz", {
      version: "1_0",
      nodeCount: 3,
      classes: { Ranger: { integerId: 2, ascendancies: ["Deadeye"] } },
      classStartIds: [1],
      nodes: {
        "1": { n: "RANGER", k: "small" },
        "2": { n: "Bad Keystone", k: "keystone" },
        "3": { n: "Jewel Socket", k: "jewel", js: 1 },
      },
      smallNodeIds: [1],
      adj: { "1": [2, 3], "2": [1], "3": [1] },
    });

    const report = validateTreeLegality(
      {
        className: "Ranger",
        passiveNodeIds: [1, 2, 3],
        weaponSet1NodeIds: [2],
        weaponSet2NodeIds: [3],
      },
      { dataPath },
    );

    expect(report.legal).toBe(false);
    expect(report.illegal_weapon_set_nodes).toEqual([
      { node_id: 2, name: "Bad Keystone", set: 1, reason: "keystone" },
      { node_id: 3, name: "Jewel Socket", set: 2, reason: "jewel_socket" },
    ]);
    expect(report.violations.some((v) => v.code === "keystone_in_weapon_set")).toBe(true);
    expect(report.violations.some((v) => v.code === "jewel_socket_in_weapon_set")).toBe(true);
  });

  it("accounts for Manifold Master (50042) 30 regular + 1 free Weapon Mastery per set across WS1/WS2/WS3", () => {
    const regularIds = (offset: number, count: number) => Array.from({ length: count }, (_, i) => offset + i);
    const ws1Reg = regularIds(100, 30);
    const ws2Reg = regularIds(200, 30);
    const ws3Reg = regularIds(300, 30);
    const wm1 = 8478;
    const wm2 = 13437;
    const wm3 = 18262;
    const wmExtra = 18378;

    const nodes: Record<string, unknown> = {
      "1": { n: "DUELIST", k: "small" },
      [String(MANIFOLD_MASTER_NODE_ID)]: { n: "Manifold Master", k: "ascendancy", a: "Master at Arms", nb: 1 },
      [String(wm1)]: { n: "Weapon Mastery: Malice", k: "ascendancy", a: "Master at Arms", fa: 1 },
      [String(wm2)]: { n: "Weapon Mastery: Conviction", k: "ascendancy", a: "Master at Arms", fa: 1 },
      [String(wm3)]: { n: "Weapon Mastery: Consideration", k: "ascendancy", a: "Master at Arms", fa: 1 },
      [String(wmExtra)]: { n: "Weapon Mastery: Bombardment", k: "ascendancy", a: "Master at Arms", fa: 1 },
    };
    const adj: Record<string, number[]> = {
      "1": [MANIFOLD_MASTER_NODE_ID, ws1Reg[0]!, ws2Reg[0]!, ws3Reg[0]!],
      [String(MANIFOLD_MASTER_NODE_ID)]: [1, wm1, wm2, wm3, wmExtra],
      [String(wm1)]: [MANIFOLD_MASTER_NODE_ID],
      [String(wm2)]: [MANIFOLD_MASTER_NODE_ID],
      [String(wm3)]: [MANIFOLD_MASTER_NODE_ID],
      [String(wmExtra)]: [MANIFOLD_MASTER_NODE_ID],
    };
    const linkChain = (ids: number[]) => {
      for (let i = 0; i < ids.length; i++) {
        const id = ids[i]!;
        nodes[String(id)] = { n: `WS Node ${id}`, k: "small" };
        const nbrs: number[] = [];
        nbrs.push(i === 0 ? 1 : ids[i - 1]!);
        if (i + 1 < ids.length) nbrs.push(ids[i + 1]!);
        adj[String(id)] = nbrs;
      }
    };
    linkChain(ws1Reg);
    linkChain(ws2Reg);
    linkChain(ws3Reg);
    // Extra regular node for over-budget test
    nodes["199"] = { n: "WS Node 199", k: "small" };
    adj["199"] = [1];
    adj["1"]!.push(199);

    const dataPath = writeSyntheticTree("manifold-master.json.gz", {
      version: "1_0",
      nodeCount: Object.keys(nodes).length,
      classes: { Duelist: { integerId: 3, ascendancies: ["Master at Arms"] } },
      classStartIds: [1],
      nodes,
      smallNodeIds: [1, ...ws1Reg, ...ws2Reg, ...ws3Reg, 199],
      adj,
    });

    const validWs1 = [...ws1Reg, wm1];
    const validWs2 = [...ws2Reg, wm2];
    const validWs3 = [...ws3Reg, wm3];
    const validXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="95"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="${[1, MANIFOLD_MASTER_NODE_ID, ...validWs1, ...validWs2, ...validWs3].join(",")}">
          <WeaponSet1 nodes="${validWs1.join(",")}"/>
          <WeaponSet2 nodes="${validWs2.join(",")}"/>
          <WeaponSet3 nodes="${validWs3.join(",")}"/>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;

    const validBuild = parsePobBuild(validXml);
    const validReport = validateTreeLegality(validBuild, { dataPath });
    expect(validReport.legal).toBe(true);
    expect(validReport.has_manifold_master).toBe(true);
    for (const key of ["ws1", "ws2", "ws3"] as const) {
      expect(validReport.weapon_set_budgets[key]).toMatchObject({
        total_nodes: 31,
        regular_nodes: 30,
        regular_budget: 30,
        weapon_mastery_nodes: 1,
        weapon_mastery_budget: 1,
        max_total_nodes: 31,
        within_budget: true,
      });
    }
    // 1 Global (DUELIST start) + 30 regular WS points (free Weapon Mastery node NOT counted as spent!)
    expect(analyzePobTree(validBuild, { dataPath }).regular_points_spent).toBe(31);

    // 31 regular nodes in WS1 exceeds Manifold Master's 30 regular budget
    const overRegular = validateTreeLegality(
      {
        className: "Duelist",
        passiveNodeIds: [1, MANIFOLD_MASTER_NODE_ID, ...ws1Reg, 199],
        weaponSet1NodeIds: [...ws1Reg, 199],
      },
      { dataPath },
    );
    expect(overRegular.legal).toBe(false);
    expect(overRegular.violations.some((v) => v.code === "ws_budget_exceeded")).toBe(true);

    // 2 Weapon Mastery nodes in WS1 exceeds Manifold Master's 1 free mastery per set
    const overMastery = validateTreeLegality(
      {
        className: "Duelist",
        passiveNodeIds: [1, MANIFOLD_MASTER_NODE_ID, ...ws1Reg, wm1, wmExtra],
        weaponSet1NodeIds: [...ws1Reg, wm1, wmExtra],
      },
      { dataPath },
    );
    expect(overMastery.legal).toBe(false);
    expect(overMastery.violations.some((v) => v.code === "ws_weapon_mastery_exceeded")).toBe(true);

    // WS3 without Manifold Master fails legality
    const noMm = validateTreeLegality(
      {
        className: "Duelist",
        passiveNodeIds: [1, ...ws3Reg],
        weaponSet3NodeIds: ws3Reg,
      },
      { dataPath },
    );
    expect(noMm.legal).toBe(false);
    expect(noMm.violations.some((v) => v.code === "ws3_without_manifold_master")).toBe(true);
    expect(noMm.violations.some((v) => v.code === "ws_budget_exceeded")).toBe(true);
  });

  it("supports weapon_set: 3 in planNextTreeNodes and rankNextTreeNodes with clean pathing fallback", async () => {
    // 1 (Global) -- 2 (WS1) -- 4 (WS1 Notable)
    // 1 (Global) -- 3 (WS3) -- 6 (WS3 Notable) & 7 (Keystone blocked on WS3)
    const dataPath = writeSyntheticTree("ws3-next.json.gz", {
      version: "1_0",
      nodeCount: 6,
      classes: { Duelist: { integerId: 3, ascendancies: ["Master at Arms"] } },
      classStartIds: [1],
      nodes: {
        "1": { n: "DUELIST", k: "small" },
        "2": { n: "WS1 Small", k: "small" },
        "3": { n: "WS3 Small", k: "small" },
        "4": { n: "WS1 Notable", k: "notable", s: ["10% increased Attack Speed"] },
        "6": { n: "WS3 Notable", k: "notable", s: ["20% increased Projectile Damage"] },
        "7": { n: "WS3 Keystone", k: "keystone", s: ["Some Keystone"] },
      },
      smallNodeIds: [1, 2, 3],
      adj: { "1": [2, 3], "2": [1, 4], "3": [1, 6, 7], "4": [2], "6": [3], "7": [3] },
    });

    const xml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="95"/>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="1,2,3">
          <WeaponSet1 nodes="2"/>
          <WeaponSet3 nodes="3"/>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;

    const ranked = await rankNextTreeNodes({ code_or_xml: xml, weapon_set: 3, max_distance: 2, dataPath });
    expect(ranked.calculation).toBe("pathing_only");
    expect(ranked.weapon_set_3_count).toBe(1);
    expect(ranked.warnings.some((w) => /Weapon Set 3/i.test(w) && /pathing_only/i.test(w))).toBe(true);
    expect(ranked.candidates.map((c) => c.node_id)).toEqual([6]);
    expect(ranked.candidates.some((c) => c.node_id === 4)).toBe(false);
    expect(ranked.blocked_jewel_or_keystone_paths.map((c) => c.node_id)).toEqual([7]);
    expect(ranked.blocked_jewel_or_keystone_paths[0]?.block_reason).toMatch(/Weapon Set 3/i);
  });

  it("handles bare '>' in quoted <Spec title> attributes and ignores decoy specs inside <Notes>/comments in compareTreeSpecs", () => {
    const dataPath = writeSyntheticTree("compare-gt.json.gz", {
      nodes: {
        "1": { n: "Start", k: "small", s: ["+10 to Strength"] },
        "2": { n: "Power Node", k: "notable", s: ["20% increased Damage"] },
      },
      smallNodeIds: [1],
      adj: { "1": [2], "2": [1] },
    });

    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
      <Notes>
        <Tree><Spec title="Decoy" nodes="999"/></Tree>
      </Notes>
      <Tree activeSpec="2">
        <!-- <Spec title="Commented Decoy" nodes="888"/> -->
        <Spec title="Act 1 > Campaign" treeVersion="1_0" nodes="1"/>
        <Spec title="Maps > T15" treeVersion="1_0" nodes="1,2"/>
      </Tree>
    </PathOfBuilding2>`;

    const cmp = compareTreeSpecs(xml, { dataPath });
    expect(cmp.spec_count).toBe(2);
    expect(cmp.active_spec_index).toBe(2);
    expect(cmp.specs[0]?.title).toBe("Act 1 > Campaign");
    expect(cmp.specs[1]?.title).toBe("Maps > T15");
    expect(cmp.diffs[0]?.added_node_ids).toEqual([2]);
  });

  it("flags and demotes Defiance (Low Life conditional padding) on non-Low-Life builds while allowing genuine Low-Life builds", async () => {
    const dataPath = writeSyntheticTree("conditional-padding.json.gz", {
      version: "1_0",
      nodeCount: 5,
      classes: { Duelist: { integerId: 3, ascendancies: ["Master at Arms"] } },
      classStartIds: [1],
      nodes: {
        "1": { n: "DUELIST", k: "small" },
        "32354": {
          n: "Defiance",
          k: "notable",
          s: [
            "20% increased Armour and Evasion Rating",
            "80% increased Armour and Evasion Rating when on Low Life",
          ],
        },
        "100": {
          n: "Unconditional Armour",
          k: "notable",
          s: ["30% increased Armour", "+25 to maximum Life"],
        },
        "101": {
          n: "Tiny Unconditional Armour",
          k: "notable",
          s: ["10% increased Armour"],
        },
        "102": {
          n: "Spell Only",
          k: "notable",
          s: ["20% increased Spell Damage"],
        },
      },
      smallNodeIds: [1],
      adj: { "1": [32354, 100, 101, 102], "32354": [1], "100": [1], "101": [1], "102": [1] },
    });

    const noEngine = { env: { EXILE_MCP_POB_SRC: join(dir, "no-pob-here") } };

    // Non-Low-Life build (even with stale conditionLowLife="true" ticked without an enabler)
    const nonLowLifeXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92">
        <PlayerStat stat="Life" value="2500"/>
        <PlayerStat stat="LifeUnreservedPercent" value="100"/>
        <PlayerStat stat="BlockChance" value="0"/>
      </Build>
      <Config>
        <Input name="conditionLowLife" boolean="true"/>
      </Config>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="1"/>
      </Tree>
    </PathOfBuilding2>`;

    for (const metric of ["phys_max_hit", "ehp"] as const) {
      const plan = await rankNextTreeNodes(
        { code_or_xml: nonLowLifeXml, dataPath, max_distance: 2, metric, focus: "ehp" },
        noEngine,
      );
      expect(plan.candidates[0]?.name).toBe("Unconditional Armour");
      expect(plan.candidates[0]?.conditional_padding).toBeUndefined();
      // Even a smaller unconditional Armour node beats conditional-padding Defiance on rank tier
      expect(plan.candidates[1]?.name).toBe("Tiny Unconditional Armour");
      const defiance = plan.candidates.find((c) => c.name === "Defiance")!;
      expect(defiance).toBeDefined();
      expect(defiance.conditional_padding).toBe(true);
      expect(defiance.conditional_note).toMatch(/Low Life/i);
      expect(defiance.conditional_note).toMatch(/conditionLowLife/i);
      // Only the unconditional 20% Armour/Evasion line contributes (NOT the 80% Low Life line)
      const expectedScore = metric === "phys_max_hit" ? 40 : 16;
      expect(defiance.metric_score).toBe(expectedScore);
      // Spell-only (0 metric score) remains below Defiance (positive unconditional portion)
      expect(plan.candidates.indexOf(defiance)).toBeLessThan(
        plan.candidates.findIndex((c) => c.name === "Spell Only"),
      );
      expect(plan.warnings.some((w) => /conditional_padding/.test(w) && /Defiance/.test(w))).toBe(true);
    }

    // CI build with conditionLowLife="true" MUST still flag Defiance as conditional_padding
    const ciXml = `<PathOfBuilding2>
      <Build className="Witch" ascendClassName="Stormweaver" level="92">
        <PlayerStat stat="Life" value="1"/>
        <PlayerStat stat="EnergyShield" value="6000"/>
      </Build>
      <Config><Input name="conditionLowLife" boolean="true"/></Config>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="1"/></Tree>
    </PathOfBuilding2>`;
    const ciPlan = await rankNextTreeNodes(
      { code_or_xml: ciXml, dataPath, max_distance: 2, metric: "phys_max_hit", focus: "ehp" },
      noEngine,
    );
    expect(ciPlan.candidates[0]?.name).toBe("Unconditional Armour");
    expect(ciPlan.candidates.find((c) => c.name === "Defiance")?.conditional_padding).toBe(true);

    // Genuine Low-Life build via reserved Life (<=35% unreserved)
    const lowLifeReservedXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92">
        <PlayerStat stat="Life" value="2500"/>
        <PlayerStat stat="LifeUnreservedPercent" value="30"/>
      </Build>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="1"/></Tree>
    </PathOfBuilding2>`;
    const llPlan = await rankNextTreeNodes(
      { code_or_xml: lowLifeReservedXml, dataPath, max_distance: 2, metric: "phys_max_hit", focus: "ehp" },
      noEngine,
    );
    const llDefiance = llPlan.candidates.find((c) => c.name === "Defiance")!;
    expect(llDefiance.conditional_padding).toBeUndefined();
    expect(llDefiance.metric_score).toBe(160);
    expect(llPlan.candidates[0]?.name).toBe("Defiance");

    // Genuine Low-Life build via Coward's Legacy belt
    const cowardsXml = `<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92">
        <PlayerStat stat="Life" value="2500"/>
        <PlayerStat stat="LifeUnreservedPercent" value="100"/>
      </Build>
      <Items>
        <Item id="1">Rarity: UNIQUE
Coward's Legacy
Chain Belt
Item Level: 80
Implicits: 0
You count as on Low Life while you are Cursed with Vulnerability
        </Item>
        <Slot name="Belt" itemId="1"/>
      </Items>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="1"/></Tree>
    </PathOfBuilding2>`;
    const cowardsPlan = await rankNextTreeNodes(
      { code_or_xml: cowardsXml, dataPath, max_distance: 2, metric: "phys_max_hit", focus: "ehp" },
      noEngine,
    );
    expect(cowardsPlan.candidates[0]?.name).toBe("Defiance");
    expect(cowardsPlan.candidates[0]?.conditional_padding).toBeUndefined();
  });

  it("detects other conditional-padding stat lines without false positives on enemy conditions or negated checks", () => {
    const plainBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90">
        <PlayerStat stat="Life" value="2000"/>
        <PlayerStat stat="LifeUnreservedPercent" value="100"/>
        <PlayerStat stat="BlockChance" value="0"/>
      </Build>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes=""/></Tree>
    </PathOfBuilding2>`);
    const plainState = resolveBuildConditionState(plainBuild);

    expect(detectConditionalStatLine("50% increased Evasion Rating when on Full Life", plainState)?.kind).toBe("full_life");
    expect(detectConditionalStatLine("75% increased Thorns damage if you've Blocked Recently", plainState)?.kind).toBe("blocked_recently");
    expect(detectConditionalStatLine("30% increased Armour while stationary", plainState)?.kind).toBe("stationary");
    expect(detectConditionalStatLine("100% increased Evasion Rating if you have been Hit Recently", plainState)?.kind).toBe("been_hit_recently");
    expect(detectConditionalStatLine("30% increased Block chance while Surrounded", plainState)?.kind).toBe("surrounded");

    // Non-padding lines: enemy state & negated conditions
    expect(detectConditionalStatLine("60% increased Damage with Hits against Enemies that are on Low Life", plainState)).toBeNull();
    expect(detectConditionalStatLine("16% increased Mana Regeneration Rate while not on Low Mana", plainState)).toBeNull();
    expect(detectConditionalStatLine("20% increased Armour and Evasion Rating", plainState)).toBeNull();

    // Active block enables Blocked Recently lines
    const blockBuild = parsePobBuild(`<PathOfBuilding2>
      <Build className="Warrior" ascendClassName="Warbringer" level="90">
        <PlayerStat stat="BlockChance" value="40"/>
      </Build>
      <Tree activeSpec="1"><Spec treeVersion="1_0" nodes=""/></Tree>
    </PathOfBuilding2>`);
    expect(
      detectConditionalStatLine(
        "75% increased Thorns damage if you've Blocked Recently",
        resolveBuildConditionState(blockBuild),
      ),
    ).toBeNull();

    // Unconditional scoreStatsForMetric (without conditionState) stays backwards-compatible
    expect(
      scoreStatsForMetric(
        ["20% increased Armour and Evasion Rating", "80% increased Armour and Evasion Rating when on Low Life"],
        "phys_max_hit",
      ).score,
    ).toBe(160);
    expect(
      scoreStatsForMetric(
        ["20% increased Armour and Evasion Rating", "80% increased Armour and Evasion Rating when on Low Life"],
        "phys_max_hit",
        plainState,
      ).score,
    ).toBe(40);
  });

  it("provides lookupTreeNodesById and decodeVariantOverrides helpers against bundled tree-1.0.json.gz", () => {
    clearTreeCache();

    // Single node lookup now exposes multi-variant choices
    const formative = lookupTreeNode(30726);
    expect(formative?.name).toBe("Formative Years");
    expect(formative?.multi_variant).toBe(true);
    expect(formative?.variants?.some((v) => v.effect_id === 19496 && v.name === "Blackguard Training")).toBe(true);

    // Batch lookup resolves class options, VariantOverride selections, deduplicates, and reports missing IDs
    const batch = lookupTreeNodesById([30726, 57008, 42781, 30726, 999999999], {
      build: {
        className: "Huntress",
        ascendancy: "Amazon",
        variantOverrides: {
          30726: 19496,
          57008: 60964,
        },
      },
    });
    expect(batch.missing_ids).toEqual([999999999]);
    expect(batch.list).toHaveLength(3);
    expect(batch.nodes[30726]).toMatchObject({
      id: 30726,
      name: "Blackguard Training",
      selected_effect_id: 19496,
      multi_variant: true,
    });
    expect(batch.nodes[30726]?.stats).toEqual(["Grants Skill: Blades of the Blackguard"]);
    expect(batch.nodes[57008]).toMatchObject({
      id: 57008,
      name: "Restraint",
      selected_effect_id: 60964,
    });
    expect(batch.nodes[57008]?.stats.some((s) => /Prevent 0\.5% of Life Loss/i.test(s))).toBe(true);
    expect(batch.nodes[42781]).toMatchObject({
      id: 42781,
      name: "Stalk and Leap",
      switched_for: "Huntress",
    });

    // decodeVariantOverrides handles matched, unmatched effectId, and unknown nodeId cleanly
    const decoded = decodeVariantOverrides({ 30726: 19496, 57008: 123456, 88888888: 1 });
    expect(decoded).toHaveLength(3);
    expect(decoded[0]).toMatchObject({
      node_id: 30726,
      node_name: "Formative Years",
      effect_id: 19496,
      selected_name: "Blackguard Training",
      selected_stats: ["Grants Skill: Blades of the Blackguard"],
      matched: true,
      ascendancy: "Master at Arms",
    });
    expect(decoded[1]).toMatchObject({
      node_id: 57008,
      node_name: "Defensive Styles",
      effect_id: 123456,
      selected_name: null,
      matched: false,
    });
    expect(decoded[1]!.available_variants.length).toBeGreaterThanOrEqual(3);
    expect(decoded[2]).toMatchObject({
      node_id: 88888888,
      matched: false,
      selected_name: null,
      available_variants: [],
    });
  });
});
