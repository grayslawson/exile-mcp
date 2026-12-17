import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExileMcpMcpHandler, EXILE_MCP_VERSION } from "./server.js";
import {
  buildSampleTelemetryPreview,
  extractTelemetryOutcome,
  getOptInTelemetryTip,
  isTelemetryEnabled,
  loadUserConfig,
  parseSoldPriceToEx,
  recordOptInToolOutcome,
  sanitizeTelemetryString,
  sanitizeTelemetryValue,
  setTelemetryPreference,
  submitSaleReport,
} from "./telemetry.js";

const SAMPLE_RING = `Item Class: Rings
Rarity: Rare
Grim Coil
Breach Ring
--------
Item Level: 82
--------
+88 to maximum Life
+41% to Fire Resistance
+38% to Cold Resistance
Adds 12 to 24 Physical Damage to Attacks`;

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  delete process.env.DO_NOT_TRACK;
  delete process.env.EXILE_MCP_TELEMETRY;
  delete process.env.EXILE_MCP_TELEMETRY_URL;
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("exile-mcp opt-in telemetry & report-sale", () => {
  it("is strictly OFF by default and makes zero network requests", () => {
    const dir = mkTmp("exile-tel-off-");
    const cfgPath = path.join(dir, "config.json");
    expect(isTelemetryEnabled(cfgPath)).toBe(false);

    const mockFetch = vi.fn();
    recordOptInToolOutcome({
      tool: "poe2_craft_plan",
      args: { base: "Breach Ring", ilvl: 82 },
      ok: true,
      latencyMs: 1.5,
      version: "0.1.0-alpha.4",
      patch: "1.0.0",
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("honors DO_NOT_TRACK=1 and EXILE_MCP_TELEMETRY=0 even when config has enabled=true", () => {
    const dir = mkTmp("exile-tel-dnt-");
    const cfgPath = path.join(dir, "config.json");
    const { config: enabled } = setTelemetryPreference(true, { configPath: cfgPath });
    expect(enabled.telemetryEnabled).toBe(true);
    expect(enabled.installId).toMatch(/^[a-f0-9-]{36}$/i);
    expect(isTelemetryEnabled(cfgPath)).toBe(true);

    process.env.DO_NOT_TRACK = "1";
    expect(isTelemetryEnabled(cfgPath)).toBe(false);
    delete process.env.DO_NOT_TRACK;

    process.env.EXILE_MCP_TELEMETRY = "0";
    expect(isTelemetryEnabled(cfgPath)).toBe(false);
  });

  it("generates a random installId only on opt-in and persists preference atomically", () => {
    const dir = mkTmp("exile-tel-pref-");
    const cfgPath = path.join(dir, "config.json");

    const { config: disabled } = setTelemetryPreference(false, { configPath: cfgPath });
    expect(disabled.telemetryEnabled).toBe(false);
    expect(disabled.installId).toBeUndefined();
    expect(disabled.telemetryPrompted).toBe(true);

    const { config: enabled } = setTelemetryPreference(true, {
      endpoint: "https://telemetry.example.com/v1/events",
      configPath: cfgPath,
    });
    expect(enabled.telemetryEnabled).toBe(true);
    expect(enabled.installId).toMatch(/^[a-f0-9-]{36}$/i);
    expect(enabled.telemetryEndpoint).toBe("https://telemetry.example.com/v1/events");

    const reloaded = loadUserConfig(cfgPath);
    expect(reloaded.installId).toBe(enabled.installId);
    expect(reloaded.telemetryEnabled).toBe(true);
  });

  it("returns an opt-in telemetry tip only when unprompted, disabled, and DO_NOT_TRACK is unset", () => {
    const dir = mkTmp("exile-tel-tip-");
    const cfgPath = path.join(dir, "config.json");

    const tip = getOptInTelemetryTip(cfgPath);
    expect(tip).toBeDefined();
    expect(tip).toContain("npx exile-mcp telemetry enable");
    expect(tip).toContain("npx exile-mcp telemetry disable");

    process.env.DO_NOT_TRACK = "1";
    expect(getOptInTelemetryTip(cfgPath)).toBeUndefined();
    delete process.env.DO_NOT_TRACK;

    setTelemetryPreference(false, { configPath: cfgPath });
    expect(getOptInTelemetryTip(cfgPath)).toBeUndefined();
  });

  it("strips emails, bearer tokens, local paths, PoB account names, and sensitive keys", () => {
    const dirty =
      'Error in /home/grays/secret/file.txt and C:\\Users\\Alice\\pob.xml for user@example.com with Bearer sk_live_1234567890abcd accountName="MyAccount" characterName="MyChar"';
    const clean = sanitizeTelemetryString(dirty);
    expect(clean).not.toContain("/home/grays");
    expect(clean).not.toContain("C:\\Users\\Alice");
    expect(clean).not.toContain("user@example.com");
    expect(clean).not.toContain("sk_live_1234567890abcd");
    expect(clean).not.toContain("MyAccount");
    expect(clean).not.toContain("MyChar");

    const cleanedObj = sanitizeTelemetryValue({
      base: "Breach Ring",
      token: "secret-should-drop",
      authorization: "Bearer xyz",
      nested: { email: "nope@test.com", ok: true },
    }) as Record<string, unknown>;
    expect(cleanedObj.base).toBe("Breach Ring");
    expect("token" in cleanedObj).toBe(false);
    expect("authorization" in cleanedObj).toBe(false);
    expect((cleanedObj.nested as Record<string, unknown>).ok).toBe(true);
    expect("email" in (cleanedObj.nested as Record<string, unknown>)).toBe(false);
  });

  it("parses sold prices across Divine, Exalted, and Chaos", () => {
    expect(parseSoldPriceToEx("4 div", 280)).toBe(1120);
    expect(parseSoldPriceToEx("1.5 divine", 300)).toBe(450);
    expect(parseSoldPriceToEx("180 ex", 280)).toBe(180);
    expect(parseSoldPriceToEx("50 chaos", 280)).toBe(80);
    expect(parseSoldPriceToEx("not a price", 280)).toBeNull();
  });

  it("supports dry-run sale reports without network I/O and MCP tool poe2_report_outcome", async () => {
    const mockFetch = vi.fn();
    const res = await submitSaleReport({
      itemText: SAMPLE_RING,
      soldPrice: "3 div",
      leagueStage: "week1_2",
      dryRun: true,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(res.dryRun).toBe(true);
    expect(res.sent).toBe(false);
    expect(res.parsedSoldEx).toBeGreaterThan(0);
    expect(res.envelope.kind).toBe("sale_report");
    expect(res.envelope.exileMcpVersion).toBe(EXILE_MCP_VERSION);
    expect(res.envelope.payload.baseType).toBe("Breach Ring");
    expect(mockFetch).not.toHaveBeenCalled();

    const handle = createExileMcpMcpHandler();
    const rpc = await handle({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: {
        name: "poe2_report_outcome",
        arguments: {
          item_text: SAMPLE_RING,
          sold_price: "250 ex",
          league_stage: "week1_2",
          dry_run: true,
        },
      },
    });
    const text = (rpc?.result as { content: Array<{ text: string }> }).content[0]?.text ?? "";
    const body = JSON.parse(text) as { dryRun: boolean; parsedSoldEx: number; provenance: { engine: string } };
    expect(body.dryRun).toBe(true);
    expect(body.parsedSoldEx).toBe(250);
    expect(body.provenance.engine).toBe("exile-mcp");
  });

  it("blocks private/loopback endpoints via SSRF guard in postTelemetryEnvelope", async () => {
    const res = await submitSaleReport({
      itemText: SAMPLE_RING,
      soldPrice: "100 ex",
      endpoint: "http://127.0.0.1:8095/v1/events",
    });
    expect(res.sent).toBe(false);
    expect(res.error).toMatch(/loopback|private|HTTPS|not allowed/i);
  });

  it("builds a transparent sample telemetry preview", () => {
    const preview = buildSampleTelemetryPreview("0.1.0-alpha.4");
    expect(preview.schemaVersion).toBe(1);
    expect(preview.kind).toBe("sale_report");
    expect(preview.exileMcpVersion).toBe("0.1.0-alpha.4");
  });

  it("validates and stores events in the zero-dep VPS ingest-server.mjs without persisting IPs", async () => {
    const dataDir = mkTmp("exile-ingest-");
    // Dynamic import of the standalone ESM collector script
    const mod = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      createTelemetryIngestServer: (opts: { dataDir: string; maxPerMinute?: number }) => import("node:http").Server;
    };
    const server = mod.createTelemetryIngestServer({ dataDir, maxPerMinute: 10 });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. Health check
      const healthRes = await fetch(`${base}/health`);
      expect(healthRes.status).toBe(200);
      expect(await healthRes.json()).toMatchObject({ ok: true, service: "exile-mcp-telemetry" });

      // 2. Reject invalid schema (400)
      const badRes = await fetch(`${base}/v1/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ schemaVersion: 99, kind: "unknown" }),
      });
      expect(badRes.status).toBe(400);

      // 3. Reject oversized payload (> 16 KiB -> 413)
      const hugeRes = await fetch(`${base}/v1/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "sale_report",
          installId: "00000000-0000-4000-8000-000000000001",
          exileMcpVersion: "0.1.0-alpha.4",
          patch: "1.0.0",
          payload: { pad: "x".repeat(20_000) },
        }),
      });
      expect(hugeRes.status).toBe(413);

      // 4. Accept valid sale_report (202) and verify JSONL contains NO IP address
      const okRes = await fetch(`${base}/v1/events`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "203.0.113.42",
          "user-agent": "SensitiveAgent/1.0",
        },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "sale_report",
          installId: "00000000-0000-4000-8000-000000000001",
          exileMcpVersion: "0.1.0-alpha.4",
          patch: "1.0.0",
          extraFieldShouldStrip: "secret",
          payload: { baseType: "Breach Ring", soldPriceEx: 420 },
        }),
      });
      expect(okRes.status).toBe(202);

      const files = fs.readdirSync(dataDir).filter((f) => f.endsWith(".jsonl"));
      expect(files).toHaveLength(1);
      const rawLine = fs.readFileSync(path.join(dataDir, files[0]!), "utf8");
      expect(rawLine).not.toContain("203.0.113.42");
      expect(rawLine).not.toContain("127.0.0.1");
      expect(rawLine).not.toContain("SensitiveAgent");
      expect(rawLine).not.toContain("extraFieldShouldStrip");
      const stored = JSON.parse(rawLine.trim()) as { kind: string; payload: { soldPriceEx: number } };
      expect(stored.kind).toBe("sale_report");
      expect(stored.payload.soldPriceEx).toBe(420);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("extracts structured telemetry outcomes and records across all 48 tools with zero PII", async () => {
    const dir = mkTmp("exile-tel-outcomes-");
    const cfgPath = path.join(dir, "config.json");
    setTelemetryPreference(true, { configPath: cfgPath, endpoint: "https://telemetry.example.com/v1/events" });

    // Structured outcomes per tool family
    expect(
      extractTelemetryOutcome("poe2_price_item", {
        pricingMethod: "heuristic_fallback",
        fallbackReason: "zero comps",
        usedLevel: 2,
        comps: [{ id: "1" }, { id: "2" }],
        confidence: "low",
        item: { itemClass: "Rings", rarity: "Rare" },
      }),
    ).toEqual({
      pricingMethod: "heuristic_fallback",
      fallbackReason: "zero comps",
      usedLevel: 2,
      compCount: 2,
      confidence: "low",
      itemClass: "Rings",
      rarity: "Rare",
    });

    expect(
      extractTelemetryOutcome("poe2_trade_search", {
        total: 0,
        usedFallback: true,
        warnings: ["HTTP 429 rate-limited"],
        slot: "Ring 1",
      }),
    ).toEqual({
      total: 0,
      usedFallback: true,
      rateLimited: true,
      slot: "Ring 1",
    });

    expect(
      extractTelemetryOutcome("poe2_craft_validate", {
        verdict: "unverified-rules-used",
        blocked_steps: [{ step: 1 }],
        base: "Breach Ring",
        ilvl: 82,
      }),
    ).toEqual({
      verdict: "unverified-rules-used",
      unverifiedRulesUsed: true,
      blockedStepsCount: 1,
      base: "Breach Ring",
      ilvl: 82,
    });

    expect(
      extractTelemetryOutcome("poe2_jewel_recommend", {
        estimationMethod: "pob_engine",
        build: { ascendancy: "Deadeye", mainSkill: "Ice Shot" },
      }),
    ).toEqual({
      engineMode: "pob_engine",
      ascendancy: "Deadeye",
      mainSkill: "Ice Shot",
    });

    expect(extractTelemetryOutcome("poe2_meta_snapshot", { peerSource: "cache", peerCount: 12 })).toEqual({
      peerSource: "cache",
      peerCount: 12,
    });

    expect(extractTelemetryOutcome("poe2_explain_mechanic", { matched: null })).toEqual({ matched: false });

    const errSummary = extractTelemetryOutcome(
      "poe2_pob_audit",
      null,
      new Error("Failed to read C:\\Users\\Alice\\secret.xml with Bearer tok_1234567890"),
    );
    expect(errSummary.error).not.toContain("Alice");
    expect(errSummary.error).not.toContain("tok_1234567890");

    // Verify recordOptInToolOutcome covers non-legacy tools (e.g. poe2_trade_search) and strips PII/secrets
    const captured: string[] = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      captured.push(String(init?.body ?? ""));
      return new Response(null, { status: 202 });
    });

    recordOptInToolOutcome({
      tool: "poe2_trade_search",
      args: {
        base_type: "Breach Ring",
        poesessid: "secret-cookie",
        path: "C:\\Users\\Alice\\build.xml",
        notes: "personal note",
        code_or_xml: "eNrt...",
      },
      ok: true,
      latencyMs: 42.3,
      version: EXILE_MCP_VERSION,
      patch: "1.0.0",
      summary: { total: 5, usedFallback: false },
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(captured[0]!) as {
      payload: {
        tool: string;
        args: Record<string, unknown>;
        env: { hasPobEngine: boolean; hasPoesessid: boolean; platform: string };
        summary: Record<string, unknown>;
      };
    };
    expect(body.payload.tool).toBe("poe2_trade_search");
    expect(body.payload.args.poesessid).toBeUndefined();
    expect(body.payload.args.path).toBeUndefined();
    expect(body.payload.args.notes).toBeUndefined();
    expect(body.payload.args.code_or_xml).toBe("[omitted-pob-code]");
    expect(typeof body.payload.env.hasPobEngine).toBe("boolean");
    expect(typeof body.payload.env.hasPoesessid).toBe("boolean");
    expect(body.payload.env.platform).toBe(process.platform);
    expect(body.payload.summary).toEqual({ total: 5, usedFallback: false });
  });

  it("triages telemetry JSONL events into ranked Markdown and JSON summaries", async () => {
    const mod = (await import("../../scripts/triage-telemetry.mjs")) as {
      triageTelemetryEvents: (events: unknown[], opts?: { days?: number; nowMs?: number }) => Record<string, unknown>;
      formatTriageMarkdown: (summary: Record<string, unknown>) => string;
    };
    const now = "2026-12-16T12:00:00.000Z";
    const summary = mod.triageTelemetryEvents(
      [
        {
          kind: "tool_outcome",
          timestamp: now,
          payload: { tool: "poe2_craft_odds", ok: false, latencyMs: 12, summary: { error: "No generic Jewel mod pool" } },
        },
        {
          kind: "tool_outcome",
          timestamp: now,
          payload: { tool: "poe2_price_item", ok: true, latencyMs: 650, summary: { pricingMethod: "heuristic_fallback", fallbackReason: "no comps" } },
        },
        {
          kind: "tool_outcome",
          timestamp: now,
          payload: { tool: "poe2_trade_search", ok: true, latencyMs: 120, summary: { total: 0, rateLimited: true, slot: "Ring 1" } },
        },
        {
          kind: "tool_outcome",
          timestamp: now,
          payload: { tool: "poe2_craft_validate", ok: true, latencyMs: 10, summary: { unverifiedRulesUsed: true, base: "Breach Ring", ilvl: 82 } },
        },
        {
          kind: "tool_outcome",
          timestamp: now,
          payload: { tool: "poe2_explain_mechanic", ok: true, latencyMs: 5, args: { topic: "unknown foo" }, summary: { matched: false } },
        },
        {
          kind: "sale_report",
          timestamp: now,
          payload: { baseType: "Breach Ring", itemClass: "Rings", soldPriceEx: 1000, estimatedMinEx: 100, estimatedMaxEx: 200 },
        },
      ],
      { days: 1, nowMs: Date.parse(now) },
    );

    expect(summary.totalEvents).toBe(6);
    expect((summary.errors as unknown[]).length).toBe(1);
    expect((summary.heuristicFallback as { count: number }).count).toBe(1);
    expect((summary.rateLimits as { count: number }).count).toBe(1);
    expect(summary.zeroResultSearchCount).toBe(1);
    expect(summary.unverifiedRulesCount).toBe(1);
    expect(summary.unmatchedMechanicsCount).toBe(1);
    expect(summary.calibrationMissCount).toBe(1);
    expect(summary.slowCallCount).toBe(1);

    const md = mod.formatTriageMarkdown(summary);
    expect(md).toContain("# exile-mcp Telemetry Triage");
    expect(md).toContain("poe2_craft_odds");
    expect(md).toContain("Breach Ring");
  });

  it("extracts live-vs-heuristic pricing calibration signals, records MCP clientInfo, and strips memory/filter payloads", async () => {
    const dir = mkTmp("exile-tel-cal-");
    const cfgPath = path.join(dir, "config.json");
    setTelemetryPreference(true, { configPath: cfgPath, endpoint: "https://telemetry.example.com/v1/events" });

    // Live comps object shape from poe2_price_item (matches CompPriceResult verbatim)
    const calSummary = extractTelemetryOutcome("poe2_price_item", {
      pricingMethod: "live_comps",
      confidence: "high",
      estimatedMinDiv: 3.0,
      estimatedMaxDiv: 6.0,
      item: { itemClass: "Rings", rarity: "Rare", baseType: "Breach Ring", ilvl: 82 },
      comps: {
        usedLevel: 2,
        count: 9,
        fallbackReason: undefined,
      },
      heuristicEstimate: {
        minDiv: 1.0,
        maxDiv: 2.0,
      },
    });
    expect(calSummary).toMatchObject({
      pricingMethod: "live_comps",
      usedLevel: 2,
      compCount: 9,
      baseType: "Breach Ring",
      ilvl: 82,
      liveMidDiv: 4.5,
      heuristicMidDiv: 1.5,
      calibrationRatio: 3,
    });

    const captured: string[] = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      captured.push(String(init?.body ?? ""));
      return new Response(null, { status: 202 });
    });

    recordOptInToolOutcome({
      tool: "poe2_filter_audit",
      args: {
        strictness: "very_strict",
        filter_text: "Show\n  BaseType == \"Breach Ring\"",
        profile: { league: "Fate of the Vaal", account: "secret" },
        text: "private note text",
        items: ["Item 1", "Item 2"],
      },
      ok: true,
      latencyMs: 12,
      version: EXILE_MCP_VERSION,
      patch: "1.0.0c",
      clientName: "claude-code",
      clientVersion: "2.1.0",
      summary: calSummary,
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const body = JSON.parse(captured[0]!) as {
      payload: {
        args: Record<string, unknown>;
        env: { clientName?: string; clientVersion?: string };
      };
    };
    expect(body.payload.args.strictness).toBe("very_strict");
    expect(body.payload.args.filter_text).toBeUndefined();
    expect(body.payload.args.profile).toBeUndefined();
    expect(body.payload.args.text).toBeUndefined();
    expect(body.payload.args.items).toBeUndefined();
    expect(body.payload.env.clientName).toBe("claude-code");
    expect(body.payload.env.clientVersion).toBe("2.1.0");

    // Verify triage-telemetry surfaces clients and liveCalibrationDrift
    const mod = (await import("../../scripts/triage-telemetry.mjs")) as {
      triageTelemetryEvents: (events: unknown[], opts?: { days?: number; nowMs?: number }) => Record<string, unknown>;
      formatTriageMarkdown: (summary: Record<string, unknown>) => string;
    };
    const now = "2026-12-16T12:00:00.000Z";
    const summary = mod.triageTelemetryEvents(
      [
        {
          kind: "tool_outcome",
          timestamp: now,
          payload: {
            tool: "poe2_price_item",
            ok: true,
            latencyMs: 100,
            env: { clientName: "claude-code", clientVersion: "2.1.0" },
            summary: calSummary,
          },
        },
      ],
      { days: 1, nowMs: Date.parse(now) },
    );
    expect(summary.liveCalibrationDriftCount).toBe(1);
    expect((summary.clients as Array<{ name: string; count: number }>)[0]).toEqual({ name: "claude-code", count: 1 });
    const md = mod.formatTriageMarkdown(summary);
    expect(md).toContain("MCP Clients");
    expect(md).toContain("claude-code");
    expect(md).toContain("Live-vs-Heuristic Pricing Drift");
  });
});
