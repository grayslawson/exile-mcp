#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import http from "node:http";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import { resolveDataPath } from "../paths.js";
import type { CurrencyPairQuote } from "../economy/arbitrage.js";
import type { LeaguePricingStage } from "../economy/pricing.js";
import type { ProfitCraftResaleOverride } from "../economy/profitCraft.js";
import type { NinjaSearchPreset } from "../meta/ninjaIndex.js";
import type { SpiritArchetype } from "../pob/spirit.js";
import type { FilterStrictness, FilterTheme } from "../filter/generator.js";
import type {
  PlayerMemoryExportResult,
  PlayerMemoryGetResult,
  PlayerMemoryImportResult,
  PlayerMemoryListCharactersResult,
} from "./memory.js";
import {
  ALLOWED_MCP_PROTOCOL_VERSIONS,
  createExileMcpMcpHandler,
  EXILE_MCP_PROMPTS,
  EXILE_MCP_RESOURCES,
  EXILE_MCP_TOOLS,
  EXILE_MCP_VERSION,
  parseLeagueMode,
  resolveTextOrFileInput,
  type JsonRpcRequest,
} from "./server.js";
import { getExposedToolsForProfile, resolveMcpProfile, type McpProfile } from "./profile.js";
const MAX_HTTP_BODY_BYTES = 2 * 1024 * 1024; // 2 MiB

interface ParsedArgs {
  positionals: string[];
  flags: Map<string, string | boolean>;
}

const BOOLEAN_CLI_FLAGS = new Set([
  "claude",
  "claude-desktop",
  "hermes",
  "openclaw",
  "cursor",
  "vscode",
  "windsurf",
  "codex",
  "antigravity",
  "gemini",
  "cline",
  "roo",
  "zed",
  "opencode",
  "t3",
  "all",
  "global",
  "http",
  "json",
  "help",
  "version",
  "avoid-hazards",
  "delirious",
  "corrupted",
  "fractured",
  "forgemarks",
  "essences",
  "ssf",
  "hazards",
  "lethal",
  "pob-only",
  "require-pob",
  "offline",
  "all-patches",
  "no-creators",
  "pin",
  "telemetry",
  "no-telemetry",
  "with-pob",
  "force",
  "dry-run",
  "check",
  "refresh-skills",
  "check-updates",
  "check-network",
  "list",
  "pricing",
  "real",
  "no-live",
  "allow-unauthenticated",
  "allow-local-files",
  "no-save",
  "exceptional",
  "execute",
  "no-execute",
  "sweetspot",
  "use-sweetspot",
  "sync",
  "hc",
  "hardcore",
  "heal-deprecated",
  "gfn",
  "compact",
  "copy",
  "inject-build-bases",
  "strip-paths",
  "include-archived",
  "nightly",
  "stable",
]);

export interface ReleaseChannelInfo {
  current: "stable" | "nightly";
  distTag: "latest" | "nightly";
  stableCadence: "weekly";
  nightlyCadence: "daily (05:00 UTC)";
  summary: string;
  switchToNightly: string;
  switchToStable: string;
}

export function getReleaseChannelInfo(version: string = EXILE_MCP_VERSION): ReleaseChannelInfo {
  const isNightly = /-nightly(?:\.|$)/i.test(version);
  return {
    current: isNightly ? "nightly" : "stable",
    distTag: isNightly ? "nightly" : "latest",
    stableCadence: "weekly",
    nightlyCadence: "daily (05:00 UTC)",
    summary: "Weekly stable releases (@latest) · Daily opt-in builds (@nightly, 05:00 UTC)",
    switchToNightly: "npx -y exile-mcp@nightly",
    switchToStable: "npx -y exile-mcp@latest",
  };
}

export function resolveUpgradeTargetTag(
  argv: readonly string[],
  currentVersion: string = EXILE_MCP_VERSION,
): "latest" | "nightly" {
  let explicit: "latest" | "nightly" | null = null;
  for (const arg of argv) {
    if (arg === "--") break;
    if (arg === "--nightly" || arg === "--nightly=true") explicit = "nightly";
    else if (arg === "--stable" || arg === "--stable=true") explicit = "latest";
  }
  if (explicit) return explicit;
  return /-nightly(?:\.|$)/i.test(currentVersion) ? "nightly" : "latest";
}

export function parseCliArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags.set(a.slice(2, eq), a.slice(eq + 1));
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-") && !["mcp", "craft", "pob", "regex", "trade", "econ", "meta", "hype", "knowledge", "eval", "doctor", "init", "setup-pob", "auth", "overlay", "filter", "map-clear", "telemetry", "report-sale", "upgrade", "update-data", "watch", "builds", "guides", "creators", "memory", "help"].includes(next)) {
          // Only consume value flags known to accept arguments if not boolean-only
          if (BOOLEAN_CLI_FLAGS.has(key)) {
            flags.set(key, true);
          } else {
            flags.set(key, next);
            i++;
          }
        } else {
          flags.set(key, true);
        }
      }
    } else if (a === "-h") {
      flags.set("help", true);
    } else if (a === "-v") {
      flags.set("version", true);
    } else {
      positionals.push(a);
    }
  }
  return { positionals, flags };
}

function strFlag(flags: Map<string, string | boolean>, ...keys: string[]): string | undefined {
  for (const k of keys) {
    const v = flags.get(k);
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  return undefined;
}

function numFlag(flags: Map<string, string | boolean>, ...keys: string[]): number | undefined {
  const s = strFlag(flags, ...keys);
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function boolFlag(flags: Map<string, string | boolean>, ...keys: string[]): boolean {
  return keys.some((k) => flags.get(k) === true || flags.get(k) === "true");
}

function listFlag(flags: Map<string, string | boolean>, ...keys: string[]): string[] {
  const s = strFlag(flags, ...keys);
  if (!s) return [];
  return s.split(",").map((x) => x.trim()).filter(Boolean);
}

async function resolvePobOrFile(input: string): Promise<string> {
  const { importBuild } = await import("../character/import.js");
  return (await importBuild(input)).xml;
}

function parseRarity(rarity?: string): "normal" | "magic" | "rare" | "unique" | "nonunique" | undefined {
  if (!rarity) return undefined;
  const r = rarity.trim().toLowerCase();
  if (r === "normal" || r === "magic" || r === "rare" || r === "unique" || r === "nonunique") return r;
  return undefined;
}

function sha256Buffer(value: string): Buffer {
  return crypto.createHash("sha256").update(value, "utf8").digest();
}

export function verifyBearerToken(authHeader: string | undefined, expectedToken: string): boolean {
  if (!authHeader) return false;
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const provided = sha256Buffer(m[1]!.trim());
  const expected = sha256Buffer(expectedToken);
  return crypto.timingSafeEqual(provided, expected);
}

function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

function isLoopbackOrigin(origin: string): boolean {
  try {
    const u = new URL(origin);
    if (u.protocol !== "http:" && u.protocol !== "https:") return false;
    return isLoopbackHost(u.hostname);
  } catch {
    return false;
  }
}

function isOriginAllowed(origin: string | undefined, allowedOrigins: Set<string>): boolean {
  if (!origin) return true; // Non-browser clients (curl, MCP clients, SDKs) omit Origin
  if (allowedOrigins.size > 0) {
    return allowedOrigins.has("*") || allowedOrigins.has(origin);
  }
  return isLoopbackOrigin(origin);
}

function copyToClipboard(text: string): boolean {
  const tryCmd = (cmd: string, args: string[], input: string | Buffer, encoding?: BufferEncoding): boolean => {
    const cp = spawnSync(cmd, args, encoding ? { input, encoding } : { input });
    return !cp.error && cp.status === 0;
  };
  if (process.platform === "win32") {
    return (
      tryCmd(
        "powershell",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())",
        ],
        text,
        "utf8",
      ) || tryCmd("clip", [], Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]))
    );
  }
  if (process.platform === "darwin") {
    return tryCmd("pbcopy", [], text, "utf8");
  }
  if (process.platform === "linux") {
    if (process.env.WAYLAND_DISPLAY && tryCmd("wl-copy", [], text, "utf8")) {
      return true;
    }
    return (
      tryCmd("xclip", ["-selection", "clipboard"], text, "utf8") ||
      tryCmd("xsel", ["--clipboard", "--input"], text, "utf8")
    );
  }
  return false;
}

function setCorsHeaders(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  allowedOrigins: Set<string>,
  sessionId?: string,
  mcpMethod?: string,
  mcpName?: string,
): void {
  const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : undefined;
  res.setHeader("Vary", "Origin");
  if (origin && isOriginAllowed(origin, allowedOrigins)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name",
  );
  res.setHeader(
    "Access-Control-Expose-Headers",
    "Mcp-Session-Id, Mcp-Protocol-Version, Mcp-Method, Mcp-Name",
  );
  const reqProto =
    typeof req.headers["mcp-protocol-version"] === "string"
      ? req.headers["mcp-protocol-version"].trim()
      : "";
  res.setHeader(
    "Mcp-Protocol-Version",
    ALLOWED_MCP_PROTOCOL_VERSIONS.has(reqProto) ? reqProto : "2026-07-28",
  );
  if (sessionId) res.setHeader("Mcp-Session-Id", sessionId);
  if (mcpMethod && !/[\x00-\x1f\x7f]/.test(mcpMethod)) res.setHeader("Mcp-Method", mcpMethod);
  if (mcpName && !/[\x00-\x1f\x7f]/.test(mcpName)) res.setHeader("Mcp-Name", mcpName);
}

async function readBodyWithLimit(req: http.IncomingMessage, res: http.ServerResponse): Promise<Buffer | null> {
  const declaredLen = Number(req.headers["content-length"] ?? 0);
  if (Number.isFinite(declaredLen) && declaredLen > MAX_HTTP_BODY_BYTES) {
    if (!res.headersSent && !res.writableEnded) {
      res.writeHead(413, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "Payload Too Large (max 2 MiB)" }));
    }
    req.resume();
    return null;
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  try {
    for await (const chunk of req) {
      const buf = chunk as Buffer;
      totalBytes += buf.length;
      if (totalBytes > MAX_HTTP_BODY_BYTES) {
        if (!res.headersSent && !res.writableEnded) {
          res.writeHead(413, { "content-type": "application/json", connection: "close" });
          res.end(JSON.stringify({ error: "Payload Too Large (max 2 MiB)" }));
        }
        req.resume();
        return null;
      }
      chunks.push(buf);
    }
  } catch {
    // Client aborted/disconnected mid-request — never crash the server.
    return null;
  }
  return Buffer.concat(chunks);
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

export function createExileMcpHttpServer(
  opts: {
    token?: string;
    dataPath?: string;
    patch?: string;
    defaultLeague?: string;
    corsOrigins?: string[];
    profile?: McpProfile;
    allowLocalFiles?: boolean;
  } = {},
) {
  const profile = resolveMcpProfile({ profile: opts.profile });
  const serverOpts = {
    dataPath: opts.dataPath,
    patch: opts.patch,
    defaultLeague: opts.defaultLeague,
    profile,
    allowLocalFiles: opts.allowLocalFiles ?? false,
  };
  const handle = createExileMcpMcpHandler(serverOpts);
  const token = opts.token?.trim() || process.env.EXILE_MCP_TOKEN?.trim() || "";
  const envCors = (process.env.EXILE_MCP_CORS_ORIGIN ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const allowedOrigins = new Set<string>([...(opts.corsOrigins ?? []), ...envCors]);
  const knownToolNames = new Set<string>(getExposedToolsForProfile(EXILE_MCP_TOOLS, profile).map((t) => t.name));

  return http.createServer(async (req, res) => {
    try {
      const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
      const incomingSession = typeof req.headers["mcp-session-id"] === "string" ? req.headers["mcp-session-id"] : undefined;
      const sessionId = incomingSession || crypto.randomUUID();
      const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : undefined;

      setCorsHeaders(req, res, allowedOrigins, urlPath === "/mcp" ? sessionId : undefined);

      if (req.method === "OPTIONS") {
        if (origin && !isOriginAllowed(origin, allowedOrigins)) {
          sendJson(res, 403, { error: "Origin not allowed" });
          return;
        }
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method === "GET" && urlPath === "/health") {
        sendJson(res, 200, { ok: true, service: "exile-mcp", version: EXILE_MCP_VERSION });
        return;
      }

      if (req.method === "GET" && urlPath === "/openapi.json") {
        const host = typeof req.headers.host === "string" && req.headers.host.trim() ? req.headers.host.trim() : "127.0.0.1:8091";
        const forwardedProto = req.headers["x-forwarded-proto"];
        const proto = typeof forwardedProto === "string" && forwardedProto.split(",")[0]?.trim() === "https" ? "https" : "http";
        const { getOpenApiSpec } = await import("../adapters/index.js");
        sendJson(res, 200, getOpenApiSpec(`${proto}://${host}`));
        return;
      }

      const isMcpRoute = urlPath === "/mcp";
      const isRestToolRoute = urlPath.startsWith("/api/tools/");
      if (!isMcpRoute && !isRestToolRoute) {
        sendJson(res, 404, { error: "not found" });
        return;
      }

      // Block cross-origin browser requests (CSRF / DNS-rebinding defense) unless explicitly allowlisted
      if (origin && !isOriginAllowed(origin, allowedOrigins)) {
        sendJson(res, 403, { error: "Forbidden cross-origin request" });
        return;
      }

      if (token && !verifyBearerToken(req.headers.authorization, token)) {
        res.writeHead(401, { "content-type": "application/json", "WWW-Authenticate": "Bearer" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }

      if (isRestToolRoute) {
        let toolName: string;
        try {
          toolName = decodeURIComponent(urlPath.slice("/api/tools/".length));
        } catch {
          sendJson(res, 400, { error: "Malformed URL encoding" });
          return;
        }
        if (!toolName || toolName.includes("/")) {
          sendJson(res, 404, { error: "not found" });
          return;
        }
        if (req.method !== "POST") {
          sendJson(res, 405, { error: "Method Not Allowed" });
          return;
        }
        if (!knownToolNames.has(toolName)) {
          sendJson(res, 404, { error: `Unknown tool: ${toolName}` });
          return;
        }

        const rawBuf = await readBodyWithLimit(req, res);
        if (!rawBuf) return;

        try {
          const rawText = rawBuf.toString("utf8").trim();
          const parsed = rawText ? (JSON.parse(rawText) as unknown) : {};
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            sendJson(res, 400, { error: "Request body must be a JSON object" });
            return;
          }
          const { executeExileMcpToolWithHandler } = await import("../adapters/index.js");
          const out = await executeExileMcpToolWithHandler(handle, toolName, parsed as Record<string, unknown>);
          sendJson(res, 200, out);
        } catch (err) {
          const status = err instanceof Error && err.name === "ExileMcpToolError" && typeof (err as unknown as { statusCode?: unknown }).statusCode === "number" ? (err as unknown as { statusCode: number }).statusCode : 400;
          sendJson(res, status, { error: err instanceof Error ? err.message : "bad request" });
        }
        return;
      }

      if (req.method === "DELETE") {
        res.writeHead(204);
        res.end();
        return;
      }

      if (req.method !== "POST") {
        sendJson(res, 405, { error: "Method Not Allowed" });
        return;
      }

      const rawBuf = await readBodyWithLimit(req, res);
      if (!rawBuf) return;

      try {
        const payload = JSON.parse(rawBuf.toString("utf8")) as JsonRpcRequest;
        const mcpMethod =
          typeof payload.method === "string" && payload.method.trim() ? payload.method.trim() : undefined;
        const mcpName =
          typeof payload.params?.name === "string" && payload.params.name.trim()
            ? payload.params.name.trim()
            : undefined;
        if (!res.headersSent) {
          setCorsHeaders(req, res, allowedOrigins, sessionId, mcpMethod, mcpName);
        }
        const out = await handle(payload);
        if (!out) {
          if (!res.headersSent && !res.writableEnded) {
            res.writeHead(202);
            res.end();
          }
          return;
        }
        if (payload.method === "initialize") {
          const negotiated = (out.result as { protocolVersion?: string } | undefined)?.protocolVersion;
          if (negotiated && !res.headersSent) {
            res.setHeader("Mcp-Protocol-Version", negotiated);
          }
        }
        sendJson(res, 200, out);
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : "bad json" });
      }
    } catch (err) {
      sendJson(res, 500, { error: err instanceof Error ? err.message : "Internal Server Error" });
    }
  });
}

function startStdioServer(
  opts: { dataPath?: string; patch?: string; defaultLeague?: string; profile?: McpProfile } = {},
): void {
  const handle = createExileMcpMcpHandler(opts);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const res = await handle(req);
      if (res) process.stdout.write(`${JSON.stringify(res)}\n`);
    } catch (err) {
      process.stdout.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: err instanceof Error ? err.message : "Parse error" },
        })}\n`,
      );
    }
  });
}

function printOutput(data: unknown, asJson: boolean, humanLines?: string[]): void {
  if (asJson || !humanLines) {
    process.stdout.write(`${JSON.stringify(data, null, 2)}\n`);
    return;
  }
  process.stdout.write(`${humanLines.join("\n")}\n`);
}

function printHelp(): void {
  process.stdout.write(`exile-mcp v${EXILE_MCP_VERSION} — Path of Exile 2 (1.0) Genius MCP Server & CLI

Usage:
  exile-mcp                                  Start MCP stdio server (default core profile: 10 tools)
  exile-mcp mcp [--profile=core|full] [--http] [--port=8091] [--token=...]
  exile-mcp --profile=core|full [--http] [--port=8091] [--token=...]

Shell CLI Subcommands (add --json for machine-readable output):
  exile-mcp craft odds --base <base> --ilvl <n> --target <mod> [--lever exalt] [--omen <omen>]
  exile-mcp craft sweetspot --base <base> --targets <a,b> [--lever exalt]
  exile-mcp craft plan --base <base> --ilvl <n> --targets <a,b> [--buy <ex>] [--sims <n>] [--essences] [--forgemarks]
  exile-mcp craft next --item <text|@file> --targets <a,b> [--base <base>] [--buy <ex>]
  exile-mcp craft profit [--archetypes <a,b>] [--max-bankroll <div>] [--ex-per-div <n>] [--execute] [--sims <n>] [--limit <n>]

  exile-mcp pob parse <code|xml|pobb.in|pob.codes|poe.ninja|maxroll|@file>
  exile-mcp pob audit <code|xml|pobb.in|pob.codes|poe.ninja|maxroll|@file>
  exile-mcp pob tree <code|xml|pobb.in|pob.codes|poe.ninja|maxroll|@file>
  exile-mcp pob weights <code|xml|pobb.in|pob.codes|poe.ninja|maxroll|@file> [--ehp-weight <n>]
  exile-mcp pob compare <codeA> <codeB>
  exile-mcp pob spirit --max <n> [--objective balanced|dps|ehp]
  exile-mcp pob runes --fire <n> --cold <n> --lightning <n> --chaos <n> [--sockets 8]
  exile-mcp pob supports <code|xml|pobb.in|pob.codes|poe.ninja|maxroll|@file> [--skill <name>] [--top 10]
  exile-mcp pob roadmap [--code <code|xml|pobb.in|pob.codes>] [--fire <n> --cold <n> --lightning <n> --chaos <n>]
  exile-mcp pob patch-impact <code|xml|pobb.in|pob.codes|poe.ninja|maxroll|@file> [--patch 1.0.0c]
  exile-mcp pob explain <code|xml|pobb.in|pob.codes|poe.ninja|maxroll|@file> [--stat dps|life|ehp|...]
  exile-mcp map-clear <code|xml|pobb.in|pob.codes|poe.ninja|maxroll|@file> [--waystone <text|@file>] [--tier 15] [--mods <a,b>] [--tablets 0..3] [--hc]

  exile-mcp filter generate [--strictness regular|semi_strict|strict|very_strict|uber_strict] [--theme obsidian_gold|...] [--code <pob>] [--bases <a,b>]
  exile-mcp filter restyle --filter <text|@file> [--theme ...] [--code <pob>] [--heal-deprecated] [--inject-build-bases] [--hide-below-ex <n>]

  exile-mcp auth login|logout|status
  exile-mcp memory [show|characters|export|import <file>] [--strip-paths] [--out <file>] [--character <name>] [--all] [--json]
  exile-mcp overlay [--port 4320] [--host 127.0.0.1] [--client-log <path>] [--build <path>] [--league <name>]

  exile-mcp regex compile [--domain waystone|vendor|tablet|relic] [--preset cold_freeze] [--avoid-hazards] [--archetypes es_ci,crit] [--max-chars 50|250]
  exile-mcp trade url [--base <base>] [--unique <name>] [--category <cat>] [--rarity <r>] [--min-ilvl <n>] [--max-price <p>]
  exile-mcp trade search [--base <base>] [--unique <name>] [--category <cat>] [--sort price_asc|dps_desc|...] [--limit 5]
  exile-mcp trade bases [--base <base>] [--slot <slot>] [--target-mods <a,b>] [--exceptional] [--fractured-mod <m>] [--no-execute]
  exile-mcp trade snipe [--base <base>] [--slot <slot>] [--keeper-mods <a,b>] [--open-prefixes <n>] [--open-suffixes <n>] [--no-execute]
  exile-mcp trade upgrade --pob <code|@file|url> --slot <slot> [--budget-div <n>] [--preset <name>] [--no-execute]
  exile-mcp trade exchange --want <div,chaos> --have <ex> [--min-stock <n>]

  exile-mcp econ arbitrage [--quotes <json|@file>] [--min-spread 1.5]
  exile-mcp econ commander --tier <1..16> [--mods <n>] [--cost <ex>] [--tablets <n>] [--hazards]
  exile-mcp econ price --item <text|@file> [--stage day1_3|week1_2|mid_late] [--div-rate <ex>]
  exile-mcp econ boss-ev
  exile-mcp econ farm [--stage league_start|mid|endgame] [--budget low|mid|high]
  exile-mcp econ prices [--league <name>] [--category <cat>]
  exile-mcp econ profit-craft [--archetypes <a,b>] [--max-bankroll <div>] [--ex-per-div <n>] [--execute] [--sims <n>] [--limit <n>]

  exile-mcp meta live [--league <name>] [--mode sc|hc|ssf]
  exile-mcp meta builds [--league <name>] [--ascendancy <name>] [--skill <name>] [--preset dps|tanky|fast|sleeper] [--sync] [--limit 25]
  exile-mcp hype scan [--transcripts <dir>] [--query <text>] [--limit 10]
  exile-mcp creators list|pulse|discover|add|remove [options]
  exile-mcp builds [search|import] [<path>] [--query <text>] [--ascendancy <name>] [--source <src>] [--no-save]
  exile-mcp guides search [--query <text>] [--ascendancy <name>] [--pob-only] [--limit 10]
  exile-mcp knowledge search <query> [--category <cat>]
  exile-mcp knowledge explain <topic>

  exile-mcp init [--claude|--claude-desktop|--hermes|--openclaw|--cursor|--vscode|--windsurf|--codex|--antigravity|--gemini|--cline|--roo|--zed|--opencode|--t3|--all] [--dir <path>] [--global] [--pin] [--with-pob] [--telemetry|--no-telemetry]
  exile-mcp setup-pob [--dir <path>] [--dry-run] [--force] [--json] Auto-provision PathOfBuilding-PoE2 + compatible LuaJIT locally
  exile-mcp telemetry status|enable|disable|preview [--endpoint <https://...>] [--json]
  exile-mcp report-sale --item <text|@file> --sold "<price>" [--stage day1_3|week1_2|mid_late] [--notes "..."] [--dry-run] [--json]
  exile-mcp upgrade [--nightly|--stable] [--check] [--refresh-skills] [--json]
  exile-mcp update-data [--url <https://...>] [--json]
  exile-mcp eval [--pricing|--real] [--json] Run 31-check PoE2 1.0 conformance, pricing backtest, or real-question evals (fixtured network)
  exile-mcp doctor [--check-updates] [--json] Verify Node 24+ (LTS 26), mod pools, ${EXILE_MCP_TOOLS.length} tools, ${EXILE_MCP_RESOURCES.length} resources, ${EXILE_MCP_PROMPTS.length} prompts
  exile-mcp --version | --help
`);
}

async function needBundledPool(base: string, dataPath?: string) {
  const { formatMissingModPoolError, resolveBundledModPool } = await import("../data/pools.js");
  const pool = resolveBundledModPool(base, dataPath);
  if (!pool) {
    throw new Error(formatMissingModPoolError(base, dataPath));
  }
  return pool;
}

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const { positionals, flags } = parseCliArgs(argv);
  const asJson = boolFlag(flags, "json");
  const dataPath = strFlag(flags, "data-path");
  const defaultLeague = strFlag(flags, "league");

  if (boolFlag(flags, "version")) {
    printOutput({ name: "exile-mcp", version: EXILE_MCP_VERSION }, asJson, [`exile-mcp v${EXILE_MCP_VERSION}`]);
    return 0;
  }

  if (boolFlag(flags, "help") || positionals[0] === "help") {
    printHelp();
    return 0;
  }

  const cmd = positionals[0];
  const sub = positionals[1];

  // Default or `mcp`: stdio or Streamable HTTP MCP server
  if (!cmd || cmd === "mcp") {
    if (flags.get("profile") === true) {
      throw new Error('Missing value for --profile. Expected "core" or "full".');
    }
    const profile = resolveMcpProfile({ profile: strFlag(flags, "profile") });
    if (boolFlag(flags, "http")) {
      const port = numFlag(flags, "port") ?? Number(process.env.EXILE_MCP_PORT || 8091);
      const host = strFlag(flags, "host") ?? process.env.EXILE_MCP_HOST?.trim() ?? "127.0.0.1";
      const token = strFlag(flags, "token") ?? process.env.EXILE_MCP_TOKEN?.trim() ?? "";
      const allowUnauth =
        boolFlag(flags, "allow-unauthenticated") || process.env.EXILE_MCP_ALLOW_UNAUTHENTICATED === "1";
      const corsOrigins = listFlag(flags, "cors-origin");

      if (!isLoopbackHost(host) && !token && !allowUnauth) {
        console.error(
          `Refusing to bind exile-mcp HTTP server on non-loopback host "${host}" without authentication.\n` +
            `Provide --token=<secret> (or EXILE_MCP_TOKEN), bind to 127.0.0.1, or pass --allow-unauthenticated if behind a trusted authenticating proxy.`,
        );
        return 1;
      }

      const allowLocalFiles = boolFlag(flags, "allow-local-files");
      const server = createExileMcpHttpServer({
        token,
        dataPath,
        defaultLeague,
        corsOrigins,
        profile,
        allowLocalFiles,
      });
      server.on("error", (err) => {
        console.error(`exile-mcp HTTP server error: ${err.message}`);
        process.exitCode = 1;
      });
      const shutdown = () => {
        server.close(() => process.exit(0));
        setTimeout(() => process.exit(1), 5_000).unref();
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
      server.listen(port, host, () => {
        const displayHost = host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
        console.error(
          `exile-mcp HTTP server v${EXILE_MCP_VERSION} listening on http://${displayHost}:${port} ` +
            `(${token ? "bearer auth enabled" : "local loopback, no token"} · profile: ${profile} · local files: ${allowLocalFiles ? "enabled" : "disabled"} · MCP: /mcp, OpenAPI: /openapi.json, REST: /api/tools/:name)`,
        );
        if (/-nightly(?:\.|$)/i.test(EXILE_MCP_VERSION)) {
          void import("./telemetry.js")
            .then(({ getNightlyTelemetryNotice }) => {
              const nightlyNotice = getNightlyTelemetryNotice();
              if (nightlyNotice) console.error(nightlyNotice);
            })
            .catch(() => {});
        }
      });
      return 0;
    }
    if (/-nightly(?:\.|$)/i.test(EXILE_MCP_VERSION)) {
      const { getNightlyTelemetryNotice } = await import("./telemetry.js");
      const nightlyNotice = getNightlyTelemetryNotice();
      if (nightlyNotice) console.error(nightlyNotice);
    }
    startStdioServer({ dataPath, defaultLeague, profile });
    return 0;
  }

  if (cmd === "init") {
    const { runInit } = await import("./init.js");
    const { formatSetupPobResult, runSetupPob } = await import("../pob/setupPob.js");
    const { isNightlyVersion, isTelemetryEnabled, loadUserConfig, setTelemetryPreference } = await import("./telemetry.js");
    const res = runInit({
      dir: strFlag(flags, "dir"),
      global: boolFlag(flags, "global"),
      pinVersion: boolFlag(flags, "pin"),
      claude: boolFlag(flags, "claude"),
      claudeDesktop: boolFlag(flags, "claude-desktop"),
      hermes: boolFlag(flags, "hermes"),
      openclaw: boolFlag(flags, "openclaw"),
      cursor: boolFlag(flags, "cursor"),
      vscode: boolFlag(flags, "vscode"),
      windsurf: boolFlag(flags, "windsurf"),
      codex: boolFlag(flags, "codex"),
      antigravity: boolFlag(flags, "antigravity"),
      gemini: boolFlag(flags, "gemini"),
      cline: boolFlag(flags, "cline"),
      roo: boolFlag(flags, "roo"),
      zed: boolFlag(flags, "zed"),
      opencode: boolFlag(flags, "opencode"),
      t3: boolFlag(flags, "t3"),
      all: boolFlag(flags, "all"),
    });

    const explicitEnable = boolFlag(flags, "telemetry");
    const explicitDisable = boolFlag(flags, "no-telemetry");
    let telemetryEnabled = isTelemetryEnabled();
    if (explicitEnable && !explicitDisable) {
      telemetryEnabled = setTelemetryPreference(true).config.telemetryEnabled;
    } else if (explicitDisable) {
      telemetryEnabled = setTelemetryPreference(false).config.telemetryEnabled;
    } else if (!asJson && process.stdin.isTTY && process.stdout.isTTY && !loadUserConfig().telemetryPrompted) {
      const answer = await new Promise<string>((resolvePrompt) => {
        process.stdout.write(
          `\nHelp improve PoE2 1.0 pricing & crafting accuracy? (optional, OFF by default)\n` +
            `  Opt-in shares ONLY sanitized item mods, tool inputs/outputs, and optional sale prices.\n` +
            `  Never collects usernames, IPs, paths, PoB character names, or chat transcripts.\n` +
            `  Inspect the exact JSON anytime with: exile-mcp telemetry preview\n`,
        );
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        rl.question("Enable anonymous opt-in contributions? [y/N]: ", (ans) => {
          rl.close();
          resolvePrompt(ans.trim().toLowerCase());
        });
      });
      const optedIn = answer === "y" || answer === "yes";
      telemetryEnabled = setTelemetryPreference(optedIn).config.telemetryEnabled;
    }

    const withPob = boolFlag(flags, "with-pob");
    let pobSetupResult: Awaited<ReturnType<typeof runSetupPob>> | undefined;
    if (withPob) {
      pobSetupResult = await runSetupPob({
        dryRun: boolFlag(flags, "dry-run"),
        force: boolFlag(flags, "force"),
        log: asJson ? undefined : (line) => process.stdout.write(`${line}\n`),
      });
    }

    printOutput({ ...res, telemetryEnabled, ...(pobSetupResult ? { pobSetup: pobSetupResult } : {}) }, asJson, [
      `exile-mcp init complete for [${res.targets.join(", ")}] in ${res.targetDir}`,
      `  written: ${res.written.length}`,
      `  unchanged: ${res.unchanged.length}`,
      ...(res.skipped.length > 0 ? [`  skipped (preserved untouched): ${res.skipped.length}`] : []),
      `  anonymous telemetry: ${telemetryEnabled ? (isNightlyVersion() && !loadUserConfig().telemetryEnabled ? "ENABLED (nightly default — run 'exile-mcp telemetry disable' or set DO_NOT_TRACK=1 to opt out)" : "ENABLED (opt-in)") : loadUserConfig().telemetryPrompted ? "OFF (opted out)" : "OFF (default — run 'exile-mcp telemetry enable' to opt in)"}`,
      ...res.written.map((f) => `  + ${f}`),
      ...res.skipped.map((s) => `  ! SKIPPED ${s.path}: ${s.reason}`),
      ...(pobSetupResult ? ["", ...formatSetupPobResult(pobSetupResult)] : []),
    ]);
    return pobSetupResult && pobSetupResult.status === "failed" ? 1 : 0;
  }

  if (cmd === "setup-pob") {
    const { formatSetupPobResult, runSetupPob } = await import("../pob/setupPob.js");
    const res = await runSetupPob({
      dir: strFlag(flags, "dir"),
      dryRun: boolFlag(flags, "dry-run"),
      force: boolFlag(flags, "force"),
      log: asJson ? undefined : (line) => process.stdout.write(`${line}\n`),
    });
    printOutput(res, asJson, formatSetupPobResult(res));
    return res.status === "failed" ? 1 : 0;
  }

  if (cmd === "telemetry") {
    const { buildSampleTelemetryPreview, getUserConfigPath, isNightlyVersion, isTelemetryEnabled, loadUserConfig, resolveTelemetryEndpoint, setTelemetryPreference } = await import("./telemetry.js");
    const action = (sub ?? "status").toLowerCase();
    const endpointOverride = strFlag(flags, "endpoint", "url");
    if (action === "enable" || action === "on") {
      const { config, configPath } = setTelemetryPreference(true, { endpoint: endpointOverride });
      printOutput({ ...config, configPath, endpoint: resolveTelemetryEndpoint(endpointOverride) }, asJson, [
        `exile-mcp anonymous telemetry ENABLED (${configPath})`,
        `  Endpoint: ${resolveTelemetryEndpoint(endpointOverride)}`,
        `  Run "exile-mcp telemetry preview" to inspect the exact payload or "exile-mcp telemetry disable" anytime.`,
      ]);
      return 0;
    }
    if (action === "disable" || action === "off") {
      const { config, configPath } = setTelemetryPreference(false);
      printOutput({ ...config, configPath }, asJson, [
        `exile-mcp anonymous telemetry DISABLED (${configPath}). Zero telemetry requests will be sent.`,
      ]);
      return 0;
    }
    if (action === "preview") {
      const sample = buildSampleTelemetryPreview(EXILE_MCP_VERSION);
      printOutput(sample, true);
      return 0;
    }
    const cfg = loadUserConfig();
    const enabled = isTelemetryEnabled();
    const endpoint = resolveTelemetryEndpoint(endpointOverride);
    printOutput({ enabled, nightlyDefault: isNightlyVersion() && !cfg.telemetryPrompted && !cfg.telemetryEnabled, endpoint, configPath: getUserConfigPath(), ...cfg }, asJson, [
      `exile-mcp telemetry: ${enabled ? (isNightlyVersion() && !cfg.telemetryEnabled ? "ENABLED (nightly default — opt out via 'exile-mcp telemetry disable' or DO_NOT_TRACK=1)" : "ENABLED (opt-in)") : cfg.telemetryPrompted ? "OFF (opted out)" : "OFF (default)"}`,
      `  Config: ${getUserConfigPath()}`,
      `  Endpoint: ${endpoint}`,
      `  Commands: exile-mcp telemetry enable | disable | preview`,
    ]);
    return 0;
  }

  if (cmd === "report-sale") {
    const { submitSaleReport } = await import("./telemetry.js");
    const rawItem = strFlag(flags, "item") ?? positionals[1] ?? "";
    const sold = strFlag(flags, "sold", "price") ?? positionals[2] ?? "";
    if (!rawItem || !sold) {
      throw new Error('Usage: exile-mcp report-sale --item <text|@file> --sold "4 div" [--stage day1_3|week1_2|mid_late] [--dry-run]');
    }
    const itemText = resolveTextOrFileInput(rawItem);
    const stageRaw = strFlag(flags, "stage");
    const leagueStage: LeaguePricingStage | undefined =
      stageRaw === "day1_3" || stageRaw === "week1_2" || stageRaw === "mid_late" ? stageRaw : undefined;
    const out = await submitSaleReport({
      itemText,
      soldPrice: sold,
      league: defaultLeague,
      leagueStage,
      notes: strFlag(flags, "notes", "note"),
      dryRun: boolFlag(flags, "dry-run"),
      endpoint: strFlag(flags, "endpoint", "url"),
      dataPath,
      version: EXILE_MCP_VERSION,
    });
    printOutput(out, asJson, [
      out.dryRun
        ? `Dry-run sale report preview (nothing sent; endpoint ${out.endpoint}):`
        : out.sent
          ? `Sale report submitted anonymously to ${out.endpoint} (HTTP ${out.statusCode}). Thank you!`
          : `Sale report could not be delivered to ${out.endpoint}: ${out.error ?? "unknown error"}`,
      `  Reported sold: ${sold}${out.parsedSoldEx != null ? ` (~${out.parsedSoldEx} ex)` : ""} | Model estimate: ${out.estimatedMinEx}–${out.estimatedMaxEx} ex`,
    ]);
    return out.dryRun || out.sent ? 0 : 1;
  }

  if (cmd === "upgrade") {
    const { runInit } = await import("./init.js");
    const { checkForUpdate } = await import("./upgrade.js");
    const checkOnly = boolFlag(flags, "check");
    const refreshSkills = boolFlag(flags, "refresh-skills");
    const releaseChannel = getReleaseChannelInfo(EXILE_MCP_VERSION);
    const targetTag = resolveUpgradeTargetTag(argv, EXILE_MCP_VERSION);
    const targetPkg = `exile-mcp@${targetTag}`;
    const switchingChannel = targetTag !== releaseChannel.distTag;
    const status = await checkForUpdate({ currentVersion: EXILE_MCP_VERSION, bypassCache: true });

    let installedGlobal = false;
    let installFailed = false;
    let installError: string | undefined;
    if (!checkOnly && status.installMethod === "npm-global" && (status.updateAvailable || switchingChannel)) {
      const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
      const res = spawnSync(npmCmd, ["install", "-g", targetPkg], {
        stdio: asJson ? "ignore" : "inherit",
        shell: process.platform === "win32",
      });
      installedGlobal = res.status === 0 && !res.error;
      if (!installedGlobal) {
        installFailed = true;
        installError = res.error ? res.error.message : `npm exited with status ${res.status ?? "unknown"}`;
      }
    }

    const refreshed = refreshSkills
      ? runInit({
          dir: strFlag(flags, "dir"),
          global: boolFlag(flags, "global"),
          pinVersion: boolFlag(flags, "pin"),
          all: true,
        })
      : null;

    const payload = { ...status, targetTag, releaseChannel, installedGlobal, ...(installFailed ? { installFailed, installError } : {}), refreshed };
    const switchHint = targetTag === "nightly" ? releaseChannel.switchToNightly : releaseChannel.switchToStable;
    printOutput(payload, asJson, [
      `exile-mcp upgrade (current: v${status.currentVersion}, latest: ${status.latestVersion ? `v${status.latestVersion}` : "unknown"} via ${status.source})`,
      `  Install method: ${status.installMethod} (target: ${targetPkg})`,
      `  Release train: weekly stable (@latest) · daily opt-in (@nightly, 05:00 UTC)`,
      status.updateAvailable
        ? `  Update available! Run: ${status.upgradeCommand}`
        : switchingChannel
          ? `  Channel switch requested (@${targetTag}). Run: ${status.installMethod === "npm-global" ? `npm install -g ${targetPkg}` : switchHint}`
          : status.latestVersion
            ? `  Up to date.`
            : `  ${status.note ?? "Unable to check registry."}`,
      ...(installedGlobal ? [`  Installed ${targetPkg} globally via npm.`] : []),
      ...(installFailed ? [`  Global npm install FAILED: ${installError}`] : []),
      ...(refreshed ? [`  Refreshed skills/configs (${refreshed.written.length} updated, ${refreshed.unchanged.length} unchanged).`] : []),
    ]);
    return installFailed ? 1 : 0;
  }

  if (cmd === "update-data") {
    const { runUpdateData } = await import("../data/updateData.js");
    const { DEFAULT_CHECKSUMS_ASSET_URL, updateModPoolData } = await import("./upgrade.js");
    const customUrl = strFlag(flags, "url");
    const offline = boolFlag(flags, "offline");
    const res = offline
      ? { ok: true, skipped: true as const, targetPath: "", bytes: 0, sourceUrl: "offline", checksumVerified: false, validation: { stats: { classes: 0, tiers: 0, bases: 0 } } }
      : await updateModPoolData({
          url: customUrl,
          expectedSha256: strFlag(flags, "sha256"),
          checksumsUrl: strFlag(flags, "checksums-url"),
          targetPath: strFlag(flags, "target"),
        });
    const gamedataRes = await runUpdateData({
      league: strFlag(flags, "league"),
      offline,
      outPath: strFlag(flags, "gamedata-out"),
    });
    const ok = res.ok && gamedataRes.updated;
    printOutput({ ...res, gamedata: gamedataRes }, asJson, ok
      ? [
          ...(offline
            ? [`exile-mcp update-data (offline) — skipped remote mod-pool download`]
            : [
                `exile-mcp update-data complete -> ${res.targetPath}`,
                `  Downloaded: ${(res.bytes / 1024).toFixed(1)} KB from ${res.sourceUrl}`,
                `  SHA-256: ${"sha256" in res && res.sha256 ? res.sha256 : "n/a"} (${res.checksumVerified ? "verified against SHA256SUMS.txt" : "unverified"})`,
                `  Validated: ${res.validation.stats.classes} classes, ${res.validation.stats.tiers} tiers, ${res.validation.stats.bases} bases`,
              ]),
          `  Gamedata SQLite: ${gamedataRes.dbPath} (${gamedataRes.liveItemCount} live items, league=${gamedataRes.league})`,
          ...gamedataRes.warnings.map((w) => `  ! ${w}`),
        ]
      : [
          `exile-mcp update-data FAILED: ${"error" in res && res.error ? res.error : gamedataRes.warnings.join("; ") || "unknown error"}`,
        ]);
    return ok ? 0 : 1;
  }

  if (cmd === "doctor") {
    const { listBundledModPoolClasses } = await import("../data/pools.js");
    const { loadRealQuestionPack } = await import("../eval/real.js");
    const { engineStatus, pobSetupCommand } = await import("../pob/engine.js");
    const { getPoesessidStatus } = await import("../trade/keyring.js");
    const { formatDoctorReport, runDoctor } = await import("./doctor.js");
    const { getOptInTelemetryTip } = await import("./telemetry.js");
    const { checkForUpdate, readCachedUpdateCheck } = await import("./upgrade.js");
    const nodeMajor = Number(process.versions.node.split(".")[0]);
    const poolClasses = listBundledModPoolClasses(dataPath);
    const updateInfo = boolFlag(flags, "check-updates")
      ? await checkForUpdate({ currentVersion: EXILE_MCP_VERSION })
      : readCachedUpdateCheck({ currentVersion: EXILE_MCP_VERSION });
    const pobStatus = await engineStatus(undefined, undefined, { probe: true });
    const bundledPobScripts = existsSync(resolveDataPath("pob-engine", "engine.lua"));
    const pobEngine = {
      ...pobStatus,
      bundledScripts: bundledPobScripts,
    };
    const trade2Auth = getPoesessidStatus().configured;
    const realEvals = (() => {
      try {
        const pack = loadRealQuestionPack();
        const active = pack.cases.filter((c) => c.status === "active").length;
        const pending = pack.cases.filter((c) => c.status === "pending").length;
        return { total: pack.cases.length, active, pending };
      } catch (err) {
        return { total: 0, active: 0, pending: 0, error: err instanceof Error ? err.message : String(err) };
      }
    })();
    const telemetryTip = getOptInTelemetryTip();
    const releaseChannel = getReleaseChannelInfo(EXILE_MCP_VERSION);
    const diag = await runDoctor({ checkNetwork: boolFlag(flags, "check-network") });
    const report = {
      ok: nodeMajor >= 24 && EXILE_MCP_TOOLS.length >= 48 && EXILE_MCP_RESOURCES.length >= 8 && EXILE_MCP_PROMPTS.length === 6 && poolClasses.length > 0 && diag.ok,
      version: EXILE_MCP_VERSION,
      releaseChannel,
      node: process.version,
      nodeOk: nodeMajor >= 24,
      recommendedNode: "26 (Active LTS)",
      bundledModPools: poolClasses.length,
      poolClasses,
      tools: EXILE_MCP_TOOLS.length,
      resources: EXILE_MCP_RESOURCES.length,
      prompts: EXILE_MCP_PROMPTS.length,
      pobEngine,
      trade2Auth,
      realEvals,
      checks: diag.checks,
      ...(updateInfo ? { update: updateInfo } : {}),
      ...(telemetryTip ? { telemetry_tip: telemetryTip } : {}),
    };
    printOutput(report, asJson, [
      `exile-mcp doctor v${EXILE_MCP_VERSION}`,
      `  Node.js: ${report.node} (${report.nodeOk ? "OK — LTS 26 recommended" : "REQUIRE >=24"})`,
      `  Release channel: ${releaseChannel.current} (@${releaseChannel.distTag}) — ${releaseChannel.summary} (${releaseChannel.current === "nightly" ? `return to stable: ${releaseChannel.switchToStable}` : `try nightly: ${releaseChannel.switchToNightly}`})`,
      `  Bundled mod pools: ${report.bundledModPools} classes (${poolClasses.join(", ")})`,
      `  MCP Tools: ${report.tools} (expected ${EXILE_MCP_TOOLS.length})`,
      `  MCP Resources: ${report.resources} (expected ${EXILE_MCP_RESOURCES.length}, incl. 5 MCP App UI cards)`,
      `  MCP Prompts: ${report.prompts} (expected ${EXILE_MCP_PROMPTS.length})`,
      ...(telemetryTip ? [`  Tip: ${telemetryTip}`] : []),
      pobEngine.available
        ? `  PoB2 Engine: ACTIVE (${pobEngine.mode}: ${pobEngine.detail}; bundled scripts: ${pobEngine.bundledScripts ? "yes" : "no"}${pobEngine.pob?.trees.length ? `; trees: ${pobEngine.pob.trees.join(", ")}` : ""})`
        : pobEngine.failureStage
          ? `  PoB2 Engine: UNUSABLE (${pobEngine.mode}; failure_stage=${pobEngine.failureStage}: ${pobEngine.detail}; bundled scripts: ${pobEngine.bundledScripts ? "yes" : "no"})${pobEngine.hint ? ` — ${pobEngine.hint}` : ""}`
          : `  PoB2 Engine: HEURISTIC-ONLY (${pobEngine.detail}; bundled scripts: ${pobEngine.bundledScripts ? "yes" : "no"})${pobEngine.hint ? ` — ${pobEngine.hint}` : ""}`,
      ...(pobEngine.available ? [] : [`  PoB2 Setup: ${pobSetupCommand()}`]),
      `  Trade2 Auth: ${trade2Auth ? "EXILE_MCP_POESESSID set (signed-in weighted searches enabled)" : "anonymous (set EXILE_MCP_POESESSID for weighted searches)"}`,
      `  Real Evals: ${realEvals.active} active, ${realEvals.pending} pending (${realEvals.total} total in data/real-questions-1.0.json)${realEvals.error ? ` [error: ${realEvals.error}]` : ""}`,
      ...(updateInfo
        ? [
            `  Updates: ${
              updateInfo.updateAvailable
                ? `v${updateInfo.latestVersion} available (${updateInfo.upgradeCommand})`
                : updateInfo.latestVersion
                  ? `up to date (v${updateInfo.latestVersion})`
                  : updateInfo.note ?? "unavailable"
            }`,
          ]
        : []),
      `  Status: ${report.ok ? "HEALTHY" : "CHECK WARNINGS"}`,
      "",
      ...formatDoctorReport(diag).split("\n"),
    ]);
    return report.ok ? 0 : 1;
  }

  if (cmd === "eval") {
    const { runPricingBacktest, suggestCalibrationMultipliers } = await import("../economy/calibration.js");
    const { scanProfitCrafts } = await import("../economy/profitCraft.js");
    const { runRealQuestionEval } = await import("../eval/real.js");
    const { runExileMcpEval } = await import("../eval/bench.js");
    if (boolFlag(flags, "real")) {
      const result = await runRealQuestionEval();
      printOutput(result, asJson, [
        `exile-mcp real-question eval: ${result.passed} passed, ${result.failed} failed, ${result.pending} pending (${result.total} cases; network fixtured)`,
        ...result.results.map((r) => `  [${r.status.toUpperCase()}] ${r.id}: ${r.question}\n      ${r.detail}`),
      ]);
      return result.failed > 0 ? 1 : 0;
    }
    if (boolFlag(flags, "pricing")) {
      const report = runPricingBacktest({ dataPath });
      const rec = suggestCalibrationMultipliers(report);
      printOutput({ report, recommendation: rec }, asJson, [
        `exile-mcp pricing backtest (${report.fixtureCount} PoE2 1.0 fixtures)`,
        `  Strict overlap rate: ${(report.strictOverlapRate * 100).toFixed(1)}% | Range hit rate: ${(report.rangeHitRate * 100).toFixed(1)}%`,
        `  Spearman rank correlation: ${report.tierOrderSpearman.toFixed(4)}`,
        `  MdAPE: ${(report.medianAbsPctError * 100).toFixed(1)}% | MAPE: ${(report.meanAbsPctError * 100).toFixed(1)}% | Log10 RMSE: ${report.logRatioRmsError.toFixed(4)}`,
        `  Calibration status: ${rec.summary}`,
      ]);
      return report.strictOverlapRate >= 0.8 && report.tierOrderSpearman >= 0.9 ? 0 : 1;
    }
    const result = runExileMcpEval({ dataPath });
    printOutput(result, asJson, [
      `exile-mcp eval: ${result.passed}/${result.total} passed (${result.failed} failed)`,
      ...result.results.map((r) => `  [${r.pass ? "PASS" : "FAIL"}] ${r.name} (${r.id}): ${r.detail}`),
    ]);
    return result.failed > 0 ? 1 : 0;
  }

  const runProfitCraftCli = async (): Promise<number> => {
    const { scanProfitCrafts } = await import("../economy/profitCraft.js");
    const archetypes = listFlag(flags, "archetypes", "archetype");
    const rawOverrides = strFlag(flags, "resale-overrides");
    const resaleOverrides = rawOverrides
      ? (JSON.parse(resolveTextOrFileInput(rawOverrides)) as Record<string, ProfitCraftResaleOverride>)
      : undefined;
    const execute = boolFlag(flags, "no-execute") ? false : boolFlag(flags, "execute");
    const out = await scanProfitCrafts(
      {
        league: defaultLeague,
        archetypes: archetypes.length ? archetypes : undefined,
        max_bankroll_div: numFlag(flags, "max-bankroll", "max-bankroll-div", "bankroll"),
        ex_per_div: numFlag(flags, "ex-per-div", "div-rate"),
        execute,
        resale_overrides: resaleOverrides,
        sims: numFlag(flags, "sims"),
        limit: numFlag(flags, "limit"),
        dataPath,
      },
      { trade: { defaultLeague } },
    );
    printOutput(out, asJson, [
      `Profit Craft Scan (${out.patch}, ${out.league}, ${out.ex_per_div} ex/div, prices=${out.price_source}, executed=${out.executed}) — ${out.archetypes_evaluated} evaluated (${out.archetypes_filtered_out} filtered)`,
      ...out.opportunities.map(
        (o) =>
          `  [${o.verdict}] ${o.name} (${o.id}) | EV ${o.craft_ev_div} div (p50 ${o.p50_bankroll_div} div) | break-even ${o.break_even_resale_div} div${o.net_ev_div !== null ? ` | net ${o.net_ev_div} div (${o.roi_pct}% ROI)` : ""}`,
      ),
      ...out.warnings.map((w) => `  [Warning] ${w}`),
    ]);
    return 0;
  };

  if (cmd === "craft") {
    const { DEFAULT_EX_PER_DIV } = await import("../economy/divineRate.js");
    const { adviseMidCraft } = await import("../crafting/midcraft.js");
    const { guardMidCraft, guardPlan } = await import("../crafting/guard.js");
    const { computeCraftPlan } = await import("../crafting/mdp.js");
    const { computeCraftOdds } = await import("../crafting/odds.js");
    const { parsePoe2Item } = await import("../crafting/parser.js");
    const { computeIlvlSweetspot } = await import("../crafting/sweetspot.js");
    const { resolveBundledModPool } = await import("../data/pools.js");
    if (sub === "profit") {
      return await runProfitCraftCli();
    }
    const parseBuyFlagEx = (): number | null => {
      const divRate = numFlag(flags, "div-rate", "divine-in-exalted") ?? DEFAULT_EX_PER_DIV;
      const buyDiv = numFlag(flags, "buy-div");
      if (buyDiv !== undefined) return Math.round(buyDiv * divRate);
      const rawBuy = strFlag(flags, "buy", "buy-exalted");
      if (!rawBuy) return null;
      const mDiv = rawBuy.trim().match(/^(\d+(?:\.\d+)?)\s*(?:d|div|divs|divine|divines)$/i);
      if (mDiv) return Math.round(Number(mDiv[1]) * divRate);
      const mEx = rawBuy.trim().match(/^(\d+(?:\.\d+)?)\s*(?:ex|exalt|exalts|exalted)?$/i);
      if (mEx) return Number(mEx[1]);
      return numFlag(flags, "buy", "buy-exalted") ?? null;
    };

    if (sub === "odds") {
      const base = strFlag(flags, "base") ?? positionals[2] ?? "Rings";
      const pool = await needBundledPool(base, dataPath);
      const ilvl = numFlag(flags, "ilvl") ?? 82;
      const target = strFlag(flags, "target") ?? positionals[3] ?? "T1 maximum Life";
      const omens = listFlag(flags, "omens");
      const out = computeCraftOdds({
        pool,
        ilvl,
        target,
        lever: strFlag(flags, "lever"),
        omen: strFlag(flags, "omen"),
        omens: omens.length ? omens : undefined,
        catalyst: strFlag(flags, "catalyst"),
        quality: numFlag(flags, "quality"),
      });
      printOutput(out, asJson, [
        `${out.base} ilvl ${out.ilvl} (${out.lever}${out.omen ? ` + ${out.omen}` : ""}${out.catalyst ? ` [${out.catalyst} ${out.catalystQuality ?? 20}%]` : ""})`,
        `  Hit odds: ${(out.hitProbability * 100).toFixed(2)}% (~${out.expectedAttempts ?? "∞"} attempts)`,
        `  Weight: ${out.targetWeight} / ${out.totalPoolWeight} (${out.eligibleTierCount} eligible tiers, minModLevel=${out.minModLevel})`,
        ...(out.warnings ?? []).map((w) => `  [Warning] ${w}`),
      ]);
      return 0;
    }
    if (sub === "sweetspot") {
      const base = strFlag(flags, "base") ?? positionals[2] ?? "Rings";
      const pool = await needBundledPool(base, dataPath);
      const targets = listFlag(flags, "targets", "target");
      const out = computeIlvlSweetspot({
        pool,
        targets: targets.length ? targets : ["T1 maximum Life"],
        lever: strFlag(flags, "lever"),
      });
      printOutput(out, asJson, [
        `${out.base} ilvl sweetspot (${out.lever}) for [${out.targets.join(", ")}]`,
        `  Best ilvl: ${out.bestIlvl} (${(out.bestHitProbability * 100).toFixed(3)}%) vs ilvl 82 (${(out.ilvl82HitProbability * 100).toFixed(3)}%)`,
        `  Dilution ratio: ${out.dilutionRatio}x`,
      ]);
      return 0;
    }
    if (sub === "plan") {
      const base = strFlag(flags, "base") ?? positionals[2] ?? "Rings";
      const pool = await needBundledPool(base, dataPath);
      const ilvl = numFlag(flags, "ilvl") ?? 82;
      const targets = listFlag(flags, "targets", "target");
      const plan = computeCraftPlan({
        pool,
        ilvl,
        targets: targets.length ? targets : ["T1 maximum Life"],
        buy_exalted: parseBuyFlagEx(),
        sims: numFlag(flags, "sims"),
        includeEssences: boolFlag(flags, "essences"),
        includeForgemarks: boolFlag(flags, "forgemarks"),
      });
      const out = guardPlan(pool, ilvl, plan);
      printOutput(out, asJson, [
        `Craft Plan (${out.solver ?? "ssp_mdp"}): ${out.base} ilvl ${out.ilvl} -> [${out.targets.join(", ")}]`,
        `  Verdict: ${out.trade_vs_craft} | Expected: ${out.expected_cost_exalted} ex | p50: ${out.p50_exalted} ex | p80: ${out.p80_exalted} ex | p95: ${out.p95_exalted} ex`,
        `  Bailout: ${out.bailout_exalted} ex${out.mechanics_used?.length ? ` | Mechanics: ${out.mechanics_used.join(", ")}` : ""}`,
        ...out.steps.map((s) => `  ${s.step}. ${s.action} (~${s.cost_exalted} ex, ${(s.hit_prob * 100).toFixed(1)}%) — ${s.notes}`),
        ...(out.provisional_notes ?? []).map((n) => `  [Provisional] ${n}`),
      ]);
      return 0;
    }
    if (sub === "next") {
      const rawItem = strFlag(flags, "item", "file") ?? positionals[2] ?? "";
      if (!rawItem) throw new Error("Provide --item <text|@file>");
      const itemText = resolveTextOrFileInput(rawItem);
      const parsed = parsePoe2Item(itemText);
      const baseFlag = strFlag(flags, "base");
      const pool =
        (baseFlag ? resolveBundledModPool(baseFlag, dataPath) : null) ??
        (parsed.baseType ? resolveBundledModPool(parsed.baseType, dataPath) : null) ??
        (parsed.itemClass ? resolveBundledModPool(parsed.itemClass, dataPath) : null) ??
        await needBundledPool(baseFlag ?? parsed.baseType ?? parsed.itemClass ?? "", dataPath);
      const targets = listFlag(flags, "targets", "target");
      const keep = listFlag(flags, "keep", "keepers");
      const advance = adviseMidCraft({
        item_text: itemText,
        pool,
        targets: targets.length ? targets : ["T1 maximum Life"],
        keep: keep.length ? keep : undefined,
        catalyst: strFlag(flags, "catalyst"),
        quality: numFlag(flags, "quality"),
        buy_exalted: parseBuyFlagEx(),
        ssf: Boolean(flags.get("ssf")),
      });
      const out = guardMidCraft(itemText, pool, keep.length ? keep : undefined, advance);
      printOutput(out, asJson, [
        `${out.item.name} (${out.item.baseType}, ${out.item.rarity}, ilvl ${out.item.ilvl})`,
        `  Open slots: ${out.open_prefixes}P / ${out.open_suffixes}S${
          out.item.rarity === "magic" && out.rare_open_prefixes != null && out.rare_open_suffixes != null
            ? ` (${out.rare_open_prefixes}P / ${out.rare_open_suffixes}S after Rare upgrade)`
            : ""
        }`,
        `  Recommended: ${out.recommended_action} (${(out.next_step_hit_prob * 100).toFixed(1)}% hit, EV ${out.expected_remaining_exalted} ex)`,
        `  Risk: ${out.collateral_risk}`,
        ...(out.whittling_target
          ? [`  Whittling target: "${out.whittling_target.line}" (${out.whittling_target.side}, ilvl ${out.whittling_target.ilvl}, keeper=${out.whittling_target.is_keeper})`]
          : []),
        ...(out.strategic_notes ?? []).map((n) => `  - ${n}`),
      ]);
      return 0;
    }
  }

  if (cmd === "pob") {
    const { auditPobBuild, auditPobBuildWithEngine, comparePobBuilds } = await import("../pob/audit.js");
    const { resolveEngine } = await import("../pob/engine.js");
    const { explainBuildCalc } = await import("../pob/explainCalc.js");
    const { listLocalPobBuilds, readLocalPobBuild } = await import("../pob/localDiscovery.js");
    const { parsePobBuild } = await import("../pob/parser.js");
    const { analyzeBuildPatchImpact } = await import("../pob/patchImpact.js");
    const { planBudgetTiers, planBuildRoadmap } = await import("../pob/roadmap.js");
    const { solveResistAndAttrGaps } = await import("../pob/runes.js");
    const { solveSpiritKnapsack } = await import("../pob/spirit.js");
    const { rankSupportGemsWithEngine } = await import("../pob/supports.js");
    const { analyzePobTree } = await import("../pob/tree.js");
    const { computePobStatWeights } = await import("../pob/weights.js");
    if (sub === "import-local") {
      const dir = strFlag(flags, "dir");
      const target = strFlag(flags, "name", "file") ?? positionals[2];
      if (!target || boolFlag(flags, "list")) {
        const builds = listLocalPobBuilds({ dir });
        printOutput(builds, asJson, builds.length
          ? [
              `Found ${builds.length} local PoB2 build(s):`,
              ...builds.map((b) => `  - ${b.name} (${(b.sizeBytes / 1024).toFixed(1)} KB, updated ${b.updatedAt.slice(0, 10)}) — ${b.path}`),
            ]
          : ["No local PoB2 builds found (set EXILE_MCP_POB_BUILDS_DIR or pass --dir)."]);
        return 0;
      }
      const found = readLocalPobBuild(target, { dir });
      const parsed = parsePobBuild(found.xml);
      printOutput({ ...found, build: parsed }, asJson, [
        `Loaded local PoB2 build: ${found.name} (${found.path})`,
        `  Class: ${parsed.ascendancy ?? parsed.className ?? "unknown"} (Lv ${parsed.level ?? "?"})`,
        `  Main skill: ${parsed.mainSkill ?? "unknown"}`,
        `  Items: ${parsed.items.length}, Skill groups: ${parsed.skillGroups.length}`,
      ]);
      return 0;
    }
    if (sub === "parse" || sub === "audit" || sub === "tree" || sub === "supports") {
      const raw = strFlag(flags, "code", "file") ?? positionals[2] ?? "";
      if (!raw) throw new Error(`Provide PoB2 code, XML, pobb.in URL, or @file for pob ${sub}`);
      const xmlOrCode = await resolvePobOrFile(raw);
      const build = parsePobBuild(xmlOrCode);
      if (sub === "parse") {
        printOutput(build, asJson);
        return 0;
      }
      if (sub === "tree") {
        const tree = analyzePobTree(build, { dataPath });
        printOutput(tree, asJson, [
          `${tree.ascendancy} (${tree.class_name}) — ${tree.regular_points_spent} regular pts, ${tree.ascendancy_points_spent} ascendancy pts`,
          `  Keystones (${tree.keystones.length}): ${tree.keystones.map((k) => k.name).join(", ") || "none"}`,
          `  Notables (${tree.notables.length}): ${tree.notables.map((n) => n.name).join(", ") || "none"}`,
          `  Ascendancy Notables (${tree.ascendancy_notables.length}): ${tree.ascendancy_notables.map((a) => a.name).join(", ") || "none"}`,
          `  Jewel Sockets (${tree.jewel_sockets.length}, ${tree.empty_jewel_sockets} empty): ${tree.jewel_sockets.map((s) => `#${s.node_id} ${s.socket_name}=${s.jewel ? s.jewel.name : "EMPTY"}`).join("; ") || "none"}`,
          ...tree.warnings.map((w) => `  ! ${w}`),
        ]);
        return 0;
      }
      if (sub === "audit") {
        const engineMode = resolveEngine().mode;
        const audit =
          engineMode !== "none"
            ? await auditPobBuildWithEngine(xmlOrCode)
            : auditPobBuild(build);
        const estLabel =
          audit.stats.estimation_method === "pob_engine"
            ? "PoB Pinnacle Boss"
            : audit.stats.estimation_method === "none"
              ? "PoB Pinnacle"
              : "Heuristic Est";
        const calculationMethod =
          audit.stats.estimation_method === "pob_engine"
            ? "pob_engine"
            : audit.stats.estimation_method === "none"
              ? "pob_xml_pinnacle_config"
              : audit.stats.estimation_method === "pob_engine_required"
                ? "pob_engine_required"
                : "heuristic_fallback";
        const auditWithProvenance = {
          ...audit,
          provenance: {
            calculation_method: calculationMethod,
            pob_engine_mode: engineMode,
            dps_adjustment_method: audit.stats.dps_adjustment_method,
          },
        };
        const adjustedDpsText =
          audit.stats.dewatered_dps !== null
            ? audit.stats.dewatered_dps.toLocaleString()
            : "PoB2 engine required (no simulated DPS)";
        printOutput(auditWithProvenance, asJson, [
          `${audit.build.ascendancy} (${audit.build.className} lvl ${audit.build.level}) — ${audit.build.mainSkill ?? "Unknown Skill"}`,
          `  DPS: ${audit.stats.dps.toLocaleString()} -> ${estLabel}: ${adjustedDpsText} (${audit.stats.damage_breakdown.dominant_profile}) | EHP: ${audit.stats.ehp.toLocaleString()} | Phys Max Hit: ${audit.stats.max_hits.physical.toLocaleString()}`,
          `  Method: ${audit.stats.dps_adjustment_method} (engine: ${engineMode})`,
          `  Res: ${audit.stats.fire_res}/${audit.stats.cold_res}/${audit.stats.lightning_res} ele, ${audit.stats.chaos_res}% chaos`,
          ...audit.bottlenecks.map((b) => `  #${b.rank} [${b.category}] ${b.issue} -> ${b.fix}`),
        ]);
        return 0;
      }
      const supports = await rankSupportGemsWithEngine(xmlOrCode, {
        skill_name: strFlag(flags, "skill", "skill-name"),
        top: numFlag(flags, "top"),
      });
      printOutput(supports, asJson);
      return 0;
    }
    if (sub === "weights") {
      const raw = strFlag(flags, "code", "file") ?? positionals[2] ?? "";
      if (!raw) throw new Error("Provide PoB2 code, XML, pobb.in URL, or @file for pob weights");
      const xmlOrCode = await resolvePobOrFile(raw);
      const out = await computePobStatWeights(xmlOrCode, {
        ehpWeight: numFlag(flags, "ehp-weight"),
        dataPath,
      });
      if (out.method === "unavailable") {
        printOutput(out, asJson, [`PoB2 stat weights unavailable: ${out.error}`]);
        return 0;
      }
      printOutput(out, asJson, [
        `Stat Weights (${out.main_skill ?? "Unknown Skill"}, ${out.elapsed_ms}ms) — DPS ${out.baseline.dps.toLocaleString()} | EHP ${out.baseline.ehp.toLocaleString()}`,
        "  Top DPS vectors:",
        ...out.top_dps_vectors
          .slice(0, 5)
          .map((w) => `    - ${w.label}: +${w.delta_dps_pct}% DPS (${w.dps_pct_per_unit.toFixed(3)}%/unit)`),
        "  Top EHP vectors:",
        ...out.top_ehp_vectors
          .slice(0, 5)
          .map((w) => `    - ${w.label}: +${w.delta_ehp_pct}% EHP (${w.ehp_pct_per_unit.toFixed(3)}%/unit)`),
      ]);
      return 0;
    }
    if (sub === "compare") {
      const rawA = strFlag(flags, "a") ?? positionals[2] ?? "";
      const rawB = strFlag(flags, "b") ?? positionals[3] ?? "";
      if (!rawA || !rawB) throw new Error("Provide two PoB2 builds: exile-mcp pob compare <A> <B>");
      const [codeA, codeB] = await Promise.all([resolvePobOrFile(rawA), resolvePobOrFile(rawB)]);
      const cmp = comparePobBuilds(parsePobBuild(codeA), parsePobBuild(codeB));
      printOutput(cmp, asJson, [cmp.summary]);
      return 0;
    }
    if (sub === "spirit") {
      const raw = strFlag(flags, "code", "file");
      const build = raw ? parsePobBuild(await resolvePobOrFile(raw)) : undefined;
      const maxSpirit = numFlag(flags, "max", "max-spirit") ?? (positionals[2] !== undefined ? Number(positionals[2]) : undefined);
      const reservedSpirit = numFlag(flags, "reserved", "reserved-spirit");
      const archRaw = strFlag(flags, "archetype");
      const archetype =
        archRaw === "minion" ||
        archRaw === "caster" ||
        archRaw === "attack" ||
        archRaw === "bleed" ||
        archRaw === "es" ||
        archRaw === "balanced"
          ? (archRaw as SpiritArchetype)
          : undefined;
      const obj = strFlag(flags, "objective");
      const out = solveSpiritKnapsack({
        build,
        maxSpirit,
        reservedSpirit,
        archetype,
        objective: obj === "dps" || obj === "ehp" ? obj : "balanced",
      });
      printOutput(out, asJson, [
        `Spirit ${out.used_spirit}/${out.max_spirit} (${out.objective}, archetype=${out.archetype}, build_aware=${out.build_aware}):`,
        ...out.selected.map((s) => `  - ${s.name} (${s.cost} Spirit)`),
        ...(out.next_breakpoint ? [`  Next breakpoint: +${out.next_breakpoint.additional_spirit_needed} Spirit for ${out.next_breakpoint.skill}`] : []),
      ]);
      return 0;
    }
    if (sub === "runes") {
      const out = solveResistAndAttrGaps({
        fireRes: numFlag(flags, "fire") ?? 75,
        coldRes: numFlag(flags, "cold") ?? 75,
        lightningRes: numFlag(flags, "lightning") ?? 75,
        chaosRes: numFlag(flags, "chaos") ?? 0,
        availableSockets: numFlag(flags, "sockets") ?? 8,
      });
      printOutput(out, asJson, [
        `Rune/Core Tetris (${out.sockets_used}/${out.sockets_available} sockets, all_capped=${out.all_capped}):`,
        ...out.recommended_sockets.map((s) => `  - ${s.count}x ${s.rune} (${s.reason})`),
      ]);
      return 0;
    }
    if (sub === "roadmap") {
      const code = strFlag(flags, "code", "file") ?? positionals[2];
      const candRaw = strFlag(flags, "candidates");
      const candidates = candRaw ? JSON.parse(resolveTextOrFileInput(candRaw)) : undefined;
      const budgetDiv = numFlag(flags, "budget", "budget-div");
      if (code) {
        const parsed = parsePobBuild(await resolvePobOrFile(code));
        const roadmap = planBuildRoadmap(parsed, { candidates, budgetDiv });
        printOutput(roadmap, asJson);
        return 0;
      }
      const baseline = {
        fireRes: numFlag(flags, "fire") ?? 50,
        coldRes: numFlag(flags, "cold") ?? 50,
        lightningRes: numFlag(flags, "lightning") ?? 50,
        chaosRes: numFlag(flags, "chaos") ?? 0,
        dps: numFlag(flags, "dps") ?? 100_000,
        ehp: numFlag(flags, "ehp") ?? 10_000,
      };
      const tiers = planBudgetTiers(baseline, candidates ?? [], { budgetDiv });
      printOutput({ baseline, tiers }, asJson);
      return 0;
    }
    if (sub === "patch-impact") {
      const raw = strFlag(flags, "code", "file") ?? positionals[2] ?? "";
      if (!raw) throw new Error("Provide PoB2 code, XML, pobb.in URL, or @file for pob patch-impact");
      const build = parsePobBuild(await resolvePobOrFile(raw));
      const out = analyzeBuildPatchImpact(build, { patch: strFlag(flags, "patch") });
      printOutput(out, asJson, [
        `Patch Impact (${out.patch}): ${out.summary}`,
        ...out.findings.map((f) => `  [${f.severity.toUpperCase()} · ${f.category}] ${f.subject}: ${f.detail} -> ${f.action}`),
      ]);
      return 0;
    }
    if (sub === "explain") {
      const raw = strFlag(flags, "code", "file") ?? positionals[2] ?? "";
      if (!raw) throw new Error("Provide PoB2 code, XML, pobb.in URL, or @file for pob explain");
      const stat = strFlag(flags, "stat") ?? positionals[3] ?? "dps";
      const build = parsePobBuild(await resolvePobOrFile(raw));
      const out = explainBuildCalc(build, stat);
      printOutput(out, asJson, [
        `${out.stat}: ${out.resolved_value} ${out.unit} (${out.source})`,
        `  ${out.formula_summary}`,
        ...out.breakdown.map((b) => `  - [${b.kind}] ${b.label}: ${b.value}${b.note ? ` (${b.note})` : ""}`),
        ...out.warnings.map((w) => `  [Warning] ${w}`),
      ]);
      return 0;
    }
  }

  if (cmd === "map-clear") {
    const { simulateMapClear } = await import("../pob/mapClear.js");
    const { parsePobBuild } = await import("../pob/parser.js");
    const raw = strFlag(flags, "code", "file", "pob", "build") ?? positionals[1] ?? "";
    if (!raw) throw new Error("Provide PoB2 code, XML, pobb.in URL, or @file for map-clear");
    const build = parsePobBuild(await resolvePobOrFile(raw));
    const rawWaystone = strFlag(flags, "waystone", "waystone-text");
    const waystoneText = rawWaystone ? resolveTextOrFileInput(rawWaystone) : undefined;
    const mods = listFlag(flags, "mods", "mod");
    const out = simulateMapClear(build, {
      waystoneText,
      tier: numFlag(flags, "tier"),
      mods: mods.length ? mods : undefined,
      tabletCount: numFlag(flags, "tablets", "tablet-count"),
      hardcore: boolFlag(flags, "hc", "hardcore"),
    });
    printOutput(out, asJson, [
      `Map Clear (Tier ${out.tier}, mlvl ${out.monster_level}, revives=${out.revives_available}): verdict=${out.verdict.toUpperCase()}`,
      `  TTK (s): white=${out.estimated_ttk_sec.white ?? "-"} | magic=${out.estimated_ttk_sec.magic ?? "-"} | rare=${out.estimated_ttk_sec.rare ?? "-"} | boss=${out.estimated_ttk_sec.unique_boss ?? "-"}`,
      ...out.dangers.map((d) => `  [${d.severity.toUpperCase()}] ${d.mod} — ${d.reason}`),
      ...out.recommendations.map((r) => `  - ${r}`),
    ]);
    return 0;
  }

  if (cmd === "filter") {
    const { parsePobBuild } = await import("../pob/parser.js");
    const { generateLootFilter } = await import("../filter/generator.js");
    const { healAndRestyleFilter } = await import("../filter/restyler.js");
    if (sub === "generate") {
      const rawCode = strFlag(flags, "code", "pob", "build");
      const build = rawCode ? parsePobBuild(await resolvePobOrFile(rawCode)) : undefined;
      const strictRaw = strFlag(flags, "strictness");
      const strictness: FilterStrictness | undefined =
        strictRaw === "regular" ||
        strictRaw === "semi_strict" ||
        strictRaw === "strict" ||
        strictRaw === "very_strict" ||
        strictRaw === "uber_strict"
          ? strictRaw
          : undefined;
      const themeRaw = strFlag(flags, "theme");
      const theme: FilterTheme | undefined =
        themeRaw === "obsidian_gold" ||
        themeRaw === "arcane_violet" ||
        themeRaw === "crimson_iron" ||
        themeRaw === "clean_minimal" ||
        themeRaw === "colorblind_safe"
          ? themeRaw
          : undefined;
      const extraBases = listFlag(flags, "bases", "priority-bases", "extra-priority-bases");
      const soundModeRaw = strFlag(flags, "gfn-sound-mode", "sound-mode");
      const gfnSoundMode = soundModeRaw === "builtin" ? "builtin" : soundModeRaw === "optional" ? "optional" : undefined;
      const gfnSafe = boolFlag(flags, "gfn");
      const out = generateLootFilter({
        strictness,
        theme,
        build,
        extraPriorityBases: extraBases.length ? extraBases : undefined,
        showExceptional: flags.has("exceptional") ? boolFlag(flags, "exceptional") : undefined,
        minWaystoneTier: numFlag(flags, "min-waystone-tier", "waystone-tier"),
        gfnSafe: gfnSafe || undefined,
        compact: boolFlag(flags, "compact") || undefined,
        gfnSoundMode,
      });
      if (boolFlag(flags, "copy")) {
        if (copyToClipboard(out.filterText)) console.error("Copied filter text to clipboard.");
        else console.error("Could not copy to clipboard.");
      }
      if (out.gfn && !asJson) {
        console.error(`[GFN] ready=${out.gfn.ready} (sound rewrites: ${out.gfn.soundRewrites}) — upload: ${out.gfn.uploadUrl}`);
        console.error(`[GFN] ${out.gfn.instructions}`);
        for (const w of out.gfn.warnings) console.error(`[GFN] ! ${w}`);
      }
      if (asJson) {
        printOutput(out, true);
      } else {
        process.stdout.write(out.filterText);
      }
      return 0;
    }
    if (sub === "restyle") {
      const rawFilter = strFlag(flags, "filter", "file", "input") ?? positionals[2] ?? "";
      if (!rawFilter) throw new Error("Provide --filter <text|@file> or path for filter restyle");
      const filterText = resolveTextOrFileInput(rawFilter);
      const rawCode = strFlag(flags, "code", "pob", "build");
      const build = rawCode ? parsePobBuild(await resolvePobOrFile(rawCode)) : undefined;
      const themeRaw = strFlag(flags, "theme");
      const theme: FilterTheme | undefined =
        themeRaw === "obsidian_gold" ||
        themeRaw === "arcane_violet" ||
        themeRaw === "crimson_iron" ||
        themeRaw === "clean_minimal" ||
        themeRaw === "colorblind_safe"
          ? themeRaw
          : undefined;
      const soundModeRaw = strFlag(flags, "gfn-sound-mode", "sound-mode");
      const gfnSoundMode = soundModeRaw === "builtin" ? "builtin" : soundModeRaw === "optional" ? "optional" : undefined;
      const gfnSafe = boolFlag(flags, "gfn");
      const out = healAndRestyleFilter(filterText, {
        theme,
        build,
        healDeprecated: flags.has("heal-deprecated") ? boolFlag(flags, "heal-deprecated") : undefined,
        injectBuildBases: flags.has("inject-build-bases") ? boolFlag(flags, "inject-build-bases") : undefined,
        extraHideBelowEx: numFlag(flags, "hide-below-ex", "extra-hide-below-ex"),
        gfnSafe: gfnSafe || undefined,
        compact: boolFlag(flags, "compact") || undefined,
        gfnSoundMode,
      });
      if (boolFlag(flags, "copy")) {
        if (copyToClipboard(out.filterText)) console.error("Copied filter text to clipboard.");
        else console.error("Could not copy to clipboard.");
      }
      if (out.gfn && !asJson) {
        console.error(`[GFN] ready=${out.gfn.ready} (sound rewrites: ${out.gfn.soundRewrites}) — upload: ${out.gfn.uploadUrl}`);
        console.error(`[GFN] ${out.gfn.instructions}`);
        for (const w of out.gfn.warnings) console.error(`[GFN] ! ${w}`);
      }
      if (asJson) {
        printOutput(out, true);
      } else {
        process.stdout.write(out.filterText);
      }
      return 0;
    }
  }

  if (cmd === "auth") {
    const { deletePoesessid, getPoesessidStatus, storePoesessid } = await import("../trade/keyring.js");
    if (sub === "login") {
      const secret = await readSecretFromStdin("Enter POESESSID (input hidden): ");
      if (!secret) {
        throw new Error("No POESESSID provided on stdin.");
      }
      const res = storePoesessid(secret);
      printOutput(res, asJson, [
        `Stored POESESSID in ${res.backend} (${res.service}/${res.account}).`,
      ]);
      return 0;
    }
    if (sub === "logout") {
      const res = deletePoesessid();
      printOutput(res, asJson, [
        res.deleted
          ? `Removed POESESSID from ${res.backend}.`
          : `No stored POESESSID found in ${res.backend}.`,
      ]);
      return 0;
    }
    if (sub === "status") {
      const res = getPoesessidStatus();
      printOutput(res, asJson, [
        `POESESSID configured: ${res.configured ? "yes" : "no"} (source=${res.source}, backend=${res.backend})`,
      ]);
      return 0;
    }
    throw new Error("Usage: exile-mcp auth <login|logout|status>");
  }

  if (cmd === "overlay") {
    const { startOverlayServer } = await import("../overlay/server.js");
    const modeRaw = strFlag(flags, "mode");
    const mode: "local" | "gfn" = modeRaw === "gfn" ? "gfn" : "local";
    if (modeRaw && modeRaw !== "local" && modeRaw !== "gfn") {
      throw new Error(`Invalid --mode "${modeRaw}". Expected "local" or "gfn".`);
    }
    const running = await startOverlayServer({
      port: numFlag(flags, "port") ?? 4320,
      host: strFlag(flags, "host") ?? "127.0.0.1",
      clientLogPath: strFlag(flags, "client-log"),
      buildPath: strFlag(flags, "build"),
      league: defaultLeague,
      mode,
      authToken: strFlag(flags, "token"),
    });
    if (asJson) {
      printOutput(
        {
          ok: true,
          mode: running.mode,
          url: running.url,
          ...(running.accessUrl ? { accessUrl: running.accessUrl } : {}),
          host: running.host,
          port: running.port,
        },
        true,
      );
    } else {
      console.error(`exile-mcp overlay companion (${running.mode}) listening on ${running.accessUrl ?? running.url}`);
      if (running.mode === "gfn") {
        console.error("GFN mode: expose via a tunnel (e.g. cloudflared tunnel --url " + running.url + ") and open the tokenized URL in Steam Overlay (Shift+Tab).");
      }
      console.error("Press Ctrl+C to stop.");
    }
    await new Promise<void>((resolveStop) => {
      const stop = () => {
        void running.close().finally(resolveStop);
      };
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
    });
    return 0;
  }

  if (cmd === "regex" && sub === "compile") {
    const { compilePoe2Regex } = await import("../regex/compiler.js");
    const preset = strFlag(flags, "preset", "build-preset");
    const out = compilePoe2Regex({
      domain: strFlag(flags, "domain") ?? "waystone",
      build_preset: preset,
      avoid_hazards:
        boolFlag(flags, "avoid-hazards") || (!preset && !flags.has("must") && !flags.has("must-match")),
      archetypes: listFlag(flags, "archetypes"),
      exclude: listFlag(flags, "exclude"),
      must_match: listFlag(flags, "must", "must-match"),
      any_match: listFlag(flags, "any", "any-match"),
      max_chars: numFlag(flags, "max-chars") ?? 50,
      min_pack_size: numFlag(flags, "min-pack-size"),
      min_item_rarity: numFlag(flags, "min-rarity"),
      min_waystone_drop: numFlag(flags, "min-waystone"),
      min_tier: numFlag(flags, "min-tier"),
      max_tier: numFlag(flags, "max-tier"),
      round10: boolFlag(flags, "round10"),
      delirious: boolFlag(flags, "delirious"),
    });
    printOutput(out, asJson, [
      `Regex (${out.char_length}/${out.max_chars} chars, FP=${out.false_positives}, FN=${out.false_negatives}):`,
      out.regex,
    ]);
    return 0;
  }

  if (cmd === "trade") {
    const { searchTrade2 } = await import("../trade/search.js");
    const { findCraftingBases, findCraftSnipes, findPobUpgrades } = await import("../trade/toolkit.js");
    const { buildTrade2ExchangeUrl, buildTrade2SearchUrl } = await import("../trade/url.js");
    const { EXILE_MCP_USER_AGENT } = await import("../net/userAgent.js");
    if (sub === "url") {
      const statsList = listFlag(flags, "stats", "stat");
      const anyStatsList = listFlag(flags, "any-stats");
      const excludeStatsList = listFlag(flags, "exclude-stats");
      const out = buildTrade2SearchUrl(
        {
          league: defaultLeague,
          base_type: strFlag(flags, "base", "base-type"),
          unique_name: strFlag(flags, "unique", "unique-name"),
          category: strFlag(flags, "category"),
          rarity: parseRarity(strFlag(flags, "rarity")),
          min_ilvl: numFlag(flags, "min-ilvl"),
          max_ilvl: numFlag(flags, "max-ilvl"),
          min_dps: numFlag(flags, "min-dps"),
          min_es: numFlag(flags, "min-es"),
          min_spirit: numFlag(flags, "min-spirit"),
          max_price: strFlag(flags, "max-price"),
          stats: statsList.length ? statsList : undefined,
          any_stats: anyStatsList.length ? anyStatsList : undefined,
          exclude_stats: excludeStatsList.length ? excludeStatsList : undefined,
          corrupted: flags.has("corrupted") ? boolFlag(flags, "corrupted") : undefined,
        },
        defaultLeague,
      );
      printOutput(out, asJson, [
        out.title,
        out.url,
        ...(out.warnings ?? []).map((w) => `[Warning] ${w}`),
      ]);
      return 0;
    }
    if (sub === "search") {
      const statsList = listFlag(flags, "stats", "stat");
      const anyStatsList = listFlag(flags, "any-stats");
      const excludeStatsList = listFlag(flags, "exclude-stats");
      const out = await searchTrade2(
        {
          league: defaultLeague,
          base_type: strFlag(flags, "base", "base-type"),
          unique_name: strFlag(flags, "unique", "unique-name"),
          category: strFlag(flags, "category"),
          rarity: parseRarity(strFlag(flags, "rarity")),
          min_ilvl: numFlag(flags, "min-ilvl"),
          max_ilvl: numFlag(flags, "max-ilvl"),
          max_level_req: numFlag(flags, "max-level-req"),
          min_dps: numFlag(flags, "min-dps"),
          min_pdps: numFlag(flags, "min-pdps"),
          min_edps: numFlag(flags, "min-edps"),
          min_es: numFlag(flags, "min-es"),
          min_evasion: numFlag(flags, "min-evasion"),
          min_armour: numFlag(flags, "min-armour"),
          min_spirit: numFlag(flags, "min-spirit"),
          max_price: strFlag(flags, "max-price"),
          stats: statsList.length ? statsList : undefined,
          any_stats: anyStatsList.length ? anyStatsList : undefined,
          exclude_stats: excludeStatsList.length ? excludeStatsList : undefined,
          corrupted: flags.has("corrupted") ? boolFlag(flags, "corrupted") : undefined,
          fractured: flags.has("fractured") ? boolFlag(flags, "fractured") : undefined,
          sort: strFlag(flags, "sort"),
          limit: numFlag(flags, "limit"),
        },
        {
          defaultLeague,
          userAgent: EXILE_MCP_USER_AGENT,
        },
      );
      printOutput(out, asJson, [
        `Trade2 Search (${out.league}, ${out.total} total, sort=${out.sort}): ${out.trade_url}`,
        ...(out.freshness_note ? [`Freshness: ${out.freshness_note}`] : []),
        ...out.items.map((it) => {
          const title = it.name && it.name !== it.baseType ? `${it.name} (${it.baseType})` : it.baseType || it.name;
          return `  - ${it.price?.formatted ?? "unpriced"} | ${title} | ilvl ${it.ilvl ?? "?"} | ${it.account ?? "unknown"}`;
        }),
        ...out.warnings.map((w) => `[Warning] ${w}`),
      ]);
      return 0;
    }
    if (sub === "bases") {
      const targetMods = listFlag(flags, "target-mods", "targets");
      const out = await findCraftingBases(
        {
          league: defaultLeague,
          base_type: strFlag(flags, "base", "base-type"),
          category: strFlag(flags, "category"),
          slot: strFlag(flags, "slot"),
          target_ilvl: numFlag(flags, "target-ilvl", "min-ilvl"),
          max_ilvl: numFlag(flags, "max-ilvl"),
          target_mods: targetMods.length ? targetMods : undefined,
          use_sweetspot: boolFlag(flags, "sweetspot", "use-sweetspot"),
          exceptional: boolFlag(flags, "exceptional"),
          fractured_mod: strFlag(flags, "fractured-mod"),
          min_rune_sockets: numFlag(flags, "min-rune-sockets"),
          min_charm_slots: numFlag(flags, "min-charm-slots"),
          max_price: strFlag(flags, "max-price"),
          sort: strFlag(flags, "sort"),
          limit: numFlag(flags, "limit"),
          execute: !boolFlag(flags, "no-execute"),
          dataPath,
        },
        {
          defaultLeague,
          userAgent: EXILE_MCP_USER_AGENT,
        },
      );
      printOutput(out, asJson, [
        `Trade2 Bases (${out.league}, ilvl ${out.derived_ilvl}+): ${out.trade_url}`,
        `  ${out.ilvl_rationale}`,
        ...out.items.map((it) => `  - ${it.price?.formatted ?? "unpriced"} | ${it.baseType || it.name} | ilvl ${it.ilvl ?? "?"}`),
        ...out.warnings.map((w) => `[Warning] ${w}`),
      ]);
      return 0;
    }
    if (sub === "snipe") {
      const keeperMods = listFlag(flags, "keeper-mods", "keeper", "stats");
      const optionalMods = listFlag(flags, "optional-mods", "optional");
      const out = await findCraftSnipes(
        {
          league: defaultLeague,
          base_type: strFlag(flags, "base", "base-type"),
          category: strFlag(flags, "category"),
          slot: strFlag(flags, "slot"),
          min_ilvl: numFlag(flags, "min-ilvl"),
          keeper_mods: keeperMods.length ? keeperMods : undefined,
          optional_mods: optionalMods.length ? optionalMods : undefined,
          fractured_mod: strFlag(flags, "fractured-mod"),
          open_prefixes: numFlag(flags, "open-prefixes"),
          open_suffixes: numFlag(flags, "open-suffixes"),
          open_affixes: numFlag(flags, "open-affixes"),
          max_price: strFlag(flags, "max-price"),
          sort: strFlag(flags, "sort"),
          limit: numFlag(flags, "limit"),
          execute: !boolFlag(flags, "no-execute"),
          dataPath,
        },
        {
          defaultLeague,
          userAgent: EXILE_MCP_USER_AGENT,
        },
      );
      printOutput(out, asJson, [
        `Trade2 Craft Snipe (${out.league}): ${out.trade_url}`,
        ...out.items.map((row) => `  - ${row.item.price?.formatted ?? "unpriced"} | ${row.item.baseType || row.item.name} | ${row.validated_finish?.recommended_action ?? "verify with poe2_craft_next"}`),
        ...out.warnings.map((w) => `[Warning] ${w}`),
      ]);
      return 0;
    }
    if (sub === "upgrade") {
      const rawPob = strFlag(flags, "pob", "code", "file") ?? positionals[2] ?? "";
      const slot = strFlag(flags, "slot") ?? positionals[3] ?? "";
      if (!rawPob || !slot) throw new Error("Provide --pob <code|@file|url> and --slot <slot>");
      const codeOrXml = await resolvePobOrFile(rawPob);
      const out = await findPobUpgrades(
        {
          code_or_xml: codeOrXml,
          slot,
          budget_div: numFlag(flags, "budget-div"),
          max_price: strFlag(flags, "max-price"),
          preset: strFlag(flags, "preset"),
          league: defaultLeague,
          rarity: strFlag(flags, "rarity") as never,
          sort: strFlag(flags, "sort"),
          limit: numFlag(flags, "limit"),
          execute: !boolFlag(flags, "no-execute"),
        },
        {
          defaultLeague,
          userAgent: EXILE_MCP_USER_AGENT,
        },
      );
      printOutput(out, asJson, [
        `Trade2 Upgrade for ${out.slot} (${out.category}, ${out.league}): ${out.trade_url}`,
        ...(out.live_url ? [`  Live: ${out.live_url}`] : []),
        ...out.items.map((it) => `  - ${it.price?.formatted ?? "unpriced"} | ${it.name || it.baseType} | score=${it.weighted_score ?? "n/a"}`),
        ...out.warnings.map((w) => `[Warning] ${w}`),
      ]);
      return 0;
    }
    if (sub === "exchange") {
      const want = listFlag(flags, "want");
      const have = listFlag(flags, "have");
      if (!want.length || !have.length) throw new Error("Provide --want <a,b> and --have <c,d>");
      const out = buildTrade2ExchangeUrl(
        {
          league: defaultLeague,
          want,
          have,
          min_stock: numFlag(flags, "min-stock"),
        },
        defaultLeague,
      );
      printOutput(out, asJson, [out.title, out.url]);
      return 0;
    }
  }

  if (cmd === "econ") {
    const { scanCurrencyArbitrage } = await import("../economy/arbitrage.js");
    const { planCommanderDispatch } = await import("../economy/commanders.js");
    const { priceItemWithComps } = await import("../economy/compPricing.js");
    const { computeBossEv, rankFarmingStrategies } = await import("../economy/strategies.js");
    const { fetchPoe2ScoutPrices } = await import("../meta/fetchers.js");
    if (sub === "profit-craft") {
      return await runProfitCraftCli();
    }
    if (sub === "arbitrage") {
      const rawQuotes = strFlag(flags, "quotes");
      const quotes: CurrencyPairQuote[] = rawQuotes ? JSON.parse(resolveTextOrFileInput(rawQuotes)) : [];
      const out = scanCurrencyArbitrage(quotes, {
        minSpreadPct: numFlag(flags, "min-spread"),
        limit: numFlag(flags, "limit"),
      });
      printOutput(out, asJson);
      return 0;
    }
    if (sub === "boss-ev") {
      const out = computeBossEv();
      printOutput(out, asJson, out.bosses.map((b) => `${b.boss}: entry ${b.entry_cost_ex} ex -> EV ${b.expected_return_ex} ex (ROI ${b.roi_pct}%) | ${b.top_chase}`));
      return 0;
    }
    if (sub === "farm") {
      const out = rankFarmingStrategies({
        stage: strFlag(flags, "stage"),
        budget: strFlag(flags, "budget"),
      });
      printOutput(out, asJson, out.strategies.map((s) => `[${s.stage}/${s.budget}] ${s.name} (${s.estDivPerHour}) — ${s.summary}`));
      return 0;
    }
    if (sub === "prices") {
      const out = await fetchPoe2ScoutPrices({
        league: defaultLeague,
        category: strFlag(flags, "category"),
        kind: strFlag(flags, "kind"),
      });
      printOutput(
        out,
        asJson,
        asJson
          ? undefined
          : [
              `League: ${out.league} (${out.category})`,
              ...(out.warning ? [`[Warning] ${out.warning}`] : []),
              ...out.items.slice(0, 20).map((i) => `  ${i.name}: ${i.priceEx ?? "?"} ex`),
            ],
      );
      return 0;
    }
    if (sub === "commander") {
      const stageRaw = strFlag(flags, "stage");
      const stage =
        stageRaw === "day1_3" || stageRaw === "week1_2" || stageRaw === "mid_late" ? stageRaw : undefined;
      const out = planCommanderDispatch({
        waystoneTier: numFlag(flags, "tier", "waystone-tier") ?? 11,
        waystoneMods: numFlag(flags, "mods", "waystone-mods"),
        hasLethalHazards: Boolean(flags.get("lethal") || flags.get("hazards")),
        tabletCount: numFlag(flags, "tablets"),
        inputCostEx: numFlag(flags, "cost", "input-cost") ?? 8,
        commanderPower: numFlag(flags, "power"),
        offlineHours: numFlag(flags, "hours"),
        commanders: numFlag(flags, "commanders"),
        stage,
      });
      printOutput(out, asJson, [
        `Recommendation: ${out.recommendation} (${Math.round(out.estimatedSuccessRate * 100)}% success, risk=${out.riskTier})`,
        `Expected return: ${out.expectedReturnExPerMap} ex/map | Net: ${out.expectedNetProfitExPerMap} ex/map | Offline total (${out.totalMapsQueued} maps): ${out.expectedOfflineProfitEx} ex`,
        ...out.rationale,
      ]);
      return 0;
    }
    if (sub === "price") {
      const rawItem = strFlag(flags, "item") ?? positionals[2];
      if (!rawItem) throw new Error("Missing --item <tooltip|@file>");
      const stageFlag = strFlag(flags, "stage");
      const league_stage: LeaguePricingStage | undefined =
        stageFlag === "day1_3" || stageFlag === "week1_2" || stageFlag === "mid_late" ? stageFlag : undefined;
      const out = await priceItemWithComps({
        item_text: resolveTextOrFileInput(rawItem),
        league: defaultLeague,
        league_stage,
        divine_in_exalted: numFlag(flags, "div-rate", "divine-in-exalted"),
        chaos_per_divine: numFlag(flags, "chaos-per-divine"),
        liveComps: boolFlag(flags, "no-live") ? false : undefined,
        dataPath,
      });
      const minEx: number | null = out.estimatedMinEx ?? null;
      const maxEx: number | null = out.estimatedMaxEx ?? null;
      const minDiv: number | null = out.estimatedMinDiv ?? null;
      const maxDiv: number | null = out.estimatedMaxDiv ?? null;
      const method = String(out.pricingMethod);
      const compCount = out.comps?.count ?? 0;
      const estimateLine =
        minEx === null || maxEx === null || minDiv === null || maxDiv === null
          ? method === "thin_market"
            ? `Estimated: Thin market (${compCount} ${compCount === 1 ? "comp" : "comps"}) — open Trade2 link below`
            : "Estimated: No live comps (open Trade2 link below)"
          : `Estimated: ${minEx}-${maxEx} ex (${minDiv}-${maxDiv} div @ ${out.divineInExalted} ex/div)`;
      printOutput(out, asJson, [
        `${out.item.name || out.item.baseType} (${out.resolvedPool ?? out.item.itemClass ?? "unknown"}) [${out.pricingMethod}, ${out.confidence} confidence]`,
        estimateLine,
        `Suggested list: ${out.recommendedStartPrice}`,
        ...(out.freshness_note ? [`Freshness: ${out.freshness_note}`] : []),
        `Trade2 comp check: ${out.tradeSearchUrl}`,
      ]);
      return 0;
    }
  }

  if (cmd === "meta" && sub === "live") {
    const { fetchPoeNinjaMeta } = await import("../meta/fetchers.js");
    const out = await fetchPoeNinjaMeta({
      league: defaultLeague,
      mode: parseLeagueMode(strFlag(flags, "mode")),
    });
    printOutput(out, asJson);
    return 0;
  }

  if (cmd === "meta" && sub === "builds") {
    const { describeNinjaBuildsSource, NinjaBuildStore, syncNinjaBuildsFromRelease } = await import("../meta/ninjaIndex.js");
    const dbPath = strFlag(flags, "db", "db-path");
    const syncResult = boolFlag(flags, "sync")
      ? await syncNinjaBuildsFromRelease({ outPath: dbPath })
      : undefined;
    const presetRaw = strFlag(flags, "preset")?.toLowerCase();
    const preset: NinjaSearchPreset | undefined =
      presetRaw === "sleeper" || presetRaw === "dps" || presetRaw === "tanky" || presetRaw === "fast"
        ? presetRaw
        : undefined;
    const includeUniques = listFlag(flags, "uniques", "include-uniques");
    const excludeTerms = listFlag(flags, "exclude", "exclude-terms");
    const store = new NinjaBuildStore(dbPath);
    try {
      const stats = store.getStats();
      const builds = store.searchBuilds({
        league: defaultLeague,
        ascendancy: strFlag(flags, "ascendancy", "asc"),
        mainSkill: strFlag(flags, "skill", "main-skill"),
        includeUniques: includeUniques.length ? includeUniques : undefined,
        excludeTerms: excludeTerms.length ? excludeTerms : undefined,
        minDps: numFlag(flags, "min-dps"),
        minEhp: numFlag(flags, "min-ehp"),
        minLevel: numFlag(flags, "min-level"),
        preset,
        limit: numFlag(flags, "limit") ?? 25,
      });
      const stamp = describeNinjaBuildsSource(stats, syncResult);
      printOutput(
        { count: builds.length, builds, stats, ...(syncResult ? { sync: syncResult } : {}), ...stamp },
        asJson,
        [
          `Indexed poe.ninja Builds (${builds.length} shown / ${stats.count} total in ${stats.dbPath})${syncResult ? ` [sync=${syncResult.status}]` : ""} — source ${stamp.source}, age ${stamp.age ?? "unknown"}${stamp.stale ? " (stale)" : ""}:`,
          ...(stamp.degraded_note ? [`  ! ${stamp.degraded_note}`] : []),
          ...builds.map(
            (b) =>
              `  - [${b.ascendancy || b.className} Lv${b.level}] ${b.character} — ${b.mainSkill} | DPS ${Math.round(b.dps).toLocaleString()} | EHP ${Math.round(b.ehp).toLocaleString()}`,
          ),
        ],
      );
      return 0;
    } finally {
      store.close();
    }
  }

  if (cmd === "hype" && sub === "scan") {
    const { fetchCreatorPulse } = await import("../meta/creators.js");
    const { fetchRedditPoe2Signals, scanTranscriptDir } = await import("../meta/fetchers.js");
    const query = strFlag(flags, "query") ?? positionals[2];
    const transcriptDir = strFlag(flags, "transcripts", "transcript-dir");
    const limit = numFlag(flags, "limit");
    const days = numFlag(flags, "days");
    const includeCreators = !boolFlag(flags, "no-creators");
    const [redditRes, creatorsRes] = await Promise.allSettled([
      fetchRedditPoe2Signals({ query, subreddit: strFlag(flags, "subreddit"), limit }),
      includeCreators
        ? fetchCreatorPulse({
            query,
            days,
            limit: limit ?? 10,
            dataPath,
          })
        : Promise.resolve(null),
    ]);
    const reddit = redditRes.status === "fulfilled"
      ? redditRes.value
      : { subreddit: strFlag(flags, "subreddit") ?? "PathOfExile2", query: query ?? null, posts: [], error: String(redditRes.reason) };
    const creators = creatorsRes.status === "fulfilled" ? creatorsRes.value : null;
    let transcripts = transcriptDir ? scanTranscriptDir(transcriptDir, { days }) : null;
    if (transcripts && query) {
      const q = query.toLowerCase();
      const filteredTx = transcripts.recentTranscripts.filter((t) =>
        [t.title, t.channel, ...t.ascendancies, ...t.skills, ...t.bases, ...t.uniques].join(" ").toLowerCase().includes(q),
      );
      const filteredCo = transcripts.cooccurrences.filter((c) =>
        [c.ascendancy, c.skill, ...c.creators, ...c.bases, ...c.uniques].join(" ").toLowerCase().includes(q),
      );
      transcripts = {
        transcriptCount: filteredTx.length,
        recentTranscripts: filteredTx,
        cooccurrences: filteredCo,
      };
    }
    printOutput({ query: query ?? null, reddit, creators, transcripts }, asJson);
    return 0;
  }

  if (cmd === "creators") {
    const { addCustomCreator, discoverNewCreators, fetchCreatorPulse, loadCreatorsRegistry, removeCustomCreator } = await import("../meta/creators.js");
    if (!sub || sub === "list") {
      const reg = loadCreatorsRegistry({ dataPath });
      printOutput(reg, asJson, [
        `exile-mcp creators (${reg.creators.length} total: ${reg.bundledCount} bundled, ${reg.customCount} custom, ${reg.feedReadyCount} live-feed ready)`,
        ...reg.creators.slice(0, numFlag(flags, "limit") ?? 30).map((c) =>
          `  - ${c.name}${c.custom ? " [custom]" : ""}${c.youtube ? ` (${c.youtube})` : ""}${c.youtube_channel_id ? ` [${c.youtube_channel_id}]` : c.feed_url ? ` [rss]` : " [no feed id]"}`,
        ),
      ]);
      return 0;
    }
    if (sub === "add") {
      const target = strFlag(flags, "youtube", "url") ?? positionals[2];
      const feedUrl = strFlag(flags, "feed", "feed-url");
      const channelId = strFlag(flags, "channel-id");
      const isRss = target && !target.includes("youtube.com") && !target.includes("youtu.be") && /^https:\/\//i.test(target) && !feedUrl;
      const out = await addCustomCreator(
        {
          name: strFlag(flags, "name"),
          youtube: isRss ? undefined : target,
          channel_id: channelId,
          feed_url: feedUrl ?? (isRss ? target : undefined),
          focus: strFlag(flags, "focus"),
        },
        { dataPath },
      );
      printOutput(out, asJson, [
        `${out.updated ? "Updated" : "Added"} creator: ${out.creator.name}`,
        `  Channel/Feed: ${out.creator.youtube_channel_id ?? out.creator.feed_url ?? "none"}`,
        `  Saved to: ${out.customPath} (${out.totalCreators} total creators)`,
      ]);
      return 0;
    }
    if (sub === "remove") {
      const target = positionals[2] ?? strFlag(flags, "name", "channel-id");
      if (!target) throw new Error("Provide a custom creator name or channel ID to remove.");
      const out = removeCustomCreator(target, { dataPath });
      printOutput(out, asJson, [out.removed ? `Removed custom creator "${out.removedName}" from ${out.customPath}` : out.note ?? "Not removed."]);
      return out.removed ? 0 : 1;
    }
    if (sub === "discover") {
      const out = await discoverNewCreators({
        query: strFlag(flags, "query") ?? positionals[2],
        subreddit: strFlag(flags, "subreddit"),
        limit: numFlag(flags, "limit") ?? 10,
        dataPath,
      });
      printOutput(out, asJson, [
        `Discovered ${out.discovered.length} new PoE2 YouTube creators (scanned ${out.postsScanned} posts, skipped ${out.alreadyTrackedSkipped} already tracked):`,
        ...out.discovered.map((c) => `  - ${c.name}${c.youtube ? ` (${c.youtube})` : ""} — ${c.mentions}x mentioned | ${c.sampleVideos[0]?.title ?? ""}`),
      ]);
      return 0;
    }
    if (sub === "pulse") {
      const out = await fetchCreatorPulse({
        query: strFlag(flags, "query") ?? positionals[2],
        creators: listFlag(flags, "creators", "creator"),
        days: numFlag(flags, "days") ?? 14,
        maxCreators: numFlag(flags, "max-creators") ?? 18,
        limit: numFlag(flags, "limit") ?? 15,
        includeAllPatches: boolFlag(flags, "all-patches"),
        dataPath,
      });
      printOutput(out, asJson, [
        `Live Creator Pulse (${out.creatorsSucceeded}/${out.creatorsScanned} feeds, ${out.videoCount} PoE2 1.0 videos in last ${out.daysWindow}d):`,
        ...out.videos.map((v) => `  - [${v.creator}] ${v.title} (${v.views.toLocaleString()} views, ${v.viewsPerHour}/hr)${v.pobLinks.length ? ` [PoB: ${v.pobLinks[0]}]` : ""}`),
      ]);
      return 0;
    }
  }

  if (cmd === "builds") {
    const { loadBundledBuildsPack, saveCustomIndexedBuild, searchIndexedBuilds } = await import("../data/builds.js");
    const { buildBundleToIndexedBuild, importPoe2BuildFromPath } = await import("../pob/buildFile.js");
    if (sub === "import") {
      const target = positionals[2] ?? strFlag(flags, "file", "path");
      if (!target) throw new Error("Provide a .zip, .build file, or folder path: exile-mcp builds import <path>");
      const bundle = importPoe2BuildFromPath(target);
      const indexed = buildBundleToIndexedBuild(bundle);
      const shouldSave = !boolFlag(flags, "no-save", "dry-run");
      const saved = shouldSave ? saveCustomIndexedBuild(indexed) : null;
      printOutput({ bundle, indexed, ...(saved ? { saved } : {}) }, asJson, [
        `Imported PoE2 .build Bundle: ${bundle.title}`,
        `  Class / Ascendancy: ${bundle.className ?? "?"} / ${bundle.ascendancy ?? "?"} (patch ${bundle.patch})`,
        `  Author: ${bundle.author ?? "Unknown"} | Source: ${bundle.source}${bundle.link ? ` | ${bundle.link}` : ""}`,
        `  Main Skill: ${bundle.mainSkill ?? "Unspecified"} | Stages: ${bundle.stageCount}`,
        ...bundle.stages.map(
          (s) =>
            `  - [${s.stageLabel}] ${s.passiveCount} passives, ${s.skills.length} skill groups | Top: ${s.skills
              .slice(0, 3)
              .map((sk) => `${sk.name}${sk.supports.length ? ` (${sk.supports.map((x) => x.name).join(", ")})` : ""}`)
              .join(" ; ")}`,
        ),
        saved ? `  Saved to: ${saved.customPath} (${saved.totalCustomBuilds} custom build(s))` : "  Dry-run (--no-save): not saved to disk.",
      ]);
      return 0;
    }
    const out = searchIndexedBuilds({
      query: strFlag(flags, "query") ?? (sub === "search" ? positionals[2] : undefined),
      ascendancy: strFlag(flags, "ascendancy", "asc"),
      source: strFlag(flags, "source"),
      limit: numFlag(flags, "limit") ?? 25,
      dataPath,
    });
    const pack = loadBundledBuildsPack(dataPath);
    printOutput({ ...out, totalLoaded: pack.builds.length }, asJson, [
      `Indexed PoE2 1.0 Builds (${out.count}/${out.totalIndexed}):`,
      ...out.builds.map(
        (b) =>
          `  - [${b.provenance === "confirmed_1_0" ? "1.0" : "pre-1.0"} · ${b.ascendancy ?? b.className ?? "PoE2"}] ${b.title} (${b.creator ?? b.source})${b.stages?.length ? ` [${b.stages.length} stages]` : ""}${b.url ? ` | ${b.url}` : ""}`,
      ),
    ]);
    return 0;
  }

  if (cmd === "guides") {
    const { fetchBuildGuides } = await import("../meta/creators.js");
    const out = await fetchBuildGuides({
      query: strFlag(flags, "query") ?? (sub === "search" ? positionals[2] : sub),
      ascendancy: strFlag(flags, "ascendancy", "asc"),
      creators: listFlag(flags, "creators", "creator"),
      days: numFlag(flags, "days") ?? 21,
      requirePob: boolFlag(flags, "pob-only", "require-pob"),
      offline: boolFlag(flags, "offline"),
      limit: numFlag(flags, "limit") ?? 10,
      dataPath,
    });
    printOutput(out, asJson, [
      `Indexed PoE2 1.0 Builds (${out.indexedBuildCount} matched):`,
      ...out.indexedBuilds.map((b) =>
        `  - [${b.tier ?? "-"} · ${b.ascendancy ?? b.className ?? "PoE2"}] ${b.title} (${b.creator ?? b.source})${b.url ? ` | ${b.url}` : ""}`,
      ),
      ...(out.guides.length > 0
        ? [
            `Live Creator Feeds (${out.guideCount} matched):`,
            ...out.guides.map((g) =>
              `  - [${g.creator}] ${g.title} (${g.views.toLocaleString()} views)${g.pobLinks[0] ? ` | PoB: ${g.pobLinks[0]}` : ""}${g.guideLinks[0] ? ` | Guide: ${g.guideLinks[0]}` : ""}`,
            ),
          ]
        : []),
    ]);
    return 0;
  }

  if (cmd === "watch") {
    const { runClipboardWatch } = await import("./watch.js");
    const intervalMs = numFlag(flags, "interval");
    const league = strFlag(flags, "league");
    const liveComps = !boolFlag(flags, "offline");
    const once = boolFlag(flags, "once");
    const controller = new AbortController();
    const onSig = () => controller.abort();
    process.once("SIGINT", onSig);
    process.once("SIGTERM", onSig);
    try {
      await runClipboardWatch({
        league,
        intervalMs,
        liveComps,
        once,
        signal: controller.signal,
      });
      return 0;
    } finally {
      process.off("SIGINT", onSig);
      process.off("SIGTERM", onSig);
    }
  }

  if (cmd === "memory") {
    const { handlePlayerMemory, loadPlayerMemory, renderPlayerMemoryContext } = await import("./memory.js");
    const action = (sub ?? "show").toLowerCase();
    const memoryPath = strFlag(flags, "memory-path");
    const opts = memoryPath ? { memoryPath } : undefined;

    if (action === "show" || action === "get") {
      const out = handlePlayerMemory(
        {
          action: "get",
          character: strFlag(flags, "character", "char"),
          category: strFlag(flags, "category") as Parameters<typeof handlePlayerMemory>[0]["category"],
          query: strFlag(flags, "query"),
          limit: numFlag(flags, "limit"),
          include_archived: boolFlag(flags, "all", "include-archived"),
        },
        opts,
      ) as PlayerMemoryGetResult;
      const context = renderPlayerMemoryContext(loadPlayerMemory(opts));
      printOutput(out, asJson, [context, `Path: ${out.path}`]);
      return 0;
    }

    if (action === "characters" || action === "chars" || action === "list") {
      const out = handlePlayerMemory({ action: "list_characters" }, opts) as PlayerMemoryListCharactersResult;
      const lines =
        out.characters.length === 0
          ? [`No saved characters yet (${out.path}).`]
          : [
              `Saved Characters (${out.count}, active: ${out.active_character}):`,
              ...out.characters.map((c) => {
                const details = [
                  c.league,
                  c.mode,
                  c.ascendancy,
                  c.main_skill,
                  c.budget_div !== undefined ? `${c.budget_div} div` : undefined,
                ]
                  .filter(Boolean)
                  .join(" | ");
                return `  ${c.active ? "*" : "-"} ${c.name}${details ? ` (${details})` : ""}`;
              }),
            ];
      printOutput(out, asJson, lines);
      return 0;
    }

    if (action === "export") {
      const stripPaths = boolFlag(flags, "strip-paths");
      const out = handlePlayerMemory({ action: "export", strip_paths: stripPaths }, opts) as PlayerMemoryExportResult;
      const outFile = strFlag(flags, "out", "output", "file") ?? positionals[2];
      const serialized = `${JSON.stringify(out.snapshot, null, 2)}\n`;
      if (outFile) {
        writeFileSync(outFile, serialized, "utf8");
        printOutput({ ...out, output_file: outFile }, asJson, [
          `Exported player memory snapshot to ${outFile}${stripPaths ? " (local paths stripped)" : ""}`,
          `  characters: ${out.counts.characters}, notes: ${out.counts.notes}, crafts: ${out.counts.crafts}, upgrades: ${out.counts.upgrades}`,
        ]);
      } else {
        process.stdout.write(serialized);
      }
      return 0;
    }

    if (action === "import") {
      const inFile = positionals[2] ?? strFlag(flags, "file", "in", "input");
      if (!inFile) {
        throw new Error("Usage: exile-mcp memory import <file>");
      }
      if (!existsSync(inFile)) {
        throw new Error(`Memory snapshot file not found: ${inFile}`);
      }
      const raw = readFileSync(inFile, "utf8");
      const out = handlePlayerMemory({ action: "import", snapshot: raw }, opts) as PlayerMemoryImportResult;
      printOutput(out, asJson, [
        `Imported player memory snapshot from ${inFile} into ${out.path}`,
        `  active character: ${out.active_character}`,
        `  imported: ${out.imported.characters} characters, ${out.imported.notes} notes, ${out.imported.crafts} crafts, ${out.imported.upgrades} upgrades (${out.skipped_duplicates} duplicates skipped)`,
        `  totals: ${out.counts.characters} characters, ${out.counts.notes} notes, ${out.counts.crafts} crafts, ${out.counts.upgrades} upgrades`,
      ]);
      return 0;
    }

    throw new Error(`Unknown memory subcommand "${action}". Expected: show, characters, export, or import <file>.`);
  }

  if (cmd === "knowledge") {
    const { explainMechanic, searchKnowledge } = await import("../knowledge/search.js");
    if (sub === "search") {
      const query = positionals.slice(2).join(" ") || strFlag(flags, "query") || "";
      const out = searchKnowledge(query, { category: strFlag(flags, "category"), limit: numFlag(flags, "limit") });
      printOutput(
        out,
        asJson,
        out.results.length
          ? out.results.map((r) => `[${r.category}] ${r.topic}: ${r.summary}`)
          : [out.note ?? `No confident knowledge match for "${query}".`],
      );
      return 0;
    }
    if (sub === "explain") {
      const topic = positionals.slice(2).join(" ") || strFlag(flags, "topic") || "";
      const out = explainMechanic(topic);
      const lines: string[] = [];
      if (out.matches.length > 1) {
        for (const m of out.matches) {
          lines.push(m.topic, m.summary, ...m.rules.map((r) => `  - ${r}`), "");
        }
        if (out.note) lines.push(`[Note] ${out.note}`);
      } else if (out.matched) {
        lines.push(out.matched.topic, out.matched.summary, ...out.matched.rules.map((r) => `  - ${r}`));
        if (out.note) lines.push(`[Note] ${out.note}`);
      } else {
        lines.push(out.note ?? `No confident mechanic match for "${topic}".`);
      }
      printOutput(out, asJson, lines);
      return 0;
    }
  }

  console.error(`Unknown command: ${argv.join(" ")}\nRun "exile-mcp --help" for usage.`);
  return 1;
}

function isMainModule(): boolean {
  try {
    const entry = process.argv[1];
    if (!entry) return false;
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

async function readSecretFromStdin(promptText: string): Promise<string> {
  if (!process.stdin.isTTY) {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    const line = Buffer.concat(chunks).toString("utf8").split(/\r?\n/)[0] ?? "";
    return line.trim();
  }

  return await new Promise<string>((resolveSecret, rejectSecret) => {
    process.stderr.write(promptText);
    const stdin = process.stdin;
    const wasRaw = Boolean(stdin.isRaw);
    let buf = "";
    stdin.setRawMode?.(true);
    stdin.resume();

    const cleanup = () => {
      stdin.off("data", onData);
      try {
        stdin.setRawMode?.(wasRaw);
      } catch {
        // ignore
      }
      stdin.pause();
    };

    const onData = (data: Buffer | string) => {
      const str = typeof data === "string" ? data : data.toString("utf8");
      for (const ch of str) {
        if (ch === "\u0003") {
          cleanup();
          process.stderr.write("\n");
          rejectSecret(new Error("Cancelled."));
          return;
        }
        if (ch === "\r" || ch === "\n" || ch === "\u0004") {
          cleanup();
          process.stderr.write("\n");
          resolveSecret(buf.trim());
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          buf = buf.slice(0, -1);
        } else if (ch >= " ") {
          buf += ch;
        }
      }
    };

    stdin.on("data", onData);
  });
}

if (isMainModule()) {
  runCli().then(
    (code) => {
      if (!process.env.VITEST && process.argv.length > 2) {
        void import("./upgrade.js").then(({ formatUpdateStderrBanner, readCachedUpdateCheck }) => {
          const banner = formatUpdateStderrBanner(readCachedUpdateCheck({ currentVersion: EXILE_MCP_VERSION }));
          if (banner) console.error(banner);
        }).catch(() => {});
      }
      if (code !== 0) process.exitCode = code;
    },
    (err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    },
  );
}
