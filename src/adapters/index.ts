import {
  createExileMcpMcpHandler,
  EXILE_MCP_TOOLS,
  EXILE_MCP_VERSION,
  type ExileMcpServerOptions,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "../mcp/server.js";
import { getExposedToolsForProfile, type McpProfile } from "../mcp/profile.js";

export interface AdapterProfileOptions {
  /** Tool profile to expose: "core" (10 tools including poe2_module) or "full" (all 68 tools). Defaults to "full". */
  profile?: McpProfile;
}

export interface OpenAiToolDefinition {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export interface AnthropicToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export class ExileMcpToolError extends Error {
  readonly statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = "ExileMcpToolError";
    this.statusCode = statusCode;
  }
}

function normalizeSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...schema };
  if (copy.type === "object" && copy.properties && typeof copy.properties === "object") {
    const props: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(copy.properties as Record<string, unknown>)) {
      if (val && typeof val === "object" && !Array.isArray(val)) {
        props[key] = normalizeSchema(val as Record<string, unknown>);
      } else {
        props[key] = val;
      }
    }
    copy.properties = props;
  }
  if (copy.type === "array" && copy.items === undefined) {
    copy.items = {};
  }
  return copy;
}

function summarizeOperationDescription(description: string, maxLen = 80): string {
  const normalized = description.replace(/\s+/g, " ").trim();
  const sentenceEnd = normalized.search(/\.\s/);
  const first = sentenceEnd !== -1 ? normalized.slice(0, sentenceEnd + 1) : normalized;
  if (first.length <= maxLen) return first;
  return `${first.slice(0, maxLen - 3).trimEnd()}...`;
}

/**
 * Returns OpenAI / xAI (Grokbot) / OpenRouter / LiteLLM / LangChain / CrewAI
 * compatible function-calling tool definitions for `exile-mcp` tools.
 */
export function getOpenAiTools(opts: AdapterProfileOptions = {}): OpenAiToolDefinition[] {
  const tools = getExposedToolsForProfile(EXILE_MCP_TOOLS, opts.profile ?? "full");
  return tools.map((tool) => ({
    type: "function",
    function: {
      name: tool.name,
      description: tool.description,
      parameters: normalizeSchema(tool.inputSchema as unknown as Record<string, unknown>),
    },
  }));
}

/**
 * Returns Anthropic SDK / Claude Messages API compatible tool definitions
 * (`{ name, description, input_schema }`) for `exile-mcp` tools.
 */
export function getAnthropicTools(opts: AdapterProfileOptions = {}): AnthropicToolDefinition[] {
  const tools = getExposedToolsForProfile(EXILE_MCP_TOOLS, opts.profile ?? "full");
  return tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: normalizeSchema(tool.inputSchema as unknown as Record<string, unknown>),
  }));
}

/**
 * Builds an OpenAPI 3.1.0 specification exposing `GET /health` and
 * `POST /api/tools/{name}` for `exile-mcp` tools.
 * Compatible with Grokbot HTTP tools, Custom GPTs, OpenWebUI, and n8n.
 */
export function getOpenApiSpec(
  baseUrl = "http://localhost:8091",
  opts: AdapterProfileOptions = {},
): Record<string, unknown> {
  const tools = getExposedToolsForProfile(EXILE_MCP_TOOLS, opts.profile ?? "full");
  const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, "") || "http://localhost:8091";
  const paths: Record<string, unknown> = {
    "/health": {
      get: {
        operationId: "getHealth",
        summary: "Health check",
        description: "Verify that the exile-mcp HTTP server is healthy.",
        responses: {
          "200": {
            description: "Server health status",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    ok: { type: "boolean" },
                    service: { type: "string" },
                    version: { type: "string" },
                  },
                  required: ["ok", "service", "version"],
                },
              },
            },
          },
        },
      },
    },
  };

  for (const tool of tools) {
    const schema = normalizeSchema(tool.inputSchema as unknown as Record<string, unknown>);
    const requiredFields = Array.isArray(schema.required) ? (schema.required as string[]) : [];
    paths[`/api/tools/${tool.name}`] = {
      post: {
        operationId: tool.name,
        summary: summarizeOperationDescription(tool.description, 80),
        description: tool.description,
        security: [{ bearerAuth: [] }, {}],
        requestBody: {
          required: requiredFields.length > 0,
          content: {
            "application/json": {
              schema,
            },
          },
        },
        responses: {
          "200": {
            description: `Structured JSON output from ${tool.name}`,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  additionalProperties: true,
                },
              },
            },
          },
          "400": {
            description: "Invalid input or tool execution error",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { error: { type: "string" } },
                },
              },
            },
          },
          "401": {
            description: "Unauthorized (missing or invalid bearer token)",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { error: { type: "string" } },
                },
              },
            },
          },
        },
      },
    };
  }

  return {
    openapi: "3.1.0",
    info: {
      title: "exile-mcp PoE2 1.0 Intelligence API",
      version: EXILE_MCP_VERSION,
      description:
        "Standalone, MIT-licensed Path of Exile 2 (1.0) crafting MDP solver, PoB2 build auditor, 0-FP regex compiler, Trade2 URL builder, and live meta/price API.",
      license: {
        name: "MIT",
        url: "https://opensource.org/licenses/MIT",
      },
    },
    servers: [{ url: normalizedBaseUrl }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: "http",
          scheme: "bearer",
        },
      },
    },
    paths,
  };
}

/**
 * Executes an `exile-mcp` tool using an existing MCP handler instance and returns
 * its parsed structured JSON result with provenance metadata.
 */
export async function executeExileMcpToolWithHandler(
  handle: (req: JsonRpcRequest) => Promise<JsonRpcResponse | null>,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Record<string, unknown>> {
  const res = await handle({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });

  if (!res) {
    throw new ExileMcpToolError(`Empty response from tool "${name}".`, 500);
  }

  if (res.error) {
    const statusCode = res.error.code === -32601 ? 404 : 400;
    throw new ExileMcpToolError(res.error.message, statusCode);
  }

  const result = res.result as
    | {
        isError?: boolean;
        structuredContent?: Record<string, unknown>;
        content?: Array<{ type?: string; text?: string }>;
      }
    | undefined;

  if (result?.isError) {
    const errText = result.content?.[0]?.text || `Tool "${name}" failed.`;
    throw new ExileMcpToolError(errText, 400);
  }

  if (result?.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }

  const rawText = result?.content?.[0]?.text;
  if (rawText) {
    const parsed = JSON.parse(rawText) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { data: parsed };
  }

  return {};
}

/**
 * Executes an `exile-mcp` tool in-process via the MCP handler and returns
 * its parsed structured JSON result with provenance metadata.
 */
export async function executeExileMcpTool(
  name: string,
  args: Record<string, unknown> = {},
  opts: ExileMcpServerOptions = {},
): Promise<Record<string, unknown>> {
  return executeExileMcpToolWithHandler(createExileMcpMcpHandler(opts), name, args);
}
