import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  LUAJIT_LUAU_DATE,
  LUAJIT_LUAU_MIN_VERSION,
  POB2_REPO_URL,
  buildSafeEngineEnv,
  engineStatus,
  parseLuajitVersion,
  resolveCommand,
  resolvePobSrc,
  type EngineStatus,
  type EngineStatusOptions,
  type LuajitVersion,
} from "./engine.js";

export const LUAJIT_REPO_URL = "https://github.com/LuaJIT/LuaJIT.git";

export interface CommandRunResult {
  ok: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

export type CommandRunner = (
  cmd: string,
  args: string[],
  opts?: { cwd?: string; env?: Record<string, string | undefined> },
) => CommandRunResult;

export interface SetupPobStep {
  id: string;
  label: string;
  command?: string;
  status: "planned" | "skipped" | "ok" | "failed";
  detail: string;
}

export type SetupPobOverallStatus =
  | "already_configured"
  | "configured"
  | "dry_run"
  | "partial"
  | "failed";

export interface SetupPobOptions {
  /** Override target directory for PathOfBuilding-PoE2 checkout. Defaults to EXILE_MCP_POB_SRC or ~/.exile-mcp/pob2. */
  dir?: string;
  /** Print planned steps without executing any commands. */
  dryRun?: boolean;
  /** Re-run setup steps (e.g. git pull / reinstall) even if PoB2 + LuaJIT are already detected. */
  force?: boolean;
  /** Injectable platform for testing. Defaults to process.platform. */
  platform?: NodeJS.Platform;
  /** Injectable env map for testing. Defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** Injectable home directory for testing. */
  homeDir?: string;
  /** Injectable command runner for testing. */
  runner?: CommandRunner;
  /** Injectable fs.existsSync hook for testing. */
  exists?: (path: string) => boolean;
  /** Injectable mkdir -p hook for testing. */
  mkdir?: (path: string) => void;
  /** Injectable file copy hook for testing. */
  copyFile?: (src: string, dst: string) => void;
  /** Injectable chmod hook for testing. */
  chmod?: (path: string, mode: number) => void;
  /** Injectable PoB2 source resolver for testing. */
  resolveSrc?: (path: string) => string | null;
  /** Injectable command resolver for testing. */
  findCmd?: (cmd: string, env: Record<string, string | undefined>) => string | null;
  /** Injectable LuaJIT version reader for testing. */
  getLuajitVersion?: (luajitPath: string, env: Record<string, string | undefined>) => LuajitVersion | null;
  /** Injectable engineStatus check for testing. */
  checkEngineStatus?: (
    env: Record<string, string | undefined>,
    fetchImpl?: typeof fetch,
    opts?: EngineStatusOptions,
  ) => Promise<EngineStatus>;
  /** Optional progress logger for interactive CLI runs. */
  log?: (line: string) => void;
}

export interface SetupPobResult {
  status: SetupPobOverallStatus;
  dryRun: boolean;
  platform: NodeJS.Platform;
  pobDir: string;
  luajitPath: string | null;
  luajitVersion: string | null;
  steps: SetupPobStep[];
  warnings: string[];
  nextSteps: string[];
  engine: EngineStatus;
}

function defaultRunner(
  cmd: string,
  args: string[],
  opts?: { cwd?: string; env?: Record<string, string | undefined> },
): CommandRunResult {
  const safeEnv = buildSafeEngineEnv(opts?.env ?? process.env);
  const res = spawnSync(cmd, args, {
    cwd: opts?.cwd,
    env: safeEnv,
    encoding: "utf8",
    shell: false,
    windowsHide: true,
  });
  if (res.error) {
    return {
      ok: false,
      exitCode: res.status ?? null,
      stdout: res.stdout ?? "",
      stderr: res.stderr ?? "",
      error: res.error.message,
    };
  }
  return {
    ok: res.status === 0,
    exitCode: res.status ?? null,
    stdout: res.stdout ?? "",
    stderr: res.stderr ?? "",
  };
}

function defaultGetLuajitVersion(
  luajitPath: string,
  env: Record<string, string | undefined>,
): LuajitVersion | null {
  const res = spawnSync(luajitPath, ["-v"], {
    encoding: "utf8",
    timeout: 5_000,
    shell: false,
    windowsHide: true,
    env: buildSafeEngineEnv(env),
  });
  if (res.error) return null;
  const parsed = parseLuajitVersion(`${res.stdout ?? ""}${res.stderr ?? ""}`);
  return parsed.version ? parsed : null;
}

function formatCmd(cmd: string, args: string[]): string {
  const quote = (s: string) => (/\s/.test(s) ? `"${s}"` : s);
  return [quote(cmd), ...args.map(quote)].join(" ");
}

function resolveHomeDir(platform: NodeJS.Platform, env: Record<string, string | undefined>, override?: string): string {
  if (override?.trim()) return override.trim();
  if (platform === "win32" && env.USERPROFILE?.trim()) return env.USERPROFILE.trim();
  if (env.HOME?.trim()) return env.HOME.trim();
  return homedir();
}

function findExistingLuajit(
  platform: NodeJS.Platform,
  homeDir: string,
  env: Record<string, string | undefined>,
  findCmd: (cmd: string, env: Record<string, string | undefined>) => string | null,
  exists: (p: string) => boolean,
): string | null {
  const explicit = env.LUAJIT?.trim();
  if (explicit) {
    const resolved = findCmd(explicit, env);
    if (resolved) return resolved;
  }
  const onPath = findCmd("luajit", env);
  if (onPath) return onPath;
  const candidates =
    platform === "win32"
      ? [
          join(homeDir, ".local", "bin", "luajit.exe"),
          join(homeDir, "scoop", "shims", "luajit.exe"),
          join(homeDir, "scoop", "apps", "luajit", "current", "luajit.exe"),
        ]
      : [join(homeDir, ".local", "bin", "luajit")];
  for (const cand of candidates) {
    if (exists(cand)) return cand;
  }
  return null;
}

function scoopInstallHint(): string {
  return "Install Scoop first in PowerShell: Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser; Invoke-RestMethod -Uri https://get.scoop.sh | Invoke-Expression; then re-run `exile-mcp setup-pob` (or `scoop install luajit`).";
}

function homebrewInstallHint(): string {
  return 'Install Homebrew first: /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"; then re-run `exile-mcp setup-pob`.';
}

function summarizeFailure(res: CommandRunResult): string {
  if (res.error) return res.error;
  const out = `${res.stderr}\n${res.stdout}`.trim();
  const lastLine = out.split(/\r?\n/).filter(Boolean).slice(-1)[0];
  return lastLine ? `exit ${res.exitCode ?? "unknown"}: ${lastLine}` : `exit ${res.exitCode ?? "unknown"}`;
}

/**
 * Automatically provisions a local PathOfBuilding-PoE2 checkout (`~/.exile-mcp/pob2` or `EXILE_MCP_POB_SRC`)
 * and a compatible LuaJIT runtime (`>= 2.1.1784535649` with Luau syntax support) with zero required env vars.
 */
export async function runSetupPob(options: SetupPobOptions = {}): Promise<SetupPobResult> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const homeDir = resolveHomeDir(platform, env, options.homeDir);
  const defaultPobDir = join(homeDir, ".exile-mcp", "pob2");
  const pobDir = options.dir?.trim() || env.EXILE_MCP_POB_SRC?.trim() || defaultPobDir;
  const dryRun = Boolean(options.dryRun);
  const force = Boolean(options.force);
  const runner = options.runner ?? defaultRunner;
  const exists = options.exists ?? existsSync;
  const mkdir = options.mkdir ?? ((p: string) => mkdirSync(p, { recursive: true }));
  const copyFile = options.copyFile ?? copyFileSync;
  const chmod = options.chmod ?? chmodSync;
  const resolveSrc = options.resolveSrc ?? resolvePobSrc;
  const findCmd = options.findCmd ?? resolveCommand;
  const getLuajitVersion = options.getLuajitVersion ?? defaultGetLuajitVersion;
  const checkEngineStatus = options.checkEngineStatus ?? engineStatus;
  const log = options.log;

  const steps: SetupPobStep[] = [];
  const warnings: string[] = [];
  const nextSteps: string[] = [];

  const initialEngine = await checkEngineStatus(env, fetch, { probe: false });
  const existingLuajit = findExistingLuajit(platform, homeDir, env, findCmd, exists);
  const existingVer = existingLuajit ? getLuajitVersion(existingLuajit, env) : null;

  const alreadyHttpReady = initialEngine.available && initialEngine.mode === "http";
  const alreadyLocalReady =
    initialEngine.available &&
    initialEngine.mode === "local" &&
    (!existingVer || existingVer.luauSyntax !== false);

  if (!force && (alreadyHttpReady || alreadyLocalReady)) {
    steps.push({
      id: "detect",
      label: "Detect existing PoB2 engine",
      status: "skipped",
      detail: `Already configured (${initialEngine.detail}). Use --force to update/reinstall.`,
    });
    return {
      status: "already_configured",
      dryRun,
      platform,
      pobDir,
      luajitPath: existingLuajit,
      luajitVersion: existingVer?.version ?? initialEngine.luajitVersion ?? null,
      steps,
      warnings,
      nextSteps,
      engine: initialEngine,
    };
  }

  let pobOk = false;
  let luajitOk = false;
  let luajitPath: string | null = existingLuajit;
  let luajitVersion: string | null = existingVer?.version ?? null;

  // ---- Step 1: Ensure PathOfBuilding-PoE2 checkout ----
  const resolvedExistingSrc = resolveSrc(pobDir);
  const hasGitDir = exists(join(pobDir, ".git"));
  const gitBin = findCmd("git", env);

  if (resolvedExistingSrc && !force && !hasGitDir) {
    pobOk = true;
    steps.push({
      id: "pob2-checkout",
      label: "PoB2 source checkout",
      status: "skipped",
      detail: `Valid PoB2 installation already found at ${resolvedExistingSrc}.`,
    });
  } else if (resolvedExistingSrc && !force && hasGitDir) {
    pobOk = true;
    steps.push({
      id: "pob2-checkout",
      label: "PoB2 source checkout",
      status: "skipped",
      detail: `Valid PoB2 checkout already exists at ${pobDir}.`,
    });
  } else if (hasGitDir) {
    const args = ["-C", pobDir, "pull", "--ff-only"];
    const cmdText = formatCmd("git", args);
    if (!gitBin) {
      if (dryRun) {
        steps.push({
          id: "pob2-checkout",
          label: "Update PoB2 checkout",
          command: cmdText,
          status: "planned",
          detail: `Would update existing PoB2 checkout at ${pobDir} (git not currently found on PATH).`,
        });
        warnings.push("`git` was not found on PATH; install git before running without --dry-run.");
      } else {
        steps.push({
          id: "pob2-checkout",
          label: "Update PoB2 checkout",
          command: cmdText,
          status: "failed",
          detail: "`git` was not found on PATH.",
        });
        nextSteps.push(`Install git, or manually pull/download ${POB2_REPO_URL} into ${pobDir}.`);
      }
    } else if (dryRun) {
      steps.push({
        id: "pob2-checkout",
        label: "Update PoB2 checkout",
        command: cmdText,
        status: "planned",
        detail: `Would fast-forward ${pobDir} from ${POB2_REPO_URL}.`,
      });
    } else {
      log?.(`Updating PathOfBuilding-PoE2 in ${pobDir}...`);
      const res = runner(gitBin, args, { env });
      if (res.ok) {
        pobOk = true;
        steps.push({
          id: "pob2-checkout",
          label: "Update PoB2 checkout",
          command: cmdText,
          status: "ok",
          detail: `Updated ${pobDir}.`,
        });
      } else {
        steps.push({
          id: "pob2-checkout",
          label: "Update PoB2 checkout",
          command: cmdText,
          status: "failed",
          detail: summarizeFailure(res),
        });
        nextSteps.push(`Check your git state or re-clone ${POB2_REPO_URL} into ${pobDir}.`);
      }
    }
  } else {
    const args = ["clone", "--depth", "1", POB2_REPO_URL, pobDir];
    const cmdText = formatCmd("git", args);
    if (!gitBin) {
      if (dryRun) {
        steps.push({
          id: "pob2-checkout",
          label: "Clone PathOfBuilding-PoE2",
          command: cmdText,
          status: "planned",
          detail: `Would clone ${POB2_REPO_URL} into ${pobDir} (git not currently found on PATH).`,
        });
        warnings.push("`git` was not found on PATH; install git before running without --dry-run.");
      } else {
        steps.push({
          id: "pob2-checkout",
          label: "Clone PathOfBuilding-PoE2",
          command: cmdText,
          status: "failed",
          detail: "`git` was not found on PATH. Install git to clone PathOfBuilding-PoE2 automatically.",
        });
        nextSteps.push(
          `Install git and re-run \`exile-mcp setup-pob\`, or download ${POB2_REPO_URL} and extract it to ${pobDir}.`,
        );
      }
    } else if (dryRun) {
      steps.push({
        id: "pob2-checkout",
        label: "Clone PathOfBuilding-PoE2",
        command: cmdText,
        status: "planned",
        detail: `Would clone ${POB2_REPO_URL} into ${pobDir}.`,
      });
    } else {
      log?.(`Cloning PathOfBuilding-PoE2 into ${pobDir}...`);
      const res = runner(gitBin, args, { env });
      if (res.ok) {
        pobOk = true;
        steps.push({
          id: "pob2-checkout",
          label: "Clone PathOfBuilding-PoE2",
          command: cmdText,
          status: "ok",
          detail: `Cloned ${POB2_REPO_URL} into ${pobDir}.`,
        });
      } else {
        steps.push({
          id: "pob2-checkout",
          label: "Clone PathOfBuilding-PoE2",
          command: cmdText,
          status: "failed",
          detail: summarizeFailure(res),
        });
        nextSteps.push(`Verify network access and clone manually: ${cmdText}`);
      }
    }
  }

  // ---- Step 2: Ensure compatible LuaJIT (>= LUAJIT_LUAU_MIN_VERSION) ----
  const luajitAlreadyGood = Boolean(existingLuajit && existingVer?.luauSyntax === true && !force);
  const luajitTooOld = Boolean(existingLuajit && existingVer?.luauSyntax === false);

  if (luajitAlreadyGood) {
    luajitOk = true;
    steps.push({
      id: "luajit-install",
      label: "LuaJIT runtime",
      status: "skipped",
      detail: `Compatible LuaJIT ${existingVer?.version ?? ""} already found at ${existingLuajit}.`,
    });
  } else if (platform === "win32") {
    const scoopBin = findCmd("scoop", env) ?? findCmd("scoop.cmd", env);
    const subCmd = luajitTooOld ? "update" : "install";
    const args = [subCmd, "luajit"];
    const cmdText = formatCmd("scoop", args);
    if (!scoopBin) {
      if (dryRun) {
        steps.push({
          id: "luajit-install",
          label: `${subCmd === "update" ? "Update" : "Install"} LuaJIT via Scoop`,
          command: cmdText,
          status: "planned",
          detail: `Would run \`${cmdText}\` (Scoop is not currently on PATH).`,
        });
        warnings.push(scoopInstallHint());
      } else {
        steps.push({
          id: "luajit-install",
          label: `${subCmd === "update" ? "Update" : "Install"} LuaJIT via Scoop`,
          command: cmdText,
          status: "failed",
          detail: "Scoop package manager was not found on PATH.",
        });
        nextSteps.push(scoopInstallHint());
      }
    } else if (dryRun) {
      steps.push({
        id: "luajit-install",
        label: `${subCmd === "update" ? "Update" : "Install"} LuaJIT via Scoop`,
        command: cmdText,
        status: "planned",
        detail: `Would ${subCmd} LuaJIT >= ${LUAJIT_LUAU_MIN_VERSION} (${LUAJIT_LUAU_DATE}) via Scoop.`,
      });
    } else {
      log?.(`${subCmd === "update" ? "Updating" : "Installing"} LuaJIT via Scoop...`);
      const res = runner(scoopBin, args, { env });
      if (res.ok) {
        luajitOk = true;
        luajitPath = findExistingLuajit(platform, homeDir, env, findCmd, exists) ?? join(homeDir, "scoop", "shims", "luajit.exe");
        luajitVersion = getLuajitVersion(luajitPath, env)?.version ?? null;
        steps.push({
          id: "luajit-install",
          label: `${subCmd === "update" ? "Update" : "Install"} LuaJIT via Scoop`,
          command: cmdText,
          status: "ok",
          detail: `Installed LuaJIT via Scoop${luajitVersion ? ` (${luajitVersion})` : ""}.`,
        });
      } else {
        steps.push({
          id: "luajit-install",
          label: `${subCmd === "update" ? "Update" : "Install"} LuaJIT via Scoop`,
          command: cmdText,
          status: "failed",
          detail: summarizeFailure(res),
        });
        nextSteps.push(`Run manually in PowerShell: ${cmdText}`);
      }
    }
  } else if (platform === "darwin") {
    const brewBin = findCmd("brew", env);
    const brewArgs = ["install", "luajit", "luarocks"];
    const brewCmdText = formatCmd("brew", brewArgs);
    const luarocksArgs = ["install", "luautf8"];
    const luarocksCmdText = formatCmd("luarocks", luarocksArgs);

    if (!brewBin) {
      if (dryRun) {
        steps.push({
          id: "luajit-install",
          label: "Install LuaJIT & luarocks via Homebrew",
          command: brewCmdText,
          status: "planned",
          detail: `Would run \`${brewCmdText}\` (Homebrew not currently on PATH).`,
        });
        steps.push({
          id: "luautf8-install",
          label: "Install luautf8 via luarocks",
          command: luarocksCmdText,
          status: "planned",
          detail: "Would install lua-utf8 required by PoB2 0.27+.",
        });
        warnings.push(homebrewInstallHint());
      } else {
        steps.push({
          id: "luajit-install",
          label: "Install LuaJIT & luarocks via Homebrew",
          command: brewCmdText,
          status: "failed",
          detail: "Homebrew (`brew`) was not found on PATH.",
        });
        nextSteps.push(homebrewInstallHint());
      }
    } else if (dryRun) {
      steps.push({
        id: "luajit-install",
        label: "Install LuaJIT & luarocks via Homebrew",
        command: brewCmdText,
        status: "planned",
        detail: `Would install/update LuaJIT >= ${LUAJIT_LUAU_MIN_VERSION} and luarocks.`,
      });
      steps.push({
        id: "luautf8-install",
        label: "Install luautf8 via luarocks",
        command: luarocksCmdText,
        status: "planned",
        detail: "Would install lua-utf8 required by PoB2 0.27+.",
      });
    } else {
      log?.("Installing LuaJIT and luarocks via Homebrew...");
      const brewRes = runner(brewBin, brewArgs, { env });
      if (brewRes.ok) {
        luajitOk = true;
        luajitPath = findExistingLuajit(platform, homeDir, env, findCmd, exists);
        luajitVersion = luajitPath ? (getLuajitVersion(luajitPath, env)?.version ?? null) : null;
        steps.push({
          id: "luajit-install",
          label: "Install LuaJIT & luarocks via Homebrew",
          command: brewCmdText,
          status: "ok",
          detail: `Installed LuaJIT & luarocks via Homebrew${luajitVersion ? ` (${luajitVersion})` : ""}.`,
        });

        const luarocksBin = findCmd("luarocks", env);
        if (!luarocksBin) {
          warnings.push("`luarocks` was not found on PATH after brew install; run `luarocks install luautf8`.");
          steps.push({
            id: "luautf8-install",
            label: "Install luautf8 via luarocks",
            command: luarocksCmdText,
            status: "failed",
            detail: "`luarocks` not found on PATH.",
          });
          nextSteps.push("Install luautf8 manually: luarocks install luautf8");
        } else {
          log?.("Installing luautf8 via luarocks...");
          const lrRes = runner(luarocksBin, luarocksArgs, { env });
          if (lrRes.ok) {
            steps.push({
              id: "luautf8-install",
              label: "Install luautf8 via luarocks",
              command: luarocksCmdText,
              status: "ok",
              detail: "Installed luautf8.",
            });
          } else {
            warnings.push(`luautf8 install failed (${summarizeFailure(lrRes)}). PoB2 0.27+ requires lua-utf8.`);
            steps.push({
              id: "luautf8-install",
              label: "Install luautf8 via luarocks",
              command: luarocksCmdText,
              status: "failed",
              detail: summarizeFailure(lrRes),
            });
            nextSteps.push("Install luautf8 manually: luarocks install luautf8");
          }
        }
      } else {
        steps.push({
          id: "luajit-install",
          label: "Install LuaJIT & luarocks via Homebrew",
          command: brewCmdText,
          status: "failed",
          detail: summarizeFailure(brewRes),
        });
        nextSteps.push(`Run manually: ${brewCmdText} && ${luarocksCmdText}`);
      }
    }
  } else {
    // Linux / other POSIX: build LuaJIT from source into ~/.exile-mcp/luajit-src and install to ~/.local/bin/luajit (no sudo).
    const luajitSrcDir = join(homeDir, ".exile-mcp", "luajit-src");
    const localBinDir = join(homeDir, ".local", "bin");
    const targetBin = join(localBinDir, "luajit");
    const hasLuajitGit = exists(join(luajitSrcDir, ".git"));
    const cloneOrPullArgs = hasLuajitGit
      ? ["-C", luajitSrcDir, "pull", "--ff-only"]
      : ["clone", "--depth", "1", LUAJIT_REPO_URL, luajitSrcDir];
    const cloneCmdText = formatCmd("git", cloneOrPullArgs);
    const makeArgs = ["-C", luajitSrcDir, "-j4"];
    const makeCmdText = formatCmd("make", makeArgs);
    const makeBin = findCmd("make", env);

    if (dryRun) {
      steps.push({
        id: "luajit-src",
        label: hasLuajitGit ? "Update LuaJIT source" : "Clone LuaJIT source",
        command: cloneCmdText,
        status: "planned",
        detail: `Would fetch LuaJIT v2.1 (>= ${LUAJIT_LUAU_MIN_VERSION}) into ${luajitSrcDir}.`,
      });
      steps.push({
        id: "luajit-build",
        label: "Build LuaJIT from source (no sudo)",
        command: makeCmdText,
        status: "planned",
        detail: `Would compile LuaJIT and install binary to ${targetBin}.`,
      });
      if (!gitBin) warnings.push("`git` was not found on PATH; install git before running without --dry-run.");
      if (!makeBin) warnings.push("`make` was not found on PATH; install build tools (make + gcc/cc) before running without --dry-run.");
      warnings.push("Ensure `luautf8` is installed for PoB2 0.27+ (e.g., `luarocks install --local luautf8` or distro `luarocks`).");
    } else if (!gitBin || !makeBin) {
      const missing = [!gitBin ? "git" : "", !makeBin ? "make" : ""].filter(Boolean).join(" and ");
      steps.push({
        id: "luajit-build",
        label: "Build LuaJIT from source (no sudo)",
        command: `${cloneCmdText} && ${makeCmdText}`,
        status: "failed",
        detail: `Missing required build tool(s): ${missing}.`,
      });
      nextSteps.push(
        `Install ${missing} (and a C compiler like gcc), then re-run \`exile-mcp setup-pob\`. Also install luautf8 via \`luarocks install --local luautf8\`.`,
      );
    } else {
      log?.(`${hasLuajitGit ? "Updating" : "Cloning"} LuaJIT source in ${luajitSrcDir}...`);
      const srcRes = runner(gitBin, cloneOrPullArgs, { env });
      if (!srcRes.ok) {
        steps.push({
          id: "luajit-src",
          label: hasLuajitGit ? "Update LuaJIT source" : "Clone LuaJIT source",
          command: cloneCmdText,
          status: "failed",
          detail: summarizeFailure(srcRes),
        });
        nextSteps.push(`Clone LuaJIT manually: ${cloneCmdText}`);
      } else {
        steps.push({
          id: "luajit-src",
          label: hasLuajitGit ? "Update LuaJIT source" : "Clone LuaJIT source",
          command: cloneCmdText,
          status: "ok",
          detail: `Prepared LuaJIT source at ${luajitSrcDir}.`,
        });

        log?.(`Building LuaJIT in ${luajitSrcDir}...`);
        const buildRes = runner(makeBin, makeArgs, { env });
        if (!buildRes.ok) {
          steps.push({
            id: "luajit-build",
            label: "Build LuaJIT from source (no sudo)",
            command: makeCmdText,
            status: "failed",
            detail: summarizeFailure(buildRes),
          });
          nextSteps.push(`Fix build error and re-run \`${makeCmdText}\`, then copy ${join(luajitSrcDir, "src", "luajit")} to ${targetBin}.`);
        } else {
          try {
            mkdir(localBinDir);
            copyFile(join(luajitSrcDir, "src", "luajit"), targetBin);
            chmod(targetBin, 0o755);
            luajitOk = true;
            luajitPath = targetBin;
            luajitVersion = getLuajitVersion(targetBin, env)?.version ?? null;
            steps.push({
              id: "luajit-build",
              label: "Build LuaJIT from source (no sudo)",
              command: `${makeCmdText} && cp ${join(luajitSrcDir, "src", "luajit")} ${targetBin}`,
              status: "ok",
              detail: `Installed LuaJIT to ${targetBin}${luajitVersion ? ` (${luajitVersion})` : ""}.`,
            });
            warnings.push(
              "PoB2 0.27+ requires `luautf8`. If PoB2 fails to start with a missing `lua-utf8` module, run `luarocks install --local luautf8` (or `sudo apt-get install -y luarocks && sudo luarocks install luautf8`).",
            );
          } catch (err) {
            steps.push({
              id: "luajit-build",
              label: "Install built LuaJIT binary",
              command: `cp ${join(luajitSrcDir, "src", "luajit")} ${targetBin}`,
              status: "failed",
              detail: err instanceof Error ? err.message : String(err),
            });
            nextSteps.push(`Copy ${join(luajitSrcDir, "src", "luajit")} to ${targetBin} and chmod +x it.`);
          }
        }
      }
    }
  }

  if (dryRun) {
    return {
      status: "dry_run",
      dryRun: true,
      platform,
      pobDir,
      luajitPath,
      luajitVersion,
      steps,
      warnings,
      nextSteps,
      engine: initialEngine,
    };
  }

  // ---- Step 3: Verify via engineStatus() ----
  const verifyEnv: Record<string, string | undefined> = { ...env };
  if (pobDir !== defaultPobDir && !verifyEnv.EXILE_MCP_POB_SRC) {
    verifyEnv.EXILE_MCP_POB_SRC = pobDir;
    nextSteps.push(`Custom --dir used: set EXILE_MCP_POB_SRC="${pobDir}" in your shell or MCP client env.`);
  }
  if (luajitPath && !verifyEnv.LUAJIT && luajitPath !== join(homeDir, ".local", "bin", "luajit")) {
    // Only suggest LUAJIT if it wouldn't already be auto-detected
    const onPath = findCmd("luajit", verifyEnv);
    if (!onPath && !luajitPath.includes(join("scoop", "shims")) && !luajitPath.includes(join(".local", "bin"))) {
      verifyEnv.LUAJIT = luajitPath;
    }
  }
  const finalEngine = await checkEngineStatus(verifyEnv, fetch, { probe: false });
  if (finalEngine.luajitVersion) luajitVersion = finalEngine.luajitVersion;

  const anyFailed = steps.some((s) => s.status === "failed");
  const status: SetupPobOverallStatus =
    finalEngine.available && !anyFailed
      ? "configured"
      : pobOk || luajitOk || finalEngine.available
        ? "partial"
        : "failed";

  if (!finalEngine.available && finalEngine.hint && nextSteps.length === 0) {
    nextSteps.push(finalEngine.hint);
  }

  return {
    status,
    dryRun: false,
    platform,
    pobDir,
    luajitPath,
    luajitVersion,
    steps,
    warnings,
    nextSteps,
    engine: finalEngine,
  };
}

export function formatSetupPobResult(res: SetupPobResult): string[] {
  const lines: string[] = [];
  const header =
    res.status === "already_configured"
      ? `PoB2 + LuaJIT already configured (${res.engine.detail})`
      : res.status === "dry_run"
        ? `PoB2 + LuaJIT setup dry-run (${res.platform})`
        : res.status === "configured"
          ? `PoB2 + LuaJIT setup complete (${res.platform})`
          : res.status === "partial"
            ? `PoB2 + LuaJIT setup partially completed (${res.platform})`
            : `PoB2 + LuaJIT setup failed (${res.platform})`;
  lines.push(header);
  lines.push(`  PoB2 dir: ${res.pobDir}`);
  if (res.luajitPath) {
    lines.push(`  LuaJIT:   ${res.luajitPath}${res.luajitVersion ? ` (${res.luajitVersion})` : ""}`);
  }
  for (const step of res.steps) {
    const tag =
      step.status === "ok"
        ? "[ok]"
        : step.status === "skipped"
          ? "[skip]"
          : step.status === "planned"
            ? "[plan]"
            : "[fail]";
    lines.push(`  ${tag} ${step.label}: ${step.detail}`);
    if (step.command && step.status === "planned") {
      lines.push(`         $ ${step.command}`);
    }
  }
  if (res.warnings.length > 0) {
    lines.push("  Warnings:");
    for (const w of res.warnings) lines.push(`    - ${w}`);
  }
  if (res.nextSteps.length > 0) {
    lines.push("  Next steps:");
    for (const n of res.nextSteps) lines.push(`    - ${n}`);
  }
  if (!res.dryRun) {
    lines.push(`  Engine status: ${res.engine.available ? `READY (${res.engine.detail})` : `NOT READY (${res.engine.detail})`}`);
  }
  return lines;
}
