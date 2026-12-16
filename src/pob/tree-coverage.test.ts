import { describe, expect, it } from "vitest";
import { parsePobBuild } from "./parser.js";
import { analyzePobTree, lookupTreeNode, resolveTreePack } from "./tree.js";

// IDs from a real 1.0 character's live passive selection that used to be missing from the bundled tree.
const LIVE_IDS = [7855, 9654, 14354, 17386, 22820, 30762, 34570, 46213, 48343, 49123, 49308, 55625, 61559, 64768];

describe("bundled passive tree coverage", () => {
  it("resolves every live-character node id with a name and kind", () => {
    for (const id of LIVE_IDS) {
      const n = lookupTreeNode(id);
      expect(n, `node ${id}`).toBeDefined();
      expect(n!.name.length).toBeGreaterThan(0);
      expect(n!.quest_reward).toBe(true);
      expect(n!.free).toBe(true);
    }
    expect(lookupTreeNode(55625)).toMatchObject({ name: "Gemcrust Skull", stats: ["+40 to Spirit"] });
    expect(lookupTreeNode(34570)?.stats).toEqual(["+10% to Cold Resistance"]);
  });

  it("keeps every small node with a name and stats, plus kind/connection/ascendancy data", () => {
    const { raw } = resolveTreePack();
    for (const id of raw.smallNodeIds) {
      const n = raw.nodes[String(id)];
      expect(n, `small ${id}`).toBeDefined();
      expect(n!.k).toBe("small");
      expect(n!.n.length, `small ${id} name`).toBeGreaterThan(0);
    }
    const withStats = raw.smallNodeIds.filter((id) => raw.nodes[String(id)]!.s?.length).length;
    expect(withStats / raw.smallNodeIds.length).toBeGreaterThan(0.9);
    const questIds = Object.entries(raw.nodes).filter(([, n]) => n.q === 1).map(([id]) => Number(id));
    expect(questIds).toHaveLength(19);
    for (const id of questIds) {
      expect(raw.nodes[String(id)]).toMatchObject({ k: "small", q: 1 });
      expect(raw.nodes[String(id)]!.n.length).toBeGreaterThan(0);
    }
    const subterfuge = lookupTreeNode(55193)!;
    expect(subterfuge.kind).toBe("notable");
    expect(subterfuge.connections.length).toBeGreaterThan(0);
    expect(lookupTreeNode(30)).toMatchObject({ name: "Gathering Winds", ascendancy: "Deadeye" });
    expect(raw.source?.quest_nodes?.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(raw.sourceVersion).toMatch(/^PoB2 \d+\.\d+/);
    expect(raw.fetchedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("reports quest rewards separately and charges no points for them", () => {
    const xml = `<PathOfBuilding2><Build className="Ranger" ascendClassName="Deadeye" level="90"/><Tree activeSpec="1"><Spec treeVersion="1_0" nodes="${LIVE_IDS.join(",")}"/></Tree></PathOfBuilding2>`;
    const a = analyzePobTree(parsePobBuild(xml));
    expect(a.unknown_node_ids).toEqual([]);
    expect(a.quest_rewards).toHaveLength(LIVE_IDS.length);
    expect(a.regular_points_spent).toBe(0);
    expect(a.small_passives_count).toBe(0);
  });
});
