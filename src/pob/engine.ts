/**
 * Optional Path of Building calculation engine. Two modes, both env-configured:
 *  - HTTP:  POB_ENGINE_URL -> an Orbweaver-style services/pob-engine (POST /op {op, xml, args}).
 *  - Local: one long-lived LuaJIT process running data/pob-engine/engine.lua against EXILE_MCP_POB_SRC
 *           (a PathOfBuilding-PoE2 checkout or install; on Windows the installed PoB is found automatically),
 *           with LUAJIT (or luajit on PATH).
 * Without either callers get NoEngineError: no number is ever invented.
 */
import { createHash } from "node:crypto";
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { escapeQuotedGtInXmlTags } from "./parser.js";
import { resolveDataPath } from "../paths.js";
import { withCampaignQuestRewards } from "./quests.js";
import { readResponseJsonWithCap, readResponseTextWithCap } from "../net/httpLimits.js";

const OP_TIMEOUT_MS = 120_000;
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60_000;
const MAX_STDOUT_BUFFER_BYTES = 32 * 1024 * 1024; // 32 MiB
const MAX_HTTP_ENGINE_RESPONSE_BYTES = 20 * 1024 * 1024; // 20 MiB
function engineDir(): string {
  return resolveDataPath("pob-engine");
}

/**
 * Strips sensitive session/cookie env vars (such as `EXILE_MCP_POESESSID`) before spawning LuaJIT
 * so untrusted PoB scripts or child processes can never read user Trade2 session cookies.
 */
export function buildSafeEngineEnv(env: Env = process.env): NodeJS.ProcessEnv {
  const safe: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (/poesessid/i.test(k)) continue;
    safe[k] = v;
  }
  return safe;
}

/** POSIX must skip PoB2's Windows runtime/*.dll; `;;` tells LuaJIT to append its default C module paths. */
export function buildEngineLuaCpath(
  runtime: string,
  platform: NodeJS.Platform = process.platform,
  existingCpath?: string,
): string {
  const entry = join(runtime, platform === "win32" ? "?.dll" : "?.so");
  const inherited = existingCpath?.trim();
  return inherited ? `${entry};${inherited}` : `${entry};;`;
}

function resolveIdleTimeoutMs(env: Env = process.env): number {
  const raw = env.EXILE_MCP_POB_IDLE_MS?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.trunc(parsed);
  }
  return DEFAULT_IDLE_TIMEOUT_MS;
}

export type EngineFailureStage = "config" | "spawn" | "startup" | "syntax" | "timeout" | "protocol" | "http" | "engine";

/** Error raised by the PoB engine layer; carries the bring-up/runtime stage that failed (used by telemetry). */
export class EngineError extends Error {
  readonly failureStage: EngineFailureStage;
  constructor(stage: EngineFailureStage, message: string) {
    super(message);
    this.name = "EngineError";
    this.failureStage = stage;
  }
}

/** Minimum Path of Building (PoE2) release with the current 1_0 tree and headless wrapper semantics. */
export const POB2_MIN_VERSION = "0.27.0";
export const POB2_REPO_URL = "https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2";

/**
 * PoB2 >=0.24 uses Luau-style syntax (`+=`, `?.`, `??`, `continue`, ternary). That is not a separate
 * Luau interpreter: upstream LuaJIT backported these extensions into v2.1 on 2026-07-20 (commit
 * a2ce811, "Backport some v3.0 syntax extensions"), which rolls as build 2.1.1784535649. PoB2's own
 * runtime/lua51.dll is LuaJIT 2.1.1784580905 (post-backport). Older stock LuaJIT (distro 2.1.0-beta3,
 * pre-2026-07-20 builds) dies with e.g. `Modules/Main.lua:340: '=' expected near '+'`.
 */
export const LUAJIT_LUAU_BUILD = 1784535649;
export const LUAJIT_LUAU_DATE = "2026-07-20";
export const LUAJIT_LUAU_COMMIT = "a2ce811";
export const LUAJIT_LUAU_MIN_VERSION = `2.1.${LUAJIT_LUAU_BUILD}`;
export const LUAJIT_SAMPLE_BUNDLED_VERSION = "2.1.1784580905";

/** Parsed `luajit -v` banner. `luauSyntax` is null when no LuaJIT version could be read. */
export interface LuajitVersion {
  raw: string;
  version: string | null;
  luauSyntax: boolean | null;
}

/** Parses `luajit -v` output such as `LuaJIT 2.1.1784580905 -- Copyright ...`. */
export function parseLuajitVersion(output: string): LuajitVersion {
  const raw = output.trim();
  const m = /LuaJIT\s+(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.]+))?/i.exec(raw);
  if (!m) return { raw, version: null, luauSyntax: null };
  const major = Number(m[1]);
  const minor = Number(m[2]);
  const build = Number(m[3]);
  const version = `${m[1]}.${m[2]}.${m[3]}${m[4] ? `-${m[4]}` : ""}`;
  const luauSyntax =
    major > 2 || (major === 2 && minor > 1) || (major === 2 && minor === 1 && build >= LUAJIT_LUAU_BUILD);
  return { raw, version, luauSyntax };
}

const LUAU_SYNTAX_FILES = ["Modules/Main.lua", "Modules/BuildExportPoE2.lua", "Modules/ModParser.lua"];
const LUAU_COMPOUND_RE = /^\s*(?:local\s+)?[A-Za-z_][\w.[\]"']*(?:\s*\[[^\]]+\])?\s*(?:\+|-|\*|\/|%|\^|&|\||\.\.)=/m;
const LUAU_NAV_RE = /\?\.[A-Za-z_(\[]/;
const LUAU_COAL_RE = /\?\?/;
const LUAU_CONTINUE_RE = /\b(?:then|do)\s+continue\s+end\b/;

const luauSyntaxCache = new Map<string, { mtimeMs: number; usesLuau: boolean }>();

/**
 * True when the configured PoB2 checkout uses the Luau-style syntax PoB2 >=0.24 introduced. Older
 * checkouts (<=0.23) do not, so an older LuaJIT still works for them. Reads only, never writes.
 * Cached by `(src, maxMtimeMs)` to avoid re-reading large Lua source files on every call.
 */
export function checkoutUsesLuauSyntax(src: string): boolean {
  let maxMtimeMs = 0;
  for (const rel of LUAU_SYNTAX_FILES) {
    try {
      const mtime = statSync(join(src, rel), { throwIfNoEntry: false })?.mtimeMs ?? 0;
      if (mtime > maxMtimeMs) maxMtimeMs = mtime;
    } catch {
      // ignore missing/unreadable file
    }
  }
  const cached = luauSyntaxCache.get(src);
  if (cached && cached.mtimeMs === maxMtimeMs) return cached.usesLuau;

  let usesLuau = false;
  for (const rel of LUAU_SYNTAX_FILES) {
    let text: string;
    try {
      text = readFileSync(join(src, rel), "utf8");
    } catch {
      continue;
    }
    if (LUAU_COMPOUND_RE.test(text) || LUAU_NAV_RE.test(text) || LUAU_COAL_RE.test(text) || LUAU_CONTINUE_RE.test(text)) {
      usesLuau = true;
      break;
    }
  }
  if (luauSyntaxCache.size >= 32) luauSyntaxCache.clear();
  luauSyntaxCache.set(src, { mtimeMs: maxMtimeMs, usesLuau });
  return usesLuau;
}

export interface LuauSyntaxFailure {
  /** The LuaJIT diagnostic line, e.g. `Modules/Main.lua:340: '=' expected near '+'`. */
  errLine: string;
  /** Which Luau construct the parser rejected. */
  feature: string;
}

const LUAU_PARSE_ERRORS: Array<{ re: RegExp; feature: string }> = [
  { re: /'=' expected near '[+\-*/%^&|~.<>]'/, feature: "compound assignment (+=, -=, *=, /=, ..=, ...)" },
  { re: /expected near '\?'|unexpected symbol near '\?'/, feature: "optional chaining or nil-coalescing (?. / ??)" },
  { re: /unexpected symbol near '!'|expected near '&&'|unexpected symbol near '&&'|expected near '\|\|'|unexpected symbol near '\|\|'/, feature: "LuaJIT customary operators (!, &&, ||)" },
  { re: /'=' expected near 'end'/, feature: "continue statement" },
];

/** Classifies the parse errors older LuaJIT emits on PoB2 >=0.24 Luau-style syntax. */
export function detectLuauSyntaxFailure(stderr: string): LuauSyntaxFailure | null {
  const text = stderr.trim();
  if (!text) return null;
  for (const { re, feature } of LUAU_PARSE_ERRORS) {
    if (re.test(text)) {
      const lines = text.split(/\r?\n/);
      const errLine = [...lines].reverse().find((l) => /\.lua:\d+:/.test(l))?.trim() ?? lines[lines.length - 1]!.trim();
      return { errLine: errLine.slice(0, 400), feature };
    }
  }
  return null;
}

function luauSyntaxCause(runtimeLabel: string, failure?: LuauSyntaxFailure): string {
  const tail = failure
    ? `LuaJIT rejected Luau-style PoB2 >=0.24 syntax in ${failure.feature} (${failure.errLine}). `
    : `The configured LuaJIT ${runtimeLabel} is older than LuaJIT v${LUAJIT_LUAU_MIN_VERSION} (${LUAJIT_LUAU_DATE}, commit ${LUAJIT_LUAU_COMMIT}). `;
  return (
    `${tail}PoB2 >=0.24 is written in Luau-style syntax (\`+=\`, \`?.\`, \`??\`, \`continue\`) that stock/older LuaJIT cannot parse; ` +
    `LuaJIT v${LUAJIT_LUAU_MIN_VERSION} (${LUAJIT_LUAU_DATE}) or newer is required (PoB2's bundled runtime/lua51.dll is LuaJIT ${LUAJIT_SAMPLE_BUNDLED_VERSION}). ` +
    `Configured runtime: ${runtimeLabel}.`
  );
}

function luauSyntaxError(cfg: { luajit: string }, failure?: LuauSyntaxFailure): EngineError {
  const cause = luauSyntaxCause(cfg.luajit, failure);
  return new EngineError(
    "syntax",
    `${cause} doctor reports the engine as NOT usable in this state. Setup: ${pobSetupCommand()}`,
  );
}

function conciseEngineError(err: EngineError): string {
  const marker = " doctor reports the engine as NOT usable";
  const i = err.message.indexOf(marker);
  return i > 0 ? err.message.slice(0, i) : err.message;
}

/** One copy-paste setup command for a working PoB2 headless engine (checkout + modern LuaJIT + env vars). */
export function pobSetupCommand(platform: NodeJS.Platform = process.platform): string {
  if (platform === "win32") {
    return `git clone --depth 1 ${POB2_REPO_URL} "$env:USERPROFILE\\PathOfBuilding-PoE2"; scoop install luajit; luajit -v; $env:EXILE_MCP_POB_SRC = "$env:USERPROFILE\\PathOfBuilding-PoE2"`;
  }
  if (platform === "darwin") {
    return `git clone --depth 1 ${POB2_REPO_URL} ~/PathOfBuilding-PoE2 && brew install luajit luarocks && luarocks install luautf8 && luajit -v && export EXILE_MCP_POB_SRC=~/PathOfBuilding-PoE2`;
  }
  // Distro luajit packages often predate LuaJIT's 2026-07-20 Luau-syntax backport (build 2.1.1784535649).
  return `git clone --depth 1 ${POB2_REPO_URL} ~/PathOfBuilding-PoE2 && git clone --depth 1 https://github.com/LuaJIT/LuaJIT.git ~/luajit && make -C ~/luajit -j4 && sudo make -C ~/luajit install && sudo apt-get install -y luarocks && sudo luarocks install luautf8 && export LUAJIT=/usr/local/bin/luajit EXILE_MCP_POB_SRC=~/PathOfBuilding-PoE2`;
}

export class NoEngineError extends Error {
  readonly failureStage = "config" as const;
  constructor(detail: string) {
    super(
      `no calc engine configured (${detail}). Set EXILE_MCP_POB_SRC (PathOfBuilding-PoE2 v${POB2_MIN_VERSION}+ checkout or install) and LUAJIT, or POB_ENGINE_URL for an HTTP engine; see "Calculation engine" in docs/REFERENCE.md. One-command setup: ${pobSetupCommand()}`,
    );
    this.name = "NoEngineError";
  }
}

export type EngineConfig =
  | { mode: "http"; url: string }
  | { mode: "local"; luajit: string; src: string }
  | { mode: "none"; reason: string };

type Env = Record<string, string | undefined>;

/** The directory PoB runs from: a checkout's src/ (HeadlessWrapper.lua + Modules/), or an installed copy (Launch.lua + Modules/ + lua/). */
export function resolvePobSrc(p: string): string | null {
  const root = resolve(p);
  for (const c of [join(root, "src"), root]) {
    if (existsSync(join(c, "HeadlessWrapper.lua")) && existsSync(join(c, "Modules"))) return c;
    if (existsSync(join(c, "Launch.lua")) && existsSync(join(c, "Modules")) && existsSync(join(c, "lua", "dkjson.lua"))) return c;
  }
  return null;
}

function winPaths(env: Env, useSystemDefaults: boolean) {
  const home = env.USERPROFILE !== undefined ? env.USERPROFILE.trim() : useSystemDefaults ? homedir() : "";
  const appData = env.APPDATA !== undefined ? env.APPDATA.trim() : (home ? join(home, "AppData", "Roaming") : "");
  const localAppData = env.LOCALAPPDATA !== undefined ? env.LOCALAPPDATA.trim() : (home ? join(home, "AppData", "Local") : "");
  const programFiles = env.ProgramFiles !== undefined ? env.ProgramFiles.trim() : useSystemDefaults ? "C:\\Program Files" : "";
  const choco = env.ChocolateyInstall !== undefined ? env.ChocolateyInstall.trim() : useSystemDefaults ? "C:\\ProgramData\\chocolatey" : "";
  return { home, appData, localAppData, programFiles, choco };
}

function posixHome(env: Env, useSystemDefaults: boolean): string {
  return env.HOME !== undefined ? env.HOME.trim() : useSystemDefaults ? homedir() : "";
}

/** Auto-detect PoB2 source: bundled data/pob-engine (if full PoB2 tree), ~/.exile-mcp/pob2, then standard Windows install dirs. */
export function findPobSrc(env: Env = process.env): string | null {
  const candidates: string[] = [engineDir()];
  if (env.EXILE_MCP_NO_SYSTEM_PROBE !== "1") {
    const useSystemDefaults = env === process.env;
    const { home, appData, localAppData, programFiles } = winPaths(env, useSystemDefaults);
    const resolvedHome = process.platform === "win32" ? home : posixHome(env, useSystemDefaults);
    if (resolvedHome) candidates.push(join(resolvedHome, ".exile-mcp", "pob2"));
    if (process.platform === "win32") {
      if (appData) candidates.push(join(appData, "Path of Building Community (PoE2)"));
      if (localAppData) candidates.push(join(localAppData, "Programs", "Path of Building Community (PoE2)"));
      if (programFiles) candidates.push(join(programFiles, "Path of Building Community (PoE2)"));
    }
  }
  for (const c of candidates) {
    const resolved = resolvePobSrc(c);
    if (resolved) return resolved;
  }
  return null;
}

function fileExists(p: string): boolean {
  try {
    return statSync(p, { throwIfNoEntry: false })?.isFile() === true;
  } catch {
    return false;
  }
}

/**
 * Resolves a file path or a bare command name to an absolute file path. PATH lookup uses the supplied
 * env (PATH/Path and PATHEXT on Windows) so probes behave the same as the spawn environment.
 */
export function resolveCommand(cmd: string, env: Env = process.env): string | null {
  const raw = cmd.trim();
  if (!raw) return null;
  if (/[\\/]/.test(raw) || /^[A-Za-z]:/.test(raw)) {
    const abs = resolve(raw);
    return fileExists(abs) ? abs : null;
  }
  const pathVar = env.PATH ?? env.Path ?? "";
  const exts =
    process.platform === "win32" ? ["", ...(env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean)] : [""];
  for (const dir of pathVar.split(process.platform === "win32" ? ";" : ":")) {
    if (!dir) continue;
    for (const ext of exts) {
      const name = ext && !/\.[A-Za-z0-9]+$/.test(raw) ? `${raw}${ext}` : raw;
      const cand = resolve(dir, name);
      if (fileExists(cand)) return cand;
    }
  }
  return null;
}

interface LuajitProbe {
  ok: boolean;
  found: boolean;
  reason: string;
}

function probeLuajit(candidate: string, env: Env): LuajitProbe {
  const isWinScript = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(candidate);
  if (isWinScript && /["\r\n&|<>^%]/.test(candidate)) {
    return { ok: false, found: true, reason: "Refusing unsafe shell metacharacters in Windows wrapper script path" };
  }
  const safeEnv = buildSafeEngineEnv(env);
  const spawnOpts = {
    encoding: "utf8" as const,
    timeout: 10_000,
    shell: false,
    windowsHide: true,
    env: safeEnv,
  };
  const r = isWinScript
    ? spawnSync(
        env.ComSpec ?? process.env.ComSpec ?? "cmd.exe",
        ["/d", "/s", "/c", `""${candidate}" -v"`],
        { ...spawnOpts, windowsVerbatimArguments: true },
      )
    : spawnSync(candidate, ["-v"], spawnOpts);
  if (r.error) {
    const code = (r.error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return { ok: false, found: false, reason: "not found" };
    return { ok: false, found: true, reason: `could not be run (${r.error.message})` };
  }
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim();
  if (r.status === 0 && /luajit/i.test(out)) return { ok: true, found: true, reason: "" };
  if (r.status === 0 && !out) {
    return {
      ok: false,
      found: true,
      reason:
        "`-v` printed nothing (a wrapper host around LuaJIT/PoB's lua51.dll often has no -v; set LUAJIT to its full path, which is trusted without the probe)",
    };
  }
  const snippet = out.slice(0, 200);
  return {
    ok: false,
    found: true,
    reason: `\`-v\` exited ${r.status} without reporting LuaJIT${snippet ? `: ${snippet}` : ""}`,
  };
}

export interface LuajitProbeFailure {
  candidate: string;
  reason: string;
}

export interface LuajitSearch {
  luajit: string | null;
  /** Set when LUAJIT was given but resolved neither to a file nor to a command on PATH. */
  explicitMissing?: string;
  /** Auto-detected candidates (luajit on PATH, Windows installs) that exist but failed the `-v` probe. */
  probeFailures: LuajitProbeFailure[];
}

function luajitCandidates(env: Env): string[] {
  const raw: string[] = ["luajit"];
  if (env.EXILE_MCP_NO_SYSTEM_PROBE !== "1") {
    const useSystemDefaults = env === process.env;
    if (process.platform === "win32") {
      const { home, localAppData, programFiles, choco } = winPaths(env, useSystemDefaults);
      if (home) {
        raw.push(
          join(home, ".local", "bin", "luajit.exe"),
          join(home, "scoop", "shims", "luajit.exe"),
          join(home, "scoop", "apps", "luajit", "current", "luajit.exe"),
        );
      }
      if (localAppData) {
        raw.push(
          join(localAppData, "Microsoft", "WinGet", "Links", "luajit.exe"),
          join(localAppData, "Programs", "luajit", "luajit.exe"),
        );
      }
      if (programFiles) raw.push(join(programFiles, "luajit", "luajit.exe"));
      if (choco) raw.push(join(choco, "bin", "luajit.exe"));
    } else {
      const home = posixHome(env, useSystemDefaults);
      if (home) raw.push(join(home, ".local", "bin", "luajit"));
    }
  }
  return raw;
}

function candidateLabel(target: string, resolved: string): string {
  return target === "luajit" ? `luajit (${resolved})` : resolved;
}

const LUAJIT_SEARCH_CACHE_TTL_MS = 60_000;
const luajitSearchCache = new Map<string, { atMs: number; result: LuajitSearch }>();

function luajitSearchCacheKey(env: Env): string {
  return [
    env === process.env ? "proc" : "custom",
    env.LUAJIT ?? "",
    env.PATH ?? env.Path ?? "",
    env.PATHEXT ?? "",
    env.EXILE_MCP_NO_SYSTEM_PROBE ?? "",
    env.USERPROFILE ?? "",
    env.LOCALAPPDATA ?? "",
    env.HOME ?? "",
    env.ProgramFiles ?? "",
    env.ChocolateyInstall ?? "",
  ].join("\0");
}

function cloneLuajitSearch(s: LuajitSearch): LuajitSearch {
  return {
    ...s,
    probeFailures: s.probeFailures.map((f) => ({ ...f })),
  };
}

/**
 * Finds a LuaJIT command. An explicit `LUAJIT` is trusted as-is (file path or PATH command) with no
 * `-v` probe, because PoB2 0.27 wrapper hosts around PoB's own lua51.dll often lack `-v`. Auto-detected
 * candidates (luajit on PATH, Windows installs) must answer `-v`; existing ones that fail are reported
 * with their probe reason instead of being skipped silently.
 * Cached for 60s, invalidated whenever `LUAJIT`, `PATH`, or fallback env vars change.
 */
export function searchLuajit(env: Env = process.env): LuajitSearch {
  const key = luajitSearchCacheKey(env);
  const now = Date.now();
  const cached = luajitSearchCache.get(key);
  if (cached && now - cached.atMs < LUAJIT_SEARCH_CACHE_TTL_MS) {
    return cloneLuajitSearch(cached.result);
  }

  const probeFailures: LuajitProbeFailure[] = [];
  const explicit = env.LUAJIT?.trim();
  let result: LuajitSearch | null = null;
  if (explicit) {
    const resolved = resolveCommand(explicit, env);
    if (resolved) result = { luajit: resolved, probeFailures };
  }
  if (!result) {
    for (const target of luajitCandidates(env)) {
      const resolved = resolveCommand(target, env);
      if (!resolved) continue;
      const probe = probeLuajit(resolved, env);
      if (probe.ok) {
        result = { luajit: resolved, probeFailures };
        break;
      }
      if (probe.found) probeFailures.push({ candidate: candidateLabel(target, resolved), reason: probe.reason });
    }
  }
  if (!result) {
    result = { luajit: null, ...(explicit ? { explicitMissing: explicit } : {}), probeFailures };
  }
  if (luajitSearchCache.size >= 32) luajitSearchCache.clear();
  luajitSearchCache.set(key, { atMs: now, result });
  return cloneLuajitSearch(result);
}

/** LUAJIT env (trusted), then luajit on PATH, then the usual Windows installs (scoop, winget, Program Files, chocolatey). */
export function findLuajit(env: Env = process.env): string | null {
  return searchLuajit(env).luajit;
}

export function resolveEngine(env: Env = process.env): EngineConfig {
  if (env.POB_ENGINE_URL?.trim()) return { mode: "http", url: env.POB_ENGINE_URL.trim().replace(/\/+$/, "") };
  const explicitSrc = env.EXILE_MCP_POB_SRC?.trim();
  const src = explicitSrc ? resolvePobSrc(explicitSrc) : findPobSrc(env);
  if (!src) {
    return {
      mode: "none",
      reason: explicitSrc
        ? `${explicitSrc} is not a PathOfBuilding-PoE2 checkout or install`
        : "EXILE_MCP_POB_SRC is not set and no PoB install was found",
    };
  }
  const search = searchLuajit(env);
  if (!search.luajit) {
    const parts: string[] = [];
    if (search.explicitMissing) parts.push(`LUAJIT=${search.explicitMissing} could not be run: not an existing file or a command on PATH`);
    for (const f of search.probeFailures) parts.push(`${f.candidate}: ${f.reason}`);
    if (parts.length === 0) parts.push("`luajit` was not found on PATH and no Windows LuaJIT install was found");
    const wrapperNote = search.probeFailures.some((f) => /-v/.test(f.reason))
      ? "; a wrapper host that does not answer -v can still be used by setting LUAJIT to its full path"
      : "";
    return { mode: "none", reason: `LuaJIT not found: ${parts.join("; ")}${wrapperNote}` };
  }
  return { mode: "local", luajit: search.luajit, src };
}

export interface EngineStatusOptions {
  /** Actually load the configured PoB2 checkout (spawns the runtime briefly). Used by `doctor`. */
  probe?: boolean;
}

export interface EngineStatus {
  available: boolean;
  mode: EngineConfig["mode"];
  detail: string;
  pob?: { trees: string[]; ref: string | null };
  hint?: string;
  /** Set when a configured local engine exists but cannot run (matches EngineError.failureStage). */
  failureStage?: EngineFailureStage;
  /** LuaJIT version reported by `luajit -v`, when the configured runtime answers. */
  luajitVersion?: string;
}

interface ProbeOutcome {
  ok: boolean;
  stage?: EngineFailureStage;
  detail?: string;
}

const PROBE_TIMEOUT_MS = 60_000;
const luajitVersionCache = new Map<string, LuajitVersion | null>();
const localProbeCache = new Map<string, ProbeOutcome>();
const gameVersionsTreesCache = new Map<string, { mtimeMs: number; trees: string[] }>();

function readGameVersionsTrees(src: string): string[] {
  const gvPath = join(src, "GameVersions.lua");
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(gvPath, { throwIfNoEntry: false })?.mtimeMs ?? 0;
  } catch {
    // ignore missing/unreadable file
  }
  const cached = gameVersionsTreesCache.get(src);
  if (cached && cached.mtimeMs === mtimeMs) return [...cached.trees];
  const gv = (() => { try { return readFileSync(gvPath, "utf8"); } catch { return ""; } })();
  const list = /treeVersionList\s*=\s*\{([^}]*)\}/.exec(gv);
  const trees = list ? [...list[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) : [];
  if (gameVersionsTreesCache.size >= 32) gameVersionsTreesCache.clear();
  gameVersionsTreesCache.set(src, { mtimeMs, trees });
  return [...trees];
}

function fileStamp(path: string): string {
  try {
    const st = statSync(path);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return "";
  }
}

/** Runs `luajit -v` (cached) and parses the version. Null when the runtime does not answer with a LuaJIT banner. */
function readLuajitVersion(luajit: string, env: Env): LuajitVersion | null {
  const key = `${luajit}|${fileStamp(luajit)}`;
  if (luajitVersionCache.has(key)) return luajitVersionCache.get(key)!;
  const r = spawnSync(luajit, ["-v"], {
    encoding: "utf8",
    timeout: 5_000,
    shell: false,
    windowsHide: true,
    env: buildSafeEngineEnv(env),
  });
  let info: LuajitVersion | null = null;
  if (!r.error) {
    const parsed = parseLuajitVersion(`${r.stdout ?? ""}${r.stderr ?? ""}`);
    if (parsed.version) info = parsed;
  }
  if (luajitVersionCache.size > 32) luajitVersionCache.clear();
  luajitVersionCache.set(key, info);
  return info;
}

/** Spawns the configured runtime long enough to load the PoB2 checkout and answer READY (or fail honestly). */
async function probeLocalEngine(cfg: Extract<EngineConfig, { mode: "local" }>, env: Env): Promise<void> {
  const key = `${cfg.luajit}|${fileStamp(cfg.luajit)}|${cfg.src}|${fileStamp(join(cfg.src, "Modules", "Main.lua"))}`;
  const hit = localProbeCache.get(key);
  if (hit) {
    if (hit.ok) return;
    throw new EngineError(hit.stage ?? "startup", hit.detail ?? "PoB engine probe failed");
  }
  if (local) stopLocal(local, "probe restart");
  const l = startLocal(cfg, env);
  local = l;
  const timer = setTimeout(
    () => stopLocal(l, `PoB engine probe timed out after ${PROBE_TIMEOUT_MS}ms`, "timeout"),
    PROBE_TIMEOUT_MS,
  );
  timer.unref?.();
  // Hold a ref while awaiting READY so one-shot CLI runs (like `exile-mcp doctor`)
  // do not drain the Node event loop and trigger shutdownEngine() mid-probe (#227).
  setRef(l, true);
  try {
    await l.ready;
  } catch (e) {
    const err = e instanceof EngineError ? e : new EngineError("startup", e instanceof Error ? e.message : String(e));
    if (localProbeCache.size > 16) localProbeCache.clear();
    localProbeCache.set(key, { ok: false, stage: err.failureStage, detail: err.message });
    throw err;
  } finally {
    setRef(l, false);
    clearTimeout(timer);
  }
  stopLocal(l, "probe complete");
  if (localProbeCache.size > 16) localProbeCache.clear();
  localProbeCache.set(key, { ok: true });
}

export async function engineStatus(
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch,
  opts: EngineStatusOptions = {},
): Promise<EngineStatus> {
  const cfg = resolveEngine(env);
  if (cfg.mode === "none") return { available: false, mode: "none", detail: cfg.reason, hint: new NoEngineError(cfg.reason).message };
  if (cfg.mode === "http") {
    try {
      const versionRes = await fetchImpl(`${cfg.url}/version`, { signal: AbortSignal.timeout(5000) });
      const v = await readResponseJsonWithCap<{ ref?: string | null; trees?: string[] }>(
        versionRes,
        1024 * 1024,
        "PoB HTTP /version",
      );
      return { available: true, mode: "http", detail: cfg.url, pob: { trees: v.trees ?? [], ref: v.ref ?? null } };
    } catch {
      return { available: true, mode: "http", detail: `${cfg.url} (version endpoint not reachable)` };
    }
  }
  const trees = readGameVersionsTrees(cfg.src);
  const pob = { trees, ref: null as string | null };
  const treeHint = trees.includes("1_0")
    ? undefined
    : `this PoB checkout has no 1_0 passive tree; use PathOfBuilding-PoE2 v${POB2_MIN_VERSION} or newer`;
  const usesLuau = checkoutUsesLuauSyntax(cfg.src);
  const versionInfo = readLuajitVersion(cfg.luajit, env);
  const luajitVersion = versionInfo?.version ?? undefined;
  const unusable = (detail: string, failureStage: EngineFailureStage, hint: string): EngineStatus => ({
    available: false,
    mode: "local",
    detail,
    pob,
    failureStage,
    hint: [hint, treeHint].filter(Boolean).join("; "),
    ...(luajitVersion ? { luajitVersion } : {}),
  });

  if (usesLuau && versionInfo && versionInfo.luauSyntax === false) {
    return unusable(
      luauSyntaxCause(versionInfo.version ?? versionInfo.raw),
      "syntax",
      `doctor reports the engine as NOT usable until a LuaJIT built ${LUAJIT_LUAU_DATE} or later (v${LUAJIT_LUAU_MIN_VERSION}+) is configured. Setup: ${pobSetupCommand()}`,
    );
  }
  // Wrapper hosts around PoB's lua51.dll often lack `-v`: when the checkout needs Luau syntax and
  // the version is unknown, prove usability by actually loading it.
  if (usesLuau && versionInfo?.luauSyntax !== true && opts.probe) {
    try {
      await probeLocalEngine(cfg, env);
    } catch (e) {
      const err = e instanceof EngineError ? e : new EngineError("startup", e instanceof Error ? e.message : String(e));
      return unusable(
        conciseEngineError(err),
        err.failureStage,
        `doctor reports the engine as NOT usable until ${cfg.luajit} can load the configured PoB2 checkout. Setup: ${pobSetupCommand()}`,
      );
    }
  }
  return {
    available: true,
    mode: "local",
    detail: `${cfg.luajit} + ${cfg.src}`,
    pob,
    ...(luajitVersion ? { luajitVersion } : {}),
    ...(treeHint ? { hint: treeHint } : {}),
  };
}

/** Percent change from a build's current number; 0 when there is nothing to compare against. */
export const pctChange = (now: number, was: number): number => (was > 0 ? ((now - was) / was) * 100 : 0);
/** dkjson encodes empty Lua tables as {}, so every list from the engine is read through this. */
export const list = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);

// ---- one LuaJIT process, one request at a time ----
interface Local {
  cfg: Extract<EngineConfig, { mode: "local" }>;
  proc: ChildProcessWithoutNullStreams;
  ready: Promise<void>;
  pending: Map<string, { resolve: (m: Record<string, unknown>) => void; reject: (e: Error) => void }>;
  rejectReady: (e: Error) => void;
  seq: number;
  queue: Promise<unknown>;
  idleTimer: ReturnType<typeof setTimeout> | null;
}
let local: Local | null = null;
let exitHookRegistered = false;

function registerExitCleanup(): void {
  if (exitHookRegistered) return;
  exitHookRegistered = true;
  process.once("exit", () => {
    shutdownEngine();
  });
}

function clearIdleTimer(l: Local): void {
  if (l.idleTimer) {
    clearTimeout(l.idleTimer);
    l.idleTimer = null;
  }
}

function armIdleTimer(l: Local, idleMs: number): void {
  clearIdleTimer(l);
  if (idleMs <= 0 || local !== l || l.pending.size > 0) return;
  const t = setTimeout(() => {
    if (local === l && l.pending.size === 0) {
      stopLocal(l, `PoB engine idle timeout after ${idleMs}ms`);
    }
  }, idleMs);
  t.unref?.();
  l.idleTimer = t;
}

function stopLocal(l: Local, why: string, stage: EngineFailureStage = "engine"): void {
  clearIdleTimer(l);
  if (local === l) local = null;
  const err = new EngineError(stage, why);
  l.rejectReady(err);
  for (const p of l.pending.values()) p.reject(err);
  l.pending.clear();
  try {
    l.proc.kill();
  } catch {
    // process already exited
  }
}

/** Keeps node alive only while a request is in flight, so one-shot CLI runs can exit with the engine idle. */
function setRef(l: Local, on: boolean): void {
  for (const h of [l.proc, l.proc.stdin, l.proc.stdout, l.proc.stderr] as unknown as Array<{ ref?: () => void; unref?: () => void }>) (on ? h.ref : h.unref)?.call(h);
}

function startLocal(cfg: Extract<EngineConfig, { mode: "local" }>, envOverride?: Env): Local {
  registerExitCleanup();
  // PoB's Lua libraries and lua-utf8: <checkout>/runtime, or the install folder itself.
  const runtime = existsSync(join(dirname(cfg.src), "runtime", "lua")) ? join(dirname(cfg.src), "runtime") : cfg.src;
  const baseEnv = envOverride ?? process.env;
  const currentEngineDir = engineDir();
  const env: NodeJS.ProcessEnv = {
    ...buildSafeEngineEnv(baseEnv),
    ENGINE_DIR: currentEngineDir,
    LUA_PATH: `${[join(runtime, "lua", "?.lua"), join(runtime, "lua", "?", "init.lua"), "./?.lua"].join(";")};;`,
    LUA_CPATH: buildEngineLuaCpath(runtime, process.platform, baseEnv.LUA_CPATH),
  };
  const engineLua = join(currentEngineDir, "engine.lua");
  const stdio: ["pipe", "pipe", "pipe"] = ["pipe", "pipe", "pipe"];
  // Windows wrapper hosts (.cmd/.bat) cannot be spawned directly; run them through cmd.exe.
  const isWinScript = process.platform === "win32" && /\.(?:cmd|bat)$/i.test(cfg.luajit);
  if (isWinScript && (/["\r\n&|<>^%]/.test(cfg.luajit) || /["\r\n&|<>^%]/.test(engineLua))) {
    throw new EngineError("startup", "Refusing unsafe shell metacharacters in Windows wrapper script path");
  }
  const spawnOpts = { cwd: cfg.src, env, stdio, shell: false, windowsHide: true };
  const proc = isWinScript
    ? spawn(
        (baseEnv as NodeJS.ProcessEnv).ComSpec ?? "cmd.exe",
        ["/d", "/s", "/c", `""${cfg.luajit}" "${engineLua}""`],
        { ...spawnOpts, windowsVerbatimArguments: true },
      )
    : spawn(cfg.luajit, [engineLua], spawnOpts);
  let onReady!: () => void;
  let onDead!: (e: Error) => void;
  let becameReady = false;
  const ready = new Promise<void>((res, rej) => {
    onReady = () => {
      becameReady = true;
      res();
    };
    onDead = rej;
  });
  ready.catch(() => undefined);
  const l: Local = { cfg, proc, pending: new Map(), rejectReady: onDead, seq: 0, queue: Promise.resolve(), ready, idleTimer: null };
  const die = (why: string, stage: EngineFailureStage) => {
    onDead(new EngineError(stage, why));
    stopLocal(l, why, stage);
  };
  let finished = false;
  const dieOnce = (why: string, stage: EngineFailureStage) => {
    if (finished) return;
    finished = true;
    die(why, stage);
  };
  let buf = "";
  let tail = "";
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk: string) => {
    buf += chunk;
    if (buf.length > MAX_STDOUT_BUFFER_BYTES) {
      dieOnce(`PoB engine stdout exceeded ${MAX_STDOUT_BUFFER_BYTES} byte safety limit`, "protocol");
      return;
    }
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line === "READY") onReady();
      else if (line.startsWith("@@")) {
        const raw = line.slice(2);
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(raw) as Record<string, unknown>;
        } catch (err) {
          const detail = err instanceof Error ? err.message : String(err);
          const idMatch = raw.match(/"id"\s*:\s*"?([^",}\s]+)"?/);
          if (idMatch?.[1]) {
            const p = l.pending.get(idMatch[1]);
            if (p) {
              l.pending.delete(idMatch[1]);
              p.reject(new EngineError("protocol", `PoB engine returned malformed @@ JSON for request ${idMatch[1]}: ${detail}`));
            }
          } else if (raw.trimStart().startsWith("{") && l.pending.size === 1) {
            const [[onlyId, p]] = l.pending.entries();
            l.pending.delete(onlyId);
            p.reject(new EngineError("protocol", `PoB engine returned malformed @@ JSON: ${detail}`));
          }
          continue;
        }
        const p = l.pending.get(String(msg.id));
        if (p) { l.pending.delete(String(msg.id)); p.resolve(msg); }
      }
    }
  });
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (c: string) => { tail = (tail + c).slice(-600); });
  proc.stdin.on("error", () => undefined); // the exit handler reports it
  proc.on("error", (e) => dieOnce(`could not start LuaJIT (${cfg.luajit}): ${e.message}`, "spawn"));
  proc.on("close", (code) => {
    if (!becameReady) {
      const luau = detectLuauSyntaxFailure(tail);
      if (luau) {
        const err = luauSyntaxError(cfg, luau);
        dieOnce(err.message, err.failureStage);
        return;
      }
    }
    dieOnce(`PoB engine exited (code ${code})${tail ? `: ${tail.trim()}` : ""}`, becameReady ? "engine" : "startup");
  });
  setRef(l, false);
  return l;
}

/** Stops the LuaJIT process (tests, shutdown). */
export function shutdownEngine(): void { if (local) stopLocal(local, "shutdown"); }

async function httpOp<T>(url: string, op: string, xml: string, args: object, fetchImpl: typeof fetch, campaignQuests: boolean): Promise<T> {
  let res: Response;
  try {
    res = await fetchImpl(`${url}/op`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ op, xml, args, campaignQuests }),
      signal: AbortSignal.timeout(OP_TIMEOUT_MS),
    });
  } catch (e) {
    throw new EngineError("http", `pob-engine request failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  let text: string;
  try {
    text = await readResponseTextWithCap(res, MAX_HTTP_ENGINE_RESPONSE_BYTES, "pob-engine");
  } catch (e) {
    throw new EngineError("http", `pob-engine response failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  let body: { ok?: boolean; result?: T; error?: string };
  try {
    body = JSON.parse(text);
  } catch {
    throw new EngineError("http", `pob-engine ${res.status}: ${text.slice(0, 200)}`);
  }
  if (!body.ok || body.result === undefined) throw new EngineError("engine", `PoB engine: ${body.error ?? `HTTP ${res.status}`}`);
  return body.result;
}

export interface EngineBasicStats {
  dps: number;
  ehp: number;
  fire: number;
  cold: number;
  lightning: number;
  chaos: number;
  spirit: number;
  spirit_unreserved: number;
  Str: number;
  ReqStr: number;
  Dex: number;
  ReqDex: number;
  Int: number;
  ReqInt: number;
}

export interface EngineItemCandidate {
  slot: string;
  raw: string;
}

export interface EngineItemsResult {
  base: EngineBasicStats;
  items: Array<{ stats?: EngineBasicStats; unread?: unknown; error?: string }>;
  main_skill?: string | null;
}

export type EngineWhatIfChange =
  | {
      kind: "gem";
      group?: string | number;
      gem?: string;
      op: "add" | "remove" | "replace" | "set";
      with?: string;
      level?: number;
      quality?: number;
      enabled?: boolean;
    }
  | { kind: "config"; key: string; value: string | boolean | number }
  | { kind: "mainSkill"; group: string | number }
  | { kind: "item"; slot: string; text: string }
  | { kind: "nodes"; add?: Array<string | number>; remove?: Array<string | number>; weaponSet?: 0 | 1 | 2 | 3 }
  | { kind: "level"; value: number };

export interface EngineWhatIfResult {
  before: { stats: Record<string, number | undefined>; skills: unknown[] };
  after: { stats: Record<string, number | undefined>; skills: unknown[] };
  warnings: string[];
  active_weapon_set?: number;
  main_skill?: string;
  main_socket_group?: number;
  xml?: string;
}

/** Runs a single what-if mutation batch against a build's XML. */
export async function runWhatIf(
  xml: string,
  changes: readonly EngineWhatIfChange[],
  opts: {
    env?: Env;
    assumeQuestRewards?: boolean;
    fetchImpl?: typeof fetch;
    skipSkillDps?: boolean;
    activeWeaponSet?: 1 | 2 | 3;
    mainSkill?: string | number;
    exportXml?: boolean;
  } = {},
): Promise<EngineWhatIfResult> {
  return runOp<EngineWhatIfResult>(
    "whatif",
    xml,
    {
      changes,
      skipSkillDps: opts.skipSkillDps ?? true,
      ...(opts.activeWeaponSet !== undefined ? { activeWeaponSet: opts.activeWeaponSet } : {}),
      ...(opts.mainSkill !== undefined && opts.mainSkill !== "" ? { mainSkill: opts.mainSkill } : {}),
      ...(opts.exportXml ? { exportXml: true } : {}),
    },
    opts,
  );
}

/**
 * Evaluates a batch of synthetic/candidate items in a single LuaJIT `items` pass,
 * reusing PoB's GetMiscCalculator() without reloading the build per perturbation.
 */
export async function runBatchedItemPerturbations(
  xml: string,
  candidates: readonly EngineItemCandidate[],
  opts: { env?: Env; assumeQuestRewards?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<EngineItemsResult> {
  return runOp<EngineItemsResult>("items", xml, { candidates }, opts);
}

/** Runs one engine op against a build's XML. Throws NoEngineError when no engine is configured. */
export async function runOp<T>(
  op: string,
  xml: string,
  args: object = {},
  opts: { env?: Env; assumeQuestRewards?: boolean; fetchImpl?: typeof fetch } = {},
): Promise<T> {
  const campaignQuests = opts.assumeQuestRewards !== false;
  xml = escapeQuotedGtInXmlTags(xml);
  if (campaignQuests) xml = withCampaignQuestRewards(xml);
  const o = { ...opts, campaignQuests };
  try {
    return await runOnce<T>(op, xml, args, o);
  } catch (e) {
    // shortcut: if LuaJIT still dies inside PoB, one fresh process gets past a one-off crash.
    if (!(e instanceof Error && e.message.startsWith("PoB engine exited"))) throw e;
    return runOnce<T>(op, xml, args, o);
  }
}

async function runOnce<T>(op: string, xml: string, args: object, opts: { env?: Env; fetchImpl?: typeof fetch; campaignQuests: boolean }): Promise<T> {
  const cfg = resolveEngine(opts.env);
  if (cfg.mode === "none") throw new NoEngineError(cfg.reason);
  const { campaignQuests } = opts;
  if (cfg.mode === "http") return httpOp<T>(cfg.url, op, xml, args, opts.fetchImpl ?? fetch, campaignQuests);
  if (!local || local.cfg.src !== cfg.src || local.cfg.luajit !== cfg.luajit) {
    if (local) stopLocal(local, "engine reconfigured");
    local = startLocal(cfg);
  }
  const l = local;
  const idleMs = resolveIdleTimeoutMs(opts.env);
  const run = async (): Promise<T> => {
    clearIdleTimer(l);
    setRef(l, true);
    const timer = setTimeout(() => stopLocal(l, `PoB engine timed out after ${OP_TIMEOUT_MS}ms`, "timeout"), OP_TIMEOUT_MS);
    try {
      await l.ready;
      if (local !== l) throw new EngineError("engine", "PoB engine exited before this request");
      const id = String(++l.seq);
      // the engine reloads only when this changes; quest-node allocation happens at load, so it is part of the key
      const key = createHash("sha1").update(xml).update(campaignQuests ? "\0q" : "").digest("hex");
      const payload = Buffer.from(JSON.stringify({ op, key, xml, args, campaignQuests })).toString("base64");
      const msg = await new Promise<Record<string, unknown>>((res, reject) => {
        l.pending.set(id, { resolve: res, reject });
        l.proc.stdin.write(`${id}\t${payload}\n`);
      });
      if (!msg.ok) throw new EngineError("engine", `PoB engine: ${String(msg.error ?? "failed")}`);
      return msg.result as T;
    } finally {
      clearTimeout(timer);
      setRef(l, false);
      armIdleTimer(l, idleMs);
    }
  };
  const out = l.queue.then(run, run);
  l.queue = out.catch(() => undefined);
  return out;
}
