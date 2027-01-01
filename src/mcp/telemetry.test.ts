import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_GAME_PATCH } from "../data/vintage.js";
import { createExileMcpMcpHandler, EXILE_MCP_VERSION } from "./server.js";
import {
  buildSampleTelemetryPreview,
  compareSessionToCommunity,
  extractTelemetryOutcome,
  fetchCommunityCalibration,
  getLocalSessionStats,
  getMonthlyAnonymousId,
  getNightlyTelemetryNotice,
  getOptInTelemetryTip,
  isInternalTelemetry,
  isNightlyVersion,
  isTelemetryEnabled,
  loadUserConfig,
  parseSoldPriceToEx,
  readCachedCommunityCalibration,
  recordLocalSessionEvent,
  recordOptInOverlayAction,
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

describe("isInternalTelemetry env flag", () => {
  it("is false by default and true for 1/true", () => {
    const prev = process.env.EXILE_MCP_TELEMETRY_INTERNAL;
    try {
      delete process.env.EXILE_MCP_TELEMETRY_INTERNAL;
      expect(isInternalTelemetry()).toBe(false);
      process.env.EXILE_MCP_TELEMETRY_INTERNAL = "1";
      expect(isInternalTelemetry()).toBe(true);
      process.env.EXILE_MCP_TELEMETRY_INTERNAL = "true";
      expect(isInternalTelemetry()).toBe(true);
      process.env.EXILE_MCP_TELEMETRY_INTERNAL = "0";
      expect(isInternalTelemetry()).toBe(false);
    } finally {
      if (prev === undefined) delete process.env.EXILE_MCP_TELEMETRY_INTERNAL;
      else process.env.EXILE_MCP_TELEMETRY_INTERNAL = prev;
    }
  });
});

describe("exile-mcp opt-in telemetry & report-sale", () => {
  it("is strictly OFF by default and makes zero network requests", () => {
    const dir = mkTmp("exile-tel-off-");
    const cfgPath = path.join(dir, "config.json");
    expect(isTelemetryEnabled(cfgPath, "1.0.0")).toBe(false);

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
    expect(isTelemetryEnabled(cfgPath, "1.0.0")).toBe(false);
    delete process.env.DO_NOT_TRACK;

    process.env.EXILE_MCP_TELEMETRY = "0";
    expect(isTelemetryEnabled(cfgPath, "1.0.0")).toBe(false);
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

  it("enables anonymous expanded diagnostics by default on @nightly only while honoring all opt-outs", async () => {
    const dir = mkTmp("exile-tel-nightly-");
    const cfgPath = path.join(dir, "config.json");
    const nightlyVer = "1.1.0-nightly.20261225";

    expect(isNightlyVersion(nightlyVer)).toBe(true);
    expect(isNightlyVersion("1.0.0")).toBe(false);
    expect(isNightlyVersion("1.0.0-rc.1")).toBe(false);

    // Stable stays strictly OFF; nightly defaults ON when unprompted
    expect(isTelemetryEnabled(cfgPath, "1.0.0")).toBe(false);
    expect(isTelemetryEnabled(cfgPath, nightlyVer)).toBe(true);
    expect(getNightlyTelemetryNotice(cfgPath, nightlyVer)).toContain("exile-mcp telemetry disable");
    expect(getNightlyTelemetryNotice(cfgPath, "1.0.0")).toBeUndefined();
    expect(getOptInTelemetryTip(cfgPath, nightlyVer)).toBeUndefined();

    // DO_NOT_TRACK=1 and EXILE_MCP_TELEMETRY=0 override nightly default
    process.env.DO_NOT_TRACK = "1";
    expect(isTelemetryEnabled(cfgPath, nightlyVer)).toBe(false);
    delete process.env.DO_NOT_TRACK;

    process.env.EXILE_MCP_TELEMETRY = "0";
    expect(isTelemetryEnabled(cfgPath, nightlyVer)).toBe(false);
    delete process.env.EXILE_MCP_TELEMETRY;

    // Sends expanded sanitized diagnostics on nightly
    const sent: Array<{ payload: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body ?? "{}")) as { payload: Record<string, unknown> });
      return new Response(JSON.stringify({ ok: true }), { status: 202 });
    });
    recordOptInToolOutcome({
      tool: "poe2_trade_search",
      args: { base_type: "Gold Ring" },
      ok: false,
      latencyMs: 42.3,
      version: nightlyVer,
      patch: "1.0.0",
      diagnostics: {
        tradeQueue: {
          requestsSent: 3,
          retries429: 1,
          staleHits: 1,
          preemptions: 2,
          activeDepth: 1,
        },
        errorFingerprint: "Error: failed in /Users/alice/secret.ts for user@example.com",
      },
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const diag = sent[0]?.payload.diagnostics as Record<string, unknown>;
    expect(diag.channel).toBe("nightly");
    expect((diag.tradeQueue as Record<string, unknown>).retries429).toBe(1);
    expect(String(diag.errorFingerprint)).not.toContain("/Users/alice");
    expect(String(diag.errorFingerprint)).not.toContain("user@example.com");

    // Explicit disable persists telemetryPrompted=true and keeps nightly OFF
    setTelemetryPreference(false, { configPath: cfgPath });
    expect(isTelemetryEnabled(cfgPath, nightlyVer)).toBe(false);
    expect(getNightlyTelemetryNotice(cfgPath, nightlyVer)).toBeUndefined();
  });

  it("returns an opt-in telemetry tip only when unprompted, disabled, and DO_NOT_TRACK is unset", () => {
    const dir = mkTmp("exile-tel-tip-");
    const cfgPath = path.join(dir, "config.json");

    const tip = getOptInTelemetryTip(cfgPath, "1.0.0");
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
    expect(parseSoldPriceToEx("2 div")).toBe(532);
    expect(parseSoldPriceToEx("4 div", 280)).toBe(1120);
    expect(parseSoldPriceToEx("1.5 divine", 300)).toBe(450);
    expect(parseSoldPriceToEx("180 ex", 280)).toBe(180);
    expect(parseSoldPriceToEx("50 chaos", 280)).toBe(589.5);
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
    expect(preview.payload.soldPriceEx).toBe(3192);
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
      priceSource: "heuristic",
      zeroCompFallback: true,
      fallbackReason: "zero comps",
      usedLevel: 2,
      compCount: 2,
      confidence: "low",
      itemClass: "Rings",
      rarity: "Rare",
    });

    // Legacy clients emitting `zero_comp_fundamental_heuristic` normalize to the canonical enum.
    expect(
      extractTelemetryOutcome("poe2_price_item", {
        pricingMethod: "zero_comp_fundamental_heuristic",
        item: { itemClass: "Rings", rarity: "Rare" },
      }),
    ).toMatchObject({
      pricingMethod: "heuristic_fallback",
      priceSource: "heuristic",
      zeroCompFallback: true,
    });

    // Unknown methods are dropped rather than echoed verbatim (dashboard counts them as unknown bucket).
    expect(
      extractTelemetryOutcome("poe2_price_item", { pricingMethod: "mystery_method", priceSource: "none" }),
    ).toMatchObject({ priceSource: "none" });
    expect(extractTelemetryOutcome("poe2_price_item", { pricingMethod: "mystery_method" })).not.toHaveProperty("pricingMethod");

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
      estimation_method: "pob_engine",
      ascendancy: "Deadeye",
      mainSkill: "Ice Shot",
    });

    expect(extractTelemetryOutcome("poe2_meta_snapshot", { peerSource: "cache", peerCount: 12 })).toEqual({
      peerSource: "cache",
      peerCount: 12,
    });

    expect(extractTelemetryOutcome("poe2_explain_mechanic", { matched: null })).toEqual({ matched: false });
    // explain_mechanic topic bucket: normalized for triage, strips question lead-ins.
    expect(
      extractTelemetryOutcome("poe2_explain_mechanic", { matched: false, query: "What is Stun?" }),
    ).toEqual({ matched: false, topic: "stun" });
    expect(
      extractTelemetryOutcome("poe2_explain_mechanic", { matched: true, query: "  Energy   Shield  " }),
    ).toEqual({ matched: true, topic: "energy shield" });
    expect(extractTelemetryOutcome("poe2_explain_mechanic", { matched: false, query: "   " })).toEqual({
      matched: false,
    });

    // Phase timings (debug.phase_ms + total_ms) are copied for the slow multi-phase tools only.
    expect(
      extractTelemetryOutcome("poe2_bulk_craft", {
        strategies: [],
        debug: {
          phase_ms: { search_ms: 120, price_fetch_ms: 340, solver_ms: 99.6, bogus_ms: 5 },
          total_ms: 560,
        },
      }),
    ).toEqual({ phase_ms: { search_ms: 120, price_fetch_ms: 340, solver_ms: 100, total_ms: 560 } });
    expect(
      extractTelemetryOutcome("poe2_build_guides", {
        debug: { phase_ms: { index_ms: -5, feeds_ms: 9_999_999, search_ms: "nope" } },
      }),
    ).toEqual({ phase_ms: { feeds_ms: 3_600_000 } });
    expect(
      extractTelemetryOutcome("poe2_profit_craft", { debug: { phase_ms: { solver_ms: Number.NaN, comps_ms: 42 } } }),
    ).toEqual({ phase_ms: { comps_ms: 42 } });
    expect(extractTelemetryOutcome("poe2_explain_mechanic", { matched: true, debug: { phase_ms: { search_ms: 10 } } })).toEqual({
      matched: true,
    });

    const errSummary = extractTelemetryOutcome(
      "poe2_pob_audit",
      null,
      new Error("Failed to read C:\\Users\\Alice\\secret.xml with Bearer tok_1234567890"),
    );
    expect(errSummary.error).not.toContain("Alice");
    expect(errSummary.error).not.toContain("tok_1234567890");
    expect(errSummary.expected_refusal).toBeUndefined();

    // poe2_pob_audit provenance: engine mode, estimation and dps-adjustment methods, and engine failure stage.
    expect(
      extractTelemetryOutcome("poe2_pob_audit", {
        stats: { estimation_method: "pob_engine", dps_adjustment_method: "pob_engine_calc" },
        provenance: { pob_engine_mode: "local" },
        build: { ascendancy: "Stormweaver", mainSkill: "Spark" },
      }),
    ).toMatchObject({
      engineMode: "pob_engine",
      pob_engine_mode: "local",
      estimation_method: "pob_engine",
      dps_adjustment_method: "pob_engine_calc",
      ascendancy: "Stormweaver",
      mainSkill: "Spark",
    });
    expect(
      extractTelemetryOutcome("poe2_pob_audit", {
        stats: { estimation_method: "heuristic_estimate", engine_failure_stage: "spawn" },
        provenance: { pob_engine_mode: "local" },
      }),
    ).toMatchObject({
      engineMode: "heuristic",
      pob_engine_mode: "local",
      estimation_method: "heuristic_estimate",
      failure_stage: "spawn",
    });
    const stageErr = Object.assign(new Error("PoB engine timed out after 90000ms"), { failureStage: "timeout" });
    const stageSummary = extractTelemetryOutcome("poe2_pob_audit", null, stageErr);
    expect(stageSummary.failure_stage).toBe("timeout");
    expect(stageSummary.expected_refusal).toBeUndefined();

    // Expected poe.ninja share-page refusal is flagged, not treated as a tool error.
    const refusalErr = Object.assign(
      new Error("poe.ninja character/profile pages are behind Cloudflare; exile-mcp does not call or bypass them"),
      { name: "NinjaCharacterUrlError" },
    );
    const refusalSummary = extractTelemetryOutcome("poe2_import_build", null, refusalErr);
    expect(refusalSummary.expected_refusal).toBe(true);
    expect(refusalSummary.error).toContain("poe.ninja");

    // Trade2 expected client-input / rate-limit outcomes are flagged, still bucketed, and never filed as errors.
    for (const msg of [
      "PoE2 Trade2 search failed (HTTP 400: Unknown item name). Open search directly in browser: https://example.test/search",
      "PoE2 Trade2 search failed (HTTP 400: Unknown item base type). Open search directly in browser: https://example.test/search",
      "PoE2 Trade2 search failed (HTTP 400). Open search directly in browser: https://example.test/search",
    ]) {
      const summary = extractTelemetryOutcome(
        "poe2_trade_search",
        { isError: true, content: [{ type: "text", text: msg }] },
      );
      expect(summary.expected_refusal, msg).toBe(true);
      expect(summary.errorKind, msg).toBe("client_input");
    }
    const upstreamErr = extractTelemetryOutcome("poe2_trade_search", null, new Error("PoE2 Trade2 search failed (HTTP 502)."));
    expect(upstreamErr.expected_refusal).toBeUndefined();

    const legacyRateLimit = extractTelemetryOutcome(
      "poe2_trade_search",
      null,
      new Error("PoE2 Trade2 rate_limited (rate limit exceeded, HTTP 429; retry after ~600s). Open search directly in browser: https://example.test/search"),
    );
    expect(legacyRateLimit).toMatchObject({
      expected_refusal: true,
      rateLimited: true,
      retryAfterSec: 600,
      errorKind: "rate_limited",
    });
    const structuredRateLimit = extractTelemetryOutcome("poe2_trade_search", {
      structuredContent: { rate_limited: true, error_code: "rate_limited", retry_after_sec: 15, fallback_url: "https://example.test/search" },
    });
    expect(structuredRateLimit).toMatchObject({
      expected_refusal: true,
      rateLimited: true,
      retryAfterSec: 15,
      errorKind: "rate_limited",
    });

    const unresolvedMsg =
      'Trade2 search not run: could not resolve stat filter(s) "#% of Armour also applies to Elemental Damage". Closest Trade2 stats: explicit.stat_3362812763.';
    const unresolved = extractTelemetryOutcome(
      "poe2_trade_search",
      {
        isError: true,
        structuredContent: { error: unresolvedMsg, error_code: "unresolved_stats", unresolved_stats: ["#% of Armour also applies to Elemental Damage"] },
      },
      new Error(unresolvedMsg),
    );
    expect(unresolved).toMatchObject({
      expected_refusal: true,
      errorKind: "unresolved_stats",
      unresolvedStatCount: 1,
    });
    const statsDown = extractTelemetryOutcome(
      "poe2_trade_search",
      null,
      new Error("PoE2 Trade2 stats unavailable (Trade2 stats endpoint returned HTTP 503)"),
    );
    expect(statsDown.expected_refusal).toBeUndefined();

    // Current poe2_pob_audit isError results carry their text message instead of becoming a bare tool_error.
    const pobToolError = extractTelemetryOutcome("poe2_pob_audit", {
      isError: true,
      content: [{ type: "text", text: "Audit failed: build file could not be parsed" }],
    });
    expect(pobToolError.error).toContain("build file could not be parsed");
    expect(pobToolError.expected_refusal).toBeUndefined();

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

    const subCentSummary = extractTelemetryOutcome("poe2_price_item", {
      pricingMethod: "live_comps",
      confidence: "high",
      estimatedMinDiv: 0.002,
      estimatedMaxDiv: 0.004,
      item: { itemClass: "Belts", rarity: "unique", baseType: "Linen Belt", ilvl: 69 },
      comps: { usedLevel: 0, count: 10 },
      heuristicEstimate: { minDiv: 0.01, maxDiv: 0.01 },
    });
    expect(subCentSummary.liveMidDiv).toBe(0.003);
    expect(subCentSummary.heuristicMidDiv).toBe(0.01);
    expect(subCentSummary.calibrationRatio).toBe(0.3);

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

  it("extracts allow-listed anonymous build, pricing, crafting, and filter-health signals", () => {
    // 1. PoB tools: poe2_pob_audit, poe2_whatif, poe2_pob_roadmap, poe2_pob_supports, poe2_pob_tree
    const pobAudit = extractTelemetryOutcome("poe2_pob_audit", {
      engineMode: "pob_engine",
      build: {
        className: "Ranger",
        ascendancy: "Deadeye",
        level: 92,
        mainSkill: "Lightning Arrow",
        main_skill_gems: [
          { name: "Lightning Arrow", isSupport: false, enabled: true },
          { name: "Concentrated Area", isSupport: true, enabled: true },
          { name: "Elemental Armament II", isSupport: true, enabled: true },
          { name: "Disabled Gem", isSupport: true, enabled: false },
          { name: "Fork", isSupport: true, enabled: true },
          { name: "Rapid Attacks II", isSupport: true, enabled: true },
          { name: "Supercritical", isSupport: true, enabled: true },
          { name: "A Very Long Support Gem Name That Exceeds Forty Characters Easily", isSupport: true, enabled: true },
          { name: "Seventh Support Gem Should Be Capped", isSupport: true, enabled: true },
        ],
      },
      gear_summary: {
        equipped: [
          { slot: "Ring 1", name: "Grim Coil", base: "Breach Ring", rarity: "Rare" },
          { slot: "Belt", name: "Ingenuity", base: "Utility Belt", rarity: "Unique" },
          { slot: "Amulet", name: "Astramentis", base: "Stellar Amulet", rarity: "unique" },
          { slot: "Ring 2", name: "Polcirkeln", base: "Sapphire Ring", isUnique: true },
        ],
      },
      tree_summary: {
        keystones: ["Acrobatics", "Point Blank", "Mind Over Matter"],
      },
    });
    expect(pobAudit).toEqual({
      engineMode: "pob_engine",
      ascendancy: "Deadeye",
      mainSkill: "Lightning Arrow",
      className: "Ranger",
      levelBand: "90-94",
      supportGems: [
        "Concentrated Area",
        "Elemental Armament II",
        "Fork",
        "Rapid Attacks II",
        "Supercritical",
        "A Very Long Support Gem Name That Exceed",
      ],
      equippedUniques: ["Ingenuity", "Astramentis", "Polcirkeln"],
      keystoneCount: 3,
    });

    // Level bucket boundaries + non-integer keystoneCount rejection across PoB tool variants
    expect(extractTelemetryOutcome("poe2_whatif", { character: { className: "Monk", level: 68 } })).toEqual({
      className: "Monk",
      levelBand: "<70",
    });
    expect(extractTelemetryOutcome("poe2_pob_roadmap", { build: { level: 75 }, keystoneCount: 1.5 })).toEqual({
      levelBand: "70-79",
    });
    expect(
      extractTelemetryOutcome("poe2_pob_supports", {
        ascendancy: "Invoker",
        socketed_supports: ["Ice Bite II", "Ice Bite II", "Heft"],
        level: 85,
      }),
    ).toEqual({
      ascendancy: "Invoker",
      levelBand: "80-89",
      supportGems: ["Ice Bite II", "Heft"],
    });
    expect(extractTelemetryOutcome("poe2_pob_tree", { class_name: "Witch", level: 97, keystones: [{ name: "CI" }] })).toEqual({
      className: "Witch",
      levelBand: "95-99",
      keystoneCount: 1,
    });
    expect(extractTelemetryOutcome("poe2_pob_audit", { build: { level: 100 } })).toEqual({
      levelBand: "100",
    });

    // 2. poe2_price_item: ilvlBand, fracturedCount, desecratedCount, corrupted, modTierSignature
    const priced = extractTelemetryOutcome("poe2_price_item", {
      pricingMethod: "live_comps",
      confidence: "high",
      estimatedMinDiv: 4,
      estimatedMaxDiv: 6,
      item: {
        itemClass: "Rings",
        baseType: "Breach Ring",
        rarity: "Rare",
        ilvl: 84,
        fracturedMods: ["+50 to Spirit"],
        desecratedMods: ["+30% to Chaos Resistance"],
        corrupted: true,
      },
      comps: { usedLevel: 1, count: 6 },
      heuristicEstimate: { minDiv: 2, maxDiv: 3 },
      classifiedMods: [
        { side: "suffix", tier: 2, line: "+42% to Fire Resistance", roll: 42 },
        { side: "prefix", tier: "T1", line: "+88 to maximum Life", roll: 88 },
        { side: "prefix", tier: 1, line: "+50 to Spirit", roll: 50 },
        { side: "suffix", tier: 3, line: "+31% to Cold Resistance", roll: 31 },
        { side: "prefix", tier: 4, line: "+12 to Accuracy", roll: 12 },
        { side: "suffix", tier: 1, line: "+16% to Attack Speed", roll: 16 },
        { side: "suffix", tier: 5, line: "Light Radius", roll: 15 },
      ],
    });
    expect(priced).toEqual({
      pricingMethod: "live_comps",
      priceSource: "live_comps",
      usedLevel: 1,
      compCount: 6,
      confidence: "high",
      itemClass: "Rings",
      baseType: "Breach Ring",
      rarity: "Rare",
      ilvl: 84,
      ilvlBand: "83+",
      fracturedCount: 1,
      desecratedCount: 1,
      corrupted: true,
      modTierSignature: ["prefix:T1", "prefix:T1", "prefix:T4", "suffix:T1", "suffix:T2", "suffix:T3"],
      liveMidDiv: 5,
      heuristicMidDiv: 2.5,
      calibrationRatio: 2,
    });
    expect(extractTelemetryOutcome("poe2_price_item", { item: { ilvl: 60 } }).ilvlBand).toBe("<65");
    expect(extractTelemetryOutcome("poe2_price_item", { item: { ilvl: 70 } }).ilvlBand).toBe("65-74");
    expect(extractTelemetryOutcome("poe2_price_item", { item: { ilvl: 78 } }).ilvlBand).toBe("75-80");
    expect(extractTelemetryOutcome("poe2_price_item", { item: { ilvl: 82 } }).ilvlBand).toBe("81-82");

    // 3. poe2_craft_plan / poe2_craft_next / poe2_craft_validate
    const craftPlan = extractTelemetryOutcome("poe2_craft_plan", {
      base: "Breach Ring",
      ilvl: 82,
      reachable: true,
      targets: ["T1 Life", "T1 Fire Res", "T1 Chaos Res"],
      fractured_mods_applied: [{ line: "+80 to maximum Life", side: "prefix", group: "Life", satisfiedTargets: ["T1 Life"] }],
      expected_cost_exalted: 420,
      steps: [
        { step: 1, action: 'Orb of Transmutation -> Greater Essence of Flames ("+42% Fire Res")' },
        { step: 2, action: 'Omen of Dextral Crystallisation + Perfect Essence of Sorcery ("+100 Mana")' },
        { step: 3, action: "Greater Exalted Orb" },
        { step: 4, action: "Omen of Dextral Exaltation + Exalted Orb" },
      ],
    });
    expect(craftPlan).toEqual({
      base: "Breach Ring",
      ilvl: 82,
      reachable: true,
      targetCount: 3,
      fracturedCount: 1,
      expectedCostBand: "1-5div",
      usedLevers: ["transmute", "essence_greater", "omen_dextral", "essence_perfect", "exalt_greater", "exalt"],
    });

    const unreachablePlan = extractTelemetryOutcome("poe2_craft_plan", {
      base: "Rings",
      ilvl: 40,
      reachable: false,
      targets: ["T1 Life"],
      expected_cost_exalted: null,
      unreachable_targets: [
        {
          target: "T1 Life",
          reason: "Requires ilvl 82 to roll T1 maximum Life on Breach Ring bases (item is ilvl 40)",
        },
      ],
    });
    expect(unreachablePlan).toEqual({
      base: "Rings",
      ilvl: 40,
      reachable: false,
      targetCount: 1,
      expectedCostBand: "unreachable",
      unreachableReason: "Requires ilvl 82 to roll T1 maximum Life on Breach Ring base",
    });

    expect(extractTelemetryOutcome("poe2_craft_plan", { expected_cost_exalted: 25 }).expectedCostBand).toBe("<50ex");
    expect(extractTelemetryOutcome("poe2_craft_plan", { expected_cost_exalted: 120 }).expectedCostBand).toBe("50-250ex");
    expect(extractTelemetryOutcome("poe2_craft_plan", { expected_cost_exalted: 270 }).expectedCostBand).toBe("250ex-1div");
    expect(extractTelemetryOutcome("poe2_craft_plan", { expected_cost_exalted: 2000 }).expectedCostBand).toBe("5-25div");
    expect(extractTelemetryOutcome("poe2_craft_plan", { expected_cost_exalted: 9000 }).expectedCostBand).toBe("25div+");
    expect(
      extractTelemetryOutcome("poe2_craft_next", {
        targetCount: 2,
        expected_remaining_exalted: 85,
        steps: [{ lever: "omen_whittling" }],
      }),
    ).toEqual({
      targetCount: 2,
      expectedCostBand: "50-250ex",
      usedLevers: ["omen_whittling"],
    });

    // 4. poe2_filter_audit
    expect(
      extractTelemetryOutcome("poe2_filter_audit", {
        hidden_valuables: [{ item: "Divine Orb" }, { item: "Mirror of Kalandra" }],
        stats: { totalBlocks: 420 },
        strictness: "juiced",
      }),
    ).toEqual({
      hiddenValuableCount: 2,
      ruleCountBand: "100-500",
      strictness: "juiced",
    });
    expect(extractTelemetryOutcome("poe2_filter_audit", { hiddenValuableCount: 0, ruleCount: 50 }).ruleCountBand).toBe("<100");
    expect(extractTelemetryOutcome("poe2_filter_audit", { ruleCount: 1200 }).ruleCountBand).toBe("500-2000");
    expect(extractTelemetryOutcome("poe2_filter_audit", { totalBlocks: 2500 }).ruleCountBand).toBe("2000+");
  });

  it("never leaks PII, account/character/seller handles, ninja/mobalytics URLs, rare rolls, Trade2 queries, or PoB codes", async () => {
    const dir = mkTmp("exile-tel-pii-");
    const cfgPath = path.join(dir, "config.json");
    setTelemetryPreference(true, { configPath: cfgPath, endpoint: "https://telemetry.example.com/v1/events" });

    const piiTokens = {
      accountName: "SecretAccount99",
      charName: "DeadeyeSpeedster",
      sellerHandle: "@ShadySellerHandle",
      whisperText: "@ShadySellerHandle Hi, I would like to buy your Grim Coil listed for 5 divine",
      ninjaUrl: "https://poe.ninja/poe2/builds/dawn/character/SecretAccount99/DeadeyeSpeedster",
      mobaUrl: "https://mobalytics.gg/poe-2/builds/deadeye-lightning-arrow-user123",
      rareName: "Grim Coil",
      rareModRoll: "+88 to maximum Life",
      tradeQuery: "explicit.stat_3299347043",
      pobCode: "eNrtXWtTwzgS_iv8fAqP1234567890SECRETPOBCODEXYZ",
      poesessid: "abcdef0123456789abcdef0123456789",
      winPath: "C:\\Users\\Alice\\Documents\\MyPoB\\build.xml",
      email: "alice.private@example.org",
      bearer: "Bearer super_secret_token_99999",
      filterText: 'Show\n  BaseType == "SecretFilterBase"\n  PlayAlertSound 6 300',
      noteText: "Private personal crafting note",
    };

    // Check PoB extractor strips rare items, account/character names, URLs, and paths
    const pobSummary = extractTelemetryOutcome("poe2_pob_audit", {
      engineMode: "pob_engine",
      accountName: piiTokens.accountName,
      characterName: piiTokens.charName,
      url: piiTokens.ninjaUrl,
      pob_url: piiTokens.mobaUrl,
      code_or_xml: piiTokens.pobCode,
      build: {
        className: "Ranger",
        ascendancy: "Deadeye",
        level: 91,
        mainSkill: "Lightning Arrow",
        characterName: piiTokens.charName,
        accountName: piiTokens.accountName,
      },
      gear_summary: {
        equipped: [
          { slot: "Ring 1", name: piiTokens.rareName, base: "Breach Ring", rarity: "Rare" },
          { slot: "Belt", name: "Headhunter", base: "Heavy Belt", rarity: "Unique" },
        ],
      },
      equippedUniques: [
        { name: piiTokens.rareName, rarity: "Rare" },
        { name: "Ingenuity", rarity: "Unique" },
      ],
    });
    const pobJson = JSON.stringify(pobSummary);
    expect(pobJson).not.toContain(piiTokens.accountName);
    expect(pobJson).not.toContain(piiTokens.charName);
    expect(pobJson).not.toContain(piiTokens.rareName);
    expect(pobJson).not.toContain("poe.ninja");
    expect(pobJson).not.toContain("mobalytics.gg");
    expect(pobJson).not.toContain(piiTokens.pobCode);
    expect(pobSummary.equippedUniques).toEqual(["Ingenuity", "Headhunter"]);

    // Check pricing extractor strips rare item names and numeric roll values
    const priceSummary = extractTelemetryOutcome("poe2_price_item", {
      pricingMethod: "heuristic_fallback",
      item: {
        itemClass: "Rings",
        baseType: "Breach Ring",
        rarity: "Rare",
        name: piiTokens.rareName,
        ilvl: 82,
        explicits: [piiTokens.rareModRoll],
      },
      classifiedMods: [
        { side: "prefix", tier: 1, line: piiTokens.rareModRoll, roll: 88, itemName: piiTokens.rareName },
        "raw invalid mod +88 to Life",
      ],
    });
    const priceJson = JSON.stringify(priceSummary);
    expect(priceJson).not.toContain(piiTokens.rareName);
    expect(priceJson).not.toContain(piiTokens.rareModRoll);
    expect(priceJson).not.toContain("88");
    expect(priceSummary.modTierSignature).toEqual(["prefix:T1"]);

    // Check craft extractor scrubs URLs/paths/PoB codes in unreachableReason and custom action strings
    const craftSummary = extractTelemetryOutcome("poe2_craft_plan", {
      base: "Breach Ring",
      ilvl: 82,
      reachable: false,
      unreachable_targets: [
        {
          target: "T1 Life",
          reason: `Failed ${piiTokens.ninjaUrl} ${piiTokens.winPath}`,
        },
      ],
      steps: [{ action: `Custom ${piiTokens.rareName} ${piiTokens.sellerHandle} Greater Essence` }],
    });
    const craftJson = JSON.stringify(craftSummary);
    expect(craftJson).not.toContain("poe.ninja");
    expect(craftJson).not.toContain("Alice");
    expect(craftJson).not.toContain(piiTokens.rareName);
    expect(craftJson).not.toContain(piiTokens.sellerHandle);
    expect(craftSummary.usedLevers).toEqual(["essence_greater"]);

    // Check recordOptInToolOutcome strips all dangerous arg keys and embedded PII
    const captured: string[] = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      captured.push(String(init?.body ?? ""));
      return new Response(null, { status: 202 });
    });

    recordOptInToolOutcome({
      tool: "poe2_trade_search",
      args: {
        base_type: "Breach Ring",
        league: "Conquerors of Wraeclast",
        url: piiTokens.ninjaUrl,
        pob_url: piiTokens.mobaUrl,
        ninja_url: piiTokens.ninjaUrl,
        query: { stat: piiTokens.tradeQuery },
        stats: [piiTokens.tradeQuery],
        weighted_stats: [{ id: piiTokens.tradeQuery, weight: 2 }],
        any_stats: [piiTokens.tradeQuery],
        exclude_stats: [piiTokens.tradeQuery],
        account: piiTokens.accountName,
        character: piiTokens.charName,
        seller: piiTokens.sellerHandle,
        whisper: piiTokens.whisperText,
        item_text: `Rarity: Rare\n${piiTokens.rareName}\nBreach Ring\n${piiTokens.rareModRoll}`,
        filter_text: piiTokens.filterText,
        profile: { account: piiTokens.accountName, character: piiTokens.charName },
        text: piiTokens.noteText,
        items: [piiTokens.rareName],
        poesessid: piiTokens.poesessid,
        path: piiTokens.winPath,
        notes: piiTokens.noteText,
        code_or_xml: piiTokens.pobCode,
        nested: {
          seller: piiTokens.sellerHandle,
          whisper: piiTokens.whisperText,
          errorHint: `Check ${piiTokens.mobaUrl} and ${piiTokens.email} with ${piiTokens.bearer} and ${piiTokens.pobCode}`,
        },
      },
      ok: false,
      latencyMs: 15,
      version: EXILE_MCP_VERSION,
      patch: "1.0.0",
      summary: {
        error: `Failed ${piiTokens.ninjaUrl} ${piiTokens.mobaUrl} ${piiTokens.winPath} ${piiTokens.email} ${piiTokens.bearer} POESESSID=${piiTokens.poesessid} ${piiTokens.pobCode}`,
      },
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const sent = captured[0]!;
    for (const secret of [
      piiTokens.accountName,
      piiTokens.charName,
      piiTokens.sellerHandle,
      piiTokens.whisperText,
      "poe.ninja",
      "mobalytics.gg",
      piiTokens.rareName,
      piiTokens.rareModRoll,
      piiTokens.tradeQuery,
      piiTokens.pobCode,
      piiTokens.poesessid,
      "C:\\Users\\Alice",
      piiTokens.email,
      "super_secret_token_99999",
      "SecretFilterBase",
      piiTokens.noteText,
    ]) {
      expect(sent).not.toContain(secret);
    }
    const envelope = JSON.parse(sent) as { payload: { args: Record<string, unknown> } };
    expect(envelope.payload.args.base_type).toBe("Breach Ring");
    expect(envelope.payload.args.code_or_xml).toBe("[omitted-pob-code]");
    for (const strippedKey of [
      "url",
      "pob_url",
      "ninja_url",
      "query",
      "stats",
      "weighted_stats",
      "any_stats",
      "exclude_stats",
      "account",
      "character",
      "seller",
      "whisper",
      "item_text",
      "filter_text",
      "profile",
      "text",
      "items",
      "poesessid",
      "path",
      "notes",
    ]) {
      expect(strippedKey in envelope.payload.args).toBe(false);
    }
  });

  it("filters collector envelopes by receivedAt when timestamp is absent", async () => {
    const mod = (await import("../../scripts/triage-telemetry.mjs")) as {
      triageTelemetryEvents: (events: unknown[], opts?: { days?: number; nowMs?: number }) => Record<string, unknown>;
    };
    const nowIso = "2026-12-17T12:00:00.000Z";
    const recentIso = "2026-12-17T06:00:00.000Z";
    const staleIso = "2026-12-10T22:00:00.000Z";

    const summary = mod.triageTelemetryEvents(
      [
        {
          kind: "tool_outcome",
          receivedAt: staleIso,
          payload: { tool: "poe2_pob_audit", ok: false, latencyMs: 50 },
        },
        {
          kind: "sale_report",
          receivedAt: staleIso,
          payload: { baseType: "Solar Amulet", itemClass: "Amulets", soldPriceEx: 480, estimatedMinEx: 8, estimatedMaxEx: 24 },
        },
        {
          kind: "tool_outcome",
          receivedAt: recentIso,
          payload: { tool: "poe2_craft_odds", ok: false, latencyMs: 620 },
        },
      ],
      { days: 1, nowMs: Date.parse(nowIso) },
    );

    expect(summary.totalEvents).toBe(1);
    expect(summary.saleReports).toBe(0);
    expect(summary.calibrationMissCount).toBe(0);
    const errors = summary.errors as Array<{ tool: string; latestAt: string | null }>;
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ tool: "poe2_craft_odds", latestAt: recentIso });
    const slowCalls = summary.slowCalls as Array<{ tool: string; timestamp: string | null }>;
    expect(slowCalls).toHaveLength(1);
    expect(slowCalls[0]).toMatchObject({ tool: "poe2_craft_odds", timestamp: recentIso });
  });

  it("rotates anonymous installId monthly via SHA-256 while keeping same-month k-anonymity intact", async () => {
    const rawId = "11111111-2222-4333-8444-555555555555";
    const decA = getMonthlyAnonymousId(rawId, new Date("2026-12-01T00:00:00.000Z"));
    const decB = getMonthlyAnonymousId(rawId, new Date("2026-12-28T23:59:59.000Z"));
    const janNext = getMonthlyAnonymousId(rawId, new Date("2027-01-01T00:00:00.000Z"));

    expect(decA).toMatch(/^[a-f0-9]{64}$/);
    expect(decA).toBe(decB);
    expect(janNext).not.toBe(decA);
    expect(decA).not.toContain("11111111");

    const dir = mkTmp("exile-tel-month-");
    const cfgPath = path.join(dir, "config.json");
    const { config } = setTelemetryPreference(true, {
      configPath: cfgPath,
      endpoint: "https://telemetry.example.com/v1/events",
    });

    const captured: string[] = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      captured.push(String(init?.body ?? ""));
      return new Response(null, { status: 202 });
    });

    recordOptInToolOutcome({
      tool: "poe2_craft_plan",
      args: { base: "Breach Ring", ilvl: 82 },
      ok: true,
      latencyMs: 10,
      version: EXILE_MCP_VERSION,
      patch: "1.0.0c",
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const envelope = JSON.parse(captured[0]!) as { installId: string };
    expect(envelope.installId).toBe(getMonthlyAnonymousId(config.installId!));
    expect(envelope.installId).not.toBe(config.installId);
  });

  it("extracts allow-listed unknownModTemplates, validator tokens, craft sanity, craft_outcome, pricing ratio bands, and upgrade friction", () => {
    // 1. Parser unknown-mod templates (number-stripped, max 80 chars, regex-checked, max 5, 0 when all parsed)
    const parsedAllOk = extractTelemetryOutcome("poe2_parse_item", {
      itemClass: "Body Armours",
      rarity: "Rare",
      ilvl: 82,
    });
    expect(parsedAllOk).toEqual({
      itemClass: "Body Armours",
      rarity: "Rare",
      ilvlBand: "81-82",
      unknownModTemplates: 0,
    });

    const parsedUnknown = extractTelemetryOutcome("poe2_parse_item", {
      itemClass: "Body Armours",
      ilvl: 80,
      unknownMods: [
        "+142 to Mythic Ward",
        "Adds 12 to 24 Astral Damage to Attacks",
        "https://evil.example/leak?x=1",
        "email@example.com",
        "+18% to Mythic Resistance",
        "+(20-25)% to Astral Resistance",
        "+(#-#)% to Cosmic Resistance",
        "+40% to Void Resistance",
        "Extra very long mod description exceeding eighty characters should be truncated cleanly at eighty chars",
      ],
    });
    expect(parsedUnknown.unknownModTemplates).toEqual([
      "+# to Mythic Ward",
      "Adds # to # Astral Damage to Attacks",
      "+#% to Mythic Resistance",
      "+#% to Astral Resistance",
      "+#% to Cosmic Resistance",
    ]);
    expect((parsedUnknown.unknownModTemplates as string[]).length).toBe(5);

    // 1b. Flavour prose, known 1.0 wordings, and bundled pool mods (including bare range forms) are excluded; real unknown mods remain.
    const parsedFlavourAndKnown = extractTelemetryOutcome("poe2_parse_item", {
      itemClass: "Body Armours",
      ilvl: 80,
      unknownMods: [
        "The dead remember every blow.",
        "12% increased Pin Buildup",
        "18% increased maximum Mana",
        "Deal no Elemental Damage",
        "+18% to Fire Resistance",
        "+(10-15)% to Lightning Resistance",
        "+(#-#)% to Cold Resistance",
        "+(#-#)% to Chaos Resistance",
        "+(#-#)% to all Elemental Resistances",
        "+(#-#) to maximum Life",
        "+(#-#) to Intelligence",
        "+(#-#) to all Attributes",
        "(#-#)% increased Rarity of Items found",
        "(#-#)% increased Energy Shield",
        "+(#-#) to maximum Energy Shield",
        "+(#-#) to Dexterity",
        "+(#-#) to Strength",
        "When you kill a Rare monster, you gain its Modifiers for 20 seconds",
        "+18% to Mythic Resistance",
        "Adds 12 to 24 Astral Damage to Attacks",
      ],
    });
    expect(parsedFlavourAndKnown.unknownModTemplates).toEqual([
      "+#% to Mythic Resistance",
      "Adds # to # Astral Damage to Attacks",
    ]);
    const parsedOnlyFlavour = extractTelemetryOutcome("poe2_parse_item", {
      itemClass: "Body Armours",
      ilvl: 80,
      unknownMods: ["The dead remember every blow.", "Enemies Pinned by you are Pacified"],
    });
    expect(parsedOnlyFlavour.unknownModTemplates).toBe(0);

    // 1c. All 15 reported GitHub telemetry templates (#152, #153, #157-#169) are suppressed cleanly.
    const parsedReported15 = extractTelemetryOutcome("poe2_parse_item", {
      itemClass: "Rings",
      ilvl: 82,
      unknownMods: [
        "#% increased maximum Mana",
        "+(#-#) to Strength",
        "+(#-#) to Dexterity",
        "+(#-#) to maximum Energy Shield",
        "When you kill a Rare monster, you gain its Modifiers for # seconds",
        "(#-#)% increased Energy Shield",
        "(#-#)% increased Rarity of Items found",
        "+(#-#) to all Attributes",
        "+(#-#) to Intelligence",
        "+(#-#) to maximum Life",
        "+(#-#)% to all Elemental Resistances",
        "+(#-#)% to Chaos Resistance",
        "+(#-#)% to Cold Resistance",
        "+(#-#)% to Fire Resistance",
        "+(#-#)% to Lightning Resistance",
      ],
    });
    expect(parsedReported15.unknownModTemplates).toBe(0);

    // 2. Validator self-block / unrecognized tokens + sanitizeTelemetryValue preserving actionToken while stripping secrets
    const replaced = extractTelemetryOutcome("poe2_craft_next", {
      base: "Breach Ring",
      ilvl: 52,
      recommended_action: "BAIL OUT — remaining EV exceeds buy price",
      bailout_exalted: 120,
      buy_exalted: 150,
      trade_vs_craft: "BUY",
      solver: "hybrid_desecrate",
      steps: [{ action: "Exalted Orb", cost_exalted: 1 }],
      blocked_alternatives: [{ action: "Whisper to the Orb", reasons: ["Unrecognized action"] }],
      validation: {
        verdict: "recommendation-replaced",
        recommended: { status: "blocked", reasons: ["Item is Corrupted"] },
      },
    });
    expect(replaced).toMatchObject({
      validationVerdict: "recommendation-replaced",
      actionToken: "other_unrecognized",
      reasonCode: "unrecognized_action",
      tierBand: "campaign",
      hasBudget: true,
      bailout: true,
      craftBeatBuy: false,
      stepCostBand: "<50ex",
      usedSolver: "hybrid_desecrate",
    });

    const sanitized = sanitizeTelemetryValue({
      actionToken: "exalt",
      token: "secret-tok",
      authToken: "secret-auth-tok",
      nested: { secret: "drop", ok: true },
    }) as Record<string, unknown>;
    expect(sanitized.actionToken).toBe("exalt");
    expect("token" in sanitized).toBe(false);
    expect("authToken" in sanitized).toBe(false);
    expect(sanitized.nested).toEqual({ ok: true });

    // Compound omen + currency actions must attribute actionToken to the primary currency (#401)
    expect(
      extractTelemetryOutcome("poe2_craft_validate", {
        verdict: "invalid",
        blocked: [
          {
            action: "Omen of Sinistral Crystallisation + Perfect Essence of Haste",
            reasons: ["Item already has 1/1 crafted modifier(s); PoE 2 1.0 limits items to 1 crafted modifier unless Astrid's Creativity is socketed (max 2)."],
          },
        ],
      }),
    ).toMatchObject({
      validationVerdict: "invalid",
      actionToken: "essence_perfect",
      reasonCode: "crafted_mod_cap",
    });
    expect(
      extractTelemetryOutcome("poe2_craft_validate", {
        verdict: "invalid",
        blocked: [{ action: "Omen of Sinistral Crystallisation + Transcendent Alloy", reasons: ["Item already has 1/1 crafted modifier(s)."] }],
      }),
    ).toMatchObject({ actionToken: "alloy", reasonCode: "crafted_mod_cap" });
    expect(
      extractTelemetryOutcome("poe2_craft_validate", {
        verdict: "invalid",
        blocked: [{ action: "Omen of Sinistral Exaltation + Perfect Exalted Orb", reasons: ["no open prefix slot"] }],
      }),
    ).toMatchObject({ actionToken: "exalt_perfect", reasonCode: "no_open_prefixes" });
    expect(
      extractTelemetryOutcome("poe2_craft_validate", {
        verdict: "invalid",
        blocked: [{ action: "Omen of Dextral Annulment + Orb of Annulment", reasons: ["needs a non-fractured suffix modifier"] }],
      }),
    ).toMatchObject({ actionToken: "annul", reasonCode: "fractured_constraint" });
    expect(
      extractTelemetryOutcome("poe2_craft_validate", {
        verdict: "invalid",
        blocked: [{ action: "Omen of Whittling + Chaos Orb", reasons: ["keeper modifier"] }],
      }),
    ).toMatchObject({ actionToken: "chaos" });
    // Standalone omens without a primary currency still keep their omen token
    expect(
      extractTelemetryOutcome("poe2_craft_validate", {
        verdict: "invalid",
        blocked: [{ action: "Omen of Sinistral Annulment", reasons: ["Unrecognized action"] }],
      }),
    ).toMatchObject({ actionToken: "omen_sinistral", reasonCode: "unrecognized_action" });

    // 3. tierBand boundaries (<65 campaign, 65-78 early_maps, >=79 endgame)
    expect(extractTelemetryOutcome("poe2_craft_plan", { ilvl: 64, solver: "ssp_mdp" }).tierBand).toBe("campaign");
    expect(extractTelemetryOutcome("poe2_craft_plan", { ilvl: 65, solver: "ssp_mdp" }).tierBand).toBe("early_maps");
    expect(extractTelemetryOutcome("poe2_craft_plan", { ilvl: 78, solver: "ssp_mdp" }).tierBand).toBe("early_maps");
    expect(extractTelemetryOutcome("poe2_craft_plan", { ilvl: 79, solver: "heuristic" }).tierBand).toBe("endgame");

    // 4. Empirical craft_outcome mod-weight fields
    const craftOutcome = extractTelemetryOutcome("craft_outcome", {
      itemClass: "Rings",
      ilvl: 82,
      lever: "Greater Essence of Flames",
      hit: true,
      targetFamily: "fire_res",
      attempts: 4,
    });
    expect(craftOutcome).toEqual({
      itemClass: "Rings",
      ilvlBand: "81-82",
      lever: "essence_greater",
      hit: true,
      targetFamily: "fire_res",
      attemptsBand: "2-5",
    });
    expect(
      extractTelemetryOutcome("craft_outcome", {
        targetFamily: "custom_pii_family_leak",
        attempts: 55,
      }),
    ).toEqual({
      targetFamily: "other",
      attemptsBand: "51+",
    });

    // 5. Pricing calibration ratio bands + zeroCompFallback
    expect(
      extractTelemetryOutcome("poe2_price_item", {
        pricingMethod: "heuristic_fallback",
        comps: { count: 0, fallbackReason: "zero comps" },
        estimatedMinEx: 40,
        estimatedMaxEx: 60,
        soldPriceEx: 200,
      }),
    ).toMatchObject({
      zeroCompFallback: true,
      predictedToActualRatioBand: "<0.5x",
    });
    expect(extractTelemetryOutcome("poe2_price_item", { predictedToActualRatio: 0.65 }).predictedToActualRatioBand).toBe("0.5-0.8x");
    expect(extractTelemetryOutcome("poe2_price_item", { predictedToActualRatio: 1.0 }).predictedToActualRatioBand).toBe("0.8-1.2x");
    expect(extractTelemetryOutcome("poe2_price_item", { predictedToActualRatio: 1.6 }).predictedToActualRatioBand).toBe("1.2-2x");
    expect(extractTelemetryOutcome("poe2_price_item", { predictedToActualRatio: 2.5 }).predictedToActualRatioBand).toBe(">2x");

    // 6. Upgrade / what-if friction
    const upgradeSummary = extractTelemetryOutcome("poe2_upgrade_efficiency", {
      executed: true,
      calculation: "pob_engine",
      slot_reports: [{ slot: "Ring 1" }, { slot: "Amulet" }],
      ranked_upgrades: [
        { resist_violations: ["Fire Res below 75%"], attribute_violations: ["Str -12"] },
        { resist_violations: ["Cold Res below 75%"] },
      ],
      trade_vs_craft: "CRAFT",
      latencyMs: 650,
    });
    expect(upgradeSummary).toEqual({
      engineMode: "pob_engine",
      pobEngineAvailable: true,
      slotsEvaluated: 2,
      resistViolationCount: 2,
      attrViolationCount: 1,
      craftBeatBuy: true,
      latencyBandMs: "500-2000ms",
    });
  });

  it("triages new signals and emits --fixture-stub Vitest regression stubs", async () => {
    const mod = (await import("../../scripts/triage-telemetry.mjs")) as {
      triageTelemetryEvents: (events: unknown[], opts?: { days?: number; nowMs?: number }) => Record<string, unknown>;
      buildRegressionFixtureStubs: (summary: Record<string, unknown>) => string;
    };
    const now = "2026-12-17T12:00:00.000Z";
    const events = [
      {
        kind: "tool_outcome",
        receivedAt: now,
        payload: {
          tool: "poe2_parse_item",
          ok: true,
          latencyMs: 4,
          summary: { unknownModTemplates: ["+# to Armour", "+#% to Spirit"] },
        },
      },
      {
        kind: "tool_outcome",
        receivedAt: now,
        payload: {
          tool: "poe2_craft_next",
          ok: true,
          latencyMs: 20,
          summary: {
            tierBand: "campaign",
            bailout: true,
            craftBeatBuy: false,
            validationVerdict: "recommendation-replaced",
            actionToken: "other_unrecognized",
            reasonCode: "unrecognized_action",
          },
        },
      },
      {
        kind: "tool_outcome",
        receivedAt: now,
        payload: {
          tool: "poe2_craft_plan",
          ok: true,
          latencyMs: 25,
          summary: {
            tierBand: "early_maps",
            bailout: false,
            craftBeatBuy: true,
            validationVerdict: "valid",
          },
        },
      },
      {
        kind: "tool_outcome",
        receivedAt: now,
        payload: {
          tool: "poe2_price_item",
          ok: true,
          latencyMs: 40,
          summary: {
            pricingMethod: "heuristic_fallback",
            compCount: 0,
            zeroCompFallback: true,
            predictedToActualRatioBand: "0.8-1.2x",
          },
        },
      },
    ];

    const summary = mod.triageTelemetryEvents(events, { days: 1, nowMs: Date.parse(now) });
    expect(summary.unknownModCount).toBe(2);
    expect(summary.craftValidation).toMatchObject({
      totalCraftChecks: 2,
      recommendationReplacedCount: 1,
      recommendationReplacedPct: 50,
      otherUnrecognizedCount: 1,
    });
    expect(summary.craftSanity).toMatchObject({
      campaignEarlyMapCount: 2,
      campaignEarlyMapBailoutCount: 1,
      campaignEarlyMapBailoutPct: 50,
      craftBeatBuyEvaluatedCount: 2,
      craftBeatBuyCount: 1,
      craftBeatBuyPct: 50,
    });
    expect(summary.pricingSanity).toMatchObject({
      totalPriceChecks: 1,
      zeroCompFallbackCount: 1,
      zeroCompFallbackPct: 100,
    });

    const stubs = mod.buildRegressionFixtureStubs(summary);
    expect(stubs).toContain('describe("telemetry regression stubs"');
    expect(stubs).toContain("+# to Armour");
    expect(stubs).toContain("other_unrecognized");

    const cliJson = execFileSync(
      process.execPath,
      ["scripts/triage-telemetry.mjs", "--days", "0", "--json", "--fixture-stub"],
      {
        cwd: path.resolve(__dirname, "../.."),
        input: `${events.map((e) => JSON.stringify(e)).join("\n")}\n`,
        encoding: "utf8",
      },
    );
    const parsedCli = JSON.parse(cliJson) as { fixtureStubs: string; unknownModCount: number };
    expect(parsedCli.unknownModCount).toBe(2);
    expect(parsedCli.fixtureStubs).toContain("+# to Armour");
  });

  it("enforces strict k >= 5 AND n >= 50 dual gate for empiricalCraftWeights in build-community-aggregates.mjs", async () => {
    const mod = (await import("../../scripts/build-community-aggregates.mjs")) as {
      buildCommunityAggregates: (
        events: unknown[],
        opts?: { days?: number; minK?: number; nowMs?: number },
      ) => {
        crafting: {
          empiricalCraftWeights: Array<{
            itemClass: string;
            ilvlBand: string;
            lever: string;
            targetFamily: string;
            distinctInstalls: number;
            totalTrials: number;
            hits: number;
            hitRate: number;
          }>;
        };
      };
    };

    const nowMs = Date.parse("2026-12-17T12:00:00.000Z");
    const ts = "2026-12-17T11:00:00.000Z";
    const makeTrial = (installId: string, lever: string, hit: boolean) => ({
      schemaVersion: 1,
      kind: "craft_outcome",
      timestamp: ts,
      installId,
      exileMcpVersion: "0.2.0-alpha.1",
      patch: "1.0.0c",
      payload: {
        itemClass: "Rings",
        ilvlBand: "81-82",
        lever,
        targetFamily: "life",
        hit,
      },
    });

    // Bucket A: 5 distinct installs, 49 trials -> MUST be suppressed (< 50 trials)
    const bucketA = Array.from({ length: 49 }, (_, i) => makeTrial(`inst-a-${(i % 5) + 1}`, "chaos", i % 5 === 0));
    // Bucket B: 4 distinct installs, 60 trials -> MUST be suppressed (< 5 distinct installs)
    const bucketB = Array.from({ length: 60 }, (_, i) => makeTrial(`inst-b-${(i % 4) + 1}`, "exalt", i % 4 === 0));
    // Bucket C: 5 distinct installs, 50 trials (10 hits) -> MUST be emitted
    const bucketC = Array.from({ length: 50 }, (_, i) => makeTrial(`inst-c-${(i % 5) + 1}`, "essence_greater", i < 10));

    const out = mod.buildCommunityAggregates([...bucketA, ...bucketB, ...bucketC], {
      days: 30,
      minK: 5,
      nowMs,
    });

    expect(out.crafting.empiricalCraftWeights).toEqual([
      {
        itemClass: "Rings",
        ilvlBand: "81-82",
        lever: "essence_greater",
        targetFamily: "life",
        distinctInstalls: 5,
        totalTrials: 50,
        hits: 10,
        hitRate: 0.2,
      },
    ]);
    expect(JSON.stringify(out)).not.toContain("inst-c-");
  });

  it("reads the GitHub token from env, then EXILE_MCP_GH_TOKEN_FILE, then the systemd gh-token credential", async () => {
    const { readGhToken } = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      readGhToken: (env: Record<string, string | undefined>) => string;
    };
    const dir = mkTmp("exile-ingest-cred-");
    fs.writeFileSync(path.join(dir, "gh-token"), "ghp_from_credential\n");
    fs.writeFileSync(path.join(dir, "tok"), " ghp_from_file \n");
    expect(readGhToken({ EXILE_MCP_GH_TOKEN: "ghp_env", CREDENTIALS_DIRECTORY: dir })).toBe("ghp_env");
    expect(readGhToken({ EXILE_MCP_GH_TOKEN_FILE: path.join(dir, "tok"), CREDENTIALS_DIRECTORY: dir })).toBe("ghp_from_file");
    expect(readGhToken({ CREDENTIALS_DIRECTORY: dir })).toBe("ghp_from_credential");
    expect(readGhToken({ EXILE_MCP_GH_TOKEN_FILE: path.join(dir, "missing") })).toBe("");
    expect(readGhToken({})).toBe("");
  });

  it("handles optional PII-scrubbed user_feedback -> GitHub Issue forwarding (default off, rate-limited, fail-open)", async () => {
    const dataDir = mkTmp("exile-ingest-gh-");
    const mod = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      createTelemetryIngestServer: (opts: {
        dataDir: string;
        maxPerMinute?: number;
        ghToken?: string;
        ghRepo?: string;
        maxFeedbackPerHour?: number;
        fetchImpl?: typeof fetch;
      }) => import("node:http").Server;
    };

    // 1. Default off when ghToken / EXILE_MCP_GH_TOKEN is unset
    const fetchNoToken = vi.fn();
    const srvOff = mod.createTelemetryIngestServer({ dataDir, maxPerMinute: 50, fetchImpl: fetchNoToken as unknown as typeof fetch });
    await new Promise<void>((resolve) => srvOff.listen(0, "127.0.0.1", resolve));
    const portOff = (srvOff.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${portOff}/v1/events`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          schemaVersion: 1,
          kind: "user_feedback",
          installId: "00000000-0000-4000-8000-000000000010",
          exileMcpVersion: "0.2.0-alpha.1",
          patch: "1.0.0c",
          payload: { feedbackKind: "bug", title: "Test", description: "Body" },
        }),
      });
      expect(res.status).toBe(202);
      await new Promise((r) => setTimeout(r, 20));
      expect(fetchNoToken).not.toHaveBeenCalled();
    } finally {
      await new Promise<void>((resolve) => srvOff.close(() => resolve()));
    }

    // 2. Enabled with ghToken: scrubs PII, rate-limits at 2/hr for test, and fails open on upstream error
    const ghPayloads: Array<{ title: string; body: string }> = [];
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      ghPayloads.push(JSON.parse(String(init?.body ?? "{}")) as { title: string; body: string });
      return new Response("upstream failure", { status: 502 });
    });
    const srvOn = mod.createTelemetryIngestServer({
      dataDir,
      maxPerMinute: 50,
      ghToken: "ghp_test_token_1234567890",
      ghRepo: "grayslawson/exile-mcp",
      maxFeedbackPerHour: 2,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    await new Promise<void>((resolve) => srvOn.listen(0, "127.0.0.1", resolve));
    const portOn = (srvOn.address() as AddressInfo).port;
    try {
      for (let i = 0; i < 3; i++) {
        const res = await fetch(`http://127.0.0.1:${portOn}/v1/events`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            schemaVersion: 1,
            kind: "user_feedback",
            installId: "00000000-0000-4000-8000-000000000011",
            exileMcpVersion: "0.2.0-alpha.1",
            patch: "1.0.0c",
            payload: {
              feedbackKind: "bug",
              title: `Feedback #${i} for alice@example.com`,
              description: "POESESSID=abc12345 Bearer sk_live_secret_token_999 C:\\Users\\Alice\\pob.xml",
            },
          }),
        });
        expect(res.status).toBe(202);
      }
      await new Promise((r) => setTimeout(r, 30));
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(ghPayloads[0]!.title).not.toContain("alice@example.com");
      expect(ghPayloads[0]!.body).not.toContain("abc12345");
      expect(ghPayloads[0]!.body).not.toContain("sk_live_secret_token_999");
      expect(ghPayloads[0]!.body).not.toContain("C:\\Users\\Alice");
    } finally {
      await new Promise<void>((resolve) => srvOn.close(() => resolve()));
    }
  });

  it("createUpdateCheckTracker counts approx unique IPs with daily RAM-only salt, rotates at UTC midnight, caps memory, and persists zero PII", async () => {
    const dataDir = mkTmp("exile-uc-tracker-");
    const mod = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      UPDATE_CHECKS_FILE_RE: RegExp;
      createUpdateCheckTracker: (opts: {
        dataDir: string;
        maxUnique?: number;
        nowFn?: () => number;
        flushDelayMs?: number;
      }) => {
        record: (input: { ip?: string; version?: string | null; os?: string | null }) => {
          date: string;
          totalChecks: number;
          approxUniqueIps: number;
          byVersion: Record<string, number>;
          byOs: Record<string, number>;
          updatedAt: string;
        };
        flush: () => unknown;
        getToday: () => {
          date: string;
          totalChecks: number;
          approxUniqueIps: number;
          byVersion: Record<string, number>;
          byOs: Record<string, number>;
          updatedAt: string;
        };
        close: () => void;
      };
    };

    expect(mod.UPDATE_CHECKS_FILE_RE.test("update-checks-2026-12-17.json")).toBe(true);
    expect(mod.UPDATE_CHECKS_FILE_RE.test("events-2026-12-17.jsonl")).toBe(false);

    let nowMs = Date.parse("2026-12-17T23:59:00.000Z");
    const tracker = mod.createUpdateCheckTracker({
      dataDir,
      maxUnique: 2,
      nowFn: () => nowMs,
      flushDelayMs: 10_000,
    });

    // Repeat same IP 3x -> 1 approxUniqueIp, invalid version/os sanitized
    tracker.record({ ip: "198.51.100.10", version: "0.2.0-alpha.3", os: "win32" });
    tracker.record({ ip: "198.51.100.10", version: "0.2.0-alpha.3", os: "win32" });
    tracker.record({ ip: "198.51.100.10", version: "0.2.0-alpha.3", os: "win32" });
    tracker.record({ ip: "198.51.100.11", version: "../bad-ver", os: "freebsd" });
    // 3rd distinct IP hits maxUnique = 2 cap -> totalChecks increments, approxUniqueIps stays 2
    const snapDay1 = tracker.record({ ip: "198.51.100.12", version: "0.2.0", os: "linux" });

    expect(snapDay1.date).toBe("2026-12-17");
    expect(snapDay1.totalChecks).toBe(5);
    expect(snapDay1.approxUniqueIps).toBe(2);
    expect(snapDay1.byVersion).toEqual({ "0.2.0-alpha.3": 1, unknown: 1 });
    expect(snapDay1.byOs).toEqual({ win32: 1, other: 1 });

    // Advance past UTC midnight -> auto-flushes day 1 and rotates salt/counters for day 2
    nowMs = Date.parse("2026-12-18T00:01:00.000Z");
    const snapDay2 = tracker.record({ ip: "198.51.100.10", version: "0.2.0-alpha.4", os: "darwin" });
    expect(snapDay2.date).toBe("2026-12-18");
    expect(snapDay2.totalChecks).toBe(1);
    expect(snapDay2.approxUniqueIps).toBe(1);
    expect(snapDay2.byVersion).toEqual({ "0.2.0-alpha.4": 1 });
    expect(snapDay2.byOs).toEqual({ darwin: 1 });
    tracker.close();

    // Verify persisted JSON contains ONLY expected aggregate keys and zero IP/hash strings
    const day1Raw = fs.readFileSync(path.join(dataDir, "update-checks-2026-12-17.json"), "utf8");
    expect(day1Raw).not.toContain("198.51.100");
    expect(day1Raw).not.toMatch(/[a-f0-9]{64}/i);
    const day1Json = JSON.parse(day1Raw) as Record<string, unknown>;
    expect(Object.keys(day1Json).sort()).toEqual([
      "approxUniqueIps",
      "byOs",
      "byVersion",
      "date",
      "totalChecks",
      "updatedAt",
    ]);

    // Mid-day restart preserves priorUnique lower bound without double-counting approxUniqueIps, byVersion, or byOs
    const restarted = mod.createUpdateCheckTracker({ dataDir, maxUnique: 100, nowFn: () => nowMs, flushDelayMs: 0 });
    const afterRestart1 = restarted.record({ ip: "198.51.100.10", version: "0.2.0-alpha.4", os: "darwin" });
    expect(afterRestart1.totalChecks).toBe(2);
    expect(afterRestart1.approxUniqueIps).toBe(1);
    expect(afterRestart1.byVersion).toEqual({ "0.2.0-alpha.4": 1 });
    expect(afterRestart1.byOs).toEqual({ darwin: 1 });
    const afterRestart2 = restarted.record({ ip: "198.51.100.99", version: "0.2.0-alpha.4", os: "linux" });
    expect(afterRestart2.totalChecks).toBe(3);
    expect(afterRestart2.approxUniqueIps).toBe(2);
    expect(afterRestart2.byVersion).toEqual({ "0.2.0-alpha.4": 2 });
    expect(afterRestart2.byOs).toEqual({ darwin: 1, linux: 1 });
    restarted.close();

    // Cap distinct version keys at 50, overflowing 51st into "other"
    const verDir = mkTmp("exile-uc-vercap-");
    const verTracker = mod.createUpdateCheckTracker({ dataDir: verDir, maxUnique: 200, nowFn: () => nowMs, flushDelayMs: 0 });
    for (let i = 0; i < 55; i++) {
      verTracker.record({ ip: `203.0.113.${i + 1}`, version: `0.1.${i}`, os: "linux" });
    }
    const verSnap = verTracker.getToday();
    expect(Object.keys(verSnap.byVersion)).toHaveLength(51); // 50 versions + "other"
    expect(verSnap.byVersion.other).toBe(5);
    verTracker.close();
  });

  it("GET /v1/latest.json caches npm, serves stale on transient failure, returns 503 when uncached, and skips HEAD/?nocount=1", async () => {
    const dataDir = mkTmp("exile-latest-ep-");
    const mod = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      createTelemetryIngestServer: (opts: {
        dataDir: string;
        trustProxy?: boolean;
        fetchImpl?: typeof fetch;
        npmLatestUrl?: string;
        latestCacheMs?: number;
        nowFn?: () => number;
        updateCheckFlushDelayMs?: number;
      }) => import("node:http").Server;
    };

    // A. Uncached + upstream fails -> 503
    const failSrv = mod.createTelemetryIngestServer({
      dataDir: mkTmp("exile-latest-fail-"),
      fetchImpl: (async () => new Response("down", { status: 502 })) as unknown as typeof fetch,
      latestCacheMs: 60_000,
    });
    await new Promise<void>((resolve) => failSrv.listen(0, "127.0.0.1", resolve));
    const failPort = (failSrv.address() as AddressInfo).port;
    try {
      const res503 = await fetch(`http://127.0.0.1:${failPort}/v1/latest.json`);
      expect(res503.status).toBe(503);
      expect(await res503.json()).toEqual({ error: "Upstream registry unavailable" });
    } finally {
      await new Promise<void>((resolve) => failSrv.close(() => resolve()));
    }

    // B. Caching, stale fallback, HEAD and ?nocount=1 skipping, GET counting + flush on close
    let nowMs = Date.parse("2026-12-17T12:00:00.000Z");
    let upstreamMode: "ok" | "fail" = "ok";
    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls++;
      if (upstreamMode === "fail") {
        return new Response("upstream error", { status: 503 });
      }
      return new Response(JSON.stringify({ name: "exile-mcp", version: "0.2.0-alpha.4" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const srv = mod.createTelemetryIngestServer({
      dataDir,
      trustProxy: true,
      fetchImpl: mockFetch,
      latestCacheMs: 1_000,
      nowFn: () => nowMs,
      updateCheckFlushDelayMs: 60_000,
    });
    await new Promise<void>((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = (srv.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // HEAD does not count and returns 200
      const headRes = await fetch(`${base}/v1/latest.json`, { method: "HEAD" });
      expect(headRes.status).toBe(200);
      expect(fetchCalls).toBe(0);

      // GET counts and warms cache
      const r1 = await fetch(`${base}/v1/latest.json?v=0.2.0-alpha.3&os=win32`, {
        headers: { "x-forwarded-for": "198.51.100.1", "user-agent": "SecretAgent/9.9" },
      });
      expect(r1.status).toBe(200);
      expect(r1.headers.get("cache-control")).toBe("public, max-age=300");
      expect(await r1.json()).toMatchObject({ name: "exile-mcp", version: "0.2.0-alpha.4", source: "npm" });
      expect(fetchCalls).toBe(1);

      // Second GET within TTL uses cache + ?nocount=1 skips counting
      const r2 = await fetch(`${base}/v1/latest.json?nocount=1&v=0.2.0-alpha.3&os=linux`, {
        headers: { "x-forwarded-for": "198.51.100.2" },
      });
      expect(r2.status).toBe(200);
      expect(fetchCalls).toBe(1);

      // Expire cache and make upstream fail -> serves stale cached payload
      nowMs += 5_000;
      upstreamMode = "fail";
      const r3 = await fetch(`${base}/v1/latest.json?v=0.2.0-alpha.3&os=linux`, {
        headers: { "x-forwarded-for": "198.51.100.3" },
      });
      expect(r3.status).toBe(200);
      expect(await r3.json()).toMatchObject({ name: "exile-mcp", version: "0.2.0-alpha.4", source: "npm" });
      expect(fetchCalls).toBe(2);
    } finally {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }

    const ucFile = path.join(dataDir, "update-checks-2026-12-17.json");
    expect(fs.existsSync(ucFile)).toBe(true);
    const raw = fs.readFileSync(ucFile, "utf8");
    expect(raw).not.toContain("198.51.100");
    expect(raw).not.toContain("SecretAgent");
    const persisted = JSON.parse(raw) as {
      totalChecks: number;
      approxUniqueIps: number;
      byVersion: Record<string, number>;
      byOs: Record<string, number>;
    };
    expect(persisted.totalChecks).toBe(2); // r1 and r3 counted; HEAD and ?nocount=1 skipped
    expect(persisted.approxUniqueIps).toBe(2);
    expect(persisted.byVersion).toEqual({ "0.2.0-alpha.3": 2 });
    expect(persisted.byOs).toEqual({ win32: 1, linux: 1 });
  });

  it("enforces strict per-tool allowlist so dry_run feedback and path args never leak into tool_outcome", async () => {
    const dir = mkTmp("exile-tel-allowlist-");
    const cfgPath = path.join(dir, "config.json");
    setTelemetryPreference(true, { configPath: cfgPath, endpoint: "https://telemetry.example.com/v1/events" });

    const captured: string[] = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      captured.push(String(init?.body ?? ""));
      return new Response(null, { status: 202 });
    });

    recordOptInToolOutcome({
      tool: "poe2_submit_feedback",
      args: {
        kind: "bug",
        title: "Secret feedback title",
        description: "Private bug report body with sensitive details",
        repro_summary: "Repro involving user secret data",
        tool_name: "poe2_pob_audit",
        dry_run: true,
        rawText: "secret rawText",
        db_path: "C:\\Users\\Alice\\builds.db",
        out_path: "/home/alice/out.json",
        build_path: "/home/alice/build.xml",
        filter_path: "/home/alice/test.filter",
        pob_path: "/home/alice/pob.xml",
      },
      ok: true,
      latencyMs: 5,
      version: EXILE_MCP_VERSION,
      patch: DEFAULT_GAME_PATCH,
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    recordOptInToolOutcome({
      tool: "poe2_ninja_builds",
      args: {
        league: "Conquerors of Wraeclast",
        ascendancy: "Deadeye",
        preset: "sleeper",
        limit: 10,
        sync: false,
        db_path: "C:\\Users\\Alice\\ninja.db",
        main_skill: "CustomSecretSkill",
        rawText: "nope",
        out_path: "nope",
        build_path: "nope",
        filter_path: "nope",
        pob_path: "nope",
      },
      ok: true,
      latencyMs: 8,
      version: EXILE_MCP_VERSION,
      patch: DEFAULT_GAME_PATCH,
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    recordOptInToolOutcome({
      tool: "poe2_craft_plan",
      args: {
        base: "Breach Ring",
        ilvl: 82,
        include_essences: true,
        sims: 1000,
        targets: ["Secret target"],
        prices: { divine: 123 },
      },
      ok: true,
      latencyMs: 9,
      version: EXILE_MCP_VERSION,
      patch: DEFAULT_GAME_PATCH,
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(mockFetch).toHaveBeenCalledTimes(3);

    const fbEnv = JSON.parse(captured[0]!) as { payload: { args: Record<string, unknown> } };
    expect(fbEnv.payload.args).toEqual({
      kind: "bug",
      tool_name: "poe2_pob_audit",
      dry_run: true,
    });
    expect(captured[0]!).not.toContain("Secret feedback title");
    expect(captured[0]!).not.toContain("Private bug report body");
    expect(captured[0]!).not.toContain("Repro involving");
    expect(captured[0]!).not.toContain("secret rawText");
    expect(captured[0]!).not.toContain("Alice");

    const ninjaEnv = JSON.parse(captured[1]!) as { payload: { args: Record<string, unknown> } };
    expect(ninjaEnv.payload.args).toEqual({
      league: "Conquerors of Wraeclast",
      ascendancy: "Deadeye",
      preset: "sleeper",
      limit: 10,
      sync: false,
    });
    expect(captured[1]!).not.toContain("ninja.db");
    expect(captured[1]!).not.toContain("CustomSecretSkill");

    const craftEnv = JSON.parse(captured[2]!) as { payload: { args: Record<string, unknown> } };
    expect(craftEnv.payload.args).toEqual({
      base: "Breach Ring",
      ilvl: "81-82",
      include_essences: true,
      sims: "500-2000",
    });
    expect(captured[2]!).not.toContain("Secret target");
  });

  it("uses a process-stable installId when EXILE_MCP_TELEMETRY=1 is set without config.json", async () => {
    const dir = mkTmp("exile-tel-env-stable-");
    const cfgPath = path.join(dir, "missing-config.json");
    process.env.EXILE_MCP_TELEMETRY = "1";

    const captured: string[] = [];
    const mockFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      captured.push(String(init?.body ?? ""));
      return new Response(null, { status: 202 });
    });

    recordOptInToolOutcome({
      tool: "poe2_explain_mechanic",
      args: {},
      ok: true,
      latencyMs: 3,
      version: EXILE_MCP_VERSION,
      patch: DEFAULT_GAME_PATCH,
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    recordOptInToolOutcome({
      tool: "poe2_explain_mechanic",
      args: {},
      ok: true,
      latencyMs: 4,
      version: EXILE_MCP_VERSION,
      patch: DEFAULT_GAME_PATCH,
      configPath: cfgPath,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });

    const saleRes = await submitSaleReport({
      itemText: SAMPLE_RING,
      soldPrice: "2 div",
      dryRun: true,
      configPath: cfgPath,
    });

    await new Promise((r) => setTimeout(r, 30));
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const e1 = JSON.parse(captured[0]!) as { installId: string };
    const e2 = JSON.parse(captured[1]!) as { installId: string };
    expect(e1.installId).toMatch(/^[a-f0-9]{64}$/);
    expect(e1.installId).toBe(e2.installId);
    expect(saleRes.envelope.installId).toBe(e1.installId);
    expect(saleRes.envelope.patch).toBe(DEFAULT_GAME_PATCH);
  });

  it("redacts forward-slash Windows paths, short eN PoB codes, and preserves characterName label", async () => {
    const dirty = 'Path C:/Users/Alice/build.xml PoB eNrtXWtP20gW_itW8x9AbCdEfGh accountName="Acc1" characterName="Char1"';
    const clean = sanitizeTelemetryString(dirty);
    expect(clean).not.toContain("Alice");
    expect(clean).not.toContain("eNrtXWtP20gW");
    expect(clean).toContain("[redacted-path]");
    expect(clean).toContain("[redacted-pob-code]");
    expect(clean).toContain('accountName="[redacted]"');
    expect(clean).toContain('characterName="[redacted]"');

    const ing = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      scrubFeedbackText: (raw: string, maxLen?: number) => string;
      stripForbiddenKeys: (value: unknown) => Record<string, unknown>;
    };
    const scrubbed = ing.scrubFeedbackText('accountName="Acc1" characterName="Char1"');
    expect(scrubbed).toContain('accountName="[redacted]"');
    expect(scrubbed).toContain('characterName="[redacted]"');

    const stripped = ing.stripForbiddenKeys({
      safe: 1,
      weighted_stats: [1],
      any_stats: [1],
      exclude_stats: [1],
      pob_code: "abc",
      pob_url: "https://x",
      ninja_url: "https://y",
      query: "q",
      stats: [],
      notes: "n",
      build_json: "{}",
      zip_base64: "AAAA",
      ip_address: "1.2.3.4",
      client_ip: "1.2.3.4",
      raw_item: "item",
      filePath: "/a",
      file_path: "/b",
      customPath: "/c",
      dataPath: "/d",
    });
    expect(stripped).toEqual({ safe: 1 });
  });

  it("runTriage reads systemd CREDENTIALS_DIRECTORY/gh-token and planTriageIssues enforces minK >= 2 distinct installs", async () => {
    const ing = (await import("../../deploy/telemetry/ingest-server.mjs")) as {
      planTriageIssues: (
        events: unknown[],
        nowMs: number,
        opts?: { minK?: number; minInstalls?: number; errorMinCount?: number },
      ) => Array<{ count: number; installCount: number; key: string }>;
      createTelemetryIngestServer: (opts: {
        dataDir: string;
        fetchImpl?: typeof fetch;
        nowFn?: () => number;
        triageIntervalMs?: number;
        triageStartupDelayMs?: number;
      }) => import("node:http").Server;
    };

    const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
    const ts = new Date(nowMs - 60_000).toISOString();

    // Single looping install emitting 5 errors MUST be suppressed even if caller passes minK: 1
    const singleInstallEvents = Array.from({ length: 5 }, () => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: ts,
      installId: "looping-client-only",
      exileMcpVersion: "0.2.1",
      patch: "1.0.0C",
      payload: { tool: "poe2_trade_search", ok: false, summary: { error: "Boom 502" } },
    }));
    expect(ing.planTriageIssues(singleInstallEvents, nowMs, { minK: 1, errorMinCount: 3 })).toEqual([]);
    expect(ing.planTriageIssues(singleInstallEvents, nowMs, { minInstalls: 1, errorMinCount: 3 })).toEqual([]);

    // Same signal across 2 distinct installs passes minK=2
    const twoInstallEvents = [
      ...singleInstallEvents.slice(0, 2),
      { ...singleInstallEvents[0], installId: "second-distinct-client" },
    ];
    const planned = ing.planTriageIssues(twoInstallEvents, nowMs, { errorMinCount: 3 });
    expect(planned).toHaveLength(1);
    expect(planned[0]!.installCount).toBe(2);

    // runTriage() uses readGhToken() -> picks up CREDENTIALS_DIRECTORY/gh-token when EXILE_MCP_GH_TOKEN is unset
    const dataDir = mkTmp("exile-triage-cred-data-");
    const credDir = mkTmp("exile-triage-cred-dir-");
    fs.writeFileSync(path.join(credDir, "gh-token"), "ghp_from_systemd_cred\n", "utf8");
    fs.writeFileSync(
      path.join(dataDir, "events-2026-12-22.jsonl"),
      `${twoInstallEvents.map((e) => JSON.stringify(e)).join("\n")}\n`,
      "utf8",
    );

    const prevToken = process.env.EXILE_MCP_GH_TOKEN;
    const prevCredDir = process.env.CREDENTIALS_DIRECTORY;
    delete process.env.EXILE_MCP_GH_TOKEN;
    process.env.CREDENTIALS_DIRECTORY = credDir;

    const authHeaders: string[] = [];
    const mockFetch = vi.fn(async (url: string, init?: RequestInit) => {
      const h = (init?.headers ?? {}) as Record<string, string>;
      if (h.authorization) authHeaders.push(h.authorization);
      if (url.includes("/issues?") && (!init?.method || init.method === "GET")) {
        return new Response(JSON.stringify([]), { status: 200 });
      }
      if (url.includes("/labels/telemetry-auto")) {
        return new Response(JSON.stringify({ name: "telemetry-auto" }), { status: 200 });
      }
      if (url.endsWith("/issues") && init?.method === "POST") {
        return new Response(JSON.stringify({ number: 42, html_url: "https://github.com/example/issues/42", title: "auto" }), { status: 201 });
      }
      return new Response("unexpected", { status: 500 });
    });

    const srv = ing.createTelemetryIngestServer({
      dataDir,
      fetchImpl: mockFetch as unknown as typeof fetch,
      nowFn: () => nowMs,
      triageIntervalMs: 60_000,
      triageStartupDelayMs: 0,
    });
    try {
      await new Promise((r) => setTimeout(r, 60));
      expect(mockFetch).toHaveBeenCalled();
      expect(authHeaders.some((a) => a === "Bearer ghp_from_systemd_cred")).toBe(true);
    } finally {
      if (prevToken === undefined) delete process.env.EXILE_MCP_GH_TOKEN;
      else process.env.EXILE_MCP_GH_TOKEN = prevToken;
      if (prevCredDir === undefined) delete process.env.CREDENTIALS_DIRECTORY;
      else process.env.CREDENTIALS_DIRECTORY = prevCredDir;
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  });

  it("triage-telemetry skips internal events and uses sanitized summary.topic instead of raw args", async () => {
    const mod = (await import("../../scripts/triage-telemetry.mjs")) as {
      triageTelemetryEvents: (events: unknown[], opts?: { days?: number; nowMs?: number }) => {
        totalEvents: number;
        unmatchedMechanics: Array<{ tool: string; query: string | null }>;
      };
    };
    const now = "2026-12-22T12:00:00.000Z";
    const summary = mod.triageTelemetryEvents(
      [
        {
          kind: "tool_outcome",
          internal: true,
          receivedAt: now,
          payload: { tool: "poe2_craft_odds", ok: false, summary: { error: "owner noise" } },
        },
        {
          kind: "tool_outcome",
          receivedAt: now,
          payload: {
            tool: "poe2_explain_mechanic",
            ok: true,
            args: { topic: "RAW SECRET TOPIC", query: "RAW SECRET QUERY" },
            summary: { matched: false, topic: "stun" },
          },
        },
        {
          kind: "tool_outcome",
          receivedAt: now,
          payload: {
            tool: "poe2_search_knowledge",
            ok: true,
            args: { query: "RAW SEARCH QUERY" },
            summary: { matched: false },
          },
        },
      ],
      { days: 1, nowMs: Date.parse(now) },
    );

    expect(summary.totalEvents).toBe(2);
    expect(summary.unmatchedMechanics.map((m) => m.query)).toEqual(["stun", null]);
    expect(JSON.stringify(summary)).not.toContain("owner noise");
    expect(JSON.stringify(summary)).not.toContain("RAW SECRET");
    expect(JSON.stringify(summary)).not.toContain("RAW SEARCH");
  });

  it("extracts additive M4B zero-PII signals across parse, craft, price, trade2, efficiency, and PoB2", () => {
    // 1. parseMissKind
    expect(
      extractTelemetryOutcome("poe2_parse_item", {
        itemClass: "Rings",
        unknownBase: true,
      }).parseMissKind,
    ).toBe("base");
    expect(
      extractTelemetryOutcome("poe2_parse_item", {
        itemClass: "Tablets",
        unknownMods: ["+15% increased Tablet Effect"],
      }).parseMissKind,
    ).toBe("tablet_mod");
    expect(
      extractTelemetryOutcome("poe2_parse_item", {
        itemClass: "Waystones",
        unknownMods: ["Area has +20% weird modifier"],
      }).parseMissKind,
    ).toBe("waystone_mod");
    expect(
      extractTelemetryOutcome("poe2_parse_item", {
        itemClass: "Rings",
        unknownMods: ["+99% to mystery damage"],
      }).parseMissKind,
    ).toBe("mod");
    expect(
      extractTelemetryOutcome("poe2_parse_item", {
        itemClass: "Amulets",
        unknownImplicits: ["+12 to Spirit"],
      }).parseMissKind,
    ).toBe("implicit");
    expect(
      extractTelemetryOutcome("poe2_parse_item", {
        itemClass: "Weapons",
        unknownRunes: ["Rune of Mystery"],
      }).parseMissKind,
    ).toBe("rune");
    expect(
      extractTelemetryOutcome("poe2_parse_item", {
        parseMiss: true,
      }).parseMissKind,
    ).toBe("other");

    // 2. craft_outcome prediction-vs-actual bands
    expect(
      extractTelemetryOutcome("craft_outcome", {
        itemClass: "Rings",
        ilvl: 82,
        lever: "chaos",
        targetFamily: "life",
        hit: true,
        attempts: 3,
        predictedHitProb: 0.25,
        predictedCostEx: 400,
        actualCostEx: 120,
        modelSource: "ssp_mdp",
      }),
    ).toEqual({
      itemClass: "Rings",
      ilvlBand: "81-82",
      lever: "chaos",
      hit: true,
      targetFamily: "life",
      attemptsBand: "2-5",
      predictedHitProbBand: "20-50%",
      predictedCostBand: "1-5div",
      actualCostBand: "50-250ex",
      modelSource: "ssp_mdp",
    });
    expect(
      extractTelemetryOutcome("craft_outcome", {
        predictedHitProb: 0.02,
        modelSource: "not_a_real_source",
      }),
    ).toEqual({
      predictedHitProbBand: "<5%",
      modelSource: "unknown",
    });

    // 3. Price accuracy bands on poe2_price_item & sale_report
    expect(
      extractTelemetryOutcome("poe2_price_item", {
        pricingMethod: "live_comps",
        comps: { count: 12, p25: 2, p75: 6, median: 4, cacheHit: true, listingCount: 28 },
        timeToSellHours: 4.5,
        listedPriceEx: 150,
        soldPriceEx: 100,
      }),
    ).toMatchObject({
      compSpreadRatioBand: "0.5-1x",
      cacheHit: true,
      listingCountBand: "26-50",
      timeToSellBand: "1-6h",
      listToSoldRatioBand: "1.2-2x",
    });
    expect(
      extractTelemetryOutcome("sale_report", {
        itemClass: "Rings",
        ilvl: 82,
        soldPriceEx: 100,
        estimatedMinEx: 90,
        estimatedMaxEx: 110,
        listedPriceEx: 110,
        timeToSellHours: 36,
      }),
    ).toEqual({
      itemClass: "Rings",
      ilvlBand: "81-82",
      predictedToActualRatioBand: "0.8-1.2x",
      timeToSellBand: "1-3d",
      listToSoldRatioBand: "0.8-1.2x",
    });

    // 4. Trade2 pressure signals
    expect(
      extractTelemetryOutcome("poe2_trade_search", {
        total: 5,
        httpStatus: 429,
        rateLimitRule: "search",
        queueWaitMs: 1500,
        hasSession: true,
      }),
    ).toMatchObject({
      tradeHttpStatusBucket: "429",
      rateLimitRule: "search",
      queueWaitBandMs: "1-5s",
      authMode: "session",
    });
    expect(
      extractTelemetryOutcome("poe2_trade_search", {
        httpStatus: 503,
        rateLimitRule: "weird_custom_rule",
        queueWaitMs: 0,
        authenticated: false,
      }),
    ).toMatchObject({
      tradeHttpStatusBucket: "5xx",
      rateLimitRule: "unknown",
      queueWaitBandMs: "0",
      authMode: "anon",
    });
    expect(
      extractTelemetryOutcome("poe2_trade_search", null, new Error("PoE2 Trade2 search timed out")),
    ).toMatchObject({
      error: "PoE2 Trade2 search timed out",
    });

    // 5. Token/response efficiency + approxTokenBand preserved by sanitizeTelemetryValue
    const eff = extractTelemetryOutcome("poe2_explain_mechanic", {
      matched: true,
      responseBytes: 5000,
      truncated: true,
    });
    expect(eff).toEqual({
      matched: true,
      responseBytesBand: "4-16KB",
      approxTokenBand: "1k-4k",
      truncated: true,
    });
    const sanitizedEff = sanitizeTelemetryValue({
      approxTokenBand: "1k-4k",
      token: "must-strip",
      accessToken: "must-strip-too",
    }) as Record<string, unknown>;
    expect(sanitizedEff).toEqual({ approxTokenBand: "1k-4k" });

    // 6. PoB2 diagnostics
    expect(
      extractTelemetryOutcome("poe2_pob_audit", {
        provenance: {
          import_source: "pob_code",
          pob_version: "0.10.2",
          luajit_status: "ok",
        },
      }),
    ).toMatchObject({
      importSource: "pob_code",
      pobVersionBand: "0.10+",
      luajitStatus: "ok",
    });
    expect(
      extractTelemetryOutcome("poe2_import_build", {
        importSource: "mystery_site",
        pobVersion: "0.4.1",
        luajitStatus: "crash",
      }),
    ).toMatchObject({
      importSource: "other",
      pobVersionBand: "0.1-0.5",
      luajitStatus: "crash",
    });
  });

  it("recordOptInOverlayAction strictly enforces opt-in, allow-listed actions, mode, and zero PII", async () => {
    const dir = mkTmp("exile-tel-overlay-");
    const cfgPath = path.join(dir, "config.json");
    const mockFetch = vi.fn(async () => new Response(null, { status: 202 }));

    // Disabled by default -> false, zero network I/O
    expect(
      recordOptInOverlayAction({
        action: "price_check",
        mode: "local",
        hasBuildLoaded: true,
        version: "1.0.0",
        configPath: cfgPath,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }),
    ).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();

    setTelemetryPreference(true, { configPath: cfgPath, endpoint: "https://telemetry.example.com/v1/events" });

    // Unknown action rejected even when opted in
    expect(
      recordOptInOverlayAction({
        action: "whisper_alice_in_hideout",
        mode: "gfn",
        hasBuildLoaded: false,
        configPath: cfgPath,
        fetchImpl: mockFetch as unknown as typeof fetch,
      }),
    ).toBe(false);
    expect(mockFetch).not.toHaveBeenCalled();

    const captured: string[] = [];
    const capFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      captured.push(String(init?.body ?? ""));
      return new Response(null, { status: 202 });
    });

    expect(
      recordOptInOverlayAction({
        action: "price_check",
        mode: "gfn",
        hasBuildLoaded: true,
        ok: true,
        latencyMs: 180,
        configPath: cfgPath,
        fetchImpl: capFetch as unknown as typeof fetch,
      }),
    ).toBe(true);

    await new Promise((r) => setTimeout(r, 20));
    expect(capFetch).toHaveBeenCalledTimes(1);
    const parsed = JSON.parse(captured[0]!) as { kind: string; payload: Record<string, unknown> };
    expect(parsed.kind).toBe("overlay_action");
    expect(parsed.payload).toEqual({
      action: "price_check",
      mode: "gfn",
      hasBuildLoaded: true,
      ok: true,
      latencyBandMs: "100-500ms",
    });
  });

  it("tracks 100% local session stats and gates community comparison on opt-in", () => {
    const dir = mkTmp("exile-session-stats-");
    const cfgPath = path.join(dir, "config.json");
    const statsPath = path.join(dir, "session-stats.json");

    recordLocalSessionEvent({ type: "item_checked", baseType: "Breach Ring" }, { statsPath, nowIso: "2026-12-23T10:00:00.000Z" });
    recordLocalSessionEvent(
      { type: "sale_logged", baseType: "Solar Amulet", soldPriceEx: 500, estimatedMidEx: 450 },
      { statsPath, nowIso: "2026-12-23T10:05:00.000Z" },
    );
    recordLocalSessionEvent(
      { type: "sale_logged", baseType: "Breach Ring", soldPriceEx: 200, estimatedMidEx: 500 },
      { statsPath, nowIso: "2026-12-23T10:10:00.000Z" },
    );
    recordLocalSessionEvent(
      { type: "craft_attempt", itemClass: "Rings", lever: "chaos", targetFamily: "life", actualCostEx: 80, expectedCostEx: 100, hit: true },
      { statsPath, nowIso: "2026-12-23T10:15:00.000Z" },
    );
    recordLocalSessionEvent(
      { type: "craft_attempt", itemClass: "Rings", lever: "chaos", targetFamily: "life", actualCostEx: 40, expectedCostEx: 100, hit: false },
      { statsPath, nowIso: "2026-12-23T10:20:00.000Z" },
    );

    const stats = getLocalSessionStats({ statsPath });
    expect(stats.itemsChecked).toBe(1);
    expect(stats.salesLogged).toBe(2);
    expect(stats.totalSoldEx).toBe(700);
    expect(stats.biggestSale).toEqual({
      baseType: "Solar Amulet",
      soldPriceEx: 500,
      at: "2026-12-23T10:05:00.000Z",
    });
    expect(stats.craftsAttempted).toBe(2);
    expect(stats.craftHits).toBe(1);
    expect(stats.craftMisses).toBe(1);
    expect(stats.totalActualCraftCostEx).toBe(120);
    expect(stats.totalExpectedCraftCostEx).toBe(200);
    expect(stats.predictedVsActualSales).toEqual({
      within20Pct: 1,
      totalComparable: 2,
      ratioSum: 3.4,
    });
    expect(stats.craftsByBucket["Rings|chaos|life"]).toEqual({
      attempts: 2,
      hits: 1,
      actualCostEx: 120,
      expectedCostEx: 200,
    });

    // Disabled telemetry -> comparison refused
    const disabledCmp = compareSessionToCommunity({ statsPath, configPath: cfgPath, version: "1.0.0" });
    expect(disabledCmp.optedIn).toBe(false);
    expect(disabledCmp.available).toBe(false);
    expect(disabledCmp.reason).toBe("telemetry_disabled");

    // Enabled telemetry + cached community data -> comparison computed
    setTelemetryPreference(true, { configPath: cfgPath });
    const enabledCmp = compareSessionToCommunity({
      statsPath,
      configPath: cfgPath,
      community: {
        schemaVersion: 1,
        generatedDate: "2026-12-23",
        windowDays: 30,
        minK: 5,
        totalUniqueInstalls: 12,
        meta: { ascendancies: [], mainSkills: [], supportGems: [], uniques: [], levelBands: [] },
        pricing: {
          benchmarks: [],
          saleCalibration: {
            overall: {
              sampleCount: 20,
              uniqueInstalls: 6,
              within_20pct_rate: 0.75,
              predictedToActualRatio: 1.05,
            },
            buckets: [],
          },
        },
        crafting: {
          topBases: [],
          unreachableReasons: [],
          expectedCostBands: [],
          empiricalCraftWeights: [
            {
              itemClass: "Rings",
              ilvlBand: "81-82",
              lever: "chaos",
              targetFamily: "life",
              distinctInstalls: 6,
              totalTrials: 100,
              hits: 25,
              hitRate: 0.25,
            },
          ],
        },
        clients: [],
      },
    });
    expect(enabledCmp.optedIn).toBe(true);
    expect(enabledCmp.available).toBe(true);
    expect(enabledCmp.craftLuck).toEqual({
      sessionHitRate: 0.5,
      communityHitRate: 0.25,
      deltaPctPoints: 25,
      actualVsExpectedCostRatio: 0.6,
    });
    expect(enabledCmp.pricingAccuracy).toEqual({
      sessionWithin20PctRate: 0.5,
      sessionAvgPredictedToActualRatio: 1.7,
      communityWithin20PctRate: 0.75,
      communityMedianPredictedToActualRatio: 1.05,
    });
  });

  it("fetchCommunityCalibration caches on disk, validates minK >= 5, and falls back to stale cache zero-fail", async () => {
    const dir = mkTmp("exile-comm-cache-");
    const cachePath = path.join(dir, "community-cache.json");
    const validPayload = {
      schemaVersion: 1,
      generatedDate: "2026-12-23",
      windowDays: 30,
      minK: 5,
      totalUniqueInstalls: 8,
      meta: { ascendancies: [], mainSkills: [], supportGems: [], uniques: [], levelBands: [] },
      pricing: { benchmarks: [], saleCalibration: { overall: null, buckets: [] } },
      crafting: { topBases: [], unreachableReasons: [], expectedCostBands: [], empiricalCraftWeights: [] },
      clients: [],
    };

    let mode: "ok" | "fail" | "bad_k" = "ok";
    const mockFetch = vi.fn(async () => {
      if (mode === "fail") return new Response("down", { status: 503 });
      if (mode === "bad_k") return new Response(JSON.stringify({ ...validPayload, minK: 2 }), { status: 200 });
      return new Response(JSON.stringify(validPayload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });

    const t0 = Date.parse("2026-12-23T12:00:00.000Z");
    const first = await fetchCommunityCalibration({
      endpoint: "https://telemetry.example.com/v1/community.json",
      cachePath,
      ttlMs: 3_600_000,
      nowMs: t0,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(first?.totalUniqueInstalls).toBe(8);
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Within TTL -> served from disk cache with no fetch
    const second = await fetchCommunityCalibration({
      endpoint: "https://telemetry.example.com/v1/community.json",
      cachePath,
      ttlMs: 3_600_000,
      nowMs: t0 + 10_000,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(second?.generatedDate).toBe("2026-12-23");
    expect(mockFetch).toHaveBeenCalledTimes(1);

    // Past TTL + upstream error -> returns stale cache
    mode = "fail";
    const stale = await fetchCommunityCalibration({
      endpoint: "https://telemetry.example.com/v1/community.json",
      cachePath,
      ttlMs: 3_600_000,
      nowMs: t0 + 7_200_000,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(stale?.totalUniqueInstalls).toBe(8);
    expect(mockFetch).toHaveBeenCalledTimes(2);

    // Invalid minK < 5 rejected -> still returns stale cache
    mode = "bad_k";
    const rejected = await fetchCommunityCalibration({
      endpoint: "https://telemetry.example.com/v1/community.json",
      cachePath,
      ttlMs: 3_600_000,
      nowMs: t0 + 10_800_000,
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(rejected?.minK).toBe(5);
    expect(readCachedCommunityCalibration({ cachePath })?.minK).toBe(5);

    // Missing cache + failure -> null (never throws)
    const missing = await fetchCommunityCalibration({
      endpoint: "https://telemetry.example.com/v1/community.json",
      cachePath: path.join(dir, "nope.json"),
      fetchImpl: (async () => {
        throw new Error("network down");
      }) as unknown as typeof fetch,
    });
    expect(missing).toBeNull();
  });
});
