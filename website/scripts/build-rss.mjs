#!/usr/bin/env node
/**
 * Generate a valid RSS 2.0 feed (website/dist/rss.xml) from indexable
 * built HTML pages under blog/, crafting/, farming/, builds/, and prices/.
 *
 * Runs right after `node scripts/build-full-sitemap.mjs` (before `pagefind`).
 *
 * Usage:
 *   node scripts/build-rss.mjs
 *   node scripts/build-rss.mjs --dry-run
 *   node scripts/build-rss.mjs --dist path/to/dist --site-url https://exilemcp.com --limit 50
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const websiteDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(websiteDir, '..');

const SECTIONS = [
  { dir: 'blog', category: 'Blog' },
  { dir: 'crafting', category: 'Crafting' },
  { dir: 'farming', category: 'Farming' },
  { dir: 'builds', category: 'Builds' },
  { dir: 'prices', category: 'Prices' },
];

const DEFAULT_LIMIT = 50;

function parseArgs(argv) {
  const opts = {
    distDir: path.join(websiteDir, 'dist'),
    siteUrl: (process.env.SITE_URL || 'https://exilemcp.com').replace(/\/+$/, ''),
    limit: DEFAULT_LIMIT,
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
    } else if (arg === '--limit' && argv[i + 1]) {
      const n = Number.parseInt(argv[++i], 10);
      if (Number.isFinite(n) && n > 0) opts.limit = n;
    } else if (arg.startsWith('--limit=')) {
      const n = Number.parseInt(arg.slice('--limit='.length), 10);
      if (Number.isFinite(n) && n > 0) opts.limit = n;
    }
  }
  return opts;
}

function stripXmlControlChars(str) {
  // Remove characters illegal in XML 1.0 (keeping \t, \n, \r).
  return String(str).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
}

function escapeXml(str) {
  return stripXmlControlChars(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function decodeHtmlEntities(str) {
  return String(str)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : _;
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '\u2014')
    .replace(/&ndash;/gi, '\u2013')
    .replace(/&hellip;/gi, '\u2026')
    .replace(/&rsquo;/gi, '\u2019')
    .replace(/&lsquo;/gi, '\u2018')
    .replace(/&rdquo;/gi, '\u201D')
    .replace(/&ldquo;/gi, '\u201C')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function walkIndexHtml(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkIndexHtml(full));
    } else if (entry.isFile() && entry.name === 'index.html') {
      out.push(full);
    }
  }
  return out;
}

function hasNoindex(head) {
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

function extractTitle(head) {
  const m = head.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (!m) return null;
  const text = decodeHtmlEntities(m[1]).replace(/\s+/g, ' ').trim();
  return text || null;
}

function extractMetaDescription(head) {
  const metaRe = /<meta\b[^>]*>/gi;
  for (const m of head.matchAll(metaRe)) {
    const tag = m[0];
    if (!/\bname\s*=\s*["']description["']/i.test(tag)) continue;
    const content = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (content) {
      return decodeHtmlEntities(content[1] ?? content[2] ?? '').replace(/\s+/g, ' ').trim();
    }
  }
  return '';
}

function extractCanonical(head) {
  const linkRe = /<link\b[^>]*>/gi;
  for (const m of head.matchAll(linkRe)) {
    const tag = m[0];
    if (!/\brel\s*=\s*["']canonical["']/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (href) {
      return decodeHtmlEntities((href[1] ?? href[2] ?? '').trim());
    }
  }
  return null;
}

function parseDateValue(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isoCandidate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? `${trimmed}T00:00:00Z`
    : trimmed;
  const ms = Date.parse(isoCandidate);
  return Number.isFinite(ms) ? ms : null;
}

function collectJsonLdDates(node, modifiedDates, publishedDates) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) collectJsonLdDates(item, modifiedDates, publishedDates);
    return;
  }
  if (typeof node.dateModified === 'string') {
    const ms = parseDateValue(node.dateModified);
    if (ms !== null) modifiedDates.push(ms);
  }
  if (typeof node.datePublished === 'string') {
    const ms = parseDateValue(node.datePublished);
    if (ms !== null) publishedDates.push(ms);
  }
  if (node['@graph']) collectJsonLdDates(node['@graph'], modifiedDates, publishedDates);
}

function extractJsonLdDate(html) {
  const modifiedDates = [];
  const publishedDates = [];
  const scriptRe =
    /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const m of html.matchAll(scriptRe)) {
    const raw = m[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      collectJsonLdDates(parsed, modifiedDates, publishedDates);
    } catch {
      const dm = raw.match(/"dateModified"\s*:\s*"([^"]+)"/i);
      if (dm) {
        const ms = parseDateValue(dm[1]);
        if (ms !== null) modifiedDates.push(ms);
      }
      const dp = raw.match(/"datePublished"\s*:\s*"([^"]+)"/i);
      if (dp) {
        const ms = parseDateValue(dp[1]);
        if (ms !== null) publishedDates.push(ms);
      }
    }
  }
  if (modifiedDates.length) return Math.max(...modifiedDates);
  if (publishedDates.length) return Math.max(...publishedDates);
  return null;
}

function buildRssXml(opts, items, buildTimeMs) {
  const feedUrl = `${opts.siteUrl}/rss.xml`;
  const lastBuildDate = new Date(buildTimeMs).toUTCString();
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>exile-mcp PoE 2 Guides &amp; Meta Pulse</title>',
    `    <link>${escapeXml(`${opts.siteUrl}/`)}</link>`,
    '    <description>Path of Exile 2 (1.0.1) crafting manuals, Atlas farming guides, build analyses, and live meta pulse updates from exilemcp.com.</description>',
    '    <language>en-us</language>',
    `    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>`,
    `    <atom:link href="${escapeXml(feedUrl)}" rel="self" type="application/rss+xml" />`,
  ];

  for (const item of items) {
    lines.push('    <item>');
    lines.push(`      <title>${escapeXml(item.title)}</title>`);
    lines.push(`      <link>${escapeXml(item.link)}</link>`);
    lines.push(`      <guid isPermaLink="true">${escapeXml(item.link)}</guid>`);
    if (item.description) {
      lines.push(`      <description>${escapeXml(item.description)}</description>`);
    }
    if (item.category) {
      lines.push(`      <category>${escapeXml(item.category)}</category>`);
    }
    lines.push(`      <pubDate>${escapeXml(new Date(item.dateMs).toUTCString())}</pubDate>`);
    lines.push('    </item>');
  }

  lines.push('  </channel>');
  lines.push('</rss>');
  return `${lines.join('\n')}\n`;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.distDir)) {
    console.error(`[build-rss] dist directory not found: ${opts.distDir}`);
    process.exit(1);
  }

  const origin = new URL(opts.siteUrl).origin;
  const nowMs = Date.now();
  const byUrl = new Map();

  for (const section of SECTIONS) {
    const sectionDir = path.join(opts.distDir, section.dir);
    const files = walkIndexHtml(sectionDir).sort();
    for (const file of files) {
      const html = fs.readFileSync(file, 'utf8');
      const head = html.split(/<\/head>/i)[0] || html;
      if (hasNoindex(head)) continue;

      const title = extractTitle(head);
      if (!title) continue;

      const relPosix = path.relative(opts.distDir, file).split(path.sep).join('/');
      const fallbackUrl = `${opts.siteUrl}/${relPosix.replace(/index\.html$/, '')}`;
      const canonical = extractCanonical(head);

      let link = fallbackUrl;
      if (canonical) {
        try {
          const parsed = new URL(canonical, opts.siteUrl);
          if (parsed.origin !== origin) continue;
          link = `${opts.siteUrl}${parsed.pathname}`;
        } catch {
          link = fallbackUrl;
        }
      }

      if (byUrl.has(link)) continue;

      const description = extractMetaDescription(head);
      const dateMs = extractJsonLdDate(html) ?? nowMs;

      byUrl.set(link, {
        title,
        link,
        description,
        category: section.category,
        dateMs,
      });
    }
  }

  const items = [...byUrl.values()]
    .sort((a, b) => {
      if (b.dateMs !== a.dateMs) return b.dateMs - a.dateMs;
      return a.link.localeCompare(b.link);
    })
    .slice(0, opts.limit);

  const xml = buildRssXml(opts, items, nowMs);
  const outPath = path.join(opts.distDir, 'rss.xml');

  if (!opts.dryRun) {
    fs.writeFileSync(outPath, xml, 'utf8');
  }

  const relOut = path.relative(repoDir, outPath).split(path.sep).join('/') || 'website/dist/rss.xml';
  if (opts.dryRun) {
    console.log(`[build-rss] dry-run ${items.length} items for ${relOut}`);
  } else {
    console.log(`[build-rss] wrote ${items.length} items to ${relOut}`);
  }
}

main();
