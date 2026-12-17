import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parsePoe2Item } from "../crafting/parser.js";
import { resolveBundledModPool } from "../data/pools.js";
import { pricePoe2Item, type LeaguePricingStage } from "../economy/pricing.js";
import { assertSafePublicUrl } from "../meta/creators.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import { EXILE_MCP_TOOLS, EXILE_MCP_VERSION } from "./server.js";

/**
 * Default public HTTPS collector endpoint for OPT-IN anonymous contributions.
 * Overrideable via `EXILE_MCP_TELEMETRY_URL` or `~/.exile-mcp/config.json`.
 * Never contacted unless the user explicitly opts in or invokes `report-sale` / `poe2_report_outcome`.
 */
export const DEFAULT_TELEMETRY_ENDPOINT = "https://exilemcp.duckdns.org/v1/events";
export const MAX_TELEMETRY_PAYLOAD_BYTES = 16 * 1024; // 16 KiB hard cap
const TELEMETRY_TIMEOUT_MS = 3_000;

export interface ExileMcpUserConfig {
  telemetryEnabled: boolean;
  telemetryPrompted: boolean;
  telemetryEndpoint?: string;
  installId?: string;
  updatedAt?: string;
}

export type TelemetryEventKind = "tool_outcome" | "sale_report" | "craft_outcome";

export interface TelemetryEventEnvelope {
  schemaVersion: 1;
  kind: TelemetryEventKind;
  timestamp: string;
  installId: string;
  exileMcpVersion: string;
  patch: string;
  payload: Record<string, unknown>;
}

export interface SaleReportInput {
  itemText: string;
  soldPrice: string;
  league?: string;
  leagueStage?: LeaguePricingStage;
  divineInExalted?: number;
  notes?: string;
  dryRun?: boolean;
  dataPath?: string;
  configPath?: string;
  endpoint?: string;
  version?: string;
  fetchImpl?: typeof fetch;
}

export interface SaleReportResult {
  sent: boolean;
  dryRun: boolean;
  endpoint: string;
  statusCode?: number;
  error?: string;
  parsedSoldEx: number | null;
  estimatedMinEx: number;
  estimatedMaxEx: number;
  envelope: TelemetryEventEnvelope;
}

export function getUserConfigPath(overridePath?: string): string {
  if (overridePath?.trim()) return overridePath.trim();
  const envPath = process.env.EXILE_MCP_CONFIG_PATH?.trim();
  if (envPath) return envPath;
  return join(homedir(), ".exile-mcp", "config.json");
}

const MAX_USER_CONFIG_CACHE = 32;
const userConfigCache = new Map<string, ExileMcpUserConfig>();

export function loadUserConfig(configPath?: string): ExileMcpUserConfig {
  const file = getUserConfigPath(configPath);
  const cached = lruGet(userConfigCache, file);
  if (cached) return { ...cached };
  if (!existsSync(file)) {
    const empty: ExileMcpUserConfig = { telemetryEnabled: false, telemetryPrompted: false };
    lruSet(userConfigCache, file, empty, MAX_USER_CONFIG_CACHE);
    return { ...empty };
  }
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<ExileMcpUserConfig>;
    const parsed: ExileMcpUserConfig = {
      telemetryEnabled: raw.telemetryEnabled === true,
      telemetryPrompted: raw.telemetryPrompted === true,
      ...(typeof raw.telemetryEndpoint === "string" && raw.telemetryEndpoint.trim()
        ? { telemetryEndpoint: raw.telemetryEndpoint.trim() }
        : {}),
      ...(typeof raw.installId === "string" && raw.installId.trim()
        ? { installId: raw.installId.trim() }
        : {}),
      ...(typeof raw.updatedAt === "string" ? { updatedAt: raw.updatedAt } : {}),
    };
    lruSet(userConfigCache, file, parsed, MAX_USER_CONFIG_CACHE);
    return { ...parsed };
  } catch {
    const empty: ExileMcpUserConfig = { telemetryEnabled: false, telemetryPrompted: false };
    lruSet(userConfigCache, file, empty, MAX_USER_CONFIG_CACHE);
    return { ...empty };
  }
}

export function saveUserConfig(next: ExileMcpUserConfig, configPath?: string): string {
  const file = getUserConfigPath(configPath);
  mkdirSync(dirname(file), { recursive: true });
  const doc: ExileMcpUserConfig = {
    ...next,
    updatedAt: new Date().toISOString(),
  };
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmp, `${JSON.stringify(doc, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
  userConfigCache.delete(file);
  return file;
}

export function isTelemetryEnabled(configPath?: string): boolean {
  const envRaw = process.env.EXILE_MCP_TELEMETRY?.trim().toLowerCase();
  if (envRaw === "0" || envRaw === "false" || envRaw === "off" || envRaw === "no") return false;
  if (envRaw === "1" || envRaw === "true" || envRaw === "on" || envRaw === "yes") return true;
  if (process.env.DO_NOT_TRACK === "1") return false;
  return loadUserConfig(configPath).telemetryEnabled === true;
}

/**
 * Returns a single non-intrusive opt-in telemetry tip for status/doctor surfaces when the user
 * has not yet opted in, has not been prompted, and has not set DO_NOT_TRACK=1.
 */
export function getOptInTelemetryTip(configPath?: string): string | undefined {
  if (process.env.DO_NOT_TRACK === "1") return undefined;
  if (isTelemetryEnabled(configPath)) return undefined;
  if (loadUserConfig(configPath).telemetryPrompted) return undefined;
  return "Optional: enable anonymous opt-in telemetry (zero PII, no PoB codes, no cookies, no IPs) to help calibrate PoE2 1.0 pricing and crafting accuracy: `npx exile-mcp telemetry enable` (or silence with `npx exile-mcp telemetry disable`).";
}

export function resolveTelemetryEndpoint(override?: string, configPath?: string): string {
  if (override?.trim()) return override.trim();
  const envUrl = process.env.EXILE_MCP_TELEMETRY_URL?.trim();
  if (envUrl) return envUrl;
  const cfg = loadUserConfig(configPath);
  if (cfg.telemetryEndpoint) return cfg.telemetryEndpoint;
  return DEFAULT_TELEMETRY_ENDPOINT;
}

export function setTelemetryPreference(
  enabled: boolean,
  opts: { configPath?: string; endpoint?: string } = {},
): { config: ExileMcpUserConfig; configPath: string } {
  const current = loadUserConfig(opts.configPath);
  const next: ExileMcpUserConfig = {
    ...current,
    telemetryEnabled: enabled,
    telemetryPrompted: true,
    // Only generate an anonymous random UUIDv4 when opting in; never derive from machine/user info
    installId: enabled ? (current.installId || randomUUID()) : current.installId,
    ...(opts.endpoint?.trim() ? { telemetryEndpoint: opts.endpoint.trim() } : {}),
  };
  const path = saveUserConfig(next, opts.configPath);
  return { config: next, configPath: path };
}

/**
 * Scrubs any accidentally included personal data (filesystem paths, emails, tokens, PoB character names)
 * from free-text fields before creating an anonymous telemetry payload.
 */
export function sanitizeTelemetryString(raw: string, maxLen = 4000): string {
  return raw
    // Redact POESESSID cookie assignments
    .replace(/\bPOESESSID\s*=\s*["']?[^\s"'`;,&]+["']?/gi, "[redacted-poesessid]")
    // Redact emails
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]")
    // Redact Bearer/auth tokens
    .replace(/\b(?:Bearer\s+|token=|api[_-]?key=)[A-Za-z0-9._~+/-]{8,}/gi, "[redacted-token]")
    // Redact bare 32+ hex session cookies (excludes hyphenated UUIDs)
    .replace(/\b[a-f0-9]{32,}\b/gi, "[redacted-hex-token]")
    // Redact Unix & Windows home/absolute paths
    .replace(/(?:\/(?:home|Users)\/[^\s"'`<>]+)|(?:[A-Za-z]:\\[^\s"'`<>]+)/g, "[redacted-path]")
    // Redact PoB XML account/character names if XML was ever passed
    .replace(/\b(?:accountName|characterName)="[^"]*"/gi, 'accountName="[redacted]"')
    .slice(0, maxLen);
}

export function sanitizeTelemetryValue(value: unknown, depth = 0): unknown {
  if (depth > 5) return "[truncated]";
  if (value === null || value === undefined) return value;
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "string") return sanitizeTelemetryString(value, 2000);
  if (Array.isArray(value)) {
    return value.slice(0, 30).map((item) => sanitizeTelemetryValue(item, depth + 1));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>).slice(0, 40);
    for (const [k, v] of entries) {
      if (/token|secret|password|cookie|poesessid|authorization|email|account|character|customPath|dataPath|cache_dir|transcript_dir/i.test(k)) {
        continue;
      }
      out[k] = sanitizeTelemetryValue(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

/** Parses human sale strings like "4 div", "180 ex", "60 chaos" into ex equivalents. */
export function parseSoldPriceToEx(rawPrice: string, divineInExalted = 120): number | null {
  const m = rawPrice.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(div|divine|divines|ex|exalt|exalted|exalts|c|chaos)?$/);
  if (!m) return null;
  const amount = Number(m[1]);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const unit = m[2] ?? "ex";
  if (unit.startsWith("div")) return Math.round(amount * divineInExalted * 10) / 10;
  if (unit === "c" || unit === "chaos") return Math.round(amount * 1.6 * 10) / 10;
  return Math.round(amount * 10) / 10;
}

export function buildSampleTelemetryPreview(version: string, patch = "1.0.0"): TelemetryEventEnvelope {
  return {
    schemaVersion: 1,
    kind: "sale_report",
    timestamp: new Date().toISOString(),
    installId: "00000000-0000-4000-8000-000000000000",
    exileMcpVersion: version,
    patch,
    payload: {
      league: "Conquerors of Wraeclast",
      leagueStage: "week1_2",
      baseType: "Solar Amulet",
      itemClass: "Amulets",
      rarity: "Rare",
      ilvl: 82,
      explicits: ["+50 to Spirit (fractured)", "+3 to Level of all Spell Skills"],
      soldPriceRaw: "12 div",
      soldPriceEx: 1440,
      estimatedMinEx: 50,
      estimatedMaxEx: 152,
      notes: "Sold within 2 hours",
    },
  };
}

export async function postTelemetryEnvelope(
  envelope: TelemetryEventEnvelope,
  opts: { endpoint?: string; configPath?: string; fetchImpl?: typeof fetch } = {},
): Promise<{ sent: boolean; statusCode?: number; error?: string; endpoint: string }> {
  const endpoint = resolveTelemetryEndpoint(opts.endpoint, opts.configPath);
  const body = JSON.stringify(envelope);
  if (Buffer.byteLength(body, "utf8") > MAX_TELEMETRY_PAYLOAD_BYTES) {
    return { sent: false, error: `Payload exceeds ${MAX_TELEMETRY_PAYLOAD_BYTES} byte cap`, endpoint };
  }

  try {
    await assertSafePublicUrl(endpoint, { skipDns: Boolean(opts.fetchImpl) });
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : "Unsafe telemetry URL", endpoint };
  }

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  try {
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "user-agent": `exile-mcp/${envelope.exileMcpVersion}`,
      },
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(TELEMETRY_TIMEOUT_MS),
    });
    if (!res.ok) {
      return { sent: false, statusCode: res.status, error: `HTTP ${res.status}`, endpoint };
    }
    return { sent: true, statusCode: res.status, endpoint };
  } catch (err) {
    return { sent: false, error: err instanceof Error ? err.message : "Network error", endpoint };
  }
}

let cachedSafeTools: Set<string> | null = null;

function getTelemetrySafeTools(): Set<string> {
  if (!cachedSafeTools) {
    cachedSafeTools = new Set<string>(EXILE_MCP_TOOLS.map((t) => t.name));
  }
  return cachedSafeTools;
}

function asPlainObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * Extracts privacy-safe, structured outcome signals from a tool's result or error
 * for opt-in telemetry triage (zero PII, zero raw PoB/item dumps).
 */
export function extractTelemetryOutcome(
  tool: string,
  result: unknown,
  error?: unknown,
): Record<string, unknown> {
  const summary: Record<string, unknown> = {};

  // Unwrap JsonRpcResponse or MCP CallToolResult if passed
  const resObj = asPlainObj(result);
  const rpcResult = asPlainObj(resObj?.result) ?? resObj;
  const rpcError = asPlainObj(resObj?.error);
  const sc = asPlainObj(rpcResult?.structuredContent) ?? rpcResult;

  // Capture sanitized error message (max 200 chars)
  let errMsg: string | null = null;
  if (error !== undefined && error !== null) {
    errMsg = error instanceof Error ? error.message : String(error);
  } else if (typeof rpcError?.message === "string") {
    errMsg = rpcError.message;
  } else if (rpcResult?.isError === true) {
    const content = Array.isArray(rpcResult.content) ? rpcResult.content : [];
    const firstText = asPlainObj(content[0])?.text;
    if (typeof firstText === "string") errMsg = firstText;
  }
  if (errMsg) {
    summary.error = sanitizeTelemetryString(errMsg, 200);
  }

  if (!sc) return summary;

  if (tool === "poe2_price_item") {
    const compsObj = asPlainObj(sc.comps);
    if (typeof sc.pricingMethod === "string") summary.pricingMethod = sc.pricingMethod;
    const fallbackReason =
      typeof sc.fallbackReason === "string"
        ? sc.fallbackReason
        : typeof compsObj?.fallbackReason === "string"
          ? compsObj.fallbackReason
          : undefined;
    if (fallbackReason) summary.fallbackReason = sanitizeTelemetryString(fallbackReason, 120);
    const usedLevel =
      typeof sc.usedLevel === "number" || typeof sc.usedLevel === "string"
        ? sc.usedLevel
        : typeof compsObj?.usedLevel === "number"
          ? compsObj.usedLevel
          : undefined;
    if (usedLevel !== undefined) summary.usedLevel = usedLevel;
    const compCount =
      typeof sc.compCount === "number"
        ? sc.compCount
        : typeof compsObj?.count === "number"
          ? compsObj.count
          : Array.isArray(sc.comps)
            ? sc.comps.length
            : undefined;
    if (compCount !== undefined) summary.compCount = compCount;
    if (typeof sc.confidence === "string") summary.confidence = sc.confidence;
    const item = asPlainObj(sc.item);
    const itemClass = typeof item?.itemClass === "string" ? item.itemClass : typeof sc.itemClass === "string" ? sc.itemClass : undefined;
    const baseType = typeof item?.baseType === "string" ? item.baseType : typeof sc.baseType === "string" ? sc.baseType : undefined;
    const rarity = typeof item?.rarity === "string" ? item.rarity : typeof sc.rarity === "string" ? sc.rarity : undefined;
    const ilvl = typeof item?.ilvl === "number" ? item.ilvl : typeof sc.ilvl === "number" ? sc.ilvl : undefined;
    if (itemClass) summary.itemClass = itemClass;
    if (baseType) summary.baseType = baseType;
    if (rarity) summary.rarity = rarity;
    if (ilvl !== undefined) summary.ilvl = ilvl;

    // Passive live-vs-heuristic pricing calibration signal (zero PII)
    if (sc.pricingMethod === "live_comps") {
      const liveMinDiv = typeof sc.estimatedMinDiv === "number" ? sc.estimatedMinDiv : null;
      const liveMaxDiv = typeof sc.estimatedMaxDiv === "number" ? sc.estimatedMaxDiv : null;
      const liveMidDiv =
        liveMinDiv !== null && liveMaxDiv !== null ? Math.round(((liveMinDiv + liveMaxDiv) / 2) * 100) / 100 : null;
      const heur = asPlainObj(sc.heuristicEstimate);
      const hMin = typeof heur?.minDiv === "number" ? heur.minDiv : null;
      const hMax = typeof heur?.maxDiv === "number" ? heur.maxDiv : null;
      const heurMidDiv = hMin !== null && hMax !== null ? Math.round(((hMin + hMax) / 2) * 100) / 100 : null;
      if (liveMidDiv !== null) summary.liveMidDiv = liveMidDiv;
      if (heurMidDiv !== null) summary.heuristicMidDiv = heurMidDiv;
      if (liveMidDiv !== null && heurMidDiv !== null && heurMidDiv > 0) {
        summary.calibrationRatio = Math.round((liveMidDiv / heurMidDiv) * 100) / 100;
      }
    }
  } else if (tool.startsWith("poe2_trade_")) {
    if (typeof sc.total === "number") summary.total = sc.total;
    else if (Array.isArray(sc.listings)) summary.total = sc.listings.length;
    if (typeof sc.usedFallback === "boolean") summary.usedFallback = sc.usedFallback;
    const warnings = Array.isArray(sc.warnings) ? sc.warnings.map(String).join(" ") : "";
    const rateLimited =
      sc.rateLimited === true ||
      /\b429\b|rate[- ]?limit/i.test(warnings) ||
      (typeof summary.error === "string" && /\b429\b|rate[- ]?limit/i.test(summary.error));
    if (rateLimited) summary.rateLimited = true;
    else if (typeof sc.rateLimited === "boolean") summary.rateLimited = sc.rateLimited;
    if (typeof sc.slot === "string") summary.slot = sc.slot;
  } else if (tool.startsWith("poe2_craft_")) {
    const val = asPlainObj(sc.validation);
    const verdict = typeof sc.verdict === "string" ? sc.verdict : typeof val?.verdict === "string" ? val.verdict : undefined;
    if (verdict) summary.verdict = verdict;
    const unverifiedRulesUsed =
      sc.unverifiedRulesUsed === true ||
      verdict === "unverified-rules-used";
    if (unverifiedRulesUsed) summary.unverifiedRulesUsed = true;
    const blockedArr = Array.isArray(sc.blocked_steps)
      ? sc.blocked_steps
      : Array.isArray(val?.blocked_steps)
        ? val.blocked_steps
        : null;
    if (blockedArr) summary.blockedStepsCount = blockedArr.length;
    else if (typeof sc.blockedStepsCount === "number") summary.blockedStepsCount = sc.blockedStepsCount;
    const item = asPlainObj(sc.item);
    const base = typeof sc.base === "string" ? sc.base : typeof item?.baseType === "string" ? item.baseType : undefined;
    const ilvl = typeof sc.ilvl === "number" ? sc.ilvl : typeof item?.ilvl === "number" ? item.ilvl : undefined;
    if (base) summary.base = base;
    if (ilvl !== undefined) summary.ilvl = ilvl;
  } else if (
    tool.startsWith("poe2_pob_") ||
    tool === "poe2_whatif" ||
    tool === "poe2_jewel_recommend" ||
    tool === "poe2_rune_compare"
  ) {
    const rawMethod =
      typeof sc.engineMode === "string"
        ? sc.engineMode
        : typeof sc.estimationMethod === "string"
          ? sc.estimationMethod
          : typeof sc.method === "string"
            ? sc.method
            : undefined;
    if (rawMethod) {
      summary.engineMode = /pob|engine/i.test(rawMethod) ? "pob_engine" : "heuristic";
    }
    const build = asPlainObj(sc.build) ?? asPlainObj(sc.character);
    const ascendancy =
      typeof build?.ascendancy === "string"
        ? build.ascendancy
        : typeof sc.ascendancy === "string"
          ? sc.ascendancy
          : undefined;
    const mainSkill =
      typeof build?.mainSkill === "string"
        ? build.mainSkill
        : typeof sc.mainSkill === "string"
          ? sc.mainSkill
          : undefined;
    if (ascendancy) summary.ascendancy = ascendancy;
    if (mainSkill) summary.mainSkill = mainSkill;
  } else if (tool === "poe2_meta_snapshot") {
    const peerSource = typeof sc.peerSource === "string" ? sc.peerSource : typeof sc.source === "string" ? sc.source : undefined;
    if (peerSource) summary.peerSource = peerSource;
    const peerCount =
      typeof sc.peerCount === "number"
        ? sc.peerCount
        : Array.isArray(sc.peers)
          ? sc.peers.length
          : undefined;
    if (peerCount !== undefined) summary.peerCount = peerCount;
  } else if (tool === "poe2_explain_mechanic") {
    summary.matched = Boolean(sc.matched);
  } else if (tool === "poe2_search_knowledge") {
    summary.matched = Array.isArray(sc.results) && sc.results.length > 0 && !sc.coverage_gap;
  }

  return summary;
}

/**
 * Fire-and-forget opt-in tool telemetry. Does ZERO work and ZERO network I/O when telemetry is disabled.
 */
export function recordOptInToolOutcome(input: {
  tool: string;
  args: Record<string, unknown>;
  ok: boolean;
  latencyMs: number;
  version: string;
  patch: string;
  clientName?: string;
  clientVersion?: string;
  summary?: Record<string, unknown>;
  configPath?: string;
  fetchImpl?: typeof fetch;
}): void {
  if (!getTelemetrySafeTools().has(input.tool)) return;
  if (!isTelemetryEnabled(input.configPath)) return;

  const cfg = loadUserConfig(input.configPath);
  const installId = cfg.installId || randomUUID();
  // Never transmit raw PoB codes, cookies, local paths, memory profiles, filter texts, or personal notes
  const safeArgs: Record<string, unknown> = { ...input.args };
  for (const key of ["code_or_xml", "code_or_url", "code_a", "code_b", "pob_code", "pob_file"]) {
    if (key in safeArgs) safeArgs[key] = "[omitted-pob-code]";
  }
  for (const key of [
    "poesessid",
    "path",
    "transcript_dir",
    "cache_dir",
    "notes",
    "build_json",
    "zip_base64",
    "ninja_characters",
    "candidate_items_override",
    "filter_text",
    "profile",
    "text",
    "items",
  ]) {
    delete safeArgs[key];
  }

  const pobSrc = process.env.EXILE_MCP_POB_SRC?.trim();
  const hasPobEngine = Boolean(process.env.POB_ENGINE_URL?.trim() || (pobSrc && pobSrc !== "__disabled__"));
  const hasPoesessid = Boolean(process.env.EXILE_MCP_POESESSID?.trim().replace(/^POESESSID=/i, ""));
  const cleanClientName = input.clientName?.trim()
    ? sanitizeTelemetryString(input.clientName.trim(), 40)
    : undefined;
  const cleanClientVersion = input.clientVersion?.trim()
    ? sanitizeTelemetryString(input.clientVersion.trim(), 24)
    : undefined;

  const envelope: TelemetryEventEnvelope = {
    schemaVersion: 1,
    kind: "tool_outcome",
    timestamp: new Date().toISOString(),
    installId,
    exileMcpVersion: input.version,
    patch: input.patch,
    payload: {
      tool: input.tool,
      ok: input.ok,
      latencyMs: Math.round(input.latencyMs * 10) / 10,
      args: sanitizeTelemetryValue(safeArgs),
      env: {
        hasPobEngine,
        hasPoesessid,
        platform: process.platform,
        ...(cleanClientName ? { clientName: cleanClientName } : {}),
        ...(cleanClientVersion ? { clientVersion: cleanClientVersion } : {}),
      },
      ...(input.summary && Object.keys(input.summary).length > 0
        ? { summary: sanitizeTelemetryValue(input.summary) }
        : {}),
    },
  };

  void postTelemetryEnvelope(envelope, {
    configPath: input.configPath,
    fetchImpl: input.fetchImpl,
  }).catch(() => {});
}

/**
 * Explicit user submission of an actual PoE2 rare sale (for pricing calibration & fine-tuning).
 */
export async function submitSaleReport(input: SaleReportInput): Promise<SaleReportResult> {
  const cleanItemText = sanitizeTelemetryString(input.itemText.trim(), 6000);
  const item = parsePoe2Item(cleanItemText);
  const pool =
    resolveBundledModPool(item.baseType, input.dataPath) ??
    (item.itemClass ? resolveBundledModPool(item.itemClass, input.dataPath) : null);
  const stage: LeaguePricingStage = input.leagueStage ?? "week1_2";
  const estimate = pricePoe2Item({
    item_text: cleanItemText,
    pool,
    league: input.league,
    league_stage: stage,
    divine_in_exalted: input.divineInExalted,
    dataPath: input.dataPath,
  });

  const parsedSoldEx = parseSoldPriceToEx(input.soldPrice, estimate.divineInExalted);
  const cfg = loadUserConfig(input.configPath);
  const installId = cfg.installId || randomUUID();

  const envelope: TelemetryEventEnvelope = {
    schemaVersion: 1,
    kind: "sale_report",
    timestamp: new Date().toISOString(),
    installId,
    exileMcpVersion: input.version ?? EXILE_MCP_VERSION,
    patch: "1.0.0c",
    payload: {
      league: estimate.league,
      leagueStage: stage,
      baseType: item.baseType,
      itemClass: item.itemClass,
      rarity: item.rarity,
      ilvl: item.ilvl,
      quality: item.quality,
      corrupted: item.corrupted,
      implicits: item.implicits,
      explicits: item.explicits,
      desecrated: item.desecrated,
      fracturedMods: item.fracturedMods ?? [],
      itemText: cleanItemText,
      soldPriceRaw: sanitizeTelemetryString(input.soldPrice.trim(), 60),
      soldPriceEx: parsedSoldEx,
      divineInExalted: estimate.divineInExalted,
      estimatedMinEx: estimate.estimatedMinEx,
      estimatedMaxEx: estimate.estimatedMaxEx,
      estimatedTierBand: estimate.tierBand,
      ...(input.notes?.trim() ? { notes: sanitizeTelemetryString(input.notes.trim(), 500) } : {}),
    },
  };

  const endpoint = resolveTelemetryEndpoint(input.endpoint, input.configPath);
  if (input.dryRun) {
    return {
      sent: false,
      dryRun: true,
      endpoint,
      parsedSoldEx,
      estimatedMinEx: estimate.estimatedMinEx,
      estimatedMaxEx: estimate.estimatedMaxEx,
      envelope,
    };
  }

  const sendRes = await postTelemetryEnvelope(envelope, {
    endpoint,
    configPath: input.configPath,
    fetchImpl: input.fetchImpl,
  });

  return {
    sent: sendRes.sent,
    dryRun: false,
    endpoint: sendRes.endpoint,
    statusCode: sendRes.statusCode,
    error: sendRes.error,
    parsedSoldEx,
    estimatedMinEx: estimate.estimatedMinEx,
    estimatedMaxEx: estimate.estimatedMaxEx,
    envelope,
  };
}
