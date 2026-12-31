const ALLOWED_LEAGUES = new Set([
  'Conquerors of Wraeclast',
  'HC Conquerors of Wraeclast',
  'SSF Conquerors of Wraeclast',
  'HC SSF Conquerors of Wraeclast',
]);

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

    if (url.pathname === '/api/castles') {
      const league = url.searchParams.get('league') || 'Conquerors of Wraeclast';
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
