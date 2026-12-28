import { randomBytes } from "node:crypto";
import { lruSet } from "../net/httpLimits.js";
import {
  clearTrade2RateLimitStateFile,
  readTrade2RateLimitStateFileDetailed,
  resolveTrade2RateLimitLockPath,
  withTrade2AdvisoryLockSync,
  writeTrade2RateLimitStateFile,
} from "./diskCache.js";

export const POLICY_TRADE_SEARCH = "trade-search-request-limit";
export const POLICY_TRADE_FETCH = "trade-fetch-request-limit";
export const POLICY_TRADE_EXCHANGE = "trade-exchange-request-limit";

export const MAX_RATE_POLICY_ENTRIES = 64;
export const MAX_RATE_LIMIT_WAIT_MS = 25_000;
/** How long a per-policy 502/503/504 gateway circuit stays open before retrying upstream. */
export const GATEWAY_CIRCUIT_COOLDOWN_MS = 60_000;
/** How long a per-policy Cloudflare challenge circuit stays open (fail-closed, 5 minutes). */
export const CLOUDFLARE_CIRCUIT_COOLDOWN_MS = 5 * 60_000;
/** Penalty/retry threshold (sec) that triggers a conservative cross-policy global IP pause. */
export const GLOBAL_IP_PENALTY_TRIGGER_SEC = 120;
/** Upper bound (ms) for cross-policy global IP pause propagation. */
export const GLOBAL_IP_PENALTY_CAP_MS = 120_000;
/** Minimum hit-history retention floor (5 minutes) so unprimed processes never erase 300s-window hits. */
const MIN_HIT_HISTORY_RETAIN_MS = 300_000;
const MAX_HIT_HISTORY_RETAIN_MS = 60 * 60 * 1000;
const MAX_MERGED_HIT_RECORDS = 250;

export type RateLimitRuleKind = "Ip" | "Account" | (string & {});

export interface RateLimitBucket {
  max: number;
  windowSec: number;
  penaltySec: number;
  current: number;
  activePenaltySec: number;
  rule?: RateLimitRuleKind;
}

export interface RateLimitTierState {
  rule: RateLimitRuleKind;
  maxHits: number;
  periodSec: number;
  penaltySec: number;
  externalHits: number;
  observedAtMs: number;
  activePenaltySec: number;
}

export interface HitRecord {
  ts: number;
  nonce: string;
}

export interface PolicyRateState {
  blockedUntilMs: number;
  hitRecords: HitRecord[];
  tiers: RateLimitTierState[];
  hasObservedHeaders: boolean;
  updatedAtMs: number;
  tiersUpdatedAtMs: number;
  hitsUpdatedAtMs: number;
  nextSeq: number;
  lastHeaderSeq: number;
  lastPenaltySeq: number;
}

export interface PersistedPolicyCircuitState {
  openUntilMs: number;
  status: number;
}

export interface PersistedRateLimitFile {
  v: 1;
  ipPenaltyUntilMs?: number;
  circuits?: {
    cloudflare?: Record<string, PersistedPolicyCircuitState>;
    gateway?: Record<string, PersistedPolicyCircuitState>;
  };
  policies: Record<
    string,
    {
      blockedUntilMs: number;
      hitRecords: HitRecord[];
      tiers: RateLimitTierState[];
      hasObservedHeaders: boolean;
      updatedAtMs: number;
      tiersUpdatedAtMs?: number;
      hitsUpdatedAtMs?: number;
    }
  >;
}

export interface PolicyCounter {
  requestsSent: number;
  proactiveWaitMs: number;
  retries429: number;
  cloudflareBlocks: number;
}

export type Trade2CircuitKind = "none" | "rate_limit_penalty" | "gateway" | "cloudflare";

export interface Trade2QueueMeta {
  position: number;
  depth: number;
  etaMs: number;
  lane: string;
  circuit: Trade2CircuitKind;
}

export interface Trade2WaitEstimate {
  waitMs: number;
  blockedWaitMs: number;
  tierWaitMs: number;
  circuitWaitMs: number;
  circuit: Trade2CircuitKind;
}

export interface ReservePolicyHitResult {
  granted: boolean;
  waitMs: number;
  circuit: Trade2CircuitKind | null;
  blockedUntilMs: number;
  hitTsMs: number | null;
}

export interface TradeRateLimitTierStats {
  rule: RateLimitRuleKind;
  maxHits: number;
  periodSec: number;
  penaltySec: number;
  used: number;
  remaining: number;
  activePenaltySec: number;
}

export interface TradeRateLimitPolicyStats {
  policy: string;
  blockedUntilMs: number;
  cooldownMs: number;
  circuit: Trade2CircuitKind;
  circuitUntilMs: number;
  hasObservedHeaders: boolean;
  requestsSent: number;
  proactiveWaitMs: number;
  retries429: number;
  cloudflareBlocks: number;
  tiers: TradeRateLimitTierStats[];
}

export interface GatewayCircuitState {
  openUntilMs: number;
  status: number;
  consecutiveExhausted: number;
}

export interface CloudflareCircuitState {
  openUntilMs: number;
  status: number;
}

const rateStateByPolicy = new Map<string, PolicyRateState>();
const policyCounters = new Map<string, PolicyCounter>();
const touchedRateLimitStatePaths = new Set<string>();
const endpointToPolicyMap = new Map<string, string>();
const gatewayCircuitByPolicy = new Map<string, GatewayCircuitState>();
const cloudflareCircuitByPolicy = new Map<string, CloudflareCircuitState>();
let ipPenaltyUntilMs = 0;
let loggedRateLimitReadError = false;
let loggedRateLimitWriteError = false;

/** Records a dynamic mapping from an endpoint/caller policy alias to the server's `X-Rate-Limit-Policy`. */
export function registerPolicyMapping(endpointKey: string, serverPolicy: string): void {
  const from = endpointKey.trim().toLowerCase();
  const to = serverPolicy.trim();
  if (!from || !to || to.toLowerCase() === "default") return;
  endpointToPolicyMap.set(from, to);
}

/** Resolves a caller policy key (plus optional server header) to its canonical policy name. */
export function canonicalizePolicyKey(policyKey: string, headerPolicy?: string): string {
  const raw = policyKey.trim().toLowerCase();
  if (raw === "trade-search" || raw === POLICY_TRADE_SEARCH) return POLICY_TRADE_SEARCH;
  if (raw === "trade-fetch" || raw === POLICY_TRADE_FETCH) return POLICY_TRADE_FETCH;
  if (raw === "trade-exchange" || raw === POLICY_TRADE_EXCHANGE) return POLICY_TRADE_EXCHANGE;
  if (raw === "default" && headerPolicy && headerPolicy.trim() && headerPolicy.trim().toLowerCase() !== "default") {
    return canonicalizePolicyKey(headerPolicy.trim());
  }
  const mapped = endpointToPolicyMap.get(raw);
  if (mapped) return mapped;
  return policyKey.trim() || "default";
}

/** Default minimum inter-request spacing (ms) to smooth bursts within sliding windows. */
export function defaultMinSpacingMsForPolicy(policy: string): number {
  const canonical = canonicalizePolicyKey(policy);
  if (canonical === POLICY_TRADE_SEARCH || canonical === POLICY_TRADE_EXCHANGE) return 250;
  if (canonical === POLICY_TRADE_FETCH) return 150;
  return 100;
}

function defaultTiersForPolicy(canonicalPolicy: string): RateLimitTierState[] {
  if (canonicalPolicy === POLICY_TRADE_FETCH) {
    return [{ rule: "Ip", maxHits: 6, periodSec: 10, penaltySec: 10, externalHits: 0, observedAtMs: 0, activePenaltySec: 0 }];
  }
  return [{ rule: "Ip", maxHits: 5, periodSec: 10, penaltySec: 60, externalHits: 0, observedAtMs: 0, activePenaltySec: 0 }];
}

export function getOrCreatePolicyState(canonicalPolicy: string): PolicyRateState {
  const existing = rateStateByPolicy.get(canonicalPolicy);
  if (existing) return existing;
  const fresh: PolicyRateState = {
    blockedUntilMs: 0,
    hitRecords: [],
    tiers: defaultTiersForPolicy(canonicalPolicy),
    hasObservedHeaders: false,
    updatedAtMs: 0,
    tiersUpdatedAtMs: 0,
    hitsUpdatedAtMs: 0,
    nextSeq: 1,
    lastHeaderSeq: 0,
    lastPenaltySeq: 0,
  };
  lruSet(rateStateByPolicy, canonicalPolicy, fresh, MAX_RATE_POLICY_ENTRIES);
  return fresh;
}

export function getOrCreatePolicyCounter(canonicalPolicy: string): PolicyCounter {
  let c = policyCounters.get(canonicalPolicy);
  if (!c) {
    c = { requestsSent: 0, proactiveWaitMs: 0, retries429: 0, cloudflareBlocks: 0 };
    policyCounters.set(canonicalPolicy, c);
  }
  return c;
}

/** Issues a monotonically increasing sequence number for an outbound request on a policy. */
export function nextPolicyRequestSeq(policyKey: string): number {
  const state = getOrCreatePolicyState(canonicalizePolicyKey(policyKey));
  return state.nextSeq++;
}

/** Returns true once at least one response with `X-Rate-Limit-*` headers has been observed for this policy. */
export function hasObservedPolicyHeaders(policyKey: string): boolean {
  const state = rateStateByPolicy.get(canonicalizePolicyKey(policyKey));
  return Boolean(state?.hasObservedHeaders);
}

/** Computes the proactive ceiling after reserving a safety margin so bursts stay below GGG penalties. */
export function effectiveTierCeiling(tier: RateLimitTierState): number {
  const safetyMargin =
    tier.maxHits >= 2
      ? tier.penaltySec >= 60
        ? Math.max(1, Math.ceil(tier.maxHits * 0.15))
        : 1
      : 0;
  return Math.max(1, tier.maxHits - safetyMargin);
}

function countActiveExternalHits(tier: RateLimitTierState, nowMs: number): number {
  if (tier.externalHits <= 0 || tier.periodSec <= 0) return 0;
  const periodMs = tier.periodSec * 1000;
  if (nowMs < tier.observedAtMs) return tier.externalHits;
  const elapsed = nowMs - tier.observedAtMs;
  if (elapsed >= periodMs) return 0;
  return Math.ceil(tier.externalHits * Math.max(0, 1 - elapsed / periodMs));
}

function pushExternalHitExpirations(expirations: number[], tier: RateLimitTierState, nowMs: number): void {
  if (tier.externalHits <= 0 || tier.periodSec <= 0) return;
  const periodMs = tier.periodSec * 1000;
  for (let k = 1; k <= tier.externalHits; k++) {
    const expiresAt = tier.observedAtMs + Math.ceil((k / tier.externalHits) * periodMs);
    if (expiresAt > nowMs) {
      expirations.push(expiresAt);
    }
  }
}

export function countTierUsage(state: PolicyRateState, tier: RateLimitTierState, nowMs: number): number {
  const periodMs = tier.periodSec * 1000;
  const windowStart = nowMs - periodMs;
  let localCount = 0;
  for (const hit of state.hitRecords) {
    if (hit.ts > windowStart && hit.ts <= nowMs) {
      localCount++;
    }
  }
  return localCount + countActiveExternalHits(tier, nowMs);
}

export function computeTierWaitMs(state: PolicyRateState, nowMs: number): number {
  let waitMs = 0;
  for (const tier of state.tiers) {
    if (tier.maxHits <= 0 || tier.periodSec <= 0) continue;
    const periodMs = tier.periodSec * 1000;
    if (tier.activePenaltySec > 0) {
      const penaltyUntil = tier.observedAtMs + tier.activePenaltySec * 1000;
      if (penaltyUntil > nowMs) {
        waitMs = Math.max(waitMs, penaltyUntil - nowMs);
      }
    }
    const windowStart = nowMs - periodMs;
    const expirations: number[] = [];
    for (const hit of state.hitRecords) {
      if (hit.ts > windowStart && hit.ts <= nowMs) {
        expirations.push(hit.ts + periodMs);
      }
    }
    pushExternalHitExpirations(expirations, tier, nowMs);
    const ceiling = effectiveTierCeiling(tier);
    if (expirations.length >= ceiling) {
      expirations.sort((a, b) => a - b);
      const unlockAt = expirations[expirations.length - ceiling]!;
      if (unlockAt > nowMs) {
        waitMs = Math.max(waitMs, unlockAt - nowMs);
      }
    }
  }
  return waitMs;
}

function computeMinSpacingWaitMs(state: PolicyRateState, nowMs: number, minSpacingMs: number): number {
  if (minSpacingMs <= 0 || state.hitRecords.length === 0) return 0;
  let lastHitTs = -Infinity;
  for (const hit of state.hitRecords) {
    if (hit.ts <= nowMs && hit.ts > lastHitTs) {
      lastHitTs = hit.ts;
    }
  }
  if (!Number.isFinite(lastHitTs)) return 0;
  const unlockAt = lastHitTs + minSpacingMs;
  return unlockAt > nowMs ? unlockAt - nowMs : 0;
}

function computeHitCutoffMs(nowMs: number, ...tierLists: Array<RateLimitTierState[] | undefined>): number {
  let maxPeriodMs = MIN_HIT_HISTORY_RETAIN_MS;
  for (const tiers of tierLists) {
    if (!Array.isArray(tiers)) continue;
    for (const t of tiers) {
      const periodMs = (Number(t?.periodSec) || 0) * 1000;
      if (periodMs > maxPeriodMs) {
        maxPeriodMs = periodMs;
      }
    }
  }
  return nowMs - Math.min(MAX_HIT_HISTORY_RETAIN_MS, maxPeriodMs);
}

export function pruneHitRecords(state: PolicyRateState, nowMs: number): void {
  const cutoff = computeHitCutoffMs(nowMs, state.tiers);
  if (state.hitRecords.length > 0 && state.hitRecords.some((h) => h.ts <= cutoff)) {
    state.hitRecords = state.hitRecords.filter((h) => h.ts > cutoff);
  }
}

function mergeHitRecords(a: HitRecord[], b: HitRecord[], cutoffMs: number): HitRecord[] {
  const seen = new Set<string>();
  const merged: HitRecord[] = [];
  for (const h of [...a, ...b]) {
    if (!h || typeof h.ts !== "number" || !Number.isFinite(h.ts) || h.ts <= cutoffMs) continue;
    const nonce = typeof h.nonce === "string" ? h.nonce : "";
    const k = `${h.ts}:${nonce}`;
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push({ ts: h.ts, nonce });
  }
  merged.sort((x, y) => x.ts - y.ts);
  return merged.slice(-MAX_MERGED_HIT_RECORDS);
}

function extractRemoteTimestamps(remote: PersistedRateLimitFile["policies"][string]): {
  tiersUpdatedAtMs: number;
  hitsUpdatedAtMs: number;
} {
  const tiersUpdatedAtMs =
    typeof remote.tiersUpdatedAtMs === "number" && Number.isFinite(remote.tiersUpdatedAtMs)
      ? remote.tiersUpdatedAtMs
      : remote.hasObservedHeaders
        ? Number(remote.updatedAtMs) || 0
        : 0;
  const hitsUpdatedAtMs =
    typeof remote.hitsUpdatedAtMs === "number" && Number.isFinite(remote.hitsUpdatedAtMs)
      ? remote.hitsUpdatedAtMs
      : Number(remote.updatedAtMs) || 0;
  return { tiersUpdatedAtMs, hitsUpdatedAtMs };
}

function mergePersistedEnvelopesIntoMemory(file: PersistedRateLimitFile, nowMs: number): void {
  if (typeof file.ipPenaltyUntilMs === "number" && Number.isFinite(file.ipPenaltyUntilMs) && file.ipPenaltyUntilMs > nowMs) {
    ipPenaltyUntilMs = Math.max(ipPenaltyUntilMs, file.ipPenaltyUntilMs);
  }

  if (file.circuits && typeof file.circuits === "object") {
    if (file.circuits.cloudflare && typeof file.circuits.cloudflare === "object") {
      for (const [policyKey, remoteCf] of Object.entries(file.circuits.cloudflare)) {
        if (!remoteCf || typeof remoteCf !== "object") continue;
        const openUntilMs = Number(remoteCf.openUntilMs) || 0;
        if (openUntilMs <= nowMs) continue;
        const canonical = canonicalizePolicyKey(policyKey);
        const existing = cloudflareCircuitByPolicy.get(canonical);
        if (!existing || openUntilMs > existing.openUntilMs) {
          cloudflareCircuitByPolicy.set(canonical, {
            openUntilMs,
            status: Number(remoteCf.status) || existing?.status || 403,
          });
        }
      }
    }
    if (file.circuits.gateway && typeof file.circuits.gateway === "object") {
      for (const [policyKey, remoteGw] of Object.entries(file.circuits.gateway)) {
        if (!remoteGw || typeof remoteGw !== "object") continue;
        const openUntilMs = Number(remoteGw.openUntilMs) || 0;
        if (openUntilMs <= nowMs) continue;
        const canonical = canonicalizePolicyKey(policyKey);
        const existing = gatewayCircuitByPolicy.get(canonical);
        if (!existing || openUntilMs > existing.openUntilMs) {
          gatewayCircuitByPolicy.set(canonical, {
            openUntilMs,
            status: Number(remoteGw.status) || existing?.status || 503,
            consecutiveExhausted: Math.max(2, existing?.consecutiveExhausted ?? 0),
          });
        }
      }
    }
  }

  if (!file.policies || typeof file.policies !== "object") return;
  for (const [policyKey, remote] of Object.entries(file.policies)) {
    if (!remote || typeof remote !== "object") continue;
    const canonical = canonicalizePolicyKey(policyKey);
    const local = getOrCreatePolicyState(canonical);
    const cutoff = computeHitCutoffMs(nowMs, local.tiers, remote.tiers);
    local.blockedUntilMs = Math.max(local.blockedUntilMs, Number(remote.blockedUntilMs) || 0);
    local.hitRecords = mergeHitRecords(
      local.hitRecords,
      Array.isArray(remote.hitRecords) ? remote.hitRecords : [],
      cutoff,
    );
    const { tiersUpdatedAtMs: remoteTiersTs, hitsUpdatedAtMs: remoteHitsTs } = extractRemoteTimestamps(remote);
    local.hitsUpdatedAtMs = Math.max(local.hitsUpdatedAtMs, remoteHitsTs);

    const canAdoptRemoteTiers =
      Boolean(remote.hasObservedHeaders) &&
      Array.isArray(remote.tiers) &&
      remote.tiers.length > 0 &&
      (remoteTiersTs > local.tiersUpdatedAtMs ||
        (!local.hasObservedHeaders && remoteTiersTs >= local.tiersUpdatedAtMs));
    if (canAdoptRemoteTiers) {
      local.tiers = remote.tiers.map((t) => ({ ...t }));
      local.hasObservedHeaders = true;
      local.tiersUpdatedAtMs = Math.max(local.tiersUpdatedAtMs, remoteTiersTs);
    }
    local.updatedAtMs = Math.max(local.updatedAtMs, local.tiersUpdatedAtMs, local.hitsUpdatedAtMs);
  }
}

function buildPersistedCircuits(nowMs: number, existing?: PersistedRateLimitFile["circuits"]): PersistedRateLimitFile["circuits"] | undefined {
  const cfOut: Record<string, PersistedPolicyCircuitState> = {};
  const gwOut: Record<string, PersistedPolicyCircuitState> = {};

  if (existing?.cloudflare && typeof existing.cloudflare === "object") {
    for (const [k, v] of Object.entries(existing.cloudflare)) {
      if (v && typeof v === "object" && (Number(v.openUntilMs) || 0) > nowMs) {
        const canonical = canonicalizePolicyKey(k);
        cfOut[canonical] = { openUntilMs: Number(v.openUntilMs), status: Number(v.status) || 403 };
      }
    }
  }
  for (const [k, v] of cloudflareCircuitByPolicy.entries()) {
    if (v.openUntilMs > nowMs) {
      const prev = cfOut[k];
      if (!prev || v.openUntilMs > prev.openUntilMs) {
        cfOut[k] = { openUntilMs: v.openUntilMs, status: v.status };
      }
    } else {
      cloudflareCircuitByPolicy.delete(k);
    }
  }

  if (existing?.gateway && typeof existing.gateway === "object") {
    for (const [k, v] of Object.entries(existing.gateway)) {
      if (v && typeof v === "object" && (Number(v.openUntilMs) || 0) > nowMs) {
        const canonical = canonicalizePolicyKey(k);
        gwOut[canonical] = { openUntilMs: Number(v.openUntilMs), status: Number(v.status) || 503 };
      }
    }
  }
  for (const [k, v] of gatewayCircuitByPolicy.entries()) {
    if (v.openUntilMs > nowMs) {
      const prev = gwOut[k];
      if (!prev || v.openUntilMs > prev.openUntilMs) {
        gwOut[k] = { openUntilMs: v.openUntilMs, status: v.status };
      }
    }
  }

  const hasCf = Object.keys(cfOut).length > 0;
  const hasGw = Object.keys(gwOut).length > 0;
  if (!hasCf && !hasGw) return undefined;
  return {
    ...(hasCf ? { cloudflare: cfOut } : {}),
    ...(hasGw ? { gateway: gwOut } : {}),
  };
}

function syncPolicyStateToDiskUnlocked(
  statePath: string,
  nowMs: number,
  opts?: { stripHit?: { policy: string; ts: number } },
): boolean {
  const read = readTrade2RateLimitStateFileDetailed<PersistedRateLimitFile>(statePath);
  if (!read.missing && read.error !== null) {
    if (!loggedRateLimitReadError) {
      loggedRateLimitReadError = true;
      console.error("[exile-mcp] Failed to read rate-limit state file; refusing to overwrite existing state:", read.error.message);
    }
    return false;
  }

  const existing = read.state && read.state.v === 1 ? read.state : null;
  const outPolicies: PersistedRateLimitFile["policies"] = {};
  if (existing?.policies && typeof existing.policies === "object") {
    for (const [k, v] of Object.entries(existing.policies)) {
      if (v && typeof v === "object") {
        outPolicies[canonicalizePolicyKey(k)] = v;
      }
    }
  }

  if (opts?.stripHit) {
    const prev = outPolicies[opts.stripHit.policy];
    if (prev && Array.isArray(prev.hitRecords)) {
      const idx = findLastHitIndex(prev.hitRecords, opts.stripHit.ts);
      if (idx >= 0) {
        const nextHits = prev.hitRecords.slice();
        nextHits.splice(idx, 1);
        outPolicies[opts.stripHit.policy] = { ...prev, hitRecords: nextHits };
      }
    }
  }

  for (const [policyKey, local] of rateStateByPolicy.entries()) {
    pruneHitRecords(local, nowMs);
    const prev = outPolicies[policyKey];
    const cutoff = computeHitCutoffMs(nowMs, local.tiers, prev?.tiers);
    const mergedHits = mergeHitRecords(local.hitRecords, prev?.hitRecords ?? [], cutoff);
    const blockedUntilMs = Math.max(local.blockedUntilMs, prev?.blockedUntilMs ?? 0);

    const prevTs = prev ? extractRemoteTimestamps(prev) : { tiersUpdatedAtMs: 0, hitsUpdatedAtMs: 0 };
    const prevObserved = Boolean(prev?.hasObservedHeaders && Array.isArray(prev.tiers) && prev.tiers.length > 0);
    const localObserved = Boolean(local.hasObservedHeaders && local.tiers.length > 0);

    let keepTiers: RateLimitTierState[];
    let keepObserved: boolean;
    let tiersUpdatedAtMs: number;
    if (prevObserved && !localObserved) {
      keepTiers = prev!.tiers;
      keepObserved = true;
      tiersUpdatedAtMs = prevTs.tiersUpdatedAtMs;
    } else if (localObserved && !prevObserved) {
      keepTiers = local.tiers;
      keepObserved = true;
      tiersUpdatedAtMs = local.tiersUpdatedAtMs;
    } else if (prevObserved && localObserved) {
      if (prevTs.tiersUpdatedAtMs > local.tiersUpdatedAtMs) {
        keepTiers = prev!.tiers;
        tiersUpdatedAtMs = prevTs.tiersUpdatedAtMs;
      } else {
        keepTiers = local.tiers;
        tiersUpdatedAtMs = local.tiersUpdatedAtMs;
      }
      keepObserved = true;
    } else {
      keepTiers = local.tiers;
      keepObserved = false;
      tiersUpdatedAtMs = 0;
    }

    const hitsUpdatedAtMs = Math.max(local.hitsUpdatedAtMs, prevTs.hitsUpdatedAtMs);
    const updatedAtMs = Math.max(local.updatedAtMs, prev?.updatedAtMs ?? 0, tiersUpdatedAtMs, hitsUpdatedAtMs);
    if (mergedHits.length > 0 || blockedUntilMs > nowMs || keepObserved) {
      outPolicies[policyKey] = {
        blockedUntilMs,
        hitRecords: mergedHits,
        tiers: keepTiers.map((t) => ({ ...t })),
        hasObservedHeaders: keepObserved,
        updatedAtMs,
        tiersUpdatedAtMs,
        hitsUpdatedAtMs,
      };
    }
  }

  const existingIpPenalty =
    existing && typeof existing.ipPenaltyUntilMs === "number" && Number.isFinite(existing.ipPenaltyUntilMs)
      ? existing.ipPenaltyUntilMs
      : 0;
  const mergedIpPenalty = Math.max(ipPenaltyUntilMs, existingIpPenalty);
  const outIpPenalty = mergedIpPenalty > nowMs ? mergedIpPenalty : undefined;
  const outCircuits = buildPersistedCircuits(nowMs, existing?.circuits);

  const payload: PersistedRateLimitFile = {
    v: 1,
    ...(outIpPenalty !== undefined ? { ipPenaltyUntilMs: outIpPenalty } : {}),
    ...(outCircuits ? { circuits: outCircuits } : {}),
    policies: outPolicies,
  };
  const ok = writeTrade2RateLimitStateFile(statePath, payload);
  if (!ok && !loggedRateLimitWriteError) {
    loggedRateLimitWriteError = true;
    console.error("[exile-mcp] Failed to persist rate-limit state file:", statePath);
  }
  return ok;
}

function findLastHitIndex(hits: HitRecord[], ts: number): number {
  for (let i = hits.length - 1; i >= 0; i--) {
    if (hits[i]!.ts === ts) return i;
  }
  return -1;
}

function effectiveSyncNowMs(targetUntilMs: number, explicitNowMs?: number): number {
  if (explicitNowMs !== undefined) return explicitNowMs;
  const realNow = Date.now();
  // Preserve fake-clock timestamps used in deterministic unit tests (far in the past relative to wall clock).
  if (targetUntilMs > 0 && targetUntilMs < realNow - 86_400_000) {
    return Math.max(0, targetUntilMs - 1);
  }
  return realNow;
}

/** Records a policy hit timestamp without modifying `tiersUpdatedAtMs` or observed tier metadata. */
export function recordPolicyHit(
  canonicalPolicy: string,
  nowMs: number,
  statePath: string | null,
): void {
  const key = canonicalizePolicyKey(canonicalPolicy);
  const state = getOrCreatePolicyState(key);
  state.hitRecords.push({ ts: nowMs, nonce: randomBytes(3).toString("hex") });
  state.hitsUpdatedAtMs = Math.max(state.hitsUpdatedAtMs, nowMs);
  state.updatedAtMs = Math.max(state.updatedAtMs, state.tiersUpdatedAtMs, state.hitsUpdatedAtMs);
  pruneHitRecords(state, nowMs);
  if (statePath) {
    touchedRateLimitStatePaths.add(statePath);
    syncPolicyStateToDisk(statePath, nowMs);
  }
}

/**
 * Atomically checks circuits, global IP pause, blocked cooldowns, sliding-window tiers, and optional
 * inter-request spacing, recording a hit ONLY when `waitMs === 0`.
 */
export function tryReservePolicyHit(
  policy: string,
  nowMs: number,
  statePath: string | null,
  opts?: { minSpacingMs?: number },
): ReservePolicyHitResult {
  const canonical = canonicalizePolicyKey(policy);
  const minSpacingMs =
    opts?.minSpacingMs !== undefined ? Math.max(0, opts.minSpacingMs) : defaultMinSpacingMsForPolicy(canonical);

  const run = (): ReservePolicyHitResult => {
    if (statePath) {
      touchedRateLimitStatePaths.add(statePath);
      syncPolicyStateFromDisk(statePath, nowMs);
    }
    const state = getOrCreatePolicyState(canonical);
    pruneHitRecords(state, nowMs);
    const est = estimateWaitMs(canonical, nowMs, { minSpacingMs });
    const blockedUntilMs = Math.max(state.blockedUntilMs, ipPenaltyUntilMs > nowMs ? ipPenaltyUntilMs : 0);
    if (est.waitMs > 0) {
      return {
        granted: false,
        waitMs: est.waitMs,
        circuit: est.circuit,
        blockedUntilMs,
        hitTsMs: null,
      };
    }

    state.hitRecords.push({ ts: nowMs, nonce: randomBytes(3).toString("hex") });
    state.hitsUpdatedAtMs = Math.max(state.hitsUpdatedAtMs, nowMs);
    state.updatedAtMs = Math.max(state.updatedAtMs, state.tiersUpdatedAtMs, state.hitsUpdatedAtMs);
    pruneHitRecords(state, nowMs);
    if (statePath) {
      syncPolicyStateToDiskUnlocked(statePath, nowMs);
    }
    return {
      granted: true,
      waitMs: 0,
      circuit: null,
      blockedUntilMs,
      hitTsMs: nowMs,
    };
  };

  if (statePath) {
    return withTrade2AdvisoryLockSync(resolveTrade2RateLimitLockPath(statePath), run);
  }
  return run();
}

/** Releases a previously reserved hit timestamp when a caller aborts locally before sending HTTP. */
export function releaseReservedPolicyHit(policy: string, hitTsMs: number, statePath: string | null): void {
  const canonical = canonicalizePolicyKey(policy);
  const run = (): void => {
    const state = rateStateByPolicy.get(canonical);
    if (state) {
      const idx = findLastHitIndex(state.hitRecords, hitTsMs);
      if (idx >= 0) {
        state.hitRecords.splice(idx, 1);
      }
    }
    if (statePath) {
      touchedRateLimitStatePaths.add(statePath);
      syncPolicyStateToDiskUnlocked(statePath, effectiveSyncNowMs(hitTsMs), {
        stripHit: { policy: canonical, ts: hitTsMs },
      });
    }
  };
  if (statePath) {
    withTrade2AdvisoryLockSync(resolveTrade2RateLimitLockPath(statePath), run);
  } else {
    run();
  }
}

/** Monotonically raises `blockedUntilMs` (and optional global IP pause) in memory and persists to disk. */
export function persistPolicyBlockedUntil(
  policy: string,
  blockedUntilMs: number,
  statePath: string | null,
  opts?: { globalIpPauseMs?: number },
): void {
  const canonical = canonicalizePolicyKey(policy);
  const state = getOrCreatePolicyState(canonical);
  if (Number.isFinite(blockedUntilMs) && blockedUntilMs > state.blockedUntilMs) {
    state.blockedUntilMs = blockedUntilMs;
  }
  let targetUntil = blockedUntilMs;
  if (opts?.globalIpPauseMs && Number.isFinite(opts.globalIpPauseMs) && opts.globalIpPauseMs > 0) {
    const pauseMs = Math.min(Math.round(opts.globalIpPauseMs), GLOBAL_IP_PENALTY_CAP_MS);
    const realNow = Date.now();
    const refNow =
      blockedUntilMs > 0 && blockedUntilMs < realNow - 86_400_000
        ? Math.max(0, blockedUntilMs - pauseMs)
        : realNow;
    const candidateIpUntil = refNow + pauseMs;
    ipPenaltyUntilMs = Math.max(ipPenaltyUntilMs, candidateIpUntil);
    targetUntil = Math.max(targetUntil, candidateIpUntil);
  }
  if (statePath) {
    touchedRateLimitStatePaths.add(statePath);
    syncPolicyStateToDisk(statePath, effectiveSyncNowMs(targetUntil));
  }
}

/** Syncs persisted Cloudflare/gateway circuits and global IP penalty state from disk before fast-fail checks. */
export function syncPolicyCircuitsFromDisk(statePath: string | null, nowMs = Date.now()): void {
  if (!statePath) return;
  const read = readTrade2RateLimitStateFileDetailed<PersistedRateLimitFile>(statePath);
  if (!read.state || read.state.v !== 1) return;
  mergePersistedEnvelopesIntoMemory(read.state, nowMs);
}

/** Persists a Cloudflare or gateway circuit expiry monotonically in memory and on disk. */
export function persistPolicyCircuit(
  policy: string,
  kind: "cloudflare" | "gateway",
  untilMs: number,
  statePath: string | null,
  status?: number,
): void {
  if (!Number.isFinite(untilMs) || untilMs <= 0) return;
  const canonical = canonicalizePolicyKey(policy);
  if (kind === "cloudflare") {
    const prev = cloudflareCircuitByPolicy.get(canonical);
    if (!prev || untilMs > prev.openUntilMs) {
      cloudflareCircuitByPolicy.set(canonical, {
        openUntilMs: untilMs,
        status: status ?? prev?.status ?? 403,
      });
    }
  } else {
    const prev = gatewayCircuitByPolicy.get(canonical);
    if (!prev || untilMs > prev.openUntilMs) {
      gatewayCircuitByPolicy.set(canonical, {
        openUntilMs: untilMs,
        status: status ?? prev?.status ?? 503,
        consecutiveExhausted: Math.max(2, prev?.consecutiveExhausted ?? 0),
      });
    }
  }
  if (statePath) {
    touchedRateLimitStatePaths.add(statePath);
    syncPolicyStateToDisk(statePath, effectiveSyncNowMs(untilMs));
  }
}

/** Pre-flight check against current observed/default tier ceilings to avoid doomed multi-call sweeps. */
export function canAffordBudget(
  policy: string,
  cost: number,
  nowMs = Date.now(),
): { ok: boolean; remaining: number; waitMs: number; tier?: string } {
  const canonical = canonicalizePolicyKey(policy);
  const needed = Math.max(0, Math.ceil(Number.isFinite(cost) ? cost : 0));
  const est = estimateWaitMs(canonical, nowMs);
  if (est.circuit !== "none" || est.blockedWaitMs > 0) {
    return { ok: false, remaining: 0, waitMs: est.waitMs, tier: est.circuit };
  }

  const state = rateStateByPolicy.get(canonical);
  const tiers = state ? state.tiers : defaultTiersForPolicy(canonical);
  let minRemaining = Infinity;
  let maxWaitMs = 0;
  let limitingTier: string | undefined;

  for (const tier of tiers) {
    if (tier.maxHits <= 0 || tier.periodSec <= 0) continue;
    const periodMs = tier.periodSec * 1000;
    const ceiling = effectiveTierCeiling(tier);
    const used = state ? countTierUsage(state, tier, nowMs) : 0;
    const remaining = Math.max(0, ceiling - used);
    const label = `${tier.rule}:${tier.maxHits}:${tier.periodSec}`;

    if (tier.activePenaltySec > 0) {
      const penaltyUntil = tier.observedAtMs + tier.activePenaltySec * 1000;
      if (penaltyUntil > nowMs && penaltyUntil - nowMs > maxWaitMs) {
        maxWaitMs = penaltyUntil - nowMs;
        limitingTier = label;
      }
    }

    if (remaining < minRemaining) {
      minRemaining = remaining;
      if (remaining < needed && !limitingTier) {
        limitingTier = label;
      }
    }

    if (remaining < needed && state) {
      const windowStart = nowMs - periodMs;
      const expirations: number[] = [];
      for (const hit of state.hitRecords) {
        if (hit.ts > windowStart && hit.ts <= nowMs) {
          expirations.push(hit.ts + periodMs);
        }
      }
      pushExternalHitExpirations(expirations, tier, nowMs);
      expirations.sort((a, b) => a - b);
      const deficit = needed - remaining;
      const waitForIdx = Math.min(expirations.length - 1, deficit - 1);
      const tierWait =
        ceiling < needed
          ? periodMs
          : waitForIdx >= 0
            ? Math.max(0, expirations[waitForIdx]! - nowMs)
            : periodMs;
      if (tierWait > maxWaitMs) {
        maxWaitMs = tierWait;
        limitingTier = label;
      }
    } else if (remaining < needed) {
      if (periodMs > maxWaitMs) {
        maxWaitMs = periodMs;
        limitingTier = label;
      }
    }
  }

  const normalizedRemaining = minRemaining === Infinity ? 0 : minRemaining;
  const ok = normalizedRemaining >= needed && maxWaitMs === 0;
  return {
    ok,
    remaining: normalizedRemaining,
    waitMs: ok ? 0 : maxWaitMs,
    ...(limitingTier ? { tier: limitingTier } : {}),
  };
}

export function syncPolicyStateFromDisk(statePath: string, nowMs: number): void {
  const read = readTrade2RateLimitStateFileDetailed<PersistedRateLimitFile>(statePath);
  if (!read.state || read.state.v !== 1) return;
  mergePersistedEnvelopesIntoMemory(read.state, nowMs);
}

export function syncPolicyStateToDisk(statePath: string, nowMs: number): void {
  const lockPath = resolveTrade2RateLimitLockPath(statePath);
  withTrade2AdvisoryLockSync(lockPath, () => {
    syncPolicyStateToDiskUnlocked(statePath, nowMs);
  });
}

export function trackRateLimitStatePath(statePath: string): void {
  touchedRateLimitStatePaths.add(statePath);
}

/** Returns the epoch-ms until which a policy's gateway circuit is open (0 when closed). */
export function getTrade2GatewayCircuitUntilMs(policyKey: string, nowMs = Date.now()): number {
  const key = canonicalizePolicyKey(policyKey);
  const circuit = gatewayCircuitByPolicy.get(key);
  if (!circuit) return 0;
  if (circuit.openUntilMs <= nowMs) {
    if (circuit.openUntilMs > 0) gatewayCircuitByPolicy.delete(key);
    return 0;
  }
  return circuit.openUntilMs;
}

export function getTrade2GatewayCircuit(policyKey: string, nowMs = Date.now()): GatewayCircuitState | null {
  const key = canonicalizePolicyKey(policyKey);
  const circuit = gatewayCircuitByPolicy.get(key);
  if (!circuit || circuit.openUntilMs <= nowMs) {
    if (circuit && circuit.openUntilMs > 0 && circuit.openUntilMs <= nowMs) {
      gatewayCircuitByPolicy.delete(key);
    }
    return null;
  }
  return circuit;
}

/**
 * Records an exhausted 502/503/504 gateway failure for a policy.
 * Opens the 60s circuit breaker after retries are exhausted on repeated failures
 * (`maxRetries >= 1` exhausted counts as multiple attempts; `maxRetries === 0` requires >= 2 consecutive exhausted requests).
 */
export function recordGatewayExhaustedFailure(
  policyKey: string,
  status: number,
  attemptsUsed: number,
  nowMs: number,
  statePath?: string | null,
): { opened: boolean; openUntilMs: number } {
  const key = canonicalizePolicyKey(policyKey);
  const prev = gatewayCircuitByPolicy.get(key);
  const consecutiveExhausted = (prev?.consecutiveExhausted ?? 0) + 1;
  const shouldOpen = consecutiveExhausted >= 2 || attemptsUsed >= 2;
  const openUntilMs = shouldOpen ? nowMs + GATEWAY_CIRCUIT_COOLDOWN_MS : 0;
  gatewayCircuitByPolicy.set(key, {
    openUntilMs,
    status,
    consecutiveExhausted,
  });
  if (shouldOpen && statePath) {
    persistPolicyCircuit(key, "gateway", openUntilMs, statePath, status);
  }
  return { opened: shouldOpen, openUntilMs };
}

export function clearGatewayCircuit(policyKey: string): void {
  gatewayCircuitByPolicy.delete(canonicalizePolicyKey(policyKey));
}

/** Opens a fail-closed 5-minute circuit breaker after a Cloudflare challenge response. */
export function openCloudflareCircuit(
  policyKey: string,
  status: number,
  nowMs = Date.now(),
  statePath?: string | null,
): number {
  const key = canonicalizePolicyKey(policyKey);
  const openUntilMs = nowMs + CLOUDFLARE_CIRCUIT_COOLDOWN_MS;
  cloudflareCircuitByPolicy.set(key, { openUntilMs, status });
  if (statePath) {
    persistPolicyCircuit(key, "cloudflare", openUntilMs, statePath, status);
  }
  return openUntilMs;
}

export function getTrade2CloudflareCircuit(policyKey: string, nowMs = Date.now()): CloudflareCircuitState | null {
  const key = canonicalizePolicyKey(policyKey);
  const circuit = cloudflareCircuitByPolicy.get(key);
  if (!circuit) return null;
  if (circuit.openUntilMs <= nowMs) {
    cloudflareCircuitByPolicy.delete(key);
    return null;
  }
  return circuit;
}

/** Returns clean ETA breakdown for the next available dispatch slot on a policy. */
export function estimateWaitMs(
  policyKey: string,
  nowMs = Date.now(),
  opts?: { minSpacingMs?: number },
): Trade2WaitEstimate {
  const key = canonicalizePolicyKey(policyKey);
  const cf = getTrade2CloudflareCircuit(key, nowMs);
  if (cf) {
    const wait = Math.max(0, cf.openUntilMs - nowMs);
    return { waitMs: wait, blockedWaitMs: 0, tierWaitMs: 0, circuitWaitMs: wait, circuit: "cloudflare" };
  }
  const gw = getTrade2GatewayCircuit(key, nowMs);
  if (gw) {
    const wait = Math.max(0, gw.openUntilMs - nowMs);
    return { waitMs: wait, blockedWaitMs: 0, tierWaitMs: 0, circuitWaitMs: wait, circuit: "gateway" };
  }
  const globalPenaltyWaitMs = ipPenaltyUntilMs > nowMs ? ipPenaltyUntilMs - nowMs : 0;
  const state = rateStateByPolicy.get(key);
  if (!state) {
    return {
      waitMs: globalPenaltyWaitMs,
      blockedWaitMs: globalPenaltyWaitMs,
      tierWaitMs: 0,
      circuitWaitMs: 0,
      circuit: globalPenaltyWaitMs > 0 ? "rate_limit_penalty" : "none",
    };
  }
  const policyBlockedWaitMs = state.blockedUntilMs > nowMs ? state.blockedUntilMs - nowMs : 0;
  const blockedWaitMs = Math.max(policyBlockedWaitMs, globalPenaltyWaitMs);
  const tierWaitMs = computeTierWaitMs(state, nowMs);
  const spacingWaitMs = opts?.minSpacingMs ? computeMinSpacingWaitMs(state, nowMs, opts.minSpacingMs) : 0;
  const waitMs = Math.max(blockedWaitMs, tierWaitMs, spacingWaitMs);
  return {
    waitMs,
    blockedWaitMs,
    tierWaitMs,
    circuitWaitMs: 0,
    circuit: blockedWaitMs > 0 ? "rate_limit_penalty" : "none",
  };
}

/** Remaining rate-limit cooldown in milliseconds for a Trade2 policy key (0 if not blocked). */
export function getTrade2RateLimitCooldownMs(policyKey = "trade-search", nowMs = Date.now()): number {
  return estimateWaitMs(policyKey, nowMs).waitMs;
}

export function getAllTrackedPolicies(): string[] {
  return Array.from(new Set<string>([...rateStateByPolicy.keys(), ...policyCounters.keys()]));
}

export function getPolicyRateStateSnapshot(policyKey: string): PolicyRateState | undefined {
  return rateStateByPolicy.get(canonicalizePolicyKey(policyKey));
}

export function getPolicyCounterSnapshot(policyKey: string): PolicyCounter | undefined {
  return policyCounters.get(canonicalizePolicyKey(policyKey));
}

export function resetRateLimiterState(): void {
  rateStateByPolicy.clear();
  policyCounters.clear();
  endpointToPolicyMap.clear();
  gatewayCircuitByPolicy.clear();
  cloudflareCircuitByPolicy.clear();
  ipPenaltyUntilMs = 0;
  for (const statePath of touchedRateLimitStatePaths) {
    clearTrade2RateLimitStateFile(statePath);
  }
  touchedRateLimitStatePaths.clear();
}

function parseRateLimitTriples(headerValue: string | null): Array<[number, number, number]> {
  if (!headerValue) return [];
  const triples: Array<[number, number, number]> = [];
  for (const part of headerValue.split(",")) {
    const nums = part
      .trim()
      .split(":")
      .map((s) => Number(s.trim()));
    if (nums.length === 3 && nums.every((n) => Number.isFinite(n) && n >= 0)) {
      triples.push([nums[0]!, nums[1]!, nums[2]!]);
    }
  }
  return triples;
}

function parseRuleBuckets(
  rule: RateLimitRuleKind,
  limitsHeader: string | null,
  statesHeader: string | null,
  nowMs: number,
  maxWindowWaitMs: number,
  ignoreWindowClamp = false,
): { buckets: RateLimitBucket[]; blockedUntilMs: number } {
  const limits = parseRateLimitTriples(limitsHeader);
  const states = parseRateLimitTriples(statesHeader);
  const buckets: RateLimitBucket[] = [];
  let blockedUntilMs = 0;

  // Always honor the maximum active penalty across all parsed states, even on length mismatch.
  for (const st of states) {
    const activePenaltySec = st[2];
    if (activePenaltySec > 0) {
      blockedUntilMs = Math.max(blockedUntilMs, nowMs + activePenaltySec * 1000);
    }
  }

  const pushPair = (lim: [number, number, number] | undefined, st: [number, number, number] | undefined): void => {
    const max = lim?.[0] ?? 0;
    const windowSec = lim?.[1] ?? st?.[1] ?? 0;
    const penaltySec = lim?.[2] ?? 0;
    const current = st?.[0] ?? 0;
    const activePenaltySec = st?.[2] ?? 0;

    if (max > 0 || windowSec > 0) {
      buckets.push({ max, windowSec, penaltySec, current, activePenaltySec, rule });
    }

    if (activePenaltySec > 0) {
      blockedUntilMs = Math.max(blockedUntilMs, nowMs + activePenaltySec * 1000);
    } else if (max > 0 && current >= max && windowSec > 0) {
      const waitMs = ignoreWindowClamp ? windowSec * 1000 : Math.min(windowSec * 1000, maxWindowWaitMs);
      blockedUntilMs = Math.max(blockedUntilMs, nowMs + waitMs);
    }
  };

  if (limits.length === states.length) {
    for (let i = 0; i < limits.length; i++) {
      pushPair(limits[i], states[i]);
    }
  } else if (states.length === 0) {
    for (const lim of limits) {
      pushPair(lim, undefined);
    }
  } else {
    // Mismatched lengths: never misalign tiers by index. Match only by unique windowSec.
    for (const lim of limits) {
      const matchingStates = states.filter((st) => st[1] === lim[1]);
      if (matchingStates.length === 1) {
        pushPair(lim, matchingStates[0]);
      } else {
        pushPair(lim, undefined);
      }
    }
  }

  return { buckets, blockedUntilMs };
}

function normalizeRuleLabel(raw: string): RateLimitRuleKind {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "ip") return "Ip";
  if (lower === "account") return "Account";
  return trimmed;
}

/**
 * Dynamically parses ALL rules listed in `X-Rate-Limit-Rules` (or discovered from
 * `X-Rate-Limit-<Rule>` / `X-Rate-Limit-<Rule>-State` headers).
 */
export function parseRateLimitHeaders(
  headers: Headers,
  nowMs: number,
  maxWindowWaitMs = MAX_RATE_LIMIT_WAIT_MS,
  opts?: { is429?: boolean },
): { policy: string; rules: RateLimitRuleKind[]; buckets: RateLimitBucket[]; blockedUntilMs: number } {
  const policy = headers.get("x-rate-limit-policy")?.trim() || "default";
  const rawRules = headers.get("x-rate-limit-rules")?.trim() ?? "";
  const activeRules: RateLimitRuleKind[] = [];
  const seenLower = new Set<string>();

  const addRule = (ruleRaw: string): void => {
    const label = normalizeRuleLabel(ruleRaw);
    const lower = label.toLowerCase();
    if (!lower || seenLower.has(lower)) return;
    seenLower.add(lower);
    activeRules.push(label);
  };

  if (rawRules) {
    for (const part of rawRules.split(",")) {
      addRule(part);
    }
  } else {
    // Auto-discover any x-rate-limit-<rule> / x-rate-limit-<rule>-state header
    if (headers.has("x-rate-limit-ip") || headers.has("x-rate-limit-ip-state")) addRule("Ip");
    if (headers.has("x-rate-limit-account") || headers.has("x-rate-limit-account-state")) addRule("Account");
    if (typeof headers.forEach === "function") {
      headers.forEach((_value, key) => {
        const lower = key.toLowerCase();
        if (!lower.startsWith("x-rate-limit-")) return;
        const suffix = lower.slice("x-rate-limit-".length);
        if (suffix === "policy" || suffix === "rules") return;
        const ruleName = suffix.endsWith("-state") ? suffix.slice(0, -"-state".length) : suffix;
        if (ruleName) addRule(ruleName);
      });
    }
  }

  const buckets: RateLimitBucket[] = [];
  let blockedUntilMs = 0;

  for (const rule of activeRules) {
    const lower = rule.toLowerCase();
    const res = parseRuleBuckets(
      rule,
      headers.get(`x-rate-limit-${lower}`),
      headers.get(`x-rate-limit-${lower}-state`),
      nowMs,
      maxWindowWaitMs,
      Boolean(opts?.is429),
    );
    buckets.push(...res.buckets);
    blockedUntilMs = Math.max(blockedUntilMs, res.blockedUntilMs);
  }

  return { policy, rules: activeRules, buckets, blockedUntilMs };
}

export function parseRetryAfterMs(headers: Headers, nowMs: number): number | null {
  const raw = headers.get("retry-after")?.trim();
  if (!raw) return null;
  const sec = Number(raw);
  if (Number.isFinite(sec) && sec >= 0) {
    return Math.round(sec * 1000);
  }
  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - nowMs);
  }
  return null;
}

/**
 * Updates rate-limit state from response headers with a monotonic `blockedUntilMs`
 * invariant and request `seq` guard so an out-of-order `200 OK` can NEVER clobber
 * an active `429` cooldown or overwrite newer tier state.
 */
export function updateRateState(
  canonicalPolicy: string,
  headers: Headers,
  nowMs: number,
  maxWindowWaitMs: number,
  status: number,
  statePath: string | null,
  requestSeq?: number,
): number {
  const parsed = parseRateLimitHeaders(headers, nowMs, maxWindowWaitMs, { is429: status === 429 });
  const retryMs = parseRetryAfterMs(headers, nowMs);
  const state = getOrCreatePolicyState(canonicalPolicy);
  const seq = requestSeq ?? state.nextSeq++;

  let penaltyBlockedUntil = retryMs !== null ? nowMs + retryMs : 0;
  let maxPenaltySec = retryMs !== null ? retryMs / 1000 : 0;
  for (const b of parsed.buckets) {
    if (b.activePenaltySec > 0) {
      penaltyBlockedUntil = Math.max(penaltyBlockedUntil, nowMs + b.activePenaltySec * 1000);
      maxPenaltySec = Math.max(maxPenaltySec, b.activePenaltySec);
    }
  }
  if (status === 429 && parsed.blockedUntilMs > nowMs) {
    penaltyBlockedUntil = Math.max(penaltyBlockedUntil, parsed.blockedUntilMs);
  }

  // Monotonic guard: an active cooldown (> nowMs) can only be extended, never shortened or cleared.
  const activeExisting = state.blockedUntilMs > nowMs ? state.blockedUntilMs : 0;
  const candidatePenalty = penaltyBlockedUntil > nowMs ? penaltyBlockedUntil : 0;
  state.blockedUntilMs = Math.max(activeExisting, candidatePenalty);
  if (candidatePenalty > 0) {
    state.lastPenaltySeq = Math.max(state.lastPenaltySeq, seq);
  }

  // Cross-policy global IP penalty pause when hitting a long lockout on 429.
  if (status === 429 && maxPenaltySec >= GLOBAL_IP_PENALTY_TRIGGER_SEC) {
    const pauseMs = Math.min(Math.round(maxPenaltySec * 1000), GLOBAL_IP_PENALTY_CAP_MS);
    ipPenaltyUntilMs = Math.max(ipPenaltyUntilMs, nowMs + pauseMs);
  }

  // Sequence guard: stale out-of-order responses must not overwrite newer window headers.
  const isStaleResponse = seq < state.lastHeaderSeq;
  if (!isStaleResponse && parsed.buckets.length > 0) {
    state.hasObservedHeaders = true;
    state.lastHeaderSeq = seq;
    state.tiers = parsed.buckets
      .filter((b) => b.max > 0 && b.windowSec > 0)
      .map((b) => {
        const periodMs = b.windowSec * 1000;
        const windowStart = nowMs - periodMs;
        let localCount = 0;
        for (const hit of state.hitRecords) {
          if (hit.ts > windowStart && hit.ts <= nowMs) {
            localCount++;
          }
        }
        return {
          rule: b.rule ?? "Ip",
          maxHits: b.max,
          periodSec: b.windowSec,
          penaltySec: b.penaltySec,
          externalHits: Math.max(0, b.current - localCount),
          observedAtMs: nowMs,
          activePenaltySec: b.activePenaltySec,
        };
      });
    state.tiersUpdatedAtMs = Math.max(state.tiersUpdatedAtMs, nowMs);
  }
  state.updatedAtMs = Math.max(state.updatedAtMs, state.tiersUpdatedAtMs, state.hitsUpdatedAtMs);
  pruneHitRecords(state, nowMs);

  if (statePath) {
    touchedRateLimitStatePaths.add(statePath);
    syncPolicyStateToDisk(statePath, nowMs);
  }

  return Math.max(state.blockedUntilMs, parsed.blockedUntilMs);
}
