import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Poe2ScoutPricesResult } from "../meta/fetchers.js";
import { encodeXmlToPobCode } from "../pob/parser.js";
import { createServerDispatch } from "./serverDispatch.js";
import { EXILE_MCP_TOOLS } from "./schemas.js";
import type { JsonRpcRequest, JsonRpcResponse } from "./server.js";

const mockFetchPoe2ScoutPrices = vi.fn<
  (opts?: { league?: string; category?: string; kind?: string }) => Promise<Poe2ScoutPricesResult>
>();

vi.mock("../meta/fetchers.js", async () => {
  const actual = await vi.importActual<typeof import("../meta/fetchers.js")>("../meta/fetchers.js");
  return {
    ...actual,
    fetchPoe2ScoutPrices: (...args: Parameters<typeof actual.fetchPoe2ScoutPrices>) =>
      mockFetchPoe2ScoutPrices(...args),
  };
});

function makeScoutResult(
  category: string,
  items: Poe2ScoutPricesResult["items"],
  extra: Partial<Poe2ScoutPricesResult> = {},
): Poe2ScoutPricesResult {
  return {
    source: "poe2scout",
    fetched_at: "2026-12-30T15:00:00.000Z",
    age: "just now",
    age_seconds: 0,
    stale: false,
    degraded: false,
    league: "Conquerors of Wraeclast",
    requestedLeague: "Conquerors of Wraeclast",
    resolvedLeague: "Conquerors of Wraeclast",
    fallbackUsed: false,
    category,
    items,
    ...extra,
  };
}

function makeDispatch(
  handleRecursive: (req: JsonRpcRequest) => Promise<JsonRpcResponse | null>,
  optsOverride: Partial<{ liveComps: boolean }> = {},
) {
  return createServerDispatch({
    opts: { profile: "core", ...optsOverride },
    profile: "core",
    allowLocalFiles: false,
    exposedTools: EXILE_MCP_TOOLS,
    patch: "1.0.1",
    defaultLeague: "Conquerors of Wraeclast",
    resolveLocalText: (raw) => raw,
    getClientInfo: () => ({ name: "test-client", version: "1.0.0" }),
    getLatestUpdateNotice: () => null,
    hasNotifiedUpdate: () => true,
    markUpdateNotified: () => {},
    classifyToolError: (_tool, err) => ({
      code: "TOOL_ERROR",
      message: err instanceof Error ? err.message : String(err),
      retryable: false,
    }),
    attachUpdateAvailableNotice: () => false,
    attachNextToolHints: () => false,
    parseLeagueMode: () => undefined,
    recordToolTiming: () => {},
    handleRecursive,
  });
}

function callReq(name: string, args: Record<string, unknown>, id = "1"): JsonRpcRequest {
  return { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } };
}

function getStructured(res: JsonRpcResponse): Record<string, unknown> {
  return (res.result as { structuredContent: Record<string, unknown> }).structuredContent;
}

describe("poe2_prices_live auto-expansion (Bug #1)", () => {
  beforeEach(() => {
    mockFetchPoe2ScoutPrices.mockReset();
  });

  it("preserves exact response shape when currency matches and does not auto-expand", async () => {
    mockFetchPoe2ScoutPrices.mockResolvedValueOnce(
      makeScoutResult("currency", [
        { name: "Divine Orb", apiId: "divine", category: "currency", priceEx: 120, quantity: 500 },
        { name: "Chaos Orb", apiId: "chaos", category: "currency", priceEx: 1.5, quantity: 1000 },
      ]),
    );
    const dispatch = makeDispatch(async () => null);
    const args = { league: "Conquerors of Wraeclast", query: "Divine Orb" };
    const res = await dispatch.handleToolsCall("p1", callReq("poe2_prices_live", args), args, false, {});
    const sc = getStructured(res);

    expect(mockFetchPoe2ScoutPrices).toHaveBeenCalledTimes(1);
    expect(sc.category).toBe("currency");
    expect(sc.total_items).toBe(2);
    expect(sc.items).toHaveLength(1);
    expect((sc.items as Array<{ name: string }>)[0]!.name).toBe("Divine Orb");
    expect(sc.auto_expanded).toBeUndefined();
    expect(sc.searched_categories).toBeUndefined();
    expect(sc.hint).toBeUndefined();
  });

  it("does NOT auto-expand when category is explicitly passed", async () => {
    mockFetchPoe2ScoutPrices.mockResolvedValueOnce(
      makeScoutResult("currency", [
        { name: "Divine Orb", apiId: "divine", category: "currency", priceEx: 120, quantity: 500 },
      ]),
    );
    const dispatch = makeDispatch(async () => null);
    const args = { league: "Conquerors of Wraeclast", category: "currency", query: "Headhunter" };
    const res = await dispatch.handleToolsCall("p2", callReq("poe2_prices_live", args), args, false, {});
    const sc = getStructured(res);

    expect(mockFetchPoe2ScoutPrices).toHaveBeenCalledTimes(1);
    expect(sc.category).toBe("currency");
    expect(sc.items).toEqual([]);
    expect(sc.auto_expanded).toBeUndefined();
    expect(sc.searched_categories).toBeUndefined();
  });

  it("auto-expands in bounded parallel batches for non-currency queries and annotates item categories", async () => {
    let activeCalls = 0;
    let maxActiveCalls = 0;
    const fixtures: Record<string, Poe2ScoutPricesResult["items"]> = {
      currency: [{ name: "Divine Orb", apiId: "divine", category: "currency", priceEx: 120, quantity: 100 }],
      ultimatum: [
        { name: "Soul Core of Jiquani", apiId: "soul-core-of-jiquani", category: "ultimatum", priceEx: 45, quantity: 30 },
      ],
      accessory: [
        // Omit item.category to verify fallback annotation from resolved category
        { name: "Headhunter", apiId: "headhunter", category: "", priceEx: 14000, quantity: 12 },
      ],
      idol: [{ name: "Bat Idol", apiId: "bat-idol", category: "idol", priceEx: 320, quantity: 20 }],
      jewel: [{ name: "Megalomaniac", apiId: "megalomaniac", category: "jewel", priceEx: 600, quantity: 8 }],
    };

    mockFetchPoe2ScoutPrices.mockImplementation(async (opts) => {
      activeCalls += 1;
      maxActiveCalls = Math.max(maxActiveCalls, activeCalls);
      await new Promise((r) => setTimeout(r, 5));
      try {
        const cat = opts?.category ?? "currency";
        return makeScoutResult(cat, fixtures[cat] ?? []);
      } finally {
        activeCalls -= 1;
      }
    });

    const dispatch = makeDispatch(async () => null);
    for (const [query, expectedCat] of [
      ["Soul Core of Jiquani", "ultimatum"],
      ["Headhunter", "accessory"],
      ["Bat Idol", "idol"],
      ["Megalomaniac", "jewel"],
    ] as const) {
      mockFetchPoe2ScoutPrices.mockClear();
      maxActiveCalls = 0;
      const args = { league: "Conquerors of Wraeclast", query };
      const res = await dispatch.handleToolsCall(`q-${expectedCat}`, callReq("poe2_prices_live", args), args, false, {});
      const sc = getStructured(res);

      expect(sc.auto_expanded).toBe(true);
      expect(sc.category).toBe(expectedCat);
      expect(sc.matched_categories).toEqual([expectedCat]);
      expect(Array.isArray(sc.searched_categories)).toBe(true);
      expect(sc.searched_categories as string[]).toContain("currency");
      expect(sc.searched_categories as string[]).toContain(expectedCat);
      expect(sc.hint).toBeUndefined();
      expect(maxActiveCalls).toBeGreaterThanOrEqual(2);
      expect(maxActiveCalls).toBeLessThanOrEqual(4);
      const items = sc.items as Array<{ name: string; category: string }>;
      expect(items).toHaveLength(1);
      expect(items[0]!.name).toBe(query);
      expect(items[0]!.category).toBe(expectedCat);
    }
  });

  it("includes a hint listing searched categories when auto-expand finds 0 matches and tolerates partial failures", async () => {
    mockFetchPoe2ScoutPrices.mockImplementation(async (opts) => {
      const cat = opts?.category ?? "currency";
      if (cat === "incursion") {
        throw new Error("poe2scout HTTP 404");
      }
      return makeScoutResult(cat, []);
    });

    const dispatch = makeDispatch(async () => null);
    const args = { league: "Conquerors of Wraeclast", query: "Nonexistent Relic XYZ" };
    const res = await dispatch.handleToolsCall("p-none", callReq("poe2_prices_live", args), args, false, {});
    const sc = getStructured(res);

    expect(sc.auto_expanded).toBe(true);
    expect(sc.items).toEqual([]);
    expect(sc.total_items).toBe(0);
    expect(sc.category).toBe("all");
    const searched = sc.searched_categories as string[];
    expect(searched).toContain("currency");
    expect(searched).toContain("ultimatum");
    expect(searched).toContain("accessory");
    expect(searched).toContain("jewel");
    expect(searched).toContain("idol");
    expect(typeof sc.hint).toBe("string");
    expect(sc.hint as string).toContain("Nonexistent Relic XYZ");
    expect(sc.hint as string).toContain("ultimatum");
    expect(typeof sc.warning).toBe("string");
    expect(sc.warning as string).toContain("incursion");
  });

  it("applies limit to aggregated auto-expanded items while reporting total_items", async () => {
    mockFetchPoe2ScoutPrices.mockImplementation(async (opts) => {
      const cat = opts?.category ?? "currency";
      if (cat === "ultimatum") {
        return makeScoutResult(cat, [
          { name: "Soul Core of Jiquani", apiId: "sc-j", category: "ultimatum", priceEx: 40, quantity: 10 },
          { name: "Soul Core of Azcapa", apiId: "sc-a", category: "ultimatum", priceEx: 30, quantity: 10 },
        ]);
      }
      if (cat === "runes") {
        return makeScoutResult(cat, [
          { name: "Soul Core Shard", apiId: "sc-s", category: "runes", priceEx: 5, quantity: 10 },
        ]);
      }
      return makeScoutResult(cat, []);
    });

    const dispatch = makeDispatch(async () => null);
    const args = { league: "Conquerors of Wraeclast", query: "Soul Core", limit: 2 };
    const res = await dispatch.handleToolsCall("p-lim", callReq("poe2_prices_live", args), args, false, {});
    const sc = getStructured(res);

    expect(sc.auto_expanded).toBe(true);
    expect(sc.category).toBe("all");
    expect(sc.matched_categories).toEqual(["ultimatum", "runes"]);
    expect(sc.total_items).toBe(3);
    expect(sc.items).toHaveLength(2);
  });
});

describe("poe2_module(action=batch) Trade2 sequential pacing (Bug #2)", () => {
  it("runs 3 poe2_trade_upgrade(execute: true) calls sequentially and preserves order", async () => {
    let activeLive = 0;
    let maxActiveLive = 0;
    const events: string[] = [];

    const dispatch = makeDispatch(async (req) => {
      const params = req.params as { name: string; arguments: Record<string, unknown> };
      const slot = String(params.arguments.slot);
      activeLive += 1;
      maxActiveLive = Math.max(maxActiveLive, activeLive);
      events.push(`start:${slot}`);
      await new Promise((r) => setTimeout(r, 20));
      events.push(`end:${slot}`);
      activeLive -= 1;
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: { content: [{ type: "text", text: "" }], structuredContent: { slot } },
      };
    });

    const args = {
      action: "batch",
      calls: [
        { tool: "poe2_trade_upgrade", args: { slot: "Helmet", execute: true } },
        { tool: "poe2_trade_upgrade", args: { slot: "Boots", execute: true } },
        { tool: "poe2_trade_upgrade", args: { slot: "Gloves", execute: true } },
      ],
    };
    const res = await dispatch.handleToolsCall("b1", callReq("poe2_module", args), args, false, {});
    const sc = getStructured(res) as { results: Array<{ tool: string; ok: boolean; result: { slot: string } }> };

    expect(maxActiveLive).toBe(1);
    expect(events).toEqual([
      "start:Helmet",
      "end:Helmet",
      "start:Boots",
      "end:Boots",
      "start:Gloves",
      "end:Gloves",
    ]);
    expect(sc.results.map((r) => r.result.slot)).toEqual(["Helmet", "Boots", "Gloves"]);
    expect(sc.results.every((r) => r.ok)).toBe(true);
  });

  it("serializes all live Trade2 calls while running offline calls in parallel and preserving interleaved order", async () => {
    let activeLive = 0;
    let maxActiveLive = 0;
    let activeOffline = 0;
    let maxActiveOffline = 0;

    const liveIds = new Set(["l1", "l2", "l3", "l4", "l5"]);
    const dispatch = makeDispatch(
      async (req) => {
        const params = req.params as { name: string; arguments: Record<string, unknown> };
        const tag = String(params.arguments.tag);
        const isLive = liveIds.has(tag);
        if (isLive) {
          activeLive += 1;
          maxActiveLive = Math.max(maxActiveLive, activeLive);
        } else {
          activeOffline += 1;
          maxActiveOffline = Math.max(maxActiveOffline, activeOffline);
        }
        await new Promise((r) => setTimeout(r, isLive ? 15 : 25));
        if (isLive) {
          activeLive -= 1;
        } else {
          activeOffline -= 1;
        }
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: { content: [{ type: "text", text: "" }], structuredContent: { tag, tool: params.name } },
        };
      },
      { liveComps: true },
    );

    const args = {
      action: "batch",
      calls: [
        { tool: "poe2_whatif", args: { tag: "o1" } },
        { tool: "poe2_trade_search", args: { tag: "l1" } },
        { tool: "poe2_trade_url", args: { tag: "o2" } },
        { tool: "poe2_trade_upgrade", args: { tag: "l2" } },
        { tool: "poe2_trade_upgrade", args: { tag: "o3", execute: false } },
        { tool: "poe2_trade_upgrade_search", args: { tag: "l3" } },
        { tool: "poe2_price_item", args: { tag: "o4", live_comps: false } },
        { tool: "poe2_price_item", args: { tag: "l4" } },
      ],
    };
    const res = await dispatch.handleToolsCall("b2", callReq("poe2_module", args), args, false, {});
    const sc = getStructured(res) as { results: Array<{ tool: string; ok: boolean; result: { tag: string } }> };

    expect(maxActiveLive).toBe(1);
    expect(maxActiveOffline).toBeGreaterThanOrEqual(2);
    expect(sc.results.map((r) => r.result.tag)).toEqual(["o1", "l1", "o2", "l2", "o3", "l3", "o4", "l4"]);
    expect(sc.results.every((r) => r.ok)).toBe(true);
  });

  it("serializes poe2_price_item(live_comps: true) even when EXILE_MCP_LIVE_COMPS=0, and respects EXILE_MCP_LIVE_COMPS=0 when omitted", async () => {
    let activeLive = 0;
    let maxActiveLive = 0;
    const dispatch = makeDispatch(async (req) => {
      const params = req.params as { name: string; arguments: Record<string, unknown> };
      const tag = String(params.arguments.tag);
      if (tag.startsWith("live")) {
        activeLive += 1;
        maxActiveLive = Math.max(maxActiveLive, activeLive);
      }
      await new Promise((r) => setTimeout(r, 15));
      if (tag.startsWith("live")) activeLive -= 1;
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: { content: [{ type: "text", text: "" }], structuredContent: { tag } },
      };
    });

    const args = {
      action: "batch",
      calls: [
        { tool: "poe2_price_item", args: { tag: "live-1", live_comps: true } },
        { tool: "poe2_price_item", args: { tag: "live-2", live_comps: true } },
        { tool: "poe2_price_item", args: { tag: "off-env-1" } },
      ],
    };
    const res = await dispatch.handleToolsCall("b2-env", callReq("poe2_module", args), args, false, {});
    const sc = getStructured(res) as { results: Array<{ ok: boolean; result: { tag: string } }> };

    expect(maxActiveLive).toBe(1);
    expect(sc.results.map((r) => r.result.tag)).toEqual(["live-1", "live-2", "off-env-1"]);
  });

  it("serializes poe2_build_upgrade_plan and poe2_trade_bases (default execute), while parallelizing filters.execute=false", async () => {
    let activeLive = 0;
    let maxActiveLive = 0;
    let activeOffline = 0;
    let maxActiveOffline = 0;

    const dispatch = makeDispatch(async (req) => {
      const params = req.params as { name: string; arguments: Record<string, unknown> };
      const tag = String(params.arguments.tag);
      const isLive = tag.startsWith("live");
      if (isLive) {
        activeLive += 1;
        maxActiveLive = Math.max(maxActiveLive, activeLive);
      } else {
        activeOffline += 1;
        maxActiveOffline = Math.max(maxActiveOffline, activeOffline);
      }
      await new Promise((r) => setTimeout(r, 20));
      if (isLive) activeLive -= 1;
      else activeOffline -= 1;
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: { content: [{ type: "text", text: "" }], structuredContent: { tag } },
      };
    });

    const args = {
      action: "batch",
      calls: [
        { tool: "poe2_build_upgrade_plan", args: { tag: "live-plan" } },
        { tool: "poe2_trade_bases", args: { tag: "live-bases" } },
        { tool: "poe2_trade_upgrade", args: { tag: "off-1", filters: { execute: false } } },
        { tool: "poe2_craft_odds", args: { tag: "off-2" } },
      ],
    };
    const res = await dispatch.handleToolsCall("b3", callReq("poe2_module", args), args, false, {});
    const sc = getStructured(res) as { results: Array<{ ok: boolean; result: { tag: string } }> };

    expect(maxActiveLive).toBe(1);
    expect(maxActiveOffline).toBe(2);
    expect(sc.results.map((r) => r.result.tag)).toEqual(["live-plan", "live-bases", "off-1", "off-2"]);
  });
});

describe("poe2_meta_snapshot smart default action (Wave 3 #5b)", () => {
  it("defaults action to 'compare' when code_or_xml is passed without action", async () => {
    const pobCode = encodeXmlToPobCode(`<PathOfBuilding2>
      <Build className="Duelist" ascendClassName="Master at Arms" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true"><Gem nameSpec="Eviscerate" level="20" enabled="true"/></Skill>
      </Skills>
      <Items activeItemSet="1"><ItemSet id="1"/></Items>
    </PathOfBuilding2>`);
    const dispatch = makeDispatch(async () => null);
    const args = { code_or_xml: pobCode, fetch_live: false };
    const res = await dispatch.handleToolsCall("m1", callReq("poe2_meta_snapshot", args), args, false, {});
    const sc = getStructured(res);

    expect(sc.error).not.toBe("invalid_arguments");
    expect(sc.error).toBeUndefined();
    expect(sc.imported_character).toMatchObject({
      className: "Duelist",
      ascendancy: "Master at Arms",
      level: 92,
      mainSkill: "Eviscerate",
    });
    expect(sc.comparison).toBeDefined();
  });

  it("defaults action to 'list' when neither action nor code_or_xml is provided, and still rejects invalid explicit action", async () => {
    const dispatch = makeDispatch(async () => null);
    const listRes = await dispatch.handleToolsCall("m2", callReq("poe2_meta_snapshot", {}), {}, false, {});
    const listSc = getStructured(listRes);
    expect(listSc.error).toBeUndefined();
    expect(Array.isArray(listSc.snapshots)).toBe(true);

    const badArgs = { action: "not_an_action" };
    const badRes = await dispatch.handleToolsCall("m3", callReq("poe2_meta_snapshot", badArgs), badArgs, false, {});
    const badSc = getStructured(badRes);
    expect(badSc.error).toBe("invalid_arguments");
  });
});

describe("poe2_module compact batch and call compaction (Gap #3)", () => {
  const unchanged = (v: number) => ({ before: v, after: v, delta: 0, pct: 0 });
  const sharedProvenance = {
    engine: "exile-mcp",
    version: "1.99.0",
    patch: "1.0.1",
    verifiedByRulesEngine: true,
    confidence: "authoritative",
    data_vintage: "PoE2 1.0.1 · gamedb 2026-12-30 · tree 0.27 · bundled",
  };
  const sharedConstraints = {
    min_life: 2400,
    min_ele_overcap_pct: 30,
    locked_slots: ["Weapon 1", "Body Armour"],
  };

  function makeWhatIfPayload(idx: number, opts: { withWarning?: boolean; withRegression?: boolean; dpsDelta?: number; lifeDelta?: number } = {}) {
    const dpsDelta = opts.dpsDelta ?? idx * 12500;
    const lifeDelta = opts.lifeDelta ?? 0;
    return {
      character: { className: "Mercenary", ascendancy: "Witchhunter", level: 94, mainSkill: "Eviscerate", source: "pob-code" },
      bonded_active: false,
      changes_applied: [],
      dps: {
        main_skill: {
          skill: "Eviscerate",
          before: 100000,
          after: 100000 + dpsDelta,
          delta: dpsDelta,
          pct: dpsDelta === 0 ? 0 : Math.round((dpsDelta / 100000) * 10000) / 100,
        },
        full_dps: unchanged(100000),
        per_skill: [],
        speed: unchanged(2.4),
        crit_chance: unchanged(42.5),
        crit_multiplier: unchanged(310),
      },
      defence: {
        Life: lifeDelta === 0 ? unchanged(2600) : { before: 2600, after: 2600 + lifeDelta, delta: lifeDelta, pct: Math.round((lifeDelta / 2600) * 10000) / 100 },
        EnergyShield: unchanged(450),
        Mana: unchanged(900),
        Spirit: unchanged(120),
        SpiritUnreserved: unchanged(20),
        Armour: unchanged(12500),
        Evasion: unchanged(4200),
        EvadeChance: unchanged(35),
        BlockChance: unchanged(48),
        TotalEHP: unchanged(48500),
      },
      resistances: {
        fire: unchanged(75),
        cold: unchanged(75),
        lightning: unchanged(75),
        chaos: unchanged(42),
      },
      attributes: {
        str: { have: unchanged(165), required: unchanged(140), met_after: true },
        dex: { have: unchanged(182), required: unchanged(155), met_after: true },
        int: { have: unchanged(98), required: unchanged(88), met_after: true },
      },
      max_hit_taken: {
        physical: unchanged(18500),
        fire: unchanged(42000),
        cold: unchanged(42000),
        lightning: unchanged(42000),
        chaos: unchanged(16200),
      },
      build_health: {
        passed: !opts.withRegression,
        violation_count: opts.withRegression ? 1 : 0,
        warning_count: opts.withWarning ? 1 : 0,
        violations: [],
        unbacked_config_flags: [],
        suggested_fixes: [],
      },
      invariants_passed: !opts.withRegression,
      invariant_regressions: opts.withRegression
        ? [{ id: "breaks_res_cap", severity: "error", category: "resistances", message: "Cold res drops to 68%", fix: "Add Cold Res" }]
        : [],
      multi_ws_summary: [
        {
          skill: "Eviscerate",
          weapon_set: 1,
          dps: 100000 + dpsDelta,
          ehp: 48500,
          armour: 12500,
          worst_exposed_res_pct: 75,
          net_life_sustain_per_sec: 120,
          net_mana_sustain_per_sec: 40,
          self_drain_alert: false,
          self_drain_active: false,
          exposure_alert: false,
          exposure_under_cap: false,
        },
      ],
      warnings: opts.withWarning ? ["Socket-bound rune on Helmet locks 1 socket."] : [],
      pool_provenance: "bundled:data/mod-pools-1.0.json",
      active_constraints: sharedConstraints,
      provenance: sharedProvenance,
      next_tools: [{ tool: "poe2_trade_upgrade", reason: "Check live listings" }],
      elicitation_hint: { supported: false, message: "Provide league" },
      feedback_hint: "Report issues via poe2_submit_feedback.",
      ui_card: { kind: "whatif", title: `Candidate ${idx}` },
      engine: "luajit",
    };
  }

  it("hoists repeated provenance and active_constraints, strips boilerplate/empty arrays, collapses unchanged diffs, and shrinks a 5-call poe2_whatif batch by >= 50%", async () => {
    const dispatch = makeDispatch(async (req) => {
      const params = req.params as { name: string; arguments: Record<string, unknown> };
      const idx = Number(String(params.arguments.code_or_xml ?? "0").replace("build-", ""));
      const payload = makeWhatIfPayload(idx, {
        withWarning: idx === 1,
        withRegression: idx === 2,
        lifeDelta: idx === 2 ? -180 : 0,
      });
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          structuredContent: payload,
        },
      };
    });

    const calls = [0, 1, 2, 3, 4].map((idx) => ({ tool: "poe2_whatif", args: { code_or_xml: `build-${idx}` } }));
    const fullRes = await dispatch.handleToolsCall("wf-full", callReq("poe2_module", { action: "batch", calls }), { action: "batch", calls }, false, {});
    const compactRes = await dispatch.handleToolsCall(
      "wf-compact",
      callReq("poe2_module", { action: "batch", compact: true, calls }),
      { action: "batch", compact: true, calls },
      false,
      {},
    );

    const fullJson = JSON.stringify(getStructured(fullRes));
    const compactSc = getStructured(compactRes);
    const compactJson = JSON.stringify(compactSc);
    const reductionPct = ((fullJson.length - compactJson.length) / fullJson.length) * 100;

    expect(reductionPct).toBeGreaterThanOrEqual(50);

    // Top-level hoisted provenance and active_constraints preserved accurately
    expect(compactSc.provenance).toMatchObject({
      engine: "exile-mcp",
      verifiedByRulesEngine: true,
      confidence: "authoritative",
    });
    expect(compactSc.active_constraints).toEqual(sharedConstraints);

    const compactResults = compactSc.results as Array<{ tool: string; ok: boolean; result: Record<string, unknown> }>;
    expect(compactResults).toHaveLength(5);

    for (let i = 0; i < compactResults.length; i++) {
      const r = compactResults[i]!.result;
      expect(r.provenance).toBeUndefined();
      expect(r.active_constraints).toBeUndefined();
      expect(r.pool_provenance).toBeUndefined();
      expect(r.ui_card).toBeUndefined();
      expect(r.next_tools).toBeUndefined();
      expect(r.elicitation_hint).toBeUndefined();
      expect(r.feedback_hint).toBeUndefined();
      expect(r.changes_applied).toBeUndefined();
      expect(r.bonded_active).toBe(false);
      expect(Array.isArray(r.multi_ws_summary)).toBe(true);

      const dps = r.dps as Record<string, unknown>;
      expect(dps.per_skill).toBeUndefined();
      expect(dps.speed).toBe(2.4);
      expect(dps.crit_chance).toBe(42.5);
      expect(dps.crit_multiplier).toBe(310);
      expect(dps.full_dps).toBe(100000);
      expect(dps.main_skill).toMatchObject({ skill: "Eviscerate", before: 100000, after: 100000 + i * 12500 });

      const resists = r.resistances as Record<string, unknown>;
      expect(resists).toEqual({ fire: 75, cold: 75, lightning: 75, chaos: 42 });
      const maxHits = r.max_hit_taken as Record<string, unknown>;
      expect(maxHits).toEqual({ physical: 18500, fire: 42000, cold: 42000, lightning: 42000, chaos: 16200 });
      const attrs = r.attributes as Record<string, Record<string, unknown>>;
      expect(attrs.str).toEqual({ have: 165, required: 140, met_after: true });

      const bh = r.build_health as Record<string, unknown>;
      expect(bh.violations).toBeUndefined();
      expect(bh.unbacked_config_flags).toBeUndefined();
      expect(bh.suggested_fixes).toBeUndefined();
    }

    // Empty arrays dropped, non-empty warnings & regressions & non-zero deltas preserved
    expect(compactResults[0]!.result.warnings).toBeUndefined();
    expect(compactResults[0]!.result.invariant_regressions).toBeUndefined();
    expect((compactResults[0]!.result.defence as Record<string, unknown>).Life).toBe(2600);

    expect(compactResults[1]!.result.warnings).toEqual(["Socket-bound rune on Helmet locks 1 socket."]);
    expect(compactResults[2]!.result.invariants_passed).toBe(false);
    expect(compactResults[2]!.result.invariant_regressions).toHaveLength(1);
    expect((compactResults[2]!.result.defence as Record<string, unknown>).Life).toEqual({
      before: 2600,
      after: 2420,
      delta: -180,
      pct: -6.92,
    });
  });

  it("preserves full uncompressed entries when compact is false or omitted", async () => {
    const dispatch = makeDispatch(async (req) => {
      const payload = makeWhatIfPayload(1);
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          structuredContent: payload,
        },
      };
    });

    const calls = [
      { tool: "poe2_whatif", args: { code_or_xml: "build-1" } },
      { tool: "poe2_whatif", args: { code_or_xml: "build-2" } },
    ];
    for (const extra of [{}, { compact: false }] as const) {
      const res = await dispatch.handleToolsCall("wf-raw", callReq("poe2_module", { action: "batch", calls, ...extra }), { action: "batch", calls, ...extra }, false, {});
      const sc = getStructured(res);
      expect(sc.active_constraints).toBeUndefined();
      const first = (sc.results as Array<{ result: Record<string, unknown> }>)[0]!.result;
      expect(first.provenance).toEqual(sharedProvenance);
      expect(first.active_constraints).toEqual(sharedConstraints);
      expect(first.pool_provenance).toBe("bundled:data/mod-pools-1.0.json");
      expect(first.changes_applied).toEqual([]);
      expect(first.warnings).toEqual([]);
      expect(first.invariant_regressions).toEqual([]);
      expect((first.dps as Record<string, unknown>).per_skill).toEqual([]);
      expect((first.dps as Record<string, unknown>).speed).toEqual(unchanged(2.4));
      expect((first.defence as Record<string, unknown>).Life).toEqual(unchanged(2600));
    }
  });

  it("keeps distinct per-entry provenance intact when batch mixes verified and heuristic results", async () => {
    const heuristicProv = {
      engine: "exile-mcp",
      version: "1.99.0",
      patch: "1.0.1",
      verifiedByRulesEngine: false,
      confidence: "heuristic",
      data_vintage: "PoE2 1.0.1 · bundled",
    };
    const dispatch = makeDispatch(async (req) => {
      const params = req.params as { name: string };
      const payload =
        params.name === "poe2_whatif"
          ? makeWhatIfPayload(0)
          : { estimate: 12, provenance: heuristicProv, warnings: [], next_tools: [] };
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          structuredContent: payload,
        },
      };
    });

    const args = {
      action: "batch",
      compact: true,
      calls: [
        { tool: "poe2_whatif", args: {} },
        { tool: "poe2_whatif", args: {} },
        { tool: "poe2_price_item", args: {} },
      ],
    };
    const res = await dispatch.handleToolsCall("wf-mix", callReq("poe2_module", args), args, false, {});
    const sc = getStructured(res);
    const items = sc.results as Array<{ tool: string; result: Record<string, unknown> }>;

    expect(sc.provenance).toMatchObject({ verifiedByRulesEngine: false, confidence: "unverified" });
    // Verified entries keep their own provenance because the batch envelope cannot claim authoritative=true
    expect(items[0]!.result.provenance).toEqual(sharedProvenance);
    expect(items[1]!.result.provenance).toEqual(sharedProvenance);
    expect(items[2]!.result.provenance).toEqual(heuristicProv);
    expect(items[2]!.result.warnings).toBeUndefined();
    expect(items[2]!.result.next_tools).toBeUndefined();
  });

  it("supports compact: true on poe2_module(action=call) while keeping provenance", async () => {
    const dispatch = makeDispatch(async (req) => {
      const payload = makeWhatIfPayload(1, { lifeDelta: 120 });
      return {
        jsonrpc: "2.0",
        id: req.id,
        result: {
          content: [{ type: "text", text: JSON.stringify(payload) }],
          structuredContent: payload,
        },
      };
    });

    const args = { action: "call", tool: "poe2_whatif", compact: true, args: {} };
    const res = await dispatch.handleToolsCall("wf-call-compact", callReq("poe2_module", args), args, false, {});
    const sc = getStructured(res);

    expect(sc.provenance).toEqual(sharedProvenance);
    expect(sc.pool_provenance).toBeUndefined();
    expect(sc.changes_applied).toBeUndefined();
    expect(sc.warnings).toBeUndefined();
    expect(sc.next_tools).toBeUndefined();
    expect((sc.dps as Record<string, unknown>).speed).toBe(2.4);
    expect((sc.defence as Record<string, unknown>).Life).toEqual({
      before: 2600,
      after: 2720,
      delta: 120,
      pct: 4.62,
    });
    expect((sc.defence as Record<string, unknown>).Armour).toBe(12500);
    // Ensure content[0].text is kept in sync with compacted structuredContent
    const text = (res.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(text)).toEqual(sc);
  });
});
