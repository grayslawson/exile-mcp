import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');
const SITE_URL = (process.env.SITE_URL || 'https://exilemcp.com').replace(/\/+$/, '');
const OG_IMAGE_URL = `${SITE_URL}/og-card.png`;
const REPO_URL = 'https://github.com/grayslawson/exile-mcp';

const TOOL_SLUGS = new Set(['war', 'regex', 'craft', 'check', 'spirit', 'filter', 'bench']);

const SECTION_LABELS = {
  war: 'Tools',
  regex: 'Tools',
  craft: 'Tools',
  check: 'Tools',
  spirit: 'Tools',
  filter: 'Tools',
  bench: 'Tools',
  farming: 'Farming Manuals',
  crafting: 'Crafting Manuals',
  builds: 'Build Manuals',
  docs: 'Docs & Wiki',
  blog: 'Blog',
};

function decodeEntities(str) {
  return str
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&middot;/gi, '·')
    .replace(/&lsquo;/gi, '‘')
    .replace(/&rsquo;/gi, '’')
    .replace(/&ldquo;/gi, '“')
    .replace(/&rdquo;/gi, '”')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&');
}

function stripTags(html) {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
  )
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?%)\]])/g, '$1')
    .replace(/([(\[])\s+/g, '$1')
    .trim();
}

function escapeAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function truncateText(text, maxLen = 158) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  // Prefer a full sentence boundary when it keeps enough substance.
  const slice = clean.slice(0, maxLen - 1);
  const lastSentence = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastSentence >= 95) {
    return slice.slice(0, lastSentence + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  let cut = (lastSpace > 90 ? slice.slice(0, lastSpace) : slice).replace(/[.,;:\-–—(&+]+$/, '').trim();
  // Drop a dangling unclosed parenthetical fragment at the end.
  const openIdx = cut.lastIndexOf('(');
  if (openIdx > cut.lastIndexOf(')') && openIdx >= 90) {
    cut = cut.slice(0, openIdx).replace(/[.,;:\-–—]+$/, '').trim();
  }
  return `${cut}…`;
}

function toUrlPath(relPosix) {
  if (relPosix === 'index.html') return '/';
  if (relPosix.endsWith('/index.html')) {
    return `/${relPosix.slice(0, -'index.html'.length)}`;
  }
  return `/${relPosix}`;
}

function extractMetaContent(head, attr, value) {
  const pattern = new RegExp(
    `<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${value}["'][^>]*>`,
    'i'
  );
  const tag = head.match(pattern)?.[0];
  if (!tag) return null;
  const contentMatch = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (!contentMatch) return null;
  return decodeEntities(contentMatch[1] ?? contentMatch[2] ?? '').trim();
}

function hasMeta(head, attr, value) {
  const pattern = new RegExp(
    `<meta\\b[^>]*\\b${attr}\\s*=\\s*["']${value}["'][^>]*>`,
    'i'
  );
  return pattern.test(head);
}

function extractTitle(head) {
  const match = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? stripTags(match[1]) : 'exile-mcp';
}

function extractH1(body) {
  const match = body.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  return match ? stripTags(match[1]) : '';
}

function extractFirstParagraph(body) {
  const cleaned = body
    .replace(/<header\b[^>]*class="[^"]*nav-dock[^"]*"[^>]*>[\s\S]*?<\/header>/gi, ' ')
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ');

  // Prefer lead/subtitle paragraphs if present, otherwise first substantive <p>.
  const leadRegex = /<p\b[^>]*class="[^"]*(?:lead|subtitle|deck|hero-sub|eyebrow-sub)[^"]*"[^>]*>([\s\S]*?)<\/p>/gi;
  for (const m of cleaned.matchAll(leadRegex)) {
    const text = stripTags(m[1]);
    if (text.length >= 45) return text;
  }

  const pRegex = /<p\b[^>]*>([\s\S]*?)<\/p>/gi;
  for (const m of cleaned.matchAll(pRegex)) {
    const text = stripTags(m[1]);
    if (text.length >= 45) return text;
  }
  return '';
}

function buildFallbackDescription(title, h1, firstP) {
  const cleanTitle = title.replace(/\s*[—|–-]\s*exile-mcp\s*$/i, '').trim();
  if (h1 && firstP) {
    const lead = firstP.toLowerCase().startsWith(h1.toLowerCase().slice(0, 20))
      ? firstP
      : `${h1}: ${firstP}`;
    return truncateText(lead, 158);
  }
  if (firstP) return truncateText(firstP, 158);
  if (h1) return truncateText(`${h1} — Path of Exile 2 (1.0.1) guide and interactive reference from exile-mcp.`, 158);
  return truncateText(`${cleanTitle} — Path of Exile 2 (1.0.1) tool and reference from exile-mcp.`, 158);
}

function titleCaseSlug(slug) {
  return slug
    .replace(/\.html$/i, '')
    .split('-')
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function buildBreadcrumbList(urlPath, pageName) {
  const items = [
    {
      '@type': 'ListItem',
      position: 1,
      name: 'Home',
      item: `${SITE_URL}/`,
    },
  ];

  const segments = urlPath.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  if (segments.length >= 2) {
    const section = segments[0];
    const sectionName = SECTION_LABELS[section] || titleCaseSlug(section);
    items.push({
      '@type': 'ListItem',
      position: 2,
      name: sectionName,
      item: `${SITE_URL}/${section}/`,
    });
    items.push({
      '@type': 'ListItem',
      position: 3,
      name: pageName,
      item: `${SITE_URL}${urlPath}`,
    });
  } else {
    items.push({
      '@type': 'ListItem',
      position: 2,
      name: pageName,
      item: `${SITE_URL}${urlPath}`,
    });
  }

  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items,
  };
}

function buildJsonLd(urlPath, title, h1, description, mtimeIso) {
  const segments = urlPath.split('/').filter(Boolean);
  if (segments.length === 0) return [];

  const first = segments[0];
  const shortName = (h1 || title.replace(/\s*[—|–-]\s*exile-mcp\s*$/i, '')).trim();
  const canonicalUrl = `${SITE_URL}${urlPath}`;
  const breadcrumb = buildBreadcrumbList(urlPath, shortName);
  const schemas = [];

  if (TOOL_SLUGS.has(first) && segments.length === 1) {
    schemas.push({
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: shortName,
      url: canonicalUrl,
      description,
      applicationCategory: 'UtilitiesApplication',
      operatingSystem: 'Any (Web Browser)',
      browserRequirements: 'Requires JavaScript',
      isAccessibleForFree: true,
      license: 'https://opensource.org/licenses/MIT',
      image: OG_IMAGE_URL,
      offers: {
        '@type': 'Offer',
        price: '0',
        priceCurrency: 'USD',
      },
      publisher: {
        '@type': 'Organization',
        name: 'exile-mcp',
        url: SITE_URL,
      },
    });
  } else if (
    (first === 'farming' || first === 'crafting' || first === 'builds' || first === 'blog' || first === 'docs') &&
    segments.length >= 2
  ) {
    schemas.push({
      '@context': 'https://schema.org',
      '@type': 'TechArticle',
      headline: shortName,
      description,
      url: canonicalUrl,
      mainEntityOfPage: canonicalUrl,
      dateModified: mtimeIso.slice(0, 10),
      image: OG_IMAGE_URL,
      inLanguage: 'en',
      license: 'https://opensource.org/licenses/MIT',
      codeRepository: REPO_URL,
      author: {
        '@type': 'Organization',
        name: 'exile-mcp',
        url: SITE_URL,
      },
      publisher: {
        '@type': 'Organization',
        name: 'exile-mcp',
        url: SITE_URL,
      },
      about: {
        '@type': 'VideoGame',
        name: 'Path of Exile 2',
      },
    });
  } else {
    schemas.push({
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: shortName,
      url: canonicalUrl,
      description,
      isPartOf: {
        '@type': 'WebSite',
        name: 'exile-mcp',
        url: `${SITE_URL}/`,
      },
    });
  }

  if (breadcrumb) schemas.push(breadcrumb);
  return schemas;
}

function walkHtml(dir) {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkHtml(full));
    } else if (entry.isFile() && entry.name.endsWith('.html')) {
      files.push(full);
    }
  }
  return files;
}

if (!fs.existsSync(distDir)) {
  console.error(`[enhance-static-seo] dist directory not found: ${distDir}`);
  process.exit(1);
}

const files = walkHtml(distDir);
const stats = {
  scanned: 0,
  skipped: 0,
  modified: 0,
  canonicalsAdded: 0,
  descriptionsAdded: 0,
  ogBlocksAdded: 0,
  twitterBlocksAdded: 0,
  jsonLdAdded: 0,
};

for (const file of files) {
  const name = path.basename(file);
  if (/^(404|google[a-z0-9_-]*)\.html$/i.test(name)) {
    stats.skipped++;
    continue;
  }

  stats.scanned++;
  const relPosix = path.relative(distDir, file).split(path.sep).join('/');
  const urlPath = toUrlPath(relPosix);
  const canonicalUrl = `${SITE_URL}${urlPath}`;
  const html = fs.readFileSync(file, 'utf8');

  const headCloseIdx = html.search(/<\/head>/i);
  const headOpenMatch = html.match(/<head\b[^>]*>/i);
  if (headCloseIdx === -1 || !headOpenMatch) continue;

  const headStartIdx = headOpenMatch.index + headOpenMatch[0].length;
  const head = html.slice(headStartIdx, headCloseIdx);
  const body = html.slice(headCloseIdx);

  const title = extractTitle(head);
  const h1 = extractH1(body);
  const firstP = extractFirstParagraph(body);
  let description = extractMetaContent(head, 'name', 'description');

  const additions = [];

  if (!description) {
    description = buildFallbackDescription(title, h1, firstP);
    additions.push(`  <meta name="description" content="${escapeAttr(description)}" />`);
    stats.descriptionsAdded++;
  }

  if (!/<link\b[^>]*\brel\s*=\s*["']canonical["'][^>]*>/i.test(head)) {
    additions.push(`  <link rel="canonical" href="${escapeAttr(canonicalUrl)}" />`);
    stats.canonicalsAdded++;
  }

  const isArticle = /^\/(blog|farming|crafting|builds)\//.test(urlPath) && urlPath.split('/').filter(Boolean).length >= 2;
  let addedOg = false;
  if (!hasMeta(head, 'property', 'og:type')) {
    additions.push(`  <meta property="og:type" content="${isArticle ? 'article' : 'website'}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:site_name')) {
    additions.push(`  <meta property="og:site_name" content="exile-mcp" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:title')) {
    additions.push(`  <meta property="og:title" content="${escapeAttr(title)}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:description')) {
    additions.push(`  <meta property="og:description" content="${escapeAttr(description)}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:url')) {
    additions.push(`  <meta property="og:url" content="${escapeAttr(canonicalUrl)}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:image')) {
    additions.push(`  <meta property="og:image" content="${escapeAttr(OG_IMAGE_URL)}" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:image:width')) {
    additions.push(`  <meta property="og:image:width" content="1200" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:image:height')) {
    additions.push(`  <meta property="og:image:height" content="630" />`);
    addedOg = true;
  }
  if (!hasMeta(head, 'property', 'og:image:alt')) {
    additions.push(`  <meta property="og:image:alt" content="${escapeAttr(title)}" />`);
    addedOg = true;
  }
  if (addedOg) stats.ogBlocksAdded++;

  let addedTw = false;
  if (!hasMeta(head, 'name', 'twitter:card')) {
    additions.push(`  <meta name="twitter:card" content="summary_large_image" />`);
    addedTw = true;
  }
  if (!hasMeta(head, 'name', 'twitter:title')) {
    additions.push(`  <meta name="twitter:title" content="${escapeAttr(title)}" />`);
    addedTw = true;
  }
  if (!hasMeta(head, 'name', 'twitter:description')) {
    additions.push(`  <meta name="twitter:description" content="${escapeAttr(description)}" />`);
    addedTw = true;
  }
  if (!hasMeta(head, 'name', 'twitter:image')) {
    additions.push(`  <meta name="twitter:image" content="${escapeAttr(OG_IMAGE_URL)}" />`);
    addedTw = true;
  }
  if (addedTw) stats.twitterBlocksAdded++;

  if (!/application\/ld\+json/i.test(html)) {
    const mtimeIso = fs.statSync(file).mtime.toISOString();
    const schemas = buildJsonLd(urlPath, title, h1, description, mtimeIso);
    for (const schema of schemas) {
      const json = JSON.stringify(schema).replace(/</g, '\\u003c');
      additions.push(`  <script type="application/ld+json">${json}</script>`);
    }
    if (schemas.length > 0) stats.jsonLdAdded++;
  }

  if (additions.length === 0) continue;

  const updated = `${html.slice(0, headCloseIdx)}${additions.join('\n')}\n${html.slice(headCloseIdx)}`;
  fs.writeFileSync(file, updated, 'utf8');
  stats.modified++;
}

console.log(
  `[enhance-static-seo] scanned=${stats.scanned} skipped=${stats.skipped} modified=${stats.modified} ` +
    `canonical+=${stats.canonicalsAdded} description+=${stats.descriptionsAdded} ` +
    `og+=${stats.ogBlocksAdded} twitter+=${stats.twitterBlocksAdded} jsonLd+=${stats.jsonLdAdded}`
);
