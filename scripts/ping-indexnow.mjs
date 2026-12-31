#!/usr/bin/env node
/**
 * Post-deploy IndexNow notifier for exilemcp.com.
 *
 * Discovers the 32-hex IndexNow verification key file in website/public/*.txt,
 * parses URLs from website/dist/sitemap.xml (falling back to sitemap-0.xml),
 * prioritizes key pages (homepage, tools, /prices/, /blog/*, recently modified),
 * and POSTs up to --max URLs (default 100) to https://api.indexnow.org/indexnow.
 *
 * Usage:
 *   node scripts/ping-indexnow.mjs
 *   node scripts/ping-indexnow.mjs --dry-run
 *   node scripts/ping-indexnow.mjs --allow-fail
 *   node scripts/ping-indexnow.mjs --sitemap website/dist/sitemap-0.xml --max 100
 *   node scripts/ping-indexnow.mjs --urls https://exilemcp.com/,https://exilemcp.com/blog/
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoDir = path.resolve(__dirname, '..');

const DEFAULT_HOST = 'exilemcp.com';
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow';
const DEFAULT_MAX = 100;

const TOOL_PATHS = new Set([
  '/anoint/',
  '/armour/',
  '/bench/',
  '/check/',
  '/craft/',
  '/filter/',
  '/regex/',
  '/spectres/',
  '/spirit/',
  '/war/',
]);

function parseArgs(argv) {
  const opts = {
    host: DEFAULT_HOST,
    publicDir: path.join(repoDir, 'website', 'public'),
    sitemap: null,
    urls: [],
    max: DEFAULT_MAX,
    dryRun: false,
    allowFail: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--allow-fail') {
      opts.allowFail = true;
    } else if (arg === '--max' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) opts.max = Math.min(n, 10_000);
    } else if (arg.startsWith('--max=')) {
      const n = Number.parseInt(arg.slice('--max='.length), 10);
      if (Number.isFinite(n) && n > 0) opts.max = Math.min(n, 10_000);
    } else if (arg === '--sitemap' && argv[i + 1]) {
      opts.sitemap = path.resolve(process.cwd(), argv[++i]);
    } else if (arg.startsWith('--sitemap=')) {
      opts.sitemap = path.resolve(process.cwd(), arg.slice('--sitemap='.length));
    } else if (arg === '--host' && argv[i + 1]) {
      opts.host = argv[++i].trim();
    } else if (arg.startsWith('--host=')) {
      opts.host = arg.slice('--host='.length).trim();
    } else if ((arg === '--urls' || arg === '--url') && argv[i + 1]) {
      const raw = argv[++i];
      for (const u of raw.split(',')) {
        const trimmed = u.trim();
        if (trimmed) opts.urls.push(trimmed);
      }
    } else if (arg.startsWith('--urls=')) {
      for (const u of arg.slice('--urls='.length).split(',')) {
        const trimmed = u.trim();
        if (trimmed) opts.urls.push(trimmed);
      }
    } else if (arg.startsWith('--url=')) {
      const trimmed = arg.slice('--url='.length).trim();
      if (trimmed) opts.urls.push(trimmed);
    }
  }

  return opts;
}

function decodeXmlEntities(text) {
  return String(text)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function discoverKey(publicDir) {
  if (!fs.existsSync(publicDir)) {
    throw new Error(`Public directory not found: ${publicDir}`);
  }
  const entries = fs.readdirSync(publicDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    if (!/^[a-f0-9]{32}\.txt$/i.test(entry.name)) continue;
    const stem = entry.name.slice(0, -4);
    const fullPath = path.join(publicDir, entry.name);
    const content = fs.readFileSync(fullPath, 'utf8').trim();
    if (content === stem || /^[a-f0-9]{32}$/i.test(content)) {
      return { key: content, keyFile: entry.name };
    }
  }
  throw new Error(`No 32-hex IndexNow key file found in ${publicDir}`);
}

function resolveSitemapPath(explicitPath) {
  if (explicitPath) return explicitPath;
  const distDir = path.join(repoDir, 'website', 'dist');
  const candidates = [
    path.join(distDir, 'sitemap.xml'),
    path.join(distDir, 'sitemap-0.xml'),
  ];
  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return candidates[0];
}

function parseSitemapEntries(xml) {
  const seen = new Set();
  const entries = [];
  const urlBlockRe = /<url\b[^>]*>([\s\S]*?)<\/url>/gi;
  let match;
  while ((match = urlBlockRe.exec(xml)) !== null) {
    const block = match[1];
    const locMatch = block.match(/<loc\b[^>]*>([\s\S]*?)<\/loc>/i);
    if (!locMatch) continue;
    const loc = decodeXmlEntities(locMatch[1].trim());
    if (!loc || seen.has(loc)) continue;
    seen.add(loc);
    const lastmodMatch = block.match(/<lastmod\b[^>]*>([\s\S]*?)<\/lastmod>/i);
    const lastmod = lastmodMatch ? lastmodMatch[1].trim() : '';
    entries.push({ loc, lastmod });
  }
  // Fallback if XML only contains bare <loc> tags
  if (entries.length === 0) {
    const locRe = /<loc\b[^>]*>([\s\S]*?)<\/loc>/gi;
    while ((match = locRe.exec(xml)) !== null) {
      const loc = decodeXmlEntities(match[1].trim());
      if (!loc || seen.has(loc)) continue;
      seen.add(loc);
      entries.push({ loc, lastmod: '' });
    }
  }
  return entries;
}

function priorityBucket(urlStr) {
  let pathname = '/';
  try {
    pathname = new URL(urlStr).pathname;
  } catch {
    return 9;
  }
  if (pathname === '/') return 0;
  if (TOOL_PATHS.has(pathname) || TOOL_PATHS.has(`${pathname}/`)) return 1;
  if (pathname === '/prices' || pathname.startsWith('/prices/')) return 2;
  if (pathname === '/blog' || pathname.startsWith('/blog/')) return 3;
  return 4;
}

function selectUrls(entries, host, max) {
  const filtered = entries.filter((entry) => {
    try {
      const parsed = new URL(entry.loc);
      return parsed.hostname === host;
    } catch {
      return false;
    }
  });

  filtered.sort((a, b) => {
    const ba = priorityBucket(a.loc);
    const bb = priorityBucket(b.loc);
    if (ba !== bb) return ba - bb;
    if (a.lastmod !== b.lastmod) {
      return (b.lastmod || '').localeCompare(a.lastmod || '');
    }
    return a.loc.localeCompare(b.loc);
  });

  return filtered.slice(0, max).map((e) => e.loc);
}

function failOrWarn(message, allowFail) {
  if (allowFail) {
    console.warn(`[ping-indexnow] WARNING: ${message}`);
    process.exit(0);
  }
  console.error(`[ping-indexnow] ERROR: ${message}`);
  process.exit(1);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  let keyInfo;
  try {
    keyInfo = discoverKey(opts.publicDir);
  } catch (err) {
    failOrWarn(err.message, opts.allowFail);
  }

  let urlList = [];
  let sourceLabel = '';

  if (opts.urls.length > 0) {
    const seen = new Set();
    const entries = [];
    for (const u of opts.urls) {
      if (seen.has(u)) continue;
      seen.add(u);
      entries.push({ loc: u, lastmod: '' });
    }
    urlList = selectUrls(entries, opts.host, opts.max);
    sourceLabel = '--urls';
  } else {
    const sitemapPath = resolveSitemapPath(opts.sitemap);
    if (!fs.existsSync(sitemapPath)) {
      failOrWarn(`Sitemap not found: ${sitemapPath}`, opts.allowFail);
    }
    const xml = fs.readFileSync(sitemapPath, 'utf8');
    const entries = parseSitemapEntries(xml);
    urlList = selectUrls(entries, opts.host, opts.max);
    sourceLabel = path.relative(repoDir, sitemapPath).split(path.sep).join('/');
  }

  if (urlList.length === 0) {
    failOrWarn(`No valid URLs for host ${opts.host} found from ${sourceLabel}`, opts.allowFail);
  }

  const payload = {
    host: opts.host,
    key: keyInfo.key,
    keyLocation: `https://${opts.host}/${keyInfo.keyFile}`,
    urlList,
  };

  if (opts.dryRun) {
    console.log(
      `[ping-indexnow] dry-run: ${urlList.length} URLs from ${sourceLabel} -> ${INDEXNOW_ENDPOINT}`
    );
    console.log(`[ping-indexnow] host=${payload.host} keyLocation=${payload.keyLocation}`);
    console.log('[ping-indexnow] sample URLs:');
    for (const u of urlList.slice(0, 15)) {
      console.log(`  - ${u}`);
    }
    if (urlList.length > 15) {
      console.log(`  ... (+${urlList.length - 15} more)`);
    }
    return;
  }

  try {
    const res = await fetch(INDEXNOW_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'User-Agent': 'exile-mcp-indexnow/1.0',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    });

    if (res.status === 200 || res.status === 202) {
      console.log(
        `[ping-indexnow] submitted ${urlList.length} URLs from ${sourceLabel} (HTTP ${res.status})`
      );
      return;
    }

    const body = (await res.text()).slice(0, 300).replace(/\s+/g, ' ').trim();
    failOrWarn(
      `IndexNow returned HTTP ${res.status}${body ? `: ${body}` : ''}`,
      opts.allowFail
    );
  } catch (err) {
    failOrWarn(`IndexNow request failed: ${err?.message || String(err)}`, opts.allowFail);
  }
}

main();
