import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveBundledModPool } from "./data/pools.js";
import { priceItemWithComps } from "./economy/compPricing.js";
import { assessCleanCraftingBase, pricePoe2Item } from "./economy/pricing.js";
import { guardPlan } from "./crafting/guard.js";
import { computeCraftPlan } from "./crafting/mdp.js";
import { adviseMidCraft } from "./crafting/midcraft.js";
import { solveCraftSspMdp, sspStateKey } from "./crafting/ssp.js";
import { auditLootFilter } from "./filter/audit.js";
import {
  handlePlayerMemory,
  type PlayerMemoryForgetResult,
  type PlayerMemoryGetResult,
  type PlayerMemoryRememberResult,
  type PlayerMemorySetProfileResult,
} from "./mcp/memory.js";
import { createExileMcpMcpHandler, type JsonRpcResponse } from "./mcp/server.js";
import { auditPobBuild } from "./pob/audit.js";
import * as pobEngine from "./pob/engine.js";
import { parsePobBuild } from "./pob/parser.js";
import { analyzeBuildPatchImpact } from "./pob/patchImpact.js";
import {
  POE2_REMOVED_SUPPORTS_1_0,
  POE2_SUPPORT_CATALOG,
  rankSupportGems,
  rankSupportGemsWithEngine,
} from "./pob/supports.js";
import {
  clearTrade2SearchCache,
  clearTrade2StatsCache,
  resetTrade2RateLimitState,
  searchTrade2,
  type Trade2SearchOptions,
} from "./trade/search.js";
import { clearTrade2AllocateStatsRegistry } from "./trade/url.js";

vi.mock("./pob/engine.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./pob/engine.js")>();
  return {
    ...actual,
    runOp: vi.fn(),
  };
});

const tempDirs: string[] = [];
const origMemoryEnv = process.env.EXILE_MCP_MEMORY_PATH;
const origPoeSessId = process.env.POESESSID;
const origPoe2SessId = process.env.POE2_SESSID;

function makeTempDir(prefix = "exile-mcp-rw-e2e-"): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeIsolatedTradeOpts(fetchImpl: typeof fetch): Trade2SearchOptions {
  const dir = makeTempDir("exile-mcp-rw-trade-");
  return {
    defaultLeague: "Conquerors of Wraeclast",
    fetchImpl,
    noCache: true,
    bypassCache: true,
    jitterMs: 0,
    rateLimitStateFile: join(dir, "rate-limit.json"),
    sleepImpl: async () => {},
    nowImpl: () => 1_770_000_000_000,
    maxWaitMs: 5_000,
  };
}

let rpcSeq = 1;

async function callMcpTool<T = Record<string, unknown>>(
  handle: ReturnType<typeof createExileMcpMcpHandler>,
  name: string,
  args: Record<string, unknown>,
): Promise<T> {
  const res: JsonRpcResponse | null = await handle({
    jsonrpc: "2.0",
    id: rpcSeq++,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(res, `${name} returned null JSON-RPC response`).not.toBeNull();
  expect(res!.error, `${name} returned JSON-RPC error`).toBeUndefined();
  const envelope = res!.result as {
    isError?: boolean;
    content?: Array<{ text?: string }>;
    structuredContent?: T;
  };
  expect(envelope?.isError, `${name} failed: ${envelope?.content?.[0]?.text ?? ""}`).not.toBe(true);
  expect(envelope?.structuredContent, `${name} missing structuredContent`).toBeDefined();
  return envelope.structuredContent!;
}

afterEach(() => {
  clearTrade2SearchCache();
  clearTrade2StatsCache();
  clearTrade2AllocateStatsRegistry();
  resetTrade2RateLimitState();
  vi.clearAllMocks();
  vi.unstubAllGlobals();

  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }

  if (origMemoryEnv === undefined) delete process.env.EXILE_MCP_MEMORY_PATH;
  else process.env.EXILE_MCP_MEMORY_PATH = origMemoryEnv;

  if (origPoeSessId === undefined) delete process.env.POESESSID;
  else process.env.POESESSID = origPoeSessId;

  if (origPoe2SessId === undefined) delete process.env.POE2_SESSID;
  else process.env.POE2_SESSID = origPoe2SessId;
});

const PANDEMONIUM_BANE_1_MOD = [
  "Item Class: Bows",
  "Rarity: Rare",
  "Pandemonium Bane",
  "Warmonger Bow",
  "--------",
  "Item Level: 82",
  "--------",
  '{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack }',
  "177(170-179)% increased Physical Damage",
].join("\n");

const PANDEMONIUM_BANE_FRACTURED_AND_OF_MANY = [
  "Item Class: Bows",
  "Rarity: Rare",
  "Pandemonium Bane",
  "Warmonger Bow",
  "--------",
  "Item Level: 82",
  "--------",
  '{ Prefix Modifier "Merciless" (Tier: 1) — Damage, Physical, Attack } (fractured)',
  "177(170-179)% increased Physical Damage (fractured)",
  '{ Suffix Modifier "of Many" (Tier: 1) — Attack }',
  "Bow Attacks have +189% Surpassing chance to fire an additional Projectile",
].join("\n");

function makePandemoniumBaneMockFetch(
  searchBodies: Array<{ query?: Record<string, any> }>,
): typeof fetch {
  const listingsByQuery = new Map<string, Array<{ amount: number; currency: string }>>();
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes("/api/trade2/exchange/")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        query?: { have?: string[]; want?: string[] };
      };
      const have = body.query?.have?.[0];
      const want = body.query?.want?.[0];
      if (have === "chaos" && want === "divine") {
        return new Response(
          JSON.stringify({
            result: {
              o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 30 }, item: { currency: "divine", amount: 1 } }] } },
            },
          }),
          { status: 200 },
        );
      }
      if (have === "chaos" && want === "exalted") {
        return new Response(
          JSON.stringify({
            result: {
              o1: { listing: { offers: [{ exchange: { currency: "chaos", amount: 0.12 }, item: { currency: "exalted", amount: 1 } }] } },
            },
          }),
          { status: 200 },
        );
      }
      if (have === "exalted" && want === "divine") {
        return new Response(
          JSON.stringify({
            result: {
              o1: { listing: { offers: [{ exchange: { currency: "exalted", amount: 250 }, item: { currency: "divine", amount: 1 } }] } },
            },
          }),
          { status: 200 },
        );
      }
    }

    if (url.includes("/api/trade2/search/")) {
      const body = JSON.parse(String(init?.body ?? "{}")) as { query?: Record<string, any> };
      const idx = searchBodies.length;
      searchBodies.push(body);

      const rarity = body.query?.filters?.type_filters?.filters?.rarity?.option;
      const listings =
        rarity === "magic"
          ? [
              { amount: 27, currency: "divine" },
              { amount: 29, currency: "divine" },
              { amount: 32, currency: "divine" },
              { amount: 36, currency: "divine" },
              { amount: 40, currency: "divine" },
              { amount: 40, currency: "divine" },
            ]
          : [];

      const qid = `QRW_${idx}`;
      listingsByQuery.set(qid, listings);
      const ids = listings.map((_, k) => `${qid}_item_${k}`);
      return new Response(JSON.stringify({ id: qid, total: listings.length, result: ids }), { status: 200 });
    }

    if (url.includes("/api/trade2/fetch/")) {
      const rawIds = url.split("/fetch/")[1]!.split("?")[0]!.split(",");
      const qid = rawIds[0]!.split("_item_")[0]!;
      const listings = listingsByQuery.get(qid) ?? [];
      const result = rawIds.map((id) => {
        const k = Number(id.split("_item_")[1]);
        const price = listings[k]!;
        return {
          id,
          listing: {
            price: { amount: price.amount, currency: price.currency, type: "~price" },
            indexed: "2026-06-01T00:00:00Z",
            account: { name: `seller_${k}` },
          },
          item: {
            name: "Merciless Warmonger Bow",
            typeLine: "Warmonger Bow",
            ilvl: 82,
            properties: [],
            explicitMods: ["177% increased Physical Damage"],
          },
        };
      });
      return new Response(JSON.stringify({ result }), { status: 200 });
    }

    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

describe("PoE 2 1.0.0c (Conquerors of Wraeclast) real-world player-session E2E regressions", () => {
  it("Scenario 1: prices clean 1-mod Pandemonium Bane (ilvl 82 Merciless Warmonger Bow) in divines under both heuristic and live-comp pricing, never vendor", async () => {
    const heuristic = pricePoe2Item({
      item_text: PANDEMONIUM_BANE_1_MOD,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
    });
    const assessment = assessCleanCraftingBase(heuristic.item, heuristic.modBreakdown);
    expect(assessment.isCleanCraftingBase).toBe(true);
    expect(assessment.totalExplicitMods).toBe(1);
    expect(assessment.openAffixes).toBe(5);
    expect(assessment.hasT1).toBe(true);
    expect(assessment.minCompIlvl).toBe(82);

    expect(heuristic.tierBand).not.toBe("vendor");
    expect(heuristic.tierBand).not.toBe("below_average");
    expect(heuristic.estimatedMinDiv).toBeGreaterThanOrEqual(1);

    const searchBodies: Array<{ query?: Record<string, any> }> = [];
    const mockFetch = makePandemoniumBaneMockFetch(searchBodies);
    const liveResult = await priceItemWithComps({
      item_text: PANDEMONIUM_BANE_1_MOD,
      liveComps: true,
      trade: makeIsolatedTradeOpts(mockFetch),
    });

    expect(liveResult.pricingMethod).toBe("live_comps");
    expect(liveResult.tierBand).not.toBe("vendor");
    expect(liveResult.recommendedListCurrency).toBe("divine");
    expect(liveResult.estimatedMinDiv).toBeGreaterThanOrEqual(27);
    expect(liveResult.estimatedMaxDiv).toBeLessThanOrEqual(45);

    // Query 0: Rare clean crafting base with open_affixes >= 4
    expect(searchBodies[0]?.query?.type).toBe("Warmonger Bow");
    expect(searchBodies[0]?.query?.filters?.type_filters?.filters?.rarity?.option).toBe("rare");
    expect(searchBodies[0]?.query?.filters?.type_filters?.filters?.ilvl?.min).toBe(82);
    const rareFilters: Array<{ id: string; value?: { min?: number } }> = searchBodies[0]?.query?.stats?.[0]?.filters ?? [];
    expect(
      rareFilters.some((f) => f.id === "pseudo.pseudo_number_of_empty_affix_mods" && f.value?.min === 4),
    ).toBe(true);

    // Query 1: falls through to clean Magic Merciless Warmonger Bow comps (27-40 div) when Rare 4-open comps return 0
    expect(searchBodies[1]?.query?.type).toBe("Warmonger Bow");
    expect(searchBodies[1]?.query?.filters?.type_filters?.filters?.rarity?.option).toBe("magic");
    expect(searchBodies[1]?.query?.filters?.type_filters?.filters?.ilvl?.min).toBe(82);
    expect(searchBodies[1]?.query?.filters?.misc_filters?.filters?.corrupted?.option).toBe("false");
    expect(searchBodies[1]?.query?.filters?.misc_filters?.filters?.fractured_item?.option).toBe("false");

    // Also verify end-to-end through poe2_price_item MCP tool: strict honesty by default (no invented ranges),
    // and heuristic fallback when allow_heuristic_guess: true is explicitly requested.
    const handle = createExileMcpMcpHandler();
    const mcpStrict = await callMcpTool<{
      priceStatus: string;
      pricingMethod: string;
      tierBand: string | null;
      estimatedMinDiv: number | null;
      estimatedMaxDiv: number | null;
    }>(handle, "poe2_price_item", {
      item_text: PANDEMONIUM_BANE_1_MOD,
      live_comps: false,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
    });
    expect(mcpStrict.priceStatus).toBe("no_live_comps");
    expect(mcpStrict.tierBand).toBeNull();
    expect(mcpStrict.estimatedMinDiv).toBeNull();
    expect(mcpStrict.estimatedMaxDiv).toBeNull();

    const mcpHeuristic = await callMcpTool<{
      pricingMethod: string;
      tierBand: string;
      estimatedMinDiv: number;
    }>(handle, "poe2_price_item", {
      item_text: PANDEMONIUM_BANE_1_MOD,
      live_comps: false,
      allow_heuristic_guess: true,
      divine_in_exalted: 250,
      chaos_per_divine: 30,
    });
    expect(mcpHeuristic.pricingMethod).toBe("heuristic_fallback");
    expect(mcpHeuristic.tierBand).not.toBe("vendor");
    expect(mcpHeuristic.estimatedMinDiv).toBeGreaterThanOrEqual(1);
  });

  it("Scenario 2: protects Fractured Merciless + T1 of Many (+189% Surpassing) in adviseMidCraft, fires ilvl 82 Whittling warning, and never recommends plain Annulment or Chaos Orb", async () => {
    const bowPool = resolveBundledModPool("Warmonger Bow");
    expect(bowPool).not.toBeNull();

    const targets = [
      "#% increased Physical Damage",
      "Bow Attacks have #% Surpassing chance to fire an additional Projectile",
      "Adds # to # Physical Damage",
      "+# to Level of all Projectile Skills",
    ];

    const advice = adviseMidCraft({
      item_text: PANDEMONIUM_BANE_FRACTURED_AND_OF_MANY,
      pool: bowPool!,
      targets,
    });

    expect(advice.open_prefixes).toBe(2);
    expect(advice.open_suffixes).toBe(2);

    const physMod = advice.classified_mods.find((m) => /177% increased Physical Damage/i.test(m.line));
    expect(physMod).toMatchObject({
      side: "prefix",
      ilvl: 82,
      fractured: true,
      is_keeper: true,
    });

    const ofManyMod = advice.classified_mods.find((m) => /\+189% Surpassing/i.test(m.line));
    expect(ofManyMod).toMatchObject({
      side: "suffix",
      tier: 1,
      ilvl: 82,
      fractured: false,
      is_keeper: true,
    });

    expect(advice.whittling_target).toEqual({
      line: "Bow Attacks have +189% Surpassing chance to fire an additional Projectile",
      ilvl: 82,
      side: "suffix",
      is_keeper: true,
    });

    expect(
      advice.strategic_notes?.some(
        (n) => /WARNING: Omen of Whittling.*KEEPER/i.test(n) && /mod ilvl 82/i.test(n),
      ),
    ).toBe(true);

    // Must never recommend plain Orb of Annulment, plain Chaos Orb, or Whittling
    expect(advice.recommended_action).not.toMatch(/^(?:Orb of Annulment|(?:Greater |Perfect )?Chaos Orb)\b/i);
    expect(advice.recommended_action).not.toMatch(/\bWhittling\b/i);
    expect(
      advice.alternatives.some((a) => /^(?:Orb of Annulment|(?:Greater |Perfect )?Chaos Orb)\b/i.test(a.action)),
    ).toBe(false);
    expect(advice.alternatives.some((a) => /\bWhittling\b/i.test(a.action))).toBe(false);

    // Also verify via poe2_craft_next MCP tool
    const handle = createExileMcpMcpHandler();
    const mcpNext = await callMcpTool<{
      recommended_action: string;
      whittling_target: { line: string; ilvl: number; is_keeper: boolean } | null;
      classified_mods: Array<{ line: string; is_keeper: boolean; ilvl: number | null }>;
      strategic_notes?: string[];
    }>(handle, "poe2_craft_next", {
      item_text: PANDEMONIUM_BANE_FRACTURED_AND_OF_MANY,
      targets,
    });
    expect(mcpNext.whittling_target?.ilvl).toBe(82);
    expect(mcpNext.whittling_target?.is_keeper).toBe(true);
    expect(mcpNext.classified_mods.find((m) => /Surpassing/i.test(m.line))?.is_keeper).toBe(true);
    expect(mcpNext.recommended_action).not.toMatch(/^(?:Orb of Annulment|(?:Greater |Perfect )?Chaos Orb)\b/i);
  });

  it("Scenario 3: dynamically resolves 5-mod Heart of the Well Desecrated stats via /api/trade2/data/stats without hardcoding", async () => {
    clearTrade2StatsCache();
    clearTrade2AllocateStatsRegistry();

    let statsFetches = 0;
    const sentQueries: Array<{
      query: {
        name?: string;
        type?: string;
        stats: Array<{ filters: Array<{ id: string; value?: { min?: number } }> }>;
      };
    }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

      if (url.includes("/api/trade2/data/stats")) {
        statsFetches++;
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "desecrated",
                label: "Desecrated",
                entries: [
                  {
                    id: "desecrated.stat_999000111",
                    text: "#% chance for Lightning Damage with Hits to be Lucky",
                  },
                  {
                    id: "desecrated.stat_999000222",
                    text: "Gain # Rage when Hit by an Enemy",
                  },
                ],
              },
              {
                id: "explicit",
                label: "Explicit",
                entries: [
                  {
                    id: "explicit.stat_999000222",
                    text: "Gain # Rage when Hit by an Enemy",
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (url.includes("/api/trade2/search/")) {
        sentQueries.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(
          JSON.stringify({ id: "HOTW5MOD", total: 1, result: ["hotw_listing_1"] }),
          { status: 200 },
        );
      }

      if (url.includes("/api/trade2/fetch/")) {
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "hotw_listing_1",
                listing: {
                  price: { amount: 45, currency: "divine", type: "~price" },
                  indexed: "2026-06-01T00:00:00Z",
                  account: { name: "well_seller" },
                },
                item: {
                  name: "Heart of the Well",
                  typeLine: "Diamond",
                  ilvl: 82,
                  properties: [],
                  desecratedMods: [
                    "18% chance for Lightning Damage with Hits to be Lucky",
                    "Gain 3 Rage when Hit by an Enemy",
                    "Gain 14% of Damage as Extra Cold Damage",
                    "Gain 14% of Damage as Extra Lightning Damage",
                    "2% increased Movement Speed",
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response("not found", { status: 404 });
    };

    const res = await searchTrade2(
      {
        unique_name: "Heart of the Well",
        stats: [
          { text: "#% chance for Lightning Damage with Hits to be Lucky", min: 15, desecrated: true },
          { text: "Gain # Rage when Hit by an Enemy", min: 2, desecrated: true },
          { text: "Gain #% of Damage as Extra Cold Damage", min: 12, desecrated: true },
          { text: "Gain #% of Damage as Extra Lightning Damage", min: 12, desecrated: true },
          { text: "#% increased Movement Speed", min: 1, desecrated: true },
        ],
      },
      makeIsolatedTradeOpts(mockFetch),
    );

    expect(statsFetches).toBe(0);
    expect(res.unresolved_stats).toEqual([]);
    expect(res.resolved_stats).toHaveLength(5);
    expect(res.resolved_stats.map((s) => s.id).every((id) => /^desecrated\.stat_\d+$/.test(id))).toBe(true);

    expect(sentQueries).toHaveLength(1);
    const sentFilters = sentQueries[0]!.query.stats[0]!.filters;
    expect(sentFilters).toHaveLength(5);
    expect(sentFilters.every((f) => f.id.startsWith("desecrated.stat_"))).toBe(true);
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.name).toBe("Heart of the Well");

    // Synthetic uncatalogued Desecrated stat still triggers the live /api/trade2/data/stats fallback.
    const synthMockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes("/api/trade2/data/stats")) {
        statsFetches++;
        return new Response(
          JSON.stringify({
            result: [
              {
                id: "desecrated",
                label: "Desecrated",
                entries: [
                  {
                    id: "desecrated.stat_999000111",
                    text: "#% chance for Starlight Damage with Hits to be Lucky",
                  },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return mockFetch(input, init);
    };
    const synthRes = await searchTrade2(
      {
        unique_name: "Heart of the Well",
        stats: [{ text: "#% chance for Starlight Damage with Hits to be Lucky", min: 15, desecrated: true }],
      },
      makeIsolatedTradeOpts(synthMockFetch),
    );
    expect(statsFetches).toBe(1);
    expect(synthRes.unresolved_stats).toEqual([]);
    expect(synthRes.resolved_stats.map((s) => s.id)).toEqual(["desecrated.stat_999000111"]);
  });

  it("Scenario 4: selects plain Chaos / Greater Chaos Orb spam on expensive ilvl 82 Warmonger Bow (baseEx: 1500) with no restart or Whittling/Erasure", async () => {
    const bowPool = resolveBundledModPool("Warmonger Bow");
    expect(bowPool).not.toBeNull();

    const ssp = solveCraftSspMdp({
      pool: bowPool!,
      ilvl: 82,
      targets: ["T1 increased Physical Damage"],
      prices: { baseEx: 1500 },
    });
    expect(ssp).not.toBeNull();
    expect(ssp!.converged).toBe(true);
    expect(ssp!.restartStatesCount).toBe(0);
    expect(ssp!.mechanicsUsed.some((m) => m === "chaos" || m === "chaos_greater")).toBe(true);
    expect(ssp!.mechanicsUsed).not.toContain("whittling_chaos");
    expect(ssp!.mechanicsUsed).not.toContain("sinistral_erasure");
    expect(ssp!.mechanicsUsed).not.toContain("dextral_erasure");

    const oneModRare = ssp!.policy[sspStateKey(0, 1, 0)]!;
    expect(oneModRare.shouldRestart).toBe(false);
    // Under exact without-replacement group depletion (p(gExalt|jp=1)=0.007057 vs SSP 0.007000),
    // Sinistral Exaltation + Greater Exalted Orb (20.32 ex, Q=7767.22 ex) genuinely beats plain Chaos (11.79 ex, Q=7769.40 ex) at 0:1:0,
    // saving 37.94 ex across 0:0:0..0:2:0 (9236.35 vs 9274.30 ex) before switching to plain Chaos at full prefixes (0:3:0).
    expect(["sinistral_exaltation", "chaos", "chaos_greater", "chaos_perfect"]).toContain(oneModRare.actionId);

    const fullPrefixJunk = ssp!.policy[sspStateKey(0, 3, 0)]!;
    expect(fullPrefixJunk.shouldRestart).toBe(false);
    expect(["chaos", "chaos_greater", "chaos_perfect"]).toContain(fullPrefixJunk.actionId);

    const plan = computeCraftPlan({
      pool: bowPool!,
      ilvl: 82,
      targets: ["T1 increased Physical Damage"],
      prices: { baseEx: 1500 },
      sims: 400,
      seed: 42,
    });

    expect(plan.reachable).toBe(true);
    const guarded = guardPlan(bowPool!, 82, plan);
    expect(guarded.validation.verdict).toBe("valid");
    expect(guarded.validation.blocked).toBe(0);
    expect(guarded.validation.unrecognized).toBe(0);
    expect(plan.mechanics_used.some((m) => m === "chaos" || m === "chaos_greater")).toBe(true);
    expect(plan.mechanics_used).not.toContain("whittling_chaos");
    expect(plan.mechanics_used).not.toContain("sinistral_erasure");
    expect(plan.mechanics_used).not.toContain("dextral_erasure");
    // Principal path opens with Sinistral Exaltation + Greater Exalted Orb (0:0:0 -> 0:2:0) and falls back to plain Chaos at 0:3:0
    expect(
      plan.steps.some(
        (s) =>
          /\b(?:(?:Greater |Perfect )?Chaos Orb|Omen of Sinistral Exaltation)\b/i.test(s.action) ||
          /\b(?:(?:Greater |Perfect )?Chaos Orb|Omen of Sinistral Exaltation)\b/i.test(s.recovery.onMiss),
      ),
    ).toBe(true);
    expect(
      plan.steps.some(
        (s) => /\bRestart\b/i.test(s.action) || /\bRestart on fresh base\b/i.test(s.recovery.onMiss),
      ),
    ).toBe(false);

    // Also verify end-to-end via poe2_craft_plan MCP tool
    const handle = createExileMcpMcpHandler();
    const mcpPlan = await callMcpTool<{
      reachable: boolean;
      mechanics_used: string[];
      steps: Array<{ action: string }>;
      validation?: { verdict: string; blocked: number; unrecognized: number };
    }>(handle, "poe2_craft_plan", {
      base: "Warmonger Bow",
      ilvl: 82,
      targets: ["T1 increased Physical Damage"],
      prices: { baseEx: 1500 },
      sims: 300,
    });
    expect(mcpPlan.reachable).toBe(true);
    expect(mcpPlan.validation?.verdict).toBe("valid");
    expect(mcpPlan.validation?.blocked).toBe(0);
    expect(mcpPlan.mechanics_used.some((m) => m === "chaos" || m === "chaos_greater")).toBe(true);
    expect(mcpPlan.mechanics_used).not.toContain("whittling_chaos");
    expect(mcpPlan.mechanics_used).not.toContain("sinistral_erasure");
    expect(mcpPlan.mechanics_used).not.toContain("dextral_erasure");
  });

  it("Scenario 5: guards against PoE2 1.0 removed supports (Ballistics, Rapid Attacks III, Volatility) while still allowing Rapid Attacks II", async () => {
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Ballistics");
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Rapid Attacks III");
    expect(POE2_REMOVED_SUPPORTS_1_0).toContain("Volatility");

    const catalogNames = POE2_SUPPORT_CATALOG.map((s) => s.name);
    expect(catalogNames).not.toContain("Ballistics");
    expect(catalogNames).not.toContain("Rapid Attacks III");
    expect(catalogNames).not.toContain("Volatility");
    expect(catalogNames).not.toContain("Volatility Support");
    expect(catalogNames).toContain("Rapid Attacks II");

    const deadeyeWithRemovedSupportsXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Ice Shot" level="20" enabled="true"/>
          <Gem nameSpec="Ballistics" skillId="SupportProjectileAccelerationThree" level="20" enabled="true"/>
          <Gem nameSpec="Rapid Attacks III" skillId="SupportRapidAttacksThree" level="20" enabled="true"/>
          <Gem nameSpec="Volatility Support" skillId="SupportVolatility" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;

    const parsed = parsePobBuild(deadeyeWithRemovedSupportsXml);

    // 1. Heuristic support ranker catches all 3 removed gems and never recommends them
    const heuristic = rankSupportGems(parsed, { top: 50 });
    expect(heuristic.removed_supports_detected).toEqual(
      expect.arrayContaining(["Ballistics", "Rapid Attacks III", "Volatility Support"]),
    );
    const heuristicNames = heuristic.recommendations.map((r) => r.name);
    expect(heuristicNames).not.toContain("Ballistics");
    expect(heuristicNames).not.toContain("Rapid Attacks III");
    expect(heuristicNames).not.toContain("Volatility");
    expect(heuristicNames).not.toContain("Volatility Support");

    // When a clean Ice Shot skill group has no Rapid Attacks equipped, Rapid Attacks II is legal and recommended
    const cleanIceShotXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true">
          <Gem nameSpec="Ice Shot" level="20" enabled="true"/>
        </Skill>
      </Skills>
    </PathOfBuilding2>`;
    const cleanHeuristic = rankSupportGems(parsePobBuild(cleanIceShotXml), { top: 50 });
    expect(cleanHeuristic.recommendations.some((r) => r.name === "Rapid Attacks II" && r.legal)).toBe(true);

    // 2. Engine-backed support sweep rejects removed supports even if Lua returns them, and keeps Rapid Attacks II
    vi.mocked(pobEngine.runOp).mockResolvedValueOnce({
      base: { dps: 120_000, ehp: 32_000 },
      skill: "Ice Shot",
      skill_tags: "Attack, Projectile, Cold, Bow",
      current: [{ name: "Fork", dps_without: 108_000 }],
      candidates: [
        {
          name: "Ballistics",
          stats: { dps: 155_000, ehp: 32_000 },
          lineage: false,
          description: "Projectiles deal more damage with travel speed",
          tags: "Projectile",
        },
        {
          name: "Rapid Attacks III",
          stats: { dps: 150_000, ehp: 32_000 },
          lineage: false,
          description: "More attack speed",
          tags: "Attack",
        },
        {
          name: "Volatility",
          stats: { dps: 148_000, ehp: 32_000 },
          lineage: false,
          description: "Chaos damage from Volatility",
          tags: "Attack",
        },
        {
          name: "Rapid Attacks II",
          stats: { dps: 142_000, ehp: 32_000 },
          lineage: false,
          description: "25% more Attack Speed",
          tags: "Attack",
        },
      ],
    });

    const engineSweep = await rankSupportGemsWithEngine(cleanIceShotXml, { skill_name: "Ice Shot", top: 10 });
    expect(engineSweep.calculation).toBe("pob_engine");
    expect(engineSweep.recommendations.map((r) => r.name)).toEqual(["Rapid Attacks II"]);
    expect(engineSweep.excluded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: "Ballistics", reason: "Removed from PoE2 1.0" }),
        expect.objectContaining({ name: "Rapid Attacks III", reason: "Removed from PoE2 1.0" }),
        expect.objectContaining({ name: "Volatility", reason: "Removed from PoE2 1.0" }),
      ]),
    );

    // 3. Anti-hallucination PoB audit & patch-impact analyzer flag removed supports
    const pobAudit = auditPobBuild(parsed);
    const migrationReasons = (pobAudit.migration_notes ?? []).map((n) => n.reason).join("\n");
    expect(migrationReasons).toMatch(/Ballistics/i);
    expect(migrationReasons).toMatch(/Rapid Attacks III/i);
    expect(migrationReasons).toMatch(/Volatility/i);

    const patchImpact = analyzeBuildPatchImpact(parsed);
    const impactSubjects = patchImpact.findings.map((f) => f.subject).join("\n");
    expect(impactSubjects).toMatch(/Ballistics/i);
    expect(impactSubjects).toMatch(/Rapid Attacks III/i);
    expect(impactSubjects).toMatch(/Volatility/i);
  });

  it("Scenario 6: audits real 1.0 NeverSink patterns cleanly (0 deprecated_basetypes for Chaotic Omens and safe ilvl 82 crafting base rules)", async () => {
    const neversink10Filter = `
# NeverSink PoE 2 1.0.0c Real-World Endgame Filter Excerpt
Show # High-value Currency
    Class == "Stackable Currency"
    BaseType == "Divine Orb" "Mirror of Kalandra" "Perfect Jeweller's Orb" "Greater Jeweller's Orb" "Fracturing Orb" "Simulacrum Splinter" "Breach Splinter"
    SetFontSize 45
    PlayAlertSound 6 300
    MinimapIcon 0 Red Star
    PlayEffect Red

Show # PoE2 1.0.0c Chaotic & Endgame Omens
    Class == "Omen"
    BaseType == "Omen of Chaotic Rarity" "Omen of Chaotic Quantity" "Omen of Chaotic Monsters" "Omen of Chaotic Effectiveness" "Omen of Light" "Omen of Whittling" "Omen of Sinistral Annulment" "Omen of Dextral Annulment"
    SetFontSize 42
    PlayAlertSound 2 250
    MinimapIcon 0 Purple Star
    PlayEffect Purple

Show # Catch-all remaining Omens
    Class == "Omen"
    SetFontSize 38

Show # PoE2 1.0.0c Sanguar Forgemarks
    BaseType == "Sanguar Resin" "Sanguar Thread" "Sanguar Oil"
    SetFontSize 42

Show # Chase Socketables
    Class == "Augment"
    BaseType == "Countess Seske's Rune of Archery" "Farrul's Rune of the Chase" "Idol of Sirrius" "Serle's Triumph" "Astrid's Creativity" "Aldur's Legacy" "Soul Core of Azcapa" "Soul Core of Tacati" "Soul Core of Citaqualotl"
    SetFontSize 45
    PlayAlertSound 6 300

Show # PoE2 1.0 Crafting Currency (Essences, Catalysts, Liquid Emotions, Bones, Fluxes)
    BaseType "Greater Essence" "Perfect Essence" "Catalyst" "Liquid " "Ancient Jawbone" "Preserved Jawbone" "Void Flux"
    SetFontSize 40

Show # Endgame Keys & Tablets
    Class "Tablet"
    SetFontSize 42

Show # Endgame Run Keys
    BaseType == "Expedition Logbook" "Djinn Barya" "Inscribed Ultimatum"
    SetFontSize 42

Show # Unique Jewels (Heart of the Well, etc.)
    Class == "Jewels"
    Rarity == Unique
    SetFontSize 42

Show # ilvl 82+ Top Crafting Bases
    ItemLevel >= 82
    BaseType == "Twilight Tiara" "Ancestral Tiara" "Warmonger Bow" "Slipstrike Vest" "Vile Robe" "Amethyst Ring" "Breach Ring" "Heavy Belt"
    SetFontSize 40
    MinimapIcon 1 Yellow Diamond
    PlayEffect Yellow

Show # High-level Uncut Gems (19-20)
    Class "Uncut"
    GemLevel >= 19
    SetFontSize 42

Show # High-tier Waystones (T14+)
    Class == "Waystones"
    WaystoneTier >= 14
    SetFontSize 40

Show # Pinnacle Keys
    Class == "Pinnacle Keys"
    SetFontSize 45

Show # Mid Currency
    Class == "Stackable Currency"
    BaseType == "Exalted Orb" "Chaos Orb" "Vaal Orb"
    SetFontSize 34

Hide # Catch-all hide for juiced mapping
    AreaLevel >= 65
`;

    const audit = auditLootFilter({
      filter_text: neversink10Filter,
      strictness: "juiced",
      league: "Conquerors of Wraeclast",
    });
    expect(audit.deprecated_basetypes).toHaveLength(0);
    expect(audit.hidden_valuables).toHaveLength(0);
    expect(audit.clutter_warnings).toHaveLength(0);
    expect(audit.verdict).toBe("safe");

    // Also verify via poe2_filter_audit MCP tool
    const handle = createExileMcpMcpHandler();
    const mcpAudit = await callMcpTool<{
      verdict: string;
      deprecated_basetypes: unknown[];
      hidden_valuables: unknown[];
    }>(handle, "poe2_filter_audit", {
      filter_text: neversink10Filter,
      strictness: "juiced",
      league: "Conquerors of Wraeclast",
    });
    expect(mcpAudit.verdict).toBe("safe");
    expect(mcpAudit.deprecated_basetypes).toHaveLength(0);
    expect(mcpAudit.hidden_valuables).toHaveLength(0);

    // Confirm hiding ilvl 82 Warmonger Bow is caught and rescued cleanly
    const filterHidingIlvl82Bases = neversink10Filter.replace(/Show # ilvl 82\+ Top Crafting Bases[\s\S]*?(?=Show # High-level Uncut Gems)/, "");
    const hiddenAudit = auditLootFilter({
      filter_text: filterHidingIlvl82Bases,
      strictness: "juiced",
    });
    expect(hiddenAudit.verdict).toBe("hiding_valuables");
    expect(hiddenAudit.hidden_valuables.some((h) => h.item.includes("ilvl 82 Warmonger Bow"))).toBe(true);
    expect(hiddenAudit.suggested_patch).toContain('"Warmonger Bow"');
  });

  it("Scenario 7: completes poe2_memory cold-start round-trip (set_profile -> remember -> get -> forget) and scrubs secrets", async () => {
    const dir = makeTempDir("exile-mcp-rw-memory-");
    const memoryPath = join(dir, "memory.json");
    process.env.EXILE_MCP_MEMORY_PATH = memoryPath;

    const fakeSession = "9f8e7d6c5b4a3210fedcba9876543210";
    const fakeBearer = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.fakePayload.fakeSig";
    const localPobPath = "C:\\Users\\player\\Documents\\Path of Building (PoE2)\\Builds\\deadeye-ice-shot.xml";

    // Cold-start get before file exists
    const coldGet = handlePlayerMemory({ action: "get" }, { memoryPath }) as PlayerMemoryGetResult;
    expect(coldGet.profile).toEqual({});
    expect(coldGet.notes).toEqual([]);
    expect(coldGet.count).toBe(0);
    expect(existsSync(memoryPath)).toBe(false);

    // set_profile via MCP tool (using EXILE_MCP_MEMORY_PATH)
    const handle = createExileMcpMcpHandler();
    const profileRes = await callMcpTool<PlayerMemorySetProfileResult>(handle, "poe2_memory", {
      action: "set_profile",
      profile: {
        league: "Conquerors of Wraeclast",
        ascendancy: "Deadeye",
        main_skill: "Ice Shot",
        budget_div: 42,
        pob_path: localPobPath,
        active_goal: `Finish Pandemonium Bane using POESESSID=${fakeSession} and Bearer ${fakeBearer}`,
      },
    });
    expect(profileRes.profile.league).toBe("Conquerors of Wraeclast");
    expect(profileRes.profile.pob_path).toBe(localPobPath);
    expect(profileRes.profile.active_goal).not.toContain(fakeSession);
    expect(profileRes.profile.active_goal).not.toContain(fakeBearer);
    expect(profileRes.profile.active_goal).toContain("[redacted-poesessid]");
    expect(profileRes.profile.active_goal).toContain("[redacted-token]");

    // remember two notes (one with credentials to scrub, one clean crafting note)
    const secretNote = await callMcpTool<PlayerMemoryRememberResult>(handle, "poe2_memory", {
      action: "remember",
      category: "gear",
      text: `Auth header Bearer ${fakeBearer} with POESESSID=${fakeSession} for Heart of the Well search`,
      tags: ["trade", "jewel"],
    });
    expect(secretNote.note.text).not.toContain(fakeSession);
    expect(secretNote.note.text).not.toContain(fakeBearer);
    expect(secretNote.note.text).toContain("[redacted-token]");
    expect(secretNote.note.text).toContain("[redacted-poesessid]");

    const craftNote = await callMcpTool<PlayerMemoryRememberResult>(handle, "poe2_memory", {
      action: "remember",
      category: "craft",
      text: "Pandemonium Bane ilvl 82 Warmonger Bow: Fractured Merciless + T1 of Many keeper",
      tags: ["bow", "craft"],
    });

    // get round-trip confirms persisted profile + notes + zero leaked secrets on disk
    const getAfter = await callMcpTool<PlayerMemoryGetResult>(handle, "poe2_memory", {
      action: "get",
    });
    expect(getAfter.profile.league).toBe("Conquerors of Wraeclast");
    expect(getAfter.profile.ascendancy).toBe("Deadeye");
    expect(getAfter.profile.budget_div).toBe(42);
    expect(getAfter.count).toBe(2);

    const diskContents = readFileSync(memoryPath, "utf8");
    expect(diskContents).not.toContain(fakeSession);
    expect(diskContents).not.toContain(fakeBearer);

    // forget the first note by id, verify only craft note remains
    const forgot = await callMcpTool<PlayerMemoryForgetResult>(handle, "poe2_memory", {
      action: "forget",
      id: secretNote.note.id,
    });
    expect(forgot.removed_count).toBe(1);
    expect(forgot.removed_ids).toEqual([secretNote.note.id]);
    expect(forgot.count).toBe(1);

    const finalGet = await callMcpTool<PlayerMemoryGetResult>(handle, "poe2_memory", {
      action: "get",
    });
    expect(finalGet.count).toBe(1);
    expect(finalGet.notes[0]?.id).toBe(craftNote.note.id);
  });
});
