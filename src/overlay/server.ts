import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { basename, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NoEngineError, runWhatIf } from "../character/whatif.js";
import { adviseMidCraft, type ClassifiedModEntry, type MidCraftResultWithClassifiedMods } from "../crafting/midcraft.js";
import { MAX_ITEM_TEXT_BYTES, parsePoe2Item, type ParsedPoe2ItemWithCatalyst } from "../crafting/parser.js";
import { resolveBundledModPool } from "../data/pools.js";
import { loadLiveCalibrationProfile, recordLiveCalibrationObservation } from "../economy/calibration.js";
import { priceItemWithComps, type CompPriceResult } from "../economy/compPricing.js";
import { isTabletItem, isWaystoneItem } from "../economy/endgamePricing.js";
import { pricePoe2Item, type LeaguePricingStage, type PricingCalibrationProfile, type ZeroCompPriceEstimate } from "../economy/pricing.js";
import {
  listTabletRollProfiles,
  triagePrecursorTablet,
  type TabletRollProfile,
  type TabletTriageResult,
} from "../economy/tabletTriage.js";
import { EXILE_MCP_VERSION } from "../mcp/server.js";
import { fetchPoe2ScoutPrices, type Poe2ScoutPricesResult } from "../meta/fetchers.js";
import { engineStatus } from "../pob/engine.js";
import { listLocalPobBuilds, readLocalPobBuild, type LocalPobBuildEntry } from "../pob/localDiscovery.js";
import { simulateMapClear, type MapClearResult } from "../pob/mapClear.js";
import { parsePobBuild, type ParsedPobBuild } from "../pob/parser.js";
import { compilePoe2Regex, type CompileRegexInput } from "../regex/compiler.js";
import { fetchExchangeRates, type ExchangeRates } from "../trade/exchange.js";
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

export const DEFAULT_OVERLAY_HOST = "127.0.0.1";
export const DEFAULT_OVERLAY_PORT = 4320;
export const MAX_OVERLAY_BODY_BYTES = 64 * 1024; // 64 KiB cap

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const EXCHANGE_RATE_CACHE_TTL_MS = 5 * 60_000;
const SPARKLINE_CACHE_TTL_MS = 5 * 60_000;
const SPARKLINE_HISTORY_TTL_MS = 7 * 24 * 60 * 60_000;
const SPARKLINE_MAX_POINTS = 28;
const SPARKLINE_FETCH_TIMEOUT_MS = 4_000;
const MAX_SESSION_REPORTS = 200;
const MAX_TABLET_TRIAGE_LOG = 100;

export interface SerializedTabletChaseMod {
  key: string;
  label: string;
  minSlamRoll?: number;
  slamEligible?: boolean;
  regexTerm: string;
}

export interface SerializedTabletRollProfile {
  tabletType: TabletRollProfile["tabletType"];
  displayName: string;
  chaseMods: SerializedTabletChaseMod[];
  synergyCombos: TabletRollProfile["synergyCombos"];
  rollUntilRegex: string;
  slamAdvice: string;
}

export interface TabletTriageSummary {
  JACKPOT: number;
  SLAM: number;
  DUMP: number;
}

export interface TabletTriageLogEntry extends TabletTriageResult {
  id: string;
  triagedAt: string;
}

function serializeTabletProfile(profile: TabletRollProfile): SerializedTabletRollProfile {
  return {
    tabletType: profile.tabletType,
    displayName: profile.displayName,
    chaseMods: profile.chaseMods.map(({ key, label, minSlamRoll, slamEligible, regexTerm }) => ({
      key,
      label,
      ...(minSlamRoll !== undefined ? { minSlamRoll } : {}),
      ...(slamEligible !== undefined ? { slamEligible } : {}),
      regexTerm,
    })),
    synergyCombos: profile.synergyCombos,
    rollUntilRegex: profile.rollUntilRegex,
    slamAdvice: profile.slamAdvice,
  };
}

export type RegexCompileDomain = "waystone" | "tablet" | "vendor";

export interface RegexCompileResponse {
  ok: true;
  domain: RegexCompileDomain;
  regex: string;
  length: number;
  maxChars: number;
  falsePositives: number;
  falseNegatives: number;
  avoided: string[];
  wanted: string[];
  omitted: string[];
  warnings: string[];
}

export interface SparklineResponse {
  ok: true;
  name: string;
  unit: "div" | "ex";
  points: number[];
  changePct: number | null;
  source: "poe2scout" | "unavailable";
}

export type OverlayInspectSource = "clipboard" | "manual" | "ocr";

export interface SessionReportEntry {
  id: string;
  type: "sale" | "craft";
  timestamp: string;
  outcome?: "hit" | "missed";
  soldForText?: string;
  soldDiv?: number | null;
  soldEx?: number | null;
  soldChaos?: number | null;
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
  /** Optional custom poe2scout loader for `/api/sparkline` (defaults to cached `fetchPoe2ScoutPrices` outside Vitest). */
  fetchPoe2ScoutPricesFn?: (opts: { league?: string; category?: string }) => Promise<Poe2ScoutPricesResult>;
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
}

export interface OverlayInspectResponse {
  ok: true;
  inspectedAt: string;
  source: OverlayInspectSource;
  item: ParsedPoe2ItemWithCatalyst;
  isTablet: boolean;
  isWaystone: boolean;
  tabletTriage?: TabletTriageResult | null;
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

function loadBuildFromPath(buildPath: string, autoMatched = false): LoadedOverlayBuild {
  const loaded = readLocalPobBuild(buildPath);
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

export async function inspectOverlayItem(
  reqBody: OverlayInspectRequest,
  context: {
    defaultLeague?: string;
    defaultLeagueStage?: LeaguePricingStage;
    loadedBuild?: LoadedOverlayBuild | null;
    exchangeRates?: ExchangeRates | null;
    calibration?: PricingCalibrationProfile;
  } = {},
): Promise<OverlayInspectResponse> {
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

  let liveComps: CompPriceResult | null = null;
  if (reqBody.liveComps) {
    try {
      liveComps = await priceItemWithComps({
        item_text: rawText,
        league,
        league_stage: leagueStage,
        divine_in_exalted: rates?.exaltedPerDivine ?? undefined,
        chaos_per_divine: rates?.chaosPerDivine ?? undefined,
        liveComps: true,
      });
    } catch (err) {
      warnings.push(`Live comps unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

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
    try {
      activeBuild = loadBuildFromPath(reqBody.buildPath.trim());
    } catch (err) {
      warnings.push(`Failed to load build "${reqBody.buildPath}": ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const pobCompare = activeBuild && !tablet && !waystone
    ? await computePobComparison(item, rawText, activeBuild, reqBody.slot)
    : null;

  let mapClear: MapClearResult | null = null;
  if (waystone && activeBuild) {
    try {
      mapClear = simulateMapClear(activeBuild.parsed, { waystoneText: rawText });
    } catch (err) {
      warnings.push(`Map-clear check skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  const tabletTriage = tablet ? triagePrecursorTablet(rawText, { league }) : null;

  return {
    ok: true,
    inspectedAt: new Date().toISOString(),
    source,
    item,
    isTablet: tablet,
    isWaystone: waystone,
    ...(tabletTriage ? { tabletTriage } : {}),
    resolvedPool: pool?.itemClass ?? null,
    slots,
    price,
    ...(reqBody.liveComps ? { liveComps } : {}),
    midcraft,
    pobCompare,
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

  const aiAdvisor = opts.aiAdvisor ?? new AiAdvisor({ samplingBridge: opts.samplingBridge });
  const stashWatcher = opts.stashWatcher ?? new StashWatcher({ league: opts.league });
  const sessionReports: SessionReportEntry[] = [];
  const tabletTriageLog: TabletTriageLogEntry[] = [];
  let tabletTriageSeq = 0;

  const getTabletTriageSummary = (): TabletTriageSummary => {
    const summary: TabletTriageSummary = { JACKPOT: 0, SLAM: 0, DUMP: 0 };
    for (const entry of tabletTriageLog) {
      summary[entry.bucket] += 1;
    }
    return summary;
  };

  const recordTabletTriage = (triage: TabletTriageResult): { entry: TabletTriageLogEntry; summary: TabletTriageSummary } => {
    tabletTriageSeq += 1;
    const entry: TabletTriageLogEntry = {
      ...triage,
      id: `tablet-${Date.now()}-${tabletTriageSeq}`,
      triagedAt: new Date().toISOString(),
    };
    tabletTriageLog.unshift(entry);
    if (tabletTriageLog.length > MAX_TABLET_TRIAGE_LOG) {
      tabletTriageLog.length = MAX_TABLET_TRIAGE_LOG;
    }
    const summary = getTabletTriageSummary();
    broadcastSse("tablet_triage", { entry, summary, entries: tabletTriageLog.slice(0, MAX_TABLET_TRIAGE_LOG) });
    return { entry, summary };
  };

  let trackerState: ClientLogState = createInitialClientLogState();
  let lastInspection: OverlayInspectResponse | null = null;
  let lastAiAdvice: AiVerdict | null = null;
  let loadedBuild: LoadedOverlayBuild | null = null;
  let buildLockedByUser = Boolean(opts.buildPath?.trim());
  let buildError: string | null = null;

  let cachedRates: { fetchedAtMs: number; rates: ExchangeRates } | null = null;
  const sparklineCategoryCache = new Map<string, { fetchedAtMs: number; result: Poe2ScoutPricesResult }>();
  const sparklineHistory = new Map<string, Array<{ at: number; priceEx: number }>>();
  const resolveRates = async (league?: string): Promise<ExchangeRates | null> => {
    const targetLeague = league?.trim() || opts.league?.trim() || "Standard";
    const now = Date.now();
    if (cachedRates && now - cachedRates.fetchedAtMs < EXCHANGE_RATE_CACHE_TTL_MS) {
      return cachedRates.rates;
    }
    if (!opts.fetchExchangeRatesFn && process.env.VITEST) {
      return null;
    }
    try {
      const rates = opts.fetchExchangeRatesFn
        ? await opts.fetchExchangeRatesFn(targetLeague)
        : await fetchExchangeRates(targetLeague);
      if (rates && (rates.exaltedPerDivine || rates.chaosPerDivine)) {
        cachedRates = { fetchedAtMs: now, rates };
        stashWatcher.setExchangeRates({
          exaltedPerDivine: rates.exaltedPerDivine,
          chaosPerDivine: rates.chaosPerDivine,
        });
        return rates;
      }
      return rates;
    } catch {
      return null;
    }
  };

  const resolveSparkline = async (name: string, rawCategory?: string, league?: string): Promise<SparklineResponse> => {
    const trimmedName = name.trim().slice(0, 120);
    if (!trimmedName) {
      return { ok: true, name: "", unit: "ex", points: [], changePct: null, source: "unavailable" };
    }
    const category = (rawCategory?.trim() || "currency").toLowerCase().slice(0, 48);
    const targetLeague = league?.trim() || opts.league?.trim() || "Standard";
    const cacheKey = `${targetLeague.toLowerCase()}|${category}`;

    if (!opts.fetchPoe2ScoutPricesFn && process.env.VITEST) {
      return { ok: true, name: trimmedName, unit: "ex", points: [], changePct: null, source: "unavailable" };
    }

    try {
      const now = Date.now();
      let result: Poe2ScoutPricesResult | null = null;
      const cached = sparklineCategoryCache.get(cacheKey);
      if (cached && now - cached.fetchedAtMs < SPARKLINE_CACHE_TTL_MS) {
        result = cached.result;
      } else {
        const loader = opts.fetchPoe2ScoutPricesFn
          ? opts.fetchPoe2ScoutPricesFn({ league: targetLeague, category })
          : fetchPoe2ScoutPrices({ league: targetLeague, category, useCache: true });
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        const timedResult = await Promise.race([
          loader,
          new Promise<null>((resolveTimeout) => {
            timeoutHandle = setTimeout(() => resolveTimeout(null), SPARKLINE_FETCH_TIMEOUT_MS);
            timeoutHandle.unref?.();
          }),
        ]).finally(() => {
          if (timeoutHandle) clearTimeout(timeoutHandle);
        });
        if (!timedResult) {
          return { ok: true, name: trimmedName, unit: "ex", points: [], changePct: null, source: "unavailable" };
        }
        result = timedResult;
        sparklineCategoryCache.set(cacheKey, { fetchedAtMs: now, result });
      }

      const nameLower = trimmedName.toLowerCase();
      const matched =
        result.items.find((it) => it.name.toLowerCase() === nameLower) ??
        result.items.find((it) => it.name.toLowerCase().includes(nameLower) || nameLower.includes(it.name.toLowerCase()));
      if (!matched) {
        return { ok: true, name: trimmedName, unit: "ex", points: [], changePct: null, source: "unavailable" };
      }

      const exPerDiv = cachedRates?.rates.exaltedPerDivine ?? null;
      const extra = matched as unknown as Record<string, unknown>;
      const rawSeries = Array.isArray(extra.sparkline)
        ? extra.sparkline
        : Array.isArray(extra.priceHistory)
          ? extra.priceHistory
          : null;

      let seriesEx: number[] = [];
      if (rawSeries && rawSeries.length > 0) {
        seriesEx = rawSeries
          .map((v) => (typeof v === "number" ? v : v && typeof v === "object" ? Number((v as Record<string, unknown>).price ?? (v as Record<string, unknown>).value) : NaN))
          .filter((n) => Number.isFinite(n) && n > 0)
          .slice(-SPARKLINE_MAX_POINTS);
      } else if (typeof matched.priceEx === "number" && Number.isFinite(matched.priceEx) && matched.priceEx > 0) {
        const histKey = `${cacheKey}|${matched.name.toLowerCase()}`;
        const cutoff = now - SPARKLINE_HISTORY_TTL_MS;
        const prev = (sparklineHistory.get(histKey) ?? []).filter((pt) => pt.at >= cutoff);
        const last = prev[prev.length - 1];
        if (!last || now - last.at >= 60_000 || last.priceEx !== matched.priceEx) {
          prev.push({ at: now, priceEx: matched.priceEx });
          if (prev.length > SPARKLINE_MAX_POINTS) {
            prev.splice(0, prev.length - SPARKLINE_MAX_POINTS);
          }
          sparklineHistory.set(histKey, prev);
        }
        seriesEx = prev.map((pt) => pt.priceEx);
      }

      if (seriesEx.length === 0) {
        return { ok: true, name: matched.name, unit: "ex", points: [], changePct: null, source: "unavailable" };
      }

      const latestEx = seriesEx[seriesEx.length - 1]!;
      const useDiv = Boolean(exPerDiv && exPerDiv > 0 && latestEx >= exPerDiv);
      const divisor = useDiv ? exPerDiv! : 1;
      const points = seriesEx.map((v) => Number((v / divisor).toFixed(useDiv ? 2 : 1)));
      const first = points[0]!;
      const last = points[points.length - 1]!;
      const changePct = points.length >= 2 && first > 0 ? Number((((last - first) / first) * 100).toFixed(1)) : null;

      return {
        ok: true,
        name: matched.name,
        unit: useDiv ? "div" : "ex",
        points,
        changePct,
        source: "poe2scout",
      };
    } catch {
      return { ok: true, name: trimmedName, unit: "ex", points: [], changePct: null, source: "unavailable" };
    }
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
    let availableLocalBuilds: LocalPobBuildEntry[] = [];
    try {
      availableLocalBuilds = listLocalPobBuilds().slice(0, 20);
    } catch {
      availableLocalBuilds = [];
    }
    let pobEngineMode = "none";
    try {
      pobEngineMode = (await engineStatus()).mode;
    } catch {
      pobEngineMode = "none";
    }

    const urlHost = bound.host === "::1" ? "[::1]" : bound.host;
    return {
      ok: true,
      service: "exile-mcp-overlay",
      version: EXILE_MCP_VERSION,
      host: bound.host,
      port: bound.port,
      url: `http://${urlHost}:${bound.port}`,
      mode,
      authRequired: Boolean(authToken),
      clientLogAvailable: Boolean(resolvedClientLogPath),
      clientLog: {
        path: resolvedClientLogPath,
        watching: Boolean(tailer),
        candidates: getDefaultClientLogPaths(),
      },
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
      recentReports: sessionReports.slice(0, 20),
      tabletTriageSummary: getTabletTriageSummary(),
      tabletTriageLog: tabletTriageLog.slice(0, MAX_TABLET_TRIAGE_LOG),
      lastInspection,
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
          let allowedSameHostTunnel = false;
          if (mode === "gfn") {
            try {
              const u = new URL(trimmedOrigin);
              const reqHost = String(req.headers.host ?? "").trim().toLowerCase();
              allowedSameHostTunnel =
                (u.protocol === "https:" || u.protocol === "http:") &&
                reqHost.length > 0 &&
                u.host.toLowerCase() === reqHost;
            } catch {
              allowedSameHostTunnel = false;
            }
          }
          if (!isLoopbackOriginHeader(trimmedOrigin) && !allowedSameHostTunnel) {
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

      if (req.method === "GET" && pathname === "/api/status") {
        const status = await buildStatusPayload(server);
        sendJson(req, res, 200, status);
        return;
      }

      if (req.method === "GET" && pathname === "/api/sparkline") {
        const name = urlObj.searchParams.get("name") ?? "";
        const category = urlObj.searchParams.get("category") ?? "currency";
        const league = urlObj.searchParams.get("league") ?? undefined;
        const payload = await resolveSparkline(name, category, league);
        sendJson(req, res, 200, payload);
        return;
      }

      if (req.method === "GET" && pathname === "/api/tablets/profiles") {
        sendJson(req, res, 200, {
          ok: true,
          profiles: listTabletRollProfiles().map(serializeTabletProfile),
        });
        return;
      }

      if (req.method === "POST" && pathname === "/api/tablets/triage") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const record = parsedBody as Record<string, unknown>;
        const rawTextCandidate = typeof record.rawText === "string" ? record.rawText : null;
        if (!rawTextCandidate || rawTextCandidate.trim().length === 0) {
          throw new BadRequestError("rawText must be a non-empty string");
        }
        if (Buffer.byteLength(rawTextCandidate, "utf8") > MAX_ITEM_TEXT_BYTES) {
          throw new BodyTooLargeError();
        }
        const league = typeof record.league === "string" ? record.league.trim() || undefined : opts.league;
        const triage = triagePrecursorTablet(rawTextCandidate, { league });
        const { entry, summary } = recordTabletTriage(triage);
        sendJson(req, res, 200, { ok: true, triage: entry, summary });
        return;
      }

      if (req.method === "POST" && pathname === "/api/tablets/clear") {
        assertJsonContentType(req);
        await readJsonBodyWithCap(req);
        tabletTriageLog.length = 0;
        const summary = getTabletTriageSummary();
        broadcastSse("tablet_triage", { entry: null, summary, entries: [], cleared: true });
        sendJson(req, res, 200, { ok: true, summary });
        return;
      }

      if (req.method === "POST" && pathname === "/api/regex/compile") {
        assertJsonContentType(req);
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const record = parsedBody as Record<string, unknown>;
        const rawDomain = typeof record.domain === "string" ? record.domain.trim().toLowerCase() : "waystone";
        if (rawDomain !== "waystone" && rawDomain !== "tablet" && rawDomain !== "vendor") {
          throw new BadRequestError('domain must be "waystone", "tablet", or "vendor"');
        }
        const domain: RegexCompileDomain = rawDomain;

        const cleanStringList = (val: unknown): string[] =>
          Array.isArray(val)
            ? val
                .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
                .map((x) => x.trim().slice(0, 120))
                .slice(0, 40)
            : [];

        const avoid = cleanStringList(record.avoid);
        const want = cleanStringList(record.want);
        const presetRaw = typeof record.preset === "string" ? record.preset.trim() : "";
        const maxChars =
          typeof record.maxChars === "number" && Number.isFinite(record.maxChars)
            ? Math.max(20, Math.min(250, Math.floor(record.maxChars)))
            : 50;

        const compilerInput: CompileRegexInput = {
          domain,
          exclude: [...avoid],
          max_chars: maxChars,
          optimize_tokens: true,
          round10: true,
        };

        if (domain === "waystone") {
          const normalizedPreset = presetRaw.toLowerCase().replace(/\s*\/\s*/g, "/").replace(/\s+/g, "_");
          if (normalizedPreset === "rf/regen" || normalizedPreset === "rf_regen" || normalizedPreset === "rf" || normalizedPreset === "regen") {
            compilerInput.exclude = [
              ...(Array.isArray(compilerInput.exclude) ? compilerInput.exclude : []),
              "less_recovery",
              "minus_max_res",
              "ele_pen",
              "ignited_ground",
            ];
          } else if (normalizedPreset === "ci/es" || normalizedPreset === "ci_es") {
            compilerInput.build_preset = "es_ci";
          } else if (normalizedPreset === "life") {
            compilerInput.build_preset = "chaos_low";
          } else if (presetRaw) {
            compilerInput.build_preset = presetRaw;
          }

          const wantedMods: string[] = [];
          for (const term of want) {
            const numMatch = term.match(/(\d{1,3})/);
            const num = numMatch ? Math.max(1, Math.min(500, Number(numMatch[1]))) : null;
            if (/\bpack\s*size\b/i.test(term)) {
              compilerInput.min_pack_size = num ?? 20;
            } else if (/\bmonster\s*rarity\b/i.test(term)) {
              compilerInput.min_monster_rarity = num ?? 30;
            } else if (/\bwaystone\s*drop\b/i.test(term)) {
              compilerInput.min_waystone_drop = num ?? 100;
            } else if (/\bitem\s*rarity\b/i.test(term)) {
              compilerInput.min_item_rarity = num ?? 40;
            } else {
              wantedMods.push(term);
            }
          }
          if (wantedMods.length > 0) {
            compilerInput.wanted_mods = wantedMods;
            compilerInput.wanted_mods_match = "any";
          }
        } else if (want.length > 0) {
          compilerInput.any_match = want;
        }

        const compiled = compilePoe2Regex(compilerInput);
        const avoided = compiled.clauses
          .filter((c) => c.negated)
          .flatMap((c) => (c.matched_mods.length > 0 ? c.matched_mods : [c.label]));
        const wanted = compiled.clauses
          .filter((c) => !c.negated)
          .map((c) => c.label);

        const response: RegexCompileResponse = {
          ok: true,
          domain,
          regex: compiled.regex,
          length: compiled.char_length,
          maxChars: compiled.max_chars,
          falsePositives: compiled.false_positives,
          falseNegatives: compiled.false_negatives,
          avoided: avoided.length > 0 ? avoided : avoid,
          wanted: wanted.length > 0 ? wanted : want,
          omitted: compiled.omitted_clauses,
          warnings: compiled.warnings,
        };
        sendJson(req, res, 200, response);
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
        sendJson(req, res, 200, { ok: true, report: entry, totalReports: sessionReports.length });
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
            tabletTriageSummary: getTabletTriageSummary(),
            tabletTriageLog: tabletTriageLog.slice(0, MAX_TABLET_TRIAGE_LOG),
            lastInspection,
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

        const league = typeof record.league === "string" ? record.league : undefined;
        const rates = await resolveRates(league);
        const result = await inspectOverlayItem(
          {
            rawText: rawTextCandidate,
            targets,
            slot: typeof record.slot === "string" ? record.slot : undefined,
            liveComps: record.liveComps === true,
            league,
            leagueStage:
              record.leagueStage === "day1_3" ||
              record.leagueStage === "week1_2" ||
              record.leagueStage === "mid_late"
                ? record.leagueStage
                : undefined,
            buildPath: typeof record.buildPath === "string" ? record.buildPath : undefined,
            broadcast: record.broadcast !== false,
            source: record.source === "ocr" || record.source === "manual" ? record.source : "clipboard",
          },
          {
            defaultLeague: opts.league,
            defaultLeagueStage: opts.leagueStage,
            loadedBuild,
            exchangeRates: rates,
          },
        );

        lastInspection = result;
        if (pathname === "/api/inspect" && result.isTablet && result.tabletTriage) {
          recordTabletTriage(result.tabletTriage);
        }
        if (record.broadcast !== false) {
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
          broadcastSse("build", { loaded: false });
          sendJson(req, res, 200, { ok: true, build: { loaded: false } });
          return;
        }
        const trimmedBuildPath = buildPath.trim();
        if (extname(trimmedBuildPath).toLowerCase() !== ".xml") {
          throw new BadRequestError("buildPath must point to a .xml Path of Building file");
        }
        try {
          loadedBuild = loadBuildFromPath(trimmedBuildPath, false);
        } catch (err) {
          throw new BadRequestError(err instanceof Error ? err.message : "Failed to load .xml build file");
        }
        buildLockedByUser = true;
        buildError = null;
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
