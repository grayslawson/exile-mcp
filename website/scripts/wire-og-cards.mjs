import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distArgIdx = process.argv.indexOf('--dist');
const distDir =
  distArgIdx !== -1 && process.argv[distArgIdx + 1]
    ? path.resolve(process.argv[distArgIdx + 1])
    : path.resolve(__dirname, '../dist');
const SITE_URL = (process.env.SITE_URL || 'https://exilemcp.com').replace(/\/+$/, '');

const TARGET_ROUTES = [
  { route: 'regex', slug: 'regex' },
  { route: 'war', slug: 'war' },
  { route: 'craft', slug: 'craft' },
  { route: 'spectres', slug: 'spectres' },
  { route: 'anoint', slug: 'anoint' },
  { route: 'crafting/tablet-rolling', slug: 'tablet-rolling' },
  { route: 'prices', slug: 'prices' },
  { route: 'filter', slug: 'filter' },
  { route: 'spirit', slug: 'spirit' },
  { route: 'forgemark', slug: 'forgemark' },
  { route: 'supports', slug: 'supports' },
  { route: 'checklist', slug: 'checklist' },
  { route: 'timeless', slug: 'timeless' },
  { route: 'commanders', slug: 'commanders' },
  { route: 'pob', slug: 'pob' },
  { route: 'bosses', slug: 'bosses' },
];

function escapeAttr(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function updateMetaTag(html, attrName, key, newContent) {
  const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const attrPattern = new RegExp(
    `(<meta\\b[^>]*\\b${attrName}\\s*=\\s*["']${escapedKey}["'][^>]*\\bcontent\\s*=\\s*["'])[^"']*(["'][^>]*>)`,
    'i',
  );
  if (attrPattern.test(html)) {
    return {
      html: html.replace(attrPattern, `$1${escapeAttr(newContent)}$2`),
      changed: true,
    };
  }

  const reversePattern = new RegExp(
    `(<meta\\b[^>]*\\bcontent\\s*=\\s*["'])[^"']*(["'][^>]*\\b${attrName}\\s*=\\s*["']${escapedKey}["'][^>]*>)`,
    'i',
  );
  if (reversePattern.test(html)) {
    return {
      html: html.replace(reversePattern, `$1${escapeAttr(newContent)}$2`),
      changed: true,
    };
  }

  const tag = `  <meta ${attrName}="${key}" content="${escapeAttr(newContent)}" />\n`;
  if (/<\/head>/i.test(html)) {
    return {
      html: html.replace(/<\/head>/i, `${tag}</head>`),
      changed: true,
    };
  }

  return { html, changed: false };
}

function rewriteImageInObject(node, imageUrl) {
  let count = 0;
  if (Array.isArray(node)) {
    for (const item of node) {
      count += rewriteImageInObject(item, imageUrl);
    }
    return count;
  }
  if (!node || typeof node !== 'object') {
    return 0;
  }

  if (Object.prototype.hasOwnProperty.call(node, 'image')) {
    if (typeof node.image === 'string') {
      if (node.image !== imageUrl) {
        node.image = imageUrl;
        count++;
      }
    } else if (node.image && typeof node.image === 'object' && typeof node.image.url === 'string') {
      if (node.image.url !== imageUrl) {
        node.image.url = imageUrl;
        count++;
      }
    }
  }

  for (const val of Object.values(node)) {
    if (val && typeof val === 'object') {
      count += rewriteImageInObject(val, imageUrl);
    }
  }
  return count;
}

function updateJsonLdImages(html, imageUrl) {
  let jsonLdUpdates = 0;
  const scriptPattern = /(<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>)([\s\S]*?)(<\/script>)/gi;

  const updatedHtml = html.replace(scriptPattern, (fullMatch, openTag, rawJson, closeTag) => {
    try {
      const parsed = JSON.parse(rawJson.trim());
      const changed = rewriteImageInObject(parsed, imageUrl);
      if (changed > 0) {
        jsonLdUpdates += changed;
        return `${openTag}${JSON.stringify(parsed).replace(/</g, '\\u003c')}${closeTag}`;
      }
    } catch {
      // Leave non-standard/unparseable script blocks untouched.
    }
    return fullMatch;
  });

  return { html: updatedHtml, jsonLdUpdates };
}

function main() {
  let wired = 0;
  let skipped = 0;
  let totalJsonLd = 0;

  for (const { route, slug } of TARGET_ROUTES) {
    const htmlPath = path.join(distDir, route, 'index.html');
    if (!fs.existsSync(htmlPath)) {
      console.log(`wire-og-cards: skip missing ${route}/index.html`);
      skipped++;
      continue;
    }

    const imageUrl = `${SITE_URL}/og/${slug}.png`;
    const original = fs.readFileSync(htmlPath, 'utf8');
    let next = original;

    next = updateMetaTag(next, 'property', 'og:image', imageUrl).html;
    next = updateMetaTag(next, 'property', 'og:image:width', '1200').html;
    next = updateMetaTag(next, 'property', 'og:image:height', '630').html;
    next = updateMetaTag(next, 'name', 'twitter:image', imageUrl).html;

    const ld = updateJsonLdImages(next, imageUrl);
    next = ld.html;
    totalJsonLd += ld.jsonLdUpdates;

    if (next !== original) {
      fs.writeFileSync(htmlPath, next, 'utf8');
    }

    console.log(`wire-og-cards: ${route}/index.html -> ${imageUrl} (json-ld updated: ${ld.jsonLdUpdates})`);
    wired++;
  }

  console.log(`wire-og-cards: done (${wired} wired, ${skipped} skipped, ${totalJsonLd} json-ld image fields updated)`);
}

main();
