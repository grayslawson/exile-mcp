import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  DEFAULT_THRESHOLDS,
  computePercentileStats,
  measureSchemaTax,
  runPerfSuite,
} from "./perf.mjs";

let tempDir: string;
let goodServerPath: string;
let quirkyServerPath: string;
let rpcErrorServerPath: string;

const GOOD_MOCK_SERVER = `
import { createInterface } from "node:readline";

const TOOLS = [
  {
    name: "echo_json",
    description: "Returns a compact structured JSON payload for benchmarking.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Search query text." },
        limit: { type: "integer", description: "Maximum number of results." },
        mode: { enum: ["fast", "full"], description: "Execution mode." },
      },
    },
  },
];

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      }) + "\\n",
    );
    return;
  }
  if (msg.method === "notifications/initialized") return;

  if (msg.method === "initialize") {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "mock-good-mcp", version: "1.0.0" },
        },
      }) + "\\n",
    );
    return;
  }

  if (msg.method === "ping") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }) + "\\n");
    return;
  }

  if (msg.method === "tools/list") {
    process.stdout.write(
      JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } }) + "\\n",
    );
    return;
  }

  if (msg.method === "tools/call") {
    const name = msg.params?.name;
    if (name === "echo_json") {
      const payload = { ok: true, echo: msg.params?.arguments?.query ?? "hi", count: 3 };
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { content: [{ type: "text", text: JSON.stringify(payload) }] },
        }) + "\\n",
      );
      return;
    }
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          isError: true,
          content: [{ type: "text", text: "Unknown tool: " + String(name) }],
        },
      }) + "\\n",
    );
    return;
  }

  process.stdout.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: "Method not found" },
    }) + "\\n",
  );
});
`;

const QUIRKY_MOCK_SERVER = `
import { createInterface } from "node:readline";

const TOOLS = [
  {
    name: "plain_text",
    description: "Returns unstructured plain text.",
    inputSchema: {
      type: "object",
      properties: {
        input: { type: "string", description: "Same boilerplate description." },
        extra: { description: "Same boilerplate description." },
      },
    },
  },
];

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    process.exit(0);
  }
  if (msg.method === "notifications/initialized") return;

  if (msg.method === "initialize") {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "mock-quirky-mcp", version: "0.1.0" },
        },
      }) + "\\n",
    );
    return;
  }

  if (msg.method === "tools/list") {
    process.stdout.write(
      JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: TOOLS } }) + "\\n",
    );
    return;
  }

  if (msg.method === "tools/call") {
    if (msg.params?.name === "plain_text") {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: msg.id,
          result: { content: [{ type: "text", text: "not valid json payload" }] },
        }) + "\\n",
      );
      return;
    }
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          isError: true,
          content: [
            {
              type: "text",
              text: "Error: boom\\n    at handleTool (/srv/app/server.js:42:13)\\n    at processTicks (node:internal/process/task_queues:95:5)",
            },
          ],
        },
      }) + "\\n",
    );
    return;
  }

  process.stdout.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: "Method not found: " + String(msg.method) },
    }) + "\\n",
  );
});
`;

const RPC_ERROR_MOCK_SERVER = `
import { createInterface } from "node:readline";

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try {
    msg = JSON.parse(trimmed);
  } catch {
    return;
  }
  if (msg.method === "notifications/initialized") return;
  if (msg.method === "initialize") {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "rpc-err", version: "1.0.0" } },
      }) + "\\n",
    );
    return;
  }
  if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [] } }) + "\\n");
    return;
  }
  if (msg.method === "tools/call") {
    process.stdout.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        error: { code: -32602, message: "Unknown tool requested" },
      }) + "\\n",
    );
    return;
  }
  process.stdout.write(
    JSON.stringify({
      jsonrpc: "2.0",
      id: msg.id,
      error: { code: -32601, message: "Method not found" },
    }) + "\\n",
  );
});
`;

beforeAll(() => {
  tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-perf-test-"));
  goodServerPath = join(tempDir, "good-server.mjs");
  quirkyServerPath = join(tempDir, "quirky-server.mjs");
  rpcErrorServerPath = join(tempDir, "rpc-error-server.mjs");
  writeFileSync(goodServerPath, GOOD_MOCK_SERVER, "utf8");
  writeFileSync(quirkyServerPath, QUIRKY_MOCK_SERVER, "utf8");
  writeFileSync(rpcErrorServerPath, RPC_ERROR_MOCK_SERVER, "utf8");
});

afterAll(() => {
  if (tempDir) {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

describe("computePercentileStats", () => {
  it("returns nulls and count 0 for empty or invalid input", () => {
    expect(computePercentileStats([])).toEqual({
      count: 0,
      min: null,
      p50: null,
      p95: null,
      p99: null,
      max: null,
      mean: null,
    });
    expect(computePercentileStats([Number.NaN, null as unknown as number, Number.POSITIVE_INFINITY])).toEqual({
      count: 0,
      min: null,
      p50: null,
      p95: null,
      p99: null,
      max: null,
      mean: null,
    });
  });

  it("computes nearest-rank percentiles and mean accurately", () => {
    const stats = computePercentileStats([10, 50, 20, 40, 30, Number.NaN]);
    expect(stats).toEqual({
      count: 5,
      min: 10,
      p50: 30,
      p95: 50,
      p99: 50,
      max: 50,
      mean: 30,
    });
  });

  it("handles a single value sample", () => {
    expect(computePercentileStats([42.126])).toEqual({
      count: 1,
      min: 42.13,
      p50: 42.13,
      p95: 42.13,
      p99: 42.13,
      max: 42.13,
      mean: 42.13,
    });
  });
});

describe("measureSchemaTax", () => {
  it("handles an empty tool list gracefully", () => {
    const tax = measureSchemaTax([]);
    expect(tax.tool_count).toBe(0);
    expect(tax.schema_tokens_per_tool).toBe(0);
    expect(tax.tool_description_coverage_pct).toBe(100);
    expect(tax.schema_description_coverage_pct).toBe(100);
    expect(tax.avg_description_chars).toBe(0);
    expect(tax.duplicate_description_count).toBe(0);
    expect(tax.duplicate_description_samples).toEqual([]);
    expect(tax.typed_property_pct).toBe(100);
    expect(tax.max_schema_depth).toBe(0);
  });

  it("computes description quality, duplicate detection, typing coverage, depth, and tokens per tool", () => {
    const tools = [
      {
        name: "tool_a",
        description: "First tool description.",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", description: "Repeated helper text" },
            tags: {
              type: "array",
              description: "List of filter objects",
              items: {
                type: "object",
                properties: {
                  key: { enum: ["a", "b"], description: "  repeated   HELPER text  " },
                  val: { oneOf: [{ type: "string" }, { type: "number" }], description: "Value" },
                },
              },
            },
          },
        },
      },
      {
        name: "tool_b",
        description: "Second tool description.",
        inputSchema: {
          type: "object",
          properties: {
            raw: { description: "Untyped property" },
            flex: { anyOf: [{ type: "boolean" }, { type: "null" }] },
            union_type: { type: ["string", "null"], description: "Nullable string" },
          },
        },
      },
    ];

    const tax = measureSchemaTax(tools);
    expect(tax.tool_count).toBe(2);
    expect(tax.described_tools).toBe(2);
    expect(tax.tool_description_coverage_pct).toBe(100);
    expect(tax.total_properties).toBe(7);
    expect(tax.described_properties).toBe(6);
    expect(tax.schema_description_coverage_pct).toBe(85.71);
    // 6 of 7 properties have explicit type / enum / oneOf / anyOf (`raw` is untyped)
    expect(tax.typed_property_pct).toBe(85.71);
    // root(0) -> tags(1) -> items(2) -> val(3) -> oneOf(4)
    expect(tax.max_schema_depth).toBe(4);
    // "repeated helper text" appears twice -> 1 duplicate
    expect(tax.duplicate_description_count).toBe(1);
    expect(tax.duplicate_description_samples[0]).toEqual({
      text: "Repeated helper text",
      count: 2,
    });
    expect(tax.schema_tokens_per_tool).toBeCloseTo(tax.schema_est_tokens / 2, 1);
    expect(tax.avg_description_chars).toBeGreaterThan(0);
    expect(tax.description_count).toBe(8);
    expect(tax.total_description_slots).toBe(9);
  });
});

describe("runPerfSuite extended comparative metrics", () => {
  it("collects cold-start distribution, concurrency ramp, memory telemetry, schema quality, and clean protocol checks", async () => {
    const report = await runPerfSuite({
      serverConfig: {
        name: "mock-good",
        command: process.execPath,
        args: [goodServerPath],
        probeCalls: [{ label: "echo", tool: "echo_json", args: { query: "poe2" } }],
      },
      iterations: 2,
      concurrency: 5,
      coldStartRuns: 3,
      concurrencyLevels: [1, 3, 5],
      runProtocolChecks: true,
    });

    // Existing 7-check Grade A behavior stays intact
    expect(report.grading.total_checks).toBe(7);
    expect(report.grading.passed_checks).toBe(7);
    expect(report.grading.grade).toBe("A");
    expect(report.stdout_framing_clean).toBe(true);
    expect(report.config.thresholds).toEqual(DEFAULT_THRESHOLDS);

    // Multi-run cold-start distribution
    expect(report.cold_start.cold_start_runs).toBe(3);
    expect(report.cold_start.cold_start_samples_ms).toHaveLength(3);
    expect(report.cold_start.cold_start_stats.count).toBe(3);
    expect(report.extended_metrics.cold_start.runs).toBe(3);
    expect(report.extended_metrics.cold_start.stats.p50).toBeGreaterThanOrEqual(0);
    expect(report.extended_metrics.cold_start.stats.p95).toBeGreaterThanOrEqual(
      report.extended_metrics.cold_start.stats.p50,
    );

    // Multi-tier concurrency ramp
    expect(report.extended_metrics.concurrency_ramp).toHaveLength(3);
    expect(report.extended_metrics.concurrency_ramp.map((t: { level: number }) => t.level)).toEqual([
      1, 3, 5,
    ]);
    for (const tier of report.extended_metrics.concurrency_ramp) {
      expect(tier.rps).toBeGreaterThan(0);
      expect(tier.p50_ms).toBeGreaterThanOrEqual(0);
      expect(tier.p95_ms).toBeGreaterThanOrEqual(tier.p50_ms);
      expect(tier.p99_ms).toBeGreaterThanOrEqual(tier.p95_ms);
      expect(tier.error_rate_pct).toBe(0);
      expect(tier.success_pct).toBe(100);
    }
    expect(report.concurrency_stress.sent).toBe(5);
    expect(report.concurrency_stress.all_matched).toBe(true);

    // Memory telemetry keys always present
    const mem = report.extended_metrics.memory;
    expect(mem).toHaveProperty("idle_rss_mb");
    expect(mem).toHaveProperty("post_probe_rss_mb");
    expect(mem).toHaveProperty("post_burst_rss_mb");
    expect(mem).toHaveProperty("rss_growth_mb");
    if (mem.idle_rss_mb !== null && mem.post_burst_rss_mb !== null) {
      expect(mem.rss_growth_mb).toBeCloseTo(mem.post_burst_rss_mb - mem.idle_rss_mb, 2);
    }

    // Protocol & error-envelope checks
    const proto = report.extended_metrics.protocol_checks;
    expect(proto.skipped).toBe(false);
    expect(proto.ping.status).toBe("ok");
    expect(proto.ping.supported).toBe(true);
    expect(typeof proto.ping.rtt_ms).toBe("number");
    expect(proto.unknown_tool.handled_cleanly).toBe(true);
    expect(proto.unknown_tool.mode).toBe("isError");
    expect(proto.unknown_tool.stack_trace_leak).toBe(false);
    expect(proto.malformed_json_line.status).toBe("resilient");
    expect(proto.malformed_json_line.resilient).toBe(true);
    expect(proto.malformed_json_line.next_request_ok).toBe(true);

    // Response byte/token/density stats
    expect(proto.response_stats.json_valid_pct).toBe(100);
    expect(proto.response_stats.per_probe[0].json_valid).toBe(true);
    expect(proto.response_stats.per_probe[0].top_level_keys).toBe(3);
    expect(proto.response_stats.per_probe[0].bytes_per_key).toBeGreaterThan(0);

    // Quality summary reflects extended metrics cleanly
    expect(report.quality_summary.cold_start_runs).toBe(3);
    expect(report.quality_summary.concurrency_levels_tested).toEqual([1, 3, 5]);
    expect(report.quality_summary.ping_status).toBe("ok");
    expect(report.quality_summary.unknown_tool_clean).toBe(true);
    expect(report.quality_summary.malformed_json_resilient).toBe(true);
    expect(report.quality_summary.response_json_valid_pct).toBe(100);
    expect(report.quality_summary.typed_property_pct).toBe(100);
    expect(report.quality_summary.duplicate_description_count).toBe(0);
  });

  it("marks unsupported ping, flags stack trace leaks, handles clean close on malformed JSON, and tracks non-JSON responses", async () => {
    const report = await runPerfSuite({
      serverConfig: {
        name: "mock-quirky",
        command: process.execPath,
        args: [quirkyServerPath],
        probeCalls: [{ label: "plain", tool: "plain_text", args: {} }],
      },
      iterations: 1,
      concurrency: 2,
      runProtocolChecks: true,
    });

    const proto = report.extended_metrics.protocol_checks;
    expect(proto.ping.status).toBe("unsupported");
    expect(proto.ping.supported).toBe(false);
    expect(proto.ping.error_code).toBe(-32601);

    expect(proto.unknown_tool.handled_cleanly).toBe(false);
    expect(proto.unknown_tool.stack_trace_leak).toBe(true);

    expect(proto.malformed_json_line.status).toBe("clean_close");
    expect(proto.malformed_json_line.resilient).toBe(true);
    expect(proto.malformed_json_line.clean_close).toBe(true);

    expect(proto.response_stats.json_valid_pct).toBe(0);
    expect(proto.response_stats.per_probe[0].top_level_keys).toBeNull();
    expect(proto.response_stats.per_probe[0].bytes_per_key).toBeNull();

    // Schema quality detects duplicate description and untyped property
    expect(report.extended_metrics.schema_quality.duplicate_description_count).toBe(1);
    expect(report.extended_metrics.schema_quality.typed_property_pct).toBe(50);

    // Default concurrency ramp derived from concurrency=2 is [1, 2]
    expect(report.quality_summary.concurrency_levels_tested).toEqual([1, 2]);
  });

  it("accepts clean JSON-RPC error responses for unknown tools and respects runProtocolChecks=false", async () => {
    const withChecks = await runPerfSuite({
      serverConfig: {
        name: "mock-rpc-err",
        command: process.execPath,
        args: [rpcErrorServerPath],
      },
      iterations: 1,
      concurrency: 0,
      runProtocolChecks: true,
    });

    expect(withChecks.extended_metrics.protocol_checks.unknown_tool.status).toBe("clean_rpc_error");
    expect(withChecks.extended_metrics.protocol_checks.unknown_tool.handled_cleanly).toBe(true);
    expect(withChecks.extended_metrics.protocol_checks.unknown_tool.error_code).toBe(-32602);
    expect(withChecks.extended_metrics.protocol_checks.unknown_tool.stack_trace_leak).toBe(false);

    const skipped = await runPerfSuite({
      serverConfig: {
        name: "mock-rpc-err",
        command: process.execPath,
        args: [rpcErrorServerPath],
      },
      iterations: 1,
      concurrency: 0,
      runProtocolChecks: false,
    });

    expect(skipped.extended_metrics.protocol_checks.skipped).toBe(true);
    expect(skipped.extended_metrics.protocol_checks.ping).toBeNull();
  });
});
