import { randomBytes } from "node:crypto";
import { lruSet } from "../net/httpLimits.js";
import {
  clearTrade2RateLimitStateFile,
  readTrade2RateLimitStateFile,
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
const MAX_HIT_HISTORY_RETAIN_MS = 60 * 60 * 1000;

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
  nextSeq: number;
  lastHeaderSeq: number;
  lastPenaltySeq: number;
}

export interface PersistedRateLimitFile {
  v: 1;
  policies: Record<
    string,
    {
      blockedUntilMs: number;
      hitRecords: HitRecord[];
      tiers: RateLimitTierState[];
      hasObservedHeaders: boolean;
      updatedAtMs: number;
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

function defaultTiersForPolicy(canonicalPolicy: string): RateLimitTierState[] {
  if (canonicalPolicy === POLICY_TRADE_FETCH) {
    return [{ rule: "Ip", maxHits: 6, periodSec: 10, penaltySec: 10, externalHits: 0, observedAtMs: 0, activePenaltySec: 0 }];
  }
  return [{ rule: "Ip", maxHits: 4, periodSec: 10, penaltySec: 60, externalHits: 0, observedAtMs: 0, activePenaltySec: 0 }];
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

export function effectiveTierCeiling(tier: RateLimitTierState): number {
  const safetyMargin = tier.maxHits >= 12 && tier.penaltySec >= 60 ? 1 : 0;
  return Math.max(1, tier.maxHits - safetyMargin);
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
  const extActive = tier.externalHits > 0 && tier.observedAtMs + periodMs > nowMs ? tier.externalHits : 0;
  return localCount + extActive;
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
    const extExpiresAt = tier.observedAtMs + periodMs;
    if (tier.externalHits > 0 && extExpiresAt > nowMs) {
      for (let k = 0; k < tier.externalHits; k++) {
        expirations.push(extExpiresAt);
      }
    }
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

export function pruneHitRecords(state: PolicyRateState, nowMs: number): void {
  const maxPeriodMs = state.tiers.reduce((acc, t) => Math.max(acc, t.periodSec * 1000), 60_000);
  const cutoff = nowMs - Math.min(MAX_HIT_HISTORY_RETAIN_MS, Math.max(60_000, maxPeriodMs));
  if (state.hitRecords.length > 0 && state.hitRecords[0]!.ts <= cutoff) {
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
  return merged.slice(-200);
}

export function recordPolicyHit(
  canonicalPolicy: string,
  nowMs: number,
  statePath: string | null,
): void {
  const state = getOrCreatePolicyState(canonicalPolicy);
  state.hitRecords.push({ ts: nowMs, nonce: randomBytes(3).toString("hex") });
  state.updatedAtMs = Math.max(state.updatedAtMs, nowMs);
  pruneHitRecords(state, nowMs);
  if (statePath) {
    touchedRateLimitStatePaths.add(statePath);
    syncPolicyStateToDisk(statePath, nowMs);
  }
}

export function syncPolicyStateFromDisk(statePath: string, nowMs: number): void {
  const file = readTrade2RateLimitStateFile<PersistedRateLimitFile>(statePath);
  if (!file || file.v !== 1 || !file.policies || typeof file.policies !== "object") return;
  for (const [policyKey, remote] of Object.entries(file.policies)) {
    if (!remote || typeof remote !== "object") continue;
    const canonical = canonicalizePolicyKey(policyKey);
    const local = getOrCreatePolicyState(canonical);
    const maxPeriodMs = (remote.tiers ?? local.tiers).reduce(
      (acc, t) => Math.max(acc, (t.periodSec ?? 60) * 1000),
      60_000,
    );
    const cutoff = nowMs - Math.min(MAX_HIT_HISTORY_RETAIN_MS, Math.max(60_000, maxPeriodMs));
    local.blockedUntilMs = Math.max(local.blockedUntilMs, Number(remote.blockedUntilMs) || 0);
    local.hitRecords = mergeHitRecords(
      local.hitRecords,
      Array.isArray(remote.hitRecords) ? remote.hitRecords : [],
      cutoff,
    );
    if (Array.isArray(remote.tiers) && remote.tiers.length > 0 && (remote.updatedAtMs ?? 0) > local.updatedAtMs) {
      local.tiers = remote.tiers.map((t) => ({ ...t }));
      local.hasObservedHeaders = Boolean(remote.hasObservedHeaders);
      local.updatedAtMs = remote.updatedAtMs;
    }
  }
}

export function syncPolicyStateToDisk(statePath: string, nowMs: number): void {
  const lockPath = resolveTrade2RateLimitLockPath(statePath);
  withTrade2AdvisoryLockSync(lockPath, () => {
    const existing = readTrade2RateLimitStateFile<PersistedRateLimitFile>(statePath);
    const outPolicies: PersistedRateLimitFile["policies"] = {};
    if (existing && existing.v === 1 && existing.policies && typeof existing.policies === "object") {
      for (const [k, v] of Object.entries(existing.policies)) {
        if (v && typeof v === "object") {
          outPolicies[canonicalizePolicyKey(k)] = v;
        }
      }
    }
    for (const [policyKey, local] of rateStateByPolicy.entries()) {
      pruneHitRecords(local, nowMs);
      const prev = outPolicies[policyKey];
      const maxPeriodMs = local.tiers.reduce((acc, t) => Math.max(acc, t.periodSec * 1000), 60_000);
      const cutoff = nowMs - Math.min(MAX_HIT_HISTORY_RETAIN_MS, Math.max(60_000, maxPeriodMs));
      const mergedHits = mergeHitRecords(local.hitRecords, prev?.hitRecords ?? [], cutoff);
      const blockedUntilMs = Math.max(local.blockedUntilMs, prev?.blockedUntilMs ?? 0);
      const keepTiers = prev && (prev.updatedAtMs ?? 0) > local.updatedAtMs ? prev.tiers : local.tiers;
      const keepObserved =
        prev && (prev.updatedAtMs ?? 0) > local.updatedAtMs ? prev.hasObservedHeaders : local.hasObservedHeaders;
      const updatedAtMs = Math.max(local.updatedAtMs, prev?.updatedAtMs ?? 0);
      if (mergedHits.length > 0 || blockedUntilMs > nowMs || keepObserved) {
        outPolicies[policyKey] = {
          blockedUntilMs,
          hitRecords: mergedHits,
          tiers: keepTiers.map((t) => ({ ...t })),
          hasObservedHeaders: keepObserved,
          updatedAtMs,
        };
      }
    }
    writeTrade2RateLimitStateFile(statePath, { v: 1, policies: outPolicies } satisfies PersistedRateLimitFile);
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
  return { opened: shouldOpen, openUntilMs };
}

export function clearGatewayCircuit(policyKey: string): void {
  gatewayCircuitByPolicy.delete(canonicalizePolicyKey(policyKey));
}

/** Opens a fail-closed 5-minute circuit breaker after a Cloudflare challenge response. */
export function openCloudflareCircuit(policyKey: string, status: number, nowMs = Date.now()): number {
  const key = canonicalizePolicyKey(policyKey);
  const openUntilMs = nowMs + CLOUDFLARE_CIRCUIT_COOLDOWN_MS;
  cloudflareCircuitByPolicy.set(key, { openUntilMs, status });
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
export function estimateWaitMs(policyKey: string, nowMs = Date.now()): Trade2WaitEstimate {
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
  const state = rateStateByPolicy.get(key);
  if (!state) {
    return { waitMs: 0, blockedWaitMs: 0, tierWaitMs: 0, circuitWaitMs: 0, circuit: "none" };
  }
  const blockedWaitMs = state.blockedUntilMs > nowMs ? state.blockedUntilMs - nowMs : 0;
  const tierWaitMs = computeTierWaitMs(state, nowMs);
  const waitMs = Math.max(blockedWaitMs, tierWaitMs);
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
    if (nums.length === 3 && nums.every((n) => Number.isFinite(n))) {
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
): { buckets: RateLimitBucket[]; blockedUntilMs: number } {
  const limits = parseRateLimitTriples(limitsHeader);
  const states = parseRateLimitTriples(statesHeader);
  const buckets: RateLimitBucket[] = [];
  let blockedUntilMs = 0;

  for (let i = 0; i < Math.max(limits.length, states.length); i++) {
    const lim = limits[i];
    const st = states[i];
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
      blockedUntilMs = Math.max(blockedUntilMs, nowMs + Math.min(windowSec * 1000, maxWindowWaitMs));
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
  const parsed = parseRateLimitHeaders(headers, nowMs, maxWindowWaitMs);
  const retryMs = parseRetryAfterMs(headers, nowMs);
  const state = getOrCreatePolicyState(canonicalPolicy);
  const seq = requestSeq ?? state.nextSeq++;

  let penaltyBlockedUntil = retryMs !== null ? nowMs + retryMs : 0;
  for (const b of parsed.buckets) {
    if (b.activePenaltySec > 0) {
      penaltyBlockedUntil = Math.max(penaltyBlockedUntil, nowMs + b.activePenaltySec * 1000);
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
  }
  state.updatedAtMs = Math.max(state.updatedAtMs, nowMs);
  pruneHitRecords(state, nowMs);

  if (statePath) {
    touchedRateLimitStatePaths.add(statePath);
    syncPolicyStateToDisk(statePath, nowMs);
  }

  return Math.max(state.blockedUntilMs, parsed.blockedUntilMs);
}
