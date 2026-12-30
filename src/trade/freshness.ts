/** Origin of an input payload used to compute a Trade2 search or converted price. */
export type FreshnessSource =
  | "live"
  | "memory_cache"
  | "disk_cache"
  | "stale_cache"
  | "input"
  | "fallback";

/** Structured freshness metadata for one input (listing payload or exchange rate). */
export interface InputFreshness {
  /** ISO timestamp when this input was fetched, or `null` when user-supplied/unknown. */
  fetchedAt: string | null;
  /** Whole seconds elapsed since `fetchedAt` at response time, or `null` when unknown. */
  ageSec: number | null;
  /** True when this input was served from memory, disk, or stale fallback cache. */
  cached: boolean;
  /** Storage/origin tier that supplied this input. */
  source: FreshnessSource;
  /** Compact phone-friendly age label, e.g. `"2 min ago"`, `"<1 min ago"`, `"just now"`. */
  label: string;
}

/** Combined freshness summary across listing payload(s) and exchange rate inputs. */
export interface PriceFreshness {
  /** Freshness of the listing/item payload (oldest input when multiple listings are merged). */
  listing?: InputFreshness;
  /** Freshness of the exchange rate used to convert prices. */
  rate?: InputFreshness;
  /** True when any contributing input was served from cache. */
  anyCached: boolean;
  /** Compact phone-friendly note, e.g. `"listing fetched 2 min ago, rate fetched 12 min ago"`. */
  note: string;
}

const MS_PER_SECOND = 1_000;
const MS_PER_MINUTE = 60 * MS_PER_SECOND;
const MS_PER_HOUR = 60 * MS_PER_MINUTE;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const FRESHNESS_PRIORITY: Record<FreshnessSource, number> = {
  stale_cache: 4,
  disk_cache: 3,
  memory_cache: 2,
  fallback: 1,
  input: 0,
  live: 0,
};

/** Formats a cache age in milliseconds as a concise, phone-friendly label. */
export function formatFreshnessAge(ageMs: number): string {
  const safeMs = Number.isFinite(ageMs) ? Math.max(0, ageMs) : 0;
  if (safeMs < 5_000) return "just now";
  if (safeMs < MS_PER_MINUTE) return "<1 min ago";
  if (safeMs < MS_PER_HOUR) {
    return `${Math.floor(safeMs / MS_PER_MINUTE)} min ago`;
  }
  if (safeMs < MS_PER_DAY) {
    const hrs = Math.floor(safeMs / MS_PER_HOUR);
    const mins = Math.floor((safeMs % MS_PER_HOUR) / MS_PER_MINUTE);
    return mins > 0 ? `${hrs} hr ${mins} min ago` : `${hrs} hr ago`;
  }
  const days = Math.floor(safeMs / MS_PER_DAY);
  return `${days}d ago`;
}

/** Builds structured `InputFreshness` metadata from a fetch timestamp (`savedAtMs`) and current clock (`nowMs`). */
export function makeInputFreshness(
  savedAtMs: number | null,
  nowMs: number,
  source: FreshnessSource,
): InputFreshness {
  const cached = source === "memory_cache" || source === "disk_cache" || source === "stale_cache";
  if (source === "input") {
    return { fetchedAt: null, ageSec: null, cached: false, source: "input", label: "user-supplied" };
  }
  if (savedAtMs === null || !Number.isFinite(savedAtMs)) {
    return {
      fetchedAt: null,
      ageSec: null,
      cached,
      source,
      label: source === "fallback" ? "fallback" : "unknown age",
    };
  }
  const clampedSavedAt = Math.min(savedAtMs, nowMs);
  const ageMs = Math.max(0, nowMs - clampedSavedAt);
  return {
    fetchedAt: new Date(clampedSavedAt).toISOString(),
    ageSec: Math.floor(ageMs / MS_PER_SECOND),
    cached,
    source,
    label: formatFreshnessAge(ageMs),
  };
}

/** Recomputes `ageSec` and `label` relative to `nowMs` when replaying a cached `InputFreshness`. */
export function refreshInputFreshness(
  entry: InputFreshness,
  nowMs: number,
  overrideSource?: FreshnessSource,
): InputFreshness {
  if (entry.source === "input") return { ...entry };
  const parsedMs = entry.fetchedAt ? Date.parse(entry.fetchedAt) : NaN;
  const source =
    overrideSource && FRESHNESS_PRIORITY[overrideSource] > FRESHNESS_PRIORITY[entry.source]
      ? overrideSource
      : entry.source;
  return makeInputFreshness(Number.isFinite(parsedMs) ? parsedMs : null, nowMs, source);
}

/** Returns the oldest `InputFreshness` among non-null candidates (breaking ties by more-stale cache tier). */
export function pickOldestInputFreshness(
  entries: ReadonlyArray<InputFreshness | null | undefined>,
): InputFreshness | undefined {
  let oldest: InputFreshness | undefined;
  let oldestMs = Number.POSITIVE_INFINITY;
  for (const entry of entries) {
    if (!entry) continue;
    const ms = entry.fetchedAt ? Date.parse(entry.fetchedAt) : NaN;
    if (!oldest) {
      oldest = entry;
      oldestMs = Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
      continue;
    }
    const candidateMs = Number.isFinite(ms) ? ms : Number.POSITIVE_INFINITY;
    if (
      candidateMs < oldestMs ||
      (candidateMs === oldestMs && FRESHNESS_PRIORITY[entry.source] > FRESHNESS_PRIORITY[oldest.source])
    ) {
      oldest = entry;
      oldestMs = candidateMs;
    }
  }
  return oldest;
}

function formatInputClause(kind: "listing" | "rate", entry: InputFreshness): string {
  if (entry.source === "input") return `${kind} user-supplied`;
  if (entry.source === "fallback" && entry.fetchedAt === null) return `${kind} fallback`;
  const staleSuffix = entry.source === "stale_cache" ? " (stale)" : "";
  return `${kind} fetched ${entry.label}${staleSuffix}`;
}

/** Formats a concise, phone-friendly note describing listing and/or exchange-rate age. */
export function buildPriceFreshnessNote(
  listing?: InputFreshness | null,
  rate?: InputFreshness | null,
): string {
  const parts: string[] = [];
  if (listing) parts.push(formatInputClause("listing", listing));
  if (rate) parts.push(formatInputClause("rate", rate));
  return parts.join(", ");
}

/** Combines listing and/or rate `InputFreshness` entries into a `PriceFreshness` summary. */
export function buildPriceFreshness(inputs: {
  listing?: InputFreshness | null;
  rate?: InputFreshness | null;
}): PriceFreshness {
  const listing = inputs.listing ?? undefined;
  const rate = inputs.rate ?? undefined;
  const anyCached = Boolean(listing?.cached || rate?.cached);
  return {
    ...(listing ? { listing } : {}),
    ...(rate ? { rate } : {}),
    anyCached,
    note: buildPriceFreshnessNote(listing, rate),
  };
}
