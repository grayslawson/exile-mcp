import { createHash, randomUUID } from "node:crypto";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parsePoe2Item } from "../crafting/parser.js";
import { isFlavourProseLine, isKnownModWording } from "../crafting/mod-wordings.js";
import { resolveBundledModPool } from "../data/pools.js";
import { normalizePriceSource, normalizePricingMethod, priceSourceForMethod, pricePoe2Item, type LeaguePricingStage } from "../economy/pricing.js";
import { assertSafePublicUrl } from "../meta/creators.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import { formatUserAgent } from "../net/userAgent.js";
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
    // Redact poe.ninja and mobalytics URLs
    .replace(/https?:\/\/(?:[A-Za-z0-9-]+\.)?(?:poe\.ninja|mobalytics\.gg)(?:\/[^\s"'`<>]*)?/gi, "[redacted-url]")
    // Redact raw PoB export codes if embedded in free-text
    .replace(/\beNrt[A-Za-z0-9_+/-]{24,}={0,2}\b/g, "[redacted-pob-code]")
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
      if (
        k !== "actionToken" &&
        /token|secret|password|cookie|poesessid|authorization|email|account|character|seller|whisper|pob_url|ninja_url|item_text|filter_text|weighted_stats|any_stats|exclude_stats|customPath|dataPath|cache_dir|transcript_dir|filePath|file_path|pobCode|pob_code|raw_item|ip_address|client_ip|build_json|zip_base64/i.test(
          k,
        )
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

function normalizeUnknownModTemplate(raw: string): string | null {
  const sanitized = sanitizeTelemetryString(raw, 200);
  if (!sanitized || sanitized.includes("[redacted-")) return null;
  const templated = sanitized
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
    // Flavour/lore lines and known real 1.0 wordings are not unknown mod templates.
    if (isKnownModWording(tmpl) || isFlavourProseLine(tmpl)) continue;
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

function canonicalizeActionToken(rawAction: string): string {
  const clean = rawAction.trim().toLowerCase();
  if (!clean) return "other_unrecognized";
  if (CANONICAL_ACTION_TOKENS.has(clean)) return clean;
  for (const [re, token] of STEP_ACTION_LEVER_RULES) {
    if (re.test(rawAction)) return token;
  }
  if (/\bomen\s+of\s+light\b/i.test(rawAction)) return "omen_light";
  if (/\bomen\s+of\s+sanctif/i.test(rawAction)) return "omen_sanctification";
  if (/\babyssal\s+echoes\b/i.test(rawAction)) return "abyssal_echoes";
  if (/\balloy\b/i.test(rawAction)) return "alloy";
  if (/\bliquid\b/i.test(rawAction)) return "liquid";
  if (/\bflux\b/i.test(rawAction)) return "flux";
  if (/\bhinekora|\block\b/i.test(rawAction)) return "lock";
  if (/\breforg/i.test(rawAction)) return "reforge";
  if (/\bessence\b/i.test(rawAction)) return "essence";
  if (/\bexalted?\s+orb\b|\bexalt\b/i.test(rawAction)) return "exalt";
  if (/\bchaos\s+orb\b|\bchaos\b/i.test(rawAction)) return "chaos";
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
const ALLOWED_COST_BANDS = new Set(["unreachable", "<50ex", "50-250ex", "250ex-1div", "1-5div", "5-25div", "25div+"]);
const ALLOWED_ILVL_BANDS = new Set(["<65", "65-74", "75-80", "81-82", "83+"]);
const ALLOWED_ATTEMPTS_BANDS = new Set(["1", "2-5", "6-15", "16-50", "51+"]);
const ALLOWED_RATIO_BANDS = new Set(["<0.5x", "0.5-0.8x", "0.8-1.2x", "1.2-2x", ">2x"]);
const ALLOWED_LATENCY_BANDS = new Set(["<100ms", "100-500ms", "500-2000ms", "2000ms+"]);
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
  } else if (
    tool.startsWith("poe2_pob_") ||
    tool === "poe2_whatif" ||
    tool === "poe2_jewel_recommend" ||
    tool === "poe2_rune_compare" ||
    tool === "poe2_upgrade_efficiency"
  ) {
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
  const rawInstallId = cfg.installId || randomUUID();
  const installId = getMonthlyAnonymousId(rawInstallId);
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
    "url",
    "pob_url",
    "ninja_url",
    "query",
    "stats",
    "weighted_stats",
    "any_stats",
    "exclude_stats",
    "account",
    "character",
    "seller",
    "whisper",
    "item_text",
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
  const rawInstallId = cfg.installId || randomUUID();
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
    patch: "1.0.0c",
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
