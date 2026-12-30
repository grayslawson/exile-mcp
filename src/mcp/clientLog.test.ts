import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  classifyToolError,
  createExileMcpMcpHandler,
  EXILE_MCP_TOOLS,
  resolveTextOrFileInput,
} from "./server.js";
import { NoEngineError } from "../pob/engine.js";
import {
  parseClientLogLine,
  applyClientLogEvent,
  createInitialClientLogState,
  type ClientLogEvent,
} from "../overlay/clientLog.js";

const FIXTURE_LOG = `2026/12/22 21:00:01 : You have entered The Coastwatch.
2026/12/22 21:00:02 Generating level 72 area "Coastwatch_W2"
2026/12/22 21:00:03 : Exile is now level 73.
2026/12/22 21:00:04 : Exile has been slain.
2026/12/22 21:00:05 @From Brandy: watch the socket
a stray line the parser must skip
`;

describe("poe2_client_log tool", () => {
  it("is registered as read-only with documented properties", () => {
    const tool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_client_log");
    expect(tool).toBeDefined();
    expect(tool?.annotations?.readOnlyHint).toBe(true);
    expect(tool?.annotations?.destructiveHint).toBeUndefined();
    expect(tool?.inputSchema?.type).toBe("object");
    expect(typeof tool?.inputSchema?.properties?.text?.description).toBe("string");
    expect(typeof tool?.inputSchema?.properties?.path?.description).toBe("string");
    expect(typeof tool?.inputSchema?.properties?.max_recent?.description).toBe("string");
  });

  it("parses zone, area_gen, level_up, death, and whisper_in events from fixture text", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const res = await handle({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "poe2_client_log", arguments: { text: FIXTURE_LOG, max_recent: 10 } },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.parsed).toBe(5);
    expect(Array.isArray(sc.events)).toBe(true);
    expect(sc.events).toHaveLength(5);
    expect((sc.events as ClientLogEvent[]).map((e) => e.kind)).toEqual([
      "whisper_in",
      "death",
      "level_up",
      "area_gen",
      "zone",
    ]);
    expect(sc.state.currentZone).toBe("The Coastwatch");
    expect(sc.state.areaLevel).toBe(72);
    expect(sc.state.level).toBe(73);
    expect(sc.state.deaths).toBe(1);
    expect(sc.source).toBe("text");
  });

  it("keeps only max_recent events, newest first", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const res = await handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "poe2_client_log", arguments: { text: FIXTURE_LOG, max_recent: 2 } },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.events).toHaveLength(2);
    expect((sc.events as ClientLogEvent[])[0].kind).toBe("whisper_in");
    expect((sc.events as ClientLogEvent[])[1].kind).toBe("death");
    expect(sc.state.deaths).toBe(1);
  });

  it("reads Client.txt from a local path and reports a missing path without throwing", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const res = await handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "poe2_client_log", arguments: { path: "/nonexistent/Client.txt" } },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown>; isError?: boolean }).structuredContent;
    expect((res?.result as { isError?: boolean }).isError).toBe(true);
    expect(sc.parsed).toBe(0);
    expect(sc.events).toHaveLength(0);
    expect(typeof sc.error).toBe("string");
    expect(sc.source).toBe("/nonexistent/Client.txt");
  });

  it("blocks local file access when allowLocalFiles is false (HTTP mode)", async () => {
    expect(() => resolveTextOrFileInput("@/etc/passwd", { allowLocalFiles: false })).toThrow(/--allow-local-files/);
    expect(resolveTextOrFileInput("/nonexistent/secret.txt", { allowLocalFiles: false })).toBe("/nonexistent/secret.txt");

    const handle = createExileMcpMcpHandler({ profile: "full", allowLocalFiles: false });

    const logRes = await handle({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "poe2_client_log", arguments: { path: "/etc/passwd" } },
    });
    expect((logRes?.result as { isError?: boolean }).isError).toBe(true);
    const logSc = (logRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(String(logSc.error)).toMatch(/--allow-local-files/);

    const hypeRes = await handle({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "poe2_hype_scan", arguments: { transcript_dir: "/tmp/transcripts" } },
    });
    expect((hypeRes?.result as { isError?: boolean }).isError).toBe(true);
    expect((hypeRes?.result as { content: Array<{ text: string }> }).content[0]?.text).toMatch(/--allow-local-files/);

    const buildRes = await handle({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "poe2_import_build_file", arguments: { path: "/tmp/build.zip" } },
    });
    expect((buildRes?.result as { isError?: boolean }).isError).toBe(true);
    expect((buildRes?.result as { content: Array<{ text: string }> }).content[0]?.text).toMatch(/--allow-local-files/);

    const parseRes = await handle({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: { name: "poe2_parse_item", arguments: { text: "@/tmp/item.txt" } },
    });
    expect((parseRes?.result as { isError?: boolean }).isError).toBe(true);
    expect((parseRes?.result as { content: Array<{ text: string }> }).content[0]?.text).toMatch(/--allow-local-files/);
  });

  it("ignores blank input and returns initial state", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const res = await handle({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "poe2_client_log", arguments: { text: "" } },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.parsed).toBe(0);
    expect(sc.events).toHaveLength(0);
    expect(sc.state).toEqual(createInitialClientLogState());
  });
});

describe("clientLog parser", () => {
  it("parseClientLogLine returns null for non-event lines", () => {
    expect(parseClientLogLine("2026/12/22 21:00:01 [1 [INFO]] hello world")).toBeNull();
    expect(parseClientLogLine("")).toBeNull();
  });

  it("applies events onto initial state", () => {
    const state = applyClientLogEvent(
      createInitialClientLogState(),
      { timestamp: "2026/12/22 21:00:01", kind: "zone", zone: "The Coastwatch", raw: "x" },
      25,
    );
    expect(state.currentZone).toBe("The Coastwatch");
    const next = applyClientLogEvent(
      state,
      { timestamp: "2026/12/22 21:00:02", kind: "death", character: "Exile", raw: "y" },
      25,
    );
    expect(next.deaths).toBe(1);
    expect(next.recentEvents).toHaveLength(2);
  });
});

describe("MCP UX: tool titles, error taxonomy, verbatim Trade2 URL rule, and client log auto-detect", () => {
  it("populates a non-empty human-readable title on all 69 EXILE_MCP_TOOLS", () => {
    expect(EXILE_MCP_TOOLS).toHaveLength(69);
    for (const tool of EXILE_MCP_TOOLS) {
      expect(typeof tool.title, `${tool.name} missing title`).toBe("string");
      expect(tool.title!.trim().length, `${tool.name} empty title`).toBeGreaterThan(2);
    }
  });

  it("classifies tool errors into the structured taxonomy", () => {
    expect(classifyToolError("poe2_trade_search", new Error("HTTP 429 rate limit exceeded")).error).toBe("rate_limited");
    expect(classifyToolError("poe2_trade_search", new Error("HTTP 403 Cloudflare blocked")).error).toBe("upstream_blocked");
    expect(classifyToolError("poe2_trade_search", new Error("HTTP 502 Bad Gateway")).error).toBe("upstream_http_error");
    expect(classifyToolError("poe2_trade_search", new Error("fetch failed: ECONNRESET")).error).toBe("network_error");
    expect(classifyToolError("poe2_pob_audit", new NoEngineError("missing LUAJIT")).error).toBe("engine_unavailable");
    expect(classifyToolError("poe2_entity", new Error("kind must be one of base, unique")).error).toBe("invalid_input");
    expect(classifyToolError("poe2_regex", new Error("unexpected boom")).error).toBe("tool_failed");
  });

  it("includes verbatim Trade2 URL rule in initialize instructions and structuredContent on errors", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const initRes = await handle({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    const instructions = String((initRes?.result as { instructions?: string }).instructions ?? "");
    expect(instructions).toMatch(/verbatim/i);
    expect(instructions).toMatch(/\?q=/);

    const errRes = await handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "poe2_entity", arguments: { kind: "bogus", query: "test" } },
    });
    const result = errRes?.result as { isError?: boolean; structuredContent?: Record<string, unknown> };
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      error: "invalid_input",
      tool: "poe2_entity",
    });
    expect(typeof result.structuredContent?.message).toBe("string");
  });

  it("auto-detects Client.txt via EXILE_MCP_CLIENT_TXT and attaches suggested_profile_patch", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-clog-"));
    const logFile = join(dir, "Client.txt");
    writeFileSync(
      logFile,
      "2026/12/22 21:00:01 : ExileHero (Deadeye) is now level 91.\n2026/12/22 21:00:02 : ExileHero has been slain.\n",
      "utf8",
    );
    const prev = process.env.EXILE_MCP_CLIENT_TXT;
    process.env.EXILE_MCP_CLIENT_TXT = logFile;
    try {
      const handle = createExileMcpMcpHandler({ profile: "full", allowLocalFiles: true });
      const res = await handle({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "poe2_client_log", arguments: {} },
      });
      const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
      expect(sc.source).toBe(logFile);
      expect(sc.suggested_profile_patch).toEqual({
        character_name: "ExileHero",
        ascendancy: "Deadeye",
        level: 91,
      });
      expect(Array.isArray(sc.next_tools)).toBe(true);
      const nextTools = (sc.next_tools as Array<{ tool: string }>).map((h) => h.tool);
      expect(nextTools).toEqual(expect.arrayContaining(["poe2_map_clear", "poe2_pob_audit", "poe2_memory"]));
    } finally {
      if (prev === undefined) delete process.env.EXILE_MCP_CLIENT_TXT;
      else process.env.EXILE_MCP_CLIENT_TXT = prev;
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
