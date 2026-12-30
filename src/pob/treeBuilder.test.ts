import { describe, expect, it } from "vitest";
import { parsePobXml } from "./parser.js";
import { resolveTreePack, validateTreeLegality } from "./tree.js";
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

    expect(() => buildFreshPassiveTree({ class_name: "Necromancer", targets: [] })).toThrow(/Unknown PoE2 class/i);
  });
});
