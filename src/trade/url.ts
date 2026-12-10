/**
 * Deterministic, zero-API-call PoE2 Trade2 search & bulk exchange URL builder.
 *
 * Generates official `https://www.pathofexile.com/trade2/search/poe2/<league>?q=...` and
 * `/trade2/exchange/poe2/<league>?q=...` links without consuming GGG trade rate-limit budget.
 */

export interface Trade2StatFilterInput {
  id: string;
  min?: number;
  max?: number;
  weight?: number;
}

export interface Trade2SearchParams {
  league?: string;
  base_type?: string;
  unique_name?: string;
  category?: string;
  rarity?: "normal" | "magic" | "rare" | "unique" | "nonunique";
  min_ilvl?: number;
  max_ilvl?: number;
  min_quality?: number;
  min_sockets?: number;
  min_dps?: number;
  min_pdps?: number;
  min_edps?: number;
  min_armour?: number;
  min_evasion?: number;
  min_es?: number;
  min_spirit?: number;
  stats?: Array<Trade2StatFilterInput | string | unknown> | Record<string, unknown> | string;
  any_stats?: Array<Trade2StatFilterInput | string | unknown> | string;
  min_any_match?: number;
  weighted_stats?: Array<Trade2StatFilterInput | unknown> | Record<string, number>;
  min_weighted_sum?: number;
  exclude_stats?: Array<Trade2StatFilterInput | string | unknown> | string;
  corrupted?: boolean;
  fractured?: boolean;
  max_price?: string | { amount: number; currency: string };
  status?: "securable" | "available" | "onlineleague" | "online" | "any";
}

export interface Trade2LinkResult {
  url: string;
  league: string;
  title: string;
  filters: string[];
  query: Record<string, unknown>;
}

const DEFAULT_LEAGUE = "Conquerors of Wraeclast";
const LEAGUE_ALIASES: Record<string, string> = {
  conquerors: "Conquerors of Wraeclast",
};

export function resolveTradeLeague(league?: string, defaultLeague?: string): string {
  const raw =
    league?.trim() ||
    defaultLeague?.trim() ||
    process.env.POE_LEAGUE?.trim() ||
    process.env.POE2_LEAGUE?.trim() ||
    DEFAULT_LEAGUE;
  return LEAGUE_ALIASES[raw.toLowerCase()] ?? raw;
}

export const CURRENCY_ALIASES: Record<string, string> = {
  ex: "exalted",
  exalt: "exalted",
  exalted: "exalted",
  "exalted-orb": "exalted",
  "exalted orb": "exalted",
  div: "divine",
  divine: "divine",
  "divine-orb": "divine",
  "divine orb": "divine",
  d: "divine",
  c: "chaos",
  chaos: "chaos",
  "chaos-orb": "chaos",
  "chaos orb": "chaos",
  annul: "annul",
  "orb-of-annulment": "annul",
  "orb of annulment": "annul",
  alch: "alch",
  "orb-of-alchemy": "alch",
  "orb of alchemy": "alch",
  regal: "regal",
  "regal-orb": "regal",
  "regal orb": "regal",
  vaal: "vaal",
  "vaal-orb": "vaal",
  "vaal orb": "vaal",
  mirror: "mirror",
  "mirror-of-kalandra": "mirror",
  "mirror of kalandra": "mirror",
};

function normalizeCurrency(raw: string): string {
  const key = raw.trim().toLowerCase();
  return CURRENCY_ALIASES[key] ?? raw.trim();
}

function toStatFilter(entry: Trade2StatFilterInput | string | unknown): Record<string, unknown> | null {
  if (typeof entry === "string") {
    const id = entry.trim();
    return id ? { id } : null;
  }
  if (!entry || typeof entry !== "object") return null;
  const e = entry as Record<string, unknown>;
  const id = typeof e.id === "string" ? e.id.trim() : "";
  if (!id) return null;
  const value: Record<string, number> = {};
  if (typeof e.min === "number" && Number.isFinite(e.min)) value.min = e.min;
  if (typeof e.max === "number" && Number.isFinite(e.max)) value.max = e.max;
  if (typeof e.weight === "number" && Number.isFinite(e.weight)) value.weight = e.weight;
  return Object.keys(value).length ? { id, value } : { id };
}

function normalizeStatList(
  raw: Trade2SearchParams["stats"] | Trade2SearchParams["weighted_stats"],
  isWeighted = false,
): Array<Record<string, unknown>> {
  if (!raw) return [];
  if (typeof raw === "string") {
    return raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((id) => ({ id }));
  }
  if (Array.isArray(raw)) {
    return raw.map(toStatFilter).filter((x): x is Record<string, unknown> => x !== null);
  }
  if (typeof raw === "object") {
    const out: Array<Record<string, unknown>> = [];
    for (const [id, v] of Object.entries(raw)) {
      if (!id.trim()) continue;
      if (typeof v === "number" && Number.isFinite(v)) {
        out.push({ id, value: isWeighted ? { weight: v } : { min: v } });
      } else if (v && typeof v === "object") {
        const obj = v as Record<string, unknown>;
        const f = toStatFilter({ id, ...obj });
        if (f) out.push(f);
      } else {
        out.push({ id });
      }
    }
    return out;
  }
  return [];
}

export function parseMaxPrice(input?: string | { amount: number; currency: string }): { max: number; option: string } | null {
  if (!input) return null;
  if (typeof input === "object") {
    const opt = CURRENCY_ALIASES[input.currency.toLowerCase()] ?? input.currency.toLowerCase();
    return Number.isFinite(input.amount) && input.amount > 0 ? { max: input.amount, option: opt } : null;
  }
  const m = input.trim().match(/^(\d+(?:\.\d+)?)\s*([a-z]+)$/i);
  if (!m) return null;
  const amount = Number(m[1]);
  const currency = CURRENCY_ALIASES[m[2]!.toLowerCase()] ?? m[2]!.toLowerCase();
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return { max: amount, option: currency };
}

export function buildTrade2SearchUrl(params: Trade2SearchParams, defaultLeague?: string): Trade2LinkResult {
  const league = resolveTradeLeague(params.league, defaultLeague);
  const statGroups: Array<Record<string, unknown>> = [];
  const summary: string[] = [];

  const andStats = normalizeStatList(params.stats);
  if (andStats.length) {
    statGroups.push({ type: "and", filters: andStats });
    summary.push(`${andStats.length} stat(s)`);
  }
  const anyStats = normalizeStatList(params.any_stats);
  if (anyStats.length) {
    statGroups.push({
      type: "count",
      value: { min: params.min_any_match ?? 1 },
      filters: anyStats,
    });
    summary.push(`any ${params.min_any_match ?? 1}/${anyStats.length} stat(s)`);
  }
  const weightedStats = normalizeStatList(params.weighted_stats, true);
  if (weightedStats.length) {
    statGroups.push({
      type: "weight",
      ...(params.min_weighted_sum != null ? { value: { min: params.min_weighted_sum } } : {}),
      filters: weightedStats,
    });
    summary.push(`${weightedStats.length} weighted stat(s)`);
  }
  const excludeStats = normalizeStatList(params.exclude_stats);
  if (excludeStats.length) {
    statGroups.push({ type: "not", filters: excludeStats });
    summary.push(`exclude ${excludeStats.length} stat(s)`);
  }
  if (statGroups.length === 0) {
    statGroups.push({ type: "and", filters: [] });
  }

  const query: Record<string, unknown> = {
    status: { option: params.status ?? "securable" },
    stats: statGroups,
  };
  const filters: Record<string, unknown> = {};

  if (params.unique_name) {
    query.name = params.unique_name;
    summary.push(params.unique_name);
  }
  if (params.base_type) {
    query.type = params.base_type;
    summary.push(params.base_type);
  }

  const typeFilters: Record<string, unknown> = {};
  if (params.category) {
    typeFilters.category = { option: params.category };
    summary.push(params.category);
  }
  if (params.rarity) {
    typeFilters.rarity = { option: params.rarity };
    summary.push(params.rarity);
  }
  if (params.min_ilvl != null || params.max_ilvl != null) {
    typeFilters.ilvl = {
      ...(params.min_ilvl != null ? { min: params.min_ilvl } : {}),
      ...(params.max_ilvl != null ? { max: params.max_ilvl } : {}),
    };
    summary.push(
      params.min_ilvl != null && params.max_ilvl != null
        ? `ilvl ${params.min_ilvl}-${params.max_ilvl}`
        : params.min_ilvl != null
          ? `ilvl ${params.min_ilvl}+`
          : `ilvl <= ${params.max_ilvl}`,
    );
  }
  if (params.min_quality != null) {
    typeFilters.quality = { min: params.min_quality };
    summary.push(`${params.min_quality}%+ qual`);
  }
  if (Object.keys(typeFilters).length) filters.type_filters = { filters: typeFilters };

  const equipmentFilters: Record<string, unknown> = {};
  if (params.min_dps != null) {
    equipmentFilters.dps = { min: params.min_dps };
    summary.push(`${params.min_dps}+ DPS`);
  }
  if (params.min_pdps != null) {
    equipmentFilters.pdps = { min: params.min_pdps };
    summary.push(`${params.min_pdps}+ pDPS`);
  }
  if (params.min_edps != null) {
    equipmentFilters.edps = { min: params.min_edps };
    summary.push(`${params.min_edps}+ eDPS`);
  }
  if (params.min_armour != null) {
    equipmentFilters.ar = { min: params.min_armour };
    summary.push(`${params.min_armour}+ Armour`);
  }
  if (params.min_evasion != null) {
    equipmentFilters.ev = { min: params.min_evasion };
    summary.push(`${params.min_evasion}+ Evasion`);
  }
  if (params.min_es != null) {
    equipmentFilters.es = { min: params.min_es };
    summary.push(`${params.min_es}+ ES`);
  }
  if (params.min_spirit != null) {
    equipmentFilters.spirit = { min: params.min_spirit };
    summary.push(`${params.min_spirit}+ Spirit`);
  }
  if (Object.keys(equipmentFilters).length) filters.equipment_filters = { filters: equipmentFilters };

  const miscFilters: Record<string, unknown> = {};
  if (params.min_sockets != null) {
    miscFilters.gem_sockets = { min: params.min_sockets };
    summary.push(`${params.min_sockets}+ sockets`);
  }
  if (params.corrupted !== undefined) {
    miscFilters.corrupted = { option: params.corrupted ? "true" : "false" };
    summary.push(params.corrupted ? "Corrupted" : "Uncorrupted");
  }
  if (params.fractured !== undefined) {
    miscFilters.fractured_item = { option: params.fractured ? "true" : "false" };
    summary.push(params.fractured ? "Fractured" : "Non-fractured");
  }
  if (Object.keys(miscFilters).length) filters.misc_filters = { filters: miscFilters };

  const tradeFilters: Record<string, unknown> = { indexed: { option: "2weeks" } };
  const price = parseMaxPrice(params.max_price);
  if (price) {
    tradeFilters.price = { max: price.max, option: price.option };
    summary.push(`<= ${price.max} ${price.option === "divine" ? "div" : price.option === "exalted" ? "ex" : price.option}`);
  }
  filters.trade_filters = { filters: tradeFilters };

  query.filters = filters;
  const payload = { query, sort: { price: "asc" } };
  const encoded = encodeURIComponent(JSON.stringify(payload));
  const url = `https://www.pathofexile.com/trade2/search/poe2/${encodeURIComponent(league)}?q=${encoded}`;
  const title = params.unique_name || params.base_type || params.category || "PoE2 Trade Search";
  return { url, league, title, filters: summary, query: payload };
}

export function buildTrade2ExchangeUrl(
  params: {
    league?: string;
    want: string[];
    have: string[];
    min_stock?: number;
  },
  defaultLeague?: string,
): Trade2LinkResult {
  const league = resolveTradeLeague(params.league, defaultLeague);
  const want = params.want.map(normalizeCurrency);
  const have = params.have.map(normalizeCurrency);
  const payload = {
    exchange: {
      status: { option: "online" },
      want,
      have,
      ...(params.min_stock != null ? { minimum: params.min_stock } : {}),
    },
  };
  const url = `https://www.pathofexile.com/trade2/exchange/poe2/${encodeURIComponent(league)}?q=${encodeURIComponent(JSON.stringify(payload))}`;
  return {
    url,
    league,
    title: `Bulk Exchange: ${want.join(", ")}`,
    filters: [
      `Want: ${want.join(", ")}`,
      `Have: ${have.join(", ")}`,
      ...(params.min_stock != null ? [`Min stock: ${params.min_stock}`] : []),
    ],
    query: payload,
  };
}
