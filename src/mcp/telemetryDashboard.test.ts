import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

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

describe("exile-mcp local telemetry & feedback dashboard", () => {
  it("aggregates events, serves HTML + JSON APIs, and streams live additions via SSE", async () => {
    const dir = mkTmp("exile-dash-");
    const jsonlPath = path.join(dir, "events-2026-12-17.jsonl");
    const nowIso = new Date().toISOString();
    const initialEvents = [
      {
        schemaVersion: 1,
        kind: "tool_outcome",
        receivedDate: nowIso.slice(0, 10),
        receivedAt: nowIso,
        installId: "11111111-1111-4111-8111-111111111111",
        exileMcpVersion: "0.1.0-alpha.32",
        patch: "1.0.0c",
        payload: {
          tool: "poe2_price_item",
          ok: true,
          latencyMs: 620,
          env: { clientName: "claude-code", clientVersion: "2.1.0", platform: "win32" },
          summary: {
            pricingMethod: "live_comps",
            baseType: "Breach Ring",
            ilvl: 82,
            liveMidDiv: 4.5,
            heuristicMidDiv: 1.5,
            calibrationRatio: 3,
          },
        },
      },
      {
        schemaVersion: 1,
        kind: "user_feedback",
        receivedDate: nowIso.slice(0, 10),
        receivedAt: nowIso,
        installId: "22222222-2222-4222-8222-222222222222",
        exileMcpVersion: "0.1.0-alpha.32",
        patch: "1.0.0c",
        payload: {
          feedbackKind: "feature",
          title: "Add Breachstone EV calculator",
          description: "Would love a dedicated EV table for Breachstones.",
          toolName: "poe2_boss_ev",
        },
      },
      {
        schemaVersion: 1,
        kind: "sale_report",
        receivedDate: nowIso.slice(0, 10),
        receivedAt: nowIso,
        installId: "11111111-1111-4111-8111-111111111111",
        exileMcpVersion: "0.1.0-alpha.32",
        patch: "1.0.0c",
        payload: {
          baseType: "Solar Amulet",
          itemClass: "Amulets",
          soldPriceRaw: "4 div",
          soldPriceEx: 480,
          estimatedMinEx: 100,
          estimatedMaxEx: 200,
        },
      },
    ];
    fs.writeFileSync(jsonlPath, `${initialEvents.map((e) => JSON.stringify(e)).join("\n")}\n`, "utf8");

    const mod = (await import("../../deploy/telemetry/dashboard/server.mjs")) as {
      createTelemetryDashboardServer: (opts: { localDir?: string; disableAutoStart?: boolean }) => {
        server: import("node:http").Server;
        syncAll: () => Promise<{ added: number; total: number }>;
      };
    };

    const { server, syncAll } = mod.createTelemetryDashboardServer({
      localDir: dir,
      disableAutoStart: true,
    });
    await syncAll();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. HTML UI served
      const htmlRes = await fetch(`${base}/`);
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain("EXILE-MCP OBSERVATORY");
      expect(html).toContain("/api/stream");
      expect(html).toContain('data-tab="traffic"');
      expect(html).toContain("Traffic &amp; Usage");
      expect(html).toContain("/api/traffic");

      // 2. Snapshot aggregation
      const snapRes = await fetch(`${base}/api/snapshot?window=30d`);
      expect(snapRes.status).toBe(200);
      const snap = (await snapRes.json()) as {
        kpis: {
          totalEvents: number;
          uniqueInstalls: number;
          feedbackCount: number;
          saleReportCount: number;
          calibrationDriftCount: number;
        };
        clients: Array<{ name: string; count: number }>;
        feedback: Array<{ title: string; feedbackKind: string }>;
        calibrationDrift: Array<{ baseType: string; calibrationRatio: number }>;
      };
      expect(snap.kpis.totalEvents).toBe(3);
      expect(snap.kpis.uniqueInstalls).toBe(2);
      expect(snap.kpis.feedbackCount).toBe(1);
      expect(snap.kpis.saleReportCount).toBe(1);
      expect(snap.kpis.calibrationDriftCount).toBe(1);
      expect(snap.clients[0]).toEqual({ name: "claude-code 2.1.0", count: 1 });
      expect(snap.feedback[0]?.title).toBe("Add Breachstone EV calculator");
      expect(snap.calibrationDrift[0]?.baseType).toBe("Breach Ring");

      // 3. Filterable events API
      const evRes = await fetch(`${base}/api/events?kind=user_feedback`);
      expect(evRes.status).toBe(200);
      const evJson = (await evRes.json()) as { totalMatched: number; items: Array<{ kind: string }> };
      expect(evJson.totalMatched).toBe(1);
      expect(evJson.items[0]?.kind).toBe("user_feedback");

      // 4. Refresh picks up newly appended event
      const newEv = {
        schemaVersion: 1,
        kind: "tool_outcome",
        receivedDate: nowIso.slice(0, 10),
        receivedAt: new Date(Date.now() + 1000).toISOString(),
        installId: "33333333-3333-4333-8333-333333333333",
        exileMcpVersion: "0.1.0-alpha.32",
        patch: "1.0.0c",
        payload: { tool: "poe2_craft_odds", ok: false, latencyMs: 14, summary: { error: "Unknown base" } },
      };
      fs.appendFileSync(jsonlPath, `${JSON.stringify(newEv)}\n`, "utf8");
      const refreshRes = await fetch(`${base}/api/refresh`, { method: "POST" });
      expect(refreshRes.status).toBe(200);
      const refreshed = (await refreshRes.json()) as { kpis: { totalEvents: number; errorCount: number } };
      expect(refreshed.kpis.totalEvents).toBe(4);
      expect(refreshed.kpis.errorCount).toBe(1);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("hides the owner's own events by default (internal flag, install prefix, monthly-hashed raw id)", async () => {
    const { createHash } = await import("node:crypto");
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const rawId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const nowIso = new Date().toISOString();
    const hashed = createHash("sha256").update(`${rawId}:${nowIso.slice(0, 7)}`).digest("hex");
    const mk = (installId: string, extra: Record<string, unknown> = {}) => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: nowIso,
      installId,
      exileMcpVersion: "0.2.0",
      patch: "1.0.0c",
      payload: { tool: `t_${installId.slice(0, 4)}`, ok: true, latencyMs: 10 },
      ...extra,
    });
    const events = [
      mk("11111111-1111-4111-8111-111111111111"),
      mk("22222222-2222-4222-8222-222222222222", { internal: true }),
      mk("f3e19c00-0000-4000-8000-000000000000"),
      mk(hashed),
    ];
    const opts = { excludeInstallIds: ["F3E19C"], excludeRawIds: [rawId] };
    const hidden = mod.buildDashboardSnapshot(events, opts);
    expect(hidden.kpis.totalEvents).toBe(1);
    expect(hidden.excludedEvents).toBe(3);
    expect(hidden.includeSelf).toBe(false);
    expect(hidden.tools).toHaveLength(1);
    const shown = mod.buildDashboardSnapshot(events, { ...opts, includeSelf: true });
    expect(shown.kpis.totalEvents).toBe(4);
    expect(shown.excludedEvents).toBe(0);
    expect(shown.includeSelf).toBe(true);
    expect(mod.parseIdList(" A, b  c ")).toEqual(["a", "b", "c"]);
  });
});

describe("telemetry problem signals and auto-triage filer", () => {
  it("normalizes error groups, aggregates new problem signals, and falls back cleanly without triage-state.json", async () => {
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
    const ts = new Date(nowMs - 60_000).toISOString();
    const mk = (i: number, tool: string, payload: Record<string, unknown>) => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: ts,
      installId: `1111111${i}-1111-4111-8111-111111111111`,
      exileMcpVersion: i === 1 ? "0.2.0" : "0.2.1",
      patch: "1.0.0c",
      payload: { tool, ok: true, latencyMs: 50, summary: {}, ...payload },
    });
    const events = [
      mk(1, "poe2_trade_search", { ok: false, summary: { error: "PoE2 Trade2 search failed (HTTP 502). Open https://www.pathofexile.com/trade2/search/poe2/Standard/AAA?q=%7B%22x%22%3A1%7D" } }),
      mk(2, "poe2_trade_search", { ok: false, summary: { error: "PoE2 Trade2 search failed (HTTP 504). Open https://www.pathofexile.com/trade2/search/poe2/Standard/BBB?q=%7B%22y%22%3A2%7D" } }),
      mk(3, "poe2_parse_item", { summary: { unknownModTemplates: ["+12% to Fire Resistance", "Unknown Cooldown Mod"] } }),
      mk(4, "poe2_parse_item", { summary: { unknownModTemplates: ["Unknown Cooldown Mod"] } }),
      mk(5, "poe2_craft_check", { summary: { actionToken: "other_unrecognized", reasonCode: "unrecognized_action", validationVerdict: "invalid" } }),
      mk(6, "poe2_price_item", { summary: { pricingMethod: "heuristic_fallback", compCount: 0 } }),
      mk(7, "poe2_trade_search", { summary: { total: 0 } }),
      mk(8, "poe2_explain_mechanic", { summary: { matched: false }, args: { topic: "what is stun" } }),
    ];
    const snap = mod.buildDashboardSnapshot(events, { window: "24h", nowMs });
    expect(snap.errors).toHaveLength(1);
    expect(snap.errors[0].count).toBe(2);
    expect(snap.errors[0].error).toContain("[url]");
    expect(snap.errors[0].error).not.toContain("pathofexile");
    expect(snap.errors[0].sample).not.toContain("pathofexile");
    expect(snap.errors[0].versions).toEqual(["0.2.0", "0.2.1"]);
    expect(snap.errors[0].installs).toBe(2);
    expect(snap.unknownModTemplates[0]).toMatchObject({ template: "Unknown Cooldown Mod", count: 2 });
    expect(snap.craftActions).toHaveLength(1);
    expect(snap.craftActions[0]).toMatchObject({ actionToken: "other_unrecognized", status: "unrecognized", count: 1 });
    expect(snap.craftValidation.totalCraftChecks).toBe(1);
    expect(snap.pricingHealth.zeroCompFallbackCount).toBe(1);
    expect(snap.unmatchedMechanics[0]).toMatchObject({ tool: "poe2_explain_mechanic", query: "what is stun", count: 1 });
    expect(snap.zeroResultSearchCount).toBe(1);
    expect(snap.zeroResultSearchesByTool[0]).toMatchObject({ tool: "poe2_trade_search", count: 1 });
    expect(snap.kpis.activeInstalls7d).toBe(8);
    expect(snap.autoTriage.available).toBe(false);
  });

  it("kpiDeltas is current minus previous window, rateLimitByTool lives top-level only, empty unmatched query rows dropped", async () => {
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
    const hour = 3_600_000;
    const mk = (
      i: number,
      atMs: number,
      tool: string,
      summary: Record<string, unknown> = {},
      args?: Record<string, unknown>,
    ) => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: new Date(atMs).toISOString(),
      installId: `3333333${i}-1111-4111-8111-111111111111`,
      exileMcpVersion: "0.2.0",
      patch: "1.0.0c",
      payload: { tool, ok: true, latencyMs: 60, summary, ...(args ? { args } : {}) },
    });
    const events = [
      // previous 1h window (10:00-11:00): 4 outcomes, 2 rate-limited
      mk(1, nowMs - 2 * hour, "poe2_trade_search", { rateLimited: true }),
      mk(2, nowMs - 2 * hour, "poe2_trade_search", { rateLimited: true }),
      mk(3, nowMs - 2 * hour, "poe2_price_item"),
      mk(4, nowMs - 110 * 60_000, "poe2_parse_item"),
      // current 1h window: 3 outcomes; one rate-limited, one unmatched with no query (noise row)
      mk(5, nowMs - 120_000, "poe2_trade_search", { rateLimited: true }),
      mk(6, nowMs - 60_000, "poe2_explain_mechanic", { matched: false }, {}),
      mk(7, nowMs - 30_000, "poe2_explain_mechanic", { matched: false }, { topic: "what is stun" }),
    ];
    const snap = mod.buildDashboardSnapshot(events, { window: "1h", nowMs });
    expect(snap.kpis.totalEvents).toBe(3);
    expect(snap.kpiDeltas.previousFrom).toBe(new Date(nowMs - 2 * hour).toISOString());
    expect(snap.kpiDeltas.previousTo).toBe(new Date(nowMs - hour).toISOString());
    // Real delta (3 current - 4 previous), not the current KPI repeated.
    expect(snap.kpiDeltas.totalEvents).toBe(-1);
    expect(snap.kpiDeltas.rateLimitCount).toBe(1 - 2);
    expect(snap.kpiDeltas.totalEvents).not.toBe(snap.kpis.totalEvents);
    // rateLimitByTool is emitted once, top-level; pricingHealth no longer duplicates it.
    expect(snap.rateLimitByTool).toEqual([{ tool: "poe2_trade_search", count: 1 }]);
    expect(snap.pricingHealth).not.toHaveProperty("rateLimitByTool");
    // Empty-query unmatched rows are dropped; real queries stay.
    expect(snap.unmatchedMechanics).toHaveLength(1);
    expect(snap.unmatchedMechanics[0]).toMatchObject({ tool: "poe2_explain_mechanic", query: "what is stun", count: 1 });
    expect(snap.unmatchedMechanics.some((u: { query: string }) => u.query.trim() === "")).toBe(false);
  });

  it("buckets price items by normalized pricingMethod and priceSource incl. legacy and unknown", async () => {
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
    const ts = new Date(nowMs - 60_000).toISOString();
    const mk = (i: number, summary: Record<string, unknown>) => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: ts,
      installId: `2222222${i}-1111-4111-8111-111111111111`,
      exileMcpVersion: "0.2.0-alpha.11",
      patch: "1.0.0c",
      payload: { tool: "poe2_price_item", ok: true, latencyMs: 40, summary },
    });
    const events = [
      mk(1, { pricingMethod: "live_comps", priceSource: "live_comps", compCount: 6 }),
      mk(2, { pricingMethod: "heuristic_fallback", priceSource: "heuristic", zeroCompFallback: true, compCount: 0 }),
      mk(3, { pricingMethod: "zero_comp_fundamental_heuristic", compCount: 0 }),
      mk(4, { pricingMethod: "mystery_method", priceSource: "none" }),
      mk(5, { pricingMethod: "mystery_method" }),
    ];
    const snap = mod.buildDashboardSnapshot(events, { window: "24h", nowMs });
    const ph = snap.pricingHealth;
    expect(ph.totalPriceChecks).toBe(5);
    expect(ph.pricingBuckets).toMatchObject({
      liveComps: 1,
      heuristicFallback: 2,
      zeroCompFallback: 2,
      unknownMethod: 2,
      legacyZeroCompMethod: 1,
    });
    expect(ph.priceSourceCounts).toEqual({ live_comps: 1, heuristic: 2, none: 1, unknown: 1 });
    expect(snap.kpis.pricingBuckets).toEqual(ph.pricingBuckets);
    expect(ph.unknownPricingMethodCount).toBe(2);
  });

  it("files a deduplicated GitHub issue with a scrubbed public body and updates it on later runs", async () => {
    // @ts-expect-error plain ESM without types
    const ing = await import("../../deploy/telemetry/ingest-server.mjs");
    const dir = mkTmp("exile-triage-");
    const nowMs = Date.parse("2026-12-22T12:00:00.000Z");
    const ts = new Date(nowMs - 60_000).toISOString();
    const events = [1, 2, 3].map((i) => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: ts,
      installId: `secret-install-${i}`,
      exileMcpVersion: "0.2.1",
      patch: "1.0.0c",
      payload: {
        tool: "poe2_trade_search",
        ok: false,
        summary: { error: `PoE2 Trade2 search failed (HTTP 502). Open https://www.pathofexile.com/trade2/search/poe2/Standard/X${i}?q=%7B%22secret%22%3A${i}%7D user${i}@example.com` },
      },
    }));
    fs.writeFileSync(path.join(dir, "events-2026-12-22.jsonl"), `${events.map((e) => JSON.stringify(e)).join("\n")}\n`, "utf8");
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    let existingList: unknown[] = [];
    const fetchImpl = async (url: string, init: RequestInit = {}) => {
      const method = (init.method || "GET").toUpperCase();
      const body = typeof init.body === "string" ? init.body : undefined;
      calls.push({ url, method, body });
      if (url.includes("/labels/telemetry-auto")) return { ok: false, status: 404, json: async () => ({}) };
      if (url.includes("/labels") && method === "POST") return { ok: true, status: 201, json: async () => ({}) };
      if (url.includes("/issues?") && method === "GET") return { ok: true, status: 200, json: async () => existingList };
      if (url.includes("/issues") && method === "POST") return { ok: true, status: 201, json: async () => ({ number: 7, html_url: "https://github.com/grayslawson/exile-mcp/issues/7", title: "[telemetry] poe2_trade_search: PoE2 Trade2 search failed (HTTP <n>)" }) };
      if (url.includes("/issues/7") && method === "PATCH") return { ok: true, status: 200, json: async () => ({}) };
      throw new Error(`unexpected ${method} ${url}`);
    };
    const first = await ing.syncTriageIssues({ dataDir: dir, ghToken: "test-token", ghRepo: "grayslawson/exile-mcp", fetchImpl, nowFn: () => nowMs, logger: { log() {}, warn() {} } });
    expect(first.created).toBe(1);
    expect(first.updated).toBe(0);
    const post = calls.find((c) => c.method === "POST" && c.url.endsWith("/issues"));
    expect(post).toBeTruthy();
    expect(post!.body).not.toContain("pathofexile");
    expect(post!.body).not.toContain("secret-install");
    expect(post!.body).not.toContain("@example.com");
    expect(post!.body).not.toContain("q=%7B");
    expect(post!.body).toContain("<!-- telemetry-fp:");
    expect(post!.body).not.toContain("example.com");
    expect(post!.body).toContain("[redacted-email]");
    const state = JSON.parse(fs.readFileSync(path.join(dir, "triage-state.json"), "utf8"));
    expect(state.openIssues).toHaveLength(1);
    expect(state.openIssues[0].number).toBe(7);
    expect(state.lastRun.created).toBe(1);
    const marker = post!.body!.match(/<!--\s*telemetry-fp:\s*([a-f0-9]{64})\s*-->/)?.[0] || "";
    existingList = [{ number: 7, html_url: "https://github.com/grayslawson/exile-mcp/issues/7", title: state.openIssues[0].title, body: `prior body\n${marker}` }];
    calls.length = 0;
    const second = await ing.syncTriageIssues({ dataDir: dir, ghToken: "test-token", ghRepo: "grayslawson/exile-mcp", fetchImpl, nowFn: () => nowMs, logger: { log() {}, warn() {} } });
    expect(second.created).toBe(0);
    expect(second.updated).toBe(1);
    expect(calls.some((c) => c.method === "PATCH" && c.url.endsWith("/issues/7"))).toBe(true);
  });

  it("deduplicates closed telemetry-auto issues by lastSeen vs closed_at, reopens regressions in place, and supports title fallback and pagination", async () => {
    // @ts-expect-error plain ESM without types
    const ing = await import("../../deploy/telemetry/ingest-server.mjs");
    const nowMs = Date.parse("2026-12-23T12:00:00.000Z");
    const seenAt = new Date(nowMs - 6 * 3_600_000).toISOString(); // 06:00Z
    const closedAfter = new Date(nowMs - 2 * 3_600_000).toISOString(); // 10:00Z (signal <= closed_at)
    const closedExact = seenAt; // exact tie (signal <= closed_at)
    const closedBefore = new Date(nowMs - 10 * 3_600_000).toISOString(); // 02:00Z (signal > closed_at)

    const makeEvents = (tool: string, error: string, count = 3, ts = seenAt) =>
      Array.from({ length: count }, (_, i) => ({
        schemaVersion: 1,
        kind: "tool_outcome",
        receivedAt: ts,
        installId: `install-${tool}-${i}`,
        exileMcpVersion: "0.2.0-alpha.11",
        patch: "1.0.0c",
        payload: { tool, ok: false, summary: { error } },
      }));

    const mkDirWithEvents = (events: unknown[]) => {
      const dir = mkTmp("exile-triage-dedup-");
      fs.writeFileSync(path.join(dir, "events-2026-12-23.jsonl"), `${events.map((e) => JSON.stringify(e)).join("\n")}\n`, "utf8");
      return dir;
    };

    const runSync = async (dir: string, pages: unknown[][]) => {
      const calls: Array<{ url: string; method: string; body?: Record<string, unknown> }> = [];
      const fetchImpl = async (url: string, init: RequestInit = {}) => {
        const method = (init.method || "GET").toUpperCase();
        const body = typeof init.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : undefined;
        calls.push({ url, method, body });
        if (url.includes("/issues?") && method === "GET") {
          const parsed = new URL(url);
          const page = Number(parsed.searchParams.get("page") || "1");
          return { ok: true, status: 200, json: async () => pages[page - 1] || [] };
        }
        if (url.includes("/labels/telemetry-auto")) return { ok: true, status: 200, json: async () => ({}) };
        if (url.includes("/issues/") && method === "PATCH") return { ok: true, status: 200, json: async () => ({}) };
        if (url.endsWith("/issues") && method === "POST") {
          return {
            ok: true,
            status: 201,
            json: async () => ({
              number: 200,
              html_url: "https://github.com/grayslawson/exile-mcp/issues/200",
              title: body?.title,
            }),
          };
        }
        throw new Error(`unexpected ${method} ${url}`);
      };
      const result = await ing.syncTriageIssues({
        dataDir: dir,
        ghToken: "test-token",
        ghRepo: "grayslawson/exile-mcp",
        fetchImpl,
        nowFn: () => nowMs,
        logger: { log() {}, warn() {} },
      });
      return { result, calls };
    };

    const oldEvents = makeEvents("poe2_trade_search", "Historical timeout error");
    const [oldCand] = ing.planTriageIssues(oldEvents, nowMs, { windowHours: 168 });

    // 1. Closed issue with lastSeen < closed_at -> skipped (0 created, 0 reopened, state=all queried)
    {
      const dir = mkDirWithEvents(oldEvents);
      // Seed triage-state.json with previously open #146 to ensure it is cleared when closed on GitHub.
      fs.writeFileSync(
        path.join(dir, "triage-state.json"),
        JSON.stringify({ schemaVersion: 1, openIssues: [{ number: 146, fingerprint: oldCand.fingerprint, title: oldCand.title, count: 3, lastSeenAt: seenAt }] }),
        "utf8",
      );
      const { result, calls } = await runSync(dir, [
        [{ number: 146, state: "closed", closed_at: closedAfter, html_url: "https://github.com/grayslawson/exile-mcp/issues/146", title: oldCand.title, body: `fixed\n${oldCand.marker}` }],
      ]);
      const listCall = calls.find((c) => c.method === "GET" && c.url.includes("/issues?"));
      expect(listCall).toBeTruthy();
      const listUrl = new URL(listCall!.url);
      expect(listUrl.searchParams.get("state")).toBe("all");
      expect(listUrl.searchParams.get("labels")).toBe("telemetry-auto");
      expect(listUrl.searchParams.get("sort")).toBe("updated");
      expect(listUrl.searchParams.get("direction")).toBe("desc");
      expect(listUrl.searchParams.get("per_page")).toBe("100");
      expect(result.created).toBe(0);
      expect(result.reopened).toBe(0);
      expect(result.updated).toBe(0);
      expect(result.skippedClosed).toBe(1);
      expect(result.openIssues).toEqual([]);
      expect(calls.some((c) => c.method === "POST" || c.method === "PATCH")).toBe(false);
    }

    // 2. Closed issue with lastSeen === closed_at -> skipped
    {
      const dir = mkDirWithEvents(oldEvents);
      const { result, calls } = await runSync(dir, [
        [{ number: 147, state: "closed", closed_at: closedExact, html_url: "https://github.com/grayslawson/exile-mcp/issues/147", title: oldCand.title, body: oldCand.marker }],
      ]);
      expect(result.created).toBe(0);
      expect(result.reopened).toBe(0);
      expect(result.skippedClosed).toBe(1);
      expect(calls.some((c) => c.method === "POST" || c.method === "PATCH")).toBe(false);
    }

    // 3. Closed issue with lastSeen > closed_at -> reopened & updated in place (no duplicate POST)
    {
      const dir = mkDirWithEvents(oldEvents);
      const { result, calls } = await runSync(dir, [
        [
          { number: 148, state: "closed", closed_at: closedBefore, html_url: "https://github.com/grayslawson/exile-mcp/issues/148", title: oldCand.title, body: `old\n${oldCand.marker}` },
          { number: 120, state: "closed", closed_at: new Date(nowMs - 48 * 3_600_000).toISOString(), html_url: "https://github.com/grayslawson/exile-mcp/issues/120", title: oldCand.title, body: `older\n${oldCand.marker}` },
        ],
      ]);
      expect(result.created).toBe(0);
      expect(result.reopened).toBe(1);
      expect(result.updated).toBe(0);
      expect(result.skippedClosed).toBe(0);
      expect(calls.some((c) => c.method === "POST")).toBe(false);
      const patch = calls.find((c) => c.method === "PATCH" && c.url.endsWith("/issues/148"));
      expect(patch).toBeTruthy();
      expect(patch!.body?.state).toBe("open");
      expect(String(patch!.body?.body)).toContain(oldCand.marker);
      expect(result.openIssues).toHaveLength(1);
      expect(result.openIssues[0].number).toBe(148);
    }

    // 4. Multiple issues (older closed + newer open) -> updates open issue in place
    {
      const dir = mkDirWithEvents(oldEvents);
      const { result, calls } = await runSync(dir, [
        [
          { number: 149, state: "closed", closed_at: closedAfter, html_url: "https://github.com/grayslawson/exile-mcp/issues/149", title: oldCand.title, body: oldCand.marker },
          { number: 175, state: "open", closed_at: null, html_url: "https://github.com/grayslawson/exile-mcp/issues/175", title: oldCand.title, body: oldCand.marker },
        ],
      ]);
      expect(result.created).toBe(0);
      expect(result.reopened).toBe(0);
      expect(result.updated).toBe(1);
      expect(result.skippedClosed).toBe(0);
      expect(calls.some((c) => c.method === "PATCH" && c.url.endsWith("/issues/175"))).toBe(true);
      expect(calls.some((c) => c.url.endsWith("/issues/149"))).toBe(false);
    }

    // 5. Title fallback without fingerprint marker (both closed skip & open update) + page 2 pagination
    {
      const dir = mkDirWithEvents(oldEvents);
      const fillerPage1 = Array.from({ length: 100 }, (_, i) => ({
        number: 500 + i,
        state: "closed",
        closed_at: closedAfter,
        title: `[telemetry] unrelated_${i}: something else`,
        body: "no marker",
      }));
      const { result, calls } = await runSync(dir, [
        fillerPage1,
        [{ number: 150, state: "closed", closed_at: closedAfter, html_url: "https://github.com/grayslawson/exile-mcp/issues/150", title: `  ${oldCand.title.toUpperCase()}  `, body: "manual close, marker stripped" }],
      ]);
      expect(calls.filter((c) => c.method === "GET" && c.url.includes("/issues?"))).toHaveLength(2);
      expect(result.created).toBe(0);
      expect(result.reopened).toBe(0);
      expect(result.skippedClosed).toBe(1);
      expect(calls.some((c) => c.method === "POST" || c.method === "PATCH")).toBe(false);
    }

    // 6. Open issue matched by exact normalized title fallback updates in place without duplicating openIssues
    {
      const dir = mkDirWithEvents(oldEvents);
      const { result, calls } = await runSync(dir, [
        [{ number: 151, state: "open", closed_at: null, html_url: "https://github.com/grayslawson/exile-mcp/issues/151", title: oldCand.title.toUpperCase(), body: "marker missing" }],
      ]);
      expect(result.created).toBe(0);
      expect(result.updated).toBe(1);
      const patch = calls.find((c) => c.method === "PATCH" && c.url.endsWith("/issues/151"));
      expect(patch).toBeTruthy();
      expect(String(patch!.body?.body)).toContain(oldCand.marker);
      expect(result.openIssues).toHaveLength(1);
      expect(result.openIssues[0].number).toBe(151);
    }

    // 7. Brand-new signal (no open or closed match) creates a new issue
    {
      const newEvents = makeEvents("poe2_pob_audit", "Brand new crash signature");
      const dir = mkDirWithEvents(newEvents);
      const { result, calls } = await runSync(dir, [
        [{ number: 146, state: "closed", closed_at: closedAfter, html_url: "https://github.com/grayslawson/exile-mcp/issues/146", title: oldCand.title, body: oldCand.marker }],
      ]);
      expect(result.created).toBe(1);
      expect(result.updated).toBe(0);
      expect(result.reopened).toBe(0);
      expect(result.skippedClosed).toBe(0);
      expect(calls.some((c) => c.method === "POST" && c.url.endsWith("/issues"))).toBe(true);
      expect(result.openIssues).toHaveLength(1);
      expect(result.openIssues[0].number).toBe(200);
    }

    // 8. poe2_craft_validate expected rule blocks (#400, #401) must NOT file blocked_craft issues,
    // while unrecognized_craft on poe2_craft_validate and blocked_craft on planner/advisor tools MUST still file.
    {
      const mkCraftEv = (i: number, tool: string, summary: Record<string, unknown>) => ({
        schemaVersion: 1,
        kind: "tool_outcome",
        receivedAt: seenAt,
        installId: `install-craft-${tool}-${i}`,
        exileMcpVersion: "1.2.0-nightly.20261231",
        patch: "1.0.0",
        payload: { tool, ok: true, summary },
      });
      const craftEvents = [
        mkCraftEv(1, "poe2_craft_validate", { validationVerdict: "invalid", actionToken: "fracture", reasonCode: "fractured_constraint" }),
        mkCraftEv(2, "poe2_craft_validate", { validationVerdict: "invalid", actionToken: "fracture", reasonCode: "fractured_constraint" }),
        mkCraftEv(1, "poe2_craft_validate", { validationVerdict: "invalid", actionToken: "essence_perfect", reasonCode: "crafted_mod_cap" }),
        mkCraftEv(2, "poe2_craft_validate", { validationVerdict: "invalid", actionToken: "essence_perfect", reasonCode: "crafted_mod_cap" }),
        mkCraftEv(1, "poe2_craft_validate", { validationVerdict: "unverified-rules-used", actionToken: "other_unrecognized", reasonCode: "unrecognized_action" }),
        mkCraftEv(2, "poe2_craft_validate", { validationVerdict: "unverified-rules-used", actionToken: "other_unrecognized", reasonCode: "unrecognized_action" }),
        mkCraftEv(1, "poe2_craft_plan", { validationVerdict: "invalid-steps-removed", actionToken: "exalt", reasonCode: "no_open_prefixes" }),
        mkCraftEv(2, "poe2_craft_plan", { validationVerdict: "invalid-steps-removed", actionToken: "exalt", reasonCode: "no_open_prefixes" }),
      ];
      const planned = ing.planTriageIssues(craftEvents, nowMs, { windowHours: 168 });
      expect(planned.map((c: { kind: string; tool: string; actionToken: string }) => `${c.kind}:${c.tool}:${c.actionToken}`)).toEqual([
        "blocked_craft:poe2_craft_plan:exalt",
        "unrecognized_craft:poe2_craft_validate:other_unrecognized",
      ]);
    }

    // 8. Multiple closed duplicates: latest closed_at governs (skip when lastSeen <= newest closed_at)
    {
      const dir = mkDirWithEvents(oldEvents);
      const { result, calls } = await runSync(dir, [
        [
          { number: 146, state: "closed", closed_at: closedBefore, html_url: "https://github.com/grayslawson/exile-mcp/issues/146", title: oldCand.title, body: oldCand.marker },
          { number: 173, state: "closed", closed_at: closedAfter, html_url: "https://github.com/grayslawson/exile-mcp/issues/173", title: oldCand.title, body: oldCand.marker },
        ],
      ]);
      expect(result.created).toBe(0);
      expect(result.reopened).toBe(0);
      expect(result.skippedClosed).toBe(1);
      expect(calls.some((c) => c.method === "POST" || c.method === "PATCH")).toBe(false);
    }
  });

  it("serves triage-state.json over the read-only file endpoint", async () => {
    // @ts-expect-error plain ESM without types
    const ing = await import("../../deploy/telemetry/ingest-server.mjs");
    const dir = mkTmp("exile-read-");
    const state = { schemaVersion: 1, updatedAt: "2026-12-22T12:00:00.000Z", openIssues: [], lastRun: null };
    fs.writeFileSync(path.join(dir, "triage-state.json"), JSON.stringify(state), "utf8");
    const readServer = ing.createTelemetryReadServer({ dataDir: dir });
    await new Promise<void>((resolve) => readServer.listen(0, "127.0.0.1", resolve));
    const port = (readServer.address() as AddressInfo).port;
    try {
      const listRes = await fetch(`http://127.0.0.1:${port}/v1/files`);
      expect(listRes.status).toBe(200);
      const list = await listRes.json();
      expect(list.files.some((f: { name: string }) => f.name === "triage-state.json")).toBe(true);
      const stateRes = await fetch(`http://127.0.0.1:${port}/v1/files/triage-state.json`);
      expect(stateRes.status).toBe(200);
      expect(await stateRes.json()).toEqual(state);
      const missingRes = await fetch(`http://127.0.0.1:${port}/v1/files/.triage-state.json.tmp`);
      expect(missingRes.status).toBe(404);
    } finally {
      await new Promise<void>((resolve) => readServer.close(() => resolve()));
    }
  });
});

describe("telemetry dashboard Traffic & Usage helpers and /api/traffic", () => {
  const sampleGlamaSvg = `<svg xmlns="http://www.w3.org/2000/svg"><title>ExileMCP – MCP server rated A on Glama</title><desc>Glama score badge for grayslawson/exile-mcp: claimed by its maintainer, tool definitions rated A, 5,494 weekly npm downloads, 9 tools, maintenance rated B.</desc></svg>`;

  it("parseGlamaBadge parses valid SVG metadata and handles malformed input gracefully", async () => {
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");

    const parsed = mod.parseGlamaBadge(sampleGlamaSvg);
    expect(parsed.ok).toBe(true);
    expect(parsed.overallGrade).toBe("A");
    expect(parsed.toolDefinitionsGrade).toBe("A");
    expect(parsed.maintenanceGrade).toBe("B");
    expect(parsed.claimed).toBe(true);
    expect(parsed.weeklyDownloads).toBe(5494);
    expect(parsed.toolCount).toBe(9);

    const bad = mod.parseGlamaBadge("<svg><rect width='10' height='10'/></svg>");
    expect(bad.ok).toBe(false);
    expect(bad.overallGrade).toBeNull();
    expect(bad.weeklyDownloads).toBeNull();

    const empty = mod.parseGlamaBadge(null);
    expect(empty.ok).toBe(false);
    expect(empty.title).toBeNull();
  });

  it("estimateHumanUsage clamps release-day spikes, respects observed floor, and handles empty/zero days", async () => {
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const nowMs = Date.parse("2026-12-17T12:00:00Z");

    const est = mod.estimateHumanUsage({
      npmDaily: [
        { day: "2026-12-10", downloads: 20 },
        { day: "2026-12-11", downloads: 0 },
        { day: "2026-12-12", downloads: 800 }, // release day spike
        { day: "2026-12-13", downloads: 250 }, // +1d mirror spillover
        { day: "2026-12-14", downloads: 30 },
        { day: "2026-12-15", downloads: 24 },
        { day: "2026-12-16", downloads: 26 },
      ],
      releases: [{ tag_name: "v0.2.0-alpha.1", published_at: "2026-12-12T18:00:00Z" }],
      installs: [
        { shortId: "111111", latestMs: nowMs - 2 * 3600_000 }, // 24h + 7d
        { shortId: "222222", latestMs: nowMs - 3 * 86400_000 }, // 7d
        { shortId: "333333", latestMs: nowMs - 14 * 86400_000 }, // older than 7d
      ],
      nowMs,
      githubUniqueViews14d: 300,
    });

    // Quiet non-zero non-release/non-adjacent days: [20, 24, 26, 30] -> median = 25
    expect(est.quietDayMedian).toBe(25);
    expect(est.raw30d).toBe(20 + 0 + 800 + 250 + 30 + 24 + 26);
    // Clamped cap = 25 * 1.5 = 37.5 -> Dec 12 & Dec 13 each clamped to 37.5
    expect(est.botAdjusted30d).toBe(Math.round(20 + 0 + 37.5 + 37.5 + 30 + 24 + 26));
    expect(est.releaseDaySpikes30d).toBe(est.raw30d - est.botAdjusted30d);
    expect(est.observedOptInInstalls).toBe(3);
    expect(est.observedOptIn7d).toBe(2);
    expect(est.observedOptIn24h).toBe(1);
    expect(est.estimatedTotalRange.low).toBe(3);
    expect(est.estimatedTotalRange.high).toBe(105); // max(3*20=60, 25*3=75, 300*0.35=105)
    expect(est.daily.find((d: { day: string }) => d.day === "2026-12-12")?.isReleaseDay).toBe(true);
    expect(est.daily.find((d: { day: string }) => d.day === "2026-12-13")?.isAdjacentReleaseDay).toBe(true);

    // Observed floor is never exceeded downward even when npm/views are 0
    const floorCase = mod.estimateHumanUsage({
      npmDaily: [{ day: "2026-12-16", downloads: 0 }],
      releases: [],
      installs: [
        { shortId: "a", latestMs: nowMs },
        { shortId: "b", latestMs: nowMs },
      ],
      nowMs,
    });
    expect(floorCase.quietDayMedian).toBe(0);
    expect(floorCase.estimatedTotalRange.low).toBe(2);
    expect(floorCase.estimatedTotalRange.high).toBe(40);

    // Empty edge case
    const emptyCase = mod.estimateHumanUsage();
    expect(emptyCase.quietDayMedian).toBe(0);
    expect(emptyCase.raw30d).toBe(0);
    expect(emptyCase.botAdjusted30d).toBe(0);
    expect(emptyCase.estimatedTotalRange).toEqual({ low: 0, high: 0 });
  });

  function makeMockFetch(opts: {
    trafficMode?: "ok" | "forbidden" | "fail_all";
    failAll?: boolean;
    npmDownloadsDay?: number;
  } = {}) {
    const calls: string[] = [];
    const fetchImpl = async (url: string) => {
      calls.push(url);
      if (opts.failAll) {
        return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
      }
      if (url.includes("api.npmjs.org/downloads/point/last-day")) {
        return { ok: true, status: 200, json: async () => ({ downloads: opts.npmDownloadsDay ?? 42 }) };
      }
      if (url.includes("api.npmjs.org/downloads/point/last-week")) {
        return { ok: true, status: 200, json: async () => ({ downloads: 420 }) };
      }
      if (url.includes("api.npmjs.org/downloads/point/last-month")) {
        return { ok: true, status: 200, json: async () => ({ downloads: 1500 }) };
      }
      if (url.includes("api.npmjs.org/downloads/range/last-month")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            downloads: [
              { day: "2026-12-14", downloads: 20 },
              { day: "2026-12-15", downloads: 500 },
              { day: "2026-12-16", downloads: 22 },
            ],
          }),
        };
      }
      if (url.endsWith("/repos/grayslawson/exile-mcp")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            stargazers_count: 88,
            forks_count: 9,
            subscribers_count: 14,
            open_issues_count: 2,
            pushed_at: "2026-12-17T00:00:00Z",
          }),
        };
      }
      if (url.includes("/releases")) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              tag_name: "v0.2.0-alpha.2",
              published_at: "2026-12-15T10:00:00Z",
              assets: [{ name: "exile-mcp-0.2.0-alpha.2.mcpb", download_count: 37 }],
            },
          ],
        };
      }
      if (url.includes("glama.ai/mcp/servers/")) {
        return { ok: true, status: 200, text: async () => sampleGlamaSvg };
      }
      if (url.includes("/traffic/")) {
        if (opts.trafficMode === "forbidden") {
          return { ok: false, status: 403, json: async () => ({ message: "Must have push access" }) };
        }
        if (url.endsWith("/traffic/views")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              count: 640,
              uniques: 210,
              views: [{ timestamp: "2026-12-16T00:00:00Z", count: 90, uniques: 35 }],
            }),
          };
        }
        if (url.endsWith("/traffic/clones")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              count: 48,
              uniques: 19,
              clones: [{ timestamp: "2026-12-16T00:00:00Z", count: 6, uniques: 4 }],
            }),
          };
        }
        if (url.endsWith("/traffic/popular/referrers")) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ referrer: "github.com", count: 120, uniques: 50 }],
          };
        }
        if (url.endsWith("/traffic/popular/paths")) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ path: "/grayslawson/exile-mcp", title: "ExileMCP", count: 310, uniques: 140 }],
          };
        }
      }
      return { ok: false, status: 404, json: async () => ({}), text: async () => "" };
    };
    return { fetchImpl, calls };
  }

  it("GET /api/traffic handles no-token mode, caching, ?refresh=1 bypass, stale fallback, and includeMine toggle", async () => {
    const dir = mkTmp("exile-traffic-notok-");
    const nowIso = new Date().toISOString();
    fs.writeFileSync(
      path.join(dir, "events-2026-12-17.jsonl"),
      [
        JSON.stringify({
          schemaVersion: 1,
          kind: "tool_outcome",
          receivedAt: nowIso,
          installId: "11111111-1111-4111-8111-111111111111",
          exileMcpVersion: "0.2.0-alpha.2",
          payload: { tool: "poe2_price_item", ok: true, latencyMs: 50 },
        }),
        JSON.stringify({
          schemaVersion: 1,
          kind: "tool_outcome",
          receivedAt: nowIso,
          installId: "owner-install-id",
          internal: true,
          exileMcpVersion: "0.2.0-alpha.2",
          payload: { tool: "poe2_price_item", ok: true, latencyMs: 40 },
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    let failMode = false;
    let dayDownloads = 42;
    const mock = makeMockFetch();
    const dynamicFetch = async (url: string) => {
      if (failMode) {
        return { ok: false, status: 503, json: async () => ({}), text: async () => "" };
      }
      if (url.includes("api.npmjs.org/downloads/point/last-day")) {
        mock.calls.push(url);
        return { ok: true, status: 200, json: async () => ({ downloads: dayDownloads }) };
      }
      return await mock.fetchImpl(url);
    };

    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const { server, syncAll } = mod.createTelemetryDashboardServer({
      localDir: dir,
      disableAutoStart: true,
      fetchImpl: dynamicFetch,
      trafficConfig: { githubToken: "", cacheTtlMs: 600_000 },
    });
    await syncAll();
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    try {
      // 1. No GitHub token -> configured: false, npm/GitHub/Glama populated
      const r1 = await fetch(`${base}/api/traffic`);
      expect(r1.status).toBe(200);
      const j1 = (await r1.json()) as any;
      expect(j1.cached).toBe(false);
      expect(j1.stale).toBe(false);
      expect(j1.githubTraffic.configured).toBe(false);
      expect(j1.sources.githubTraffic.status).toBe("unconfigured");
      expect(j1.npm.lastDay).toBe(42);
      expect(j1.github.stars).toBe(88);
      expect(j1.github.totalReleaseAssetDownloads).toBe(37);
      expect(j1.glama.overallGrade).toBe("A");
      expect(j1.usage.observedOptInInstalls).toBe(1);
      expect(j1.excludedEvents).toBe(1);
      expect(mock.calls.some((u) => u.includes("/traffic/"))).toBe(false);

      // 2. Cache hit + includeMine=1 reflects owner install immediately without re-fetching
      const callCountAfterFirst = mock.calls.length;
      const r2 = await fetch(`${base}/api/traffic?includeMine=1`);
      const j2 = (await r2.json()) as any;
      expect(j2.cached).toBe(true);
      expect(j2.includeSelf).toBe(true);
      expect(j2.usage.observedOptInInstalls).toBe(2);
      expect(j2.excludedEvents).toBe(0);
      expect(mock.calls.length).toBe(callCountAfterFirst);

      // 3. ?refresh=1 bypasses cache
      dayDownloads = 99;
      const r3 = await fetch(`${base}/api/traffic?refresh=1`);
      const j3 = (await r3.json()) as any;
      expect(j3.cached).toBe(false);
      expect(j3.npm.lastDay).toBe(99);
      expect(mock.calls.length).toBeGreaterThan(callCountAfterFirst);

      // 4. Stale cache fallback when upstream fails during forced refresh
      failMode = true;
      const r4 = await fetch(`${base}/api/traffic/refresh`, { method: "POST" });
      expect(r4.status).toBe(200);
      const j4 = (await r4.json()) as any;
      expect(j4.stale).toBe(true);
      expect(j4.npm.lastDay).toBe(99);
      expect(j4.sources.npm.status).toBe("stale");
      expect(j4.sources.githubRepo.status).toBe("stale");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("GET /api/traffic populates GitHub Traffic when token is set and handles 403 cleanly", async () => {
    const dir = mkTmp("exile-traffic-tok-");
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");

    // A. Valid token
    const okMock = makeMockFetch({ trafficMode: "ok" });
    const s1 = mod.createTelemetryDashboardServer({
      localDir: dir,
      disableAutoStart: true,
      fetchImpl: okMock.fetchImpl,
      trafficConfig: { githubToken: "ghp_test_token", cacheTtlMs: 600_000 },
    });
    await new Promise<void>((resolve) => s1.server.listen(0, "127.0.0.1", resolve));
    const p1 = (s1.server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${p1}/api/traffic`);
      expect(res.status).toBe(200);
      const j = (await res.json()) as any;
      expect(j.githubTraffic.configured).toBe(true);
      expect(j.githubTraffic.error).toBeNull();
      expect(j.githubTraffic.views.uniques).toBe(210);
      expect(j.githubTraffic.clones.uniques).toBe(19);
      expect(j.githubTraffic.referrers[0].referrer).toBe("github.com");
      expect(j.githubTraffic.paths[0].path).toBe("/grayslawson/exile-mcp");
      expect(j.sources.githubTraffic.status).toBe("ok");
    } finally {
      await new Promise<void>((resolve) => s1.server.close(() => resolve()));
    }

    // B. 403 token permission error does not break npm / GitHub repo / Glama
    const forbidMock = makeMockFetch({ trafficMode: "forbidden" });
    const s2 = mod.createTelemetryDashboardServer({
      localDir: dir,
      disableAutoStart: true,
      fetchImpl: forbidMock.fetchImpl,
      trafficConfig: { githubToken: "ghp_limited_token", cacheTtlMs: 600_000 },
    });
    await new Promise<void>((resolve) => s2.server.listen(0, "127.0.0.1", resolve));
    const p2 = (s2.server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${p2}/api/traffic`);
      expect(res.status).toBe(200);
      const j = (await res.json()) as any;
      expect(j.githubTraffic.configured).toBe(true);
      expect(j.githubTraffic.error).toBe("Token lacks Administration: Read permission for GitHub traffic");
      expect(j.sources.githubTraffic.status).toBe("error");
      expect(j.npm.lastDay).toBe(42);
      expect(j.github.stars).toBe(88);
      expect(j.glama.overallGrade).toBe("A");
    } finally {
      await new Promise<void>((resolve) => s2.server.close(() => resolve()));
    }
  });

  it("readUpdateChecksDir and GET /api/traffic aggregate daily update-check DAU and raise low estimate floor", async () => {
    const dir = mkTmp("exile-traffic-dau-");
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");

    // Empty dir -> empty array & available: false
    expect(mod.readUpdateChecksDir(dir)).toEqual([]);
    expect(mod.readUpdateChecksDir(path.join(dir, "missing"))).toEqual([]);

    const todayStr = new Date().toISOString().slice(0, 10);
    const yesterdayStr = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

    fs.writeFileSync(
      path.join(dir, `update-checks-${yesterdayStr}.json`),
      JSON.stringify({
        date: yesterdayStr,
        totalChecks: 30,
        approxUniqueIps: 14,
        byVersion: { "0.2.0-alpha.3": 10, "0.2.0-alpha.2": 4 },
        byOs: { win32: 9, linux: 5 },
        updatedAt: `${yesterdayStr}T23:55:00.000Z`,
      }),
      "utf8",
    );
    fs.writeFileSync(
      path.join(dir, `update-checks-${todayStr}.json`),
      JSON.stringify({
        date: todayStr,
        totalChecks: 18,
        approxUniqueIps: 9,
        byVersion: { "0.2.0-alpha.4": 6, "0.2.0-alpha.3": 3 },
        byOs: { win32: 6, darwin: 2, linux: 1 },
        updatedAt: `${todayStr}T12:00:00.000Z`,
      }),
      "utf8",
    );
    // Corrupt file should be ignored gracefully
    fs.writeFileSync(path.join(dir, "update-checks-2026-01-01.json"), "{corrupt json", "utf8");

    const parsedDays = mod.readUpdateChecksDir(dir);
    expect(parsedDays).toHaveLength(2);
    expect(parsedDays[0].date).toBe(yesterdayStr);
    expect(parsedDays[1].date).toBe(todayStr);

    const okMock = makeMockFetch();
    const { server } = mod.createTelemetryDashboardServer({
      localDir: dir,
      disableAutoStart: true,
      fetchImpl: okMock.fetchImpl,
      trafficConfig: { githubToken: "", cacheTtlMs: 600_000 },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/traffic`);
      expect(res.status).toBe(200);
      const j = (await res.json()) as any;
      expect(j.updateChecks.available).toBe(true);
      expect(j.updateChecks.today.approxUniqueIps).toBe(9);
      expect(j.updateChecks.today.totalChecks).toBe(18);
      expect(j.updateChecks.last7d).toEqual({
        totalChecks: 48,
        avgApproxUnique: 11.5,
        peakApproxUnique: 14,
        daysWithData: 2,
      });
      expect(j.updateChecks.days).toHaveLength(2);
      expect(j.updateChecks.byVersion).toEqual({ "0.2.0-alpha.4": 6, "0.2.0-alpha.3": 3 });
      expect(j.updateChecks.byVersion7d).toEqual({
        "0.2.0-alpha.3": 13,
        "0.2.0-alpha.2": 4,
        "0.2.0-alpha.4": 6,
      });
      expect(j.updateChecks.byOs).toEqual({ win32: 6, darwin: 2, linux: 1 });
      // Low floor raised from 0 opt-in installs to 7d peak update-check DAU (14)
      expect(j.usage.updateCheckDauToday).toBe(9);
      expect(j.usage.updateCheckDauPeak7d).toBe(14);
      expect(j.usage.estimatedTotalRange.low).toBe(14);
      expect(j.usage.methodology).toContain("7d peak update-check DAU");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // Empty dir traffic response -> updateChecks.available: false
    const emptyDir = mkTmp("exile-traffic-empty-dau-");
    const sEmpty = mod.createTelemetryDashboardServer({
      localDir: emptyDir,
      disableAutoStart: true,
      fetchImpl: okMock.fetchImpl,
      trafficConfig: { githubToken: "", cacheTtlMs: 600_000 },
    });
    await new Promise<void>((resolve) => sEmpty.server.listen(0, "127.0.0.1", resolve));
    const emptyPort = (sEmpty.server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${emptyPort}/api/traffic`);
      expect(res.status).toBe(200);
      const j = (await res.json()) as any;
      expect(j.updateChecks.available).toBe(false);
      expect(j.updateChecks.today).toBeNull();
      expect(j.updateChecks.days).toEqual([]);
      expect(j.usage.estimatedTotalRange.low).toBe(0);
    } finally {
      await new Promise<void>((resolve) => sEmpty.server.close(() => resolve()));
    }
  });
});

describe("observatory v2 bug fixes, additive snapshot fields, health probes, and /api/ecosystem", () => {
  it("reads unmatchedMechanics from summary.topic, enforces consistent error predicate, preserves triage lastRun fields, and counts craftActions before slicing", async () => {
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
    const ts = new Date(nowMs - 60_000).toISOString();

    const mk = (i: number, tool: string, payload: Record<string, unknown> = {}, version = "0.2.1") => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: ts,
      installId: `4444444${i % 10}-1111-4111-8111-111111111111`,
      exileMcpVersion: version,
      patch: "1.0.0c",
      payload: { tool, ok: true, latencyMs: 40, summary: {}, ...payload },
    });

    const events: unknown[] = [
      // summary.topic without args
      mk(1, "poe2_explain_mechanic", { summary: { matched: false, topic: "sanctum resolve" } }),
      mk(2, "poe2_explain_mechanic", { summary: { matched: false, topic: "sanctum resolve" } }),
      // expected_refusal with ok:false and summary.error -> excluded everywhere, counted in expectedRefusalCount
      mk(3, "poe2_trade_search", { ok: false, latencyMs: 25, summary: { error: "HTTP 429 rate limited", expected_refusal: true } }),
      // ok:true WITH summary.error -> MUST be counted everywhere consistently
      mk(4, "poe2_pob_audit", { ok: true, latencyMs: 120, summary: { error: "Engine parse failed" } }),
      // ok:false without expected_refusal
      mk(5, "poe2_price_item", { ok: false, latencyMs: 600, summary: { error: "Timeout fetching comps" } }),
    ];

    // 55 distinct craft action tokens so slicing to 50 would drop 5 if counted after slice
    for (let i = 0; i < 55; i++) {
      events.push(
        mk(10 + i, "poe2_craft_check", {
          summary: {
            actionToken: `blocked_tok_${String(i).padStart(2, "0")}`,
            reasonCode: "invalid_target",
            validationVerdict: "invalid",
          },
        }),
      );
    }

    const triage = mod.normalizeTriageState({
      updatedAt: ts,
      openIssues: [],
      lastRun: {
        at: ts,
        windowHours: 168,
        candidates: 4,
        created: 1,
        updated: 1,
        reopened: 2,
        skippedClosed: 3,
        unchanged: 0,
        capped: 0,
        failed: 1,
        error: null,
      },
    });
    expect(triage.lastRun).toMatchObject({
      created: 1,
      updated: 1,
      reopened: 2,
      skippedClosed: 3,
      failed: 1,
    });

    const snap = mod.buildDashboardSnapshot(events, { window: "24h", nowMs, autoTriage: triage });
    // unmatchedMechanics reads summary.topic
    expect(snap.unmatchedMechanics).toHaveLength(1);
    expect(snap.unmatchedMechanics[0]).toMatchObject({ tool: "poe2_explain_mechanic", query: "sanctum resolve", count: 2 });

    // Consistent error predicate across KPIs, tools, versions, errors, timelineDaily, timelineHourly, versionHealth, latencyHistogram
    expect(snap.kpis.expectedRefusalCount).toBe(1);
    expect(snap.kpis.errorCount).toBe(2);
    expect(snap.errors).toHaveLength(2);
    expect(snap.tools.find((t: { tool: string }) => t.tool === "poe2_trade_search")?.errors).toBe(0);
    expect(snap.tools.find((t: { tool: string }) => t.tool === "poe2_pob_audit")?.errors).toBe(1);
    expect(snap.tools.find((t: { tool: string }) => t.tool === "poe2_price_item")?.errors).toBe(1);
    expect(snap.versions.find((v: { version: string }) => v.version === "0.2.1")?.errors).toBe(2);
    expect(snap.versionHealth.find((v: { version: string }) => v.version === "0.2.1")?.errors).toBe(2);
    expect(snap.timelineDaily[0]?.errors).toBe(2);
    expect(snap.timelineHourly[0]?.errors).toBe(2);
    expect(snap.latencyHistogram.reduce((s: number, b: { errorCount: number }) => s + b.errorCount, 0)).toBe(2);

    // craftActions sliced to 50, but KPI & craftValidation count all 55 before slice
    expect(snap.craftActions).toHaveLength(50);
    expect(snap.kpis.blockedOrUnrecognizedCraftCount).toBe(55);
    expect(snap.craftValidation.blockedOrUnrecognizedCount).toBe(55);
  });

  it("computes latencyHistogram, p99LatencyMs, moduleFunnel, environments, versionHealth, craftOutcomes, overlayActions, pobDiagnostics, tradePressure, phaseBreakdown, and timeline anomalies", async () => {
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
    const day1 = "2026-12-22T10:00:00.000Z";
    const day2 = "2026-12-23T10:00:00.000Z";
    const day3 = "2026-12-24T10:00:00.000Z";

    const mkTool = (
      id: string,
      at: string,
      version: string,
      tool: string,
      latencyMs: number,
      extra: Record<string, unknown> = {},
    ) => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: at,
      installId: id,
      exileMcpVersion: version,
      patch: "1.0.0c",
      payload: {
        tool,
        ok: true,
        latencyMs,
        summary: {},
        ...extra,
      },
    });

    const events = [
      // Latency buckets + environments + moduleFunnel + pobDiagnostics + tradePressure + phaseBreakdown
      mkTool("inst-a", day3, "0.2.0-alpha.10", "poe2_price_item", 20, {
        env: { clientName: "codex-mcp-client 0.179.0", platform: "win32", hasPobEngine: true, hasPoesessid: false },
        summary: { pricingMethod: "heuristic_fallback", cacheHit: true, tradeHttpStatusBucket: "2xx", statMatchTypes: { exact: 2, alias: 1 }, phase_ms: { search_ms: 10, price_fetch_ms: 30 } },
      }),
      mkTool("inst-b", day3, "0.2.0-alpha.2", "poe2_module", 80, {
        env: { clientName: "claude-code", clientVersion: "2.1.0", platform: "linux", hasPobEngine: false, hasPoesessid: true },
        args: { action: "run", module: "crafting" },
      }),
      mkTool("inst-c", day3, "0.2.0", "poe2_module", 250, {
        ok: false,
        env: { clientName: "codex-mcp-client", clientVersion: "0.180.0", platform: "win32" },
        summary: { action: "describe", module: "crafting", error: "Module failed" },
      }),
      mkTool("inst-d", day3, "0.2.0", "poe2_pob_audit", 750, {
        summary: { pob_engine_mode: "local", estimation_method: "pob_engine", failure_stage: "timeout", phase_ms: { search_ms: 50, price_fetch_ms: 70 } },
      }),
      mkTool("inst-e", day3, "0.2.0", "poe2_trade_search", 1500, {
        summary: { total: 0, cacheHit: false, tradeHttpStatusBucket: "429", statMatchTypes: { exact: 1, fuzzy: 2 } },
      }),
      mkTool("inst-f", day3, "0.2.0", "poe2_price_item", 2500, {
        summary: { pricingMethod: "live_comps", cacheHit: true },
      }),
      // Baseline quiet days (5 calls each, 100ms, 0 errors) so day3 triggers anomaly
      ...Array.from({ length: 5 }, (_, i) => mkTool(`b1-${i}`, day1, "0.2.0-alpha.2", "poe2_price_item", 100)),
      ...Array.from({ length: 5 }, (_, i) => mkTool(`b2-${i}`, day2, "0.2.0-alpha.10", "poe2_price_item", 100)),
      // craft_outcome events sharing same timestamp & installId (must NOT collide via eventKey)
      {
        schemaVersion: 1,
        kind: "craft_outcome",
        receivedAt: day3,
        installId: "inst-craft",
        exileMcpVersion: "0.2.0",
        patch: "1.0.0c",
        payload: { lever: "chaos", itemClass: "Rings", hit: true },
      },
      {
        schemaVersion: 1,
        kind: "craft_outcome",
        receivedAt: day3,
        installId: "inst-craft",
        exileMcpVersion: "0.2.0",
        patch: "1.0.0c",
        payload: { lever: "chaos", itemClass: "Rings", hit: false },
      },
      {
        schemaVersion: 1,
        kind: "craft_outcome",
        receivedAt: day3,
        installId: "inst-craft",
        exileMcpVersion: "0.2.0",
        patch: "1.0.0c",
        payload: { lever: "essence", itemClass: "Amulets", hit: true },
      },
      // overlay_action events sharing same timestamp & installId
      {
        schemaVersion: 1,
        kind: "overlay_action",
        receivedAt: day3,
        installId: "inst-ovl",
        exileMcpVersion: "0.2.0",
        patch: "1.0.0c",
        payload: { mode: "local", action: "price_check", ok: true },
      },
      {
        schemaVersion: 1,
        kind: "overlay_action",
        receivedAt: day3,
        installId: "inst-ovl",
        exileMcpVersion: "0.2.0",
        patch: "1.0.0c",
        payload: { mode: "gfn", action: "price_check", ok: false },
      },
    ];

    const snap = mod.buildDashboardSnapshot(events, { window: "7d", nowMs });

    // latencyHistogram + p99LatencyMs
    expect(snap.kpis.p99LatencyMs).toBe(2500);
    expect(snap.latencyHistogram.map((b: { label: string; count: number; errorCount: number }) => [b.label, b.count, b.errorCount])).toEqual([
      ["<50ms", 1, 0],
      ["50-150ms", 11, 0],
      ["150-500ms", 1, 1],
      ["500ms-1s", 1, 0],
      ["1-2s", 1, 0],
      ["2s+", 1, 0],
    ]);

    // moduleFunnel
    expect(snap.moduleFunnel).toEqual({
      coreDirectCalls: 14,
      dispatcherCalls: 2,
      byAction: [
        { action: "describe", count: 1 },
        { action: "run", count: 1 },
      ],
      byModule: [{ module: "crafting", count: 2, errors: 1 }],
    });

    // environments
    expect(snap.environments.platforms).toEqual([
      { name: "unknown", count: 15 },
      { name: "win32", count: 2 },
      { name: "linux", count: 1 },
    ]);
    expect(snap.environments.hasPobEngine).toEqual({ yes: 1, no: 1, unknown: 16 });
    expect(snap.environments.hasPoesessid).toEqual({ yes: 1, no: 1, unknown: 16 });
    expect(snap.environments.clientsNormalized).toEqual([
      {
        name: "codex-mcp-client",
        count: 2,
        versions: [
          { version: "0.180.0", count: 1 },
          { version: "0.179.0", count: 1 },
        ],
      },
      {
        name: "claude-code",
        count: 1,
        versions: [{ version: "2.1.0", count: 1 }],
      },
    ]);

    // versionHealth sorted descending by semver: 0.2.0 > 0.2.0-alpha.10 > 0.2.0-alpha.2
    expect(snap.versionHealth.map((v: { version: string }) => v.version)).toEqual([
      "0.2.0",
      "0.2.0-alpha.10",
      "0.2.0-alpha.2",
    ]);
    expect(snap.versionHealth[0]).toMatchObject({
      version: "0.2.0",
      calls: 4,
      errors: 1,
      errorRate: 0.25,
      zeroResultRate: 1,
    });
    expect(snap.versionHealth[1]).toMatchObject({
      version: "0.2.0-alpha.10",
      calls: 6,
      heuristicRate: 0.1667,
    });

    // craftOutcomes
    expect(snap.craftOutcomes).toEqual({
      total: 3,
      hits: 2,
      hitRate: 0.6667,
      byLever: [
        { lever: "chaos", total: 2, hits: 1, hitRate: 0.5 },
        { lever: "essence", total: 1, hits: 1, hitRate: 1 },
      ],
      byItemClass: [
        { itemClass: "Rings", total: 2, hits: 1 },
        { itemClass: "Amulets", total: 1, hits: 1 },
      ],
    });

    // overlayActions
    expect(snap.overlayActions).toEqual({
      total: 2,
      ok: 1,
      byMode: [
        { mode: "gfn", total: 1, ok: 0 },
        { mode: "local", total: 1, ok: 1 },
      ],
      byAction: [{ action: "price_check", total: 2, ok: 1 }],
    });

    // pobDiagnostics
    expect(snap.pobDiagnostics).toEqual({
      engineModes: [{ key: "local", count: 1 }],
      estimationMethods: [{ key: "pob_engine", count: 1 }],
      failureStages: [{ key: "timeout", count: 1 }],
    });

    // tradePressure
    expect(snap.tradePressure).toEqual({
      cacheHits: 2,
      cacheMisses: 1,
      httpStatuses: [
        { bucket: "2xx", count: 1 },
        { bucket: "429", count: 1 },
      ],
      statMatchTypes: [
        { type: "exact", count: 3 },
        { type: "fuzzy", count: 2 },
        { type: "alias", count: 1 },
      ],
    });

    // phaseBreakdown
    expect(snap.phaseBreakdown).toEqual([
      { phase: "price_fetch_ms", avgMs: 50, p95Ms: 70, count: 2 },
      { phase: "search_ms", avgMs: 30, p95Ms: 50, count: 2 },
    ]);

    // timeline anomaly on day3
    const d3 = snap.timelineDaily.find((d: { date: string }) => d.date === "2026-12-24");
    expect(d3.p95Ms).toBe(2500);
    expect(d3.anomaly).toBe(true);
    expect(d3.anomalyReason).toContain("error rate");
    expect(d3.anomalyReason).toContain("p95");
    expect(snap.timelineDaily.find((d: { date: string }) => d.date === "2026-12-22").anomaly).toBe(false);

    // eventKey uniqueness for craft_outcome / overlay_action sharing ts+installId
    const craftKeys = snap.recentEvents.filter((e: { kind: string }) => e.kind === "craft_outcome").map((e: { key: string }) => e.key);
    expect(new Set(craftKeys).size).toBe(3);
    const ovlKeys = snap.recentEvents.filter((e: { kind: string }) => e.kind === "overlay_action").map((e: { key: string }) => e.key);
    expect(new Set(ovlKeys).size).toBe(2);
  });

  it("enriches errors[] with fingerprint, byVersion, regressionStatus, and linkedIssue join", async () => {
    const { createHash } = await import("node:crypto");
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");
    const nowMs = Date.parse("2026-12-24T12:00:00.000Z");
    const ts = new Date(nowMs - 60_000).toISOString();
    const fpNew = createHash("sha256").update("error::poe2_pob_audit::New crash <n>").digest("hex");

    const mkErr = (id: string, version: string, tool: string, error: string) => ({
      schemaVersion: 1,
      kind: "tool_outcome",
      receivedAt: ts,
      installId: id,
      exileMcpVersion: version,
      patch: "1.0.0c",
      payload: { tool, ok: false, latencyMs: 10, summary: { error } },
    });

    const events = [
      mkErr("e1", "0.2.1", "poe2_pob_audit", "New crash 42"),
      mkErr("e2", "0.2.0", "poe2_price_item", "Persistent timeout"),
      mkErr("e3", "0.2.1", "poe2_price_item", "Persistent timeout"),
      mkErr("e4", "0.1.9", "poe2_craft_plan", "Legacy bug"),
    ];

    const autoTriage = {
      available: true,
      updatedAt: ts,
      openIssues: [
        {
          number: 99,
          url: "https://github.com/grayslawson/exile-mcp/issues/99",
          state: "open",
          title: "[telemetry] poe2_pob_audit: New crash <n>",
          fingerprint: fpNew,
          count: 1,
        },
      ],
      lastRun: null,
    };

    const snap = mod.buildDashboardSnapshot(events, { window: "24h", nowMs, autoTriage });
    const byTool = new Map<string, any>(snap.errors.map((e: any) => [e.tool, e]));

    expect(byTool.get("poe2_pob_audit")).toMatchObject({
      fingerprint: fpNew,
      byVersion: { "0.2.1": 1 },
      regressionStatus: "new_in_latest",
      linkedIssue: {
        number: 99,
        url: "https://github.com/grayslawson/exile-mcp/issues/99",
        state: "open",
        title: "[telemetry] poe2_pob_audit: New crash <n>",
      },
    });
    expect(byTool.get("poe2_price_item")).toMatchObject({
      byVersion: { "0.2.0": 1, "0.2.1": 1 },
      regressionStatus: "persistent",
      linkedIssue: null,
    });
    expect(byTool.get("poe2_craft_plan")).toMatchObject({
      byVersion: { "0.1.9": 1 },
      regressionStatus: "legacy_only",
      linkedIssue: null,
    });
  });

  it("serves /healthz, /readyz, ETag 304 on /, 400 on malformed URL, and /api/ecosystem with caching and offline fallback", async () => {
    const dir = mkTmp("exile-obs-v2-");
    const ecoDir = mkTmp("exile-obs-eco-");
    // @ts-expect-error plain ESM without types
    const mod = await import("../../deploy/telemetry/dashboard/server.mjs");

    // 1. Mocked ecosystem success + cache + refresh + stale fallback
    let ecoCalls = 0;
    let offline = false;
    let totalChars = 124032;
    const ecoFetch = async (url: string) => {
      ecoCalls++;
      if (offline) throw new Error("ENETUNREACH");
      if (url.includes("build-index/sync-summary.json")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            league: "Conquerors of Wraeclast",
            leaguesSynced: [{ leagueName: "Conquerors of Wraeclast", totalCharacters: totalChars }],
            leagueOverviews: [
              {
                leagueName: "Conquerors of Wraeclast",
                total: totalChars,
                statistics: [{ class: "Deadeye", percentage: 22.97, trend: -1 }],
              },
            ],
            buildsUpserted: 16,
            countsBySource: { curated_builds_1_0: 16 },
            stats: { count: 16, updatedAt: "2026-12-24T10:00:00.000Z" },
          }),
        };
      }
      if (url.includes("site-digest/digest.json")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            weekId: "2026-W52",
            patch: "1.0.1",
            league: "Conquerors of Wraeclast",
            market: {
              chaosPerDiv: 22.6,
              exPerDiv: 266,
              exPerChaos: 11.79,
            },
            generatedAt: "2026-12-24T09:00:00.000Z",
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };

    const { server, syncAll } = mod.createTelemetryDashboardServer({
      localDir: dir,
      disableAutoStart: true,
      fetchImpl: ecoFetch,
      ecosystemConfig: { cacheTtlMs: 900_000 },
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      // /healthz is always 200; /readyz is 503 before initial sync
      const hz = await fetch(`${base}/healthz`);
      expect(hz.status).toBe(200);
      expect(await hz.json()).toEqual({ ok: true });
      const rzBefore = await fetch(`${base}/readyz`);
      expect(rzBefore.status).toBe(503);

      // After sync, /readyz becomes 200
      await syncAll();
      const rzAfter = await fetch(`${base}/readyz`);
      expect(rzAfter.status).toBe(200);
      expect((await rzAfter.json()).ok).toBe(true);

      // ETag + 304 Not Modified on /
      const htmlRes = await fetch(`${base}/`);
      expect(htmlRes.status).toBe(200);
      const etag = htmlRes.headers.get("etag");
      expect(etag).toBeTruthy();
      expect(htmlRes.headers.get("cache-control")).toBe("no-cache");
      const res304 = await fetch(`${base}/`, { headers: { "if-none-match": etag! } });
      expect(res304.status).toBe(304);

      // Malformed URL -> 400 (raw http.request since fetch rejects invalid URLs)
      const http = await import("node:http");
      const badStatus = await new Promise<number>((resolve, reject) => {
        const req = http.request({ hostname: "127.0.0.1", port, path: "http://[invalid", method: "GET" }, (res) => {
          res.resume();
          resolve(res.statusCode || 0);
        });
        req.on("error", reject);
        req.end();
      });
      expect(badStatus).toBe(400);

      // /api/ecosystem success
      const e1 = await fetch(`${base}/api/ecosystem`);
      expect(e1.status).toBe(200);
      const j1 = (await e1.json()) as any;
      expect(j1.available).toBe(true);
      expect(j1.stale).toBe(false);
      expect(j1.buildIndex).toMatchObject({
        available: true,
        totalCharacters: 124032,
        buildsUpserted: 16,
        ascendancies: [{ class: "Deadeye", percentage: 22.97, trend: -1 }],
      });
      expect(j1.digest).toMatchObject({
        available: true,
        weekId: "2026-W52",
        chaosPerDiv: 22.6,
        exPerDiv: 266,
        exPerChaos: 11.79,
        url: "https://github.com/grayslawson/exile-mcp/releases/download/site-digest/index.html",
      });
      expect(ecoCalls).toBe(2);

      // Cache hit
      await fetch(`${base}/api/ecosystem`);
      expect(ecoCalls).toBe(2);

      // ?refresh=1 bypasses cache
      totalChars = 130000;
      const e2 = await fetch(`${base}/api/ecosystem?refresh=1`);
      const j2 = (await e2.json()) as any;
      expect(ecoCalls).toBe(4);
      expect(j2.buildIndex.totalCharacters).toBe(130000);

      // Offline after cached -> stale fallback keeps prior data
      offline = true;
      const e3 = await fetch(`${base}/api/ecosystem?refresh=1`);
      expect(e3.status).toBe(200);
      const j3 = (await e3.json()) as any;
      expect(j3.available).toBe(true);
      expect(j3.stale).toBe(true);
      expect(j3.buildIndex.totalCharacters).toBe(130000);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }

    // 2. Cold-start completely offline -> graceful 200 with available: false
    const offlineServer = mod.createTelemetryDashboardServer({
      localDir: ecoDir,
      disableAutoStart: true,
      fetchImpl: async () => {
        throw new Error("offline");
      },
    });
    await new Promise<void>((resolve) => offlineServer.server.listen(0, "127.0.0.1", resolve));
    const pOff = (offlineServer.server.address() as AddressInfo).port;
    try {
      const res = await fetch(`http://127.0.0.1:${pOff}/api/ecosystem`);
      expect(res.status).toBe(200);
      const j = (await res.json()) as any;
      expect(j.available).toBe(false);
      expect(j.stale).toBe(false);
      expect(j.buildIndex.available).toBe(false);
      expect(j.digest.available).toBe(false);
      expect(j.digest.url).toBe("https://github.com/grayslawson/exile-mcp/releases/download/site-digest/index.html");
    } finally {
      await new Promise<void>((resolve) => offlineServer.server.close(() => resolve()));
    }
  });
});
