import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { parsePobBuild, parsePobXml } from "./parser.js";
import { MANIFOLD_MASTER_NODE_ID, resolveTreePack, validateTreeLegality } from "./tree.js";
import { buildFreshPassiveTree } from "./treeBuilder.js";

describe("buildFreshPassiveTree (Steiner BFS fresh tree builder)", () => {
  it("builds a legal, fully connected Duelist (Master at Arms) tree with WS2 targets and valid PoB <Spec> XML", () => {
    const startMs = performance.now();
    const res = buildFreshPassiveTree({
      class_name: "Duelist",
      ascendancy: "Master at Arms",
      targets: ["Giant's Blood", "Iron Reflexes", "Prolonged Assault", "Protraction", 20785],
      weapon_set_2_targets: ["Bolstering Presence", "Inspiring Leader"],
      preferred_attribute: "str",
    });
    const elapsedMs = performance.now() - startMs;

    expect(res.class_name).toBe("Duelist");
    expect(res.start_node_id).toBe(50986);
    expect(res.ascendancy).toBe("Master at Arms");
    expect(res.max_weapon_set_points).toBe(30);
    expect(res.preferred_attribute).toBe("str");
    expect(res.connectivity_verified).toBe(true);
    expect(res.unresolved_targets).toEqual([]);
    expect(res.dropped_targets).toEqual([]);
    expect(res.over_budget_by).toBe(0);

    // Requested global targets must all be present in global_nodes (excluding start node)
    expect(res.global_nodes).not.toContain(res.start_node_id);
    expect(res.global_point_count).toBe(res.global_nodes.length);
    for (const id of [32349, 28492, 19442, 54998, 20785]) {
      expect(res.global_nodes).toContain(id);
    }

    // Check WS2 targets allocated cleanly without overlap with global
    expect(res.ws2_point_count).toBe(res.weapon_set_2_nodes.length);
    expect(res.ws2_point_count).toBeGreaterThan(0);
    expect(res.ws2_point_count).toBeLessThanOrEqual(30);
    const globalSet = new Set(res.global_nodes);
    for (const ws2Id of res.weapon_set_2_nodes) {
      expect(globalSet.has(ws2Id)).toBe(false);
    }

    // Zero unrequested Keystones crossed
    const { raw: pack } = resolveTreePack();
    const requestedKeystones = new Set([32349, 28492]); // Giant's Blood, Iron Reflexes
    for (const id of [...res.global_nodes, ...res.weapon_set_1_nodes, ...res.weapon_set_2_nodes]) {
      const node = pack.nodes[String(id)];
      if (node?.k === "keystone") {
        expect(requestedKeystones.has(id)).toBe(true);
      }
      // Zero ascendancy / quest reward nodes
      expect(node?.k).not.toBe("ascendancy");
      expect(node?.a).toBeUndefined();
      expect(node?.q).not.toBe(1);
    }

    // Cross-validate generated PoB <Spec> XML with parser + validateTreeLegality
    expect(res.pob_spec_xml).toContain('<Spec treeVersion="1_0" classId="3" ascendClassId="1"');
    expect(res.pob_spec_xml).toContain("<WeaponSet1 ");
    expect(res.pob_spec_xml).toContain("<WeaponSet2 ");
    const fullXml = `<PathOfBuilding2><Build className="Duelist" ascendClassName="Master at Arms" level="97"/><Tree activeSpec="1">${res.pob_spec_xml}</Tree></PathOfBuilding2>`;
    const parsed = parsePobXml(fullXml);
    const legality = validateTreeLegality(parsed);
    expect(legality.global_disconnected_node_ids).toEqual([]);
    expect(legality.ws_disconnected_node_ids.ws1).toEqual([]);
    expect(legality.ws_disconnected_node_ids.ws2).toEqual([]);
    expect(legality.illegal_weapon_set_nodes).toEqual([]);
    expect(legality.ws_bridge_node_ids).toEqual([]);

    // Deterministic repeated build + fast execution (warm cache check)
    const second = buildFreshPassiveTree({
      class_name: "Duelist",
      ascendancy: "Master at Arms",
      targets: ["Giant's Blood", "Iron Reflexes", "Prolonged Assault", "Protraction", 20785],
      weapon_set_2_targets: ["Bolstering Presence", "Inspiring Leader"],
      preferred_attribute: "str",
    });
    expect(second.global_nodes).toEqual(res.global_nodes);
    expect(second.weapon_set_2_nodes).toEqual(res.weapon_set_2_nodes);
    expect(second.pob_spec_xml).toBe(res.pob_spec_xml);
    expect(elapsedMs).toBeLessThan(1500);
  });

  it("auto-promotes Keystones and Jewel Sockets from weapon_set_2_targets to global with clear warnings", () => {
    const res = buildFreshPassiveTree({
      class_name: "Duelist",
      ascendancy: "Knight",
      targets: ["Prolonged Assault"],
      weapon_set_2_targets: ["Giant's Blood", 20785],
    });

    expect(res.max_weapon_set_points).toBe(24);
    expect(res.connectivity_verified).toBe(true);
    // Both must be promoted to global, NOT in WS2
    expect(res.global_nodes).toContain(32349);
    expect(res.global_nodes).toContain(20785);
    expect(res.weapon_set_2_nodes).not.toContain(32349);
    expect(res.weapon_set_2_nodes).not.toContain(20785);
    expect(res.ws2_point_count).toBe(0);

    const gbEntry = res.resolved_targets.find((t) => t.node_id === 32349);
    const jsEntry = res.resolved_targets.find((t) => t.node_id === 20785);
    expect(gbEntry).toMatchObject({ scope: "global", promoted_from: "ws2" });
    expect(jsEntry).toMatchObject({ scope: "global", promoted_from: "ws2" });
    expect(res.warnings.some((w) => w.includes("Giant's Blood") && w.includes("global"))).toBe(true);
    expect(res.warnings.some((w) => w.includes("#20785") && w.includes("global"))).toBe(true);
  });

  it("enforces max_global_points by prioritizing targets in order and reporting dropped_targets + over_budget_by", () => {
    const unconstrained = buildFreshPassiveTree({
      class_name: "Duelist",
      targets: ["Iron Reflexes", "Prolonged Assault", "Giant's Blood", "Protraction"],
    });
    const budget = Math.max(5, unconstrained.global_point_count - 15);
    const constrained = buildFreshPassiveTree({
      class_name: "Duelist",
      targets: ["Iron Reflexes", "Prolonged Assault", "Giant's Blood", "Protraction"],
      max_global_points: budget,
    });

    expect(constrained.connectivity_verified).toBe(true);
    expect(constrained.global_point_count).toBeLessThanOrEqual(budget);
    expect(constrained.over_budget_by).toBe(unconstrained.global_point_count - budget);
    expect(constrained.dropped_targets.length).toBeGreaterThan(0);
    expect(constrained.warnings.some((w) => w.includes("budget"))).toBe(true);
    // First priority target should stay allocated
    expect(constrained.global_nodes).toContain(28492);
  });

  it("routes around exclude_nodes and never includes excluded nodes in the tree", () => {
    const baseline = buildFreshPassiveTree({
      class_name: "Duelist",
      targets: ["Iron Reflexes"],
    });
    expect(baseline.global_point_count).toBeGreaterThan(2);

    const { raw: pack } = resolveTreePack();
    // Pick a small transit node along the baseline path
    const transitId = baseline.global_nodes.find((id) => pack.nodes[String(id)]?.k === "small" && id !== 28492);
    expect(transitId).toBeDefined();

    const rerouted = buildFreshPassiveTree({
      class_name: "Duelist",
      targets: ["Iron Reflexes"],
      exclude_nodes: [transitId!],
    });
    expect(rerouted.global_nodes).not.toContain(transitId!);
    expect(rerouted.connectivity_verified).toBe(true);
    if (rerouted.dropped_targets.length === 0) {
      expect(rerouted.global_nodes).toContain(28492);
    }
  });

  it("keeps WS1 and WS2 strictly disjoint and supports search_stat notable discovery", () => {
    const res = buildFreshPassiveTree({
      class_name: "Duelist",
      ascendancy: "Master at Arms",
      targets: ["Iron Reflexes"],
      weapon_set_1_targets: ["Prolonged Assault"],
      weapon_set_2_targets: ["Bolstering Presence"],
      search_stat: "Skill Effect Duration",
    });

    expect(res.connectivity_verified).toBe(true);
    const ws1Set = new Set(res.weapon_set_1_nodes);
    const ws2Set = new Set(res.weapon_set_2_nodes);
    const globalSet = new Set(res.global_nodes);

    for (const id of ws1Set) {
      expect(ws2Set.has(id)).toBe(false);
      expect(globalSet.has(id)).toBe(false);
    }
    for (const id of ws2Set) {
      expect(globalSet.has(id)).toBe(false);
    }

    expect(res.stat_matches).toBeDefined();
    expect(res.stat_matches!.length).toBeGreaterThan(0);
    expect(res.stat_matches!.some((m) => m.stats.some((s) => /skill effect duration/i.test(s)))).toBe(true);
    // Sorted by distance for unallocated notables
    const unalloc = res.stat_matches!.filter((m) => !m.already_allocated);
    for (let i = 1; i < unalloc.length; i++) {
      expect(unalloc[i]!.distance_from_global).toBeGreaterThanOrEqual(unalloc[i - 1]!.distance_from_global);
    }
  });

  it("records unresolved targets and rejects unknown classes cleanly", () => {
    const res = buildFreshPassiveTree({
      class_name: "Witch",
      targets: ["Chaos Inoculation", "Definitely Not A Real Passive 999"],
    });
    expect(res.start_node_id).toBe(54447);
    expect(res.global_nodes).toContain(56349);
    expect(res.unresolved_targets).toEqual(["Definitely Not A Real Passive 999"]);
    expect(res.connectivity_verified).toBe(true);
    expect(res.weapon_set_3_nodes).toEqual([]);
    expect(res.ws3_point_count).toBe(0);
    expect(res.pob_spec_xml).not.toContain("<WeaponSet3");

    expect(() => buildFreshPassiveTree({ class_name: "Necromancer", targets: [] })).toThrow(/Unknown PoE2 class/i);
    expect(() => buildFreshPassiveTree({ targets: [] })).toThrow(/class_name is required/i);
  });

  it("supports Weapon Set 3 disjointness, promotion, connectivity, and <WeaponSet3> XML emission", () => {
    const res = buildFreshPassiveTree({
      class_name: "Duelist",
      ascendancy: "Master at Arms",
      level: 97,
      targets: ["Iron Reflexes"],
      weapon_set_1_targets: ["Prolonged Assault"],
      weapon_set_2_targets: ["Bolstering Presence"],
      weapon_set_3_targets: ["Remorseless", "Battle-hardened", "Prolonged Assault", 20785],
    });

    expect(res.connectivity_verified).toBe(true);
    expect(res.ws3_point_count).toBe(res.weapon_set_3_nodes.length);
    expect(res.ws3_point_count).toBeGreaterThan(0);
    expect(res.ws3_point_count).toBeLessThanOrEqual(30);

    // Jewel socket #20785 in WS3 must be auto-promoted to Global
    expect(res.global_nodes).toContain(20785);
    expect(res.weapon_set_3_nodes).not.toContain(20785);
    expect(res.resolved_targets.find((t) => t.node_id === 20785)).toMatchObject({
      scope: "global",
      promoted_from: "ws3",
    });
    expect(res.warnings.some((w) => w.includes("#20785") && w.includes("ws3") && w.includes("global"))).toBe(true);

    // Duplicate target Prolonged Assault stays in WS1
    expect(res.warnings.some((w) => w.includes("Prolonged Assault") && w.includes("ws1") && w.includes("ws3"))).toBe(true);

    // Strict pairwise disjointness across global, WS1, WS2, WS3
    const globalSet = new Set(res.global_nodes);
    const ws1Set = new Set(res.weapon_set_1_nodes);
    const ws2Set = new Set(res.weapon_set_2_nodes);
    const ws3Set = new Set(res.weapon_set_3_nodes);
    for (const id of ws3Set) {
      expect(globalSet.has(id)).toBe(false);
      expect(ws1Set.has(id)).toBe(false);
      expect(ws2Set.has(id)).toBe(false);
    }
    for (const id of ws1Set) {
      expect(ws2Set.has(id)).toBe(false);
      expect(globalSet.has(id)).toBe(false);
    }
    for (const id of ws2Set) {
      expect(globalSet.has(id)).toBe(false);
    }

    // Emits <WeaponSet3 nodes="..."/> in pob_spec_xml
    expect(res.pob_spec_xml).toContain(`<WeaponSet3 nodes="${res.weapon_set_3_nodes.join(",")}"/>`);

    // Exact PoE2 1.0 point budget math for level 97 Master at Arms
    const maxWs = Math.max(res.ws1_point_count, res.ws2_point_count, res.ws3_point_count);
    expect(res.point_budget).toEqual({
      level: 97,
      max_weapon_set_points: 30,
      global_regular_points: res.global_point_count,
      ws1_points: res.ws1_point_count,
      ws2_points: res.ws2_point_count,
      ws3_points: res.ws3_point_count,
      total_regular_points_used: res.global_point_count + maxWs,
      regular_points_cap: 120, // (97 - 1) + 24
      points_remaining: 120 - (res.global_point_count + maxWs),
      legal: true,
    });
  });

  it("flags WS3 without Master at Arms / Manifold Master and computes exact point_budget over-cap status", () => {
    const nonMaster = buildFreshPassiveTree({
      class_name: "Duelist",
      ascendancy: "Knight",
      level: 10,
      targets: ["Iron Reflexes"],
      weapon_set_3_targets: ["Remorseless"],
    });

    expect(nonMaster.max_weapon_set_points).toBe(24);
    expect(nonMaster.point_budget.regular_points_cap).toBe(33); // (10 - 1) + 24
    expect(nonMaster.point_budget.points_remaining).toBe(
      33 - (nonMaster.global_point_count + Math.max(nonMaster.ws1_point_count, nonMaster.ws2_point_count, nonMaster.ws3_point_count)),
    );
    expect(nonMaster.point_budget.legal).toBe(false);
    expect(nonMaster.warnings.some((w) => w.includes("Manifold Master") && w.includes("Weapon Set 3"))).toBe(true);

    // Without level: cap and remaining are omitted, legal checks WS rules only
    const noLevel = buildFreshPassiveTree({
      class_name: "Duelist",
      ascendancy: "Master at Arms",
      targets: ["Prolonged Assault"],
      weapon_set_2_targets: ["Bolstering Presence"],
      weapon_set_3_targets: ["Remorseless"],
    });
    expect(noLevel.point_budget.level).toBeUndefined();
    expect(noLevel.point_budget.regular_points_cap).toBeUndefined();
    expect(noLevel.point_budget.points_remaining).toBeUndefined();
    expect(noLevel.point_budget.max_weapon_set_points).toBe(30);
    expect(noLevel.point_budget.legal).toBe(true);
  });

  it("splices active <Spec> into base_code_or_xml preserving Ascendancy, quest nodes, VariantOverride, Sockets, and sibling sections", () => {
    const ascStart = 62386; // Master at Arms ascendancy start
    const ascTravel = 34463; // Passive Points leading to Manifold Master
    const wm1 = 8478; // Weapon Mastery: Malice (free)
    const wm2 = 13437; // Weapon Mastery: Conviction (free)
    const wm3 = 18262; // Weapon Mastery: Consideration (free)
    const quest1 = 7753; // Uhtred's Boon
    const quest2 = 7855; // Tattoo of Ngamahu
    const allocatedSocket = 20785;
    const droppedSocket = 26725;

    const buildSection = `<Build className="Duelist" ascendClassName="Master at Arms" level="97" targetVersion="1_0"/>`;
    const itemsSection = `<Items activeItemSet="1">\n  <Item id="1">Rarity: RARE\nTest Jewel 1</Item>\n  <Item id="2">Rarity: RARE\nTest Jewel 2</Item>\n</Items>`;
    const skillsSection = `<Skills activeSkillSet="1"><SkillSet id="1"/></Skills>`;
    const configSection = `<Config><Input name="enemyIsBoss" string="Pinnacle"/></Config>`;
    const notesSection = `<Notes>Do not touch <Spec nodes="999"/> inside notes!</Notes>`;
    const spec1 = `<Spec treeVersion="1_0" classId="3" ascendClassId="1" title="Old Spec" nodes="50986"/>`;
    const baseXml = [
      `<PathOfBuilding2>`,
      `  ${buildSection}`,
      `  ${notesSection}`,
      `  <Tree activeSpec="2">`,
      `    ${spec1}`,
      `    <Spec treeVersion="1_0" classId="3" ascendClassId="1" title="Main Eviscerate" nodes="50986,${ascStart},${ascTravel},${MANIFOLD_MASTER_NODE_ID},${wm1},${wm2},${wm3},${quest1},${quest2},${allocatedSocket},${droppedSocket}">`,
      `      <WeaponSet1 nodes="${wm1}"/>`,
      `      <WeaponSet2 nodes="${wm2}"/>`,
      `      <WeaponSet3 nodes="${wm3}"/>`,
      `      <Overrides>`,
      `        <VariantOverride nodeId="42416" effectId="59542"/>`,
      `      </Overrides>`,
      `      <Sockets>`,
      `        <Socket nodeId="${allocatedSocket}" itemId="1"/>`,
      `        <Socket nodeId="${droppedSocket}" itemId="2"/>`,
      `      </Sockets>`,
      `    </Spec>`,
      `  </Tree>`,
      `  ${itemsSection}`,
      `  ${skillsSection}`,
      `  ${configSection}`,
      `</PathOfBuilding2>`,
    ].join("\n");

    // Omit class_name, ascendancy, and level — all inferred from base_code_or_xml!
    const res = buildFreshPassiveTree({
      base_code_or_xml: baseXml,
      targets: ["Iron Reflexes", allocatedSocket],
      weapon_set_1_targets: ["Prolonged Assault"],
      weapon_set_2_targets: ["Bolstering Presence"],
      weapon_set_3_targets: ["Remorseless"],
    });

    expect(res.class_name).toBe("Duelist");
    expect(res.ascendancy).toBe("Master at Arms");
    expect(res.max_weapon_set_points).toBe(30);
    expect(res.point_budget.level).toBe(97);
    expect(res.point_budget.regular_points_cap).toBe(120);
    expect(res.preserved_ascendancy_nodes).toEqual(
      [ascStart, ascTravel, wm1, wm2, wm3, MANIFOLD_MASTER_NODE_ID].sort((a, b) => a - b),
    );
    expect(res.preserved_quest_nodes).toEqual([quest1, quest2]);
    expect(res.connectivity_verified).toBe(true);

    // Warning emitted for unallocated previously socketed jewel #26725, while keeping <Socket>
    expect(res.warnings.some((w) => w.includes(`itemId="2"`) && w.includes(`#${droppedSocket}`))).toBe(true);
    expect(res.warnings.some((w) => w.includes(`itemId="1"`))).toBe(false);

    // Sibling XML sections preserved verbatim
    expect(res.patched_xml).toBeDefined();
    expect(res.patched_xml!).toContain(buildSection);
    expect(res.patched_xml!).toContain(itemsSection);
    expect(res.patched_xml!).toContain(skillsSection);
    expect(res.patched_xml!).toContain(configSection);
    expect(res.patched_xml!).toContain(notesSection);
    expect(res.patched_xml!).toContain(spec1);
    expect(res.patched_xml!).toContain(`title="Main Eviscerate"`);
    expect(res.patched_xml!).toContain(`<VariantOverride nodeId="42416" effectId="59542"/>`);
    expect(res.patched_xml!).toContain(`<Socket nodeId="${allocatedSocket}" itemId="1"/>`);
    expect(res.patched_xml!).toContain(`<Socket nodeId="${droppedSocket}" itemId="2"/>`);

    // Cross-validate patched_xml with parsePobBuild + validateTreeLegality
    const parsed = parsePobBuild(res.patched_xml!);
    expect(parsed.passiveNodeIds).toContain(MANIFOLD_MASTER_NODE_ID);
    expect(parsed.passiveNodeIds).toContain(quest1);
    expect(parsed.passiveNodeIds).toContain(quest2);
    expect(parsed.weaponSet1NodeIds).toContain(wm1);
    expect(parsed.weaponSet2NodeIds).toContain(wm2);
    expect(parsed.weaponSet3NodeIds).toContain(wm3);
    expect(parsed.variantOverrides).toEqual({ 42416: 59542 });
    expect(parsed.jewels.some((j) => j.nodeId === allocatedSocket && j.itemId === "1")).toBe(true);

    const legality = validateTreeLegality(parsed);
    expect(legality.legal).toBe(true);
    expect(legality.has_manifold_master).toBe(true);
    expect(legality.overlaps).toEqual({
      global_ws1: [],
      global_ws2: [],
      global_ws3: [],
      ws1_ws2: [],
      ws1_ws3: [],
      ws2_ws3: [],
    });
    expect(legality.global_disconnected_node_ids).toEqual([]);
    expect(legality.ws_disconnected_node_ids).toEqual({ ws1: [], ws2: [], ws3: [] });
    expect(legality.illegal_weapon_set_nodes).toEqual([]);
    expect(legality.ws_bridge_node_ids).toEqual([]);

    // Respects allowLocalFiles gating for local .xml paths
    const dir = mkdtempSync(join(tmpdir(), "tree-builder-test-"));
    const xmlPath = join(dir, "base-build.xml");
    try {
      writeFileSync(xmlPath, baseXml, "utf8");
      expect(() =>
        buildFreshPassiveTree({ base_code_or_xml: xmlPath, targets: ["Iron Reflexes"] }),
      ).toThrow(/allowLocalFiles/i);

      const fromFile = buildFreshPassiveTree({
        base_code_or_xml: xmlPath,
        allowLocalFiles: true,
        targets: ["Iron Reflexes"],
        weapon_set_3_targets: ["Remorseless"],
      });
      expect(fromFile.patched_xml).toContain(`<WeaponSet3 nodes="`);
      expect(fromFile.patched_xml).toContain(itemsSection);

      // Quoted paths and file:/// URIs are normalized before local-file lookup
      const fromQuoted = buildFreshPassiveTree({
        base_code_or_xml: `"${xmlPath}"`,
        allowLocalFiles: true,
        targets: ["Iron Reflexes"],
      });
      expect(fromQuoted.patched_xml).toContain(itemsSection);

      const fromFileUri = buildFreshPassiveTree({
        base_code_or_xml: pathToFileURL(xmlPath).href,
        allowLocalFiles: true,
        targets: ["Iron Reflexes"],
      });
      expect(fromFileUri.patched_xml).toContain(itemsSection);

      expect(() =>
        buildFreshPassiveTree({ base_code_or_xml: `'~/nonexistent-exile-mcp-build.xml'`, allowLocalFiles: true, targets: ["Iron Reflexes"] }),
      ).toThrow(/not found/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
