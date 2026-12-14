import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { metaSnapshot, type SnapshotPeer } from "./snapshot.js";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "exile-snap-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

const peers: SnapshotPeer[] = [
  { name: "a", level: 90, dps: 1000, ascendancy: ["Deadeye"], slots: { boots: { base_type: "Sandals", evasion: 400, ms: 30, runes: ["Iron Rune"] } } },
  { name: "b", level: 91, dps: 2000, ascendancy: ["Deadeye"], slots: { boots: { base_type: "Sandals", evasion: 482, ms: 35, runes: ["Iron Rune"] } } },
  { name: "c", level: 92, dps: 3000, ascendancy: ["Pathfinder"], slots: { boots: { base_type: "Greaves", evasion: 600, ms: 25 } } },
];
const base = { league: "Conquerors of Wraeclast", class: "Ranger", skill: "Ice Shot", peers };

describe("poe2_meta_snapshot", () => {
  it("saves, gets with consensus, and reports TTL freshness", () => {
    const cache_dir = tmp();
    const t0 = new Date("2026-12-14T00:00:00Z");
    const saved = metaSnapshot({ action: "save", cache_dir, ...base, ttl_hours: 24, now: t0 });
    expect(saved.slug).toBe("conquerors-of-wraeclast-ranger-ice-shot");

    const fresh = metaSnapshot({ action: "get", cache_dir, slug: saved.slug as string, now: new Date("2026-12-14T10:00:00Z") });
    expect(fresh.fresh).toBe(true);
    expect(fresh.age_hours).toBe(10);
    const c = fresh.consensus as any;
    expect(c.ascendancy_pick_rate_pct.Deadeye).toBe(66.7);
    expect(c.slots.boots.base_types).toEqual({ Sandals: 2, Greaves: 1 });
    expect(c.slots.boots.stats.evasion).toEqual({ median: 482, avg: 494, n: 3 });
    expect(c.slots.boots.common_runes[0]).toEqual({ rune: "Iron Rune", count: 2 });

    const stale = metaSnapshot({ action: "get", cache_dir, slug: saved.slug as string, now: new Date("2026-12-16T00:00:00Z") });
    expect(stale.fresh).toBe(false);
  });

  it("compares user gear to peers with percentile lines", () => {
    const cache_dir = tmp();
    metaSnapshot({ action: "save", cache_dir, slug: "ice", ...base });
    const out = metaSnapshot({ action: "compare", cache_dir, slug: "ice", mine: { slots: { boots: { evasion: 723 } }, dps: 2500 } });
    expect(out.lines).toContain("Your boots 723 EV beat 100% of peers; median 482 EV (+241)");
    expect((out.lines as string[]).some((l) => l.startsWith("Your build 2500 DPS beat 67%"))).toBe(true);
  });

  it("lists snapshots and rejects path traversal slugs", () => {
    const cache_dir = tmp();
    expect((metaSnapshot({ action: "list", cache_dir }).snapshots as unknown[]).length).toBe(0);
    metaSnapshot({ action: "save", cache_dir, slug: "ice", ...base });
    const list = metaSnapshot({ action: "list", cache_dir }).snapshots as Array<{ slug: string; peers: number; fresh: boolean }>;
    expect(list).toMatchObject([{ slug: "ice", peers: 3, fresh: true }]);
    expect(() => metaSnapshot({ action: "get", cache_dir, slug: "../evil" })).toThrow(/Invalid snapshot slug/);
    expect(() => metaSnapshot({ action: "save", cache_dir, slug: "a/b", ...base })).toThrow(/Invalid snapshot slug/);
    expect(() => metaSnapshot({ action: "get", cache_dir, slug: "missing" })).toThrow(/No meta snapshot/);
  });
});
