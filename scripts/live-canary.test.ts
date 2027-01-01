import { describe, expect, it } from "vitest";
import { classifyEdgeBlock, formatCanaryMarkdown, isCloudflareFronted403, runLiveCanary } from "./live-canary.mjs";

const urlOf = (input: RequestInfo | URL): string =>
  typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

const fakeCalibration = {
  loadPricingFixtures: () => [{ id: "fx-1" }],
  runPricingBacktest: ({ fixtures }: { fixtures: Array<{ divineInExalted?: number }> }) => ({
    fixtureCount: fixtures.length,
    rangeHitRate: 0.75,
    strictOverlapRate: 0.5,
    medianAbsPctError: 0.12,
    tierOrderSpearman: 0.95,
    rows: [
      {
        id: "fx-1",
        category: "ring",
        divineInExalted: fixtures[0]?.divineInExalted ?? 266,
        estimatedMinEx: 100,
        estimatedMaxEx: 200,
        predictedMidEx: 150,
        observedMidEx: 140,
        rangeHit: true,
        signedRatio: 1.07,
      },
    ],
  }),
};

describe("live-canary", () => {
  it("classifies Cloudflare WAF 403 on Trade2 as warn/degraded without triggering a breaking-change failure", async () => {
    const requestedUas: string[] = [];
    const requestedAccepts: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      requestedUas.push(headers.get("user-agent") ?? "");
      requestedAccepts.push(headers.get("accept") ?? "");
      const url = urlOf(input);
      if (url.includes("api.poe2scout.com/poe2/Leagues/")) {
        return new Response(JSON.stringify([{ Text: "Divine Orb", CurrentPrice: 360.06 }]), { status: 200 });
      }
      if (url.includes("api.poe2scout.com/poe2/Leagues")) {
        return new Response(JSON.stringify([{ Value: "Conquerors of Wraeclast", IsCurrent: true }]), { status: 200 });
      }
      if (url.includes("poe.ninja")) {
        return new Response(JSON.stringify({ leagueBuilds: [{ leagueName: "Conquerors of Wraeclast" }] }), {
          status: 200,
        });
      }
      if (url.includes("/api/trade2/data/leagues") || url.includes("/api/trade2/data/stats")) {
        return new Response("<html><title>Attention Required! | Cloudflare</title></html>", {
          status: 403,
          headers: {
            server: "cloudflare",
            "cf-ray": "a700deadbeef-IAD",
            "content-type": "text/html; charset=utf-8",
          },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const report = await runLiveCanary({
      defaultLeague: "Conquerors of Wraeclast",
      userAgent: "exile-mcp/1.0.0 (+https://github.com/grayslawson/exile-mcp)",
      ...fakeCalibration,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      nowImpl: () => new Date("2026-12-26T12:00:00.000Z"),
      requestGapMs: 0,
      runner: { os: "Linux", arch: "X64", runId: "12345" },
    });

    expect(requestedUas.every((ua) => ua === "exile-mcp/1.0.0 (+https://github.com/grayslawson/exile-mcp)")).toBe(true);
    expect(requestedAccepts.every((a) => a === "application/json")).toBe(true);
    expect(report.status).toBe("warn");
    expect(report.failures).toEqual([]);
    expect(report.warnings.some((w) => w.includes("trade2/data/leagues") && w.includes("cf-ray=a700deadbeef-IAD"))).toBe(
      true,
    );
    expect(report.warnings.some((w) => w.includes("trade2/data/stats") && w.includes("cf-ray=a700deadbeef-IAD"))).toBe(
      true,
    );
    expect(report.checks.find((c) => c.service === "trade2_leagues")).toMatchObject({
      ok: true,
      degraded: true,
      edgeBlocked: true,
      status: 403,
      edgeBlockReason: "challenge_body",
      cfRay: "a700deadbeef-IAD",
    });

    const md = formatCanaryMarkdown(report);
    expect(md).toContain("`WARN`");
    expect(md).toContain("edge-blocked");
    expect(md).toContain("cf-ray=a700deadbeef-IAD");
    expect(md).not.toContain("#### Failures");
  });

  it("classifies Cloudflare-fronted JSON 403 on public Trade2 metadata endpoints as warn/degraded (Issue #404)", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("api.poe2scout.com/poe2/Leagues/")) {
        return new Response(JSON.stringify([{ Text: "Divine Orb", CurrentPrice: 355.87 }]), { status: 200 });
      }
      if (url.includes("api.poe2scout.com/poe2/Leagues")) {
        return new Response(JSON.stringify([{ Value: "Conquerors of Wraeclast", IsCurrent: true }]), { status: 200 });
      }
      if (url.includes("poe.ninja")) {
        return new Response(JSON.stringify({ leagueBuilds: [{ leagueName: "Conquerors of Wraeclast" }] }), {
          status: 200,
        });
      }
      if (url.includes("/api/trade2/data/leagues")) {
        return new Response(JSON.stringify({ error: { code: 3, message: "Forbidden" } }), {
          status: 403,
          headers: {
            server: "cloudflare",
            "cf-ray": "a731f4e0eec1052a-IAD",
            "content-type": "application/json",
          },
        });
      }
      if (url.includes("/api/trade2/data/stats")) {
        return new Response(JSON.stringify({ error: { code: 3, message: "Forbidden" } }), {
          status: 403,
          headers: {
            server: "cloudflare",
            "cf-ray": "a731f4e87b89052a-IAD",
            "content-type": "application/json",
          },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const report = await runLiveCanary({
      defaultLeague: "Conquerors of Wraeclast",
      userAgent: "exile-mcp/1.1.0 (+https://github.com/grayslawson/exile-mcp)",
      ...fakeCalibration,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      nowImpl: () => new Date("2027-01-01T13:44:05.372Z"),
      requestGapMs: 0,
      runner: { os: "Linux", arch: "X64", runId: "53146793661" },
    });

    expect(report.status).toBe("warn");
    expect(report.failures).toEqual([]);
    expect(report.warnings.some((w) => w.includes("trade2/data/leagues") && w.includes("cloudflare_json_403") && w.includes("a731f4e0eec1052a-IAD") && w.includes("poe2scout_leagues cross-check OK"))).toBe(true);
    expect(report.warnings.some((w) => w.includes("trade2/data/stats") && w.includes("cloudflare_json_403") && w.includes("a731f4e87b89052a-IAD"))).toBe(true);

    expect(report.checks.find((c) => c.service === "trade2_leagues")).toMatchObject({
      ok: true,
      degraded: true,
      edgeBlocked: false,
      status: 403,
      edgeBlockReason: "cloudflare_json_403",
      server: "cloudflare",
      cfRay: "a731f4e0eec1052a-IAD",
      contentType: "application/json",
      errorDetail: "code=3: Forbidden",
    });
    expect(report.checks.find((c) => c.service === "trade2_stats")).toMatchObject({
      ok: true,
      degraded: true,
      edgeBlocked: false,
      status: 403,
      edgeBlockReason: "cloudflare_json_403",
      server: "cloudflare",
      cfRay: "a731f4e87b89052a-IAD",
      contentType: "application/json",
      errorDetail: "code=3: Forbidden",
    });

    const md = formatCanaryMarkdown(report);
    expect(md).toContain("`WARN`");
    expect(md).toContain("degraded/edge-protected");
    expect(md).toContain("cloudflare_json_403");
    expect(md).toContain("code=3: Forbidden");
    expect(md).not.toContain("#### Failures");
  });

  it("still FAILS on genuine schema shrinkage, 404/500, and non-Cloudflare JSON API 403 errors", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("api.poe2scout.com/poe2/Leagues/")) {
        return new Response(JSON.stringify([{ Text: "Divine Orb", CurrentPrice: 350 }]), { status: 200 });
      }
      if (url.includes("api.poe2scout.com/poe2/Leagues")) {
        return new Response(JSON.stringify([{ Value: "Conquerors of Wraeclast" }]), { status: 200 });
      }
      if (url.includes("poe.ninja")) {
        return new Response(JSON.stringify({ leagueBuilds: [{ leagueName: "Conquerors of Wraeclast" }] }), {
          status: 200,
        });
      }
      if (url.includes("/api/trade2/data/leagues")) {
        return new Response(JSON.stringify({ error: { code: 3, message: "Forbidden" } }), {
          status: 403,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.includes("/api/trade2/data/stats")) {
        return new Response(JSON.stringify({ result: [{ entries: [{ id: "explicit.stat_1" }] }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const report = await runLiveCanary({
      defaultLeague: "Conquerors of Wraeclast",
      userAgent: "exile-mcp/1.0.0 (+https://github.com/grayslawson/exile-mcp)",
      ...fakeCalibration,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      nowImpl: () => new Date("2026-12-26T12:00:00.000Z"),
      requestGapMs: 0,
    });

    expect(report.status).toBe("fail");
    expect(report.failures).toHaveLength(2);
    expect(report.failures[0]).toContain("trade2/data/leagues failed: HTTP 403");
    expect(report.failures[0]).toContain("code=3: Forbidden");
    expect(report.failures[1]).toContain("statCount=1 (< 1000)");
  });

  it("still FAILS when Cloudflare-fronted Trade2 metadata returns 404/500 or schema shrinkage alongside a 403", async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = urlOf(input);
      if (url.includes("api.poe2scout.com/poe2/Leagues/")) {
        return new Response(JSON.stringify([{ Text: "Divine Orb", CurrentPrice: 350 }]), { status: 200 });
      }
      if (url.includes("api.poe2scout.com/poe2/Leagues")) {
        return new Response(JSON.stringify([{ Value: "Conquerors of Wraeclast" }]), { status: 200 });
      }
      if (url.includes("poe.ninja")) {
        return new Response(JSON.stringify({ leagueBuilds: [{ leagueName: "Conquerors of Wraeclast" }] }), {
          status: 200,
        });
      }
      if (url.includes("/api/trade2/data/leagues")) {
        return new Response(JSON.stringify({ error: { code: 3, message: "Forbidden" } }), {
          status: 403,
          headers: { server: "cloudflare", "cf-ray": "999-IAD", "content-type": "application/json" },
        });
      }
      if (url.includes("/api/trade2/data/stats")) {
        return new Response(JSON.stringify({ error: { code: 1, message: "Resource not found" } }), {
          status: 404,
          headers: { server: "cloudflare", "cf-ray": "998-IAD", "content-type": "application/json" },
        });
      }
      return new Response("not found", { status: 404 });
    };

    const report = await runLiveCanary({
      defaultLeague: "Conquerors of Wraeclast",
      userAgent: "exile-mcp/1.1.0 (+https://github.com/grayslawson/exile-mcp)",
      ...fakeCalibration,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      nowImpl: () => new Date("2027-01-01T14:00:00.000Z"),
      requestGapMs: 0,
    });

    expect(report.status).toBe("fail");
    expect(report.warnings.some((w) => w.includes("trade2/data/leagues"))).toBe(true);
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toContain("trade2/data/stats failed or shrank unexpectedly: HTTP 404");
    expect(report.failures[0]).toContain("code=1: Resource not found");
  });

  it("classifyEdgeBlock and isCloudflareFronted403 distinguish Cloudflare edge responses from non-edge errors", () => {
    expect(
      classifyEdgeBlock(403, { server: "cloudflare", "cf-ray": "abc-IAD", "content-type": "text/plain" }, "error code: 1020"),
    ).toMatchObject({ blocked: true, reason: "cloudflare_waf_403" });

    expect(
      classifyEdgeBlock(403, { "content-type": "text/plain" }, "Forbidden"),
    ).toMatchObject({ blocked: false, reason: null });

    expect(
      classifyEdgeBlock(500, { server: "cloudflare", "cf-ray": "abc-IAD" }, "Internal error"),
    ).toMatchObject({ blocked: false, reason: null });

    expect(isCloudflareFronted403(403, { server: "cloudflare", cfRay: null })).toBe(true);
    expect(isCloudflareFronted403(403, { server: null, cfRay: "abc-IAD" })).toBe(true);
    expect(isCloudflareFronted403(403, { server: "nginx", cfRay: null })).toBe(false);
    expect(isCloudflareFronted403(404, { server: "cloudflare", cfRay: "abc-IAD" })).toBe(false);
    expect(isCloudflareFronted403(500, { server: "cloudflare", cfRay: "abc-IAD" })).toBe(false);
  });
});
