import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export const KEYRING_SERVICE = "exile-mcp";
export const KEYRING_ACCOUNT = "poesessid";
export const POESESSID_ENV_VAR = "EXILE_MCP_POESESSID";
export const POESESSID_REDACTED = "****";

const POESESSID_VALID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const COMMAND_TIMEOUT_MS = 10_000;

export type KeyringBackendName =
  | "env"
  | "windows-dpapi"
  | "macos-keychain"
  | "linux-secret-tool"
  | "unsupported";

export type PoesessidSource = "env" | "keyring" | "none";

export interface KeyringExecInput {
  command: string;
  args: string[];
  input?: string;
  env?: NodeJS.ProcessEnv;
}

export interface KeyringExecResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: Error;
}

export type KeyringExecFn = (req: KeyringExecInput) => KeyringExecResult;

export interface KeyringOptions {
  /** Override OS platform (`process.platform`) for deterministic testing. */
  platform?: NodeJS.Platform;
  /** Override environment variables (`process.env`) for deterministic testing. */
  env?: NodeJS.ProcessEnv;
  /** Override command runner (`spawnSync`) so tests never touch the host OS credential store. */
  exec?: KeyringExecFn;
  /** Override Windows DPAPI file path (`%LOCALAPPDATA%\exile-mcp\poesessid.dpapi`). */
  dpapiPath?: string;
}

export interface StorePoesessidResult {
  stored: true;
  backend: KeyringBackendName;
  service: string;
  account: string;
}

export interface DeletePoesessidResult {
  deleted: boolean;
  backend: KeyringBackendName;
}

export interface PoesessidStatus {
  configured: boolean;
  source: PoesessidSource;
  backend: KeyringBackendName;
  redacted: string | null;
}

function isVitestEnv(env: NodeJS.ProcessEnv): boolean {
  const v = env.VITEST ?? process.env.VITEST;
  return Boolean(v && v !== "0" && v !== "false");
}

function getOsBackendName(platform: NodeJS.Platform): KeyringBackendName {
  if (platform === "win32") return "windows-dpapi";
  if (platform === "darwin") return "macos-keychain";
  if (platform === "linux") return "linux-secret-tool";
  return "unsupported";
}

function normalizePoesessid(raw: string | undefined): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^POESESSID=/i, "");
  if (!cleaned) return null;
  return POESESSID_VALID_RE.test(cleaned) ? cleaned : null;
}

function validatePoesessidOrThrow(raw: string): string {
  const normalized = normalizePoesessid(raw);
  if (!normalized) {
    throw new Error(
      "Invalid POESESSID format: expected 8-128 alphanumeric, underscore, or hyphen characters (value redacted).",
    );
  }
  return normalized;
}

function redactSecret(text: string, secret?: string): string {
  let out = text;
  if (secret && secret.length > 0) {
    out = out.split(secret).join(POESESSID_REDACTED);
  }
  // Also redact any accidental POESESSID=<token> pattern in stderr
  out = out.replace(/POESESSID=[A-Za-z0-9_-]+/gi, `POESESSID=${POESESSID_REDACTED}`);
  return out;
}

function buildWinPowerShellEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  // Windows PowerShell 5.1 (powershell.exe) fails to autoload Microsoft.PowerShell.Security
  // when launched from PowerShell 7 (pwsh.exe) with pwsh's inherited PSModulePath.
  const clean: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (/^psmodulepath$/i.test(k)) continue;
    clean[k] = v;
  }
  return clean;
}

function defaultExec(req: KeyringExecInput): KeyringExecResult {
  const res = spawnSync(req.command, req.args, {
    input: req.input,
    encoding: "utf8",
    env: req.env ?? process.env,
    timeout: COMMAND_TIMEOUT_MS,
    windowsHide: true,
    shell: false,
  });
  return {
    status: res.status,
    stdout: typeof res.stdout === "string" ? res.stdout : "",
    stderr: typeof res.stderr === "string" ? res.stderr : "",
    ...(res.error ? { error: res.error } : {}),
  };
}

function resolveDpapiPath(env: NodeJS.ProcessEnv, explicitPath?: string): string {
  if (explicitPath && explicitPath.trim()) {
    return explicitPath.trim();
  }
  const localAppData = env.LOCALAPPDATA?.trim() || join(homedir(), "AppData", "Local");
  return join(localAppData, "exile-mcp", "poesessid.dpapi");
}

function isCommandNotFound(res: KeyringExecResult): boolean {
  const errCode = (res.error as NodeJS.ErrnoException | undefined)?.code;
  if (errCode === "ENOENT") return true;
  if (res.status === 127) return true;
  return /\b(?:enoent|not found|command not found|not recognized)\b/i.test(res.stderr);
}

function formatLinuxSecretToolError(res: KeyringExecResult, secret?: string): Error {
  if (isCommandNotFound(res)) {
    return new Error(
      `Linux OS keyring requires 'secret-tool' (libsecret). Install it (e.g. 'sudo apt install libsecret-tools' or 'sudo dnf install libsecret') or set ${POESESSID_ENV_VAR} in your environment.`,
    );
  }
  const cleanStderr = redactSecret(res.stderr.trim() || res.error?.message || "unknown error", secret);
  if (/dbus|secret service|autolaunch|unlocked|collection/i.test(cleanStderr)) {
    return new Error(
      `Linux secret-tool failed (${cleanStderr}). Ensure a D-Bus Secret Service keyring is unlocked or set ${POESESSID_ENV_VAR} in your environment.`,
    );
  }
  return new Error(`Linux secret-tool failed (exit ${res.status ?? "unknown"}): ${cleanStderr}`);
}

const WIN_STORE_PS = [
  "$ErrorActionPreference = 'Stop'",
  "$secret = [Console]::In.ReadLine()",
  "if ([string]::IsNullOrEmpty($secret)) { exit 2 }",
  "$sec = ConvertTo-SecureString -String $secret -AsPlainText -Force",
  "$enc = ConvertFrom-SecureString -SecureString $sec",
  "$p = $env:EXILE_MCP_KEYRING_PATH",
  "$d = Split-Path -Parent $p",
  "if ($d -and -not (Test-Path -LiteralPath $d)) { New-Item -ItemType Directory -Path $d -Force | Out-Null }",
  "[System.IO.File]::WriteAllText($p, $enc, [System.Text.UTF8Encoding]::new($false))",
].join("; ");

const WIN_LOAD_PS = [
  "$ErrorActionPreference = 'Stop'",
  "$p = $env:EXILE_MCP_KEYRING_PATH",
  "if (-not (Test-Path -LiteralPath $p)) { exit 3 }",
  "$enc = [System.IO.File]::ReadAllText($p).Trim()",
  "if ([string]::IsNullOrEmpty($enc)) { exit 3 }",
  "$sec = ConvertTo-SecureString -String $enc",
  "[Console]::Out.Write((New-Object System.Net.NetworkCredential([string]::Empty, $sec)).Password)",
].join("; ");

const WIN_DELETE_PS = [
  "$ErrorActionPreference = 'Stop'",
  "$p = $env:EXILE_MCP_KEYRING_PATH",
  "if (-not (Test-Path -LiteralPath $p)) { exit 3 }",
  "Remove-Item -LiteralPath $p -Force",
].join("; ");

/**
 * Stores `POESESSID` in the host OS credential store without ever passing the secret in CLI args
 * or writing plaintext to disk.
 */
export function storePoesessid(value: string, opts?: KeyringOptions): StorePoesessidResult {
  const secret = validatePoesessidOrThrow(value);
  const platform = opts?.platform ?? process.platform;
  const env = opts?.env ?? process.env;
  const exec = opts?.exec ?? defaultExec;
  const backend = getOsBackendName(platform);

  if (!opts?.exec && !opts?.dpapiPath && isVitestEnv(env)) {
    throw new Error("Refusing to write to host OS keyring during Vitest without mocked exec or explicit dpapiPath.");
  }

  const execEnv = opts?.exec
    ? env
    : platform === "win32"
      ? buildWinPowerShellEnv({ ...process.env, ...env })
      : { ...process.env, ...env };

  if (platform === "win32") {
    const dpapiPath = resolveDpapiPath(env, opts?.dpapiPath);
    if (!opts?.exec) {
      mkdirSync(dirname(dpapiPath), { recursive: true });
    }
    const res = exec({
      command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", WIN_STORE_PS],
      input: `${secret}\n`,
      env: { ...execEnv, EXILE_MCP_KEYRING_PATH: dpapiPath },
    });
    if (res.error || res.status !== 0) {
      const detail = redactSecret(res.stderr.trim() || res.error?.message || `exit ${res.status}`, secret);
      throw new Error(`Failed to store POESESSID in Windows DPAPI store: ${detail}`);
    }
    return { stored: true, backend, service: KEYRING_SERVICE, account: KEYRING_ACCOUNT };
  }

  if (platform === "darwin") {
    // Use `security -i` so the secret is sent over stdin and never appears in `ps` / CLI args.
    const res = exec({
      command: "security",
      args: ["-i"],
      input: `add-generic-password -a ${KEYRING_ACCOUNT} -s ${KEYRING_SERVICE} -U -w ${secret}\n`,
      env,
    });
    if (res.error || res.status !== 0) {
      const detail = redactSecret(res.stderr.trim() || res.error?.message || `exit ${res.status}`, secret);
      throw new Error(`Failed to store POESESSID in macOS Keychain: ${detail}`);
    }
    return { stored: true, backend, service: KEYRING_SERVICE, account: KEYRING_ACCOUNT };
  }

  if (platform === "linux") {
    const res = exec({
      command: "secret-tool",
      args: ["store", "--label=exile-mcp POESESSID", "service", KEYRING_SERVICE, "account", KEYRING_ACCOUNT],
      input: `${secret}\n`,
      env,
    });
    if (res.error || res.status !== 0) {
      throw formatLinuxSecretToolError(res, secret);
    }
    return { stored: true, backend, service: KEYRING_SERVICE, account: KEYRING_ACCOUNT };
  }

  throw new Error(
    `Unsupported platform "${platform}" for OS keyring storage. Set ${POESESSID_ENV_VAR} in your environment instead.`,
  );
}

function loadFromOsKeyring(opts?: KeyringOptions): string | null {
  const platform = opts?.platform ?? process.platform;
  const env = opts?.env ?? process.env;
  const exec = opts?.exec ?? defaultExec;

  if (!opts?.exec && !opts?.dpapiPath && isVitestEnv(env)) {
    return null;
  }

  const execEnv = opts?.exec
    ? env
    : platform === "win32"
      ? buildWinPowerShellEnv({ ...process.env, ...env })
      : { ...process.env, ...env };

  if (platform === "win32") {
    const dpapiPath = resolveDpapiPath(env, opts?.dpapiPath);
    if (!opts?.exec && !existsSync(dpapiPath)) {
      return null;
    }
    const res = exec({
      command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", WIN_LOAD_PS],
      env: { ...execEnv, EXILE_MCP_KEYRING_PATH: dpapiPath },
    });
    if (res.status === 3 || isCommandNotFound(res)) return null;
    if (res.error || res.status !== 0) return null;
    return normalizePoesessid(res.stdout);
  }

  if (platform === "darwin") {
    const res = exec({
      command: "security",
      args: ["find-generic-password", "-a", KEYRING_ACCOUNT, "-s", KEYRING_SERVICE, "-w"],
      env,
    });
    if (res.error || res.status !== 0) return null;
    return normalizePoesessid(res.stdout);
  }

  if (platform === "linux") {
    const res = exec({
      command: "secret-tool",
      args: ["lookup", "service", KEYRING_SERVICE, "account", KEYRING_ACCOUNT],
      env,
    });
    if (res.error || res.status !== 0) return null;
    return normalizePoesessid(res.stdout);
  }

  return null;
}

/**
 * Loads `POESESSID`, checking `EXILE_MCP_POESESSID` in `env` first and falling back to the OS keyring.
 * Returns `null` when not configured or invalid.
 */
export function loadPoesessid(opts?: KeyringOptions): string | null {
  const env = opts?.env ?? process.env;
  const rawEnv = env[POESESSID_ENV_VAR];
  if (typeof rawEnv === "string" && rawEnv.trim().length > 0) {
    return normalizePoesessid(rawEnv);
  }
  return loadFromOsKeyring(opts);
}

/**
 * Removes `POESESSID` from the host OS credential store (does not mutate process environment).
 */
export function deletePoesessid(opts?: KeyringOptions): DeletePoesessidResult {
  const platform = opts?.platform ?? process.platform;
  const env = opts?.env ?? process.env;
  const exec = opts?.exec ?? defaultExec;
  const backend = getOsBackendName(platform);

  if (!opts?.exec && !opts?.dpapiPath && isVitestEnv(env)) {
    return { deleted: false, backend };
  }

  const execEnv = opts?.exec ? env : { ...process.env, ...env };

  if (platform === "win32") {
    const dpapiPath = resolveDpapiPath(env, opts?.dpapiPath);
    if (!opts?.exec) {
      if (!existsSync(dpapiPath)) return { deleted: false, backend };
      unlinkSync(dpapiPath);
      return { deleted: true, backend };
    }
    const res = exec({
      command: "powershell.exe",
      args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", WIN_DELETE_PS],
      env: { ...execEnv, EXILE_MCP_KEYRING_PATH: dpapiPath },
    });
    if (res.status === 3) return { deleted: false, backend };
    if (res.error || res.status !== 0) {
      const detail = redactSecret(res.stderr.trim() || res.error?.message || `exit ${res.status}`);
      throw new Error(`Failed to delete POESESSID from Windows DPAPI store: ${detail}`);
    }
    return { deleted: true, backend };
  }

  if (platform === "darwin") {
    const res = exec({
      command: "security",
      args: ["delete-generic-password", "-a", KEYRING_ACCOUNT, "-s", KEYRING_SERVICE],
      env,
    });
    if (res.status === 44 || /could not be found|SecKeychainSearchCopyNext/i.test(res.stderr)) {
      return { deleted: false, backend };
    }
    if (res.error || res.status !== 0) {
      const detail = redactSecret(res.stderr.trim() || res.error?.message || `exit ${res.status}`);
      throw new Error(`Failed to delete POESESSID from macOS Keychain: ${detail}`);
    }
    return { deleted: true, backend };
  }

  if (platform === "linux") {
    const res = exec({
      command: "secret-tool",
      args: ["clear", "service", KEYRING_SERVICE, "account", KEYRING_ACCOUNT],
      env,
    });
    if (res.error || res.status !== 0) {
      if (!isCommandNotFound(res) && res.status === 1 && !res.stderr.trim()) {
        return { deleted: false, backend };
      }
      throw formatLinuxSecretToolError(res);
    }
    return { deleted: true, backend };
  }

  return { deleted: false, backend };
}

/**
 * Reports whether `POESESSID` is configured (and from which source) with the secret strictly redacted.
 */
export function getPoesessidStatus(opts?: KeyringOptions): PoesessidStatus {
  const platform = opts?.platform ?? process.platform;
  const env = opts?.env ?? process.env;
  const osBackend = getOsBackendName(platform);

  const rawEnv = env[POESESSID_ENV_VAR];
  if (typeof rawEnv === "string" && rawEnv.trim().length > 0) {
    if (normalizePoesessid(rawEnv)) {
      return {
        configured: true,
        source: "env",
        backend: "env",
        redacted: POESESSID_REDACTED,
      };
    }
    return {
      configured: false,
      source: "none",
      backend: osBackend,
      redacted: null,
    };
  }

  const fromKeyring = loadFromOsKeyring(opts);
  if (fromKeyring) {
    return {
      configured: true,
      source: "keyring",
      backend: osBackend,
      redacted: POESESSID_REDACTED,
    };
  }

  return {
    configured: false,
    source: "none",
    backend: osBackend,
    redacted: null,
  };
}
