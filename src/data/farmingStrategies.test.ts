import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { rankFarmingStrategies } from "../economy/strategies.js";
import {
  clearBundledFarmingCache,
  FarmingStrategyStore,
  loadBundledFarmingPack,
  removeCustomFarmingStrategy,
  saveCustomFarmingStrategy,
  searchIndexedFarmingStrategies,
} from "./farmingStrategies.js";

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "exile-mcp-farming-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearBundledFarmingCache();
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("farming strategies database (data/farming-1.0.json)", () => {
  it("loads valid, unique, glossary-clean PoE 2 1.0 farming strategies with zero removed items", () => {
    const pack = loadBundledFarmingPack();
    expect(pack.schemaVersion).toBe(1);
    expect(pack.patch).toBe("1.0.0");
    expect(pack.strategies.length).toBeGreaterThanOrEqual(15);

    const ids = new Set<string>();
    const forbiddenRe = /\b(Omen of Corruption|Omen of Recombination|Orb of Alteration|Orb of Scouring|Orb of Regret|Chromatic Orb|Blessed Orb|Crafting Bench)\b/i;

    for (const s of pack.strategies) {
      expect(ids.has(s.id), `duplicate strategy id: ${s.id}`).toBe(false);
      ids.add(s.id);
      expect(["league_start", "mid", "endgame"]).toContain(s.stage);
      expect(["low", "mid", "high"]).toContain(s.budget);
      expect(["confirmed_1_0", "community_sample", "community_estimate"]).toContain(s.provenance);
      expect(s.mechanics.length).toBeGreaterThan(0);
      expect(s.summary.length).toBeGreaterThan(10);
      if (s.url) expect(s.url).toMatch(/^https:\/\//);

      const copy = [
        s.title,
        s.summary,
        s.estDivPerHour,
        s.entryCost ?? "",
        ...s.profitDrivers,
        ...s.requirements,
        ...s.tips,
        ...s.warnings,
      ].join("\n");
      const check = checkPoe2Copy(copy);
      expect(check, `glossary issue in ${s.id}: ${JSON.stringify(check.issues)}`).toEqual({ ok: true, issues: [] });
      expect(copy, `removed 1.0 item in ${s.id}`).not.toMatch(forbiddenRe);
    }

    expect(pack.antiRecommendations.length).toBeGreaterThanOrEqual(2);
    for (const anti of pack.antiRecommendations) {
      expect(checkPoe2Copy(`${anti.name}\n${anti.observedEstDivPerHour}\n${anti.reason}`)).toEqual({
        ok: true,
        issues: [],
      });
    }
  });

  it("filters and ranks strategies by stage, budget, mechanic, source, and freeform query", () => {
    const starterLow = searchIndexedFarmingStrategies({ stage: "day1_3", budget: "low" });
    expect(starterLow.length).toBeGreaterThanOrEqual(3);
    expect(starterLow.every((s) => s.stage === "league_start" && s.budget === "low")).toBe(true);

    const abyss = searchIndexedFarmingStrategies({ mechanic: "abyss" });
    expect(abyss.length).toBeGreaterThanOrEqual(2);

    const maxroll = searchIndexedFarmingStrategies({ source: "maxroll" });
    expect(maxroll.length).toBeGreaterThanOrEqual(7);

    // Ordered highest estDivPerHourHigh first
    const all = searchIndexedFarmingStrategies();
    const highs = all.map((s) => s.estDivPerHourHigh ?? -1);
    for (let i = 1; i < highs.length; i++) {
      expect(highs[i - 1]!).toBeGreaterThanOrEqual(highs[i]!);
    }

    const qMatch = searchIndexedFarmingStrategies({ query: "sekhemas barya" });
    expect(qMatch[0]?.id).toBe("trial-of-sekhemas-barya-zarokh");
  });

  it("supports saving and removing custom user farming strategies", () => {
    const dir = makeTempDir();
    const customPath = join(dir, "farming-custom.json");
    const customEntry = {
      id: "my-custom-breach",
      title: "Custom Breach Test",
      creator: "tester",
      source: "curated" as const,
      url: "https://example.com/breach",
      videoUrl: null,
      patch: "1.0.0",
      provenance: "community_estimate" as const,
      stage: "endgame" as const,
      budget: "high" as const,
      atlasPointsNeeded: 75,
      master: "Jado",
      biomes: ["Cities"],
      mechanics: ["Breach"],
      bestBuilds: ["Deadeye"],
      estDivPerHour: "99 div/hr",
      estDivPerHourLow: 99,
      estDivPerHourHigh: 99,
      entryCost: "High",
      profitDrivers: ["Catalysts"],
      requirements: ["75 points"],
      tips: ["Run fast"],
      warnings: [],
      tags: ["custom"],
      summary: "Custom test strategy.",
      updatedAt: "2026-12-25T00:00:00Z",
    };

    const saved = saveCustomFarmingStrategy(customEntry, { customPath });
    expect(saved.saved).toBe(true);
    expect(saved.totalCustomStrategies).toBe(1);

    const pack = loadBundledFarmingPack(undefined, customPath);
    expect(pack.strategies.some((s) => s.id === "my-custom-breach")).toBe(true);

    const removed = removeCustomFarmingStrategy("my-custom-breach", { customPath });
    expect(removed.removed).toBe(true);
  });

  it("round-trips strategies and metadata in FarmingStrategyStore (node:sqlite)", () => {
    const dir = makeTempDir();
    const dbPath = join(dir, "farming.sqlite");
    const pack = loadBundledFarmingPack();
    const store = new FarmingStrategyStore(dbPath);
    try {
      const records = pack.strategies.map((s) => ({
        ...s,
        league: "Conquerors of Wraeclast",
        snapshotName: "curated_farming_1.0",
      }));
      expect(store.upsertMany(records)).toBe(records.length);
      store.setMeta("league", "Conquerors of Wraeclast");
      expect(store.getMeta("league")).toBe("Conquerors of Wraeclast");

      const stats = store.stats();
      expect(stats.count).toBe(records.length);
      expect(stats.sources["curated_farming_1.0"]).toBe(records.length);

      const top = store.search({ stage: "endgame", budget: "high", limit: 3 });
      expect(top).toHaveLength(3);
      expect((top[0]?.estDivPerHourHigh ?? 0)).toBeGreaterThanOrEqual(top[1]?.estDivPerHourHigh ?? 0);
    } finally {
      store.close();
    }
  });

  it("wires the curated database into rankFarmingStrategies with backwards-compatible fields", () => {
    const res = rankFarmingStrategies({ stage: "week1_2", budget: "medium" });
    expect(res.databaseCount).toBeGreaterThanOrEqual(15);
    expect(res.strategies.length).toBeGreaterThanOrEqual(2);
    expect(res.antiRecommendations.length).toBeGreaterThanOrEqual(2);
    for (const s of res.strategies) {
      expect(s.stage).toBe("mid");
      expect(s.budget).toBe("mid");
      expect(typeof s.name).toBe("string");
      expect(typeof s.estDivPerHour).toBe("string");
      expect(typeof s.summary).toBe("string");
      expect(Array.isArray(s.mechanics)).toBe(true);
    }
  });
});
