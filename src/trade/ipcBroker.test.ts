import { mkdtempSync, renameSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { queryIpcStatus, startTrade2IpcBroker, stopTrade2IpcBroker } from "./ipcBroker.js";

function makeTempDir(): string {
  return mkdtempSync(join(tmpdir(), "exile-mcp-ipc-test-"));
}

async function canBindUnixSocket(dir: string): Promise<boolean> {
  const probePath = join(dir, "probe.sock");
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once("error", () => {
      try {
        if (existsSync(probePath)) unlinkSync(probePath);
      } catch {
        // ignore
      }
      resolve(false);
    });
    srv.once("listening", () => {
      srv.close(() => {
        try {
          if (existsSync(probePath)) unlinkSync(probePath);
        } catch {
          // ignore
        }
        resolve(true);
      });
    });
    srv.listen(probePath);
  });
}

describe("Trade2 IPC broker Unix socket ownership", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = makeTempDir();
  });

  afterEach(async () => {
    await stopTrade2IpcBroker();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it("refuses to hijack or unlink a live broker's Unix socket", async () => {
    const supported = await canBindUnixSocket(tempDir);
    if (!supported) return;

    const socketPath = join(tempDir, "live.sock");
    // Simulate another live process listening on socketPath.
    const liveServer = createServer((sock) => {
      sock.on("data", () => {
        sock.write(`${JSON.stringify({ id: 1, ok: true, policies: {} })}\n`);
      });
    });
    await new Promise<void>((resolve, reject) => {
      liveServer.once("error", reject);
      liveServer.listen(socketPath, () => resolve());
    });

    try {
      const challenger = await startTrade2IpcBroker({ socketPath });
      expect(challenger).toBeNull();
      expect(existsSync(socketPath)).toBe(true);

      // The original live listener must still accept connections cleanly.
      const status = await queryIpcStatus({ socketPath });
      expect(status?.ok).toBe(true);
    } finally {
      await new Promise<void>((resolve) => liveServer.close(() => resolve()));
    }
  });

  it("recovers from a stale Unix socket file and unlinks only on matching dev/ino in close()", async () => {
    const supported = await canBindUnixSocket(tempDir);
    if (!supported) return;

    const socketPath = join(tempDir, "stale.sock");
    // Leave a stale non-listening file behind (probe returns ECONNREFUSED on POSIX/AF_UNIX).
    writeFileSync(socketPath, "stale", "utf8");

    const broker = await startTrade2IpcBroker({ socketPath });
    expect(broker).not.toBeNull();

    // Atomically swap the socket path with a different file (guaranteed distinct inode).
    const replacementPath = join(tempDir, "replacement.sock");
    writeFileSync(replacementPath, "replacement", "utf8");
    renameSync(replacementPath, socketPath);

    await broker!.close();
    // Because dev/ino no longer matches, close() must NOT delete the replacement file.
    expect(existsSync(socketPath)).toBe(true);
  });

  it("removes its own Unix socket file cleanly on close() when dev/ino still matches", async () => {
    const supported = await canBindUnixSocket(tempDir);
    if (!supported) return;

    const socketPath = join(tempDir, "owned.sock");
    const broker = await startTrade2IpcBroker({ socketPath });
    expect(broker).not.toBeNull();
    expect(existsSync(socketPath)).toBe(true);

    await broker!.close();
    expect(existsSync(socketPath)).toBe(false);
  });
});
