import { existsSync, readFileSync, statSync } from "node:fs";
import type { ModPoolSpec } from "../types.js";
import { EXILE_MCP_VERSION } from "../version.js";
import {
  parseClientElicitationCapabilities,
  type ClientElicitationCapabilities,
} from "./elicitation.js";
import { formatNextToolHints, type NextToolHint } from "./nextToolHints.js";
import {
  getExposedToolsForProfile,
  resolveMcpProfile,
  type McpProfile,
} from "./profile.js";
import {
  ALLOWED_MCP_PROTOCOL_VERSIONS,
  EXILE_MCP_PROMPTS,
  EXILE_MCP_RESOURCES,
  EXILE_MCP_RESOURCE_TEMPLATES,
  EXILE_MCP_TOOLS,
  EXILE_MCP_TOOL_TITLES,
  MCP_LIST_CACHE_SCOPE,
  MCP_LIST_CACHE_TTL_MS,
  MCP_LIST_RESULT_TYPE,
  renderPrompt,
  SERVER_CAPABILITIES,
  SERVER_INSTRUCTIONS,
  type McpPromptDefinition,
  type McpResourceDefinition,
  type McpResourceTemplateDefinition,
  type McpToolAnnotations,
  type McpToolDefinition,
} from "./schemas.js";
import { createMcpTaskManager } from "./tasks.js";
import type { UpdateAvailableNotice, UpdateCheckResult } from "./upgrade.js";

export {
  ALLOWED_MCP_PROTOCOL_VERSIONS,
  EXILE_MCP_PROMPTS,
  EXILE_MCP_RESOURCES,
  EXILE_MCP_RESOURCE_TEMPLATES,
  EXILE_MCP_TOOLS,
  EXILE_MCP_TOOL_TITLES,
  EXILE_MCP_VERSION,
  type McpPromptDefinition,
  type McpResourceDefinition,
  type McpResourceTemplateDefinition,
  type McpToolAnnotations,
  type McpToolDefinition,
};

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

export interface ExileMcpServerOptions {
  /** Optional mod-pool resolver override. Defaults to the bundled PoE2 mod pools. */
  resolvePool?: (baseOrClass: string) => ModPoolSpec | null;
  /** Optional directory containing bundled or custom mod-pool JSON files. */
  dataPath?: string;
  /** PoE2 patch label stamped in provenance (default: "1.0.0"). */
  patch?: string;
  /** Default PoE2 league for Trade2 and live price/meta lookups. */
  defaultLeague?: string;
  /** Test/embedding hook: fetch used for live Trade2 comp pricing (defaults to global fetch). */
  tradeFetchImpl?: typeof fetch;
  /** Live Trade2 comps in poe2_price_item (default true unless EXILE_MCP_LIVE_COMPS=0). */
  liveComps?: boolean;
  /** Optional update check override for MCP session startup (default: enabled outside VITEST). */
  updateCheck?: boolean | (() => Promise<UpdateCheckResult | null>);
  /** MCP tool surface profile: "core" (10 core tools including poe2_module dispatcher) or "full" (all tools). */
  profile?: McpProfile;
  /** Allow tools to read local files/directories from disk (default: true for local stdio, false for --http unless --allow-local-files is passed). */
  allowLocalFiles?: boolean;
}

export type ToolErrorKind =
  | "invalid_input"
  | "rate_limited"
  | "upstream_blocked"
  | "upstream_http_error"
  | "network_error"
  | "engine_unavailable"
  | "tool_failed";

export interface ClassifiedToolError {
  error: ToolErrorKind;
  message: string;
  tool: string;
  status?: number;
}

/** Classify a caught MCP tool error into a structured taxonomy for clients. */
export function classifyToolError(tool: string, err: unknown): ClassifiedToolError {
  const message = err instanceof Error ? err.message : String(err);
  const errName = err instanceof Error ? err.name : "";
  if (errName === "Trade2RequestError") {
    const rec = err as { code?: string; status?: number };
    const status = typeof rec.status === "number" ? rec.status : 0;
    if (rec.code === "rate_limited") {
      return { error: "rate_limited", message, tool, status: status || 429 };
    }
    if (status === 403 || /\b(?:cloudflare|captcha|turnstile|forbidden|blocked)\b/i.test(message)) {
      return { error: "upstream_blocked", message, tool, ...(status ? { status } : {}) };
    }
    if (status >= 400) {
      return { error: "upstream_http_error", message, tool, status };
    }
    return { error: "network_error", message, tool };
  }
  if (errName === "Trade2StatsUnavailableError" || errName === "Trade2SoftTimeoutError") {
    const rec = err as { status?: number };
    const status = errName === "Trade2StatsUnavailableError" && typeof rec.status === "number" ? rec.status : undefined;
    return { error: "network_error", message, tool, ...(status ? { status } : {}) };
  }
  if (errName === "Trade2UnresolvedStatsError" || errName === "KnowledgeQueryError") {
    return { error: "invalid_input", message, tool };
  }
  if (errName === "NoEngineError" || errName === "EngineError") {
    return { error: "engine_unavailable", message, tool };
  }
  if (/(?:\b429\b|rate[- ]?limit|too many requests)/i.test(message)) {
    return { error: "rate_limited", message, tool, status: 429 };
  }
  if (/(?:\b403\b|cloudflare|captcha|turnstile|forbidden|upstream.*blocked)/i.test(message)) {
    const m = message.match(/\bHTTP\s+(\d{3})\b/i);
    return { error: "upstream_blocked", message, tool, status: m ? Number(m[1]) : 403 };
  }
  const httpMatch = message.match(/\b(?:HTTP|status)\s*[:=]?\s*([45]\d{2})\b/i);
  if (httpMatch) {
    return { error: "upstream_http_error", message, tool, status: Number(httpMatch[1]) };
  }
  if (
    /(?:no calc engine configured|POB_ENGINE_URL|EXILE_MCP_POB_SRC|LUAJIT|PoB2?\s+engine\s+(?:not installed|unavailable|failed|missing|error))/i.test(
      message,
    )
  ) {
    return { error: "engine_unavailable", message, tool };
  }
  if (/(?:ECONNRESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|fetch failed|network error|timed out|aborted)/i.test(message)) {
    return { error: "network_error", message, tool };
  }
  if (/\b(?:invalid|required|must be|missing|unknown action|not found in PoB|cannot be empty|expected)\b/i.test(message)) {
    return { error: "invalid_input", message, tool };
  }
  return { error: "tool_failed", message, tool };
}

export type ProvenanceConfidence =
  | "authoritative"
  | "live_market"
  | "community_estimate"
  | "heuristic"
  | "unverified";

const RULES_ENGINE_VERIFIED_TOOLS = new Set<string>([
  "exile-mcp_status",
  "poe2_regex",
  "poe2_explain_mechanic",
  "poe2_search_knowledge",
  "poe2_check_copy",
  "poe2_entity",
  "poe2_parse_item",
  "poe2_mod_pool",
  "poe2_craft_odds",
  "poe2_craft_sweetspot",
  "poe2_craft_plan",
  "poe2_craft_next",
  "poe2_craft_coach",
  "poe2_craft_validate",
  "poe2_pob_audit",
  "poe2_whatif",
  "poe2_pob_tree",
  "poe2_pob_spirit",
  "poe2_pob_fix_gaps",
  "poe2_pob_supports",
  "poe2_pob_tree_next",
  "poe2_anoint_plan",
  "poe2_rune_compare",
  "poe2_upgrade_efficiency",
  "poe2_pob_weights",
  "poe2_pob_compare",
  "poe2_boss_readiness",
  "poe2_jewel_recommend",
  "poe2_pob_roadmap",
  "poe2_import_build_file",
  "poe2_pob_patch_impact",
  "poe2_map_clear",
  "poe2_explain_calc",
  "poe2_trade_url",
  "poe2_trade_bases",
  "poe2_trade_craft_snipe",
  "poe2_trade_craft_fix_snipe",
  "poe2_trade_upgrade_search",
  "poe2_trade_upgrade",
  "poe2_trade_exchange",
  "poe2_trade_joint_cart",
  "poe2_trade_semi_finished",
  "poe2_bulk_craft",
  "poe2_profit_craft",
  "poe2_econ_arbitrage",
  "poe2_price_item",
  "poe2_price_batch",
  "poe2_farming_kit",
  "poe2_filter_audit",
  "poe2_filter_patch",
  "poe2_filter_generate",
  "poe2_filter_restyle",
  "poe2_client_log",
  "poe2_memory",
  "poe2_module",
]);

const LIVE_MARKET_TOOLS = new Set<string>([
  "poe2_prices_live",
  "poe2_trade_search",
  "poe2_meta_live",
  "poe2_meta_snapshot",
  "poe2_ninja_builds",
]);

const COMMUNITY_ESTIMATE_TOOLS = new Set<string>([
  "poe2_boss_ev",
  "poe2_craft_odds",
  "poe2_craft_sweetspot",
  "poe2_craft_plan",
  "poe2_trade_semi_finished",
]);

const HEURISTIC_TOOLS = new Set<string>([
  "poe2_farming_strategy",
  "poe2_commander_plan",
  "poe2_hype_scan",
  "poe2_creator_pulse",
  "poe2_build_guides",
]);

export interface RulesEngineCheckOptions {
  includeWiki?: boolean;
}

export function isRulesEngineVerified(
  data: unknown,
  toolName?: string,
  checkOpts: RulesEngineCheckOptions = {},
): boolean {
  // Allowlist-by-default: unknown or non-allowlisted tools are never marked verified.
  if (!toolName || !RULES_ENGINE_VERIFIED_TOOLS.has(toolName)) return false;
  if (checkOpts.includeWiki) return false;

  if (data && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;

    if (obj.pricingMethod === "heuristic_fallback") return false;
    if (obj.verdict === "invalid" || obj.verdict === "unverified-rules-used" || obj.verdict === "unknown") {
      return false;
    }
    if ("matched" in obj && obj.matched === null) return false;
    if (obj.provenance === "provisional_pre_launch_heuristic") return false;
    if ("wiki_summary" in obj && obj.wiki_summary !== null && obj.wiki_summary !== undefined) return false;

    const method = typeof obj.method === "string" ? obj.method : undefined;
    const calc = typeof obj.calculation === "string" ? obj.calculation : undefined;
    if (method === "unavailable" || method === "heuristic_fallback" || method === "heuristic_estimate") return false;
    if (calc === "pathing_only" || calc === "candidates_only" || calc === "heuristic_fallback") return false;

    const validation = obj.validation;
    if (validation && typeof validation === "object" && !Array.isArray(validation)) {
      const vVerdict = (validation as Record<string, unknown>).verdict;
      if (vVerdict === "invalid" || vVerdict === "unverified-rules-used") return false;
    }

    const nestedProv = obj.provenance;
    if (nestedProv && typeof nestedProv === "object" && !Array.isArray(nestedProv)) {
      const np = nestedProv as Record<string, unknown>;
      if (np.calculation_method === "heuristic_fallback" || np.calculation_method === "unavailable") {
        return false;
      }
      if (np.pool_provenance === "provisional_pre_launch_heuristic") return false;
    }

    if (toolName === "poe2_module" && Array.isArray(obj.results)) {
      return obj.results.every((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return false;
        const rec = entry as Record<string, unknown>;
        if (rec.ok !== true) return false;
        const res = rec.result;
        if (!res || typeof res !== "object" || Array.isArray(res)) return false;
        const prov = (res as Record<string, unknown>).provenance;
        if (!prov || typeof prov !== "object" || Array.isArray(prov)) return false;
        return (prov as Record<string, unknown>).verifiedByRulesEngine === true;
      });
    }
  }
  return true;
}

export function computeProvenanceConfidence(
  data: unknown,
  toolName: string | undefined,
  verifiedByRulesEngine: boolean,
  checkOpts: RulesEngineCheckOptions = {},
): ProvenanceConfidence {
  if (data && typeof data === "object" && !Array.isArray(data)) {
    const obj = data as Record<string, unknown>;
    if ("matched" in obj && obj.matched === null) return "unverified";
    if (obj.verdict === "invalid" || obj.verdict === "unverified-rules-used" || obj.verdict === "unknown") {
      return "unverified";
    }
    if (obj.method === "unavailable") return "unverified";
    if (obj.pricingMethod === "heuristic_fallback") return "heuristic";
    if (obj.provenance === "provisional_pre_launch_heuristic") return "heuristic";
    if (obj.pricingMethod === "live_comps") return "live_market";

    const nestedProv = obj.provenance;
    if (nestedProv && typeof nestedProv === "object" && !Array.isArray(nestedProv)) {
      const np = nestedProv as Record<string, unknown>;
      if (np.calculation_method === "heuristic_fallback") return "heuristic";
      if (np.calculation_method === "unavailable") return "unverified";
    }
    const validation = obj.validation;
    if (validation && typeof validation === "object" && !Array.isArray(validation)) {
      const vVerdict = (validation as Record<string, unknown>).verdict;
      if (vVerdict === "invalid" || vVerdict === "unverified-rules-used") return "unverified";
    }
    if (toolName === "poe2_module" && Array.isArray(obj.results)) {
      return verifiedByRulesEngine ? "authoritative" : "unverified";
    }
  }
  if (checkOpts.includeWiki) return "community_estimate";
  if (!toolName) return "unverified";
  if (HEURISTIC_TOOLS.has(toolName)) return "heuristic";
  if (LIVE_MARKET_TOOLS.has(toolName)) return "live_market";
  if (COMMUNITY_ESTIMATE_TOOLS.has(toolName)) return "community_estimate";
  if (verifiedByRulesEngine) return "authoritative";
  return "unverified";
}

function parseClientUiCapabilities(params: Record<string, unknown> | undefined): boolean {
  if (!params || typeof params !== "object") return false;
  const caps = params.capabilities;
  if (!caps || typeof caps !== "object" || Array.isArray(caps)) return false;
  const rec = caps as Record<string, unknown>;
  if (rec.ui && typeof rec.ui === "object") return true;
  if (rec.apps && typeof rec.apps === "object") return true;
  const exts = rec.extensions;
  if (exts && typeof exts === "object" && !Array.isArray(exts)) {
    const extRec = exts as Record<string, unknown>;
    if ("io.modelcontextprotocol/ui" in extRec || "ui" in extRec || "mcp-app" in extRec) {
      return true;
    }
  }
  const exp = rec.experimental;
  if (exp && typeof exp === "object" && !Array.isArray(exp)) {
    const expRec = exp as Record<string, unknown>;
    if ("io.modelcontextprotocol/ui" in expRec || "ui" in expRec || "mcpApps" in expRec) {
      return true;
    }
  }
  return false;
}

function stripUiCardFromRecord(record: Record<string, unknown>): Record<string, unknown> {
  if (!("ui_card" in record)) return record;
  const copy = { ...record };
  delete copy.ui_card;
  return copy;
}

export interface ToolTimingEntry {
  tool: string;
  started_at: string;
  duration_ms: number;
  ok: boolean;
  error_category?: string;
}

const MAX_RECENT_TOOL_TIMINGS = 20;
const RECENT_TOOL_TIMINGS: ToolTimingEntry[] = [];

function recordToolTiming(entry: ToolTimingEntry): void {
  RECENT_TOOL_TIMINGS.push(entry);
  if (RECENT_TOOL_TIMINGS.length > MAX_RECENT_TOOL_TIMINGS) {
    RECENT_TOOL_TIMINGS.splice(0, RECENT_TOOL_TIMINGS.length - MAX_RECENT_TOOL_TIMINGS);
  }
}

export function getRecentToolTimings(): ToolTimingEntry[] {
  return RECENT_TOOL_TIMINGS.map((e) => ({ ...e }));
}

export type ToolResultLike = {
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

/**
 * Attaches `update_available` to a tool result while keeping `content[0].text`
 * and `structuredContent` byte-identical (compact JSON, no pretty-print drift).
 * Plain-text payloads get the one-line `update available: x → y` summary appended.
 * Returns true only when the notice was actually attached.
 */
export function attachUpdateAvailableNotice(resObj: ToolResultLike, notice: UpdateAvailableNotice): boolean {
  const structured =
    resObj.structuredContent &&
    typeof resObj.structuredContent === "object" &&
    !Array.isArray(resObj.structuredContent)
      ? resObj.structuredContent
      : null;
  if (structured) {
    if ("update_available" in structured) return false;
    const enriched = { ...structured, update_available: notice };
    resObj.structuredContent = enriched;
    const first = resObj.content?.[0];
    if (first && typeof first.text === "string" && first.text.startsWith("{")) {
      const omitUiCard = "ui_card" in structured && !first.text.includes('"ui_card"');
      first.text = JSON.stringify(omitUiCard ? stripUiCardFromRecord(enriched) : enriched);
    }
    if (Array.isArray(resObj.content)) {
      const banner = `Update available: exile-mcp v${notice.current} → v${notice.latest} (upgrade: ${notice.upgrade_command})`;
      if (!resObj.content.some((c) => typeof c.text === "string" && c.text.includes(banner))) {
        resObj.content.push({ type: "text", text: banner });
      }
    }
    return true;
  }
  const first = resObj.content?.[0];
  if (!first || typeof first.text !== "string") return false;
  if (first.text.startsWith("{")) {
    try {
      const parsed = JSON.parse(first.text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if ("update_available" in record) return false;
        first.text = JSON.stringify({ ...record, update_available: notice });
        return true;
      }
    } catch {
      // Not JSON: fall through to the plain-text one-liner
    }
  }
  if (first.text.includes(notice.summary)) return false;
  first.text = `${first.text}${first.text.endsWith("\n") ? "" : "\n"}${notice.summary}`;
  return true;
}

/**
 * Attaches `next_tools` to a tool result while keeping `content[0].text` and
 * `structuredContent` byte-identical (compact JSON). Plain-text error payloads
 * get one trailing `Next: ...` line. Returns true only when hints were added.
 */
export function attachNextToolHints(resObj: ToolResultLike, hints: readonly NextToolHint[]): boolean {
  if (hints.length === 0) return false;
  const structured =
    resObj.structuredContent &&
    typeof resObj.structuredContent === "object" &&
    !Array.isArray(resObj.structuredContent)
      ? resObj.structuredContent
      : null;
  if (structured) {
    if ("next_tools" in structured) return false;
    const enriched = { ...structured, next_tools: hints };
    resObj.structuredContent = enriched;
    const first = resObj.content?.[0];
    if (first && typeof first.text === "string") {
      if (first.text.startsWith("{")) {
        const omitUiCard = "ui_card" in structured && !first.text.includes('"ui_card"');
        first.text = JSON.stringify(omitUiCard ? stripUiCardFromRecord(enriched) : enriched);
      } else if (!first.text.includes("\nNext: ")) {
        const line = formatNextToolHints(hints);
        first.text = `${first.text}${first.text.endsWith("\n") ? "" : "\n"}${line}`;
      }
    }
    return true;
  }
  const first = resObj.content?.[0];
  if (!first || typeof first.text !== "string") return false;
  if (first.text.startsWith("{")) {
    try {
      const parsed = JSON.parse(first.text) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const record = parsed as Record<string, unknown>;
        if ("next_tools" in record) return false;
        first.text = JSON.stringify({ ...record, next_tools: hints });
        return true;
      }
    } catch {
      // Not JSON: append a plain-text line below
    }
  }
  const line = formatNextToolHints(hints);
  if (first.text.includes("\nNext: ")) return false;
  first.text = `${first.text}${first.text.endsWith("\n") ? "" : "\n"}${line}`;
  return true;
}

export const MAX_TEXT_FILE_BYTES = 5 * 1024 * 1024; // 5 MiB cap for local text file reads
export const MAX_CLIENT_LOG_READ_BYTES = 2 * 1024 * 1024; // 2 MiB tail cap for poe2_client_log local reads

export function resolveTextOrFileInput(raw: string, opts: { allowLocalFiles?: boolean } = {}): string {
  const s = raw.trim();
  if (!s || s.includes("\n") || s.length > 512) return s;
  if (opts.allowLocalFiles === false) {
    if (s.startsWith("@")) {
      throw new Error(
        "Local file access is disabled in HTTP mode. Pass inline text instead, or start the server with --allow-local-files.",
      );
    }
    return s;
  }
  const candidate = s.startsWith("@") ? s.slice(1).trim() : s;
  if (candidate && existsSync(candidate)) {
    let size = 0;
    let isFile = false;
    try {
      const st = statSync(candidate);
      isFile = st.isFile();
      size = st.size;
    } catch {
      return s;
    }
    if (!isFile) return s;
    if (size > MAX_TEXT_FILE_BYTES) {
      throw new Error(`Input file exceeds ${MAX_TEXT_FILE_BYTES} byte safety limit (${size} bytes).`);
    }
    try {
      return readFileSync(candidate, "utf8").trim();
    } catch {
      return s;
    }
  }
  return s;
}

export function parseLeagueMode(mode: unknown): "sc" | "hc" | "ssf" | "hcssf" | undefined {
  if (typeof mode !== "string") return undefined;
  const m = mode.trim().toLowerCase();
  if (m === "sc" || m === "hc" || m === "ssf" || m === "hcssf") return m;
  return undefined;
}

type ServerDispatchModule = typeof import("./serverDispatch.js");
type ServerDispatchInstance = ReturnType<ServerDispatchModule["createServerDispatch"]>;

let dispatchModulePromise: Promise<ServerDispatchModule> | null = null;

function loadDispatchModule(): Promise<ServerDispatchModule> {
  if (!dispatchModulePromise) {
    dispatchModulePromise = import("./serverDispatch.js");
  }
  return dispatchModulePromise;
}

const DEFAULT_PATCH_FALLBACK = "1.0.1";

/**
 * Creates a transport-agnostic JSON-RPC 2.0 MCP request handler for `exile-mcp`.
 * Can be mounted over stdio (`cli.ts`), Node HTTP (`Streamable HTTP`), or invoked directly in-process.
 *
 * Startup-safe methods (`initialize`, `server/discover`, `tools/list`, `resources/list`,
 * `resources/templates/list`, `prompts/list`, `prompts/get`, `ping`, `tasks/*`) execute with
 * zero domain module imports. Domain execution (`tools/call`, `resources/read`,
 * `completion/complete`) is dynamically loaded on first use.
 */
export function createExileMcpMcpHandler(opts: ExileMcpServerOptions = {}) {
  const profile = resolveMcpProfile({ profile: opts.profile });
  const allowLocalFiles = opts.allowLocalFiles ?? true;
  const resolveLocalText = (raw: string) => resolveTextOrFileInput(raw, { allowLocalFiles });
  const exposedTools = getExposedToolsForProfile(EXILE_MCP_TOOLS, profile);
  const patch = opts.patch ?? DEFAULT_PATCH_FALLBACK;
  const defaultLeague = opts.defaultLeague;
  let clientElicitationCaps: ClientElicitationCapabilities = { form: false, url: false };
  let clientSupportsUi = false;
  let clientInfo: { name?: string; version?: string } = {};
  let latestUpdateNotice: UpdateAvailableNotice | null = null;
  let updateNotifiedThisSession = false;
  let updateCheckStarted = false;
  let offlineUpdateNoticePromise: Promise<void> | null = null;
  const taskManager = createMcpTaskManager();
  let dispatchPromise: Promise<{ mod: ServerDispatchModule; dispatch: ServerDispatchInstance }> | null = null;

  const getDispatch = (handleFn: (req: JsonRpcRequest) => Promise<JsonRpcResponse | null>) => {
    if (!dispatchPromise) {
      dispatchPromise = loadDispatchModule().then((mod) => ({
        mod,
        dispatch: mod.createServerDispatch({
          opts,
          profile,
          allowLocalFiles,
          exposedTools,
          patch,
          defaultLeague,
          resolveLocalText,
          getClientInfo: () => clientInfo,
          getLatestUpdateNotice: () => latestUpdateNotice,
          hasNotifiedUpdate: () => updateNotifiedThisSession,
          markUpdateNotified: () => {
            updateNotifiedThisSession = true;
          },
          classifyToolError,
          attachUpdateAvailableNotice,
          attachNextToolHints,
          parseLeagueMode,
          recordToolTiming,
          handleRecursive: handleFn,
        }),
      }));
    }
    return dispatchPromise;
  };

  const startBackgroundUpdateCheck = () => {
    if (updateCheckStarted) return;
    updateCheckStarted = true;
    if (opts.updateCheck === false) return;
    const isTestEnv = Boolean(process.env.VITEST || process.env.NODE_ENV === "test");
    const isCiEnv = process.env.CI === "true" || process.env.CI === "1";
    const hasOfflineOverride =
      typeof opts.updateCheck !== "function" &&
      Boolean(process.env.EXILE_MCP_LATEST?.trim());
    if (!hasOfflineOverride && opts.updateCheck === undefined && isTestEnv) return;
    if (
      !hasOfflineOverride &&
      typeof opts.updateCheck !== "function" &&
      (process.env.EXILE_MCP_NO_UPDATE_CHECK === "1" ||
        process.env.DO_NOT_TRACK === "1" ||
        (opts.updateCheck === undefined && isCiEnv))
    ) {
      return;
    }

    const p = import("./upgrade.js")
      .then(async (upgrade) => {
        // Offline-safe path: an explicit EXILE_MCP_LATEST (or injected test result) needs no cache or network.
        if (typeof opts.updateCheck !== "function") {
          const knownLatest = upgrade.readKnownLatestVersion();
          if (knownLatest) {
            latestUpdateNotice = upgrade.buildKnownLatestUpdateNotice(EXILE_MCP_VERSION, knownLatest);
            if (latestUpdateNotice) return;
          }
        }
        if (opts.updateCheck === undefined && isTestEnv) return;
        if (
          process.env.EXILE_MCP_NO_UPDATE_CHECK === "1" ||
          process.env.DO_NOT_TRACK === "1" ||
          (opts.updateCheck === undefined && isCiEnv)
        ) {
          return;
        }
        if (typeof opts.updateCheck === "function") {
          const res = await opts.updateCheck();
          latestUpdateNotice = upgrade.buildUpdateAvailableNotice(res);
          return;
        }
        const cached = upgrade.readCachedUpdateCheck({
          currentVersion: EXILE_MCP_VERSION,
          cacheTtlMs: upgrade.DEFAULT_UPDATE_CHECK_TTL_MS,
          automatic: true,
        });
        if (cached) {
          latestUpdateNotice = upgrade.buildUpdateAvailableNotice(cached);
          return;
        }
        const res = await upgrade.checkForUpdate({
          currentVersion: EXILE_MCP_VERSION,
          cacheTtlMs: upgrade.DEFAULT_UPDATE_CHECK_TTL_MS,
          timeoutMs: 3_000,
          automatic: true,
        });
        latestUpdateNotice = upgrade.buildUpdateAvailableNotice(res);
      })
      .catch(() => {});

    if (hasOfflineOverride || typeof opts.updateCheck === "function") {
      offlineUpdateNoticePromise = p;
    }
  };

  return async function handle(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    if (req.id === undefined || req.method.startsWith("notifications/")) return null;
    const id = req.id;

    const reqMeta =
      req.params?._meta && typeof req.params._meta === "object" && !Array.isArray(req.params._meta)
        ? (req.params._meta as Record<string, unknown>)
        : undefined;
    const metaProto = reqMeta?.["io.modelcontextprotocol/protocolVersion"];
    if (metaProto !== undefined && (typeof metaProto !== "string" || !ALLOWED_MCP_PROTOCOL_VERSIONS.has(metaProto))) {
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32022,
          message: "Unsupported protocol version",
          data: { supportedVersions: [...ALLOWED_MCP_PROTOCOL_VERSIONS] },
        },
      };
    }
    const metaClientCaps =
      reqMeta?.["io.modelcontextprotocol/clientCapabilities"] &&
      typeof reqMeta["io.modelcontextprotocol/clientCapabilities"] === "object" &&
      !Array.isArray(reqMeta["io.modelcontextprotocol/clientCapabilities"])
        ? (reqMeta["io.modelcontextprotocol/clientCapabilities"] as Record<string, unknown>)
        : undefined;
    const effectiveElicitationCaps = metaClientCaps
      ? parseClientElicitationCapabilities({ capabilities: metaClientCaps })
      : clientElicitationCaps;
    const effectiveClientSupportsUi = metaClientCaps
      ? parseClientUiCapabilities({ capabilities: metaClientCaps })
      : clientSupportsUi;

    if (req.method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }

    if (req.method === "server/discover") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          supportedVersions: [...ALLOWED_MCP_PROTOCOL_VERSIONS],
          protocolVersion: "2026-07-28",
          serverInfo: { name: "exile-mcp", version: EXILE_MCP_VERSION },
          capabilities: SERVER_CAPABILITIES,
          instructions: SERVER_INSTRUCTIONS,
        },
      };
    }

    if (req.method === "initialize") {
      const requested = typeof req.params?.protocolVersion === "string" ? req.params.protocolVersion : "";
      const negotiated = ALLOWED_MCP_PROTOCOL_VERSIONS.has(requested) ? requested : "2026-07-28";
      clientElicitationCaps = parseClientElicitationCapabilities(req.params);
      clientSupportsUi = parseClientUiCapabilities(req.params);
      const rawClient = req.params?.clientInfo;
      if (rawClient && typeof rawClient === "object" && !Array.isArray(rawClient)) {
        const ci = rawClient as Record<string, unknown>;
        clientInfo = {
          ...(typeof ci.name === "string" && ci.name.trim() ? { name: ci.name.trim() } : {}),
          ...(typeof ci.version === "string" && ci.version.trim() ? { version: ci.version.trim() } : {}),
        };
      }
      startBackgroundUpdateCheck();
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiated,
          capabilities: SERVER_CAPABILITIES,
          serverInfo: { name: "exile-mcp", version: EXILE_MCP_VERSION },
          instructions: SERVER_INSTRUCTIONS,
        },
      };
    }

    if (req.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: exposedTools,
          resultType: MCP_LIST_RESULT_TYPE,
          ttlMs: MCP_LIST_CACHE_TTL_MS,
          cacheScope: MCP_LIST_CACHE_SCOPE,
        },
      };
    }

    if (req.method === "resources/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          resources: EXILE_MCP_RESOURCES,
          resultType: MCP_LIST_RESULT_TYPE,
          ttlMs: MCP_LIST_CACHE_TTL_MS,
          cacheScope: MCP_LIST_CACHE_SCOPE,
        },
      };
    }

    if (req.method === "resources/templates/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          resourceTemplates: EXILE_MCP_RESOURCE_TEMPLATES,
          resultType: MCP_LIST_RESULT_TYPE,
          ttlMs: MCP_LIST_CACHE_TTL_MS,
          cacheScope: MCP_LIST_CACHE_SCOPE,
        },
      };
    }

    if (req.method === "completion/complete") {
      const { dispatch } = await getDispatch(handle);
      return dispatch.handleCompletionComplete(id, req);
    }

    if (req.method === "resources/read") {
      const { dispatch } = await getDispatch(handle);
      return dispatch.handleResourcesRead(id, req);
    }

    if (req.method === "prompts/list") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          prompts: EXILE_MCP_PROMPTS,
          resultType: MCP_LIST_RESULT_TYPE,
          ttlMs: MCP_LIST_CACHE_TTL_MS,
          cacheScope: MCP_LIST_CACHE_SCOPE,
        },
      };
    }

    if (req.method === "prompts/get") {
      const name = String(req.params?.name ?? "");
      const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const prompt = renderPrompt(name, args);
      if (!prompt) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown prompt: ${name}` } };
      }
      return {
        jsonrpc: "2.0",
        id,
        result: {
          description: prompt.description,
          messages: [{ role: "user", content: { type: "text", text: prompt.text } }],
        },
      };
    }

    if (req.method === "tasks/get") {
      const taskId = String(req.params?.taskId ?? "");
      const task = taskManager.getTask(taskId);
      if (!task) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown or expired taskId: ${taskId}` } };
      }
      return { jsonrpc: "2.0", id, result: task };
    }

    if (req.method === "tasks/list") {
      const cursor = typeof req.params?.cursor === "string" ? req.params.cursor : undefined;
      return { jsonrpc: "2.0", id, result: taskManager.listTasks(cursor) };
    }

    if (req.method === "tasks/cancel") {
      const taskId = String(req.params?.taskId ?? "");
      const reason = typeof req.params?.reason === "string" ? req.params.reason : undefined;
      const task = taskManager.cancelTask(taskId, reason);
      if (!task) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown or expired taskId: ${taskId}` } };
      }
      return { jsonrpc: "2.0", id, result: task };
    }

    if (req.method === "tasks/result") {
      const taskId = String(req.params?.taskId ?? "");
      const wait = req.params?.wait !== false;
      const out = await taskManager.getTaskResult(taskId, { wait });
      if (!out) {
        return { jsonrpc: "2.0", id, error: { code: -32602, message: `Unknown or expired taskId: ${taskId}` } };
      }
      if (out.status === "completed") {
        return { jsonrpc: "2.0", id, result: out.result };
      }
      if (out.status === "failed" || out.status === "cancelled") {
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: typeof out.error === "string" ? out.error : out.error?.message ?? `Task ${out.status}`,
              },
            ],
          },
        };
      }
      return { jsonrpc: "2.0", id, result: { task: taskManager.getTask(taskId) } };
    }

    if (req.method === "tools/call") {
      if (offlineUpdateNoticePromise) {
        await offlineUpdateNoticePromise;
        offlineUpdateNoticePromise = null;
      }
      const name = String(req.params?.name ?? "");
      const rawArgs = (req.params?.arguments ?? {}) as Record<string, unknown>;
      const { mod, dispatch } = await getDispatch(handle);
      const args = mod.mergeToolGroupedArgs(name, rawArgs);
      const wantsAsyncTask = Boolean(req.params?.task) && args._syncTaskExec !== true;
      if (wantsAsyncTask) {
        const task = taskManager.createTask(name, async () => {
          const inner = await handle({
            jsonrpc: "2.0",
            id: `${String(id)}:task`,
            method: "tools/call",
            params: { name, arguments: { ...args, _syncTaskExec: true } },
          });
          if (inner?.error) throw new Error(inner.error.message);
          return inner?.result;
        });
        return { jsonrpc: "2.0", id, result: { task } };
      }
      return dispatch.handleToolsCall(id, req, args, effectiveClientSupportsUi, effectiveElicitationCaps);
    }

    return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${req.method}` } };
  };
}
