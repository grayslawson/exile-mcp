import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, writeFileSync, existsSync, unlinkSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

  it("recovers from a stale Unix socket file, serves requests, and cleans up on close()", async () => {
    const supported = await canBindUnixSocket(tempDir);
    if (!supported) return;

    const socketPath = join(tempDir, "stale.sock");
    // Leave a stale non-listening file behind (probe returns ECONNREFUSED on Linux, ENOTSOCK on macOS/BSD).
    writeFileSync(socketPath, "stale", "utf8");

    const broker = await startTrade2IpcBroker({ socketPath });
    expect(broker).not.toBeNull();

    // Verify the recovered broker actively serves status queries.
    const status = await queryIpcStatus({ socketPath });
    expect(status?.ok).toBe(true);

    await broker!.close();
    expect(existsSync(socketPath)).toBe(false);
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

describe("Trade2 IPC broker stale Unix socket probe error classification", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = makeTempDir();
    vi.resetModules();
  });

  afterEach(async () => {
    vi.doUnmock("node:net");
    vi.resetModules();
    rmSync(tempDir, { recursive: true, force: true });
  });

  async function runProbeScenario(probeErrorCode: string) {
    let listenAttempts = 0;

    class FakeSocket extends EventEmitter {
      destroy() {
        return this;
      }
      write() {
        return true;
      }
    }

    class FakeServer extends EventEmitter {
      listen() {
        listenAttempts += 1;
        const attempt = listenAttempts;
        queueMicrotask(() => {
          if (attempt === 1) {
            const err = Object.assign(new Error("address already in use"), {
              code: "EADDRINUSE",
            }) as NodeJS.ErrnoException;
            this.emit("error", err);
          } else {
            this.emit("listening");
          }
        });
        return this;
      }
      close(cb?: () => void) {
        cb?.();
        return this;
      }
    }

    vi.doMock("node:net", () => ({
      createServer: () => new FakeServer(),
      createConnection: () => {
        const sock = new FakeSocket();
        queueMicrotask(() => {
          const err = Object.assign(new Error(`probe failed: ${probeErrorCode}`), {
            code: probeErrorCode,
          }) as NodeJS.ErrnoException;
          sock.emit("error", err);
        });
        return sock;
      },
    }));

    const { startTrade2IpcBroker: startMocked, stopTrade2IpcBroker: stopMocked } = await import(
      "./ipcBroker.js"
    );
    const socketPath = join(tempDir, "stale.sock");
    writeFileSync(socketPath, "stale", "utf8");

    const broker = await startMocked({ socketPath });
    return {
      broker,
      socketPath,
      listenAttempts,
      stop: stopMocked,
    };
  }

  it.each(["ENOTSOCK", "ECONNREFUSED", "ENOENT"])(
    "treats %s probe error as stale, unlinks, and retries listen()",
    async (code) => {
      const { broker, socketPath, listenAttempts, stop } = await runProbeScenario(code);
      try {
        expect(broker).not.toBeNull();
        expect(listenAttempts).toBe(2);
      } finally {
        await stop();
      }
      expect(existsSync(socketPath)).toBe(false);
    },
  );

  it.each(["EACCES", "EAGAIN"])(
    "treats %s probe error as unknown and refuses to unlink the socket path",
    async (code) => {
      const { broker, socketPath, listenAttempts, stop } = await runProbeScenario(code);
      try {
        expect(broker).toBeNull();
        expect(listenAttempts).toBe(1);
        expect(existsSync(socketPath)).toBe(true);
      } finally {
        await stop();
      }
    },
  );
});
