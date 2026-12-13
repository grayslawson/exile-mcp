import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parsePoe2Item } from "../crafting/parser.js";
import { resolveBundledModPool } from "../data/pools.js";
import { pricePoe2Item, type LeaguePricingStage } from "../economy/pricing.js";
import { assertSafePublicUrl } from "../meta/creators.js";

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

export function loadUserConfig(configPath?: string): ExileMcpUserConfig {
  const file = getUserConfigPath(configPath);
  if (!existsSync(file)) {
    return { telemetryEnabled: false, telemetryPrompted: false };
  }
  try {
    const raw = JSON.parse(readFileSync(file, "utf8")) as Partial<ExileMcpUserConfig>;
    return {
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
  } catch {
    return { telemetryEnabled: false, telemetryPrompted: false };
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
  return file;
}

export function isTelemetryEnabled(configPath?: string): boolean {
  const envRaw = process.env.EXILE_MCP_TELEMETRY?.trim().toLowerCase();
  if (envRaw === "0" || envRaw === "false" || envRaw === "off" || envRaw === "no") return false;
  if (envRaw === "1" || envRaw === "true" || envRaw === "on" || envRaw === "yes") return true;
  if (process.env.DO_NOT_TRACK === "1") return false;
  return loadUserConfig(configPath).telemetryEnabled === true;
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
    // Redact emails
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[redacted-email]")
    // Redact Bearer/auth tokens
    .replace(/\b(?:Bearer\s+|token=|api[_-]?key=)[A-Za-z0-9._~+/-]{8,}/gi, "[redacted-token]")
    // Redact Unix & Windows home paths
    .replace(/(?:\/(?:home|Users)\/[^\s"'`<>]+)|(?:[A-Za-z]:\\Users\\[^\s"'`<>]+)/g, "[redacted-path]")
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
      if (/token|secret|password|cookie|authorization|email|account|character|customPath|dataPath/i.test(k)) {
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

const TELEMETRY_SAFE_TOOLS = new Set([
  "poe2_craft_odds",
  "poe2_craft_sweetspot",
  "poe2_craft_plan",
  "poe2_craft_next",
  "poe2_price_item",
  "poe2_regex",
  "poe2_commander_plan",
  "poe2_pob_audit",
  "poe2_pob_tree",
  "poe2_pob_supports",
]);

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
  summary?: Record<string, unknown>;
  configPath?: string;
  fetchImpl?: typeof fetch;
}): void {
  if (!TELEMETRY_SAFE_TOOLS.has(input.tool)) return;
  if (!isTelemetryEnabled(input.configPath)) return;

  const cfg = loadUserConfig(input.configPath);
  const installId = cfg.installId || randomUUID();
  // Never transmit raw PoB codes or custom URLs in automatic tool_outcome events
  const safeArgs = { ...input.args };
  if ("code_or_xml" in safeArgs) safeArgs.code_or_xml = "[omitted-pob-code]";
  if ("code_or_url" in safeArgs) safeArgs.code_or_url = "[omitted-pob-code]";
  if ("code_a" in safeArgs) safeArgs.code_a = "[omitted-pob-code]";
  if ("code_b" in safeArgs) safeArgs.code_b = "[omitted-pob-code]";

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
      ...(input.summary ? { summary: sanitizeTelemetryValue(input.summary) } : {}),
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
    exileMcpVersion: input.version ?? "0.1.0-alpha.7",
    patch: "1.0.0",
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
