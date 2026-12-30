import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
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

    for (const path of ["/", "/api/status", "/events", "/api/ai/config", "/api/stash/status"]) {
      const res = await fetch(`${srv.url}${path}`);
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    }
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
    const status = (await statusRes.json()) as {
      mode: string;
      authRequired: boolean;
      clientLogAvailable: boolean;
      clientLog: { candidates: string[] };
      gfn?: { localClientLogAvailable: boolean; tabletTabApiSupported: boolean; steamOverlayPasteSupported: boolean };
    };
    expect(status.mode).toBe("gfn");
    expect(status.authRequired).toBe(true);
    expect(status.clientLogAvailable).toBe(false);
    expect(status.clientLog.candidates).toEqual([]);
    expect(status.gfn?.localClientLogAvailable).toBe(false);
    expect(status.gfn?.tabletTabApiSupported).toBe(true);
    expect(status.gfn?.steamOverlayPasteSupported).toBe(true);

    for (const path of ["/tablet-grid", "/api/leagues", "/api/stash/tablets"]) {
      const res = await fetch(`${srv.url}${path}`);
      expect(res.status).toBe(401);
    }
    expect((await fetch(`${srv.url}/api/leagues`, { headers: { Authorization: `Bearer ${token}` } })).status).toBe(200);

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

    for (const route of ["/api/inspect", "/api/ai/advise", "/api/ai/config", "/api/stash/sync", "/api/session/report"]) {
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

  it("persists sessionReports (capped at 200) and preferences atomically while excluding click_through", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-overlay-persist-"));
    tempDirs.push(dir);
    const persistPath = join(dir, "overlay-session.json");

    const srv1 = await startOverlayServer({
      port: 0,
      clientLogPath: null,
      sessionPersistPath: persistPath,
    });
    activeServers.push(srv1);

    const prefRes = await fetch(`${srv1.url}/api/overlay/preferences`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ opacity: 0.85, autoHideOutsidePoe2: true, click_through: true }),
    });
    expect(prefRes.status).toBe(200);
    const prefJson = (await prefRes.json()) as { ok: boolean; preferences: Record<string, unknown> };
    expect(prefJson.preferences.opacity).toBe(0.85);
    expect(prefJson.preferences.autoHideOutsidePoe2).toBe(true);
    expect("click_through" in prefJson.preferences).toBe(false);

    const repRes = await fetch(`${srv1.url}/api/session/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "sale", soldForText: "5 div", soldDiv: 5 }),
    });
    expect(repRes.status).toBe(200);

    const onDisk = JSON.parse(readFileSync(persistPath, "utf8")) as {
      sessionReports: Array<{ type: string; soldDiv?: number }>;
      preferences: Record<string, unknown>;
    };
    expect(onDisk.sessionReports).toHaveLength(1);
    expect(onDisk.sessionReports[0]?.soldDiv).toBe(5);
    expect(onDisk.preferences.opacity).toBe(0.85);
    expect("click_through" in onDisk.preferences).toBe(false);

    await srv1.close();
    activeServers.pop();

    const srv2 = await startOverlayServer({
      port: 0,
      clientLogPath: null,
      sessionPersistPath: persistPath,
    });
    activeServers.push(srv2);

    const statusRes = await fetch(`${srv2.url}/api/status`);
    const statusJson = (await statusRes.json()) as {
      recentReports: Array<{ type: string; soldDiv?: number }>;
      preferences: Record<string, unknown>;
    };
    expect(statusJson.recentReports).toHaveLength(1);
    expect(statusJson.recentReports[0]?.soldDiv).toBe(5);
    expect(statusJson.preferences.autoHideOutsidePoe2).toBe(true);
    expect("click_through" in statusJson.preferences).toBe(false);
  });

  it("enforces refusal codes on POST /api/overlay/mark-equipped and broadcasts SSE on success", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-overlay-equip-"));
    tempDirs.push(dir);
    const persistPath = join(dir, "overlay-session.json");
    const buildA = join(dir, "BuildA.xml");
    const buildB = join(dir, "BuildB.xml");
    const minimalXml = (name: string) => `<PathOfBuilding>
  <Build level="90" className="Witch" ascendClassName="Stormweaver" />
  <Items>
    <Item id="1">Rarity: RARE\nAlpha Band\nRuby Ring\n--------\n+30% to Fire Resistance</Item>
    <Item id="2">Rarity: RARE\nBeta Band\nSapphire Ring\n--------\n+30% to Cold Resistance</Item>
    <ItemSet id="1">
      <Slot name="Ring 1" itemId="1" />
      <Slot name="Ring 2" itemId="2" />
    </ItemSet>
  </Items>
  <Notes>${name}</Notes>
</PathOfBuilding>`;
    writeFileSync(buildA, minimalXml("A"), "utf8");
    writeFileSync(buildB, minimalXml("B"), "utf8");

    const RING_ITEM = `Item Class: Rings
Rarity: Rare
Sol Band
Ruby Ring
--------
Item Level: 80
--------
+28% to Fire Resistance
+75 to maximum Life`;

    const srv = await startOverlayServer({
      port: 0,
      clientLogPath: null,
      buildPath: buildA,
      sessionPersistPath: persistPath,
    });
    activeServers.push(srv);

    // 1. no_recent_comparison
    const r0 = await fetch(`${srv.url}/api/overlay/mark-equipped`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(r0.status).toBe(400);
    expect(((await r0.json()) as { code: string }).code).toBe("no_recent_comparison");

    // 2. Inspect ring without explicit slot -> dual ring comparison -> slot_required
    const inspRing = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: RING_ITEM }),
    });
    expect(inspRing.status).toBe(200);

    const rSlot = await fetch(`${srv.url}/api/overlay/mark-equipped`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(rSlot.status).toBe(400);
    expect(((await rSlot.json()) as { code: string }).code).toBe("slot_required");

    // 3. different_build
    const rDiff = await fetch(`${srv.url}/api/overlay/mark-equipped`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot: "Ring 2", buildPath: buildB }),
    });
    expect(rDiff.status).toBe(409);
    expect(((await rDiff.json()) as { code: string }).code).toBe("different_build");

    // 4. Success with explicit slot + SSE inspect/build broadcasts + persistence
    const sseRes = await fetch(`${srv.url}/events`);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // initial state

    const rOk = await fetch(`${srv.url}/api/overlay/mark-equipped`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot: "Ring 2" }),
    });
    expect(rOk.status).toBe(200);
    const okJson = (await rOk.json()) as { ok: boolean; applied: boolean; slot: string; report: { type: string } };
    expect(okJson.ok).toBe(true);
    expect(okJson.applied).toBe(true);
    expect(okJson.slot).toBe("Ring 2");
    expect(okJson.report.type).toBe("equip");

    let sawInspect = false;
    let sawBuild = false;
    const deadline = Date.now() + 1500;
    while (Date.now() < deadline && !(sawInspect && sawBuild)) {
      const next = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), 300),
        ),
      ]);
      if (next.value) {
        const chunk = decoder.decode(next.value);
        if (chunk.includes("event: inspect") && chunk.includes('"applied":true')) sawInspect = true;
        if (chunk.includes("event: build") && chunk.includes("lastEquipped")) sawBuild = true;
      }
      if (next.done) break;
    }
    await reader.cancel();
    expect(sawInspect).toBe(true);
    expect(sawBuild).toBe(true);

    // 5. already_equipped
    const rAgain = await fetch(`${srv.url}/api/overlay/mark-equipped`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slot: "Ring 2" }),
    });
    expect(rAgain.status).toBe(409);
    expect(((await rAgain.json()) as { code: string }).code).toBe("already_equipped");

    // 6. comparison_too_old (>15m TTL)
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      await fetch(`${srv.url}/api/inspect`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS }),
      });
      vi.advanceTimersByTime(15 * 60_000 + 1000);
      const rOld = await fetch(`${srv.url}/api/overlay/mark-equipped`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      expect(rOld.status).toBe(409);
      expect(((await rOld.json()) as { code: string }).code).toBe("comparison_too_old");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gfn mode allows same-host tunnel Origin on POST with valid token and rejects mismatched Origin", async () => {
    const srv = await startOverlayServer({ port: 0, clientLogPath: null, mode: "gfn" });
    activeServers.push(srv);
    const token = srv.authToken!;

    const postRaw = (hostHeader: string, originHeader: string, authHeader?: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const payload = JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS });
        const headers: Record<string, string | number> = {
          Host: hostHeader,
          Origin: originHeader,
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload, "utf8"),
        };
        if (authHeader) headers.Authorization = authHeader;
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port: srv.port,
            path: "/api/inspect",
            method: "POST",
            headers,
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on("data", (c: Buffer) => chunks.push(c));
            res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks).toString("utf8") }));
          },
        );
        req.on("error", reject);
        req.write(payload);
        req.end();
      });

    const sameOriginOk = await postRaw(
      "gfn-tunnel.example.com",
      "https://gfn-tunnel.example.com",
      `Bearer ${token}`,
    );
    expect(sameOriginOk.status).toBe(200);

    const mismatchedOrigin = await postRaw(
      "gfn-tunnel.example.com",
      "https://evil.example",
      `Bearer ${token}`,
    );
    expect(mismatchedOrigin.status).toBe(403);

    const unauthSameOrigin = await postRaw(
      "gfn-tunnel.example.com",
      "https://gfn-tunnel.example.com",
    );
    expect(unauthSameOrigin.status).toBe(401);
  });

  it("rejects non-.xml and outside-Builds-dir buildPath on POST /api/inspect and POST /api/build", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-overlay-path-guard-"));
    tempDirs.push(dir);
    const secretTxt = join(dir, "secret.txt");
    const outsideXml = join(dir, "other.xml");
    writeFileSync(secretTxt, "SUPER_SECRET_DO_NOT_READ", "utf8");
    writeFileSync(
      outsideXml,
      '<PathOfBuilding><Build level="90" className="Ranger" ascendClassName="Deadeye"/></PathOfBuilding>',
      "utf8",
    );

    const srv = await startOverlayServer({
      port: 0,
      clientLogPath: null,
    });
    activeServers.push(srv);

    const inspectSecretTxt = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS, buildPath: secretTxt }),
    });
    expect(inspectSecretTxt.status).toBe(400);
    expect(await inspectSecretTxt.text()).not.toContain("SUPER_SECRET_DO_NOT_READ");

    const inspectOutsideXml = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS, buildPath: outsideXml }),
    });
    expect(inspectOutsideXml.status).toBe(400);
    expect(await inspectOutsideXml.text()).toMatch(/Builds directory/i);

    const buildOutsideXml = await fetch(`${srv.url}/api/build`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ buildPath: outsideXml }),
    });
    expect(buildOutsideXml.status).toBe(400);
    expect(await buildOutsideXml.text()).toMatch(/Builds directory/i);
  });

  it("serves zero-I/O GET /api/health and enforces gfn token auth", async () => {
    const localSrv = await startOverlayServer({ port: 0, clientLogPath: null });
    activeServers.push(localSrv);

    const res = await fetch(`${localSrv.url}/api/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "exile-mcp-overlay", mode: "local" });

    const gfnSrv = await startOverlayServer({ port: 0, clientLogPath: null, mode: "gfn" });
    activeServers.push(gfnSrv);
    expect((await fetch(`${gfnSrv.url}/api/health`)).status).toBe(401);
    const okGfn = await fetch(`${gfnSrv.url}/api/health`, {
      headers: { Authorization: `Bearer ${gfnSrv.authToken!}` },
    });
    expect(okGfn.status).toBe(200);
    expect(await okGfn.json()).toEqual({ ok: true, service: "exile-mcp-overlay", mode: "gfn" });
  });

  it("handles two-phase progressive POST /api/inspect in <100ms, patches pobCompare via SSE, and negative-caches unavailable rates", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-overlay-prog-"));
    tempDirs.push(dir);
    const buildPath = join(dir, "ProgBuild.xml");
    writeFileSync(
      buildPath,
      `<PathOfBuilding>
  <Build level="90" className="Witch" ascendClassName="Stormweaver" />
  <Items>
    <Item id="1">Rarity: RARE\nOld Boots\nSekhema Sandals\n--------\n+20% to Fire Resistance</Item>
    <ItemSet id="1"><Slot name="Boots" itemId="1" /></ItemSet>
  </Items>
</PathOfBuilding>`,
      "utf8",
    );

    let rateCalls = 0;
    const srv = await startOverlayServer({
      port: 0,
      clientLogPath: null,
      buildPath,
      fetchExchangeRatesFn: async () => {
        rateCalls++;
        await new Promise((r) => setTimeout(r, 250));
        return {
          chaosPerDivine: null,
          chaosPerExalted: null,
          exaltedPerDivine: null,
          source: "unavailable",
          fetchedAt: new Date().toISOString(),
        };
      },
    });
    activeServers.push(srv);

    const sseRes = await fetch(`${srv.url}/events`);
    const reader = sseRes.body!.getReader();
    const decoder = new TextDecoder();
    await reader.read(); // initial state

    const t0 = performance.now();
    const res1 = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rawText: MAGIC_SEKHEMA_SANDALS,
        progressive: true,
      }),
    });
    const elapsedMs = performance.now() - t0;

    expect(res1.status).toBe(200);
    expect(elapsedMs).toBeLessThan(100);
    const json1 = (await res1.json()) as {
      ok: boolean;
      inspectionId: string;
      stage: string;
      pending: { pob: boolean; liveComps: boolean; ai: boolean };
      item: { baseType: string };
    };
    expect(json1.ok).toBe(true);
    expect(json1.inspectionId).toBe("1");
    expect(json1.stage).toBe("local");
    expect(json1.pending.pob).toBe(true);
    expect(json1.item.baseType).toBe("Sekhema Sandals");

    let sawPatch = false;
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && !sawPatch) {
      const next = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), 400),
        ),
      ]);
      if (next.value) {
        const chunk = decoder.decode(next.value);
        if (chunk.includes("event: inspect_patch") && chunk.includes(`"inspectionId":"1"`)) {
          sawPatch = true;
        }
      }
      if (next.done) break;
    }
    await reader.cancel();
    expect(sawPatch).toBe(true);

    // Confirm monotonic inspectionId and negative-caching of unavailable exchange rates (no hammer within 45s)
    await new Promise((r) => setTimeout(r, 320));
    const callsAfterFirst = rateCalls;
    expect(callsAfterFirst).toBe(1);

    const res2 = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        rawText: MAGIC_SEKHEMA_SANDALS,
        progressive: false,
      }),
    });
    expect(res2.status).toBe(200);
    expect(rateCalls).toBe(callsAfterFirst);
  });

  it("aborts in-flight AI advisor requests immediately when AbortSignal fires", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });

    const advisor = new AiAdvisor({
      fetchImpl: fetchMock as unknown as typeof fetch,
      config: {
        enabled: true,
        preferredProvider: "ollama",
        ollamaUrl: "http://127.0.0.1:11434/api/chat",
        openAiUrl: "https://openai.example/v1/chat/completions",
        openAiApiKey: "sk-test",
      },
    });

    const controller = new AbortController();
    const promise = advisor.advise(
      {
        item: {
          name: "Test",
          baseType: "Sekhema Sandals",
          itemClass: "Boots",
          rarity: "rare",
          ilvl: 82,
          quality: 20,
          sockets: 1,
          explicits: ["35% increased Movement Speed"],
        },
        price: {
          estimatedMinEx: 100,
          estimatedMaxEx: 200,
          estimatedMinDiv: 1,
          estimatedMaxDiv: 2,
          tierBand: "great",
          pricingMethod: "heuristic_fallback",
        },
      },
      null,
      { signal: controller.signal },
    );

    setTimeout(() => controller.abort(), 15);
    const res = await promise;
    expect(res.ok).toBe(false);
    // Must not fall through to OpenAI after abort.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
