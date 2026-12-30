import { describe, expect, it } from "vitest";

describe("triage-telemetry script metrics and privacy", () => {
  it("reports uniqueInstalls count (never raw IDs), versions, topTools, expected refusals, 429 recovery, and zero-result recovery flags", async () => {
    // @ts-expect-error plain ESM script without declaration file
    const { triageTelemetryEvents, formatTriageMarkdown } = await import("../../scripts/triage-telemetry.mjs");
    const nowMs = Date.parse("2026-12-29T12:00:00.000Z");
    const ts = new Date(nowMs - 60_000).toISOString();
    const idA = "aaaa1111-1111-4111-8111-111111111111";
    const idB = "bbbb2222-2222-4222-8222-222222222222";
    const events = [
      {
        kind: "tool_outcome",
        receivedAt: ts,
        installId: idA,
        exileMcpVersion: "1.1.0-nightly.20261229",
        payload: {
          tool: "poe2_trade_search",
          ok: true,
          latencyMs: 650,
          args: { zero_result_recovery: false },
          summary: { total: 0, rateLimited: true },
        },
      },
      {
        kind: "tool_outcome",
        receivedAt: ts,
        installId: idA,
        exileMcpVersion: "1.1.0-nightly.20261229",
        payload: {
          tool: "poe2_trade_search",
          ok: false,
          latencyMs: 120,
          summary: { error: "PoE2 Trade2 rate_limited (429)" },
        },
      },
      {
        kind: "tool_outcome",
        receivedAt: ts,
        installId: idB,
        exileMcpVersion: "1.0.0",
        payload: {
          tool: "poe2_trade_search",
          ok: false,
          latencyMs: 40,
          summary: { error: "Unknown item name", expected_refusal: true },
        },
      },
      {
        kind: "tool_outcome",
        receivedAt: ts,
        installId: idB,
        exileMcpVersion: "1.0.0",
        payload: {
          tool: "poe2_search_knowledge",
          ok: true,
          latencyMs: 15,
          summary: { matched: false },
        },
      },
    ];

    const summary = triageTelemetryEvents(events, { days: 1, nowMs });
    expect(summary.uniqueInstalls).toBe(2);
    expect(summary.expectedRefusalCount).toBe(1);
    expect(summary.versions).toEqual([
      { version: "1.0.0", count: 2 },
      { version: "1.1.0-nightly.20261229", count: 2 },
    ]);
    expect(summary.topTools[0]).toMatchObject({
      tool: "poe2_trade_search",
      count: 3,
      errors: 1,
      expectedRefusals: 1,
      maxLatencyMs: 650,
    });
    expect(summary.rateLimits).toMatchObject({
      count: 2,
      recoveredCount: 1,
      unrecoveredCount: 1,
    });
    expect(summary.zeroResultSearchCount).toBe(1);
    expect(summary.zeroResultRecoveryFalseCount).toBe(1);
    expect(summary.zeroResultSearches[0]?.zeroResultRecovery).toBe(false);

    const md = formatTriageMarkdown(summary);
    expect(md).toContain("- **Unique installs**: 2");
    expect(md).toContain("1 expected refusals excluded");
    expect(md).toContain("1 recovered, 1 failed");
    expect(md).toContain("1 with recovery disabled");
    expect(md).toContain("## Versions");
    expect(md).toContain("## Top Tools");
    expect(md).not.toContain(idA);
    expect(md).not.toContain(idB);
    expect(JSON.stringify(summary)).not.toContain(idA);
    expect(JSON.stringify(summary)).not.toContain(idB);
  });
});
