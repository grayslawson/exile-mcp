import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import {
  closeHistoryDb,
  computeWilsonInterval,
  detectSoldDisappearances,
  getHistorySchemaVersion,
  pruneHistoryOlderThanDays,
  queryEmpiricalHitRate,
  queryPriceHistory,
  recordCraftOutcome,
  recordPriceObservation,
} from "./historyDb.js";

const tempDirs: string[] = [];

function makeTempDbPath(prefix = "exile-mcp-history-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return join(dir, "history.sqlite");
}

afterEach(() => {
  closeHistoryDb();
});

afterAll(() => {
  closeHistoryDb();
  for (const dir of tempDirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("historyDb (WAL SQLite empirical & Trade2 history)", () => {
  it("initializes WAL mode, busy_timeout=3000, and idempotent schema migrations", () => {
    const dbPath = makeTempDbPath();
    expect(getHistorySchemaVersion({ dbPath })).toBe(1);
    closeHistoryDb(dbPath);
    // Reopening keeps version=1 cleanly without re-running migration 1.
    expect(getHistorySchemaVersion({ dbPath })).toBe(1);

    const inspect = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const mode = inspect.prepare("PRAGMA journal_mode;").get() as { journal_mode: string };
      expect(mode.journal_mode.toLowerCase()).toBe("wal");
      const migs = inspect.prepare("SELECT version, name FROM schema_migrations").all() as Array<{
        version: number;
        name: string;
      }>;
      expect(migs).toHaveLength(1);
      expect(migs[0]?.version).toBe(1);
      expect(migs[0]?.name).toBe("initial_history_schema");
    } finally {
      inspect.close();
    }
  });

  it("records and queries Trade2 price observations with time filters and summary stats", () => {
    const dbPath = makeTempDbPath();
    const base = 1_750_000_000_000;

    recordPriceObservation({
      dbPath,
      league: "Conquerors of Wraeclast",
      itemKey: "unique:astramentis",
      itemName: "Astramentis",
      listingId: "L1",
      priceAmount: 100,
      priceCurrency: "DIVINE",
      priceChaos: 4000,
      priceDivine: 100,
      seller: "alice",
      observedAt: base,
    });
    recordPriceObservation({
      dbPath,
      league: "Conquerors of Wraeclast",
      itemKey: "unique:astramentis",
      listingId: "L2",
      priceAmount: 120,
      priceCurrency: "divine",
      priceChaos: 4800,
      priceDivine: 120,
      observedAt: base + 60_000,
      metadata: { corruption: false },
    });
    recordPriceObservation({
      dbPath,
      league: "Conquerors of Wraeclast",
      itemKey: "unique:astramentis",
      listingId: "L3",
      priceAmount: 140,
      priceCurrency: "divine",
      priceChaos: 5600,
      priceDivine: 140,
      observedAt: base + 120_000,
    });

    const full = queryPriceHistory({
      dbPath,
      league: "Conquerors of Wraeclast",
      itemKey: "unique:astramentis",
    });
    expect(full.count).toBe(3);
    expect(full.uniqueListings).toBe(3);
    expect(full.minPriceAmount).toBe(100);
    expect(full.maxPriceAmount).toBe(140);
    expect(full.medianPriceAmount).toBe(120);
    expect(full.medianPriceChaos).toBe(4800);
    expect(full.observations[0]?.priceCurrency).toBe("divine");
    expect(full.observations[1]?.metadata).toEqual({ corruption: false });

    const window = queryPriceHistory({
      dbPath,
      league: "Conquerors of Wraeclast",
      itemKey: "unique:astramentis",
      sinceMs: base + 30_000,
      untilMs: base + 90_000,
    });
    expect(window.count).toBe(1);
    expect(window.observations[0]?.listingId).toBe("L2");

    expect(() =>
      recordPriceObservation({
        dbPath,
        league: "Conquerors of Wraeclast",
        itemKey: "x",
        listingId: "L4",
        priceAmount: -5,
        priceCurrency: "chaos",
      }),
    ).toThrow(RangeError);
  });

  it("distinguishes disappeared (likely sold) listings from active stale asks and relists", () => {
    const dbPath = makeTempDbPath();
    const hour = 3_600_000;
    const t0 = 1_750_000_000_000;
    const league = "Conquerors of Wraeclast";
    const itemKey = "jewel:megalomaniac";

    // Single snapshot cannot detect disappearances.
    recordPriceObservation({
      dbPath,
      league,
      itemKey,
      snapshotId: "s0",
      listingId: "sold-fast",
      priceAmount: 10,
      priceCurrency: "divine",
      priceChaos: 400,
      observedAt: t0,
    });
    recordPriceObservation({
      dbPath,
      league,
      itemKey,
      snapshotId: "s0",
      listingId: "stale-ask",
      priceAmount: 25,
      priceCurrency: "divine",
      priceChaos: 1000,
      observedAt: t0,
    });
    recordPriceObservation({
      dbPath,
      league,
      itemKey,
      snapshotId: "s0",
      listingId: "flicker",
      priceAmount: 15,
      priceCurrency: "divine",
      priceChaos: 600,
      observedAt: t0,
    });

    const single = detectSoldDisappearances({ dbPath, league, itemKey });
    expect(single.snapshotCount).toBe(1);
    expect(single.disappearedCount).toBe(0);
    expect(single.activeCount).toBe(3);

    // Snapshot s1 (+2h): sold-fast and flicker absent; stale-ask and sold-mid present.
    recordPriceObservation({
      dbPath,
      league,
      itemKey,
      snapshotId: "s1",
      listingId: "stale-ask",
      priceAmount: 25,
      priceCurrency: "divine",
      priceChaos: 1000,
      observedAt: t0 + 2 * hour,
    });
    recordPriceObservation({
      dbPath,
      league,
      itemKey,
      snapshotId: "s1",
      listingId: "sold-mid",
      priceAmount: 12,
      priceCurrency: "divine",
      priceChaos: 480,
      observedAt: t0 + 2 * hour,
    });

    // Snapshot s2 (+30h): stale-ask still here (stale >24h), flicker came back, fresh listed.
    recordPriceObservation({
      dbPath,
      league,
      itemKey,
      snapshotId: "s2",
      listingId: "stale-ask",
      priceAmount: 25,
      priceCurrency: "divine",
      priceChaos: 1000,
      observedAt: t0 + 30 * hour,
    });
    recordPriceObservation({
      dbPath,
      league,
      itemKey,
      snapshotId: "s2",
      listingId: "flicker",
      priceAmount: 14,
      priceCurrency: "divine",
      priceChaos: 560,
      observedAt: t0 + 30 * hour,
    });
    recordPriceObservation({
      dbPath,
      league,
      itemKey,
      snapshotId: "s2",
      listingId: "fresh",
      priceAmount: 11,
      priceCurrency: "divine",
      priceChaos: 440,
      observedAt: t0 + 30 * hour,
    });

    const report = detectSoldDisappearances({
      dbPath,
      league,
      itemKey,
      staleAfterMs: 24 * hour,
    });
    expect(report.snapshotCount).toBe(3);
    expect(report.totalUniqueListings).toBe(5);
    expect(report.disappeared.map((d) => d.listingId).sort()).toEqual(["sold-fast", "sold-mid"]);
    expect(report.medianDisappearedPriceAmount).toBe(11);
    expect(report.medianDisappearedPriceChaos).toBe(440);

    const soldFast = report.disappeared.find((d) => d.listingId === "sold-fast")!;
    expect(soldFast.consecutiveMissingSnapshots).toBe(2);
    expect(soldFast.disappearedAfterSnapshotAt).toBe(t0 + 2 * hour);
    expect(soldFast.timeToDisappearMs).toBe(2 * hour);

    const activeStale = report.active.find((a) => a.listingId === "stale-ask")!;
    expect(activeStale.isStaleAsk).toBe(true);
    expect(activeStale.ageMs).toBe(30 * hour);

    const activeFlicker = report.active.find((a) => a.listingId === "flicker")!;
    expect(activeFlicker.reappearedCount).toBe(1);
    expect(activeFlicker.lastPriceAmount).toBe(14);
    expect(activeFlicker.isStaleAsk).toBe(true);

    const activeFresh = report.active.find((a) => a.listingId === "fresh")!;
    expect(activeFresh.isStaleAsk).toBe(false);
    expect(report.staleAskCount).toBe(2);

    // minConsecutiveMissing = 2 excludes sold-mid (missing only 1 trailing snapshot).
    const strict = detectSoldDisappearances({
      dbPath,
      league,
      itemKey,
      minConsecutiveMissing: 2,
    });
    expect(strict.disappeared.map((d) => d.listingId)).toEqual(["sold-fast"]);
  });

  it("computes empirical craft-hit rate, Wilson 95% CI, and flags theoretical divergence", () => {
    const dbPath = makeTempDbPath();

    expect(computeWilsonInterval(0, 0)).toBeNull();
    const zeroCi = computeWilsonInterval(0, 50)!;
    expect(zeroCi.lower).toBe(0);
    expect(zeroCi.upper).toBeGreaterThan(0.06);
    expect(zeroCi.upper).toBeLessThan(0.08);
    const fullCi = computeWilsonInterval(50, 50)!;
    expect(fullCi.upper).toBe(1);
    expect(fullCi.lower).toBeGreaterThan(0.92);
    expect(fullCi.lower).toBeLessThan(0.94);

    // Empty query returns null metrics cleanly.
    const empty = queryEmpiricalHitRate({
      dbPath,
      method: "chaos",
      itemClass: "Amulets",
      targetMod: "Spirit",
    });
    expect(empty.attempts).toBe(0);
    expect(empty.observedRate).toBeNull();
    expect(empty.wilson95).toBeNull();
    expect(empty.disagreesWithTheory).toBe(false);

    // Log 100 attempts with 20 hits vs theoretical 0.2 -> agrees.
    for (let i = 0; i < 100; i++) {
      recordCraftOutcome({
        dbPath,
        method: "Exalt",
        itemClass: "Amulets",
        ilvl: 82,
        targetMod: "+# to Level of all Skill Gems",
        hit: i < 20,
        theoreticalProb: 0.2,
        costChaos: 50,
      });
    }
    const agreed = queryEmpiricalHitRate({
      dbPath,
      method: "exalt",
      itemClass: "Amulets",
      ilvl: 82,
      targetMod: "+# to Level of all Skill Gems",
    });
    expect(agreed.attempts).toBe(100);
    expect(agreed.hits).toBe(20);
    expect(agreed.misses).toBe(80);
    expect(agreed.observedRate).toBeCloseTo(0.2, 6);
    expect(agreed.outsideCi).toBe(false);
    expect(agreed.disagreesWithTheory).toBe(false);
    expect(agreed.warning).toBeNull();
    expect(agreed.avgCostChaos).toBe(50);

    // Log 60 attempts with 2 hits vs theoretical 0.25 -> disagrees & warns.
    for (let i = 0; i < 60; i++) {
      recordCraftOutcome({
        dbPath,
        method: "essence",
        itemClass: "Rings",
        ilvl: 75,
        targetMod: "Added Physical Damage",
        hit: i < 2,
        theoreticalProb: 0.25,
      });
    }
    const diverged = queryEmpiricalHitRate({
      dbPath,
      method: "essence",
      itemClass: "Rings",
      ilvl: 75,
      targetMod: "Added Physical Damage",
    });
    expect(diverged.attempts).toBe(60);
    expect(diverged.hits).toBe(2);
    expect(diverged.outsideCi).toBe(true);
    expect(diverged.disagreesWithTheory).toBe(true);
    expect(diverged.warning).toMatch(/diverges from theoretical estimate/);
    expect(diverged.ratioObservedToTheory).toBeCloseTo(2 / 60 / 0.25, 4);

    // Respects minSamplesForFlag when sample count is small.
    const small = queryEmpiricalHitRate({
      dbPath,
      method: "essence",
      itemClass: "Rings",
      ilvl: 75,
      targetMod: "Added Physical Damage",
      minSamplesForFlag: 100,
    });
    expect(small.outsideCi).toBe(true);
    expect(small.disagreesWithTheory).toBe(false);

    // Input validation.
    expect(() =>
      recordCraftOutcome({
        dbPath,
        method: "chaos",
        itemClass: "Rings",
        ilvl: 0,
        targetMod: "Life",
        hit: true,
      }),
    ).toThrow(RangeError);
    expect(() =>
      recordCraftOutcome({
        dbPath,
        method: "chaos",
        itemClass: "Rings",
        ilvl: 75,
        targetMod: "Life",
        hit: true,
        theoreticalProb: 1.5,
      }),
    ).toThrow(RangeError);
  });

  it("prunes rows older than retention cutoff across both tables", () => {
    const dbPath = makeTempDbPath();
    const day = 86_400_000;
    const now = 1_750_000_000_000;

    recordPriceObservation({
      dbPath,
      league: "Conquerors of Wraeclast",
      itemKey: "currency:chaos",
      listingId: "old-price",
      priceAmount: 1,
      priceCurrency: "chaos",
      observedAt: now - 40 * day,
    });
    recordPriceObservation({
      dbPath,
      league: "Conquerors of Wraeclast",
      itemKey: "currency:chaos",
      listingId: "new-price",
      priceAmount: 2,
      priceCurrency: "chaos",
      observedAt: now - 5 * day,
    });

    recordCraftOutcome({
      dbPath,
      method: "chaos",
      itemClass: "Rings",
      ilvl: 70,
      targetMod: "Life",
      hit: false,
      recordedAt: now - 45 * day,
    });
    recordCraftOutcome({
      dbPath,
      method: "chaos",
      itemClass: "Rings",
      ilvl: 70,
      targetMod: "Life",
      hit: true,
      recordedAt: now - 2 * day,
    });

    const pruned = pruneHistoryOlderThanDays(30, { dbPath, nowMs: now });
    expect(pruned.deletedPriceObservations).toBe(1);
    expect(pruned.deletedCraftOutcomes).toBe(1);
    expect(pruned.totalDeleted).toBe(2);

    const remainingPrices = queryPriceHistory({
      dbPath,
      league: "Conquerors of Wraeclast",
      itemKey: "currency:chaos",
    });
    expect(remainingPrices.count).toBe(1);
    expect(remainingPrices.observations[0]?.listingId).toBe("new-price");

    const remainingCrafts = queryEmpiricalHitRate({
      dbPath,
      method: "chaos",
      itemClass: "Rings",
      targetMod: "Life",
    });
    expect(remainingCrafts.attempts).toBe(1);
    expect(remainingCrafts.hits).toBe(1);

    expect(() => pruneHistoryOlderThanDays(-1, { dbPath })).toThrow(RangeError);
  });
});
