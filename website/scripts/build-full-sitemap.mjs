#!/usr/bin/env node
/**
 * Build complete, canonical-verified sitemap-0.xml and sitemap-index.xml
 * by scanning every built HTML page under website/dist/.
 *
 * Runs right after `astro build && node scripts/enhance-static-seo.mjs`
 * so Astro routes, generated SEO hubs, static public/ manuals, and any
 * post-build canonical/JSON-LD updates are all represented accurately.
 *
 * Usage:
 *   node scripts/build-full-sitemap.mjs
 *   node scripts/build-full-sitemap.mjs --dry-run
 *   node scripts/build-full-sitemap.mjs --dist path/to/dist --site-url https://exilemcp.com
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const websiteDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(websiteDir, '..');

const TOOL_SLUGS = new Set([
  'anoint',
  'armour',
  'bench',
  'check',
  'craft',
  'filter',
  'regex',
  'spectres',
  'spirit',
  'war',
]);

const SECTION_HUBS = new Set(['farming', 'crafting', 'builds', 'docs', 'blog']);

const SEO_HUB_PREFIXES = [
  '/anoint/emotion/',
  '/crafting/mod-pools/',
  '/spectres/spirit/',
];

function parseArgs(argv) {
  const opts = {
    distDir: path.join(websiteDir, 'dist'),
    siteUrl: (process.env.SITE_URL || 'https://exilemcp.com').replace(/\/+$/, ''),
    dryRun: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--dist' && argv[i + 1]) {
      opts.distDir = path.resolve(process.cwd(), argv[++i]);
    } else if (arg.startsWith('--dist=')) {
      opts.distDir = path.resolve(process.cwd(), arg.slice('--dist='.length));
    } else if (arg === '--site-url' && argv[i + 1]) {
      opts.siteUrl = argv[++i].replace(/\/+$/, '');
    } else if (arg.startsWith('--site-url=')) {
      opts.siteUrl = arg.slice('--site-url='.length).replace(/\/+$/, '');
    }
  }
  return opts;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeHtmlAttr(str) {
  return String(str)
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function walkHtml(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkHtml(full));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      out.push(full);
    }
  }
  return out;
}

function toUrlPath(relPosix) {
  if (relPosix === 'index.html') return '/';
  if (relPosix.endsWith('/index.html')) {
    return `/${relPosix.slice(0, -'index.html'.length)}`;
  }
  if (relPosix.endsWith('.html')) {
    return `/${relPosix.slice(0, -'.html'.length)}`;
  }
  return `/${relPosix}`;
}

function hasNoindex(html) {
  const head = html.split(/<\/head>/i)[0] || html;
  const metaRe = /<meta\b[^>]*>/gi;
  for (const m of head.matchAll(metaRe)) {
    const tag = m[0];
    if (!/\bname\s*=\s*["'](?:robots|googlebot|bingbot)["']/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (content && /\bnoindex\b/i.test(content[1] ?? content[2] ?? '')) {
      return true;
    }
  }
  return false;
}

function extractCanonical(html) {
  const head = html.split(/<\/head>/i)[0] || html;
  const linkRe = /<link\b[^>]*>/gi;
  for (const m of head.matchAll(linkRe)) {
    const tag = m[0];
    if (!/\brel\s*=\s*["']canonical["']/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (href) {
      return decodeHtmlAttr((href[1] ?? href[2] ?? '').trim());
    }
  }
  return null;
}

function normalizeIsoDate(raw) {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{4}-\d{2}-\d{2})/);
  if (!match) return null;
  const dateStr = match[1];
  const parsed = Date.parse(`${dateStr}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  return dateStr;
}

function collectDatesFromJsonLdObject(node, dates) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectDatesFromJsonLdObject(item, dates);
    return;
  }
  if (typeof node.dateModified === 'string') {
    const d = normalizeIsoDate(node.dateModified);
    if (d) dates.push(d);
  }
  if (typeof node.datePublished === 'string') {
    const d = normalizeIsoDate(node.datePublished);
    if (d) dates.push(d);
  }
  if (node['@graph']) collectDatesFromJsonLdObject(node['@graph'], dates);
}

function extractJsonLdDateModified(html) {
  const dates = [];
  const scriptRe = /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(scriptRe)) {
    const raw = m[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      collectDatesFromJsonLdObject(parsed, dates);
    } catch {
      const dm = raw.match(/"dateModified"\s*:\s*"(\d{4}-\d{2}-\d{2})/i);
      if (dm) dates.push(dm[1]);
    }
  }
  if (!dates.length) return null;
  dates.sort();
  return dates[dates.length - 1];
}

/**
 * Build a map of repo-relative file path -> most recent git commit YYYY-MM-DD
 * using a single fast git log pass (gracefully returns empty map if git is unavailable).
 */
function buildGitDateMap() {
  const map = new Map();
  try {
    const out = execFileSync(
      'git',
      ['log', '--format=COMMIT:%cI', '--name-only', '--', 'website/public', 'website/src', 'docs'],
      { cwd: repoDir, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }
    );
    let currentDate = null;
    for (const line of out.split(/\r?\n/)) {
      if (!line) continue;
      if (line.startsWith('COMMIT:')) {
        currentDate = normalizeIsoDate(line.slice('COMMIT:'.length));
        continue;
      }
      if (currentDate && !map.has(line)) {
        map.set(line, currentDate);
      }
    }
  } catch {
    // Non-git environment or shallow failure; fall back to mtime.
  }
  return map;
}

function lookupGitDate(relPosix, gitDates) {
  const candidates = [`website/public/${relPosix}`];
  if (relPosix === 'index.html') {
    candidates.push('website/src/pages/index.astro');
  } else if (relPosix.endsWith('/index.html')) {
    const dir = relPosix.slice(0, -'/index.html'.length);
    candidates.push(`website/src/pages/${dir}/index.astro`);
    candidates.push(`website/public/${dir}.html`);
    if (dir.startsWith('docs/')) {
      const slug = dir.slice('docs/'.length);
      candidates.push(`docs/${slug.toUpperCase()}.md`);
      candidates.push(`docs/${slug}.md`);
    }
  } else if (relPosix.endsWith('.html')) {
    const stem = relPosix.slice(0, -'.html'.length);
    candidates.push(`website/src/pages/${stem}.astro`);
  }

  for (const cand of candidates) {
    const date = gitDates.get(cand);
    if (date) return date;
  }
  return null;
}

function classifyUrl(pathname) {
  if (pathname === '/') {
    return { tier: 'home', priority: '1.0', changefreq: 'daily' };
  }
  const segments = pathname.split('/').filter(Boolean);
  if (segments.length === 1 && TOOL_SLUGS.has(segments[0])) {
    return {
      tier: 'tool',
      priority: '0.9',
      changefreq: segments[0] === 'war' ? 'daily' : 'weekly',
    };
  }
  if (segments.length === 1 && SECTION_HUBS.has(segments[0])) {
    return { tier: 'hub', priority: '0.9', changefreq: 'weekly' };
  }
  if (SEO_HUB_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
    return { tier: 'seo-hub', priority: '0.7', changefreq: 'monthly' };
  }
  if (segments[0] === 'docs') {
    return { tier: 'manual', priority: '0.8', changefreq: 'monthly' };
  }
  if (
    segments[0] === 'farming' ||
    segments[0] === 'crafting' ||
    segments[0] === 'builds' ||
    segments[0] === 'blog'
  ) {
    return { tier: 'manual', priority: '0.8', changefreq: 'weekly' };
  }
  return { tier: 'other', priority: '0.7', changefreq: 'weekly' };
}

function buildUrlsetXml(entries) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const entry of entries) {
    lines.push('  <url>');
    lines.push(`    <loc>${escapeXml(entry.loc)}</loc>`);
    if (entry.lastmod) {
      lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
    }
    lines.push(`    <changefreq>${entry.changefreq}</changefreq>`);
    lines.push(`    <priority>${entry.priority}</priority>`);
    lines.push('  </url>');
  }
  lines.push('</urlset>');
  return `${lines.join('\n')}\n`;
}

function buildSitemapIndexXml(siteUrl, latestLastmod) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    '  <sitemap>',
    `    <loc>${escapeXml(`${siteUrl}/sitemap-0.xml`)}</loc>`,
  ];
  if (latestLastmod) {
    lines.push(`    <lastmod>${escapeXml(latestLastmod)}</lastmod>`);
  }
  lines.push('  </sitemap>');
  lines.push('</sitemapindex>');
  return `${lines.join('\n')}\n`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.distDir)) {
    console.error(`[build-full-sitemap] dist directory not found: ${opts.distDir}`);
    process.exit(1);
  }

  const origin = new URL(opts.siteUrl).origin;
  const gitDates = buildGitDateMap();
  const files = walkHtml(opts.distDir).sort();

  const byUrl = new Map();
  let skippedErrorOrVerify = 0;
  let skippedNoindex = 0;
  let canonicalWarnings = 0;
  const lastmodSources = { jsonld: 0, git: 0, mtime: 0 };

  for (const file of files) {
    const baseName = path.basename(file);
    if (/^(404|google[a-z0-9_-]*)\.html$/i.test(baseName)) {
      skippedErrorOrVerify++;
      continue;
    }

    const html = fs.readFileSync(file, 'utf8');
    if (hasNoindex(html)) {
      skippedNoindex++;
      continue;
    }

    const relPosix = path.relative(opts.distDir, file).split(path.sep).join('/');
    const fallbackUrl = `${opts.siteUrl}${toUrlPath(relPosix)}`;
    const canonical = extractCanonical(html);

    let loc = fallbackUrl;
    if (canonical) {
      try {
        const parsed = new URL(canonical, opts.siteUrl);
        if (parsed.origin === origin) {
          loc = `${opts.siteUrl}${parsed.pathname}`;
        } else {
          canonicalWarnings++;
          console.warn(`[build-full-sitemap] cross-origin canonical skipped on ${relPosix}: ${canonical}`);
          continue;
        }
      } catch {
        canonicalWarnings++;
        console.warn(`[build-full-sitemap] invalid canonical on ${relPosix}: ${canonical}`);
      }
    } else {
      canonicalWarnings++;
      console.warn(`[build-full-sitemap] missing canonical on ${relPosix}, using ${fallbackUrl}`);
    }

    const jsonLdDate = extractJsonLdDateModified(html);
    let lastmod;
    let source;
    if (jsonLdDate) {
      lastmod = jsonLdDate;
      source = 'jsonld';
    } else {
      const gitDate = lookupGitDate(relPosix, gitDates);
      if (gitDate) {
        lastmod = gitDate;
        source = 'git';
      } else {
        lastmod = fs.statSync(file).mtime.toISOString().slice(0, 10);
        source = 'mtime';
      }
    }

    const pathname = new URL(loc).pathname;
    const { tier, priority, changefreq } = classifyUrl(pathname);
    const candidate = { loc, lastmod, priority, changefreq, tier, source };

    const existing = byUrl.get(loc);
    if (!existing) {
      byUrl.set(loc, candidate);
      lastmodSources[source]++;
    } else if (Number(candidate.priority) > Number(existing.priority)) {
      lastmodSources[existing.source]--;
      byUrl.set(loc, candidate);
      lastmodSources[source]++;
    }
  }

  const entries = [...byUrl.values()].sort((a, b) => {
    const pDiff = Number(b.priority) - Number(a.priority);
    if (pDiff !== 0) return pDiff;
    return a.loc.localeCompare(b.loc);
  });

  if (entries.length === 0) {
    console.error('[build-full-sitemap] no indexable URLs found.');
    process.exit(1);
  }

  const latestLastmod = entries.reduce((max, e) => (e.lastmod > max ? e.lastmod : max), entries[0].lastmod);
  const urlsetXml = buildUrlsetXml(entries);
  const indexXml = buildSitemapIndexXml(opts.siteUrl, latestLastmod);

  if (entries.length > 50000 || Buffer.byteLength(urlsetXml, 'utf8') > 50 * 1024 * 1024) {
    console.warn('[build-full-sitemap] WARNING: sitemap exceeds single-file 50k URL / 50MB protocol limit.');
  }

  const tierCounts = {};
  for (const e of entries) {
    tierCounts[e.tier] = (tierCounts[e.tier] || 0) + 1;
  }

  if (!opts.dryRun) {
    fs.writeFileSync(path.join(opts.distDir, 'sitemap-0.xml'), urlsetXml, 'utf8');
    fs.writeFileSync(path.join(opts.distDir, 'sitemap-index.xml'), indexXml, 'utf8');
  }

  const mode = opts.dryRun ? 'dry-run' : 'wrote';
  console.log(
    `[build-full-sitemap] ${mode} ${entries.length} URLs ` +
      `(bytes=${Buffer.byteLength(urlsetXml, 'utf8')}, latest=${latestLastmod}, ` +
      `tiers=${JSON.stringify(tierCounts)}, ` +
      `lastmodSrc=${JSON.stringify(lastmodSources)}, ` +
      `skippedErrorVerify=${skippedErrorOrVerify}, skippedNoindex=${skippedNoindex}, ` +
      `canonicalWarn=${canonicalWarnings})`
  );

  if (opts.dryRun) {
    console.log('[build-full-sitemap] sample entries:');
    for (const e of entries.slice(0, 8)) {
      console.log(`  ${e.priority} ${e.changefreq.padEnd(7)} ${e.lastmod} (${e.source}) ${e.loc}`);
    }
  }
}

main();
