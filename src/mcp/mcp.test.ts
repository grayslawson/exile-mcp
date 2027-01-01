import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ExileMcpToolError,
  executeExileMcpTool,
  getAnthropicTools,
  getOpenAiTools,
  getOpenApiSpec,
} from "../adapters/index.js";
import { createExileMcpHttpServer, runCli, verifyBearerToken } from "./cli.js";
import { POE2_RULES_MD, runInit } from "./init.js";
import { checkPoe2Copy } from "../knowledge/glossary.js";
import { formatDataVintage, getDataVintage } from "../data/vintage.js";
import { LastGoodStore } from "../meta/sourcing.js";
import {
  attachNextToolHints,
  attachUpdateAvailableNotice,
  createExileMcpMcpHandler,
  EXILE_MCP_PROMPTS,
  EXILE_MCP_RESOURCES,
  EXILE_MCP_TOOLS,
  EXILE_MCP_VERSION,
} from "./server.js";
import { NEXT_TOOL_HINT_RULES, computeNextToolHints } from "./nextToolHints.js";
import { EXILE_MCP_TOOL_LONG_DESCRIPTIONS, TOOL_GUIDE_RESOURCE_URI } from "./toolNotes.js";
import { assertSafePublicUrl, resolveYoutubeChannel } from "../meta/creators.js";
import { fetchPoeNinjaMeta } from "../meta/fetchers.js";
import { auditPobBuild } from "../pob/audit.js";
import { parsePobBuild } from "../pob/parser.js";

const tempDirs: string[] = [];

afterEach(() => {
  delete process.env.EXILE_MCP_LATEST;
  delete process.env.EXILE_MCP_NO_UPDATE_CHECK;
  delete process.env.DO_NOT_TRACK;
  delete process.env.EXILE_MCP_MEMORY_PATH;
  delete process.env.EXILE_MCP_MAX_BYTES;
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("exile-mcp MCP server (v0.2.0)", () => {
  it("advertises tools, resources, and prompts capabilities in initialize (MCP 2026-07-28 + legacy negotiation)", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(res?.result).toMatchObject({
      protocolVersion: "2026-07-28",
      capabilities: { tools: {}, resources: {}, prompts: {} },
      serverInfo: { name: "exile-mcp", version: EXILE_MCP_VERSION },
    });
    const legacy = await handle({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2024-11-05" } });
    expect(legacy?.result).toMatchObject({ protocolVersion: "2024-11-05" });
  });

  it("ignores all JSON-RPC notifications (no id or notifications/*) and handles resources/templates/list", async () => {
    const handle = createExileMcpMcpHandler();
    expect(await handle({ jsonrpc: "2.0", method: "notifications/initialized" })).toBeNull();
    expect(await handle({ jsonrpc: "2.0", method: "notifications/roots/list_changed" })).toBeNull();
    expect(await handle({ jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 99 } })).toBeNull();
    expect(await handle({ jsonrpc: "2.0", method: "ping" })).toBeNull();
    const templates = await handle({ jsonrpc: "2.0", id: 9, method: "resources/templates/list" });
    expect(templates).toMatchObject({
      jsonrpc: "2.0",
      id: 9,
      result: {
        resultType: "complete",
        ttlMs: 300_000,
        cacheScope: "public",
        resourceTemplates: [
          { uriTemplate: "exile-mcp://mod-pool/{base}", mimeType: "application/json" },
          { uriTemplate: "exile-mcp://entity/{kind}/{query}", mimeType: "application/json" },
          { uriTemplate: "exile-mcp://mechanic/{topic}", mimeType: "application/json" },
        ],
      },
    });
  });

  it("lists all 73 MCP tools", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const res = await handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (res?.result as { tools: Array<{ name: string }> }).tools;
    expect(tools).toHaveLength(73);
    expect(EXILE_MCP_TOOLS).toHaveLength(73);
    const names = tools.map((t) => t.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "exile-mcp_status",
        "poe2_mod_pool",
        "poe2_filter_patch",
        "poe2_farming_kit",
        "poe2_price_item",
        "poe2_commander_plan",
        "poe2_creator_pulse",
        "poe2_build_guides",
        "poe2_creators_manage",
        "poe2_trade_url",
        "poe2_trade_search",
        "poe2_trade_bases",
        "poe2_trade_craft_snipe",
        "poe2_trade_craft_fix_snipe",
        "poe2_bulk_craft",
        "poe2_profit_craft",
        "poe2_trade_upgrade_search",
        "poe2_meta_snapshot",
        "poe2_trade_upgrade",
        "poe2_upgrade_efficiency",
        "poe2_pob_weights",
        "poe2_trade_exchange",
        "poe2_econ_arbitrage",
        "poe2_pob_audit",
        "poe2_whatif",
        "poe2_pob_tree",
        "poe2_pob_tree_build",
        "poe2_pob_peer_diff",
        "poe2_pob_tree_next",
        "poe2_anoint_plan",
        "poe2_rune_compare",
        "poe2_pob_roadmap",
        "poe2_meta_live",
        "poe2_prices_live",
        "poe2_hype_scan",
        "poe2_check_copy",
        "poe2_report_outcome",
        "poe2_import_build_file",
        "poe2_boss_readiness",
        "poe2_craft_validate",
        "poe2_filter_audit",
        "poe2_price_batch",
        "poe2_submit_feedback",
        "poe2_memory",
        "poe2_ninja_builds",
        "poe2_pob_patch_impact",
        "poe2_map_clear",
        "poe2_explain_calc",
        "poe2_trade_joint_cart",
        "poe2_trade_semi_finished",
        "poe2_filter_generate",
        "poe2_filter_restyle",
        "poe2_client_log",
        "poe2_entity",
      ]),
    );
  });

  it("lists and reads all 14 authoritative MCP resources (9 data + 5 MCP App UI cards)", async () => {
    const handle = createExileMcpMcpHandler();
    const listRes = await handle({ jsonrpc: "2.0", id: 3, method: "resources/list" });
    const resources = (listRes?.result as { resources: Array<{ uri: string }> }).resources;
    expect(resources).toHaveLength(15);
    expect(EXILE_MCP_RESOURCES).toHaveLength(15);

    const expectedUris = [
      "exile-mcp://mechanics/1.0",
      "exile-mcp://rules/anti-hallucination",
      "exile-mcp://glossary",
      "exile-mcp://waystone-hazards",
      "exile-mcp://mod-pools",
      "exile-mcp://builds/1.0",
      "exile-mcp://memory/profile",
      "exile-mcp://memory/context",
      "exile-mcp://overlay/tablet-tab",
      TOOL_GUIDE_RESOURCE_URI,
      "exile-mcp://ui/craft-card",
      "exile-mcp://ui/price-card",
      "exile-mcp://ui/batch-price-card",
      "exile-mcp://ui/peer-diff-card",
      "exile-mcp://ui/filter-diff-card",
    ];
    expect(resources.map((r) => r.uri)).toEqual(expectedUris);

    for (const uri of expectedUris) {
      const readRes = await handle({ jsonrpc: "2.0", id: uri, method: "resources/read", params: { uri } });
      const contents = (readRes?.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }).contents;
      expect(contents).toHaveLength(1);
      expect(contents[0]?.uri).toBe(uri);
      expect(contents[0]?.text.length).toBeGreaterThan(20);
      if (uri === "exile-mcp://memory/context") {
        expect(contents[0]?.mimeType).toBe("text/plain");
      }
      if (uri.startsWith("exile-mcp://ui/")) {
        expect(contents[0]?.mimeType).toBe("text/html;profile=mcp-app");
        expect(contents[0]?.text).toContain("ui/notifications/tool-result");
      }
    }

    const missing = await handle({
      jsonrpc: "2.0",
      id: "bad-uri",
      method: "resources/read",
      params: { uri: "exile-mcp://unknown" },
    });
    expect(missing?.error?.code).toBe(-32602);
  });

  it("lists and renders all 6 MCP prompts", async () => {
    const handle = createExileMcpMcpHandler();
    const listRes = await handle({ jsonrpc: "2.0", id: 4, method: "prompts/list" });
    const prompts = (listRes?.result as { prompts: Array<{ name: string }> }).prompts;
    expect(prompts).toHaveLength(6);
    expect(EXILE_MCP_PROMPTS).toHaveLength(6);

    const expectedPrompts = [
      "plan-craft",
      "mid-craft-coach",
      "audit-build",
      "waystone-regex",
      "league-start-plan",
      "hype-breakout-scan",
    ];
    expect(prompts.map((p) => p.name)).toEqual(expectedPrompts);

    for (const name of expectedPrompts) {
      const getRes = await handle({
        jsonrpc: "2.0",
        id: name,
        method: "prompts/get",
        params: {
          name,
          arguments: {
            base: "Rings",
            ilvl: "82",
            targets: "T1 maximum Life",
            query: "Deadeye",
          },
        },
      });
      const result = getRes?.result as {
        description: string;
        messages: Array<{ role: string; content: { type: string; text: string } }>;
      };
      expect(result.description.length).toBeGreaterThan(10);
      expect(result.messages[0]?.role).toBe("user");
      expect(result.messages[0]?.content.text.length).toBeGreaterThan(20);
    }
  });

  it("runs poe2_craft_plan offline with bundled mod pools (no resolvePool passed) and stamps provenance", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "poe2_craft_plan",
        arguments: {
          base: "Rings",
          ilvl: 82,
          targets: ["maximum Life", "Fire Resistance"],
          buy_exalted: 500,
          sims: 250,
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown>; _meta?: Record<string, unknown> }).structuredContent;
    const meta = (res?.result as { _meta?: { ui?: { resourceUri?: string; cardKind?: string } } })._meta;
    expect(sc.base).toBe("Rings");
    expect(typeof sc.expected_cost_exalted).toBe("number");
    expect(Array.isArray(sc.steps)).toBe(true);
    expect(String(sc.strategic_flow)).toContain("fracture key prefix/suffix (4+ fracturable mods");
    expect(sc.ui_card).toMatchObject({ kind: "craft_plan", resourceUri: "exile-mcp://ui/craft-card" });
    expect(meta?.ui).toEqual({ resourceUri: "exile-mcp://ui/craft-card", cardKind: "craft_plan" });
    const textBody = JSON.parse((res?.result as { content: Array<{ text: string }> }).content[0]!.text) as Record<string, unknown>;
    expect(textBody.ui_card).toBeUndefined();
    expect(sc.provenance).toEqual({
      engine: "exile-mcp",
      version: EXILE_MCP_VERSION,
      patch: "1.0.1",
      verifiedByRulesEngine: true,
      confidence: "community_estimate",
      data_vintage: formatDataVintage(),
      price_source: "bundled_defaults",
    });
  });

  it("advertises MCP 2026-07-28 form-mode elicitation hints when client supports elicitation", async () => {
    const handle = createExileMcpMcpHandler();
    await handle({
      jsonrpc: "2.0",
      id: 100,
      method: "initialize",
      params: { protocolVersion: "2026-07-28", capabilities: { elicitation: { form: {} } } },
    });
    const res = await handle({
      jsonrpc: "2.0",
      id: 101,
      method: "tools/call",
      params: {
        name: "poe2_craft_plan",
        arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life"], sims: 100 },
      },
    });
    const sc = (res?.result as { structuredContent: { elicitation_hint?: { supported: boolean; request?: { method: string } } } }).structuredContent;
    expect(sc.elicitation_hint?.supported).toBe(true);
    expect(sc.elicitation_hint?.request?.method).toBe("elicitation/create");
  });

  it("builds Trade2 search and exchange URLs with provenance", async () => {
    const handle = createExileMcpMcpHandler();
    const searchRes = await handle({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "poe2_trade_url",
        arguments: {
          base_type: "Breach Ring",
          min_ilvl: 82,
          rarity: "normal",
          max_price: "50 ex",
        },
      },
    });
    const sc = (searchRes?.result as { structuredContent: { url: string; provenance: Record<string, unknown> } }).structuredContent;
    expect(sc.url).toContain("https://www.pathofexile.com/trade2/search/poe2/");
    expect(sc.provenance).toMatchObject({ engine: "exile-mcp", version: EXILE_MCP_VERSION, verifiedByRulesEngine: true });

    const exRes = await handle({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: {
        name: "poe2_trade_exchange",
        arguments: { want: ["div"], have: ["ex"] },
      },
    });
    const exSc = (exRes?.result as { structuredContent: { url: string } }).structuredContent;
    expect(exSc.url).toContain("https://www.pathofexile.com/trade2/exchange/poe2/");
  });

  it("solves multi-tier PoB2 upgrade roadmaps via poe2_pob_roadmap", async () => {
    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: {
        name: "poe2_pob_roadmap",
        arguments: {
          baseline: {
            fireRes: 55,
            coldRes: 75,
            lightningRes: 60,
            chaosRes: 10,
            dps: 250000,
            ehp: 20000,
          },
          candidates: [
            {
              id: "ring-1",
              slot: "Ring 1",
              label: "Fire/Light Res Ring",
              source: "trade",
              costDiv: 0.4,
              deltaDpsPct: 4,
              deltaEhpPct: 12,
              deltaFireRes: 25,
              deltaLightningRes: 20,
            },
            {
              id: "weap-1",
              slot: "Weapon",
              label: "High pDPS Bow",
              source: "trade",
              costDiv: 8,
              deltaDpsPct: 35,
              deltaEhpPct: 0,
            },
          ],
        },
      },
    });
    const sc = (res?.result as { structuredContent: { tiers: Array<{ id: string }>; provenance: Record<string, unknown> } }).structuredContent;
    expect(sc.tiers).toHaveLength(4);
    expect(sc.provenance).toMatchObject({ engine: "exile-mcp", version: EXILE_MCP_VERSION, verifiedByRulesEngine: true });
  });

  it("checks player-natural PoE2 copy via poe2_check_copy", async () => {
    const handle = createExileMcpMcpHandler();
    const badRes = await handle({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: {
        name: "poe2_check_copy",
        arguments: { text: "Fell against the Divine and costs 12 Divine." },
      },
    });
    const badSc = (badRes?.result as { structuredContent: { ok?: boolean; issues?: unknown[]; problems?: unknown[] } }).structuredContent;
    const issues = badSc.issues ?? badSc.problems ?? [];
    expect(issues.length).toBeGreaterThan(0);

    const goodRes = await handle({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "poe2_check_copy",
        arguments: { text: "Fell 20% in div terms; listed at 12 div (180 ex per div)." },
      },
    });
    const goodSc = (goodRes?.result as { structuredContent: { ok?: boolean; issues?: unknown[]; problems?: unknown[] } }).structuredContent;
    const goodIssues = goodSc.issues ?? goodSc.problems ?? [];
    expect(goodIssues).toHaveLength(0);
  });

  it("installs MCP config, skills, commands, agent, and rules idempotently with init", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-init-"));
    tempDirs.push(dir);

    const first = runInit({ dir, all: true });
    expect(first.targets).toEqual([
      "claude",
      "claude-desktop",
      "hermes",
      "openclaw",
      "cursor",
      "vscode",
      "windsurf",
      "codex",
      "antigravity",
      "gemini",
      "cline",
      "roo",
      "zed",
      "opencode",
      "t3",
    ]);
    expect(first.written.length).toBeGreaterThan(20);
    expect(existsSync(join(dir, ".mcp.json"))).toBe(true);
    expect(existsSync(join(dir, "claude_desktop_config.exile-mcp.json"))).toBe(true);
    expect(existsSync(join(dir, ".hermes", "exile-mcp-mcp.yaml"))).toBe(true);
    expect(existsSync(join(dir, ".hermes", "skills", "poe2-crafting-coach", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dir, ".openclaw", "plugins", "exile-mcp", "openclaw.plugin.json"))).toBe(true);
    expect(existsSync(join(dir, ".openclaw", "plugins", "exile-mcp", "skills", "poe2-crafting-coach", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dir, ".cursor", "mcp.json"))).toBe(true);
    expect(existsSync(join(dir, ".cursor", "rules", "poe2-exile-mcp.mdc"))).toBe(true);
    expect(existsSync(join(dir, ".vscode", "mcp.json"))).toBe(true);
    expect(existsSync(join(dir, ".windsurf", "mcp_config.json"))).toBe(true);
    expect(existsSync(join(dir, ".claude", "skills", "poe2-crafting-coach", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dir, ".claude", "commands", "poe2-craft.md"))).toBe(true);
    expect(existsSync(join(dir, ".claude", "agents", "poe2-genius.md"))).toBe(true);
    expect(existsSync(join(dir, ".agent", "workflows", "poe2-audit.md"))).toBe(true);
    expect(existsSync(join(dir, ".codex", "config.toml"))).toBe(true);
    expect(existsSync(join(dir, "opencode.json"))).toBe(true);
    expect(existsSync(join(dir, ".agents", "skills", "poe2-crafting-coach", "SKILL.md"))).toBe(true);
    expect(existsSync(join(dir, ".agents", "poe2-exile-mcp.md"))).toBe(true);

    const mcpJson = JSON.parse(readFileSync(join(dir, ".mcp.json"), "utf8")) as { mcpServers: { "exile-mcp": { command: string } } };
    expect(mcpJson.mcpServers["exile-mcp"].command).toBe("npx");

    const second = runInit({ dir, all: true });
    expect(second.written).toHaveLength(0);
    expect(second.unchanged.length).toBe(first.written.length);
  });

  it("supports targeted hermes, openclaw, vscode, claude-desktop, windsurf, and opencode init installs", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-init-targets-"));
    tempDirs.push(dir);

    // Pre-seed .vscode/mcp.json and opencode.json to verify non-destructive merging
    runInit({ dir, vscode: true, opencode: true });
    const vsPath = join(dir, ".vscode", "mcp.json");
    const ocPath = join(dir, "opencode.json");
    writeFileSync(vsPath, JSON.stringify({ servers: { other: { type: "stdio", command: "node" } } }, null, 2));
    writeFileSync(ocPath, JSON.stringify({ mcp: { other: { type: "local", command: ["echo"] } } }, null, 2));

    const res = runInit({
      dir,
      hermes: true,
      openclaw: true,
      claudeDesktop: true,
      vscode: true,
      windsurf: true,
      opencode: true,
    });
    expect(res.targets).toEqual(["claude-desktop", "hermes", "openclaw", "vscode", "windsurf", "opencode"]);

    const hermesYaml = readFileSync(join(dir, ".hermes", "exile-mcp-mcp.yaml"), "utf8");
    expect(hermesYaml).toContain("mcp_servers:");
    expect(hermesYaml).toContain("command: npx");
    expect(hermesYaml).toContain('args: ["-y", "exile-mcp@latest"]');
    expect(existsSync(join(dir, ".hermes", "skills", "poe2-anti-hallucination", "SKILL.md"))).toBe(true);

    const openclawJson = JSON.parse(
      readFileSync(join(dir, ".openclaw", "plugins", "exile-mcp", "openclaw.plugin.json"), "utf8"),
    ) as { id: string; mcpServers: { "exile-mcp": { command: string } } };
    expect(openclawJson.id).toBe("exile-mcp");
    expect(openclawJson.mcpServers["exile-mcp"].command).toBe("npx");

    const vsJson = JSON.parse(readFileSync(vsPath, "utf8")) as {
      servers: { other: unknown; "exile-mcp": { type: string; command: string; args: string[] } };
    };
    expect(vsJson.servers.other).toBeDefined();
    expect(vsJson.servers["exile-mcp"]).toEqual({ type: "stdio", command: "npx", args: ["-y", "exile-mcp@latest"] });

    const ocJson = JSON.parse(readFileSync(ocPath, "utf8")) as {
      mcp: { other: unknown; "exile-mcp": { type: string; command: string[] } };
    };
    expect(ocJson.mcp.other).toBeDefined();
    expect(ocJson.mcp["exile-mcp"]).toEqual({ type: "local", command: ["npx", "-y", "exile-mcp@latest"] });

    // Verify --pin pins exact package version instead of @latest
    const pinnedDir = mkdtempSync(join(tmpdir(), "exile-mcp-init-pin-"));
    tempDirs.push(pinnedDir);
    runInit({ dir: pinnedDir, vscode: true, pinVersion: true });
    const pinnedVs = JSON.parse(readFileSync(join(pinnedDir, ".vscode", "mcp.json"), "utf8")) as {
      servers: { "exile-mcp": { args: string[] } };
    };
    expect(pinnedVs.servers["exile-mcp"].args).toEqual(["-y", `exile-mcp@${EXILE_MCP_VERSION}`]);

    const desktopJson = JSON.parse(readFileSync(join(dir, "claude_desktop_config.exile-mcp.json"), "utf8")) as {
      mcpServers: { "exile-mcp": { command: string } };
    };
    expect(desktopJson.mcpServers["exile-mcp"].command).toBe("npx");
    expect(existsSync(join(dir, ".windsurf", "mcp_config.json"))).toBe(true);
  });

  it("exports valid OpenAI, Anthropic, and OpenAPI 3.1.0 adapters and executes tools in-process", async () => {
    const openAiTools = getOpenAiTools();
    expect(openAiTools).toHaveLength(73);
    expect(openAiTools[0]).toMatchObject({
      type: "function",
      function: {
        name: "exile-mcp_status",
        parameters: { type: "object" },
      },
    });
    for (const t of openAiTools) {
      const props = (t.function.parameters.properties ?? {}) as Record<string, Record<string, unknown>>;
      for (const propSchema of Object.values(props)) {
        if (propSchema.type === "array") {
          expect(propSchema.items).toBeDefined();
        }
      }
    }

    const anthropicTools = getAnthropicTools();
    expect(anthropicTools).toHaveLength(73);
    expect(anthropicTools[0]).toMatchObject({
      name: "exile-mcp_status",
      input_schema: { type: "object" },
    });

    const spec = getOpenApiSpec("https://exile-mcp.example.com/") as {
      openapi: string;
      servers: Array<{ url: string }>;
      paths: Record<string, unknown>;
    };
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.servers[0]?.url).toBe("https://exile-mcp.example.com");
    expect(spec.paths["/health"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_craft_plan"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_price_item"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_commander_plan"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_creator_pulse"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_build_guides"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_creators_manage"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_report_outcome"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_import_build_file"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_trade_search"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_trade_bases"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_trade_craft_snipe"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_trade_upgrade"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_pob_tree"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_whatif"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_jewel_recommend"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_ninja_builds"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_pob_patch_impact"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_map_clear"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_explain_calc"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_trade_joint_cart"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_trade_semi_finished"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_filter_generate"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_filter_restyle"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_mod_pool"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_filter_patch"]).toBeDefined();
    expect(spec.paths["/api/tools/poe2_farming_kit"]).toBeDefined();
    expect(Object.keys(spec.paths)).toHaveLength(74);

    const statusOut = await executeExileMcpTool("exile-mcp_status");
    expect(statusOut.name).toBe("exile-mcp");
    expect(statusOut.version).toBe(EXILE_MCP_VERSION);
    expect(statusOut.trade_rate_limit).toBeDefined();
    expect(statusOut.data_vintage).toMatchObject({
      gamePatches: ["1.0.0", "1.0.0B", "1.0.0C", "1.0.1"],
      defaultPatch: "1.0.1",
      liveCatalog: { version: "1.0", league: "Conquerors of Wraeclast" },
      pobData: { version: "0.28.1", sourceVersion: "PoB2 0.28.1" },
      neverSinkFilterReference: "1.0.3a",
    });
    expect(statusOut.data_vintage.processedAt).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(getDataVintage().liveCatalog?.version).toBe("1.0");

    await expect(executeExileMcpTool("nonexistent_tool")).rejects.toThrow(ExileMcpToolError);
  });

  it("enforces bearer auth, Mcp-Session-Id, /health, /openapi.json, /api/tools/:name, OPTIONS CORS, and 2 MiB cap on HTTP server", async () => {
    expect(verifyBearerToken("Bearer secret-123", "secret-123")).toBe(true);
    expect(verifyBearerToken("Bearer wrong", "secret-123")).toBe(false);
    expect(verifyBearerToken(undefined, "secret-123")).toBe(false);

    const server = createExileMcpHttpServer({ token: "secret-123", profile: "full" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const preflight = await fetch(`${base}/api/tools/exile-mcp_status`, {
        method: "OPTIONS",
        headers: { origin: "http://localhost:3000" },
      });
      expect(preflight.status).toBe(204);
      expect(preflight.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");

      const health = await fetch(`${base}/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toMatchObject({ ok: true, service: "exile-mcp", version: EXILE_MCP_VERSION });

      const openapi = await fetch(`${base}/openapi.json`);
      expect(openapi.status).toBe(200);
      const spec = (await openapi.json()) as {
        openapi: string;
        servers: Array<{ url: string }>;
        paths: Record<string, unknown>;
      };
      expect(spec.openapi).toBe("3.1.0");
      expect(spec.servers[0]?.url).toBe(base);
      expect(spec.paths["/api/tools/poe2_regex"]).toBeDefined();

      const unauthRest = await fetch(`${base}/api/tools/exile-mcp_status`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      expect(unauthRest.status).toBe(401);

      const unknownRest = await fetch(`${base}/api/tools/poe2_does_not_exist`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer secret-123" },
        body: "{}",
      });
      expect(unknownRest.status).toBe(404);

      const badJsonRest = await fetch(`${base}/api/tools/exile-mcp_status`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer secret-123" },
        body: "{bad-json",
      });
      expect(badJsonRest.status).toBe(400);

      const okRest = await fetch(`${base}/api/tools/poe2_regex`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer secret-123" },
        body: JSON.stringify({ domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 }),
      });
      expect(okRest.status).toBe(200);
      const regexJson = (await okRest.json()) as { false_positives: number; within_client_limit: boolean };
      expect(regexJson.false_positives).toBe(0);
      expect(regexJson.within_client_limit).toBe(true);

      // Verify core profile blocks non-core tools over REST /api/tools/:name
      const coreServer = createExileMcpHttpServer({ token: "secret-123", profile: "core" });
      await new Promise<void>((resolve) => coreServer.listen(0, "127.0.0.1", resolve));
      const coreBase = `http://127.0.0.1:${(coreServer.address() as AddressInfo).port}`;
      try {
        const coreStatus = await fetch(`${coreBase}/api/tools/exile-mcp_status`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer secret-123" },
          body: "{}",
        });
        expect(coreStatus.status).toBe(200);
        const coreBlocked = await fetch(`${coreBase}/api/tools/poe2_regex`, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer secret-123" },
          body: JSON.stringify({ domain: "waystone" }),
        });
        expect(coreBlocked.status).toBe(404);
      } finally {
        await new Promise<void>((resolve) => coreServer.close(() => resolve()));
      }

      const unauth = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });
      expect(unauth.status).toBe(401);

      const ok = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer secret-123",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      });
      expect(ok.status).toBe(200);
      expect(ok.headers.get("mcp-session-id")).toBeTruthy();

      const tooBig = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer secret-123",
        },
        body: "x".repeat(2 * 1024 * 1024 + 64),
      });
      expect(tooBig.status).toBe(413);

      // B1: malformed percent-encoding returns 400 without crashing server
      const badUrl = await fetch(`${base}/api/tools/%E0%A4%A`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer secret-123" },
        body: "{}",
      });
      expect(badUrl.status).toBe(400);

      // B2: cross-origin website requests are blocked (403) and no wildcard CORS is emitted
      const evilOrigin = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer secret-123",
          origin: "https://evil.example",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 10, method: "ping" }),
      });
      expect(evilOrigin.status).toBe(403);
      expect(evilOrigin.headers.get("access-control-allow-origin")).toBeNull();

      // H5: protocol version 2025-06-18 negotiation & ping method
      const init2025 = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer secret-123",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 11,
          method: "initialize",
          params: { protocolVersion: "2025-06-18" },
        }),
      });
      expect(init2025.status).toBe(200);
      expect(init2025.headers.get("mcp-protocol-version")).toBe("2025-06-18");
      const initJson = (await init2025.json()) as { result: { protocolVersion: string } };
      expect(initJson.result.protocolVersion).toBe("2025-06-18");

      const pingRes = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer secret-123",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 12, method: "ping" }),
      });
      expect(pingRes.status).toBe(200);
      expect(await pingRes.json()).toEqual({ jsonrpc: "2.0", id: 12, result: {} });
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("B4: init preserves existing servers in JSONC configs with comments and never overwrites corrupt JSON", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-jsonc-"));
    tempDirs.push(dir);
    mkdirSync(join(dir, ".vscode"), { recursive: true });
    const vsPath = join(dir, ".vscode", "mcp.json");
    writeFileSync(
      vsPath,
      `{
        // Keep my existing server!
        "servers": {
          "my-other-mcp": { "type": "stdio", "command": "node", "args": ["https://example.com/a"], },
        },
      }`,
      "utf8",
    );
    const res = runInit({ dir, vscode: true });
    expect(res.skipped).toHaveLength(0);
    const merged = JSON.parse(readFileSync(vsPath, "utf8")) as { servers: Record<string, unknown> };
    expect(merged.servers["my-other-mcp"]).toBeDefined();
    expect(merged.servers["exile-mcp"]).toBeDefined();

    // Corrupt JSON must be left completely untouched and recorded in skipped
    const corruptContent = "{ not valid json at all :::";
    writeFileSync(vsPath, corruptContent, "utf8");
    const res2 = runInit({ dir, vscode: true });
    expect(res2.skipped).toHaveLength(1);
    expect(readFileSync(vsPath, "utf8")).toBe(corruptContent);
  });

  it("H1/H2/H3: blocks SSRF URLs, parses reversed PoB2 PlayerStat with FullDPS=0, and skips private leagues", async () => {
    // H1: SSRF guard blocks metadata, loopback, RFC1918, non-https, and non-YouTube hosts
    await expect(assertSafePublicUrl("http://169.254.169.254/latest/meta-data/", { skipDns: true })).rejects.toThrow();
    await expect(assertSafePublicUrl("https://127.0.0.1:8091/health", { skipDns: true })).rejects.toThrow();
    await expect(assertSafePublicUrl("https://192.168.1.1/admin", { skipDns: true })).rejects.toThrow();
    await expect(assertSafePublicUrl("https://localhost/secret", { skipDns: true })).rejects.toThrow();
    await expect(resolveYoutubeChannel("https://169.254.169.254/latest/meta-data/")).rejects.toThrow();
    await expect(resolveYoutubeChannel("https://evil.example/@test")).rejects.toThrow();

    // H2: PoB2 XML with value before stat + FullDPS="0" falls back to real CombinedDPS
    const realPobXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="95">
        <PlayerStat value="0" stat="FullDPS" />
        <PlayerStat value="1845200.5" stat="CombinedDPS" />
        <PlayerStat value="62400" stat="TotalEHP" />
        <PlayerStat value="3200" stat="Life" />
        <PlayerStat value="75" stat="FireResist" />
        <PlayerStat value="75" stat="ColdResist" />
        <PlayerStat value="75" stat="LightningResist" />
      </Build>
    </PathOfBuilding2>`;
    const parsed = parsePobBuild(realPobXml);
    const audited = auditPobBuild(parsed);
    expect(audited.stats.dps).toBe(1845201);
    expect(audited.stats.dps_adjustment_method).toBe("pob_engine_required");
    expect(audited.stats.dewatered_dps).toBeNull();
    expect(audited.stats.pinnacle_boss_dps).toBeNull();
    expect(audited.stats.life).toBe(3200);

    // H3: poe.ninja meta defaults to public challenge league instead of private league (PL...)
    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          leagueBuilds: [
            { leagueName: "Full Release Stallathon (PL88398)", total: 9000, statistics: [{ ascendancy: "Deadeye", count: 4000 }] },
            { leagueName: "Conquerors of Wraeclast", total: 5000, statistics: [{ ascendancy: "Shadow", count: 2500 }] },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    const meta = await fetchPoeNinjaMeta({ fetchImpl: mockFetch });
    expect(meta.league).toBe("Conquerors of Wraeclast");
  });

  it("writes PoE2 1.0.0 rules in POE2_RULES_MD / init output and passes checkPoe2Copy()", () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-rules-1-0-"));
    tempDirs.push(dir);
    runInit({ dir, claude: true, cursor: true, codex: true, antigravity: true });

    const claudeRules = readFileSync(join(dir, ".claude", "rules", "poe2-exile-mcp.md"), "utf8");
    const cursorRules = readFileSync(join(dir, ".cursor", "rules", "poe2-exile-mcp.mdc"), "utf8");
    const codexRules = readFileSync(join(dir, ".agents", "poe2-exile-mcp.md"), "utf8");
    const antigravityRules = readFileSync(join(dir, ".agent", "rules", "poe2-exile-mcp.md"), "utf8");

    expect(claudeRules).toBe(POE2_RULES_MD);
    expect(codexRules).toBe(POE2_RULES_MD);
    expect(antigravityRules).toBe(POE2_RULES_MD);
    expect(cursorRules).toContain(POE2_RULES_MD);

    expect(POE2_RULES_MD).toContain("4+ fracturable mods");
    expect(POE2_RULES_MD).toContain("Desecrated mods **cannot** be Fractured");
    expect(POE2_RULES_MD).toContain("Omen of Sinistral Exaltation");
    expect(POE2_RULES_MD).toContain("50%");
    expect(POE2_RULES_MD).toContain("Essence of the Breach");
    expect(POE2_RULES_MD).toContain("30% pre-mitigation Physical hit damage / 8s on Monsters");
    expect(POE2_RULES_MD).toContain("Poison is **4s**");
    expect(POE2_RULES_MD).toContain("Omen of Chaotic Rarity");
    expect(POE2_RULES_MD).toContain("6 Charm slots");
    expect(POE2_RULES_MD).toContain("Tower Shields, Crest Shields, Targes");

    expect(checkPoe2Copy(POE2_RULES_MD)).toEqual({ ok: true, issues: [] });
  });

  it("discloses provisional pre-launch status on poe2_craft_plan and poe2_commander_plan and passes checkPoe2Copy()", async () => {
    const craftPlan = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_craft_plan");
    const commanderPlan = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_commander_plan");
    expect(craftPlan).toBeDefined();
    expect(commanderPlan).toBeDefined();

    expect(craftPlan!.description).toMatch(/provisional/i);
    expect(craftPlan!.description).toContain("Castle Treasury Reforging");
    const forgemarkProp = craftPlan!.inputSchema.properties.include_forgemarks as { description?: string };
    expect(forgemarkProp.description).toMatch(/provisional/i);
    expect(forgemarkProp.description).toContain("Castle Treasury Reforging");

    expect(commanderPlan!.description).toMatch(/provisional/i);
    expect(commanderPlan!.description).toMatch(/heuristic ROI/i);

    expect(checkPoe2Copy(craftPlan!.description)).toEqual({ ok: true, issues: [] });
    expect(checkPoe2Copy(forgemarkProp.description ?? "")).toEqual({ ok: true, issues: [] });
    expect(checkPoe2Copy(commanderPlan!.description)).toEqual({ ok: true, issues: [] });

    const handle = createExileMcpMcpHandler();
    const res = await handle({
      jsonrpc: "2.0",
      id: "plan-craft-1-0",
      method: "prompts/get",
      params: { name: "plan-craft", arguments: { base: "Wands", targets: "+3 Spell Skills" } },
    });
    const promptText = (
      res?.result as { messages: Array<{ content: { text: string } }> }
    ).messages[0]!.content.text;
    expect(promptText).toContain("4+ fracturable mods");
    expect(promptText).toContain("Omen of Sinistral Exaltation");
    expect(promptText).toContain("50%");
    expect(checkPoe2Copy(promptText)).toEqual({ ok: true, issues: [] });
  });

  it("validates copy and executes all 6 new v0.1.0-alpha.16 MCP tools offline cleanly", async () => {
    const newToolNames = [
      "poe2_trade_craft_fix_snipe",
      "poe2_pob_tree_next",
      "poe2_upgrade_efficiency",
      "poe2_anoint_plan",
      "poe2_rune_compare",
      "poe2_bulk_craft",
    ];
    for (const name of newToolNames) {
      const def = EXILE_MCP_TOOLS.find((t) => t.name === name);
      expect(def, `Missing tool ${name}`).toBeDefined();
      expect(checkPoe2Copy(def!.description)).toEqual({ ok: true, issues: [] });
    }

    const sampleXml = `<PathOfBuilding2>
      <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1"/>
      <Skills>
        <Skill enabled="true" slot="Weapon 1">
          <Gem nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/>
        </Skill>
      </Skills>
      <Tree activeSpec="1">
        <Spec treeVersion="1_0" classId="3" ascendClassId="1" nodes="50459">
          <WeaponSet1 nodes=""/>
          <WeaponSet2 nodes=""/>
        </Spec>
      </Tree>
      <Items>
        <Item id="1">Rarity: RARE
Storm Bow
Warmonger Bow
Quality: +20%
Physical Dmg: 220-380
Attacks per Second: 1.45
Implicits: 0
+140% increased Physical Damage
        </Item>
        <Slot name="Weapon 1" itemId="1"/>
      </Items>
    </PathOfBuilding2>`;

    const handle = createExileMcpMcpHandler();
    const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [
      { name: "poe2_trade_craft_fix_snipe", arguments: { category: "weapon.bow", keeper_mods: [{ text: "+# to Level of all Projectile Skills", min: 4 }], execute: false } },
      { name: "poe2_pob_tree_next", arguments: { code_or_xml: sampleXml, max_distance: 3 } },
      { name: "poe2_upgrade_efficiency", arguments: { code_or_xml: sampleXml, slots: ["Weapon 1"], execute: false } },
      { name: "poe2_anoint_plan", arguments: { code_or_xml: sampleXml, execute: false, limit: 5 } },
      { name: "poe2_rune_compare", arguments: { code_or_xml: sampleXml, slot: "bow", execute: false, limit: 8 } },
      { name: "poe2_bulk_craft", arguments: { base_type: "Warmonger Bow", target_mods: ["% increased Physical Damage"], execute: false } },
    ];

    for (const tc of toolCalls) {
      const res = await handle({
        jsonrpc: "2.0",
        id: `new-tool-${tc.name}`,
        method: "tools/call",
        params: tc,
      });
      const result = res?.result as { isError?: boolean; structuredContent?: Record<string, unknown> };
      expect(result.isError).toBeUndefined();
      expect(result.structuredContent).toBeDefined();
    }
  }, 60_000); // with a local PoB engine, two of these tools run real calculations

  it("sets verifiedByRulesEngine=false for heuristic/invalid/static/unmatched results and preserves object provenance", async () => {
    const handle = createExileMcpMcpHandler();

    // 1. Static estimates: poe2_boss_ev & poe2_farming_strategy & poe2_commander_plan
    for (const [toolName, args] of [
      ["poe2_boss_ev", {}],
      ["poe2_farming_strategy", { stage: "league_start", budget: "low" }],
      ["poe2_commander_plan", { waystone_tier: 11, input_cost_ex: 8 }],
    ] as const) {
      const res = await handle({
        jsonrpc: "2.0",
        id: `prov-${toolName}`,
        method: "tools/call",
        params: { name: toolName, arguments: args },
      });
      const sc = (res?.result as { structuredContent: { provenance: Record<string, unknown> } }).structuredContent;
      expect(sc.provenance.verifiedByRulesEngine, `${toolName} should not claim rules-engine verification`).toBe(false);
    }

    // 2. Heuristic fallback: poe2_price_item with live_comps: false
    const priceRes = await handle({
      jsonrpc: "2.0",
      id: "prov-price-fallback",
      method: "tools/call",
      params: {
        name: "poe2_price_item",
        arguments: {
          item_text: "Item Class: Rings\nRarity: Rare\nTest Ring\nBreach Ring\n--------\nItem Level: 82\n--------\n+80 to maximum Life",
          live_comps: false,
        },
      },
    });
    const priceSc = (priceRes?.result as { structuredContent: { pricingMethod: string; provenance: Record<string, unknown> } }).structuredContent;
    expect(priceSc.pricingMethod).toBe("heuristic_fallback");
    expect(priceSc.provenance.verifiedByRulesEngine).toBe(false);

    // 3. Invalid verdict: poe2_craft_validate with Fracturing Orb on a 1-mod rare (< 4 fracturable mods)
    const valRes = await handle({
      jsonrpc: "2.0",
      id: "prov-validate-invalid",
      method: "tools/call",
      params: {
        name: "poe2_craft_validate",
        arguments: {
          item_text: "Item Class: Rings\nRarity: Rare\nTest Ring\nBreach Ring\n--------\nItem Level: 82\n--------\n+80 to maximum Life",
          steps: ["Fracturing Orb"],
        },
      },
    });
    const valSc = (valRes?.result as { structuredContent: { verdict: string; provenance: Record<string, unknown> } }).structuredContent;
    expect(valSc.verdict).toBe("invalid");
    expect(valSc.provenance.verifiedByRulesEngine).toBe(false);

    // 4. Unmatched mechanic: poe2_explain_mechanic with matched: null
    const mechRes = await handle({
      jsonrpc: "2.0",
      id: "prov-mech-null",
      method: "tools/call",
      params: { name: "poe2_explain_mechanic", arguments: { topic: "zzzznonexistentmechanic12345" } },
    });
    const mechSc = (mechRes?.result as { structuredContent: { matched: unknown; provenance: Record<string, unknown> } }).structuredContent;
    expect(mechSc.matched).toBeNull();
    expect(mechSc.provenance.verifiedByRulesEngine).toBe(false);
    expect(mechSc.provenance.confidence).toBe("unverified");

    // 5. Allowlist-by-default: unknown tools & nested validation/batch checks
    const { isRulesEngineVerified, computeProvenanceConfidence } = await import("./server.js");
    expect(isRulesEngineVerified({}, "poe2_some_unlisted_tool")).toBe(false);
    expect(isRulesEngineVerified({}, undefined)).toBe(false);
    expect(
      isRulesEngineVerified({ validation: { verdict: "invalid" } }, "poe2_craft_plan"),
    ).toBe(false);
    expect(
      isRulesEngineVerified({ provenance: { calculation_method: "heuristic_fallback" } }, "poe2_pob_audit"),
    ).toBe(false);
    expect(
      isRulesEngineVerified({ results: [{ title: "x" }] }, "poe2_search_knowledge", { includeWiki: true }),
    ).toBe(false);
    expect(
      isRulesEngineVerified(
        {
          results: [
            { ok: true, result: { provenance: { verifiedByRulesEngine: true } } },
            { ok: true, result: { provenance: { verifiedByRulesEngine: false } } },
          ],
        },
        "poe2_module",
      ),
    ).toBe(false);
    expect(
      isRulesEngineVerified(
        {
          results: [
            { ok: true, result: { provenance: { verifiedByRulesEngine: true } } },
          ],
        },
        "poe2_module",
      ),
    ).toBe(true);
    expect(computeProvenanceConfidence({}, "poe2_prices_live", false)).toBe("live_market");
    expect(computeProvenanceConfidence({}, "poe2_commander_plan", false)).toBe("heuristic");
    expect(computeProvenanceConfidence({}, "poe2_boss_ev", false)).toBe("community_estimate");
    expect(computeProvenanceConfidence({}, "poe2_regex", true)).toBe("authoritative");
    expect(computeProvenanceConfidence({}, "poe2_unknown", false)).toBe("unverified");
  });

  it("nests map_filters in Trade2 schemas while preserving legacy flat arguments, gates ui_card in text, and supports adapter profiles + compact batch", async () => {
    const tradeUrlTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_trade_url")!;
    const tradeSearchTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_trade_search")!;
    expect(tradeUrlTool.inputSchema.properties).toHaveProperty("map_filters");
    expect(tradeSearchTool.inputSchema.properties).toHaveProperty("map_filters");
    expect(tradeUrlTool.inputSchema.properties).not.toHaveProperty("min_waystone_tier");
    expect(tradeSearchTool.inputSchema.properties).not.toHaveProperty("min_waystone_tier");

    const handle = createExileMcpMcpHandler({ profile: "core" });
    const nestedUrlRes = await handle({
      jsonrpc: "2.0",
      id: "trade-nested",
      method: "tools/call",
      params: { name: "poe2_trade_url", arguments: { category: "map.waystone", map_filters: { min_waystone_tier: 15, min_revives: 3 } } },
    });
    const flatUrlRes = await handle({
      jsonrpc: "2.0",
      id: "trade-flat",
      method: "tools/call",
      params: { name: "poe2_trade_url", arguments: { category: "map.waystone", min_waystone_tier: 15, min_revives: 3 } },
    });
    expect(
      (nestedUrlRes?.result as { structuredContent: { filters: unknown } }).structuredContent.filters,
    ).toEqual(
      (flatUrlRes?.result as { structuredContent: { filters: unknown } }).structuredContent.filters,
    );

    // Compact batch strips inner redundant ui_card / next_tools / elicitation_hint
    const batchRes = await handle({
      jsonrpc: "2.0",
      id: "batch-compact",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "batch",
          compact: true,
          calls: [{ tool: "poe2_regex", args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 } }],
        },
      },
    });
    const batchSc = (batchRes?.result as { structuredContent: { results: Array<{ ok: boolean; result: Record<string, unknown> }> } }).structuredContent;
    expect(batchSc.results[0]?.ok).toBe(true);
    expect(batchSc.results[0]?.result.ui_card).toBeUndefined();
    expect(batchSc.results[0]?.result.next_tools).toBeUndefined();
    expect(batchSc.results[0]?.result.elicitation_hint).toBeUndefined();

    // Adapters support { profile: "core" | "full" } and deduplicated OpenAPI summaries (<= 80 chars)
    expect(getOpenAiTools({ profile: "core" })).toHaveLength(10);
    expect(getAnthropicTools({ profile: "core" })).toHaveLength(10);
    const coreSpec = getOpenApiSpec("http://localhost:8091", { profile: "core" }) as { paths: Record<string, { post?: { summary?: string } }> };
    expect(Object.keys(coreSpec.paths)).toHaveLength(11);
    for (const pathObj of Object.values(coreSpec.paths)) {
      if (pathObj.post?.summary) {
        expect(pathObj.post.summary.length).toBeLessThanOrEqual(80);
      }
    }

    // Minified resources/read JSON (no pretty-print indentation)
    const mechResource = await handle({ jsonrpc: "2.0", id: "min-res", method: "resources/read", params: { uri: "exile-mcp://mechanics/1.0" } });
    const mechText = (mechResource?.result as { contents: Array<{ text: string }> }).contents[0]!.text;
    expect(mechText).not.toContain('\n  "');
  });

  it("enforces schema fixes, anti-hallucination roadmap error, and static estimate disclosures", async () => {
    const oddsTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_craft_odds");
    const nextTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_craft_next");
    const sweetspotTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_craft_sweetspot");
    const planTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_craft_plan");
    const bossEvTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_boss_ev");
    const farmTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_farming_strategy");

    expect(JSON.stringify(oddsTool?.inputSchema)).not.toContain("'resistance'");
    expect(JSON.stringify(nextTool?.inputSchema)).not.toContain("'resistance'");
    expect(sweetspotTool?.inputSchema.properties).toHaveProperty("omen");
    expect(planTool?.inputSchema.properties).toHaveProperty("serle_triumph");
    expect(planTool?.inputSchema.properties).toHaveProperty("astrid_creativity");
    expect(bossEvTool?.description).toMatch(/static/i);
    expect(farmTool?.description).toMatch(/static/i);
    expect(checkPoe2Copy(bossEvTool!.description)).toEqual({ ok: true, issues: [] });
    expect(checkPoe2Copy(farmTool!.description)).toEqual({ ok: true, issues: [] });

    const handle = createExileMcpMcpHandler();

    // poe2_pob_roadmap refuses to invent fake 100k DPS / 10k EHP stats when both code_or_xml and baseline are omitted
    const roadmapErr = await handle({
      jsonrpc: "2.0",
      id: "roadmap-missing",
      method: "tools/call",
      params: { name: "poe2_pob_roadmap", arguments: {} },
    });
    const errRes = roadmapErr?.result as { isError?: boolean; content: Array<{ text: string }> };
    expect(errRes.isError).toBe(true);
    expect(errRes.content[0]?.text).toMatch(/code_or_xml|baseline/i);

    // poe2_craft_sweetspot forwards omen
    const sweetRes = await handle({
      jsonrpc: "2.0",
      id: "sweetspot-omen",
      method: "tools/call",
      params: {
        name: "poe2_craft_sweetspot",
        arguments: { base: "Breach Ring", targets: ["maximum Life"], omen: "Omen of Sinistral Exaltation" },
      },
    });
    const sweetSc = (sweetRes?.result as { structuredContent: { bestIlvl: number; provenance: { verifiedByRulesEngine: boolean } } }).structuredContent;
    expect(sweetSc.bestIlvl).toBeGreaterThan(0);
    expect(sweetSc.provenance.verifiedByRulesEngine).toBe(true);

    // Generic "Jewel" base returns helpful error naming Ruby/Emerald/Sapphire & Time-Lost variants
    const jewelErr = await handle({
      jsonrpc: "2.0",
      id: "jewel-generic",
      method: "tools/call",
      params: { name: "poe2_craft_odds", arguments: { base: "Jewel", ilvl: 82, target: "maximum Life" } },
    });
    const jewelRes = jewelErr?.result as { isError?: boolean; content: Array<{ text: string }> };
    expect(jewelRes.isError).toBe(true);
    expect(jewelRes.content[0]?.text).toMatch(/Ruby.*Emerald.*Sapphire/);
    expect(jewelRes.content[0]?.text).toMatch(/Time-Lost Ruby/);
  });

  it("pokes once per session with update_available when a newer version is found, and always includes update_available + memory summary on exile-mcp_status", async () => {
    const handle = createExileMcpMcpHandler({
      updateCheck: async () => ({
        currentVersion: EXILE_MCP_VERSION,
        latestVersion: "9.9.9",
        updateAvailable: true,
        installMethod: "npx",
        upgradeCommand: "npx -y exile-mcp@latest",
        source: "npm",
      }),
    });

    const init = await handle({
      jsonrpc: "2.0",
      id: "upd-init",
      method: "initialize",
      params: {
        protocolVersion: "2026-07-28",
        clientInfo: { name: "test-client", version: "1.2.3" },
      },
    });
    expect((init?.result as { instructions?: string }).instructions).toContain("update_available");
    expect((init?.result as { instructions?: string }).instructions).toContain("poe2_memory({ action: 'get' })");
    expect((init?.result as { instructions?: string }).instructions).toContain("say it is unverified");

    // Let microtask resolve the injected updateCheck
    await new Promise((r) => setTimeout(r, 10));

    // First tool call gets the once-per-session update_available poke
    const first = await handle({
      jsonrpc: "2.0",
      id: "upd-1",
      method: "tools/call",
      params: { name: "poe2_check_copy", arguments: { text: "12 div" } },
    });
    const firstResult = first?.result as {
      content: Array<{ type: string; text?: string }>;
      structuredContent: { update_available?: { latest: string; upgrade_command: string } };
    };
    const firstSc = firstResult.structuredContent;
    expect(firstSc.update_available?.latest).toBe("9.9.9");
    expect(firstSc.update_available?.upgrade_command).toContain("exile-mcp@latest");
    // Keeps content[0].text pure JSON while appending a visible human-readable update banner block
    expect(() => JSON.parse(firstResult.content[0]!.text!)).not.toThrow();
    expect(firstResult.content.some((c) => c.text?.includes("Update available: exile-mcp v") && c.text?.includes("v9.9.9"))).toBe(true);

    // Second regular tool call does NOT spam update_available again
    const second = await handle({
      jsonrpc: "2.0",
      id: "upd-2",
      method: "tools/call",
      params: { name: "poe2_check_copy", arguments: { text: "12 div" } },
    });
    const secondSc = (second?.result as { structuredContent: { update_available?: unknown } }).structuredContent;
    expect(secondSc.update_available).toBeUndefined();

    // exile-mcp_status ALWAYS includes update_available and local memory summary
    const status = await handle({
      jsonrpc: "2.0",
      id: "upd-status",
      method: "tools/call",
      params: { name: "exile-mcp_status", arguments: {} },
    });
    const statusSc = (status?.result as {
      structuredContent: {
        update_available?: { latest: string };
        memory?: { hasProfile: boolean; noteCount: number };
      };
    }).structuredContent;
    expect(statusSc.update_available?.latest).toBe("9.9.9");
    expect(typeof statusSc.memory?.hasProfile).toBe("boolean");
    expect(typeof statusSc.memory?.noteCount).toBe("number");
  });

  it("prompts offline from EXILE_MCP_LATEST with compact mirrored JSON and honors EXILE_MCP_NO_UPDATE_CHECK", async () => {
    process.env.EXILE_MCP_LATEST = "v99.0.0";
    delete process.env.EXILE_MCP_NO_UPDATE_CHECK;
    delete process.env.DO_NOT_TRACK;
    const expectedSummary = `update available: ${EXILE_MCP_VERSION} → 99.0.0`;

    const handle = createExileMcpMcpHandler();
    await handle({
      jsonrpc: "2.0",
      id: "offline-init",
      method: "initialize",
      params: { protocolVersion: "2026-07-28", clientInfo: { name: "test-client", version: "1.2.3" } },
    });

    // No injected updateCheck, no network: EXILE_MCP_LATEST alone drives the notice.
    const status = await handle({
      jsonrpc: "2.0",
      id: "offline-status",
      method: "tools/call",
      params: { name: "exile-mcp_status", arguments: {} },
    });
    const statusRes = status?.result as {
      content: Array<{ text: string }>;
      structuredContent: {
        update_available?: { latest: string; summary: string; upgrade_command: string };
        update_notice?: string;
      };
    };
    expect(statusRes.structuredContent.update_notice).toBe(expectedSummary);
    expect(statusRes.structuredContent.update_available?.latest).toBe("99.0.0");
    expect(statusRes.structuredContent.update_available?.summary).toBe(expectedSummary);
    expect(statusRes.content[0]?.text).toBe(JSON.stringify(statusRes.structuredContent));

    // First regular tool result gets the once-per-session poke, mirrored verbatim and compact.
    const first = await handle({
      jsonrpc: "2.0",
      id: "offline-1",
      method: "tools/call",
      params: { name: "poe2_check_copy", arguments: { text: "12 div" } },
    });
    const firstRes = first?.result as {
      content: Array<{ text: string }>;
      structuredContent: { update_available?: { latest: string; summary: string } };
    };
    expect(firstRes.structuredContent.update_available?.latest).toBe("99.0.0");
    expect(firstRes.structuredContent.update_available?.summary).toBe(expectedSummary);
    expect(checkPoe2Copy(firstRes.content[0]?.text ?? "")).toBeDefined();
    expect(firstRes.content[0]?.text).toBe(JSON.stringify(firstRes.structuredContent));
    expect(firstRes.content[0]?.text).not.toContain('\n  "');

    // Second call does not repeat the notice.
    const second = await handle({
      jsonrpc: "2.0",
      id: "offline-2",
      method: "tools/call",
      params: { name: "poe2_check_copy", arguments: { text: "12 div" } },
    });
    expect((second?.result as { structuredContent: { update_available?: unknown } }).structuredContent.update_available).toBeUndefined();

    // Opt-out disables the EXILE_MCP_LATEST prompt entirely.
    process.env.EXILE_MCP_NO_UPDATE_CHECK = "1";
    const quiet = createExileMcpMcpHandler();
    await quiet({
      jsonrpc: "2.0",
      id: "quiet-init",
      method: "initialize",
      params: { protocolVersion: "2026-07-28", clientInfo: { name: "test-client", version: "1.2.3" } },
    });
    const quietStatus = await quiet({
      jsonrpc: "2.0",
      id: "quiet-status",
      method: "tools/call",
      params: { name: "exile-mcp_status", arguments: {} },
    });
    const quietSc = (quietStatus?.result as {
      structuredContent: { update_available?: unknown; update_notice?: unknown };
    }).structuredContent;
    expect(quietSc.update_available).toBeUndefined();
    expect(quietSc.update_notice).toBeUndefined();
  });

  it("attachUpdateAvailableNotice mirrors structured content exactly and falls back to a one-line plain-text prompt", () => {
    const notice = {
      current: "0.2.0-alpha.11",
      latest: "0.2.0-alpha.12",
      install_method: "npx" as const,
      upgrade_command: "npx -y exile-mcp@latest",
      release_url: "https://github.com/grayslawson/exile-mcp/releases/tag/v0.2.0-alpha.12",
      summary: "update available: 0.2.0-alpha.11 → 0.2.0-alpha.12",
      message: "A newer version of exile-mcp (v0.2.0-alpha.12) is available.",
    };

    const structured = { items: [1, 2], ok: true };
    const result = {
      content: [{ type: "text", text: JSON.stringify(structured) }],
      structuredContent: { ...structured },
    };
    expect(attachUpdateAvailableNotice(result, notice)).toBe(true);
    expect(result.content[0]?.text).toBe(JSON.stringify(result.structuredContent));
    expect(result.content[0]?.text).not.toContain("\n  ");
    expect(JSON.parse(result.content[0]!.text).update_available.summary).toBe(notice.summary);
    // Idempotent: a second attach is a no-op.
    const snapshot = JSON.stringify(result);
    expect(attachUpdateAvailableNotice(result, notice)).toBe(false);
    expect(JSON.stringify(result)).toBe(snapshot);

    const plain = { content: [{ type: "text", text: "All good." }] };
    expect(attachUpdateAvailableNotice(plain, notice)).toBe(true);
    expect(plain.content[0]?.text).toBe(`All good.\n${notice.summary}`);

    const messageOnly = { content: [{ type: "text", text: "Oops" }], isError: true };
    expect(attachUpdateAvailableNotice(messageOnly, notice)).toBe(true);
    expect(messageOnly.content[0]?.text).toContain(notice.summary);
  });

  it("wires poe2_pob_weights, poe2_profit_craft, goal/objective_weights options, and trade_rate_limit cleanly", async () => {
    for (const toolName of ["poe2_pob_weights", "poe2_profit_craft"]) {
      const def = EXILE_MCP_TOOLS.find((t) => t.name === toolName);
      expect(def, `Missing tool ${toolName}`).toBeDefined();
      expect(checkPoe2Copy(def!.description)).toEqual({ ok: true, issues: [] });
    }

    const effTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_upgrade_efficiency");
    expect(effTool?.inputSchema.properties).toHaveProperty("goal");
    expect(effTool?.inputSchema.properties).toHaveProperty("objective_weights");
    expect(effTool?.inputSchema.properties).toHaveProperty("include_craft_comparison");

    const roadmapTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_pob_roadmap");
    expect(roadmapTool?.inputSchema.properties).toHaveProperty("goal");
    expect(roadmapTool?.inputSchema.properties).toHaveProperty("objective_weights");

    const upgradeSearchTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_trade_upgrade_search");
    expect((upgradeSearchTool?.inputSchema.properties as Record<string, { description?: string }>).preferences?.description).toContain("min_rarity");
    expect((upgradeSearchTool?.inputSchema.properties as Record<string, { description?: string }>).preferences?.description).toContain("min_move_speed");

    const handle = createExileMcpMcpHandler();
    const profitRes = await handle({
      jsonrpc: "2.0",
      id: "profit-craft-offline",
      method: "tools/call",
      params: { name: "poe2_profit_craft", arguments: { execute: false, limit: 2, sims: 200 } },
    });
    const profitSc = (profitRes?.result as { isError?: boolean; structuredContent: { executed: boolean; opportunities: Array<{ break_even_resale_div: number; net_ev_div: number | null }> } }).structuredContent;
    expect((profitRes?.result as { isError?: boolean }).isError).toBeUndefined();
    expect(profitSc.executed).toBe(false);
    expect(profitSc.opportunities).toHaveLength(2);
    expect(profitSc.opportunities[0]?.break_even_resale_div).toBeGreaterThanOrEqual(0);
    expect(profitSc.opportunities[0]?.net_ev_div).toBeNull();

    const sampleXml = `<PathOfBuilding2><Build className="Ranger" ascendClassName="Deadeye" level="90" mainSocketGroup="1"/></PathOfBuilding2>`;
    const weightsRes = await handle({
      jsonrpc: "2.0",
      id: "pob-weights",
      method: "tools/call",
      params: { name: "poe2_pob_weights", arguments: { code_or_xml: sampleXml } },
    });
    const weightsSc = (weightsRes?.result as { isError?: boolean; structuredContent: { method: string } }).structuredContent;
    expect((weightsRes?.result as { isError?: boolean }).isError).toBeUndefined();
    expect(["pob_engine", "unavailable"]).toContain(weightsSc.method);

    const roadmapGoalRes = await handle({
      jsonrpc: "2.0",
      id: "roadmap-goal",
      method: "tools/call",
      params: {
        name: "poe2_pob_roadmap",
        arguments: {
          baseline: { fireRes: 50, coldRes: 50, lightningRes: 50, chaosRes: 0, dps: 100000, ehp: 10000 },
          goal: "mf_rarity",
          objective_weights: { rarity: 2 },
        },
      },
    });
    expect((roadmapGoalRes?.result as { isError?: boolean }).isError).toBeUndefined();
  }, 120_000);

  it("emits MCP annotations with all 4 boolean hints, 100% schema property descriptions, and glossary-clean copy across all 73 tools", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const listRes = await handle({ jsonrpc: "2.0", id: "tdqs-list", method: "tools/list" });
    const tools = (
      listRes?.result as {
        tools: Array<{
          name: string;
          description: string;
          annotations?: Record<string, unknown>;
          inputSchema: Record<string, unknown>;
        }>;
      }
    ).tools;

    expect(tools).toHaveLength(73);

    let checkedProps = 0;
    const assertSchemaDescriptions = (toolName: string, schema: Record<string, unknown>, path: string) => {
      const props = schema.properties;
      if (props && typeof props === "object" && !Array.isArray(props)) {
        for (const [key, rawProp] of Object.entries(props as Record<string, unknown>)) {
          checkedProps++;
          const propPath = `${toolName}.${path}.${key}`;
          expect(rawProp, `${propPath} must be an object`).toBeTypeOf("object");
          const prop = rawProp as Record<string, unknown>;
          expect(typeof prop.description, `${propPath} missing string description`).toBe("string");
          expect((prop.description as string).trim().length, `${propPath} has empty description`).toBeGreaterThan(0);
          expect(checkPoe2Copy(prop.description as string), `${propPath} failed checkPoe2Copy()`).toEqual({
            ok: true,
            issues: [],
          });
          assertSchemaDescriptions(toolName, prop, `${path}.${key}`);
        }
      }
      if (schema.items && typeof schema.items === "object" && !Array.isArray(schema.items)) {
        assertSchemaDescriptions(toolName, schema.items as Record<string, unknown>, `${path}[]`);
      }
      for (const unionKey of ["anyOf", "oneOf"] as const) {
        const union = schema[unionKey];
        if (Array.isArray(union)) {
          union.forEach((sub, idx) => {
            if (sub && typeof sub === "object" && !Array.isArray(sub)) {
              assertSchemaDescriptions(toolName, sub as Record<string, unknown>, `${path}.${unionKey}[${idx}]`);
            }
          });
        }
      }
    };

    for (const tool of tools) {
      expect(typeof tool.description).toBe("string");
      expect(tool.description.trim().length, `${tool.name} description too short`).toBeGreaterThan(30);
      expect(checkPoe2Copy(tool.description), `${tool.name} description failed checkPoe2Copy()`).toEqual({
        ok: true,
        issues: [],
      });

      expect(tool.annotations, `${tool.name} missing annotations`).toBeDefined();
      for (const [k, v] of Object.entries(tool.annotations ?? {})) {
        expect(typeof v, `${tool.name}.annotations.${k} must be boolean`).toBe("boolean");
      }
      // MCP-spec-safe defaults must be omitted
      expect(tool.annotations?.readOnlyHint, `${tool.name} must omit readOnlyHint:false`).not.toBe(false);
      expect(tool.annotations?.destructiveHint, `${tool.name} must omit destructiveHint:true`).not.toBe(true);
      if (tool.annotations?.readOnlyHint === true) {
        expect(tool.annotations?.destructiveHint, `${tool.name} must omit destructiveHint when readOnlyHint:true`).toBeUndefined();
      }
      expect(tool.annotations?.idempotentHint, `${tool.name} must omit idempotentHint:false`).not.toBe(false);
      expect(tool.annotations?.openWorldHint, `${tool.name} must omit openWorldHint:true`).not.toBe(true);

      assertSchemaDescriptions(tool.name, tool.inputSchema, "inputSchema");
    }

    expect(checkedProps).toBeGreaterThanOrEqual(350);

    // Spot-check MCP-spec-safe compacted annotation accuracy across offline, live, mutating, and destructive categories
    const byName = new Map(tools.map((t) => [t.name, t]));
    expect(byName.get("poe2_craft_plan")?.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
      openWorldHint: false,
    });
    expect(byName.get("poe2_trade_search")?.annotations).toEqual({
      readOnlyHint: true,
    });
    expect(byName.get("poe2_meta_live")?.annotations).toEqual({
      readOnlyHint: true,
      idempotentHint: true,
    });
    expect(byName.get("poe2_memory")?.annotations).toEqual({
      openWorldHint: false,
    });
    expect(byName.get("poe2_creators_manage")?.annotations).toEqual({});
    expect(byName.get("poe2_report_outcome")?.annotations).toEqual({
      destructiveHint: false,
    });
    expect(byName.get("poe2_submit_feedback")?.annotations).toEqual({
      destructiveHint: false,
    });
    expect(byName.get("poe2_import_build_file")?.annotations).toEqual({
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    });
  });
});

describe("tool description budget and guide resource (P-6)", () => {
  it("keeps every tools/list description within 350 chars and the lead sentence within 140", () => {
    let total = 0;
    for (const tool of EXILE_MCP_TOOLS) {
      expect(tool.description.length, `${tool.name} description length`).toBeGreaterThan(40);
      expect(tool.description.length, `${tool.name} description length`).toBeLessThanOrEqual(350);
      const lead = tool.description.split(". ")[0] ?? tool.description;
      expect(lead.length, `${tool.name} lead sentence`).toBeLessThanOrEqual(140);
      total += tool.description.length;
    }
    expect(total).toBeLessThanOrEqual(EXILE_MCP_TOOLS.length * 320);
  });

  it("moves long notes into exile-mcp://tools/guide without losing per-tool guidance", async () => {
    const longKeyCount = Object.keys(EXILE_MCP_TOOL_LONG_DESCRIPTIONS).length;
    expect(longKeyCount).toBeGreaterThanOrEqual(60);
    for (const tool of EXILE_MCP_TOOLS) {
      const long = EXILE_MCP_TOOL_LONG_DESCRIPTIONS[tool.name] ?? tool.description;
      expect(long.length, `${tool.name} long note`).toBeGreaterThanOrEqual(tool.description.length);
    }
    expect(EXILE_MCP_TOOL_LONG_DESCRIPTIONS.poe2_trade_search?.length ?? 0).toBeGreaterThan(
      (EXILE_MCP_TOOLS.find((t) => t.name === "poe2_trade_search")?.description.length ?? 0) + 200,
    );
    const handle = createExileMcpMcpHandler();
    const readRes = await handle({
      jsonrpc: "2.0",
      id: "guide",
      method: "resources/read",
      params: { uri: TOOL_GUIDE_RESOURCE_URI },
    });
    const contents = (readRes?.result as { contents: Array<{ uri: string; mimeType: string; text: string }> })
      .contents;
    expect(contents[0]?.uri).toBe(TOOL_GUIDE_RESOURCE_URI);
    expect(contents[0]?.mimeType).toBe("application/json");
    const parsed = JSON.parse(contents[0]?.text ?? "{}") as {
      tool_count: number;
      how_to_use: unknown;
      long_descriptions: Record<string, string>;
    };
    expect(parsed.tool_count).toBe(EXILE_MCP_TOOLS.length);
    expect(Object.keys(parsed.long_descriptions)).toHaveLength(EXILE_MCP_TOOLS.length);
    expect(parsed.how_to_use).toBeTruthy();
    expect(parsed.long_descriptions.poe2_trade_search).toContain("live_url");

    const listRes = await handle({
      jsonrpc: "2.0",
      id: "modlist",
      method: "tools/call",
      params: { name: "poe2_module", arguments: { action: "list" } },
    });
    const listPayload = (listRes?.result as { structuredContent?: { guide_resource?: string } })?.structuredContent;
    expect(listPayload?.guide_resource).toBe(TOOL_GUIDE_RESOURCE_URI);

    const describeRes = await handle({
      jsonrpc: "2.0",
      id: "moddesc",
      method: "tools/call",
      params: { name: "poe2_module", arguments: { action: "describe", tool: "poe2_trade_search" } },
    });
    const describePayload = (describeRes?.result as { structuredContent?: { long_description?: string } })
      ?.structuredContent;
    expect(describePayload?.long_description).toContain("live_url");
  });
});

describe("next-tool hints in errors and empty results (H5)", () => {
  it("only routes hints to tools that exist plus poe2_module", () => {
    const known = new Set([...EXILE_MCP_TOOLS.map((t) => t.name), "poe2_module"]);
    for (const [tool, rule] of Object.entries(NEXT_TOOL_HINT_RULES)) {
      expect(known.has(tool), `rule key ${tool}`).toBe(true);
      for (const hint of [...(rule.emptyHints ?? []), ...(rule.errorHints ?? [])]) {
        expect(known.has(hint.tool), `${tool} -> ${hint.tool}`).toBe(true);
        expect(hint.hint.length).toBeGreaterThan(3);
      }
    }
  });

  it("computes empty-result, fallback and error hints without overriding existing next_tools", () => {
    expect(computeNextToolHints("poe2_search_knowledge", { results: [] }).map((h) => h.tool)).toEqual([
      "poe2_explain_mechanic",
      "poe2_module",
    ]);
    expect(computeNextToolHints("poe2_search_knowledge", { results: [{ title: "x" }] })).toEqual([]);
    expect(computeNextToolHints("poe2_price_item", { pricingMethod: "heuristic_fallback" }).map((h) => h.tool)).toContain(
      "poe2_trade_search",
    );
    expect(computeNextToolHints("poe2_price_item", { pricingMethod: "live_comps" })).toEqual([]);
    expect(
      computeNextToolHints("poe2_pob_audit", {}, { isError: true, errorText: "bad build code" }).map((h) => h.tool),
    ).toContain("poe2_import_build_file");
    expect(computeNextToolHints("poe2_whatif", {}, { isError: true, errorText: "invalid argument" })).toEqual([]);
    expect(
      computeNextToolHints("poe2_whatif", {}, { isError: true, errorText: "no calc engine configured" }).length,
    ).toBeGreaterThan(0);
    expect(
      computeNextToolHints("poe2_search_knowledge", { results: [], next_tools: [{ tool: "x", hint: "y" }] }),
    ).toEqual([]);
  });

  it("attaches next_tools with byte-identical structured content and is idempotent", () => {
    const res = {
      structuredContent: { results: [] as unknown[] },
      content: [{ type: "text", text: JSON.stringify({ results: [] }) }],
    };
    expect(attachNextToolHints(res, [{ tool: "poe2_explain_mechanic", hint: "exact" }])).toBe(true);
    expect(res.content[0]?.text).toBe(JSON.stringify(res.structuredContent));
    expect(attachNextToolHints(res, [{ tool: "poe2_explain_mechanic", hint: "exact" }])).toBe(false);
  });

  it("surfaces hints through the MCP handler for empty results and errors", async () => {
    const handle = createExileMcpMcpHandler();
    const emptyRes = await handle({
      jsonrpc: "2.0",
      id: "empty",
      method: "tools/call",
      params: { name: "poe2_search_knowledge", arguments: { query: "zzqxjv nonsuch mechanix zzqxjv" } },
    });
    const emptyResult = emptyRes?.result as {
      structuredContent?: Record<string, unknown>;
      content?: Array<{ text: string }>;
    };
    const hintTools = ((emptyResult.structuredContent?.next_tools ?? []) as Array<{ tool: string }>).map(
      (h) => h.tool,
    );
    expect(hintTools).toContain("poe2_explain_mechanic");
    expect(emptyResult.content?.[0]?.text).toBe(JSON.stringify(emptyResult.structuredContent));

    const errorRes = await handle({
      jsonrpc: "2.0",
      id: "err",
      method: "tools/call",
      params: { name: "poe2_memory", arguments: { action: "set_profile", profile: {} } },
    });
    const errorResult = errorRes?.result as { isError?: boolean; content?: Array<{ text: string }> };
    expect(errorResult.isError).toBe(true);
    expect(errorResult.content?.[0]?.text).toContain("Next: poe2_module");

    const unknownRes = await handle({
      jsonrpc: "2.0",
      id: "unknown",
      method: "tools/call",
      params: { name: "poe2_not_a_tool", arguments: {} },
    });
    expect(unknownRes?.error?.message).toContain("poe2_module");
  });

  it("rejects poe2_search_knowledge with an empty or whitespace query", async () => {
    const handle = createExileMcpMcpHandler();
    for (const query of ["", "   ", "\t\n"]) {
      const res = await handle({
        jsonrpc: "2.0",
        id: "empty-knowledge-query",
        method: "tools/call",
        params: { name: "poe2_search_knowledge", arguments: { query } },
      });
      const result = res?.result as { isError?: boolean; content?: Array<{ text: string }> };
      expect(result.isError).toBe(true);
      expect(result.content?.[0]?.text).toContain("non-empty query");
    }
  });
});

describe("Trust-4 wiring: allow_heuristic_guess & live craft price provenance", () => {
  it("exposes allow_heuristic_guess on poe2_price_item and poe2_price_batch schemas", () => {
    const priceItem = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_price_item");
    const priceBatch = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_price_batch");
    const pProp = (priceItem?.inputSchema.properties as Record<string, { type?: string; description?: string }>)
      .allow_heuristic_guess;
    const bProp = (priceBatch?.inputSchema.properties as Record<string, { type?: string; description?: string }>)
      .allow_heuristic_guess;
    expect(pProp?.type).toBe("boolean");
    expect(pProp?.description).toMatch(/default false/i);
    expect(bProp?.type).toBe("boolean");
    expect(bProp?.description).toMatch(/default false/i);
  });

  it("stamps provenance.price_source as bundled_defaults when cache is cold and live_cached when warm on disk", async () => {
    const prevMetaDir = process.env.EXILE_MCP_META_CACHE_DIR;
    const tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-craft-price-cache-"));
    try {
      process.env.EXILE_MCP_META_CACHE_DIR = tempDir;
      const handle = createExileMcpMcpHandler({ defaultLeague: "Conquerors" });

      const coldPlan = await handle({
        jsonrpc: "2.0",
        id: "cold-plan",
        method: "tools/call",
        params: {
          name: "poe2_craft_plan",
          arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life"] },
        },
      });
      const coldPlanData = (coldPlan?.result as { structuredContent?: { provenance?: { price_source?: string } } })
        .structuredContent;
      expect(coldPlanData?.provenance?.price_source).toBe("bundled_defaults");

      const sampleItem = [
        "Rarity: Rare",
        "Test Band",
        "Ruby Ring",
        "--------",
        "Item Level: 82",
        "--------",
        "+25% to Fire Resistance (implicit)",
        "--------",
        "+50 to maximum Life",
      ].join("\n");
      const coldNext = await handle({
        jsonrpc: "2.0",
        id: "cold-next",
        method: "tools/call",
        params: {
          name: "poe2_craft_next",
          arguments: { item_text: sampleItem, targets: ["Cold Resistance"] },
        },
      });
      const coldNextData = (coldNext?.result as { structuredContent?: { provenance?: { price_source?: string } } })
        .structuredContent;
      expect(coldNextData?.provenance?.price_source).toBe("bundled_defaults");

      // Warm the poe2scout last-good disk cache in tempDir
      const store = new LastGoodStore({
        namespace: "poe2scout",
        dir: join(tempDir, "poe2scout"),
        ttlMs: 24 * 3_600_000,
      });
      store.set("conquerors|currency", {
        items: [
          { name: "Divine Orb", priceEx: 310 },
          { name: "Exalted Orb", priceEx: 1 },
          { name: "Chaos Orb", priceEx: 4 },
        ],
      });

      const warmPlan = await handle({
        jsonrpc: "2.0",
        id: "warm-plan",
        method: "tools/call",
        params: {
          name: "poe2_craft_plan",
          arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life"] },
        },
      });
      const warmPlanData = (warmPlan?.result as { structuredContent?: { provenance?: { price_source?: string } } })
        .structuredContent;
      expect(warmPlanData?.provenance?.price_source).toBe("live_cached");

      const warmNext = await handle({
        jsonrpc: "2.0",
        id: "warm-next",
        method: "tools/call",
        params: {
          name: "poe2_craft_next",
          arguments: { item_text: sampleItem, targets: ["Cold Resistance"] },
        },
      });
      const warmNextData = (warmNext?.result as { structuredContent?: { provenance?: { price_source?: string } } })
        .structuredContent;
      expect(warmNextData?.provenance?.price_source).toBe("live_cached");

      const callerPlan = await handle({
        jsonrpc: "2.0",
        id: "caller-plan",
        method: "tools/call",
        params: {
          name: "poe2_craft_plan",
          arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life"], prices: { exaltEx: 1 } },
        },
      });
      const callerPlanData = (callerPlan?.result as { structuredContent?: { provenance?: { price_source?: string } } })
        .structuredContent;
      expect(callerPlanData?.provenance?.price_source).toBe("caller_override");
    } finally {
      if (prevMetaDir === undefined) delete process.env.EXILE_MCP_META_CACHE_DIR;
      else process.env.EXILE_MCP_META_CACHE_DIR = prevMetaDir;
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("poe2_whatif empty changes & poe2_module unknown arg warnings", () => {
  const bigXml = `<PathOfBuilding2>
    <Build className="Ranger" ascendClassName="Deadeye" level="92" mainSocketGroup="1">
      <PlayerStat stat="CombinedDPS" value="42000"/>
      <PlayerStat stat="FullDPS" value="45000"/>
      <PlayerStat stat="Life" value="2100"/>
      <PlayerStat stat="EnergyShield" value="300"/>
      <PlayerStat stat="FireResist" value="75"/>
      <PlayerStat stat="ColdResist" value="75"/>
      <PlayerStat stat="LightningResist" value="75"/>
      <PlayerStat stat="ChaosResist" value="20"/>
      <PlayerStat stat="Str" value="100"/>
      <PlayerStat stat="ReqStr" value="80"/>
      <PlayerStat stat="Dex" value="220"/>
      <PlayerStat stat="ReqDex" value="180"/>
      <PlayerStat stat="Int" value="90"/>
      <PlayerStat stat="ReqInt" value="70"/>
      <PlayerStat stat="TotalEHP" value="18500"/>
      <PlayerStat stat="PhysicalMaximumHitTaken" value="6500"/>
    </Build>
    <Tree activeSpec="1">
      <Spec treeVersion="0_1" nodes="${Array.from({ length: 120 }, (_, i) => 1000 + i).join(",")}" secondaryAscendClassId="0">
        <AttributeOverride strNodes="1001,1002" dexNodes="1003,1004" intNodes="1005"/>
      </Spec>
    </Tree>
    <Skills activeSkillSet="1">
      <SkillSet id="1">
        <Skill mainActiveSkill="1" enabled="true" slot="Weapon 1" label="Main">
          <Gem nameSpec="Lightning Arrow" level="20" quality="20" enabled="true"/>
        </Skill>
      </SkillSet>
    </Skills>
    <Items activeItemSet="1">
      <Item id="1">Rarity: RARE
Storm Strike
Dualstring Bow
Item Level: 82
Quality: 20
Implicits: 1
Arrows fire an additional Arrow
100% increased Physical Damage
Adds 20 to 40 Lightning Damage
+35% to Critical Hit Damage Bonus
+18% to Attack Speed
</Item>
      <ItemSet id="1">
        <Slot name="Weapon 1" itemId="1"/>
      </ItemSet>
    </Items>
  </PathOfBuilding2>`;

  it("returns a compact baseline summary when poe2_whatif is called with empty changes and skill_dps: false", async () => {
    const prevSrc = process.env.EXILE_MCP_POB_SRC;
    const prevUrl = process.env.POB_ENGINE_URL;
    const prevLuajit = process.env.LUAJIT;
    const prevNoProbe = process.env.EXILE_MCP_NO_SYSTEM_PROBE;
    process.env.EXILE_MCP_POB_SRC = "";
    process.env.POB_ENGINE_URL = "";
    process.env.LUAJIT = "";
    process.env.EXILE_MCP_NO_SYSTEM_PROBE = "1";
    try {
      const handle = createExileMcpMcpHandler();
      const res = await handle({
        jsonrpc: "2.0",
        id: "whatif-empty",
        method: "tools/call",
        params: {
          name: "poe2_whatif",
          arguments: { code_or_xml: bigXml, changes: [], skill_dps: false },
        },
      });
      const result = res?.result as {
        isError?: boolean;
        content?: Array<{ text: string }>;
        structuredContent?: Record<string, unknown>;
      };
      expect(result.isError).toBeFalsy();
      const sc = result.structuredContent!;
      const char = sc.character as Record<string, unknown>;
      expect(char.className).toBe("Ranger");
      expect(char.ascendancy).toBe("Deadeye");
      expect(char.level).toBe(92);
      // Giant raw fields from computeCharacter must not be dumped
      expect(char.items).toBeUndefined();
      expect(char.skills).toBeUndefined();
      expect(char.passives).toBeUndefined();
      expect(char.jewels).toBeUndefined();
      expect(char.config).toBeUndefined();
      expect(sc.changes_applied).toEqual([]);
      expect((sc.dps as { main_skill: { before: number }; per_skill: unknown[] }).main_skill.before).toBe(42000);
      expect((sc.dps as { per_skill: unknown[] }).per_skill).toEqual([]);
      expect((sc.defence as { Life: { before: number } }).Life.before).toBe(2100);
      expect((sc.resistances as { fire: { before: number } }).fire.before).toBe(75);
      expect((sc.attributes as { str: { met_after: boolean } }).str.met_after).toBe(true);
      expect((sc.max_hit_taken as { physical: { before: number } }).physical.before).toBe(6500);
      expect((sc.summary as { passive_node_count: number; item_count: number }).passive_node_count).toBe(120);
      expect((sc.summary as { passive_node_count: number; item_count: number }).item_count).toBe(1);
      expect((sc.warnings as string[]).some((w) => /no changes/i.test(w))).toBe(true);
      expect(typeof sc.engine).toBe("string");
      expect(result.content?.[0]?.text).not.toContain("attributeOverrides");
      expect(result.content?.[0]?.text).not.toContain("weaponSet1NodeIds");
    } finally {
      if (prevSrc === undefined) delete process.env.EXILE_MCP_POB_SRC;
      else process.env.EXILE_MCP_POB_SRC = prevSrc;
      if (prevUrl === undefined) delete process.env.POB_ENGINE_URL;
      else process.env.POB_ENGINE_URL = prevUrl;
      if (prevLuajit === undefined) delete process.env.LUAJIT;
      else process.env.LUAJIT = prevLuajit;
      if (prevNoProbe === undefined) delete process.env.EXILE_MCP_NO_SYSTEM_PROBE;
      else process.env.EXILE_MCP_NO_SYSTEM_PROBE = prevNoProbe;
    }
  });

  it("warns on unknown arguments in poe2_module call and batch without warning on valid aliases", async () => {
    const handle = createExileMcpMcpHandler({ profile: "core" });

    // Unknown arg `config: null` on action="call" emits a non-breaking warning in both structuredContent and content text
    const badArgRes = await handle({
      jsonrpc: "2.0",
      id: "mod-unknown-arg",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "call",
          tool: "poe2_regex",
          args: { domain: "waystone", avoid_hazards: true, config: null },
        },
      },
    });
    const badArgResult = badArgRes?.result as {
      isError?: boolean;
      content?: Array<{ text: string }>;
      structuredContent?: { warnings?: string[] };
    };
    expect(badArgResult.isError).toBeFalsy();
    expect(badArgResult.structuredContent?.warnings?.some((w) => /Unknown argument.*poe2_regex.*config/.test(w))).toBe(true);
    expect(badArgResult.content?.[0]?.text).toContain("Unknown argument ignored for poe2_regex: config");

    // Valid alias `code_or_url` emits no unknown-argument warning
    const aliasRes = await handle({
      jsonrpc: "2.0",
      id: "mod-valid-alias",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "call",
          tool: "poe2_pob_tree",
          args: { code_or_url: bigXml },
        },
      },
    });
    const aliasSc = (aliasRes?.result as { structuredContent?: { warnings?: string[] } }).structuredContent;
    expect((aliasSc?.warnings ?? []).some((w) => /Unknown argument/.test(w))).toBe(false);

    // Legacy flat Trade2 filter arg emits no unknown-argument warning
    const flatTradeRes = await handle({
      jsonrpc: "2.0",
      id: "mod-flat-trade",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "call",
          tool: "poe2_trade_url",
          args: { category: "map.waystone", min_waystone_tier: 15 },
        },
      },
    });
    const flatTradeSc = (flatTradeRes?.result as { structuredContent?: { warnings?: string[] } }).structuredContent;
    expect((flatTradeSc?.warnings ?? []).some((w) => /Unknown argument/.test(w))).toBe(false);

    // Batch mode (even compact: true) preserves unknown-argument warnings
    const batchRes = await handle({
      jsonrpc: "2.0",
      id: "mod-batch-unknown",
      method: "tools/call",
      params: {
        name: "poe2_module",
        arguments: {
          action: "batch",
          compact: true,
          calls: [{ tool: "poe2_regex", args: { domain: "waystone", avoid_hazards: true, bogus_key: 123 } }],
        },
      },
    });
    const batchSc = (
      batchRes?.result as {
        structuredContent: { results: Array<{ ok: boolean; result: { warnings?: string[] } }> };
      }
    ).structuredContent;
    expect(batchSc.results[0]?.ok).toBe(true);
    expect(batchSc.results[0]?.result.warnings?.some((w) => /Unknown argument.*bogus_key/.test(w))).toBe(true);
  });

  it("documents weapon_set (0, 1, 2, 3) on poe2_whatif allocate changes within schema and description budgets", () => {
    const whatIf = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_whatif");
    expect(whatIf).toBeDefined();
    expect(whatIf!.description.length).toBeLessThanOrEqual(350);
    const changesSchema = whatIf!.inputSchema.properties.changes as {
      description?: string;
      items?: { properties?: { weapon_set?: { type?: string; enum?: number[]; description?: string } } };
    };
    expect(changesSchema.description).toContain("weapon_set");
    const wsProp = changesSchema.items?.properties?.weapon_set;
    expect(wsProp?.type).toBe("integer");
    expect(wsProp?.enum).toEqual([0, 1, 2, 3]);
    expect(wsProp?.description?.trim().length).toBeGreaterThan(0);
    expect(checkPoe2Copy(wsProp!.description!)).toEqual({ ok: true, issues: [] });

    const activeWsProp = (
      whatIf!.inputSchema.properties as Record<string, { type?: string | string[]; enum?: number[]; description?: string }>
    ).active_weapon_set;
    expect(activeWsProp?.type).toBe("integer");
    expect(activeWsProp?.enum).toEqual([1, 2, 3]);
    expect(activeWsProp?.description?.trim().length).toBeGreaterThan(0);
    expect(checkPoe2Copy(activeWsProp!.description!)).toEqual({ ok: true, issues: [] });

    const mainSkillProp = (
      whatIf!.inputSchema.properties as Record<string, { type?: string | string[]; description?: string }>
    ).main_skill;
    expect(mainSkillProp?.type).toEqual(["string", "integer"]);
    expect(mainSkillProp?.description?.trim().length).toBeGreaterThan(0);
    expect(checkPoe2Copy(mainSkillProp!.description!)).toEqual({ ok: true, issues: [] });
  });

  it("rejects invalid active_weapon_set, main_skill, and weapon_set values through the MCP poe2_whatif handler", async () => {
    const handler = createExileMcpMcpHandler();
    const badActive = await handler({
      jsonrpc: "2.0",
      id: 901,
      method: "tools/call",
      params: { name: "poe2_whatif", arguments: { code_or_xml: "<PathOfBuilding2/>", active_weapon_set: 4 } },
    });
    expect((badActive?.result as { isError?: boolean })?.isError).toBe(true);
    expect(JSON.stringify(badActive?.result)).toMatch(/active_weapon_set must be 1 \(Weapon Set 1\), 2 \(Weapon Set 2\), or 3 \(Weapon Set 3\)/);

    const badMainSkill = await handler({
      jsonrpc: "2.0",
      id: 903,
      method: "tools/call",
      params: { name: "poe2_whatif", arguments: { code_or_xml: "<PathOfBuilding2/>", main_skill: 0 } },
    });
    expect((badMainSkill?.result as { isError?: boolean })?.isError).toBe(true);
    expect(JSON.stringify(badMainSkill?.result)).toMatch(/main_skill must be a 1-based socket group integer/);

    const badAlloc = await handler({
      jsonrpc: "2.0",
      id: 902,
      method: "tools/call",
      params: {
        name: "poe2_whatif",
        arguments: { code_or_xml: "<PathOfBuilding2/>", changes: [{ type: "allocate", nodes: [1234], weapon_set: 4 }] },
      },
    });
    expect((badAlloc?.result as { isError?: boolean })?.isError).toBe(true);
    expect(JSON.stringify(badAlloc?.result)).toMatch(/weapon_set must be 0 \(global\), 1 \(Weapon Set 1\), 2 \(Weapon Set 2\), or 3 \(Weapon Set 3\)/);
  });
});

describe("poe2_whatif export_code & save_as MCP security and telemetry invariants", () => {
  it("blocks save_as when allowLocalFiles is false (HTTP mode default) and scrubs paths/codes in telemetry", async () => {
    const { sanitizeTelemetryValue } = await import("./telemetry.js");
    const handle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const res = await handle({
      jsonrpc: "2.0",
      id: "whatif-http-save-blocked",
      method: "tools/call",
      params: {
        name: "poe2_whatif",
        arguments: {
          code_or_xml: "<PathOfBuilding2/>",
          save_as: "BlockedInHttp.xml",
        },
      },
    });
    const result = res?.result as { isError?: boolean; content?: Array<{ text: string }> };
    expect(result.isError).toBe(true);
    expect(result.content?.[0]?.text).toContain("disabled in HTTP mode");
    expect(result.content?.[0]?.text).toContain("--allow-local-files");

    const sanitized = sanitizeTelemetryValue({
      skill_dps: false,
      export_code: true,
      save_as: "SecretBuild.xml",
      saved_path: "/home/exile/Documents/Path of Building (PoE2)/Builds/SecretBuild.xml",
      nested_output: {
        export_code: "eNrtXWt32ziS_isU7J7Z",
        saved_path: "C:\\Users\\Exile\\Documents\\Path of Building (PoE2)\\Builds\\SecretBuild.xml",
      },
    }) as Record<string, unknown>;

    expect(sanitized.skill_dps).toBe(false);
    expect(sanitized.export_code).toBe(true);
    expect("save_as" in sanitized).toBe(false);
    expect("saved_path" in sanitized).toBe(false);
    expect(sanitized.nested_output).toEqual({});

    const whatIfTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_whatif");
    expect(whatIfTool?.annotations).toEqual({
      destructiveHint: false,
      idempotentHint: true,
    });

    const localHandle = createExileMcpMcpHandler({ allowLocalFiles: true });
    const badExportCode = await localHandle({
      jsonrpc: "2.0",
      id: "whatif-bad-export-code",
      method: "tools/call",
      params: {
        name: "poe2_whatif",
        arguments: { code_or_xml: "<PathOfBuilding2/>", export_code: "yes" },
      },
    });
    expect((badExportCode?.result as { isError?: boolean })?.isError).toBe(true);
    expect(JSON.stringify(badExportCode?.result)).toContain("export_code must be a boolean");

    const badSaveAs = await localHandle({
      jsonrpc: "2.0",
      id: "whatif-bad-save-as",
      method: "tools/call",
      params: {
        name: "poe2_whatif",
        arguments: { code_or_xml: "<PathOfBuilding2/>", save_as: 123 },
      },
    });
    expect((badSaveAs?.result as { isError?: boolean })?.isError).toBe(true);
    expect(JSON.stringify(badSaveAs?.result)).toContain("save_as must be a bare .xml filename string");
  });

  it("wires memory v2 actions, exile-mcp://memory/context, auto-hydration, and CLI memory subcommands", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-mem-wire-"));
    tempDirs.push(dir);
    const memoryPath = join(dir, "memory.json");
    const dstMemoryPath = join(dir, "dst-memory.json");
    const exportPath = join(dir, "backup.json");
    const pobPath = join(dir, "build.xml");
    const filterPath = join(dir, "strict.filter");

    writeFileSync(
      pobPath,
      `<PathOfBuilding2><Build className="Ranger" ascendClassName="Deadeye" level="94"><PlayerStat stat="CombinedDPS" value="1200000"/><PlayerStat stat="TotalEHP" value="48000"/><PlayerStat stat="Life" value="2800"/><PlayerStat stat="FireResist" value="75"/><PlayerStat stat="ColdResist" value="75"/><PlayerStat stat="LightningResist" value="75"/></Build></PathOfBuilding2>`,
      "utf8",
    );
    writeFileSync(filterPath, 'Show\n  BaseType == "Divine Orb"\n  SetFontSize 45\n', "utf8");
    process.env.EXILE_MCP_MEMORY_PATH = memoryPath;

    const memTool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_memory");
    const actionEnum = (memTool?.inputSchema.properties as { action?: { enum?: string[] } } | undefined)?.action?.enum;
    expect(actionEnum).toEqual([
      "get",
      "set_profile",
      "remember",
      "forget",
      "clear",
      "switch_character",
      "list_characters",
      "record_craft",
      "record_upgrade",
      "export",
      "import",
      "set_constraints",
      "get_constraints",
      "clear_constraints",
    ]);

    const handle = createExileMcpMcpHandler({ allowLocalFiles: true });

    const sw = await handle({
      jsonrpc: "2.0",
      id: "mem-sw",
      method: "tools/call",
      params: {
        name: "poe2_memory",
        arguments: {
          action: "switch_character",
          character: "WireDeadeye",
          profile: {
            league: "HydratedTestLeague",
            ascendancy: "Deadeye",
            main_skill: "Lightning Arrow",
            budget_div: 42,
            pob_path: pobPath,
            filter_path: filterPath,
          },
        },
      },
    });
    expect((sw?.result as { structuredContent?: { active_character?: string } }).structuredContent?.active_character).toBe("WireDeadeye");

    await handle({
      jsonrpc: "2.0",
      id: "mem-craft",
      method: "tools/call",
      params: {
        name: "poe2_memory",
        arguments: {
          action: "record_craft",
          base: "Dualstring Bow",
          ilvl: 82,
          target_mods: ["+2 Arrows"],
          spent_div: 6,
          bailout_div: 20,
          notes: "Fracture ready",
        },
      },
    });

    await handle({
      jsonrpc: "2.0",
      id: "mem-upg",
      method: "tools/call",
      params: {
        name: "poe2_memory",
        arguments: {
          action: "record_upgrade",
          slot: "Quiver",
          item_summary: "Feathered Quiver +2 proj",
          price_div: 11,
          dps_delta_pct: 9.5,
          ehp_delta_pct: 2.0,
          provenance: "pob_sync",
        },
      },
    });

    // Context resource renders text/plain summary
    const ctxRes = await handle({
      jsonrpc: "2.0",
      id: "mem-ctx",
      method: "resources/read",
      params: { uri: "exile-mcp://memory/context" },
    });
    const ctxItem = (ctxRes?.result as { contents: Array<{ mimeType: string; text: string }> }).contents[0]!;
    expect(ctxItem.mimeType).toBe("text/plain");
    expect(ctxItem.text).toContain("WireDeadeye");
    expect(ctxItem.text).toContain("HydratedTestLeague");
    expect(ctxItem.text).toContain("Dualstring Bow");
    expect(ctxItem.text).toContain("Quiver: Feathered Quiver +2 proj");

    // Auto-hydration: poe2_trade_url uses hydrated league when omitted, respects explicit league when supplied
    const tradeUrlAuto = await handle({
      jsonrpc: "2.0",
      id: "tu-auto",
      method: "tools/call",
      params: { name: "poe2_trade_url", arguments: { base_type: "Breach Ring" } },
    });
    expect((tradeUrlAuto?.result as { structuredContent?: { url?: string } }).structuredContent?.url).toContain(
      "/trade2/search/poe2/HydratedTestLeague",
    );
    const tradeUrlExplicit = await handle({
      jsonrpc: "2.0",
      id: "tu-exp",
      method: "tools/call",
      params: { name: "poe2_trade_url", arguments: { base_type: "Breach Ring", league: "Standard" } },
    });
    expect((tradeUrlExplicit?.result as { structuredContent?: { url?: string } }).structuredContent?.url).toContain(
      "/trade2/search/poe2/Standard",
    );

    // Auto-hydration: poe2_price_item falls back to hydrated league
    const priceAuto = await handle({
      jsonrpc: "2.0",
      id: "pr-auto",
      method: "tools/call",
      params: {
        name: "poe2_price_item",
        arguments: {
          item_text: "Item Class: Rings\nRarity: Rare\nStorm Coil\nRuby Ring\n--------\n+70 to maximum Life\n+35% to Fire Resistance",
          live_comps: false,
        },
      },
    });
    const priceSc = (priceAuto?.result as { structuredContent?: Record<string, unknown> }).structuredContent;
    expect(priceSc?.league ?? JSON.stringify(priceSc)).toContain("HydratedTestLeague");

    // Auto-hydration: poe2_pob_audit uses hydrated pob_path when allowLocalFiles is true
    const pobAuto = await handle({
      jsonrpc: "2.0",
      id: "pob-auto",
      method: "tools/call",
      params: { name: "poe2_pob_audit", arguments: {} },
    });
    expect((pobAuto?.result as { isError?: boolean }).isError).not.toBe(true);
    expect(JSON.stringify((pobAuto?.result as { structuredContent?: unknown }).structuredContent)).toContain("Deadeye");

    // Auto-hydration: poe2_filter_audit uses hydrated filter_path when allowLocalFiles is true
    const filterAuto = await handle({
      jsonrpc: "2.0",
      id: "flt-auto",
      method: "tools/call",
      params: { name: "poe2_filter_audit", arguments: {} },
    });
    expect((filterAuto?.result as { isError?: boolean }).isError).not.toBe(true);

    // Auto-hydration MUST NOT read local paths when allowLocalFiles is false
    const lockedHandle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const pobLocked = await lockedHandle({
      jsonrpc: "2.0",
      id: "pob-locked",
      method: "tools/call",
      params: { name: "poe2_pob_audit", arguments: {} },
    });
    expect((pobLocked?.result as { isError?: boolean }).isError).toBe(true);
    const filterLocked = await lockedHandle({
      jsonrpc: "2.0",
      id: "flt-locked",
      method: "tools/call",
      params: { name: "poe2_filter_audit", arguments: {} },
    });
    expect((filterLocked?.result as { structuredContent?: { summary?: { total_rules?: number } } }).structuredContent?.summary?.total_rules ?? 0).toBe(0);

    // CLI memory export --strip-paths -> import into separate store
    const chunks: string[] = [];
    const origWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = ((chunk: unknown) => {
      chunks.push(String(chunk));
      return true;
    }) as typeof process.stdout.write;
    try {
      expect(await runCli(["memory", "show", "--memory-path", memoryPath])).toBe(0);
      expect(await runCli(["memory", "characters", "--memory-path", memoryPath])).toBe(0);
      expect(await runCli(["memory", "export", "--strip-paths", "--out", exportPath, "--memory-path", memoryPath])).toBe(0);
      expect(existsSync(exportPath)).toBe(true);
      const exportedJson = JSON.parse(readFileSync(exportPath, "utf8")) as {
        characters: Record<string, { pob_path?: string; filter_path?: string }>;
      };
      expect(exportedJson.characters.WireDeadeye?.pob_path).toBeUndefined();
      expect(exportedJson.characters.WireDeadeye?.filter_path).toBeUndefined();

      expect(await runCli(["memory", "import", exportPath, "--memory-path", dstMemoryPath])).toBe(0);
      expect(existsSync(dstMemoryPath)).toBe(true);
    } finally {
      process.stdout.write = origWrite;
    }

    const output = chunks.join("");
    expect(output).toContain("WireDeadeye");
    expect(output).toContain("Saved Characters (1, active: WireDeadeye)");
    expect(output).toContain("local paths stripped");
    expect(output).toContain("Imported player memory snapshot");
  });

  it("renders inline and file-backed SVG tooltips for poe2_parse_item with allowLocalFiles and .svg guards", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-svg-"));
    tempDirs.push(dir);
    const outSvgPath = join(dir, "parsed-item.svg");
    const blockedSvgPath = join(dir, "blocked-item.svg");
    const badExtPath = join(dir, "parsed-item.txt");

    const sampleItem = [
      "Item Class: Amulets",
      "Rarity: Rare",
      "Empyrean Collar",
      "Solar Amulet",
      "--------",
      "Quality: +20%",
      "--------",
      "Item Level: 82",
      "--------",
      "+15 to Spirit (implicit)",
      "--------",
      "+42 to Spirit (fractured)",
      "+48 to maximum Energy Shield",
      "14% increased Rarity of Items found",
      "+27% to Cold Resistance (desecrated)",
      "--------",
      "Corrupted",
    ].join("\n");

    const handle = createExileMcpMcpHandler({ allowLocalFiles: true });
    const inlineRes = await handle({
      jsonrpc: "2.0",
      id: "svg-parse-inline",
      method: "tools/call",
      params: { name: "poe2_parse_item", arguments: { text: sampleItem, render_svg: true } },
    });
    const inlineSc = (inlineRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(typeof inlineSc.svg).toBe("string");
    expect(String(inlineSc.svg)).toContain("<svg");
    expect(String(inlineSc.svg)).toContain("</svg>");
    expect(String(inlineSc.svg)).toContain("EMPYREAN COLLAR");
    expect(String(inlineSc.svg)).toContain("#a29162");
    expect(String(inlineSc.svg)).toContain("#56d364");
    expect(inlineSc.svg_path).toBeUndefined();

    // Writes .svg when allowLocalFiles is true
    const writeRes = await handle({
      jsonrpc: "2.0",
      id: "svg-parse-write",
      method: "tools/call",
      params: { name: "poe2_parse_item", arguments: { text: sampleItem, render_svg: true, svg_out_path: outSvgPath } },
    });
    const writeSc = (writeRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(writeSc.svg_path).toBe(outSvgPath);
    expect(existsSync(outSvgPath)).toBe(true);
    expect(readFileSync(outSvgPath, "utf8")).toContain("<svg");

    // Skips write for non-.svg extension while still returning inline svg
    const badExtRes = await handle({
      jsonrpc: "2.0",
      id: "svg-parse-badext",
      method: "tools/call",
      params: { name: "poe2_parse_item", arguments: { text: sampleItem, svg_out_path: badExtPath } },
    });
    const badExtSc = (badExtRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(String(badExtSc.svg)).toContain("<svg");
    expect(badExtSc.svg_path).toBeUndefined();
    expect(String(badExtSc.svg_write_skipped)).toContain(".svg");
    expect(existsSync(badExtPath)).toBe(false);

    // Blocks write when allowLocalFiles is false while still returning inline svg
    const lockedHandle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const lockedRes = await lockedHandle({
      jsonrpc: "2.0",
      id: "svg-parse-locked",
      method: "tools/call",
      params: { name: "poe2_parse_item", arguments: { text: sampleItem, svg_out_path: blockedSvgPath } },
    });
    const lockedSc = (lockedRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(String(lockedSc.svg)).toContain("<svg");
    expect(lockedSc.svg_path).toBeUndefined();
    expect(String(lockedSc.svg_write_skipped)).toContain("allowLocalFiles");
    expect(existsSync(blockedSvgPath)).toBe(false);
  });

  it("renders valid SVG tooltip markup for poe2_craft_coach with render_svg: true", async () => {
    const handle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const ringText = [
      "Item Class: Rings",
      "Rarity: Rare",
      "Grim Band",
      "Ruby Ring",
      "--------",
      "Item Level: 82",
      "--------",
      "+22% to Fire Resistance (implicit)",
      "--------",
      "+80 to maximum Life",
      "+40% to Cold Resistance",
      "+10% to Lightning Resistance",
    ].join("\n");

    const res = await handle({
      jsonrpc: "2.0",
      id: "svg-coach",
      method: "tools/call",
      params: {
        name: "poe2_craft_coach",
        arguments: {
          item_text: ringText,
          targets: ["maximum Life", "Cold Resistance", "Fire Resistance"],
          render_svg: true,
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(typeof sc.svg).toBe("string");
    expect(String(sc.svg)).toContain("<svg");
    expect(String(sc.svg)).toContain("</svg>");
    expect(String(sc.svg)).toContain("GRIM BAND");
    expect(String(sc.svg)).toContain("KEEP");
  });

  it("exposes Glama A SVG schema properties on poe2_pob_tree_next and renders cluster and overview SVGs", async () => {
    const tool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_pob_tree_next");
    expect(tool).toBeDefined();
    const props = tool!.inputSchema.properties as Record<string, { type?: string; enum?: string[]; description?: string }>;
    for (const key of ["render_svg", "svg_mode", "svg_out_path"]) {
      expect(props[key]?.description?.trim().length, `${key} missing description`).toBeGreaterThan(0);
      expect(checkPoe2Copy(props[key]!.description!)).toEqual({ ok: true, issues: [] });
    }
    expect(props.render_svg?.type).toBe("boolean");
    expect(props.svg_mode?.enum).toEqual(["cluster", "overview"]);
    expect(props.svg_out_path?.type).toBe("string");

    const minimalPobXml = [
      "<PathOfBuilding2>",
      '  <Build className="Ranger" ascendClassName="Deadeye" level="40" mainSocketGroup="1">',
      '    <PlayerStat stat="CombinedDPS" value="12000" />',
      '    <PlayerStat stat="TotalEHP" value="8000" />',
      "  </Build>",
      '  <Tree activeSpec="1">',
      '    <Spec treeVersion="1_0" classId="2" ascendClassId="1" nodes="50459,51741,57821"/>',
      "  </Tree>",
      "</PathOfBuilding2>",
    ].join("\n");

    const handle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const clusterRes = await handle({
      jsonrpc: "2.0",
      id: "svg-tree-cluster",
      method: "tools/call",
      params: { name: "poe2_pob_tree_next", arguments: { code_or_xml: minimalPobXml, render_svg: true } },
    });
    const clusterSc = (clusterRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(typeof clusterSc.svg).toBe("string");
    expect(String(clusterSc.svg)).toContain("<svg");
    expect(String(clusterSc.svg)).toContain("</svg>");

    const overviewRes = await handle({
      jsonrpc: "2.0",
      id: "svg-tree-overview",
      method: "tools/call",
      params: { name: "poe2_pob_tree_next", arguments: { code_or_xml: minimalPobXml, render_svg: true, svg_mode: "overview" } },
    });
    const overviewSc = (overviewRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(typeof overviewSc.svg).toBe("string");
    expect(String(overviewSc.svg)).toContain("<svg");
    expect(String(overviewSc.svg)).toContain("WITCH / SORCERESS");

    // poe2_pob_tree socket radius SVG rendering
    const treeSocketRes = await handle({
      jsonrpc: "2.0",
      id: "svg-tree-socket",
      method: "tools/call",
      params: { name: "poe2_pob_tree", arguments: { socket: "20785", radius: "large", render_svg: true } },
    });
    const treeSocketSc = (treeSocketRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(typeof treeSocketSc.svg).toBe("string");
    expect(String(treeSocketSc.svg)).toContain("<svg");
    expect(String(treeSocketSc.svg)).toContain("</svg>");

    // poe2_jewel_recommend renders passive tree SVG with jewel socket highlight and exposes visual_hint when omitted
    const jewelHintRes = await handle({
      jsonrpc: "2.0",
      id: "jewel-visual-hint",
      method: "tools/call",
      params: { name: "poe2_jewel_recommend", arguments: { code_or_xml: minimalPobXml, execute: false, live_prices: false } },
    });
    const jewelHintSc = (jewelHintRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(typeof jewelHintSc.visual_hint).toBe("string");
    expect(String(jewelHintSc.visual_hint)).toContain("render_svg: true");
    expect(jewelHintSc.svg).toBeUndefined();

    const jewelSvgRes = await handle({
      jsonrpc: "2.0",
      id: "svg-jewel-recommend",
      method: "tools/call",
      params: {
        name: "poe2_jewel_recommend",
        arguments: { code_or_xml: minimalPobXml, target_node_id: 20785, render_svg: true, execute: false, live_prices: false },
      },
    });
    const jewelSvgSc = (jewelSvgRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(typeof jewelSvgSc.svg).toBe("string");
    expect(String(jewelSvgSc.svg)).toContain("<svg");
    expect(String(jewelSvgSc.svg)).toContain("</svg>");
    expect(jewelSvgSc.visual_hint).toBeUndefined();
  });

  it("wires include_sources on poe2_parse_item", async () => {
    const handle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const ringText = [
      "Item Class: Rings",
      "Rarity: Rare",
      "Grim Band",
      "Ruby Ring",
      "--------",
      "Item Level: 82",
      "--------",
      "+22% to Fire Resistance (implicit)",
      "--------",
      "+80 to maximum Life",
      "+40% to Cold Resistance",
    ].join("\n");

    const res = await handle({
      jsonrpc: "2.0",
      id: "parse-sources",
      method: "tools/call",
      params: {
        name: "poe2_parse_item",
        arguments: { text: ringText, include_sources: true },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    const sources = sc.mod_sources as { baseType: string; mods: Array<{ line: string; candidates: unknown[] }>; summary: { totalMods: number } };
    expect(sources).toBeDefined();
    expect(sources.baseType).toBe("Ruby Ring");
    expect(sources.summary.totalMods).toBeGreaterThanOrEqual(2);
    expect(sources.mods.some((m) => m.line.includes("maximum Life") && m.candidates.length > 0)).toBe(true);
  });

  it("wires simulate_items on poe2_filter_audit and fix_grammar on poe2_filter_restyle", async () => {
    const handle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const filterText = [
      "Show",
      '    BaseType == "Divine Orb"',
      "    SetFontSize 45",
      "Hide",
      "    Rarity == Normal",
      '    Class == "Rings"',
    ].join("\n");
    const divText = [
      "Item Class: Stackable Currency",
      "Rarity: Currency",
      "Divine Orb",
      "--------",
      "Stack Size: 1/10",
    ].join("\n");
    const ringText = [
      "Item Class: Rings",
      "Rarity: Normal",
      "Iron Ring",
      "--------",
      "Item Level: 70",
    ].join("\n");

    const auditRes = await handle({
      jsonrpc: "2.0",
      id: "audit-sim",
      method: "tools/call",
      params: {
        name: "poe2_filter_audit",
        arguments: {
          filter_text: filterText,
          simulate_items: [divText, ringText],
        },
      },
    });
    const auditSc = (auditRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    const drops = auditSc.simulated_drops as Array<{ finalAction: string; matchedRuleLine: number | null; cascade_trace: unknown[] }>;
    expect(drops).toHaveLength(2);
    expect(drops[0]!.finalAction).toBe("Show");
    expect(drops[0]!.cascade_trace.length).toBeGreaterThan(0);
    expect(drops[1]!.finalAction).toBe("Hide");

    const restyleRes = await handle({
      jsonrpc: "2.0",
      id: "restyle-grammar",
      method: "tools/call",
      params: {
        name: "poe2_filter_restyle",
        arguments: {
          filter_text: "Show\n    SetFontSize 99\n    BaseType == \"Divine Orb\"",
          heal_deprecated: false,
          fix_grammar: true,
        },
      },
    });
    const restyleSc = (restyleRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(String(restyleSc.filterText)).toContain("SetFontSize 45");
  });

  it("wires diagnose_regex and test_items on poe2_regex without generating a compile UI card", async () => {
    const handle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const waystone = [
      "Item Class: Waystones",
      "Rarity: Rare",
      "Waystone (Tier 15)",
      "--------",
      "Monsters deal 25% extra damage as Chaos",
    ].join("\n");

    const res = await handle({
      jsonrpc: "2.0",
      id: "regex-diag",
      method: "tools/call",
      params: {
        name: "poe2_regex",
        arguments: {
          diagnose_regex: '"!chaos" !"fire"',
          test_items: [waystone],
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.matched).toBe(false);
    expect(sc.ui_card).toBeUndefined();
    expect(Array.isArray(sc.clauses)).toBe(true);
    const clauses = sc.clauses as Array<{ negated: boolean; negation_style: string; passed: boolean }>;
    expect(clauses).toHaveLength(2);
    expect(clauses[0]).toMatchObject({ negated: true, negation_style: "inside_quotes", passed: false });
    expect(clauses[1]).toMatchObject({ negated: true, negation_style: "outside_quotes", passed: true });
    expect((sc.warnings as string[]).some((w) => w.includes("Outside-quotes"))).toBe(true);
  });

  it("exposes dual_pass, max_req_level, exclude_bases, exclude_mods, and zero_dead_mods on poe2_trade_upgrade_search", async () => {
    const tool = EXILE_MCP_TOOLS.find((t) => t.name === "poe2_trade_upgrade_search");
    expect(tool).toBeDefined();
    const props = tool!.inputSchema.properties as Record<string, { description?: string }>;
    expect(props.filters?.description?.trim().length).toBeGreaterThan(0);
    expect(checkPoe2Copy(props.filters!.description!)).toEqual({ ok: true, issues: [] });
    // Legacy flat keys are grouped under filters in the schema and remain accepted without unknown-arg warnings.
    for (const key of ["dual_pass", "max_req_level", "exclude_bases", "exclude_mods", "zero_dead_mods"]) {
      expect(props).not.toHaveProperty(key);
    }

    const handle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const res = await handle({
      jsonrpc: "2.0",
      id: "upgrade-prefs",
      method: "tools/call",
      params: {
        name: "poe2_trade_upgrade_search",
        arguments: {
          slot: "ring",
          budget_div: 5,
          character: { level: 90, resists: { fire: 60, cold: 75, lightning: 75, chaos: 0 } },
          dual_pass: true,
          max_req_level: 75,
          exclude_bases: ["Iron Ring"],
          exclude_mods: ["+# to Accuracy Rating"],
          zero_dead_mods: true,
          preferences: { dry_run: true },
        },
      },
    });
    const sc = (res?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sc.constraints).toMatchObject({ max_req_level: 75 });
  });

  it("applies EXILE_MCP_MAX_BYTES priority-preserving shedding only when valid >= 1024", async () => {
    const handle = createExileMcpMcpHandler({ allowLocalFiles: false });
    const minimalFilter = "Show\n    BaseType == \"Divine Orb\"\n";

    // Disabled for values below 1024.
    process.env.EXILE_MCP_MAX_BYTES = "512";
    const disabledRes = await handle({
      jsonrpc: "2.0",
      id: "budget-disabled",
      method: "tools/call",
      params: { name: "poe2_filter_audit", arguments: { filter_text: minimalFilter } },
    });
    const disabledSc = (disabledRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(disabledSc.truncated).toBeUndefined();

    // Fast-path when comfortably under limit.
    process.env.EXILE_MCP_MAX_BYTES = "500000";
    const fastRes = await handle({
      jsonrpc: "2.0",
      id: "budget-fast",
      method: "tools/call",
      params: { name: "poe2_filter_audit", arguments: { filter_text: minimalFilter } },
    });
    const fastSc = (fastRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(fastSc.truncated).toBeUndefined();

    // Over-budget response sheds secondary fields/array tails while preserving valid JSON and protected keys.
    const manyItems = Array.from({ length: 20 }, () =>
      [
        "Item Class: Rings",
        "Rarity: Normal",
        "Iron Ring",
        "--------",
        "Item Level: 70",
      ].join("\n"),
    );
    process.env.EXILE_MCP_MAX_BYTES = "1024";
    const shedRes = await handle({
      jsonrpc: "2.0",
      id: "budget-shed",
      method: "tools/call",
      params: {
        name: "poe2_filter_audit",
        arguments: {
          filter_text: minimalFilter,
          strictness: "uber_juiced",
          simulate_items: manyItems,
          include_ui_card: true,
        },
      },
    });
    const rawText = (shedRes?.result as { content: Array<{ text: string }>; structuredContent: Record<string, unknown> }).content[0]!.text;
    const parsedText = JSON.parse(rawText) as Record<string, unknown>;
    expect(Buffer.byteLength(rawText, "utf8")).toBeLessThanOrEqual(1024);
    expect(parsedText.truncated).toBe(true);
    expect(parsedText.max_bytes).toBe(1024);
    expect(parsedText.ui_card).toBeUndefined();
    expect(parsedText.verdict).toBeDefined();
    expect(parsedText.provenance).toBeDefined();
    const omittedKeys = Object.keys(parsedText).filter((k) => k.endsWith("_omitted"));
    expect(omittedKeys.length).toBeGreaterThan(0);
  });

  it("Issue #264: exposes bounded recent_tool_timings ring buffer on exile-mcp_status without raw user args", async () => {
    const handler = createExileMcpMcpHandler({ profile: "full" });
    await handler({ jsonrpc: "2.0", id: "t-init", method: "initialize", params: { protocolVersion: "2026-07-28", capabilities: {}, clientInfo: { name: "vitest", version: "1.0" } } });
    // Trigger one normal call with a sentinel secret-like arg string and one error call
    await handler({
      jsonrpc: "2.0",
      id: "t-ok",
      method: "tools/call",
      params: { name: "poe2_explain_mechanic", arguments: { topic: "SUPER_SECRET_SENTINEL_XYZ" } },
    });
    await handler({
      jsonrpc: "2.0",
      id: "t-err",
      method: "tools/call",
      params: { name: "poe2_search_knowledge", arguments: { query: "" } },
    });

    const statusRes = await handler({
      jsonrpc: "2.0",
      id: "t-status",
      method: "tools/call",
      params: { name: "exile-mcp_status", arguments: {} },
    });
    const statusJson = statusRes?.result?.structuredContent as {
      recent_tool_timings?: Array<{
        tool: string;
        started_at: string;
        duration_ms: number;
        ok: boolean;
        error_category?: string;
      }>;
    };
    const timings = statusJson.recent_tool_timings ?? [];
    expect(Array.isArray(timings)).toBe(true);
    expect(timings.length).toBeGreaterThanOrEqual(2);
    expect(timings.length).toBeLessThanOrEqual(20);
    const serialized = JSON.stringify(timings);
    expect(serialized).not.toContain("SUPER_SECRET_SENTINEL_XYZ");

    const okEntry = [...timings].reverse().find((t) => t.tool === "poe2_explain_mechanic");
    expect(okEntry).toBeDefined();
    expect(typeof okEntry!.started_at).toBe("string");
    expect(typeof okEntry!.duration_ms).toBe("number");
    expect(okEntry!.duration_ms).toBeGreaterThanOrEqual(0);
    expect(okEntry!.ok).toBe(true);

    const errEntry = [...timings].reverse().find((t) => t.tool === "poe2_search_knowledge");
    expect(errEntry).toBeDefined();
    expect(errEntry!.ok).toBe(false);
    expect(errEntry!.error_category).toBe("validation");

    // Verify ring buffer stays capped at 20 entries
    for (let i = 0; i < 25; i++) {
      await handler({
        jsonrpc: "2.0",
        id: `t-fill-${i}`,
        method: "tools/call",
        params: { name: "poe2_explain_mechanic", arguments: { topic: "spirit" } },
      });
    }
    const statusAfter = await handler({
      jsonrpc: "2.0",
      id: "t-status-2",
      method: "tools/call",
      params: { name: "exile-mcp_status", arguments: {} },
    });
    const timingsAfter = (statusAfter?.result?.structuredContent as { recent_tool_timings: unknown[] }).recent_tool_timings;
    expect(timingsAfter.length).toBeLessThanOrEqual(20);
  });
});

describe("schema token budgets, grouped-arg backward compat, and compact-by-default mode", () => {
  it("keeps core tools/list <= 2,000 est. tokens and full tools/list <= 12,000 est. tokens", async () => {
    const coreHandle = createExileMcpMcpHandler({ profile: "core" });
    const fullHandle = createExileMcpMcpHandler({ profile: "full" });

    const coreRes = await coreHandle({ jsonrpc: "2.0", id: "tok-core", method: "tools/list" });
    const fullRes = await fullHandle({ jsonrpc: "2.0", id: "tok-full", method: "tools/list" });

    const coreTools = (coreRes?.result as { tools: unknown[] }).tools;
    const fullTools = (fullRes?.result as { tools: unknown[] }).tools;

    expect(coreTools).toHaveLength(10);
    expect(fullTools).toHaveLength(73);

    const coreTok = Math.ceil(JSON.stringify(coreTools).length / 4);
    const fullTok = Math.ceil(JSON.stringify(fullTools).length / 4);
    expect(coreTok).toBeLessThanOrEqual(2000);
    expect(fullTok).toBeLessThanOrEqual(12000);
  });

  it("supports legacy flat args and grouped args on poe2_trade_url, poe2_memory, and poe2_regex without unknown-arg warnings", async () => {
    const dir = mkdtempSync(join(tmpdir(), "exile-mcp-compat-"));
    const memoryPath = join(dir, "memory.json");
    const prevMemPath = process.env.EXILE_MCP_MEMORY_PATH;
    process.env.EXILE_MCP_MEMORY_PATH = memoryPath;
    try {
      const handle = createExileMcpMcpHandler({ profile: "core" });

      // poe2_regex via poe2_module call with legacy flat args (avoid_hazards) vs options
      const regexLegacy = await handle({
        jsonrpc: "2.0",
        id: "rx-legacy",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: { action: "call", tool: "poe2_regex", args: { domain: "waystone", avoid_hazards: true, archetypes: ["es_ci"], max_chars: 50 } },
        },
      });
      const rxLegacySc = (regexLegacy?.result as { structuredContent: { regex?: string; warnings?: string[] } }).structuredContent;
      expect(rxLegacySc.warnings ?? []).not.toEqual(expect.arrayContaining([expect.stringMatching(/Unknown argument/i)]));

      const regexGrouped = await handle({
        jsonrpc: "2.0",
        id: "rx-grouped",
        method: "tools/call",
        params: {
          name: "poe2_regex",
          arguments: { domain: "waystone", archetypes: ["es_ci"], max_chars: 50, options: { avoid_hazards: true } },
        },
      });
      expect((regexGrouped?.result as { structuredContent: { regex?: string } }).structuredContent.regex).toBe(rxLegacySc.regex);

      // poe2_memory via poe2_module call with legacy flat args vs payload
      const memLegacy = await handle({
        jsonrpc: "2.0",
        id: "mem-legacy",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: { action: "call", tool: "poe2_memory", args: { action: "remember", text: "Legacy note", category: "goal" } },
        },
      });
      const memLegacySc = (memLegacy?.result as { structuredContent: { warnings?: string[]; note?: { text?: string } } }).structuredContent;
      expect(memLegacySc.warnings ?? []).not.toEqual(expect.arrayContaining([expect.stringMatching(/Unknown argument/i)]));

      const memGrouped = await handle({
        jsonrpc: "2.0",
        id: "mem-grouped",
        method: "tools/call",
        params: {
          name: "poe2_memory",
          arguments: { action: "remember", payload: { text: "Grouped note", category: "farm" } },
        },
      });
      expect((memGrouped?.result as { isError?: boolean }).isError).toBeUndefined();

      // poe2_trade_url with legacy flat args via poe2_module emits no unknown-arg warning & matches filters:{}
      const tradeLegacy = await handle({
        jsonrpc: "2.0",
        id: "tr-legacy",
        method: "tools/call",
        params: {
          name: "poe2_module",
          arguments: { action: "call", tool: "poe2_trade_url", args: { base_type: "Breach Ring", min_ilvl: 82, min_es: 50, uncorrupted: true } },
        },
      });
      const tradeLegacySc = (tradeLegacy?.result as { structuredContent: { filters?: unknown; warnings?: string[] } }).structuredContent;
      expect(tradeLegacySc.warnings ?? []).not.toEqual(expect.arrayContaining([expect.stringMatching(/Unknown argument/i)]));

      const tradeGrouped = await handle({
        jsonrpc: "2.0",
        id: "tr-grouped",
        method: "tools/call",
        params: {
          name: "poe2_trade_url",
          arguments: { base_type: "Breach Ring", min_ilvl: 82, filters: { min_es: 50, uncorrupted: true } },
        },
      });
      expect((tradeGrouped?.result as { structuredContent: { filters?: unknown } }).structuredContent.filters).toEqual(tradeLegacySc.filters);

      // Legacy flat args also pass unknown-arg check on poe2_trade_search
      const tradeSearchSchemaCheck = await handle({
        jsonrpc: "2.0",
        id: "ts-desc",
        method: "tools/call",
        params: { name: "poe2_module", arguments: { action: "describe", tool: "poe2_trade_search" } },
      });
      const tsDef = (tradeSearchSchemaCheck?.result as { structuredContent: { definition: { inputSchema: { properties: Record<string, unknown> } } } }).structuredContent.definition;
      expect(tsDef.inputSchema.properties).toHaveProperty("filters");
      expect(tsDef.inputSchema.properties).toHaveProperty("map_filters");
    } finally {
      if (prevMemPath === undefined) delete process.env.EXILE_MCP_MEMORY_PATH;
      else process.env.EXILE_MCP_MEMORY_PATH = prevMemPath;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("preserves official tablet stat IDs passed as strings or objects to poe2_trade_url (#408)", async () => {
    const handle = createExileMcpMcpHandler({ profile: "core" });
    const ids = [
      "pseudo.pseudo_number_of_uses_remaining",
      "explicit.stat_4256531808",
      "explicit.stat_4142653832",
    ];
    const strRes = await handle({
      jsonrpc: "2.0",
      id: "tablet-ids-str",
      method: "tools/call",
      params: { name: "poe2_trade_url", arguments: { category: "map.tablet", stats: ids } },
    });
    const strResult = strRes?.result as {
      isError?: boolean;
      structuredContent: {
        url: string;
        unresolved_stats?: string[];
        warnings?: string[];
        query: { query: { stats: Array<{ type: string; filters: Array<{ id: string; value?: unknown }> }> } };
      };
    };
    expect(strResult.isError).toBeUndefined();
    expect(strResult.structuredContent.unresolved_stats).toBeUndefined();
    expect(strResult.structuredContent.warnings).toBeUndefined();
    expect(strResult.structuredContent.query.query.stats).toEqual([
      { type: "and", filters: ids.map((id) => ({ id })) },
    ]);
    const decodedUrl = JSON.parse(new URL(strResult.structuredContent.url).searchParams.get("q")!) as {
      query: { stats: Array<{ type: string; filters: Array<{ id: string }> }> };
    };
    expect(decodedUrl.query.stats).toEqual([{ type: "and", filters: ids.map((id) => ({ id })) }]);

    const objRes = await handle({
      jsonrpc: "2.0",
      id: "tablet-ids-obj",
      method: "tools/call",
      params: {
        name: "poe2_trade_url",
        arguments: {
          category: "map.tablet",
          stats: [
            { id: "pseudo.pseudo_number_of_uses_remaining", min: 10 },
            { id: "explicit.stat_4256531808" },
            { id: "explicit.stat_4142653832", min: 20 },
          ],
        },
      },
    });
    const objResult = objRes?.result as typeof strResult;
    expect(objResult.isError).toBeUndefined();
    expect(objResult.structuredContent.unresolved_stats).toBeUndefined();
    expect(objResult.structuredContent.query.query.stats).toEqual([
      {
        type: "and",
        filters: [
          { id: "pseudo.pseudo_number_of_uses_remaining", value: { min: 10 } },
          { id: "explicit.stat_4256531808" },
          { id: "explicit.stat_4142653832", value: { min: 20 } },
        ],
      },
    ]);
  });

  it("compacts responses by default and returns full payloads when verbose: true", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });

    // poe2_craft_plan
    const planCompactRes = await handle({
      jsonrpc: "2.0",
      id: "plan-compact",
      method: "tools/call",
      params: { name: "poe2_craft_plan", arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life", "Fire Resistance"], buy_exalted: 500, sims: 50 } },
    });
    const planVerboseRes = await handle({
      jsonrpc: "2.0",
      id: "plan-verbose",
      method: "tools/call",
      params: { name: "poe2_craft_plan", arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life", "Fire Resistance"], buy_exalted: 500, sims: 50, verbose: true } },
    });
    const planCompact = (planCompactRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    const planVerbose = (planVerboseRes?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(planCompact).not.toHaveProperty("alternatives");
    expect(planCompact).not.toHaveProperty("opening_comparison");
    expect(planVerbose).toHaveProperty("alternatives");
    expect(JSON.stringify(planCompact).length).toBeLessThan(JSON.stringify(planVerbose).length);

    // poe2_craft_sweetspot
    const sweetCompact = ((await handle({
      jsonrpc: "2.0",
      id: "sw-c",
      method: "tools/call",
      params: { name: "poe2_craft_sweetspot", arguments: { base: "Rings", targets: ["maximum Life"] } },
    }))?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    const sweetVerbose = ((await handle({
      jsonrpc: "2.0",
      id: "sw-v",
      method: "tools/call",
      params: { name: "poe2_craft_sweetspot", arguments: { base: "Rings", targets: ["maximum Life"], verbose: true } },
    }))?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(sweetCompact).not.toHaveProperty("curve");
    expect(Array.isArray(sweetCompact.curve_points)).toBe(true);
    expect(typeof sweetCompact.curve_omitted).toBe("number");
    expect(Array.isArray(sweetVerbose.curve)).toBe(true);

    // poe2_explain_mechanic
    const expCompact = ((await handle({
      jsonrpc: "2.0",
      id: "ex-c",
      method: "tools/call",
      params: { name: "poe2_explain_mechanic", arguments: { topic: "chaos inoculation" } },
    }))?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(Array.isArray(expCompact.matches)).toBe(true);
    expect((expCompact.matches as Array<Record<string, unknown>>)[0]).not.toHaveProperty("rules");
    expect((expCompact.matched as Record<string, unknown>)).not.toHaveProperty("keywords");
    expect(Array.isArray((expCompact.matched as { rules: unknown[] }).rules)).toBe(true);

    // poe2_farming_strategy keeps exact strategy array length while compacting entries
    const farmCompact = ((await handle({
      jsonrpc: "2.0",
      id: "fm-c",
      method: "tools/call",
      params: { name: "poe2_farming_strategy", arguments: {} },
    }))?.result as { structuredContent: { strategies: Array<Record<string, unknown>> } }).structuredContent;
    const farmVerbose = ((await handle({
      jsonrpc: "2.0",
      id: "fm-v",
      method: "tools/call",
      params: { name: "poe2_farming_strategy", arguments: { verbose: true } },
    }))?.result as { structuredContent: { strategies: Array<Record<string, unknown>> } }).structuredContent;
    expect(farmCompact.strategies).toHaveLength(farmVerbose.strategies.length);
    expect(JSON.stringify(farmCompact).length).toBeLessThan(JSON.stringify(farmVerbose).length);

    // Non-elicitation client omits elicitation_hint unless verbose: true
    const noElicitCompact = ((await handle({
      jsonrpc: "2.0",
      id: "el-c",
      method: "tools/call",
      params: { name: "poe2_craft_plan", arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life"], sims: 50 } },
    }))?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(noElicitCompact).not.toHaveProperty("elicitation_hint");

    const noElicitVerbose = ((await handle({
      jsonrpc: "2.0",
      id: "el-v",
      method: "tools/call",
      params: { name: "poe2_craft_plan", arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life"], sims: 50, verbose: true } },
    }))?.result as { structuredContent: Record<string, unknown> }).structuredContent;
    expect(noElicitVerbose).toHaveProperty("elicitation_hint");
  });

  it("enforces EXILE_MCP_MAX_BYTES cleanly in finish() after provenance stamping", async () => {
    const prev = process.env.EXILE_MCP_MAX_BYTES;
    process.env.EXILE_MCP_MAX_BYTES = "1200";
    try {
      const handle = createExileMcpMcpHandler({ profile: "full" });
      const res = await handle({
        jsonrpc: "2.0",
        id: "max-bytes-finish",
        method: "tools/call",
        params: { name: "poe2_farming_strategy", arguments: {} },
      });
      const text = (res?.result as { content: Array<{ text: string }> }).content[0]!.text;
      expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(1200);
      const parsed = JSON.parse(text) as { truncated?: boolean; max_bytes?: number };
      expect(parsed.truncated).toBe(true);
      expect(parsed.max_bytes).toBe(1200);
    } finally {
      if (prev === undefined) delete process.env.EXILE_MCP_MAX_BYTES;
      else process.env.EXILE_MCP_MAX_BYTES = prev;
    }
  });

  it("supports server/discover with concise instructions, completions, and io.modelcontextprotocol/ui capability", async () => {
    const handle = createExileMcpMcpHandler();
    const discover = await handle({ jsonrpc: "2.0", id: "disc-1", method: "server/discover" });
    const result = discover?.result as {
      supportedVersions: string[];
      protocolVersion: string;
      serverInfo: { name: string; version: string };
      capabilities: {
        tools: Record<string, unknown>;
        resources: Record<string, unknown>;
        prompts: Record<string, unknown>;
        completions: Record<string, unknown>;
        extensions: Record<string, unknown>;
      };
      instructions: string;
    };
    expect(result.protocolVersion).toBe("2026-07-28");
    expect(result.supportedVersions).toEqual(expect.arrayContaining(["2026-07-28", "2025-11-25", "2024-11-05"]));
    expect(result.serverInfo).toEqual({ name: "exile-mcp", version: EXILE_MCP_VERSION });
    expect(result.capabilities.completions).toEqual({});
    expect(result.capabilities.extensions["io.modelcontextprotocol/ui"]).toEqual({
      mimeTypes: ["text/html;profile=mcp-app"],
    });
    expect(result.instructions.length).toBeLessThanOrEqual(550);
    expect(result.instructions).toContain("exile-mcp://rules/anti-hallucination");
    expect(result.instructions).toContain("exile-mcp://tools/guide");
    expect(result.instructions).toContain("update_available");
    expect(result.instructions).toContain("poe2_memory({ action: 'get' })");
    expect(result.instructions).toContain("say it is unverified");
    expect(checkPoe2Copy(result.instructions)).toEqual({ ok: true, issues: [] });

    const init = await handle({ jsonrpc: "2.0", id: "init-ui", method: "initialize" });
    const initCaps = (init?.result as { capabilities: { completions: unknown; extensions: Record<string, unknown> } }).capabilities;
    expect(initCaps.completions).toEqual({});
    expect(initCaps.extensions["io.modelcontextprotocol/ui"]).toEqual({
      mimeTypes: ["text/html;profile=mcp-app"],
    });
  });

  it("rejects unsupported _meta protocolVersion with -32022 and honors stateless _meta clientCapabilities per request", async () => {
    const handle = createExileMcpMcpHandler();
    const badProto = await handle({
      jsonrpc: "2.0",
      id: "bad-proto",
      method: "tools/list",
      params: {
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "1999-01-01",
        },
      },
    });
    expect(badProto?.error?.code).toBe(-32022);
    expect((badProto?.error?.data as { supportedVersions: string[] }).supportedVersions).toContain("2026-07-28");

    // Stateless request with _meta clientCapabilities (no prior initialize) honors both elicitation and UI
    const statelessWithCaps = await handle({
      jsonrpc: "2.0",
      id: "stateless-caps",
      method: "tools/call",
      params: {
        name: "poe2_craft_plan",
        arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life"], sims: 100 },
        _meta: {
          "io.modelcontextprotocol/protocolVersion": "2026-07-28",
          "io.modelcontextprotocol/clientCapabilities": {
            elicitation: { form: {} },
            extensions: { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } },
          },
        },
      },
    });
    const res1 = statelessWithCaps?.result as {
      content: Array<{ text: string }>;
      structuredContent: { elicitation_hint?: { supported: boolean; request?: { method: string } } };
    };
    expect(res1.structuredContent.elicitation_hint?.supported).toBe(true);
    expect(res1.structuredContent.elicitation_hint?.request?.method).toBe("elicitation/create");
    expect(JSON.parse(res1.content[0]!.text)).toHaveProperty("ui_card");

    // Subsequent request without _meta does NOT inherit stateless per-request capabilities
    const followUp = await handle({
      jsonrpc: "2.0",
      id: "stateless-clean",
      method: "tools/call",
      params: {
        name: "poe2_craft_plan",
        arguments: { base: "Rings", ilvl: 82, targets: ["maximum Life"], sims: 100 },
      },
    });
    const res2 = followUp?.result as {
      content: Array<{ text: string }>;
      structuredContent: { elicitation_hint?: unknown };
    };
    expect(res2.structuredContent.elicitation_hint).toBeUndefined();
    expect(JSON.parse(res2.content[0]!.text)).not.toHaveProperty("ui_card");
  });

  it("returns string error text in tasks/result when an async task fails", async () => {
    const handle = createExileMcpMcpHandler();
    const created = await handle({
      jsonrpc: "2.0",
      id: "task-start",
      method: "tools/call",
      params: {
        name: "nonexistent_async_tool",
        arguments: {},
        task: { ttl: 5000 },
      },
    });
    const taskId = (created?.result as { task: { taskId: string } }).task.taskId;
    const taskRes = await handle({
      jsonrpc: "2.0",
      id: "task-res",
      method: "tasks/result",
      params: { taskId, wait: true },
    });
    const out = taskRes?.result as { isError: boolean; content: Array<{ type: string; text: unknown }> };
    expect(out.isError).toBe(true);
    expect(typeof out.content[0]?.text).toBe("string");
    expect(String(out.content[0]?.text)).toContain("Unknown tool: nonexistent_async_tool");
  });

  it("adds resultType, ttlMs, and cacheScope hints to list responses (MCP 2026-07-28)", async () => {
    const handle = createExileMcpMcpHandler();
    for (const method of ["tools/list", "resources/list", "resources/templates/list", "prompts/list"]) {
      const res = await handle({ jsonrpc: "2.0", id: `cache-${method}`, method });
      expect(res?.result).toMatchObject({ resultType: "complete", ttlMs: 300_000, cacheScope: "public" });
    }
  });

  it("routes all 3 parameterized resource templates in resources/read", async () => {
    const handle = createExileMcpMcpHandler();

    const poolRes = await handle({
      jsonrpc: "2.0",
      id: "tpl-pool",
      method: "resources/read",
      params: { uri: "exile-mcp://mod-pool/Breach%20Ring" },
    });
    const poolText = (poolRes?.result as { contents: Array<{ uri: string; mimeType: string; text: string }> }).contents[0]!;
    expect(poolText.mimeType).toBe("application/json");
    const poolJson = JSON.parse(poolText.text) as { resolved_class: string; mods: unknown[] };
    expect(poolJson.resolved_class).toBeTruthy();
    expect(Array.isArray(poolJson.mods)).toBe(true);

    const entityRes = await handle({
      jsonrpc: "2.0",
      id: "tpl-entity",
      method: "resources/read",
      params: { uri: "exile-mcp://entity/gem/Spark" },
    });
    const entityJson = JSON.parse(
      (entityRes?.result as { contents: Array<{ text: string }> }).contents[0]!.text,
    ) as { results: Array<{ kind: string; name: string }> };
    expect(entityJson.results.some((r) => r.kind === "gem" && r.name.toLowerCase().includes("spark"))).toBe(true);

    const mechRes = await handle({
      jsonrpc: "2.0",
      id: "tpl-mech",
      method: "resources/read",
      params: { uri: "exile-mcp://mechanic/block-glancing-deflection" },
    });
    const mechJson = JSON.parse(
      (mechRes?.result as { contents: Array<{ text: string }> }).contents[0]!.text,
    ) as { mechanic: { id: string } };
    expect(mechJson.mechanic.id).toBe("block-glancing-deflection");

    const badEntity = await handle({
      jsonrpc: "2.0",
      id: "tpl-bad",
      method: "resources/read",
      params: { uri: "exile-mcp://entity/not_a_real_kind/Spark" },
    });
    expect(badEntity?.error?.code).toBe(-32602);

    const badPool = await handle({
      jsonrpc: "2.0",
      id: "tpl-bad-pool",
      method: "resources/read",
      params: { uri: "exile-mcp://mod-pool/%E0%A4%A" },
    });
    expect(badPool?.error?.code).toBe(-32602);
  });

  it("handles completion/complete for prompt and resource template arguments with 20-item cap", async () => {
    const handle = createExileMcpMcpHandler();

    const stageRes = await handle({
      jsonrpc: "2.0",
      id: "cmp-stage",
      method: "completion/complete",
      params: {
        ref: { type: "ref/prompt", name: "league-start-plan" },
        argument: { name: "stage", value: "E" },
      },
    });
    expect((stageRes?.result as { completion: { values: string[]; total: number; hasMore: boolean } }).completion).toEqual({
      values: ["early_maps", "endgame"],
      total: 2,
      hasMore: false,
    });

    const baseRes = await handle({
      jsonrpc: "2.0",
      id: "cmp-base",
      method: "completion/complete",
      params: {
        ref: { type: "ref/prompt", name: "plan-craft" },
        argument: { name: "base", value: "" },
      },
    });
    const baseCmp = (baseRes?.result as { completion: { values: string[]; total: number; hasMore: boolean } }).completion;
    expect(baseCmp.values.length).toBeLessThanOrEqual(20);
    expect(baseCmp.total).toBeGreaterThan(20);
    expect(baseCmp.hasMore).toBe(true);

    const kindRes = await handle({
      jsonrpc: "2.0",
      id: "cmp-kind",
      method: "completion/complete",
      params: {
        ref: { type: "ref/resource", uri: "exile-mcp://entity/{kind}/{query}" },
        argument: { name: "kind", value: "a" },
      },
    });
    expect((kindRes?.result as { completion: { values: string[] } }).completion.values).toEqual([
      "ascendancy",
      "area",
      "anoint",
    ]);

    const topicRes = await handle({
      jsonrpc: "2.0",
      id: "cmp-topic",
      method: "completion/complete",
      params: {
        ref: { type: "ref/resource", uri: "exile-mcp://mechanic/{topic}" },
        argument: { name: "topic", value: "block" },
      },
    });
    expect((topicRes?.result as { completion: { values: string[] } }).completion.values.length).toBeGreaterThan(0);
    expect(
      (topicRes?.result as { completion: { values: string[] } }).completion.values.some((v) =>
        v.toLowerCase().startsWith("block"),
      ),
    ).toBe(true);
  });

  it("emits Mcp-Method and Mcp-Name HTTP routing headers on /mcp requests", async () => {
    const server = createExileMcpHttpServer({ profile: "full" });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${addr.port}`;
    try {
      const res = await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: "hdr-1",
          method: "tools/call",
          params: { name: "exile-mcp_status", arguments: {} },
        }),
      });
      expect(res.status).toBe(200);
      expect(res.headers.get("mcp-method")).toBe("tools/call");
      expect(res.headers.get("mcp-name")).toBe("exile-mcp_status");
    } finally {
      await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    }
  });

  it("forwards Wave 5 options for poe2_pob_tree_build and poe2_pob_peer_diff", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });
    const baseTreeXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="90" className="Duelist" ascendClassName="Master at Arms"/>
  <Tree activeSpec="1">
    <Spec treeVersion="0_4" classId="4" ascendClassId="1" nodes="50986,62386,34463,50042" secondaryAscendClassId="0"/>
  </Tree>
</PathOfBuilding2>`;
    const tbRes = await handle({
      jsonrpc: "2.0",
      id: "w5-tb",
      method: "tools/call",
      params: {
        name: "poe2_pob_tree_build",
        arguments: {
          base_code_or_xml: baseTreeXml,
          level: 94,
          targets: ["Iron Reflexes"],
          weapon_set_3_targets: ["Remorseless"],
        },
      },
    });
    const tbSc = tbRes?.result as {
      isError?: boolean;
      structuredContent?: { class_name?: string; point_budget?: { level?: number }; patched_xml?: string; ws3_point_count?: number };
    };
    expect(tbSc.isError).toBeUndefined();
    expect(tbSc.structuredContent?.class_name).toBe("Duelist");
    expect(tbSc.structuredContent?.point_budget?.level).toBe(94);
    expect((tbSc.structuredContent?.ws3_point_count ?? 0)).toBeGreaterThan(0);
    expect(tbSc.structuredContent?.patched_xml).toContain("<PathOfBuilding2>");

    const myXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="92" className="Ranger" ascendClassName="Deadeye">
    <PlayerStat stat="Life" value="2500"/>
    <PlayerStat stat="CombinedDPS" value="100000"/>
  </Build>
  <Tree activeSpec="1"><Spec nodes="32349,28492"/></Tree>
  <Skills><Skill mainActiveSkill="1" enabled="true" label="Ice Shot"><Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/></Skill></Skills>
  <Items/>
</PathOfBuilding2>`;
    const matchXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="95" className="Ranger" ascendClassName="Deadeye">
    <PlayerStat stat="Life" value="3200"/>
    <PlayerStat stat="CombinedDPS" value="250000"/>
    <PlayerStat stat="CritChance" value="50"/>
  </Build>
  <Tree activeSpec="1"><Spec nodes="32349,28492,19442"/></Tree>
  <Skills><Skill mainActiveSkill="1" enabled="true" label="Ice Shot"><Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/></Skill></Skills>
  <Items activeItemSet="1">
    <Item id="1">Rarity: UNIQUE
Constricting Command
Viper Cap</Item>
    <ItemSet id="1"><Slot name="Helmet" itemId="1"/></ItemSet>
  </Items>
</PathOfBuilding2>`;
    const missXml = `<?xml version="1.0" encoding="UTF-8"?>
<PathOfBuilding2>
  <Build level="93" className="Ranger" ascendClassName="Deadeye">
    <PlayerStat stat="Life" value="3000"/>
    <PlayerStat stat="CombinedDPS" value="120000"/>
    <PlayerStat stat="CritChance" value="15"/>
  </Build>
  <Tree activeSpec="1"><Spec nodes="32349,28492"/></Tree>
  <Skills><Skill mainActiveSkill="1" enabled="true" label="Ice Shot"><Gem nameSpec="Ice Shot" level="20" quality="20" enabled="true"/></Skill></Skills>
  <Items/>
</PathOfBuilding2>`;
    const pdRes = await handle({
      jsonrpc: "2.0",
      id: "w5-pd",
      method: "tools/call",
      params: {
        name: "poe2_pob_peer_diff",
        arguments: {
          code_or_xml: myXml,
          peers: [
            { label: "Match", code_or_xml: matchXml },
            { label: "Miss", code_or_xml: missXml },
          ],
          require_uniques: [" Constricting Command "],
          min_crit_chance: 35,
        },
      },
    });
    const pdSc = pdRes?.result as {
      isError?: boolean;
      structuredContent?: {
        peers_analyzed?: Array<{ label: string }>;
        filtered_out_peers?: Array<{ label: string }>;
        peer_filter?: { require_uniques: string[]; min_crit_chance: number | null };
      };
    };
    expect(pdSc.isError).toBeUndefined();
    expect(pdSc.structuredContent?.peers_analyzed?.map((p) => p.label)).toEqual(["Match"]);
    expect(pdSc.structuredContent?.filtered_out_peers?.map((p) => p.label)).toEqual(["Miss"]);
    expect(pdSc.structuredContent?.peer_filter).toMatchObject({
      require_uniques: ["Constricting Command"],
      min_crit_chance: 35,
    });
  });

  it("wires Wave 6 entity kinds, Runeforged mod-pool influences, and active_influences through MCP dispatch", async () => {
    const handle = createExileMcpMcpHandler({ profile: "full" });

    // 1. poe2_entity default (all) finds runes, explicit kind="catalyst" finds Breach Catalysts
    const batIdol = await handle({
      jsonrpc: "2.0",
      id: "w6-ent-1",
      method: "tools/call",
      params: { name: "poe2_entity", arguments: { query: "Bat Idol" } },
    });
    const batSc = batIdol?.result as {
      isError?: boolean;
      structuredContent?: { results?: Array<{ kind?: string; name?: string }> };
    };
    expect(batSc.isError).toBeUndefined();
    expect(batSc.structuredContent?.results?.some((r) => r.kind === "rune" && /Bat Idol/i.test(String(r.name)))).toBe(
      true,
    );

    const catalyst = await handle({
      jsonrpc: "2.0",
      id: "w6-ent-2",
      method: "tools/call",
      params: { name: "poe2_entity", arguments: { kind: "catalyst", query: "Chaos Catalyst" } },
    });
    const catSc = catalyst?.result as {
      isError?: boolean;
      structuredContent?: { results?: Array<{ kind?: string; name?: string }> };
    };
    expect(catSc.isError).toBeUndefined();
    expect(catSc.structuredContent?.results?.some((r) => r.kind === "catalyst")).toBe(true);

    // 1b. poe2_entity with kind="mod" and Runeforged influence allowlist
    const entMod = await handle({
      jsonrpc: "2.0",
      id: "w6-ent-3",
      method: "tools/call",
      params: {
        name: "poe2_entity",
        arguments: {
          kind: "mod",
          base_type: "Fortress Sabatons",
          influence: "chronomancy",
          query: "Duration",
        },
      },
    });
    const entModSc = entMod?.result as {
      isError?: boolean;
      structuredContent?: { results?: Array<{ name?: string; required_rune?: string }> };
    };
    expect(entModSc.isError).toBeUndefined();
    expect(entModSc.structuredContent?.results?.some((r) => r.required_rune === "Uhtred's Sidereus")).toBe(true);

    // 1c. poe2_entity with kind="mod" and no base_type searches across all pools (#398)
    const crossMod = await handle({
      jsonrpc: "2.0",
      id: "ent-398",
      method: "tools/call",
      params: {
        name: "poe2_entity",
        arguments: { kind: "mod", query: "dexterity", side: "suffix", limit: 5 },
      },
    });
    const crossModSc = crossMod?.result as {
      isError?: boolean;
      structuredContent?: {
        kind?: string;
        count?: number;
        note?: string;
        results?: Array<{ base_pool?: string; pools?: string[]; pool_count?: number }>;
      };
    };
    expect(crossModSc.isError).toBeUndefined();
    expect(crossModSc.structuredContent?.kind).toBe("mod");
    expect(crossModSc.structuredContent?.count).toBe(5);
    expect(crossModSc.structuredContent?.note).toMatch(/base_type/i);
    expect(crossModSc.structuredContent?.results?.[0]?.base_pool).toBeTruthy();
    expect(crossModSc.structuredContent?.results?.[0]?.pool_count).toBeGreaterThan(0);

    // 1d. poe2_entity with empty/omitted query handles browse, base_type, summary, options, and name alias (#399)
    const browseCatalysts = await handle({
      jsonrpc: "2.0",
      id: "ent-399-cat",
      method: "tools/call",
      params: { name: "poe2_entity", arguments: { kind: "catalyst" } },
    });
    const browseCatSc = browseCatalysts?.result as {
      isError?: boolean;
      structuredContent?: { kind?: string; count?: number; note?: string };
    };
    expect(browseCatSc.isError).toBeUndefined();
    expect(browseCatSc.structuredContent?.kind).toBe("catalyst");
    expect(browseCatSc.structuredContent?.count).toBe(12);

    const browseRingMods = await handle({
      jsonrpc: "2.0",
      id: "ent-399-base",
      method: "tools/call",
      params: { name: "poe2_entity", arguments: { kind: "mod", base_type: "Rings", query: "", limit: 4 } },
    });
    const browseRingSc = browseRingMods?.result as {
      isError?: boolean;
      structuredContent?: { kind?: string; count?: number; note?: string };
    };
    expect(browseRingSc.isError).toBeUndefined();
    expect(browseRingSc.structuredContent?.kind).toBe("mod");
    expect(browseRingSc.structuredContent?.count).toBe(4);

    const summaryRes = await handle({
      jsonrpc: "2.0",
      id: "ent-399-summary",
      method: "tools/call",
      params: { name: "poe2_entity", arguments: {} },
    });
    const summarySc = summaryRes?.result as {
      isError?: boolean;
      structuredContent?: {
        kind?: string;
        count?: number;
        counts?: { mod_pools?: number };
        note?: string;
      };
    };
    expect(summarySc.isError).toBeUndefined();
    expect(summarySc.structuredContent?.kind).toBe("all");
    expect(summarySc.structuredContent?.count).toBe(0);
    expect(summarySc.structuredContent?.counts?.mod_pools).toBeGreaterThan(50);

    const viaOptions = await handle({
      jsonrpc: "2.0",
      id: "ent-399-opts",
      method: "tools/call",
      params: { name: "poe2_entity", arguments: { kind: "mod", options: { base_type: "Rings", query: "life" }, limit: 3 } },
    });
    const viaOptionsSc = viaOptions?.result as {
      isError?: boolean;
      structuredContent?: { kind?: string; count?: number; results?: Array<{ base_pool?: string }> };
    };
    expect(viaOptionsSc.isError).toBeUndefined();
    expect(viaOptionsSc.structuredContent?.kind).toBe("mod");
    expect(viaOptionsSc.structuredContent?.count).toBe(3);
    expect(viaOptionsSc.structuredContent?.results?.[0]?.base_pool).toBeUndefined();

    const viaNameAlias = await handle({
      jsonrpc: "2.0",
      id: "ent-399-name",
      method: "tools/call",
      params: { name: "poe2_entity", arguments: { kind: "unique", name: "Adonia's Ego" } },
    });
    const viaNameSc = viaNameAlias?.result as {
      isError?: boolean;
      structuredContent?: { results?: Array<{ name?: string }> };
    };
    expect(viaNameSc.isError).toBeUndefined();
    expect(viaNameSc.structuredContent?.results?.[0]?.name).toBe("Adonia's Ego");

    // 2. poe2_mod_pool with influence="chronomancy"
    const modPool = await handle({
      jsonrpc: "2.0",
      id: "w6-pool",
      method: "tools/call",
      params: {
        name: "poe2_mod_pool",
        arguments: { base_type: "Fortress Sabatons", influence: "chronomancy" },
      },
    });
    const mpSc = modPool?.result as {
      isError?: boolean;
      structuredContent?: { mods?: Array<{ id?: string; group?: string; required_rune?: string }> };
    };
    expect(mpSc.isError).toBeUndefined();
    const durationMod = mpSc.structuredContent?.mods?.find(
      (m) => m.group === "TimeInfluenceIncreasedDuration" || m.id?.includes("TimeInfluenceIncreasedDuration"),
    );
    expect(durationMod).toBeDefined();
    expect(durationMod?.required_rune).toBe("Uhtred's Sidereus");

    // 3. poe2_craft_odds with active_influences: ["Chronomancy"]
    const odds = await handle({
      jsonrpc: "2.0",
      id: "w6-odds",
      method: "tools/call",
      params: {
        name: "poe2_craft_odds",
        arguments: {
          base: "Fortress Sabatons",
          ilvl: 82,
          target: "#% increased Skill Effect Duration",
          lever: "exalt",
          active_influences: ["Chronomancy"],
        },
      },
    });
    const oddsSc = odds?.result as {
      isError?: boolean;
      structuredContent?: { hitProbability?: number; activeInfluences?: string[] };
    };
    expect(oddsSc.isError).toBeUndefined();
    expect(oddsSc.structuredContent?.hitProbability ?? 0).toBeGreaterThan(0);
    expect(oddsSc.structuredContent?.activeInfluences).toContain("Chronomancy");

    // 4. poe2_craft_plan auto-wires Chronomancy / Uhtred's Sidereus
    const plan = await handle({
      jsonrpc: "2.0",
      id: "w6-plan",
      method: "tools/call",
      params: {
        name: "poe2_craft_plan",
        arguments: {
          base: "Fortress Sabatons",
          ilvl: 82,
          targets: ["35% increased Movement Speed", "#% increased Skill Effect Duration"],
        },
      },
    });
    const planSc = plan?.result as {
      isError?: boolean;
      structuredContent?: {
        reachable?: boolean;
        active_influences?: string[];
        required_crafting_runes?: Array<{ rune_name?: string; runeName?: string }>;
        steps?: Array<{ action?: string }>;
      };
    };
    expect(planSc.isError).toBeUndefined();
    expect(planSc.structuredContent?.reachable).toBe(true);
    const planBlob = JSON.stringify(planSc.structuredContent ?? {});
    expect(planBlob).toContain("Uhtred's Sidereus");

    // 5. poe2_craft_sweetspot forwards active_influences
    const sweet = await handle({
      jsonrpc: "2.0",
      id: "w6-sweet",
      method: "tools/call",
      params: {
        name: "poe2_craft_sweetspot",
        arguments: {
          base: "Fortress Sabatons",
          targets: ["30% increased Skill Effect Duration"],
          active_influences: ["Chronomancy"],
        },
      },
    });
    const sweetSc = sweet?.result as {
      isError?: boolean;
      structuredContent?: { activeInfluences?: string[]; bestIlvl?: number };
    };
    expect(sweetSc.isError).toBeUndefined();
    expect(sweetSc.structuredContent?.activeInfluences).toContain("Chronomancy");
    expect(sweetSc.structuredContent?.bestIlvl).toBeGreaterThanOrEqual(78);
  });
});
