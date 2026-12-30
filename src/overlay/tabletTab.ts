import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { parsePoe2Item } from "../crafting/parser.js";
import { DEFAULT_EX_PER_DIV } from "../economy/divineRate.js";
import { inferTabletType, scoreTabletMod, TABLET_MOD_RULES } from "../economy/endgamePricing.js";
import { pricePoe2Item } from "../economy/pricing.js";
import { readResponseTextWithCap } from "../net/httpLimits.js";
import { resolveUserAgent } from "../net/userAgent.js";
import { DEFAULT_POE2_LEAGUE } from "../trade/url.js";
import type { TabletType } from "../types.js";
import {
  normalizeModLines,
  parseStashRateLimitDelayMs,
  type OfficialStashItem,
  type StashModEntry,
} from "./stashWatcher.js";

const DEFAULT_TRADE2_BASE = "https://www.pathofexile.com";
const DEFAULT_GGG_API_BASE = "https://api.pathofexile.com";
const MAX_TRADE2_FETCH_IDS = 100;
const TRADE2_FETCH_CHUNK_SIZE = 10;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024; // 8 MiB
const TABLET_MAX_PREFIXES = 2;
const TABLET_MAX_SUFFIXES = 2;
const TABLET_MAX_TOTAL_MODS = TABLET_MAX_PREFIXES + TABLET_MAX_SUFFIXES;
const DEFAULT_TABLET_USES = 10;

const TABLET_TYPE_RE = /\b(abyss|breach|delirium|expedition|irradiated|overseer|ritual|temple)(?:\s+precursor)?\s+tablet\b/i;

const CANONICAL_TABLET_BASE_NAMES: Record<Exclude<TabletType, "unique">, string> = {
  abyss: "Abyss Tablet",
  breach: "Breach Tablet",
  delirium: "Delirium Tablet",
  expedition: "Expedition Tablet",
  irradiated: "Irradiated Tablet",
  overseer: "Overseer Tablet",
  ritual: "Ritual Tablet",
  temple: "Temple Tablet",
};

const FRAME_TO_TABLET_RARITY: Record<number, TabletRarity> = {
  0: "Normal",
  1: "Magic",
  2: "Rare",
  3: "Unique",
};

const ALL_TABLET_ACTIONS: readonly TabletAction[] = [
  "SELL",
  "ALCH",
  "AUG",
  "REGAL",
  "EXALT",
  "REFORGE_3_TO_1",
  "HOLD_3_TO_1",
  "RUN",
  "JUNK",
];

export type TabletRarity = "Normal" | "Magic" | "Rare" | "Unique";

export interface TabletGridCell {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  name: string;
  baseType: string;
  tabletType: TabletType;
  rarity: TabletRarity;
  ilvl: number;
  usesRemaining: number | null;
  corrupted: boolean;
  implicitMods: string[];
  explicitMods: string[];
  enchantMods: string[];
  rawText: string;
}

export type TabletAction =
  | "SELL"
  | "ALCH"
  | "AUG"
  | "REGAL"
  | "EXALT"
  | "REFORGE_3_TO_1"
  | "HOLD_3_TO_1"
  | "RUN"
  | "JUNK";

export interface TabletEvaluation {
  cell: TabletGridCell;
  estimatedMinDiv: number;
  estimatedMaxDiv: number;
  estimatedMidDiv: number;
  estimatedMidEx: number;
  estimatedMidChaos: number;
  priceLabel: string;
  action: TabletAction;
  actionLabel: string;
  reforgeGroupId: number | null;
  reason: string;
  matchedChaseMods: string[];
  openPrefixes: number;
  openSuffixes: number;
  tradeSearchUrl: string;
  confidence: "high" | "medium" | "low";
}

export interface TabletReforgeGroup {
  groupId: number;
  baseType: string;
  rarity: string;
  itemIds: string[];
  coords: Array<{ x: number; y: number }>;
}

export interface TabletTabGridCalibration {
  leftPct: number;
  topPct: number;
  cellPct: number;
  preset: "normal_folder" | "normal_plain" | "quad_folder" | "quad_plain" | "custom";
}

export interface TabletTabConfig {
  source: "trade2_public" | "oauth_stash";
  league: string;
  accountName: string;
  tabName: string;
  tabId?: string;
  isQuad: boolean;
  includePriced: boolean;
  sellThresholdEx: number;
  alchCostEx: number;
  regalCostEx: number;
  exaltCostEx: number;
  minUsesForCraft: number;
  divineInExalted: number;
  chaosPerDivine: number;
  calibration: TabletTabGridCalibration;
}

export interface TabletTabSnapshot {
  version: 1;
  source: "trade2_public" | "oauth_stash";
  league: string;
  tabName: string;
  accountName: string | null;
  tabId: string | null;
  isQuad: boolean;
  fetchedAt: string;
  totalUnpricedOnAccount: number | null;
  fetchedCount: number;
  truncatedAt100: boolean;
  divineInExalted: number;
  chaosPerDivine: number;
  summary: {
    totalTablets: number;
    totalEstimatedDiv: number;
    totalEstimatedEx: number;
    countsByAction: Record<TabletAction, number>;
    reforgeTriplesCount: number;
    reforgeLeftoverCount: number;
  };
  reforgeGroups: TabletReforgeGroup[];
  tablets: TabletEvaluation[];
  warnings: string[];
}

export interface RawTrade2ItemLike {
  id?: string;
  name?: string;
  typeLine?: string;
  baseType?: string;
  frameType?: number;
  rarity?: string;
  ilvl?: number;
  w?: number;
  h?: number;
  x?: number;
  y?: number;
  corrupted?: boolean;
  properties?: Array<{ name?: string; values?: Array<[string, number]> }>;
  implicitMods?: StashModEntry[];
  explicitMods?: StashModEntry[];
  fracturedMods?: StashModEntry[];
  desecratedMods?: StashModEntry[];
  enchantMods?: StashModEntry[];
}

export interface RawTrade2ListingEntry {
  id?: string;
  item?: RawTrade2ItemLike;
  listing?: {
    stash?: {
      name?: string;
      x?: number;
      y?: number;
    };
  };
}

export interface FetchPublicStashTabTabletsOptions {
  league: string;
  accountName: string;
  tabName: string;
  includePriced?: boolean;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  userAgent?: string;
  sessionCookie?: string;
}

export interface FetchOAuthStashTabTabletsOptions {
  league: string;
  tabId: string;
  accessToken: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  userAgent?: string;
}

export interface FetchTabletsResult {
  cells: TabletGridCell[];
  totalUnpricedOnAccount: number | null;
  fetchedCount: number;
  truncatedAt100: boolean;
  warnings: string[];
}

export interface EvaluateTabletTabMeta {
  fetchedAt?: string;
  totalUnpricedOnAccount?: number | null;
  fetchedCount?: number;
  truncatedAt100?: boolean;
  warnings?: string[];
}

export const TABLET_TAB_CALIBRATION_PRESETS: Record<
  Exclude<TabletTabGridCalibration["preset"], "custom">,
  TabletTabGridCalibration
> = {
  normal_folder: { leftPct: 1.5, topPct: 14.8, cellPct: 4.92, preset: "normal_folder" },
  normal_plain: { leftPct: 1.5, topPct: 11.4, cellPct: 4.92, preset: "normal_plain" },
  quad_folder: { leftPct: 1.5, topPct: 14.8, cellPct: 2.46, preset: "quad_folder" },
  quad_plain: { leftPct: 1.5, topPct: 11.4, cellPct: 2.46, preset: "quad_plain" },
};

export const DEFAULT_TABLET_TAB_CONFIG: TabletTabConfig = {
  source: "trade2_public",
  league: DEFAULT_POE2_LEAGUE,
  accountName: "",
  tabName: "Tablets",
  isQuad: false,
  includePriced: false,
  sellThresholdEx: 15,
  alchCostEx: 1,
  regalCostEx: 2,
  exaltCostEx: 1,
  minUsesForCraft: 8,
  divineInExalted: DEFAULT_EX_PER_DIV,
  chaosPerDivine: 22,
  calibration: { ...TABLET_TAB_CALIBRATION_PRESETS.normal_folder },
};

function redactToken(text: string, secret?: string): string {
  let out = text;
  if (secret && secret.length > 0) {
    out = out.split(secret).join("[REDACTED]");
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [REDACTED]")
    .replace(/POESESSID=[^;\s]+/gi, "POESESSID=[REDACTED]");
}

function normalizeRarity(item: RawTrade2ItemLike | OfficialStashItem): TabletRarity {
  if ("rarity" in item && typeof item.rarity === "string") {
    const lower = item.rarity.trim().toLowerCase();
    if (lower === "normal") return "Normal";
    if (lower === "magic") return "Magic";
    if (lower === "rare") return "Rare";
    if (lower === "unique") return "Unique";
  }
  return FRAME_TO_TABLET_RARITY[item.frameType ?? 0] ?? "Rare";
}

function cleanPropText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/<[^>]+>\{([^}]+)\}/g, "$1")
    .replace(/\[[^\]|]+\|([^\]]+)\]/g, "$1")
    .replace(/\[([^\]]+)\]/g, "$1")
    .replace(/[ \t]+/g, " ")
    .trim();
}

function extractUsesRemaining(item: RawTrade2ItemLike | OfficialStashItem): number | null {
  for (const prop of item.properties ?? []) {
    if (!prop || typeof prop !== "object") continue;
    const name = cleanPropText(prop.name);
    const rawVal = Array.isArray(prop.values) && Array.isArray(prop.values[0]) ? prop.values[0][0] : "";
    const val = rawVal == null ? "" : cleanPropText(String(rawVal));
    if (/^uses(?:\s+remaining)?$/i.test(name)) {
      const n = Number(val.replace(/[^\d]/g, ""));
      if (Number.isFinite(n)) return n;
    }
    const leadingName = name.match(/^(\d+)\s+uses?\s+remaining\b/i);
    if (leadingName) {
      const n = Number(leadingName[1]);
      if (Number.isFinite(n)) return n;
    }
    const leadingVal = val.match(/^(\d+)\s+uses?\s+remaining\b/i);
    if (leadingVal) {
      const n = Number(leadingVal[1]);
      if (Number.isFinite(n)) return n;
    }
  }
  for (const line of [...normalizeModLines(item.implicitMods), ...normalizeModLines(item.explicitMods)]) {
    const m = line.match(/^(\d+)\s+uses?\s+remaining\b/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) return n;
    }
  }
  return null;
}

function extractRadius(item: RawTrade2ItemLike | OfficialStashItem): string | null {
  for (const prop of item.properties ?? []) {
    if (!prop || typeof prop !== "object") continue;
    const name = cleanPropText(prop.name);
    if (/^radius$/i.test(name)) {
      const rawVal = Array.isArray(prop.values) && Array.isArray(prop.values[0]) ? prop.values[0][0] : "";
      const val = rawVal == null ? "" : cleanPropText(String(rawVal));
      if (val) return val;
    }
  }
  return null;
}

function isRawTabletItem(item: RawTrade2ItemLike | OfficialStashItem): boolean {
  const hay = `${item.baseType ?? ""} ${item.typeLine ?? ""} ${item.name ?? ""}`;
  if (TABLET_TYPE_RE.test(hay)) return true;
  const rarity = normalizeRarity(item);
  if (rarity === "Unique" && /\btablet\b/i.test(hay)) return true;
  return false;
}

function canonicalTabletBaseType(
  rawBase: string,
  tabletType: TabletType,
  rarity: TabletRarity,
): string {
  if (rarity === "Unique" || tabletType === "unique") {
    return rawBase.trim() || "Unique Tablet";
  }
  return CANONICAL_TABLET_BASE_NAMES[tabletType];
}

/**
 * Converts a Trade2 fetch item or OfficialStashItem into valid PoE 2 clipboard text
 * that `parsePoe2Item` parses accurately (including PoE 2 1.0 object-shaped mods).
 */
export function synthesizeTabletItemText(item: RawTrade2ItemLike | OfficialStashItem): string {
  const rarity = normalizeRarity(item);
  const name = (item.name ?? "").trim();
  const baseType = (item.baseType || item.typeLine || "Unknown Tablet").trim();
  const usesRemaining = extractUsesRemaining(item);
  const radius = extractRadius(item);
  const ilvl = typeof item.ilvl === "number" && item.ilvl > 0 ? item.ilvl : null;
  const enchantMods = normalizeModLines(item.enchantMods);
  const implicitMods = normalizeModLines(item.implicitMods);
  const fracturedMods = normalizeModLines(item.fracturedMods);
  const explicitMods = normalizeModLines(item.explicitMods);
  const desecratedMods = normalizeModLines(item.desecratedMods);

  const lines: string[] = [];
  lines.push("Item Class: Tablet");
  lines.push(`Rarity: ${rarity}`);
  if (name && (rarity === "Rare" || rarity === "Unique") && name !== baseType) {
    lines.push(name);
  }
  lines.push(baseType);

  if (usesRemaining !== null || radius) {
    lines.push("--------");
    if (usesRemaining !== null) lines.push(`Uses Remaining: ${usesRemaining}`);
    if (radius) lines.push(`Radius: ${radius}`);
  }

  if (ilvl !== null) {
    lines.push("--------");
    lines.push(`Item Level: ${ilvl}`);
  }

  if (enchantMods.length > 0) {
    lines.push("--------");
    for (const mod of enchantMods) {
      lines.push(/\(\s*enchant\s*\)/i.test(mod) ? mod : `${mod} (enchant)`);
    }
  }

  if (implicitMods.length > 0) {
    lines.push("--------");
    for (const mod of implicitMods) {
      lines.push(/\(\s*implicit\s*\)/i.test(mod) ? mod : `${mod} (implicit)`);
    }
  }

  if (fracturedMods.length > 0 || explicitMods.length > 0 || desecratedMods.length > 0) {
    lines.push("--------");
    for (const mod of fracturedMods) {
      lines.push(/\(\s*fractured\s*\)/i.test(mod) ? mod : `${mod} (fractured)`);
    }
    for (const mod of explicitMods) {
      lines.push(mod);
    }
    for (const mod of desecratedMods) {
      lines.push(/\(\s*desecrated\s*\)/i.test(mod) ? mod : `${mod} (desecrated)`);
    }
  }

  if (item.corrupted) {
    lines.push("--------");
    lines.push("Corrupted");
  }

  return lines.join("\n");
}

function normalizeTabletGridCell(
  item: RawTrade2ItemLike | OfficialStashItem,
  id: string,
  x: number,
  y: number,
): TabletGridCell {
  const rawText = synthesizeTabletItemText(item);
  const parsed = parsePoe2Item(rawText);
  const rarity = normalizeRarity(item);
  const tabletType: TabletType =
    inferTabletType({
      itemClass: parsed.itemClass,
      baseType: parsed.baseType,
      name: parsed.name,
      rarity: parsed.rarity,
      tabletMeta: parsed.tabletMeta,
    }) ?? (rarity === "Unique" ? "unique" : "irradiated");
  const baseType = canonicalTabletBaseType(
    parsed.baseType || item.baseType || item.typeLine || "Tablet",
    tabletType,
    rarity,
  );
  const w = "w" in item && typeof item.w === "number" && item.w > 0 ? item.w : 1;
  const h = "h" in item && typeof item.h === "number" && item.h > 0 ? item.h : 1;
  const usesRemaining = parsed.tabletMeta?.usesRemaining ?? extractUsesRemaining(item);

  return {
    id,
    x,
    y,
    w,
    h,
    name: parsed.name || (item.name ?? "").trim() || baseType,
    baseType,
    tabletType,
    rarity,
    ilvl: typeof item.ilvl === "number" && item.ilvl > 0 ? item.ilvl : parsed.ilvl,
    usesRemaining,
    corrupted: Boolean(item.corrupted || parsed.corrupted),
    implicitMods: parsed.implicits,
    explicitMods: [...parsed.explicits, ...parsed.desecrated],
    enchantMods: parsed.enchants ?? [],
    rawText,
  };
}

function formatHttpError(prefix: string, res: Response): string {
  const rl = parseStashRateLimitDelayMs(res.headers);
  if (res.status === 429) {
    const waitSec = rl.delayMs > 0 ? Math.ceil(rl.delayMs / 1000) : null;
    return waitSec
      ? `${prefix} rate limited (HTTP 429). Retry after ~${waitSec}s.`
      : `${prefix} rate limited (HTTP 429).`;
  }
  return `${prefix} returned HTTP ${res.status}.`;
}

/**
 * Source A: Reads a public stash tab's tablets via the PoE 2 Trade2 search + chunked fetch API.
 * Designed for GeForce NOW and local players alike — no Client.txt or local game access needed.
 */
export async function fetchPublicStashTabTablets(
  opts: FetchPublicStashTabTabletsOptions,
): Promise<FetchTabletsResult> {
  const league = opts.league.trim();
  const accountName = opts.accountName.trim();
  const tabName = opts.tabName.trim();
  if (!league) throw new Error("League is required for Trade2 public stash fetch.");
  if (!accountName) throw new Error("Account name is required for Trade2 public stash fetch.");
  if (!tabName) throw new Error("Tab name is required for Trade2 public stash fetch.");

  const baseUrl = (opts.baseUrl?.trim() || DEFAULT_TRADE2_BASE).replace(/\/+$/, "");
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const userAgent = opts.userAgent || resolveUserAgent();
  const warnings: string[] = [];

  const tradeFilters: Record<string, unknown> = {
    account: { input: accountName },
  };
  if (!opts.includePriced) {
    tradeFilters.sale_type = { option: "unpriced" };
  }

  const searchBody = {
    query: {
      status: { option: "any" },
      filters: {
        trade_filters: {
          filters: tradeFilters,
        },
      },
    },
    sort: { indexed: "desc" },
  };

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "User-Agent": userAgent,
  };
  if (opts.sessionCookie?.trim()) {
    headers.Cookie = opts.sessionCookie.trim();
  }

  const searchUrl = `${baseUrl}/api/trade2/search/poe2/${encodeURIComponent(league)}`;
  let searchRes: Response;
  try {
    searchRes = await fetchImpl(searchUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(searchBody),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new Error(
      redactToken(
        `Trade2 search request failed: ${err instanceof Error ? err.message : "network error"}`,
        opts.sessionCookie,
      ),
    );
  }

  if (!searchRes.ok) {
    throw new Error(formatHttpError("Trade2 search", searchRes));
  }

  const searchRaw = await readResponseTextWithCap(searchRes, MAX_RESPONSE_BYTES, "Trade2 search response");
  const searchJson = JSON.parse(searchRaw) as {
    id?: string;
    total?: number;
    result?: string[];
  };

  const queryId = typeof searchJson.id === "string" ? searchJson.id : "";
  const allIds = Array.isArray(searchJson.result) ? searchJson.result.filter((x) => typeof x === "string") : [];
  const totalUnpricedOnAccount = typeof searchJson.total === "number" ? searchJson.total : allIds.length;
  const truncatedAt100 = allIds.length > MAX_TRADE2_FETCH_IDS || totalUnpricedOnAccount > MAX_TRADE2_FETCH_IDS;
  const idsToFetch = allIds.slice(0, MAX_TRADE2_FETCH_IDS);

  if (truncatedAt100) {
    warnings.push(
      `Account has ${Math.max(totalUnpricedOnAccount, allIds.length)} matching items; Trade2 caps fetch at ${MAX_TRADE2_FETCH_IDS} most recent listings. Some tablets in "${tabName}" may be omitted.`,
    );
  }

  if (!queryId || idsToFetch.length === 0) {
    return {
      cells: [],
      totalUnpricedOnAccount,
      fetchedCount: 0,
      truncatedAt100,
      warnings,
    };
  }

  const targetTabLower = tabName.toLowerCase();
  const cells: TabletGridCell[] = [];
  let fetchedCount = 0;

  for (let i = 0; i < idsToFetch.length; i += TRADE2_FETCH_CHUNK_SIZE) {
    const chunk = idsToFetch.slice(i, i + TRADE2_FETCH_CHUNK_SIZE);
    const fetchUrl = `${baseUrl}/api/trade2/fetch/${chunk.join(",")}?query=${encodeURIComponent(queryId)}&realm=poe2`;
    let fetchRes: Response;
    try {
      fetchRes = await fetchImpl(fetchUrl, {
        method: "GET",
        headers: {
          Accept: "application/json",
          "User-Agent": userAgent,
          ...(opts.sessionCookie?.trim() ? { Cookie: opts.sessionCookie.trim() } : {}),
        },
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      if (cells.length > 0) {
        warnings.push(
          redactToken(
            `Trade2 fetch stopped partway after ${fetchedCount}/${idsToFetch.length} items: ${err instanceof Error ? err.message : "network error"}`,
            opts.sessionCookie,
          ),
        );
        break;
      }
      throw new Error(
        redactToken(
          `Trade2 fetch request failed: ${err instanceof Error ? err.message : "network error"}`,
          opts.sessionCookie,
        ),
      );
    }

    if (fetchRes.status === 429 && cells.length > 0) {
      warnings.push(
        `${formatHttpError("Trade2 fetch", fetchRes)} Returning partial snapshot (${fetchedCount}/${idsToFetch.length} fetched).`,
      );
      break;
    }

    if (!fetchRes.ok) {
      throw new Error(formatHttpError("Trade2 fetch", fetchRes));
    }

    const fetchRaw = await readResponseTextWithCap(fetchRes, MAX_RESPONSE_BYTES, "Trade2 fetch response");
    const fetchJson = JSON.parse(fetchRaw) as { result?: Array<RawTrade2ListingEntry | null> };
    const entries = Array.isArray(fetchJson.result) ? fetchJson.result : [];

    for (const entry of entries) {
      if (!entry || !entry.item) continue;
      fetchedCount++;
      const stashName = entry.listing?.stash?.name?.trim().toLowerCase() ?? "";
      if (stashName !== targetTabLower) continue;
      if (!isRawTabletItem(entry.item)) continue;

      const x = typeof entry.listing?.stash?.x === "number" ? entry.listing.stash.x : 0;
      const y = typeof entry.listing?.stash?.y === "number" ? entry.listing.stash.y : 0;
      const id = entry.id || entry.item.id || `trade2_${x}_${y}_${cells.length}`;
      cells.push(normalizeTabletGridCell(entry.item, id, x, y));
    }

    // Respect rate-limit headroom before issuing another chunked fetch.
    const rl = parseStashRateLimitDelayMs(fetchRes.headers);
    if (rl.delayMs > 0 && i + TRADE2_FETCH_CHUNK_SIZE < idsToFetch.length) {
      warnings.push(
        `Paused Trade2 fetch early after ${fetchedCount}/${idsToFetch.length} items due to rate limit headroom (~${Math.ceil(rl.delayMs / 1000)}s).`,
      );
      break;
    }
  }

  return {
    cells,
    totalUnpricedOnAccount,
    fetchedCount,
    truncatedAt100,
    warnings,
  };
}

/**
 * Source B: Reads a stash tab's tablets directly via the official GGG OAuth stash API.
 */
export async function fetchOAuthStashTabTablets(
  opts: FetchOAuthStashTabTabletsOptions,
): Promise<FetchTabletsResult> {
  const league = opts.league.trim();
  const tabId = opts.tabId.trim();
  const accessToken = opts.accessToken.trim();
  if (!league) throw new Error("League is required for OAuth stash fetch.");
  if (!tabId) throw new Error("Tab ID is required for OAuth stash fetch.");
  if (!accessToken) throw new Error("OAuth access token is required for OAuth stash fetch.");

  const baseUrl = (opts.baseUrl?.trim() || DEFAULT_GGG_API_BASE).replace(/\/+$/, "");
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const userAgent = opts.userAgent || resolveUserAgent();

  const url = `${baseUrl}/stash/${encodeURIComponent(league)}/${encodeURIComponent(tabId)}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
        "User-Agent": userAgent,
      },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    throw new Error(
      redactToken(
        `GGG OAuth stash request failed: ${err instanceof Error ? err.message : "network error"}`,
        accessToken,
      ),
    );
  }

  if (res.status === 401 || res.status === 403) {
    throw new Error(`GGG stash API rejected OAuth token (HTTP ${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(formatHttpError("GGG stash API", res));
  }

  const raw = await readResponseTextWithCap(res, MAX_RESPONSE_BYTES, "GGG stash response");
  const parsed = JSON.parse(raw) as {
    stash?: { items?: Array<OfficialStashItem & { x?: number; y?: number; w?: number; h?: number }> };
    items?: Array<OfficialStashItem & { x?: number; y?: number; w?: number; h?: number }>;
  };
  const items = Array.isArray(parsed.stash?.items)
    ? parsed.stash.items
    : Array.isArray(parsed.items)
      ? parsed.items
      : [];

  const cells: TabletGridCell[] = [];
  for (const item of items) {
    if (!item || !isRawTabletItem(item)) continue;
    const x = typeof item.x === "number" ? item.x : 0;
    const y = typeof item.y === "number" ? item.y : 0;
    const id = item.id || `oauth_${x}_${y}_${cells.length}`;
    cells.push(normalizeTabletGridCell(item, id, x, y));
  }

  return {
    cells,
    totalUnpricedOnAccount: null,
    fetchedCount: items.length,
    truncatedAt100: false,
    warnings: [],
  };
}

function isChaseRuleMatch(line: string, tabletType: TabletType): { isChase: boolean; isStrong: boolean; weight: number } {
  const scored = scoreTabletMod(line, tabletType);
  if (!scored.key) return { isChase: false, isStrong: false, weight: scored.weight };
  const rule = TABLET_MOD_RULES.find((r) => r.key === scored.key);
  const isChase = Boolean(rule && (rule.bucket.endsWith("_chase") || rule.weight >= 6.0));
  const isStrong = scored.weight >= 5.0 || (rule?.weight ?? 0) >= 5.5;
  return { isChase, isStrong, weight: scored.weight };
}

function estimateOpenTabletSlots(
  explicitMods: readonly string[],
  affixHints?: Record<string, { side: "prefix" | "suffix" }>,
): { openPrefixes: number; openSuffixes: number } {
  const cappedCount = Math.min(TABLET_MAX_TOTAL_MODS, explicitMods.length);
  let prefixes = 0;
  let suffixes = 0;
  let unknown = 0;

  for (const mod of explicitMods.slice(0, TABLET_MAX_TOTAL_MODS)) {
    const hint = affixHints?.[mod];
    if (hint?.side === "prefix") prefixes++;
    else if (hint?.side === "suffix") suffixes++;
    else unknown++;
  }

  let openPrefixes = Math.max(0, TABLET_MAX_PREFIXES - prefixes);
  let openSuffixes = Math.max(0, TABLET_MAX_SUFFIXES - suffixes);

  while (unknown > 0 && openPrefixes + openSuffixes > 0) {
    if (openPrefixes >= openSuffixes && openPrefixes > 0) openPrefixes--;
    else if (openSuffixes > 0) openSuffixes--;
    unknown--;
  }

  const expectedOpen = Math.max(0, TABLET_MAX_TOTAL_MODS - cappedCount);
  if (openPrefixes + openSuffixes !== expectedOpen) {
    openPrefixes = Math.min(TABLET_MAX_PREFIXES, Math.ceil(expectedOpen / 2));
    openSuffixes = Math.max(0, expectedOpen - openPrefixes);
  }

  return { openPrefixes, openSuffixes };
}

function formatPriceLabel(midDiv: number, midEx: number, usesRemaining: number | null, action: TabletAction): string {
  if (usesRemaining === 0 || midEx <= 0) return "trash";
  if (midDiv >= 0.8) {
    return `${(Math.round(midDiv * 10) / 10).toFixed(1)} div`;
  }
  if (midEx >= 3 || action === "SELL") {
    return `${Math.max(1, Math.round(midEx))} ex`;
  }
  return "trash";
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

/**
 * Evaluates a full stash tab of PoE 2 1.0 Tablets using `parsePoe2Item` + `pricePoe2Item`,
 * assigns craft/sell/run/junk actions, and groups 3-to-1 Forgemaster's Bench triples
 * (strictly same canonical base type, same rarity, non-corrupted).
 */
export function evaluateTabletTab(
  cells: readonly TabletGridCell[],
  config: TabletTabConfig,
  meta: EvaluateTabletTabMeta = {},
): TabletTabSnapshot {
  const divineInExalted = config.divineInExalted > 0 ? config.divineInExalted : DEFAULT_EX_PER_DIV;
  const chaosPerDivine = config.chaosPerDivine > 0 ? config.chaosPerDivine : 22;
  const sellThresholdEx = config.sellThresholdEx > 0 ? config.sellThresholdEx : 15;
  const minUsesForCraft = config.minUsesForCraft >= 0 ? config.minUsesForCraft : 8;

  const evaluations: TabletEvaluation[] = [];
  const reforgeCandidateIndices: number[] = [];

  for (let i = 0; i < cells.length; i++) {
    const cell = cells[i]!;
    const estimate = pricePoe2Item({
      item_text: cell.rawText,
      league: config.league,
      divine_in_exalted: divineInExalted,
      chaos_per_divine: chaosPerDivine,
    });

    const parsed = estimate.item;
    const estimatedMinDiv = round2(estimate.estimatedMinDiv);
    const estimatedMaxDiv = round2(estimate.estimatedMaxDiv);
    const estimatedMidDiv = round2((estimatedMinDiv + estimatedMaxDiv) / 2);
    const estimatedMidEx = round1(estimatedMidDiv * divineInExalted);
    const estimatedMidChaos = round1(estimatedMidDiv * chaosPerDivine);

    const explicitLines = [...new Set([...parsed.explicits, ...parsed.desecrated])];
    const modCount = explicitLines.length;
    const { openPrefixes, openSuffixes } = estimateOpenTabletSlots(explicitLines, parsed.affixHints);
    const effectiveUses = cell.usesRemaining ?? DEFAULT_TABLET_USES;

    const matchedChaseMods: string[] = [];
    let hasStrongMod = false;
    for (const line of explicitLines) {
      const check = isChaseRuleMatch(line, cell.tabletType);
      if (check.isChase) matchedChaseMods.push(line);
      if (check.isStrong) hasStrongMod = true;
    }

    let action: TabletAction;
    let actionLabel: string;
    let reason: string;

    if (cell.corrupted || cell.rarity === "Unique") {
      if (estimatedMidEx >= sellThresholdEx) {
        action = "SELL";
        actionLabel = "SELL";
        reason = `${cell.rarity === "Unique" ? "Unique" : "Corrupted"} tablet estimated at ${estimatedMidEx} ex (≥ ${sellThresholdEx} ex threshold).`;
      } else if (cell.usesRemaining !== 0) {
        action = "RUN";
        actionLabel = "RUN";
        reason = `${cell.rarity === "Unique" ? "Unique" : "Corrupted"} tablet below sell threshold (${estimatedMidEx} ex); run it yourself.`;
      } else {
        action = "JUNK";
        actionLabel = "JUNK";
        reason = "0 uses remaining — exhausted tablet.";
      }
    } else if (cell.rarity === "Normal" && modCount === 0) {
      if (effectiveUses >= minUsesForCraft) {
        action = "ALCH";
        actionLabel = "ALCH";
        reason = `Clean ${cell.baseType} (${effectiveUses} uses); Orb of Alchemy costs ~${config.alchCostEx} ex.`;
      } else {
        action = "HOLD_3_TO_1";
        actionLabel = "3→1?";
        reason = `Low uses (${effectiveUses} < ${minUsesForCraft}) — 3-to-1 Forgemaster's Bench candidate.`;
        reforgeCandidateIndices.push(i);
      }
    } else if (cell.rarity === "Magic" && modCount <= 2) {
      if (estimatedMidEx >= sellThresholdEx) {
        action = "SELL";
        actionLabel = "SELL";
        reason = `Strong Magic ${cell.baseType} estimated at ${estimatedMidEx} ex (≥ ${sellThresholdEx} ex threshold).`;
      } else if (
        (hasStrongMod || estimatedMidEx >= sellThresholdEx * 0.45) &&
        effectiveUses >= minUsesForCraft
      ) {
        if (modCount === 1) {
          action = "AUG";
          actionLabel = "AUG";
          reason = `1-mod Magic tablet with strong mod (${matchedChaseMods[0] ?? `${estimatedMidEx} ex`}); Augment before Regal.`;
        } else {
          action = "REGAL";
          actionLabel = "REGAL";
          reason = `2-mod Magic tablet with strong mod(s) (${estimatedMidEx} ex, ${effectiveUses} uses); Regal (~${config.regalCostEx} ex).`;
        }
      } else {
        action = "HOLD_3_TO_1";
        actionLabel = "3→1?";
        reason = `Weak/low-use Magic ${cell.baseType} (${estimatedMidEx} ex, ${effectiveUses} uses) — 3-to-1 candidate.`;
        reforgeCandidateIndices.push(i);
      }
    } else {
      // Rare (3-4 mods) non-corrupted
      if (estimatedMidEx >= sellThresholdEx) {
        action = "SELL";
        actionLabel = "SELL";
        reason = `Rare ${cell.baseType} estimated at ${estimatedMidEx} ex (≥ ${sellThresholdEx} ex threshold).`;
      } else if (
        openPrefixes + openSuffixes > 0 &&
        (estimatedMidEx >= sellThresholdEx * 0.55 || matchedChaseMods.length >= 2) &&
        effectiveUses >= minUsesForCraft
      ) {
        action = "EXALT";
        actionLabel = "EXALT";
        reason = `Open slot (${openPrefixes}P/${openSuffixes}S) on promising Rare (${estimatedMidEx} ex, ${matchedChaseMods.length} chase mod(s)); Exalt (~${config.exaltCostEx} ex).`;
      } else {
        action = "HOLD_3_TO_1";
        actionLabel = "3→1?";
        reason = `Below sell/exalt thresholds (${estimatedMidEx} ex, ${effectiveUses} uses) — 3-to-1 candidate.`;
        reforgeCandidateIndices.push(i);
      }
    }

    const priceLabel = formatPriceLabel(estimatedMidDiv, estimatedMidEx, cell.usesRemaining, action);

    evaluations.push({
      cell,
      estimatedMinDiv,
      estimatedMaxDiv,
      estimatedMidDiv,
      estimatedMidEx,
      estimatedMidChaos,
      priceLabel,
      action,
      actionLabel,
      reforgeGroupId: null,
      reason,
      matchedChaseMods,
      openPrefixes,
      openSuffixes,
      tradeSearchUrl: estimate.tradeSearchUrl,
      confidence: estimate.confidence,
    });
  }

  // Group 3-to-1 candidates by canonicalBaseType + rarity (strictly non-corrupted)
  const buckets = new Map<string, number[]>();
  for (const idx of reforgeCandidateIndices) {
    const ev = evaluations[idx]!;
    if (ev.cell.corrupted || ev.cell.rarity === "Unique") continue;
    const key = `${ev.cell.baseType}::${ev.cell.rarity}`;
    const list = buckets.get(key) ?? [];
    list.push(idx);
    buckets.set(key, list);
  }

  const reforgeGroups: TabletReforgeGroup[] = [];
  let nextGroupId = 1;
  let reforgeLeftoverCount = 0;

  const sortedBucketKeys = [...buckets.keys()].sort();
  for (const key of sortedBucketKeys) {
    const indices = buckets.get(key)!;
    // Reforge weakest tablets first: lowest usesRemaining, then lowest estimatedMidEx
    indices.sort((a, b) => {
      const evA = evaluations[a]!;
      const evB = evaluations[b]!;
      const usesA = evA.cell.usesRemaining ?? DEFAULT_TABLET_USES;
      const usesB = evB.cell.usesRemaining ?? DEFAULT_TABLET_USES;
      if (usesA !== usesB) return usesA - usesB;
      return evA.estimatedMidEx - evB.estimatedMidEx;
    });

    const tripleCount = Math.floor(indices.length / 3);
    for (let t = 0; t < tripleCount; t++) {
      const groupIndices = indices.slice(t * 3, t * 3 + 3);
      const groupId = nextGroupId++;
      const firstCell = evaluations[groupIndices[0]!]!.cell;

      for (const idx of groupIndices) {
        const ev = evaluations[idx]!;
        ev.action = "REFORGE_3_TO_1";
        ev.actionLabel = `3→1 #${groupId}`;
        ev.reforgeGroupId = groupId;
        ev.reason = `Forgemaster's Bench 3-to-1 group #${groupId} (${firstCell.baseType}, ${firstCell.rarity}).`;
        ev.priceLabel = formatPriceLabel(ev.estimatedMidDiv, ev.estimatedMidEx, ev.cell.usesRemaining, ev.action);
      }

      reforgeGroups.push({
        groupId,
        baseType: firstCell.baseType,
        rarity: firstCell.rarity,
        itemIds: groupIndices.map((idx) => evaluations[idx]!.cell.id),
        coords: groupIndices.map((idx) => ({ x: evaluations[idx]!.cell.x, y: evaluations[idx]!.cell.y })),
      });
    }

    const leftoverIndices = indices.slice(tripleCount * 3);
    reforgeLeftoverCount += leftoverIndices.length;
    for (const idx of leftoverIndices) {
      const ev = evaluations[idx]!;
      ev.action = "HOLD_3_TO_1";
      ev.actionLabel = "3→1?";
      ev.reforgeGroupId = null;
      ev.reason = `Need ${3 - leftoverIndices.length} more ${ev.cell.rarity} ${ev.cell.baseType} to complete a 3-to-1 triple.`;
    }
  }

  const countsByAction = Object.fromEntries(
    ALL_TABLET_ACTIONS.map((a) => [a, 0]),
  ) as Record<TabletAction, number>;

  let totalEstimatedDiv = 0;
  let totalEstimatedEx = 0;
  for (const ev of evaluations) {
    countsByAction[ev.action]++;
    totalEstimatedDiv += ev.estimatedMidDiv;
    totalEstimatedEx += ev.estimatedMidEx;
  }

  return {
    version: 1,
    source: config.source,
    league: config.league,
    tabName: config.tabName,
    accountName: config.accountName.trim() || null,
    tabId: config.tabId?.trim() || null,
    isQuad: config.isQuad,
    fetchedAt: meta.fetchedAt ?? new Date().toISOString(),
    totalUnpricedOnAccount: meta.totalUnpricedOnAccount ?? null,
    fetchedCount: meta.fetchedCount ?? cells.length,
    truncatedAt100: meta.truncatedAt100 ?? false,
    divineInExalted,
    chaosPerDivine,
    summary: {
      totalTablets: evaluations.length,
      totalEstimatedDiv: round2(totalEstimatedDiv),
      totalEstimatedEx: round1(totalEstimatedEx),
      countsByAction,
      reforgeTriplesCount: reforgeGroups.length,
      reforgeLeftoverCount,
    },
    reforgeGroups,
    tablets: evaluations,
    warnings: [...(meta.warnings ?? [])],
  };
}

export function resolveTabletSnapshotPath(): string {
  const override = process.env.EXILE_MCP_TABLET_SNAPSHOT_PATH?.trim();
  if (override) return override;
  return join(homedir(), ".exile-mcp", "tablet-tab-snapshot.json");
}

export function resolveTabletConfigPath(): string {
  const override = process.env.EXILE_MCP_TABLET_CONFIG_PATH?.trim();
  if (override) return override;
  return join(homedir(), ".exile-mcp", "tablet-tab-config.json");
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const dir = dirname(filePath);
  const tmpPath = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmpPath, JSON.stringify(data, null, 2), "utf8");
    renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup error
    }
    throw err;
  }
}

export function writeTabletTabSnapshot(snapshot: TabletTabSnapshot, filePath?: string): void {
  writeJsonAtomic(filePath ?? resolveTabletSnapshotPath(), snapshot);
}

export function readTabletTabSnapshot(filePath?: string): TabletTabSnapshot | null {
  try {
    const raw = readFileSync(filePath ?? resolveTabletSnapshotPath(), "utf8");
    const parsed = JSON.parse(raw) as TabletTabSnapshot;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.tablets)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function writeTabletTabConfig(config: TabletTabConfig, filePath?: string): void {
  writeJsonAtomic(filePath ?? resolveTabletConfigPath(), config);
}

export function readTabletTabConfig(filePath?: string): TabletTabConfig {
  try {
    const raw = readFileSync(filePath ?? resolveTabletConfigPath(), "utf8");
    const parsed = JSON.parse(raw) as Partial<TabletTabConfig>;
    return {
      ...DEFAULT_TABLET_TAB_CONFIG,
      ...parsed,
      calibration: {
        ...DEFAULT_TABLET_TAB_CONFIG.calibration,
        ...(parsed.calibration ?? {}),
      },
    };
  } catch {
    return {
      ...DEFAULT_TABLET_TAB_CONFIG,
      calibration: { ...DEFAULT_TABLET_TAB_CONFIG.calibration },
    };
  }
}
