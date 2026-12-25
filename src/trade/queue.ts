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

/** Maximum number of waiting tickets allowed per policy queue before fast-failing with Trade2QueueFullError. */
export const TRADE2_MAX_QUEUE_DEPTH = 64;

/** Maximum number of policy queue entries retained in memory before evicting oldest idle entries. */
const TRADE2_MAX_POLICY_ENTRIES = 64;

/** Maximum window (ms) in which soft callerKey fairness can reorder same-rank tickets. */
const TRADE2_CALLER_FAIRNESS_WINDOW_MS = 1_000;

/** Maximum consecutive headerless cold-start probe responses before releasing the single-flight probe gate. */
const TRADE2_MAX_HEADERLESS_PROBES = 3;

/** Safety watchdog (ms) to auto-release a leaked `dispatching` lock (unref'd so it never keeps Node alive). */
const TRADE2_DISPATCH_WATCHDOG_MS = 60_000;

const LANE_RANK: Record<Trade2Priority, number> = {
  P0: 0,
  P1: 1,
  P2: 2,
  P3: 3,
};

export interface Trade2QueueTicketMeta extends Trade2QueueMeta {
  enqueuedAtMs?: number;
  dispatchedAtMs?: number;
}

export interface Trade2QueueFullMeta extends Trade2QueueMeta {
  policy: string;
}

export class Trade2QueueFullError extends Error {
  readonly code = "queue_full" as const;
  readonly queue: Trade2QueueFullMeta;

  constructor(message: string, queue: Trade2QueueFullMeta) {
    super(message);
    this.name = "Trade2QueueFullError";
    this.queue = queue;
  }
}

export interface Trade2QueueMetrics {
  totalEnqueued: number;
  totalAborted: number;
  totalRejectedFull: number;
  totalWaitMs: number;
  preemptions: number;
  maxDepthObserved: number;
}

interface QueueTicket {
  id: number;
  policy: string;
  lane: Trade2Priority;
  callerKey?: string;
  enqueuedAtMs: number;
  signal?: AbortSignal;
  grant: (dispatchedAtMs: number) => void;
  reject: (err: unknown) => void;
  onAbort?: () => void;
}

interface PolicyQueueState {
  waiting: QueueTicket[];
  inFlight: number;
  dispatching: boolean;
  dispatchTicketId: number;
  dispatchWatchdogTimer?: ReturnType<typeof setTimeout>;
  /** True when the first request on an unseen policy is currently probing headers. */
  probeInFlight: boolean;
  /** True once at least one probe request has completed for this policy (or headerless threshold reached). */
  probeCompleted: boolean;
  /** Number of consecutive cold-start probe completions that did not observe rate-limit headers. */
  headerlessProbeCount: number;
  /** Last callerKey dispatched for this policy (used for soft fairness within same rank & 1s window). */
  lastCallerKey?: string;
  /** Monotonic/wall timestamp of last queue activity for idle policy eviction. */
  lastUsedAtMs: number;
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

const metrics: Trade2QueueMetrics = {
  totalEnqueued: 0,
  totalAborted: 0,
  totalRejectedFull: 0,
  totalWaitMs: 0,
  preemptions: 0,
  maxDepthObserved: 0,
};

function clearDispatchWatchdog(q: PolicyQueueState): void {
  if (q.dispatchWatchdogTimer) {
    clearTimeout(q.dispatchWatchdogTimer);
    q.dispatchWatchdogTimer = undefined;
  }
}

function evictIdlePolicyQueues(): void {
  if (queuesByPolicy.size <= TRADE2_MAX_POLICY_ENTRIES) return;
  const idle: Array<[string, number]> = [];
  for (const [key, state] of queuesByPolicy.entries()) {
    if (state.waiting.length === 0 && state.inFlight === 0 && !state.dispatching && !state.probeInFlight) {
      idle.push([key, state.lastUsedAtMs]);
    }
  }
  idle.sort((a, b) => a[1] - b[1]);
  for (const [key] of idle) {
    if (queuesByPolicy.size <= TRADE2_MAX_POLICY_ENTRIES) break;
    const state = queuesByPolicy.get(key);
    if (state) clearDispatchWatchdog(state);
    queuesByPolicy.delete(key);
  }
}

function getOrCreateQueue(canonicalPolicy: string, nowMs: number): PolicyQueueState {
  let q = queuesByPolicy.get(canonicalPolicy);
  if (!q) {
    evictIdlePolicyQueues();
    q = {
      waiting: [],
      inFlight: 0,
      dispatching: false,
      dispatchTicketId: 0,
      probeInFlight: false,
      probeCompleted: false,
      headerlessProbeCount: 0,
      lastUsedAtMs: nowMs,
    };
    queuesByPolicy.set(canonicalPolicy, q);
  } else {
    q.lastUsedAtMs = nowMs;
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

function effectiveRank(ticket: { lane: Trade2Priority; enqueuedAtMs: number }, nowMs: number): number {
  const waitedMs = Math.max(0, nowMs - ticket.enqueuedAtMs);
  const promotions = Math.floor(waitedMs / TRADE2_QUEUE_AGING_MS);
  return Math.max(0, LANE_RANK[ticket.lane] - promotions);
}

function countTicketsAhead(
  waiting: QueueTicket[],
  candidate: { lane: Trade2Priority; enqueuedAtMs: number },
  nowMs: number,
): number {
  const candidateRank = effectiveRank(candidate, nowMs);
  let ahead = 0;
  for (const other of waiting) {
    const otherRank = effectiveRank(other, nowMs);
    if (otherRank < candidateRank || (otherRank === candidateRank && other.enqueuedAtMs <= candidate.enqueuedAtMs)) {
      ahead++;
    }
  }
  return ahead;
}

function spacingMsForPolicy(canonicalPolicy: string): number {
  return canonicalPolicy.includes("fetch") ? 150 : 250;
}

function pickNextTicketIndex(waiting: QueueTicket[], nowMs: number, lastCallerKey?: string): number {
  if (waiting.length === 0) return -1;

  // Step 1: find best effective rank and oldest enqueue timestamp within that rank.
  let bestRank = Infinity;
  let minTimeInBestRank = Infinity;
  for (const t of waiting) {
    const r = effectiveRank(t, nowMs);
    if (r < bestRank) {
      bestRank = r;
      minTimeInBestRank = t.enqueuedAtMs;
    } else if (r === bestRank && t.enqueuedAtMs < minTimeInBestRank) {
      minTimeInBestRank = t.enqueuedAtMs;
    }
  }

  // Step 2: within bestRank, prefer FIFO aging; if another ticket is within the 1s fairness window
  // and didn't just dispatch under lastCallerKey, gently prefer it (strict total order).
  let bestIdx = -1;
  let bestPenalized = true;
  let bestTime = Infinity;
  let bestId = Infinity;

  for (let i = 0; i < waiting.length; i++) {
    const t = waiting[i]!;
    if (effectiveRank(t, nowMs) !== bestRank) continue;
    const withinFairnessWindow = t.enqueuedAtMs <= minTimeInBestRank + TRADE2_CALLER_FAIRNESS_WINDOW_MS;
    const penalized = Boolean(lastCallerKey && withinFairnessWindow && t.callerKey === lastCallerKey);
    const eligibleForSwap = lastCallerKey !== undefined && withinFairnessWindow;

    if (bestIdx < 0) {
      bestIdx = i;
      bestPenalized = penalized;
      bestTime = t.enqueuedAtMs;
      bestId = t.id;
      continue;
    }

    const bestWithinWindow = bestTime <= minTimeInBestRank + TRADE2_CALLER_FAIRNESS_WINDOW_MS;
    if (eligibleForSwap && bestWithinWindow && penalized !== bestPenalized) {
      if (!penalized) {
        bestIdx = i;
        bestPenalized = penalized;
        bestTime = t.enqueuedAtMs;
        bestId = t.id;
      }
      continue;
    }

    if (t.enqueuedAtMs < bestTime || (t.enqueuedAtMs === bestTime && t.id < bestId)) {
      bestIdx = i;
      bestPenalized = penalized;
      bestTime = t.enqueuedAtMs;
      bestId = t.id;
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
  const idx = pickNextTicketIndex(q.waiting, nowMs, q.lastCallerKey);
  if (idx < 0) return;

  const [ticket] = q.waiting.splice(idx, 1);
  if (!ticket) return;
  cleanupTicketAbort(ticket);

  if (ticket.signal?.aborted) {
    metrics.totalAborted++;
    ticket.reject(createAbortError(ticket.signal));
    pumpQueue(canonicalPolicy, nowImpl);
    return;
  }

  // Record preemption if a lower-priority ticket enqueued earlier remains waiting.
  const pickedRank = effectiveRank(ticket, nowMs);
  for (const other of q.waiting) {
    const otherEarlier =
      other.enqueuedAtMs < ticket.enqueuedAtMs || (other.enqueuedAtMs === ticket.enqueuedAtMs && other.id < ticket.id);
    if (otherEarlier && effectiveRank(other, nowMs) > pickedRank) {
      metrics.preemptions++;
      break;
    }
  }

  q.dispatching = true;
  q.dispatchTicketId = ticket.id;
  q.inFlight++;
  q.lastUsedAtMs = nowMs;
  if (ticket.callerKey !== undefined) {
    q.lastCallerKey = ticket.callerKey;
  } else {
    q.lastCallerKey = undefined;
  }
  if (needsProbe) q.probeInFlight = true;

  const ticketId = ticket.id;
  clearDispatchWatchdog(q);
  q.dispatchWatchdogTimer = setTimeout(() => {
    q.dispatchWatchdogTimer = undefined;
    if (q.dispatching && q.dispatchTicketId === ticketId) {
      console.warn(
        `[exile-mcp] Trade2 queue dispatch watchdog released stuck dispatching lock for policy "${canonicalPolicy}" after ${TRADE2_DISPATCH_WATCHDOG_MS}ms`,
      );
      q.dispatching = false;
      q.dispatchTicketId = 0;
      q.lastUsedAtMs = nowImpl();
      pumpQueue(canonicalPolicy, nowImpl);
    }
  }, TRADE2_DISPATCH_WATCHDOG_MS);
  q.dispatchWatchdogTimer.unref?.();

  metrics.totalWaitMs += Math.max(0, nowMs - ticket.enqueuedAtMs);
  ticket.grant(nowMs);
}

export interface Trade2QueueTicketHandle {
  meta: Trade2QueueTicketMeta;
  /** Must be called after the caller finishes slot acquisition (including pacing sleep) before HTTP send or on failure. */
  releaseDispatch(): void;
  /**
   * Must be called when the HTTP request finishes (or throws) so probe gate & inFlight counts update.
   * When omitted, legacy behavior marks the cold-start probe completed.
   */
  releaseComplete(info?: { observedHeaders?: boolean }): void;
}

/**
 * Enqueues a Trade2 request in the policy's 4-lane priority queue with anti-starvation aging,
 * optional callerKey soft fairness, cold-start single-flight probing, bounded queue depth,
 * and full `AbortSignal` cancellation.
 */
export async function acquireTrade2QueueTurn(opts: {
  policyKey: string;
  lane?: Trade2Priority;
  callerKey?: string;
  nowImpl?: () => number;
  signal?: AbortSignal;
}): Promise<Trade2QueueTicketHandle> {
  const canonicalPolicy = canonicalizePolicyKey(opts.policyKey);
  const lane: Trade2Priority = opts.lane ?? "P0";
  const callerKey = opts.callerKey;
  const nowImpl = opts.nowImpl ?? Date.now;
  const signal = opts.signal;

  if (signal?.aborted) {
    throw createAbortError(signal);
  }

  const nowMs = nowImpl();
  const q = getOrCreateQueue(canonicalPolicy, nowMs);
  const est = estimateWaitMs(canonicalPolicy, nowMs);
  const aheadCount = countTicketsAhead(q.waiting, { lane, enqueuedAtMs: nowMs }, nowMs);
  const position = aheadCount + 1;
  const hasBacklog = q.waiting.length > 0 || q.probeInFlight;
  const etaMs = hasBacklog
    ? est.waitMs + aheadCount * spacingMsForPolicy(canonicalPolicy) + (q.probeInFlight ? 300 : 0)
    : est.waitMs;

  if (q.waiting.length >= TRADE2_MAX_QUEUE_DEPTH) {
    metrics.totalRejectedFull++;
    const fullMeta: Trade2QueueFullMeta = {
      policy: canonicalPolicy,
      position,
      depth: q.waiting.length,
      etaMs,
      lane,
      circuit: est.circuit,
    };
    throw new Trade2QueueFullError(
      `PoE2 Trade2 queue_full for policy "${canonicalPolicy}" (depth ${q.waiting.length}/${TRADE2_MAX_QUEUE_DEPTH}, lane ${lane}). Retry shortly.`,
      fullMeta,
    );
  }

  const meta: Trade2QueueTicketMeta = {
    position,
    depth: q.waiting.length + 1,
    etaMs,
    lane,
    circuit: est.circuit,
    enqueuedAtMs: nowMs,
  };

  let ticketId = 0;
  const dispatchedAtMs = await new Promise<number>((resolve, reject) => {
    const id = nextTicketId++;
    ticketId = id;
    const ticket: QueueTicket = {
      id,
      policy: canonicalPolicy,
      lane,
      callerKey,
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
          metrics.totalAborted++;
        }
        cleanupTicketAbort(ticket);
        reject(createAbortError(signal));
      };
      signal.addEventListener("abort", ticket.onAbort, { once: true });
    }

    q.waiting.push(ticket);
    q.lastUsedAtMs = nowMs;
    metrics.totalEnqueued++;
    if (q.waiting.length > metrics.maxDepthObserved) {
      metrics.maxDepthObserved = q.waiting.length;
    }
    pumpQueue(canonicalPolicy, nowImpl);
  });

  meta.dispatchedAtMs = dispatchedAtMs;

  let dispatchReleased = false;
  let completeReleased = false;

  return {
    meta,
    releaseDispatch() {
      if (dispatchReleased) return;
      dispatchReleased = true;
      if (q.dispatchTicketId === ticketId) {
        clearDispatchWatchdog(q);
        q.dispatching = false;
        q.dispatchTicketId = 0;
      }
      q.lastUsedAtMs = nowImpl();
      // Allow next queued ticket to enter slot reservation once we've finished pacing & recorded our hit
      // (still blocked by probeInFlight if this is an unseen policy's first request).
      pumpQueue(canonicalPolicy, nowImpl);
    },
    releaseComplete(info?: { observedHeaders?: boolean }) {
      if (completeReleased) return;
      completeReleased = true;
      if (!dispatchReleased) {
        dispatchReleased = true;
        if (q.dispatchTicketId === ticketId) {
          clearDispatchWatchdog(q);
          q.dispatching = false;
          q.dispatchTicketId = 0;
        }
      }
      q.inFlight = Math.max(0, q.inFlight - 1);
      q.lastUsedAtMs = nowImpl();
      if (q.probeInFlight) {
        q.probeInFlight = false;
        if (info?.observedHeaders === false && !hasObservedPolicyHeaders(canonicalPolicy)) {
          q.headerlessProbeCount++;
          if (q.headerlessProbeCount >= TRADE2_MAX_HEADERLESS_PROBES) {
            q.probeCompleted = true;
          }
        } else {
          q.probeCompleted = true;
          q.headerlessProbeCount = 0;
        }
      }
      pumpQueue(canonicalPolicy, nowImpl);
      evictIdlePolicyQueues();
    },
  };
}

/**
 * Sleeps for `ms` while honoring `AbortSignal` immediately.
 * When `sleepImpl` is omitted, uses a native `setTimeout` that is `.unref()`'d
 * and cancelled immediately on abort or completion (zero timer leaks).
 * If `signal` aborts mid-sleep, rejects with `AbortError`.
 */
export function sleepWithAbortSignal(
  ms: number,
  sleepImpl?: (ms: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal));
  }
  if (ms <= 0) {
    return sleepImpl ? sleepImpl(ms) : Promise.resolve();
  }
  if (!sleepImpl) {
    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(createAbortError(signal));
      };
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      timer.unref?.();
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
  if (!signal) {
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

/** Returns cumulative queue telemetry metrics. */
export function getTrade2QueueMetrics(): Trade2QueueMetrics {
  return { ...metrics };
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

/** Clears all queue state and telemetry metrics (primarily for tests). */
export function resetTrade2QueueState(): void {
  for (const q of queuesByPolicy.values()) {
    clearDispatchWatchdog(q);
    for (const ticket of q.waiting.splice(0)) {
      cleanupTicketAbort(ticket);
      ticket.reject(new Error("Trade2 queue reset"));
    }
    q.inFlight = 0;
    q.dispatching = false;
    q.dispatchTicketId = 0;
    q.probeInFlight = false;
    q.probeCompleted = false;
    q.headerlessProbeCount = 0;
    q.lastCallerKey = undefined;
  }
  queuesByPolicy.clear();
  metrics.totalEnqueued = 0;
  metrics.totalAborted = 0;
  metrics.totalRejectedFull = 0;
  metrics.totalWaitMs = 0;
  metrics.preemptions = 0;
  metrics.maxDepthObserved = 0;
}
