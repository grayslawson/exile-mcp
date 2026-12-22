import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createOverlayServer, startOverlayServer, type RunningOverlayServer } from "./server.js";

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

    // 1. GET /
    const htmlRes = await fetch(`${srv.url}/`);
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("content-type")).toMatch(/text\/html/i);
    const html = await htmlRes.text();
    expect(html).toContain("exile-mcp Overlay");

    // 2. GET /api/status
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

    // 3. POST /api/inspect on Magic ilvl 82 Sekhema Sandals with targets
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
      price: { pricingMethod: string; estimatedMinEx: number; estimatedMaxEx: number; tierBand: string };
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

    // 4. POST /api/compare alias works cleanly without targets too
    const compareRes = await fetch(`${srv.url}/api/compare`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: MAGIC_SEKHEMA_SANDALS }),
    });
    expect(compareRes.status).toBe(200);
    const compareJson = (await compareRes.json()) as { ok: boolean; midcraft: unknown };
    expect(compareJson.ok).toBe(true);
    expect(compareJson.midcraft).toBeNull();

    // 5. Invalid JSON -> 400
    const badJsonRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{not-valid-json",
    });
    expect(badJsonRes.status).toBe(400);
    const badJson = (await badJsonRes.json()) as { ok: boolean; error: string };
    expect(badJson.ok).toBe(false);
    expect(badJson.error).toMatch(/json/i);

    // 6. Missing rawText -> 400
    const emptyFieldRes = await fetch(`${srv.url}/api/inspect`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ rawText: "   " }),
    });
    expect(emptyFieldRes.status).toBe(400);

    // 7. >64 KB payload -> 413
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

  it("streams Client.txt updates over SSE /events and closes cleanly", async () => {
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
      "2026/04/10 19:00:00 1 a [INFO Client 1] : You have entered Clearfell.\n",
      "utf8",
    );

    let sawLogEvent = false;
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline) {
      const next = await Promise.race([
        reader.read(),
        new Promise<{ done: true; value: undefined }>((resolve) =>
          setTimeout(() => resolve({ done: true, value: undefined }), 500),
        ),
      ]);
      if (next.value) {
        const chunk = decoder.decode(next.value);
        if (chunk.includes("event: log") && chunk.includes("Clearfell")) {
          sawLogEvent = true;
          break;
        }
      }
      if (next.done) break;
    }

    await reader.cancel();
    expect(sawLogEvent).toBe(true);
  });

  it("gfn mode auto-generates a token and enforces it on every route", async () => {
    const srv = await startOverlayServer({ port: 0, clientLogPath: null, mode: "gfn" });
    activeServers.push(srv);

    expect(srv.mode).toBe("gfn");
    expect(srv.authToken).toMatch(/^[0-9a-f]{64}$/);
    expect(srv.accessUrl).toBe(`${srv.url}/?token=${srv.authToken}`);
    const token = srv.authToken!;

    for (const path of ["/", "/api/status", "/events"]) {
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
});
