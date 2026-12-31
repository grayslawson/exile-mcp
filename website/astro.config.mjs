import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import { unified } from '@astrojs/markdown-remark';
import sitemap from '@astrojs/sitemap';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');

const siteUrl = (process.env.SITE_URL || 'https://exilemcp.com').replace(/\/+$/, '');
const rawBase = process.env.SITE_BASE ?? '/';
const normalizedBase = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
const REPO_BLOB_BASE = 'https://github.com/grayslawson/exile-mcp/blob/main/';

/**
 * Recursively discover static HTML pages under website/public so
 * @astrojs/sitemap provides a complete baseline during `astro build`.
 * Note: `scripts/build-full-sitemap.mjs` runs after `enhance-static-seo.mjs`
 * in `npm run build` to overwrite sitemap-0.xml and sitemap-index.xml with
 * canonical-verified dist/ URLs, JSON-LD/git lastmod dates, priority, and changefreq.
 */
function collectPublicHtmlPages(dir, baseDir = dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectPublicHtmlPages(fullPath, baseDir));
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.html')) continue;
    // Exclude error pages and search-engine verification files.
    if (/^(404|google[a-z0-9_-]*)\.html$/i.test(entry.name)) continue;

    const rel = path.relative(baseDir, fullPath).split(path.sep).join('/');
    let urlPath;
    if (rel === 'index.html') {
      urlPath = '/';
    } else if (rel.endsWith('/index.html')) {
      urlPath = `/${rel.slice(0, -'index.html'.length)}`;
    } else if (rel.endsWith('.html')) {
      // Match Cloudflare Workers Static Assets `auto-trailing-slash` canonical 200 OK URLs
      urlPath = `/${rel.slice(0, -'.html'.length)}`;
    } else {
      urlPath = `/${rel}`;
    }

    const stat = fs.statSync(fullPath);
    results.push({
      url: `${siteUrl}${urlPath}`,
      lastmod: stat.mtime.toISOString(),
    });
  }
  return results;
}

const publicHtmlPages = collectPublicHtmlPages(publicDir);
const lastmodByUrl = new Map(publicHtmlPages.map((p) => [p.url, p.lastmod]));
const buildTimeIso = new Date().toISOString();

/**
 * Pure zero-dependency rehype plugin that rewrites relative .md doc links
 * and stale grayslawson.github.io links at build time for non-JS crawlers.
 */
function rewriteDocLinks() {
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'element' && node.tagName === 'a' && node.properties?.href) {
      const raw = String(node.properties.href);

      // 1. Sibling markdown docs: PLAYERS.md#section -> /docs/players/#section
      const siblingMatch = raw.match(/^([A-Za-z0-9_-]+)\.md(#.*)?$/i);
      if (siblingMatch) {
        const slug = siblingMatch[1].toLowerCase();
        const hash = siblingMatch[2] || '';
        node.properties.href = `${normalizedBase}docs/${slug}/${hash}`;
        return;
      }

      // 2. Parent repository links: ../README.md#..., ../apps/overlay/README.md -> GitHub blob URL
      const parentMatch = raw.match(/^\.\.\/(.+)$/);
      if (parentMatch) {
        node.properties.href = `${REPO_BLOB_BASE}${parentMatch[1]}`;
        node.properties.target = '_blank';
        node.properties.rel = 'noopener noreferrer';
        return;
      }

      // 3. Legacy GitHub Pages links -> canonical custom domain
      if (raw.startsWith('https://grayslawson.github.io/exile-mcp/')) {
        node.properties.href = raw.replace(
          'https://grayslawson.github.io/exile-mcp/',
          `${siteUrl}/`
        );
      }
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) walk(child);
    }
  };

  return (tree) => {
    walk(tree);
  };
}

export default defineConfig({
  site: siteUrl,
  base: normalizedBase,
  output: 'static',
  trailingSlash: 'ignore',
  integrations: [
    sitemap({
      customPages: publicHtmlPages.map((p) => p.url),
      filter: (page) => !/\/404\/?$/.test(page),
      serialize(item) {
        const lastmod = lastmodByUrl.get(item.url) || buildTimeIso;
        return {
          ...item,
          lastmod,
        };
      },
    }),
  ],
  markdown: {
    processor: unified({ rehypePlugins: [rewriteDocLinks] }),
    shikiConfig: {
      theme: 'github-dark-high-contrast',
      wrap: true,
    },
  },
});
