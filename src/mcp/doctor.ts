import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { engineStatus, pobSetupCommand } from "../pob/engine.js";
import { formatUserAgent } from "../net/userAgent.js";
import { getDefaultPobBuildsDirs, listLocalPobBuilds } from "../pob/localDiscovery.js";
import { findExistingClientLogPath } from "../overlay/clientLog.js";
import { getPlayerMemoryPath, MAX_MEMORY_FILE_BYTES } from "./memory.js";

const STALE_CATALOG_DAYS = 14;
const NETWORK_TIMEOUT_MS = 5000;
const POE2SCOUT_HEALTH_URL = "https://api.poe2scout.com/poe2/Leagues";

export type DoctorCheckStatus = "pass" | "warn" | "fail";

export interface DoctorCheck {
  id: string;
  label: string;
  status: DoctorCheckStatus;
  detail: string;
  fix?: string;
}

export interface DoctorReport {
  ok: boolean;
  version: string;
  platform: NodeJS.Platform;
  nodeVersion: string;
  checks: DoctorCheck[];
}

export interface RunDoctorOptions {
  checkNetwork?: boolean;
  rootDir?: string;
  dataDir?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  nodeVersion?: string;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}

function findPackageRoot(): string {
  let cur = dirname(fileURLToPath(import.meta.url));
  for (let i = 0; i < 6; i += 1) {
    const pkgPath = join(cur, "package.json");
    if (existsSync(pkgPath)) {
      try {
        const parsed = JSON.parse(readFileSync(pkgPath, "utf8")) as { name?: string };
        if (parsed.name === "exile-mcp") return cur;
      } catch {
        // continue walking up
      }
    }
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
}

function readPackageVersion(rootDir: string): string {
  try {
    const raw = readFileSync(join(rootDir, "package.json"), "utf8");
    const parsed = JSON.parse(raw) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version.trim() ? parsed.version.trim() : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function formatKb(bytes: number): string {
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function checkNodeVersion(nodeVersion: string): DoctorCheck {
  const major = Number(nodeVersion.replace(/^v/i, "").split(".")[0]);
  const ok = Number.isFinite(major) && major >= 24;
  return {
    id: "node-version",
    label: "Node.js",
    status: ok ? "pass" : "fail",
    detail: ok ? `${nodeVersion} (>=24 required, LTS 26 recommended)` : `${nodeVersion} (requires Node >=24)`,
    ...(ok ? {} : { fix: "Install Node.js 24+ (Active LTS 26 recommended) from https://nodejs.org/" }),
  };
}

function checkDistCli(rootDir: string): DoctorCheck {
  const cliPath = join(rootDir, "dist", "mcp", "cli.js");
  const built = existsSync(cliPath);
  return {
    id: "dist-cli",
    label: "Built CLI",
    status: built ? "pass" : "fail",
    detail: built ? "dist/mcp/cli.js present" : "dist/mcp/cli.js not found",
    ...(built ? {} : { fix: "Run npm run build" }),
  };
}

function checkEntitiesPack(dataDir: string, env: NodeJS.ProcessEnv): DoctorCheck {
  const envEntities = env.EXILE_MCP_ENTITIES_PATH?.trim();
  const target = envEntities && existsSync(envEntities) ? envEntities : join(dataDir, "entities-1.0.json.gz");
  if (!existsSync(target)) {
    return {
      id: "entities-pack",
      label: "Entities pack",
      status: "fail",
      detail: "data/entities-1.0.json.gz not found",
      fix: "Run npm run extract:entities or reinstall exile-mcp",
    };
  }
  const st = statSync(target);
  return {
    id: "entities-pack",
    label: "Entities pack",
    status: "pass",
    detail: `data/entities-1.0.json.gz present (${formatKb(st.size)})`,
  };
}

function checkLiveCatalog(dataDir: string, nowMs: number): DoctorCheck {
  const catalogPath = join(dataDir, "live-catalog-1.0.json");
  if (!existsSync(catalogPath)) {
    return {
      id: "live-catalog",
      label: "Live catalog",
      status: "warn",
      detail: "data/live-catalog-1.0.json not found",
      fix: "Run npm run audit:catalog:live",
    };
  }

  let fetchedAtMs: number | null = null;
  let league: string | undefined;
  try {
    const parsed = JSON.parse(readFileSync(catalogPath, "utf8")) as { fetchedAt?: unknown; league?: unknown };
    if (typeof parsed.fetchedAt === "string") {
      const t = Date.parse(parsed.fetchedAt);
      if (Number.isFinite(t)) fetchedAtMs = t;
    }
    if (typeof parsed.league === "string" && parsed.league.trim()) {
      league = parsed.league.trim();
    }
  } catch {
    // Fall back to file mtime below if JSON is unreadable
  }

  const st = statSync(catalogPath);
  const refMs = fetchedAtMs ?? st.mtimeMs;
  const ageDays = Math.max(0, (nowMs - refMs) / 86_400_000);
  const stale = ageDays > STALE_CATALOG_DAYS;
  const leagueTag = league ? `, league: ${league}` : "";

  return {
    id: "live-catalog",
    label: "Live catalog",
    status: stale ? "warn" : "pass",
    detail: stale
      ? `${ageDays.toFixed(1)} days old (> ${STALE_CATALOG_DAYS}d threshold${leagueTag})`
      : `Fresh (${ageDays.toFixed(1)} days old${leagueTag})`,
    ...(stale ? { fix: "Run npm run audit:catalog:live to refresh catalog" } : {}),
  };
}

function checkGamedataSqlite(dataDir: string): DoctorCheck {
  const sqlitePath = join(dataDir, "gamedata.sqlite");
  if (!existsSync(sqlitePath)) {
    return {
      id: "gamedata-sqlite",
      label: "Gamedata SQLite",
      status: "warn",
      detail: "Optional data/gamedata.sqlite not present (using bundled JSON/gzip packs)",
      fix: "Optional: only needed for local SQLite gamedata snapshots",
    };
  }
  const st = statSync(sqlitePath);
  return {
    id: "gamedata-sqlite",
    label: "Gamedata SQLite",
    status: "pass",
    detail: `data/gamedata.sqlite present (${(st.size / (1024 * 1024)).toFixed(2)} MB)`,
  };
}

async function checkPobEngine(
  dataDir: string,
  env: NodeJS.ProcessEnv,
  fetchImpl: typeof fetch,
  platform: NodeJS.Platform,
): Promise<DoctorCheck> {
  const hasBundledScripts = existsSync(join(dataDir, "pob-engine", "engine.lua"));
  const status = await engineStatus(env, fetchImpl, { probe: true });
  if (status.available) {
    const trees = status.pob?.trees.length ? `; trees: ${status.pob.trees.join(", ")}` : "";
    return {
      id: "pob-engine",
      label: "PoB2 LuaJIT",
      status: "pass",
      detail: `Active (${status.mode}: ${status.detail}${trees})`,
    };
  }
  if (status.failureStage) {
    const trees = status.pob?.trees.length ? `; trees: ${status.pob.trees.join(", ")}` : "";
    return {
      id: "pob-engine",
      label: "PoB2 LuaJIT",
      status: "fail",
      detail: `Not usable (${status.failureStage}: ${status.detail}${trees})`,
      fix: status.hint ?? `One-command setup (PoB2 v0.27.0+): ${pobSetupCommand(platform)}`,
    };
  }
  return {
    id: "pob-engine",
    label: "PoB2 LuaJIT",
    status: "warn",
    detail: `Heuristic-only (${status.detail}; bundled scripts: ${hasBundledScripts ? "yes" : "no"})`,
    fix: `${status.hint ? `${status.hint}. ` : ""}One-command setup (PoB2 v0.27.0+): ${pobSetupCommand(platform)}`,
  };
}

function checkLocalPobBuilds(opts: RunDoctorOptions, env: NodeJS.ProcessEnv): DoctorCheck {
  const discoveryOpts = {
    env,
    platform: opts.platform,
    homeDir: opts.homeDir,
  };
  const candidateDirs = getDefaultPobBuildsDirs(discoveryOpts);
  const existingDirs = candidateDirs.filter((d) => {
    try {
      return existsSync(d) && statSync(d).isDirectory();
    } catch {
      return false;
    }
  });
  const builds = listLocalPobBuilds(discoveryOpts);

  if (existingDirs.length === 0) {
    return {
      id: "pob-local-builds",
      label: "Local PoB2 builds",
      status: "warn",
      detail: `No PoB2 Builds folder found (checked ${candidateDirs.join(", ")})`,
      fix: "Install Path of Building (PoE2) or set EXILE_MCP_POB_BUILDS_DIR",
    };
  }

  return {
    id: "pob-local-builds",
    label: "Local PoB2 builds",
    status: "pass",
    detail: `${builds.length} .xml build(s) in ${existingDirs.join(", ")}`,
  };
}

function checkTrade2Auth(env: NodeJS.ProcessEnv): DoctorCheck {
  const raw = env.EXILE_MCP_POESESSID?.trim().replace(/^POESESSID=/i, "") ?? "";
  const isSet = raw.length > 0;
  return {
    id: "trade2-auth",
    label: "Trade2 POESESSID",
    status: isSet ? "pass" : "warn",
    detail: isSet
      ? "EXILE_MCP_POESESSID set (value redacted)"
      : "Not set (anonymous Trade2 queries work; weighted searches require session)",
    ...(isSet ? {} : { fix: "Set EXILE_MCP_POESESSID if you need signed-in Trade2 weighted searches" }),
  };
}

function checkClientLog(opts: RunDoctorOptions, env: NodeJS.ProcessEnv): DoctorCheck {
  const logPath = findExistingClientLogPath({
    env,
    platform: opts.platform,
    homeDir: opts.homeDir,
  });
  if (!logPath) {
    return {
      id: "client-log",
      label: "Client.txt log",
      status: "warn",
      detail: "No PoE 2 Client.txt found in default locations",
      fix: "Launch Path of Exile 2 or set EXILE_MCP_CLIENT_TXT to your logs/Client.txt path",
    };
  }
  let sizeLabel = "";
  try {
    sizeLabel = ` (${formatKb(statSync(logPath).size)})`;
  } catch {
    sizeLabel = "";
  }
  return {
    id: "client-log",
    label: "Client.txt log",
    status: "pass",
    detail: `Found ${logPath}${sizeLabel}`,
  };
}

function checkPlayerMemory(env: NodeJS.ProcessEnv): DoctorCheck {
  const memPath = getPlayerMemoryPath(env.EXILE_MCP_MEMORY_PATH);
  if (!existsSync(memPath)) {
    return {
      id: "player-memory",
      label: "Player memory",
      status: "warn",
      detail: `No player memory file at ${memPath}`,
      fix: "Optional: created automatically when you save profile/notes via player memory tools",
    };
  }
  try {
    const st = statSync(memPath);
    if (st.size > MAX_MEMORY_FILE_BYTES) {
      return {
        id: "player-memory",
        label: "Player memory",
        status: "fail",
        detail: `Player memory exceeds ${MAX_MEMORY_FILE_BYTES} byte limit (${formatKb(st.size)}) at ${memPath}`,
        fix: "Trim or back up and remove the oversized memory.json file",
      };
    }
    const raw = readFileSync(memPath, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {
        id: "player-memory",
        label: "Player memory",
        status: "fail",
        detail: `Invalid player memory shape at ${memPath} (expected JSON object)`,
        fix: "Repair or remove the corrupted memory.json file",
      };
    }
    const schemaVersion = (parsed as Record<string, unknown>).schemaVersion;
    if (schemaVersion !== 1 && schemaVersion !== 2) {
      return {
        id: "player-memory",
        label: "Player memory",
        status: "fail",
        detail: `Unsupported player memory schemaVersion (${String(schemaVersion)}) at ${memPath} (expected 1 or 2)`,
        fix: "Repair or remove the incompatible memory.json file",
      };
    }
    return {
      id: "player-memory",
      label: "Player memory",
      status: "pass",
      detail: `Valid JSON v${schemaVersion} (${formatKb(st.size)}) at ${memPath}`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      id: "player-memory",
      label: "Player memory",
      status: "fail",
      detail: `Invalid player memory JSON at ${memPath} (${msg})`,
      fix: "Repair or remove the corrupted memory.json file",
    };
  }
}

function getDefaultFilterDirs(opts: RunDoctorOptions, env: NodeJS.ProcessEnv): string[] {
  const override = env.EXILE_MCP_FILTER_DIR?.trim();
  if (override) return [resolve(override)];

  const platform = opts.platform ?? process.platform;
  const home = opts.homeDir?.trim() || env.HOME?.trim() || env.USERPROFILE?.trim() || homedir();
  const sub = ["My Games", "Path of Exile 2"] as const;
  const candidates: string[] = [];

  if (platform === "win32") {
    candidates.push(join(home, "Documents", ...sub));
    candidates.push(join(home, "OneDrive", "Documents", ...sub));
    const oneDriveEnv = env.OneDrive?.trim() || env.OneDriveConsumer?.trim();
    if (oneDriveEnv) {
      candidates.push(join(oneDriveEnv, "Documents", ...sub));
    }
  } else if (platform === "darwin") {
    candidates.push(join(home, "Documents", ...sub));
  } else {
    candidates.push(join(home, "Documents", ...sub));
    candidates.push(join(home, ".local", "share", "Path of Exile 2"));
  }

  return [...new Set(candidates.map((p) => resolve(p)))];
}

function checkFilterDir(opts: RunDoctorOptions, env: NodeJS.ProcessEnv): DoctorCheck {
  const candidateDirs = getDefaultFilterDirs(opts, env);
  const existingDirs = candidateDirs.filter((d) => {
    try {
      return existsSync(d) && statSync(d).isDirectory();
    } catch {
      return false;
    }
  });

  if (existingDirs.length === 0) {
    return {
      id: "filter-dir",
      label: "Filter directory",
      status: "warn",
      detail: `No PoE 2 filter folder found (checked ${candidateDirs.join(", ")})`,
      fix: "Verify your PoE 2 My Games folder exists or set EXILE_MCP_FILTER_DIR",
    };
  }

  let filterCount = 0;
  for (const dir of existingDirs) {
    try {
      const entries = readdirSync(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile() && extname(entry.name).toLowerCase() === ".filter") {
          filterCount++;
        }
      }
    } catch {
      // Ignore unreadable directory
    }
  }

  return {
    id: "filter-dir",
    label: "Filter directory",
    status: "pass",
    detail: `${filterCount} .filter file(s) in ${existingDirs.join(", ")}`,
  };
}

const MAX_BYTES_MIN = 1024;
const MAX_BYTES_WARN_HIGH = 64 * 1024 * 1024;

function checkMcpMaxBytes(env: NodeJS.ProcessEnv): DoctorCheck {
  const raw = env.EXILE_MCP_MAX_BYTES?.trim();
  if (!raw) {
    return {
      id: "mcp-max-bytes",
      label: "EXILE_MCP_MAX_BYTES",
      status: "pass",
      detail: "Not set (using default response byte cap)",
    };
  }
  if (!/^\d+$/.test(raw)) {
    return {
      id: "mcp-max-bytes",
      label: "EXILE_MCP_MAX_BYTES",
      status: "fail",
      detail: `Invalid EXILE_MCP_MAX_BYTES value "${raw}" (must be an integer)`,
      fix: `Set EXILE_MCP_MAX_BYTES to an integer >= ${MAX_BYTES_MIN} or unset it`,
    };
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < MAX_BYTES_MIN) {
    return {
      id: "mcp-max-bytes",
      label: "EXILE_MCP_MAX_BYTES",
      status: "fail",
      detail: `Invalid EXILE_MCP_MAX_BYTES=${raw} (must be >= ${MAX_BYTES_MIN} bytes)`,
      fix: `Set EXILE_MCP_MAX_BYTES to an integer >= ${MAX_BYTES_MIN} or unset it`,
    };
  }
  if (value > MAX_BYTES_WARN_HIGH) {
    return {
      id: "mcp-max-bytes",
      label: "EXILE_MCP_MAX_BYTES",
      status: "warn",
      detail: `EXILE_MCP_MAX_BYTES=${value} (${(value / (1024 * 1024)).toFixed(1)} MB) is very high (> 64 MB)`,
      fix: "Lower EXILE_MCP_MAX_BYTES to avoid excessive memory usage",
    };
  }
  return {
    id: "mcp-max-bytes",
    label: "EXILE_MCP_MAX_BYTES",
    status: "pass",
    detail: `EXILE_MCP_MAX_BYTES=${value} (${formatKb(value)})`,
  };
}

async function checkPoe2Scout(version: string, fetchImpl: typeof fetch): Promise<DoctorCheck> {
  const startMs = Date.now();
  try {
    const res = await fetchImpl(POE2SCOUT_HEALTH_URL, {
      headers: {
        accept: "application/json",
        "user-agent": formatUserAgent(version),
      },
      signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
    });
    const elapsedMs = Date.now() - startMs;
    if (res.ok) {
      return {
        id: "poe2scout-network",
        label: "poe2scout API",
        status: "pass",
        detail: `Reachable (HTTP ${res.status} in ${elapsedMs}ms)`,
      };
    }
    return {
      id: "poe2scout-network",
      label: "poe2scout API",
      status: "warn",
      detail: `HTTP ${res.status} from api.poe2scout.com`,
      fix: "Check poe2scout availability or run offline",
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      id: "poe2scout-network",
      label: "poe2scout API",
      status: "warn",
      detail: `Unreachable (${msg})`,
      fix: "Check internet connection/firewall or omit --check-network",
    };
  }
}

/**
 * Runs environment, bundled-data, PoB2 engine, local build discovery, auth,
 * and optional poe2scout reachability diagnostics.
 */
export async function runDoctor(opts: RunDoctorOptions = {}): Promise<DoctorReport> {
  const rootDir = opts.rootDir ? resolve(opts.rootDir) : findPackageRoot();
  const dataDir = opts.dataDir ? resolve(opts.dataDir) : join(rootDir, "data");
  const env = opts.env ?? process.env;
  const platform = opts.platform ?? process.platform;
  const nodeVersion = opts.nodeVersion ?? process.version;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const nowMs = opts.nowMs ?? Date.now();
  const version = readPackageVersion(rootDir);

  const checks: DoctorCheck[] = [
    checkNodeVersion(nodeVersion),
    checkDistCli(rootDir),
    checkEntitiesPack(dataDir, env),
    checkLiveCatalog(dataDir, nowMs),
    checkGamedataSqlite(dataDir),
    await checkPobEngine(dataDir, env, fetchImpl, platform),
    checkLocalPobBuilds(opts, env),
    checkTrade2Auth(env),
    checkClientLog(opts, env),
    checkPlayerMemory(env),
    checkFilterDir(opts, env),
    checkMcpMaxBytes(env),
  ];

  if (opts.checkNetwork) {
    checks.push(await checkPoe2Scout(version, fetchImpl));
  }

  return {
    ok: checks.every((c) => c.status !== "fail"),
    version,
    platform,
    nodeVersion,
    checks,
  };
}

/**
 * Formats a `DoctorReport` as a clean, aligned human-readable terminal table.
 */
export function formatDoctorReport(report: DoctorReport): string {
  const statusTag = (s: DoctorCheckStatus): string => `[${s.toUpperCase()}]`;
  const statusWidth = 6;
  const labelWidth = Math.max("Check".length, ...report.checks.map((c) => c.label.length));
  const detailWidth = Math.min(
    80,
    Math.max("Detail".length, ...report.checks.map((c) => c.detail.length)),
  );

  const rule = `+${"-".repeat(statusWidth + 2)}+${"-".repeat(labelWidth + 2)}+${"-".repeat(detailWidth + 2)}+`;
  const formatRow = (col1: string, col2: string, col3: string) =>
    `| ${col1.padEnd(statusWidth)} | ${col2.padEnd(labelWidth)} | ${col3.padEnd(detailWidth)} |`;

  const lines: string[] = [
    `exile-mcp doctor v${report.version} (${report.platform}, Node ${report.nodeVersion})`,
    rule,
    formatRow("Status", "Check", "Detail"),
    rule,
  ];

  for (const check of report.checks) {
    lines.push(formatRow(statusTag(check.status), check.label, check.detail));
    if (check.fix) {
      lines.push(`  Fix (${check.id}): ${check.fix}`);
    }
  }

  lines.push(rule);

  const passCount = report.checks.filter((c) => c.status === "pass").length;
  const warnCount = report.checks.filter((c) => c.status === "warn").length;
  const failCount = report.checks.filter((c) => c.status === "fail").length;
  const overall = !report.ok ? "UNHEALTHY" : warnCount > 0 ? "HEALTHY (with warnings)" : "HEALTHY";
  lines.push(`Result: ${overall} (${passCount} pass, ${warnCount} warn, ${failCount} fail)`);

  return lines.join("\n");
}
