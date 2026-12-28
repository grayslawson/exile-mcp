import { priceItemBatch, type BatchPriceResult } from "../economy/batchPricing.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { readResponseTextWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";

const MAX_STASH_RESPONSE_BYTES = 8 * 1024 * 1024; // 8 MiB
const DEFAULT_GGG_API_BASE = "https://api.pathofexile.com";
const DEFAULT_MIN_POLL_GAP_MS = 10_000;

export type StashModEntry = string | { description?: string; text?: string };

export interface OfficialStashItem {
  id: string;
  name?: string;
  typeLine?: string;
  baseType?: string;
  frameType?: number;
  stackSize?: number;
  ilvl?: number;
  corrupted?: boolean;
  fractured?: boolean;
  properties?: Array<{ name?: string; values?: Array<[string, number]> }>;
  implicitMods?: StashModEntry[];
  explicitMods?: StashModEntry[];
  craftedMods?: StashModEntry[];
  enchantMods?: StashModEntry[];
  fracturedMods?: StashModEntry[];
  desecratedMods?: StashModEntry[];
}

export interface LiquidWealthSummary {
  exalted: number;
  chaos: number;
  divine: number;
  totalLiquidDiv: number;
}

export interface StashDiffHighlight {
  id: string;
  name: string;
  baseType: string;
  estimatedMinDiv: number | null;
  estimatedMaxDiv: number | null;
  estimatedMinEx: number | null;
  estimatedMaxEx: number | null;
  estimatedMinChaos: number | null;
  estimatedMaxChaos: number | null;
  recommendedStartPrice: string | null;
  tradeSearchUrl: string;
}

export interface StashSnapshotStatus {
  configured: boolean;
  hasAccessToken: boolean;
  league: string | null;
  tabId: string | null;
  lastSyncAt: string | null;
  rateLimitedUntil: string | null;
  itemCount: number;
  addedCount: number;
  removedCount: number;
  liquidWealth: LiquidWealthSummary;
  dumpHighlights: StashDiffHighlight[];
  divPerHour: number | null;
  sessionElapsedMin: number;
  lastError: string | null;
}

export interface StashRateLimitState {
  blockedUntilMs: number;
  lastHeader: string | null;
}

export interface StashWatcherOptions {
  baseUrl?: string;
  league?: string;
  tabId?: string;
  accessToken?: string;
  divineInExalted?: number;
  chaosPerDivine?: number;
  minPollGapMs?: number;
  fetchImpl?: typeof fetch;
  nowImpl?: () => number;
  priceBatchFn?: (input: {
    items: string[];
    league?: string;
    divine_in_exalted?: number;
    chaos_per_divine?: number;
    live_comps?: boolean;
    max_items?: number;
  }) => Promise<BatchPriceResult>;
}

const FRAME_TO_RARITY: Record<number, string> = {
  0: "Normal",
  1: "Magic",
  2: "Rare",
  3: "Unique",
  5: "Currency",
};

function redactToken(text: string, token: string | undefined): string {
  let out = text;
  if (token && token.length > 0) {
    out = out.split(token).join("[REDACTED]");
  }
  return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]");
}

/**
 * Parses GGG `X-Rate-Limit-Account` / `X-Rate-Limit-Account-State` (or IP) headers
 * to compute how many milliseconds to pause before the next request.
 */
export function parseStashRateLimitDelayMs(headers: { get(name: string): string | null }): {
  delayMs: number;
  summary: string | null;
} {
  const retryAfter = headers.get("retry-after");
  if (retryAfter) {
    const secs = Number(retryAfter);
    if (Number.isFinite(secs) && secs > 0) {
      return { delayMs: Math.ceil(secs * 1000), summary: `Retry-After:${secs}s` };
    }
  }

  const ruleKinds = ["Account", "Ip"];
  let maxDelayMs = 0;
  let summary: string | null = null;

  for (const kind of ruleKinds) {
    const limitHeader = headers.get(`x-rate-limit-${kind.toLowerCase()}`);
    const stateHeader = headers.get(`x-rate-limit-${kind.toLowerCase()}-state`);
    if (!limitHeader || !stateHeader) continue;

    summary = `${kind}=${stateHeader}/${limitHeader}`;
    const limits = limitHeader.split(",").map((s) => s.trim().split(":").map(Number));
    const states = stateHeader.split(",").map((s) => s.trim().split(":").map(Number));

    for (let i = 0; i < Math.min(limits.length, states.length); i++) {
      const [maxHits, periodSec, penaltySec] = limits[i]!;
      const [currentHits, , activePenalty] = states[i]!;
      if (Number.isFinite(activePenalty) && activePenalty! > 0) {
        maxDelayMs = Math.max(maxDelayMs, activePenalty! * 1000);
      } else if (
        Number.isFinite(maxHits) &&
        Number.isFinite(currentHits) &&
        Number.isFinite(periodSec) &&
        currentHits! >= maxHits!
      ) {
        const waitSec = Number.isFinite(penaltySec) && penaltySec! > 0 ? Math.min(penaltySec!, 60) : periodSec!;
        maxDelayMs = Math.max(maxDelayMs, waitSec * 1000);
      }
    }
  }

  return { delayMs: maxDelayMs, summary };
}

function stripPoe2Markup(raw: string): string {
  return raw
    .replace(/<[^>]+>\{([^}]+)\}/g, "$1")
    .replace(/\[([^\]|]+)\|([^\]]+)\]/g, "$2")
    .replace(/\[([^\]]+)\]/g, "$1");
}

/**
 * Normalizes PoE 2 / Trade2 mod arrays (plain strings or `{ description, text }` objects)
 * into clean single-line strings, stripping bracket markup and splitting embedded newlines.
 */
export function normalizeModLines(mods: readonly StashModEntry[] | undefined): string[] {
  if (!Array.isArray(mods) || mods.length === 0) return [];
  const out: string[] = [];
  for (const entry of mods) {
    let raw: string | undefined;
    if (typeof entry === "string") {
      raw = entry;
    } else if (entry && typeof entry === "object") {
      const obj = entry as { description?: unknown; text?: unknown };
      if (typeof obj.description === "string") {
        raw = obj.description;
      } else if (typeof obj.text === "string") {
        raw = obj.text;
      }
    }
    if (!raw) continue;
    for (const part of raw.split(/\r?\n/)) {
      const cleaned = stripPoe2Markup(part).replace(/[ \t]+/g, " ").trim();
      if (cleaned) out.push(cleaned);
    }
  }
  return out;
}

/** Converts an official GGG stash-tab item JSON object into PoE 2 Ctrl+C text for pricing. */
export function stashItemToPoe2Text(item: OfficialStashItem): string {
  const rarity = FRAME_TO_RARITY[item.frameType ?? 0] ?? "Rare";
  const baseType = item.baseType || item.typeLine || "Unknown Item";
  const lines: string[] = [];

  lines.push(`Item Class: ${rarity === "Currency" ? "Stackable Currency" : "Unknown"}`);
  lines.push(`Rarity: ${rarity}`);
  if (item.name && item.name.trim()) {
    lines.push(item.name.trim());
  }
  lines.push(baseType);
  lines.push("--------");

  if (typeof item.ilvl === "number" && item.ilvl > 0) {
    lines.push(`Item Level: ${item.ilvl}`);
    lines.push("--------");
  }

  if (item.properties?.length) {
    for (const prop of item.properties) {
      if (!prop.name) continue;
      const val = prop.values?.[0]?.[0];
      lines.push(val ? `${prop.name}: ${val}` : prop.name);
    }
    lines.push("--------");
  }

  const enchantMods = normalizeModLines(item.enchantMods);
  if (enchantMods.length) {
    for (const m of enchantMods) lines.push(`${m} (enchant)`);
    lines.push("--------");
  }

  const implicitMods = normalizeModLines(item.implicitMods);
  if (implicitMods.length) {
    for (const m of implicitMods) lines.push(`${m} (implicit)`);
    lines.push("--------");
  }

  const fracturedMods = normalizeModLines(item.fracturedMods);
  for (const m of fracturedMods) lines.push(`${m} (fractured)`);
  const explicitMods = normalizeModLines(item.explicitMods);
  for (const m of explicitMods) lines.push(m);
  const desecratedMods = normalizeModLines(item.desecratedMods);
  for (const m of desecratedMods) lines.push(`${m} (desecrated)`);
  const craftedMods = normalizeModLines(item.craftedMods);
  for (const m of craftedMods) lines.push(`${m} (crafted)`);
  if (item.corrupted) {
    lines.push("--------");
    lines.push("Corrupted");
  }

  return lines.join("\n");
}

/** Tallies liquid currency (`exalted`, `chaos`, `divine`) across stash items and converts to divine equivalent. */
export function computeLiquidWealth(
  items: readonly OfficialStashItem[],
  rates?: { exaltedPerDivine?: number | null; chaosPerDivine?: number | null },
): LiquidWealthSummary {
  let exalted = 0;
  let chaos = 0;
  let divine = 0;

  for (const it of items) {
    const label = `${it.baseType ?? ""} ${it.typeLine ?? ""}`.trim().toLowerCase();
    const qty = typeof it.stackSize === "number" && it.stackSize > 0 ? it.stackSize : 1;
    if (/\bexalted orb\b/.test(label)) exalted += qty;
    else if (/\bchaos orb\b/.test(label)) chaos += qty;
    else if (/\bdivine orb\b/.test(label)) divine += qty;
  }

  const exPerDiv = rates?.exaltedPerDivine && rates.exaltedPerDivine > 0 ? rates.exaltedPerDivine : DEFAULT_EX_PER_DIV;
  const chaosPerDiv = rates?.chaosPerDivine && rates.chaosPerDivine > 0 ? rates.chaosPerDivine : 60;
  const totalLiquidDiv = Math.round((divine + exalted / exPerDiv + chaos / chaosPerDiv) * 100) / 100;

  return { exalted, chaos, divine, totalLiquidDiv };
}

/**
 * Official GGG OAuth stash-tab snapshot & diff watcher.
 * Strictly read-only, respects `X-Rate-Limit-*` headers, and never logs or exposes credentials.
 */
export class StashWatcher {
  private readonly baseUrl: string;
  private league: string | null;
  private tabId: string | null;
  private accessToken: string | undefined;
  private divineInExalted: number | undefined;
  private chaosPerDivine: number | undefined;
  private readonly minPollGapMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly nowImpl: () => number;
  private readonly priceBatchFn: NonNullable<StashWatcherOptions["priceBatchFn"]>;

  private rateLimit: StashRateLimitState = { blockedUntilMs: 0, lastHeader: null };
  private sessionStartMs: number;
  private baselineLiquidDiv: number | null = null;
  private cumulativeDumpDiv = 0;
  private previousIds = new Set<string>();
  private lastSyncMs: number | null = null;
  private lastItemCount = 0;
  private lastAddedCount = 0;
  private lastRemovedCount = 0;
  private lastLiquidWealth: LiquidWealthSummary = { exalted: 0, chaos: 0, divine: 0, totalLiquidDiv: 0 };
  private lastHighlights: StashDiffHighlight[] = [];
  private lastError: string | null = null;

  constructor(opts: StashWatcherOptions = {}) {
    const env = process.env;
    this.baseUrl = (opts.baseUrl?.trim() || DEFAULT_GGG_API_BASE).replace(/\/+$/, "");
    this.league = opts.league?.trim() || env.EXILE_MCP_STASH_LEAGUE?.trim() || null;
    this.tabId = opts.tabId?.trim() || env.EXILE_MCP_STASH_TAB_ID?.trim() || null;
    this.accessToken = opts.accessToken?.trim() || env.EXILE_MCP_POE_OAUTH_TOKEN?.trim() || undefined;
    this.divineInExalted = opts.divineInExalted;
    this.chaosPerDivine = opts.chaosPerDivine;
    this.minPollGapMs = Math.max(0, opts.minPollGapMs ?? DEFAULT_MIN_POLL_GAP_MS);
    this.fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    this.nowImpl = opts.nowImpl ?? Date.now;
    this.priceBatchFn = opts.priceBatchFn ?? ((input) => priceItemBatch(input));
    this.sessionStartMs = this.nowImpl();
  }

  configure(patch: {
    league?: string | null;
    tabId?: string | null;
    accessToken?: string;
    divineInExalted?: number;
    chaosPerDivine?: number;
  }): StashSnapshotStatus {
    if (patch.league !== undefined) this.league = patch.league?.trim() || null;
    if (patch.tabId !== undefined) this.tabId = patch.tabId?.trim() || null;
    if (typeof patch.accessToken === "string") {
      this.accessToken = patch.accessToken.trim() || undefined;
    }
    if (typeof patch.divineInExalted === "number" && patch.divineInExalted > 0) {
      this.divineInExalted = patch.divineInExalted;
    }
    if (typeof patch.chaosPerDivine === "number" && patch.chaosPerDivine > 0) {
      this.chaosPerDivine = patch.chaosPerDivine;
    }
    return this.getStatus();
  }

  setExchangeRates(rates: { exaltedPerDivine?: number | null; chaosPerDivine?: number | null }): void {
    if (typeof rates.exaltedPerDivine === "number" && rates.exaltedPerDivine > 0) {
      this.divineInExalted = rates.exaltedPerDivine;
    }
    if (typeof rates.chaosPerDivine === "number" && rates.chaosPerDivine > 0) {
      this.chaosPerDivine = rates.chaosPerDivine;
    }
  }

  isConfigured(): boolean {
    return Boolean(this.accessToken && this.league && this.tabId);
  }

  private computeDivPerHour(nowMs: number): number | null {
    if (this.baselineLiquidDiv === null) return null;
    const elapsedSec = (nowMs - this.sessionStartMs) / 1000;
    if (elapsedSec < 30) return null;
    const gainedDiv = this.lastLiquidWealth.totalLiquidDiv - this.baselineLiquidDiv + this.cumulativeDumpDiv;
    return Math.round((gainedDiv / (elapsedSec / 3600)) * 100) / 100;
  }

  getStatus(): StashSnapshotStatus {
    const now = this.nowImpl();
    return {
      configured: this.isConfigured(),
      hasAccessToken: Boolean(this.accessToken),
      league: this.league,
      tabId: this.tabId,
      lastSyncAt: this.lastSyncMs !== null ? new Date(this.lastSyncMs).toISOString() : null,
      rateLimitedUntil:
        this.rateLimit.blockedUntilMs > now ? new Date(this.rateLimit.blockedUntilMs).toISOString() : null,
      itemCount: this.lastItemCount,
      addedCount: this.lastAddedCount,
      removedCount: this.lastRemovedCount,
      liquidWealth: this.lastLiquidWealth,
      dumpHighlights: this.lastHighlights,
      divPerHour: this.computeDivPerHour(now),
      sessionElapsedMin: Math.round(((now - this.sessionStartMs) / 60_000) * 10) / 10,
      lastError: this.lastError,
    };
  }

  /**
   * Fetches the configured official stash tab, respects `X-Rate-Limit-*` headers,
   * computes the diff against the previous snapshot, and auto-batches newly gained items.
   */
  async sync(opts?: { liveComps?: boolean }): Promise<{ ok: boolean; status: StashSnapshotStatus; skippedReason?: string }> {
    const now = this.nowImpl();
    if (!this.isConfigured()) {
      return { ok: false, status: this.getStatus(), skippedReason: "not_configured" };
    }
    if (this.rateLimit.blockedUntilMs > now) {
      return { ok: false, status: this.getStatus(), skippedReason: "rate_limited" };
    }
    if (this.lastSyncMs !== null && now - this.lastSyncMs < this.minPollGapMs) {
      return { ok: true, status: this.getStatus(), skippedReason: "cooldown" };
    }

    const url = `${this.baseUrl}/stash/${encodeURIComponent(this.league!)}/${encodeURIComponent(this.tabId!)}`;
    try {
      const res = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${this.accessToken!}`,
          "User-Agent": resolveUserAgent(),
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(12_000),
      });

      const rl = parseStashRateLimitDelayMs(res.headers);
      if (rl.summary) this.rateLimit.lastHeader = rl.summary;
      if (rl.delayMs > 0) {
        this.rateLimit.blockedUntilMs = now + rl.delayMs;
      }

      if (res.status === 429) {
        if (rl.delayMs <= 0) this.rateLimit.blockedUntilMs = now + 60_000;
        this.lastError = "Rate limited by GGG stash API (HTTP 429)";
        return { ok: false, status: this.getStatus(), skippedReason: "rate_limited" };
      }

      if (res.status === 401 || res.status === 403) {
        this.lastError = `GGG stash API rejected OAuth token (HTTP ${res.status})`;
        return { ok: false, status: this.getStatus(), skippedReason: "unauthorized" };
      }

      if (!res.ok) {
        this.lastError = `GGG stash API returned HTTP ${res.status}`;
        return { ok: false, status: this.getStatus(), skippedReason: "http_error" };
      }

      const raw = await readResponseTextWithCap(res, MAX_STASH_RESPONSE_BYTES, "GGG stash response");
      const parsed = JSON.parse(raw) as { stash?: { items?: OfficialStashItem[] }; items?: OfficialStashItem[] };
      const items = Array.isArray(parsed.stash?.items)
        ? parsed.stash.items
        : Array.isArray(parsed.items)
          ? parsed.items
          : [];

      const result = await this.applySnapshot(items, { liveComps: opts?.liveComps === true });
      this.lastError = null;
      return { ok: true, status: result };
    } catch (err) {
      this.lastError = redactToken(err instanceof Error ? err.message : "Stash sync failed", this.accessToken);
      return { ok: false, status: this.getStatus(), skippedReason: "network_error" };
    }
  }

  /** Applies an already-fetched stash item snapshot (also used by deterministic unit tests). */
  async applySnapshot(
    items: readonly OfficialStashItem[],
    opts?: { liveComps?: boolean },
  ): Promise<StashSnapshotStatus> {
    const now = this.nowImpl();
    const isInitialSnapshot = this.lastSyncMs === null;
    const currentIds = new Set<string>();
    const addedItems: OfficialStashItem[] = [];

    for (const item of items) {
      if (!item.id) continue;
      currentIds.add(item.id);
      if (!isInitialSnapshot && !this.previousIds.has(item.id)) {
        addedItems.push(item);
      }
    }

    let removedCount = 0;
    if (!isInitialSnapshot) {
      for (const prevId of this.previousIds) {
        if (!currentIds.has(prevId)) removedCount++;
      }
    }

    const liquid = computeLiquidWealth(items, {
      exaltedPerDivine: this.divineInExalted,
      chaosPerDivine: this.chaosPerDivine,
    });
    if (this.baselineLiquidDiv === null) {
      this.baselineLiquidDiv = liquid.totalLiquidDiv;
      this.sessionStartMs = now;
    }

    const nonCurrencyAdded = addedItems.filter((it) => it.frameType !== 5);
    const highlights: StashDiffHighlight[] = [];
    if (nonCurrencyAdded.length > 0) {
      const texts = nonCurrencyAdded.slice(0, 20).map(stashItemToPoe2Text);
      try {
        const batch = await this.priceBatchFn({
          items: texts,
          league: this.league ?? undefined,
          divine_in_exalted: this.divineInExalted,
          chaos_per_divine: this.chaosPerDivine,
          live_comps: opts?.liveComps === true,
          max_items: 20,
        });
        for (const row of batch.items) {
          if (row.estimatedMinDiv !== null && row.estimatedMaxDiv !== null) {
            this.cumulativeDumpDiv += (row.estimatedMinDiv + row.estimatedMaxDiv) / 2;
          }
          const src = nonCurrencyAdded[row.index];
          highlights.push({
            id: src?.id ?? String(row.index),
            name: row.name,
            baseType: row.baseType,
            estimatedMinDiv: row.estimatedMinDiv,
            estimatedMaxDiv: row.estimatedMaxDiv,
            estimatedMinEx: row.estimatedMinEx,
            estimatedMaxEx: row.estimatedMaxEx,
            estimatedMinChaos: row.estimatedMinChaos,
            estimatedMaxChaos: row.estimatedMaxChaos,
            recommendedStartPrice: row.recommendedStartPrice,
            tradeSearchUrl: row.tradeSearchUrl,
          });
        }
        highlights.sort((a, b) => (b.estimatedMaxDiv ?? -1) - (a.estimatedMaxDiv ?? -1));
      } catch {
        // Pricing batch failure should not break stash diff tracking
      }
    }

    this.previousIds = currentIds;
    this.lastSyncMs = now;
    this.lastItemCount = items.length;
    this.lastAddedCount = addedItems.length;
    this.lastRemovedCount = removedCount;
    this.lastLiquidWealth = liquid;
    if (highlights.length > 0 || !isInitialSnapshot) {
      this.lastHighlights = highlights.slice(0, 12);
    }

    return this.getStatus();
  }
}
