import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AscendancyRow } from "./analytics.js";

const DEFAULT_USER_AGENT = "exile-mcp/0.2 (+https://github.com/grayslawson/exile-mcp)";
const FETCH_TIMEOUT_MS = 15_000;

export interface FetcherOptions {
  userAgent?: string;
  fetchImpl?: typeof fetch;
}

export interface PoeNinjaMetaResult {
  league: string;
  mode: "sc" | "hc" | "ssf" | "hcssf";
  isPrivateLeague?: boolean;
  note?: string;
  totalCharacters: number;
  ascendancies: AscendancyRow[];
  allLeagues: Array<{ league: string; mode: "sc" | "hc" | "ssf" | "hcssf"; totalCharacters: number }>;
}

interface BuildIndexStateLeague {
  leagueName?: string;
  leagueUrl?: string;
  total?: number;
  statistics?: Array<{ class?: string; ascendancy?: string; count?: number; percentage?: number; trend?: number }>;
}

function detectMode(leagueName: string): "sc" | "hc" | "ssf" | "hcssf" {
  const s = leagueName.toLowerCase();
  if (s.includes("hc") && s.includes("ssf")) return "hcssf";
  if (s.includes("ssf")) return "ssf";
  if (s.includes("hc") || s.includes("hardcore")) return "hc";
  return "sc";
}

function isPermanentLeague(leagueName: string): boolean {
  return /^(ssf\s+|hc\s+ssf\s+|hardcore\s+ssf\s+)?(standard|hardcore)$/i.test(leagueName.trim());
}

function buildHeaders(userAgent?: string, accept = "application/json"): Record<string, string> {
  return {
    accept,
    "user-agent": userAgent?.trim() || DEFAULT_USER_AGENT,
  };
}

/**
 * Fetches poe.ninja's public PoE2 build-index-state (no Cloudflare bypass).
 */
export async function fetchPoeNinjaMeta(
  opts: FetcherOptions & { league?: string; mode?: "sc" | "hc" | "ssf" | "hcssf" } = {},
): Promise<PoeNinjaMetaResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch("https://poe.ninja/poe2/api/data/build-index-state", {
    headers: buildHeaders(opts.userAgent),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`poe.ninja build-index-state HTTP ${res.status}`);
  }
  const payload = (await res.json()) as { leagueBuilds?: BuildIndexStateLeague[] };
  const leagues = (payload.leagueBuilds ?? []).filter((lb) => lb.leagueName?.trim() && lb.statistics?.length);

  const allLeagues = leagues.map((lb) => {
    const name = lb.leagueName!.trim();
    const sum = (lb.statistics ?? []).reduce((acc, s) => acc + (s.count ?? 0), 0);
    return {
      league: name,
      mode: detectMode(name),
      totalCharacters: sum > 0 ? sum : (lb.total ?? 0),
    };
  });

  const wantMode = opts.mode ?? "sc";
  const wantLeague = opts.league?.trim().toLowerCase();

  const isPrivateLeague = (name: string): boolean =>
    /\(PL\d+\)/i.test(name) || /\b(?:private league|stallathon|gauntlet|event)\b/i.test(name);

  let selected: BuildIndexStateLeague | undefined;
  if (wantLeague) {
    selected = leagues.find((lb) => lb.leagueName!.trim().toLowerCase() === wantLeague)
      ?? leagues.find((lb) => lb.leagueName!.trim().toLowerCase().includes(wantLeague) && detectMode(lb.leagueName!) === wantMode)
      ?? leagues.find((lb) => lb.leagueName!.trim().toLowerCase().includes(wantLeague));
  } else {
    const publicChallenge = leagues.filter(
      (lb) => !isPermanentLeague(lb.leagueName!) && !isPrivateLeague(lb.leagueName!) && detectMode(lb.leagueName!) === wantMode,
    );
    const publicAny = leagues.filter((lb) => !isPrivateLeague(lb.leagueName!) && detectMode(lb.leagueName!) === wantMode);
    const modeAny = leagues.filter((lb) => detectMode(lb.leagueName!) === wantMode);
    const pool = publicChallenge.length ? publicChallenge : publicAny.length ? publicAny : modeAny;
    selected = [...(pool.length ? pool : leagues)].sort((a, b) => (b.total ?? 0) - (a.total ?? 0))[0];
  }

  if (!selected) {
    return {
      league: opts.league?.trim() || "Standard",
      mode: wantMode,
      totalCharacters: 0,
      ascendancies: [],
      allLeagues,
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

  const selectedIsPrivate = isPrivateLeague(league);
  return {
    league,
    mode,
    isPrivateLeague: selectedIsPrivate,
    ...(selectedIsPrivate && !wantLeague
      ? { note: "No public challenge league currently has live ladder stats on poe.ninja; falling back to the largest active private league." }
      : {}),
    totalCharacters: total,
    ascendancies,
    allLeagues,
  };
}

export interface Poe2ScoutPriceItem {
  name: string;
  apiId: string | null;
  category: string;
  priceEx: number | null;
  quantity: number | null;
}

export interface Poe2ScoutPricesResult {
  league: string | null;
  category: string;
  items: Poe2ScoutPriceItem[];
}

/**
 * Fetches public poe2scout currency/unique prices normalized in ex via `api.poe2scout.com`.
 */
export async function fetchPoe2ScoutPrices(
  opts: FetcherOptions & { league?: string; category?: string } = {},
): Promise<Poe2ScoutPricesResult> {
  const category = opts.category?.trim() || "currency";
  const doFetch = opts.fetchImpl ?? fetch;

  let league = opts.league?.trim() || "";
  if (!league) {
    try {
      const lRes = await doFetch("https://api.poe2scout.com/poe2/Leagues", {
        headers: buildHeaders(opts.userAgent),
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (lRes.ok) {
        const leagues = (await lRes.json()) as Array<{ Value?: string; IsCurrent?: boolean }>;
        const current = leagues.find((l) => l.IsCurrent && l.Value) ?? leagues[0];
        if (current?.Value) league = current.Value;
      }
    } catch {
      // Fall back to Standard if league index lookup fails
    }
    if (!league) league = "Standard";
  }

  const isUniqueCategory = /^(?:unique|armour|weapon|accessory|flask|jewel|sanctum|relic)/i.test(category);
  const endpoint = isUniqueCategory ? "Uniques" : "Currencies";
  const url = new URL(
    `https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(league)}/${endpoint}/ByCategory`,
  );
  url.searchParams.set("category", category);
  url.searchParams.set("page", "1");
  url.searchParams.set("perPage", "250");
  url.searchParams.set("referenceCurrency", "exalted");

  const res = await doFetch(url.toString(), {
    headers: buildHeaders(opts.userAgent),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new Error(`poe2scout HTTP ${res.status}`);
  }
  const raw = (await res.json()) as Record<string, unknown>;
  const list = (Array.isArray(raw)
    ? raw
    : Array.isArray(raw.Items)
      ? raw.Items
      : Array.isArray(raw.items)
        ? raw.items
        : []) as Array<Record<string, unknown>>;

  const items: Poe2ScoutPriceItem[] = [];
  for (const row of list) {
    const name = String(row.Text ?? row.text ?? row.Name ?? row.name ?? "").trim();
    if (!name) continue;
    const rawPrice = row.CurrentPrice ?? row.currentPrice ?? row.Price ?? row.price;
    const rawQty = row.CurrentQuantity ?? row.currentQuantity ?? row.Quantity ?? row.quantity;
    const priceEx = typeof rawPrice === "number" && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;
    const quantity = typeof rawQty === "number" && Number.isFinite(rawQty) ? rawQty : null;
    const apiId = typeof (row.ApiId ?? row.apiId) === "string" ? String(row.ApiId ?? row.apiId) : null;
    const cat = String(row.CategoryApiId ?? row.categoryApiId ?? category);
    items.push({ name, apiId, category: cat, priceEx, quantity });
  }

  return {
    league,
    category,
    items,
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
 * Resolves a PoB2 share link from `pobb.in/<id>`, `poe.ninja/poe2/pob/<id>`, or `maxroll.gg/poe2/pob/<id>`
 * into a raw base64+zlib PoB2 export code. Respects `pobb.in/robots.txt` (HTML page only, never `/raw`).
 */
export async function fetchPobImportCode(
  urlOrId: string,
  opts: FetcherOptions = {},
): Promise<PobbinCodeResult> {
  const trimmed = urlOrId.trim();
  if (/^https?:\/\/(?:www\.)?poe\.ninja\/(?:poe2\/)?pob\/([A-Za-z0-9_-]+)/i.test(trimmed)) {
    const id = trimmed.match(/\/pob\/([A-Za-z0-9_-]+)/i)![1]!;
    const pageUrl = `https://poe.ninja/poe2/pob/${id}`;
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(pageUrl, {
      headers: buildHeaders(opts.userAgent, "text/html,application/xhtml+xml"),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`poe.ninja PoB HTTP ${res.status} for ${pageUrl}`);
    const html = await res.text();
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
    const html = await res.text();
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
  const html = await res.text();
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
  opts: FetcherOptions & { query?: string; subreddit?: string; limit?: number } = {},
): Promise<RedditPoe2SignalsResult> {
  const subreddit = (opts.subreddit?.trim() || "PathOfExile2").replace(/^r\//i, "");
  const limit = Math.max(1, Math.min(100, Math.round(opts.limit ?? 25)));
  const query = opts.query?.trim() || null;
  const doFetch = opts.fetchImpl ?? fetch;

  const buildUrl = (withTitle: boolean, reqLimit: number): string => {
    const url = new URL("https://arctic-shift.photon-reddit.com/api/posts/search");
    url.searchParams.set("sort", "desc");
    url.searchParams.set("subreddit", subreddit);
    url.searchParams.set("limit", String(reqLimit));
    if (withTitle && query) {
      url.searchParams.set("title", query);
    }
    return url.toString();
  };

  let res = await doFetch(buildUrl(Boolean(query), limit), {
    headers: buildHeaders(opts.userAgent),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  let clientFilter = false;
  let body: { data?: Array<Record<string, unknown>> | null; error?: string } | Array<Record<string, unknown>> | null = null;

  if (res.ok) {
    try {
      body = (await res.json()) as { data?: Array<Record<string, unknown>> | null; error?: string } | Array<Record<string, unknown>>;
    } catch {
      body = null;
    }
  }

  const primaryRows = Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : null);
  const needsFallback = Boolean(query) && (
    !res.ok ||
    primaryRows === null ||
    (primaryRows.length === 0 && !Array.isArray(body) && Boolean(body?.error))
  );

  if (needsFallback) {
    // Fallback to latest subreddit posts + client-side substring filtering when Arctic Shift title search times out or errors
    clientFilter = true;
    res = await doFetch(buildUrl(false, Math.min(100, Math.max(limit * 4, 100))), {
      headers: buildHeaders(opts.userAgent),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      throw new Error(`Arctic Shift HTTP ${res.status}`);
    }
    body = (await res.json()) as { data?: Array<Record<string, unknown>> | null } | Array<Record<string, unknown>>;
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

  if (clientFilter && query) {
    const qLower = query.toLowerCase();
    posts = posts
      .filter((p) => `${p.title} ${p.excerpt}`.toLowerCase().includes(qLower))
      .slice(0, limit);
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
  { name: "Saboteur", patterns: [/\bsaboteur\b/gi] },
  { name: "Trickster", patterns: [/\btrickster\b/gi] },
  { name: "Shadow", patterns: [/\bshadow\b/gi], isBaseClass: true },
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

const SHADOW_SPECIFIC = new Set(["Infiltrator", "Assassin", "Saboteur", "Trickster"]);

const SKILL_SPECS: ReadonlyArray<{ name: string; patterns: RegExp[] }> = [
  { name: "Freezing Trap", patterns: [/\bfreez(?:ing|e)\s+traps?\b/gi] },
  { name: "Concussive Trap", patterns: [/\b(?:concussive|console)\s+traps?\b/gi] },
  { name: "Shrapnel Trap", patterns: [/\b(?:shrapnel|trapnell)\s+traps?\b/gi] },
  { name: "Cluster Trap", patterns: [/\bcluster\s+traps?\b/gi] },
  { name: "Electrocuting Trap", patterns: [/\belectrocuting\s+traps?\b/gi] },
  { name: "Dart Trap", patterns: [/\b(?:dart|dark)\s+traps?\b/gi] },
  { name: "Null Trap", patterns: [/\bnull\s+traps?\b/gi] },
  { name: "Blade of Night", patterns: [/\bblade of night\b/gi] },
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
const SHADOW_TRAP_TITLE_RE = /\b(?:shadow|infiltrator|freezing|concussive|shrapnel|cluster|dart|electrocuting|null)\s+traps?\b/gi;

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
    const effectiveAsc = hasSpecificShadow ? t.ascendancies.filter((a) => a !== "Shadow") : t.ascendancies;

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
