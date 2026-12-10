import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createExileMcpMcpHandler } from "./server.js";
import {
  buildSampleTelemetryPreview,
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
});
