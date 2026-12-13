import {
  buildTrade2SearchUrl,
  resolveTrade2Sort,
  resolveTrade2StatId,
  type ResolvedTrade2Stat,
  type Trade2SearchParams,
  type Trade2SortOption,
} from "./url.js";

const DEFAULT_TRADE2_USER_AGENT = "exile-mcp/0.1.0-alpha.13 (+https://github.com/grayslawson/exile-mcp)";
const TRADE2_API_BASE = "https://www.pathofexile.com/api/trade2";
const TRADE2_WEB_BASE = "https://www.pathofexile.com/trade2/search/poe2";
const FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 100;
const DEFAULT_MAX_RETRIES = 2;
const MAX_RATE_LIMIT_WAIT_MS = 10_000;
const DEFAULT_DIVINE_IN_EX = 200;

export interface Trade2LiveSearchParams extends Trade2SearchParams {
  sort?: Trade2SortOption | string;
  limit?: number;
}

export interface Trade2SearchOptions {
  defaultLeague?: string;
  userAgent?: string;
  fetchImpl?: typeof fetch;
  bypassCache?: boolean;
  cacheTtlMs?: number;
  maxRetries?: number;
  maxWaitMs?: number;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
  divineInExalted?: number;
}

export interface Trade2ItemPrice {
  amount: number;
  currency: string;
  type: string | null;
  formatted: string;
}

export interface Trade2SearchItem {
  id: string;
  price: Trade2ItemPrice | null;
  name: string;
  baseType: string;
  ilvl: number | null;
  levelReq: number | null;
  dps: number | null;
  pdps: number | null;
  edps: number | null;
  es: number | null;
  evasion: number | null;
  armour: number | null;
  ward?: number | null;
  spirit?: number | null;
  sockets: number;
  quality: number;
  corrupted: boolean;
  sanctified?: boolean;
  desecrated?: boolean;
  mirrored?: boolean;
  implicits: string[];
  fracturedMods: string[];
  explicitMods: string[];
  desecratedMods: string[];
  runeMods?: string[];
  indexed: string | null;
  account: string | null;
  weighted_score?: number;
  score_per_exalted?: number | null;
}

export interface Trade2SearchProvenance {
  engine: "exile-mcp";
  source: "pathofexile.com/api/trade2";
  league: string;
  cached: boolean;
  fetchedAt: string;
}

export interface Trade2SearchResult {
  total: number;
  trade_url: string;
  live_url: string | null;
  full_weighted_trade_url?: string;
  league: string;
  sort: Trade2SortOption;
  items: Trade2SearchItem[];
  resolved_stats: ResolvedTrade2Stat[];
  unresolved_stats: string[];
  warnings: string[];
  provenance: Trade2SearchProvenance;
}

interface RateLimitBucket {
  max: number;
  windowSec: number;
  penaltySec: number;
  current: number;
  activePenaltySec: number;
}

interface PolicyRateState {
  blockedUntilMs: number;
}

const rateStateByPolicy = new Map<string, PolicyRateState>();
const searchCache = new Map<string, { expiresAt: number; result: Trade2SearchResult }>();

export function clearTrade2SearchCache(): void {
  searchCache.clear();
}

export function resetTrade2RateLimitState(): void {
  rateStateByPolicy.clear();
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

export function parseRateLimitHeaders(
  headers: Headers,
  nowMs: number,
): { policy: string; buckets: RateLimitBucket[]; blockedUntilMs: number } {
  const policy = headers.get("x-rate-limit-policy")?.trim() || "default";
  const limits = parseRateLimitTriples(headers.get("x-rate-limit-ip") ?? headers.get("x-rate-limit-account"));
  const states = parseRateLimitTriples(
    headers.get("x-rate-limit-ip-state") ?? headers.get("x-rate-limit-account-state"),
  );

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
      buckets.push({ max, windowSec, penaltySec, current, activePenaltySec });
    }

    if (activePenaltySec > 0) {
      blockedUntilMs = Math.max(blockedUntilMs, nowMs + activePenaltySec * 1000);
    } else if (max > 0 && current >= max && windowSec > 0) {
      // At ceiling on this bucket; pause politely before the next call against this policy.
      blockedUntilMs = Math.max(blockedUntilMs, nowMs + Math.min(windowSec * 1000, MAX_RATE_LIMIT_WAIT_MS));
    }
  }

  return { policy, buckets, blockedUntilMs };
}

function parseRetryAfterMs(headers: Headers, nowMs: number): number | null {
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

function updateRateState(policyKey: string, headers: Headers, nowMs: number): number {
  const parsed = parseRateLimitHeaders(headers, nowMs);
  const retryMs = parseRetryAfterMs(headers, nowMs);
  const effectiveBlockedUntil = Math.max(
    parsed.blockedUntilMs,
    retryMs !== null ? nowMs + retryMs : 0,
  );
  if (effectiveBlockedUntil > nowMs) {
    rateStateByPolicy.set(policyKey, { blockedUntilMs: effectiveBlockedUntil });
  } else {
    rateStateByPolicy.delete(policyKey);
  }
  return effectiveBlockedUntil;
}

async function fetchTrade2WithRateLimit(
  url: string,
  init: RequestInit,
  policyKey: string,
  fallbackUrl: string,
  opts: {
    fetchImpl: typeof fetch;
    sleepImpl: (ms: number) => Promise<void>;
    nowImpl: () => number;
    maxRetries: number;
    maxWaitMs: number;
  },
): Promise<Response> {
  for (let attempt = 0; attempt <= opts.maxRetries; attempt++) {
    if (attempt === 0) {
      const now = opts.nowImpl();
      const state = rateStateByPolicy.get(policyKey);
      if (state && state.blockedUntilMs > now) {
        const waitMs = state.blockedUntilMs - now;
        if (waitMs > opts.maxWaitMs) {
          throw new Error(
            `PoE2 Trade2 rate limit cooldown active (~${Math.ceil(waitMs / 1000)}s remaining). Open search directly in browser: ${fallbackUrl}`,
          );
        }
        await opts.sleepImpl(waitMs);
      }
    }

    const res = await opts.fetchImpl(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });

    const afterNow = opts.nowImpl();
    const blockedUntil = updateRateState(policyKey, res.headers, afterNow);

    if (res.status !== 429) {
      return res;
    }

    const retryAfterMs = parseRetryAfterMs(res.headers, afterNow);
    const waitMs = Math.max(
      100,
      retryAfterMs ?? (blockedUntil > afterNow ? blockedUntil - afterNow : 2000),
    );

    if (attempt >= opts.maxRetries || waitMs > opts.maxWaitMs) {
      throw new Error(
        `PoE2 Trade2 rate limit exceeded (HTTP 429; retry after ~${Math.ceil(waitMs / 1000)}s). Open search directly in browser: ${fallbackUrl}`,
      );
    }

    await opts.sleepImpl(waitMs);
  }

  throw new Error(`PoE2 Trade2 request failed after retries. Open search directly in browser: ${fallbackUrl}`);
}

function cleanTrade2Markup(raw: string): string {
  return raw
    .replace(/\[([A-Za-z][A-Za-z0-9_]*)\|([^\]]+)\]/g, "$2")
    .replace(/\[([A-Za-z][A-Za-z0-9_ ]*)\]/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function formatPriceCurrencyShort(currency: string): string {
  const c = currency.trim().toLowerCase();
  if (c === "exalted" || c === "exalted-orb") return "ex";
  if (c === "divine" || c === "divine-orb") return "div";
  if (c === "chaos" || c === "chaos-orb") return "chaos";
  if (c === "alch" || c === "orb-of-alchemy") return "alch";
  if (c === "annul" || c === "orb-of-annulment") return "annul";
  if (c === "vaal" || c === "vaal-orb") return "vaal";
  if (c === "mirror" || c === "mirror-of-kalandra") return "mirror";
  return c;
}

function extractModText(entry: unknown): {
  text: string;
  bucket: "fractured" | "desecrated" | "implicit" | "explicit" | null;
} | null {
  if (typeof entry === "string") {
    const cleaned = cleanTrade2Markup(entry);
    return cleaned ? { text: cleaned, bucket: null } : null;
  }
  if (!entry || typeof entry !== "object") return null;
  const obj = entry as Record<string, unknown>;
  const rawText =
    typeof obj.description === "string"
      ? obj.description
      : typeof obj.text === "string"
        ? obj.text
        : "";
  const cleaned = cleanTrade2Markup(rawText);
  if (!cleaned) return null;

  const flags = obj.flags && typeof obj.flags === "object" ? (obj.flags as Record<string, unknown>) : undefined;
  const domain = typeof obj.domain === "string" ? obj.domain.toLowerCase() : "";

  if (flags?.fractured === true || domain === "fractured") {
    return { text: cleaned, bucket: "fractured" };
  }
  if (flags?.desecrated === true || domain === "desecrated") {
    return { text: cleaned, bucket: "desecrated" };
  }
  if (domain === "implicit") {
    return { text: cleaned, bucket: "implicit" };
  }
  return { text: cleaned, bucket: null };
}

function extractModArray(raw: unknown): Array<{
  text: string;
  bucket: "fractured" | "desecrated" | "implicit" | "explicit" | null;
}> {
  if (!Array.isArray(raw)) return [];
  const out: Array<{
    text: string;
    bucket: "fractured" | "desecrated" | "implicit" | "explicit" | null;
  }> = [];
  for (const entry of raw) {
    const parsed = extractModText(entry);
    if (parsed) out.push(parsed);
  }
  return out;
}

function parseFirstNumber(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string") return null;
  const m = raw.match(/-?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

interface RawPropOrReq {
  name?: unknown;
  type?: unknown;
  values?: unknown;
}

function readPropNumber(
  list: unknown,
  match: { type?: number; namePattern?: RegExp },
): number | null {
  if (!Array.isArray(list)) return null;
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const p = entry as RawPropOrReq;
    const typeMatches = match.type !== undefined && p.type === match.type;
    const cleanName = typeof p.name === "string" ? cleanTrade2Markup(p.name) : "";
    const nameMatches = match.namePattern ? match.namePattern.test(cleanName) : false;
    if (!typeMatches && !nameMatches) continue;
    if (!Array.isArray(p.values) || p.values.length === 0) continue;
    const firstTuple = p.values[0];
    const val = Array.isArray(firstTuple) ? firstTuple[0] : firstTuple;
    const parsed = parseFirstNumber(val);
    if (parsed !== null) return parsed;
  }
  return null;
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function pushUnique(target: string[], value: string): void {
  if (!target.includes(value)) target.push(value);
}

export function normalizeTrade2Item(rawEntry: unknown): Trade2SearchItem | null {
  if (!rawEntry || typeof rawEntry !== "object") return null;
  const entry = rawEntry as Record<string, unknown>;
  const item = entry.item && typeof entry.item === "object" ? (entry.item as Record<string, unknown>) : null;
  if (!item) return null;

  const listing = entry.listing && typeof entry.listing === "object" ? (entry.listing as Record<string, unknown>) : {};
  const rawPrice =
    listing.price && typeof listing.price === "object" ? (listing.price as Record<string, unknown>) : null;

  let price: Trade2ItemPrice | null = null;
  if (rawPrice && typeof rawPrice.amount === "number" && Number.isFinite(rawPrice.amount) && typeof rawPrice.currency === "string") {
    const currency = rawPrice.currency.trim();
    const short = formatPriceCurrencyShort(currency);
    const amount = rawPrice.amount;
    price = {
      amount,
      currency,
      type: typeof rawPrice.type === "string" ? rawPrice.type : null,
      formatted: `${amount} ${short}`,
    };
  }

  const extended =
    item.extended && typeof item.extended === "object" ? (item.extended as Record<string, unknown>) : {};

  const implicits: string[] = [];
  const fracturedMods: string[] = [];
  const explicitMods: string[] = [];
  const desecratedMods: string[] = [];
  const runeMods: string[] = [];

  for (const m of extractModArray(item.implicitMods)) {
    pushUnique(implicits, m.text);
  }
  for (const m of extractModArray(item.fracturedMods)) {
    pushUnique(fracturedMods, m.text);
  }
  for (const m of extractModArray(item.desecratedMods)) {
    pushUnique(desecratedMods, m.text);
  }
  for (const m of extractModArray(item.runeMods)) {
    pushUnique(runeMods, m.text);
  }
  for (const m of extractModArray(item.explicitMods)) {
    if (m.bucket === "fractured") {
      pushUnique(fracturedMods, m.text);
    } else if (m.bucket === "desecrated") {
      pushUnique(desecratedMods, m.text);
    } else {
      pushUnique(explicitMods, m.text);
    }
  }

  const rawName = typeof item.name === "string" ? item.name.trim() : "";
  const rawTypeLine = typeof item.typeLine === "string" ? item.typeLine.trim() : "";
  const rawBaseType = typeof item.baseType === "string" ? item.baseType.trim() : "";

  const name = rawName || rawTypeLine || rawBaseType || "";
  const baseType = rawBaseType || rawTypeLine || rawName || "";

  const accountObj =
    listing.account && typeof listing.account === "object" ? (listing.account as Record<string, unknown>) : null;

  const quality = readPropNumber(item.properties, { type: 6, namePattern: /\bquality\b/i }) ?? 0;
  const levelReq = readPropNumber(item.requirements, { type: 62, namePattern: /^level$/i });

  const es = finiteOrNull(extended.es) ?? readPropNumber(item.properties, { type: 18, namePattern: /\benergy shield\b/i });
  const evasion = finiteOrNull(extended.ev) ?? readPropNumber(item.properties, { type: 17, namePattern: /\bevasion\b/i });
  const armour = finiteOrNull(extended.ar) ?? readPropNumber(item.properties, { type: 16, namePattern: /\barmour\b/i });
  const ward = finiteOrNull(extended.ward) ?? readPropNumber(item.properties, { namePattern: /\bward\b/i });
  const spirit = finiteOrNull(extended.spirit) ?? readPropNumber(item.properties, { namePattern: /\bspirit\b/i });

  const sockets = Array.isArray(item.sockets) ? item.sockets.length : 0;
  const sanctified = item.sanctified === true;
  const desecrated = item.desecrated === true || desecratedMods.length > 0;
  const mirrored = item.mirrored === true;

  return {
    id: typeof entry.id === "string" ? entry.id : typeof item.id === "string" ? item.id : "",
    price,
    name,
    baseType,
    ilvl: finiteOrNull(item.ilvl),
    levelReq,
    dps: finiteOrNull(extended.dps),
    pdps: finiteOrNull(extended.pdps),
    edps: finiteOrNull(extended.edps),
    es,
    evasion,
    armour,
    ...(ward !== null ? { ward } : {}),
    ...(spirit !== null ? { spirit } : {}),
    sockets,
    quality,
    corrupted: Boolean(item.corrupted),
    ...(sanctified ? { sanctified: true } : {}),
    ...(desecrated && item.desecrated === true ? { desecrated: true } : {}),
    ...(mirrored ? { mirrored: true } : {}),
    implicits,
    fracturedMods,
    explicitMods,
    desecratedMods,
    ...(runeMods.length > 0 ? { runeMods } : {}),
    indexed: typeof listing.indexed === "string" ? listing.indexed : null,
    account: accountObj && typeof accountObj.name === "string" ? accountObj.name : null,
  };
}

export function isTrade2ComplexityError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return /Query is too complex/i.test(msg);
}

function priceToExalted(price: Trade2ItemPrice | null, divineInEx: number): number | null {
  if (!price || !Number.isFinite(price.amount) || price.amount <= 0) return null;
  const cur = price.currency.trim().toLowerCase();
  if (cur === "exalted" || cur === "exalted-orb") return price.amount;
  if (cur === "divine" || cur === "divine-orb") return price.amount * divineInEx;
  if (cur === "chaos" || cur === "chaos-orb") return price.amount;
  if (cur === "annul" || cur === "orb-of-annulment") return price.amount * 5;
  if (cur === "vaal" || cur === "vaal-orb") return price.amount;
  if (cur === "alch" || cur === "orb-of-alchemy" || cur === "regal" || cur === "regal-orb") return price.amount * 0.5;
  if (cur === "mirror" || cur === "mirror-of-kalandra") return price.amount * divineInEx * 500;
  return price.amount;
}

function extractModMagnitude(modText: string): number {
  const rangeMatch = modText.match(/(-?\d+(?:\.\d+)?)\s+to\s+(-?\d+(?:\.\d+)?)/i);
  if (rangeMatch) {
    const a = Number(rangeMatch[1]);
    const b = Number(rangeMatch[2]);
    if (Number.isFinite(a) && Number.isFinite(b)) return (a + b) / 2;
  }
  const numMatch = modText.match(/-?\d+(?:\.\d+)?/);
  if (numMatch) {
    const v = Number(numMatch[0]);
    if (Number.isFinite(v)) return v;
  }
  return 1;
}

function statHashSuffix(id: string): string {
  const dot = id.indexOf(".");
  return dot >= 0 ? id.slice(dot + 1) : id;
}

function computePseudoStatValue(pseudoId: string, item: Trade2SearchItem): number {
  const allMods = [
    ...item.implicits,
    ...item.fracturedMods,
    ...item.explicitMods,
    ...item.desecratedMods,
    ...(item.runeMods ?? []),
  ];
  let fire = 0;
  let cold = 0;
  let lightning = 0;
  let chaos = 0;
  let allEle = 0;
  let life = 0;
  let es = 0;
  let str = 0;
  let dex = 0;
  let int = 0;
  let allAttr = 0;
  let moveSpeed = 0;

  for (const mod of allMods) {
    const val = extractModMagnitude(mod);
    if (/to all Elemental Resistances/i.test(mod)) allEle += val;
    else if (/to Fire Resistance/i.test(mod)) fire += val;
    else if (/to Cold Resistance/i.test(mod)) cold += val;
    else if (/to Lightning Resistance/i.test(mod)) lightning += val;
    else if (/to Chaos Resistance/i.test(mod)) chaos += val;

    if (/to maximum Life/i.test(mod)) life += val;
    if (/to maximum Energy Shield/i.test(mod)) es += val;
    if (/to all Attributes/i.test(mod)) allAttr += val;
    else if (/to Strength/i.test(mod)) str += val;
    else if (/to Dexterity/i.test(mod)) dex += val;
    else if (/to Intelligence/i.test(mod)) int += val;
    if (/increased Movement Speed/i.test(mod)) moveSpeed += val;
  }

  switch (pseudoId) {
    case "pseudo.pseudo_total_elemental_resistance":
      return fire + cold + lightning + allEle * 3;
    case "pseudo.pseudo_total_resistance":
      return fire + cold + lightning + allEle * 3 + chaos;
    case "pseudo.pseudo_total_fire_resistance":
      return fire + allEle;
    case "pseudo.pseudo_total_cold_resistance":
      return cold + allEle;
    case "pseudo.pseudo_total_lightning_resistance":
      return lightning + allEle;
    case "pseudo.pseudo_total_chaos_resistance":
      return chaos;
    case "pseudo.pseudo_total_all_elemental_resistances":
      return allEle;
    case "pseudo.pseudo_total_life":
      return life;
    case "pseudo.pseudo_total_energy_shield":
      return item.es ?? es;
    case "pseudo.pseudo_total_strength":
      return str + allAttr;
    case "pseudo.pseudo_total_dexterity":
      return dex + allAttr;
    case "pseudo.pseudo_total_intelligence":
      return int + allAttr;
    case "pseudo.pseudo_total_all_attributes":
    case "pseudo.pseudo_total_attributes":
      return allAttr;
    case "pseudo.pseudo_increased_movement_speed":
      return moveSpeed;
    default:
      return 0;
  }
}

export function scoreItemLocally(
  item: Trade2SearchItem,
  weightedFilters: Array<{ id: string; weight: number }>,
  ctx?: { category?: string; base_type?: string; divineInExalted?: number },
): { weighted_score: number; score_per_exalted: number | null } {
  const divineInEx = ctx?.divineInExalted ?? DEFAULT_DIVINE_IN_EX;
  let score = 0;

  const modsByDomain = {
    implicit: item.implicits,
    fractured: item.fracturedMods,
    desecrated: item.desecratedMods,
    rune: item.runeMods ?? [],
    explicit: [...item.fracturedMods, ...item.explicitMods, ...item.desecratedMods],
    all: [...item.implicits, ...item.fracturedMods, ...item.explicitMods, ...item.desecratedMods, ...(item.runeMods ?? [])],
  };

  for (const wf of weightedFilters) {
    if (!Number.isFinite(wf.weight) || wf.weight === 0) continue;
    if (wf.id.startsWith("pseudo.")) {
      score += computePseudoStatValue(wf.id, item) * wf.weight;
      continue;
    }

    const domain = wf.id.split(".")[0]?.toLowerCase() ?? "explicit";
    const targetSuffix = statHashSuffix(wf.id);
    const pool =
      domain === "implicit"
        ? modsByDomain.implicit
        : domain === "fractured"
          ? modsByDomain.fractured
          : domain === "desecrated"
            ? modsByDomain.desecrated
            : domain === "rune"
              ? modsByDomain.rune
              : modsByDomain.explicit;

    let matchedSum = 0;
    for (const modLine of pool) {
      const resolved = resolveTrade2StatId(modLine, { category: ctx?.category, base_type: ctx?.base_type });
      if (resolved && statHashSuffix(resolved.id) === targetSuffix) {
        matchedSum += extractModMagnitude(modLine);
      }
    }
    score += matchedSum * wf.weight;
  }

  const roundedScore = Math.round(score * 100) / 100;
  const priceEx = priceToExalted(item.price, divineInEx);
  const scorePerEx =
    priceEx && priceEx > 0 ? Math.round((roundedScore / priceEx) * 100) / 100 : null;
  return { weighted_score: roundedScore, score_per_exalted: scorePerEx };
}

interface WeightedGroupExtract {
  weightedFilters: Array<{ id: string; weight: number }>;
  fallbackPayload: Record<string, unknown>;
}

function buildUnauthWeightedFallbackPayload(
  payload: Record<string, unknown>,
  maxTerms = 6,
): WeightedGroupExtract | null {
  const query = payload.query as { stats?: Array<Record<string, unknown>>; [k: string]: unknown } | undefined;
  if (!query || !Array.isArray(query.stats)) return null;
  const weightGroup = query.stats.find((g) => g.type === "weight" || g.type === "weight2");
  if (!weightGroup || !Array.isArray(weightGroup.filters)) return null;

  const weightedFilters: Array<{ id: string; weight: number }> = [];
  for (const f of weightGroup.filters as Array<{ id?: string; value?: { weight?: number } }>) {
    if (typeof f.id === "string") {
      const w = typeof f.value?.weight === "number" && Number.isFinite(f.value.weight) ? f.value.weight : 1;
      weightedFilters.push({ id: f.id, weight: w });
    }
  }

  const positiveTop = [...weightedFilters]
    .filter((f) => f.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, maxTerms)
    .map((f) => ({ id: f.id }));

  const otherGroups = query.stats.filter((g) => g.type !== "weight" && g.type !== "weight2");
  const nextStats: Array<Record<string, unknown>> = [...otherGroups];
  if (positiveTop.length > 0) {
    nextStats.push({ type: "count", value: { min: 1 }, filters: positiveTop });
  } else if (nextStats.length === 0) {
    nextStats.push({ type: "and", filters: [] });
  }

  const origSort = (payload.sort as Record<string, "asc" | "desc"> | undefined) ?? { price: "asc" };
  const hasStatgroupSort = Object.keys(origSort).some((k) => k.startsWith("statgroup."));
  const safeSort = hasStatgroupSort ? { price: "asc" as const } : origSort;

  return {
    weightedFilters,
    fallbackPayload: {
      query: { ...query, stats: nextStats },
      sort: safeSort,
    },
  };
}

async function readTrade2ErrorMessage(res: Response): Promise<string> {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    const parsed = JSON.parse(text) as { error?: { message?: string; code?: number }; message?: string };
    const msg = parsed?.error?.message || parsed?.message;
    return msg ? `HTTP ${res.status}: ${msg}` : `HTTP ${res.status}`;
  } catch {
    return `HTTP ${res.status}`;
  }
}

/**
 * Executes a live PoE2 Trade2 search (`POST /api/trade2/search/poe2/:league`)
 * and fetches the top `limit` (1-10) item listings (`GET /api/trade2/fetch/:ids?query=:id`),
 * reusing `buildTrade2SearchUrl` for verified stat resolution and query construction.
 */
export async function searchTrade2(
  params: Trade2LiveSearchParams,
  opts: Trade2SearchOptions = {},
): Promise<Trade2SearchResult> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const sleepImpl = opts.sleepImpl ?? defaultSleep;
  const nowImpl = opts.nowImpl ?? Date.now;
  const userAgent = opts.userAgent?.trim() || DEFAULT_TRADE2_USER_AGENT;
  const cacheTtlMs = opts.cacheTtlMs ?? DEFAULT_CACHE_TTL_MS;
  const maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
  const maxWaitMs = opts.maxWaitMs ?? MAX_RATE_LIMIT_WAIT_MS;

  const rawLimit = params.limit;
  let limit = 5;
  const extraWarnings: string[] = [];
  if (rawLimit !== undefined && rawLimit !== null) {
    const num = Number(rawLimit);
    if (Number.isFinite(num)) {
      const truncated = Math.trunc(num);
      if (truncated > 10) {
        extraWarnings.push(`Requested limit ${truncated} was capped at 10 (PoE2 Trade2 fetch batch limit).`);
      } else if (truncated < 1) {
        extraWarnings.push(`Requested limit ${truncated} was clamped to 1.`);
      }
      limit = Math.min(10, Math.max(1, truncated));
    }
  }

  const built = buildTrade2SearchUrl(params, opts.defaultLeague);
  const league = built.league;
  const fullPayload = built.query;
  const hasWeightGroup =
    Array.isArray((fullPayload.query as { stats?: Array<{ type?: string }> })?.stats) &&
    (fullPayload.query as { stats: Array<{ type?: string }> }).stats.some(
      (g) => g.type === "weight" || g.type === "weight2",
    );
  const sortResolved = resolveTrade2Sort(params.sort, hasWeightGroup ? 0 : -1);
  const qTradeUrl = `${TRADE2_WEB_BASE}/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(fullPayload))}`;
  const fallbackUrl = sortResolved.option !== "price_asc" || hasWeightGroup ? qTradeUrl : built.url;
  const warnings = [...new Set([...(built.warnings ?? []), ...extraWarnings])];
  const resolvedStats = built.resolved_stats ?? [];
  const unresolvedStats = built.unresolved_stats ?? [];

  // Unauthenticated POST /api/trade2/search rejects every `type: "weight"` query with HTTP 400
  // ("Query is too complex"). Transform weighted queries into a `count: { min: 1 }` fallback of
  // the top 6 positive weighted terms for the live API POST, then score & re-rank locally in TS.
  const weightedExtract = buildUnauthWeightedFallbackPayload(fullPayload, 6);
  const postPayload = weightedExtract ? weightedExtract.fallbackPayload : fullPayload;
  if (weightedExtract) {
    warnings.push(
      `Unauthenticated PoE2 Trade2 API rejects type:"weight" queries ("Query is too complex"); queried top ${Math.min(6, weightedExtract.weightedFilters.filter((f) => f.weight > 0).length)} positive weighted mods via count>=1 fallback, scored & re-ranked results locally, and preserved the full weighted search in trade_url / full_weighted_trade_url.`,
    );
  }

  const cacheKey = JSON.stringify({ league, fullPayload, limit });
  if (!opts.bypassCache && cacheTtlMs > 0) {
    const hit = searchCache.get(cacheKey);
    if (hit && hit.expiresAt > nowImpl()) {
      return {
        ...hit.result,
        items: hit.result.items.map((item) => ({ ...item })),
        warnings: [...hit.result.warnings],
        resolved_stats: [...hit.result.resolved_stats],
        unresolved_stats: [...hit.result.unresolved_stats],
        provenance: { ...hit.result.provenance, cached: true },
      };
    }
    if (hit) searchCache.delete(cacheKey);
  }

  const searchUrl = `${TRADE2_API_BASE}/search/poe2/${encodeURIComponent(league)}`;
  let searchRes = await fetchTrade2WithRateLimit(
    searchUrl,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": userAgent,
      },
      body: JSON.stringify(postPayload),
    },
    "trade-search",
    fallbackUrl,
    { fetchImpl, sleepImpl, nowImpl, maxRetries, maxWaitMs },
  );

  if (!searchRes.ok) {
    const detail = await readTrade2ErrorMessage(searchRes);
    if (weightedExtract && isTrade2ComplexityError(detail)) {
      const simpler = buildUnauthWeightedFallbackPayload(fullPayload, 3);
      if (simpler) {
        searchRes = await fetchTrade2WithRateLimit(
          searchUrl,
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
              "user-agent": userAgent,
            },
            body: JSON.stringify(simpler.fallbackPayload),
          },
          "trade-search",
          fallbackUrl,
          { fetchImpl, sleepImpl, nowImpl, maxRetries, maxWaitMs },
        );
        if (!searchRes.ok) {
          const retryDetail = await readTrade2ErrorMessage(searchRes);
          throw new Error(`PoE2 Trade2 search failed (${retryDetail}). Open search directly in browser: ${fallbackUrl}`);
        }
        warnings.push("Simplified fallback query further (top 3 weighted stats) to fit unauthenticated API complexity cap.");
      } else {
        throw new Error(`PoE2 Trade2 search failed (${detail}). Open search directly in browser: ${fallbackUrl}`);
      }
    } else {
      throw new Error(`PoE2 Trade2 search failed (${detail}). Open search directly in browser: ${fallbackUrl}`);
    }
  }

  const searchJson = (await searchRes.json()) as {
    id?: string;
    total?: number;
    result?: unknown;
    error?: { message?: string };
  };
  if (searchJson.error?.message) {
    throw new Error(`PoE2 Trade2 search error (${searchJson.error.message}). Open search directly in browser: ${fallbackUrl}`);
  }

  const queryId = typeof searchJson.id === "string" ? searchJson.id : "";
  const total = typeof searchJson.total === "number" && Number.isFinite(searchJson.total) ? searchJson.total : 0;
  const allIds = Array.isArray(searchJson.result)
    ? searchJson.result.filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    : [];

  const apiTradeUrl = queryId
    ? `${TRADE2_WEB_BASE}/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}`
    : fallbackUrl;
  const liveUrl = queryId
    ? `${TRADE2_WEB_BASE}/${encodeURIComponent(league)}/${encodeURIComponent(queryId)}/live`
    : (built.live_url ?? null);
  const tradeUrl =
    weightedExtract || sortResolved.option !== "price_asc"
      ? qTradeUrl
      : apiTradeUrl;

  let items: Trade2SearchItem[] = [];
  if (queryId && allIds.length > 0 && total > 0) {
    const batchIds = allIds.slice(0, limit);
    const fetchUrl = `${TRADE2_API_BASE}/fetch/${batchIds.map(encodeURIComponent).join(",")}?query=${encodeURIComponent(queryId)}`;
    const fetchRes = await fetchTrade2WithRateLimit(
      fetchUrl,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          "user-agent": userAgent,
        },
      },
      "trade-fetch",
      tradeUrl,
      { fetchImpl, sleepImpl, nowImpl, maxRetries, maxWaitMs },
    );

    if (!fetchRes.ok) {
      const detail = await readTrade2ErrorMessage(fetchRes);
      throw new Error(`PoE2 Trade2 fetch failed (${detail}). Open search directly in browser: ${tradeUrl}`);
    }

    const fetchJson = (await fetchRes.json()) as { result?: unknown };
    if (Array.isArray(fetchJson.result)) {
      items = fetchJson.result
        .map((entry) => normalizeTrade2Item(entry))
        .filter((item): item is Trade2SearchItem => item !== null);
    }
  }

  if (weightedExtract && items.length > 0) {
    const divineInEx = opts.divineInExalted ?? DEFAULT_DIVINE_IN_EX;
    items = items
      .map((item) => {
        const scored = scoreItemLocally(item, weightedExtract.weightedFilters, {
          category: params.category,
          base_type: params.base_type,
          divineInExalted: divineInEx,
        });
        return {
          ...item,
          weighted_score: scored.weighted_score,
          score_per_exalted: scored.score_per_exalted,
        };
      })
      .sort((a, b) => {
        const diff = (b.weighted_score ?? 0) - (a.weighted_score ?? 0);
        if (Math.abs(diff) > 1e-6) return diff;
        const pa = priceToExalted(a.price, divineInEx) ?? Number.POSITIVE_INFINITY;
        const pb = priceToExalted(b.price, divineInEx) ?? Number.POSITIVE_INFINITY;
        return pa - pb;
      });
  }

  const result: Trade2SearchResult = {
    total,
    trade_url: tradeUrl,
    live_url: liveUrl,
    ...(weightedExtract ? { full_weighted_trade_url: fallbackUrl } : {}),
    league,
    sort: sortResolved.option,
    items,
    resolved_stats: resolvedStats,
    unresolved_stats: unresolvedStats,
    warnings,
    provenance: {
      engine: "exile-mcp",
      source: "pathofexile.com/api/trade2",
      league,
      cached: false,
      fetchedAt: new Date(nowImpl()).toISOString(),
    },
  };

  if (cacheTtlMs > 0) {
    if (searchCache.size >= MAX_CACHE_ENTRIES) {
      const oldestKey = searchCache.keys().next().value;
      if (oldestKey !== undefined) searchCache.delete(oldestKey);
    }
    searchCache.set(cacheKey, { expiresAt: nowImpl() + cacheTtlMs, result });
  }

  return result;
}
