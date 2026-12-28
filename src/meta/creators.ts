import { lookup as dnsLookup } from "node:dns/promises";
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadBundledBuildsPack, searchIndexedBuilds, type IndexedBuildEntry } from "../data/builds.js";
import { lruGet, lruSet, readResponseJsonWithCap, readResponseTextWithCap } from "../net/httpLimits.js";
import { EXILE_MCP_BROWSER_USER_AGENT, resolveUserAgent } from "../net/userAgent.js";
import type { FetcherOptions } from "./fetchers.js";
import { createPhaseTimer, type PhaseTimingDebug } from "../util/phaseTiming.js";

export interface CreatorFetcherOptions extends FetcherOptions {
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const FEED_CACHE_TTL_MS = 15 * 60 * 1000;
const MAX_FEED_CACHE_ENTRIES = 200;
const MAX_CREATOR_RESPONSE_BYTES = 5 * 1024 * 1024; // 5 MiB

export interface CreatorSource {
  name: string;
  youtube?: string;
  youtube_channel_id?: string;
  /** Optional custom Atom/RSS feed URL (for non-YouTube sources or blogs). */
  feed_url?: string;
  subs?: number;
  twitch?: string;
  build_rank?: number;
  crafting_rank?: number;
  mobalytics_rank?: number;
  guide_sites?: string[];
  language?: string;
  focus?: string;
  custom?: boolean;
  added_at?: string;
}

export interface CreatorVideoSignal {
  videoId: string;
  creator: string;
  creatorRank: number | null;
  channelId: string | null;
  title: string;
  url: string;
  publishedAt: string;
  ageHours: number;
  views: number;
  viewsPerHour: number;
  ascendancies: string[];
  skills: string[];
  pobLinks: string[];
  guideLinks: string[];
  warnings: string[];
  isGuide: boolean;
  source: "youtube_rss" | "custom_rss";
}

export interface BreakoutCreatorBuild {
  ascendancy: string;
  skill: string;
  creators: string[];
  videoCount: number;
  totalViews: number;
  maxViewsPerHour: number;
  pobLinks: string[];
  guideLinks: string[];
  warnings: string[];
  sampleVideoUrl: string;
}

export interface CreatorPulseResult {
  source: "youtube_atom_rss";
  fetchedAt: string;
  creatorsScanned: number;
  creatorsSucceeded: number;
  creatorsFailed: number;
  daysWindow: number;
  query: string | null;
  videoCount: number;
  breakoutBuilds: BreakoutCreatorBuild[];
  videos: CreatorVideoSignal[];
  warnings: Array<{ creator: string; title: string; url: string; flags: string[] }>;
}

export interface BuildGuideMatch {
  title: string;
  creator: string;
  creatorRank: number | null;
  publishedAt: string;
  views: number;
  viewsPerHour: number;
  ascendancies: string[];
  skills: string[];
  videoUrl: string;
  pobLinks: string[];
  guideLinks: string[];
  warnings: string[];
  patchVerified: boolean;
}

export interface BuildGuidesResult {
  source: "youtube_creator_feeds" | "bundled_build_index" | "hybrid_index_and_feeds";
  fetchedAt: string;
  query: string | null;
  ascendancy: string | null;
  indexedBuildCount: number;
  indexedBuilds: IndexedBuildEntry[];
  guideCount: number;
  guides: BuildGuideMatch[];
  /** Per-phase timings (index_ms / feeds_ms) and total_ms. */
  debug: PhaseTimingDebug;
}

export interface DiscoveredCreatorCandidate {
  name: string;
  youtube?: string;
  channelUrl?: string;
  channelId?: string;
  mentions: number;
  sampleVideos: Array<{ title: string; url: string; redditTitle: string }>;
}

export interface CreatorDiscoveryResult {
  source: "reddit_youtube_oembed";
  fetchedAt: string;
  query: string | null;
  postsScanned: number;
  alreadyTrackedSkipped: number;
  discovered: DiscoveredCreatorCandidate[];
}

interface BundledCreatorsFile {
  patch?: string;
  as_of?: string;
  creators: CreatorSource[];
}

interface CustomCreatorsFile {
  creators: CreatorSource[];
}

const feedCache = new Map<string, { expiresAt: number; entries: CreatorVideoSignal[] }>();

export function clearCreatorFeedCache(): void {
  feedCache.clear();
}

export function getCustomCreatorsPath(override?: string): string {
  return (
    override?.trim() ||
    process.env.EXILE_MCP_CREATORS_PATH?.trim() ||
    join(homedir(), ".exile-mcp", "creators-custom.json")
  );
}

function resolveBundledCreatorsFile(dataPath?: string): string {
  const candidates = [
    dataPath ? resolve(dirname(dataPath), "creators-1.0.json") : undefined,
    process.env.EXILE_MCP_DATA_PATH ? resolve(dirname(process.env.EXILE_MCP_DATA_PATH), "creators-1.0.json") : undefined,
    fileURLToPath(new URL("../../data/creators-1.0.json", import.meta.url)),
    resolve(process.cwd(), "data/creators-1.0.json"),
    resolve(process.cwd(), "packages/exile-mcp/data/creators-1.0.json"),
  ].filter((p): p is string => Boolean(p));

  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  throw new Error(`Bundled creators-1.0.json not found. Checked: ${candidates.join(", ")}`);
}

function normCreatorKey(s: string): string {
  return s.toLowerCase().replace(/^@/, "").replace(/[^a-z0-9\u3131-\uD79D\u0400-\u04FF]+/g, "");
}

/**
 * Loads the merged creator & source registry (bundled `creators-1.0.json` + user-added `~/.exile-mcp/creators-custom.json`).
 */
export function loadCreatorsRegistry(opts: { dataPath?: string; customPath?: string } = {}): {
  bundledCount: number;
  customCount: number;
  feedReadyCount: number;
  creators: CreatorSource[];
} {
  let bundled: CreatorSource[] = [];
  try {
    const file = resolveBundledCreatorsFile(opts.dataPath);
    const parsed = JSON.parse(readFileSync(file, "utf8")) as BundledCreatorsFile;
    bundled = Array.isArray(parsed.creators) ? parsed.creators : [];
  } catch {
    bundled = [];
  }

  let custom: CreatorSource[] = [];
  const customFile = getCustomCreatorsPath(opts.customPath);
  if (existsSync(customFile)) {
    try {
      const parsed = JSON.parse(readFileSync(customFile, "utf8")) as CustomCreatorsFile;
      custom = Array.isArray(parsed.creators) ? parsed.creators.map((c) => ({ ...c, custom: true })) : [];
    } catch {
      custom = [];
    }
  }

  // Merge: custom overrides or appends cleanly
  const merged = new Map<string, CreatorSource>();
  for (const c of bundled) {
    merged.set(normCreatorKey(c.youtube_channel_id || c.name), { ...c, custom: false });
  }
  for (const c of custom) {
    const keyById = c.youtube_channel_id ? normCreatorKey(c.youtube_channel_id) : "";
    const keyByName = normCreatorKey(c.name);
    if (keyById && merged.has(keyById)) {
      merged.set(keyById, { ...merged.get(keyById)!, ...c, custom: true });
    } else if (merged.has(keyByName)) {
      merged.set(keyByName, { ...merged.get(keyByName)!, ...c, custom: true });
    } else {
      merged.set(keyById || keyByName, { ...c, custom: true });
    }
  }

  const creators = [...merged.values()];
  const feedReadyCount = creators.filter((c) => Boolean(c.youtube_channel_id || c.feed_url)).length;
  return {
    bundledCount: bundled.length,
    customCount: custom.length,
    feedReadyCount,
    creators,
  };
}

function writeCustomCreatorsFile(customPath: string, creators: CreatorSource[]): void {
  mkdirSync(dirname(customPath), { recursive: true });
  const tmp = `${customPath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify({ creators }, null, 2) + "\n", "utf8");
    renameSync(tmp, customPath);
  } catch (err) {
    try {
      unlinkSync(tmp);
    } catch {
      // best-effort cleanup
    }
    throw err;
  }
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'");
}

function isPrivateOrReservedIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts as [number, number, number, number];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0) return true; // IETF protocol / TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmark
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const kind = isIP(ip);
  if (kind === 4) return isPrivateOrReservedIpv4(ip);
  if (kind === 6) {
    if (ip === "::" || ip === "::1") return true;
    if (ip.startsWith("fc") || ip.startsWith("fd")) return true; // ULA fc00::/7
    if (ip.startsWith("fe8") || ip.startsWith("fe9") || ip.startsWith("fea") || ip.startsWith("feb")) return true; // fe80::/10
    if (ip.startsWith("ff")) return true; // Multicast
    const v4Mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (v4Mapped) return isPrivateOrReservedIpv4(v4Mapped[1]!);
    const v4MappedHex = ip.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
    if (v4MappedHex) {
      const hi = Number.parseInt(v4MappedHex[1]!, 16);
      const lo = Number.parseInt(v4MappedHex[2]!, 16);
      const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isPrivateOrReservedIpv4(dotted);
    }
    return false;
  }
  return true;
}

/**
 * Validates that a user-supplied URL is strictly public `https://` and cannot target
 * loopback, RFC1918 private networks, link-local cloud metadata (`169.254.169.254`), or internal hostnames.
 */
export async function assertSafePublicUrl(
  rawUrl: string,
  opts: { allowedHosts?: readonly string[]; skipDns?: boolean } = {},
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`URL must use https:// (got "${parsed.protocol}")`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("URL must not contain embedded credentials");
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa")
  ) {
    throw new Error(`Refusing private/local hostname "${host}"`);
  }
  if (isIP(host) && isPrivateOrReservedIp(host)) {
    throw new Error(`Refusing private/reserved IP address "${host}"`);
  }
  if (opts.allowedHosts && opts.allowedHosts.length > 0) {
    const okHost = opts.allowedHosts.some((h) => host === h || host.endsWith(`.${h}`));
    if (!okHost) {
      throw new Error(`Hostname "${host}" is not allowed (expected one of: ${opts.allowedHosts.join(", ")})`);
    }
  }
  if (!opts.skipDns && !isIP(host)) {
    let records: Array<{ address: string }>;
    try {
      records = await dnsLookup(host, { all: true });
    } catch {
      throw new Error(`Could not resolve hostname "${host}"`);
    }
    if (!records.length || records.some((r) => isPrivateOrReservedIp(r.address))) {
      throw new Error(`Hostname "${host}" resolved to a private/reserved IP address`);
    }
  }
  return parsed;
}

const YOUTUBE_ALLOWED_HOSTS = ["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"] as const;

/**
 * Resolves a YouTube `@handle`, channel URL, video URL, or raw `UC...` ID into a canonical `channelId` + `name`.
 */
export async function resolveYoutubeChannel(
  input: string,
  opts: CreatorFetcherOptions = {},
): Promise<{ channelId: string; name?: string; handle?: string }> {
  const raw = input.trim();
  const directUc = raw.match(/^(UC[A-Za-z0-9_-]{20,})$/);
  if (directUc) {
    return { channelId: directUc[1]! };
  }

  const chanUrl = raw.match(/^https:\/\/(?:www\.|m\.)?youtube\.com\/channel\/(UC[A-Za-z0-9_-]{20,})/i);
  if (chanUrl) {
    return { channelId: chanUrl[1]! };
  }

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let pageUrl = raw;
  let handle: string | undefined;
  if (/^@[A-Za-z0-9._-]+$/.test(raw)) {
    handle = raw;
    pageUrl = `https://www.youtube.com/${raw}`;
  } else if (/^https:\/\/(?:www\.|m\.)?youtube\.com\/(@[A-Za-z0-9._-]+)/i.test(raw)) {
    handle = raw.match(/youtube\.com\/(@[A-Za-z0-9._-]+)/i)![1];
    pageUrl = `https://www.youtube.com/${handle}`;
  } else if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(raw)) {
    handle = `@${raw.replace(/^@/, "")}`;
    pageUrl = `https://www.youtube.com/${handle}`;
  }

  // Strictly enforce YouTube-only public HTTPS URL (prevents SSRF against internal/metadata hosts)
  await assertSafePublicUrl(pageUrl, {
    allowedHosts: YOUTUBE_ALLOWED_HOSTS,
    skipDns: Boolean(opts.fetchImpl),
  });

  const res = await fetchFn(pageUrl, {
    headers: {
      "user-agent": EXILE_MCP_BROWSER_USER_AGENT,
      "accept-language": "en-US,en;q=0.9",
    },
    redirect: "manual",
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`Could not resolve YouTube channel from "${input}" (HTTP ${res.status})`);
  }
  const html = await readResponseTextWithCap(res, MAX_CREATOR_RESPONSE_BYTES, "YouTube channel page");
  const idMatch =
    html.match(/"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"/) ??
    html.match(/"channelId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"/) ??
    html.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{20,})/i);

  if (!idMatch) {
    throw new Error(`Could not find a YouTube UC... channel ID on "${pageUrl}"`);
  }

  const titleMatch =
    html.match(/<meta\s+property="og:title"\s+content="([^"]+)"/i) ??
    html.match(/<title>([^<]+)<\/title>/i);
  const name = titleMatch ? decodeXmlEntities(titleMatch[1]!).replace(/\s*-\s*YouTube\s*$/i, "").trim() : undefined;

  return { channelId: idMatch[1]!, name, handle };
}

/**
 * Adds a custom creator or RSS/Atom feed source to `~/.exile-mcp/creators-custom.json`.
 * Accepts a YouTube `@handle`, channel URL, `UC...` ID, video URL, or any `https://` RSS/Atom feed URL.
 */
export async function addCustomCreator(
  input: {
    name?: string;
    youtube?: string;
    channel_id?: string;
    feed_url?: string;
    focus?: string;
    guide_sites?: string[];
  },
  opts: CreatorFetcherOptions & { dataPath?: string; customPath?: string } = {},
): Promise<{ added: boolean; updated: boolean; creator: CreatorSource; customPath: string; totalCreators: number }> {
  let channelId = input.channel_id?.trim();
  let handle = input.youtube?.trim();
  let resolvedName = input.name?.trim();
  const feedUrl = input.feed_url?.trim();

  if (feedUrl) {
    await assertSafePublicUrl(feedUrl, { skipDns: Boolean(opts.fetchImpl) });
  }

  if (!channelId && handle) {
    const resolved = await resolveYoutubeChannel(handle, opts);
    channelId = resolved.channelId;
    if (!resolvedName && resolved.name) resolvedName = resolved.name;
    if (resolved.handle) handle = resolved.handle;
  }

  if (!channelId && !feedUrl) {
    throw new Error("Provide a YouTube @handle/URL (`youtube`), `channel_id` (UC...), or `feed_url` (https://...).");
  }

  const finalName = resolvedName || handle?.replace(/^@/, "") || channelId || "Custom Source";
  const customPath = getCustomCreatorsPath(opts.customPath);
  let existingCustom: CreatorSource[] = [];
  if (existsSync(customPath)) {
    try {
      const parsed = JSON.parse(readFileSync(customPath, "utf8")) as CustomCreatorsFile;
      existingCustom = Array.isArray(parsed.creators) ? parsed.creators : [];
    } catch {
      existingCustom = [];
    }
  }

  const creator: CreatorSource = {
    name: finalName,
    ...(handle ? { youtube: handle } : {}),
    ...(channelId ? { youtube_channel_id: channelId } : {}),
    ...(feedUrl ? { feed_url: feedUrl } : {}),
    ...(input.focus?.trim() ? { focus: input.focus.trim() } : {}),
    ...(input.guide_sites?.length ? { guide_sites: input.guide_sites } : {}),
    custom: true,
    added_at: new Date().toISOString(),
  };

  const matchIdx = existingCustom.findIndex(
    (c) =>
      (channelId && c.youtube_channel_id === channelId) ||
      (feedUrl && c.feed_url === feedUrl) ||
      normCreatorKey(c.name) === normCreatorKey(finalName),
  );

  let updated = false;
  if (matchIdx >= 0) {
    existingCustom[matchIdx] = { ...existingCustom[matchIdx]!, ...creator };
    updated = true;
  } else {
    existingCustom.push(creator);
  }

  writeCustomCreatorsFile(customPath, existingCustom);
  clearCreatorFeedCache();
  const reg = loadCreatorsRegistry({ dataPath: opts.dataPath, customPath });
  return {
    added: !updated,
    updated,
    creator,
    customPath,
    totalCreators: reg.creators.length,
  };
}

/**
 * Removes a user-added creator/source from `~/.exile-mcp/creators-custom.json` by name, handle, or channel ID.
 */
export function removeCustomCreator(
  nameOrId: string,
  opts: { dataPath?: string; customPath?: string } = {},
): { removed: boolean; removedName?: string; customPath: string; note?: string } {
  const q = nameOrId.trim();
  const normQ = normCreatorKey(q);
  const customPath = getCustomCreatorsPath(opts.customPath);
  if (!existsSync(customPath)) {
    return { removed: false, customPath, note: `No custom creators file found at ${customPath}.` };
  }

  let existing: CreatorSource[] = [];
  try {
    const parsed = JSON.parse(readFileSync(customPath, "utf8")) as CustomCreatorsFile;
    existing = Array.isArray(parsed.creators) ? parsed.creators : [];
  } catch {
    return { removed: false, customPath, note: "Could not read custom creators file." };
  }

  const idx = existing.findIndex(
    (c) =>
      c.youtube_channel_id === q ||
      c.feed_url === q ||
      normCreatorKey(c.name) === normQ ||
      (c.youtube && normCreatorKey(c.youtube) === normQ),
  );
  if (idx < 0) {
    return {
      removed: false,
      customPath,
      note: `"${q}" is not in your custom creators list (bundled creators are read-only).`,
    };
  }

  const [removed] = existing.splice(idx, 1);
  writeCustomCreatorsFile(customPath, existing);
  clearCreatorFeedCache();
  return { removed: true, removedName: removed!.name, customPath };
}

// ── PoE2 1.0 Freshness, Build & Link Extraction ──────────────────────────────

const POE2_ASCENDANCIES = [
  "Stormweaver",
  "Chronomancer",
  "Disciple of Varashta",
  "Infernalist",
  "Blood Mage",
  "Lich",
  "Deadeye",
  "Pathfinder",
  "Titan",
  "Warbringer",
  "Smith of Kitava",
  "Invoker",
  "Acolyte of Chayula",
  "Witchhunter",
  "Gemling Legionnaire",
  "Tactician",
  "Amazon",
  "Ritualist",
  "Oracle",
  "Shaman",
  "Shadow",
  "Infiltrator",
  "Assassin",
  "Duelist",
  "Master at Arms",
  "Knight",
];

const POE2_SKILLS = [
  "Freezing Trap",
  "Concussive Trap",
  "Electrocution Trap",
  "Cluster Trap",
  "Shadow Traps",
  "Lightning Arrow",
  "Ice Shot",
  "Gas Arrow",
  "Explosive Shot",
  "Shockburst Shards",
  "Galvanic Shards",
  "Galvanic Rounds",
  "Spark",
  "Arc",
  "Comet",
  "Frostbolt",
  "Fireball",
  "Detonate Dead",
  "Essence Drain",
  "Contagion",
  "Minion Army",
  "Skeletal Arsonist",
  "Skeletal Sniper",
  "Raise Spectre",
  "Ice Strike",
  "Tempest Flurry",
  "Flicker Strike",
  "Stampede",
  "Earthshatter",
  "Hammer of the Gods",
  "Lightning Spear",
  "Tornado",
  "Volcano",
  "Whirlwind",
  "Eviscerate",
  "Engage",
  "Sandblast",
  "Berserk",
  "Wind Dancer",
  "Herald of Blood",
  "Scavenged Plating",
  "War Banner",
  "Cyclone",
  "Charged Slash",
  "Worldcutter",
  "Arcane Parry",
  "Perforate",
];

const STALE_PRE_1_0_RE =
  /\b(?:0\.[1-5](?:\.\d+)?|dawn\s+of\s+the\s+hunt|third\s+edict|last\s+of\s+the\s+druids|forbidden\s+rites|runes\s+of\s+aldur|fate\s+of\s+the\s+vaal|rise\s+of\s+the\s+abyssal|early\s+access|poe\s*1|3\.2[0-9]|settlers\s+of\s+kalguur|necropolis|phrecia|keepers\s+of\s+the\s+flame)\b/i;

const CURRENT_1_0_RE = /\b(?:1\.0(?:\.\d+)?|conquerors(?:\s+of\s+wraeclast)?|poe\s*2|path\s+of\s+exile\s*2)\b/i;

const POE2_RELEVANCE_RE =
  /\b(?:poe\s*2|path\s+of\s+exile\s*2|conquerors\s+of\s+wraeclast|waystone|exalted\s+orb|omen\s+of|pobb\.in|mobalytics\.gg\/poe-2|maxroll\.gg\/poe2|stormweaver|chronomancer|infernalist|gemling|witchhunter|duelist|knight|assassin|infiltrator|master[-\s]+at[-\s]+arms|greentusk|sanctuary\s+sword|blood\s+mage|ritualist|warbringer|invoker)\b/i;

const WARNING_PATTERNS: Array<{ flag: string; re: RegExp }> = [
  { flag: "bait_warning", re: /\b(?:bait\s+build|noob\s+trap|bait\s+trap|bait|do\s+not\s+league\s+start|do\s+not\s+play|don't\s+play|avoid\s+this)\b/i },
  { flag: "nerf_alert", re: /\b(?:nerfed|gutted|dead\s+build|killed\s+in\s+1\.0|massive\s+nerf)\b/i },
  { flag: "pob_inflation", re: /\b(?:pob\s+warrior|inflated\s+dps|fake\s+dps)\b/i },
];

const GUIDE_TITLE_RE =
  /\b(?:build\s+guide|league\s+start(?:er)?|starter\s+guide|endgame\s+guide|leveling\s+guide|pob|tier\s+list|full\s+guide|showcase|craft(?:ing)?\s+guide)\b/i;

const SKILL_LOCKED_ASCENDANCIES: Record<string, string[]> = {
  "Shadow Traps": ["Shadow", "Infiltrator", "Assassin"],
  "Freezing Trap": ["Shadow", "Infiltrator", "Assassin"],
  "Concussive Trap": ["Shadow", "Infiltrator", "Assassin"],
  "Electrocution Trap": ["Shadow", "Infiltrator", "Assassin"],
  "Cluster Trap": ["Shadow", "Infiltrator", "Assassin"],
  "Minion Army": ["Infernalist", "Lich", "Tactician"],
};

export function isCompatibleBuildPair(ascendancy: string, skill: string): boolean {
  const allowed = SKILL_LOCKED_ASCENDANCIES[skill];
  if (!allowed) return true;
  return allowed.includes(ascendancy);
}

const OTHER_GAME_SPONSOR_RE =
  /\b(?:warframe|diablo\s*[34iv]|last\s+epoch|hearthstone|genshin|honkai|world\s+of\s+warcraft|lost\s+ark)\b/i;

/**
 * Returns true if a video title/description represents current PoE2 1.0 content (not stale EA 0.1–0.5 or PoE1).
 */
export function isCurrentPoe2Entry(title: string, description: string): boolean {
  const combined = `${title}\n${description}`;
  if (OTHER_GAME_SPONSOR_RE.test(title) && (/#ad\b|\bsponsored\b/i.test(title) || !/\b(?:poe\s*2|path\s+of\s+exile\s*2)\b/i.test(title))) {
    return false;
  }
  if (STALE_PRE_1_0_RE.test(title) && !/\b(?:1\.0|conquerors)\b/i.test(title)) {
    return false;
  }
  if (!POE2_RELEVANCE_RE.test(combined) && !CURRENT_1_0_RE.test(combined)) {
    return false;
  }
  return true;
}

export function extractGuideLinks(text: string): { pobLinks: string[]; guideLinks: string[] } {
  const pobSet = new Set<string>();
  const guideSet = new Set<string>();

  const urlRe = /https?:\/\/[^\s"'<>)\]]+/gi;
  let m: RegExpExecArray | null;
  while ((m = urlRe.exec(text)) !== null) {
    const clean = m[0].replace(/[.,;!?]+$/, "");
    if (/^https?:\/\/(?:www\.)?pobb\.in\/[A-Za-z0-9_-]{4,}/i.test(clean)) {
      pobSet.add(clean);
    } else if (/^https?:\/\/(?:www\.)?poe\.ninja\/poe2\/pob\/[A-Za-z0-9_-]{4,}/i.test(clean)) {
      pobSet.add(clean);
    } else if (/^https?:\/\/(?:www\.)?maxroll\.gg\/poe2\/pob\/[A-Za-z0-9_-]{3,}/i.test(clean)) {
      pobSet.add(clean);
      guideSet.add(clean);
    } else if (
      /^https?:\/\/(?:www\.)?(?:mobalytics\.gg\/poe-2\/|maxroll\.gg\/poe2\/(?:build-guides|planner)\/|poe2db\.tw\/)/i.test(clean)
    ) {
      guideSet.add(clean);
    }
  }

  return { pobLinks: [...pobSet], guideLinks: [...guideSet] };
}

const TERM_PATTERN_OVERRIDES: Record<string, RegExp> = {
  "Master at Arms": /(?:^|[^a-z0-9])master[-\s]+at[-\s]+arms(?:$|[^a-z0-9])/i,
};

function normalizeSearchText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[-_/]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchList(text: string, terms: readonly string[]): string[] {
  const found: string[] = [];
  for (const term of terms) {
    const override = TERM_PATTERN_OVERRIDES[term];
    if (override) {
      if (override.test(text)) {
        found.push(term);
      }
      continue;
    }
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i").test(text)) {
      found.push(term);
    }
  }
  return found;
}

/**
 * Parses a YouTube Atom XML feed (`https://www.youtube.com/feeds/videos.xml?channel_id=...`)
 * or generic Atom/RSS feed into structured `CreatorVideoSignal` items with 1.0 freshness filtering.
 */
export function parseYoutubeAtomFeed(
  xml: string,
  creator: CreatorSource,
  opts: { nowMs?: number; days?: number; includeAllPatches?: boolean; source?: "youtube_rss" | "custom_rss" } = {},
): CreatorVideoSignal[] {
  const nowMs = opts.nowMs ?? Date.now();
  const days = opts.days ?? 14;
  const cutoffMs = nowMs - days * 24 * 60 * 60 * 1000;
  const source = opts.source ?? (creator.youtube_channel_id ? "youtube_rss" : "custom_rss");
  const rank = creator.build_rank ?? creator.crafting_rank ?? creator.mobalytics_rank ?? null;

  const entryBlocks = xml.match(/<(?:entry|item)\b[\s\S]*?<\/(?:entry|item)>/gi) ?? [];
  const out: CreatorVideoSignal[] = [];

  for (const block of entryBlocks) {
    const rawTitle = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "";
    const title = decodeXmlEntities(rawTitle).replace(/\s+/g, " ").trim();
    if (!title) continue;

    const rawDesc =
      block.match(/<media:description[^>]*>([\s\S]*?)<\/media:description>/i)?.[1] ??
      block.match(/<description[^>]*>([\s\S]*?)<\/description>/i)?.[1] ??
      block.match(/<summary[^>]*>([\s\S]*?)<\/summary>/i)?.[1] ??
      "";
    const description = decodeXmlEntities(rawDesc);

    const videoId =
      block.match(/<yt:videoId[^>]*>([^<]+)<\/yt:videoId>/i)?.[1]?.trim() ??
      block.match(/<guid[^>]*>([^<]+)<\/guid>/i)?.[1]?.trim() ??
      title.slice(0, 32);

    const linkHref =
      block.match(/<link[^>]+href="([^"]+)"/i)?.[1] ??
      block.match(/<link[^>]*>([^<]+)<\/link>/i)?.[1]?.trim() ??
      (creator.youtube_channel_id ? `https://www.youtube.com/watch?v=${videoId}` : "");

    const pubStr =
      block.match(/<published[^>]*>([^<]+)<\/published>/i)?.[1]?.trim() ??
      block.match(/<pubDate[^>]*>([^<]+)<\/pubDate>/i)?.[1]?.trim() ??
      block.match(/<updated[^>]*>([^<]+)<\/updated>/i)?.[1]?.trim() ??
      "";
    const pubMs = pubStr ? Date.parse(pubStr) : Number.NaN;
    if (Number.isFinite(pubMs) && pubMs < cutoffMs) continue;

    if (!opts.includeAllPatches && !isCurrentPoe2Entry(title, description)) continue;

    const viewsRaw = block.match(/<media:statistics[^>]+views="(\d+)"/i)?.[1];
    const views = viewsRaw ? Number.parseInt(viewsRaw, 10) : 0;
    const ageHours = Number.isFinite(pubMs) ? Math.max(1, Math.round(((nowMs - pubMs) / 3_600_000) * 10) / 10) : 24;
    const viewsPerHour = Math.round(views / ageHours);

    const text = `${title}\n${description}`;
    const ascendancies = matchList(text, POE2_ASCENDANCIES);
    const skills = matchList(text, POE2_SKILLS);
    const { pobLinks, guideLinks } = extractGuideLinks(text);
    const warnings = WARNING_PATTERNS.filter((w) => w.re.test(text)).map((w) => w.flag);
    const isGuide = pobLinks.length > 0 || guideLinks.length > 0 || GUIDE_TITLE_RE.test(title);

    out.push({
      videoId,
      creator: creator.name,
      creatorRank: rank,
      channelId: creator.youtube_channel_id ?? null,
      title,
      url: decodeXmlEntities(linkHref),
      publishedAt: Number.isFinite(pubMs) ? new Date(pubMs).toISOString() : new Date(nowMs).toISOString(),
      ageHours,
      views,
      viewsPerHour,
      ascendancies,
      skills,
      pobLinks,
      guideLinks,
      warnings,
      isGuide,
      source,
    });
  }

  return out;
}

/**
 * Live-scans YouTube Atom RSS feeds (and custom user RSS feeds) across curated + user-added PoE2 1.0 creators.
 * Zero API keys required; results are cached in memory for 15 minutes per channel.
 */
export async function fetchCreatorPulse(
  opts: CreatorFetcherOptions & {
    query?: string;
    creators?: string[];
    days?: number;
    maxCreators?: number;
    limit?: number;
    includeAllPatches?: boolean;
    dataPath?: string;
    customPath?: string;
  } = {},
): Promise<CreatorPulseResult> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const days = Math.max(1, Math.min(90, opts.days ?? 14));
  const maxCreators = Math.max(1, Math.min(60, opts.maxCreators ?? 18));
  const limit = Math.max(1, Math.min(80, opts.limit ?? 25));
  const query = opts.query?.trim() || null;

  const reg = loadCreatorsRegistry({ dataPath: opts.dataPath, customPath: opts.customPath });
  let feedSources = reg.creators.filter((c) => Boolean(c.youtube_channel_id || c.feed_url));

  if (opts.creators && opts.creators.length > 0) {
    const wanted = new Set(opts.creators.map(normCreatorKey));
    feedSources = feedSources.filter(
      (c) =>
        wanted.has(normCreatorKey(c.name)) ||
        (c.youtube && wanted.has(normCreatorKey(c.youtube))) ||
        (c.youtube_channel_id && wanted.has(normCreatorKey(c.youtube_channel_id))),
    );
  } else {
    // Always prioritize user-added custom creators first, then ranked build/crafting creators by authority & subs
    feedSources.sort((a, b) => {
      if (Boolean(a.custom) !== Boolean(b.custom)) return a.custom ? -1 : 1;
      const ra = Math.min(a.build_rank ?? 999, a.crafting_rank ?? 999, a.mobalytics_rank ?? 999);
      const rb = Math.min(b.build_rank ?? 999, b.crafting_rank ?? 999, b.mobalytics_rank ?? 999);
      if (ra !== rb) return ra - rb;
      return (b.subs ?? 0) - (a.subs ?? 0);
    });
    feedSources = feedSources.slice(0, maxCreators);
  }

  let succeeded = 0;
  let failed = 0;
  const allVideos: CreatorVideoSignal[] = [];

  const batchSize = 6;
  for (let i = 0; i < feedSources.length; i += batchSize) {
    const batch = feedSources.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (creator) => {
        const feedUrl =
          creator.feed_url ?? `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(creator.youtube_channel_id!)}`;
        const cacheKey = `${feedUrl}|${days}|${Boolean(opts.includeAllPatches)}`;
        const cached = lruGet(feedCache, cacheKey);
        if (!opts.fetchImpl && cached && cached.expiresAt > Date.now()) {
          return { ok: true as const, entries: cached.entries };
        }
        try {
          if (creator.feed_url) {
            await assertSafePublicUrl(feedUrl, { skipDns: Boolean(opts.fetchImpl) });
          }
          const res = await fetchFn(feedUrl, {
            headers: {
              accept: "application/atom+xml, application/rss+xml, application/xml, text/xml",
              "user-agent": resolveUserAgent(),
            },
            redirect: "manual",
            signal: AbortSignal.timeout(timeoutMs),
          });
          if (!res.ok) return { ok: false as const, entries: [] as CreatorVideoSignal[] };
          const xml = await readResponseTextWithCap(res, MAX_CREATOR_RESPONSE_BYTES, "Creator RSS feed");
          const entries = parseYoutubeAtomFeed(xml, creator, {
            days,
            includeAllPatches: opts.includeAllPatches,
            source: creator.feed_url ? "custom_rss" : "youtube_rss",
          });
          if (!opts.fetchImpl) {
            lruSet(feedCache, cacheKey, { expiresAt: Date.now() + FEED_CACHE_TTL_MS, entries }, MAX_FEED_CACHE_ENTRIES);
          }
          return { ok: true as const, entries };
        } catch {
          return { ok: false as const, entries: [] as CreatorVideoSignal[] };
        }
      }),
    );

    for (const r of results) {
      if (r.ok) {
        succeeded++;
        allVideos.push(...r.entries);
      } else {
        failed++;
      }
    }
  }

  const qNorm = normalizeSearchText(query ?? "");
  const qTokens = qNorm ? qNorm.split(" ").filter(Boolean) : [];
  const filtered = qNorm
    ? allVideos.filter((v) => {
        const hay = normalizeSearchText([v.title, v.creator, ...v.ascendancies, ...v.skills].join(" "));
        return hay.includes(qNorm) || (qTokens.length > 0 && qTokens.every((tok) => hay.includes(tok)));
      })
    : allVideos;

  filtered.sort((a, b) => b.viewsPerHour - a.viewsPerHour || Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

  // Aggregate breakout builds across creators (enforcing class/skill compatibility)
  const buildMap = new Map<
    string,
    {
      ascendancy: string;
      skill: string;
      creators: Set<string>;
      videoCount: number;
      totalViews: number;
      maxViewsPerHour: number;
      pobLinks: Set<string>;
      guideLinks: Set<string>;
      warnings: Set<string>;
      sampleVideoUrl: string;
    }
  >();

  for (const v of filtered) {
    const ascs = v.ascendancies.length ? v.ascendancies : ["General"];
    const skills = v.skills.length ? v.skills : [];
    for (const asc of ascs) {
      for (const skill of skills) {
        if (asc !== "General" && !isCompatibleBuildPair(asc, skill)) continue;
        const key = `${asc}::${skill}`;
        const cur = buildMap.get(key) ?? {
          ascendancy: asc,
          skill,
          creators: new Set<string>(),
          videoCount: 0,
          totalViews: 0,
          maxViewsPerHour: 0,
          pobLinks: new Set<string>(),
          guideLinks: new Set<string>(),
          warnings: new Set<string>(),
          sampleVideoUrl: v.url,
        };
        cur.creators.add(v.creator);
        cur.videoCount++;
        cur.totalViews += v.views;
        if (v.viewsPerHour > cur.maxViewsPerHour) {
          cur.maxViewsPerHour = v.viewsPerHour;
          cur.sampleVideoUrl = v.url;
        }
        for (const p of v.pobLinks) cur.pobLinks.add(p);
        for (const g of v.guideLinks) cur.guideLinks.add(g);
        for (const w of v.warnings) cur.warnings.add(w);
        buildMap.set(key, cur);
      }
    }
  }

  const breakoutBuilds: BreakoutCreatorBuild[] = [...buildMap.values()]
    .map((b) => ({
      ascendancy: b.ascendancy,
      skill: b.skill,
      creators: [...b.creators],
      videoCount: b.videoCount,
      totalViews: b.totalViews,
      maxViewsPerHour: b.maxViewsPerHour,
      pobLinks: [...b.pobLinks].slice(0, 5),
      guideLinks: [...b.guideLinks].slice(0, 5),
      warnings: [...b.warnings],
      sampleVideoUrl: b.sampleVideoUrl,
    }))
    .sort((a, b) => b.creators.length - a.creators.length || b.maxViewsPerHour - a.maxViewsPerHour)
    .slice(0, 15);

  const warnings = filtered
    .filter((v) => v.warnings.length > 0)
    .slice(0, 10)
    .map((v) => ({ creator: v.creator, title: v.title, url: v.url, flags: v.warnings }));

  return {
    source: "youtube_atom_rss",
    fetchedAt: new Date().toISOString(),
    creatorsScanned: feedSources.length,
    creatorsSucceeded: succeeded,
    creatorsFailed: failed,
    daysWindow: days,
    query,
    videoCount: filtered.length,
    breakoutBuilds,
    videos: filtered.slice(0, limit),
    warnings,
  };
}

/**
 * Finds live PoE2 1.0 build guides & `pobb.in` / Mobalytics / Maxroll links from curated + custom creator feeds.
 */
export async function fetchBuildGuides(
  opts: CreatorFetcherOptions & {
    query?: string;
    ascendancy?: string;
    creators?: string[];
    days?: number;
    limit?: number;
    maxCreators?: number;
    requirePob?: boolean;
    offline?: boolean;
    dataPath?: string;
    customPath?: string;
  } = {},
): Promise<BuildGuidesResult> {
  const timer = createPhaseTimer();
  const limit = Math.max(1, Math.min(40, opts.limit ?? 15));
  const indexed = searchIndexedBuilds({
    query: opts.query,
    ascendancy: opts.ascendancy,
    requirePob: opts.requirePob,
    limit,
    dataPath: opts.dataPath,
  });
  timer.lap("index_ms");

  if (opts.offline) {
    return {
      source: "bundled_build_index",
      fetchedAt: loadBundledBuildsPack(opts.dataPath).generatedAt,
      query: opts.query?.trim() || null,
      ascendancy: opts.ascendancy?.trim() || null,
      indexedBuildCount: indexed.count,
      indexedBuilds: indexed.builds,
      guideCount: 0,
      guides: [],
      debug: timer.finish(),
    };
  }

  const pulse = await fetchCreatorPulse({
    ...opts,
    days: opts.days ?? 21,
    maxCreators: opts.maxCreators ?? 24,
    limit: 80,
  });
  timer.lap("feeds_ms");

  const ascNorm = normalizeSearchText(opts.ascendancy ?? "");
  let guides = pulse.videos.filter((v) => {
    if (opts.requirePob && v.pobLinks.length === 0) return false;
    if (!v.isGuide && v.pobLinks.length === 0 && v.guideLinks.length === 0) return false;
    if (
      ascNorm &&
      !v.ascendancies.some((a) => normalizeSearchText(a).includes(ascNorm)) &&
      !normalizeSearchText(v.title).includes(ascNorm)
    ) {
      return false;
    }
    return true;
  });

  guides.sort((a, b) => {
    const aHasPob = a.pobLinks.length > 0 ? 1 : 0;
    const bHasPob = b.pobLinks.length > 0 ? 1 : 0;
    if (aHasPob !== bHasPob) return bHasPob - aHasPob;
    const ra = a.creatorRank ?? 999;
    const rb = b.creatorRank ?? 999;
    if (ra !== rb) return ra - rb;
    return b.viewsPerHour - a.viewsPerHour;
  });

  return {
    source: indexed.builds.length > 0 ? "hybrid_index_and_feeds" : "youtube_creator_feeds",
    fetchedAt: pulse.fetchedAt,
    query: opts.query?.trim() || null,
    ascendancy: opts.ascendancy?.trim() || null,
    indexedBuildCount: indexed.count,
    indexedBuilds: indexed.builds,
    guideCount: guides.length,
    guides: guides.slice(0, limit).map((v) => ({
      title: v.title,
      creator: v.creator,
      creatorRank: v.creatorRank,
      publishedAt: v.publishedAt,
      views: v.views,
      viewsPerHour: v.viewsPerHour,
      ascendancies: v.ascendancies,
      skills: v.skills,
      videoUrl: v.url,
      pobLinks: v.pobLinks,
      guideLinks: v.guideLinks,
      warnings: v.warnings,
      patchVerified: true,
    })),
    debug: timer.finish(),
  };
}

/**
 * Discovers NEW PoE2 YouTube creators being shared on `r/PathOfExile2` / `r/pathofexile2builds`
 * that are NOT yet in the bundled or custom creator registry, resolving names via YouTube oEmbed.
 */
export async function discoverNewCreators(
  opts: CreatorFetcherOptions & {
    query?: string;
    subreddit?: string;
    limit?: number;
    dataPath?: string;
    customPath?: string;
  } = {},
): Promise<CreatorDiscoveryResult> {
  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const subreddits = opts.subreddit?.trim()
    ? [opts.subreddit.trim()]
    : ["pathofexile2builds", "PathOfExile2"];
  const query = opts.query?.trim() || null;
  const limit = Math.max(1, Math.min(20, opts.limit ?? 10));

  const postArrays = await Promise.all(
    subreddits.map(async (sub) => {
      const params = new URLSearchParams({
        subreddit: sub,
        limit: "100",
        sort: "desc",
        after: String(Math.floor((Date.now() - 30 * 86_400_000) / 1000)),
      });
      if (query) params.set("title", query);
      const arcticUrl = `https://arctic-shift.photon-reddit.com/api/posts/search?${params.toString()}`;
      try {
        const res = await fetchFn(arcticUrl, {
          headers: { accept: "application/json", "user-agent": resolveUserAgent() },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) return [];
        const body = await readResponseJsonWithCap<{
          data?: Array<{ title?: string; selftext?: string; url?: string }>;
        }>(res, MAX_CREATOR_RESPONSE_BYTES, "Arctic Shift posts");
        return body.data ?? [];
      } catch {
        return [];
      }
    }),
  );
  const posts = postArrays.flat();

  // Extract unique YouTube video URLs from Reddit posts
  const ytVideoUrls = new Map<string, string>(); // videoUrl -> redditTitle
  const ytRe = /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})|youtu\.be\/([A-Za-z0-9_-]{11}))/gi;
  for (const p of posts) {
    const blob = `${p.url ?? ""} ${p.title ?? ""} ${p.selftext ?? ""}`;
    let m: RegExpExecArray | null;
    while ((m = ytRe.exec(blob)) !== null) {
      const vid = m[1] ?? m[2];
      if (!vid) continue;
      const canonical = `https://www.youtube.com/watch?v=${vid}`;
      if (!ytVideoUrls.has(canonical)) {
        ytVideoUrls.set(canonical, p.title ?? "");
      }
      if (ytVideoUrls.size >= 30) break;
    }
    if (ytVideoUrls.size >= 30) break;
  }

  const reg = loadCreatorsRegistry({ dataPath: opts.dataPath, customPath: opts.customPath });
  const trackedKeys = new Set<string>();
  for (const c of reg.creators) {
    trackedKeys.add(normCreatorKey(c.name));
    if (c.youtube) trackedKeys.add(normCreatorKey(c.youtube));
    if (c.youtube_channel_id) trackedKeys.add(normCreatorKey(c.youtube_channel_id));
  }

  let alreadyTrackedSkipped = 0;
  const byCreator = new Map<string, DiscoveredCreatorCandidate>();

  const videoEntries = [...ytVideoUrls.entries()];
  const batchSize = 6;
  for (let i = 0; i < videoEntries.length; i += batchSize) {
    const batch = videoEntries.slice(i, i + batchSize);
    const resolved = await Promise.all(
      batch.map(async ([videoUrl, redditTitle]) => {
        try {
          const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`;
          const r = await fetchFn(oembedUrl, {
            headers: { accept: "application/json", "user-agent": resolveUserAgent() },
            signal: AbortSignal.timeout(Math.min(timeoutMs, 6_000)),
          });
          if (!r.ok) return null;
          const j = await readResponseJsonWithCap<{ title?: string; author_name?: string; author_url?: string }>(
            r,
            256 * 1024,
            "YouTube oEmbed",
          );
          if (!j.author_name) return null;
          return {
            videoUrl,
            redditTitle,
            title: j.title ?? "",
            authorName: j.author_name.trim(),
            authorUrl: j.author_url?.trim(),
          };
        } catch {
          return null;
        }
      }),
    );

    for (const item of resolved) {
      if (!item) continue;
      const handleMatch = item.authorUrl?.match(/youtube\.com\/(@[^/?#]+)/i);
      const handle = handleMatch?.[1];
      const ucMatch = item.authorUrl?.match(/youtube\.com\/channel\/(UC[A-Za-z0-9_-]{20,})/i);
      const channelId = ucMatch?.[1];

      if (
        trackedKeys.has(normCreatorKey(item.authorName)) ||
        (handle && trackedKeys.has(normCreatorKey(handle))) ||
        (channelId && trackedKeys.has(normCreatorKey(channelId)))
      ) {
        alreadyTrackedSkipped++;
        continue;
      }

      const key = normCreatorKey(handle ?? item.authorName);
      const cur = byCreator.get(key) ?? {
        name: item.authorName,
        ...(handle ? { youtube: handle } : {}),
        ...(item.authorUrl ? { channelUrl: item.authorUrl } : {}),
        ...(channelId ? { channelId } : {}),
        mentions: 0,
        sampleVideos: [],
      };
      cur.mentions++;
      if (cur.sampleVideos.length < 3) {
        cur.sampleVideos.push({ title: item.title, url: item.videoUrl, redditTitle: item.redditTitle });
      }
      byCreator.set(key, cur);
    }
  }

  const discovered = [...byCreator.values()]
    .sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name))
    .slice(0, limit);

  return {
    source: "reddit_youtube_oembed",
    fetchedAt: new Date().toISOString(),
    query,
    postsScanned: posts.length,
    alreadyTrackedSkipped,
    discovered,
  };
}
