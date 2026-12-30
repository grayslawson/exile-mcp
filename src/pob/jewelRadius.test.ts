import { describe, expect, it } from "vitest";
import { auditPobBuild } from "./audit.js";
import {
  auditRadiusJewelPlacements,
  countAllocatedNodesInRadius,
  detectRadiusJewel,
  findNearestLandmarkNotables,
  formatCoverageDelta,
  formatJewelSocketLabel,
  getJewelSocketLandmarkMap,
  POE2_1_0_JEWEL_RADIUS_UNITS,
} from "./jewelRadius.js";
import type { ParsedPobBuild } from "./parser.js";
import { resolveTreePack, type BundledTreePack } from "./tree.js";

function makeSyntheticPack(opts: { withCoords?: boolean } = {}): BundledTreePack & {
  nodes: Record<string, BundledTreePack["nodes"][string] & { x?: number; y?: number }>;
} {
  const withCoords = opts.withCoords ?? true;
  const pos = (x: number, y: number) => (withCoords ? { x, y } : {});

  return {
    version: "1_0",
    nodeCount: 12,
    classes: { Warrior: { integerId: 0, ascendancies: ["Titan"] } },
    smallNodeIds: [101, 102, 201, 202, 203, 204],
    nodes: {
      "10": { n: "Jewel Socket", k: "jewel", js: 1, ...pos(0, 0) },
      "11": { n: "Notable Alpha", k: "notable", ...pos(300, 0) },
      "12": { n: "Notable Beta", k: "notable", ...pos(500, 0) },
      "13": { n: "Ascendancy Notable", k: "notable", a: "Titan", ...pos(100, 0) },
      "101": { n: "Small A1", k: "small", ...pos(200, 0) },
      "102": { n: "Small A2", k: "small", ...pos(250, 100) },
      "20": { n: "Jewel Socket", k: "jewel", js: 1, ...pos(5000, 0) },
      "21": { n: "Notable Gamma", k: "notable", ...pos(5200, 0) },
      "22": { n: "Notable Delta", k: "notable", ...pos(5300, 100) },
      "23": { n: "Notable Epsilon", k: "notable", ...pos(5400, -100) },
      "201": { n: "Small B1", k: "small", ...pos(5100, 50) },
      "202": { n: "Small B2", k: "small", ...pos(5150, -50) },
      "203": { n: "Small B3", k: "small", ...pos(5250, 150) },
      "204": { n: "Small B4", k: "small", ...pos(5350, -50) },
      "30": { n: "Sinister Jewel Socket", k: "jewel", js: 1, ...pos(9000, 0) },
    },
    adj: {
      "10": [101, 13],
      "13": [10],
      "101": [10, 11, 102],
      "102": [101, 12],
      "11": [101],
      "12": [102],
      "20": [201, 202],
      "201": [20, 21],
      "202": [20, 22, 203],
      "203": [202, 23],
      "21": [201],
      "22": [202],
      "23": [203],
    },
  };
}

function makeBaseBuild(overrides: Partial<ParsedPobBuild> = {}): ParsedPobBuild {
  return {
    className: "Warrior",
    ascendancy: "Titan",
    level: 90,
    mainSkill: "Leap Slam",
    activeWeaponSet: 1,
    stats: {
      Life: 3200,
      EnergyShield: 0,
      TotalEHP: 12000,
      FireResist: 75,
      ColdResist: 75,
      LightningResist: 75,
      ChaosResist: 40,
      Spirit: 100,
      CombinedDPS: 150000,
    },
    config: { enemyIsBoss: "Pinnacle" },
    placeholders: {},
    items: [],
    jewels: [],
    emptySlots: [],
    skillGroups: [],
    passiveNodeIds: [],
    pobTreeVersion: "1_0",
    ...overrides,
  };
}

describe("Jewel Socket Landmark Labels", () => {
  it("finds nearest landmark notables on the real bundled PoE2 1.0 tree", () => {
    const { raw } = resolveTreePack();
    const landmarks = findNearestLandmarkNotables(20785, raw, { limit: 3 });
    expect(landmarks).toEqual(["Inspiring Leader", "Symbol of Defiance", "Master of the Arena"]);

    const map = getJewelSocketLandmarkMap([20785, 2491, 3367], { pack: raw, limit: 3 });
    expect(map.get(20785)).toEqual(["Inspiring Leader", "Symbol of Defiance", "Master of the Arena"]);
    expect(map.get(2491)).toEqual(["Spirit of Daresso", "Heavy Blade", "Ripping Blade"]);
    // Off-graph Sinister Jewel Socket has no adj edges.
    expect(map.get(3367)).toEqual([]);
  });

  it("orders by BFS hop distance and skips ascendancy notables", () => {
    const pack = makeSyntheticPack();
    expect(findNearestLandmarkNotables(10, pack, { limit: 3 })).toEqual(["Notable Alpha", "Notable Beta"]);
    expect(findNearestLandmarkNotables(20, pack, { limit: 2 })).toEqual(["Notable Gamma", "Notable Delta"]);
    expect(findNearestLandmarkNotables(30, pack, { limit: 3 })).toEqual([]);
  });

  it("formats readable labels with landmark names and gracefully falls back when empty", () => {
    expect(formatJewelSocketLabel(20785, "Jewel Socket", ["Inspiring Leader", "Symbol of Defiance"])).toBe(
      "#20785 (Jewel Socket, near Inspiring Leader, Symbol of Defiance)",
    );
    expect(formatJewelSocketLabel(3367, "Sinister Jewel Socket", [])).toBe("#3367 (Sinister Jewel Socket)");
  });
});

describe("Radius Jewel Detection & Placement Optimizer", () => {
  it("detects radius jewels and their scaling focus", () => {
    const atd = detectRadiusJewel({
      name: "Against the Darkness",
      base: "Time-Lost Diamond",
      explicits: [
        "Notable Passive Skills in Radius also grant +7 to Spirit",
        "Small Passive Skills in Radius also grant Gain 4% of Damage as Extra Cold Damage",
      ],
    });
    expect(atd).toEqual({
      radius_key: "medium",
      radius_label: "Medium",
      radius_units: POE2_1_0_JEWEL_RADIUS_UNITS.medium,
      focus: "both",
    });

    const spiritOnlyAtd = detectRadiusJewel({
      name: "Against the Darkness",
      base: "Time-Lost Diamond",
      explicits: ["Notable Passive Skills in Radius also grant +6 to Spirit"],
    });
    expect(spiritOnlyAtd?.focus).toBe("notables");

    const explicitLarge = detectRadiusJewel({
      name: "Custom Radius Jewel",
      base: "Diamond",
      implicits: ["Radius: Large"],
      explicits: ["Small Passive Skills in Radius also grant +2% to Fire Resistance"],
    });
    expect(explicitLarge).toEqual({
      radius_key: "large",
      radius_label: "Large",
      radius_units: POE2_1_0_JEWEL_RADIUS_UNITS.large,
      focus: "small",
    });

    const timeless = detectRadiusJewel({
      name: "Heroic Tragedy",
      base: "Timeless Jewel",
      explicits: ["Bathed in the blood of 4200 sacrificed in the name of Vorana"],
    });
    expect(timeless?.radius_key).toBe("very_large");
    expect(timeless?.radius_units).toBe(POE2_1_0_JEWEL_RADIUS_UNITS.very_large);

    const rare = detectRadiusJewel({
      name: "Victory Shard",
      base: "Ruby",
      explicits: ["10% increased Attack Damage", "+15 to Strength"],
    });
    expect(rare).toBeNull();
  });

  it("flags suboptimal placement when another allocated non-Sinister socket has strictly more nodes in radius", () => {
    const pack = makeSyntheticPack({ withCoords: true });
    const build = makeBaseBuild({
      passiveNodeIds: [10, 11, 101, 20, 21, 22, 23, 201, 202, 203, 204],
      jewels: [
        {
          nodeId: 10,
          name: "Against the Darkness",
          base: "Time-Lost Diamond",
          rarity: "unique",
          ilvl: 82,
          corrupted: false,
          implicits: [],
          explicits: [
            "Notable Passive Skills in Radius also grant +7 to Spirit",
            "Small Passive Skills in Radius also grant Gain 4% of Damage as Extra Cold Damage",
          ],
        },
      ],
    });
    const tree = {
      jewel_sockets: [
        { node_id: 10, socket_name: "Jewel Socket", allocated: true, occupied: true },
        { node_id: 20, socket_name: "Jewel Socket", allocated: true, occupied: false },
        { node_id: 30, socket_name: "Sinister Jewel Socket", allocated: true, occupied: false },
      ],
    };

    const counts10 = countAllocatedNodesInRadius(10, POE2_1_0_JEWEL_RADIUS_UNITS.medium, build.passiveNodeIds, pack);
    expect(counts10.allocated_notables).toBe(1);
    expect(counts10.allocated_small).toBe(1);

    const counts20 = countAllocatedNodesInRadius(20, POE2_1_0_JEWEL_RADIUS_UNITS.medium, build.passiveNodeIds, pack);
    expect(counts20.allocated_notables).toBe(3);
    expect(counts20.allocated_small).toBe(4);

    const hints = auditRadiusJewelPlacements(build, tree, { pack });
    expect(hints).toHaveLength(1);
    expect(hints[0]!.suboptimal).toBe(true);
    expect(hints[0]!.resolution_mode).toBe("coordinates");
    expect(hints[0]!.better_socket?.node_id).toBe(20);
    expect(hints[0]!.better_socket?.nearby_notables).toEqual(["Notable Gamma", "Notable Delta", "Notable Epsilon"]);
    expect(hints[0]!.message).toContain("near Notable Alpha");
    expect(hints[0]!.message).toContain("near Notable Gamma, Notable Delta, Notable Epsilon");
    expect(formatCoverageDelta(hints[0]!.current_coverage, hints[0]!.better_socket!)).toContain("+2 Notables, +3 Small Passives");
  });

  it("does not flag optimal placement and ignores Sinister Jewel Sockets as targets", () => {
    const pack = makeSyntheticPack({ withCoords: true });
    const build = makeBaseBuild({
      passiveNodeIds: [10, 11, 101, 20, 21, 22, 23, 201, 202, 203, 204, 30],
      jewels: [
        {
          nodeId: 20,
          name: "Against the Darkness",
          base: "Time-Lost Diamond",
          rarity: "unique",
          ilvl: 82,
          corrupted: false,
          implicits: [],
          explicits: ["Notable Passive Skills in Radius also grant +7 to Spirit"],
        },
      ],
    });
    const tree = {
      jewel_sockets: [
        { node_id: 10, socket_name: "Jewel Socket", allocated: true, occupied: false },
        { node_id: 20, socket_name: "Jewel Socket", allocated: true, occupied: true },
        { node_id: 30, socket_name: "Sinister Jewel Socket", allocated: true, occupied: false },
      ],
    };

    const hints = auditRadiusJewelPlacements(build, tree, { pack });
    expect(hints).toHaveLength(1);
    expect(hints[0]!.suboptimal).toBe(false);
    expect(hints[0]!.better_socket).toBeUndefined();
  });

  it("flags a radius jewel placed inside a Sinister Jewel Socket", () => {
    const pack = makeSyntheticPack({ withCoords: true });
    const build = makeBaseBuild({
      passiveNodeIds: [30, 20, 21, 201],
      jewels: [
        {
          nodeId: 30,
          name: "Against the Darkness",
          base: "Time-Lost Diamond",
          rarity: "unique",
          ilvl: 82,
          corrupted: false,
          implicits: [],
          explicits: ["Notable Passive Skills in Radius also grant +7 to Spirit"],
        },
      ],
    });
    const tree = {
      jewel_sockets: [
        { node_id: 30, socket_name: "Sinister Jewel Socket", allocated: true, occupied: true },
        { node_id: 20, socket_name: "Jewel Socket", allocated: true, occupied: false },
      ],
    };

    const hints = auditRadiusJewelPlacements(build, tree, { pack });
    expect(hints).toHaveLength(1);
    expect(hints[0]!.suboptimal).toBe(true);
    expect(hints[0]!.better_socket?.node_id).toBe(20);
    expect(hints[0]!.message).toContain("Sinister");
  });

  it("emits a clean hint_only message when tree coordinates are absent", () => {
    const pack = makeSyntheticPack({ withCoords: false });
    const build = makeBaseBuild({
      passiveNodeIds: [10, 11, 101],
      jewels: [
        {
          nodeId: 10,
          name: "Against the Darkness",
          base: "Time-Lost Diamond",
          rarity: "unique",
          ilvl: 82,
          corrupted: false,
          implicits: [],
          explicits: ["Notable Passive Skills in Radius also grant +7 to Spirit"],
        },
      ],
    });
    const tree = {
      jewel_sockets: [{ node_id: 10, socket_name: "Jewel Socket", allocated: true, occupied: true }],
    };

    const hints = auditRadiusJewelPlacements(build, tree, { pack });
    expect(hints).toHaveLength(1);
    expect(hints[0]!.resolution_mode).toBe("hint_only");
    expect(hints[0]!.suboptimal).toBe(false);
    expect(hints[0]!.message).toContain("near Notable Alpha");
    expect(hints[0]!.message).toContain("coordinates unavailable");
  });

  it("uses GGPK PoE2 1.0 jewel radii (840 / 966 / 1092 / 1260 = base * 0.84)", () => {
    expect(POE2_1_0_JEWEL_RADIUS_UNITS).toEqual({
      small: 840,
      medium: 966,
      large: 1092,
      very_large: 1260,
    });
  });

  it("computes orbit offsets in group fallback and avoids collapsing orb > 0 nodes onto group center", () => {
    const orbitPack = {
      version: "1_0" as const,
      nodeCount: 3,
      classes: {},
      smallNodeIds: [],
      groups: { "1": [0, 0] as [number, number] },
      orbitRadii: [0, 1000],
      skillsPerOrbit: [1, 4],
      nodes: {
        "10": { n: "Jewel Socket", k: "jewel" as const, js: 1, g: 1, orb: 0 },
        "11": { n: "East Notable", k: "notable" as const, g: 1, orb: 1, oidx: 1 }, // angle=pi/2 -> (1000, 0)
        "12": { n: "Unplaced Orbit Notable", k: "notable" as const, g: 1, orb: 1 }, // missing oidx -> null
      },
    };
    const counts = countAllocatedNodesInRadius(10, POE2_1_0_JEWEL_RADIUS_UNITS.medium, [11, 12], orbitPack);
    expect(counts.supported).toBe(true);
    // Node 11 is at distance 1000 > 966 (medium), NOT 0 (group center); node 12 lacks oidx so it is skipped.
    expect(counts.allocated_notables).toBe(0);

    const largeCounts = countAllocatedNodesInRadius(10, POE2_1_0_JEWEL_RADIUS_UNITS.large, [11, 12], orbitPack);
    // Node 11 is at distance 1000 <= 1092 (large); node 12 lacks oidx so it is still skipped.
    expect(largeCounts.notable_node_ids).toEqual([11]);
  });
});

describe("auditPobBuild integration (landmarks, radius placement, Raven-Touched)", () => {
  it("attaches nearby_notables to tree_summary.jewel_sockets and surfaces them in empty_jewel_sockets", () => {
    const build = makeBaseBuild({
      passiveNodeIds: [20785],
    });
    const audit = auditPobBuild(build);
    const sock = audit.tree_summary.jewel_sockets.find((s) => s.node_id === 20785);
    expect(sock?.nearby_notables).toEqual(["Inspiring Leader", "Symbol of Defiance", "Master of the Arena"]);

    const emptyBn = audit.bottlenecks.find((b) => /empty allocated Jewel Socket/i.test(b.issue));
    expect(emptyBn?.issue).toContain("near Inspiring Leader, Symbol of Defiance, Master of the Arena");
  });

  it("flags suboptimal Against the Darkness placement across real tree sockets", () => {
    const build = makeBaseBuild({
      passiveNodeIds: [
        20785,
        2491,
        10783,
        15855,
        20091,
        37963,
        38564,
        54138,
        27290,
        46565,
        59263,
      ],
      jewels: [
        {
          nodeId: 20785,
          name: "Against the Darkness",
          base: "Time-Lost Diamond",
          rarity: "unique",
          ilvl: 82,
          corrupted: false,
          implicits: [],
          explicits: [
            "Notable Passive Skills in Radius also grant +7 to Spirit",
            "Small Passive Skills in Radius also grant Gain 4% of Damage as Extra Cold Damage",
          ],
        },
      ],
    });

    const audit = auditPobBuild(build);
    const radiusBn = audit.bottlenecks.find((b) => /Suboptimal radius jewel placement/i.test(b.issue));
    expect(radiusBn).toBeDefined();
    expect(radiusBn?.issue).toContain("Against the Darkness");
    expect(radiusBn?.issue).toContain("near Inspiring Leader, Symbol of Defiance, Master of the Arena");
    expect(radiusBn?.issue).toContain("near Spirit of Daresso, Heavy Blade, Ripping Blade");
    expect(audit.gear_summary.notable_interactions.some((n) => /Against the Darkness.*Spirit of Daresso/i.test(n))).toBe(true);
  });

  it("recognizes Raven-Touched on Helmet as a valid 2nd Anoint slot and excludes it from unparsed_mod_lines", () => {
    const build = makeBaseBuild({
      items: [
        {
          slot: "Helmet",
          name: "Dread Crown",
          base: "Greathelm",
          rarity: "rare",
          ilvl: 82,
          corrupted: false,
          isSwap: false,
          runes: ["Raven-Touched Shard"],
          implicits: ["Raven-Touched"],
          explicits: ["+120 to maximum Life", "+35% to Fire Resistance"],
          raw: "Rarity: RARE\nDread Crown\nGreathelm\nRaven-Touched\n+120 to maximum Life",
        },
      ],
    });

    const audit = auditPobBuild(build);
    expect(
      audit.not_counted?.unparsed_mod_lines.some((entry) => /raven[- ]touched/i.test(entry.line)),
    ).toBe(false);
    expect(
      audit.gear_summary.notable_interactions.some(
        (n) => /Raven-Touched/i.test(n) && /2nd Anoint/i.test(n),
      ),
    ).toBe(true);
  });
});
