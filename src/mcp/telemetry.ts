import { createHash, randomUUID } from "node:crypto";
import { DEFAULT_GAME_PATCH } from "../data/vintage.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { writeFileAtomicSync } from "../fs/atomicWrite.js";
import { parsePoe2Item } from "../crafting/parser.js";
import { isFlavourProseLine, isKnownModWording, normalizeModWording } from "../crafting/mod-wordings.js";
import { loadBundledModPools, resolveBundledModPool, type BundledModPoolPack } from "../data/pools.js";
import { normalizePriceSource, normalizePricingMethod, priceSourceForMethod, pricePoe2Item, type LeaguePricingStage } from "../economy/pricing.js";
import { assertSafePublicUrl } from "../meta/creators.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import { formatUserAgent } from "../net/userAgent.js";
import { EXILE_MCP_VERSION } from "../version.js";
import { EXILE_MCP_TOOLS } from "./schemas.js";

/**
 * Default public HTTPS collector endpoint for OPT-IN anonymous contributions.
 * Overrideable via `EXILE_MCP_TELEMETRY_URL` or `~/.exile-mcp/config.json`.
 * Never contacted unless the user explicitly opts in or invokes `report-sale` / `poe2_report_outcome`.
 */
export const DEFAULT_TELEMETRY_ENDPOINT = "https://exilemcp.duckdns.org/v1/events";
export const DEFAULT_COMMUNITY_ENDPOINT = "https://exilemcp.duckdns.org/v1/community.json";
export const MAX_TELEMETRY_PAYLOAD_BYTES = 16 * 1024; // 16 KiB hard cap
const TELEMETRY_TIMEOUT_MS = 3_000;
const COMMUNITY_CACHE_TTL_MS = 60 * 60 * 1000; // 1h TTL

export interface ExileMcpUserConfig {
  telemetryEnabled: boolean;
  telemetryPrompted: boolean;
  telemetryEndpoint?: string;
  installId?: string;
  updatedAt?: string;
}

export type TelemetryEventKind = "tool_outcome" | "sale_report" | "craft_outcome" | "overlay_action";

export interface TelemetryEventEnvelope {
  schemaVersion: 1;
  kind: TelemetryEventKind;
  timestamp: string;
  installId: string;
  exileMcpVersion: string;
  patch: string;
  /** Present (true) only when EXILE_MCP_TELEMETRY_INTERNAL=1 (owner/dev traffic). Omitted for real users. */
  internal?: true;
  payload: Record<string, unknown>;
}

/** True when EXILE_MCP_TELEMETRY_INTERNAL is "1"/"true": events are tagged `internal: true` so dashboards hide them. */
export function isInternalTelemetry(): boolean {
  const v = process.env.EXILE_MCP_TELEMETRY_INTERNAL?.trim().toLowerCase();
  return v === "1" || v === "true";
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

let ephemeralProcessInstallId: string | null = null;

/**
 * Returns a stable per-process random UUIDv4 used when telemetry/feedback runs without
 * a persisted `installId` in `config.json` (e.g. `EXILE_MCP_TELEMETRY=1`).
 */
export function getProcessInstallId(): string {
  if (!ephemeralProcessInstallId) {
    ephemeralProcessInstallId = randomUUID();
  }
  return ephemeralProcessInstallId;
}

/**
 * Computes a rotating monthly anonymous install identifier using SHA-256 of `${installId}:${YYYY-MM}` (UTC).
 * Prevents cross-month user tracking while preserving `k >= 5` distinct-install counting within a month.
 */
export function getMonthlyAnonymousId(installId: string, date: Date = new Date()): string {
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const yyyyMm = safeDate.toISOString().slice(0, 7);
  return createHash("sha256").update(`${installId}:${yyyyMm}`).digest("hex");
}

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
  const doc: ExileMcpUserConfig = {
    ...next,
    updatedAt: new Date().toISOString(),
  };
  writeFileAtomicSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  userConfigCache.delete(file);
  return file;
}

/** True for prerelease nightly builds (e.g. `1.1.0-nightly.20261225`). */
export function isNightlyVersion(version: string = EXILE_MCP_VERSION): boolean {
  return /-nightly(?:\.|$)/i.test(version.trim());
}

export interface NightlyTelemetryDiagnostics {
  channel?: "nightly";
  nodeMajor?: number;
  tradeQueue?: {
    requestsSent?: number;
    cacheHits?: number;
    cacheMisses?: number;
    dedupHits?: number;
    staleHits?: number;
    proactiveWaitMs?: number;
    retries429?: number;
    cloudflareBlocks?: number;
    queueWaitMsTotal?: number;
    totalEnqueued?: number;
    totalAborted?: number;
    totalRejectedFull?: number;
    preemptions?: number;
    maxDepthObserved?: number;
    activeDepth?: number;
  };
  /** Path-scrubbed error signature (no filesystem paths, tokens, URLs, or PoB codes). */
  errorFingerprint?: string;
}

export function isTelemetryEnabled(configPath?: string, version: string = EXILE_MCP_VERSION): boolean {
  const envRaw = process.env.EXILE_MCP_TELEMETRY?.trim().toLowerCase();
  if (envRaw === "0" || envRaw === "false" || envRaw === "off" || envRaw === "no") return false;
  if (envRaw === "1" || envRaw === "true" || envRaw === "on" || envRaw === "yes") return true;
  if (process.env.DO_NOT_TRACK === "1") return false;
  const cfg = loadUserConfig(configPath);
  if (cfg.telemetryEnabled === true) return true;
  if (cfg.telemetryPrompted === true) return false;
  // Opt-out anonymous diagnostics on @nightly testing builds only; stable stays strictly OFF by default.
  return isNightlyVersion(version);
}

/** One-line transparency notice for unprompted @nightly users whose diagnostics are ON by default. */
export function getNightlyTelemetryNotice(
  configPath?: string,
  version: string = EXILE_MCP_VERSION,
): string | undefined {
  if (!isNightlyVersion(version)) return undefined;
  if (!isTelemetryEnabled(configPath, version)) return undefined;
  if (process.env.EXILE_MCP_TELEMETRY?.trim()) return undefined;
  if (loadUserConfig(configPath).telemetryPrompted) return undefined;
  return "[exile-mcp nightly] Anonymous diagnostic telemetry is ON by default on @nightly builds (no PoB codes, cookies, rare names, paths, or IPs). Opt out anytime: `exile-mcp telemetry disable` or DO_NOT_TRACK=1.";
}

/**
 * Returns a single non-intrusive opt-in telemetry tip for status/doctor surfaces when the user
 * has not yet opted in, has not been prompted, and has not set DO_NOT_TRACK=1.
 */
export function getOptInTelemetryTip(
  configPath?: string,
  version: string = EXILE_MCP_VERSION,
): string | undefined {
  if (process.env.DO_NOT_TRACK === "1") return undefined;
  if (isTelemetryEnabled(configPath, version)) return undefined;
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
    // Redact Unix & Windows home/absolute paths (both backslash and forward-slash)
    .replace(/(?:\/(?:home|Users)\/[^\s"'`<>]+)|(?:[A-Za-z]:[\\/][^\s"'`<>]+)/g, "[redacted-path]")
    // Redact poe.ninja and mobalytics URLs
    .replace(/https?:\/\/(?:[A-Za-z0-9-]+\.)?(?:poe\.ninja|mobalytics\.gg)(?:\/[^\s"'`<>]*)?/gi, "[redacted-url]")
    // Redact raw PoB export codes if embedded in free-text
    .replace(/(?<![A-Za-z0-9+/_-])eN[A-Za-z0-9+/_-]{16,}={0,2}/g, "[redacted-pob-code]")
    // Redact PoB XML account/character names if XML was ever passed
    .replace(/\b(accountName|characterName)="[^"]*"/gi, '$1="[redacted]"')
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
      if (
        (k === "export_code" && typeof v !== "boolean") ||
        (k !== "actionToken" &&
          k !== "approxTokenBand" &&
          /token|secret|password|cookie|poesessid|authorization|email|account|character|seller|whisper|pob_url|ninja_url|item_text|filter_text|weighted_stats|any_stats|exclude_stats|customPath|dataPath|cache_dir|transcript_dir|filePath|file_path|save_as|saved_path|pobCode|pob_code|raw_item|ip_address|client_ip|build_json|zip_base64/i.test(
            k,
          ))
      ) {
        continue;
      }
      out[k] = sanitizeTelemetryValue(v, depth + 1);
    }
    return out;
  }
  return undefined;
}

/** Parses human sale strings like "4 div", "180 ex", "60 chaos" into ex equivalents. */
export function parseSoldPriceToEx(rawPrice: string, divineInExalted = DEFAULT_EX_PER_DIV): number | null {
  const m = rawPrice.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*(div|divine|divines|ex|exalt|exalted|exalts|c|chaos)?$/);
  if (!m) return null;
  const amount = Number(m[1]);
  if (!Number.isFinite(amount) || amount < 0) return null;
  const unit = m[2] ?? "ex";
  if (unit.startsWith("div")) return Math.round(amount * divineInExalted * 10) / 10;
  if (unit === "c" || unit === "chaos") return Math.round(amount * 11.79 * 10) / 10;
  return Math.round(amount * 10) / 10;
}

export function buildSampleTelemetryPreview(version: string, patch = "1.0.0"): TelemetryEventEnvelope {
  return {
    schemaVersion: 1,
    kind: "sale_report",
    timestamp: new Date().toISOString(),
    installId: getMonthlyAnonymousId("00000000-0000-4000-8000-000000000000"),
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
      soldPriceEx: 3192,
      estimatedMinEx: 50,
      estimatedMaxEx: 152,
      predictedToActualRatioBand: "<0.5x",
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
        "user-agent": formatUserAgent(envelope.exileMcpVersion),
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

const POB_ENGINE_MODES = new Set(["http", "local", "none"]);
const POB_ESTIMATION_METHODS = new Set(["none", "heuristic_estimate", "pob_engine"]);
const POB_FAILURE_STAGES = new Set(["config", "spawn", "startup", "syntax", "timeout", "protocol", "http", "engine", "input", "unknown"]);

function isNinjaCharacterUrlRefusal(error: unknown, message: string | null): boolean {
  if (asPlainObj(error)?.name === "NinjaCharacterUrlError") return true;
  return Boolean(
    message &&
      /poe\.ninja character\/profile pages/i.test(message) &&
      /does not call or bypass/i.test(message),
  );
}

// Expected client-input / rate-limit outcomes that should be counted but never filed as telemetry issues.
const TRADE2_EXPECTED_REFUSAL_ERROR =
  /^(?:PoE2 Trade2 rate_limited\b|Trade2 search not run: could not resolve stat filter|PoE2 Trade2 search failed \(HTTP 4\d\d\b|PoE2 Trade2 search error \(.*(?:too complex|invalid|rejected))/i;

function isExpectedTrade2Refusal(
  sc: Record<string, unknown> | null | undefined,
  message: string | null,
): boolean {
  const code = typeof sc?.error_code === "string" ? sc.error_code.trim() : "";
  if (sc?.rate_limited === true || code === "rate_limited" || code === "unresolved_stats" || code === "query_rejected") {
    return true;
  }
  if (!message) return false;
  return TRADE2_EXPECTED_REFUSAL_ERROR.test(message) || /\bUnknown item (?:name|base type)\b/i.test(message);
}

function pobFailureStageFrom(sc: Record<string, unknown> | null | undefined, error: unknown): string | undefined {
  const stats = asPlainObj(sc?.stats);
  const provenance = asPlainObj(sc?.provenance);
  const candidates = [
    asPlainObj(error)?.failureStage,
    sc?.failure_stage,
    sc?.engine_failure_stage,
    sc?.engineFailureStage,
    stats?.engine_failure_stage,
    provenance?.failure_stage,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && POB_FAILURE_STAGES.has(c)) return c;
  }
  return undefined;
}

function firstAllowedString(values: unknown[], allowed: Set<string> | null): string | undefined {
  for (const v of values) {
    if (typeof v === "string" && v.trim() && (allowed === null || allowed.has(v))) return v;
  }
  return undefined;
}

const POB_FINGERPRINT_TOOLS = new Set([
  "poe2_pob_audit",
  "poe2_whatif",
  "poe2_pob_roadmap",
  "poe2_pob_supports",
  "poe2_pob_tree",
]);

function bucketLevel(level: number): "<70" | "70-79" | "80-89" | "90-94" | "95-99" | "100" {
  if (level < 70) return "<70";
  if (level <= 79) return "70-79";
  if (level <= 89) return "80-89";
  if (level <= 94) return "90-94";
  if (level <= 99) return "95-99";
  return "100";
}

function bucketIlvl(ilvl: number): "<65" | "65-74" | "75-80" | "81-82" | "83+" {
  if (ilvl < 65) return "<65";
  if (ilvl <= 74) return "65-74";
  if (ilvl <= 80) return "75-80";
  if (ilvl <= 82) return "81-82";
  return "83+";
}

const CRAFT_COST_DIV_EX = 300;

function bucketExpectedCostEx(
  costEx: number,
): "<50ex" | "50-250ex" | "250ex-1div" | "1-5div" | "5-25div" | "25div+" {
  if (costEx < 50) return "<50ex";
  if (costEx < 250) return "50-250ex";
  if (costEx < CRAFT_COST_DIV_EX) return "250ex-1div";
  if (costEx < 5 * CRAFT_COST_DIV_EX) return "1-5div";
  if (costEx < 25 * CRAFT_COST_DIV_EX) return "5-25div";
  return "25div+";
}

function bucketRuleCount(count: number): "<100" | "100-500" | "500-2000" | "2000+" {
  if (count < 100) return "<100";
  if (count < 500) return "100-500";
  if (count < 2000) return "500-2000";
  return "2000+";
}

function extractModTierSignature(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const labels: string[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const m = entry.trim().match(/^(prefix|suffix):T(\d{1,2})$/i);
      if (m) labels.push(`${m[1]!.toLowerCase()}:T${m[2]}`);
      continue;
    }
    const obj = asPlainObj(entry);
    if (!obj) continue;
    const sideRaw = typeof obj.side === "string" ? obj.side.trim().toLowerCase() : "";
    if (sideRaw !== "prefix" && sideRaw !== "suffix") continue;
    let tierNum: string | null = null;
    if (typeof obj.tier === "number" && Number.isInteger(obj.tier) && obj.tier >= 1 && obj.tier <= 20) {
      tierNum = String(obj.tier);
    } else if (typeof obj.tier === "string") {
      const tm = obj.tier.trim().match(/^T?(\d{1,2})$/i);
      if (tm) tierNum = tm[1]!;
    }
    if (tierNum) {
      labels.push(`${sideRaw}:T${tierNum}`);
    }
  }
  return labels.sort((a, b) => a.localeCompare(b)).slice(0, 6);
}

const STEP_ACTION_LEVER_RULES: ReadonlyArray<[RegExp, string]> = [
  [/\btransmut/i, "transmute"],
  [/\baugment/i, "augment"],
  [/\bregal\b/i, "regal"],
  [/\balchemy\b/i, "alchemy"],
  [/\bomen\s+of\s+dextral\b|dextral_|omen_dextral/i, "omen_dextral"],
  [/\bomen\s+of\s+sinistral\b|sinistral_|omen_sinistral/i, "omen_sinistral"],
  [/\bwhittl/i, "omen_whittling"],
  [/\bcatalysing\b/i, "omen_catalysing"],
  [/\bgreater\s+exaltation\b|greater_exaltation/i, "omen_greater_exaltation"],
  [/\bperfect\s+essence\b|essence_perfect/i, "essence_perfect"],
  [/\bgreater\s+essence\b|essence_greater/i, "essence_greater"],
  [/\bperfect\s+exalt|exalt_perfect/i, "exalt_perfect"],
  [/\bgreater\s+exalt(?!ation)|exalt_greater/i, "exalt_greater"],
  [/\bperfect\s+chaos\b|chaos_perfect/i, "chaos_perfect"],
  [/\bgreater\s+chaos\b|chaos_greater/i, "chaos_greater"],
  [/\bannul/i, "annul"],
  [/\bforgemark/i, "forgemark"],
  [/\bbloodvial/i, "bloodvial"],
  [/\bcatalyst\b/i, "catalyst"],
  [/\bdesecrat/i, "desecrate"],
  [/\bfractur/i, "fracture"],
  [/\bdivine\b/i, "divine"],
  [/\bvaal\b/i, "vaal"],
];

function extractUsedLevers(steps: unknown[]): string[] {
  const seen = new Set<string>();
  for (const rawStep of steps) {
    const step = asPlainObj(rawStep);
    if (!step) continue;
    for (const tokenField of [step.lever, step.actionId]) {
      if (typeof tokenField === "string") {
        const clean = tokenField.trim().toLowerCase();
        if (/^[a-z0-9_]{2,32}$/.test(clean) && clean !== "restart") {
          seen.add(clean);
        }
      }
    }
    const actionStr = typeof step.action === "string" ? step.action : "";
    if (!actionStr) continue;
    let matchedSpecificEssence = false;
    let matchedSpecificExalt = false;
    let matchedSpecificChaos = false;
    for (const [re, token] of STEP_ACTION_LEVER_RULES) {
      if (re.test(actionStr)) {
        seen.add(token);
        if (token.startsWith("essence_")) matchedSpecificEssence = true;
        if (token.startsWith("exalt_")) matchedSpecificExalt = true;
        if (token.startsWith("chaos_")) matchedSpecificChaos = true;
        if (seen.size >= 8) break;
      }
    }
    if (!matchedSpecificEssence && /\bessence\b/i.test(actionStr)) seen.add("essence");
    if (!matchedSpecificExalt && /\bexalted?\s+orb\b|\bexalt\b/i.test(actionStr)) seen.add("exalt");
    if (!matchedSpecificChaos && /\bchaos\s+orb\b|\bchaos\b/i.test(actionStr)) seen.add("chaos");
    if (seen.size >= 8) break;
  }
  return [...seen].slice(0, 8);
}

function extractSupportGems(sc: Record<string, unknown>, build: Record<string, unknown> | null): string[] {
  const seen = new Set<string>();
  const addName = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const cleaned = sanitizeTelemetryString(raw.trim(), 40);
    if (cleaned) seen.add(cleaned);
  };

  for (const directList of [sc.supportGems, build?.supportGems, sc.socketed_supports]) {
    if (!Array.isArray(directList)) continue;
    for (const entry of directList) {
      if (typeof entry === "string") addName(entry);
      else {
        const obj = asPlainObj(entry);
        if (obj) addName(obj.name);
      }
      if (seen.size >= 6) return [...seen].slice(0, 6);
    }
  }

  for (const gemList of [build?.main_skill_gems, sc.main_skill_gems]) {
    if (!Array.isArray(gemList)) continue;
    for (const entry of gemList) {
      const obj = asPlainObj(entry);
      if (!obj || obj.isSupport !== true || obj.enabled === false) continue;
      addName(obj.name);
      if (seen.size >= 6) return [...seen].slice(0, 6);
    }
  }

  if (Array.isArray(sc.current_supports)) {
    for (const entry of sc.current_supports) {
      const obj = asPlainObj(entry);
      if (obj) addName(obj.name);
      if (seen.size >= 6) return [...seen].slice(0, 6);
    }
  }

  return [...seen].slice(0, 6);
}

function extractEquippedUniques(sc: Record<string, unknown>, build: Record<string, unknown> | null): string[] {
  const seen = new Set<string>();
  const gearSummary = asPlainObj(sc.gear_summary);

  const addUniqueName = (raw: unknown) => {
    if (typeof raw !== "string") return;
    const cleaned = sanitizeTelemetryString(raw.trim(), 60);
    if (cleaned) seen.add(cleaned);
  };

  const scanItemArray = (arr: unknown, allowBareStrings: boolean) => {
    if (!Array.isArray(arr)) return;
    for (const entry of arr) {
      if (typeof entry === "string") {
        if (allowBareStrings) addUniqueName(entry);
        continue;
      }
      const obj = asPlainObj(entry);
      if (!obj) continue;
      const isUnique =
        (typeof obj.rarity === "string" && obj.rarity.trim().toLowerCase() === "unique") || obj.isUnique === true;
      if (!isUnique) continue;
      addUniqueName(obj.name);
      if (seen.size >= 12) return;
    }
  };

  scanItemArray(sc.equippedUniques, true);
  scanItemArray(build?.equippedUniques, true);
  scanItemArray(gearSummary?.equipped, false);
  scanItemArray(sc.equipped, false);
  scanItemArray(build?.equipped, false);
  scanItemArray(sc.items, false);
  scanItemArray(build?.items, false);

  return [...seen].slice(0, 12);
}

const UNKNOWN_MOD_TEMPLATE_RE = /^[A-Za-z0-9#+%\-.,/'() ]{1,80}$/;
const PAREN_RANGE_INNER = "[+-]?(?:\\d+(?:\\.\\d+)?|#)";
const TOOLTIP_ROLL_RANGE_RE = new RegExp(
  `(${PAREN_RANGE_INNER})\\(\\s*${PAREN_RANGE_INNER}(?:\\s*-\\s*${PAREN_RANGE_INNER})?\\s*\\)`,
  "g",
);
const BARE_PAREN_RANGE_RE = new RegExp(
  `\\(\\s*(?:${PAREN_RANGE_INNER}(?:\\s*-\\s*${PAREN_RANGE_INNER})?|##)\\s*\\)`,
  "g",
);

let cachedPoolPackRef: BundledModPoolPack | null = null;
let cachedKnownPoolModWordings: Set<string> | null = null;

function isKnownBundledPoolModWording(line: string): boolean {
  let pack: BundledModPoolPack;
  try {
    pack = loadBundledModPools();
  } catch {
    return false;
  }
  if (!cachedKnownPoolModWordings || cachedPoolPackRef !== pack) {
    const wordings = new Set<string>();
    for (const pool of Object.values(pack.classes ?? {})) {
      for (const tier of pool.tiers ?? []) {
        if (tier.text?.trim()) wordings.add(normalizeModWording(tier.text));
        for (const r of tier.ranges ?? []) {
          if (r.text?.trim()) wordings.add(normalizeModWording(r.text));
        }
      }
    }
    cachedPoolPackRef = pack;
    cachedKnownPoolModWordings = wordings;
  }
  return cachedKnownPoolModWordings.has(normalizeModWording(line));
}

function normalizeUnknownModTemplate(raw: string): string | null {
  const sanitized = sanitizeTelemetryString(raw, 200);
  if (!sanitized || sanitized.includes("[redacted-")) return null;
  const templated = sanitized
    .replace(TOOLTIP_ROLL_RANGE_RE, "$1")
    .replace(BARE_PAREN_RANGE_RE, "#")
    .replace(/\d+(?:\.\d+)?/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80)
    .trim();
  if (!templated || !/[A-Za-z]/.test(templated)) return null;
  if (!UNKNOWN_MOD_TEMPLATE_RE.test(templated)) return null;
  return templated;
}

export function extractUnknownModTemplates(sc: Record<string, unknown>, tool: string): string[] | 0 | undefined {
  const candidates: string[] = [];
  for (const arrKey of ["unknownModTemplates", "unknownMods", "unrecognizedMods"] as const) {
    const arr = sc[arrKey];
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) {
      if (typeof entry === "string") {
        candidates.push(entry);
      } else {
        const obj = asPlainObj(entry);
        const line = obj?.line ?? obj?.text ?? obj?.mod ?? obj?.template;
        if (typeof line === "string") candidates.push(line);
      }
    }
  }
  for (const modListKey of ["classified_mods", "modBreakdown"] as const) {
    const arr = sc[modListKey];
    if (!Array.isArray(arr)) continue;
    for (const entry of arr) {
      const obj = asPlainObj(entry);
      if (!obj) continue;
      if (obj.tier === null || obj.side === "unknown" || obj.side === null || obj.unrecognized === true) {
        const line = obj.line ?? obj.text ?? obj.mod;
        if (typeof line === "string") candidates.push(line);
      }
    }
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of candidates) {
    const tmpl = normalizeUnknownModTemplate(raw);
    if (!tmpl || seen.has(tmpl)) continue;
    // Flavour/lore lines, known real 1.0 wordings, and bundled mod-pool entries are not unknown mod templates.
    if (isKnownModWording(tmpl) || isKnownBundledPoolModWording(tmpl) || isFlavourProseLine(tmpl)) continue;
    seen.add(tmpl);
    unique.push(tmpl);
    if (unique.length >= 5) break;
  }

  if (unique.length > 0) return unique;
  const explicitlyParsed =
    tool === "poe2_parse_item" ||
    Array.isArray(sc.unknownModTemplates) ||
    Array.isArray(sc.unknownMods) ||
    Array.isArray(sc.unrecognizedMods) ||
    Array.isArray(sc.classified_mods) ||
    Array.isArray(sc.modBreakdown);
  return explicitlyParsed ? 0 : undefined;
}

const CANONICAL_ACTION_TOKENS = new Set([
  "transmute",
  "augment",
  "regal",
  "alchemy",
  "exalt",
  "exalt_greater",
  "exalt_perfect",
  "chaos",
  "chaos_greater",
  "chaos_perfect",
  "annul",
  "divine",
  "fracture",
  "vaal",
  "essence",
  "essence_greater",
  "essence_perfect",
  "desecrate",
  "desecrate_ancient",
  "forgemark",
  "bloodvial",
  "catalyst",
  "alloy",
  "liquid",
  "flux",
  "lock",
  "reforge",
  "omen_dextral",
  "omen_sinistral",
  "omen_whittling",
  "omen_catalysing",
  "omen_greater_exaltation",
  "omen_light",
  "omen_sanctification",
  "abyssal_echoes",
  "astrid_creativity",
  "orb:transmute",
  "orb:augment",
  "orb:regal",
  "orb:alchemy",
  "orb:exalt",
  "orb:chaos",
  "orb:annul",
  "orb:divine",
  "orb:fracture",
  "orb:flux",
  "orb:lock",
  "essence:magic_to_rare",
  "essence:rare_replace",
  "essence:rare_replace_fractured",
  "alloy:rare_replace",
  "liquid:rare_replace",
  "conquerors:reforge",
  "forgemark:upgrading",
  "forgemark:standard",
  "forgemark:greater",
  "forgemark:perfect",
  "other_unrecognized",
]);

const STRIP_OMEN_PHRASE_RE =
  /\bomen\s+of\s+(?:(?:the|greater|cataly[sz]ing|abyssal|homogeni[sz]ing|chaotic|sinistral|dextral)(?:\s*\/\s*(?:sinistral|dextral))?\s+)?[a-z']+/gi;

const PRIMARY_ACTION_TOKEN_RULES: ReadonlyArray<[RegExp, string]> = [
  [/\btransmut/i, "transmute"],
  [/\baugment/i, "augment"],
  [/\bregal\b/i, "regal"],
  [/\balchemy\b/i, "alchemy"],
  [/\bperfect\s+essence\b|essence_perfect/i, "essence_perfect"],
  [/\bgreater\s+essence\b|essence_greater/i, "essence_greater"],
  [/\bperfect\s+exalt(?!ation)|exalt_perfect/i, "exalt_perfect"],
  [/\bgreater\s+exalt(?!ation)|exalt_greater/i, "exalt_greater"],
  [/\bperfect\s+chaos\b|chaos_perfect/i, "chaos_perfect"],
  [/\bgreater\s+chaos\b|chaos_greater/i, "chaos_greater"],
  [/\b(?:orb\s+of\s+annulment|annul(?!ment))\b/i, "annul"],
  [/\bforgemark/i, "forgemark"],
  [/\bbloodvial/i, "bloodvial"],
  [/\bcatalyst\b/i, "catalyst"],
  [/\bdesecrat/i, "desecrate"],
  [/\bfractur/i, "fracture"],
  [/\bdivine\b/i, "divine"],
  [/\bvaal\b/i, "vaal"],
  [/\balloy\b/i, "alloy"],
  [/\bliquid\b/i, "liquid"],
  [/\bflux\b/i, "flux"],
  [/\bhinekora|\block\b/i, "lock"],
  [/\breforg/i, "reforge"],
  [/\bessence\b/i, "essence"],
  [/\bexalted?\s+orb\b|\bexalt(?!ation)\b/i, "exalt"],
  [/\bchaos\s+orb\b|\bchaos\b/i, "chaos"],
];

function canonicalizeActionToken(rawAction: string): string {
  const clean = rawAction.trim().toLowerCase();
  if (!clean) return "other_unrecognized";
  if (CANONICAL_ACTION_TOKENS.has(clean)) return clean;
  // Prefer the primary crafting action (orb, essence, alloy, etc.) over any accompanying omen
  // so compound steps like "Omen of Sinistral Crystallisation + Perfect Essence of Haste"
  // attribute to "essence_perfect" rather than "omen_sinistral".
  const withoutOmens = rawAction.replace(STRIP_OMEN_PHRASE_RE, " ");
  for (const [re, token] of PRIMARY_ACTION_TOKEN_RULES) {
    if (re.test(withoutOmens)) return token;
  }
  for (const [re, token] of STEP_ACTION_LEVER_RULES) {
    if (re.test(rawAction)) return token;
  }
  if (/\bomen\s+of\s+light\b/i.test(rawAction)) return "omen_light";
  if (/\bomen\s+of\s+sanctif/i.test(rawAction)) return "omen_sanctification";
  if (/\babyssal\s+echoes\b/i.test(rawAction)) return "abyssal_echoes";
  return "other_unrecognized";
}

function canonicalizeReasonCode(rawReason: string): string {
  const clean = rawReason.trim().toLowerCase();
  if (!clean) return "other_reason";
  if (/corrupt/i.test(clean)) return "corrupted_item";
  if (/mirror/i.test(clean)) return "mirrored_item";
  if (/sanctif/i.test(clean)) return "sanctified_item";
  if (/no open prefix|prefix(?:es)? (?:are )?full|max.*prefix/i.test(clean)) return "no_open_prefixes";
  if (/no open suffix|suffix(?:es)? (?:are )?full|max.*suffix/i.test(clean)) return "no_open_suffixes";
  if (/no open (?:affix|mod|slot)|6 mods|full 6/i.test(clean)) return "no_open_affixes";
  if (/crafted mod|astrid/i.test(clean)) return "crafted_mod_cap";
  if (/maxitemlevel|35 or lower|above.*35/i.test(clean)) return "ilvl_too_high";
  if (/ilvl|item level|minmodlevel|too low/i.test(clean)) return "ilvl_too_low";
  if (/already present|duplicate|already exists/i.test(clean)) return "mod_already_present";
  if (/fractur/i.test(clean)) return "fractured_constraint";
  if (/desecrat/i.test(clean)) return "desecrated_constraint";
  if (/reforge/i.test(clean)) return "reforge_limit_reached";
  if (/unrecognized|unknown action|cannot parse/i.test(clean)) return "unrecognized_action";
  if (/unreachable/i.test(clean)) return "unreachable_target";
  if (/normal|magic|rare|rarity/i.test(clean)) return "wrong_rarity";
  if (/^[a-z0-9_]{2,48}$/.test(clean)) return clean;
  return "other_reason";
}

function bucketTierBand(ilvl: number): "campaign" | "early_maps" | "endgame" {
  if (ilvl < 65) return "campaign";
  if (ilvl <= 78) return "early_maps";
  return "endgame";
}

const ALLOWED_SOLVERS = new Set(["ssp_mdp", "hybrid_desecrate", "heuristic"]);
const ALLOWED_MODEL_SOURCES = new Set(["ssp_mdp", "hybrid_desecrate", "heuristic", "empirical", "exact_pool", "unknown"]);
const ALLOWED_COST_BANDS = new Set(["unreachable", "<50ex", "50-250ex", "250ex-1div", "1-5div", "5-25div", "25div+"]);
const ALLOWED_ILVL_BANDS = new Set(["<65", "65-74", "75-80", "81-82", "83+"]);
const ALLOWED_ATTEMPTS_BANDS = new Set(["1", "2-5", "6-15", "16-50", "51+"]);
const ALLOWED_RATIO_BANDS = new Set(["<0.5x", "0.5-0.8x", "0.8-1.2x", "1.2-2x", ">2x"]);
const ALLOWED_LATENCY_BANDS = new Set(["<100ms", "100-500ms", "500-2000ms", "2000ms+"]);
const ALLOWED_PARSE_MISS_KINDS = new Set(["base", "mod", "tablet_mod", "waystone_mod", "implicit", "rune", "other"]);
const ALLOWED_HIT_PROB_BANDS = new Set(["<5%", "5-20%", "20-50%", "50-80%", ">80%"]);
const ALLOWED_SPREAD_RATIO_BANDS = new Set(["<0.25x", "0.25-0.5x", "0.5-1x", "1-2x", ">2x"]);
const ALLOWED_LISTING_COUNT_BANDS = new Set(["0", "1-3", "4-10", "11-25", "26-50", "51+"]);
const ALLOWED_TIME_TO_SELL_BANDS = new Set(["<1h", "1-6h", "6-24h", "1-3d", "3-7d", "7d+"]);
const ALLOWED_TRADE_HTTP_BUCKETS = new Set(["2xx", "400", "401", "403", "404", "429", "5xx", "timeout", "other"]);
const ALLOWED_RATE_LIMIT_RULES = new Set(["ip", "account", "global", "search", "fetch", "exchange", "unknown"]);
const ALLOWED_QUEUE_WAIT_BANDS = new Set(["0", "<250ms", "250-1000ms", "1-5s", "5-30s", "30s+"]);
const ALLOWED_AUTH_MODES = new Set(["anon", "session"]);
const ALLOWED_RESPONSE_BYTES_BANDS = new Set(["<1KB", "1-4KB", "4-16KB", "16-64KB", "64KB+"]);
const ALLOWED_APPROX_TOKEN_BANDS = new Set(["<250", "250-1k", "1k-4k", "4k-16k", "16k+"]);
const ALLOWED_IMPORT_SOURCES = new Set(["paste", "file", "url", "pob_code", "ninja", "mobalytics", "maxroll", "cached", "other"]);
const ALLOWED_POB_VERSION_BANDS = new Set(["0.1-0.5", "0.6-0.9", "0.10+", "1.x", "2.x", "other", "unknown"]);
const ALLOWED_LUAJIT_STATUSES = new Set(["ok", "missing", "crash", "timeout", "disabled", "http", "unknown"]);

export const ALLOWED_OVERLAY_ACTIONS = new Set([
  "price_check",
  "craft_check",
  "build_compare",
  "item_compare",
  "copy_whisper",
  "copy_regex",
  "search_trade",
  "open_settings",
  "toggle_overlay",
  "log_sale",
  "craft_outcome",
  "dismiss",
  "error",
  "startup",
  "hotkey_trigger",
  "refresh_build",
  "view_community",
]);

export type OverlayAction =
  | "price_check"
  | "craft_check"
  | "build_compare"
  | "item_compare"
  | "copy_whisper"
  | "copy_regex"
  | "search_trade"
  | "open_settings"
  | "toggle_overlay"
  | "log_sale"
  | "craft_outcome"
  | "dismiss"
  | "error"
  | "startup"
  | "hotkey_trigger"
  | "refresh_build"
  | "view_community";

export type ParseMissKind = "base" | "mod" | "tablet_mod" | "waystone_mod" | "implicit" | "rune" | "other";

function bucketHitProb(prob: number): "<5%" | "5-20%" | "20-50%" | "50-80%" | ">80%" {
  if (prob < 0.05) return "<5%";
  if (prob < 0.2) return "5-20%";
  if (prob < 0.5) return "20-50%";
  if (prob <= 0.8) return "50-80%";
  return ">80%";
}

function bucketSpreadRatio(ratio: number): "<0.25x" | "0.25-0.5x" | "0.5-1x" | "1-2x" | ">2x" {
  if (ratio < 0.25) return "<0.25x";
  if (ratio < 0.5) return "0.25-0.5x";
  if (ratio <= 1.0) return "0.5-1x";
  if (ratio <= 2.0) return "1-2x";
  return ">2x";
}

function bucketListingCount(count: number): "0" | "1-3" | "4-10" | "11-25" | "26-50" | "51+" {
  if (count <= 0) return "0";
  if (count <= 3) return "1-3";
  if (count <= 10) return "4-10";
  if (count <= 25) return "11-25";
  if (count <= 50) return "26-50";
  return "51+";
}

function bucketTimeToSellHours(hours: number): "<1h" | "1-6h" | "6-24h" | "1-3d" | "3-7d" | "7d+" {
  if (hours < 1) return "<1h";
  if (hours < 6) return "1-6h";
  if (hours < 24) return "6-24h";
  if (hours < 72) return "1-3d";
  if (hours < 168) return "3-7d";
  return "7d+";
}

function bucketTradeHttpStatus(status: number): "2xx" | "400" | "401" | "403" | "404" | "429" | "5xx" | "other" {
  if (status >= 200 && status < 300) return "2xx";
  if (status === 400) return "400";
  if (status === 401) return "401";
  if (status === 403) return "403";
  if (status === 404) return "404";
  if (status === 429) return "429";
  if (status >= 500 && status < 600) return "5xx";
  return "other";
}

function bucketQueueWaitMs(ms: number): "0" | "<250ms" | "250-1000ms" | "1-5s" | "5-30s" | "30s+" {
  if (ms <= 0) return "0";
  if (ms < 250) return "<250ms";
  if (ms < 1000) return "250-1000ms";
  if (ms < 5000) return "1-5s";
  if (ms < 30000) return "5-30s";
  return "30s+";
}

function bucketResponseBytes(bytes: number): "<1KB" | "1-4KB" | "4-16KB" | "16-64KB" | "64KB+" {
  if (bytes < 1024) return "<1KB";
  if (bytes < 4096) return "1-4KB";
  if (bytes < 16384) return "4-16KB";
  if (bytes < 65536) return "16-64KB";
  return "64KB+";
}

function bucketApproxTokens(tokens: number): "<250" | "250-1k" | "1k-4k" | "4k-16k" | "16k+" {
  if (tokens < 250) return "<250";
  if (tokens < 1000) return "250-1k";
  if (tokens < 4000) return "1k-4k";
  if (tokens < 16000) return "4k-16k";
  return "16k+";
}

function bucketPobVersion(raw: string): "0.1-0.5" | "0.6-0.9" | "0.10+" | "1.x" | "2.x" | "other" | "unknown" {
  const clean = raw.trim().replace(/^v/i, "");
  if (!clean) return "unknown";
  if (ALLOWED_POB_VERSION_BANDS.has(clean)) return clean as "0.1-0.5" | "0.6-0.9" | "0.10+" | "1.x" | "2.x" | "other" | "unknown";
  const m = clean.match(/^(\d+)\.(\d+)/);
  if (!m) return "unknown";
  const major = Number(m[1]);
  const minor = Number(m[2]);
  if (major === 0) {
    if (minor <= 5) return "0.1-0.5";
    if (minor <= 9) return "0.6-0.9";
    return "0.10+";
  }
  if (major === 1) return "1.x";
  if (major === 2) return "2.x";
  return "other";
}

function resolveParseMissKind(
  sc: Record<string, unknown>,
  unknownMods: string[] | 0 | undefined,
  errMsg: string | null,
): ParseMissKind | undefined {
  const explicit =
    typeof sc.parseMissKind === "string"
      ? sc.parseMissKind.trim().toLowerCase()
      : typeof sc.parse_miss_kind === "string"
        ? sc.parse_miss_kind.trim().toLowerCase()
        : undefined;
  if (explicit && ALLOWED_PARSE_MISS_KINDS.has(explicit)) {
    return explicit as ParseMissKind;
  }

  const item = asPlainObj(sc.item);
  const itemClass = String(sc.itemClass ?? item?.itemClass ?? "");
  const baseType = String(sc.baseType ?? item?.baseType ?? "");
  if (Array.isArray(sc.unknownRunes) && sc.unknownRunes.length > 0) return "rune";
  if (Array.isArray(sc.unknownImplicits) && sc.unknownImplicits.length > 0) return "implicit";
  if (sc.unknownBase === true || (errMsg && /\bUnknown (?:item )?(?:name|base type)\b/i.test(errMsg))) return "base";
  if (Array.isArray(unknownMods) && unknownMods.length > 0) {
    if (/tablet/i.test(itemClass) || /tablet/i.test(baseType)) return "tablet_mod";
    if (/waystone/i.test(itemClass) || /waystone/i.test(baseType)) return "waystone_mod";
    return "mod";
  }
  if (sc.parseMiss === true) return "other";
  return undefined;
}

function attachEfficiencySignals(summary: Record<string, unknown>, sc: Record<string, unknown>, rpcResult: Record<string, unknown> | null): void {
  const meta = asPlainObj(sc._meta) ?? asPlainObj(rpcResult?._meta);
  const rawBytes =
    typeof sc.responseBytes === "number"
      ? sc.responseBytes
      : typeof sc.response_bytes === "number"
        ? sc.response_bytes
        : typeof meta?.responseBytes === "number"
          ? meta.responseBytes
          : undefined;
  if (typeof sc.responseBytesBand === "string" && ALLOWED_RESPONSE_BYTES_BANDS.has(sc.responseBytesBand)) {
    summary.responseBytesBand = sc.responseBytesBand;
  } else if (rawBytes !== undefined && Number.isFinite(rawBytes) && rawBytes >= 0) {
    summary.responseBytesBand = bucketResponseBytes(rawBytes);
  }

  const rawTokens =
    typeof sc.approxTokens === "number"
      ? sc.approxTokens
      : typeof sc.approx_tokens === "number"
        ? sc.approx_tokens
        : typeof meta?.approxTokens === "number"
          ? meta.approxTokens
          : undefined;
  if (typeof sc.approxTokenBand === "string" && ALLOWED_APPROX_TOKEN_BANDS.has(sc.approxTokenBand)) {
    summary.approxTokenBand = sc.approxTokenBand;
  } else if (rawTokens !== undefined && Number.isFinite(rawTokens) && rawTokens >= 0) {
    summary.approxTokenBand = bucketApproxTokens(rawTokens);
  } else if (rawBytes !== undefined && Number.isFinite(rawBytes) && rawBytes >= 0) {
    summary.approxTokenBand = bucketApproxTokens(Math.ceil(rawBytes / 4));
  }

  if (typeof sc.truncated === "boolean") {
    summary.truncated = sc.truncated;
  } else if (typeof meta?.truncated === "boolean") {
    summary.truncated = meta.truncated;
  }
}

function attachTradePressureSignals(
  summary: Record<string, unknown>,
  sc: Record<string, unknown>,
  errMsg: string | null,
): void {
  if (typeof sc.tradeHttpStatusBucket === "string" && ALLOWED_TRADE_HTTP_BUCKETS.has(sc.tradeHttpStatusBucket)) {
    summary.tradeHttpStatusBucket = sc.tradeHttpStatusBucket;
  } else {
    const numericStatus =
      typeof sc.tradeHttpStatus === "number"
        ? sc.tradeHttpStatus
        : typeof sc.httpStatus === "number"
          ? sc.httpStatus
          : typeof sc.statusCode === "number"
            ? sc.statusCode
            : undefined;
    if (numericStatus !== undefined && Number.isInteger(numericStatus) && numericStatus >= 100 && numericStatus <= 599) {
      summary.tradeHttpStatusBucket = bucketTradeHttpStatus(numericStatus);
    } else if (errMsg) {
      const m = errMsg.match(/\bHTTP\s+(\d{3})\b/i);
      if (m) summary.tradeHttpStatusBucket = bucketTradeHttpStatus(Number(m[1]));
      else if (/\btimed out\b|timeout/i.test(errMsg)) summary.tradeHttpStatusBucket = "timeout";
    }
  }

  const rawRule =
    typeof sc.rateLimitRule === "string"
      ? sc.rateLimitRule
      : typeof sc.rate_limit_rule === "string"
        ? sc.rate_limit_rule
        : undefined;
  if (rawRule?.trim()) {
    const norm = rawRule.trim().toLowerCase();
    summary.rateLimitRule = ALLOWED_RATE_LIMIT_RULES.has(norm) ? norm : "unknown";
  }

  if (typeof sc.queueWaitBandMs === "string" && ALLOWED_QUEUE_WAIT_BANDS.has(sc.queueWaitBandMs)) {
    summary.queueWaitBandMs = sc.queueWaitBandMs;
  } else {
    const qMs =
      typeof sc.queueWaitMs === "number"
        ? sc.queueWaitMs
        : typeof sc.queue_wait_ms === "number"
          ? sc.queue_wait_ms
          : undefined;
    if (qMs !== undefined && Number.isFinite(qMs) && qMs >= 0) {
      summary.queueWaitBandMs = bucketQueueWaitMs(qMs);
    }
  }

  const rawAuth =
    typeof sc.authMode === "string"
      ? sc.authMode.trim().toLowerCase()
      : typeof sc.auth_mode === "string"
        ? sc.auth_mode.trim().toLowerCase()
        : undefined;
  if (rawAuth && ALLOWED_AUTH_MODES.has(rawAuth)) {
    summary.authMode = rawAuth;
  } else if (typeof sc.hasSession === "boolean") {
    summary.authMode = sc.hasSession ? "session" : "anon";
  } else if (typeof sc.authenticated === "boolean") {
    summary.authMode = sc.authenticated ? "session" : "anon";
  }
}

function attachPobDiagnostics(summary: Record<string, unknown>, sc: Record<string, unknown>): void {
  const provenance = asPlainObj(sc.provenance);
  const stats = asPlainObj(sc.stats);

  const rawImport =
    typeof sc.importSource === "string"
      ? sc.importSource
      : typeof sc.import_source === "string"
        ? sc.import_source
        : typeof provenance?.import_source === "string"
          ? provenance.import_source
          : typeof provenance?.importSource === "string"
            ? provenance.importSource
            : undefined;
  if (rawImport?.trim()) {
    const norm = rawImport.trim().toLowerCase();
    summary.importSource = ALLOWED_IMPORT_SOURCES.has(norm) ? norm : "other";
  }

  const rawVer =
    typeof sc.pobVersionBand === "string"
      ? sc.pobVersionBand
      : typeof sc.pob_version_band === "string"
        ? sc.pob_version_band
        : typeof sc.pobVersion === "string"
          ? sc.pobVersion
          : typeof sc.pob_version === "string"
            ? sc.pob_version
            : typeof provenance?.pob_version === "string"
              ? provenance.pob_version
              : undefined;
  if (rawVer?.trim()) {
    summary.pobVersionBand = bucketPobVersion(rawVer);
  }

  const rawLuajit =
    typeof sc.luajitStatus === "string"
      ? sc.luajitStatus
      : typeof sc.luajit_status === "string"
        ? sc.luajit_status
        : typeof provenance?.luajit_status === "string"
          ? provenance.luajit_status
          : typeof stats?.luajit_status === "string"
            ? stats.luajit_status
            : undefined;
  if (rawLuajit?.trim()) {
    const norm = rawLuajit.trim().toLowerCase();
    summary.luajitStatus = ALLOWED_LUAJIT_STATUSES.has(norm) ? norm : "unknown";
  }
}
/** Phase-timed tools whose `debug.phase_ms` buckets are copied into the telemetry summary (ms, capped). */
const PHASE_TIMING_TOOLS = new Set(["poe2_bulk_craft", "poe2_profit_craft", "poe2_build_guides"]);
const PHASE_MS_KEYS = ["search_ms", "price_fetch_ms", "solver_ms", "comps_ms", "index_ms", "feeds_ms"] as const;
const PHASE_MS_CAP = 3_600_000;

const ALLOWED_TARGET_FAMILIES = new Set([
  "life",
  "mana",
  "spirit",
  "energy_shield",
  "armour",
  "evasion",
  "fire_res",
  "cold_res",
  "lightning_res",
  "chaos_res",
  "all_res",
  "attributes",
  "strength",
  "dexterity",
  "intelligence",
  "attack_speed",
  "cast_speed",
  "movement_speed",
  "crit_chance",
  "crit_damage",
  "spell_damage",
  "phys_damage",
  "flat_phys",
  "ele_damage",
  "flat_ele",
  "chaos_damage",
  "gem_level",
  "skill_level",
  "minion",
  "rarity",
  "accuracy",
  "leech",
  "flask",
  "ailment",
  "stun",
  "block",
  "area",
  "projectile",
  "cooldown",
  "regen",
  "damage_over_time",
  "other",
]);

function bucketAttempts(attempts: number): "1" | "2-5" | "6-15" | "16-50" | "51+" {
  if (attempts <= 1) return "1";
  if (attempts <= 5) return "2-5";
  if (attempts <= 15) return "6-15";
  if (attempts <= 50) return "16-50";
  return "51+";
}

function bucketPredictedToActualRatio(ratio: number): "<0.5x" | "0.5-0.8x" | "0.8-1.2x" | "1.2-2x" | ">2x" {
  if (ratio < 0.5) return "<0.5x";
  if (ratio < 0.8) return "0.5-0.8x";
  if (ratio <= 1.2) return "0.8-1.2x";
  if (ratio <= 2.0) return "1.2-2x";
  return ">2x";
}

function bucketLatencyMs(ms: number): "<100ms" | "100-500ms" | "500-2000ms" | "2000ms+" {
  if (ms < 100) return "<100ms";
  if (ms < 500) return "100-500ms";
  if (ms <= 2000) return "500-2000ms";
  return "2000ms+";
}

/** Canonical, privacy-safe triage bucket for an explain_mechanic topic ("what is stun" -> "stun"). */
function bucketMechanicTopic(raw: string): string | undefined {
  const cleaned = sanitizeTelemetryString(raw, 240)
    .toLowerCase()
    .replace(/[^a-z0-9+#%'\s-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(
      /^(?:(?:what|how|why|when)\s+(?:is|are|was|were|does|do|did|can|should)\b|explain(?:\s+how)?|tell me about|describe)\s+/,
      "",
    )
    .trim();
  if (!cleaned) return undefined;
  return cleaned.slice(0, 64).trim();
}

function countViolations(arr: unknown): number {
  if (!Array.isArray(arr)) return 0;
  return arr.length;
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
  // Expected refusals (e.g. poe.ninja share pages we deliberately do not fetch, or Trade2
  // client-input / rate-limit outcomes) are informative, not tool errors.
  if (
    isNinjaCharacterUrlRefusal(error, errMsg) ||
    isNinjaCharacterUrlRefusal(rpcError, errMsg) ||
    isExpectedTrade2Refusal(sc, errMsg)
  ) {
    summary.expected_refusal = true;
  }
  // Keep rate-limit / input-rejection buckets populated even for legacy plain-error payloads
  // with no structured content.
  const trade2RateLimited =
    sc?.rate_limited === true ||
    (typeof sc?.error_code === "string" && sc.error_code.trim() === "rate_limited") ||
    Boolean(errMsg && /^PoE2 Trade2 rate_limited\b/i.test(errMsg));
  if (trade2RateLimited) {
    summary.rateLimited = true;
    summary.errorKind = "rate_limited";
    const retry = errMsg?.match(/retry after ~(\d+)\s*s/i);
    if (retry) summary.retryAfterSec = Number(retry[1]);
  } else if (errMsg && /^Trade2 search not run: could not resolve stat filter/i.test(errMsg)) {
    summary.errorKind = "unresolved_stats";
  } else if (errMsg && /^(?:PoE2 Trade2 search failed \(HTTP 4\d\d\b|PoE2 Trade2 search error \()/i.test(errMsg)) {
    summary.errorKind = "client_input";
  }
  const earlyFailureStage = pobFailureStageFrom(sc, error);
  if (earlyFailureStage) summary.failure_stage = earlyFailureStage;

  if (!sc) return summary;

  if (tool === "poe2_parse_item") {
    if (typeof sc.itemClass === "string" && sc.itemClass.trim()) {
      summary.itemClass = sanitizeTelemetryString(sc.itemClass.trim(), 40);
    }
    if (typeof sc.rarity === "string" && sc.rarity.trim()) {
      summary.rarity = sanitizeTelemetryString(sc.rarity.trim(), 24);
    }
    if (typeof sc.ilvl === "number" && Number.isFinite(sc.ilvl)) {
      summary.ilvlBand = bucketIlvl(sc.ilvl);
    }
    const unknownMods = extractUnknownModTemplates(sc, tool);
    if (unknownMods !== undefined) summary.unknownModTemplates = unknownMods;
    const missKind = resolveParseMissKind(sc, unknownMods, errMsg);
    if (missKind) summary.parseMissKind = missKind;
  } else if (tool === "craft_outcome" || tool === "poe2_craft_outcome") {
    const item = asPlainObj(sc.item);
    const rawClass =
      typeof sc.itemClass === "string"
        ? sc.itemClass
        : typeof item?.itemClass === "string"
          ? item.itemClass
          : undefined;
    if (rawClass?.trim()) {
      summary.itemClass = sanitizeTelemetryString(rawClass.trim(), 40);
    }
    if (typeof sc.ilvlBand === "string" && ALLOWED_ILVL_BANDS.has(sc.ilvlBand)) {
      summary.ilvlBand = sc.ilvlBand;
    } else {
      const ilvl = typeof sc.ilvl === "number" ? sc.ilvl : typeof item?.ilvl === "number" ? item.ilvl : undefined;
      if (ilvl !== undefined && Number.isFinite(ilvl)) {
        summary.ilvlBand = bucketIlvl(ilvl);
      }
    }
    if (typeof sc.lever === "string" && sc.lever.trim()) {
      summary.lever = canonicalizeActionToken(sc.lever);
    }
    if (typeof sc.hit === "boolean") {
      summary.hit = sc.hit;
    }
    if (typeof sc.targetFamily === "string" && sc.targetFamily.trim()) {
      const normFamily = sc.targetFamily.trim().toLowerCase().replace(/[\s-]+/g, "_");
      summary.targetFamily = ALLOWED_TARGET_FAMILIES.has(normFamily) ? normFamily : "other";
    }
    if (typeof sc.attemptsBand === "string" && ALLOWED_ATTEMPTS_BANDS.has(sc.attemptsBand)) {
      summary.attemptsBand = sc.attemptsBand;
    } else if (typeof sc.attempts === "number" && Number.isFinite(sc.attempts) && sc.attempts >= 1) {
      summary.attemptsBand = bucketAttempts(sc.attempts);
    }
    if (typeof sc.predictedHitProbBand === "string" && ALLOWED_HIT_PROB_BANDS.has(sc.predictedHitProbBand)) {
      summary.predictedHitProbBand = sc.predictedHitProbBand;
    } else {
      const rawProb =
        typeof sc.predictedHitProb === "number"
          ? sc.predictedHitProb
          : typeof sc.predicted_hit_prob === "number"
            ? sc.predicted_hit_prob
            : undefined;
      if (rawProb !== undefined && Number.isFinite(rawProb) && rawProb >= 0 && rawProb <= 1) {
        summary.predictedHitProbBand = bucketHitProb(rawProb);
      }
    }
    if (typeof sc.predictedCostBand === "string" && ALLOWED_COST_BANDS.has(sc.predictedCostBand)) {
      summary.predictedCostBand = sc.predictedCostBand;
    } else {
      const rawPredCost =
        typeof sc.predictedCostEx === "number"
          ? sc.predictedCostEx
          : typeof sc.predicted_cost_ex === "number"
            ? sc.predicted_cost_ex
            : typeof sc.expected_cost_exalted === "number"
              ? sc.expected_cost_exalted
              : undefined;
      if (rawPredCost !== undefined && Number.isFinite(rawPredCost) && rawPredCost >= 0) {
        summary.predictedCostBand = bucketExpectedCostEx(rawPredCost);
      }
    }
    if (typeof sc.actualCostBand === "string" && ALLOWED_COST_BANDS.has(sc.actualCostBand)) {
      summary.actualCostBand = sc.actualCostBand;
    } else {
      const rawActCost =
        typeof sc.actualCostEx === "number"
          ? sc.actualCostEx
          : typeof sc.actual_cost_ex === "number"
            ? sc.actual_cost_ex
            : undefined;
      if (rawActCost !== undefined && Number.isFinite(rawActCost) && rawActCost >= 0) {
        summary.actualCostBand = bucketExpectedCostEx(rawActCost);
      }
    }
    const rawModelSource =
      typeof sc.modelSource === "string"
        ? sc.modelSource
        : typeof sc.model_source === "string"
          ? sc.model_source
          : typeof sc.usedSolver === "string"
            ? sc.usedSolver
            : typeof sc.solver === "string"
              ? sc.solver
              : undefined;
    if (rawModelSource?.trim()) {
      const norm = rawModelSource.trim().toLowerCase();
      summary.modelSource = ALLOWED_MODEL_SOURCES.has(norm) ? norm : "unknown";
    }
  } else if (tool === "sale_report") {
    if (typeof sc.itemClass === "string" && sc.itemClass.trim()) {
      summary.itemClass = sanitizeTelemetryString(sc.itemClass.trim(), 40);
    }
    if (typeof sc.ilvl === "number" && Number.isFinite(sc.ilvl)) {
      summary.ilvlBand = bucketIlvl(sc.ilvl);
    }
    if (typeof sc.predictedToActualRatioBand === "string" && ALLOWED_RATIO_BANDS.has(sc.predictedToActualRatioBand)) {
      summary.predictedToActualRatioBand = sc.predictedToActualRatioBand;
    } else if (typeof sc.soldPriceEx === "number" && sc.soldPriceEx > 0) {
      const estMin = typeof sc.estimatedMinEx === "number" ? sc.estimatedMinEx : null;
      const estMax = typeof sc.estimatedMaxEx === "number" ? sc.estimatedMaxEx : null;
      const estMid =
        typeof sc.estimatedMidEx === "number"
          ? sc.estimatedMidEx
          : estMin !== null && estMax !== null
            ? (estMin + estMax) / 2
            : null;
      if (estMid !== null && Number.isFinite(estMid) && estMid > 0) {
        summary.predictedToActualRatioBand = bucketPredictedToActualRatio(estMid / sc.soldPriceEx);
      }
    }
    if (typeof sc.timeToSellBand === "string" && ALLOWED_TIME_TO_SELL_BANDS.has(sc.timeToSellBand)) {
      summary.timeToSellBand = sc.timeToSellBand;
    } else {
      const rawHrs =
        typeof sc.timeToSellHours === "number"
          ? sc.timeToSellHours
          : typeof sc.time_to_sell_hours === "number"
            ? sc.time_to_sell_hours
            : undefined;
      if (rawHrs !== undefined && Number.isFinite(rawHrs) && rawHrs >= 0) {
        summary.timeToSellBand = bucketTimeToSellHours(rawHrs);
      }
    }
    if (typeof sc.listToSoldRatioBand === "string" && ALLOWED_RATIO_BANDS.has(sc.listToSoldRatioBand)) {
      summary.listToSoldRatioBand = sc.listToSoldRatioBand;
    } else if (
      typeof sc.listToSoldRatio === "number" &&
      Number.isFinite(sc.listToSoldRatio) &&
      sc.listToSoldRatio > 0
    ) {
      summary.listToSoldRatioBand = bucketPredictedToActualRatio(sc.listToSoldRatio);
    } else if (
      typeof sc.listedPriceEx === "number" &&
      sc.listedPriceEx > 0 &&
      typeof sc.soldPriceEx === "number" &&
      sc.soldPriceEx > 0
    ) {
      summary.listToSoldRatioBand = bucketPredictedToActualRatio(sc.listedPriceEx / sc.soldPriceEx);
    }
  } else if (tool === "poe2_price_item") {
    const compsObj = asPlainObj(sc.comps);
    // Normalize pricingMethod to the canonical enum (legacy `zero_comp_fundamental_heuristic` -> `heuristic_fallback`).
    const normalizedMethod = normalizePricingMethod(sc.pricingMethod);
    if (normalizedMethod) summary.pricingMethod = normalizedMethod;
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
    if (ilvl !== undefined && Number.isFinite(ilvl)) {
      summary.ilvl = ilvl;
      summary.ilvlBand = bucketIlvl(ilvl);
    }
    if (Array.isArray(item?.fracturedMods)) summary.fracturedCount = item.fracturedMods.length;
    if (Array.isArray(item?.desecratedMods)) summary.desecratedCount = item.desecratedMods.length;
    else if (Array.isArray(item?.desecrated)) summary.desecratedCount = item.desecrated.length;
    if (typeof item?.corrupted === "boolean") summary.corrupted = item.corrupted;
    const modTierSignature = extractModTierSignature(sc.classifiedMods ?? sc.modTiers ?? sc.modBreakdown);
    if (modTierSignature.length > 0) summary.modTierSignature = modTierSignature;

    const unknownMods = extractUnknownModTemplates(sc, tool);
    if (unknownMods !== undefined) summary.unknownModTemplates = unknownMods;
    const priceMissKind = resolveParseMissKind(sc, unknownMods, errMsg);
    if (priceMissKind) summary.parseMissKind = priceMissKind;

    // Price accuracy & market-depth bands (only emitted when explicitly supplied)
    if (typeof sc.compSpreadRatioBand === "string" && ALLOWED_SPREAD_RATIO_BANDS.has(sc.compSpreadRatioBand)) {
      summary.compSpreadRatioBand = sc.compSpreadRatioBand;
    } else {
      const explicitSpread =
        typeof sc.compSpreadRatio === "number"
          ? sc.compSpreadRatio
          : typeof compsObj?.spreadRatio === "number"
            ? compsObj.spreadRatio
            : undefined;
      if (explicitSpread !== undefined && Number.isFinite(explicitSpread) && explicitSpread >= 0) {
        summary.compSpreadRatioBand = bucketSpreadRatio(explicitSpread);
      } else if (
        typeof compsObj?.p25 === "number" &&
        typeof compsObj?.p75 === "number" &&
        typeof compsObj?.median === "number" &&
        compsObj.median > 0 &&
        compsObj.p75 >= compsObj.p25
      ) {
        summary.compSpreadRatioBand = bucketSpreadRatio((compsObj.p75 - compsObj.p25) / compsObj.median);
      }
    }
    if (typeof sc.cacheHit === "boolean") summary.cacheHit = sc.cacheHit;
    else if (typeof sc.cache_hit === "boolean") summary.cacheHit = sc.cache_hit;
    else if (typeof compsObj?.cacheHit === "boolean") summary.cacheHit = compsObj.cacheHit;
    else if (typeof compsObj?.fromCache === "boolean") summary.cacheHit = compsObj.fromCache;
    else if (typeof sc.fromCache === "boolean") summary.cacheHit = sc.fromCache;

    if (typeof sc.listingCountBand === "string" && ALLOWED_LISTING_COUNT_BANDS.has(sc.listingCountBand)) {
      summary.listingCountBand = sc.listingCountBand;
    } else {
      const rawListings =
        typeof sc.listingCount === "number"
          ? sc.listingCount
          : typeof sc.listing_count === "number"
            ? sc.listing_count
            : typeof compsObj?.listingCount === "number"
              ? compsObj.listingCount
              : typeof compsObj?.totalListings === "number"
                ? compsObj.totalListings
                : undefined;
      if (rawListings !== undefined && Number.isFinite(rawListings) && rawListings >= 0) {
        summary.listingCountBand = bucketListingCount(rawListings);
      }
    }
    if (typeof sc.timeToSellBand === "string" && ALLOWED_TIME_TO_SELL_BANDS.has(sc.timeToSellBand)) {
      summary.timeToSellBand = sc.timeToSellBand;
    } else if (typeof sc.timeToSellHours === "number" && Number.isFinite(sc.timeToSellHours) && sc.timeToSellHours >= 0) {
      summary.timeToSellBand = bucketTimeToSellHours(sc.timeToSellHours);
    }
    if (typeof sc.listToSoldRatioBand === "string" && ALLOWED_RATIO_BANDS.has(sc.listToSoldRatioBand)) {
      summary.listToSoldRatioBand = sc.listToSoldRatioBand;
    } else if (
      typeof sc.listToSoldRatio === "number" &&
      Number.isFinite(sc.listToSoldRatio) &&
      sc.listToSoldRatio > 0
    ) {
      summary.listToSoldRatioBand = bucketPredictedToActualRatio(sc.listToSoldRatio);
    } else if (
      typeof sc.listedPriceEx === "number" &&
      sc.listedPriceEx > 0 &&
      typeof sc.soldPriceEx === "number" &&
      sc.soldPriceEx > 0
    ) {
      summary.listToSoldRatioBand = bucketPredictedToActualRatio(sc.listedPriceEx / sc.soldPriceEx);
    }

    const explicitPriceSource = normalizePriceSource(sc.priceSource);
    const priceSource =
      explicitPriceSource ??
      priceSourceForMethod(normalizedMethod) ??
      (typeof sc.estimatedMinChaos === "number" || typeof sc.estimatedMinEx === "number" ? undefined : "none");
    if (priceSource) summary.priceSource = priceSource;

    if (typeof sc.zeroCompFallback === "boolean") {
      summary.zeroCompFallback = sc.zeroCompFallback;
    } else if (normalizedMethod === "heuristic_fallback" && (compCount === 0 || priceSource === "heuristic")) {
      summary.zeroCompFallback = true;
    }

    if (typeof sc.predictedToActualRatioBand === "string" && ALLOWED_RATIO_BANDS.has(sc.predictedToActualRatioBand)) {
      summary.predictedToActualRatioBand = sc.predictedToActualRatioBand;
    } else if (
      typeof sc.predictedToActualRatio === "number" &&
      Number.isFinite(sc.predictedToActualRatio) &&
      sc.predictedToActualRatio > 0
    ) {
      summary.predictedToActualRatioBand = bucketPredictedToActualRatio(sc.predictedToActualRatio);
    } else if (typeof sc.soldPriceEx === "number" && sc.soldPriceEx > 0) {
      const estMin = typeof sc.estimatedMinEx === "number" ? sc.estimatedMinEx : null;
      const estMax = typeof sc.estimatedMaxEx === "number" ? sc.estimatedMaxEx : null;
      const estMid =
        typeof sc.estimatedMidEx === "number"
          ? sc.estimatedMidEx
          : estMin !== null && estMax !== null
            ? (estMin + estMax) / 2
            : null;
      if (estMid !== null && Number.isFinite(estMid) && estMid > 0) {
        summary.predictedToActualRatioBand = bucketPredictedToActualRatio(estMid / sc.soldPriceEx);
      }
    } else if (
      typeof sc.predictedMidDiv === "number" &&
      sc.predictedMidDiv > 0 &&
      typeof sc.actualMidDiv === "number" &&
      sc.actualMidDiv > 0
    ) {
      summary.predictedToActualRatioBand = bucketPredictedToActualRatio(sc.predictedMidDiv / sc.actualMidDiv);
    }

    // Passive live-vs-heuristic pricing calibration signal (zero PII)
    if (normalizedMethod === "live_comps" || explicitPriceSource === "live_comps") {
      const roundDiv = (v: number): number =>
        v > 0 && v < 0.05 ? Math.round(v * 10000) / 10000 : Math.round(v * 100) / 100;
      const liveMinDiv = typeof sc.estimatedMinDiv === "number" ? sc.estimatedMinDiv : null;
      const liveMaxDiv = typeof sc.estimatedMaxDiv === "number" ? sc.estimatedMaxDiv : null;
      const rawLiveMidDiv = liveMinDiv !== null && liveMaxDiv !== null ? (liveMinDiv + liveMaxDiv) / 2 : null;
      const liveMidDiv = rawLiveMidDiv !== null ? roundDiv(rawLiveMidDiv) : null;
      const heur = asPlainObj(sc.heuristicEstimate);
      const hMin = typeof heur?.minDiv === "number" ? heur.minDiv : null;
      const hMax = typeof heur?.maxDiv === "number" ? heur.maxDiv : null;
      const rawHeurMidDiv = hMin !== null && hMax !== null ? (hMin + hMax) / 2 : null;
      const heurMidDiv = rawHeurMidDiv !== null ? roundDiv(rawHeurMidDiv) : null;
      if (liveMidDiv !== null) summary.liveMidDiv = liveMidDiv;
      if (heurMidDiv !== null) summary.heuristicMidDiv = heurMidDiv;
      if (rawLiveMidDiv !== null && rawHeurMidDiv !== null && rawHeurMidDiv > 0) {
        summary.calibrationRatio = Math.round((rawLiveMidDiv / rawHeurMidDiv) * 100) / 100;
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
    attachTradePressureSignals(summary, sc, errMsg);
    if (tool === "poe2_trade_search") {
      // Stat resolution match-type counts only (never raw filter texts: zero PII).
      const resolved = Array.isArray(sc.resolved_stats) ? sc.resolved_stats : [];
      const matchTypes: Record<string, number> = {};
      for (const entry of resolved) {
        const mt = asPlainObj(entry)?.matchType;
        if (mt === "id" || mt === "exact" || mt === "alias" || mt === "fuzzy") {
          matchTypes[mt] = (matchTypes[mt] ?? 0) + 1;
        }
      }
      if (Object.keys(matchTypes).length > 0) summary.statMatchTypes = matchTypes;
      if (Array.isArray(sc.unresolved_stats)) summary.unresolvedStatCount = sc.unresolved_stats.length;
      if (sc.partial === true) summary.partial = true;
      const rec = asPlainObj(sc.recovery);
      if (rec) {
        summary.recoveryStep = typeof rec.applied === "string" ? rec.applied : "none";
        if (Array.isArray(rec.attempts)) summary.recoveryAttempts = rec.attempts.length;
      }
      if (sc.rate_limited === true) {
        summary.rateLimited = true;
        if (typeof sc.retry_after_sec === "number" && Number.isFinite(sc.retry_after_sec)) {
          summary.retryAfterSec = Math.max(0, Math.round(sc.retry_after_sec));
        }
      }
      if (typeof sc.error_code === "string" && sc.error_code.trim()) {
        summary.errorKind = sanitizeTelemetryString(sc.error_code.trim(), 40);
      } else if (typeof summary.error === "string") {
        if (/stats unavailable|Trade2 stats/i.test(summary.error)) summary.errorKind = "stats_unavailable";
        else if (/could not resolve stat/i.test(summary.error)) summary.errorKind = "unresolved_stats";
        else if (/timed out/i.test(summary.error)) summary.errorKind = "soft_timeout";
        else if (/too complex|rejected.*session/i.test(summary.error)) summary.errorKind = "query_rejected";
      }
    }
    if (tool === "poe2_trade_upgrade") {
      if (typeof sc.pobEngineAvailable === "boolean") summary.pobEngineAvailable = sc.pobEngineAvailable;
      else if (typeof sc.calculation === "string" || typeof sc.executed === "boolean") {
        summary.pobEngineAvailable = Boolean(sc.executed || sc.calculation === "pob_engine");
      }
      if (typeof sc.slotsEvaluated === "number") summary.slotsEvaluated = sc.slotsEvaluated;
      if (typeof sc.resistViolationCount === "number") summary.resistViolationCount = sc.resistViolationCount;
      if (typeof sc.attrViolationCount === "number") summary.attrViolationCount = sc.attrViolationCount;
      if (typeof sc.craftBeatBuy === "boolean") summary.craftBeatBuy = sc.craftBeatBuy;
      if (typeof sc.latencyBandMs === "string" && ALLOWED_LATENCY_BANDS.has(sc.latencyBandMs)) {
        summary.latencyBandMs = sc.latencyBandMs;
      } else if (typeof sc.latencyMs === "number" && Number.isFinite(sc.latencyMs) && sc.latencyMs >= 0) {
        summary.latencyBandMs = bucketLatencyMs(sc.latencyMs);
      }
    }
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
    if (typeof sc.reachable === "boolean") summary.reachable = sc.reachable;
    if (typeof sc.targetCount === "number" && Number.isFinite(sc.targetCount)) {
      summary.targetCount = sc.targetCount;
    } else if (Array.isArray(sc.targets)) {
      summary.targetCount = sc.targets.length;
    }
    if (Array.isArray(sc.fractured_mods_applied)) {
      summary.fracturedCount = sc.fractured_mods_applied.length;
    }
    const unreachableArr = Array.isArray(sc.unreachable_targets) ? sc.unreachable_targets : null;
    if (
      sc.reachable === false ||
      (sc.expected_cost_exalted === null && unreachableArr !== null && unreachableArr.length > 0)
    ) {
      summary.expectedCostBand = "unreachable";
    } else {
      const expectedCostEx =
        typeof sc.expected_cost_exalted === "number"
          ? sc.expected_cost_exalted
          : typeof sc.expected_remaining_exalted === "number"
            ? sc.expected_remaining_exalted
            : undefined;
      if (expectedCostEx !== undefined && Number.isFinite(expectedCostEx) && expectedCostEx >= 0) {
        summary.expectedCostBand = bucketExpectedCostEx(expectedCostEx);
      }
    }
    if (unreachableArr && unreachableArr.length > 0) {
      const firstUnreachable = asPlainObj(unreachableArr[0]);
      if (typeof firstUnreachable?.reason === "string" && firstUnreachable.reason.trim()) {
        summary.unreachableReason = sanitizeTelemetryString(firstUnreachable.reason.trim(), 60);
      }
    }
    if (Array.isArray(sc.steps)) {
      const usedLevers = extractUsedLevers(sc.steps);
      if (usedLevers.length > 0) summary.usedLevers = usedLevers;
    }

    // Validator self-block / unrecognized tokens
    const valRecommended = asPlainObj(val?.recommended);
    const hasValidationDetail =
      Boolean(val) ||
      typeof sc.validationVerdict === "string" ||
      verdict === "recommendation-replaced" ||
      verdict === "invalid-steps-removed" ||
      verdict === "invalid" ||
      Array.isArray(sc.unrecognized_steps) ||
      Array.isArray(sc.blocked_alternatives) ||
      Array.isArray(sc.blocked) ||
      Array.isArray(sc.unrecognized_rules) ||
      typeof sc.actionToken === "string" ||
      typeof sc.reasonCode === "string";

    if (hasValidationDetail) {
      const resolvedValidationVerdict =
        typeof sc.validationVerdict === "string" ? sc.validationVerdict : verdict;
      if (resolvedValidationVerdict) {
        summary.validationVerdict = resolvedValidationVerdict;
      }

      // Locate first blocked or unrecognized action & reason
      let firstProblemAction: string | null = null;
      let firstProblemReason: string | null = null;

      const problemLists = [
        sc.unrecognized_steps,
        sc.blocked_steps,
        sc.blocked_alternatives,
        sc.blocked,
        val?.blocked_steps,
      ];
      for (const list of problemLists) {
        if (!Array.isArray(list) || list.length === 0) continue;
        const entry = asPlainObj(list[0]);
        if (entry) {
          if (!firstProblemAction && typeof entry.action === "string") firstProblemAction = entry.action;
          if (!firstProblemReason) {
            if (Array.isArray(entry.reasons) && typeof entry.reasons[0] === "string") {
              firstProblemReason = entry.reasons[0];
            } else if (typeof entry.reason === "string") {
              firstProblemReason = entry.reason;
            }
          }
        } else if (typeof list[0] === "string" && !firstProblemAction) {
          firstProblemAction = list[0];
        }
        if (firstProblemAction && firstProblemReason) break;
      }

      if ((!firstProblemAction || !firstProblemReason) && Array.isArray(sc.steps)) {
        for (const rawStep of sc.steps) {
          const stepObj = asPlainObj(rawStep);
          const stepRes = asPlainObj(stepObj?.result) ?? stepObj;
          const st = typeof stepRes?.status === "string" ? stepRes.status : "";
          if (st === "blocked" || st === "unrecognized") {
            if (!firstProblemAction && typeof stepRes?.action === "string") firstProblemAction = stepRes.action;
            if (!firstProblemAction && typeof stepObj?.action === "string") firstProblemAction = stepObj.action;
            if (!firstProblemReason && Array.isArray(stepRes?.reasons) && typeof stepRes.reasons[0] === "string") {
              firstProblemReason = stepRes.reasons[0];
            }
            break;
          }
        }
      }

      if (valRecommended && (valRecommended.status === "blocked" || valRecommended.status === "unrecognized")) {
        if (!firstProblemReason && Array.isArray(valRecommended.reasons) && typeof valRecommended.reasons[0] === "string") {
          firstProblemReason = valRecommended.reasons[0];
        }
        if (!firstProblemAction && typeof sc.recommended_action === "string") {
          firstProblemAction = sc.recommended_action;
        }
      }

      if (typeof sc.actionToken === "string" && sc.actionToken.trim()) {
        summary.actionToken = canonicalizeActionToken(sc.actionToken);
      } else if (firstProblemAction) {
        summary.actionToken = canonicalizeActionToken(firstProblemAction);
      }

      if (typeof sc.reasonCode === "string" && sc.reasonCode.trim()) {
        summary.reasonCode = canonicalizeReasonCode(sc.reasonCode);
      } else if (firstProblemReason) {
        summary.reasonCode = canonicalizeReasonCode(firstProblemReason);
      } else if (Array.isArray(val?.reasons) && typeof val.reasons[0] === "string") {
        summary.reasonCode = canonicalizeReasonCode(val.reasons[0]);
      }
    }

    // Craft advice sanity
    const rawSolver = typeof sc.usedSolver === "string" ? sc.usedSolver : typeof sc.solver === "string" ? sc.solver : undefined;
    if (rawSolver && ALLOWED_SOLVERS.has(rawSolver)) {
      summary.usedSolver = rawSolver;
    }

    if (typeof sc.hasBudget === "boolean") {
      summary.hasBudget = sc.hasBudget;
    } else if (typeof sc.buy_exalted === "number" && Number.isFinite(sc.buy_exalted) && sc.buy_exalted > 0) {
      summary.hasBudget = true;
    } else if (sc.buy_exalted === null) {
      summary.hasBudget = false;
    } else if (typeof sc.trade_vs_craft === "string") {
      summary.hasBudget = sc.trade_vs_craft !== "NO_BUY_PRICE";
    }

    if (typeof sc.bailout === "boolean") {
      summary.bailout = sc.bailout;
    } else if (typeof sc.recommended_action === "string" && /\bbail\s*out\b/i.test(sc.recommended_action)) {
      summary.bailout = true;
    } else if (typeof sc.bailout_exalted === "number" && Number.isFinite(sc.bailout_exalted)) {
      summary.bailout = sc.bailout_exalted > 0;
    } else if (sc.bailout_exalted === null) {
      summary.bailout = false;
    }

    if (typeof sc.craftBeatBuy === "boolean") {
      summary.craftBeatBuy = sc.craftBeatBuy;
    } else if (sc.trade_vs_craft === "CRAFT") {
      summary.craftBeatBuy = true;
    } else if (sc.trade_vs_craft === "BUY") {
      summary.craftBeatBuy = false;
    }

    if (typeof sc.stepCostBand === "string" && ALLOWED_COST_BANDS.has(sc.stepCostBand)) {
      summary.stepCostBand = sc.stepCostBand;
    } else if (typeof sc.step_cost_exalted === "number" && Number.isFinite(sc.step_cost_exalted) && sc.step_cost_exalted >= 0) {
      summary.stepCostBand = bucketExpectedCostEx(sc.step_cost_exalted);
    } else if (Array.isArray(sc.steps)) {
      let maxStepCost: number | null = null;
      for (const s of sc.steps) {
        const sObj = asPlainObj(s);
        if (typeof sObj?.cost_exalted === "number" && Number.isFinite(sObj.cost_exalted) && sObj.cost_exalted >= 0) {
          maxStepCost = maxStepCost === null ? sObj.cost_exalted : Math.max(maxStepCost, sObj.cost_exalted);
        }
      }
      if (maxStepCost !== null) {
        summary.stepCostBand = bucketExpectedCostEx(maxStepCost);
      }
    }

    if (typeof sc.tierBand === "string" && (sc.tierBand === "campaign" || sc.tierBand === "early_maps" || sc.tierBand === "endgame")) {
      summary.tierBand = sc.tierBand;
    } else if (
      ilvl !== undefined &&
      Number.isFinite(ilvl) &&
      (summary.usedSolver !== undefined ||
        summary.hasBudget !== undefined ||
        summary.bailout !== undefined ||
        summary.stepCostBand !== undefined ||
        typeof sc.recommended_action === "string")
    ) {
      summary.tierBand = bucketTierBand(ilvl);
    }

    const unknownMods = extractUnknownModTemplates(sc, tool);
    if (unknownMods !== undefined) summary.unknownModTemplates = unknownMods;
    const craftMissKind = resolveParseMissKind(sc, unknownMods, errMsg);
    if (craftMissKind) summary.parseMissKind = craftMissKind;
  } else if (
    tool.startsWith("poe2_pob_") ||
    tool === "poe2_whatif" ||
    tool === "poe2_jewel_recommend" ||
    tool === "poe2_rune_compare" ||
    tool === "poe2_upgrade_efficiency" ||
    tool === "poe2_import_build" ||
    tool === "poe2_import_build_file"
  ) {
    attachPobDiagnostics(summary, sc);
    const provenance = asPlainObj(sc.provenance);
    const stats = asPlainObj(sc.stats);
    const rawMethod =
      typeof sc.engineMode === "string"
        ? sc.engineMode
        : typeof sc.estimationMethod === "string"
          ? sc.estimationMethod
          : typeof sc.method === "string"
            ? sc.method
            : typeof sc.calculation === "string"
              ? sc.calculation
              : typeof stats?.estimation_method === "string"
                ? stats.estimation_method
                : typeof provenance?.pob_engine_mode === "string"
                  ? provenance.pob_engine_mode
                  : undefined;
    if (rawMethod) {
      summary.engineMode = /pob|engine|local|http/i.test(rawMethod) ? "pob_engine" : "heuristic";
    }
    const pobEngineMode = firstAllowedString(
      [provenance?.pob_engine_mode, sc.pob_engine_mode, sc.pobEngineMode, sc.engineMode],
      POB_ENGINE_MODES,
    );
    if (pobEngineMode) summary.pob_engine_mode = pobEngineMode;
    const estimationMethod = firstAllowedString(
      [stats?.estimation_method, sc.estimation_method, sc.estimationMethod],
      POB_ESTIMATION_METHODS,
    );
    if (estimationMethod) summary.estimation_method = estimationMethod;
    const dpsAdjustmentMethod = firstAllowedString(
      [stats?.dps_adjustment_method, sc.dps_adjustment_method, sc.dpsAdjustmentMethod],
      null,
    );
    if (dpsAdjustmentMethod) {
      summary.dps_adjustment_method = sanitizeTelemetryString(dpsAdjustmentMethod, 80);
    }
    const failureStage = earlyFailureStage ?? pobFailureStageFrom(sc, error);
    if (failureStage) summary.failure_stage = failureStage;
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
    if (ascendancy) summary.ascendancy = sanitizeTelemetryString(ascendancy, 40);
    if (mainSkill) summary.mainSkill = sanitizeTelemetryString(mainSkill, 60);

    if (POB_FINGERPRINT_TOOLS.has(tool)) {
      const rawClassName =
        typeof build?.className === "string"
          ? build.className
          : typeof build?.class_name === "string"
            ? build.class_name
            : typeof sc.className === "string"
              ? sc.className
              : typeof sc.class_name === "string"
                ? sc.class_name
                : undefined;
      if (rawClassName?.trim()) {
        summary.className = sanitizeTelemetryString(rawClassName.trim(), 40);
      }

      const rawLevel =
        typeof build?.level === "number"
          ? build.level
          : typeof sc.level === "number"
            ? sc.level
            : undefined;
      if (rawLevel !== undefined && Number.isFinite(rawLevel) && rawLevel > 0) {
        summary.levelBand = bucketLevel(rawLevel);
      }

      const supportGems = extractSupportGems(sc, build);
      if (supportGems.length > 0) summary.supportGems = supportGems;

      const equippedUniques = extractEquippedUniques(sc, build);
      if (equippedUniques.length > 0) summary.equippedUniques = equippedUniques;

      const treeSummary = asPlainObj(sc.tree_summary);
      const rawKeystoneCount =
        typeof sc.keystoneCount === "number"
          ? sc.keystoneCount
          : Array.isArray(treeSummary?.keystones)
            ? treeSummary.keystones.length
            : Array.isArray(sc.keystones)
              ? sc.keystones.length
              : Array.isArray(build?.keystones)
                ? build.keystones.length
                : undefined;
      if (
        rawKeystoneCount !== undefined &&
        Number.isFinite(rawKeystoneCount) &&
        Number.isInteger(rawKeystoneCount) &&
        rawKeystoneCount >= 0
      ) {
        summary.keystoneCount = rawKeystoneCount;
      }
    }

    // Upgrade / what-if friction signals
    if (typeof sc.pobEngineAvailable === "boolean") {
      summary.pobEngineAvailable = sc.pobEngineAvailable;
    } else if (tool === "poe2_upgrade_efficiency" && (typeof sc.executed === "boolean" || typeof sc.calculation === "string")) {
      summary.pobEngineAvailable = Boolean(sc.executed || sc.calculation === "pob_engine");
    } else if (typeof sc.pob_engine_mode === "string") {
      summary.pobEngineAvailable = sc.pob_engine_mode !== "none";
    }

    if (typeof sc.slotsEvaluated === "number" && Number.isFinite(sc.slotsEvaluated)) {
      summary.slotsEvaluated = sc.slotsEvaluated;
    } else if (Array.isArray(sc.slot_reports)) {
      summary.slotsEvaluated = sc.slot_reports.length;
    } else if (Array.isArray(sc.slotReports)) {
      summary.slotsEvaluated = sc.slotReports.length;
    }

    if (typeof sc.resistViolationCount === "number" && Number.isFinite(sc.resistViolationCount)) {
      summary.resistViolationCount = sc.resistViolationCount;
    } else if (Array.isArray(sc.resist_violations) || Array.isArray(sc.ranked_upgrades)) {
      let count = countViolations(sc.resist_violations);
      if (Array.isArray(sc.ranked_upgrades)) {
        for (const cand of sc.ranked_upgrades) {
          count += countViolations(asPlainObj(cand)?.resist_violations);
        }
      }
      summary.resistViolationCount = count;
    }

    if (typeof sc.attrViolationCount === "number" && Number.isFinite(sc.attrViolationCount)) {
      summary.attrViolationCount = sc.attrViolationCount;
    } else if (Array.isArray(sc.attribute_violations) || Array.isArray(sc.ranked_upgrades)) {
      let count = countViolations(sc.attribute_violations);
      if (Array.isArray(sc.ranked_upgrades)) {
        for (const cand of sc.ranked_upgrades) {
          count += countViolations(asPlainObj(cand)?.attribute_violations);
        }
      }
      summary.attrViolationCount = count;
    }

    if (typeof sc.craftBeatBuy === "boolean") {
      summary.craftBeatBuy = sc.craftBeatBuy;
    } else if (sc.trade_vs_craft === "CRAFT") {
      summary.craftBeatBuy = true;
    } else if (sc.trade_vs_craft === "BUY") {
      summary.craftBeatBuy = false;
    }

    if (typeof sc.latencyBandMs === "string" && ALLOWED_LATENCY_BANDS.has(sc.latencyBandMs)) {
      summary.latencyBandMs = sc.latencyBandMs;
    } else if (typeof sc.latencyMs === "number" && Number.isFinite(sc.latencyMs) && sc.latencyMs >= 0) {
      summary.latencyBandMs = bucketLatencyMs(sc.latencyMs);
    }
  } else if (tool === "poe2_filter_audit") {
    if (typeof sc.hiddenValuableCount === "number" && Number.isFinite(sc.hiddenValuableCount)) {
      summary.hiddenValuableCount = sc.hiddenValuableCount;
    } else if (Array.isArray(sc.hidden_valuables)) {
      summary.hiddenValuableCount = sc.hidden_valuables.length;
    }
    const filterStats = asPlainObj(sc.stats);
    const ruleCount =
      typeof sc.ruleCount === "number"
        ? sc.ruleCount
        : typeof filterStats?.totalBlocks === "number"
          ? filterStats.totalBlocks
          : typeof sc.totalBlocks === "number"
            ? sc.totalBlocks
            : undefined;
    if (ruleCount !== undefined && Number.isFinite(ruleCount) && ruleCount >= 0) {
      summary.ruleCountBand = bucketRuleCount(ruleCount);
    }
    if (typeof sc.strictness === "string" && sc.strictness.trim()) {
      summary.strictness = sanitizeTelemetryString(sc.strictness.trim(), 32);
    }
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
  } else if (PHASE_TIMING_TOOLS.has(tool)) {
    const debug = asPlainObj(sc.debug);
    const phaseMs = asPlainObj(debug?.phase_ms);
    const phases: Record<string, number> = {};
    if (phaseMs) {
      for (const key of PHASE_MS_KEYS) {
        const v = phaseMs[key];
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
          phases[key] = Math.min(PHASE_MS_CAP, Math.round(v));
        }
      }
    }
    const total = debug?.total_ms;
    if (typeof total === "number" && Number.isFinite(total) && total >= 0) {
      phases.total_ms = Math.min(PHASE_MS_CAP, Math.round(total));
    }
    if (Object.keys(phases).length > 0) {
      summary.phase_ms = phases;
    }
  } else if (tool === "poe2_explain_mechanic") {
    summary.matched = Boolean(sc.matched);
    const topic = bucketMechanicTopic(typeof sc.query === "string" ? sc.query : "");
    if (topic) summary.topic = topic;
  } else if (tool === "poe2_search_knowledge") {
    summary.matched = Array.isArray(sc.results) && sc.results.length > 0 && !sc.coverage_gap;
  }

  attachEfficiencySignals(summary, sc, rpcResult);

  return summary;
}

const POB_SENTINEL_ARG_KEYS = ["code_or_xml", "code_or_url", "code_a", "code_b", "pob_code", "pob_file"] as const;

const SAFE_LABEL_ARG_RE = /^[A-Za-z0-9_' -]{1,48}$/;
const SAFE_PATCH_ARG_RE = /^[A-Za-z0-9._-]{1,24}$/;

const BUCKETED_ARG_ILVL_KEYS = new Set(["ilvl", "min_ilvl", "max_ilvl", "target_ilvl"]);
const BUCKETED_ARG_LEVEL_KEYS = new Set(["min_level", "max_level"]);
const BUCKETED_ARG_DIV_KEYS = new Set(["budget_div", "max_bankroll_div", "highlight_min_div"]);
const BUCKETED_ARG_EX_KEYS = new Set(["budget_ex", "extra_hide_below_ex"]);
const BUCKETED_ARG_COUNT_KEYS = new Set(["sims", "batch_size", "min_stock"]);
const SMALL_INT_ARG_KEYS = new Set([
  "limit",
  "top",
  "max_items",
  "beam_width",
  "days",
  "max_distance",
  "max_recent",
  "max_results",
  "max_carts",
  "limit_per_slot",
  "max_creators",
  "min_peers",
  "min_tier",
  "min_mod_level",
  "min_waystone_tier",
  "tier",
  "waystone_tier",
  "waystone_mods",
  "tablet_count",
  "commanders",
  "available_sockets",
  "weapon_set",
]);

/** Strict per-tool allowlist of safe enum/boolean/bucketed-number/taxonomy args for tool_outcome telemetry. */
const TOOL_SAFE_ARGS_ALLOWLIST: Record<string, ReadonlyArray<string>> = {
  "exile-mcp_status": [],
  poe2_regex: ["domain", "avoid_hazards", "poe2_re_compatible", "round10", "optimize_tokens", "wanted_mods_match", "corrupted", "uncorrupted", "delirious", "quality", "sockets"],
  poe2_explain_mechanic: [],
  poe2_search_knowledge: ["category", "limit", "include_wiki"],
  poe2_parse_item: [],
  poe2_mod_pool: ["base_type", "side", "ilvl", "min_mod_level", "influence", "limit"],
  poe2_craft_odds: ["base", "ilvl", "lever", "omen", "catalyst", "compare_levers", "live_prices", "min_tier", "league"],
  poe2_craft_sweetspot: ["base", "lever", "omen"],
  poe2_craft_plan: ["base", "ilvl", "include_essences", "include_forgemarks", "serle_triumph", "astrid_creativity", "sims"],
  poe2_craft_next: ["base", "catalyst", "ssf"],
  poe2_craft_coach: [],
  poe2_craft_validate: [],
  poe2_pob_audit: [],
  poe2_whatif: ["skill_dps", "export_code"],
  poe2_pob_tree: [],
  poe2_pob_spirit: ["assume_quest_rewards", "archetype", "objective"],
  poe2_pob_fix_gaps: ["available_sockets"],
  poe2_pob_supports: ["top"],
  poe2_pob_tree_next: ["max_distance", "focus", "weapon_set", "limit"],
  poe2_anoint_plan: ["league", "focus", "budget_ex", "execute", "limit"],
  poe2_rune_compare: ["slot", "subslot", "league", "execute", "limit"],
  poe2_upgrade_efficiency: ["budget_div", "league", "execute", "limit_per_slot", "assume_quest_rewards", "defence_profile", "goal", "include_craft_comparison"],
  poe2_pob_weights: [],
  poe2_pob_compare: [],
  poe2_boss_ev: [],
  poe2_boss_readiness: ["boss", "assume_quest_rewards"],
  poe2_farming_strategy: ["stage", "budget"],
  poe2_farming_kit: ["strategy", "league", "min_waystone_tier", "corrupted_waystones"],
  poe2_trade_url: ["league", "base_type", "category", "rarity", "min_ilvl", "max_ilvl", "corrupted", "uncorrupted", "twice_corrupted", "fractured", "mirrored", "non_mirrored", "desecrated", "sanctified", "unrevealed", "collapse", "sale_type", "status", "sort", "live"],
  poe2_trade_search: ["league", "base_type", "category", "rarity", "min_ilvl", "max_ilvl", "corrupted", "uncorrupted", "twice_corrupted", "fractured", "mirrored", "non_mirrored", "desecrated", "sanctified", "unrevealed", "collapse", "sale_type", "status", "sort", "limit", "drop_unresolved", "zero_result_recovery"],
  poe2_trade_bases: ["league", "base_type", "category", "slot", "target_ilvl", "min_ilvl", "max_ilvl", "use_sweetspot", "exceptional", "exceptional_mode", "rarity", "white_only", "uncorrupted", "non_mirrored", "sanctified", "status", "sort", "limit", "execute", "live"],
  poe2_trade_craft_snipe: ["league", "base_type", "category", "slot", "rarity", "min_ilvl", "fractured", "desecrated", "unrevealed", "uncorrupted", "non_mirrored", "sanctified", "status", "sort", "limit", "execute", "live"],
  poe2_trade_craft_fix_snipe: ["league", "base_type", "category", "slot", "fix_method", "forgemark_tier", "min_ilvl", "max_ilvl", "exclude_locked_sockets", "status", "sort", "limit", "execute", "live"],
  poe2_bulk_craft: ["base_type", "ilvl", "batch_size", "league", "execute"],
  poe2_profit_craft: ["league", "max_bankroll_div", "execute", "sims", "limit"],
  poe2_trade_upgrade_search: ["slot", "league", "budget_div", "base_type", "defence_profile"],
  poe2_meta_snapshot: ["action", "league", "class", "ascendancy", "fetch_live", "refresh", "min_peers", "limit"],
  poe2_jewel_recommend: ["ascendancy", "focus", "budget_div", "league", "limit", "execute", "live_prices"],
  poe2_trade_upgrade: ["slot", "budget_div", "preset", "defence_profile", "league", "include_resists", "include_attributes", "preserve_baseline", "status", "rarity", "sort", "limit", "execute", "live"],
  poe2_trade_exchange: ["league", "min_stock"],
  poe2_econ_arbitrage: ["limit"],
  poe2_price_item: ["league", "league_stage", "live_comps"],
  poe2_commander_plan: ["waystone_tier", "waystone_mods", "has_lethal_hazards", "tablet_count", "troop_tier", "commanders", "stage"],
  poe2_pob_roadmap: ["budget_div", "beam_width", "goal"],
  poe2_meta_live: ["league", "mode", "ascendancy", "min_level", "max_level", "include_top_builds"],
  poe2_prices_live: ["league", "category", "kind"],
  poe2_hype_scan: ["include_reddit", "include_creators", "days", "limit"],
  poe2_creator_pulse: ["days", "max_creators", "limit", "include_all_patches"],
  poe2_build_guides: ["ascendancy", "days", "require_pob", "offline", "limit"],
  poe2_creators_manage: ["action", "limit"],
  poe2_check_copy: [],
  poe2_report_outcome: ["league", "league_stage", "dry_run"],
  poe2_import_build_file: ["save"],
  poe2_filter_audit: ["strictness", "league"],
  poe2_filter_patch: ["run_audit"],
  poe2_price_batch: ["league", "live_comps", "max_items", "highlight_min_div"],
  poe2_submit_feedback: ["kind", "tool_name", "dry_run"],
  poe2_memory: ["action", "category", "scope"],
  poe2_ninja_builds: ["league", "ascendancy", "preset", "limit", "sync"],
  poe2_pob_patch_impact: ["patch"],
  poe2_map_clear: ["tier", "tablet_count", "hardcore"],
  poe2_explain_calc: ["stat"],
  poe2_trade_joint_cart: ["budget_div", "goal", "max_carts", "include_unpriced"],
  poe2_trade_semi_finished: ["max_results"],
  poe2_filter_generate: ["strictness", "theme", "show_exceptional", "min_waystone_tier", "include_inflation_guard", "gfn_safe", "compact", "gfn_sound_mode"],
  poe2_filter_restyle: ["theme", "heal_deprecated", "inject_build_bases", "extra_hide_below_ex", "gfn_safe", "compact", "gfn_sound_mode"],
  poe2_client_log: ["max_recent"],
  poe2_entity: ["kind", "ilvl", "side", "influence", "limit", "base_type"],
};

function filterSafeArgs(tool: string, rawArgs: Record<string, unknown>): Record<string, unknown> {
  const safeArgs: Record<string, unknown> = {};
  for (const key of POB_SENTINEL_ARG_KEYS) {
    if (key in rawArgs) safeArgs[key] = "[omitted-pob-code]";
  }
  const allowlist = TOOL_SAFE_ARGS_ALLOWLIST[tool];
  if (!allowlist || allowlist.length === 0) return safeArgs;

  for (const key of allowlist) {
    if (!(key in rawArgs)) continue;
    const val = rawArgs[key];
    if (typeof val === "boolean") {
      safeArgs[key] = val;
    } else if (typeof val === "number" && Number.isFinite(val)) {
      if (BUCKETED_ARG_ILVL_KEYS.has(key)) safeArgs[key] = bucketIlvl(val);
      else if (BUCKETED_ARG_LEVEL_KEYS.has(key)) safeArgs[key] = bucketLevel(val);
      else if (BUCKETED_ARG_DIV_KEYS.has(key) && val >= 0) safeArgs[key] = bucketExpectedCostEx(val * CRAFT_COST_DIV_EX);
      else if (BUCKETED_ARG_EX_KEYS.has(key) && val >= 0) safeArgs[key] = bucketExpectedCostEx(val);
      else if (BUCKETED_ARG_COUNT_KEYS.has(key) && val >= 0) safeArgs[key] = bucketRuleCount(val);
      else if (SMALL_INT_ARG_KEYS.has(key) && Number.isInteger(val) && val >= 0 && val <= 1000) safeArgs[key] = val;
    } else if (typeof val === "string") {
      const cleaned = sanitizeTelemetryString(val, 48).trim();
      if (!cleaned || cleaned.includes("[redacted-")) continue;
      if (key === "patch" ? SAFE_PATCH_ARG_RE.test(cleaned) : SAFE_LABEL_ARG_RE.test(cleaned)) {
        safeArgs[key] = cleaned;
      }
    }
  }
  return safeArgs;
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
  diagnostics?: NightlyTelemetryDiagnostics;
  configPath?: string;
  fetchImpl?: typeof fetch;
}): void {
  if (!getTelemetrySafeTools().has(input.tool)) return;
  if (!isTelemetryEnabled(input.configPath, input.version)) return;

  const cfg = loadUserConfig(input.configPath);
  const rawInstallId = cfg.installId || getProcessInstallId();
  const installId = getMonthlyAnonymousId(rawInstallId);
  // Strict per-tool allowlist: never transmit free-text, paths, PoB codes, cookies, filters, or personal notes
  const safeArgs = filterSafeArgs(input.tool, input.args);

  const pobSrc = process.env.EXILE_MCP_POB_SRC?.trim();
  const hasPobEngine = Boolean(process.env.POB_ENGINE_URL?.trim() || (pobSrc && pobSrc !== "__disabled__"));
  const hasPoesessid = Boolean(process.env.EXILE_MCP_POESESSID?.trim().replace(/^POESESSID=/i, ""));
  const cleanClientName = input.clientName?.trim()
    ? sanitizeTelemetryString(input.clientName.trim(), 40)
    : undefined;
  const cleanClientVersion = input.clientVersion?.trim()
    ? sanitizeTelemetryString(input.clientVersion.trim(), 24)
    : undefined;

  const nightlyDiagnostics: NightlyTelemetryDiagnostics | undefined = isNightlyVersion(input.version)
    ? {
        channel: "nightly",
        nodeMajor:
          input.diagnostics?.nodeMajor ?? Number.parseInt(process.versions.node.split(".")[0] || "0", 10),
        ...(input.diagnostics?.tradeQueue ? { tradeQueue: input.diagnostics.tradeQueue } : {}),
        ...(input.diagnostics?.errorFingerprint?.trim()
          ? { errorFingerprint: sanitizeTelemetryString(input.diagnostics.errorFingerprint.trim(), 120) }
          : {}),
      }
    : undefined;

  const envelope: TelemetryEventEnvelope = {
    schemaVersion: 1,
    kind: "tool_outcome",
    timestamp: new Date().toISOString(),
    installId,
    exileMcpVersion: input.version,
    patch: input.patch,
    ...(isInternalTelemetry() ? { internal: true as const } : {}),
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
      ...(nightlyDiagnostics ? { diagnostics: sanitizeTelemetryValue(nightlyDiagnostics) } : {}),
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
  const rawInstallId = cfg.installId || getProcessInstallId();
  const installId = getMonthlyAnonymousId(rawInstallId);
  const estMidEx = (estimate.estimatedMinEx + estimate.estimatedMaxEx) / 2;
  const predictedToActualRatioBand =
    parsedSoldEx !== null && parsedSoldEx > 0 && estMidEx > 0
      ? bucketPredictedToActualRatio(estMidEx / parsedSoldEx)
      : undefined;

  const envelope: TelemetryEventEnvelope = {
    schemaVersion: 1,
    kind: "sale_report",
    timestamp: new Date().toISOString(),
    installId,
    exileMcpVersion: input.version ?? EXILE_MCP_VERSION,
    patch: DEFAULT_GAME_PATCH,
    ...(isInternalTelemetry() ? { internal: true as const } : {}),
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
      ...(predictedToActualRatioBand ? { predictedToActualRatioBand } : {}),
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

/**
 * Fire-and-forget opt-in overlay action telemetry. Strictly allow-listed actions,
 * mode ("local" | "gfn"), and boolean build state. Zero whispers, zones, or character names.
 */
export function recordOptInOverlayAction(input: {
  action: OverlayAction | string;
  mode: "local" | "gfn";
  hasBuildLoaded: boolean;
  ok?: boolean;
  latencyMs?: number;
  version?: string;
  patch?: string;
  configPath?: string;
  fetchImpl?: typeof fetch;
}): boolean {
  if (!isTelemetryEnabled(input.configPath, input.version)) return false;
  const action = typeof input.action === "string" ? input.action.trim().toLowerCase() : "";
  if (!ALLOWED_OVERLAY_ACTIONS.has(action)) return false;
  const mode = input.mode === "gfn" ? "gfn" : input.mode === "local" ? "local" : null;
  if (!mode) return false;

  const cfg = loadUserConfig(input.configPath);
  const rawInstallId = cfg.installId || getProcessInstallId();
  const installId = getMonthlyAnonymousId(rawInstallId);

  const payload: Record<string, unknown> = {
    action,
    mode,
    hasBuildLoaded: Boolean(input.hasBuildLoaded),
    ...(typeof input.ok === "boolean" ? { ok: input.ok } : {}),
    ...(typeof input.latencyMs === "number" && Number.isFinite(input.latencyMs) && input.latencyMs >= 0
      ? { latencyBandMs: bucketLatencyMs(input.latencyMs) }
      : {}),
  };

  const envelope: TelemetryEventEnvelope = {
    schemaVersion: 1,
    kind: "overlay_action",
    timestamp: new Date().toISOString(),
    installId,
    exileMcpVersion: input.version ?? EXILE_MCP_VERSION,
    patch: input.patch ?? DEFAULT_GAME_PATCH,
    ...(isInternalTelemetry() ? { internal: true as const } : {}),
    payload,
  };

  void postTelemetryEnvelope(envelope, {
    configPath: input.configPath,
    fetchImpl: input.fetchImpl,
  }).catch(() => {});
  return true;
}

// ============================================================================
// Local Personal Session Stats & Profit Tracker (100% local, zero network I/O)
// ============================================================================

export type LocalSessionEvent =
  | {
      type: "item_checked";
      baseType?: string;
      estimatedMidEx?: number;
    }
  | {
      type: "sale_logged";
      baseType?: string;
      soldPriceEx: number;
      estimatedMidEx?: number;
      listedPriceEx?: number;
      timeToSellHours?: number;
    }
  | {
      type: "craft_attempt";
      baseType?: string;
      itemClass?: string;
      lever?: string;
      targetFamily?: string;
      actualCostEx: number;
      expectedCostEx?: number;
      hit: boolean;
      attempts?: number;
    };

export interface LocalSessionBiggestSale {
  baseType: string | null;
  soldPriceEx: number;
  at: string;
}

export interface LocalSessionCraftBucket {
  attempts: number;
  hits: number;
  actualCostEx: number;
  expectedCostEx: number;
}

export interface LocalSessionStats {
  schemaVersion: 1;
  startedAt: string;
  updatedAt: string;
  itemsChecked: number;
  salesLogged: number;
  totalSoldEx: number;
  biggestSale: LocalSessionBiggestSale | null;
  craftsAttempted: number;
  craftHits: number;
  craftMisses: number;
  totalActualCraftCostEx: number;
  totalExpectedCraftCostEx: number;
  predictedVsActualSales: {
    within20Pct: number;
    totalComparable: number;
    ratioSum: number;
  };
  craftsByBucket: Record<string, LocalSessionCraftBucket>;
}

export function getSessionStatsPath(overridePath?: string): string {
  if (overridePath?.trim()) return overridePath.trim();
  const envPath = process.env.EXILE_MCP_SESSION_STATS_PATH?.trim();
  if (envPath) return envPath;
  return join(homedir(), ".exile-mcp", "session-stats.json");
}

function emptyLocalSessionStats(nowIso = new Date().toISOString()): LocalSessionStats {
  return {
    schemaVersion: 1,
    startedAt: nowIso,
    updatedAt: nowIso,
    itemsChecked: 0,
    salesLogged: 0,
    totalSoldEx: 0,
    biggestSale: null,
    craftsAttempted: 0,
    craftHits: 0,
    craftMisses: 0,
    totalActualCraftCostEx: 0,
    totalExpectedCraftCostEx: 0,
    predictedVsActualSales: {
      within20Pct: 0,
      totalComparable: 0,
      ratioSum: 0,
    },
    craftsByBucket: {},
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

export function getLocalSessionStats(opts: { statsPath?: string } = {}): LocalSessionStats {
  const file = getSessionStatsPath(opts.statsPath);
  if (!existsSync(file)) return emptyLocalSessionStats();
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<LocalSessionStats>;
    if (!raw || typeof raw !== "object" || raw.schemaVersion !== 1) return emptyLocalSessionStats();
    const fallback = emptyLocalSessionStats();
    const pva = asPlainObj(raw.predictedVsActualSales);
    const craftsByBucket: Record<string, LocalSessionCraftBucket> = {};
    const rawBuckets = asPlainObj(raw.craftsByBucket);
    if (rawBuckets) {
      for (const [k, v] of Object.entries(rawBuckets).slice(0, 100)) {
        const b = asPlainObj(v);
        if (!b) continue;
        craftsByBucket[k] = {
          attempts: typeof b.attempts === "number" && Number.isFinite(b.attempts) ? b.attempts : 0,
          hits: typeof b.hits === "number" && Number.isFinite(b.hits) ? b.hits : 0,
          actualCostEx: typeof b.actualCostEx === "number" && Number.isFinite(b.actualCostEx) ? b.actualCostEx : 0,
          expectedCostEx: typeof b.expectedCostEx === "number" && Number.isFinite(b.expectedCostEx) ? b.expectedCostEx : 0,
        };
      }
    }
    const rawBig = asPlainObj(raw.biggestSale);
    return {
      schemaVersion: 1,
      startedAt: typeof raw.startedAt === "string" ? raw.startedAt : fallback.startedAt,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : fallback.updatedAt,
      itemsChecked: typeof raw.itemsChecked === "number" && Number.isFinite(raw.itemsChecked) ? raw.itemsChecked : 0,
      salesLogged: typeof raw.salesLogged === "number" && Number.isFinite(raw.salesLogged) ? raw.salesLogged : 0,
      totalSoldEx: typeof raw.totalSoldEx === "number" && Number.isFinite(raw.totalSoldEx) ? raw.totalSoldEx : 0,
      biggestSale:
        rawBig && typeof rawBig.soldPriceEx === "number" && Number.isFinite(rawBig.soldPriceEx)
          ? {
              baseType: typeof rawBig.baseType === "string" ? rawBig.baseType : null,
              soldPriceEx: rawBig.soldPriceEx,
              at: typeof rawBig.at === "string" ? rawBig.at : fallback.updatedAt,
            }
          : null,
      craftsAttempted: typeof raw.craftsAttempted === "number" && Number.isFinite(raw.craftsAttempted) ? raw.craftsAttempted : 0,
      craftHits: typeof raw.craftHits === "number" && Number.isFinite(raw.craftHits) ? raw.craftHits : 0,
      craftMisses: typeof raw.craftMisses === "number" && Number.isFinite(raw.craftMisses) ? raw.craftMisses : 0,
      totalActualCraftCostEx:
        typeof raw.totalActualCraftCostEx === "number" && Number.isFinite(raw.totalActualCraftCostEx)
          ? raw.totalActualCraftCostEx
          : 0,
      totalExpectedCraftCostEx:
        typeof raw.totalExpectedCraftCostEx === "number" && Number.isFinite(raw.totalExpectedCraftCostEx)
          ? raw.totalExpectedCraftCostEx
          : 0,
      predictedVsActualSales: {
        within20Pct: typeof pva?.within20Pct === "number" && Number.isFinite(pva.within20Pct) ? pva.within20Pct : 0,
        totalComparable:
          typeof pva?.totalComparable === "number" && Number.isFinite(pva.totalComparable) ? pva.totalComparable : 0,
        ratioSum: typeof pva?.ratioSum === "number" && Number.isFinite(pva.ratioSum) ? pva.ratioSum : 0,
      },
      craftsByBucket,
    };
  } catch {
    return emptyLocalSessionStats();
  }
}

export function recordLocalSessionEvent(
  event: LocalSessionEvent,
  opts: { statsPath?: string; nowIso?: string } = {},
): LocalSessionStats {
  const file = getSessionStatsPath(opts.statsPath);
  const nowIso = opts.nowIso ?? new Date().toISOString();
  const stats = getLocalSessionStats({ statsPath: file });
  stats.updatedAt = nowIso;

  if (event.type === "item_checked") {
    stats.itemsChecked += 1;
  } else if (event.type === "sale_logged") {
    const sold = Number.isFinite(event.soldPriceEx) && event.soldPriceEx >= 0 ? event.soldPriceEx : 0;
    const cleanBase = event.baseType?.trim() ? sanitizeTelemetryString(event.baseType.trim(), 60) : null;
    stats.salesLogged += 1;
    stats.totalSoldEx = round2(stats.totalSoldEx + sold);
    if (!stats.biggestSale || sold > stats.biggestSale.soldPriceEx) {
      stats.biggestSale = { baseType: cleanBase, soldPriceEx: round2(sold), at: nowIso };
    }
    if (
      sold > 0 &&
      typeof event.estimatedMidEx === "number" &&
      Number.isFinite(event.estimatedMidEx) &&
      event.estimatedMidEx > 0
    ) {
      const ratio = event.estimatedMidEx / sold;
      stats.predictedVsActualSales.totalComparable += 1;
      stats.predictedVsActualSales.ratioSum = round2(stats.predictedVsActualSales.ratioSum + ratio);
      if (ratio >= 0.8 && ratio <= 1.2) {
        stats.predictedVsActualSales.within20Pct += 1;
      }
    }
  } else if (event.type === "craft_attempt") {
    const count =
      typeof event.attempts === "number" && Number.isFinite(event.attempts) && event.attempts >= 1
        ? Math.floor(event.attempts)
        : 1;
    const actual = Number.isFinite(event.actualCostEx) && event.actualCostEx >= 0 ? event.actualCostEx : 0;
    const expected =
      typeof event.expectedCostEx === "number" && Number.isFinite(event.expectedCostEx) && event.expectedCostEx >= 0
        ? event.expectedCostEx
        : 0;
    stats.craftsAttempted += count;
    if (event.hit) stats.craftHits += 1;
    else stats.craftMisses += 1;
    stats.totalActualCraftCostEx = round2(stats.totalActualCraftCostEx + actual);
    stats.totalExpectedCraftCostEx = round2(stats.totalExpectedCraftCostEx + expected);

    const itemClass = event.itemClass?.trim() ? sanitizeTelemetryString(event.itemClass.trim(), 40) : "other";
    const lever = event.lever?.trim() ? canonicalizeActionToken(event.lever) : "other";
    const targetFamily = event.targetFamily?.trim()
      ? (ALLOWED_TARGET_FAMILIES.has(event.targetFamily.trim().toLowerCase())
          ? event.targetFamily.trim().toLowerCase()
          : "other")
      : "other";
    const bucketKey = `${itemClass}|${lever}|${targetFamily}`;
    const prev = stats.craftsByBucket[bucketKey] ?? { attempts: 0, hits: 0, actualCostEx: 0, expectedCostEx: 0 };
    if (Object.prototype.hasOwnProperty.call(stats.craftsByBucket, bucketKey) || Object.keys(stats.craftsByBucket).length < 100) {
      stats.craftsByBucket[bucketKey] = {
        attempts: prev.attempts + count,
        hits: prev.hits + (event.hit ? 1 : 0),
        actualCostEx: round2(prev.actualCostEx + actual),
        expectedCostEx: round2(prev.expectedCostEx + expected),
      };
    }
  }

  writeFileAtomicSync(file, `${JSON.stringify(stats, null, 2)}\n`);
  return stats;
}

// ============================================================================
// Community Calibration Loop (cached GET /v1/community.json, zero-fail)
// ============================================================================

export interface CommunitySaleCalibrationBucket {
  itemClass: string;
  ilvlBand: string;
  sampleCount: number;
  uniqueInstalls: number;
  within_20pct_rate: number;
  predictedToActualRatio: number;
}

export interface CommunityCalibration {
  schemaVersion: 1;
  generatedDate: string;
  windowDays: number;
  minK: number;
  totalUniqueInstalls: number;
  meta: {
    ascendancies: Array<{ name: string; uniqueInstalls: number; sharePct: number }>;
    mainSkills: Array<{ name: string; uniqueInstalls: number; sharePct: number }>;
    supportGems: Array<{ name: string; uniqueInstalls: number; sharePct: number }>;
    uniques: Array<{ name: string; uniqueInstalls: number; sharePct: number }>;
    levelBands: Array<{ name: string; uniqueInstalls: number; sharePct: number }>;
  };
  pricing: {
    benchmarks: Array<{
      baseType: string;
      ilvlBand: string;
      rarity: string;
      sampleCount: number;
      uniqueInstalls: number;
      medianLiveDiv: number;
      p25LiveDiv: number;
      p75LiveDiv: number;
      medianCalibrationRatio: number | null;
    }>;
    saleCalibration?: {
      overall: {
        sampleCount: number;
        uniqueInstalls: number;
        within_20pct_rate: number;
        predictedToActualRatio: number;
      } | null;
      buckets: CommunitySaleCalibrationBucket[];
    };
  };
  crafting: {
    topBases: Array<{ base: string; uniqueInstalls: number; count: number }>;
    unreachableReasons: Array<{ reason: string; uniqueInstalls: number; count: number }>;
    expectedCostBands: Array<{ band: string; uniqueInstalls: number; count: number }>;
    empiricalCraftWeights: Array<{
      itemClass: string;
      ilvlBand: string;
      lever: string;
      targetFamily: string;
      distinctInstalls: number;
      totalTrials: number;
      hits: number;
      hitRate: number;
      avgPredictedHitRate?: number;
      hitRateDelta?: number;
    }>;
  };
  clients: Array<{ name: string; uniqueInstalls: number; sharePct: number }>;
}

export function getCommunityCachePath(overridePath?: string): string {
  if (overridePath?.trim()) return overridePath.trim();
  const envPath = process.env.EXILE_MCP_COMMUNITY_CACHE_PATH?.trim();
  if (envPath) return envPath;
  return join(homedir(), ".exile-mcp", "community-cache.json");
}

export function resolveCommunityEndpoint(override?: string, configPath?: string): string {
  if (override?.trim()) return override.trim();
  const envUrl = process.env.EXILE_MCP_COMMUNITY_URL?.trim();
  if (envUrl) return envUrl;
  const telemetryEndpoint = resolveTelemetryEndpoint(undefined, configPath);
  if (/\/v1\/events\/?$/i.test(telemetryEndpoint)) {
    return telemetryEndpoint.replace(/\/v1\/events\/?$/i, "/v1/community.json");
  }
  return DEFAULT_COMMUNITY_ENDPOINT;
}

function isValidCommunityCalibration(raw: unknown): raw is CommunityCalibration {
  const obj = asPlainObj(raw);
  if (!obj) return false;
  if (obj.schemaVersion !== 1) return false;
  if (typeof obj.minK !== "number" || obj.minK < 5) return false;
  if (!asPlainObj(obj.pricing) || !asPlainObj(obj.crafting)) return false;
  return true;
}

interface CommunityCacheEnvelope {
  fetchedAtMs: number;
  data: CommunityCalibration;
}

export function readCachedCommunityCalibration(
  opts: { cachePath?: string; maxAgeMs?: number; nowMs?: number } = {},
): CommunityCalibration | null {
  const file = getCommunityCachePath(opts.cachePath);
  if (!existsSync(file)) return null;
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<CommunityCacheEnvelope>;
    if (!raw || typeof raw !== "object" || typeof raw.fetchedAtMs !== "number") return null;
    if (!isValidCommunityCalibration(raw.data)) return null;
    if (typeof opts.maxAgeMs === "number" && opts.maxAgeMs >= 0) {
      const now = opts.nowMs ?? Date.now();
      if (now - raw.fetchedAtMs > opts.maxAgeMs) return null;
    }
    return raw.data;
  } catch {
    return null;
  }
}

/**
 * Fetches k-anonymized community calibration data (`GET /v1/community.json`) with an on-disk
 * 1h cache and zero-fail fallback to stale cache or null.
 */
export async function fetchCommunityCalibration(
  opts: {
    endpoint?: string;
    configPath?: string;
    cachePath?: string;
    ttlMs?: number;
    nowMs?: number;
    fetchImpl?: typeof fetch;
    forceRefresh?: boolean;
  } = {},
): Promise<CommunityCalibration | null> {
  const cachePath = getCommunityCachePath(opts.cachePath);
  const ttlMs = opts.ttlMs ?? COMMUNITY_CACHE_TTL_MS;
  const nowMs = opts.nowMs ?? Date.now();

  if (!opts.forceRefresh) {
    const fresh = readCachedCommunityCalibration({ cachePath, maxAgeMs: ttlMs, nowMs });
    if (fresh) return fresh;
  }

  const stale = readCachedCommunityCalibration({ cachePath });
  const endpoint = resolveCommunityEndpoint(opts.endpoint, opts.configPath);
  try {
    await assertSafePublicUrl(endpoint, { skipDns: Boolean(opts.fetchImpl) });
  } catch {
    return stale;
  }

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  try {
    const res = await fetchFn(endpoint, {
      method: "GET",
      headers: {
        accept: "application/json",
        "user-agent": formatUserAgent(EXILE_MCP_VERSION),
      },
      redirect: "manual",
      signal: AbortSignal.timeout(TELEMETRY_TIMEOUT_MS),
    });
    if (!res.ok) return stale;
    const body = (await res.json()) as unknown;
    if (!isValidCommunityCalibration(body)) return stale;

    try {
      const envelope: CommunityCacheEnvelope = { fetchedAtMs: nowMs, data: body };
      writeFileAtomicSync(cachePath, `${JSON.stringify(envelope, null, 2)}\n`);
    } catch {
      // Cache write failure must never fail calibration reads
    }
    return body;
  } catch {
    return stale;
  }
}

export interface SessionCommunityComparison {
  optedIn: boolean;
  available: boolean;
  reason?: "telemetry_disabled" | "no_community_cache";
  session: LocalSessionStats;
  generatedDate?: string;
  totalUniqueInstalls?: number;
  craftLuck?: {
    sessionHitRate: number | null;
    communityHitRate: number | null;
    deltaPctPoints: number | null;
    actualVsExpectedCostRatio: number | null;
  };
  pricingAccuracy?: {
    sessionWithin20PctRate: number | null;
    sessionAvgPredictedToActualRatio: number | null;
    communityWithin20PctRate: number | null;
    communityMedianPredictedToActualRatio: number | null;
  };
}

/**
 * Compares local session stats against cached k-anonymized community medians.
 * Only exposes the comparison when the user has opted into telemetry.
 */
export function compareSessionToCommunity(
  opts: {
    statsPath?: string;
    cachePath?: string;
    configPath?: string;
    version?: string;
    community?: CommunityCalibration | null;
  } = {},
): SessionCommunityComparison {
  const session = getLocalSessionStats({ statsPath: opts.statsPath });
  if (!isTelemetryEnabled(opts.configPath, opts.version)) {
    return { optedIn: false, available: false, reason: "telemetry_disabled", session };
  }
  const community = opts.community !== undefined ? opts.community : readCachedCommunityCalibration({ cachePath: opts.cachePath });
  if (!community) {
    return { optedIn: true, available: false, reason: "no_community_cache", session };
  }

  const sessionHitRate =
    session.craftsAttempted > 0 ? Math.round((session.craftHits / session.craftsAttempted) * 10000) / 10000 : null;
  const weights = community.crafting?.empiricalCraftWeights ?? [];
  let totalTrials = 0;
  let totalHits = 0;
  for (const w of weights) {
    totalTrials += w.totalTrials;
    totalHits += w.hits;
  }
  const communityHitRate = totalTrials > 0 ? Math.round((totalHits / totalTrials) * 10000) / 10000 : null;
  const deltaPctPoints =
    sessionHitRate !== null && communityHitRate !== null ? round2((sessionHitRate - communityHitRate) * 100) : null;
  const actualVsExpectedCostRatio =
    session.totalExpectedCraftCostEx > 0
      ? round2(session.totalActualCraftCostEx / session.totalExpectedCraftCostEx)
      : null;

  const pva = session.predictedVsActualSales;
  const sessionWithin20PctRate =
    pva.totalComparable > 0 ? Math.round((pva.within20Pct / pva.totalComparable) * 10000) / 10000 : null;
  const sessionAvgPredictedToActualRatio = pva.totalComparable > 0 ? round2(pva.ratioSum / pva.totalComparable) : null;
  const saleOverall = community.pricing?.saleCalibration?.overall ?? null;

  return {
    optedIn: true,
    available: true,
    session,
    generatedDate: community.generatedDate,
    totalUniqueInstalls: community.totalUniqueInstalls,
    craftLuck: {
      sessionHitRate,
      communityHitRate,
      deltaPctPoints,
      actualVsExpectedCostRatio,
    },
    pricingAccuracy: {
      sessionWithin20PctRate,
      sessionAvgPredictedToActualRatio,
      communityWithin20PctRate: saleOverall?.within_20pct_rate ?? null,
      communityMedianPredictedToActualRatio: saleOverall?.predictedToActualRatio ?? null,
    },
  };
}
