import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

interface ShareItem {
  name: string;
  uniqueInstalls: number;
  sharePct: number;
}

interface PricingBenchmark {
  baseType: string;
  ilvlBand: string;
  rarity: string;
  sampleCount: number;
  uniqueInstalls: number;
  medianLiveDiv: number;
  p25LiveDiv: number;
  p75LiveDiv: number;
  medianCalibrationRatio: number | null;
}

interface CommunityAggregates {
  schemaVersion: number;
  generatedDate: string;
  windowDays: number;
  minK: number;
  totalUniqueInstalls: number;
  meta: {
    ascendancies: ShareItem[];
    mainSkills: ShareItem[];
    supportGems: ShareItem[];
    uniques: ShareItem[];
    levelBands: ShareItem[];
  };
  pricing: {
    benchmarks: PricingBenchmark[];
    saleCalibration: {
      overall: {
        sampleCount: number;
        uniqueInstalls: number;
        within_20pct_rate: number;
        predictedToActualRatio: number;
      } | null;
      buckets: Array<{
        itemClass: string;
        ilvlBand: string;
        sampleCount: number;
        uniqueInstalls: number;
        within_20pct_rate: number;
        predictedToActualRatio: number;
      }>;
    };
  };
  crafting: {
    topBases: Array<{ base: string; uniqueInstalls: number; count: number }>;
    unreachableReasons: Array<{ reason: string; uniqueInstalls: number; count: number }>;
    expectedCostBands: Array<{ band: string; uniqueInstalls: number; count: number }>;
    empiricalCraftWeights: Array<{
      itemClass: string;
      ilvlBand: string;
      lever: string;
      targetFamily: string;
      distinctInstalls: number;
      totalTrials: number;
      hits: number;
      hitRate: number;
      avgPredictedHitRate?: number;
      hitRateDelta?: number;
    }>;
  };
  clients: ShareItem[];
}

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const NOW_MS = Date.parse("2026-12-17T12:00:00.000Z");
const NOW_ISO = "2026-12-17T11:00:00.000Z";

function makeBuildEvent(installId: string, overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 1,
    kind: "tool_outcome",
    timestamp: NOW_ISO,
    installId,
    exileMcpVersion: "0.1.0-alpha.33",
    patch: "1.0.0c",
    payload: {
      tool: "poe2_pob_audit",
      ok: true,
      latencyMs: 25,
      env: { clientName: "claude-code", clientVersion: "2.1.0" },
      summary: {
        ascendancy: "Deadeye",
        mainSkill: "Lightning Arrow",
        supportGems: ["Martial Tempo", "Primal Armament"],
        equippedUniques: ["Thief's Torment"],
        levelBand: "90-94",
        ...overrides,
      },
    },
  };
}

describe("k-anonymized community aggregate builder & ingest scrubbing", () => {
  it("suppresses all buckets and sets totalUniqueInstalls=0 when fewer than k=5 distinct installs exist", async () => {
    const mod = (await import("../../scripts/build-community-aggregates.mjs")) as {
      buildCommunityAggregates: (events: unknown[], opts?: { days?: number; minK?: number; nowMs?: number }) => CommunityAggregates;
    };

    // 4 distinct installs -> completely suppressed
    const fourInstalls = [
      makeBuildEvent("install-aaa-1"),
      makeBuildEvent("install-aaa-2"),
      makeBuildEvent("install-aaa-3"),
      makeBuildEvent("install-aaa-4"),
    ];
    const res4 = mod.buildCommunityAggregates(fourInstalls, { minK: 5, nowMs: NOW_MS });
    expect(res4.schemaVersion).toBe(1);
    expect(res4.generatedDate).toBe("2026-12-17");
    expect(res4.minK).toBe(5);
    expect(res4.totalUniqueInstalls).toBe(0);
    expect(res4.meta.ascendancies).toEqual([]);
    expect(res4.meta.mainSkills).toEqual([]);
    expect(res4.meta.supportGems).toEqual([]);
    expect(res4.meta.uniques).toEqual([]);
    expect(res4.meta.levelBands).toEqual([]);
    expect(res4.pricing.benchmarks).toEqual([]);
    expect(res4.crafting.topBases).toEqual([]);
    expect(res4.crafting.unreachableReasons).toEqual([]);
    expect(res4.crafting.expectedCostBands).toEqual([]);
    expect(res4.clients).toEqual([]);

    // 10 events from 1 install -> counts as 1, NOT 10 -> suppressed
    const tenFromOne = Array.from({ length: 10 }, () => makeBuildEvent("install-solo-spammer"));
    const res10 = mod.buildCommunityAggregates(tenFromOne, { minK: 5, nowMs: NOW_MS });
    expect(res10.totalUniqueInstalls).toBe(0);
    expect(res10.meta.ascendancies).toEqual([]);
    expect(res10.clients).toEqual([]);
  });

  it("emits buckets at >= 5 distinct installs with exact sharePct and drops smaller/single-install buckets", async () => {
    const mod = (await import("../../scripts/build-community-aggregates.mjs")) as {
      buildCommunityAggregates: (events: unknown[], opts?: { days?: number; minK?: number; nowMs?: number }) => CommunityAggregates;
    };

    const installIds = [
      "id-unique-0001",
      "id-unique-0002",
      "id-unique-0003",
      "id-unique-0004",
      "id-unique-0005",
      "id-unique-0006",
      "id-unique-0007",
      "id-unique-0008",
      "id-unique-0009",
      "id-unique-0010",
    ];

    const events = [
      // 5 distinct installs for Deadeye + Lightning Arrow
      ...installIds.slice(0, 5).map((id) => makeBuildEvent(id)),
      // Extra duplicate events from id-unique-0001 should NOT inflate uniqueInstalls
      ...Array.from({ length: 10 }, () => makeBuildEvent(installIds[0]!)),
      // 5 distinct installs for Stormweaver + Spark
      ...installIds.slice(5, 10).map((id) =>
        makeBuildEvent(id, {
          ascendancy: "Stormweaver",
          mainSkill: "Spark",
          supportGems: ["Spell Echo", "Controlled Destruction"],
          equippedUniques: ["Everlasting Gaze"],
          levelBand: "95-99",
        }),
      ),
      // 10 events from a single install with a rare ascendancy -> MUST be suppressed
      ...Array.from({ length: 10 }, () =>
        makeBuildEvent("id-rare-one-install", {
          ascendancy: "RareSingleInstallAscendancy",
          mainSkill: "RareSingleSkill",
          supportGems: ["RareSingleGem"],
          equippedUniques: ["RareSingleUnique"],
          levelBand: "100",
        }),
      ),
      // Crafting events: 5 distinct installs on Breach Ring (one install runs it 4 times -> count=8, uniqueInstalls=5)
      ...installIds.slice(0, 5).map((id) => ({
        schemaVersion: 1,
        kind: "tool_outcome",
        timestamp: NOW_ISO,
        installId: id,
        exileMcpVersion: "0.1.0-alpha.33",
        patch: "1.0.0c",
        payload: {
          tool: "poe2_craft_plan",
          ok: true,
          latencyMs: 15,
          env: { clientName: "claude-code" },
          summary: {
            base: "Breach Ring",
            expectedCostBand: "1-5div",
            unreachableReason: "ilvl_too_low_for_t1_life",
          },
        },
      })),
      ...Array.from({ length: 3 }, () => ({
        schemaVersion: 1,
        kind: "tool_outcome",
        timestamp: NOW_ISO,
        installId: installIds[0]!,
        exileMcpVersion: "0.1.0-alpha.33",
        patch: "1.0.0c",
        payload: {
          tool: "poe2_craft_plan",
          ok: true,
          latencyMs: 15,
          env: { clientName: "claude-code" },
          summary: {
            base: "Breach Ring",
            expectedCostBand: "1-5div",
            unreachableReason: "ilvl_too_low_for_t1_life",
          },
        },
      })),
      // Only 4 installs for Solar Amulet -> MUST be suppressed
      ...installIds.slice(0, 4).map((id) => ({
        schemaVersion: 1,
        kind: "tool_outcome",
        timestamp: NOW_ISO,
        installId: id,
        exileMcpVersion: "0.1.0-alpha.33",
        patch: "1.0.0c",
        payload: {
          tool: "poe2_craft_plan",
          ok: true,
          latencyMs: 15,
          env: { clientName: "claude-code" },
          summary: {
            base: "Solar Amulet",
            expectedCostBand: "25div+",
          },
        },
      })),
    ];

    const out = mod.buildCommunityAggregates(events, { minK: 5, nowMs: NOW_MS });
    expect(out.totalUniqueInstalls).toBe(11);
    expect(out.generatedDate).toBe("2026-12-17");

    // 5 of 11 ascendancy-reporting installs = 45.5%
    expect(out.meta.ascendancies).toEqual([
      { name: "Deadeye", uniqueInstalls: 5, sharePct: 45.5 },
      { name: "Stormweaver", uniqueInstalls: 5, sharePct: 45.5 },
    ]);
    expect(out.meta.mainSkills).toEqual([
      { name: "Lightning Arrow", uniqueInstalls: 5, sharePct: 45.5 },
      { name: "Spark", uniqueInstalls: 5, sharePct: 45.5 },
    ]);
    expect(out.meta.supportGems).toHaveLength(4);
    expect(out.meta.uniques).toEqual([
      { name: "Everlasting Gaze", uniqueInstalls: 5, sharePct: 45.5 },
      { name: "Thief's Torment", uniqueInstalls: 5, sharePct: 45.5 },
    ]);
    expect(out.meta.levelBands).toEqual([
      { name: "90-94", uniqueInstalls: 5, sharePct: 45.5 },
      { name: "95-99", uniqueInstalls: 5, sharePct: 45.5 },
    ]);

    expect(out.crafting.topBases).toEqual([{ base: "Breach Ring", uniqueInstalls: 5, count: 8 }]);
    expect(out.crafting.unreachableReasons).toEqual([
      { reason: "ilvl_too_low_for_t1_life", uniqueInstalls: 5, count: 8 },
    ]);
    expect(out.crafting.expectedCostBands).toEqual([{ band: "1-5div", uniqueInstalls: 5, count: 8 }]);

    expect(out.clients).toEqual([{ name: "claude-code", uniqueInstalls: 11, sharePct: 100 }]);

    // Verify installId strings NEVER appear anywhere in serialized output
    const serialized = JSON.stringify(out);
    for (const id of [...installIds, "id-rare-one-install"]) {
      expect(serialized).not.toContain(id);
    }
    expect(serialized).not.toContain("RareSingle");
    expect(serialized).not.toContain("Solar Amulet");
    expect(serialized).not.toContain("11:00:00");
  });

  it("computes accurate p25, median, p75, and medianCalibrationRatio for pricing benchmarks", async () => {
    const mod = (await import("../../scripts/build-community-aggregates.mjs")) as {
      buildCommunityAggregates: (events: unknown[], opts?: { days?: number; minK?: number; nowMs?: number }) => CommunityAggregates;
    };

    const liveValues = [1, 2, 3, 4, 10];
    const calRatios = [0.8, 1.0, 1.2, 1.5, 2.0];
    const events = liveValues.map((liveMidDiv, idx) => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      timestamp: NOW_ISO,
      installId: `price-install-${idx + 1}`,
      exileMcpVersion: "0.1.0-alpha.33",
      patch: "1.0.0c",
      payload: {
        tool: "poe2_price_item",
        ok: true,
        latencyMs: 50,
        summary: {
          pricingMethod: "live_comps",
          baseType: "Breach Ring",
          ilvlBand: "81-82",
          rarity: "Rare",
          liveMidDiv,
          calibrationRatio: calRatios[idx],
        },
      },
    }));

    // Add 4 installs for a second item that must be suppressed (< 5)
    for (let i = 0; i < 4; i++) {
      events.push({
        schemaVersion: 1,
        kind: "tool_outcome",
        timestamp: NOW_ISO,
        installId: `price-install-${i + 1}`,
        exileMcpVersion: "0.1.0-alpha.33",
        patch: "1.0.0c",
        payload: {
          tool: "poe2_price_item",
          ok: true,
          latencyMs: 50,
          summary: {
            pricingMethod: "live_comps",
            baseType: "Solar Amulet",
            ilvl: 83,
            rarity: "Rare",
            liveMidDiv: 12,
            calibrationRatio: 2.5,
          },
        },
      });
    }

    const out = mod.buildCommunityAggregates(events, { minK: 5, nowMs: NOW_MS });
    expect(out.pricing.benchmarks).toEqual([
      {
        baseType: "Breach Ring",
        ilvlBand: "81-82",
        rarity: "Rare",
        sampleCount: 5,
        uniqueInstalls: 5,
        medianLiveDiv: 3,
        p25LiveDiv: 2,
        p75LiveDiv: 4,
        medianCalibrationRatio: 1.2,
      },
    ]);
  });

  it("supports CLI --dir, --days, --min-k, and --out flags cleanly", () => {
    const dir = mkTmp("exile-agg-cli-");
    const outPath = path.join(dir, "out", "community.json");
    const lines = [1, 2, 3, 4, 5].map((i) =>
      JSON.stringify({
        schemaVersion: 1,
        kind: "tool_outcome",
        timestamp: NOW_ISO,
        installId: `cli-install-${i}`,
        exileMcpVersion: "0.1.0-alpha.33",
        patch: "1.0.0c",
        payload: {
          tool: "poe2_pob_audit",
          ok: true,
          latencyMs: 10,
          env: { clientName: "cursor" },
          summary: { ascendancy: "Invoker" },
        },
      }),
    );
    fs.writeFileSync(path.join(dir, "events-2026-12-17.jsonl"), `${lines.join("\n")}\n`, "utf8");

    execFileSync(
      process.execPath,
      ["scripts/build-community-aggregates.mjs", "--dir", dir, "--days", "0", "--min-k", "5", "--out", outPath],
      { cwd: path.resolve(__dirname, "../..") },
    );

    const written = JSON.parse(fs.readFileSync(outPath, "utf8")) as CommunityAggregates;
    expect(written.windowDays).toBe(0);
    expect(written.minK).toBe(5);
    expect(written.totalUniqueInstalls).toBe(5);
    expect(written.meta.ascendancies).toEqual([{ name: "Invoker", uniqueInstalls: 5, sharePct: 100 }]);
    expect(written.clients).toEqual([{ name: "cursor", uniqueInstalls: 5, sharePct: 100 }]);
    expect(JSON.stringify(written)).not.toContain("cli-install-");
  });

  it("strips forbidden secret and PII keys recursively inside ingest-server.mjs", async () => {
    const dataDir = mkTmp("exile-ingest-scrub-");
    const mod = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      createTelemetryIngestServer: (opts: { dataDir: string; maxPerMinute?: number }) => import("node:http").Server;
    };
    const server = mod.createTelemetryIngestServer({ dataDir, maxPerMinute: 20 });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/v1/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "tool_outcome",
          installId: "00000000-0000-4000-8000-000000000009",
          exileMcpVersion: "0.1.0-alpha.33",
          patch: "1.0.0c",
          payload: {
            tool: "poe2_price_item",
            ok: true,
            poesessid: "secret-session-val",
            cookie: "POESESSID=abc",
            authorization: "Bearer xyz",
            token: "tok_123",
            password: "pw",
            secret: "shh",
            email: "alice@example.com",
            accountName: "SecretGGGAccount",
            characterName: "SecretCharName",
            seller: "SellerHandle",
            whisper: "@SellerHandle Hi",
            filter_text: "Show\n BaseType == \"Mirror\"",
            item_text: "Rarity: Rare\nSecret Rare",
            code_or_xml: "<PathOfBuilding/>",
            nested: {
              safeKey: "kept",
              TOKEN: "nested-token",
              arr: [{ seller: "nested-seller", ok: true }],
            },
          },
        }),
      });
      expect(res.status).toBe(202);

      const files = fs.readdirSync(dataDir).filter((f) => f.endsWith(".jsonl"));
      expect(files).toHaveLength(1);
      const rawLine = fs.readFileSync(path.join(dataDir, files[0]!), "utf8");
      for (const forbidden of [
        "secret-session-val",
        "POESESSID=abc",
        "Bearer xyz",
        "tok_123",
        "alice@example.com",
        "SecretGGGAccount",
        "SecretCharName",
        "SellerHandle",
        "PathOfBuilding",
        "nested-token",
        "nested-seller",
      ]) {
        expect(rawLine).not.toContain(forbidden);
      }
      const parsed = JSON.parse(rawLine.trim()) as {
        payload: {
          tool: string;
          nested: { safeKey: string; arr: Array<{ ok: boolean; seller?: string }> };
        };
      };
      expect(parsed.payload.tool).toBe("poe2_price_item");
      expect(parsed.payload.nested.safeKey).toBe("kept");
      expect(parsed.payload.nested.arr[0]).toEqual({ ok: true });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("skips internal events and drops labels containing Bearer, token=, or api_key", async () => {
    const mod = (await import("../../scripts/build-community-aggregates.mjs")) as {
      buildCommunityAggregates: (events: unknown[], opts?: { days?: number; minK?: number; nowMs?: number }) => CommunityAggregates;
    };

    const events = [
      ...Array.from({ length: 5 }, (_, i) => makeBuildEvent(`pub-${i + 1}`, { ascendancy: "Deadeye" })),
      makeBuildEvent("internal-owner-1", { ascendancy: "OwnerOnly" }),
      ...Array.from({ length: 5 }, (_, i) => makeBuildEvent(`tok-a-${i}`, { mainSkill: "Bearer secret12345" })),
      ...Array.from({ length: 5 }, (_, i) => makeBuildEvent(`tok-b-${i}`, { mainSkill: "foo token=abc123" })),
      ...Array.from({ length: 5 }, (_, i) => makeBuildEvent(`tok-c-${i}`, { mainSkill: "my_api_key_val" })),
    ];
    (events[5] as Record<string, unknown>).internal = true;

    const out = mod.buildCommunityAggregates(events, { minK: 5, nowMs: NOW_MS });
    expect(JSON.stringify(out)).not.toContain("OwnerOnly");
    expect(JSON.stringify(out)).not.toContain("Bearer");
    expect(JSON.stringify(out)).not.toContain("token=");
    expect(JSON.stringify(out)).not.toContain("api_key");
    expect(out.meta.ascendancies).toEqual([{ name: "Deadeye", uniqueInstalls: 20, sharePct: 100 }]);
    expect(out.meta.mainSkills).toEqual([{ name: "Lightning Arrow", uniqueInstalls: 5, sharePct: 100 }]);
  });

  it("aggregates sale_report calibration, craft_outcome predicted-vs-actual, and normalized client names", async () => {
    const mod = (await import("../../scripts/build-community-aggregates.mjs")) as {
      buildCommunityAggregates: (events: unknown[], opts?: { days?: number; minK?: number; nowMs?: number }) => CommunityAggregates;
    };

    const ratios = [0.5, 0.9, 1.0, 1.1, 2.0]; // 3/5 within [0.8, 1.2] = 0.6, median = 1.0
    const saleEvents = ratios.map((r, i) => ({
      schemaVersion: 1,
      kind: "sale_report",
      timestamp: NOW_ISO,
      installId: `sale-inst-${i + 1}`,
      exileMcpVersion: "0.2.2",
      patch: "1.0.0c",
      payload: {
        itemClass: "Rings",
        ilvl: 82,
        soldPriceEx: 100,
        estimatedMinEx: Math.round(r * 90),
        estimatedMaxEx: Math.round(r * 110),
      },
    }));

    // 4 installs on Amulets -> MUST be suppressed
    const suppressedSales = [1, 2, 3, 4].map((i) => ({
      schemaVersion: 1,
      kind: "sale_report",
      timestamp: NOW_ISO,
      installId: `sale-inst-${i}`,
      exileMcpVersion: "0.2.2",
      patch: "1.0.0c",
      payload: {
        itemClass: "Amulets",
        ilvl: 83,
        soldPriceEx: 200,
        estimatedMinEx: 190,
        estimatedMaxEx: 210,
      },
    }));

    // 50 craft_outcome trials across 5 installs with predictedHitProbBand="20-50%" (midpoint 0.35), 20 hits (0.40)
    const craftEvents = Array.from({ length: 50 }, (_, i) => ({
      schemaVersion: 1,
      kind: "craft_outcome",
      timestamp: NOW_ISO,
      installId: `craft-inst-${(i % 5) + 1}`,
      exileMcpVersion: "0.2.2",
      patch: "1.0.0c",
      payload: {
        itemClass: "Rings",
        ilvlBand: "81-82",
        lever: "chaos",
        targetFamily: "life",
        hit: i < 20,
        predictedHitProbBand: "20-50%",
      },
    }));

    // Normalized client names across 10 installs
    const clientEvents = [
      ...["Claude Code/2.1.0", "claude_code", "claudecode", "claude code", "claude-code"].map((name, i) =>
        makeBuildEvent(`cl-cc-${i}`, { ascendancy: "Deadeye" }),
      ),
      ...["VS Code", "vs-code", "visual studio code", "vscode", "vscode/1.98"].map((name, i) =>
        makeBuildEvent(`cl-vs-${i}`, { ascendancy: "Deadeye" }),
      ),
    ];
    ["Claude Code/2.1.0", "claude_code", "claudecode", "claude code", "claude-code"].forEach((name, i) => {
      ((clientEvents[i]!.payload as Record<string, unknown>).env as Record<string, unknown>).clientName = name;
    });
    ["VS Code", "vs-code", "visual studio code", "vscode", "vscode/1.98"].forEach((name, i) => {
      ((clientEvents[i + 5]!.payload as Record<string, unknown>).env as Record<string, unknown>).clientName = name;
    });

    const out = mod.buildCommunityAggregates([...saleEvents, ...suppressedSales, ...craftEvents, ...clientEvents], {
      minK: 5,
      nowMs: NOW_MS,
    });

    expect(out.pricing.saleCalibration.overall).toEqual({
      sampleCount: 9,
      uniqueInstalls: 5,
      within_20pct_rate: 0.7778, // 3/5 on Rings + 4/4 on Amulets
      predictedToActualRatio: 1,
    });
    expect(out.pricing.saleCalibration.buckets).toEqual([
      {
        itemClass: "Rings",
        ilvlBand: "81-82",
        sampleCount: 5,
        uniqueInstalls: 5,
        within_20pct_rate: 0.6,
        predictedToActualRatio: 1,
      },
    ]);
    expect(out.crafting.empiricalCraftWeights).toEqual([
      {
        itemClass: "Rings",
        ilvlBand: "81-82",
        lever: "chaos",
        targetFamily: "life",
        distinctInstalls: 5,
        totalTrials: 50,
        hits: 20,
        hitRate: 0.4,
        avgPredictedHitRate: 0.35,
        hitRateDelta: 0.05,
      },
    ]);
    expect(out.clients).toEqual([
      { name: "claude-code", uniqueInstalls: 5, sharePct: 50 },
      { name: "vscode", uniqueInstalls: 5, sharePct: 50 },
    ]);
  });

  it("serves cached GET/HEAD /v1/community.json and accepts overlay_action in ingest-server.mjs", async () => {
    const dataDir = mkTmp("exile-ingest-comm-");
    const mod = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      createTelemetryIngestServer: (opts: {
        dataDir: string;
        maxPerMinute?: number;
        communityCacheMs?: number;
        nowFn?: () => number;
        buildCommunityAggregates?: (events: unknown[], opts?: unknown) => unknown;
      }) => import("node:http").Server;
    };

    let nowMs = NOW_MS;
    let buildCalls = 0;
    const server = mod.createTelemetryIngestServer({
      dataDir,
      maxPerMinute: 50,
      communityCacheMs: 3_600_000,
      nowFn: () => nowMs,
      buildCommunityAggregates: (events: unknown[]) => {
        buildCalls += 1;
        const arr = events as Array<{ installId?: string }>;
        const distinct = new Set(arr.map((e) => e.installId).filter(Boolean)).size;
        return {
          schemaVersion: 1,
          generatedDate: new Date(nowMs).toISOString().slice(0, 10),
          windowDays: 30,
          minK: 5,
          totalUniqueInstalls: distinct >= 5 ? distinct : 0,
          meta: { ascendancies: [], mainSkills: [], supportGems: [], uniques: [], levelBands: [] },
          pricing: { benchmarks: [], saleCalibration: { overall: null, buckets: [] } },
          crafting: { topBases: [], unreachableReasons: [], expectedCostBands: [], empiricalCraftWeights: [] },
          clients: [],
        };
      },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Accept overlay_action events
      for (let i = 0; i < 5; i++) {
        const postRes = await fetch(`${base}/v1/events`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            schemaVersion: 1,
            kind: "overlay_action",
            installId: `00000000-0000-4000-8000-00000000000${i}`,
            exileMcpVersion: "0.2.2",
            patch: "1.0.0c",
            payload: { action: "price_check", mode: "local", hasBuildLoaded: true },
          }),
        });
        expect(postRes.status).toBe(202);
      }

      const headRes = await fetch(`${base}/v1/community.json`, { method: "HEAD" });
      expect(headRes.status).toBe(200);
      expect(headRes.headers.get("cache-control")).toBe("public, max-age=3600");
      expect(buildCalls).toBe(0);

      const r1 = await fetch(`${base}/v1/community.json`);
      expect(r1.status).toBe(200);
      expect(r1.headers.get("cache-control")).toBe("public, max-age=3600");
      const j1 = (await r1.json()) as CommunityAggregates;
      expect(j1.schemaVersion).toBe(1);
      expect(j1.minK).toBe(5);
      expect(j1.totalUniqueInstalls).toBe(5);
      expect(JSON.stringify(j1)).not.toContain("00000000-0000-4000-8000-");
      expect(buildCalls).toBe(1);

      // Inside 1h TTL -> served from cache
      nowMs += 30 * 60 * 1000;
      const r2 = await fetch(`${base}/v1/community.json`);
      expect(r2.status).toBe(200);
      expect(buildCalls).toBe(1);

      // Past 1h TTL -> recomputed
      nowMs += 31 * 60 * 1000;
      const r3 = await fetch(`${base}/v1/community.json`);
      expect(r3.status).toBe(200);
      expect(buildCalls).toBe(2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("mirrors ingested JSONL events into a WAL-mode SQLite index with (kind, ts, install_id) index", async () => {
    const dataDir = mkTmp("exile-ingest-sqlite-");
    const mod = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      TELEMETRY_INDEX_FILENAME: string;
      createTelemetryIngestServer: (opts: {
        dataDir: string;
        maxPerMinute?: number;
        communityCacheMs?: number;
        nowFn?: () => number;
        buildCommunityAggregates?: (events: unknown[], opts?: unknown) => unknown;
      }) => import("node:http").Server;
    };

    let sawEventsFromIndex = 0;
    const server = mod.createTelemetryIngestServer({
      dataDir,
      maxPerMinute: 50,
      communityCacheMs: 0,
      buildCommunityAggregates: (events: unknown[]) => {
        sawEventsFromIndex = events.length;
        return {
          schemaVersion: 1,
          generatedDate: "2026-12-17",
          windowDays: 30,
          minK: 5,
          totalUniqueInstalls: 0,
          meta: { ascendancies: [], mainSkills: [], supportGems: [], uniques: [], levelBands: [] },
          pricing: { benchmarks: [], saleCalibration: { overall: null, buckets: [] } },
          crafting: { topBases: [], unreachableReasons: [], expectedCostBands: [], empiricalCraftWeights: [] },
          clients: [],
        };
      },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`${base}/v1/events`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            schemaVersion: 1,
            kind: "tool_outcome",
            installId: `00000000-0000-4000-8000-00000000010${i}`,
            exileMcpVersion: "0.2.2",
            patch: "1.0.0c",
            payload: { tool: "poe2_price_item", ok: true, secret: "must-be-stripped" },
          }),
        });
        expect(res.status).toBe(202);
      }

      // JSONL append remains intact
      const jsonlFiles = fs.readdirSync(dataDir).filter((f) => f.endsWith(".jsonl"));
      expect(jsonlFiles).toHaveLength(1);
      const jsonlLines = fs.readFileSync(path.join(dataDir, jsonlFiles[0]!), "utf8").trim().split("\n");
      expect(jsonlLines).toHaveLength(3);

      // GET /v1/community.json queries the SQLite index seamlessly
      const commRes = await fetch(`${base}/v1/community.json`);
      expect(commRes.status).toBe(200);
      expect(sawEventsFromIndex).toBe(3);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    const dbPath = path.join(dataDir, mod.TELEMETRY_INDEX_FILENAME);
    expect(fs.existsSync(dbPath)).toBe(true);
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const modeRow = db.prepare("PRAGMA journal_mode").get() as { journal_mode: string };
      expect(modeRow.journal_mode.toLowerCase()).toBe("wal");

      const indexes = db.prepare("PRAGMA index_list('telemetry_events')").all() as Array<{ name: string }>;
      expect(indexes.some((idx) => idx.name === "idx_telemetry_events_kind_ts_install")).toBe(true);

      const rows = db.prepare("SELECT kind, event_json FROM telemetry_events").all() as Array<{
        kind: string;
        event_json: string;
      }>;
      expect(rows).toHaveLength(3);
      expect(rows.every((r) => r.kind === "tool_outcome" && !r.event_json.includes("must-be-stripped"))).toBe(true);
    } finally {
      db.close();
    }
  });
});
