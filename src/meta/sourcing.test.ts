import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { formatDataAge, LastGoodStore, makeSourceStamp, parseFetchedAtMs } from "./sourcing.js";

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), "exile-sourcing-"));
  dirs.push(d);
  return d;
};
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })));

describe("sourcing provenance helpers", () => {
  it("formats ages compactly", () => {
    expect(formatDataAge(5_000)).toBe("just now");
    expect(formatDataAge(14 * 60_000)).toBe("14m");
    expect(formatDataAge(3 * 3_600_000 + 5 * 60_000)).toBe("3h 5m");
    expect(formatDataAge(2 * 86_400_000 + 4 * 3_600_000)).toBe("2d 4h");
    expect(formatDataAge(36 * 3_600_000)).toBe("36h");
  });

  it("builds explicit source/age stamps and degraded notes", () => {
    const now = Date.parse("2026-12-22T12:00:00Z");
    const stamp = makeSourceStamp({ source: "poe.ninja", fetchedAt: now - 3 * 3_600_000, nowMs: now });
    expect(stamp).toEqual({
      source: "poe.ninja",
      fetched_at: "2026-12-22T09:00:00.000Z",
      age: "3h",
      age_seconds: 10_800,
      stale: false,
      degraded: false,
    });
    expect(parseFetchedAtMs(stamp.fetched_at)).toBe(now - 3 * 3_600_000);

    const degraded = makeSourceStamp({
      source: "poe.ninja_last_good_cache",
      fetchedAt: now - 90_000,
      nowMs: now,
      stale: true,
      degradedNote: "  HTTP 403 Cloudflare  ",
    });
    expect(degraded.stale).toBe(true);
    expect(degraded.degraded).toBe(true);
    expect(degraded.degraded_note).toBe("HTTP 403 Cloudflare");

    const unknown = makeSourceStamp({ source: "local_build_index", fetchedAt: null, nowMs: now });
    expect(unknown.fetched_at).toBeNull();
    expect(unknown.age).toBeNull();
    expect(unknown.age_seconds).toBeNull();
  });

  it("never serves last-good entries past their TTL", () => {
    let clock = 1_000;
    const store = new LastGoodStore({ namespace: "test", dir: null, ttlMs: 60_000, now: () => clock });
    store.set("k", { a: 1 });
    expect(store.get<{ a: number }>("k")).toEqual({ value: { a: 1 }, fetchedAt: 1_000 });
    clock += 60_001;
    expect(store.get("k")).toBeNull();
  });

  it("persists last-good payloads to disk and reloads them in a fresh instance", () => {
    const dir = tmp();
    const a = new LastGoodStore({ namespace: "poe-ninja", dir, ttlMs: 86_400_000, now: () => 20_000 });
    a.set("https://poe.ninja/poe2/api/data/build-index-state", { leagueBuilds: [{ leagueName: "Standard" }] }, 10_000);
    expect(readdirSync(dir)).toHaveLength(1);

    const b = new LastGoodStore({ namespace: "poe-ninja", dir, ttlMs: 86_400_000, now: () => 20_000 });
    const got = b.get<{ leagueBuilds: Array<{ leagueName: string }> }>(
      "https://poe.ninja/poe2/api/data/build-index-state",
    );
    expect(got?.fetchedAt).toBe(10_000);
    expect(got?.value.leagueBuilds[0]?.leagueName).toBe("Standard");
  });

  it("ignores corrupt on-disk payloads", () => {
    const dir = tmp();
    const a = new LastGoodStore({ namespace: "poe-ninja", dir, ttlMs: 86_400_000, now: () => 20_000 });
    a.set("https://poe.ninja/poe2/api/data/build-index-state", { ok: true }, 5_000);
    const [file] = readdirSync(dir);
    writeFileSync(join(dir, file!), "{not json");
    const b = new LastGoodStore({ namespace: "poe-ninja", dir, ttlMs: 86_400_000, now: () => 20_000 });
    expect(b.get("https://poe.ninja/poe2/api/data/build-index-state")).toBeNull();
  });

  it("prunes persisted entries beyond maxEntries", () => {
    const dir = tmp();
    const store = new LastGoodStore({ namespace: "poe-ninja", dir, ttlMs: 86_400_000, maxEntries: 2, now: () => 4_000 });
    store.set("a", 1, 1_000);
    store.set("b", 2, 2_000);
    store.set("c", 3, 3_000);
    expect(readdirSync(dir).length).toBeLessThanOrEqual(2);
    const fresh = new LastGoodStore({ namespace: "poe-ninja", dir, ttlMs: 86_400_000, now: () => 4_000 });
    expect(fresh.get<number>("c")?.value).toBe(3);
  });

  it("writes atomically without leaking .tmp files even when rename fails", () => {
    const dir = tmp();
    const store = new LastGoodStore({ namespace: "poe-ninja", dir, ttlMs: 86_400_000, now: () => 5_000 });
    store.set("ok-key", { ok: true }, 5_000);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);

    // Force renameSync failure by placing a directory at the target path of a second key.
    const blockerKey = "blocked-key";
    const okFiles = new Set(readdirSync(dir));
    store.set(blockerKey, { ok: true }, 5_000);
    const blockedFile = readdirSync(dir).find((f) => !okFiles.has(f))!;
    const blockedPath = join(dir, blockedFile);
    rmSync(blockedPath);
    mkdirSync(blockedPath);

    store.set(blockerKey, { ok: false }, 6_000);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });
});
