import {
  canonicalizePolicyKey,
  estimateWaitMs,
  hasObservedPolicyHeaders,
  type Trade2CircuitKind,
  type Trade2QueueMeta,
} from "./rateLimiter.js";

/**
 * Priority lanes for Trade2 outbound requests:
 * - `P0`: Interactive user queries / MCP tool calls
 * - `P1`: Live overlay / clipboard watch
 * - `P2`: Zero-result relaxation ladder retries
 * - `P3`: Background batch pricing / profit-craft scanning
 */
export type Trade2Priority = "P0" | "P1" | "P2" | "P3";

/** Anti-starvation promotion interval: waiting tickets advance one lane every 15s. */
export const TRADE2_QUEUE_AGING_MS = 15_000;

const LANE_RANK: Record<Trade2Priority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

interface QueueTicket {
  id: number;
  policy: string;
  lane: Trade2Priority;
  enqueuedAtMs: number;
  signal?: AbortSignal;
  grant: () => void;
  reject: (err: unknown) => void;
  onAbort?: () => void;
}

interface PolicyQueueState {
  waiting: QueueTicket[];
  inFlight: number;
  dispatching: boolean;
  /** True when the first request on an unseen policy is currently probing headers. */
  probeInFlight: boolean;
  /** True once at least one probe request has completed for this policy (even if response had no rate-limit headers). */
  probeCompleted: boolean;
}

export interface Trade2PolicyQueueStatus {
  policy: string;
  depth: number;
  inFlight: number;
  probeInFlight: boolean;
  etaMs: number;
  circuit: Trade2CircuitKind;
  byLane: Record<Trade2Priority, number>;
}

export interface Trade2QueueStatus {
  totalDepth: number;
  totalInFlight: number;
  policies: Record<string, Trade2PolicyQueueStatus>;
}

const queuesByPolicy = new Map<string, PolicyQueueState>();
let nextTicketId = 1;

function getOrCreateQueue(canonicalPolicy: string): PolicyQueueState {
  let q = queuesByPolicy.get(canonicalPolicy);
  if (!q) {
    q = { waiting: [], inFlight: 0, dispatching: false, probeInFlight: false, probeCompleted: false };
    queuesByPolicy.set(canonicalPolicy, q);
  }
  return q;
}

function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const err = new Error(typeof reason === "string" && reason ? reason : "Trade2 request aborted");
  err.name = "AbortError";
  return err;
}

function effectiveRank(ticket: QueueTicket, nowMs: number): number {
  const waitedMs = Math.max(0, nowMs - ticket.enqueuedAtMs);
  const promotions = Math.floor(waitedMs / TRADE2_QUEUE_AGING_MS);
  return Math.max(0, LANE_RANK[ticket.lane] - promotions);
}

function pickNextTicketIndex(waiting: QueueTicket[], nowMs: number): number {
  if (waiting.length === 0) return -1;
  let bestIdx = 0;
  let bestRank = effectiveRank(waiting[0]!, nowMs);
  let bestTime = waiting[0]!.enqueuedAtMs;
  for (let i = 1; i < waiting.length; i++) {
    const t = waiting[i]!;
    const r = effectiveRank(t, nowMs);
    if (r < bestRank || (r === bestRank && t.enqueuedAtMs < bestTime)) {
      bestIdx = i;
      bestRank = r;
      bestTime = t.enqueuedAtMs;
    }
  }
  return bestIdx;
}

function cleanupTicketAbort(ticket: QueueTicket): void {
  if (ticket.signal && ticket.onAbort) {
    ticket.signal.removeEventListener("abort", ticket.onAbort);
    ticket.onAbort = undefined;
  }
}

function pumpQueue(canonicalPolicy: string, nowImpl: () => number): void {
  const q = queuesByPolicy.get(canonicalPolicy);
  if (!q || q.dispatching || q.waiting.length === 0) return;

  // Cold-start single-flight probe gate: only 1 request on an unseen policy until
  // Response 1 teaches the actual X-Rate-Limit-* headers (or finishes/fails).
  if (q.probeInFlight) return;
  const needsProbe = !q.probeCompleted && !hasObservedPolicyHeaders(canonicalPolicy);
  if (needsProbe && q.inFlight > 0) return;

  const nowMs = nowImpl();
  const idx = pickNextTicketIndex(q.waiting, nowMs);
  if (idx < 0) return;

  const [ticket] = q.waiting.splice(idx, 1);
  if (!ticket) return;
  cleanupTicketAbort(ticket);

  if (ticket.signal?.aborted) {
    ticket.reject(createAbortError(ticket.signal));
    pumpQueue(canonicalPolicy, nowImpl);
    return;
  }

  q.dispatching = true;
  q.inFlight++;
  if (needsProbe) q.probeInFlight = true;
  ticket.grant();
}

export interface Trade2QueueTicketHandle {
  meta: Trade2QueueMeta;
  /** Must be called after the caller finishes slot acquisition (including pacing sleep) before HTTP send or on failure. */
  releaseDispatch(): void;
  /** Must be called when the HTTP request finishes (or throws) so probe gate & inFlight counts update. */
  releaseComplete(): void;
}

/**
 * Enqueues a Trade2 request in the policy's 4-lane priority queue with anti-starvation aging,
 * cold-start single-flight probing, and full `AbortSignal` cancellation.
 */
export async function acquireTrade2QueueTurn(opts: {
  policyKey: string;
  lane?: Trade2Priority;
  nowImpl?: () => number;
  signal?: AbortSignal;
}): Promise<Trade2QueueTicketHandle> {
  const canonicalPolicy = canonicalizePolicyKey(opts.policyKey);
  const lane: Trade2Priority = opts.lane ?? "P0";
  const nowImpl = opts.nowImpl ?? Date.now;
  const signal = opts.signal;

  if (signal?.aborted) {
    throw createAbortError(signal);
  }

  const q = getOrCreateQueue(canonicalPolicy);
  const nowMs = nowImpl();
  const est = estimateWaitMs(canonicalPolicy, nowMs);
  const meta: Trade2QueueMeta = {
    position: q.waiting.length + 1,
    depth: q.waiting.length + 1,
    etaMs: est.waitMs,
    lane,
    circuit: est.circuit,
  };

  await new Promise<void>((resolve, reject) => {
    const ticket: QueueTicket = {
      id: nextTicketId++,
      policy: canonicalPolicy,
      lane,
      enqueuedAtMs: nowMs,
      signal,
      grant: resolve,
      reject,
    };

    if (signal) {
      ticket.onAbort = () => {
        const idx = q.waiting.indexOf(ticket);
        if (idx >= 0) {
          q.waiting.splice(idx, 1);
        }
        cleanupTicketAbort(ticket);
        reject(createAbortError(signal));
      };
      signal.addEventListener("abort", ticket.onAbort, { once: true });
    }

    q.waiting.push(ticket);
    pumpQueue(canonicalPolicy, nowImpl);
  });

  let dispatchReleased = false;
  let completeReleased = false;

  return {
    meta,
    releaseDispatch() {
      if (dispatchReleased) return;
      dispatchReleased = true;
      q.dispatching = false;
      // Allow next queued ticket to enter slot reservation once we've finished pacing & recorded our hit
      // (still blocked by probeInFlight if this is an unseen policy's first request).
      pumpQueue(canonicalPolicy, nowImpl);
    },
    releaseComplete() {
      if (completeReleased) return;
      completeReleased = true;
      if (!dispatchReleased) {
        dispatchReleased = true;
        q.dispatching = false;
      }
      q.inFlight = Math.max(0, q.inFlight - 1);
      if (q.probeInFlight) {
        q.probeInFlight = false;
        q.probeCompleted = true;
      }
      pumpQueue(canonicalPolicy, nowImpl);
    },
  };
}

/**
 * Sleeps for `ms` while honoring `AbortSignal` immediately.
 * If `signal` aborts mid-sleep, rejects with `AbortError`.
 */
export function sleepWithAbortSignal(
  ms: number,
  sleepImpl: (ms: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (!signal || ms <= 0) {
    return sleepImpl(ms);
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(createAbortError(signal));
    };
    signal.addEventListener("abort", onAbort, { once: true });
    sleepImpl(ms).then(
      () => {
        signal.removeEventListener("abort", onAbort);
        if (settled) return;
        settled = true;
        resolve();
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        if (settled) return;
        settled = true;
        reject(err);
      },
    );
  });
}

/** Returns live queue depth, in-flight count, lane breakdown, ETA, and circuit state. */
export function getTrade2QueueStatus(policyKey?: string, nowMs = Date.now()): Trade2QueueStatus {
  const policies: Record<string, Trade2PolicyQueueStatus> = {};
  let totalDepth = 0;
  let totalInFlight = 0;

  const keys = policyKey ? [canonicalizePolicyKey(policyKey)] : Array.from(queuesByPolicy.keys());
  for (const key of keys) {
    const q = queuesByPolicy.get(key);
    const est = estimateWaitMs(key, nowMs);
    const byLane: Record<Trade2Priority, number> = { P0: 0, P1: 0, P2: 0, P3: 0 };
    if (q) {
      for (const t of q.waiting) {
        byLane[t.lane]++;
      }
    }
    const depth = q?.waiting.length ?? 0;
    const inFlight = q?.inFlight ?? 0;
    totalDepth += depth;
    totalInFlight += inFlight;
    policies[key] = {
      policy: key,
      depth,
      inFlight,
      probeInFlight: Boolean(q?.probeInFlight),
      etaMs: est.waitMs,
      circuit: est.circuit,
      byLane,
    };
  }

  return { totalDepth, totalInFlight, policies };
}

/** Clears all queue state (primarily for tests). */
export function resetTrade2QueueState(): void {
  for (const q of queuesByPolicy.values()) {
    for (const ticket of q.waiting.splice(0)) {
      cleanupTicketAbort(ticket);
      ticket.reject(new Error("Trade2 queue reset"));
    }
    q.inFlight = 0;
    q.dispatching = false;
    q.probeInFlight = false;
  }
  queuesByPolicy.clear();
}
