import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http, { type IncomingMessage, type ServerResponse } from "node:http";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NoEngineError, runWhatIf } from "../character/whatif.js";
import { adviseMidCraft, type ClassifiedModEntry, type MidCraftResultWithClassifiedMods } from "../crafting/midcraft.js";
import { MAX_ITEM_TEXT_BYTES, parsePoe2Item, type ParsedPoe2ItemWithCatalyst } from "../crafting/parser.js";
import { resolveBundledModPool } from "../data/pools.js";
import { priceItemWithComps, type CompPriceResult } from "../economy/compPricing.js";
import { pricePoe2Item, type LeaguePricingStage, type ZeroCompPriceEstimate } from "../economy/pricing.js";
import { EXILE_MCP_VERSION } from "../mcp/server.js";
import { engineStatus } from "../pob/engine.js";
import { listLocalPobBuilds, readLocalPobBuild, type LocalPobBuildEntry } from "../pob/localDiscovery.js";
import { parsePobBuild, type ParsedPobBuild } from "../pob/parser.js";
import type { ModPoolSpec } from "../types.js";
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

export const DEFAULT_OVERLAY_HOST = "127.0.0.1";
export const DEFAULT_OVERLAY_PORT = 4320;
export const MAX_OVERLAY_BODY_BYTES = 64 * 1024; // 64 KiB cap

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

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
}

export interface OverlayInspectResponse {
  ok: true;
  inspectedAt: string;
  item: ParsedPoe2ItemWithCatalyst;
  resolvedPool: string | null;
  slots: OverlaySlotsSummary;
  price: ZeroCompPriceEstimate;
  liveComps?: CompPriceResult | null;
  midcraft: MidCraftResultWithClassifiedMods | null;
  pobCompare: OverlayPobCompareResult | null;
  warnings: string[];
}

export interface LoadedOverlayBuild {
  name: string;
  path: string;
  xml: string;
  parsed: ParsedPobBuild;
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
  const candidates = [
    explicitPath?.trim(),
    fileURLToPath(new URL("../../apps/overlay/index.html", import.meta.url)),
    resolve(process.cwd(), "apps/overlay/index.html"),
  ].filter((p): p is string => Boolean(p));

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

function sendJson(req: IncomingMessage, res: ServerResponse, status: number, payload: unknown): void {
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

function loadBuildFromPath(buildPath: string): LoadedOverlayBuild {
  const loaded = readLocalPobBuild(buildPath);
  const parsed = parsePobBuild(loaded.xml);
  return {
    name: loaded.name || basename(loaded.path),
    path: loaded.path,
    xml: loaded.xml,
    parsed,
  };
}

export function inferPobSlotFromItem(item: ParsedPoe2ItemWithCatalyst): string | null {
  const cls = (item.itemClass ?? "").toLowerCase();
  const base = (item.baseType ?? "").toLowerCase();
  const text = `${cls} ${base}`;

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

function computeFallbackSlots(item: ParsedPoe2ItemWithCatalyst): OverlaySlotsSummary {
  const isGear = item.rarity === "normal" || item.rarity === "magic" || item.rarity === "rare";
  const maxPrefixes = item.rarity === "magic" ? 1 : isGear ? 3 : 0;
  const maxSuffixes = item.rarity === "magic" ? 1 : isGear ? 3 : 0;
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
  const rareMax = isGear ? 3 : 0;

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
  const maxPrefixes = item.rarity === "magic" ? 1 : (pool.maxPrefixes ?? 3);
  const maxSuffixes = item.rarity === "magic" ? 1 : (pool.maxSuffixes ?? 3);
  const usedPrefixes = Math.max(0, maxPrefixes - mid.open_prefixes);
  const usedSuffixes = Math.max(0, maxSuffixes - mid.open_suffixes);

  return {
    openPrefixes: mid.open_prefixes,
    openSuffixes: mid.open_suffixes,
    rareOpenPrefixes: mid.rare_open_prefixes ?? Math.max(0, (pool.maxPrefixes ?? 3) - usedPrefixes),
    rareOpenSuffixes: mid.rare_open_suffixes ?? Math.max(0, (pool.maxSuffixes ?? 3) - usedSuffixes),
    usedPrefixes,
    usedSuffixes,
    maxPrefixes,
    maxSuffixes,
    classifiedMods: mid.classified_mods,
    whittlingTarget: mid.whittling_target ?? null,
  };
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

  const equipped = build.parsed.items.find((it) => it.slot.toLowerCase() === targetSlot.toLowerCase()) ?? null;
  const equippedSummary = equipped
    ? { name: equipped.name, base: equipped.base, rarity: equipped.rarity }
    : null;

  const status = await engineStatus();
  if (status.mode === "none") {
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
      mode: status.mode,
      slot: targetSlot,
      buildName: build.name,
      equippedItem: equippedSummary,
      note: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function inspectOverlayItem(
  reqBody: OverlayInspectRequest,
  context: {
    defaultLeague?: string;
    defaultLeagueStage?: LeaguePricingStage;
    loadedBuild?: LoadedOverlayBuild | null;
  } = {},
): Promise<OverlayInspectResponse> {
  const rawText = reqBody.rawText;
  const targets = Array.isArray(reqBody.targets)
    ? reqBody.targets.filter((t): t is string => typeof t === "string" && t.trim().length > 0).map((t) => t.trim())
    : [];
  const warnings: string[] = [];

  const item = parsePoe2Item(rawText);
  const pool =
    (item.baseType ? resolveBundledModPool(item.baseType) : null) ??
    (item.itemClass ? resolveBundledModPool(item.itemClass) : null);

  const league = reqBody.league?.trim() || context.defaultLeague;
  const leagueStage = reqBody.leagueStage ?? context.defaultLeagueStage;

  const price = pricePoe2Item({
    item_text: rawText,
    pool,
    league,
    league_stage: leagueStage,
  });

  let liveComps: CompPriceResult | null = null;
  if (reqBody.liveComps) {
    try {
      liveComps = await priceItemWithComps({
        item_text: rawText,
        league,
        league_stage: leagueStage,
        liveComps: true,
      });
    } catch (err) {
      warnings.push(`Live comps unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  let slots: OverlaySlotsSummary;
  let midcraft: MidCraftResultWithClassifiedMods | null = null;
  const isCraftableRarity = item.rarity === "normal" || item.rarity === "magic" || item.rarity === "rare";

  if (pool && isCraftableRarity) {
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
    if (!pool && isCraftableRarity) {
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

  const pobCompare = activeBuild
    ? await computePobComparison(item, rawText, activeBuild, reqBody.slot)
    : null;

  return {
    ok: true,
    inspectedAt: new Date().toISOString(),
    item,
    resolvedPool: pool?.itemClass ?? null,
    slots,
    price,
    ...(reqBody.liveComps ? { liveComps } : {}),
    midcraft,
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

  let trackerState: ClientLogState = createInitialClientLogState();
  let lastInspection: OverlayInspectResponse | null = null;
  let loadedBuild: LoadedOverlayBuild | null = null;
  let buildError: string | null = null;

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

  if (shouldWatchLog && resolvedClientLogPath) {
    tailer = createClientLogTailer(
      resolvedClientLogPath,
      (evt: ClientLogEvent) => {
        trackerState = applyClientLogEvent(trackerState, evt);
        broadcastSse("log", { event: evt, tracker: trackerState });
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

    return {
      ok: true,
      service: "exile-mcp-overlay",
      version: EXILE_MCP_VERSION,
      host: bound.host,
      port: bound.port,
      url: `http://${bound.host}:${bound.port}`,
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
        loaded: Boolean(loadedBuild),
        name: loadedBuild?.name ?? null,
        path: loadedBuild?.path ?? null,
        className: loadedBuild?.parsed.className ?? null,
        ascendancy: loadedBuild?.parsed.ascendancy ?? null,
        level: loadedBuild?.parsed.level ?? null,
        mainSkill: loadedBuild?.parsed.mainSkill ?? null,
        pobEngineMode,
        pobEngineAvailable: pobEngineMode !== "none",
        error: buildError,
        availableLocalBuilds,
      },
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

      if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        if (!existsSync(htmlPath)) {
          sendJson(req, res, 404, { ok: false, error: `Overlay UI not found at ${htmlPath}` });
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
            build: loadedBuild
              ? {
                  loaded: true,
                  name: loadedBuild.name,
                  className: loadedBuild.parsed.className,
                  ascendancy: loadedBuild.parsed.ascendancy,
                  level: loadedBuild.parsed.level,
                  mainSkill: loadedBuild.parsed.mainSkill,
                }
              : { loaded: false },
            lastInspection,
          })}\n\n`,
        );
        return;
      }

      if (req.method === "POST" && (pathname === "/api/inspect" || pathname === "/api/compare")) {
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

        const result = await inspectOverlayItem(
          {
            rawText: rawTextCandidate,
            targets,
            slot: typeof record.slot === "string" ? record.slot : undefined,
            liveComps: record.liveComps === true,
            league: typeof record.league === "string" ? record.league : undefined,
            leagueStage:
              record.leagueStage === "day1_3" ||
              record.leagueStage === "week1_2" ||
              record.leagueStage === "mid_late"
                ? record.leagueStage
                : undefined,
            buildPath: typeof record.buildPath === "string" ? record.buildPath : undefined,
            broadcast: record.broadcast !== false,
          },
          {
            defaultLeague: opts.league,
            defaultLeagueStage: opts.leagueStage,
            loadedBuild,
          },
        );

        lastInspection = result;
        if (record.broadcast !== false) {
          broadcastSse("inspect", result);
        }

        sendJson(req, res, 200, result);
        return;
      }

      if (req.method === "POST" && pathname === "/api/build") {
        const parsedBody = await readJsonBodyWithCap(req);
        if (!parsedBody || typeof parsedBody !== "object" || Array.isArray(parsedBody)) {
          throw new BadRequestError("Request body must be a JSON object");
        }
        const buildPath = (parsedBody as Record<string, unknown>).buildPath;
        if (typeof buildPath !== "string" || !buildPath.trim()) {
          loadedBuild = null;
          buildError = null;
          broadcastSse("build", { loaded: false });
          sendJson(req, res, 200, { ok: true, build: { loaded: false } });
          return;
        }
        loadedBuild = loadBuildFromPath(buildPath.trim());
        buildError = null;
        const summary = {
          loaded: true,
          name: loadedBuild.name,
          path: loadedBuild.path,
          className: loadedBuild.parsed.className,
          ascendancy: loadedBuild.parsed.ascendancy,
          level: loadedBuild.parsed.level,
          mainSkill: loadedBuild.parsed.mainSkill,
        };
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
