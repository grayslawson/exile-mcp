import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, statSync, unlinkSync } from "node:fs";
import { createConnection, createServer, type Server, type Socket } from "node:net";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import {
  canonicalizePolicyKey,
  estimateWaitMs,
  getAllTrackedPolicies,
  getOrCreatePolicyState,
  persistPolicyBlockedUntil,
  syncPolicyStateToDisk,
  trackRateLimitStatePath,
  tryReservePolicyHit,
  type RateLimitTierState,
  type Trade2CircuitKind,
} from "./rateLimiter.js";

/** Maximum JSON line size accepted over the Trade2 IPC broker socket/pipe (64 KiB). */
const MAX_IPC_LINE_BYTES = 64 * 1024;
const DEFAULT_IPC_CONNECT_TIMEOUT_MS = 250;
const DEFAULT_IPC_REQUEST_TIMEOUT_MS = 1_500;

interface IpcAcquireMessage {
  op: "acquire";
  id: number;
  policy: string;
  lane?: string;
  maxWaitMs: number;
  reserveOnly?: boolean;
  minSpacingMs?: number;
}

interface IpcReportMessage {
  op: "report";
  id: number;
  policy: string;
  status: number;
  blockedUntilMs: number;
  tiers?: RateLimitTierState[];
  hasObservedHeaders?: boolean;
  updatedAtMs: number;
  tiersUpdatedAtMs?: number;
  hitsUpdatedAtMs?: number;
  globalIpPauseMs?: number;
}

interface IpcStatusMessage {
  op: "status";
  id: number;
  policy?: string;
}

type IpcRequestMessage = IpcAcquireMessage | IpcReportMessage | IpcStatusMessage;

export interface IpcAcquireReply {
  id: number;
  ok: boolean;
  granted: boolean;
  waitMs: number;
  circuit: Trade2CircuitKind;
  blockedUntilMs: number;
  tiers: RateLimitTierState[];
  hitTsMs: number | null;
}

export interface IpcStatusReply {
  id: number;
  ok: boolean;
  policies: Record<string, { blockedUntilMs: number; waitMs: number; circuit: Trade2CircuitKind }>;
}

interface IpcBrokerHandle {
  server: Server;
  socketPath: string;
  close(): Promise<void>;
}

let activeBroker: IpcBrokerHandle | null = null;

function isVitestEnv(): boolean {
  const v = process.env.VITEST;
  return Boolean(v && v !== "0" && v !== "false");
}

function isIpcDisabledByEnv(): boolean {
  const noIpc = process.env.EXILE_MCP_TRADE_NO_IPC?.trim().toLowerCase();
  if (noIpc === "1" || noIpc === "true" || noIpc === "yes") return true;
  const noDisk = process.env.EXILE_MCP_TRADE_NO_DISK_CACHE?.trim().toLowerCase();
  return noDisk === "1" || noDisk === "true" || noDisk === "yes";
}

function getUidHash(): string {
  let idStr = "default";
  try {
    const info = userInfo();
    idStr = `${info.uid}:${info.username}`;
  } catch {
    idStr = process.env.USERNAME || process.env.USER || "default";
  }
  return createHash("sha256").update(idStr).digest("hex").slice(0, 12);
}

/**
 * Resolves the Trade2 cross-process IPC socket/pipe path, or returns `null` when IPC is disabled.
 * Automatically disabled under `VITEST` unless an explicit `socketPath` is provided.
 *
 * Security: NEVER sends `POESESSID`, cookies, URLs, or queries over IPC — only policy names,
 * slot timestamps, lane tags, and numeric rate-limit state.
 */
export function resolveTrade2IpcSocketPath(explicitSocketPath?: string): string | null {
  if (isIpcDisabledByEnv()) return null;
  const explicit = explicitSocketPath?.trim();
  if (explicit) return explicit;
  if (isVitestEnv()) return null;
  const envPath = process.env.EXILE_MCP_TRADE_IPC_PATH?.trim();
  if (envPath) return envPath;
  if (process.platform === "win32") {
    return `\\\\.\\pipe\\exile-mcp-trade2-${getUidHash()}`;
  }
  return join(homedir(), ".exile-mcp", "run", "trade2-queue.sock");
}

function isUnixSocketPath(socketPath: string): boolean {
  return !socketPath.startsWith("\\\\.\\pipe\\");
}

function safeUnlinkSocket(socketPath: string): void {
  if (!isUnixSocketPath(socketPath)) return;
  try {
    if (existsSync(socketPath)) unlinkSync(socketPath);
  } catch {
    // ignore cleanup error
  }
}

function probeUnixSocket(
  socketPath: string,
  timeoutMs = DEFAULT_IPC_CONNECT_TIMEOUT_MS,
): Promise<"live" | "stale" | "unknown"> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (state: "live" | "stale" | "unknown") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(state);
    };

    const socket = createConnection(socketPath);
    const timer = setTimeout(() => finish("unknown"), timeoutMs);
    socket.once("connect", () => finish("live"));
    socket.once("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "ECONNREFUSED" || err.code === "ENOENT") {
        finish("stale");
      } else {
        finish("unknown");
      }
    });
  });
}

function tryListenOnSocket(
  server: Server,
  socketPath: string,
): Promise<{ ok: true } | { ok: false; code?: string }> {
  return new Promise((resolve) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.removeListener("listening", onListening);
      resolve({ ok: false, code: err.code });
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve({ ok: true });
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(socketPath);
  });
}

function handleBrokerMessage(
  raw: IpcRequestMessage,
  nowImpl: () => number,
  statePath: string | null,
): Record<string, unknown> {
  const nowMs = nowImpl();
  if (raw.op === "acquire") {
    const policy = canonicalizePolicyKey(String(raw.policy || "default"));
    // Check-only mode when caller explicitly sets `reserveOnly: false`; default atomically reserves only when waitMs === 0.
    if (raw.reserveOnly === false) {
      const est = estimateWaitMs(
        policy,
        nowMs,
        raw.minSpacingMs !== undefined ? { minSpacingMs: raw.minSpacingMs } : undefined,
      );
      const state = getOrCreatePolicyState(policy);
      return {
        id: raw.id,
        ok: true,
        granted: est.waitMs === 0,
        waitMs: est.waitMs,
        circuit: est.circuit,
        blockedUntilMs: state.blockedUntilMs,
        tiers: state.tiers.map((t) => ({ ...t })),
        hitTsMs: null,
      };
    }

    const reserved = tryReservePolicyHit(
      policy,
      nowMs,
      statePath,
      raw.minSpacingMs !== undefined ? { minSpacingMs: raw.minSpacingMs } : undefined,
    );
    const state = getOrCreatePolicyState(policy);
    return {
      id: raw.id,
      ok: true,
      granted: reserved.granted,
      waitMs: reserved.waitMs,
      circuit: reserved.circuit ?? "none",
      blockedUntilMs: reserved.blockedUntilMs,
      tiers: state.tiers.map((t) => ({ ...t })),
      hitTsMs: reserved.hitTsMs,
    };
  }

  if (raw.op === "report") {
    const policy = canonicalizePolicyKey(String(raw.policy || "default"));
    const state = getOrCreatePolicyState(policy);
    const activeExisting = state.blockedUntilMs > nowMs ? state.blockedUntilMs : 0;
    const incomingBlocked = Number(raw.blockedUntilMs) || 0;
    state.blockedUntilMs = Math.max(activeExisting, incomingBlocked > nowMs ? incomingBlocked : 0);

    const incomingTiersTs =
      typeof raw.tiersUpdatedAtMs === "number" && Number.isFinite(raw.tiersUpdatedAtMs)
        ? raw.tiersUpdatedAtMs
        : raw.hasObservedHeaders
          ? Number(raw.updatedAtMs) || 0
          : 0;
    const incomingHitsTs =
      typeof raw.hitsUpdatedAtMs === "number" && Number.isFinite(raw.hitsUpdatedAtMs)
        ? raw.hitsUpdatedAtMs
        : Number(raw.updatedAtMs) || 0;

    state.hitsUpdatedAtMs = Math.max(state.hitsUpdatedAtMs, incomingHitsTs);
    if (
      raw.hasObservedHeaders === true &&
      Array.isArray(raw.tiers) &&
      raw.tiers.length > 0 &&
      (incomingTiersTs > state.tiersUpdatedAtMs || (!state.hasObservedHeaders && incomingTiersTs >= state.tiersUpdatedAtMs))
    ) {
      state.tiers = raw.tiers.map((t) => ({ ...t }));
      state.hasObservedHeaders = true;
      state.tiersUpdatedAtMs = Math.max(state.tiersUpdatedAtMs, incomingTiersTs);
    }
    state.updatedAtMs = Math.max(state.updatedAtMs, state.tiersUpdatedAtMs, state.hitsUpdatedAtMs);

    if (raw.globalIpPauseMs && raw.globalIpPauseMs > 0) {
      persistPolicyBlockedUntil(policy, state.blockedUntilMs, statePath, {
        globalIpPauseMs: raw.globalIpPauseMs,
      });
    } else if (statePath) {
      trackRateLimitStatePath(statePath);
      syncPolicyStateToDisk(statePath, nowMs);
    }
    return { id: raw.id, ok: true };
  }

  if (raw.op === "status") {
    const policy = raw.policy ? canonicalizePolicyKey(String(raw.policy)) : undefined;
    const keys = policy ? [policy] : getAllTrackedPolicies();
    const policies: Record<string, { blockedUntilMs: number; waitMs: number; circuit: Trade2CircuitKind }> = {};
    for (const key of keys) {
      const est = estimateWaitMs(key, nowMs);
      const st = getOrCreatePolicyState(key);
      policies[key] = {
        blockedUntilMs: st.blockedUntilMs,
        waitMs: est.waitMs,
        circuit: est.circuit,
      };
    }
    return { id: raw.id, ok: true, policies };
  }

  return { id: (raw as { id?: number }).id ?? 0, ok: false };
}

/**
 * Starts the local Trade2 Brokered-Slot IPC server on a Windows named pipe or Unix socket (mode `0600`).
 * Never throws on `EADDRINUSE` (returns `null` so the caller operates as an IPC client).
 */
export async function startTrade2IpcBroker(opts: {
  socketPath?: string;
  nowImpl?: () => number;
  statePath?: string | null;
} = {}): Promise<IpcBrokerHandle | null> {
  const socketPath = resolveTrade2IpcSocketPath(opts.socketPath);
  if (!socketPath) return null;
  if (activeBroker && activeBroker.socketPath === socketPath) return activeBroker;

  const nowImpl = opts.nowImpl ?? Date.now;
  const statePath = opts.statePath ?? null;
  if (isUnixSocketPath(socketPath)) {
    try {
      const dir = dirname(socketPath);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      try {
        chmodSync(dir, 0o700);
      } catch {
        // ignore chmod failures on non-POSIX filesystems
      }
    } catch {
      return null;
    }
  }

  const createBrokerServer = (): Server =>
    createServer((socket: Socket) => {
      let buffer = "";
      socket.on("data", (chunk: Buffer) => {
        buffer += chunk.toString("utf8");
        if (Buffer.byteLength(buffer, "utf8") > MAX_IPC_LINE_BYTES) {
          socket.destroy();
          return;
        }
        let nlIdx = buffer.indexOf("\n");
        while (nlIdx >= 0) {
          const line = buffer.slice(0, nlIdx).trim();
          buffer = buffer.slice(nlIdx + 1);
          if (line) {
            try {
              const parsed = JSON.parse(line) as IpcRequestMessage;
              const reply = handleBrokerMessage(parsed, nowImpl, statePath);
              socket.write(`${JSON.stringify(reply)}\n`);
            } catch {
              socket.write(`${JSON.stringify({ id: 0, ok: false })}\n`);
            }
          }
          nlIdx = buffer.indexOf("\n");
        }
      });
      socket.on("error", () => {
        // Ignore client disconnects
      });
    });

  let server = createBrokerServer();
  let listenResult = await tryListenOnSocket(server, socketPath);
  if (!listenResult.ok && isUnixSocketPath(socketPath) && listenResult.code === "EADDRINUSE") {
    const probe = await probeUnixSocket(socketPath);
    if (probe !== "stale") {
      return null;
    }
    safeUnlinkSocket(socketPath);
    server = createBrokerServer();
    listenResult = await tryListenOnSocket(server, socketPath);
  }

  if (!listenResult.ok) {
    return null;
  }

  let socketIdentity: { dev: number; ino: number } | null = null;
  if (isUnixSocketPath(socketPath)) {
    try {
      chmodSync(socketPath, 0o600);
    } catch {
      // ignore
    }
    try {
      const st = statSync(socketPath);
      socketIdentity = { dev: st.dev, ino: st.ino };
    } catch {
      socketIdentity = null;
    }
  }

  const handle: IpcBrokerHandle = {
    server,
    socketPath,
    async close() {
      let ownsSocketOnDisk = false;
      if (isUnixSocketPath(socketPath) && socketIdentity) {
        try {
          const st = statSync(socketPath);
          ownsSocketOnDisk = st.dev === socketIdentity.dev && st.ino === socketIdentity.ino;
        } catch {
          ownsSocketOnDisk = false;
        }
        // Node's net.Server.close() unconditionally unlinks _pipeName on Unix sockets;
        // clear it first if another broker/file now owns this path.
        if (!ownsSocketOnDisk) {
          (server as unknown as { _pipeName?: string })._pipeName = undefined;
        }
      }
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
      if (ownsSocketOnDisk) {
        try {
          const st = statSync(socketPath);
          if (st.dev === socketIdentity!.dev && st.ino === socketIdentity!.ino) {
            safeUnlinkSocket(socketPath);
          }
        } catch {
          // Already removed by server.close() or inaccessible.
        }
      }
      if (activeBroker === handle) activeBroker = null;
    },
  };
  activeBroker = handle;
  return handle;
}

export async function stopTrade2IpcBroker(): Promise<void> {
  if (activeBroker) {
    await activeBroker.close();
  }
}

async function sendIpcRequest<T>(
  socketPath: string,
  payload: Omit<IpcAcquireMessage, "id"> | Omit<IpcReportMessage, "id"> | Omit<IpcStatusMessage, "id">,
  timeoutMs = DEFAULT_IPC_REQUEST_TIMEOUT_MS,
): Promise<T | null> {
  return new Promise<T | null>((resolve) => {
    let done = false;
    const finish = (value: T | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve(value);
    };

    const socket = createConnection(socketPath);
    const timer = setTimeout(() => finish(null), Math.max(DEFAULT_IPC_CONNECT_TIMEOUT_MS, timeoutMs));
    let buffer = "";

    socket.once("connect", () => {
      try {
        // Never include POESESSID or cookies in IPC payload
        socket.write(`${JSON.stringify({ ...payload, id: 1 })}\n`);
      } catch {
        finish(null);
      }
    });

    socket.on("data", (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      if (Buffer.byteLength(buffer, "utf8") > MAX_IPC_LINE_BYTES) {
        finish(null);
        return;
      }
      const nlIdx = buffer.indexOf("\n");
      if (nlIdx >= 0) {
        const line = buffer.slice(0, nlIdx).trim();
        try {
          finish(JSON.parse(line) as T);
        } catch {
          finish(null);
        }
      }
    });

    socket.once("error", () => finish(null));
    socket.once("end", () => finish(null));
  });
}

/** Requests a coordinated slot check/reservation from the local IPC broker (returns `null` if unavailable). */
export async function requestIpcSlot(opts: {
  policy: string;
  lane?: string;
  maxWaitMs: number;
  socketPath?: string;
  reserveOnly?: boolean;
  minSpacingMs?: number;
}): Promise<IpcAcquireReply | null> {
  const socketPath = resolveTrade2IpcSocketPath(opts.socketPath);
  if (!socketPath) return null;
  // Don't loop back into ourselves if this process hosts the broker — caller already holds local state.
  if (activeBroker && activeBroker.socketPath === socketPath) return null;
  return sendIpcRequest<IpcAcquireReply>(socketPath, {
    op: "acquire",
    policy: canonicalizePolicyKey(opts.policy),
    lane: opts.lane,
    maxWaitMs: opts.maxWaitMs,
    ...(opts.reserveOnly !== undefined ? { reserveOnly: opts.reserveOnly } : {}),
    ...(opts.minSpacingMs !== undefined ? { minSpacingMs: opts.minSpacingMs } : {}),
  });
}

/** Reports observed rate-limit cooldown/tiers (NO cookies or secrets) to the local IPC broker. */
export async function reportIpcHeaders(opts: {
  policy: string;
  status: number;
  blockedUntilMs: number;
  tiers?: RateLimitTierState[];
  hasObservedHeaders?: boolean;
  updatedAtMs: number;
  tiersUpdatedAtMs?: number;
  hitsUpdatedAtMs?: number;
  globalIpPauseMs?: number;
  socketPath?: string;
}): Promise<boolean> {
  const socketPath = resolveTrade2IpcSocketPath(opts.socketPath);
  if (!socketPath) return false;
  if (activeBroker && activeBroker.socketPath === socketPath) return false;
  const reply = await sendIpcRequest<{ ok?: boolean }>(socketPath, {
    op: "report",
    policy: canonicalizePolicyKey(opts.policy),
    status: opts.status,
    blockedUntilMs: opts.blockedUntilMs,
    tiers: opts.tiers,
    hasObservedHeaders: opts.hasObservedHeaders,
    updatedAtMs: opts.updatedAtMs,
    ...(opts.tiersUpdatedAtMs !== undefined ? { tiersUpdatedAtMs: opts.tiersUpdatedAtMs } : {}),
    ...(opts.hitsUpdatedAtMs !== undefined ? { hitsUpdatedAtMs: opts.hitsUpdatedAtMs } : {}),
    ...(opts.globalIpPauseMs !== undefined ? { globalIpPauseMs: opts.globalIpPauseMs } : {}),
  });
  return Boolean(reply?.ok);
}

/** Queries status from the local IPC broker (returns `null` if unavailable). */
export async function queryIpcStatus(opts: {
  policy?: string;
  socketPath?: string;
} = {}): Promise<IpcStatusReply | null> {
  const socketPath = resolveTrade2IpcSocketPath(opts.socketPath);
  if (!socketPath) return null;
  return sendIpcRequest<IpcStatusReply>(socketPath, {
    op: "status",
    ...(opts.policy ? { policy: canonicalizePolicyKey(opts.policy) } : {}),
  });
}
