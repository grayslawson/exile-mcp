import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs")>();
  return {
    ...actual,
    renameSync: vi.fn(actual.renameSync),
  };
});

import * as fsMod from "node:fs";
import {
  DEFAULT_ADVISORY_LOCK_STALE_MS,
  renameSyncWithRetry,
  safeUnlinkSync,
  withAdvisoryLockSync,
  writeFileAtomicSync,
} from "./atomicWrite.js";

let tempDir: string;
const actualRenameSync = fsMod.renameSync;

beforeEach(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "exile-mcp-atomic-write-"));
  const realFs = await vi.importActual<typeof import("node:fs")>("node:fs");
  vi.mocked(fsMod.renameSync).mockReset();
  vi.mocked(fsMod.renameSync).mockImplementation(realFs.renameSync);
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

describe("fs/atomicWrite", () => {
  it("atomically writes UTF-8 text and binary buffers without leaving temp files", () => {
    const textPath = join(tempDir, "sample.json");
    writeFileAtomicSync(textPath, '{"ok":true}\n');
    expect(readFileSync(textPath, "utf8")).toBe('{"ok":true}\n');

    writeFileAtomicSync(textPath, '{"ok":false}\n');
    expect(readFileSync(textPath, "utf8")).toBe('{"ok":false}\n');

    const binPath = join(tempDir, "blob.bin");
    const payload = new Uint8Array([0, 1, 2, 255, 42]);
    writeFileAtomicSync(binPath, payload);
    expect(new Uint8Array(readFileSync(binPath))).toEqual(payload);

    expect(readdirSync(tempDir).filter((n) => n.includes(".tmp."))).toEqual([]);
  });

  it("creates missing parent directories by default and respects mkdir: false", () => {
    const nested = join(tempDir, "a", "b", "c", "state.json");
    writeFileAtomicSync(nested, "hello");
    expect(existsSync(nested)).toBe(true);
    expect(readFileSync(nested, "utf8")).toBe("hello");

    const missingParent = join(tempDir, "does-not-exist", "file.txt");
    expect(() => writeFileAtomicSync(missingParent, "fail", { mkdir: false })).toThrow();
    expect(existsSync(missingParent)).toBe(false);
  });

  it("retries transient Windows rename errors (EPERM/EBUSY/EACCES) and succeeds", async () => {
    const realFs = await vi.importActual<typeof import("node:fs")>("node:fs");
    const codes = ["EPERM", "EBUSY", "EACCES"] as const;
    let calls = 0;

    vi.mocked(fsMod.renameSync).mockImplementation((from, to) => {
      calls++;
      if (calls <= codes.length) {
        const err = new Error(`Simulated ${codes[calls - 1]}`) as NodeJS.ErrnoException;
        err.code = codes[calls - 1];
        throw err;
      }
      realFs.renameSync(from, to);
    });

    const target = join(tempDir, "retried.txt");
    writeFileAtomicSync(target, "recovered", { retryDelaysMs: [1, 1, 1] });
    expect(calls).toBe(4);
    expect(readFileSync(target, "utf8")).toBe("recovered");
    expect(readdirSync(tempDir).filter((n) => n.includes(".tmp."))).toEqual([]);
  });

  it("cleans up temp file when rename fails permanently or with a non-retryable error", () => {
    vi.mocked(fsMod.renameSync).mockImplementation(() => {
      const err = new Error("Simulated EXDEV") as NodeJS.ErrnoException;
      err.code = "EXDEV";
      throw err;
    });

    const target = join(tempDir, "broken.txt");
    expect(() => writeFileAtomicSync(target, "payload", { retryDelaysMs: [1, 1] })).toThrow("EXDEV");
    expect(existsSync(target)).toBe(false);
    expect(readdirSync(tempDir).filter((n) => n.includes(".tmp."))).toEqual([]);
  });

  it("exposes renameSyncWithRetry and safeUnlinkSync helpers", () => {
    expect(typeof actualRenameSync).toBe("function");
    const src = join(tempDir, "src.txt");
    const dst = join(tempDir, "dst.txt");
    writeFileSync(src, "moved", "utf8");
    renameSyncWithRetry(src, dst, [1]);
    expect(existsSync(src)).toBe(false);
    expect(readFileSync(dst, "utf8")).toBe("moved");

    safeUnlinkSync(dst);
    expect(existsSync(dst)).toBe(false);
    expect(() => safeUnlinkSync(join(tempDir, "missing.txt"))).not.toThrow();
  });

  it("acquires and releases an O_EXCL advisory lockfile with token metadata", () => {
    const lockPath = join(tempDir, "nested", "state.lock");
    let sawLockFile = false;
    let parsedToken: unknown;

    const result = withAdvisoryLockSync(lockPath, () => {
      sawLockFile = existsSync(lockPath);
      const meta = JSON.parse(readFileSync(lockPath, "utf8")) as { pid: number; token: string };
      expect(meta.pid).toBe(process.pid);
      parsedToken = meta.token;
      return "done";
    });

    expect(result).toBe("done");
    expect(sawLockFile).toBe(true);
    expect(typeof parsedToken).toBe("string");
    expect(existsSync(lockPath)).toBe(false);
  });

  it("cleans up the lockfile even if the callback throws", () => {
    const lockPath = join(tempDir, "throw.lock");
    expect(() =>
      withAdvisoryLockSync(lockPath, () => {
        expect(existsSync(lockPath)).toBe(true);
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(existsSync(lockPath)).toBe(false);
  });

  it("preserves another holder's lockfile when lock is replaced inside callback", () => {
    const lockPath = join(tempDir, "replaced.lock");
    withAdvisoryLockSync(lockPath, () => {
      writeFileSync(
        lockPath,
        JSON.stringify({ pid: 99999, ts: Date.now(), token: "other-holder" }),
        "utf8",
      );
    });
    expect(existsSync(lockPath)).toBe(true);
    expect(readFileSync(lockPath, "utf8")).toContain("other-holder");
  });

  it("takes over a stale lockfile and releases the new lock afterward", () => {
    const lockPath = join(tempDir, "stale.lock");
    writeFileSync(
      lockPath,
      JSON.stringify({ pid: 12345, ts: Date.now() - DEFAULT_ADVISORY_LOCK_STALE_MS - 1_000, token: "stale" }),
      "utf8",
    );
    const oldTime = new Date(Date.now() - DEFAULT_ADVISORY_LOCK_STALE_MS - 5_000);
    utimesSync(lockPath, oldTime, oldTime);

    let observedToken = "";
    withAdvisoryLockSync(
      lockPath,
      () => {
        const meta = JSON.parse(readFileSync(lockPath, "utf8")) as { token: string };
        observedToken = meta.token;
      },
      { staleMs: DEFAULT_ADVISORY_LOCK_STALE_MS, maxWaitMs: 50 },
    );

    expect(observedToken).not.toBe("stale");
    expect(observedToken.length).toBeGreaterThan(0);
    expect(existsSync(lockPath)).toBe(false);
  });

  it("fails open when a fresh lock is held beyond maxWaitMs without deleting the holder's lock", () => {
    const lockPath = join(tempDir, "fresh.lock");
    writeFileSync(lockPath, JSON.stringify({ pid: 4242, ts: Date.now(), token: "active-holder" }), "utf8");

    const value = withAdvisoryLockSync(lockPath, () => "ran-fail-open", {
      staleMs: 60_000,
      maxWaitMs: 25,
    });

    expect(value).toBe("ran-fail-open");
    expect(existsSync(lockPath)).toBe(true);
    expect(readFileSync(lockPath, "utf8")).toContain("active-holder");
  });
});
