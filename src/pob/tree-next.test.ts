import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { auditPobBuild } from "./audit.js";
import { resolveEngine, runOp, shutdownEngine } from "./engine.js";
import { parsePobBuild } from "./parser.js";
import { analyzePobTree, findShortestPassivePath, planNextTreeNodes, rankNextTreeNodes, resolveTreePack } from "./tree.js";

/** A real level 92 Ice Shot Deadeye with 22 passives on each weapon set. */
const ICE_SHOT = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");

const NO_ENGINE = { env: { EXILE_MCP_POB_SRC: resolve(tmpdir(), "no-pob-here") } };

describe("passive tree pathing (no engine)", () => {
  const dir = mkdtempSync(join(tmpdir(), "exile-tree-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  // 1 (allocated) - 2 (small) - 3 (small) - 4 (notable); 1 - 5 (small, weapon set 1) - 6 (keystone) and 7 (notable)
  const node = (n: string, k: "notable" | "keystone") => ({ n, k, s: [`${n} stat`] });
  const dataPath = join(dir, "tree.json.gz");
  writeFileSync(
    dataPath,
    gzipSync(
      JSON.stringify({
        version: "1_0",
        nodeCount: 7,
        classes: {},
        nodes: { "4": node("Far Notable", "notable"), "6": node("Far Keystone", "keystone"), "7": node("Set Notable", "notable") },
        smallNodeIds: [1, 2, 3, 5],
        adj: { "1": [2, 5], "2": [1, 3], "3": [2, 4], "4": [3], "5": [1, 6, 7], "6": [5], "7": [5] },
      }),
    ),
  );
  const xml = (nodes: string, ws1: string) => `<PathOfBuilding2>
    <Build className="Ranger" ascendClassName="Deadeye" level="92"/>
    <Tree activeSpec="1"><Spec treeVersion="1_0" nodes="${nodes}"><WeaponSet1 nodes="${ws1}"/></Spec></Tree>
  </PathOfBuilding2>`;

  it("walks through small passives and reports every point on the path", () => {
    const plan = planNextTreeNodes({ code_or_xml: xml("1", ""), dataPath, max_distance: 3 });
    const far = plan.candidates.find((c) => c.node_id === 4)!;
    expect(far.points_needed).toBe(3);
    expect(far.path_node_ids).toEqual([2, 3, 4]);
    expect(far.path_names).toEqual(["Small Passive #2", "Small Passive #3", "Far Notable"]);
  });

  it("treats weapon-set passives as allocated but keeps keystones on global points", () => {
    // Node 5 is listed only under <WeaponSet1>, the way a source that stores the sets separately would give it.
    const plan = planNextTreeNodes({ code_or_xml: xml("1", "5"), dataPath, max_distance: 3 });
    expect(plan.allocated_count).toBe(2);
    expect(plan.candidates.find((c) => c.node_id === 7)!.points_needed).toBe(1);
    expect(plan.candidates.some((c) => c.node_id === 6)).toBe(false);
    expect(plan.blocked_jewel_or_keystone_paths.map((c) => c.node_id)).toEqual([6]);
  });

  it("returns no DPS or EHP numbers without a calc engine", async () => {
    const plan = await rankNextTreeNodes({ code_or_xml: xml("1", ""), dataPath, max_distance: 3 }, NO_ENGINE);
    expect(plan.calculation).toBe("pathing_only");
    expect(plan.warnings[0]).toMatch(/No DPS\/EHP numbers/);
    for (const c of plan.candidates) {
      expect([c.estimated_dps_pct, c.estimated_ehp_pct, c.value_per_point]).toEqual([null, null, null]);
    }
  });

  it("parses the bundled tree graph: two-way links between known nodes", () => {
    const { raw, smallIdSet } = resolveTreePack();
    const adj = raw.adj!;
    for (const [from, links] of Object.entries(adj)) {
      for (const to of links) {
        expect(adj[String(to)], `${from} -> ${to}`).toContain(Number(from));
        expect(Boolean(raw.nodes[String(to)]) || smallIdSet.has(to), `unknown node ${to}`).toBe(true);
      }
    }
  });

  it("does not count both weapon sets as spent global points", () => {
    const build = parsePobBuild(ICE_SHOT);
    // Path of Building: 92 global points plus the larger weapon set (22), not all 136 allocated passives.
    expect(analyzePobTree(build).regular_points_spent).toBe(114);
    expect(auditPobBuild(build).campaign_checklist).toMatchObject({
      passive_points_spent: 114,
      passive_points_expected_at_level: 115,
      passive_points_missing: 1,
    });
  });

  it("finds far more than the old 8 candidates on the Ice Shot build", () => {
    const build = parsePobBuild(ICE_SHOT);
    const allocated = new Set(build.passiveNodeIds);
    const plan = planNextTreeNodes({ build, max_distance: 6, limit: 40 });
    expect([plan.allocated_count, plan.weapon_set_1_count, plan.weapon_set_2_count]).toEqual([145, 22, 22]);
    expect(plan.candidates).toHaveLength(40);
    for (const c of plan.candidates) {
      expect(c.path_node_ids).toHaveLength(c.points_needed);
      expect(c.path_node_ids.filter((id) => allocated.has(id))).toEqual([]);
    }
  });

  it("finds multi-target shortest passive path via greedy multi-source BFS and blocks ascendancy/quest/other-class starts", () => {
    const steinerPath = join(dir, "steiner-tree.json.gz");
    writeFileSync(
      steinerPath,
      gzipSync(
        JSON.stringify({
          version: "1_0",
          nodeCount: 11,
          classes: {},
          classStartIds: [1, 99],
          nodes: {
            "1": { n: "RANGER", k: "small" },
            "99": { n: "MARAUDER", k: "small" },
            "4": { n: "North Notable", k: "notable" },
            "6": { n: "East Keystone", k: "keystone" },
            "7": { n: "South Notable", k: "notable" },
            "8": { n: "Blocked Asc", k: "ascendancy", a: "Deadeye" },
            "9": { n: "Blocked Quest", k: "small", q: 1 },
          },
          smallNodeIds: [1, 2, 3, 5, 10, 99],
          adj: {
            // Valid branch: 1 - 2 - 3 - 4 (North) and 3 - 5 - 6 (East)
            // Shortcut through Blocked Asc (8), Blocked Quest (9), and other class start (99) must be skipped!
            "1": [2, 8, 9, 99],
            "2": [1, 3],
            "3": [2, 4, 5],
            "4": [3],
            "5": [3, 6],
            "6": [5],
            "7": [2, 10],
            "8": [1, 6],
            "9": [1, 4],
            "10": [7],
            "99": [1, 6],
          },
        }),
      ),
    );

    const res = findShortestPassivePath({
      start: "Ranger",
      targets: ["North Notable", "East Keystone"],
      dataPath: steinerPath,
    });

    expect(res.start_node_id).toBe(1);
    expect(res.total_points_required).toBe(5);
    expect(res.allocated_node_ids).toEqual([2, 3, 4, 5, 6]);
    expect(res.allocated_node_ids).not.toContain(8);
    expect(res.allocated_node_ids).not.toContain(9);
    expect(res.allocated_node_ids).not.toContain(99);
    expect(res.notables_and_keystones_passed).toEqual([
      { id: 4, name: "North Notable", kind: "notable" },
      { id: 6, name: "East Keystone", kind: "keystone" },
    ]);
    expect(res.legs).toHaveLength(2);
    expect(res.legs[0]).toMatchObject({ target_node_id: 4, points_added: 3 });
    expect(res.legs[1]).toMatchObject({ target_node_id: 6, points_added: 2 });

    expect(() =>
      findShortestPassivePath({ start: "Ranger", targets: ["Does Not Exist Node"], dataPath: steinerPath }),
    ).toThrow(/Unresolved passive tree target node name/i);
    expect(() =>
      findShortestPassivePath({ start: "Unknown Start", targets: ["North Notable"], dataPath: steinerPath }),
    ).toThrow(/Unresolved passive tree start node name/i);
  });
});

// Needs LuaJIT and Path of Building (EXILE_MCP_POB_SRC, or the Windows install); CI has neither, so it is skipped there.
describe.runIf(resolveEngine().mode === "local")("passive ranking with Path of Building", () => {
  afterAll(() => shutdownEngine());
  const allocated = new Set(parsePobBuild(ICE_SHOT).passiveNodeIds);

  it("gives Heartstopper and Agonising Calamity no DPS", { timeout: 180_000 }, async () => {
    const raw = await runOp<{ base: { dps: number }; nodes: Array<{ name: string; stats: { dps: number } }> }>(
      "passives",
      ICE_SHOT,
      { maxDistance: 6 },
    );
    for (const name of ["Heartstopper", "Agonising Calamity"]) {
      const found = raw.nodes.find((n) => n.name === name);
      expect(found, name).toBeDefined();
      expect(found!.stats.dps).toBeLessThanOrEqual(raw.base.dps);
    }
  });

  it("ranks Spectral Ward first for EHP, with its exact path", { timeout: 180_000 }, async () => {
    const plan = await rankNextTreeNodes({ code_or_xml: ICE_SHOT, max_distance: 6, focus: "ehp", limit: 40 });
    expect(plan.calculation).toBe("pob");
    expect(plan.main_skill).toBe("Ice Shot");
    const top = plan.candidates[0]!;
    expect(top.name).toBe("Spectral Ward");
    expect(top.estimated_ehp_pct).toBeGreaterThan(25);
    expect(top.estimated_ehp_pct).toBe(Math.max(...plan.candidates.map((c) => c.estimated_ehp_pct!)));
    expect(top.points_needed).toBe(6);
    expect(top.path_names.at(-1)).toBe("Spectral Ward");
    expect(top.path_node_ids.filter((id) => allocated.has(id))).toEqual([]);
  });

  it("ranks against the caller's main_skill and config and echoes what it used", { timeout: 180_000 }, async () => {
    const byIndex = await rankNextTreeNodes({ code_or_xml: ICE_SHOT, max_distance: 3, main_skill: 4 });
    expect([byIndex.calculation, byIndex.main_skill, byIndex.main_socket_group]).toEqual(["pob", "Ice Shot", 4]);

    const byName = await rankNextTreeNodes({ code_or_xml: ICE_SHOT, max_distance: 3, main_skill: "freezing mark", config: { usePowerCharges: true } });
    expect(byName.calculation).toBe("pob");
    expect(byName.main_skill).toBe("Freezing Mark");
    expect(byName.main_socket_group).not.toBe(4);
    expect(byName.config).toEqual({ usePowerCharges: true });

    // The changed build is not reused: a plain request afterwards is back on the XML's main group.
    const plain = await rankNextTreeNodes({ code_or_xml: ICE_SHOT, max_distance: 2 });
    expect([plain.main_skill, plain.main_socket_group]).toEqual(["Ice Shot", 4]);
  });

  it("shows Kite Runner adding DPS and counts weapon-set passives as allocated", { timeout: 180_000 }, async () => {
    const plan = await rankNextTreeNodes({ code_or_xml: ICE_SHOT, max_distance: 6, focus: "dps", limit: 40 });
    expect(plan.candidates.find((c) => c.name === "Kite Runner")!.estimated_dps_pct).toBeGreaterThan(5);
    expect([plan.allocated_count, plan.weapon_set_1_count, plan.weapon_set_2_count]).toEqual([145, 22, 22]);
    for (const c of plan.candidates) {
      expect(allocated.has(c.node_id)).toBe(false);
      expect(c.path_node_ids).toHaveLength(c.points_needed);
      // Ice Shot runs on set 1, so set 2 points would add nothing: no path may spend them.
      expect(c.attaches_to_weapon_set).not.toBe(2);
    }
  });
});
