import { handleMcpRequest } from './mcp-handler.js';

const DEFAULT_LEAGUE = 'Conquerors of Wraeclast';
const LIVE_PRICES_PATCH = '1.0.1';
const LIVE_PRICES_TTL_SECONDS = 900; // 15 minutes at Cloudflare Edge
const LIVE_PRICES_PARTIAL_TTL_SECONDS = 300; // 5 minutes if a category missed
const LIVE_PRICES_TIMEOUT_MS = 4500;
const MAX_HISTORY_POINTS = 48;
const ONE_DAY_MS = 86_400_000;
const MAX_PAIR_DIFF_MS = 36 * 3_600_000;

const ALLOWED_LEAGUES = new Set([
  'Conquerors of Wraeclast',
  'HC Conquerors of Wraeclast',
  'SSF Conquerors of Wraeclast',
  'HC SSF Conquerors of Wraeclast',
]);

// Curated PoE 2 1.0.1 live-catalog allowlist (must match scripts/build-live-prices.mjs).
// Never includes removed PoE 1 / Early Access items.
const LIVE_PRICE_ALLOWLIST = {
  currency: [
    'Divine Orb',
    'Exalted Orb',
    'Chaos Orb',
    'Regal Orb',
    'Orb of Alchemy',
    'Orb of Chance',
    'Orb of Annulment',
    'Greater Exalted Orb',
    'Perfect Exalted Orb',
    'Greater Chaos Orb',
    'Perfect Chaos Orb',
    'Greater Regal Orb',
    'Perfect Regal Orb',
    'Fracturing Orb',
    "Hinekora's Lock",
    'Mirror of Kalandra',
    'Vaal Orb',
    "Greater Jeweller's Orb",
    "Perfect Jeweller's Orb",
    "Artificer's Orb",
    "Gemcutter's Prism",
  ],
  ritual: [
    'Omen of Whittling',
    'Omen of Light',
    'Omen of Abyssal Echoes',
    'Omen of Sinistral Erasure',
    'Omen of Dextral Erasure',
    'Omen of Sinistral Exaltation',
    'Omen of Dextral Exaltation',
    'Omen of Sinistral Annulment',
    'Omen of Dextral Annulment',
    'Omen of Greater Exaltation',
    'Omen of Catalysing Exaltation',
    'Omen of Sinistral Crystallisation',
    'Omen of Dextral Crystallisation',
    'Omen of Sinistral Necromancy',
    'Omen of Dextral Necromancy',
    'Omen of the Hunt',
    'Omen of Sanctification',
    'Omen of Chance',
    'Omen of Putrefaction',
  ],
  essences: [
    'Essence of Horror',
    'Essence of Delirium',
    'Essence of Hysteria',
    'Essence of Insanity',
    'Essence of the Abyss',
    'Essence of the Breach',
    'Perfect Essence of Battle',
    'Perfect Essence of Sorcery',
    'Perfect Essence of Haste',
    'Perfect Essence of Opulence',
    'Perfect Essence of Seeking',
    'Perfect Essence of Abrasion',
    'Perfect Essence of Ruin',
    'Perfect Essence of Enhancement',
    'Perfect Essence of Command',
    'Greater Essence of Battle',
    'Greater Essence of Sorcery',
    'Greater Essence of Haste',
    'Greater Essence of Opulence',
    'Greater Essence of Seeking',
  ],
  delirium: [
    'Diluted Liquid Ire',
    'Diluted Liquid Guilt',
    'Diluted Liquid Greed',
    'Liquid Paranoia',
    'Liquid Envy',
    'Liquid Disgust',
    'Liquid Despair',
    'Concentrated Liquid Fear',
    'Concentrated Liquid Suffering',
    'Concentrated Liquid Isolation',
    'Potent Liquid Melancholy',
    'Potent Liquid Ferocity',
    'Potent Liquid Contempt',
  ],
  fragments: [
    'An Audience with the King',
    "Kulemak's Invitation",
    'Simulacrum',
    'Breachstone',
    'Ancient Crisis Fragment',
    'Faded Crisis Fragment',
    'Weathered Crisis Fragment',
    'Cowardly Fate',
    'Deadly Fate',
    'Victorious Fate',
    'Breach Splinter',
    'Simulacrum Splinter',
    'Azmeri Reliquary Key',
    'Breachlord Sac',
    'Origin Core',
  ],
  incursion: [
    'Ancient Infuser',
    'Crystallised Corruption',
    "Architect's Orb",
    'Vaal Cultivation Orb',
    'Orb of Extraction',
  ],
};

function roundPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 100) return Math.round(value * 10) / 10;
  if (value >= 1) return Math.round(value * 100) / 100;
  return Math.round(value * 1000) / 1000;
}

function round1(value) {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function downsampleSeries(points, maxPoints) {
  if (points.length <= maxPoints) return points;
  if (maxPoints <= 1) return points.slice(-1);
  const out = [];
  const lastIdx = points.length - 1;
  for (let i = 0; i < maxPoints; i++) {
    out.push(points[Math.round((i * lastIdx) / (maxPoints - 1))]);
  }
  return out;
}

function normalizePriceLogs(rawLogs, { forceValue = null, maxPoints = MAX_HISTORY_POINTS } = {}) {
  if (!Array.isArray(rawLogs) || rawLogs.length === 0) return [];
  const byMs = new Map();
  for (const entry of rawLogs) {
    if (!entry || typeof entry !== 'object') continue;
    const rawTime = entry.Time ?? entry.time ?? entry.t;
    const ms = Date.parse(String(rawTime ?? ''));
    if (!Number.isFinite(ms)) continue;
    const rawPrice = entry.Price ?? entry.price ?? entry.ex;
    const numPrice = Number(rawPrice);
    if (!Number.isFinite(numPrice) || numPrice <= 0) continue;
    const ex = forceValue !== null ? forceValue : roundPrice(numPrice);
    if (!(ex > 0)) continue;
    byMs.set(ms, { ms, t: new Date(ms).toISOString(), ex });
  }
  const sorted = [...byMs.values()].sort((a, b) => a.ms - b.ms);
  const sampled = downsampleSeries(sorted, maxPoints);
  return sampled.map(({ t, ex }) => ({ t, ex }));
}

function computeChanges(history) {
  if (!Array.isArray(history) || history.length < 2) {
    return { change24hPct: null, change7dPct: null };
  }
  const first = history[0];
  const latest = history[history.length - 1];
  const latestMs = Date.parse(latest.t);
  const firstMs = Date.parse(first.t);

  const change7dPct =
    first.ex > 0 ? round1(((latest.ex - first.ex) / first.ex) * 100) : null;

  let ref24h = first;
  if (Number.isFinite(latestMs) && Number.isFinite(firstMs) && latestMs - firstMs >= ONE_DAY_MS) {
    const targetMs = latestMs - ONE_DAY_MS;
    let bestDiff = Infinity;
    for (let i = 0; i < history.length - 1; i++) {
      const candidate = history[i];
      const ms = Date.parse(candidate.t);
      if (!Number.isFinite(ms)) continue;
      const diff = Math.abs(ms - targetMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        ref24h = candidate;
      }
    }
  }
  const change24hPct =
    ref24h && ref24h.ex > 0 ? round1(((latest.ex - ref24h.ex) / ref24h.ex) * 100) : null;

  return { change24hPct, change7dPct };
}

function computeRateHistory(divHistory, chaosHistory) {
  const exPerDiv = Array.isArray(divHistory)
    ? divHistory
        .filter((p) => p && typeof p.t === 'string' && Number.isFinite(p.ex) && p.ex > 0)
        .map((p) => ({ t: p.t, v: p.ex }))
    : [];

  const chaosParsed = Array.isArray(chaosHistory)
    ? chaosHistory
        .map((p) => ({ ms: Date.parse(p?.t ?? ''), ex: Number(p?.ex) }))
        .filter((p) => Number.isFinite(p.ms) && Number.isFinite(p.ex) && p.ex > 0)
    : [];

  const chaosPerDiv = [];
  if (chaosParsed.length > 0) {
    for (const dp of exPerDiv) {
      const divMs = Date.parse(dp.t);
      if (!Number.isFinite(divMs)) continue;
      let nearest = null;
      let bestDiff = Infinity;
      for (const cp of chaosParsed) {
        const diff = Math.abs(cp.ms - divMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          nearest = cp;
        }
      }
      if (nearest && bestDiff <= MAX_PAIR_DIFF_MS && nearest.ex > 0) {
        const ratio = round1(dp.v / nearest.ex);
        if (ratio !== null && ratio > 0) {
          chaosPerDiv.push({ t: dp.t, v: ratio });
        }
      }
    }
  }

  return { exPerDiv, chaosPerDiv };
}

async function fetchScoutCategory(league, category) {
  const upstreamUrl = new URL(
    `https://api.poe2scout.com/poe2/Leagues/${encodeURIComponent(league)}/Currencies/ByCategory`
  );
  upstreamUrl.searchParams.set('category', category);
  upstreamUrl.searchParams.set('page', '1');
  upstreamUrl.searchParams.set('perPage', '250');
  upstreamUrl.searchParams.set('referenceCurrency', 'exalted');

  const res = await fetch(upstreamUrl.toString(), {
    headers: {
      accept: 'application/json',
      'user-agent': 'exilemcp.com-live-prices/1.0 (+https://exilemcp.com)',
    },
    signal: AbortSignal.timeout(LIVE_PRICES_TIMEOUT_MS),
    cf: { cacheTtl: LIVE_PRICES_TTL_SECONDS, cacheEverything: true },
  });

  if (!res.ok) {
    throw new Error(`poe2scout ${category} HTTP ${res.status}`);
  }

  const raw = await res.json();
  const list = Array.isArray(raw)
    ? raw
    : Array.isArray(raw?.Items)
      ? raw.Items
      : Array.isArray(raw?.items)
        ? raw.items
        : [];

  const map = new Map();
  for (const row of list) {
    if (!row || typeof row !== 'object') continue;
    const name = String(row.Text ?? row.text ?? row.Name ?? row.name ?? '').trim();
    const priceEx = Number(row.CurrentPrice ?? row.currentPrice ?? row.Price ?? row.price);
    if (name && Number.isFinite(priceEx) && priceEx > 0) {
      const priceLogs = Array.isArray(row.PriceLogs)
        ? row.PriceLogs
        : Array.isArray(row.priceLogs)
          ? row.priceLogs
          : [];
      map.set(name, { priceEx, priceLogs });
    }
  }
  return map;
}

async function readStaticLivePrices(env, origin) {
  try {
    const assetReq = new Request(new URL('/data/live-prices.json', origin).toString(), {
      method: 'GET',
      headers: { accept: 'application/json' },
    });
    const res = await env.ASSETS.fetch(assetReq);
    if (!res || !res.ok) return null;
    const data = await res.json();
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null;
  }
}

async function handleLivePrices(request, env, ctx, url) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return env.ASSETS.fetch(request);
  }

  const league = url.searchParams.get('league') || DEFAULT_LEAGUE;
  if (!ALLOWED_LEAGUES.has(league)) {
    return new Response(
      JSON.stringify({ error: 'Unsupported league', allowed: [...ALLOWED_LEAGUES] }),
      {
        status: 400,
        headers: { 'content-type': 'application/json; charset=utf-8' },
      }
    );
  }

  const cache = caches.default;
  const cacheKey = new Request(
    `https://exilemcp.com/data/live-prices.json?league=${encodeURIComponent(league)}`
  );
  const cached = await cache.match(cacheKey);
  if (cached) {
    return request.method === 'HEAD'
      ? new Response(null, { status: cached.status, headers: cached.headers })
      : cached;
  }

  const categories = Object.keys(LIVE_PRICE_ALLOWLIST);
  const results = await Promise.allSettled(
    categories.map((category) => fetchScoutCategory(league, category))
  );

  const liveByName = new Map();
  let liveCategoryCount = 0;
  for (const result of results) {
    if (result.status === 'fulfilled' && result.value.size > 0) {
      liveCategoryCount++;
      for (const [name, entry] of result.value.entries()) {
        liveByName.set(name, entry);
      }
    }
  }

  const divEntry = liveByName.get('Divine Orb');
  const divLive = divEntry?.priceEx;
  const isDefaultLeague = league === DEFAULT_LEAGUE;

  if (liveCategoryCount === 0 || !(typeof divLive === 'number' && divLive > 0)) {
    if (isDefaultLeague) {
      const assetReq = new Request(new URL('/data/live-prices.json', url.origin).toString(), {
        method: 'GET',
        headers: { accept: 'application/json' },
      });
      const fallback = await env.ASSETS.fetch(assetReq);
      if (fallback && fallback.ok) {
        const res = new Response(request.method === 'HEAD' ? null : fallback.body, {
          status: fallback.status,
          headers: new Headers(fallback.headers),
        });
        res.headers.set('content-type', 'application/json; charset=utf-8');
        res.headers.set('cache-control', 'public, max-age=60, s-maxage=120, stale-while-revalidate=600');
        res.headers.set('x-exilemcp-league', league);
        res.headers.set('x-exilemcp-source', 'static-fallback');
        return res;
      }
    }

    return new Response(
      JSON.stringify({ error: 'Upstream poe2scout live prices unavailable', league }),
      {
        status: 502,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'public, max-age=30',
        },
      }
    );
  }

  const isPartial = liveCategoryCount < categories.length;
  const staticFallback = isDefaultLeague ? await readStaticLivePrices(env, url.origin) : null;
  const staticPrices =
    staticFallback && staticFallback.prices && typeof staticFallback.prices === 'object'
      ? staticFallback.prices
      : {};

  const exPerDiv = roundPrice(divLive);
  const prices = {};
  for (const [category, names] of Object.entries(LIVE_PRICE_ALLOWLIST)) {
    for (const name of names) {
      const liveEntry = liveByName.get(name);
      let rawEx = liveEntry?.priceEx;
      const fallbackEntry = isDefaultLeague ? staticPrices[name] : null;
      if (!(typeof rawEx === 'number' && rawEx > 0) && isDefaultLeague) {
        const fallbackEx =
          fallbackEntry && typeof fallbackEntry === 'object'
            ? Number(fallbackEntry.ex)
            : Number(fallbackEntry);
        if (Number.isFinite(fallbackEx) && fallbackEx > 0) {
          rawEx = fallbackEx;
        }
      }
      if (!(typeof rawEx === 'number' && rawEx > 0)) continue;
      const ex = name === 'Exalted Orb' ? 1 : roundPrice(rawEx);
      const div = name === 'Divine Orb' ? 1 : roundPrice(ex / exPerDiv);

      let history = liveEntry
        ? normalizePriceLogs(liveEntry.priceLogs, {
            forceValue: name === 'Exalted Orb' ? 1 : null,
          })
        : [];
      if (history.length === 0 && Array.isArray(fallbackEntry?.history)) {
        history = normalizePriceLogs(fallbackEntry.history, {
          forceValue: name === 'Exalted Orb' ? 1 : null,
        });
      }
      const { change24hPct, change7dPct } = computeChanges(history);

      prices[name] = { ex, div, category, change24hPct, change7dPct, history };
    }
  }

  let rateHistory = computeRateHistory(
    prices['Divine Orb']?.history,
    prices['Chaos Orb']?.history
  );
  if (
    rateHistory.exPerDiv.length === 0 &&
    staticFallback?.rateHistory &&
    typeof staticFallback.rateHistory === 'object'
  ) {
    rateHistory = {
      exPerDiv: Array.isArray(staticFallback.rateHistory.exPerDiv)
        ? staticFallback.rateHistory.exPerDiv
        : [],
      chaosPerDiv: Array.isArray(staticFallback.rateHistory.chaosPerDiv)
        ? staticFallback.rateHistory.chaosPerDiv
        : [],
    };
  }

  const generatedAt = new Date().toISOString();
  const source = isPartial ? 'poe2scout-partial' : 'poe2scout';
  const payload = {
    generatedAt,
    league,
    patch: LIVE_PRICES_PATCH,
    source,
    catalogFetchedAt:
      staticFallback && typeof staticFallback.catalogFetchedAt === 'string'
        ? staticFallback.catalogFetchedAt
        : null,
    exPerDiv,
    rateHistory,
    prices,
  };

  const sMaxAge = isPartial ? LIVE_PRICES_PARTIAL_TTL_SECONDS : LIVE_PRICES_TTL_SECONDS;
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': `public, max-age=300, s-maxage=${sMaxAge}, stale-while-revalidate=3600`,
    'x-exilemcp-league': league,
    'x-exilemcp-source': source,
    'x-exilemcp-fetched-at': generatedAt,
  };

  const response = new Response(JSON.stringify(payload, null, 2) + '\n', {
    status: 200,
    headers,
  });

  ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return request.method === 'HEAD'
    ? new Response(null, { status: 200, headers })
    : response;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.hostname === 'www.exilemcp.com') {
      return Response.redirect(`https://exilemcp.com${url.pathname}${url.search}`, 301);
    }

    // Upgrade Cloudflare's default 307 redirect on *.html to a permanent 301
    // matching sitemap-0.xml and canonical URLs (skip 404 & verification files).
    if (
      url.pathname.endsWith('.html') &&
      !/\/(404|google[a-z0-9_-]*)\.html$/i.test(url.pathname)
    ) {
      const targetPath =
        url.pathname === '/index.html'
          ? '/'
          : url.pathname.endsWith('/index.html')
            ? url.pathname.slice(0, -'index.html'.length)
            : url.pathname.slice(0, -'.html'.length);
      return Response.redirect(`https://exilemcp.com${targetPath}${url.search}`, 301);
    }

    if (url.pathname === '/mcp' || url.pathname === '/mcp/') {
      return handleMcpRequest(request, {
        ctx,
        getLivePrices: async (league = DEFAULT_LEAGUE) => {
          const targetLeague = ALLOWED_LEAGUES.has(league) ? league : DEFAULT_LEAGUE;
          const priceUrl = new URL(`/data/live-prices.json?league=${encodeURIComponent(targetLeague)}`, url.origin);
          const priceReq = new Request(priceUrl.toString(), {
            method: 'GET',
            headers: { accept: 'application/json' },
          });
          const res = await handleLivePrices(priceReq, env, ctx, priceUrl);
          if (!res || !res.ok) return null;
          return res.json();
        },
      });
    }

    if (url.pathname === '/data/live-prices.json') {
      return handleLivePrices(request, env, ctx, url);
    }

    if (url.pathname === '/api/castles') {
      const league = url.searchParams.get('league') || DEFAULT_LEAGUE;
      if (!ALLOWED_LEAGUES.has(league)) {
        return new Response(
          JSON.stringify({ error: 'Unsupported league', allowed: [...ALLOWED_LEAGUES] }),
          {
            status: 400,
            headers: { 'content-type': 'application/json; charset=utf-8' },
          }
        );
      }

      const cache = caches.default;
      const cacheKey = new Request(`https://exilemcp.com/api/castles?league=${encodeURIComponent(league)}`);
      const cached = await cache.match(cacheKey);
      if (cached) {
        return cached;
      }

      const upstreamUrl = `https://web.poecdn.com/api/endgame-castles/${encodeURIComponent(league)}`;
      const upstream = await fetch(upstreamUrl, {
        headers: {
          'user-agent': 'exilemcp.com-war-map (+https://exilemcp.com/war/)',
          accept: 'application/json',
        },
        cf: { cacheTtl: 60, cacheEverything: true },
      });

      if (!upstream.ok) {
        return new Response(
          JSON.stringify({ error: `Upstream GGG CDN returned HTTP ${upstream.status}`, league }),
          {
            status: upstream.status === 404 ? 404 : 502,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'public, max-age=30',
            },
          }
        );
      }

      const body = await upstream.text();
      const response = new Response(body, {
        status: 200,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'public, max-age=60, s-maxage=60, stale-while-revalidate=300',
          'x-exilemcp-league': league,
          'x-exilemcp-fetched-at': new Date().toISOString(),
        },
      });

      ctx.waitUntil(cache.put(cacheKey, response.clone()));
      return response;
    }

    return env.ASSETS.fetch(request);
  },
};
