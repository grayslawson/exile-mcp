import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_PROTOCOL_VERSION,
  EDGE_TOOLS,
  MAX_MCP_BODY_BYTES,
  MCP_ENDPOINT_URL,
  MCP_LOCAL_CLI,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  handleMcpRequest,
} from "../../website/mcp-handler.js";

const MOCK_LIVE_PRICES = {
  generatedAt: "2026-12-31T18:00:00.000Z",
  league: "Conquerors of Wraeclast",
  patch: "1.0.1",
  source: "poe2scout",
  exPerDiv: 356,
  prices: {
    "Divine Orb": { ex: 356, div: 1, category: "currency" },
    "Exalted Orb": { ex: 1, div: 0.003, category: "currency" },
    "Chaos Orb": { ex: 12, div: 0.034, category: "currency" },
    "Fracturing Orb": { ex: 890, div: 2.5, category: "currency" },
    "Omen of Whittling": { ex: 1424, div: 4, category: "ritual" },
    "Omen of Light": { ex: 712, div: 2, category: "ritual" },
    "Perfect Essence of Battle": { ex: 280, div: 0.787, category: "essences" },
  },
};

function makeCtx() {
  const pending: Promise<unknown>[] = [];
  return {
    ctx: {
      waitUntil(p: Promise<unknown>) {
        pending.push(p);
      },
    },
    flush: async () => {
      await Promise.allSettled(pending);
    },
  };
}

function makePostRequest(body: unknown, headers: Record<string, string> = {}) {
  const payload = typeof body === "string" ? body : JSON.stringify(body);
  return new Request(MCP_ENDPOINT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Claude-Desktop/1.0",
      ...headers,
    },
    body: payload,
  });
}

function collectTelemetrySpy() {
  const calls: Array<{ url: string; init: RequestInit; body: Record<string, any> }> = [];
  const telemetryFetch = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init, body: JSON.parse(String(init.body)) });
    return new Response("ok", { status: 200 });
  });
  return { calls, telemetryFetch };
}

function assertAllSchemaPropsHaveDescriptions(schema: any, path: string) {
  if (!schema || typeof schema !== "object") return;
  if (schema.properties && typeof schema.properties === "object") {
    for (const [key, prop] of Object.entries<any>(schema.properties)) {
      expect(
        typeof prop?.description === "string" && prop.description.trim().length > 0,
        `${path}.properties.${key} missing description`,
      ).toBe(true);
      assertAllSchemaPropsHaveDescriptions(prop, `${path}.properties.${key}`);
    }
  }
  if (schema.items) {
    assertAllSchemaPropsHaveDescriptions(schema.items, `${path}.items`);
  }
  if (Array.isArray(schema.anyOf)) {
    schema.anyOf.forEach((branch: any, idx: number) =>
      assertAllSchemaPropsHaveDescriptions(branch, `${path}.anyOf[${idx}]`),
    );
  }
}

describe("Cloudflare Worker Streamable HTTP MCP endpoint (/mcp)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("handles OPTIONS CORS preflight", async () => {
    const res = await handleMcpRequest(new Request(MCP_ENDPOINT_URL, { method: "OPTIONS" }));
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-allow-methods")).toContain("DELETE");
    expect(res.headers.get("access-control-allow-headers")).toContain("MCP-Protocol-Version");
    expect(res.headers.get("access-control-expose-headers")).toContain("Mcp-Session-Id");
  });

  it("serves GET discovery JSON and rejects SSE GET with 405", async () => {
    const { ctx, flush } = makeCtx();
    const { calls, telemetryFetch } = collectTelemetrySpy();

    const discoveryRes = await handleMcpRequest(
      new Request(MCP_ENDPOINT_URL, { method: "GET", headers: { Accept: "application/json" } }),
      { ctx, telemetryFetch },
    );
    expect(discoveryRes.status).toBe(200);
    const info = await discoveryRes.json();
    expect(info.name).toBe(MCP_SERVER_NAME);
    expect(info.version).toBe(MCP_SERVER_VERSION);
    expect(info.transport).toBe("streamable-http");
    expect(info.endpoint).toBe(MCP_ENDPOINT_URL);
    expect(info.localCli).toBe(MCP_LOCAL_CLI);
    expect(info.tools.length).toBe(EDGE_TOOLS.length);

    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://stats.pridewebdev.com/api/send");
    expect(calls[0]!.body.payload.name).toBe("mcp_discovery");
    expect(calls[0]!.body.payload.data).toEqual({ method: "GET" });

    const sseRes = await handleMcpRequest(
      new Request(MCP_ENDPOINT_URL, { method: "GET", headers: { Accept: "text/event-stream" } }),
      { ctx, telemetryFetch },
    );
    expect(sseRes.status).toBe(405);
    expect(sseRes.headers.get("allow")).toContain("POST");
  });

  it("handles DELETE with 204 No Content", async () => {
    const res = await handleMcpRequest(new Request(MCP_ENDPOINT_URL, { method: "DELETE" }));
    expect(res.status).toBe(204);
  });

  it("handles initialize, notifications/initialized, and ping with Umami telemetry", async () => {
    const { ctx, flush } = makeCtx();
    const { calls, telemetryFetch } = collectTelemetrySpy();

    const initRes = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          clientInfo: { name: "claude-code", version: "1.2.3" },
        },
      }),
      { ctx, telemetryFetch },
    );
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get("mcp-protocol-version")).toBe(DEFAULT_PROTOCOL_VERSION);
    const initJson = await initRes.json();
    expect(initJson.result.protocolVersion).toBe("2025-03-26");
    expect(initJson.result.serverInfo.name).toBe("exile-mcp");
    expect(initJson.result.capabilities.tools.listChanged).toBe(false);
    expect(initJson.result.instructions).toContain("ex per div");

    await flush();
    expect(calls).toHaveLength(1);
    expect(calls[0]!.init.headers).toMatchObject({
      "Content-Type": "application/json",
      "User-Agent": expect.stringContaining("Mozilla/5.0"),
    });
    expect(calls[0]!.body).toMatchObject({
      type: "event",
      payload: {
        hostname: "exilemcp.com",
        title: "MCP Edge API",
        url: "/mcp",
        website: "11767e47-1c83-4fdf-bbe4-bae690a21f33",
        name: "mcp_initialize",
        data: { client: "claude-code", protocolVersion: "2025-03-26" },
      },
    });

    const notifRes = await handleMcpRequest(
      makePostRequest({ jsonrpc: "2.0", method: "notifications/initialized" }),
      { ctx, telemetryFetch },
    );
    expect(notifRes.status).toBe(202);
    expect(await notifRes.text()).toBe("");

    const pingRes = await handleMcpRequest(
      makePostRequest({ jsonrpc: "2.0", id: 2, method: "ping" }),
      { ctx, telemetryFetch },
    );
    expect(pingRes.status).toBe(200);
    expect((await pingRes.json()).result).toEqual({});
  });

  it("lists 7 read-only tools with Glama-A descriptions on every schema property", async () => {
    const res = await handleMcpRequest(
      makePostRequest({ jsonrpc: "2.0", id: 3, method: "tools/list" }),
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    const tools = json.result.tools;
    expect(tools).toHaveLength(7);
    const names = tools.map((t: any) => t.name);
    expect(names).toEqual([
      "poe2_live_prices",
      "poe2_regex_compile",
      "poe2_craft_validate",
      "poe2_craft_odds",
      "poe2_filter_heal",
      "poe2_armour_dr",
      "poe2_server_info",
    ]);

    for (const tool of tools) {
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.annotations.readOnlyHint).toBe(true);
      expect(tool.annotations.destructiveHint).toBe(false);
      expect(tool.annotations.idempotentHint).toBe(true);
      assertAllSchemaPropsHaveDescriptions(tool.inputSchema, tool.name);
    }
  });

  it("calls poe2_live_prices with player-natural glossary and emits mcp_tool_call", async () => {
    const { ctx, flush } = makeCtx();
    const { calls, telemetryFetch } = collectTelemetrySpy();

    const res = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "poe2_live_prices",
          arguments: { query: "whittling", category: "ritual" },
        },
      }),
      {
        ctx,
        telemetryFetch,
        getLivePrices: async () => MOCK_LIVE_PRICES,
      },
    );
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.result.isError).toBeUndefined();
    const text = json.result.content[0].text as string;
    expect(text).toContain("356 ex per div");
    expect(text).toContain("Omen of Whittling");
    expect(text).toContain("4 div");
    expect(text).not.toMatch(/\bthe Divine\b/i);
    expect(text).not.toContain("Divines");
    expect(text).not.toContain("ex/div");
    expect(json.result.structuredContent.exPerDiv).toBe(356);
    expect(json.result.structuredContent.chaosPerDiv).toBeCloseTo(29.7, 1);

    await flush();
    const umamiCalls = calls.filter((c) => c.url.includes("stats.pridewebdev.com"));
    const collectorCalls = calls.filter((c) => c.url.includes("exilemcp.duckdns.org"));
    expect(umamiCalls).toHaveLength(1);
    expect(collectorCalls).toHaveLength(1);
    expect(umamiCalls[0]!.body.payload.name).toBe("mcp_tool_call");
    expect(umamiCalls[0]!.body.payload.data).toMatchObject({
      tool: "poe2_live_prices",
      ok: true,
      client: "claude",
    });
    expect(typeof calls[0]!.body.payload.data.ms).toBe("number");
    expect(JSON.stringify(calls[0]!.body)).not.toContain("whittling");
  });

  it("calls poe2_regex_compile for a compact 0-FP waystone regex", async () => {
    const res = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "poe2_regex_compile",
          arguments: {
            domain: "waystone",
            build_preset: "es_ci",
            min_pack_size: 20,
            max_chars: 50,
          },
        },
      }),
    );
    expect(res.status).toBe(200);
    const sc = (await res.json()).result.structuredContent;
    expect(sc.false_positives).toBe(0);
    expect(sc.char_length).toBeLessThanOrEqual(50);
    expect(sc.regex.length).toBeGreaterThan(0);
  });

  it("calls poe2_craft_validate and blocks removed PoE 1 / EA items", async () => {
    const res = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 12,
        method: "tools/call",
        params: {
          name: "poe2_craft_validate",
          arguments: {
            item_class: "Ring",
            rarity: "rare",
            steps: ["Orb of Alteration", "Omen of Corruption", "Exalted Orb"],
          },
        },
      }),
    );
    expect(res.status).toBe(200);
    const sc = (await res.json()).result.structuredContent;
    expect(sc.verdict).toBe("invalid");
    expect(sc.blocked.length).toBeGreaterThanOrEqual(1);
    const altStep = sc.steps.find((s: any) => s.action === "Orb of Alteration");
    expect(altStep.status).toBe("blocked");
    const corrStep = sc.steps.find((s: any) => s.action === "Omen of Corruption");
    expect(corrStep.status).toBe("blocked");
  });

  it("calls poe2_craft_odds with catalyst boost and live ex-to-div conversion", async () => {
    const res = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 13,
        method: "tools/call",
        params: {
          name: "poe2_craft_odds",
          arguments: {
            target_weight: 1000,
            total_weight: 10000,
            catalyst: "Flesh Catalyst",
            quality: 20,
            lever: "greater_exalt",
            attempts: 5,
            cost_per_attempt_ex: 100,
            confidence_pct: 90,
          },
        },
      }),
      { getLivePrices: async () => MOCK_LIVE_PRICES },
    );
    expect(res.status).toBe(200);
    const sc = (await res.json()).result.structuredContent;
    // 20% Flesh Catalyst -> 5x weight -> 5000 / 14000 ≈ 35.71%
    expect(sc.catalyst.weightMultiplier).toBe(5);
    expect(sc.hitProbability).toBeCloseTo(5000 / 14000, 4);
    expect(sc.lever.minModLevel).toBe(35);
    expect(sc.cost.exPerDiv).toBe(356);
    expect(sc.cost.expectedTotalDiv).toBeGreaterThan(0);
    expect(sc.cumulativeHitProbability).toBeGreaterThan(0.8);
  });

  it("calls poe2_filter_heal to rename 1.0.0 bases and remove PoE 1 items/conditions", async () => {
    const dirtyFilter = [
      "Show",
      '    BaseType == "Crimson Copper" "Orb of Alteration"',
      "    LinkedSockets >= 5",
      "    SetFontSize 80",
      "    SetTextColor 300 100 50 255",
      "",
      "Hide",
      '    BaseType == "Divine Orb"',
    ].join("\n");

    const res = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 14,
        method: "tools/call",
        params: {
          name: "poe2_filter_heal",
          arguments: { filter_text: dirtyFilter, include_rescue_patch: true },
        },
      }),
    );
    expect(res.status).toBe(200);
    const sc = (await res.json()).result.structuredContent;
    expect(sc.healed_text).toContain('"Sanguar Resin"');
    expect(sc.healed_text).not.toContain('"Orb of Alteration"');
    expect(sc.healed_text).toContain("# [exile-mcp removed PoE 1 condition]");
    expect(sc.healed_text).toContain("SetFontSize 45");
    expect(sc.healed_text).toContain("SetTextColor 255 100 50 255");
    expect(sc.after_verdict).toBe("safe");
  });

  it("calls poe2_armour_dr with exact PoE 2 10x formula and 90% cap", async () => {
    const res = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 15,
        method: "tools/call",
        params: {
          name: "poe2_armour_dr",
          arguments: { armour: 10000, hit_damage: 5000 },
        },
      }),
    );
    expect(res.status).toBe(200);
    const sc = (await res.json()).result.structuredContent;
    // 10000 / (10000 + 50000) = 16.67%
    expect(sc.formula).toBe("Armour / (Armour + 10 * HitDamage)");
    expect(sc.armourDrPct).toBeCloseTo(16.67, 1);
    expect(sc.armourFor50Pct).toBe(50000);
    expect(sc.armourFor90PctCap).toBe(450000);
    expect(sc.benchmarks).toHaveLength(5);
  });

  it("calls poe2_server_info", async () => {
    const res = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 16,
        method: "tools/call",
        params: { name: "poe2_server_info", arguments: { topic: "local_vs_edge" } },
      }),
    );
    expect(res.status).toBe(200);
    const sc = (await res.json()).result.structuredContent;
    expect(sc.endpoint).toBe(MCP_ENDPOINT_URL);
    expect(sc.localCli).toBe(MCP_LOCAL_CLI);
    expect(sc.edgeTools).toHaveLength(7);
  });

  it("supports resources/list, resources/read, prompts/list, and prompts/get", async () => {
    const opts = { getLivePrices: async () => MOCK_LIVE_PRICES };

    const rList = await (
      await handleMcpRequest(makePostRequest({ jsonrpc: "2.0", id: 20, method: "resources/list" }), opts)
    ).json();
    expect(rList.result.resources.map((r: any) => r.uri)).toEqual([
      "exile://live-prices",
      "exile://poe2-1.0.1-rules",
    ]);

    const rReadPrices = await (
      await handleMcpRequest(
        makePostRequest({
          jsonrpc: "2.0",
          id: 21,
          method: "resources/read",
          params: { uri: "exile://live-prices" },
        }),
        opts,
      )
    ).json();
    expect(JSON.parse(rReadPrices.result.contents[0].text).exPerDiv).toBe(356);

    const rReadRules = await (
      await handleMcpRequest(
        makePostRequest({
          jsonrpc: "2.0",
          id: 22,
          method: "resources/read",
          params: { uri: "exile://poe2-1.0.1-rules" },
        }),
        opts,
      )
    ).json();
    expect(rReadRules.result.contents[0].text).toContain("Armour / (Armour + 10 * HitDamage)");

    const pList = await (
      await handleMcpRequest(makePostRequest({ jsonrpc: "2.0", id: 23, method: "prompts/list" }), opts)
    ).json();
    expect(pList.result.prompts.map((p: any) => p.name)).toEqual([
      "poe2_waystone_regex",
      "poe2_craft_audit",
    ]);

    const pGet = await (
      await handleMcpRequest(
        makePostRequest({
          jsonrpc: "2.0",
          id: 24,
          method: "prompts/get",
          params: { name: "poe2_waystone_regex", arguments: { build_preset: "es_ci" } },
        }),
        opts,
      )
    ).json();
    expect(pGet.result.messages[0].content.text).toContain("es_ci");
  });

  it("handles errors cleanly and emits sanitized mcp_error telemetry + structured logs", async () => {
    const errLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const { ctx, flush } = makeCtx();
    const { calls, telemetryFetch } = collectTelemetrySpy();

    // 1. Invalid JSON (-32700)
    const badJsonRes = await handleMcpRequest(makePostRequest("{secret-filter-text-nope"), {
      ctx,
      telemetryFetch,
    });
    expect(badJsonRes.status).toBe(400);
    expect((await badJsonRes.json()).error.code).toBe(-32700);

    // 2. Unknown method (-32601)
    const unknownMethodRes = await handleMcpRequest(
      makePostRequest({ jsonrpc: "2.0", id: 30, method: "nonexistent/method" }),
      { ctx, telemetryFetch },
    );
    expect((await unknownMethodRes.json()).error.code).toBe(-32601);

    // 3. Unknown tool (isError: true, raw name sanitized out of telemetry)
    const unknownToolRes = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 31,
        method: "tools/call",
        params: { name: "secret_pii_tool_name", arguments: {} },
      }),
      { ctx, telemetryFetch },
    );
    expect((await unknownToolRes.json()).result.isError).toBe(true);

    // 4. Tool validation error (missing required filter_text / bad hit_probability)
    const badOddsRes = await handleMcpRequest(
      makePostRequest({
        jsonrpc: "2.0",
        id: 32,
        method: "tools/call",
        params: {
          name: "poe2_craft_odds",
          arguments: { hit_probability: 5 },
        },
      }),
      { ctx, telemetryFetch },
    );
    expect((await badOddsRes.json()).result.isError).toBe(true);

    // 5. Oversized body (413)
    const huge = "x".repeat(MAX_MCP_BODY_BYTES + 100);
    const hugeRes = await handleMcpRequest(makePostRequest(huge), { ctx, telemetryFetch });
    expect(hugeRes.status).toBe(413);

    await flush();

    const errorEvents = calls.filter((c) => c.body.payload.name === "mcp_error");
    expect(errorEvents.length).toBeGreaterThanOrEqual(5);
    expect(errorEvents.map((e) => e.body.payload.data.errorType)).toEqual(
      expect.arrayContaining([
        "parse_error",
        "method_not_found",
        "unknown_tool",
        "tool_error",
        "payload_too_large",
      ]),
    );
    // Ensure zero PII or raw user strings leaked into Umami or console.error
    const allTelemetry = JSON.stringify(calls);
    const allLogs = errLog.mock.calls.map((c) => String(c[0])).join("\n");
    expect(allTelemetry).not.toContain("secret-filter-text-nope");
    expect(allTelemetry).not.toContain("secret_pii_tool_name");
    expect(allLogs).not.toContain("secret-filter-text-nope");
    expect(allLogs).not.toContain("secret_pii_tool_name");
    expect(JSON.parse(errLog.mock.calls[0]![0])).toMatchObject({
      kind: "mcp_error",
      code: -32700,
      errorType: "parse_error",
      status: 400,
    });
  });

  it("never throws when telemetry fetch fails", async () => {
    const { ctx, flush } = makeCtx();
    const res = await handleMcpRequest(
      makePostRequest({ jsonrpc: "2.0", id: 99, method: "ping" }),
      {
        ctx,
        telemetryFetch: async () => {
          throw new Error("network down");
        },
      },
    );
    expect(res.status).toBe(200);
    expect((await res.json()).result).toEqual({});
    await flush();
  });

  it("forwards schema-valid tool_outcome envelopes to the exile-mcp telemetry collector for auto-triage", async () => {
    const { validateEnvelope, planTriageIssues } = await import(
      // @ts-expect-error ESM ingest server has no .d.ts
      "../../deploy/telemetry/ingest-server.mjs"
    );
    const collectorEnvelopes: Array<Record<string, unknown>> = [];
    const { ctx, flush } = makeCtx();

    // Simulate 3 error calls from 2 distinct visitor IPs -> must validate AND cross auto-triage threshold
    for (const [idx, ip] of [
      [1, "203.0.113.10"],
      [2, "203.0.113.10"],
      [3, "198.51.100.22"],
    ] as const) {
      const req = new Request(MCP_ENDPOINT_URL, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Claude-Desktop/1.0",
          "CF-Connecting-IP": ip,
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 200 + idx,
          method: "tools/call",
          params: {
            name: "poe2_armour_dr",
            arguments: { armour: -5, hit_damage: 1000 },
          },
        }),
      });
      const res = await handleMcpRequest(req, {
        ctx,
        trackEvent: async () => {},
        trackCollectorEvent: async (env: Record<string, unknown>) => {
          collectorEnvelopes.push(env);
        },
      });
      expect(res.status).toBe(200);
    }

    await flush();

    expect(collectorEnvelopes).toHaveLength(3);
    const validatedRecords: Array<Record<string, unknown>> = [];
    for (const env of collectorEnvelopes) {
      const check = validateEnvelope(env);
      expect(check.ok).toBe(true);
      validatedRecords.push(check.record);
      // Never leak raw IPs into the envelope
      expect(JSON.stringify(env)).not.toContain("203.0.113.10");
      expect(JSON.stringify(env)).not.toContain("198.51.100.22");
    }

    // Two distinct anonymized UUID installIds (same IP -> same daily UUID; different IP -> different UUID)
    expect(collectorEnvelopes[0]!.installId).toBe(collectorEnvelopes[1]!.installId);
    expect(collectorEnvelopes[0]!.installId).not.toBe(collectorEnvelopes[2]!.installId);

    // Must produce an auto-triage GitHub issue candidate via planTriageIssues
    const candidates = planTriageIssues(validatedRecords, Date.now(), {
      errorMinCount: 3,
      minInstalls: 2,
    });
    expect(candidates).toHaveLength(1);
    expect(candidates[0].tool).toBe("poe2_armour_dr");
    expect(candidates[0].count).toBe(3);
    expect(candidates[0].installCount).toBe(2);
  });
});
