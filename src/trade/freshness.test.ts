import { describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import {
  buildPriceFreshness,
  buildPriceFreshnessNote,
  formatFreshnessAge,
  makeInputFreshness,
  pickOldestInputFreshness,
  refreshInputFreshness,
} from "./freshness.js";

describe("trade/freshness", () => {
  it("formats cache ages in concise phone-friendly units", () => {
    expect(formatFreshnessAge(0)).toBe("just now");
    expect(formatFreshnessAge(-1_500)).toBe("just now");
    expect(formatFreshnessAge(Number.NaN)).toBe("just now");
    expect(formatFreshnessAge(4_999)).toBe("just now");
    expect(formatFreshnessAge(5_000)).toBe("<1 min ago");
    expect(formatFreshnessAge(59_999)).toBe("<1 min ago");
    expect(formatFreshnessAge(60_000)).toBe("1 min ago");
    expect(formatFreshnessAge(2 * 60_000)).toBe("2 min ago");
    expect(formatFreshnessAge(12 * 60_000)).toBe("12 min ago");
    expect(formatFreshnessAge(60 * 60_000)).toBe("1 hr ago");
    expect(formatFreshnessAge(95 * 60_000)).toBe("1 hr 35 min ago");
    expect(formatFreshnessAge(48 * 60 * 60_000)).toBe("2d ago");
  });

  it("builds structured InputFreshness metadata for live, cached, stale, input, and fallback origins", () => {
    const base = 1_700_000_000_000;
    const now = base + 12 * 60_000;

    expect(makeInputFreshness(now, now, "live")).toEqual({
      fetchedAt: new Date(now).toISOString(),
      ageSec: 0,
      cached: false,
      source: "live",
      label: "just now",
    });
    expect(makeInputFreshness(base, now, "disk_cache")).toEqual({
      fetchedAt: new Date(base).toISOString(),
      ageSec: 720,
      cached: true,
      source: "disk_cache",
      label: "12 min ago",
    });
    expect(makeInputFreshness(base, now, "stale_cache").cached).toBe(true);
    expect(makeInputFreshness(base, now, "memory_cache").cached).toBe(true);
    expect(makeInputFreshness(null, now, "input")).toEqual({
      fetchedAt: null,
      ageSec: null,
      cached: false,
      source: "input",
      label: "user-supplied",
    });
    expect(makeInputFreshness(null, now, "fallback")).toEqual({
      fetchedAt: null,
      ageSec: null,
      cached: false,
      source: "fallback",
      label: "fallback",
    });
    // Future timestamps clamp to 0 age instead of negative values.
    expect(makeInputFreshness(now + 10_000, now, "live").ageSec).toBe(0);
  });

  it("refreshes cached ages without resetting fetchedAt or downgrading stale cache tiers", () => {
    const t0 = 1_700_000_000_000;
    const disk = makeInputFreshness(t0, t0 + 2 * 60_000, "disk_cache");
    const later = refreshInputFreshness(disk, t0 + 7 * 60_000, "memory_cache");
    expect(later.source).toBe("disk_cache");
    expect(later.fetchedAt).toBe(new Date(t0).toISOString());
    expect(later.ageSec).toBe(420);
    expect(later.label).toBe("7 min ago");

    const live = makeInputFreshness(t0, t0, "live");
    const replayed = refreshInputFreshness(live, t0 + 60_000, "memory_cache");
    expect(replayed.source).toBe("memory_cache");
    expect(replayed.cached).toBe(true);
    expect(replayed.label).toBe("1 min ago");

    const supplied = makeInputFreshness(null, t0, "input");
    expect(refreshInputFreshness(supplied, t0 + 60_000, "memory_cache")).toEqual(supplied);
  });

  it("picks the oldest freshness entry and breaks ties by more-stale cache tier", () => {
    const t0 = 1_700_000_000_000;
    const now = t0 + 15 * 60_000;
    const newer = makeInputFreshness(t0 + 10 * 60_000, now, "disk_cache");
    const olderMem = makeInputFreshness(t0 + 3 * 60_000, now, "memory_cache");
    const olderDisk = makeInputFreshness(t0 + 3 * 60_000, now, "disk_cache");
    expect(pickOldestInputFreshness([newer, olderMem, olderDisk])).toEqual(olderDisk);
    expect(pickOldestInputFreshness([null, undefined])).toBeUndefined();
  });

  it("formats phone-friendly freshness notes cleanly and passes PoE2 glossary checks", () => {
    const t0 = 1_700_000_000_000;
    const now = t0 + 12 * 60_000;
    const listing = makeInputFreshness(now - 2 * 60_000, now, "disk_cache");
    const rate = makeInputFreshness(t0, now, "disk_cache");
    const staleListing = makeInputFreshness(now - 20 * 60_000, now, "stale_cache");
    const liveListing = makeInputFreshness(now, now, "live");
    const liveRate = makeInputFreshness(now, now, "live");
    const inputRate = makeInputFreshness(null, now, "input");

    const cached = buildPriceFreshness({ listing, rate });
    expect(cached.anyCached).toBe(true);
    expect(cached.note).toBe("listing fetched 2 min ago, rate fetched 12 min ago");

    const fresh = buildPriceFreshness({ listing: liveListing, rate: liveRate });
    expect(fresh.anyCached).toBe(false);
    expect(fresh.note).toBe("listing fetched just now, rate fetched just now");

    const notes = [
      cached.note,
      fresh.note,
      buildPriceFreshnessNote(staleListing, rate),
      buildPriceFreshnessNote(listing, inputRate),
      buildPriceFreshnessNote(listing, null),
      buildPriceFreshnessNote(null, rate),
    ];
    expect(notes[2]).toBe("listing fetched 20 min ago (stale), rate fetched 12 min ago");
    expect(notes[3]).toBe("listing fetched 2 min ago, rate user-supplied");
    expect(notes[4]).toBe("listing fetched 2 min ago");
    expect(notes[5]).toBe("rate fetched 12 min ago");

    for (const note of notes) {
      expect(checkPoe2Copy(note)).toEqual({ ok: true, issues: [] });
    }
  });
});
