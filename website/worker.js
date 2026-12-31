import { handleMcpRequest } from './mcp-handler.js';

const DEFAULT_LEAGUE = 'Conquerors of Wraeclast';
const LIVE_PRICES_PATCH = '1.0.1';
const LIVE_PRICES_TTL_SECONDS = 900; // 15 minutes at Cloudflare Edge
const LIVE_PRICES_PARTIAL_TTL_SECONDS = 300; // 5 minutes if a category missed
const LIVE_PRICES_TIMEOUT_MS = 4500;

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
      map.set(name, priceEx);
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
      for (const [name, priceEx] of result.value.entries()) {
        liveByName.set(name, priceEx);
      }
    }
  }

  const divLive = liveByName.get('Divine Orb');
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
      let rawEx = liveByName.get(name);
      if (!(typeof rawEx === 'number' && rawEx > 0) && isDefaultLeague) {
        const fallbackEntry = staticPrices[name];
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
      prices[name] = { ex, div, category };
    }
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
