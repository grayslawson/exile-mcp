import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NoEngineError, runWhatIf } from "../character/whatif.js";
import { adviseMidCraft, type ClassifiedModEntry, type MidCraftResultWithClassifiedMods } from "../crafting/midcraft.js";
import { MAX_ITEM_TEXT_BYTES, parsePoe2Item, type ParsedPoe2ItemWithCatalyst } from "../crafting/parser.js";
import { resolveBundledModPool } from "../data/pools.js";
import { loadLiveCalibrationProfile, recordLiveCalibrationObservation } from "../economy/calibration.js";
import { priceItemWithComps, type CompPriceResult } from "../economy/compPricing.js";
import { isTabletItem, isWaystoneItem } from "../economy/endgamePricing.js";
import { pricePoe2Item, type LeaguePricingStage, type PricingCalibrationProfile, type ZeroCompPriceEstimate } from "../economy/pricing.js";
import { EXILE_MCP_VERSION } from "../version.js";
import { readCachedUpdateCheck } from "../mcp/upgrade.js";
import { lruGet, lruSet } from "../net/httpLimits.js";
import { engineStatus } from "../pob/engine.js";
import { listLocalPobBuilds, readLocalPobBuild, type LocalPobBuildEntry } from "../pob/localDiscovery.js";
import { simulateMapClear, type MapClearResult } from "../pob/mapClear.js";
import { parsePobBuild, type ParsedPobBuild } from "../pob/parser.js";
import { fetchExchangeRates, type ExchangeRates } from "../trade/exchange.js";
import { fetchTrade2Leagues } from "../trade/leagues.js";
import { DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import type { ModPoolSpec } from "../types.js";
import { AiAdvisor, type AiAdvisorConfig, type AiVerdict, type McpSamplingBridgeFn } from "./aiAdvisor.js";
import {
  applyClientLogEvent,
  createClientLogTailer,
  createInitialClientLogState,
  findExistingClientLogPath,
  getDefaultClientLogPaths,
  type ClientLogEvent,
  type ClientLogState,
  type ClientLogTailer,
} from "./clientLog.js";
import { StashWatcher, type StashSnapshotStatus } from "./stashWatcher.js";
import {
  evaluateTabletTab,
  fetchOAuthStashTabTablets,
  fetchPublicStashTabTablets,
  readTabletTabConfig,
  readTabletTabSnapshot,
  TABLET_TAB_CALIBRATION_PRESETS,
  writeTabletTabConfig,
  writeTabletTabSnapshot,
  type TabletGridCell,
  type TabletTabConfig,
  type TabletTabSnapshot,
} from "./tabletTab.js";

export const DEFAULT_OVERLAY_HOST = "127.0.0.1";
export const DEFAULT_OVERLAY_PORT = 4320;
export const MAX_OVERLAY_BODY_BYTES = 64 * 1024; // 64 KiB cap

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const EXCHANGE_RATE_CACHE_TTL_MS = 5 * 60_000;
const NEGATIVE_RATE_CACHE_TTL_MS = 45_000;
const MAX_RATES_CACHE_ENTRIES = 32;
const LOCAL_BUILDS_CACHE_TTL_MS = 30_000;
const MAX_POB_COMPARE_CACHE_ENTRIES = 64;
const MAX_SESSION_REPORTS = 200;
const MARK_EQUIPPED_TTL_MS = 15 * 60_000;

export type OverlayInspectSource = "clipboard" | "manual" | "ocr";

export interface OverlayPreferences {
  autoCompareClipboard?: boolean;
  autoHideOutsidePoe2?: boolean;
  opacity?: number;
  [key: string]: unknown;
}

export interface LastInspectionMeta {
  inspectedAtMs: number;
  buildPath: string | null;
  slot: string | null;
  applied: boolean;
}

interface PersistedOverlaySession {
  version: 1;
  sessionReports: SessionReportEntry[];
  preferences: OverlayPreferences;
}

function sanitizePersistedPreferences(raw: unknown): OverlayPreferences {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: OverlayPreferences = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === "click_through" || k === "clickThrough") continue;
    if (k === "opacity") {
      if (typeof v === "number" && Number.isFinite(v)) {
        out.opacity = Math.max(0.35, Math.min(1.0, v));
      }
      continue;
    }
    out[k] = v;
  }
  return out;
}

function loadPersistedSession(persistPath: string | null): PersistedOverlaySession {
  if (!persistPath) return { version: 1, sessionReports: [], preferences: {} };
  try {
    if (!existsSync(persistPath)) return { version: 1, sessionReports: [], preferences: {} };
    const parsed = JSON.parse(readFileSync(persistPath, "utf8")) as Record<string, unknown>;
    const reports = Array.isArray(parsed.sessionReports)
      ? (parsed.sessionReports.filter(
          (e): e is SessionReportEntry => Boolean(e && typeof e === "object" && "type" in e),
        ).slice(0, MAX_SESSION_REPORTS))
      : [];
    const preferences = sanitizePersistedPreferences(parsed.preferences);
    return { version: 1, sessionReports: reports, preferences };
  } catch {
    return { version: 1, sessionReports: [], preferences: {} };
  }
}

function savePersistedSessionAtomic(
  persistPath: string | null,
  sessionReports: SessionReportEntry[],
  preferences: OverlayPreferences,
): void {
  if (!persistPath) return;
  const tmpPath = `${persistPath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    mkdirSync(dirname(persistPath), { recursive: true });
    const payload: PersistedOverlaySession = {
      version: 1,
      sessionReports: sessionReports.slice(0, MAX_SESSION_REPORTS),
      preferences: sanitizePersistedPreferences(preferences),
    };
    writeFileSync(tmpPath, JSON.stringify(payload, null, 2), "utf8");
    renameSync(tmpPath, persistPath);
  } catch {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup error
    }
  }
}

export interface SessionReportEntry {
  id: string;
  type: "sale" | "craft" | "equip";
  timestamp: string;
  outcome?: "hit" | "missed";
  soldForText?: string;
  soldDiv?: number | null;
  soldEx?: number | null;
  soldChaos?: number | null;
  slot?: string | null;
  itemName?: string | null;
  baseType?: string | null;
  itemClass?: string | null;
  ilvl?: number | null;
  note?: string | null;
  calibrated?: boolean;
}

export interface OverlayServerOptions {
  port?: number;
  host?: string;
  clientLogPath?: string | null;
  buildPath?: string;
  htmlPath?: string;
  league?: string;
  leagueStage?: LeaguePricingStage;
  pollIntervalMs?: number;
  watchClientLog?: boolean;
  /** `local` (default): loopback only. `gfn`: GeForce NOW Steam-Overlay browser via tunnel; token auth required. */
  mode?: "local" | "gfn";
  /** Shared secret. In `gfn` mode a 32-byte hex token is generated when omitted. */
  authToken?: string;
  /** Optional MCP Sampling callback bridge for the AI advisor sidecar. */
  samplingBridge?: McpSamplingBridgeFn;
  /** Optional pre-configured AI advisor instance (useful for testing). */
  aiAdvisor?: AiAdvisor;
  /** Optional pre-configured stash watcher instance (useful for testing). */
  stashWatcher?: StashWatcher;
  /** Optional custom exchange-rate loader (defaults to live Trade2 Currency Exchange outside Vitest). */
  fetchExchangeRatesFn?: (league: string) => Promise<ExchangeRates>;
  /** Optional atomic JSON path for persisting sessionReports and overlay preferences (never click_through). Defaults to `~/.exile-mcp/overlay-session.json` outside Vitest. */
  sessionPersistPath?: string | null;
  /** Optional override for `apps/overlay/tablet-grid.html`. */
  tabletGridHtmlPath?: string;
  /** Optional override for persisted tablet tab snapshot JSON path. */
  tabletSnapshotPath?: string;
  /** Optional override for persisted tablet tab config JSON path. */
  tabletConfigPath?: string;
  /** Optional custom fetch implementation for tablet tab API calls (testing). */
  tabletFetchImpl?: typeof fetch;
  /** Optional custom league list loader (defaults to live Trade2 `/api/trade2/data/leagues` outside Vitest). */
  fetchLeaguesFn?: () => Promise<Array<{ id: string; text?: string }>>;
}

export interface OverlaySlotsSummary {
  openPrefixes: number;
  openSuffixes: number;
  rareOpenPrefixes: number;
  rareOpenSuffixes: number;
  usedPrefixes: number;
  usedSuffixes: number;
  maxPrefixes: number;
  maxSuffixes: number;
  classifiedMods: Array<ClassifiedModEntry | {
    line: string;
    side: "prefix" | "suffix" | null;
    tier: number | null;
    ilvl: number | null;
    is_keeper: boolean;
    fractured: boolean;
    desecrated: boolean;
  }>;
  whittlingTarget: { line: string; ilvl: number; side: "prefix" | "suffix"; is_keeper: boolean } | null;
}

export interface OverlayRingComparisonSlot {
  slot: "Ring 1" | "Ring 2";
  equippedItem: { name: string; base: string; rarity: string } | null;
  dpsPct: number | null;
  ehpPct: number | null;
  available: boolean;
  note?: string;
}

export interface OverlayPobCompareResult {
  available: boolean;
  mode: string;
  slot: string | null;
  buildName: string;
  equippedItem: { name: string; base: string; rarity: string } | null;
  dps?: {
    mainSkill: string | null;
    before: number | null;
    after: number | null;
    delta: number | null;
    pct: number | null;
  };
  ehp?: {
    before: number | null;
    after: number | null;
    delta: number | null;
    pct: number | null;
  };
  life?: {
    before: number | null;
    after: number | null;
    delta: number | null;
    pct: number | null;
  };
  energyShield?: {
    before: number | null;
    after: number | null;
    delta: number | null;
    pct: number | null;
  };
  ringComparison?: {
    ring1: OverlayRingComparisonSlot;
    ring2: OverlayRingComparisonSlot;
    recommendedSlot: "Ring 1" | "Ring 2";
  };
  warnings?: string[];
  note?: string;
}

export interface OverlayInspectRequest {
  rawText: string;
  targets?: string[];
  slot?: string;
  liveComps?: boolean;
  league?: string;
  leagueStage?: LeaguePricingStage;
  buildPath?: string;
  broadcast?: boolean;
  source?: OverlayInspectSource;
  progressive?: boolean;
}

export interface OverlayInspectPendingFlags {
  pob: boolean;
  liveComps: boolean;
  ai: boolean;
}

export interface OverlayInspectResponse {
  ok: true;
  inspectedAt: string;
  source: OverlayInspectSource;
  inspectionId?: string;
  stage?: "local" | "enriched";
  pending?: OverlayInspectPendingFlags;
  item: ParsedPoe2ItemWithCatalyst;
  isTablet: boolean;
  isWaystone: boolean;
  resolvedPool: string | null;
  slots: OverlaySlotsSummary;
  price: ZeroCompPriceEstimate;
  liveComps?: CompPriceResult | null;
  midcraft: MidCraftResultWithClassifiedMods | null;
  pobCompare: OverlayPobCompareResult | null;
  mapClear: MapClearResult | null;
  exchangeRates?: Pick<ExchangeRates, "chaosPerDivine" | "chaosPerExalted" | "exaltedPerDivine" | "source"> | null;
  aiAdvice?: AiVerdict | null;
  warnings: string[];
}

export interface LoadedOverlayBuild {
  name: string;
  path: string;
  xml: string;
  parsed: ParsedPobBuild;
  autoMatched?: boolean;
}

export interface RunningOverlayServer {
  server: http.Server;
  host: string;
  port: number;
  url: string;
  mode: "local" | "gfn";
  /** Only set when a token is configured. Print locally only; never send to telemetry. */
  authToken?: string;
  /** Tokenized URL to pin in the Steam Overlay browser (gfn mode). */
  accessUrl?: string;
  close(): Promise<void>;
}

class BodyTooLargeError extends Error {
  constructor() {
    super(`Request body exceeds ${MAX_OVERLAY_BODY_BYTES} byte limit (64 KB)`);
    this.name = "BodyTooLargeError";
  }
}

class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadRequestError";
  }
}

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_HOSTS.has(host.trim().toLowerCase());
}

function assertLoopbackHost(host: string): string {
  const normalized = host.trim();
  if (!isLoopbackHost(normalized)) {
    throw new Error(
      `Refusing to bind overlay server on non-loopback host "${normalized}". Only loopback hosts (127.0.0.1, localhost, ::1) are allowed.`,
    );
  }
  return normalized;
}

function assertAllowedHost(host: string, mode: "local" | "gfn", authToken: string | undefined): string {
  const normalized = host.trim();
  if (mode === "gfn" && authToken && authToken.length > 0) return normalized;
  return assertLoopbackHost(normalized);
}

function tokenMatches(expected: string, provided: string | null | undefined): boolean {
  if (!provided) return false;
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(provided, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function extractToken(req: IncomingMessage, urlObj: URL): string | null {
  const header = req.headers.authorization;
  if (typeof header === "string") {
    const m = /^Bearer\s+(.+)$/i.exec(header.trim());
    if (m) return m[1]!.trim();
  }
  return urlObj.searchParams.get("token");
}

function resolveHtmlPath(explicitPath?: string): string {
  if (explicitPath?.trim()) return explicitPath.trim();
  const candidates = [
    fileURLToPath(new URL("../../apps/overlay/index.html", import.meta.url)),
    resolve(process.cwd(), "apps/overlay/index.html"),
  ];

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0]!;
}

function resolveTabletGridHtmlPath(explicitPath?: string): string {
  if (explicitPath?.trim()) return explicitPath.trim();
  const candidates = [
    fileURLToPath(new URL("../../apps/overlay/tablet-grid.html", import.meta.url)),
    resolve(process.cwd(), "apps/overlay/tablet-grid.html"),
  ];

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return candidates[0]!;
}

function mergeTabletTabConfig(base: TabletTabConfig, patch: Record<string, unknown>): TabletTabConfig {
  const next: TabletTabConfig = {
    ...base,
    calibration: { ...base.calibration },
  };
  if (patch.source === "trade2_public" || patch.source === "oauth_stash") next.source = patch.source;
  if (typeof patch.league === "string" && patch.league.trim()) next.league = patch.league.trim().slice(0, 80);
  if (typeof patch.accountName === "string") next.accountName = patch.accountName.trim().slice(0, 80);
  if (typeof patch.tabName === "string" && patch.tabName.trim()) next.tabName = patch.tabName.trim().slice(0, 80);
  if (typeof patch.tabId === "string") next.tabId = patch.tabId.trim().slice(0, 120) || undefined;
  if (typeof patch.isQuad === "boolean") next.isQuad = patch.isQuad;
  if (typeof patch.includePriced === "boolean") next.includePriced = patch.includePriced;
  const clampNum = (v: unknown, min: number, max: number, fallback: number) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
  if ("sellThresholdEx" in patch) next.sellThresholdEx = clampNum(patch.sellThresholdEx, 1, 10000, next.sellThresholdEx);
  if ("alchCostEx" in patch) next.alchCostEx = clampNum(patch.alchCostEx, 0, 1000, next.alchCostEx);
  if ("regalCostEx" in patch) next.regalCostEx = clampNum(patch.regalCostEx, 0, 1000, next.regalCostEx);
  if ("exaltCostEx" in patch) next.exaltCostEx = clampNum(patch.exaltCostEx, 0, 1000, next.exaltCostEx);
  if ("minUsesForCraft" in patch) next.minUsesForCraft = Math.round(clampNum(patch.minUsesForCraft, 0, 20, next.minUsesForCraft));
  if ("divineInExalted" in patch) next.divineInExalted = clampNum(patch.divineInExalted, 1, 10000, next.divineInExalted);
  if ("chaosPerDivine" in patch) next.chaosPerDivine = clampNum(patch.chaosPerDivine, 1, 10000, next.chaosPerDivine);
  if (patch.calibration && typeof patch.calibration === "object" && !Array.isArray(patch.calibration)) {
    const cal = patch.calibration as Record<string, unknown>;
    const presetRaw = typeof cal.preset === "string" ? cal.preset : "";
    if (
      presetRaw === "normal_folder" ||
      presetRaw === "normal_plain" ||
      presetRaw === "quad_folder" ||
      presetRaw === "quad_plain"
    ) {
      next.calibration = { ...TABLET_TAB_CALIBRATION_PRESETS[presetRaw] };
    } else if (presetRaw === "custom") {
      next.calibration.preset = "custom";
    }
    if ("leftPct" in cal) next.calibration.leftPct = clampNum(cal.leftPct, 0, 80, next.calibration.leftPct);
    if ("topPct" in cal) next.calibration.topPct = clampNum(cal.topPct, 0, 80, next.calibration.topPct);
    if ("cellPct" in cal) next.calibration.cellPct = clampNum(cal.cellPct, 0.5, 15, next.calibration.cellPct);
  }
  return next;
}

function setSecurityHeaders(req: IncomingMessage, res: ServerResponse): void {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Cache-Control", "no-store");
  const origin = req.headers.origin;
  if (typeof origin === "string" && /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }
}

class UnsupportedMediaTypeError extends Error {
  constructor(message = "Content-Type must be application/json") {
    super(message);
  }
}

function isLoopbackOriginHeader(origin: string): boolean {
  try {
    const u = new URL(origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return LOOPBACK_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function isSameHostOriginHeader(origin: string, hostHeader: string | undefined): boolean {
  if (!hostHeader || !hostHeader.trim()) return false;
  try {
    const u = new URL(origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return u.host.toLowerCase() === hostHeader.trim().toLowerCase();
  } catch {
    return false;
  }
}

function assertJsonContentType(req: IncomingMessage): void {
  const ct = req.headers["content-type"];
  if (typeof ct !== "string" || !/^application\/json(?:\s*;|$)/i.test(ct.trim())) {
    throw new UnsupportedMediaTypeError("Content-Type must be application/json");
  }
}

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  setSecurityHeaders(req, res);
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body, "utf8"),
  });
  res.end(body);
}

function readJsonBodyWithCap(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolvePromise, rejectPromise) => {
    const contentLengthHeader = req.headers["content-length"];
    if (typeof contentLengthHeader === "string") {
      const declared = Number(contentLengthHeader);
      if (Number.isFinite(declared) && declared > MAX_OVERLAY_BODY_BYTES) {
        req.resume();
        rejectPromise(new BodyTooLargeError());
        return;
      }
    }

    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      rejectPromise(err);
    };

    req.on("data", (chunk: Buffer | string) => {
      if (settled) return;
      const buf = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
      totalBytes += buf.length;
      if (totalBytes > MAX_OVERLAY_BODY_BYTES) {
        req.pause();
        fail(new BodyTooLargeError());
        return;
      }
      chunks.push(buf);
    });

    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks, totalBytes).toString("utf8").trim();
      if (!raw) {
        rejectPromise(new BadRequestError("Request body must not be empty"));
        return;
      }
      try {
        resolvePromise(JSON.parse(raw));
      } catch {
        rejectPromise(new BadRequestError("Invalid JSON request body"));
      }
    });

    req.on("error", (err) => {
      fail(err instanceof Error ? err : new Error(String(err)));
    });
  });
}

function loadBuildFromPath(
  buildPath: string,
  autoMatched = false,
  restrictToBuildsDirs = false,
): LoadedOverlayBuild {
  const loaded = readLocalPobBuild(
    buildPath,
    restrictToBuildsDirs ? { restrictToBuildsDirs: true } : undefined,
  );
  const parsed = parsePobBuild(loaded.xml);
  return {
    name: loaded.name || basename(loaded.path),
    path: loaded.path,
    xml: loaded.xml,
    parsed,
    ...(autoMatched ? { autoMatched: true } : {}),
  };
}

/**
 * Attempts to auto-match a local PoB2 build `.xml` from `Client.txt` character name, ascendancy, and level.
 * Purely read-only lookup; returns `null` when no strong match exists.
 */
export function matchLocalBuildForCharacter(
  character: string | null,
  ascendancy: string | null,
  level: number | null,
  builds?: LocalPobBuildEntry[],
): LoadedOverlayBuild | null {
  if (!character || !character.trim()) return null;
  let candidates: LocalPobBuildEntry[];
  try {
    candidates = builds ?? listLocalPobBuilds().slice(0, 30);
  } catch {
    return null;
  }
  if (candidates.length === 0) return null;

  const charLower = character.trim().toLowerCase();
  const ascLower = ascendancy?.trim().toLowerCase() || "";
  let bestScore = 0;
  let bestEntry: LocalPobBuildEntry | null = null;

  for (const entry of candidates) {
    const nameLower = entry.name.toLowerCase();
    let score = 0;
    if (nameLower === charLower) score += 100;
    else if (nameLower.includes(charLower)) score += 60;
    if (ascLower && nameLower.includes(ascLower)) score += 20;
    if (typeof level === "number" && nameLower.includes(String(level))) score += 10;
    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  if (!bestEntry || bestScore < 60) return null;
  try {
    return loadBuildFromPath(bestEntry.path, true);
  } catch {
    return null;
  }
}

export function inferPobSlotFromItem(item: ParsedPoe2ItemWithCatalyst): string | null {
  const cls = (item.itemClass ?? "").toLowerCase();
  const base = (item.baseType ?? "").toLowerCase();
  const text = `${cls} ${base}`;

  if (/\btablet\b|\bwaystone\b/.test(text)) return null;
  if (/\bboot|greave|sandal|slipper|sabaton\b/.test(text)) return "Boots";
  if (/\bhelmet|helm|tiara|circlet|crown|hood|mask|cap\b/.test(text)) return "Helmet";
  if (/\bglove|gauntlet|mitt|bracer|wrap\b/.test(text)) return "Gloves";
  if (/\bbody\s*armour|vest|coat|robe|regalia|raiment|jacket|cuirass|garb|armour\b/.test(text)) {
    return "Body Armour";
  }
  if (/\bbelt|sash\b/.test(text)) return "Belt";
  if (/\bamulet\b/.test(text)) return "Amulet";
  if (/\bring\b/.test(text)) return "Ring 1";
  if (/\bshield|targe|buckler|foc|quiver\b/.test(text)) return "Weapon 2";
  if (/\bbow|crossbow|wand|sceptre|staff|quarterstaff|spear|sword|axe|mace|claw|dagger|flail\b/.test(text)) {
    return "Weapon 1";
  }
  return null;
}

function isRingItem(item: ParsedPoe2ItemWithCatalyst): boolean {
  return /\bring\b/i.test(`${item.itemClass ?? ""} ${item.baseType ?? ""}`);
}

export function computeFallbackSlots(item: ParsedPoe2ItemWithCatalyst): OverlaySlotsSummary {
  const tablet = isTabletItem(item);
  const isGear = tablet || item.rarity === "normal" || item.rarity === "magic" || item.rarity === "rare";
  // Precursor Tablets in PoE2 1.0 are capped at 2P/2S (not 3P/3S).
  const rareMax = tablet ? 2 : isGear ? 3 : 0;
  const maxPrefixes = tablet ? 2 : item.rarity === "magic" ? 1 : isGear ? 3 : 0;
  const maxSuffixes = tablet ? 2 : item.rarity === "magic" ? 1 : isGear ? 3 : 0;
  const allLines = [...item.explicits, ...item.desecrated];
  const fracturedSet = new Set((item.fracturedMods ?? []).map((m) => m.toLowerCase()));
  const desecratedSet = new Set(item.desecrated.map((m) => m.toLowerCase()));

  let usedPrefixes = 0;
  let usedSuffixes = 0;
  const classifiedMods = allLines.map((line) => {
    const hint = item.affixHints?.[line];
    const side = hint?.side ?? null;
    if (side === "prefix") usedPrefixes++;
    else if (side === "suffix") usedSuffixes++;
    return {
      line,
      side,
      tier: hint?.tier ?? null,
      ilvl: null,
      is_keeper: fracturedSet.has(line.toLowerCase()),
      fractured: fracturedSet.has(line.toLowerCase()),
      desecrated: desecratedSet.has(line.toLowerCase()),
    };
  });

  const openPrefixes = Math.max(0, maxPrefixes - usedPrefixes);
  const openSuffixes = Math.max(0, maxSuffixes - usedSuffixes);

  return {
    openPrefixes,
    openSuffixes,
    rareOpenPrefixes: Math.max(0, rareMax - usedPrefixes),
    rareOpenSuffixes: Math.max(0, rareMax - usedSuffixes),
    usedPrefixes,
    usedSuffixes,
    maxPrefixes,
    maxSuffixes,
    classifiedMods,
    whittlingTarget: null,
  };
}

function slotsFromMidCraft(
  item: ParsedPoe2ItemWithCatalyst,
  pool: ModPoolSpec,
  mid: MidCraftResultWithClassifiedMods,
): OverlaySlotsSummary {
  const tablet = isTabletItem(item);
  const poolMaxP = tablet ? 2 : (pool.maxPrefixes ?? 3);
  const poolMaxS = tablet ? 2 : (pool.maxSuffixes ?? 3);
  const maxPrefixes = tablet ? 2 : item.rarity === "magic" ? 1 : poolMaxP;
  const maxSuffixes = tablet ? 2 : item.rarity === "magic" ? 1 : poolMaxS;
  const usedPrefixes = Math.max(0, maxPrefixes - mid.open_prefixes);
  const usedSuffixes = Math.max(0, maxSuffixes - mid.open_suffixes);

  return {
    openPrefixes: Math.max(0, maxPrefixes - usedPrefixes),
    openSuffixes: Math.max(0, maxSuffixes - usedSuffixes),
    rareOpenPrefixes: Math.max(0, poolMaxP - usedPrefixes),
    rareOpenSuffixes: Math.max(0, poolMaxS - usedSuffixes),
    usedPrefixes,
    usedSuffixes,
    maxPrefixes,
    maxSuffixes,
    classifiedMods: mid.classified_mods,
    whittlingTarget: mid.whittling_target ?? null,
  };
}

async function computeSingleSlotComparison(
  rawText: string,
  build: LoadedOverlayBuild,
  targetSlot: string,
  engineMode: string,
): Promise<OverlayPobCompareResult> {
  const equipped = build.parsed.items.find((it) => it.slot.toLowerCase() === targetSlot.toLowerCase()) ?? null;
  const equippedSummary = equipped
    ? { name: equipped.name, base: equipped.base, rarity: equipped.rarity }
    : null;

  if (engineMode === "none") {
    return {
      available: false,
      mode: "none",
      slot: targetSlot,
      buildName: build.name,
      equippedItem: equippedSummary,
      note: "PoB2 calculation engine not configured; showing equipped slot metadata only.",
    };
  }

  try {
    const report = await runWhatIf(build.xml, [{ type: "equip_item", slot: targetSlot, item_text: rawText }]);
    return {
      available: true,
      mode: report.engine,
      slot: targetSlot,
      buildName: build.name,
      equippedItem: equippedSummary,
      dps: {
        mainSkill: report.dps.main_skill.skill ?? null,
        before: report.dps.main_skill.before,
        after: report.dps.main_skill.after,
        delta: report.dps.main_skill.delta,
        pct: report.dps.main_skill.pct,
      },
      ehp: report.defence.TotalEHP,
      life: report.defence.Life,
      energyShield: report.defence.EnergyShield,
      warnings: report.warnings,
    };
  } catch (err) {
    if (err instanceof NoEngineError) {
      return {
        available: false,
        mode: "none",
        slot: targetSlot,
        buildName: build.name,
        equippedItem: equippedSummary,
        note: err.message,
      };
    }
    return {
      available: false,
      mode: engineMode,
      slot: targetSlot,
      buildName: build.name,
      equippedItem: equippedSummary,
      note: err instanceof Error ? err.message : String(err),
    };
  }
}

async function computePobComparison(
  item: ParsedPoe2ItemWithCatalyst,
  rawText: string,
  build: LoadedOverlayBuild,
  explicitSlot?: string,
): Promise<OverlayPobCompareResult> {
  const targetSlot = explicitSlot?.trim() || inferPobSlotFromItem(item);
  if (!targetSlot) {
    return {
      available: false,
      mode: "none",
      slot: null,
      buildName: build.name,
      equippedItem: null,
      note: "Could not infer PoB2 equipment slot from this item.",
    };
  }

  const status = await engineStatus();

  // Compare BOTH Ring 1 and Ring 2 when no explicit ring slot is specified.
  if (!explicitSlot?.trim() && isRingItem(item)) {
    const [r1, r2] = await Promise.all([
      computeSingleSlotComparison(rawText, build, "Ring 1", status.mode),
      computeSingleSlotComparison(rawText, build, "Ring 2", status.mode),
    ]);
    const dps1 = r1.dps?.pct ?? Number.NEGATIVE_INFINITY;
    const dps2 = r2.dps?.pct ?? Number.NEGATIVE_INFINITY;
    const ehp1 = r1.ehp?.pct ?? 0;
    const ehp2 = r2.ehp?.pct ?? 0;
    const pickRing2 = dps2 > dps1 || (dps2 === dps1 && ehp2 > ehp1);
    const recommendedSlot: "Ring 1" | "Ring 2" = pickRing2 ? "Ring 2" : "Ring 1";
    const chosen = pickRing2 ? r2 : r1;
    return {
      ...chosen,
      ringComparison: {
        ring1: {
          slot: "Ring 1",
          equippedItem: r1.equippedItem,
          dpsPct: r1.dps?.pct ?? null,
          ehpPct: r1.ehp?.pct ?? null,
          available: r1.available,
          ...(r1.note ? { note: r1.note } : {}),
        },
        ring2: {
          slot: "Ring 2",
          equippedItem: r2.equippedItem,
          dpsPct: r2.dps?.pct ?? null,
          ehpPct: r2.ehp?.pct ?? null,
          available: r2.available,
          ...(r2.note ? { note: r2.note } : {}),
        },
        recommendedSlot,
      },
    };
  }

  return computeSingleSlotComparison(rawText, build, targetSlot, status.mode);
}

interface LocalInspectContext {
  defaultLeague?: string;
  defaultLeagueStage?: LeaguePricingStage;
  loadedBuild?: LoadedOverlayBuild | null;
  exchangeRates?: ExchangeRates | null;
  calibration?: PricingCalibrationProfile;
}

interface LocalInspectOutput {
  response: OverlayInspectResponse;
  tablet: boolean;
  waystone: boolean;
  activeBuild: LoadedOverlayBuild | null;
  league: string | undefined;
  leagueStage: LeaguePricingStage | undefined;
}

function inspectOverlayItemLocal(
  reqBody: OverlayInspectRequest,
  context: LocalInspectContext = {},
): LocalInspectOutput {
  const rawText = reqBody.rawText;
  const source: OverlayInspectSource =
    reqBody.source === "ocr" || reqBody.source === "manual" ? reqBody.source : "clipboard";
  const targets = Array.isArray(reqBody.targets)
    ? reqBody.targets.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
    : [];
  const warnings: string[] = [];

  const item = parsePoe2Item(rawText);
  const tablet = isTabletItem(item);
  const waystone = isWaystoneItem(item);
  const pool =
    (item.baseType ? resolveBundledModPool(item.baseType) : null) ??
    (item.itemClass ? resolveBundledModPool(item.itemClass) : null);

  const league = reqBody.league?.trim() || context.defaultLeague;
  const leagueStage = reqBody.leagueStage ?? context.defaultLeagueStage;
  const rates = context.exchangeRates ?? null;
  const calibration = context.calibration ?? loadLiveCalibrationProfile();

  const price = pricePoe2Item({
    item_text: rawText,
    pool,
    league,
    league_stage: leagueStage,
    divine_in_exalted: rates?.exaltedPerDivine ?? undefined,
    chaos_per_divine: rates?.chaosPerDivine ?? undefined,
    calibration,
  });

  let slots: OverlaySlotsSummary;
  let midcraft: MidCraftResultWithClassifiedMods | null = null;
  const isCraftableRarity = item.rarity === "normal" || item.rarity === "magic" || item.rarity === "rare";

  if (pool && isCraftableRarity && !tablet && !waystone) {
    try {
      const advised = adviseMidCraft({
        item_text: rawText,
        pool,
        targets,
      });
      slots = slotsFromMidCraft(item, pool, advised);
      if (targets.length > 0) {
        midcraft = advised;
      }
    } catch (err) {
      warnings.push(`Mid-craft analysis skipped: ${err instanceof Error ? err.message : String(err)}`);
      slots = computeFallbackSlots(item);
    }
  } else {
    slots = computeFallbackSlots(item);
    if (!pool && isCraftableRarity && !tablet && !waystone) {
      warnings.push(`No mod pool matched base "${item.baseType || item.itemClass || "unknown"}".`);
    }
  }

  let activeBuild = context.loadedBuild ?? null;
  if (reqBody.buildPath?.trim()) {
    const trimmedBuildPath = reqBody.buildPath.trim();
    if (extname(trimmedBuildPath).toLowerCase() !== ".xml") {
      warnings.push(`Refused non-.xml buildPath "${trimmedBuildPath}".`);
    } else {
      try {
        activeBuild = loadBuildFromPath(trimmedBuildPath, false, true);
      } catch (err) {
        warnings.push(`Failed to load build "${trimmedBuildPath}": ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  let mapClear: MapClearResult | null = null;
  if (waystone && activeBuild) {
    try {
      mapClear = simulateMapClear(activeBuild.parsed, { waystoneText: rawText });
    } catch (err) {
      warnings.push(`Map-clear check skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    response: {
      ok: true,
      inspectedAt: new Date().toISOString(),
      source,
      item,
      isTablet: tablet,
      isWaystone: waystone,
      resolvedPool: pool?.itemClass ?? null,
      slots,
      price,
      midcraft,
      pobCompare: null,
      mapClear,
      ...(rates
        ? {
            exchangeRates: {
              chaosPerDivine: rates.chaosPerDivine,
              chaosPerExalted: rates.chaosPerExalted,
              exaltedPerDivine: rates.exaltedPerDivine,
              source: rates.source,
            },
          }
        : {}),
      warnings,
    },
    tablet,
    waystone,
    activeBuild,
    league,
    leagueStage,
  };
}

export async function inspectOverlayItem(
  reqBody: OverlayInspectRequest,
  context: LocalInspectContext = {},
): Promise<OverlayInspectResponse> {
  const local = inspectOverlayItemLocal(reqBody, context);
  const rawText = reqBody.rawText;
  const rates = context.exchangeRates ?? null;
  const warnings = [...local.response.warnings];

  let liveComps: CompPriceResult | null = null;
  if (reqBody.liveComps) {
    try {
      liveComps = await priceItemWithComps({
        item_text: rawText,
        league: local.league,
        league_stage: local.leagueStage,
        divine_in_exalted: rates?.exaltedPerDivine ?? undefined,
        chaos_per_divine: rates?.chaosPerDivine ?? undefined,
        liveComps: true,
      });
    } catch (err) {
      warnings.push(`Live comps unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const pobCompare = local.activeBuild && !local.tablet && !local.waystone
    ? await computePobComparison(local.response.item, rawText, local.activeBuild, reqBody.slot)
    : null;

  return {
    ...local.response,
    ...(reqBody.liveComps ? { liveComps } : {}),
    pobCompare,
    warnings,
  };
}

/**
 * Creates the local-only `127.0.0.1` HTTP + SSE companion server for the PoE 2 overlay.
 * Strictly binds loopback only (refuses `0.0.0.0` or any non-loopback host).
 */
export function createOverlayServer(opts: OverlayServerOptions = {}): http.Server {
  const mode: "local" | "gfn" = opts.mode === "gfn" ? "gfn" : "local";
  const authToken = opts.authToken?.trim() || (mode === "gfn" ? randomBytes(32).toString("hex") : undefined);
  const defaultHost = assertAllowedHost(opts.host ?? DEFAULT_OVERLAY_HOST, mode, authToken);
  const htmlPath = resolveHtmlPath(opts.htmlPath);
  const tabletGridHtmlPath = resolveTabletGridHtmlPath(opts.tabletGridHtmlPath);
  let tabletTabConfig: TabletTabConfig = readTabletTabConfig(opts.tabletConfigPath);
  let tabletTabSnapshot: TabletTabSnapshot | null = readTabletTabSnapshot(opts.tabletSnapshotPath);

  const defaultLeaguesFallback = (): string[] => [
    DEFAULT_POE2_LEAGUE,
    `HC ${DEFAULT_POE2_LEAGUE}`,
    "Standard",
    "Hardcore",
  ];
  const resolveAvailableLeagues = async (): Promise<string[]> => {
    if (!opts.fetchLeaguesFn && process.env.VITEST) {
      return defaultLeaguesFallback();
    }
    try {
      const list = opts.fetchLeaguesFn ? await opts.fetchLeaguesFn() : await fetchTrade2Leagues();
      const ids = list.map((l) => l.id).filter((id): id is string => typeof id === "string" && id.trim().length > 0);
      if (ids.length > 0) return ids;
    } catch {
      // Fallback below
    }
    return defaultLeaguesFallback();
  };

  const sessionPersistPath =
    opts.sessionPersistPath === null
      ? null
      : opts.sessionPersistPath !== undefined
        ? (opts.sessionPersistPath.trim() ? resolve(opts.sessionPersistPath.trim()) : null)
        : process.env.VITEST
          ? null
          : join(homedir(), ".exile-mcp", "overlay-session.json");
  const persisted = loadPersistedSession(sessionPersistPath);

  const aiAdvisor = opts.aiAdvisor ?? new AiAdvisor({ samplingBridge: opts.samplingBridge });
  const stashWatcher = opts.stashWatcher ?? new StashWatcher({ league: opts.league });
  const sessionReports: SessionReportEntry[] = [...persisted.sessionReports];
  let overlayPreferences: OverlayPreferences = { ...persisted.preferences };

  const persistSession = () => {
    savePersistedSessionAtomic(sessionPersistPath, sessionReports, overlayPreferences);
  };

  let trackerState: ClientLogState = createInitialClientLogState();
  let lastInspection: OverlayInspectResponse | null = null;
  let lastInspectionMeta: LastInspectionMeta | null = null;
  let lastAiAdvice: AiVerdict | null = null;
  let loadedBuild: LoadedOverlayBuild | null = null;
  let buildLockedByUser = Boolean(opts.buildPath?.trim());
  let buildError: string | null = null;
  let inspectSeq = 0;
  let currentInspectionId: string | null = null;
  let activeEnrichAbort: AbortController | null = null;
  const pobCompareCache = new Map<string, OverlayPobCompareResult>();

  const computePobCompareCached = async (
    item: ParsedPoe2ItemWithCatalyst,
    rawText: string,
    build: LoadedOverlayBuild,
    explicitSlot?: string,
  ): Promise<OverlayPobCompareResult> => {
    const buildKey = `${build.path}|${build.xml.length}|${createHash("sha1").update(build.xml).digest("hex").slice(0, 12)}`;
    const itemHash = createHash("sha1").update(rawText).digest("hex").slice(0, 16);
    const cacheKey = `${buildKey}|${explicitSlot?.trim() ?? ""}|${itemHash}`;
    const hit = lruGet(pobCompareCache, cacheKey);
    if (hit) return hit;
    const result = await computePobComparison(item, rawText, build, explicitSlot);
    lruSet(pobCompareCache, cacheKey, result, MAX_POB_COMPARE_CACHE_ENTRIES);
    return result;
  };

  let cachedLocalBuilds: { fetchedAtMs: number; builds: LocalPobBuildEntry[] } | null = null;
  const getCachedLocalBuilds = (): LocalPobBuildEntry[] => {
    const now = Date.now();
    if (cachedLocalBuilds && now - cachedLocalBuilds.fetchedAtMs < LOCAL_BUILDS_CACHE_TTL_MS) {
      return cachedLocalBuilds.builds;
    }
    let builds: LocalPobBuildEntry[] = [];
    try {
      builds = listLocalPobBuilds().slice(0, 20);
    } catch {
      builds = [];
    }
    cachedLocalBuilds = { fetchedAtMs: now, builds };
    return builds;
  };

  const ratesCache = new Map<
    string,
    { fetchedAtMs: number; ttlMs: number; rates: ExchangeRates | null; inFlight?: Promise<ExchangeRates | null> }
  >();
  const resolveRates = async (league?: string): Promise<ExchangeRates | null> => {
    const targetLeague = league?.trim() || opts.league?.trim() || "Standard";
    const key = targetLeague.toLowerCase();
    const now = Date.now();
    const entry = lruGet(ratesCache, key);
    if (entry && now - entry.fetchedAtMs < entry.ttlMs) {
      return entry.rates;
    }
    if (entry?.inFlight) {
      return entry.inFlight;
    }
    if (!opts.fetchExchangeRatesFn && process.env.VITEST) {
      return null;
    }
    const fetchPromise = (async (): Promise<ExchangeRates | null> => {
      try {
        const rates = opts.fetchExchangeRatesFn
          ? await opts.fetchExchangeRatesFn(targetLeague)
          : await fetchExchangeRates(targetLeague);
        const fetchedAtMs = Date.now();
        if (rates && rates.source !== "unavailable" && (rates.exaltedPerDivine || rates.chaosPerDivine)) {
          lruSet(
            ratesCache,
            key,
            { fetchedAtMs, ttlMs: EXCHANGE_RATE_CACHE_TTL_MS, rates },
            MAX_RATES_CACHE_ENTRIES,
          );
          stashWatcher.setExchangeRates({
            exaltedPerDivine: rates.exaltedPerDivine,
            chaosPerDivine: rates.chaosPerDivine,
          });
          return rates;
        }
        // Negative-cache unavailable/empty results for 45s so outages don't hammer Trade2.
        lruSet(
          ratesCache,
          key,
          { fetchedAtMs, ttlMs: NEGATIVE_RATE_CACHE_TTL_MS, rates: null },
          MAX_RATES_CACHE_ENTRIES,
        );
        return null;
      } catch {
        lruSet(
          ratesCache,
          key,
          { fetchedAtMs: Date.now(), ttlMs: NEGATIVE_RATE_CACHE_TTL_MS, rates: null },
          MAX_RATES_CACHE_ENTRIES,
        );
        return null;
      }
    })();

    lruSet(
      ratesCache,
      key,
      {
        fetchedAtMs: entry?.fetchedAtMs ?? 0,
        ttlMs: entry?.ttlMs ?? 0,
        rates: entry?.rates ?? null,
        inFlight: fetchPromise,
      },
      MAX_RATES_CACHE_ENTRIES,
    );
    return fetchPromise;
  };

  const getCachedRatesOrRefresh = (league?: string): ExchangeRates | null => {
    const targetLeague = league?.trim() || opts.league?.trim() || "Standard";
    const key = targetLeague.toLowerCase();
    const now = Date.now();
    const entry = lruGet(ratesCache, key);
    if (entry && now - entry.fetchedAtMs < entry.ttlMs) {
      return entry.rates;
    }
    if (!entry?.inFlight && (opts.fetchExchangeRatesFn || !process.env.VITEST)) {
      void resolveRates(targetLeague);
    }
    return entry?.rates ?? null;
  };

  if (opts.buildPath?.trim()) {
    try {
      loadedBuild = loadBuildFromPath(opts.buildPath.trim());
    } catch (err) {
      buildError = err instanceof Error ? err.message : String(err);
    }
  }

  const explicitLogPath = opts.clientLogPath?.trim() ? resolve(opts.clientLogPath.trim()) : null;
  // GFN runs the game in a cloud VM: no local Client.txt, so don't go looking for one.
  const skipClientLog = opts.clientLogPath === null || (mode === "gfn" && !explicitLogPath);
  const shouldWatchLog = opts.watchClientLog !== false && !skipClientLog;
  const resolvedClientLogPath = skipClientLog ? null : (explicitLogPath ?? findExistingClientLogPath());

  const sseClients = new Set<ServerResponse>();
  let tailer: ClientLogTailer | null = null;
  let cleanedUp = false;

  const broadcastSse = (eventName: string, data: unknown) => {
    if (sseClients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of sseClients) {
      try {
        if (!client.writableEnded) {
          client.write(frame);
        }
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const getBuildSummary = () =>
    loadedBuild
      ? {
          loaded: true,
          name: loadedBuild.name,
          path: loadedBuild.path,
          className: loadedBuild.parsed.className,
          ascendancy: loadedBuild.parsed.ascendancy,
          level: loadedBuild.parsed.level,
          mainSkill: loadedBuild.parsed.mainSkill,
          autoMatched: Boolean(loadedBuild.autoMatched),
        }
      : { loaded: false };

  const buildSessionContext = () => {
    const stashStatus: StashSnapshotStatus = stashWatcher.getStatus();
    return {
      currentZone: trackerState.currentZone,
      areaLevel: trackerState.areaLevel,
      mapTimerSec: trackerState.mapTimerSec,
      deathsPerMap: trackerState.deathsPerMap,
      divPerHour: stashStatus.divPerHour,
      liquidDiv: stashStatus.liquidWealth.totalLiquidDiv,
    };
  };

  const triggerAutoAiIfEligible = (inspection: OverlayInspectResponse) => {
    if (inspection.source === "ocr") return;
    if (!aiAdvisor.shouldAutoAdvise(inspection)) return;
    void aiAdvisor
      .advise(inspection, buildSessionContext())
      .then((res) => {
        if (res.ok && !cleanedUp) {
          lastAiAdvice = res.verdict;
          broadcastSse("ai_advice", res.verdict);
        }
      })
      .catch(() => {
        // Non-fatal background advisory
      });
  };

  if (shouldWatchLog && resolvedClientLogPath) {
    tailer = createClientLogTailer(
      resolvedClientLogPath,
      (evt: ClientLogEvent) => {
        const prevHideoutReturns = trackerState.hideoutReturns;
        const prevChar = trackerState.character;
        trackerState = applyClientLogEvent(trackerState, evt);
        broadcastSse("log", { event: evt, tracker: trackerState });

        if (evt.kind === "whisper_in" || evt.kind === "whisper_out" || evt.kind === "trade_complete") {
          broadcastSse("trade_queue", {
            tradeQueue: trackerState.tradeQueue,
            tradesCompleted: trackerState.tradesCompleted,
            lastOutgoingWhisper: trackerState.lastOutgoingWhisper,
          });
        }

        // Auto-match PoB2 build when Client.txt reports a character and user hasn't locked a build.
        if (!buildLockedByUser && trackerState.character && trackerState.character !== prevChar) {
          const matched = matchLocalBuildForCharacter(
            trackerState.character,
            trackerState.ascendancy,
            trackerState.level,
          );
          if (matched) {
            loadedBuild = matched;
            buildError = null;
            broadcastSse("build", getBuildSummary());
          }
        }

        // Trigger read-only OAuth stash diff on hideout return when configured.
        if (trackerState.hideoutReturns > prevHideoutReturns && stashWatcher.isConfigured()) {
          void stashWatcher
            .sync({ liveComps: false })
            .then((syncRes) => {
              if (!cleanedUp) broadcastSse("stash", syncRes.status);
            })
            .catch(() => {
              // Non-fatal background sync
            });
        }
      },
      {
        pollIntervalMs: opts.pollIntervalMs ?? 400,
      },
    );
  }

  const heartbeatTimer = setInterval(() => {
    for (const client of sseClients) {
      try {
        if (!client.writableEnded) {
          client.write(": heartbeat\n\n");
        }
      } catch {
        sseClients.delete(client);
      }
    }
  }, 15_000);
  heartbeatTimer.unref();

  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    activeEnrichAbort?.abort();
    activeEnrichAbort = null;
    clearInterval(heartbeatTimer);
    if (tailer) {
      tailer.stop();
      tailer = null;
    }
    for (const client of sseClients) {
      try {
        client.end();
      } catch {
        // Ignore end errors
      }
    }
    sseClients.clear();
  };

  const getBoundAddressInfo = (serverRef: http.Server): { host: string; port: number } => {
    const addr = serverRef.address();
    if (addr && typeof addr === "object") {
      return {
        host: addr.address === "::1" ? "::1" : addr.address || defaultHost,
        port: addr.port,
      };
    }
    return {
      host: defaultHost,
      port: opts.port ?? DEFAULT_OVERLAY_PORT,
    };
  };

  const buildStatusPayload = async (serverRef: http.Server) => {
    const bound = getBoundAddressInfo(serverRef);
    const availableLocalBuilds = getCachedLocalBuilds();
    let pobEngineMode = "none";
    try {
      pobEngineMode = (await engineStatus()).mode;
    } catch {
      pobEngineMode = "none";
    }

    const releaseChannel: "nightly" | "stable" = /-nightly(?:\.|$)/i.test(EXILE_MCP_VERSION) ? "nightly" : "stable";
    const releaseSchedule = {
      stable_cadence: "weekly",
      nightly_cadence: "daily (05:00 UTC)",
      summary: "Weekly stable releases (@latest) · Daily opt-in builds (@nightly, 05:00 UTC)",
      switch_to_nightly: "npx -y exile-mcp@nightly",
      switch_to_stable: "npx -y exile-mcp@latest",
    };
    let update: {
      update_available: boolean;
      latest_version: string | null;
      upgrade_command: string;
    } | null = null;
    try {
      const cachedUpdate = readCachedUpdateCheck({ currentVersion: EXILE_MCP_VERSION });
      if (cachedUpdate) {
        update = {
          update_available: cachedUpdate.updateAvailable,
          latest_version: cachedUpdate.latestVersion,
          upgrade_command: cachedUpdate.upgradeCommand,
        };
      }
    } catch {
      update = null;
    }

    const urlHost = bound.host === "::1" ? "[::1]" : bound.host;
    return {
      ok: true,
      service: "exile-mcp-overlay",
      version: EXILE_MCP_VERSION,
      release_channel: releaseChannel,
      release_schedule: releaseSchedule,
      update,
      host: bound.host,
      port: bound.port,
      url: `http://${urlHost}:${bound.port}`,
      mode,
      authRequired: Boolean(authToken),
      clientLogAvailable: Boolean(resolvedClientLogPath),
      clientLog: {
        path: resolvedClientLogPath,
        watching: Boolean(tailer),
        candidates: mode === "gfn" && !explicitLogPath ? [] : getDefaultClientLogPaths(),
      },
      ...(mode === "gfn"
        ? {
            gfn: {
              localClientLogAvailable: Boolean(resolvedClientLogPath),
              localClipboardAvailable: false,
              steamOverlayPasteSupported: true,
              tabletTabApiSupported: true,
              note: "GeForce NOW isolates the remote VM filesystem and blocks Client.txt / File Explorer. Use Shift+Tab Steam Overlay Ctrl+V for single items, or a public unpriced premium stash tab for the Tablet Tab Grid Overlay.",
            },
          }
        : {}),
      tracker: trackerState,
      build: {
        ...getBuildSummary(),
        pobEngineMode,
        pobEngineAvailable: pobEngineMode !== "none",
        error: buildError,
        availableLocalBuilds,
      },
      ai: aiAdvisor.getPublicConfig(),
      lastAiAdvice,
      stash: stashWatcher.getStatus(),
      preferences: overlayPreferences,
      recentReports: sessionReports.slice(0, 20),
      lastInspection,
      lastInspectionMeta,
    };
  };

  const server = http.createServer(async (req, res) => {
    try {
      setSecurityHeaders(req, res);

      if (req.method === "OPTIONS") {
        res.writeHead(204);
        res.end();
        return;
      }

      const urlObj = new URL(req.url ?? "/", `http://${defaultHost}`);
      const pathname = urlObj.pathname;

      if (authToken && !tokenMatches(authToken, extractToken(req, urlObj))) {
        sendJson(req, res, 401, { error: "unauthorized" });
        return;
      }

      if (req.method === "POST") {
        const origin = req.headers.origin;
        if (typeof origin === "string" && origin.trim()) {
          const trimmedOrigin = origin.trim();
          const originAllowed =
            mode === "gfn"
              ? isSameHostOriginHeader(trimmedOrigin, req.headers.host)
              : isLoopbackOriginHeader(trimmedOrigin);
          if (!originAllowed) {
            sendJson(req, res, 403, { ok: false, error: "Forbidden cross-origin POST request" });
            return;
          }
        }
      }

      if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        if (!existsSync(htmlPath)) {
          sendJson(req, res, 404, { ok: false, error: "Overlay UI not found" });
          return;
        }
        const html = readFileSync(htmlPath, "utf8");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": Buffer.byteLength(html, "utf8"),
        });
        res.end(html);
        return;
      }

      if (req.method === "GET" && pathname === "/tablet-grid") {
        if (!existsSync(tabletGridHtmlPath)) {
          sendJson(req, res, 404, { ok: false, error: "Tablet grid overlay UI not found" });
          return;
        }
        const html = readFileSync(tabletGridHtmlPath, "utf8");
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Length": Buffer.byteLength(html, "utf8"),
        });
        res.end(html);
        return;
      }

      if (req.method === "GET" && pathname === "/api/leagues") {
        const leagues = await resolveAvailableLeagues();
        sendJson(req, res, 200, { ok: true, defaultLeague: DEFAULT_POE2_LEAGUE, leagues });
        return;
      }

      if (req.method === "GET" && pathname === "/api/stash/tablets") {
        const leagues = await resolveAvailableLeagues();
        sendJson(req, res, 200, {
          ok: true,
          defaultLeague: DEFAULT_POE2_LEAGUE,
          leagues,
          config: tabletTabConfig,
          snapshot: tabletTabSnapshot,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/stash/tablets/config") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        tabletTabConfig = mergeTabletTabConfig(tabletTabConfig, parsedBody as Record<string, unknown>);
        writeTabletTabConfig(tabletTabConfig, opts.tabletConfigPath);
        broadcastSse("tablet_tab", { config: tabletTabConfig, snapshot: tabletTabSnapshot });
        sendJson(req, res, 200, { ok: true, config: tabletTabConfig });
        return;
      }

      if (req.method === "POST" && pathname === "/api/stash/tablets/refresh") {
        let record: Record<string, unknown> = {};
        const hasBody = Number(req.headers["content-length"] ?? "0") > 0 || Boolean(req.headers["transfer-encoding"]);
        if (hasBody || req.headers["content-type"]) {
          assertJsonContentType(req);
          const parsedBody = await readJsonBodyWithCap(req);
          if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
            throw new BadRequestError("Request body must be a JSON object");
          }
          record = parsedBody as Record<string, unknown>;
        }
        if (Object.keys(record).length > 0) {
          tabletTabConfig = mergeTabletTabConfig(tabletTabConfig, record);
          writeTabletTabConfig(tabletTabConfig, opts.tabletConfigPath);
        }
        const rates = await resolveRates(tabletTabConfig.league);
        const evalConfig: TabletTabConfig = {
          ...tabletTabConfig,
          divineInExalted: rates?.exaltedPerDivine ?? tabletTabConfig.divineInExalted,
          chaosPerDivine: rates?.chaosPerDivine ?? tabletTabConfig.chaosPerDivine,
        };

        const fetchResult =
          evalConfig.source === "oauth_stash"
            ? await fetchOAuthStashTabTablets({
                league: evalConfig.league,
                tabId: evalConfig.tabId ?? "",
                accessToken:
                  (typeof record.accessToken === "string" && record.accessToken.trim()) ||
                  process.env.EXILE_MCP_POE_OAUTH_TOKEN ||
                  "",
                fetchImpl: opts.tabletFetchImpl,
              })
            : await fetchPublicStashTabTablets({
                league: evalConfig.league,
                accountName: evalConfig.accountName,
                tabName: evalConfig.tabName,
                includePriced: evalConfig.includePriced,
                fetchImpl: opts.tabletFetchImpl,
              });

        tabletTabSnapshot = evaluateTabletTab(fetchResult.cells, evalConfig, {
          totalUnpricedOnAccount: fetchResult.totalUnpricedOnAccount,
          fetchedCount: fetchResult.fetchedCount,
          truncatedAt100: fetchResult.truncatedAt100,
          warnings: fetchResult.warnings,
        });
        writeTabletTabSnapshot(tabletTabSnapshot, opts.tabletSnapshotPath);
        broadcastSse("tablet_tab", { config: tabletTabConfig, snapshot: tabletTabSnapshot });
        sendJson(req, res, 200, { ok: true, config: tabletTabConfig, snapshot: tabletTabSnapshot });
        return;
      }

      if (req.method === "POST" && pathname === "/api/stash/tablets/evaluate") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const record = parsedBody as Record<string, unknown>;
        if (!Array.isArray(record.cells)) {
          throw new BadRequestError("cells must be an array of TabletGridCell objects");
        }
        const evalConfig = mergeTabletTabConfig(tabletTabConfig, record);
        const rates = await resolveRates(evalConfig.league);
        const effectiveConfig: TabletTabConfig = {
          ...evalConfig,
          divineInExalted: rates?.exaltedPerDivine ?? evalConfig.divineInExalted,
          chaosPerDivine: rates?.chaosPerDivine ?? evalConfig.chaosPerDivine,
        };
        tabletTabSnapshot = evaluateTabletTab(record.cells as TabletGridCell[], effectiveConfig, {
          fetchedCount: record.cells.length,
        });
        writeTabletTabSnapshot(tabletTabSnapshot, opts.tabletSnapshotPath);
        broadcastSse("tablet_tab", { config: tabletTabConfig, snapshot: tabletTabSnapshot });
        sendJson(req, res, 200, { ok: true, config: tabletTabConfig, snapshot: tabletTabSnapshot });
        return;
      }

      if (req.method === "GET" && pathname === "/api/health") {
        sendJson(req, res, 200, { ok: true, service: "exile-mcp-overlay", mode });
        return;
      }

      if (req.method === "GET" && pathname === "/api/status") {
        const status = await buildStatusPayload(server);
        sendJson(req, res, 200, status);
        return;
      }

      if (req.method === "GET" && pathname === "/api/ai/config") {
        sendJson(req, res, 200, { ok: true, config: aiAdvisor.getPublicConfig() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/ai/config") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const config = aiAdvisor.updateConfig(parsedBody as Partial<AiAdvisorConfig>);
        sendJson(req, res, 200, { ok: true, config });
        return;
      }

      if (req.method === "POST" && pathname === "/api/ai/advise") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const record = parsedBody as Record<string, unknown>;
        let targetInspection: OverlayInspectResponse | null = lastInspection;

        if (typeof record.rawText === "string" && record.rawText.trim()) {
          if (Buffer.byteLength(record.rawText, "utf8") > MAX_ITEM_TEXT_BYTES) {
            throw new BodyTooLargeError();
          }
          const rates = await resolveRates(typeof record.league === "string" ? record.league : undefined);
          targetInspection = await inspectOverlayItem(
            {
              rawText: record.rawText,
              targets: Array.isArray(record.targets)
                ? record.targets.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
                : undefined,
              liveComps: record.liveComps === true,
              league: typeof record.league === "string" ? record.league : undefined,
              source: record.source === "ocr" ? "ocr" : "manual",
            },
            {
              defaultLeague: opts.league,
              defaultLeagueStage: opts.leagueStage,
              loadedBuild,
              exchangeRates: rates,
            },
          );
          lastInspection = targetInspection;
          lastInspectionMeta = {
            inspectedAtMs: Date.now(),
            buildPath: loadedBuild?.path ?? null,
            slot: null,
            applied: false,
          };
        }

        if (!targetInspection) {
          throw new BadRequestError("No inspected item available; copy an item or supply rawText");
        }

        const result = await aiAdvisor.advise(targetInspection, buildSessionContext(), {
          forceRefresh: record.forceRefresh === true,
        });
        if (!result.ok) {
          sendJson(req, res, 502, { ok: false, error: result.error, attempts: result.attempts, packet: result.packet });
          return;
        }
        lastAiAdvice = result.verdict;
        broadcastSse("ai_advice", result.verdict);
        sendJson(req, res, 200, { ok: true, verdict: result.verdict, packet: result.packet });
        return;
      }

      if (req.method === "GET" && pathname === "/api/stash/status") {
        sendJson(req, res, 200, { ok: true, stash: stashWatcher.getStatus() });
        return;
      }

      if (req.method === "POST" && pathname === "/api/stash/sync") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const record = parsedBody as Record<string, unknown>;
        if (
          typeof record.league === "string" ||
          typeof record.tabId === "string" ||
          typeof record.accessToken === "string"
        ) {
          stashWatcher.configure({
            league: typeof record.league === "string" ? record.league : undefined,
            tabId: typeof record.tabId === "string" ? record.tabId : undefined,
            accessToken: typeof record.accessToken === "string" ? record.accessToken : undefined,
          });
        }
        const rates = await resolveRates(stashWatcher.getStatus().league ?? opts.league);
        if (rates) {
          stashWatcher.setExchangeRates({
            exaltedPerDivine: rates.exaltedPerDivine,
            chaosPerDivine: rates.chaosPerDivine,
          });
        }
        const syncRes = await stashWatcher.sync({ liveComps: record.liveComps === true });
        broadcastSse("stash", syncRes.status);
        sendJson(req, res, syncRes.ok ? 200 : syncRes.skippedReason === "rate_limited" ? 429 : 400, {
          ok: syncRes.ok,
          skippedReason: syncRes.skippedReason ?? null,
          stash: syncRes.status,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/session/report") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const record = parsedBody as Record<string, unknown>;
        const reportType = record.type === "craft" ? "craft" : record.type === "sale" ? "sale" : null;
        if (!reportType) {
          throw new BadRequestError('type must be "sale" or "craft"');
        }

        const nowIso = new Date().toISOString();
        const entry: SessionReportEntry = {
          id: `${reportType}-${Date.now()}-${sessionReports.length}`,
          type: reportType,
          timestamp: nowIso,
          itemName: typeof record.itemName === "string" ? record.itemName.slice(0, 80) : (lastInspection?.item.name ?? null),
          baseType: typeof record.baseType === "string" ? record.baseType.slice(0, 80) : (lastInspection?.item.baseType ?? null),
          itemClass: typeof record.itemClass === "string" ? record.itemClass.slice(0, 48) : (lastInspection?.item.itemClass ?? null),
          ilvl: typeof record.ilvl === "number" && Number.isFinite(record.ilvl) ? record.ilvl : (lastInspection?.item.ilvl ?? null),
          note: typeof record.note === "string" ? record.note.slice(0, 160) : null,
        };

        if (reportType === "craft") {
          entry.outcome = record.outcome === "hit" ? "hit" : "missed";
        } else {
          entry.soldForText = typeof record.soldForText === "string" ? record.soldForText.slice(0, 64) : undefined;
          entry.soldDiv = typeof record.soldDiv === "number" && Number.isFinite(record.soldDiv) ? record.soldDiv : null;
          entry.soldEx = typeof record.soldEx === "number" && Number.isFinite(record.soldEx) ? record.soldEx : null;
          entry.soldChaos = typeof record.soldChaos === "number" && Number.isFinite(record.soldChaos) ? record.soldChaos : null;

          // Record live calibration observation when both sale price and predicted mid are available.
          const activePred =
            lastInspection?.liveComps?.priceStatus === "live_verified"
              ? lastInspection.liveComps
              : lastInspection?.price;
          const predMidDiv =
            activePred &&
            activePred.estimatedMinDiv !== null &&
            activePred.estimatedMaxDiv !== null &&
            activePred.estimatedMaxDiv > 0
              ? (activePred.estimatedMinDiv + activePred.estimatedMaxDiv) / 2
              : null;
          const divRate =
            lastInspection?.exchangeRates?.exaltedPerDivine ??
            (lastInspection?.price.rateSource !== "stage_default" ? lastInspection?.price.divineInExalted : null) ??
            null;
          const chaosPerDiv =
            lastInspection?.exchangeRates?.chaosPerDivine ??
            lastInspection?.price.chaosPerDivine ??
            null;
          const actualDiv =
            entry.soldDiv && entry.soldDiv > 0
              ? entry.soldDiv
              : entry.soldEx && entry.soldEx > 0 && divRate && divRate > 0
                ? entry.soldEx / divRate
                : entry.soldChaos && entry.soldChaos > 0 && chaosPerDiv && chaosPerDiv > 0
                  ? entry.soldChaos / chaosPerDiv
                  : null;
          if (actualDiv && predMidDiv && predMidDiv > 0) {
            const ratio = actualDiv / predMidDiv;
            if (Number.isFinite(ratio) && ratio > 0.05 && ratio < 20) {
              try {
                entry.calibrated = Boolean(
                  recordLiveCalibrationObservation({
                    itemClass: entry.itemClass,
                    baseType: entry.baseType,
                    ilvl: entry.ilvl,
                    calibrationRatio: ratio,
                  }),
                );
              } catch {
                entry.calibrated = false;
              }
            }
          }
        }

        sessionReports.unshift(entry);
        if (sessionReports.length > MAX_SESSION_REPORTS) {
          sessionReports.length = MAX_SESSION_REPORTS;
        }
        persistSession();
        sendJson(req, res, 200, { ok: true, report: entry, totalReports: sessionReports.length });
        return;
      }

      if (req.method === "GET" && pathname === "/api/overlay/preferences") {
        sendJson(req, res, 200, { ok: true, preferences: overlayPreferences });
        return;
      }

      if (req.method === "POST" && pathname === "/api/overlay/preferences") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        overlayPreferences = sanitizePersistedPreferences({
          ...overlayPreferences,
          ...(parsedBody as Record<string, unknown>),
        });
        persistSession();
        broadcastSse("preferences", overlayPreferences);
        sendJson(req, res, 200, { ok: true, preferences: overlayPreferences });
        return;
      }

      if (req.method === "POST" && pathname === "/api/overlay/mark-equipped") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const record = parsedBody as Record<string, unknown>;

        if (!lastInspection || !lastInspectionMeta) {
          sendJson(req, res, 400, {
            ok: false,
            code: "no_recent_comparison",
            error: "No recent item comparison is available.",
          });
          return;
        }

        const normBuild = (p: string | null | undefined) => {
          if (!p) return null;
          const resolved = resolve(p);
          return process.platform === "win32" ? resolved.toLowerCase() : resolved;
        };
        const requestedBuildPath =
          typeof record.buildPath === "string" && record.buildPath.trim()
            ? record.buildPath.trim()
            : null;
        const metaBuild = normBuild(lastInspectionMeta.buildPath);
        const currentBuild = normBuild(requestedBuildPath ?? loadedBuild?.path ?? null);
        if (metaBuild !== currentBuild) {
          sendJson(req, res, 409, {
            ok: false,
            code: "different_build",
            error: "The active build changed since this item was compared.",
          });
          return;
        }

        const ageMs = Date.now() - lastInspectionMeta.inspectedAtMs;
        if (ageMs > MARK_EQUIPPED_TTL_MS) {
          sendJson(req, res, 409, {
            ok: false,
            code: "comparison_too_old",
            error: "The last comparison is older than 15 minutes. Re-inspect the item first.",
          });
          return;
        }

        if (lastInspectionMeta.applied) {
          sendJson(req, res, 409, {
            ok: false,
            code: "already_equipped",
            error: "This comparison has already been marked as equipped.",
          });
          return;
        }

        const explicitSlot =
          typeof record.slot === "string" && record.slot.trim() ? record.slot.trim() : null;
        const isDualRing = Boolean(lastInspection.pobCompare?.ringComparison);
        if (!explicitSlot && !lastInspectionMeta.slot && isDualRing) {
          sendJson(req, res, 400, {
            ok: false,
            code: "slot_required",
            error: "Multiple ring slots match this comparison; specify slot (Ring 1 or Ring 2).",
          });
          return;
        }

        const resolvedSlot =
          explicitSlot ??
          lastInspectionMeta.slot ??
          lastInspection.pobCompare?.slot ??
          inferPobSlotFromItem(lastInspection.item) ??
          null;

        lastInspectionMeta.applied = true;
        if (resolvedSlot) {
          lastInspectionMeta.slot = resolvedSlot;
        }

        const equipEntry: SessionReportEntry = {
          id: `equip-${Date.now()}-${sessionReports.length}`,
          type: "equip",
          timestamp: new Date().toISOString(),
          slot: resolvedSlot,
          itemName: lastInspection.item.name ?? null,
          baseType: lastInspection.item.baseType ?? null,
          itemClass: lastInspection.item.itemClass ?? null,
          ilvl: lastInspection.item.ilvl ?? null,
          note:
            typeof record.note === "string"
              ? record.note.slice(0, 160)
              : resolvedSlot
                ? `Equipped in ${resolvedSlot}`
                : "Marked equipped",
        };
        sessionReports.unshift(equipEntry);
        if (sessionReports.length > MAX_SESSION_REPORTS) {
          sessionReports.length = MAX_SESSION_REPORTS;
        }
        persistSession();

        broadcastSse("inspect", {
          ...lastInspection,
          equipped: { slot: resolvedSlot, applied: true },
        });
        broadcastSse("build", {
          ...getBuildSummary(),
          lastEquipped: equipEntry,
        });

        sendJson(req, res, 200, {
          ok: true,
          applied: true,
          slot: resolvedSlot,
          report: equipEntry,
          totalReports: sessionReports.length,
        });
        return;
      }

      if (req.method === "GET" && pathname === "/events") {
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });
        sseClients.add(res);
        req.on("close", () => {
          sseClients.delete(res);
        });
        res.write(
          `event: state\ndata: ${JSON.stringify({
            tracker: trackerState,
            clientLogPath: resolvedClientLogPath,
            watching: Boolean(tailer),
            build: getBuildSummary(),
            ai: aiAdvisor.getPublicConfig(),
            lastAiAdvice,
            stash: stashWatcher.getStatus(),
            tabletTab: {
              config: tabletTabConfig,
              snapshot: tabletTabSnapshot,
            },
            preferences: overlayPreferences,
            lastInspection,
            lastInspectionMeta,
          })}\n\n`,
        );
        return;
      }

      if (req.method === "POST" && (pathname === "/api/inspect" || pathname === "/api/compare")) {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const record = parsedBody as Record<string, unknown>;
        const rawTextCandidate =
          typeof record.rawText === "string"
            ? record.rawText
            : typeof record.itemText === "string"
              ? record.itemText
              : typeof record.item_text === "string"
                ? record.item_text
                : null;

        if (!rawTextCandidate || rawTextCandidate.trim().length === 0) {
          throw new BadRequestError("rawText must be a non-empty string");
        }
        if (Buffer.byteLength(rawTextCandidate, "utf8") > MAX_ITEM_TEXT_BYTES) {
          throw new BodyTooLargeError();
        }

        const targets = Array.isArray(record.targets)
          ? record.targets.filter((t): t is string => typeof t === "string" && t.trim().length > 0)
          : undefined;

        let inspectLoadedBuild = loadedBuild;
        let explicitInspectBuildPath: string | null = null;
        if (typeof record.buildPath === "string" && record.buildPath.trim()) {
          const trimmedBuildPath = record.buildPath.trim();
          if (extname(trimmedBuildPath).toLowerCase() !== ".xml") {
            throw new BadRequestError("buildPath must point to a .xml Path of Building file");
          }
          try {
            inspectLoadedBuild = loadBuildFromPath(trimmedBuildPath, false, true);
          } catch (err) {
            throw new BadRequestError(err instanceof Error ? err.message : "Failed to load .xml build file");
          }
          explicitInspectBuildPath = inspectLoadedBuild.path;
        }

        const league = typeof record.league === "string" ? record.league : undefined;
        const leagueStage =
          record.leagueStage === "day1_3" ||
          record.leagueStage === "week1_2" ||
          record.leagueStage === "mid_late"
            ? record.leagueStage
            : undefined;
        const explicitInspectSlot =
          typeof record.slot === "string" && record.slot.trim() ? record.slot.trim() : null;
        const shouldBroadcast = record.broadcast !== false;
        const source: OverlayInspectSource =
          record.source === "ocr" || record.source === "manual" ? record.source : "clipboard";
        const progressive = record.progressive === true;

        if (progressive) {
          activeEnrichAbort?.abort();
          const controller = new AbortController();
          activeEnrichAbort = controller;
          const { signal } = controller;
          const inspectionId = String(++inspectSeq);
          currentInspectionId = inspectionId;

          const rates = getCachedRatesOrRefresh(league);
          const local = inspectOverlayItemLocal(
            {
              rawText: rawTextCandidate,
              targets,
              slot: explicitInspectSlot ?? undefined,
              liveComps: record.liveComps === true,
              league,
              leagueStage,
              broadcast: shouldBroadcast,
              source,
              progressive: true,
            },
            {
              defaultLeague: opts.league,
              defaultLeagueStage: opts.leagueStage,
              loadedBuild: inspectLoadedBuild,
              exchangeRates: rates,
            },
          );

          const pendingPob = Boolean(local.activeBuild && !local.tablet && !local.waystone);
          const pendingLiveComps = record.liveComps === true;
          const pendingAi = source !== "ocr" && aiAdvisor.shouldAutoAdvise(local.response);
          const pending: OverlayInspectPendingFlags = {
            pob: pendingPob,
            liveComps: pendingLiveComps,
            ai: pendingAi,
          };

          const phase1Result: OverlayInspectResponse = {
            ...local.response,
            inspectionId,
            stage: pendingPob || pendingLiveComps || pendingAi ? "local" : "enriched",
            pending: { ...pending },
          };

          lastInspection = phase1Result;
          lastInspectionMeta = {
            inspectedAtMs: Date.now(),
            buildPath: explicitInspectBuildPath ?? loadedBuild?.path ?? null,
            slot: explicitInspectSlot,
            applied: false,
          };
          if (shouldBroadcast) {
            broadcastSse("inspect", phase1Result);
          }
          sendJson(req, res, 200, phase1Result);

          const isCurrent = () => !cleanedUp && !signal.aborted && currentInspectionId === inspectionId;
          const emitPatch = (patch: Partial<OverlayInspectResponse>) => {
            if (!isCurrent()) return;
            const stillPending = pending.pob || pending.liveComps || pending.ai;
            if (lastInspection && lastInspection.inspectionId === inspectionId) {
              lastInspection = {
                ...lastInspection,
                ...patch,
                stage: stillPending ? "local" : "enriched",
                pending: { ...pending },
              };
            }
            if (shouldBroadcast) {
              broadcastSse("inspect_patch", {
                inspectionId,
                patch,
                pending: { ...pending },
              });
            }
          };

          const enrichTasks: Promise<void>[] = [];

          if (pendingPob && local.activeBuild) {
            const buildForTask = local.activeBuild;
            enrichTasks.push(
              (async () => {
                if (!isCurrent()) return;
                try {
                  const pobCompare = await computePobCompareCached(
                    local.response.item,
                    rawTextCandidate,
                    buildForTask,
                    explicitInspectSlot ?? undefined,
                  );
                  if (!isCurrent()) return;
                  pending.pob = false;
                  emitPatch({ pobCompare });
                } catch (err) {
                  if (!isCurrent()) return;
                  pending.pob = false;
                  const warnings = [
                    ...(lastInspection?.inspectionId === inspectionId
                      ? lastInspection.warnings
                      : local.response.warnings),
                    `PoB comparison skipped: ${err instanceof Error ? err.message : String(err)}`,
                  ];
                  emitPatch({ pobCompare: null, warnings });
                }
              })(),
            );
          }

          if (pendingLiveComps) {
            enrichTasks.push(
              (async () => {
                if (!isCurrent()) return;
                let liveComps: CompPriceResult | null = null;
                let warningMsg: string | null = null;
                try {
                  const liveRates = rates ?? (await resolveRates(league));
                  if (!isCurrent()) return;
                  liveComps = await priceItemWithComps({
                    item_text: rawTextCandidate,
                    league: local.league,
                    league_stage: local.leagueStage,
                    divine_in_exalted: liveRates?.exaltedPerDivine ?? undefined,
                    chaos_per_divine: liveRates?.chaosPerDivine ?? undefined,
                    liveComps: true,
                  });
                } catch (err) {
                  warningMsg = `Live comps unavailable: ${err instanceof Error ? err.message : String(err)}`;
                }
                if (!isCurrent()) return;
                pending.liveComps = false;
                if (warningMsg) {
                  const warnings = [
                    ...(lastInspection?.inspectionId === inspectionId
                      ? lastInspection.warnings
                      : local.response.warnings),
                    warningMsg,
                  ];
                  emitPatch({ liveComps, warnings });
                } else {
                  emitPatch({ liveComps });
                }
              })(),
            );
          }

          if (pendingAi) {
            void Promise.allSettled(enrichTasks).then(() => {
              if (!isCurrent()) return;
              const target = lastInspection?.inspectionId === inspectionId ? lastInspection : phase1Result;
              if (!aiAdvisor.shouldAutoAdvise(target)) {
                pending.ai = false;
                emitPatch({});
                return;
              }
              void aiAdvisor
                .advise(target, buildSessionContext(), { signal })
                .then((aiRes) => {
                  if (!isCurrent()) return;
                  pending.ai = false;
                  if (aiRes.ok) {
                    lastAiAdvice = aiRes.verdict;
                    broadcastSse("ai_advice", aiRes.verdict);
                    emitPatch({ aiAdvice: aiRes.verdict });
                  } else {
                    emitPatch({});
                  }
                })
                .catch(() => {
                  if (!isCurrent()) return;
                  pending.ai = false;
                  emitPatch({});
                });
            });
          }
          return;
        }

        // Cancel any previous progressive enrichment so a stale patch never overwrites this inspect.
        activeEnrichAbort?.abort();
        activeEnrichAbort = null;
        currentInspectionId = null;

        const rates = await resolveRates(league);
        const result = await inspectOverlayItem(
          {
            rawText: rawTextCandidate,
            targets,
            slot: explicitInspectSlot ?? undefined,
            liveComps: record.liveComps === true,
            league,
            leagueStage,
            broadcast: shouldBroadcast,
            source,
          },
          {
            defaultLeague: opts.league,
            defaultLeagueStage: opts.leagueStage,
            loadedBuild: inspectLoadedBuild,
            exchangeRates: rates,
          },
        );

        lastInspection = result;
        lastInspectionMeta = {
          inspectedAtMs: Date.now(),
          buildPath: explicitInspectBuildPath ?? loadedBuild?.path ?? null,
          slot: explicitInspectSlot,
          applied: false,
        };
        if (shouldBroadcast) {
          broadcastSse("inspect", result);
        }
        triggerAutoAiIfEligible(result);

        sendJson(req, res, 200, result);
        return;
      }

      if (req.method === "POST" && pathname === "/api/build") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const buildPath = (parsedBody as Record<string, unknown>).buildPath;
        if (typeof buildPath !== "string" || !buildPath.trim()) {
          loadedBuild = null;
          buildLockedByUser = true;
          buildError = null;
          cachedLocalBuilds = null;
          pobCompareCache.clear();
          broadcastSse("build", { loaded: false });
          sendJson(req, res, 200, { ok: true, build: { loaded: false } });
          return;
        }
        const trimmedBuildPath = buildPath.trim();
        if (extname(trimmedBuildPath).toLowerCase() !== ".xml") {
          throw new BadRequestError("buildPath must point to a .xml Path of Building file");
        }
        try {
          loadedBuild = loadBuildFromPath(trimmedBuildPath, false, true);
        } catch (err) {
          throw new BadRequestError(err instanceof Error ? err.message : "Failed to load .xml build file");
        }
        buildLockedByUser = true;
        buildError = null;
        cachedLocalBuilds = null;
        pobCompareCache.clear();
        const summary = getBuildSummary();
        broadcastSse("build", summary);
        sendJson(req, res, 200, { ok: true, build: summary });
        return;
      }

      sendJson(req, res, 404, { ok: false, error: `Route not found: ${req.method} ${pathname}` });
    } catch (err) {
      if (res.headersSent) {
        try {
          res.end();
        } catch {
          // Ignore
        }
        return;
      }
      if (err instanceof BodyTooLargeError) {
        sendJson(req, res, 413, { ok: false, error: err.message });
        return;
      }
      if (err instanceof UnsupportedMediaTypeError) {
        sendJson(req, res, 415, { ok: false, error: err.message });
        return;
      }
      if (err instanceof BadRequestError) {
        sendJson(req, res, 400, { ok: false, error: err.message });
        return;
      }
      sendJson(req, res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : "Internal server error",
      });
    }
  });

  // Enforce loopback binding even if a caller invokes server.listen(port) without a host.
  const rawListen = server.listen.bind(server);
  server.listen = ((...args: unknown[]) => {
    if (args.length === 0) {
      return rawListen(opts.port ?? DEFAULT_OVERLAY_PORT, defaultHost);
    }
    const first = args[0];
    if (first && typeof first === "object" && !Array.isArray(first)) {
      const listenOpts = { ...(first as Record<string, unknown>) };
      const chosenHost = typeof listenOpts.host === "string" ? listenOpts.host : defaultHost;
      listenOpts.host = assertAllowedHost(chosenHost, mode, authToken);
      args[0] = listenOpts;
      return (rawListen as (...a: unknown[]) => http.Server)(...args);
    }
    if (typeof first === "number") {
      if (typeof args[1] === "string") {
        args[1] = assertAllowedHost(args[1], mode, authToken);
        return (rawListen as (...a: unknown[]) => http.Server)(...args);
      }
      const cb = typeof args[1] === "function" ? args[1] : undefined;
      return cb ? rawListen(first, defaultHost, cb as () => void) : rawListen(first, defaultHost);
    }
    return (rawListen as (...a: unknown[]) => http.Server)(...args);
  }) as typeof server.listen;

  server.on("close", cleanup);

  return server;
}

/**
 * Starts the local overlay companion server on `127.0.0.1` (default port `4320`,
 * or `0` for an ephemeral test port) and returns a handle with `close()`.
 */
export async function startOverlayServer(opts: OverlayServerOptions = {}): Promise<RunningOverlayServer> {
  const mode: "local" | "gfn" = opts.mode === "gfn" ? "gfn" : "local";
  const authToken = opts.authToken?.trim() || (mode === "gfn" ? randomBytes(32).toString("hex") : undefined);
  const host = assertAllowedHost(opts.host ?? DEFAULT_OVERLAY_HOST, mode, authToken);
  const requestedPort = opts.port ?? DEFAULT_OVERLAY_PORT;
  const server = createOverlayServer({ ...opts, mode, authToken, host, port: requestedPort });

  await new Promise<void>((resolvePromise, rejectPromise) => {
    const onError = (err: Error) => {
      server.off("listening", onListening);
      rejectPromise(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolvePromise();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(requestedPort, host);
  });

  const addr = server.address();
  const actualPort = addr && typeof addr === "object" ? addr.port : requestedPort;
  const actualHost = addr && typeof addr === "object" && addr.address === "::1" ? "[::1]" : host;

  return {
    server,
    host,
    port: actualPort,
    url: `http://${actualHost}:${actualPort}`,
    mode,
    ...(authToken
      ? { authToken, accessUrl: `http://${actualHost}:${actualPort}/?token=${authToken}` }
      : {}),
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}
