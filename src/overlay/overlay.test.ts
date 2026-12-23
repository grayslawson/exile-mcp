import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AiAdvisor } from "./aiAdvisor.js";
import { createOverlayServer, startOverlayServer, type RunningOverlayServer } from "./server.js";
import { StashWatcher } from "./stashWatcher.js";

const MAGIC_SEKHEMA_SANDALS = `Item Class: Boots
Rarity: Magic
Cheetah's Sekhema Sandals of the Yeti
--------
Energy Shield: 62
--------
Item Level: 82
--------
35% increased Movement Speed
+42% to Cold Resistance`;

const PRECURSOR_TABLET = `Item Class: Tablet
Rarity: Magic
Ritual Precursor Tablet
--------
Uses Remaining: 10
--------
Item Level: 80
--------
Ritual Favours in Map have 50% increased chance to be Omens`;

const RITUAL_JACKPOT_TABLET = `Item Class: Tablet
Rarity: Rare
Blood Idol
Ritual Precursor Tablet
--------
Uses Remaining: 10
--------
Item Level: 82
--------
Ritual Favours in Map have 65% increased chance to be Omens
Ritual Altars in Map allow rerolling Favours an additional time
Favours Rerolled at Ritual Altars in Map have 6% chance to cost no Tribute
Rerolling Favours at Ritual Altars in Map costs 25% reduced Tribute`;

const RITUAL_FILLER_TABLET = `Item Class: Tablet
Rarity: Rare
Dull Stone
Ritual Precursor Tablet
--------
Uses Remaining: 10
--------
Item Level: 80
--------
10% increased Gold found in Map
Map contains an additional Shrine`;

const WAYSTONE_T15 = `Item Class: Waystones
Rarity: Rare
Grim Path
Waystone (Tier 15)
--------
Item Level: 81
--------
Monsters deal 100% of Physical Damage as Extra Chaos
Players have -12% to all Maximum Resistances`;

const activeServers: RunningOverlayServer[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop()!;
    await srv.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("overlay companion server", () => {
  it("refuses to bind on 0.0.0.0 or non-loopback hosts", () => {
    expect(() => createOverlayServer({ host: "0.0.0.0", clientLogPath: null })).toThrow(/loopback/i);
    expect(() => createOverlayServer({ host: "::", clientLogPath: null })).toThrow(/loopback/i);
  });

  it("serves GET /, GET /api/status, POST /api/inspect (Magic ilvl 82 Sekhema Sandals), 400 invalid JSON, and 413 >64 KB", async () => {
    const srv = await startOverlayServer({ port: 0, clientLogPath: null });
    activeServers.push(srv);

    expect(srv.host).toBe("127.0.0.1");
    expect(srv.port).toBeGreaterThan(0);

    const htmlRes = await fetch(`${srv.url}/`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-type")).toMatch(/text\/html/i);
    const html = await htmlRes.text();
    expect(html).toContain("exile-mcp Overlay");
    expect(html).toContain("OCR — press Ctrl+C to confirm");
    expect(html).toContain("Regex Picker");
    expect(html).toContain("Copy /invite");
    expect(html).toContain("Copy /tradewith");
    expect(html).toContain("Copy /hideout");
    expect(html).toContain("1 min, in map");
    expect(html).toContain("Thanks, gl!");
    expect(html).toContain("priceSparklineSlot");
    expect(html).toContain("CI / ES");
    expect(html).toContain("RF / Regen");
    expect(html).toContain("tabletBulkCard");
    expect(html).toContain("toggleTabletsBtn");
    expect(html).toContain("Copy Regex");
    expect(html).toContain("Clear Log");

    const statusRes = await fetch(`${srv.url}/api/status`);
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as {
      ok: boolean;
      host: string;
      port: number;
      clientLog: { watching: boolean; candidates: string[] };
      tracker: { currentZone: string | null };
    };
    expect(statusJson.ok).toBe(true);
    expect(statusJson.host).toBe("127.0.0.1");
    expect(statusJson.port).toBe(srv.port);
    expect(statusJson.clientLog.watching).toBe(false);
    expect(statusJson.clientLog.candidates.length).toBeGreaterThan(0);

    const inspectRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rawText: MAGIC_SEKHEMA_SANDALS,
        targets: [
          "35% increased Movement Speed",
          "+# to maximum Energy Shield",
          "#% increased Energy Shield",
        ],
      }),
    });
    expect(inspectRes.status).toBe(200);
    const inspectJson = (await inspectRes.json()) as {
      ok: boolean;
      item: { rarity: string; baseType: string; ilvl: number };
      resolvedPool: string | null;
      slots: { openPrefixes: number; openSuffixes: number; rareOpenPrefixes: number; rareOpenSuffixes: number };
      price: { pricingMethod: string; priceSource: string; zeroCompFallback: boolean; estimatedMinEx: number; estimatedMaxEx: number; tierBand: string };
      midcraft: { recommended_action: string; missing_targets: string[] } | null;
    };

    expect(inspectJson.ok).toBe(true);
    expect(inspectJson.item.rarity).toBe("magic");
    expect(inspectJson.item.baseType).toBe("Sekhema Sandals");
    expect(inspectJson.item.ilvl).toBe(82);
    expect(inspectJson.resolvedPool).toBeTruthy();
    expect(inspectJson.slots.openPrefixes).toBe(0);
    expect(inspectJson.slots.openSuffixes).toBe(0);
    expect(inspectJson.slots.rareOpenPrefixes).toBe(2);
    expect(inspectJson.slots.rareOpenSuffixes).toBe(2);
    expect(inspectJson.price.pricingMethod).toBe("heuristic_fallback");
    expect(inspectJson.price.priceSource).toBe("heuristic");
    expect(inspectJson.price.zeroCompFallback).toBe(true);
    expect(inspectJson.price.estimatedMaxEx).toBeGreaterThanOrEqual(inspectJson.price.estimatedMinEx);
    expect(inspectJson.midcraft).not.toBeNull();
    expect(inspectJson.midcraft?.recommended_action.length).toBeGreaterThan(0);

    const compareRes = await fetch(`${srv.url}/api/compare`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS }),
    });
    expect(compareRes.status).toBe(200);
    const compareJson = (await compareRes.json()) as { ok: boolean; midcraft: unknown };
    expect(compareJson.ok).toBe(true);
    expect(compareJson.midcraft).toBeNull();

    const badJsonRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-valid-json",
    });
    expect(badJsonRes.status).toBe(400);
    const badJson = (await badJsonRes.json()) as { ok: boolean; error: string };
    expect(badJson.ok).toBe(false);
    expect(badJson.error).toMatch(/json/i);

    const emptyFieldRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: "   " }),
    });
    expect(emptyFieldRes.status).toBe(400);

    const oversizedPayload = JSON.stringify({ rawText: "A".repeat(65 * 1024) });
    const tooLargeRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: oversizedPayload,
    });
    expect(tooLargeRes.status).toBe(413);
    const tooLargeJson = (await tooLargeRes.json()) as { ok: boolean; error: string };
    expect(tooLargeJson.ok).toBe(false);
    expect(tooLargeJson.error).toMatch(/64 KB|limit/i);
  });

  it("handles Precursor Tablet 2P/2S cap, Waystone flag, OCR source, live chaos rates, AI routes, stash routes, and session reports", async () => {
    const samplingBridge = vi.fn(async () =>
      JSON.stringify({
        action: "SELL",
        confidence: "high",
        headline: "List tablet now",
        reasoning: "High omen chance roll.",
      }),
    );
    const aiAdvisor = new AiAdvisor({ samplingBridge, config: { enabled: true } });
    const stashWatcher = new StashWatcher({
      league: "Standard",
      tabId: "t1",
      accessToken: "secret-oauth",
      minPollGapMs: 0,
      fetchImpl: (async () =>
        new Response(JSON.stringify({ items: [{ id: "d1", typeLine: "Divine Orb", frameType: 5, stackSize: 3 }] }), {
          status: 200,
        })) as typeof fetch,
    });

    const srv = await startOverlayServer({
      port: 0,
      clientLogPath: null,
      aiAdvisor,
      stashWatcher,
      fetchExchangeRatesFn: async () => ({
        chaosPerDivine: 60,
        chaosPerExalted: 0.333,
        exaltedPerDivine: 180,
        source: "trade2_exchange",
        fetchedAt: new Date().toISOString(),
      }),
    });
    activeServers.push(srv);

    // 1. Precursor Tablet uses 2P/2S slots and chaos pricing from exchange rates
    const tabRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: PRECURSOR_TABLET, source: "ocr" }),
    });
    expect(tabRes.status).toBe(200);
    const tabJson = (await tabRes.json()) as {
      isTablet: boolean;
      source: string;
      slots: { maxPrefixes: number; maxSuffixes: number };
      price: { chaosPerDivine: number | null };
    };
    expect(tabJson.isTablet).toBe(true);
    expect(tabJson.source).toBe("ocr");
    expect(tabJson.slots.maxPrefixes).toBe(2);
    expect(tabJson.slots.maxSuffixes).toBe(2);
    expect(tabJson.price.chaosPerDivine).toBe(60);

    // 2. Waystone detection
    const wsRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: WAYSTONE_T15 }),
    });
    expect(wsRes.status).toBe(200);
    expect(((await wsRes.json()) as { isWaystone: boolean }).isWaystone).toBe(true);

    // 3. AI config + advise routes
    const aiCfgRes = await fetch(`${srv.url}/api/ai/config`);
    expect(aiCfgRes.status).toBe(200);
    const aiPostCfg = await fetch(`${srv.url}/api/ai/config`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ triggerPolicy: "manual" }),
    });
    expect(aiPostCfg.status).toBe(200);
    expect(((await aiPostCfg.json()) as { config: { triggerPolicy: string } }).config.triggerPolicy).toBe("manual");

    const aiAdviseRes = await fetch(`${srv.url}/api/ai/advise`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(aiAdviseRes.status).toBe(200);
    const aiJson = (await aiAdviseRes.json()) as { verdict: { action: string; provider: string } };
    expect(aiJson.verdict.action).toBe("SELL");
    expect(aiJson.verdict.provider).toBe("sampling");

    // 4. Stash status & sync routes (never exposing secret token)
    const stashSyncRes = await fetch(`${srv.url}/api/stash/sync`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(stashSyncRes.status).toBe(200);
    const stashBody = await stashSyncRes.text();
    expect(stashBody).not.toContain("secret-oauth");
    expect(JSON.parse(stashBody).stash.liquidWealth.divine).toBe(3);

    // 5. Session report quick-log
    const repRes = await fetch(`${srv.url}/api/session/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "sale", soldForText: "2 div", soldDiv: 2 }),
    });
    expect(repRes.status).toBe(200);
    expect(((await repRes.json()) as { ok: boolean; totalReports: number }).totalReports).toBe(1);

    const craftRepRes = await fetch(`${srv.url}/api/session/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "craft", outcome: "hit" }),
    });
    expect(craftRepRes.status).toBe(200);
    expect(((await craftRepRes.json()) as { totalReports: number }).totalReports).toBe(2);
  });

  it("streams Client.txt updates and trade_queue over SSE /events and closes cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-overlay-sse-"));
    tempDirs.push(dir);
    const logPath = join(dir, "Client.txt");
    writeFileSync(logPath, "", "utf8");

    const srv = await startOverlayServer({
      port: 0,
      clientLogPath: logPath,
      pollIntervalMs: 50,
    });
    activeServers.push(srv);

    const sseRes = await fetch(`${srv.url}/events`);
    expect(sseRes.status).toBe(200);
    expect(sseRes.headers.get("content-type")).toMatch(/text\/event-stream/i);

    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();

    const firstChunk = await reader.read();
    const firstText = decoder.decode(firstChunk.value);
    expect(firstText).toContain("event: state");

    appendFileSync(
      logPath,
      "2026/04/10 19:00:00 1 a [INFO Client 1] : You have entered Clearfell.\n" +
        "2026/04/10 19:00:05 2 a [INFO Client 1] @From Buyer: Hi, I would like to buy your Gold Ring listed for 2 divine in Standard\n",
      "utf8",
    );

    let sawLogEvent = false;
    let sawTradeQueueEvent = false;
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline && !(sawLogEvent && sawTradeQueueEvent)) {
      const next = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), 500),
        ),
      ]);
      if (next.value) {
        const chunk = decoder.decode(next.value);
        if (chunk.includes("event: log") && chunk.includes("Clearfell")) sawLogEvent = true;
        if (chunk.includes("event: trade_queue") && chunk.includes("Gold Ring")) sawTradeQueueEvent = true;
      }
      if (next.done) break;
    }

    await reader.cancel();
    expect(sawLogEvent).toBe(true);
    expect(sawTradeQueueEvent).toBe(true);
  });

  it("gfn mode auto-generates a token and enforces it on every route", async () => {
    const srv = await startOverlayServer({ port: 0, clientLogPath: null, mode: "gfn" });
    activeServers.push(srv);

    expect(srv.mode).toBe("gfn");
    expect(srv.authToken).toMatch(/^[0-9a-f]{64}$/);
    expect(srv.accessUrl).toBe(`${srv.url}/?token=${srv.authToken}`);
    const token = srv.authToken!;

    for (const path of ["/", "/api/status", "/events", "/api/ai/config", "/api/stash/status", "/api/sparkline?name=Divine+Orb", "/api/tablets/profiles"]) {
      const res = await fetch(`${srv.url}${path}`);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
    const badTabletTriage = await fetch(`${srv.url}/api/tablets/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: RITUAL_JACKPOT_TABLET }),
    });
    expect(badTabletTriage.status).toBe(401);
    const badTabletClear = await fetch(`${srv.url}/api/tablets/clear`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(badTabletClear.status).toBe(401);
    const badRegex = await fetch(`${srv.url}/api/regex/compile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "waystone", avoid: ["minus_max_res"] }),
    });
    expect(badRegex.status).toBe(401);
    const badInspect = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS }),
    });
    expect(badInspect.status).toBe(401);
    expect((await fetch(`${srv.url}/api/status?token=wrong`)).status).toBe(401);
    expect((await fetch(`${srv.url}/api/status?token=${token.slice(0, 10)}`)).status).toBe(401);

    expect((await fetch(`${srv.url}/?token=${token}`)).status).toBe(200);
    const statusRes = await fetch(`${srv.url}/api/status`, { headers: { Authorization: `Bearer ${token}` } });
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as { mode: string; authRequired: boolean; clientLogAvailable: boolean };
    expect(status.mode).toBe("gfn");
    expect(status.authRequired).toBe(true);
    expect(status.clientLogAvailable).toBe(false);

    const okInspect = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS }),
    });
    expect(okInspect.status).toBe(200);
  });

  it("allows 0.0.0.0 only in gfn mode with a token; local mode still rejects it", async () => {
    expect(() => createOverlayServer({ host: "0.0.0.0", clientLogPath: null, mode: "local" })).toThrow(/loopback/i);
    expect(() =>
      createOverlayServer({ host: "0.0.0.0", clientLogPath: null, mode: "local", authToken: "secret" }),
    ).toThrow(/loopback/i);

    const srv = await startOverlayServer({
      port: 0,
      host: "0.0.0.0",
      clientLogPath: null,
      mode: "gfn",
      authToken: "my-test-token",
    });
    activeServers.push(srv);
    expect(srv.authToken).toBe("my-test-token");
    const res = await fetch(`http://127.0.0.1:${srv.port}/api/status?token=my-test-token`);
    expect(res.status).toBe(200);
  });

  it("rejects cross-origin POSTs, non-JSON Content-Type CSRF, non-.xml /api/build, and hides htmlPath on 404", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-overlay-sec-"));
    tempDirs.push(dir);
    const missingHtml = join(dir, "does-not-exist-secret.html");

    const srv = await startOverlayServer({
      port: 0,
      clientLogPath: null,
      htmlPath: missingHtml,
    });
    activeServers.push(srv);

    for (const route of ["/api/inspect", "/api/ai/advise", "/api/ai/config", "/api/stash/sync", "/api/session/report", "/api/regex/compile", "/api/tablets/triage", "/api/tablets/clear"]) {
      const crossOriginRes = await fetch(`${srv.url}${route}`, {
        method: "POST",
        headers: {
          Origin: "https://evil.example",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS }),
      });
      expect(crossOriginRes.status).toBe(403);

      const plainRes = await fetch(`${srv.url}${route}`, {
        method: "POST",
        headers: { "Content-Type": "text/plain" },
        body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS }),
      });
      expect(plainRes.status).toBe(415);
    }

    const badBuildRes = await fetch(`${srv.url}/api/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ buildPath: join(dir, "secret.txt") }),
    });
    expect(badBuildRes.status).toBe(400);

    const notFoundHtmlRes = await fetch(`${srv.url}/`);
    expect(notFoundHtmlRes.status).toBe(404);
    const notFoundBody = await notFoundHtmlRes.text();
    expect(notFoundBody).not.toContain(missingHtml);
    expect(notFoundBody).not.toContain("does-not-exist-secret.html");
  });

  it("POST /api/regex/compile returns 0-FP regex <= 50 chars across domains and presets, and validates inputs", async () => {
    const srv = await startOverlayServer({ port: 0, clientLogPath: null });
    activeServers.push(srv);

    const waystoneRes = await fetch(`${srv.url}/api/regex/compile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        domain: "waystone",
        avoid: ["minus_max_res", "less_recovery"],
        want: ["Pack Size"],
        maxChars: 50,
      }),
    });
    expect(waystoneRes.status).toBe(200);
    const wsJson = (await waystoneRes.json()) as {
      ok: boolean;
      domain: string;
      regex: string;
      length: number;
      maxChars: number;
      falsePositives: number;
      falseNegatives: number;
      avoided: string[];
      wanted: string[];
    };
    expect(wsJson.ok).toBe(true);
    expect(wsJson.domain).toBe("waystone");
    expect(wsJson.regex.length).toBeGreaterThan(0);
    expect(wsJson.length).toBe(wsJson.regex.length);
    expect(wsJson.length).toBeLessThanOrEqual(50);
    expect(wsJson.maxChars).toBe(50);
    expect(wsJson.falsePositives).toBe(0);
    expect(wsJson.falseNegatives).toBe(0);
    expect(wsJson.avoided.length).toBeGreaterThan(0);
    expect(wsJson.wanted.length).toBeGreaterThan(0);
    expect(wsJson.regex).toContain('"!% ma|f l"');

    for (const preset of ["CI / ES", "Life", "RF / Regen"]) {
      const presetRes = await fetch(`${srv.url}/api/regex/compile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: "waystone", preset }),
      });
      expect(presetRes.status).toBe(200);
      const pj = (await presetRes.json()) as { length: number; maxChars: number; falsePositives: number; regex: string };
      expect(pj.regex.length).toBeGreaterThan(0);
      expect(pj.length).toBeLessThanOrEqual(pj.maxChars);
      expect(pj.falsePositives).toBe(0);
    }

    const tabletRes = await fetch(`${srv.url}/api/regex/compile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "tablet", avoid: ["Gold"], want: ["Pack Size"] }),
    });
    expect(tabletRes.status).toBe(200);
    const tj = (await tabletRes.json()) as { domain: string; length: number; regex: string };
    expect(tj.domain).toBe("tablet");
    expect(tj.length).toBeLessThanOrEqual(50);
    expect(tj.regex.length).toBeGreaterThan(0);

    const badDomainRes = await fetch(`${srv.url}/api/regex/compile`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ domain: "invalid_domain" }),
    });
    expect(badDomainRes.status).toBe(400);
  });

  it("GET /api/sparkline caches poe2scout responses for 5 min and degrades gracefully when offline", async () => {
    // 1. Offline / default Vitest mode degrades gracefully without throwing
    const offlineSrv = await startOverlayServer({ port: 0, clientLogPath: null });
    activeServers.push(offlineSrv);

    const offlineRes = await fetch(`${offlineSrv.url}/api/sparkline?name=Divine%20Orb&category=currency`);
    expect(offlineRes.status).toBe(200);
    const offlineJson = (await offlineRes.json()) as {
      name: string;
      unit: string;
      points: number[];
      changePct: number | null;
      source: string;
    };
    expect(offlineJson.source).toBe("unavailable");
    expect(offlineJson.points).toEqual([]);
    expect(offlineJson.changePct).toBeNull();

    // 2. Cached loader returns sparkline points + delta and reuses 5-min cache
    const fetchSpy = vi.fn(async () => ({
      source: "poe2scout" as const,
      fetched_at: new Date().toISOString(),
      league: "Standard",
      category: "currency",
      items: [
        {
          name: "Divine Orb",
          apiId: "divine",
          category: "currency",
          priceEx: 120,
          quantity: 100,
          sparkline: [100, 105, 110, 120],
        } as {
          name: string;
          apiId: string | null;
          category: string;
          priceEx: number | null;
          quantity: number | null;
        },
        {
          name: "Chaos Orb",
          apiId: "chaos",
          category: "currency",
          priceEx: 2.5,
          quantity: 500,
        },
      ],
    }));

    const cachedSrv = await startOverlayServer({
      port: 0,
      clientLogPath: null,
      fetchPoe2ScoutPricesFn: fetchSpy,
    });
    activeServers.push(cachedSrv);

    const divRes = await fetch(`${cachedSrv.url}/api/sparkline?name=Divine%20Orb&category=currency`);
    expect(divRes.status).toBe(200);
    const divJson = (await divRes.json()) as {
      name: string;
      unit: string;
      points: number[];
      changePct: number | null;
      source: string;
    };
    expect(divJson.source).toBe("poe2scout");
    expect(divJson.unit).toBe("ex");
    expect(divJson.points).toEqual([100, 105, 110, 120]);
    expect(divJson.changePct).toBe(20);

    // Second item in same category hits the 5-min in-memory cache
    const chaosRes = await fetch(`${cachedSrv.url}/api/sparkline?name=Chaos%20Orb&category=currency`);
    expect(chaosRes.status).toBe(200);
    const chaosJson = (await chaosRes.json()) as { points: number[]; changePct: number | null; source: string };
    expect(chaosJson.source).toBe("poe2scout");
    expect(chaosJson.points).toEqual([2.5]);
    expect(chaosJson.changePct).toBeNull();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 3. Throwing loader degrades gracefully to unavailable
    const failSrv = await startOverlayServer({
      port: 0,
      clientLogPath: null,
      fetchPoe2ScoutPricesFn: async () => {
        throw new Error("network down");
      },
    });
    activeServers.push(failSrv);

    const failRes = await fetch(`${failSrv.url}/api/sparkline?name=Divine%20Orb&category=currency`);
    expect(failRes.status).toBe(200);
    const failJson = (await failRes.json()) as { points: number[]; source: string };
    expect(failJson.source).toBe("unavailable");
    expect(failJson.points).toEqual([]);
  });

  it("exposes GET /api/tablets/profiles, POST /api/tablets/triage, SSE tablet_triage, and auto-attaches tabletTriage on /api/inspect", async () => {
    const srv = await startOverlayServer({ port: 0, clientLogPath: null });
    activeServers.push(srv);

    // 1. GET /api/tablets/profiles returns all 8 tablet profiles cleanly serialized
    const profilesRes = await fetch(`${srv.url}/api/tablets/profiles`);
    expect(profilesRes.status).toBe(200);
    const profilesJson = (await profilesRes.json()) as {
      ok: boolean;
      profiles: Array<{
        tabletType: string;
        displayName: string;
        rollUntilRegex: string;
        synergyCombos: Array<{ label: string; multiplier: number }>;
        slamAdvice: string;
      }>;
    };
    expect(profilesJson.ok).toBe(true);
    expect(profilesJson.profiles.map((p) => p.tabletType)).toEqual([
      "ritual",
      "abyss",
      "breach",
      "overseer",
      "expedition",
      "delirium",
      "irradiated",
      "temple",
    ]);
    for (const p of profilesJson.profiles) {
      expect(p.rollUntilRegex.length).toBeGreaterThan(0);
      expect(p.synergyCombos.length).toBeGreaterThan(0);
      expect(p.slamAdvice.length).toBeGreaterThan(0);
    }

    // Open SSE stream to confirm tablet_triage events are broadcast
    const sseRes = await fetch(`${srv.url}/events`);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // consume initial state event

    // 2. POST /api/tablets/triage classifies 4-mod Ritual as JACKPOT
    const jackpotRes = await fetch(`${srv.url}/api/tablets/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: RITUAL_JACKPOT_TABLET }),
    });
    expect(jackpotRes.status).toBe(200);
    const jackpotJson = (await jackpotRes.json()) as {
      ok: boolean;
      triage: { bucket: string; tabletType: string; chaseHits: string[]; tradeSearchUrl: string | null };
      summary: { JACKPOT: number; SLAM: number; DUMP: number };
    };
    expect(jackpotJson.ok).toBe(true);
    expect(jackpotJson.triage.bucket).toBe("JACKPOT");
    expect(jackpotJson.triage.tabletType).toBe("ritual");
    expect(jackpotJson.triage.chaseHits.length).toBeGreaterThanOrEqual(3);
    expect(jackpotJson.summary).toEqual({ JACKPOT: 1, SLAM: 0, DUMP: 0 });

    const sseChunk = await Promise.race([
      reader.read(),
      new Promise<{ done: true; value: undefined }>((resolve) =>
        setTimeout(() => resolve({ done: true, value: undefined }), 1000),
      ),
    ]);
    expect(decoder.decode(sseChunk.value)).toContain("event: tablet_triage");

    // 3. POST /api/tablets/triage classifies filler tablet as DUMP
    const dumpRes = await fetch(`${srv.url}/api/tablets/triage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: RITUAL_FILLER_TABLET }),
    });
    expect(dumpRes.status).toBe(200);
    const dumpJson = (await dumpRes.json()) as {
      ok: boolean;
      triage: { bucket: string };
      summary: { JACKPOT: number; SLAM: number; DUMP: number };
    };
    expect(dumpJson.triage.bucket).toBe("DUMP");
    expect(dumpJson.summary).toEqual({ JACKPOT: 1, SLAM: 0, DUMP: 1 });

    // 4. POST /api/inspect automatically attaches tabletTriage for Precursor Tablets and records it
    const inspectTabRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: PRECURSOR_TABLET }),
    });
    expect(inspectTabRes.status).toBe(200);
    const inspectTabJson = (await inspectTabRes.json()) as {
      isTablet: boolean;
      tabletTriage?: { bucket: string; tabletType: string; nextClick: string };
    };
    expect(inspectTabJson.isTablet).toBe(true);
    expect(inspectTabJson.tabletTriage).toBeDefined();
    expect(inspectTabJson.tabletTriage?.bucket).toBe("SLAM");
    expect(inspectTabJson.tabletTriage?.tabletType).toBe("ritual");

    // Non-tablet items do not attach tabletTriage
    const inspectBootsRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS }),
    });
    expect(inspectBootsRes.status).toBe(200);
    const inspectBootsJson = (await inspectBootsRes.json()) as { isTablet: boolean; tabletTriage?: unknown };
    expect(inspectBootsJson.isTablet).toBe(false);
    expect(inspectBootsJson.tabletTriage).toBeUndefined();

    // GET /api/status reflects full triage summary (1 JACKPOT, 1 SLAM, 1 DUMP)
    const statusJson = (await (await fetch(`${srv.url}/api/status`)).json()) as {
      tabletTriageSummary: { JACKPOT: number; SLAM: number; DUMP: number };
      tabletTriageLog: unknown[];
    };
    expect(statusJson.tabletTriageSummary).toEqual({ JACKPOT: 1, SLAM: 1, DUMP: 1 });
    expect(statusJson.tabletTriageLog.length).toBe(3);

    // Clear resets server log and counts
    const clearRes = await fetch(`${srv.url}/api/tablets/clear`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(clearRes.status).toBe(200);
    expect(await clearRes.json()).toEqual({ ok: true, summary: { JACKPOT: 0, SLAM: 0, DUMP: 0 } });

    await reader.cancel();
  });
});
