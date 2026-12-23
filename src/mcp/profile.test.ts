import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { createExileMcpHttpServer, parseCliArgs } from "./cli.js";
import {
  classifyToolModule,
  CORE_TOOL_NAMES,
  EXILE_MCP_MODULES,
  POE2_MODULE_TOOL_DEF,
  resolveMcpProfile,
} from "./profile.js";
import { createExileMcpMcpHandler, EXILE_MCP_TOOLS } from "./server.js";

const ORIGINAL_PROFILE_ENV = process.env.EXILE_MCP_PROFILE;

afterEach(() => {
  if (ORIGINAL_PROFILE_ENV === undefined) {
    delete process.env.EXILE_MCP_PROFILE;
  } else {
    process.env.EXILE_MCP_PROFILE = ORIGINAL_PROFILE_ENV;
  }
});

describe("MCP profile (core vs full) & poe2_module dispatcher", () => {
  it("defaults to core profile exposing only the 10 core tools (including poe2_memory)", async () => {
    delete process.env.EXILE_MCP_PROFILE;
    const handle = createExileMcpMcpHandler();
    const listRes = await handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = (listRes?.result as { tools: Array<{ name: string }> }).tools;

    // 9 domain core tools + poe2_memory promoted to core for session-start recall
    expect(tools).toHaveLength(10);
    expect(tools.map((t) => t.name)).toEqual([...CORE_TOOL_NAMES]);
    expect(tools.map((t) => t.name)).toContain("poe2_memory");
  });

  it("exposes all 67 tools when profile is 'full' or EXILE_MCP_PROFILE=full", async () => {
    const fullHandle = createExileMcpMcpHandler({ profile: "full" });
    const fullList = await fullHandle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const fullTools = (fullList?.result as { tools: Array<{ name: string }> }).tools;
    expect(fullTools).toHaveLength(EXILE_MCP_TOOLS.length);

    process.env.EXILE_MCP_PROFILE = "full";
    const envHandle = createExileMcpMcpHandler();
    const envList = await envHandle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const envTools = (envList?.result as { tools: Array<{ name: string }> }).tools;
    expect(envTools).toHaveLength(EXILE_MCP_TOOLS.length);

    // Explicit profile option overrides EXILE_MCP_PROFILE
    const explicitCore = createExileMcpMcpHandler({ profile: "core" });
    const coreList = await explicitCore({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    expect((coreList?.result as { tools: Array<{ name: string }> }).tools).toHaveLength(10);
  });

  it("resolves profile precedence: explicit option -> --profile CLI arg -> EXILE_MCP_PROFILE -> core", () => {
    expect(resolveMcpProfile({ cliArgs: [], env: {} })).toBe("core");
    expect(resolveMcpProfile({ cliArgs: [], env: { EXILE_MCP_PROFILE: "full" } })).toBe("full");
    expect(
      resolveMcpProfile({
        cliArgs: ["--profile", "core"],
        env: { EXILE_MCP_PROFILE: "full" },
      }),
    ).toBe("core");
    expect(
      resolveMcpProfile({
        cliArgs: ["--profile=full"],
        env: { EXILE_MCP_PROFILE: "core" },
      }),
    ).toBe("full");
    expect(
      resolveMcpProfile({
        profile: "core",
        cliArgs: ["--profile", "full"],
        env: { EXILE_MCP_PROFILE: "full" },
      }),
    ).toBe("core");
    expect(() => resolveMcpProfile({ profile: "invalid", cliArgs: [], env: {} })).toThrow(/Invalid MCP profile/);
    expect(() => resolveMcpProfile({ cliArgs: ["--profile", "bogus"], env: {} })).toThrow(/Invalid MCP profile/);

    const parsed = parseCliArgs(["mcp", "--profile", "full", "--http"]);
    expect(parsed.flags.get("profile")).toBe("full");
    expect(parsed.flags.get("http")).toBe(true);
  });

  it("maps every tool and newly added tool names deterministically into the 8 modules", () => {
    const counts = new Map<string, number>();
    for (const mod of EXILE_MCP_MODULES) counts.set(mod, 0);

    for (const tool of EXILE_MCP_TOOLS) {
      const mod = classifyToolModule(tool.name);
      expect(EXILE_MCP_MODULES).toContain(mod);
      counts.set(mod, (counts.get(mod) ?? 0) + 1);
    }

    for (const mod of EXILE_MCP_MODULES) {
      expect(counts.get(mod), `Module ${mod} should contain at least 1 tool`).toBeGreaterThan(0);
    }
    expect(classifyToolModule("poe2_craft_custom_future")).toBe("crafting");
    expect(classifyToolModule("poe2_trade_custom_future")).toBe("trade");
    expect(classifyToolModule("poe2_pob_custom_future")).toBe("pob");
    expect(classifyToolModule("poe2_filter_custom_future")).toBe("filter");
    expect(classifyToolModule("poe2_price_custom_future")).toBe("economy");
    expect(classifyToolModule("poe2_memory_custom_future")).toBe("memory");
    expect(classifyToolModule("poe2_knowledge_custom_future")).toBe("knowledge");
    expect(classifyToolModule("poe2_other_custom_future")).toBe("meta");
    expect(classifyToolModule("poe2_ninja_builds")).toBe("meta");
    expect(classifyToolModule("poe2_pob_patch_impact")).toBe("pob");
    expect(classifyToolModule("poe2_map_clear")).toBe("pob");
    expect(classifyToolModule("poe2_explain_calc")).toBe("pob");
    expect(classifyToolModule("poe2_trade_joint_cart")).toBe("trade");
    expect(classifyToolModule("poe2_trade_semi_finished")).toBe("trade");
    expect(classifyToolModule("poe2_filter_generate")).toBe("filter");
    expect(classifyToolModule("poe2_filter_restyle")).toBe("filter");
  });

  it("validates POE2_MODULE_TOOL_DEF annotations, property descriptions, and glossary-clean copy", () => {
    expect(POE2_MODULE_TOOL_DEF.name).toBe("poe2_module");
    expect(checkPoe2Copy(POE2_MODULE_TOOL_DEF.description)).toEqual({ ok: true, issues: [] });
    for (const hint of ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"] as const) {
      expect(typeof POE2_MODULE_TOOL_DEF.annotations[hint]).toBe("boolean");
    }
    for (const [key, prop] of Object.entries(POE2_MODULE_TOOL_DEF.inputSchema.properties)) {
      const desc = (prop as { description?: string }).description;
      expect(typeof desc, `Missing description on ${key}`).toBe("string");
      expect(checkPoe2Copy(desc!), `Glossary check failed on ${key}`).toEqual({ ok: true, issues: [] });
    }
  });

  it("supports poe2_module list, describe, and call (including non-core tools) and direct calls in core mode", async () => {
    const handle = createExileMcpMcpHandler({ profile: "core" });

    // 1. list all modules
    const listRes = await handle({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "poe2_module", arguments: { action: "list" } },
    });
    const listSc = (
      listRes?.result as {
        structuredContent: {
          action: string;
          profile: string;
          total_tools: number;
          modules: Array<{
            module: string;
            tool_count: number;
            examples?: string[];
            tools: Array<{ name: string; summary: string; core: boolean }>;
          }>;
        };
      }
    ).structuredContent;
    expect(listSc.action).toBe("list");
    expect(listSc.profile).toBe("core");
    expect(listSc.total_tools).toBe(EXILE_MCP_TOOLS.length);
    expect(listSc.modules.map((m) => m.module)).toEqual([...EXILE_MCP_MODULES]);
    const summedTools = listSc.modules.reduce((acc, m) => acc + m.tool_count, 0);
    expect(summedTools).toBe(EXILE_MCP_TOOLS.length);
    expect(listSc.modules[0]?.tools[0]?.summary.length).toBeGreaterThan(10);
    const memoryMod = listSc.modules.find((m) => m.module === "memory");
    expect(memoryMod?.tools.find((t) => t.name === "poe2_memory")?.core).toBe(true);
    const filterMod = listSc.modules.find((m) => m.module === "filter");
    expect(filterMod?.examples?.length).toBeGreaterThanOrEqual(3);
    expect(filterMod?.examples?.join("\n")).toContain("poe2_filter_audit");
    for (const example of filterMod?.examples ?? []) {
      expect(checkPoe2Copy(example)).toEqual({ ok: true, issues: [] });
    }

    // 2. describe a module
    const descModRes = await handle({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "poe2_module", arguments: { action: "describe", module: "filter" } },
    });
    const descModSc = (
      descModRes?.result as {
        structuredContent: { module: string; tool_count: number; examples?: string[]; tools: Array<{ name: string; inputSchema: object }> };
      }
    ).structuredContent;
    expect(descModSc.module).toBe("filter");
    expect(descModSc.tool_count).toBe(5);
    expect(descModSc.examples?.join("\n")).toContain("poe2_regex");
    expect(descModSc.tools.map((t) => t.name)).toEqual([
      "poe2_regex",
      "poe2_filter_audit",
      "poe2_filter_patch",
      "poe2_filter_generate",
      "poe2_filter_restyle",
    ]);

    // 3. describe a single tool
    const descToolRes = await handle({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "poe2_module", arguments: { action: "describe", tool: "poe2_explain_mechanic" } },
    });
    const descToolSc = (
      descToolRes?.result as {
        structuredContent: {
          tool: string;
          module: string;
          definition: { name: string; inputSchema: { properties: Record<string, unknown> } };
        };
      }
    ).structuredContent;
    expect(descToolSc.tool).toBe("poe2_explain_mechanic");
    expect(descToolSc.module).toBe("knowledge");
    expect(descToolSc.definition.inputSchema.properties).toHaveProperty("topic");

    // 4. call a non-core tool via poe2_module (poe2_regex)
    const callRegexRes = await handle({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "call",
          tool: "poe2_regex",
          args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 },
        },
      },
    });
    const callRegexSc = (
      callRegexRes?.result as {
        isError?: boolean;
        structuredContent: { false_positives: number; within_client_limit: boolean; provenance: { engine: string } };
      }
    ).structuredContent;
    expect((callRegexRes?.result as { isError?: boolean }).isError).toBeUndefined();
    expect(callRegexSc.false_positives).toBe(0);
    expect(callRegexSc.within_client_limit).toBe(true);
    expect(callRegexSc.provenance.engine).toBe("exile-mcp");

    // 5. call another non-core tool via poe2_module (poe2_explain_mechanic)
    const callExplainRes = await handle({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "call",
          tool: "poe2_explain_mechanic",
          args: { topic: "chaos inoculation" },
        },
      },
    });
    const callExplainSc = (
      callExplainRes?.result as {
        structuredContent: { matched: { topic: string } | null };
      }
    ).structuredContent;
    expect(callExplainSc.matched).not.toBeNull();

    // 6. direct tools/call for non-core tools still works in core mode
    const directRes = await handle({
      jsonrpc: "2.0",
      id: 15,
      method: "tools/call",
      params: {
        name: "poe2_regex",
        arguments: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 },
      },
    });
    expect((directRes?.result as { structuredContent: { false_positives: number } }).structuredContent.false_positives).toBe(0);

    // 7. exile-mcp_status includes mcp_profile, exposed_tool_count, total_tool_count
    const statusRes = await handle({
      jsonrpc: "2.0",
      id: 16,
      method: "tools/call",
      params: { name: "exile-mcp_status", arguments: {} },
    });
    const statusSc = (
      statusRes?.result as {
        structuredContent: {
          mcp_profile: string;
          exposed_tool_count: number;
          total_tool_count: number;
          tools: string[];
        };
      }
    ).structuredContent;
    expect(statusSc.mcp_profile).toBe("core");
    expect(statusSc.exposed_tool_count).toBe(10);
    expect(statusSc.total_tool_count).toBe(EXILE_MCP_TOOLS.length);
    expect(statusSc.tools).toEqual([...CORE_TOOL_NAMES]);
  });

  it("forwards profile to HTTP MCP server", async () => {
    const server = createExileMcpHttpServer({ profile: "core" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const res = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { result: { tools: Array<{ name: string }> } };
      expect(body.result.tools).toHaveLength(10);
      expect(body.result.tools.map((t) => t.name)).toContain("poe2_module");
      expect(body.result.tools.map((t) => t.name)).toContain("poe2_memory");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("poe2_module search", () => {
  it("ranks tools by name/module/description token matches and honours limit", async () => {
    const { buildModuleSearchPayload } = await import("./profile.js");
    const out = buildModuleSearchPayload(EXILE_MCP_TOOLS, "craft coach", 3);
    expect(out.matches.length).toBeLessThanOrEqual(3);
    expect(out.matches[0]!.name).toBe("poe2_craft_coach");
    expect(out.matches[0]!.module).toBe("crafting");
    const handler = createExileMcpMcpHandler({ profile: "core" });
    const res = await handler({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "poe2_module", arguments: { action: "search", query: "trade", limit: 2 } },
    });
    const sc = (res?.result as { structuredContent: { matches: unknown[] } }).structuredContent;
    expect(sc.matches).toHaveLength(2);
  });
});

describe("poe2_module batch and params hints", () => {
  const call = (handler: ReturnType<typeof createExileMcpMcpHandler>, args: Record<string, unknown>) =>
    handler({ jsonrpc: "2.0", id: 77, method: "tools/call", params: { name: "poe2_module", arguments: args } });

  it("includes compact params in list and search", async () => {
    const handler = createExileMcpMcpHandler({ profile: "core" });
    const res = await call(handler, { action: "list", module: "filter" });
    const sc = (res?.result as { structuredContent: { modules: Array<{ tools: Array<{ name: string; params: string[] }> }> } }).structuredContent;
    expect(Array.isArray(sc.modules[0]!.tools[0]!.params)).toBe(true);
    const { buildModuleSearchPayload } = await import("./profile.js");
    expect(Array.isArray(buildModuleSearchPayload(EXILE_MCP_TOOLS, "regex", 1).matches[0]!.params)).toBe(true);
  });

  it("runs batch calls in parallel and returns per-call results", async () => {
    const handler = createExileMcpMcpHandler({ profile: "core" });
    const res = await call(handler, {
      action: "batch",
      calls: [
        { tool: "poe2_explain_mechanic", args: { topic: "chaos inoculation" } },
        { tool: "poe2_regex", args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 } },
        { tool: "poe2_no_such_tool" },
      ],
    });
    const sc = (res?.result as { structuredContent: { results: Array<{ tool: string; ok: boolean }> } }).structuredContent;
    expect(sc.results.map((r) => r.ok)).toEqual([true, true, false]);
    expect(sc.results[0]!.tool).toBe("poe2_explain_mechanic");
  });

  it("rejects >8 calls and nested poe2_module", async () => {
    const handler = createExileMcpMcpHandler({ profile: "core" });
    const many = Array.from({ length: 9 }, () => ({ tool: "poe2_explain_mechanic", args: { topic: "x" } }));
    const over = await call(handler, { action: "batch", calls: many });
    expect(JSON.stringify(over)).toMatch(/capped at 8/);
    const nested = await call(handler, { action: "batch", calls: [{ tool: "poe2_module", args: { action: "list" } }] });
    expect(JSON.stringify(nested)).toMatch(/recursively/);
  });
});
