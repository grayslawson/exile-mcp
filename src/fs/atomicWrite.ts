import { randomBytes } from "node:crypto";
import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname } from "node:path";

/** Transient Windows error codes that warrant a short synchronous rename retry. */
export const WINDOWS_RENAME_RETRY_CODES: ReadonlySet<string> = new Set([
  "EPERM",
  "EBUSY",
  "EACCES",
]);

/** Default retry backoff delays (ms) for transient Windows rename failures. */
export const DEFAULT_RENAME_RETRY_DELAYS_MS: readonly number[] = [20, 50, 100];

/** Default age (ms) after which an advisory lockfile is considered stale and eligible for takeover. */
export const DEFAULT_ADVISORY_LOCK_STALE_MS = 5_000;

export interface AtomicWriteOptions {
  /** Text encoding when `data` is a string (default `"utf8"`). Ignored for binary buffers. */
  encoding?: BufferEncoding;
  /** Create missing parent directories recursively before writing (default `true`). */
  mkdir?: boolean;
  /** Override Windows transient rename retry backoff delays in ms (default `[20, 50, 100]`). */
  retryDelaysMs?: readonly number[];
}

export interface AdvisoryLockOptions {
  /** Age (ms) after which an advisory lockfile is considered stale and taken over (default 5000). */
  staleMs?: number;
  /** Maximum bounded wait (ms) before running fail-open (default 400). */
  maxWaitMs?: number;
  /** Clock provider for deterministic tests (default `Date.now`). */
  nowImpl?: () => number;
}

/** Non-busy synchronous sleep using `Atomics.wait`. Degrades to a no-op if unavailable. */
export function sleepSync(ms: number): void {
  if (ms <= 0) return;
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.trunc(ms));
  } catch {
    // Atomics.wait unavailable; fall through immediately.
  }
}

/** Best-effort synchronous unlink that swallows all errors. */
export function safeUnlinkSync(filePath: string): void {
  try {
    unlinkSync(filePath);
  } catch {
    // Best-effort cleanup; ignore ENOENT/permission races.
  }
}

/**
 * Renames `fromPath` to `toPath`, retrying briefly on transient Windows
 * `EPERM` / `EBUSY` / `EACCES` errors (e.g. antivirus or concurrent reader locks).
 */
export function renameSyncWithRetry(
  fromPath: string,
  toPath: string,
  retryDelaysMs: readonly number[] = DEFAULT_RENAME_RETRY_DELAYS_MS,
): void {
  let attempt = 0;
  for (;;) {
    try {
      renameSync(fromPath, toPath);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | null)?.code;
      if (!code || !WINDOWS_RENAME_RETRY_CODES.has(code) || attempt >= retryDelaysMs.length) {
        throw err;
      }
      sleepSync(retryDelaysMs[attempt]!);
      attempt++;
    }
  }
}

export function makeTempPath(targetPath: string): string {
  const nonce = randomBytes(4).toString("hex");
  return `${targetPath}.tmp.${process.pid}.${Date.now()}.${nonce}`;
}

/**
 * Atomically writes `data` to `targetPath` via a unique same-directory temp file
 * followed by a Windows-safe retried `renameSync`, cleaning up the temp file on any error.
 */
export function writeFileAtomicSync(
  targetPath: string,
  data: string | Uint8Array,
  opts: AtomicWriteOptions = {},
): void {
  if (opts.mkdir !== false) {
    mkdirSync(dirname(targetPath), { recursive: true });
  }
  const tmpPath = makeTempPath(targetPath);
  let committed = false;
  try {
    if (typeof data === "string") {
      writeFileSync(tmpPath, data, opts.encoding ?? "utf8");
    } else {
      writeFileSync(tmpPath, data);
    }
    renameSyncWithRetry(tmpPath, targetPath, opts.retryDelaysMs);
    committed = true;
  } finally {
    if (!committed) {
      safeUnlinkSync(tmpPath);
    }
  }
}

interface HeldAdvisoryLock {
  fd: number;
  token: string;
}

function writeLockMetadata(fd: number, nowMs: number, token: string): void {
  try {
    writeFileSync(fd, JSON.stringify({ pid: process.pid, ts: nowMs, token }), "utf8");
  } catch {
    // Ignore metadata write failure; the lockfile itself is still held.
  }
}

function tryAcquireLockSync(lockPath: string, staleMs: number, nowMs: number): HeldAdvisoryLock | null {
  const token = `${process.pid}:${nowMs}:${randomBytes(6).toString("hex")}`;
  try {
    mkdirSync(dirname(lockPath), { recursive: true });
    const fd = openSync(lockPath, "wx");
    writeLockMetadata(fd, nowMs, token);
    return { fd, token };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code !== "EEXIST") return null;
    try {
      const st = statSync(lockPath);
      if (nowMs - st.mtimeMs >= staleMs) {
        // Re-read and verify the lockfile did not change underneath us before unlinking,
        // preventing Process C from deleting Process B's newly acquired lock.
        let beforeRaw = "";
        try {
          beforeRaw = readFileSync(lockPath, "utf8");
        } catch {
          return null;
        }
        const stConfirm = statSync(lockPath);
        if (stConfirm.mtimeMs !== st.mtimeMs || stConfirm.size !== st.size) {
          return null;
        }
        let afterRaw = "";
        try {
          afterRaw = readFileSync(lockPath, "utf8");
        } catch {
          return null;
        }
        if (afterRaw !== beforeRaw) {
          return null;
        }
        safeUnlinkSync(lockPath);
        const fd = openSync(lockPath, "wx");
        writeLockMetadata(fd, nowMs, token);
        return { fd, token };
      }
    } catch {
      // Lost race with another process; caller will retry or proceed fail-open.
    }
    return null;
  }
}

function releaseLockSync(lockPath: string, held: HeldAdvisoryLock | null): void {
  if (!held) return;
  try {
    closeSync(held.fd);
  } catch {
    // ignore
  }
  try {
    const raw = readFileSync(lockPath, "utf8");
    const parsed = JSON.parse(raw) as { token?: unknown } | null;
    if (parsed && typeof parsed === "object" && parsed.token === held.token) {
      safeUnlinkSync(lockPath);
    } else if (!parsed || parsed.token === undefined) {
      // Metadata write may have failed; best-effort cleanup only if empty.
      if (raw.trim() === "") safeUnlinkSync(lockPath);
    }
  } catch {
    // Lockfile already gone or taken over by another process; do not unlink blindly.
  }
}

/**
 * Runs a synchronous callback under an `O_EXCL` advisory lockfile with stale takeover
 * (default 5 seconds). Fail-open: if the lock cannot be acquired within a brief bounded spin,
 * runs `fn` directly so disk contention never deadlocks the server.
 */
export function withAdvisoryLockSync<T>(
  lockPath: string,
  fn: () => T,
  opts: AdvisoryLockOptions = {},
): T {
  const staleMs = opts.staleMs ?? DEFAULT_ADVISORY_LOCK_STALE_MS;
  const maxWaitMs = opts.maxWaitMs ?? 400;
  const nowImpl = opts.nowImpl ?? Date.now;
  const deadline = Date.now() + Math.max(0, maxWaitMs);

  let held: HeldAdvisoryLock | null = tryAcquireLockSync(lockPath, staleMs, nowImpl());
  while (held === null && Date.now() < deadline) {
    sleepSync(5);
    held = tryAcquireLockSync(lockPath, staleMs, nowImpl());
  }

  try {
    return fn();
  } finally {
    releaseLockSync(lockPath, held);
  }
}
