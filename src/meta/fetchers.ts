import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { searchIndexedBuilds } from "../data/builds.js";
import { resolveUserAgent } from "../net/userAgent.js";
import {
  DEFAULT_POE2_LEAGUE,
  POE2_LEAGUE_CHRONOLOGY,
  normalizeLeagueKey,
  resolveTradeLeague,
} from "../trade/url.js";
import type { AscendancyRow } from "./analytics.js";
import {
  createNinjaClient,
  defaultNinjaClient,
  parseRetryAfterMs,
  type BuildIndexStateLeague,
  type NinjaClient,
  type NinjaResponseMeta,
} from "./ninjaClient.js";
import { queryCachedPeers, topBuildToPeer, upsertCachedPeers } from "./peerCache.js";
import {
  formatDataAge,
  LastGoodStore,
  makeSourceStamp,
  parseFetchedAtMs,
  type SourceStamp,
} from "./sourcing.js";
import {
  DEFAULT_MAX_JSON_RESPONSE_BYTES,
  DEFAULT_MAX_TEXT_RESPONSE_BYTES,
  lruGet,
  lruSet,
  readResponseJsonWithCap,
  readResponseTextWithCap,
} from "../net/httpLimits.js";

const FETCH_TIMEOUT_MS = 15_000;

export interface FetcherOptions {
  userAgent?: string;
  fetchImpl?: typeof fetch;
}

export interface MetaTopBuildEntry {
  id?: string;
  title: string;
  ascendancy: string | null;
  className: string | null;
  level?: number;
  mainSkill: string | null;
  source: string;
  url?: string;
  pobUrl?: string;
}

export type PoeNinjaBuildsSource =
  | "poe.ninja"
  | "poe.ninja_last_good_cache"
  | "cached_peers_fallback"
  | "bundled_builds_1_0_fallback";

export interface PoeNinjaMetaResult extends SourceStamp {
  league: string;
  requestedLeague?: string;
  resolvedLeague?: string | null;
  version?: string;
  snapshotName?: string;
  fallbackUsed?: boolean;
  warning?: string;
  mode: "sc" | "hc" | "ssf" | "hcssf";
  isPrivateLeague?: boolean;
  note?: string;
  totalCharacters: number;
  ascendancies: AscendancyRow[];
  topBuilds?: MetaTopBuildEntry[];
  buildsSource?: PoeNinjaBuildsSource;
  /** ISO timestamp of the poe.ninja character overview payload behind `topBuilds` (live or last-good). */
  top_builds_fetched_at?: string;
  /** Human-readable age of the top-builds payload. */
  top_builds_age?: string;
  /** Age of the top-builds payload in seconds. */
  top_builds_age_seconds?: number;
  allLeagues: Array<{
    league: string;
    mode: "sc" | "hc" | "ssf" | "hcssf";
    totalCharacters: number;
    version?: string;
    snapshotName?: string;
  }>;
}

/**
 * Builds a plain-language note for a poe.ninja endpoint that failed its refresh and
 * fell back to the last-good cache, including the upstream fetch time and age.
 */
function describeNinjaLastGood(
  endpointLabel: string,
  dataKind: string,
  meta: NinjaResponseMeta,
  nowMs: number,
): string {
  const fetchedIso = new Date(meta.fetchedAt).toISOString();
  const age = formatDataAge(Math.max(0, nowMs - meta.fetchedAt));
  const reason = meta.degradedReason ?? "refresh failed";
  const hint =
    dataKind === "ladder statistics"
      ? "Ladder shares may be out of date."
      : "Top builds may be out of date.";
  return `${endpointLabel} refresh failed (${reason}); serving last-good cached ${dataKind} fetched ${fetchedIso} (age ${age}). ${hint}`;
}

function detectMode(leagueName: string): "sc" | "hc" | "ssf" | "hcssf" {
  const s = leagueName.toLowerCase();
  if ((s.includes("hc") || s.includes("hardcore")) && s.includes("ssf")) return "hcssf";
  if (s.includes("ssf")) return "ssf";
  if (s.includes("hc") || s.includes("hardcore")) return "hc";
  return "sc";
}

function isPermanentLeague(leagueName: string): boolean {
  return /^(?:(?:hc|hardcore)\s+ssf|ssf|(?:(?:ssf|hc\s+ssf|hardcore\s+ssf)\s+)?(?:standard|hardcore))$/i.test(
    leagueName.trim(),
  );
}

function stripLeagueModePrefix(leagueName: string): string {
  return leagueName
    .trim()
    .replace(/^(?:hc\s+ssf|hardcore\s+ssf|ssf|hc|hardcore)\s+/i, "")
    .trim();
}

function chronologyRank(leagueName: string): number {
  const baseKey = normalizeLeagueKey(stripLeagueModePrefix(leagueName));
  const idx = POE2_LEAGUE_CHRONOLOGY.findIndex((name) => normalizeLeagueKey(name) === baseKey);
  return idx === -1 ? 999 : idx;
}

function normalizeFilterText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildHeaders(userAgent?: string, accept = "application/json"): Record<string, string> {
  return {
    accept,
    "user-agent": resolveUserAgent(userAgent),
  };
}

/**
 * Fetches poe.ninja's public PoE2 build-index-state (no Cloudflare bypass).
 */
export async function fetchPoeNinjaMeta(
  opts: FetcherOptions & {
    league?: string;
    mode?: "sc" | "hc" | "ssf" | "hcssf";
    ascendancy?: string;
    skill?: string;
    min_level?: number;
    max_level?: number;
    include_top_builds?: boolean;
    dataPath?: string;
    cacheDir?: string;
    cachePeers?: boolean;
    ninjaClient?: NinjaClient;
  } = {},
): Promise<PoeNinjaMetaResult> {
  const client =
    opts.ninjaClient ??
    (opts.fetchImpl
      ? createNinjaClient({
          fetchImpl: opts.fetchImpl,
          userAgent: opts.userAgent,
          rateLimitPerSec: 0,
          maxRetries: 1,
          defaultRetryAfterMs: 10,
          timeoutMs: FETCH_TIMEOUT_MS,
        })
      : defaultNinjaClient);

  const indexResult = await client.fetchBuildIndexStateWithMeta({ userAgent: opts.userAgent });
  const payload = indexResult.data;
  const indexMeta = indexResult.meta;
  const allBuilds = (payload.leagueBuilds ?? []).filter((lb) => lb.leagueName?.trim());
  const leagues = allBuilds.filter((lb) => lb.statistics?.length);

  const allLeagues = leagues.map((lb) => {
    const name = lb.leagueName!.trim();
    const sum = (lb.statistics ?? []).reduce((acc, s) => acc + (s.count ?? 0), 0);
    return {
      league: name,
      mode: detectMode(name),
      totalCharacters: sum > 0 ? sum : (lb.total ?? 0),
      ...(lb.version?.trim() ? { version: lb.version.trim() } : {}),
      ...(lb.snapshotName?.trim() ? { snapshotName: lb.snapshotName.trim() } : {}),
    };
  });

  const explicitLeagueRaw =
    opts.league?.trim() || process.env.POE2_LEAGUE?.trim() || process.env.POE_LEAGUE?.trim() || "";
  const requestedLeague = explicitLeagueRaw ? resolveTradeLeague(explicitLeagueRaw) : undefined;
  const wantMode = opts.mode ?? (requestedLeague ? detectMode(requestedLeague) : "sc");

  const isPrivateLeague = (name: string): boolean =>
    /\(PL\d+\)/i.test(name) || /\b(?:private league|stallathon|gauntlet|event)\b/i.test(name);

  const sortBestActive = (pool: BuildIndexStateLeague[]): BuildIndexStateLeague[] =>
    [...pool].sort((a, b) => {
      const rankDiff = chronologyRank(a.leagueName!) - chronologyRank(b.leagueName!);
      if (rankDiff !== 0) return rankDiff;
      return (b.total ?? 0) - (a.total ?? 0);
    });

  const pickBestFallback = (): BuildIndexStateLeague | undefined => {
    const publicChallenge = leagues.filter(
      (lb) => !isPermanentLeague(lb.leagueName!) && !isPrivateLeague(lb.leagueName!) && detectMode(lb.leagueName!) === wantMode,
    );
    const publicAny = leagues.filter((lb) => !isPrivateLeague(lb.leagueName!) && detectMode(lb.leagueName!) === wantMode);
    const publicAll = leagues.filter((lb) => !isPrivateLeague(lb.leagueName!));
    const modeAny = leagues.filter((lb) => detectMode(lb.leagueName!) === wantMode);
    if (publicChallenge.length) return sortBestActive(publicChallenge)[0];
    if (publicAny.length) return [...publicAny].sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0];
    if (publicAll.length) return sortBestActive(publicAll)[0];
    if (modeAny.length) return [...modeAny].sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0];
    return [...leagues].sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0];
  };

  let selected: BuildIndexStateLeague | undefined;
  let fallbackUsed = false;
  let warning: string | undefined;

  if (requestedLeague) {
    const wantLower = requestedLeague.toLowerCase();
    const wantSlug = normalizeLeagueKey(requestedLeague);
    const wantPrivate = isPrivateLeague(requestedLeague);

    const exactMatch = (lb: BuildIndexStateLeague): boolean => {
      const name = lb.leagueName!.trim();
      const urlSlug = lb.leagueUrl?.trim().toLowerCase() ?? "";
      return (
        name.toLowerCase() === wantLower ||
        normalizeLeagueKey(name) === wantSlug ||
        (Boolean(urlSlug) && (urlSlug === wantLower || urlSlug === wantSlug))
      );
    };

    const publicLeagues = leagues.filter((lb) => !isPrivateLeague(lb.leagueName!));
    const searchPool = wantPrivate ? leagues : publicLeagues;

    selected =
      leagues.find(exactMatch) ??
      searchPool.find((lb) => lb.leagueName!.trim().toLowerCase().includes(wantLower) && detectMode(lb.leagueName!) === wantMode) ??
      searchPool.find((lb) => normalizeLeagueKey(lb.leagueName!).includes(wantSlug) && detectMode(lb.leagueName!) === wantMode) ??
      searchPool.find((lb) => lb.leagueName!.trim().toLowerCase().includes(wantLower));

    if (!selected) {
      const archived = allBuilds.find(exactMatch);
      const fallback = pickBestFallback();
      if (fallback) {
        selected = fallback;
        fallbackUsed = true;
        const resolvedName = fallback.leagueName!.trim();
        warning = archived
          ? `Requested league "${requestedLeague}" exists on poe.ninja (${archived.total ?? 0} characters) but currently has no live ascendancy statistics; fell back to "${resolvedName}".`
          : `Requested league "${requestedLeague}" is not currently active on poe.ninja; fell back to "${resolvedName}".`;
      }
    }
  } else {
    selected = pickBestFallback();
  }

  if (!selected) {
    const fallbackName = requestedLeague || DEFAULT_POE2_LEAGUE;
    const nowMs = Date.now();
    const staleNote = indexMeta.stale
      ? describeNinjaLastGood("poe.ninja build-index-state", "ladder statistics", indexMeta, nowMs)
      : undefined;
    const emptyWarning = `No live ladder statistics currently available on poe.ninja for "${fallbackName}".`;
    return {
      league: fallbackName,
      ...(requestedLeague ? { requestedLeague } : {}),
      resolvedLeague: null,
      fallbackUsed: false,
      warning: staleNote ? `${emptyWarning} ${staleNote}` : emptyWarning,
      mode: wantMode,
      totalCharacters: 0,
      ascendancies: [],
      allLeagues,
      ...makeSourceStamp({
        source: indexMeta.source,
        fetchedAt: indexMeta.fetchedAt,
        nowMs,
        stale: indexMeta.stale,
        degraded: indexMeta.degraded,
        degradedNote: staleNote,
      }),
    };
  }

  const league = selected.leagueName!.trim();
  const mode = detectMode(league);
  const stats = selected.statistics ?? [];
  const sumCounts = stats.reduce((acc, s) => acc + (s.count ?? 0), 0);
  const total = selected.total && selected.total > sumCounts ? selected.total : sumCounts;

  const ascendancies: AscendancyRow[] = [];
  for (const s of stats) {
    const asc = (s.ascendancy || s.class || "").trim();
    if (!asc || total <= 0) continue;
    const share =
      typeof s.percentage === "number" && s.percentage > 0
        ? s.percentage / 100
        : typeof s.count === "number" && s.count > 0
          ? s.count / total
          : 0;
    const count =
      typeof s.count === "number" && s.count > 0
        ? s.count
        : Math.max(1, Math.round(total * share));
    if (share <= 0) continue;
    ascendancies.push({
      ascendancy: asc,
      className: s.class ?? null,
      characterCount: count,
      totalCharacters: total,
      share,
    });
  }
  ascendancies.sort((a, b) => b.share - a.share);

  const matchesDefaultLeague =
    normalizeLeagueKey(stripLeagueModePrefix(league)) === normalizeLeagueKey(DEFAULT_POE2_LEAGUE);
  if (!requestedLeague && !matchesDefaultLeague) {
    fallbackUsed = true;
    warning = `"${DEFAULT_POE2_LEAGUE}" does not yet have live ladder stats on poe.ninja; fell back to "${league}".`;
  }

  const selectedIsPrivate = isPrivateLeague(league);
  const privateNote =
    selectedIsPrivate && (!requestedLeague || fallbackUsed)
      ? requestedLeague
        ? `No public challenge league currently has live ladder stats on poe.ninja; fell back from "${requestedLeague}" to private league "${league}".`
        : "No public challenge league currently has live ladder stats on poe.ninja; falling back to the largest active private league."
      : undefined;
  if (privateNote) {
    fallbackUsed = true;
    if (!warning) {
      warning = privateNote;
    } else if (!/private league/i.test(warning)) {
      warning = `${warning.replace(/\.$/, "")} (private league fallback; no public challenge league has live ladder stats on poe.ninja).`;
    }
  }

  let filteredAscendancies = ascendancies;
  if (opts.ascendancy?.trim()) {
    const ascQ = normalizeFilterText(opts.ascendancy);
    filteredAscendancies = ascendancies.filter(
      (a) =>
        normalizeFilterText(a.ascendancy).includes(ascQ) ||
        normalizeFilterText(a.className ?? "").includes(ascQ),
    );
  }

  let topBuilds: MetaTopBuildEntry[] | undefined;
  let buildsSource: PoeNinjaBuildsSource | undefined;
  let charMeta: NinjaResponseMeta | undefined;
  const wantTopBuilds =
    opts.include_top_builds === true ||
    Boolean(opts.skill?.trim()) ||
    opts.min_level != null ||
    opts.max_level != null;

  if (wantTopBuilds) {
    const leagueSlug = selected.leagueUrl?.trim() || normalizeLeagueKey(league);
    let liveBuilds: MetaTopBuildEntry[] = [];
    try {
      const charResult = await client.fetchCharacterOverviewWithMeta(leagueSlug, { userAgent: opts.userAgent });
      charMeta = charResult.meta;
      const rawChars = charResult.data;
      const chars = Array.isArray(rawChars.characters) ? rawChars.characters : [];
      liveBuilds = chars
        .filter((ch) => {
          if (opts.ascendancy?.trim()) {
            const q = normalizeFilterText(opts.ascendancy);
            const ascMatch = normalizeFilterText(`${ch.ascendancy ?? ""} ${ch.class ?? ""}`).includes(q);
            if (!ascMatch) return false;
          }
          if (opts.skill?.trim()) {
            const sq = normalizeFilterText(opts.skill);
            const skillsStr = normalizeFilterText(`${ch.mainSkill ?? ""} ${(ch.skills ?? []).join(" ")}`);
            if (!skillsStr.includes(sq)) return false;
          }
          if (opts.min_level != null && (ch.level ?? 0) < opts.min_level) return false;
          if (opts.max_level != null && (ch.level ?? 100) > opts.max_level) return false;
          return true;
        })
        .slice(0, 15)
        .map((ch) => ({
          title: ch.name || `${ch.ascendancy || ch.class || "Character"}`,
          ascendancy: ch.ascendancy ?? null,
          className: ch.class ?? null,
          ...(ch.level !== undefined ? { level: ch.level } : {}),
          mainSkill: ch.mainSkill ?? ch.skills?.[0] ?? null,
          source: "poe.ninja",
        }));
    } catch {
      // Degrade cleanly below on network/403/timeout errors (no Cloudflare bypass)
    }

    if (liveBuilds.length > 0) {
      topBuilds = liveBuilds;
      const charStale = charMeta?.source === "poe.ninja_last_good_cache";
      buildsSource = charStale ? "poe.ninja_last_good_cache" : "poe.ninja";
      // Only refresh the peer cache from live rows; stale last-good rows must not reset its age.
      if (!charStale && opts.cachePeers !== false) {
        try {
          upsertCachedPeers(
            liveBuilds.map((b) => topBuildToPeer(b, { league, buildsSource: "poe.ninja" })),
            { cacheDir: opts.cacheDir },
          );
        } catch {
          // peer cache is best-effort
        }
      }
    } else {
      const cachedPeers =
        opts.cacheDir && opts.cachePeers !== false
          ? queryCachedPeers({
              cacheDir: opts.cacheDir,
              league,
              ascendancy: opts.ascendancy,
              skill: opts.skill,
              level_min: opts.min_level,
              level_max: opts.max_level,
            }).slice(0, 15)
          : [];
      if (cachedPeers.length > 0) {
        topBuilds = cachedPeers.map((p) => ({
          id: p.id,
          title: p.name,
          ascendancy: p.ascendancy?.[0] ?? null,
          className: p.className ?? null,
          level: p.level,
          mainSkill: p.skill ?? null,
          source: p.source,
          ...(p.sourceRef ? { url: p.sourceRef } : {}),
        }));
        buildsSource = "cached_peers_fallback";
        const fbNote =
          "poe.ninja live character overview returned no public rows (or 403/timeout); degraded to local cached peers.";
        warning = warning ? `${warning} ${fbNote}` : fbNote;
      } else {
        let bundled = searchIndexedBuilds({
          ascendancy: opts.ascendancy,
          query: opts.skill,
          limit: 15,
          dataPath: opts.dataPath,
        });
        let widenedToAscendancy = false;
        if (bundled.builds.length === 0 && opts.ascendancy?.trim() && opts.skill?.trim()) {
          const ascOnly = searchIndexedBuilds({
            ascendancy: opts.ascendancy,
            limit: 15,
            dataPath: opts.dataPath,
          });
          if (ascOnly.builds.length > 0) {
            bundled = ascOnly;
            widenedToAscendancy = true;
          }
        }
        topBuilds = bundled.builds.map((b) => ({
          id: b.id,
          title: b.title,
          ascendancy: b.ascendancy ?? null,
          className: b.className ?? null,
          mainSkill: b.mainSkill ?? null,
          source: b.source,
          ...(b.url ? { url: b.url } : {}),
          ...(b.pobUrl ? { pobUrl: b.pobUrl } : {}),
        }));
        buildsSource = "bundled_builds_1_0_fallback";
        const fbNote = widenedToAscendancy
          ? `poe.ninja live character overview returned no public rows (or 403); no bundled \`builds-1.0.json\` entry matched skill "${opts.skill!.trim()}" for "${opts.ascendancy!.trim()}", so fell back to other bundled "${opts.ascendancy!.trim()}" builds.`
          : topBuilds.length > 0
            ? "poe.ninja live character overview returned no public rows (or 403); fell back to bundled `builds-1.0.json` top builds."
            : "poe.ninja live character overview returned no public rows (or 403), and no bundled `builds-1.0.json` entry matched the requested filters.";
        warning = warning ? `${warning} ${fbNote}` : fbNote;
      }
    }
  }

  const nowMs = Date.now();
  const staleNotes: string[] = [];
  if (indexMeta.stale) {
    staleNotes.push(describeNinjaLastGood("poe.ninja build-index-state", "ladder statistics", indexMeta, nowMs));
  }
  if (charMeta?.stale) {
    staleNotes.push(describeNinjaLastGood("poe.ninja getcharacteroverview", "top builds", charMeta, nowMs));
  }
  if (staleNotes.length > 0) {
    const joined = staleNotes.join(" ");
    warning = warning ? `${warning} ${joined}` : joined;
  }
  const topBuildsLive = buildsSource === "poe.ninja" || buildsSource === "poe.ninja_last_good_cache";
  const topBuildsStamp =
    charMeta && topBuildsLive
      ? (() => {
          const s = makeSourceStamp({
            source: charMeta.source,
            fetchedAt: charMeta.fetchedAt,
            nowMs,
            stale: charMeta.stale,
            degraded: charMeta.degraded,
            degradedNote: charMeta.degradedReason,
          });
          return {
            top_builds_fetched_at: s.fetched_at ?? undefined,
            top_builds_age: s.age ?? undefined,
            top_builds_age_seconds: s.age_seconds ?? undefined,
          };
        })()
      : {};
  const stamp = makeSourceStamp({
    source: indexMeta.source,
    fetchedAt: indexMeta.fetchedAt,
    nowMs,
    stale: indexMeta.stale || Boolean(charMeta?.stale),
    degraded: indexMeta.degraded || Boolean(charMeta?.degraded),
    degradedNote: staleNotes.join(" ") || undefined,
  });

  return {
    ...stamp,
    league,
    ...(requestedLeague ? { requestedLeague } : {}),
    resolvedLeague: league,
    ...(selected.version?.trim() ? { version: selected.version.trim() } : {}),
    ...(selected.snapshotName?.trim() ? { snapshotName: selected.snapshotName.trim() } : {}),
    fallbackUsed,
    ...(warning ? { warning } : {}),
    mode,
    isPrivateLeague: selectedIsPrivate,
    ...(privateNote ? { note: privateNote } : {}),
    totalCharacters: total,
    ascendancies: filteredAscendancies,
    ...(topBuilds !== undefined ? { topBuilds, buildsSource } : {}),
    ...(topBuildsLive ? topBuildsStamp : {}),
    allLeagues,
  };
}

export interface Poe2ScoutPriceItem {
  name: string;
  apiId: string | null;
  category: string;
  priceEx: number | null;
  quantity: number | null;
  priceBasis?: "scout_spot" | "scout_weighted_median";
}

export interface Poe2ScoutCurrencyLookupResult extends SourceStamp {
  league: string;
  requestedLeague?: string;
  resolvedLeague?: string | null;
  fallbackUsed?: boolean;
  name: string;
  apiId: string;
  category: string;
  priceEx: number | null;
  hasLivePrice: boolean;
}

/** Converts a PoE2 currency/rune/soul core display name into poe2scout's URL `apiId` slug. */
export function toPoe2ScoutApiId(nameOrSlug: string): string {
  return nameOrSlug
    .trim()
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export interface Poe2ScoutPricesResult extends SourceStamp {
  league: string | null;
  requestedLeague?: string;
  resolvedLeague?: string | null;
  fallbackUsed?: boolean;
  availableLeagues?: string[];
  warning?: string;
  category: string;
  items: Poe2ScoutPriceItem[];
}

interface ScoutLeagueEntry {
  Value: string;
  ShortName?: string;
  IsCurrent?: boolean;
}

function isScoutHcLeague(entry: ScoutLeagueEntry): boolean {
  return (
    /\b(?:hc|hardcore)\b/i.test(entry.Value) ||
    /(?:^|_)hc$|hardcore/i.test(entry.ShortName ?? "")
  );
}

function matchScoutLeague(
  requested: string,
  leagues: readonly ScoutLeagueEntry[],
): { entry: ScoutLeagueEntry; matchType: "exact" | "fuzzy" } | null {
  const reqLower = requested.trim().toLowerCase();
  const reqSlug = normalizeLeagueKey(requested);
  const wantHc = detectMode(requested) === "hc" || detectMode(requested) === "hcssf";

  // 1. Exact Value or ShortName match
  const exact = leagues.find(
    (l) =>
      l.Value.trim().toLowerCase() === reqLower ||
      (l.ShortName && l.ShortName.trim().toLowerCase() === reqLower),
  );
  if (exact) return { entry: exact, matchType: "exact" };

  // 2. Normalized alphanumeric slug match (e.g. "forbiddenrites" -> "Forbidden Rites")
  const slugHit = leagues.find(
    (l) =>
      normalizeLeagueKey(l.Value) === reqSlug ||
      (l.ShortName && normalizeLeagueKey(l.ShortName) === reqSlug),
  );
  if (slugHit) return { entry: slugHit, matchType: "exact" };

  // 3. Mode-preserving fuzzy substring match (e.g. "Forbidden" -> "Forbidden Rites", "HC Forbidden" -> "HC Forbidden Rites")
  const reqBaseSlug = normalizeLeagueKey(stripLeagueModePrefix(requested));
  const sameMode = leagues.filter((l) => isScoutHcLeague(l) === wantHc);
  const fuzzySameMode = sameMode.find((l) => {
    const valSlug = normalizeLeagueKey(stripLeagueModePrefix(l.Value));
    const shortSlug = l.ShortName ? normalizeLeagueKey(l.ShortName) : "";
    return (
      valSlug === reqBaseSlug ||
      (reqBaseSlug.length >= 4 && (valSlug.includes(reqBaseSlug) || reqBaseSlug.includes(valSlug))) ||
      (shortSlug && shortSlug === reqBaseSlug)
    );
  });
  if (fuzzySameMode) return { entry: fuzzySameMode, matchType: "fuzzy" };

  return null;
}

function pickBestScoutFallback(
  leagues: readonly ScoutLeagueEntry[],
  wantHc: boolean,
): ScoutLeagueEntry | undefined {
  const sameMode = leagues.filter((l) => isScoutHcLeague(l) === wantHc);
  const pool = sameMode.length ? sameMode : leagues;

  // 1. Prefer upstream IsCurrent flag if set
  const current = pool.find((l) => l.IsCurrent);
  if (current) return current;

  // 2. Prefer canonical PoE2 league if present
  const defaultTarget = wantHc ? `HC ${DEFAULT_POE2_LEAGUE}` : DEFAULT_POE2_LEAGUE;
  const canonical = pool.find((l) => normalizeLeagueKey(l.Value) === normalizeLeagueKey(defaultTarget));
  if (canonical) return canonical;

  // 3. Prefer newest challenge league by PoE2 chronology (e.g. Forbidden Rites over Runes of Aldur)
  const challenge = pool
    .filter((l) => !isPermanentLeague(l.Value))
    .sort((a, b) => chronologyRank(a.Value) - chronologyRank(b.Value));
  if (challenge.length) return challenge[0];

  // 4. Permanent league fallback
  const perm = pool.find((l) => isPermanentLeague(l.Value));
  return perm ?? pool[0];
}

function computeVolumeWeightedMedian(entries: ReadonlyArray<{ price: number; quantity: number }>): number | null {
  if (!entries.length) return null;
  const sorted = [...entries].sort((a, b) => a.price - b.price);
  const totalVol = sorted.reduce((acc, e) => acc + e.quantity, 0);
  if (!(totalVol > 0)) return null;
  const half = totalVol / 2;
  let cum = 0;
  for (const e of sorted) {
    cum += e.quantity;
    if (cum >= half) return e.price;
  }
  return sorted[sorted.length - 1]!.price;
}

export function parseScoutPriceItems(raw: Record<string, unknown>, category: string): Poe2ScoutPriceItem[] {
  if (!raw || typeof raw !== "object") return [];
  const list = (Array.isArray(raw)
    ? raw
    : Array.isArray(raw.Items)
      ? raw.Items
      : Array.isArray(raw.items)
        ? raw.items
        : []) as Array<Record<string, unknown>>;

  const items: Poe2ScoutPriceItem[] = [];
  for (const row of list) {
    if (!row || typeof row !== "object") continue;
    const name = String(row.Text ?? row.text ?? row.Name ?? row.name ?? "").trim();
    if (!name) continue;
    const rawPrice = row.CurrentPrice ?? row.currentPrice ?? row.Price ?? row.price;
    const rawQty = row.CurrentQuantity ?? row.currentQuantity ?? row.Quantity ?? row.quantity;
    const spotPriceEx = typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
    const quantity = typeof rawQty === "number" && Number.isFinite(rawQty) ? rawQty : null;

    let priceEx = spotPriceEx;
    let priceBasis: Poe2ScoutPriceItem["priceBasis"] = spotPriceEx !== null ? "scout_spot" : undefined;

    const rawLogs = row.PriceLogs ?? row.priceLogs;
    if (Array.isArray(rawLogs) && (quantity === null || quantity < 10)) {
      const validLogs: Array<{ price: number; quantity: number }> = [];
      for (const entry of rawLogs) {
        if (!entry || typeof entry !== "object") continue;
        const rec = entry as Record<string, unknown>;
        const p = rec.Price ?? rec.price;
        const q = rec.Quantity ?? rec.quantity;
        if (
          typeof p === "number" &&
          Number.isFinite(p) &&
          p > 0 &&
          typeof q === "number" &&
          Number.isFinite(q) &&
          q > 0
        ) {
          validLogs.push({ price: p, quantity: q });
        }
      }
      if (validLogs.length > 0) {
        const maxLogQty = validLogs.reduce((mx, e) => (e.quantity > mx ? e.quantity : mx), 0);
        const minSolidQty = Math.max(10, Math.floor(maxLogQty / 20));
        const solidLogs = validLogs.filter((e) => e.quantity >= minSolidQty);
        if (solidLogs.length >= 2) {
          const wmed = computeVolumeWeightedMedian(solidLogs);
          if (wmed !== null) {
            priceEx = wmed;
            priceBasis = "scout_weighted_median";
          }
        }
      }
    }

    const apiId = typeof (row.ApiId ?? row.apiId) === "string" ? String(row.ApiId ?? row.apiId) : null;
    const cat = String(row.CategoryApiId ?? row.categoryApiId ?? category);
    items.push({ name, apiId, category: cat, priceEx, quantity, ...(priceBasis ? { priceBasis } : {}) });
  }
  return items;
}

/**
 * Fetches public poe2scout currency/unique prices normalized in ex via `api.poe2scout.com`.
 * Resolves league aliases via `resolveTradeLeague`, fuzzy-matches against available poe2scout leagues,
 * and reports `requestedLeague`, `resolvedLeague`, `fallbackUsed`, and `warning` whenever a fallback is required.
 */
const POE2SCOUT_CATEGORY_ALIASES: Readonly<Record<string, string>> = {
  omen: "ritual",
  omens: "ritual",
  jewels: "jewel",
  idols: "idol",
  essence: "essences",
  rune: "runes",
  soulcore: "ultimatum",
  soulcores: "ultimatum",
  "soul core": "ultimatum",
  "soul cores": "ultimatum",
  "soul-core": "ultimatum",
  "soul-cores": "ultimatum",
  catalyst: "breach",
  catalysts: "breach",
  emotion: "delirium",
  emotions: "delirium",
  liquid: "delirium",
  liquids: "delirium",
  fragment: "fragments",
  armours: "armour",
  weapons: "weapon",
  accessories: "accessory",
  flasks: "flask",
};

const POE2SCOUT_MAX_PAGES = 5;

const POE2SCOUT_CACHE_TTL_MS = 5 * 60_000;
const POE2SCOUT_LAST_GOOD_TTL_MS = 24 * 3_600_000;
/**
 * Conservative default spacing between api.poe2scout.com requests (2 req/s).
 * poe2scout's published terms/rate limits are unverified, so keep this gentle;
 * override with EXILE_MCP_POE2SCOUT_MIN_INTERVAL_MS if needed.
 */
export const POE2SCOUT_DEFAULT_MIN_INTERVAL_MS = 500;
const POE2SCOUT_MAX_RETRY_AFTER_MS = 15_000;
const POE2SCOUT_DEFAULT_RETRY_AFTER_MS = 1_000;

/** Effective minimum spacing between api.poe2scout.com requests in ms. */
export function getPoe2ScoutMinIntervalMs(): number {
  const raw = process.env.EXILE_MCP_POE2SCOUT_MIN_INTERVAL_MS?.trim();
  if (raw) {
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 0) return Math.trunc(n);
  }
  return POE2SCOUT_DEFAULT_MIN_INTERVAL_MS;
}

let poe2ScoutNextAllowedAt = 0;
let poe2ScoutQueue: Promise<void> = Promise.resolve();

async function acquirePoe2ScoutSlot(minIntervalMs: number): Promise<void> {
  if (minIntervalMs <= 0) return;
  const prev = poe2ScoutQueue;
  let release!: () => void;
  poe2ScoutQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    const waitMs = poe2ScoutNextAllowedAt - Date.now();
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    poe2ScoutNextAllowedAt = Date.now() + minIntervalMs;
  } finally {
    release();
  }
}

const POE2SCOUT_CACHE_MAX_ENTRIES = 128;
const poe2ScoutCache = new Map<string, { at: number; value: Poe2ScoutPricesResult }>();
const poe2ScoutInflight = new Map<string, Promise<Poe2ScoutPricesResult>>();
/** Shared poe2scout league-index cache (30 min) so every category fetch stops re-hitting /poe2/Leagues. */
const POE2SCOUT_LEAGUES_CACHE_TTL_MS = 30 * 60_000;
let poe2ScoutLeaguesCache: { at: number; value: ScoutLeagueEntry[] } | null = null;
const poe2ScoutLastGood = new LastGoodStore({
  namespace: "poe2scout",
  ttlMs: POE2SCOUT_LAST_GOOD_TTL_MS,
});

/** Clears the in-memory poe2scout price cache, league index cache, in-flight dedup map and last-good memory. */
export function clearPoe2ScoutCache(): void {
  poe2ScoutCache.clear();
  poe2ScoutInflight.clear();
  poe2ScoutLeaguesCache = null;
  poe2ScoutLastGood.clearMemory();
}

/** Recomputes the age stamp on a cached poe2scout result without refetching. */
function restampScoutResult(value: Poe2ScoutPricesResult): Poe2ScoutPricesResult {
  if (value.source === "poe2scout_last_good_cache") return value;
  const fetchedMs = parseFetchedAtMs(value.fetched_at);
  if (fetchedMs === null) return value;
  return { ...value, ...makeSourceStamp({ source: value.source, fetchedAt: fetchedMs }) };
}

/** Serves the last-good poe2scout payload when a refresh fails. */
function degradeScoutToLastGood(
  err: unknown,
  lastGood: { value: Poe2ScoutPricesResult; fetchedAt: number },
): Poe2ScoutPricesResult {
  const nowMs = Date.now();
  const reason = err instanceof Error ? err.message : String(err);
  const stamp = makeSourceStamp({
    source: "poe2scout_last_good_cache",
    fetchedAt: lastGood.fetchedAt,
    nowMs,
    stale: true,
    degraded: true,
    degradedNote: `poe2scout refresh failed (${reason}); serving last-good cached prices fetched ${new Date(lastGood.fetchedAt).toISOString()} (age ${formatDataAge(Math.max(0, nowMs - lastGood.fetchedAt))}). Prices may be out of date.`,
  });
  const note = stamp.degraded_note ?? "Serving last-good cached poe2scout prices.";
  return {
    ...lastGood.value,
    ...stamp,
    warning: lastGood.value.warning ? `${lastGood.value.warning} ${note}` : note,
  };
}

/**
 * Cached poe2scout price fetch (5-minute TTL + in-flight dedup + 24h last-good fallback).
 * Bypassed when a custom `fetchImpl` is supplied unless `useCache === true`, so mocked
 * tests stay deterministic.
 */
export async function fetchPoe2ScoutPrices(
  opts: FetcherOptions & { league?: string; category?: string; kind?: string; useCache?: boolean } = {},
): Promise<Poe2ScoutPricesResult> {
  const useCache = opts.useCache ?? !opts.fetchImpl;
  if (!useCache) return fetchPoe2ScoutPricesUncached(opts);
  const league = (opts.league?.trim() || process.env.POE2_LEAGUE?.trim() || process.env.POE_LEAGUE?.trim() || "").toLowerCase();
  const cat = (opts.category?.trim() || opts.kind?.trim() || "currency").toLowerCase();
  const key = `${league}|${cat}`;
  const hit = lruGet(poe2ScoutCache, key);
  if (hit && Date.now() - hit.at < POE2SCOUT_CACHE_TTL_MS) return restampScoutResult(hit.value);
  const pending = poe2ScoutInflight.get(key);
  if (pending) return pending;
  const p = (async (): Promise<Poe2ScoutPricesResult> => {
    try {
      const value = await fetchPoe2ScoutPricesUncached(opts);
      const at = Date.now();
      lruSet(poe2ScoutCache, key, { at, value }, POE2SCOUT_CACHE_MAX_ENTRIES);
      if (value.items.length > 0) poe2ScoutLastGood.set(key, value, at);
      return value;
    } catch (err) {
      const lastGood = poe2ScoutLastGood.get<Poe2ScoutPricesResult>(key);
      if (!lastGood) throw err;
      return degradeScoutToLastGood(err, lastGood);
    }
  })().finally(() => {
    poe2ScoutInflight.delete(key);
  });
  poe2ScoutInflight.set(key, p);
  return p;
}

async function fetchPoe2ScoutPricesUncached(
  opts: FetcherOptions & { league?: string; category?: string; kind?: string },
): Promise<Poe2ScoutPricesResult> {
  const rawCategory = (opts.category?.trim() || opts.kind?.trim() || "currency").toLowerCase();
  const category = POE2SCOUT_CATEGORY_ALIASES[rawCategory] ?? rawCategory;
  const doFetch = opts.fetchImpl ?? fetch;
  // Pace real network calls only; mocked fetchImpl tests stay instant and deterministic.
  const pacingMs = opts.fetchImpl ? 0 : getPoe2ScoutMinIntervalMs();
  const scoutFetch = async (url: string): Promise<Response> => {
    const headers = buildHeaders(opts.userAgent);
    for (let attempt = 0; attempt <= 1; attempt++) {
      await acquirePoe2ScoutSlot(pacingMs);
      const res = await doFetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.status === 429 && attempt === 0) {
        const waitMs = parseRetryAfterMs(
          res.headers.get("retry-after"),
          Date.now(),
          POE2SCOUT_DEFAULT_RETRY_AFTER_MS,
          POE2SCOUT_MAX_RETRY_AFTER_MS,
        );
        if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      return res;
    }
    throw new Error("poe2scout HTTP 429 (retry limit reached)");
  };

  const isUniqueCategory = /^(?:unique|armour|weapon|accessory|flask|jewel|sanctum|relic)/i.test(category);
  const endpoint = isUniqueCategory ? "Uniques" : "Currencies";

  const fetchLeagueItems = async (targetLeague: string, page = 1): Promise<Response> => {
    const url = new URL(
      `https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(targetLeague)}/${endpoint}/ByCategory`,
    );
    url.searchParams.set("category", category);
    url.searchParams.set("page", String(page));
    url.searchParams.set("perPage", "250");
    url.searchParams.set("referenceCurrency", "exalted");
    return scoutFetch(url.toString());
  };

  const fetchAvailableLeagues = async (): Promise<ScoutLeagueEntry[]> => {
    const cacheable = !opts.fetchImpl;
    if (cacheable && poe2ScoutLeaguesCache && Date.now() - poe2ScoutLeaguesCache.at < POE2SCOUT_LEAGUES_CACHE_TTL_MS) {
      return poe2ScoutLeaguesCache.value;
    }
    try {
      const lRes = await scoutFetch("https://api.poe2scout.com/poe2/Leagues");
      if (!lRes.ok) return [];
      const rawLeagues = await readResponseJsonWithCap<Array<{ Value?: string; ShortName?: string; IsCurrent?: boolean }>>(
        lRes,
        DEFAULT_MAX_JSON_RESPONSE_BYTES,
        "poe2scout leagues",
      );
      const leagues = (Array.isArray(rawLeagues) ? rawLeagues : [])
        .filter((l): l is ScoutLeagueEntry => typeof l?.Value === "string" && l.Value.trim().length > 0)
        .map((l) => ({ Value: l.Value.trim(), ShortName: l.ShortName?.trim(), IsCurrent: Boolean(l.IsCurrent) }));
      if (cacheable && leagues.length > 0) {
        poe2ScoutLeaguesCache = { at: Date.now(), value: leagues };
      }
      return leagues;
    } catch {
      return [];
    }
  };

  const explicitLeagueRaw =
    opts.league?.trim() || process.env.POE2_LEAGUE?.trim() || process.env.POE_LEAGUE?.trim() || "";

  let requestedLeague: string;
  let resolvedLeague: string;
  let fallbackUsed = false;
  let availableLeagues: string[] | undefined;
  let warning: string | undefined;
  let res: Response;

  if (explicitLeagueRaw) {
    requestedLeague = resolveTradeLeague(explicitLeagueRaw);
    resolvedLeague = requestedLeague;
    res = await fetchLeagueItems(resolvedLeague);

    if (!res.ok && (res.status === 400 || res.status === 404)) {
      const leagues = await fetchAvailableLeagues();
      if (leagues.length > 0) {
        availableLeagues = leagues.map((l) => l.Value);
        const matched = matchScoutLeague(requestedLeague, leagues);
        if (matched && matched.entry.Value !== resolvedLeague) {
          resolvedLeague = matched.entry.Value;
          res = await fetchLeagueItems(resolvedLeague);
          if (matched.matchType === "fuzzy") {
            warning = `Fuzzy-matched requested league "${requestedLeague}" to poe2scout league "${resolvedLeague}".`;
          }
        } else if (!matched) {
          const wantHc = detectMode(requestedLeague) === "hc" || detectMode(requestedLeague) === "hcssf";
          const fallback = pickBestScoutFallback(leagues, wantHc);
          if (fallback) {
            resolvedLeague = fallback.Value;
            fallbackUsed = true;
            warning = `Requested league "${requestedLeague}" is not available on poe2scout (available: ${availableLeagues.join(", ")}). Fell back to "${resolvedLeague}" prices — treat as reference only.`;
            res = await fetchLeagueItems(resolvedLeague);
          }
        }
      }
    }
  } else {
    const leagues = await fetchAvailableLeagues();
    if (leagues.length > 0) {
      availableLeagues = leagues.map((l) => l.Value);
      const current = leagues.find((l) => l.IsCurrent && !isScoutHcLeague(l)) ?? leagues.find((l) => l.IsCurrent);
      if (current) {
        requestedLeague = current.Value;
        resolvedLeague = current.Value;
      } else {
        const best = pickBestScoutFallback(leagues, false)!;
        requestedLeague = DEFAULT_POE2_LEAGUE;
        resolvedLeague = best.Value;
        if (normalizeLeagueKey(resolvedLeague) !== normalizeLeagueKey(DEFAULT_POE2_LEAGUE)) {
          fallbackUsed = true;
          warning = `poe2scout currently reports no league with IsCurrent=true and does not yet list "${DEFAULT_POE2_LEAGUE}"; fell back to most recent available league "${resolvedLeague}". Pass league explicitly to override.`;
        }
      }
    } else {
      requestedLeague = DEFAULT_POE2_LEAGUE;
      resolvedLeague = "Standard";
      fallbackUsed = true;
      warning = `Unable to query poe2scout league index; fell back to "Standard" instead of "${DEFAULT_POE2_LEAGUE}".`;
    }
    res = await fetchLeagueItems(resolvedLeague);
  }

  if (!res.ok) {
    throw new Error(`poe2scout HTTP ${res.status}`);
  }
  const raw = await readResponseJsonWithCap<Record<string, unknown>>(
    res,
    DEFAULT_MAX_JSON_RESPONSE_BYTES,
    "poe2scout prices",
  );
  const items = parseScoutPriceItems(raw, category);
  const rawPages = raw && typeof raw === "object" ? Number(raw.Pages ?? raw.pages ?? 1) : 1;
  if (Number.isFinite(rawPages) && rawPages > 1) {
    const seen = new Set(items.map((it) => (it.apiId ?? it.name).toLowerCase()));
    const maxPage = Math.min(Math.trunc(rawPages), POE2SCOUT_MAX_PAGES);
    for (let page = 2; page <= maxPage; page++) {
      const nextRes = await fetchLeagueItems(resolvedLeague, page);
      if (!nextRes.ok) break;
      const nextRaw = await readResponseJsonWithCap<Record<string, unknown>>(
        nextRes,
        DEFAULT_MAX_JSON_RESPONSE_BYTES,
        `poe2scout prices page ${page}`,
      );
      const nextItems = parseScoutPriceItems(nextRaw, category);
      if (nextItems.length === 0) break;
      for (const it of nextItems) {
        const dedupeKey = (it.apiId ?? it.name).toLowerCase();
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        items.push(it);
      }
    }
  }

  return {
    ...makeSourceStamp({ source: "poe2scout", fetchedAt: Date.now() }),
    league: resolvedLeague,
    requestedLeague,
    resolvedLeague,
    fallbackUsed,
    ...(availableLeagues ? { availableLeagues } : {}),
    ...(warning ? { warning } : {}),
    category,
    items,
  };
}

/**
 * Direct single-item lookup via `GET /poe2/Leagues/{league}/Currencies/{apiId}`.
 * Useful when `ByCategory` omits an item (for example, unpriced soul cores filed under `vaal`
 * such as `"Jiquani's Soul Core of Severing"`). Returns `null` on HTTP 404.
 */
export async function fetchPoe2ScoutCurrencyByApiId(
  nameOrApiId: string,
  opts: FetcherOptions & { league?: string } = {},
): Promise<Poe2ScoutCurrencyLookupResult | null> {
  const apiId = toPoe2ScoutApiId(nameOrApiId);
  if (!apiId) return null;

  const doFetch = opts.fetchImpl ?? fetch;
  const pacingMs = opts.fetchImpl ? 0 : getPoe2ScoutMinIntervalMs();
  const scoutFetch = async (url: string): Promise<Response> => {
    const headers = buildHeaders(opts.userAgent);
    for (let attempt = 0; attempt <= 1; attempt++) {
      await acquirePoe2ScoutSlot(pacingMs);
      const res = await doFetch(url, { headers, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
      if (res.status === 429 && attempt === 0) {
        const waitMs = parseRetryAfterMs(
          res.headers.get("retry-after"),
          Date.now(),
          POE2SCOUT_DEFAULT_RETRY_AFTER_MS,
          POE2SCOUT_MAX_RETRY_AFTER_MS,
        );
        if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
        continue;
      }
      return res;
    }
    throw new Error("poe2scout HTTP 429 (retry limit reached)");
  };

  const explicitLeagueRaw =
    opts.league?.trim() || process.env.POE2_LEAGUE?.trim() || process.env.POE_LEAGUE?.trim() || "";
  const requestedLeague = explicitLeagueRaw ? resolveTradeLeague(explicitLeagueRaw) : DEFAULT_POE2_LEAGUE;
  let resolvedLeague = requestedLeague;
  let fallbackUsed = false;

  const fetchItem = (targetLeague: string) =>
    scoutFetch(
      `https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(targetLeague)}/Currencies/${encodeURIComponent(apiId)}`,
    );

  let res = await fetchItem(resolvedLeague);
  if (res.status === 404) return null;
  if (!res.ok && res.status === 400) {
    try {
      const lRes = await scoutFetch("https://api.poe2scout.com/poe2/Leagues");
      if (lRes.ok) {
        const rawLeagues = await readResponseJsonWithCap<Array<{ Value?: string; ShortName?: string; IsCurrent?: boolean }>>(
          lRes,
          DEFAULT_MAX_JSON_RESPONSE_BYTES,
          "poe2scout leagues",
        );
        const leagues = (Array.isArray(rawLeagues) ? rawLeagues : [])
          .filter((l): l is ScoutLeagueEntry => typeof l?.Value === "string" && l.Value.trim().length > 0)
          .map((l) => ({ Value: l.Value.trim(), ShortName: l.ShortName?.trim(), IsCurrent: Boolean(l.IsCurrent) }));
        const matched = matchScoutLeague(requestedLeague, leagues);
        const wantHc = detectMode(requestedLeague) === "hc" || detectMode(requestedLeague) === "hcssf";
        const target = matched?.entry ?? pickBestScoutFallback(leagues, wantHc);
        if (target && target.Value !== resolvedLeague) {
          resolvedLeague = target.Value;
          fallbackUsed = !matched;
          res = await fetchItem(resolvedLeague);
          if (res.status === 404) return null;
        }
      }
    } catch {
      // fall through to status check
    }
  }
  if (!res.ok) {
    throw new Error(`poe2scout HTTP ${res.status}`);
  }

  const raw = await readResponseJsonWithCap<Record<string, unknown>>(
    res,
    DEFAULT_MAX_JSON_RESPONSE_BYTES,
    "poe2scout currency lookup",
  );
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const name = String(raw.Text ?? raw.text ?? raw.Name ?? raw.name ?? nameOrApiId).trim();
  const category = String(raw.CategoryApiId ?? raw.categoryApiId ?? "").trim().toLowerCase() || "currency";
  const rawPrice = raw.CurrentPrice ?? raw.currentPrice ?? raw.Price ?? raw.price;
  const priceEx = typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;

  return {
    ...makeSourceStamp({ source: "poe2scout", fetchedAt: Date.now() }),
    league: resolvedLeague,
    requestedLeague,
    resolvedLeague,
    fallbackUsed,
    name,
    apiId: String(raw.ApiId ?? raw.apiId ?? apiId),
    category,
    priceEx,
    hasLivePrice: priceEx !== null,
  };
}

export interface PobbinCodeResult {
  id: string;
  url: string;
  code: string;
}

function decodeHtmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

/**
 * Resolves a PoB2 share link from `pobb.in/<id>`, `pob.codes/b/<id>`, `poe.ninja/poe2/pob/<id>`, or `maxroll.gg/poe2/pob/<id>`
 * into a raw base64+zlib PoB2 export code. Respects `pobb.in/robots.txt` (HTML page only, never `/raw`).
 */
export async function fetchPobImportCode(
  urlOrId: string,
  opts: FetcherOptions = {},
): Promise<PobbinCodeResult> {
  const trimmed = urlOrId.trim();
  if (/^https?:\/\/(?:www\.)?pob\.codes\/b\/([A-Za-z0-9_-]+)/i.test(trimmed)) {
    const id = trimmed.match(/\/b\/([A-Za-z0-9_-]+)/i)![1]!;
    const rawUrl = `https://api.pob.codes/${id}/raw`;
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(rawUrl, {
      headers: buildHeaders(opts.userAgent, "text/plain"),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`pob.codes HTTP ${res.status} for ${rawUrl}`);
    const code = (await readResponseTextWithCap(res, DEFAULT_MAX_TEXT_RESPONSE_BYTES, "pob.codes")).replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/_=-]{16,}$/.test(code)) {
      throw new Error(`No valid PoB2 export code returned by ${rawUrl}`);
    }
    return { id, url: `https://pob.codes/b/${id}`, code };
  }
  if (/^https?:\/\/(?:www\.)?poe\.ninja\/(?:poe2\/)?pob\/([A-Za-z0-9_-]+)/i.test(trimmed)) {
    const id = trimmed.match(/\/pob\/([A-Za-z0-9_-]+)/i)![1]!;
    const pageUrl = `https://poe.ninja/poe2/pob/${id}`;
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(pageUrl, {
      headers: buildHeaders(opts.userAgent, "text/html,application/xhtml+xml"),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`poe.ninja PoB HTTP ${res.status} for ${pageUrl}`);
    const html = await readResponseTextWithCap(res, DEFAULT_MAX_TEXT_RESPONSE_BYTES, "poe.ninja PoB");
    const match = html.match(/\b(eN[A-Za-z0-9+/_-]{120,}={0,2})\b/);
    if (!match) {
      throw new Error(`No PoB2 export code found on ${pageUrl}. Export the PoB code from poe.ninja and paste it directly.`);
    }
    return { id, url: pageUrl, code: match[1]! };
  }
  if (/^https?:\/\/(?:www\.)?maxroll\.gg\/poe2\/pob\/([A-Za-z0-9_-]+)/i.test(trimmed)) {
    const id = trimmed.match(/\/pob\/([A-Za-z0-9_-]+)/i)![1]!;
    const pageUrl = `https://maxroll.gg/poe2/pob/${id}`;
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(pageUrl, {
      headers: buildHeaders(opts.userAgent, "text/html,application/xhtml+xml"),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Maxroll PoB HTTP ${res.status} for ${pageUrl}`);
    const html = await readResponseTextWithCap(res, DEFAULT_MAX_TEXT_RESPONSE_BYTES, "Maxroll PoB");
    const match = html.match(/\b(eN[A-Za-z0-9+/_-]{120,}={0,2})\b/);
    if (!match) {
      throw new Error(`No PoB2 export code found on ${pageUrl}. Copy the PoB code from Maxroll and paste it directly.`);
    }
    return { id, url: pageUrl, code: match[1]! };
  }
  return fetchPobbinCode(trimmed, opts);
}

/**
 * Fetches an allowed `https://pobb.in/<id>` HTML page (respecting `pobb.in/robots.txt`, never `/raw`)
 * and extracts the PoB2 export code from `<textarea>`.
 */
export async function fetchPobbinCode(
  urlOrId: string,
  opts: FetcherOptions = {},
): Promise<PobbinCodeResult> {
  const trimmed = urlOrId.trim();
  let id = "";
  if (/^https?:\/\//i.test(trimmed)) {
    const u = new URL(trimmed);
    if (!/(^|\.)pobb\.in$/i.test(u.hostname)) {
      throw new Error(`Expected a pobb.in URL or ID, got host "${u.hostname}"`);
    }
    const segs = u.pathname.split("/").filter(Boolean);
    id = segs[0] ?? "";
  } else {
    id = trimmed.replace(/^\/+|\/raw$/gi, "");
  }

  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    throw new Error(`Invalid pobb.in ID: "${urlOrId}"`);
  }

  const pageUrl = `https://pobb.in/${id}`;
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(pageUrl, {
    headers: buildHeaders(opts.userAgent, "text/html,application/xhtml+xml"),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`pobb.in HTTP ${res.status} for ${pageUrl}`);
  }
  const html = await readResponseTextWithCap(res, DEFAULT_MAX_TEXT_RESPONSE_BYTES, "pobb.in");
  const matches = [...html.matchAll(/<textarea[^>]*>([\s\S]*?)<\/textarea>/gi)];
  const candidates = matches
    .map((m) => decodeHtmlEntities(m[1] ?? "").trim())
    .filter(Boolean);

  const code = candidates.find((c) => /^[A-Za-z0-9+/_=-]{16,}$/.test(c.replace(/\s+/g, ""))) ?? candidates[0];
  if (!code) {
    throw new Error(`No PoB export code found in <textarea> on ${pageUrl}`);
  }

  return { id, url: pageUrl, code: code.replace(/\s+/g, "") };
}

export interface RedditPostSignal {
  id: string;
  title: string;
  author: string;
  subreddit: string;
  createdAt: string;
  score: number;
  numComments: number;
  permalink: string;
  url: string;
  excerpt: string;
}

export interface RedditPoe2SignalsResult {
  subreddit: string;
  query: string | null;
  posts: RedditPostSignal[];
}

/**
 * Queries the public Arctic Shift Reddit mirror for live PoE2 community posts.
 * Uses Arctic Shift's supported `title` parameter (not `q`), with graceful client-side
 * fallback if the mirror returns 422 timeout on a title search.
 */
export async function fetchRedditPoe2Signals(
  opts: FetcherOptions & { query?: string; subreddit?: string; limit?: number; days?: number } = {},
): Promise<RedditPoe2SignalsResult> {
  const subreddit = (opts.subreddit?.trim() || "PathOfExile2").replace(/^r\//i, "");
  const limit = Math.max(1, Math.min(100, Math.round(opts.limit ?? 25)));
  const query = opts.query?.trim() || null;
  // Arctic Shift times out (HTTP 422) on unbounded searches; default to the last 14 days.
  const days = typeof opts.days === "number" && Number.isFinite(opts.days) && opts.days > 0 ? opts.days : 14;
  const cutoffSec = Math.floor((Date.now() - days * 86_400_000) / 1000);
  const doFetch = opts.fetchImpl ?? fetch;

  const buildUrl = (withTitle: boolean, reqLimit: number, withAfter: boolean): string => {
    const url = new URL("https://arctic-shift.photon-reddit.com/api/posts/search");
    url.searchParams.set("sort", "desc");
    url.searchParams.set("subreddit", subreddit);
    url.searchParams.set("limit", String(reqLimit));
    if (withAfter) {
      url.searchParams.set("after", String(cutoffSec));
    }
    if (withTitle && query) {
      url.searchParams.set("title", query);
    }
    return url.toString();
  };

  let res = await doFetch(buildUrl(Boolean(query), limit, true), {
    headers: buildHeaders(opts.userAgent),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  let clientFilter = false;
  let body: { data?: Array<Record<string, unknown>> | null; error?: string } | Array<Record<string, unknown>> | null = null;

  if (res.ok) {
    try {
      body = await readResponseJsonWithCap<
        { data?: Array<Record<string, unknown>> | null; error?: string } | Array<Record<string, unknown>>
      >(res, DEFAULT_MAX_JSON_RESPONSE_BYTES, "Arctic Shift");
    } catch {
      body = null;
    }
  }

  const primaryRows = Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : null);
  const needsFallback =
    !res.ok ||
    primaryRows === null ||
    (primaryRows.length === 0 && !Array.isArray(body) && Boolean(body?.error));

  if (needsFallback) {
    // Fallback to latest subreddit posts + client-side filtering when Arctic Shift title/after search times out or returns 422
    clientFilter = true;
    res = await doFetch(buildUrl(false, Math.min(100, Math.max(limit * 4, 100)), true), {
      headers: buildHeaders(opts.userAgent),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Arctic Shift HTTP ${res.status}`);
    }
    body = await readResponseJsonWithCap<
      { data?: Array<Record<string, unknown>> | null } | Array<Record<string, unknown>>
    >(res, DEFAULT_MAX_JSON_RESPONSE_BYTES, "Arctic Shift fallback");
  } else if (!res.ok) {
    throw new Error(`Arctic Shift HTTP ${res.status}`);
  }

  const rows = Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : []);

  let posts: RedditPostSignal[] = rows.map((r) => {
    const createdUtc = typeof r.created_utc === "number" ? r.created_utc : 0;
    const permalink = typeof r.permalink === "string"
      ? (r.permalink.startsWith("http") ? r.permalink : `https://www.reddit.com${r.permalink}`)
      : "";
    const selftext = typeof r.selftext === "string" ? r.selftext.replace(/\s+/g, " ").trim() : "";
    return {
      id: String(r.id ?? ""),
      title: String(r.title ?? ""),
      author: String(r.author ?? "[deleted]"),
      subreddit: String(r.subreddit ?? subreddit),
      createdAt: createdUtc > 0 ? new Date(createdUtc * 1000).toISOString() : "",
      score: typeof r.score === "number" ? r.score : 0,
      numComments: typeof r.num_comments === "number" ? r.num_comments : 0,
      permalink,
      url: String(r.url ?? permalink),
      excerpt: selftext.slice(0, 280),
    };
  });

  if (cutoffSec !== null) {
    const cutoffMs = cutoffSec * 1000;
    posts = posts.filter((p) => {
      if (!p.createdAt) return true;
      const ts = Date.parse(p.createdAt);
      return Number.isNaN(ts) || ts >= cutoffMs;
    });
  }

  if (clientFilter && query) {
    const qLower = query.toLowerCase();
    posts = posts
      .filter((p) => `${p.title} ${p.excerpt}`.toLowerCase().includes(qLower))
      .slice(0, limit);
  } else if (posts.length > limit) {
    posts = posts.slice(0, limit);
  }

  return {
    subreddit,
    query,
    posts,
  };
}

export interface ParsedTranscript {
  filename: string;
  title: string;
  channel: string;
  date: string;
  url: string;
  ascendancies: string[];
  skills: string[];
  bases: string[];
  uniques: string[];
  isWarning: boolean;
  warningReasons: string[];
}

export interface TranscriptCooccurrence {
  key: string;
  ascendancy: string;
  skill: string;
  creators: string[];
  videoUrls: string[];
  bases: string[];
  uniques: string[];
  warnings: number;
  latestDate: string;
}

export interface TranscriptScanSummary {
  transcriptCount: number;
  recentTranscripts: ParsedTranscript[];
  cooccurrences: TranscriptCooccurrence[];
}

const POE2_ASCENDANCIES: ReadonlyArray<{ name: string; patterns: RegExp[]; isBaseClass?: boolean }> = [
  { name: "Infiltrator", patterns: [/\binfiltrator\b/gi] },
  { name: "Assassin", patterns: [/\bassassin\b/gi] },
  { name: "Shadow", patterns: [/\bshadow\b/gi], isBaseClass: true },
  { name: "Knight", patterns: [/\bknight\b/gi] },
  { name: "Master at Arms", patterns: [/\bmaster[-\s]+at[-\s]+arms\b/gi] },
  { name: "Duelist", patterns: [/\bduelist\b/gi], isBaseClass: true },
  { name: "Stormweaver", patterns: [/\bstorm\s?weaver\b/gi] },
  { name: "Chronomancer", patterns: [/\bchronomancer\b/gi] },
  { name: "Disciple of Varashta", patterns: [/\bdisciple of varashta\b/gi, /\bvarashta\b/gi] },
  { name: "Deadeye", patterns: [/\bdead\s?eye\b/gi] },
  { name: "Pathfinder", patterns: [/\bpathfinder\b/gi] },
  { name: "Amazon", patterns: [/\bamazon\b/gi] },
  { name: "Ritualist", patterns: [/\britualist\b/gi] },
  { name: "Infernalist", patterns: [/\binfernalist\b/gi] },
  { name: "Blood Mage", patterns: [/\bblood\s?mage\b/gi] },
  { name: "Lich", patterns: [/\blich\b/gi] },
  { name: "Smith of Kitava", patterns: [/\bsmith of kitava\b/gi, /\bkitava\b/gi] },
  { name: "Titan", patterns: [/\btitan\b/gi] },
  { name: "Warbringer", patterns: [/\bwarbringer\b/gi] },
  { name: "Invoker", patterns: [/\binvoker\b/gi] },
  { name: "Acolyte of Chayula", patterns: [/\bacolyte of chayula\b/gi, /\bchayula\b/gi] },
  { name: "Martial Artist", patterns: [/\bmartial artist\b/gi] },
  { name: "Gemling Legionnaire", patterns: [/\bgemling(?: legionnaire)?\b/gi] },
  { name: "Tactician", patterns: [/\btactician\b/gi] },
  { name: "Witchhunter", patterns: [/\bwitch\s?hunter\b/gi] },
  { name: "Shaman", patterns: [/\bshaman\b/gi] },
  { name: "Oracle", patterns: [/\boracle\b/gi] },
];

const SHADOW_SPECIFIC = new Set(["Infiltrator", "Assassin"]);
const DUELIST_SPECIFIC = new Set(["Knight", "Master at Arms"]);

const SKILL_SPECS: ReadonlyArray<{ name: string; patterns: RegExp[] }> = [
  { name: "Freezing Trap", patterns: [/\bfreez(?:ing|e)\s+traps?\b/gi] },
  { name: "Concussive Trap", patterns: [/\b(?:concussive|console)\s+traps?\b/gi] },
  { name: "Cluster Trap", patterns: [/\bcluster\s+traps?\b/gi] },
  { name: "Electrocution Trap", patterns: [/\belectrocut(?:ion|ing)\s+traps?\b/gi] },
  { name: "Null Trap", patterns: [/\bnull\s+traps?\b/gi] },
  { name: "Blade of Night", patterns: [/\bblade of night\b/gi] },
  { name: "Blade Vortex", patterns: [/\bblade\s+vortex\b/gi] },
  { name: "Ethereal Knives", patterns: [/\bethereal\s+knives\b/gi] },
  { name: "Whirling Blades", patterns: [/\bwhirling\s+blades\b/gi] },
  { name: "Eviscerate", patterns: [/\beviscerate\b/gi] },
  { name: "Engage", patterns: [/\bengage\b/gi] },
  { name: "Sandblast", patterns: [/\bsandblast\b/gi] },
  { name: "Cyclone", patterns: [/\bcyclone\b/gi] },
  { name: "Shockburst Shards", patterns: [/\bshockburst\s+shards?\b/gi] },
  { name: "Galvanic Rounds", patterns: [/\bgalvanic\s+rounds?\b/gi] },
  { name: "Molten Forge", patterns: [/\bmolten\s+forge\b/gi] },
  { name: "Blood Rage", patterns: [/\bblood\s+rage\b/gi] },
  { name: "Soul Extraction", patterns: [/\bsoul\s+extraction\b/gi] },
  { name: "Spirits of Solerai", patterns: [/\bspirits of solerai\b/gi] },
  { name: "Spark", patterns: [/\bspark\b/gi] },
  { name: "Arc", patterns: [/\barc\b/gi] },
  { name: "Lightning Arrow", patterns: [/\blightning\s+arrows?\b/gi] },
  { name: "Ice Shot", patterns: [/\bice\s+shot\b/gi] },
  { name: "Gas Arrow", patterns: [/\bgas\s+arrows?\b/gi] },
  { name: "Explosive Shot", patterns: [/\bexplosive\s+shot\b/gi] },
  { name: "Essence Drain", patterns: [/\bessence\s+drain\b/gi] },
  { name: "Contagion", patterns: [/\bcontagion\b/gi] },
  { name: "Raise Spectre", patterns: [/\braise\s+spect(?:re|er)s?\b/gi, /\bspect(?:re|er)s?\b/gi] },
  { name: "Minions", patterns: [/\bminion\s+(?:army|builds?)\b/gi, /\bminions?\b/gi] },
  { name: "Rolling Slam", patterns: [/\brolling\s+slam\b/gi] },
  { name: "Hammer of the Gods", patterns: [/\bhammer of the gods\b/gi] },
  { name: "Tempest Flurry", patterns: [/\btempest\s+flurry\b/gi] },
  { name: "Ice Strike", patterns: [/\bice\s+strike\b/gi] },
  { name: "Viper Strike", patterns: [/\bviper\s+strike\b/gi] },
  { name: "Tornado", patterns: [/\btornado(?:es|s)?\b/gi] },
  { name: "Apocalypse", patterns: [/\bapocalypse\b/gi] },
  { name: "Fireball", patterns: [/\bfire\s?balls?\b/gi] },
  { name: "Comet", patterns: [/\bcomet\b/gi] },
  { name: "Ball Lightning", patterns: [/\bball\s+lightning\b/gi] },
  { name: "Poisonous Concoction", patterns: [/\bpoisonous\s+concoction\b/gi] },
  { name: "Twister", patterns: [/\btwisters?\b/gi] },
  { name: "Falling Thunder", patterns: [/\bfalling\s+thunder\b/gi] },
  { name: "Flameblast", patterns: [/\bflame\s?blast\b/gi] },
  { name: "Oil Grenade", patterns: [/\boil\s+grenades?\b/gi] },
  { name: "Frost Bomb", patterns: [/\bfrost\s+bomb\b/gi] },
  { name: "Detonate Dead", patterns: [/\bdetonate\s+dead\b/gi] },
  { name: "Shockwave Totem", patterns: [/\bshockwave\s+totems?\b/gi] },
  { name: "Shield Wall", patterns: [/\bshield\s+wall\b/gi] },
];

const SPECIFIC_BASES: ReadonlyArray<{ name: string; patterns: RegExp[] }> = [
  { name: "Siphoning Wand", patterns: [/\bsiphoning\s+wands?\b/gi] },
  { name: "Warmonger Bow", patterns: [/\bwarmonger\s+bows?\b/gi] },
  { name: "Rattling Sceptre", patterns: [/\brattling\s+scept(?:re|er)s?\b/gi] },
  { name: "Solar Amulet", patterns: [/\bsolar\s+amulets?\b/gi] },
  { name: "Breach Ring", patterns: [/\bbreach\s+rings?\b/gi] },
  { name: "Gold Ring", patterns: [/\bgold\s+rings?\b/gi] },
  { name: "Heavy Belt", patterns: [/\bheavy\s+belts?\b/gi] },
];

const GENERIC_BASES: ReadonlyArray<{ name: string; patterns: RegExp[] }> = [
  { name: "Dagger", patterns: [/\bdaggers?\b/gi] },
  { name: "Wand", patterns: [/\bwands?\b/gi] },
  { name: "Bow", patterns: [/\bbows?\b/gi] },
  { name: "Crossbow", patterns: [/\bcrossbows?\b/gi] },
  { name: "Quarterstaff", patterns: [/\bquarter\s?staves?\b/gi, /\bquarter\s?staff\b/gi] },
  { name: "Staff", patterns: [/(?<!quarter)(?<!quarter\s)\bstaff\b/gi, /\bstaves\b/gi] },
  { name: "Spear", patterns: [/\bspears?\b/gi] },
  { name: "Sceptre", patterns: [/\bscept(?:re|er)s?\b/gi] },
  { name: "Focus", patterns: [/\bfocus(?:es)?\b/gi, /\bfoci\b/gi] },
  { name: "Shield", patterns: [/\bshields?\b/gi, /\bbucklers?\b/gi] },
  { name: "Quiver", patterns: [/\bquivers?\b/gi] },
  { name: "Body Armour", patterns: [/\bbody\s+armou?rs?\b/gi] },
  { name: "Amulet", patterns: [/\bamulets?\b/gi] },
  { name: "Ring", patterns: [/\brings?\b/gi] },
  { name: "Belt", patterns: [/\bbelts?\b/gi] },
  { name: "Boots", patterns: [/\bboots\b/gi] },
  { name: "Helmet", patterns: [/\bhelmets?\b/gi] },
  { name: "Gloves", patterns: [/\bgloves\b/gi] },
  { name: "Jewel", patterns: [/\bjewels?\b/gi] },
];

const UNIQUE_SPECS: ReadonlyArray<{ name: string; patterns: RegExp[] }> = [
  { name: "Hand of Wisdom and Action", patterns: [/\bhand of wisdom and action\b/gi, /\bhowa\b/gi] },
  { name: "Headhunter", patterns: [/\bheadhunter\b/gi] },
  { name: "Ingenuity", patterns: [/\bingenuity\b/gi] },
  { name: "Astramentis", patterns: [/\bastramentis\b/gi] },
  { name: "Morior Invictus", patterns: [/\bmorior(?:\s+invictus)?\b/gi] },
  { name: "Temporalis", patterns: [/\btemporalis\b/gi] },
  { name: "Dream Fragments", patterns: [/\bdream\s+fragments\b/gi] },
  { name: "Pillar of the Caged God", patterns: [/\bpillar of the caged god\b/gi, /\bpotcg\b/gi] },
  { name: "Widowhail", patterns: [/\bwidowhail\b/gi] },
  { name: "Melting Maelstrom", patterns: [/\bmelting\s+maelstrom\b/gi] },
  { name: "Against the Darkness", patterns: [/\bagainst the darkness\b/gi] },
  { name: "Controlled Metamorphosis", patterns: [/\bcontrolled\s+metamorphosis\b/gi] },
  { name: "Heroic Tragedy", patterns: [/\bheroic\s+tragedy\b/gi] },
  { name: "Undying Hate", patterns: [/\bundying\s+hate\b/gi] },
  { name: "Prism of Belief", patterns: [/\bprism of belief\b/gi] },
  { name: "Choir of the Storm", patterns: [/\bchoir of the storm\b/gi] },
  { name: "Polcirkeln", patterns: [/\bpolcirkeln\b/gi] },
  { name: "Kalandra's Touch", patterns: [/\bkalandra'?s\s+touch\b/gi] },
  { name: "Seven-League Step", patterns: [/\bseven[-\s]league\s+steps?\b/gi] },
  { name: "Queen of the Forest", patterns: [/\bqueen of the forest\b/gi] },
  { name: "Atziri's Disdain", patterns: [/\batziri'?s\s+disdain\b/gi] },
  { name: "Ghostwrithe", patterns: [/\bghostwrithe\b/gi] },
  { name: "Oaksworn", patterns: [/\boaksworn\b/gi] },
  { name: "Crest of Ardura", patterns: [/\bcrest of ardura\b/gi] },
  { name: "Maligaro's Virtuosity", patterns: [/\bmaligaro'?s\s+virtuosity\b/gi] },
  { name: "Tabula Rasa", patterns: [/\btabula\s+rasa\b/gi] },
  { name: "Sacred Flame", patterns: [/\bsacred\s+flame\b/gi] },
  { name: "Atziri's Contempt", patterns: [/\batziri'?s\s+contempt\b/gi] },
  { name: "Atziri's Acuity", patterns: [/\batziri'?s\s+acuity\b/gi] },
  { name: "Atziri's Rule", patterns: [/\batziri'?s\s+rule\b/gi] },
  { name: "Olroth's Resolve", patterns: [/\bolroth'?s\s+resolve\b/gi] },
  { name: "Rite of Passage", patterns: [/\brite of passage\b/gi] },
  { name: "Echo of Kalandra", patterns: [/\becho of kalandra\b/gi] },
  { name: "Redblade Banner", patterns: [/\bredblade\s+banner\b/gi] },
  { name: "The Fallen Formation", patterns: [/\b(?:the\s+)?fallen\s+formation\b/gi] },
  { name: "Pledge of Absolution", patterns: [/\bpledge of absolution\b/gi] },
  { name: "The Sands of Time", patterns: [/\b(?:the\s+)?sands of time\b/gi] },
  { name: "Voltaxic Rift", patterns: [/\bvoltaxic\s+rift\b/gi] },
  { name: "Xoph's Blood", patterns: [/\bxoph'?s\s+blood\b/gi] },
];

const TITLE_WARNING_RE = /\b(nerf(?:ed|s)?|bait|(?:noob\s+|bait\s+)trap|do not play|don'?t play|avoid|dead|gutted|unplayable|worst|skip)\b/i;

const BODY_SEVERE_WARNING_RES: readonly { label: string; re: RegExp }[] = [
  { label: "noob/bait trap", re: /\b(?:noob|bait)\s+trap\b/gi },
  { label: "bait build", re: /\bbait\s+build\b/gi },
  { label: "do not play", re: /\b(?:do not|don'?t)\s+play\s+(?:this|it)\b/gi },
  { label: "build dead", re: /\b(?:build|archetype)\s+(?:is\s+|might\s+be\s+)?dead\b/gi },
  { label: "dead on arrival", re: /\bdead\s+on\s+arrival\b/gi },
  { label: "gutted", re: /\b(?:completely|totally)\s+gutted\b/gi },
  { label: "unplayable", re: /\bunplayable\b/gi },
  { label: "avoid build", re: /\bavoid\s+this\s+build\b/gi },
  { label: "confirmed nerfed", re: /\bconfirmed\s+(?:to\s+be\s+)?nerfed\b/gi },
];

const FILENAME_DATE_RE = /^(\d{4}-\d{2}-\d{2})-/;
const SHADOW_TRAP_TITLE_RE =
  /\b(?:shadow|infiltrator|freezing|concussive|cluster|electrocution|electrocuting|null)\s+traps?\b/gi;

function countPatternHits(patterns: readonly RegExp[], text: string): number {
  let total = 0;
  for (const re of patterns) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      total++;
      if (total >= 100) break;
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  return total;
}

function parseHeaderAndBody(raw: string, filename: string) {
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  let title = "";
  let channel = "";
  let date = "";
  let url = "";
  let bodyStart = 0;

  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const trimmed = (lines[i] ?? "").trim();
    if (!trimmed) {
      bodyStart = i + 1;
      break;
    }
    if (/^Title:/i.test(trimmed)) title = trimmed.replace(/^Title:\s*/i, "").trim();
    else if (/^Channel:/i.test(trimmed)) channel = trimmed.replace(/^Channel:\s*/i, "").trim();
    else if (/^Date:/i.test(trimmed)) date = trimmed.replace(/^Date:\s*/i, "").trim();
    else if (/^URL:/i.test(trimmed)) url = trimmed.replace(/^URL:\s*/i, "").trim();
    else if (/^Captions:/i.test(trimmed)) {
      bodyStart = i + 1;
      continue;
    } else if (i === 0) {
      bodyStart = 0;
      break;
    }
    bodyStart = i + 1;
  }

  if (!date) {
    const fnDate = filename.match(FILENAME_DATE_RE)?.[1];
    if (fnDate) date = fnDate;
  }

  return { title, channel, date, url, body: lines.slice(bodyStart).join("\n").trim() };
}

function detectTranscriptWarnings(title: string, body: string): { isWarning: boolean; warningReasons: string[] } {
  const reasons: string[] = [];
  if (TITLE_WARNING_RE.test(title)) {
    const sanitized = title.replace(SHADOW_TRAP_TITLE_RE, "");
    if (TITLE_WARNING_RE.test(sanitized)) {
      reasons.push("title warning");
    }
  }

  let bodySevereHits = 0;
  for (const spec of BODY_SEVERE_WARNING_RES) {
    const hits = countPatternHits([spec.re], body);
    if (hits > 0) {
      bodySevereHits += hits;
      reasons.push(spec.label);
    }
  }

  const isWarning = reasons.includes("title warning") || bodySevereHits >= 2 || reasons.includes("noob/bait trap");
  return { isWarning, warningReasons: isWarning ? [...new Set(reasons)] : [] };
}

function parseTranscriptText(raw: string, filename: string): ParsedTranscript | null {
  const { title, channel, date, url, body } = parseHeaderAndBody(raw, filename);
  if (!title && !body) return null;

  const isLong = body.length >= 3000;

  const ascScored = POE2_ASCENDANCIES.map((spec) => {
    const titleHits = countPatternHits(spec.patterns, title);
    const bodyHits = countPatternHits(spec.patterns, body);
    return { name: spec.name, titleHits, bodyHits, score: titleHits * 5 + bodyHits };
  }).filter((r) => (isLong ? r.titleHits > 0 || r.bodyHits >= 2 : r.score > 0));
  ascScored.sort((a, b) => b.score - a.score);
  const ascendancies = ascScored.slice(0, 4).map((r) => r.name);

  const skillScored = SKILL_SPECS.map((spec) => {
    const titleHits = countPatternHits(spec.patterns, title);
    const bodyHits = countPatternHits(spec.patterns, body);
    return { name: spec.name, titleHits, bodyHits, score: titleHits * 5 + bodyHits };
  }).filter((r) => (isLong ? r.titleHits > 0 || r.bodyHits >= 2 : r.score > 0));
  skillScored.sort((a, b) => b.score - a.score);
  const maxSkillScore = skillScored[0]?.score ?? 0;
  const skills = skillScored
    .filter((r) => !isLong || maxSkillScore < 6 || r.titleHits > 0 || r.bodyHits >= 2)
    .slice(0, 5)
    .map((r) => r.name);

  const baseSet = new Set<string>();
  const fullText = `${title}\n${body}`;
  for (const spec of SPECIFIC_BASES) {
    if (countPatternHits(spec.patterns, fullText) > 0) baseSet.add(spec.name);
  }
  for (const spec of GENERIC_BASES) {
    const titleHits = countPatternHits(spec.patterns, title);
    const bodyHits = countPatternHits(spec.patterns, body);
    if (titleHits > 0 || bodyHits >= (body.length >= 2000 ? 2 : 1)) {
      baseSet.add(spec.name);
    }
  }

  const uniqueSet = new Set<string>();
  for (const spec of UNIQUE_SPECS) {
    if (countPatternHits(spec.patterns, fullText) > 0) uniqueSet.add(spec.name);
  }

  const { isWarning, warningReasons } = detectTranscriptWarnings(title, body);

  return {
    filename,
    title,
    channel: channel || "Creator",
    date,
    url,
    ascendancies,
    skills,
    bases: [...baseSet].slice(0, 8),
    uniques: [...uniqueSet].slice(0, 8),
    isWarning,
    warningReasons,
  };
}

/**
 * Scans a local folder of `.txt` transcripts (`Title:`, `Channel:`, `Date:`, `URL:`)
 * and extracts `(ascendancy, skill)` co-occurrences, creator counts, bases, uniques, and warnings.
 * Excludes Shadow/skill trap builds from bait warnings.
 */
export function scanTranscriptDir(
  dir: string,
  opts: { days?: number; now?: number } = {},
): TranscriptScanSummary {
  if (!dir || !existsSync(dir)) {
    return { transcriptCount: 0, recentTranscripts: [], cooccurrences: [] };
  }

  let files: string[];
  try {
    files = readdirSync(dir);
  } catch {
    return { transcriptCount: 0, recentTranscripts: [], cooccurrences: [] };
  }

  const now = opts.now ?? Date.now();
  const days = opts.days;
  const cutoffMs = days != null ? now - days * 86_400_000 : null;
  const recentTranscripts: ParsedTranscript[] = [];

  for (const filename of files) {
    if (!filename.endsWith(".txt")) continue;
    let raw: string;
    try {
      raw = readFileSync(join(dir, filename), "utf8");
    } catch {
      continue;
    }

    const parsed = parseTranscriptText(raw, filename);
    if (!parsed) continue;

    if (cutoffMs != null && parsed.date) {
      const dateMs = Date.parse(`${parsed.date}T00:00:00Z`);
      if (Number.isFinite(dateMs) && dateMs < cutoffMs) continue;
    }

    recentTranscripts.push(parsed);
  }

  recentTranscripts.sort((a, b) => b.date.localeCompare(a.date) || a.filename.localeCompare(b.filename));

  const map = new Map<string, {
    ascendancy: string;
    skill: string;
    creators: Set<string>;
    videoUrls: Set<string>;
    bases: Set<string>;
    uniques: Set<string>;
    warnings: number;
    latestDate: string;
  }>();

  for (const t of recentTranscripts) {
    if (!t.ascendancies.length || !t.skills.length) continue;
    const hasSpecificShadow = t.ascendancies.some((a) => SHADOW_SPECIFIC.has(a));
    const hasSpecificDuelist = t.ascendancies.some((a) => DUELIST_SPECIFIC.has(a));
    const effectiveAsc = t.ascendancies.filter(
      (a) => !(hasSpecificShadow && a === "Shadow") && !(hasSpecificDuelist && a === "Duelist"),
    );

    for (const asc of effectiveAsc) {
      for (const skill of t.skills) {
        const key = `${asc.toLowerCase()}::${skill.toLowerCase()}`;
        let entry = map.get(key);
        if (!entry) {
          entry = {
            ascendancy: asc,
            skill,
            creators: new Set<string>(),
            videoUrls: new Set<string>(),
            bases: new Set<string>(),
            uniques: new Set<string>(),
            warnings: 0,
            latestDate: t.date,
          };
          map.set(key, entry);
        }
        if (t.channel) entry.creators.add(t.channel);
        if (t.url) entry.videoUrls.add(t.url);
        for (const b of t.bases) entry.bases.add(b);
        for (const u of t.uniques) entry.uniques.add(u);
        if (t.isWarning) entry.warnings++;
        if (t.date && (!entry.latestDate || t.date > entry.latestDate)) entry.latestDate = t.date;
      }
    }
  }

  const cooccurrences: TranscriptCooccurrence[] = [...map.entries()]
    .map(([key, e]) => ({
      key,
      ascendancy: e.ascendancy,
      skill: e.skill,
      creators: [...e.creators],
      videoUrls: [...e.videoUrls],
      bases: [...e.bases],
      uniques: [...e.uniques],
      warnings: e.warnings,
      latestDate: e.latestDate,
    }))
    .sort((a, b) =>
      b.creators.length - a.creators.length
      || b.videoUrls.length - a.videoUrls.length
      || b.latestDate.localeCompare(a.latestDate),
    );

  return {
    transcriptCount: recentTranscripts.length,
    recentTranscripts,
    cooccurrences,
  };
}
