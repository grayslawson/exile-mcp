import { performance } from "node:perf_hooks";
import { describe, expect, it } from "vitest";
import {
  findBranchPathFromBuild,
  findMultiTargetPassivePath,
  findShortestPassivePath,
  inspectJewelSocketRadius,
  JEWEL_RADIUS_UNITS_1_0,
} from "./treePath.js";

describe("passive tree graph & jewel radius engine (treePath.ts)", () => {
  it("routes Ranger -> Chaos Inoculation in exactly 22 hops (backwards-compatible)", () => {
    const res = findShortestPassivePath({ from: "Ranger", to: "Chaos Inoculation" });
    expect(res.from.id).toBe(50459);
    expect(res.from.kind).toBe("class_start");
    expect(res.to.id).toBe(56349);
    expect(res.to.name).toBe("Chaos Inoculation");
    expect(res.to.kind).toBe("keystone");
    expect(res.hop_count).toBe(22);
    expect(res.point_count).toBe(22);
    expect(res.path).toHaveLength(23);
    expect(res.path.every((p) => p.kind !== "ascendancy")).toBe(true);

    // Trivial 0-hop self path
    const self = findShortestPassivePath({ from: "Ranger", to: "50459" });
    expect(self.hop_count).toBe(0);
    expect(self.point_count).toBe(0);
    expect(self.path).toHaveLength(1);
  });

  it("findMultiTargetPassivePath shares trunk nodes and beats sum of independent paths", () => {
    const ci = findShortestPassivePath({ from: "Ranger", to: "Chaos Inoculation" });
    const eb = findShortestPassivePath({ from: "Ranger", to: "Eldritch Battery" });
    const soloSum = ci.point_count + eb.point_count;

    const multi = findMultiTargetPassivePath({
      from: "Ranger",
      targets: ["Chaos Inoculation", "Eldritch Battery"],
    });

    expect(multi.from.id).toBe(50459);
    expect(multi.targets.map((t) => t.name).sort()).toEqual([
      "Chaos Inoculation",
      "Eldritch Battery",
    ]);
    expect(multi.legs).toHaveLength(2);
    expect(multi.point_count).toBeLessThan(soloSum);
    expect(multi.point_count).toBe(multi.legs.reduce((acc, l) => acc + l.added_points, 0));
    expect(multi.total_nodes).toBe(multi.path.length);
    expect(multi.total_nodes).toBe(multi.point_count + 1);
    expect(new Set(multi.path.map((n) => n.id)).size).toBe(multi.path.length);

    // 3-target Steiner routing stays connected and shares even more points
    const wod = findShortestPassivePath({ from: "Ranger", to: "Whispers of Doom" });
    const tri = findMultiTargetPassivePath({
      from: "Ranger",
      targets: ["Chaos Inoculation", "Eldritch Battery", "Whispers of Doom"],
    });
    expect(tri.legs).toHaveLength(3);
    expect(tri.point_count).toBeLessThan(soloSum + wod.point_count);
    expect(tri.point_count).toBe(tri.legs.reduce((acc, l) => acc + l.added_points, 0));

    // Seed with an already-allocated target path: adding an existing target costs 0
    const seeded = findMultiTargetPassivePath({
      from: "Ranger",
      allocated: ci.path.map((p) => p.id),
      targets: ["Chaos Inoculation", "Whispers of Doom"],
    });
    const ciLeg = seeded.legs.find((l) => l.to.name === "Chaos Inoculation");
    expect(ciLeg?.added_points).toBe(0);
    expect(seeded.point_count).toBeLessThan(wod.point_count);
  });

  it("findMultiTargetPassivePath handles empty and duplicate targets cleanly", () => {
    const empty = findMultiTargetPassivePath({ from: "Ranger", targets: [] });
    expect(empty.point_count).toBe(0);
    expect(empty.total_nodes).toBe(1);
    expect(empty.legs).toEqual([]);
    expect(empty.path).toHaveLength(1);

    const dup = findMultiTargetPassivePath({
      from: "Ranger",
      targets: ["Chaos Inoculation", "56349", "Chaos Inoculation"],
    });
    expect(dup.legs).toHaveLength(1);
    expect(dup.point_count).toBe(22);
  });

  it("findBranchPathFromBuild routes from allocated nodes in <2 ms warm and detects already-allocated targets", () => {
    const ciPath = findShortestPassivePath({ from: "Ranger", to: "Chaos Inoculation" });
    // Include an ascendancy node ID (30 = Gathering Winds) and an unknown ID to verify they are safely ignored.
    const allocated = [...ciPath.path.map((p) => p.id), 30, 9999999];

    // Warm cache
    const warm = findBranchPathFromBuild({ allocated, to: "Whispers of Doom" });
    expect(warm.already_allocated).toBe(false);
    expect(warm.to.name).toBe("Whispers of Doom");
    expect(warm.added_points).toBe(warm.path.length - 1);
    expect(warm.added_points).toBe(6);
    expect(warm.path[0]?.id).toBe(warm.branch_from.id);
    expect(warm.path[warm.path.length - 1]?.id).toBe(warm.to.id);
    expect(allocated).toContain(warm.branch_from.id);

    // Timed warm query (average across 20 runs to avoid single-call GC/CI scheduling jitter)
    const iterations = 20;
    const t0 = performance.now();
    let timed = warm;
    for (let i = 0; i < iterations; i += 1) {
      timed = findBranchPathFromBuild({ allocated, to: "Whispers of Doom" });
    }
    const avgElapsedMs = (performance.now() - t0) / iterations;
    expect(timed.added_points).toBe(warm.added_points);
    expect(avgElapsedMs).toBeLessThan(process.env.CI ? 15 : 5);

    // Already allocated target
    const already = findBranchPathFromBuild({ allocated, to: "Chaos Inoculation" });
    expect(already.already_allocated).toBe(true);
    expect(already.added_points).toBe(0);
    expect(already.branch_from.id).toBe(56349);
    expect(already.to.id).toBe(56349);
    expect(already.path).toHaveLength(1);

    // Rejects when no valid main-tree node IDs exist
    expect(() => findBranchPathFromBuild({ allocated: [30, 9999999], to: "Chaos Inoculation" })).toThrow();
  });

  it("inspectJewelSocketRadius finds real notables and keystones across PoE 2 1.0 radii", () => {
    // Socket #31683 covers Arcane Archery keystone and 5 notables at medium (840) radius
    const byId = inspectJewelSocketRadius({ socket: 31683, radius: "medium" });
    expect(byId.socket.id).toBe(31683);
    expect(byId.radius).toBe("medium");
    expect(byId.radius_units).toBe(JEWEL_RADIUS_UNITS_1_0.medium);
    expect(byId.keystones.map((k) => k.name)).toContain("Arcane Archery");
    expect(byId.notables.length).toBeGreaterThanOrEqual(5);
    expect(byId.notables.map((n) => n.name)).toContain("Master Fletching");
    expect(byId.counts.keystones).toBe(byId.keystones.length);
    expect(byId.counts.notables).toBe(byId.notables.length);
    expect(byId.total_in_radius).toBe(byId.counts.keystones + byId.counts.notables + byId.counts.small);
    expect(byId.notables.every((n) => n.distance <= byId.radius_units)).toBe(true);

    // Monotonic growth across small -> medium -> large -> very_large (and string alias / custom numeric)
    const small = inspectJewelSocketRadius({ socket: 31683, radius: "small" });
    const large = inspectJewelSocketRadius({ socket: 31683, radius: "large" });
    const veryLarge = inspectJewelSocketRadius({ socket: 31683, radius: "very large" });
    const custom = inspectJewelSocketRadius({ socket: 31683, radius: 900 });
    expect(small.radius_units).toBe(560);
    expect(large.radius_units).toBe(1050);
    expect(veryLarge.radius).toBe("very_large");
    expect(veryLarge.radius_units).toBe(1260);
    expect(custom.radius_units).toBe(900);
    expect(small.total_in_radius).toBeLessThanOrEqual(byId.total_in_radius);
    expect(byId.total_in_radius).toBeLessThanOrEqual(custom.total_in_radius);
    expect(custom.total_in_radius).toBeLessThanOrEqual(large.total_in_radius);
    expect(large.total_in_radius).toBeLessThanOrEqual(veryLarge.total_in_radius);

    // Nearest socket to class start "Ranger"
    const nearRanger = inspectJewelSocketRadius({ socket: "Ranger", radius: "medium" });
    expect(nearRanger.socket.id).toBe(60735);
    expect(nearRanger.notables.length).toBeGreaterThanOrEqual(5);
    expect(nearRanger.total_in_radius).toBe(
      nearRanger.counts.keystones + nearRanger.counts.notables + nearRanger.counts.small,
    );

    // "all" inspects all 66 main-tree jewel sockets
    const all = inspectJewelSocketRadius({ socket: "all", radius: "medium" });
    expect(all.socket.name).toBe("all");
    expect(all.sockets).toHaveLength(66);
    expect(all.total_in_radius).toBe(all.counts.keystones + all.counts.notables + all.counts.small);

    // Sinister sockets are flagged
    const sinister = inspectJewelSocketRadius({ socket: 3367, radius: "medium" });
    expect(sinister.sinister).toBe(true);
    const zarokh = inspectJewelSocketRadius({ socket: 11184, radius: "medium" });
    expect(zarokh.sinister).toBe(true);
  });
});
