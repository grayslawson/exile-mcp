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
import { fileURLToPath } from "node:url";
import { withCampaignQuestRewards } from "./quests.js";
import { readResponseTextWithCap } from "../net/httpLimits.js";

const OP_TIMEOUT_MS = 120_000;
const DEFAULT_IDLE_TIMEOUT_MS = 5 * 60_000;
const MAX_STDOUT_BUFFER_BYTES = 32 * 1024 * 1024; // 32 MiB
const MAX_HTTP_ENGINE_RESPONSE_BYTES = 20 * 1024 * 1024; // 20 MiB
const ENGINE_DIR = fileURLToPath(new URL("../../data/pob-engine", import.meta.url));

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

export class NoEngineError extends Error {
  constructor(detail: string) {
    super(`no calc engine configured (${detail}). Set EXILE_MCP_POB_SRC (PathOfBuilding-PoE2 v0.25.0+ checkout or install) and LUAJIT, or POB_ENGINE_URL for an HTTP engine; see "Calculation engine" in the README.`);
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

function winPaths(env: Env) {
  const home = env.USERPROFILE !== undefined ? env.USERPROFILE.trim() : homedir();
  const appData = env.APPDATA !== undefined ? env.APPDATA.trim() : (home ? join(home, "AppData", "Roaming") : "");
  const localAppData = env.LOCALAPPDATA !== undefined ? env.LOCALAPPDATA.trim() : (home ? join(home, "AppData", "Local") : "");
  const programFiles = env.ProgramFiles !== undefined ? env.ProgramFiles.trim() : "C:\\Program Files";
  const choco = env.ChocolateyInstall !== undefined ? env.ChocolateyInstall.trim() : "C:\\ProgramData\\chocolatey";
  return { home, appData, localAppData, programFiles, choco };
}

/** Auto-detect PoB2 source: bundled data/pob-engine (if full PoB2 tree), then standard Windows install dirs. */
export function findPobSrc(env: Env = process.env): string | null {
  const candidates: string[] = [ENGINE_DIR];
  if (process.platform === "win32") {
    const { appData, localAppData, programFiles } = winPaths(env);
    if (appData) candidates.push(join(appData, "Path of Building Community (PoE2)"));
    if (localAppData) candidates.push(join(localAppData, "Programs", "Path of Building Community (PoE2)"));
    if (programFiles) candidates.push(join(programFiles, "Path of Building Community (PoE2)"));
  }
  for (const c of candidates) {
    const resolved = resolvePobSrc(c);
    if (resolved) return resolved;
  }
  return null;
}

/** LUAJIT env, then luajit on PATH, then the usual Windows installs (scoop, winget, Program Files, chocolatey). */
export function findLuajit(env: Env = process.env): string | null {
  // An explicit path is trusted: PoB 0.26+ needs wrapper hosts around its own lua51.dll that often lack `-v`.
  const explicit = env.LUAJIT?.trim();
  if (explicit && statSync(explicit, { throwIfNoEntry: false })?.isFile()) return explicit;
  const raw: Array<string | undefined> = [explicit, "luajit"];
  if (process.platform === "win32") {
    const { home, localAppData, programFiles, choco } = winPaths(env);
    if (home) {
      raw.push(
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
  }
  const seen = new Set<string>();
  for (const c of raw) {
    if (!c || seen.has(c)) continue;
    seen.add(c);
    const r = spawnSync(c, ["-v"], {
      encoding: "utf8",
      timeout: 10_000,
      shell: false,
      windowsHide: true,
      env: buildSafeEngineEnv(env),
    });
    if (r.status === 0 && /luajit/i.test(`${r.stdout ?? ""}${r.stderr ?? ""}`)) return c;
  }
  return null;
}

/** Why an explicit LUAJIT that is not a file path failed the `-v` probe, for the status reason. */
function probeFailure(c: string, env: Env): string {
  const r = spawnSync(c, ["-v"], { encoding: "utf8", timeout: 10_000, shell: false, windowsHide: true, env: buildSafeEngineEnv(env) });
  if (r.error) return `could not be run (${r.error.message})`;
  const out = `${r.stdout ?? ""}${r.stderr ?? ""}`.trim().slice(0, 200);
  return `\`-v\` exited ${r.status} without reporting LuaJIT${out ? `: ${out}` : ""}`;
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
  const luajit = findLuajit(env);
  if (!luajit) {
    const explicit = env.LUAJIT?.trim();
    const why = explicit ? `LUAJIT=${explicit} ${probeFailure(explicit, env)}` : "set LUAJIT to a luajit executable (Windows: scoop install luajit)";
    return { mode: "none", reason: `LuaJIT not found: ${why}` };
  }
  return { mode: "local", luajit, src };
}

export interface EngineStatus {
  available: boolean;
  mode: EngineConfig["mode"];
  detail: string;
  pob?: { trees: string[]; ref: string | null };
  hint?: string;
}

export async function engineStatus(env: Env = process.env, fetchImpl: typeof fetch = fetch): Promise<EngineStatus> {
  const cfg = resolveEngine(env);
  if (cfg.mode === "none") return { available: false, mode: "none", detail: cfg.reason, hint: new NoEngineError(cfg.reason).message };
  if (cfg.mode === "http") {
    try {
      const v = (await (await fetchImpl(`${cfg.url}/version`, { signal: AbortSignal.timeout(5000) })).json()) as { ref?: string | null; trees?: string[] };
      return { available: true, mode: "http", detail: cfg.url, pob: { trees: v.trees ?? [], ref: v.ref ?? null } };
    } catch {
      return { available: true, mode: "http", detail: `${cfg.url} (version endpoint not reachable)` };
    }
  }
  const gv = (() => { try { return readFileSync(join(cfg.src, "GameVersions.lua"), "utf8"); } catch { return ""; } })();
  const list = /treeVersionList\s*=\s*\{([^}]*)\}/.exec(gv);
  const trees = list ? [...list[1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!) : [];
  return {
    available: true,
    mode: "local",
    detail: `${cfg.luajit} + ${cfg.src}`,
    pob: { trees, ref: null },
    ...(trees.includes("1_0") ? {} : { hint: "this PoB checkout has no 1_0 passive tree; use v0.25.0 or newer" }),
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

function stopLocal(l: Local, why: string): void {
  clearIdleTimer(l);
  if (local === l) local = null;
  for (const p of l.pending.values()) p.reject(new Error(why));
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

function startLocal(cfg: Extract<EngineConfig, { mode: "local" }>): Local {
  registerExitCleanup();
  // PoB's Lua libraries and lua-utf8: <checkout>/runtime, or the install folder itself.
  const runtime = existsSync(join(dirname(cfg.src), "runtime", "lua")) ? join(dirname(cfg.src), "runtime") : cfg.src;
  const env: NodeJS.ProcessEnv = {
    ...buildSafeEngineEnv(process.env),
    ENGINE_DIR,
    LUA_PATH: [join(runtime, "lua", "?.lua"), join(runtime, "lua", "?", "init.lua"), "./?.lua"].join(";"),
    LUA_CPATH: buildEngineLuaCpath(runtime, process.platform, process.env.LUA_CPATH),
  };
  const proc = spawn(cfg.luajit, [join(ENGINE_DIR, "engine.lua")], {
    cwd: cfg.src,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    shell: false,
    windowsHide: true,
  });
  let onReady!: () => void;
  let onDead!: (e: Error) => void;
  const ready = new Promise<void>((res, rej) => { onReady = res; onDead = rej; });
  ready.catch(() => undefined);
  const l: Local = { cfg, proc, pending: new Map(), seq: 0, queue: Promise.resolve(), ready, idleTimer: null };
  const die = (why: string) => { onDead(new Error(why)); stopLocal(l, why); };
  let buf = "";
  let tail = "";
  proc.stdout.setEncoding("utf8");
  proc.stdout.on("data", (chunk: string) => {
    buf += chunk;
    if (buf.length > MAX_STDOUT_BUFFER_BYTES) {
      die(`PoB engine stdout exceeded ${MAX_STDOUT_BUFFER_BYTES} byte safety limit`);
      return;
    }
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      if (line === "READY") onReady();
      else if (line.startsWith("@@")) {
        try {
          const msg = JSON.parse(line.slice(2)) as Record<string, unknown>;
          const p = l.pending.get(String(msg.id));
          if (p) { l.pending.delete(String(msg.id)); p.resolve(msg); }
        } catch { /* PoB's own log noise */ }
      }
    }
  });
  proc.stderr.setEncoding("utf8");
  proc.stderr.on("data", (c: string) => { tail = (tail + c).slice(-600); });
  proc.stdin.on("error", () => undefined); // the exit handler reports it
  proc.on("error", (e) => die(`could not start LuaJIT (${cfg.luajit}): ${e.message}`));
  proc.on("exit", (code) => die(`PoB engine exited (code ${code})${tail ? `: ${tail.trim()}` : ""}`));
  setRef(l, false);
  return l;
}

/** Stops the LuaJIT process (tests, shutdown). */
export function shutdownEngine(): void { if (local) stopLocal(local, "shutdown"); }

async function httpOp<T>(url: string, op: string, xml: string, args: object, fetchImpl: typeof fetch, campaignQuests: boolean): Promise<T> {
  const res = await fetchImpl(`${url}/op`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ op, xml, args, campaignQuests }),
    signal: AbortSignal.timeout(OP_TIMEOUT_MS),
  });
  const text = await readResponseTextWithCap(res, MAX_HTTP_ENGINE_RESPONSE_BYTES, "pob-engine");
  let body: { ok?: boolean; result?: T; error?: string };
  try {
    body = JSON.parse(text);
  } catch {
    throw new Error(`pob-engine ${res.status}: ${text.slice(0, 200)}`);
  }
  if (!body.ok || body.result === undefined) throw new Error(`PoB engine: ${body.error ?? `HTTP ${res.status}`}`);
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
  | { kind: "nodes"; add?: Array<string | number>; remove?: Array<string | number> }
  | { kind: "level"; value: number };

export interface EngineWhatIfResult {
  before: { stats: Record<string, number | undefined>; skills: unknown[] };
  after: { stats: Record<string, number | undefined>; skills: unknown[] };
  warnings: string[];
}

/** Runs a single what-if mutation batch against a build's XML. */
export async function runWhatIf(
  xml: string,
  changes: readonly EngineWhatIfChange[],
  opts: { env?: Env; assumeQuestRewards?: boolean; fetchImpl?: typeof fetch; skipSkillDps?: boolean } = {},
): Promise<EngineWhatIfResult> {
  return runOp<EngineWhatIfResult>(
    "whatif",
    xml,
    { changes, skipSkillDps: opts.skipSkillDps ?? true },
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
    const timer = setTimeout(() => stopLocal(l, `PoB engine timed out after ${OP_TIMEOUT_MS}ms`), OP_TIMEOUT_MS);
    try {
      await l.ready;
      if (local !== l) throw new Error("PoB engine exited before this request");
      const id = String(++l.seq);
      // the engine reloads only when this changes; quest-node allocation happens at load, so it is part of the key
      const key = createHash("sha1").update(xml).update(campaignQuests ? "\0q" : "").digest("hex");
      const payload = Buffer.from(JSON.stringify({ op, key, xml, args, campaignQuests })).toString("base64");
      const msg = await new Promise<Record<string, unknown>>((res, reject) => {
        l.pending.set(id, { resolve: res, reject });
        l.proc.stdin.write(`${id}\t${payload}\n`);
      });
      if (!msg.ok) throw new Error(`PoB engine: ${String(msg.error ?? "failed")}`);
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
