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
