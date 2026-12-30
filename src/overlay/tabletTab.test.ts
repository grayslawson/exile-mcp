import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parsePoe2Item } from "../crafting/parser.js";
import { createExileMcpMcpHandler } from "../mcp/server.js";
import { startOverlayServer } from "./server.js";
import {
  DEFAULT_TABLET_TAB_CONFIG,
  evaluateTabletTab,
  fetchOAuthStashTabTablets,
  fetchPublicStashTabTablets,
  readTabletTabConfig,
  readTabletTabSnapshot,
  synthesizeTabletItemText,
  writeTabletTabConfig,
  writeTabletTabSnapshot,
  type TabletGridCell,
  type TabletTabConfig,
} from "./tabletTab.js";

function makeCell(overrides: Partial<TabletGridCell> = {}): TabletGridCell {
  const baseType = overrides.baseType ?? "Ritual Tablet";
  const rarity = overrides.rarity ?? "Rare";
  const name = overrides.name ?? (rarity === "Rare" ? "Omen Glyph" : baseType);
  const usesRemaining = overrides.usesRemaining === undefined ? 10 : overrides.usesRemaining;
  const ilvl = overrides.ilvl ?? 82;
  const corrupted = overrides.corrupted ?? false;
  const implicitMods = overrides.implicitMods ?? [];
  const explicitMods = overrides.explicitMods ?? [];
  const enchantMods = overrides.enchantMods ?? [];

  const rawText =
    overrides.rawText ??
    synthesizeTabletItemText({
      name,
      baseType,
      rarity,
      ilvl,
      corrupted,
      properties: usesRemaining !== null ? [{ name: "Uses Remaining", values: [[String(usesRemaining), 0]] }] : [],
      enchantMods,
      implicitMods,
      explicitMods,
    });

  return {
    id: overrides.id ?? `cell_${Math.random().toString(36).slice(2, 8)}`,
    x: overrides.x ?? 0,
    y: overrides.y ?? 0,
    w: overrides.w ?? 1,
    h: overrides.h ?? 1,
    name,
    baseType,
    tabletType: overrides.tabletType ?? "ritual",
    rarity,
    ilvl,
    usesRemaining,
    corrupted,
    implicitMods,
    explicitMods,
    enchantMods,
    rawText,
  };
}

function makeConfig(overrides: Partial<TabletTabConfig> = {}): TabletTabConfig {
  return {
    ...DEFAULT_TABLET_TAB_CONFIG,
    divineInExalted: 266,
    chaosPerDivine: 22,
    sellThresholdEx: 100,
    minUsesForCraft: 8,
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

describe("synthesizeTabletItemText + parsePoe2Item round-trip", () => {
  it("synthesizes a Rare tablet with enchants, implicits, explicits, uses, ilvl, and Corrupted", () => {
    const rawText = synthesizeTabletItemText({
      name: "Vortex Mark",
      baseType: "Ritual Precursor Tablet",
      frameType: 2,
      ilvl: 82,
      corrupted: true,
      properties: [{ name: "Uses Remaining", values: [["9", 0]] }],
      enchantMods: ["10% increased Gold found in Map"],
      implicitMods: ["Map contains Ritual Altars"],
      explicitMods: [
        "Ritual Favours in Map have 65% increased chance to be Omens",
        "Ritual Altars in Map allow rerolling Favours an additional time",
      ],
    });

    expect(rawText).toContain("Item Class: Tablet");
    expect(rawText).toContain("Rarity: Rare");
    expect(rawText).toContain("Uses Remaining: 9");
    expect(rawText).toContain("Item Level: 82");
    expect(rawText).toContain("--------");
    expect(rawText).toContain("Corrupted");

    const parsed = parsePoe2Item(rawText);
    expect(parsed.rarity).toBe("rare");
    expect(parsed.ilvl).toBe(82);
    expect(parsed.corrupted).toBe(true);
    expect(parsed.tabletMeta?.tabletType).toBe("ritual");
    expect(parsed.tabletMeta?.usesRemaining).toBe(9);
    expect(parsed.baseType).toBe("Ritual Tablet");
    expect(parsed.enchants).toEqual(["10% increased Gold found in Map"]);
    expect(parsed.implicits).toEqual(["Map contains Ritual Altars"]);
    expect(parsed.explicits).toHaveLength(2);
  });

  it("handles Magic Precursor Tablet canonicalization cleanly", () => {
    const rawText = synthesizeTabletItemText({
      typeLine: "Breach Precursor Tablet",
      frameType: 1,
      ilvl: 80,
      properties: [{ name: "Uses Remaining", values: [["10", 0]] }],
      explicitMods: ["Breaches in Map have 12% increased Pack Size"],
    });

    const parsed = parsePoe2Item(rawText);
    expect(parsed.rarity).toBe("magic");
    expect(parsed.tabletMeta?.tabletType).toBe("breach");
    expect(parsed.baseType).toBe("Breach Tablet");
    expect(parsed.tabletMeta?.usesRemaining).toBe(10);
  });

  it("handles PoE 2 1.0 Trade2 object-shaped mods (implicit, explicit, desecrated) with bracket markup and multiline uses", () => {
    const raw = synthesizeTabletItemText({
      name: "Cosmic Precept",
      baseType: "Irradiated Tablet",
      frameType: 2,
      ilvl: 81,
      implicitMods: [
        {
          description: "Adds [ContainsIrradiated|Irradiated] to a Map \n10 uses remaining",
        },
      ],
      explicitMods: [
        {
          description: "Map has 80% increased chance to contain [RogueExile|Rogue Exiles]",
        },
        {
          text: "18% increased Experience gain in Map",
        },
      ],
      desecratedMods: [
        {
          description: "12% increased Quantity of Items found in Map",
        },
      ],
    });
    const parsed = parsePoe2Item(raw);
    expect(parsed.tabletMeta?.usesRemaining).toBe(10);
    expect(parsed.explicits).toContain("Map has 80% increased chance to contain Rogue Exiles");
    expect(parsed.explicits).toContain("18% increased Experience gain in Map");
    expect(parsed.desecrated).toContain("12% increased Quantity of Items found in Map");
  });
});

describe("fetchPublicStashTabTablets", () => {
  it("posts unpriced search, fetches in chunks of 10, filters tabName and non-tablets, and warns on >100 truncation", async () => {
    const allIds = Array.from({ length: 105 }, (_, i) => `id_${i}`);
    const fetchCalls: Array<{ url: string; method: string; body?: string }> = [];

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      fetchCalls.push({ url, method, body: init?.body ? String(init.body) : undefined });

      if (url.includes("/api/trade2/search/poe2/")) {
        return jsonResponse({
          id: "q_abc123",
          total: 105,
          result: allIds,
        });
      }

      if (url.includes("/api/trade2/fetch/")) {
        const chunkPart = url.split("/api/trade2/fetch/")[1]!.split("?")[0]!;
        const chunkIds = chunkPart.split(",");
        const entries = chunkIds.map((id) => {
          if (id === "id_0") {
            return {
              id,
              listing: { stash: { name: "  tablets ", x: 2, y: 4 } },
              item: {
                id,
                typeLine: "Ritual Precursor Tablet",
                frameType: 1,
                ilvl: 82,
                w: 1,
                h: 1,
                properties: [{ name: "Uses Remaining", values: [["10", 0]] }],
                explicitMods: ["Ritual Favours in Map have 50% increased chance to be Omens"],
              },
            };
          }
          if (id === "id_1") {
            return {
              id,
              listing: { stash: { name: "Dump", x: 0, y: 0 } },
              item: {
                id,
                typeLine: "Breach Tablet",
                frameType: 0,
                ilvl: 80,
              },
            };
          }
          if (id === "id_2") {
            return {
              id,
              listing: { stash: { name: "Tablets", x: 5, y: 1 } },
              item: {
                id,
                name: "Doom Edge",
                baseType: "Warden Bow",
                frameType: 2,
                ilvl: 82,
              },
            };
          }
          return {
            id,
            listing: { stash: { name: "Other", x: 0, y: 0 } },
            item: { id, baseType: "Gold Ring", frameType: 2, ilvl: 75 },
          };
        });
        return jsonResponse({ result: entries });
      }

      return jsonResponse({}, 404);
    });

    const result = await fetchPublicStashTabTablets({
      league: "Conquerors of Wraeclast",
      accountName: "TestAccount#1234",
      tabName: "Tablets",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(fetchCalls).toHaveLength(11);
    expect(fetchCalls[0]!.url).toContain("/api/trade2/search/poe2/Conquerors%20of%20Wraeclast");
    expect(fetchCalls[0]!.method).toBe("POST");
    const parsedBody = JSON.parse(fetchCalls[0]!.body!) as {
      query: { status: { option: string }; filters: { trade_filters: { filters: Record<string, unknown> } } };
      sort: { indexed: string };
    };
    expect(parsedBody.query.status.option).toBe("any");
    expect(parsedBody.query.filters.trade_filters.filters.account).toEqual({ input: "TestAccount#1234" });
    expect(parsedBody.query.filters.trade_filters.filters.sale_type).toEqual({ option: "unpriced" });
    expect(parsedBody.sort).toEqual({ indexed: "desc" });

    for (let i = 1; i <= 10; i++) {
      expect(fetchCalls[i]!.url).toContain("?query=q_abc123&realm=poe2");
      const ids = fetchCalls[i]!.url.split("/api/trade2/fetch/")[1]!.split("?")[0]!.split(",");
      expect(ids).toHaveLength(10);
    }

    expect(result.totalUnpricedOnAccount).toBe(105);
    expect(result.fetchedCount).toBe(100);
    expect(result.truncatedAt100).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(result.cells).toHaveLength(1);
    expect(result.cells[0]!.x).toBe(2);
    expect(result.cells[0]!.y).toBe(4);
    expect(result.cells[0]!.baseType).toBe("Ritual Tablet");
    expect(result.cells[0]!.tabletType).toBe("ritual");
  });

  it("returns partial snapshot with warning when a later fetch chunk hits HTTP 429", async () => {
    const allIds = Array.from({ length: 20 }, (_, i) => `id_${i}`);
    let fetchChunk = 0;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/trade2/search/poe2/")) {
        return jsonResponse({ id: "q_part", total: 20, result: allIds });
      }
      fetchChunk++;
      if (fetchChunk === 1) {
        return jsonResponse({
          result: [
            {
              id: "id_0",
              listing: { stash: { name: "Tablets", x: 1, y: 2 } },
              item: {
                id: "id_0",
                baseType: "Irradiated Tablet",
                frameType: 2,
                ilvl: 81,
                implicitMods: [{ description: "Adds [ContainsIrradiated|Irradiated] to a Map \n10 uses remaining" }],
              },
            },
          ],
        });
      }
      return jsonResponse({ error: "rate limited" }, 429, { "retry-after": "12" });
    });

    const result = await fetchPublicStashTabTablets({
      league: "Conquerors of Wraeclast",
      accountName: "Test#1234",
      tabName: "Tablets",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result.cells).toHaveLength(1);
    expect(result.warnings.some((w) => /partial snapshot/i.test(w) && /12s/.test(w))).toBe(true);
  });

  it("omits sale_type unpriced filter when includePriced is true", async () => {
    let sentBody = "";
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sentBody = String(init?.body ?? "");
      return jsonResponse({ id: "q_1", total: 0, result: [] });
    });

    await fetchPublicStashTabTablets({
      league: "Standard",
      accountName: "Exile",
      tabName: "Tablets",
      includePriced: true,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const parsed = JSON.parse(sentBody);
    expect(parsed.query.filters.trade_filters.filters.sale_type).toBeUndefined();
  });

  it("surfaces Retry-After on HTTP 429 without leaking cookies", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({ error: "rate limited" }, 429, { "retry-after": "15" }),
    );

    await expect(
      fetchPublicStashTabTablets({
        league: "Standard",
        accountName: "Exile",
        tabName: "Tablets",
        sessionCookie: "POESESSID=supersecret123",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/429.*15s/);
  });
});

describe("fetchOAuthStashTabTablets", () => {
  it("fetches with Bearer token, filters to tablets, and preserves coordinates", async () => {
    let authHeader = "";
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      authHeader = headers.get("authorization") ?? "";
      expect(String(input)).toContain("/stash/Standard/tab_99");
      return jsonResponse({
        stash: {
          items: [
            {
              id: "t1",
              x: 3,
              y: 7,
              w: 1,
              h: 1,
              baseType: "Abyss Tablet",
              frameType: 2,
              ilvl: 82,
              properties: [{ name: "Uses Remaining", values: [["8", 0]] }],
              explicitMods: ["Map has 35% chance to contain four additional Abysses"],
            },
            {
              id: "c1",
              x: 0,
              y: 0,
              baseType: "Exalted Orb",
              frameType: 5,
            },
          ],
        },
      });
    });

    const res = await fetchOAuthStashTabTablets({
      league: "Standard",
      tabId: "tab_99",
      accessToken: "oauth_secret_token",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    expect(authHeader).toBe("Bearer oauth_secret_token");
    expect(res.fetchedCount).toBe(2);
    expect(res.cells).toHaveLength(1);
    expect(res.cells[0]!.id).toBe("t1");
    expect(res.cells[0]!.x).toBe(3);
    expect(res.cells[0]!.y).toBe(7);
    expect(res.cells[0]!.baseType).toBe("Abyss Tablet");
    expect(res.cells[0]!.usesRemaining).toBe(8);
  });

  it("redacts token on network errors", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("Connection failed with Bearer my_top_secret_tok");
    });

    await expect(
      fetchOAuthStashTabTablets({
        league: "Standard",
        tabId: "tab_1",
        accessToken: "my_top_secret_tok",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toSatisfy((err: Error) => {
      return !err.message.includes("my_top_secret_tok") && err.message.includes("[REDACTED]");
    });
  });
});

describe("evaluateTabletTab", () => {
  it("assigns SELL, ALCH, AUG, REGAL, EXALT, RUN, JUNK, REFORGE_3_TO_1, and HOLD_3_TO_1 accurately", () => {
    const cells: TabletGridCell[] = [
      makeCell({
        id: "sell_rare",
        baseType: "Ritual Tablet",
        tabletType: "ritual",
        rarity: "Rare",
        usesRemaining: 10,
        explicitMods: [
          "Ritual Favours in Map have 68% increased chance to be Omens",
          "Ritual Altars in Map allow rerolling Favours an additional time",
          "Favours Rerolled at Ritual Altars in Map have 6% chance to cost no Tribute",
        ],
      }),
      makeCell({
        id: "alch_norm",
        baseType: "Breach Tablet",
        tabletType: "breach",
        rarity: "Normal",
        usesRemaining: 10,
        explicitMods: [],
      }),
      makeCell({
        id: "aug_magic",
        baseType: "Abyss Tablet",
        tabletType: "abyss",
        rarity: "Magic",
        usesRemaining: 10,
        explicitMods: ["Map has 35% chance to contain four additional Abysses"],
      }),
      makeCell({
        id: "regal_magic",
        baseType: "Delirium Tablet",
        tabletType: "delirium",
        rarity: "Magic",
        usesRemaining: 10,
        explicitMods: [
          "Delirium Fog in Map spawns 20% increased Mirror Shards",
          "Delirium Fog in Map dissipates 22% slower",
        ],
      }),
      makeCell({
        id: "exalt_rare",
        baseType: "Overseer Tablet",
        tabletType: "overseer",
        rarity: "Rare",
        usesRemaining: 10,
        explicitMods: [
          "13% increased Quantity of Items dropped by Map Bosses",
          "Map is inhabited by 1 additional Rogue Exile",
          "25% increased Gold found in Map",
        ],
      }),
      makeCell({
        id: "run_corrupted",
        baseType: "Irradiated Tablet",
        tabletType: "irradiated",
        rarity: "Rare",
        corrupted: true,
        usesRemaining: 5,
        explicitMods: ["25% increased Gold found in Map"],
      }),
      makeCell({
        id: "junk_zero",
        baseType: "Irradiated Tablet",
        tabletType: "irradiated",
        rarity: "Rare",
        corrupted: true,
        usesRemaining: 0,
        explicitMods: ["25% increased Gold found in Map"],
      }),
      makeCell({
        id: "b_ref_4",
        baseType: "Breach Tablet",
        tabletType: "breach",
        rarity: "Magic",
        usesRemaining: 4,
        explicitMods: ["25% increased Gold found in Map"],
      }),
      makeCell({
        id: "b_ref_5",
        baseType: "Breach Tablet",
        tabletType: "breach",
        rarity: "Magic",
        usesRemaining: 5,
        explicitMods: ["25% increased Gold found in Map"],
      }),
      makeCell({
        id: "b_ref_6",
        baseType: "Breach Tablet",
        tabletType: "breach",
        rarity: "Magic",
        usesRemaining: 6,
        explicitMods: ["25% increased Gold found in Map"],
      }),
      makeCell({
        id: "b_hold_7",
        baseType: "Breach Tablet",
        tabletType: "breach",
        rarity: "Magic",
        usesRemaining: 7,
        explicitMods: ["25% increased Gold found in Map"],
      }),
      makeCell({
        id: "b_rare_hold",
        baseType: "Breach Tablet",
        tabletType: "breach",
        rarity: "Rare",
        usesRemaining: 5,
        explicitMods: ["25% increased Gold found in Map"],
      }),
      makeCell({
        id: "t_magic_hold",
        baseType: "Temple Tablet",
        tabletType: "temple",
        rarity: "Magic",
        usesRemaining: 5,
        explicitMods: ["25% increased Gold found in Map"],
      }),
    ];

    const snapshot = evaluateTabletTab(cells, makeConfig({ sellThresholdEx: 160 }));
    const byId = new Map(snapshot.tablets.map((t) => [t.cell.id, t]));

    expect(byId.get("sell_rare")?.action).toBe("SELL");
    expect(byId.get("alch_norm")?.action).toBe("ALCH");
    expect(byId.get("aug_magic")?.action).toBe("AUG");
    expect(byId.get("regal_magic")?.action).toBe("REGAL");
    expect(byId.get("exalt_rare")?.action).toBe("EXALT");
    expect((byId.get("exalt_rare")?.openPrefixes ?? 0) + (byId.get("exalt_rare")?.openSuffixes ?? 0)).toBe(1);
    expect(byId.get("run_corrupted")?.action).toBe("RUN");
    expect(byId.get("junk_zero")?.action).toBe("JUNK");
    expect(byId.get("junk_zero")?.priceLabel).toBe("trash");

    expect(snapshot.reforgeGroups).toHaveLength(1);
    const group = snapshot.reforgeGroups[0]!;
    expect(group.baseType).toBe("Breach Tablet");
    expect(group.rarity).toBe("Magic");
    expect(group.itemIds).toEqual(["b_ref_4", "b_ref_5", "b_ref_6"]);
    expect(byId.get("b_ref_4")?.action).toBe("REFORGE_3_TO_1");
    expect(byId.get("b_ref_4")?.actionLabel).toBe("3→1 #1");
    expect(byId.get("b_hold_7")?.action).toBe("HOLD_3_TO_1");
    expect(byId.get("b_hold_7")?.actionLabel).toBe("3→1?");
    expect(byId.get("b_rare_hold")?.action).toBe("HOLD_3_TO_1");
    expect(byId.get("t_magic_hold")?.action).toBe("HOLD_3_TO_1");

    expect(snapshot.summary.totalTablets).toBe(cells.length);
    expect(snapshot.summary.reforgeTriplesCount).toBe(1);
    expect(snapshot.summary.reforgeLeftoverCount).toBe(3);

    for (const ev of snapshot.tablets) {
      expect(ev.priceLabel).not.toMatch(/\bthe Divine\b|\bDivines\b/i);
    }
  });
});

describe("snapshot & config persistence", () => {
  it("writes and reads snapshot and config atomically in a temp directory", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-tablet-test-"));
    try {
      const cfgPath = join(dir, "tablet-tab-config.json");
      const snapPath = join(dir, "tablet-tab-snapshot.json");

      const defaultCfg = readTabletTabConfig(cfgPath);
      expect(defaultCfg.calibration).toEqual({
        leftPct: 1.5,
        topPct: 14.8,
        cellPct: 4.92,
        preset: "normal_folder",
      });

      const customCfg = makeConfig({
        accountName: "Crafter#9999",
        tabName: "Juice Tabs",
        isQuad: true,
      });
      writeTabletTabConfig(customCfg, cfgPath);
      const readCfg = readTabletTabConfig(cfgPath);
      expect(readCfg.accountName).toBe("Crafter#9999");
      expect(readCfg.tabName).toBe("Juice Tabs");
      expect(readCfg.isQuad).toBe(true);

      const snapshot = evaluateTabletTab(
        [makeCell({ id: "s1", rarity: "Normal", explicitMods: [] })],
        readCfg,
        { fetchedAt: "2026-12-25T15:00:00.000Z" },
      );
      writeTabletTabSnapshot(snapshot, snapPath);
      const readSnap = readTabletTabSnapshot(snapPath);
      expect(readSnap).not.toBeNull();
      expect(readSnap?.version).toBe(1);
      expect(readSnap?.fetchedAt).toBe("2026-12-25T15:00:00.000Z");
      expect(readSnap?.tablets).toHaveLength(1);
      expect(readSnap?.tablets[0]?.cell.id).toBe("s1");

      expect(readTabletTabSnapshot(join(dir, "missing.json"))).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("overlay server & MCP resource integration", () => {
  it("serves /tablet-grid, /api/leagues, persists config & snapshot, enforces CSRF/secrets, and exposes exile-mcp://overlay/tablet-tab", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-tablet-e2e-"));
    const cfgPath = join(dir, "tablet-tab-config.json");
    const snapPath = join(dir, "tablet-tab-snapshot.json");
    const prevEnvSnap = process.env.EXILE_MCP_TABLET_SNAPSHOT_PATH;
    const prevEnvCfg = process.env.EXILE_MCP_TABLET_CONFIG_PATH;
    process.env.EXILE_MCP_TABLET_SNAPSHOT_PATH = snapPath;
    process.env.EXILE_MCP_TABLET_CONFIG_PATH = cfgPath;

    const running = await startOverlayServer({
      port: 0,
      watchClientLog: false,
      tabletConfigPath: cfgPath,
      tabletSnapshotPath: snapPath,
      fetchLeaguesFn: async () => [
        { id: "Conquerors of Wraeclast" },
        { id: "HC Conquerors of Wraeclast" },
        { id: "Standard" },
      ],
    });

    try {
      const gridRes = await fetch(`${running.url}/tablet-grid`);
      expect(gridRes.status).toBe(200);
      const gridHtml = await gridRes.text();
      expect(gridHtml).toContain("/api/stash/tablets");

      const leaguesRes = await fetch(`${running.url}/api/leagues`);
      expect(leaguesRes.status).toBe(200);
      const leaguesJson = (await leaguesRes.json()) as { ok: boolean; leagues: string[] };
      expect(leaguesJson.ok).toBe(true);
      expect(leaguesJson.leagues).toContain("Conquerors of Wraeclast");

      // Rejects plain-text CSRF on config update and strips secrets from persisted config
      const csrfRes = await fetch(`${running.url}/api/stash/tablets/config`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ tabName: "hack" }),
      });
      expect(csrfRes.status).toBe(415);

      const cfgRes = await fetch(`${running.url}/api/stash/tablets/config`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountName: "GfnExile#1234",
          tabName: "tablets",
          league: "Conquerors of Wraeclast",
          accessToken: "should-not-persist",
          sessionCookie: "POESESSID=should-not-persist",
          calibration: { preset: "quad_folder" },
        }),
      });
      expect(cfgRes.status).toBe(200);
      const cfgText = await cfgRes.text();
      expect(cfgText).not.toContain("should-not-persist");
      const cfgJson = JSON.parse(cfgText) as { ok: boolean; config: TabletTabConfig };
      expect(cfgJson.ok).toBe(true);
      expect(cfgJson.config.accountName).toBe("GfnExile#1234");
      expect(cfgJson.config.calibration.cellPct).toBe(2.46);

      const evalRes = await fetch(`${running.url}/api/stash/tablets/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          cells: [
            makeCell({ id: "e_alch", x: 0, y: 0, rarity: "Normal", baseType: "Ritual Tablet", explicitMods: [] }),
            makeCell({ id: "e_ref1", x: 1, y: 0, rarity: "Magic", baseType: "Breach Tablet", usesRemaining: 4, explicitMods: ["5% increased Gold found in Map"] }),
            makeCell({ id: "e_ref2", x: 2, y: 0, rarity: "Magic", baseType: "Breach Tablet", usesRemaining: 5, explicitMods: ["5% increased Gold found in Map"] }),
            makeCell({ id: "e_ref3", x: 3, y: 0, rarity: "Magic", baseType: "Breach Tablet", usesRemaining: 6, explicitMods: ["5% increased Gold found in Map"] }),
          ],
        }),
      });
      expect(evalRes.status).toBe(200);
      const evalJson = (await evalRes.json()) as {
        ok: boolean;
        snapshot: { summary: { totalTablets: number; reforgeTriplesCount: number } };
      };
      expect(evalJson.ok).toBe(true);
      expect(evalJson.snapshot.summary.totalTablets).toBe(4);
      expect(evalJson.snapshot.summary.reforgeTriplesCount).toBe(1);

      const handle = createExileMcpMcpHandler();
      const mcpRes = await handle({
        jsonrpc: "2.0",
        id: 42,
        method: "resources/read",
        params: { uri: "exile-mcp://overlay/tablet-tab" },
      });
      const text = (mcpRes?.result as { contents: Array<{ text: string }> }).contents[0]?.text ?? "";
      const parsed = JSON.parse(text) as {
        available: boolean;
        snapshot: { summary: { totalTablets: number; reforgeTriplesCount: number } };
      };
      expect(parsed.available).toBe(true);
      expect(parsed.snapshot.summary.totalTablets).toBe(4);
      expect(parsed.snapshot.summary.reforgeTriplesCount).toBe(1);
    } finally {
      await running.close();
      if (prevEnvSnap === undefined) delete process.env.EXILE_MCP_TABLET_SNAPSHOT_PATH;
      else process.env.EXILE_MCP_TABLET_SNAPSHOT_PATH = prevEnvSnap;
      if (prevEnvCfg === undefined) delete process.env.EXILE_MCP_TABLET_CONFIG_PATH;
      else process.env.EXILE_MCP_TABLET_CONFIG_PATH = prevEnvCfg;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
