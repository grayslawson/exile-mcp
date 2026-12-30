import { describe, expect, it } from "vitest";
import { createExileMcpMcpHandler, EXILE_MCP_VERSION } from "./server.js";

describe("exile-mcp_status release_channel metadata", () => {
  it("includes release_channel with cadence and switch commands while keeping existing fields intact", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "exile-mcp_status",
        arguments: {},
      },
    });

    const result = res?.result as {
      structuredContent: Record<string, unknown>;
      content: Array<{ type: string; text: string }>;
    };
    const sc = result.structuredContent;
    const expectedChannel = {
      current: /-nightly(?:\.|$)/i.test(EXILE_MCP_VERSION) ? "nightly" : "stable",
      stable_cadence: "weekly",
      nightly_cadence: "daily (05:00 UTC)",
      summary: "Weekly stable releases (@latest) · Daily opt-in builds (@nightly, 05:00 UTC)",
      switch_to_nightly: "npx -y exile-mcp@nightly",
      switch_to_stable: "npx -y exile-mcp@latest",
    };

    expect(sc.release_channel).toEqual(expectedChannel);

    const textPayload = JSON.parse(result.content[0]!.text) as Record<string, unknown>;
    expect(textPayload.release_channel).toEqual(expectedChannel);

    // Backwards-compatibility: existing status fields remain present
    expect(sc.name).toBe("exile-mcp");
    expect(sc.version).toBe(EXILE_MCP_VERSION);
    expect(sc.license).toBe("MIT");
    expect(sc.total_tool_count).toBe(70);
    expect(sc.patch).toBeDefined();
    expect(sc.data_vintage).toBeDefined();
    expect(sc.mcp_profile).toBeDefined();
    expect(sc.exposed_tool_count).toBeDefined();
    expect(Array.isArray(sc.tools)).toBe(true);
    expect(Array.isArray(sc.resources)).toBe(true);
    expect(Array.isArray(sc.prompts)).toBe(true);
    expect(sc.memory).toBeDefined();
    expect(sc.trade_rate_limit).toBeDefined();
    expect(sc.recent_tool_timings).toBeDefined();
  });
});
