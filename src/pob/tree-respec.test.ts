import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { afterAll, describe, expect, it } from "vitest";
import { parsePobBuild } from "./parser.js";
import {
  analyzePobTree,
  compareTreeSpecs,
  findRemovableLeafNodes,
  rankNextTreeNodes,
  resolveTreePack,
  scoreStatsForMetric,
  summarizePassiveStats,
} from "./tree.js";

const NO_ENGINE = { env: { EXILE_MCP_POB_SRC: resolve(tmpdir(), "no-pob-here") } };
const ICE_SHOT_XML = readFileSync(resolve(process.cwd(), "src/eval/fixtures/pobs/deadeye-ice-shot-lvl92.xml"), "utf8");

describe("pob/tree Σ folded passive stat summary", () => {
  it("folds identical numeric passive stat lines and groups by family", () => {
    const summary = summarizePassiveStats([
      { stats: ["+10 to Intelligence", "12% increased Maximum Energy Shield", "+12% to Fire Resistance"] },
      { stats: ["+15 to Intelligence", "18% increased maximum Energy Shield", "10% increased Fire Resistance"] },
      { stats: ["20% increased Armour", "15% increased Bleed Magnitude", "8% increased Movement Speed"] },
      { stats: ["Adds 1 to 5 Fire Damage", "Adds 2 to 4 Fire Damage", "Damage Penetrates 3% of Enemy Elemental Resistances"] },
      { stats: ["20% increased Life Flask Charges gained", "+5 to Maximum Darkness", "+5 to Strength", "-2 to Strength"] },
    ]);

    expect(summary.total_lines).toBe(16);
    expect(summary.by_family.attributes.map((s) => s.stat)).toContain("+25 to Intelligence");
    expect(summary.by_family.attributes.find((s) => s.stat === "+25 to Intelligence")).toMatchObject({
      family: "attributes",
      values: [25],
      count: 2,
    });
    expect(summary.by_family.attributes.find((s) => s.stat === "+3 to Strength")).toMatchObject({
      family: "attributes",
      values: [3],
      count: 2,
    });

    const esEntry = summary.by_family.life_mana_es.find((s) => /energy shield/i.test(s.stat));
    expect(esEntry).toMatchObject({
      stat: "30% increased Maximum Energy Shield",
      family: "life_mana_es",
      values: [30],
      count: 2,
    });

    expect(summary.by_family.resistances.map((s) => s.stat)).toContain("+12% to Fire Resistance");
    expect(summary.by_family.defence.map((s) => s.stat)).toContain("20% increased Armour");

    expect(summary.by_family.damage.map((s) => s.stat)).toContain("Adds 3 to 9 Fire Damage");
    expect(summary.by_family.damage.map((s) => s.stat)).toContain("Damage Penetrates 3% of Enemy Elemental Resistances");
    expect(summary.by_family.damage.map((s) => s.stat)).toContain("15% increased Bleed Magnitude");

    expect(summary.by_family.utility.map((s) => s.stat)).toContain("8% increased Movement Speed");
    expect(summary.by_family.utility.map((s) => s.stat)).toContain("20% increased Life Flask Charges gained");

    expect(summary.by_family.other.map((s) => s.stat)).toContain("+5 to Maximum Darkness");
    expect(summary.folded_lines).toBe(summary.flat.length);
  });

  it("handles decimal folding cleanly without floating point drift", () => {
    const summary = summarizePassiveStats([
      "0.1% of Physical Attack Damage Leeched as Life",
      "0.2% of Physical Attack Damage Leeched as Life",
      "Gain Tailwind on Skill use",
      "Gain Tailwind on Skill use",
    ]);
    expect(summary.flat.find((s) => /leeched as life/i.test(s.stat))?.values).toEqual([0.3]);
    expect(summary.flat.find((s) => /tailwind/i.test(s.stat))).toMatchObject({ count: 2, values: [] });
  });

  it("attaches stat_summary to analyzePobTree for real PoB2 builds", () => {
    const analysis = analyzePobTree(parsePobBuild(ICE_SHOT_XML));
    expect(analysis.stat_summary.total_lines).toBeGreaterThan(50);
    expect(analysis.stat_summary.folded_lines).toBeGreaterThan(10);
    expect(analysis.stat_summary.folded_lines).toBeLessThan(analysis.stat_summary.total_lines);
    expect(analysis.stat_summary.by_family.attributes.length).toBeGreaterThan(0);
    expect(analysis.stat_summary.by_family.damage.length).toBeGreaterThan(0);
  });
});

describe("pob/tree compareTreeSpecs & respec connectivity", () => {
  const dir = mkdtempSync(join(tmpdir(), "exile-tree-respec-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  /**
   * Synthetic PoE2-like graph:
   *   1 (Class Start)
   *   └── 2 (Bridge Small: +10 to Intelligence)
   *       ├── 3 (Leaf Notable: ES + Move Speed)
   *       ├── 4 (Bridge Small: +10 to Strength)
   *       │   ├── 5 (Leaf Notable: Bleed DPS)
   *       │   └── 6 (Leaf Notable: Armour / Phys Max Hit)
   *       ├── 7 (Cycle Small A: +10 to Dexterity) ── 8 (Cycle Small B: +10 to Intelligence) ── 9 (Cycle back to 2)
   *       ├── 10 (Leaf Small: +10 to Strength, 5% reduced Movement Speed)
   *       ├── 11 (Quest reward, pinned)
   *       ├── 12 (Ascendancy notable, pinned)
   *       ├── 13 (Empty jewel socket leaf, removable)
   *       └── 14 (Occupied jewel socket leaf, pinned)
   *
   * Reachable unallocated candidates from 2/3/5/6:
   *   - 20 (Notable: 30% increased maximum Energy Shield, 12% faster start of Energy Shield Recharge) via 3
   *   - 21 (Notable: 25% increased Bleed Magnitude, 15% increased Physical Damage) via 5
   *   - 22 (Notable: 10% increased Movement Speed, Gain Tailwind on Skill use) via 3
   *   - 23 (Notable: 30% increased Armour, +4% additional Physical Damage Reduction) via 6
   */
  const dataPath = join(dir, "respec-tree.json.gz");
  writeFileSync(
    dataPath,
    gzipSync(
      JSON.stringify({
        version: "1_0",
        nodeCount: 18,
        classes: { Ranger: { integerId: 2, ascendancies: ["Deadeye"] } },
        classStartIds: [1],
        nodes: {
          "1": { n: "RANGER", k: "small" },
          "2": { n: "Int Bridge", k: "small", s: ["+10 to Intelligence"] },
          "3": { n: "ES Leaf", k: "notable", s: ["18% increased maximum Energy Shield", "6% increased Movement Speed"] },
          "4": { n: "Str Bridge", k: "small", s: ["+10 to Strength"] },
          "5": { n: "Bleed Leaf", k: "notable", s: ["20% increased Bleed Magnitude", "10% increased Physical Damage"] },
          "6": { n: "Phys Leaf", k: "notable", s: ["25% increased Armour", "+3% additional Physical Damage Reduction"] },
          "7": { n: "Loop A", k: "small", s: ["+10 to Dexterity"] },
          "8": { n: "Loop B", k: "small", s: ["+10 to Intelligence"] },
          "9": { n: "Loop C", k: "small", s: ["+10 to Intelligence"] },
          "10": { n: "Heavy Travel", k: "small", s: ["+10 to Strength", "5% reduced Movement Speed"] },
          "11": { n: "Quest Boon", k: "small", q: 1, s: ["+10% to Fire Resistance"] },
          "12": { n: "Asc Notable", k: "ascendancy", a: "Deadeye", nb: 1, s: ["15% increased Projectile Damage"] },
          "13": { n: "Empty Socket", k: "jewel", js: 1 },
          "14": { n: "Occupied Socket", k: "jewel", js: 1 },
          "20": { n: "ES Upgrade", k: "notable", s: ["30% increased maximum Energy Shield", "12% faster start of Energy Shield Recharge"] },
          "21": { n: "Bleed Upgrade", k: "notable", s: ["25% increased Bleed Magnitude", "15% increased Physical Damage"] },
          "22": { n: "Speed Upgrade", k: "notable", s: ["10% increased Movement Speed", "Gain Tailwind on Skill use"] },
          "23": { n: "Phys Upgrade", k: "notable", s: ["30% increased Armour", "+4% additional Physical Damage Reduction"] },
          "99": { n: "Orphan Island", k: "notable", s: ["+20 to Intelligence"] },
        },
        smallNodeIds: [1, 2, 4, 7, 8, 9, 10, 11],
        adj: {
          "1": [2],
          "2": [1, 3, 4, 7, 9, 10, 11, 12, 13, 14],
          "3": [2, 20, 22],
          "4": [2, 5, 6],
          "5": [4, 21],
          "6": [4, 23],
          "7": [2, 8],
          "8": [7, 9],
          "9": [8, 2],
          "10": [2],
          "11": [2],
          "12": [2],
          "13": [2],
          "14": [2],
          "20": [3],
          "21": [5],
          "22": [3],
          "23": [6],
          "99": [],
        },
      }),
    ),
  );

  const multiSpecXml = `<PathOfBuilding2>
    <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
    <Tree activeSpec="2">
      <Spec title="Leveling" treeVersion="1_0" nodes="1,2,3,10"/>
      <Spec title="Maps" treeVersion="1_0" nodes="1,2,3,4,5,6"/>
      <Spec title="Endgame" treeVersion="1_0" nodes="1,2,3,4,5,6,7,8,9,20"/>
    </Tree>
  </PathOfBuilding2>`;

  it("compareTreeSpecs diffs multiple <Spec> progression stages accurately", () => {
    const res = compareTreeSpecs(multiSpecXml, { dataPath });
    expect(res.spec_count).toBe(3);
    expect(res.active_spec_index).toBe(2);
    expect(res.specs.map((s) => s.title)).toEqual(["Leveling", "Maps", "Endgame"]);
    expect(res.specs.map((s) => s.is_active)).toEqual([false, true, false]);
    expect(res.diffs).toHaveLength(2);

    const lvlToMaps = res.diffs[0]!;
    expect(lvlToMaps.from_title).toBe("Leveling");
    expect(lvlToMaps.to_title).toBe("Maps");
    expect(lvlToMaps.added_node_ids).toEqual([4, 5, 6]);
    expect(lvlToMaps.removed_node_ids).toEqual([10]);
    expect(lvlToMaps.points_delta).toBe(2);
    expect(lvlToMaps.stat_deltas.some((d) => d.change === "added" && /Bleed Magnitude/i.test(d.stat))).toBe(true);
    expect(lvlToMaps.stat_deltas.some((d) => d.change === "removed" && /Movement Speed/i.test(d.stat))).toBe(true);

    const mapsToEnd = res.diffs[1]!;
    expect(mapsToEnd.added_node_ids).toEqual([7, 8, 9, 20]);
    expect(mapsToEnd.removed_node_ids).toEqual([]);
    const intDelta = mapsToEnd.stat_deltas.find((d) => /Intelligence/i.test(d.stat));
    expect(intDelta).toMatchObject({ change: "increased", before: [10], after: [30], delta: [20] });
    const esDelta = mapsToEnd.stat_deltas.find((d) => /maximum Energy Shield/i.test(d.stat));
    expect(esDelta).toMatchObject({ change: "increased", before: [18], after: [48], delta: [30] });
  });

  it("findRemovableLeafNodes never removes bridge nodes, start node, quest, ascendancy, or occupied sockets", () => {
    const pack = resolveTreePack({ dataPath });
    const allocated = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 99];
    const removable = findRemovableLeafNodes(allocated, pack, { occupiedSocketIds: new Set([14]) });

    // Pinned: 1 (start), 2 (bridge), 4 (bridge), 11 (quest), 12 (ascendancy), 14 (occupied socket), 99 (orphan island)
    for (const pinned of [1, 2, 4, 11, 12, 14, 99]) {
      expect(removable, `node ${pinned} must be pinned`).not.toContain(pinned);
    }

    // Removable: leaves 3, 5, 6, 10, empty socket 13, and loop nodes 7, 8, 9 (removing any one keeps loop attached to 2!)
    for (const safe of [3, 5, 6, 7, 8, 9, 10, 13]) {
      expect(removable, `node ${safe} should be removable`).toContain(safe);
    }
  });

  it("rankNextTreeNodes supports mode='respec' and mode='both' with granular metrics offline", async () => {
    const xml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="90"/>
      <Items>
        <Item id="1">Rarity: RARE
Test Jewel
Emerald
Item Level: 80
Implicits: 0
10% increased Attack Speed
        </Item>
      </Items>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" nodes="1,2,3,4,5,6,7,8,9,10,11,12,13,14">
          <Sockets>
            <Socket nodeId="14" itemId="1"/>
          </Sockets>
        </Spec>
      </Tree>
    </PathOfBuilding2>`;

    // Default mode stays backwards-compatible (no respec_candidates)
    const defaultPlan = await rankNextTreeNodes({ code_or_xml: xml, dataPath, max_distance: 2 }, NO_ENGINE);
    expect(defaultPlan.mode).toBeUndefined();
    expect(defaultPlan.respec_candidates).toBeUndefined();
    expect(defaultPlan.calculation).toBe("pathing_only");

    // mode: "respec" with move_speed: node 10 ("5% reduced Movement Speed") must be #1 weakest candidate!
    const msRespec = await rankNextTreeNodes(
      { code_or_xml: xml, dataPath, mode: "respec", metric: "move_speed", limit: 10 },
      NO_ENGINE,
    );
    expect(msRespec.mode).toBe("respec");
    expect(msRespec.metric).toBe("move_speed");
    expect(msRespec.candidates).toEqual([]);
    expect(msRespec.respec_candidates!.length).toBeGreaterThan(0);
    expect(msRespec.respec_candidates![0]!.node_id).toBe(10);
    expect(msRespec.respec_candidates![0]!.metric_score).toBeLessThan(0);
    expect(msRespec.respec_candidates![0]!.dps_delta_pct).toBeNull();
    expect(msRespec.respec_candidates![0]!.ehp_delta_pct).toBeNull();
    // Never recommends bridge nodes 2 or 4
    expect(msRespec.respec_candidates!.some((c) => c.node_id === 2 || c.node_id === 4)).toBe(false);
    // Never recommends occupied socket 14
    expect(msRespec.respec_candidates!.some((c) => c.node_id === 14)).toBe(false);

    // mode: "both" with es, bleed_dps, move_speed, phys_max_hit
    const metricExpectations: Array<{ metric: "es" | "bleed_dps" | "move_speed" | "phys_max_hit"; topAllocateId: number; keptLeafId: number }> = [
      { metric: "es", topAllocateId: 20, keptLeafId: 3 },
      { metric: "bleed_dps", topAllocateId: 21, keptLeafId: 5 },
      { metric: "move_speed", topAllocateId: 22, keptLeafId: 3 },
      { metric: "phys_max_hit", topAllocateId: 23, keptLeafId: 6 },
    ];

    for (const { metric, topAllocateId, keptLeafId } of metricExpectations) {
      const plan = await rankNextTreeNodes(
        { code_or_xml: xml, dataPath, mode: "both", metric, max_distance: 2, limit: 10 },
        NO_ENGINE,
      );
      expect(plan.mode).toBe("both");
      expect(plan.metric).toBe(metric);
      expect(plan.calculation).toBe("pathing_only");
      expect(plan.candidates[0]!.node_id, `allocate top for ${metric}`).toBe(topAllocateId);
      expect(plan.candidates[0]!.metric_score).toBeGreaterThan(0);
      expect(plan.candidates[0]!.estimated_dps_pct).toBeNull();
      expect(plan.candidates[0]!.estimated_ehp_pct).toBeNull();
      expect(plan.candidates[0]!.value_per_point).toBeNull();

      // The leaf matching the metric should NOT be weaker than off-metric leaves.
      const respecList = plan.respec_candidates!;
      const keptIdx = respecList.findIndex((c) => c.node_id === keptLeafId);
      if (keptIdx >= 0) {
        expect(respecList[keptIdx]!.metric_score).toBeGreaterThan(respecList[0]!.metric_score);
      }
    }
  });

  it("scoreStatsForMetric differentiates negative and positive modifiers", () => {
    expect(scoreStatsForMetric(["10% increased Movement Speed"], "move_speed").score).toBeGreaterThan(0);
    expect(scoreStatsForMetric(["5% reduced Movement Speed"], "move_speed").score).toBeLessThan(0);
    expect(scoreStatsForMetric(["20% reduced Slowing Potency of Debuffs on you"], "move_speed").score).toBeGreaterThan(0);
    expect(scoreStatsForMetric(["8% reduced Physical Damage taken"], "phys_max_hit").score).toBeGreaterThan(0);
    expect(scoreStatsForMetric(["+2% to maximum Fire Resistance"], "ele_max_hit").score).toBeGreaterThan(0);
  });
});
