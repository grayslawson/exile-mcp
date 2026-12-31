#!/usr/bin/env node
/**
 * unify-guide-navs.mjs
 *
 * Collapses the stacked double sticky topbar (#exile-global-topbar + <header class="topbar">)
 * on all static field manuals in:
 *   - website/public/farming/<slug>/index.html
 *   - website/public/crafting/<slug>/index.html (excluding mod-pools/)
 *   - website/public/builds/<slug>/index.html
 *
 * into a single slim unified <header class="topbar"> pinned at top: 0 (~46px tall).
 *
 * Idempotent: running twice produces 0 diff on the second run.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');

const SECTIONS = [
  { key: 'farming', label: 'Farming', href: '/farming/' },
  { key: 'crafting', label: 'Crafting', href: '/crafting/', exclude: new Set(['mod-pools']) },
  { key: 'builds', label: 'Builds', href: '/builds/' },
];

const UNIFIED_STYLE_ID = 'exile-unified-topbar-style';

function buildUnifiedStyle(eol) {
  const lines = [
    `  <style id="${UNIFIED_STYLE_ID}">`,
    `    html { scroll-padding-top: 64px; }`,
    `    .topbar { top: 0; z-index: 100; }`,
    `    .topbar .topbar-inner { max-width: min(1400px, 100%); min-height: 46px; padding: 0.45rem 1.15rem; gap: 0.65rem; flex-wrap: nowrap; }`,
    `    .topbar .emcp-crumb { display: inline-flex; align-items: center; gap: 0.14rem; flex: none; white-space: nowrap; font-family: var(--font-body, "Inter", system-ui, -apple-system, sans-serif); }`,
    `    .topbar .emcp-home { display: inline-flex; align-items: center; gap: 0.42rem; color: #f3ecdd; text-decoration: none; font-family: var(--font-display, "Cinzel", Georgia, serif); font-weight: 700; font-size: 0.78rem; letter-spacing: 0.08em; padding: 0.2rem 0.25rem 0.2rem 0; white-space: nowrap; }`,
    `    .topbar .emcp-home:hover { color: #f2c977; }`,
    `    .topbar .emcp-home img { display: block; width: 18px; height: 18px; border-radius: 50%; flex: none; }`,
    `    .topbar .emcp-sep { color: rgba(214, 173, 96, 0.42); font-size: 0.76rem; padding: 0 0.18rem; user-select: none; }`,
    `    .topbar .emcp-site-link { display: inline-flex; align-items: center; padding: 0.22rem 0.46rem; border-radius: 999px; font-size: 0.72rem; font-weight: 500; color: #a7a2b8; text-decoration: none; white-space: nowrap; transition: color 0.15s ease, background-color 0.15s ease; }`,
    `    .topbar .emcp-site-link:hover { color: #f3ecdd; background: rgba(214, 173, 96, 0.1); }`,
    `    .topbar .emcp-site-link.is-active { color: #f2c977; background: rgba(214, 173, 96, 0.14); font-weight: 600; }`,
    `    .topbar .nav-links { display: flex; align-items: center; flex-wrap: nowrap; gap: 0.15rem 0.68rem; font-size: 0.75rem; font-weight: 500; min-width: 0; overflow-x: auto; white-space: nowrap; scrollbar-width: none; -ms-overflow-style: none; padding-left: 0.68rem; border-left: 1px solid rgba(214, 173, 96, 0.22); }`,
    `    .topbar .nav-links::-webkit-scrollbar { display: none; }`,
    `    .topbar .nav-links a { flex: none; white-space: nowrap; }`,
    `    .topbar .patch-pill { flex: none; font-size: 0.69rem; padding: 0.2rem 0.54rem; }`,
    `    @media (max-width: 1360px) {`,
    `      .topbar .patch-pill { display: none; }`,
    `    }`,
    `    @media (max-width: 900px) {`,
    `      html { scroll-padding-top: 88px; }`,
    `      .topbar .topbar-inner { flex-wrap: wrap; gap: 0.3rem 0.5rem; padding: 0.42rem 0.85rem; }`,
    `      .topbar .emcp-crumb { width: 100%; overflow-x: auto; scrollbar-width: none; }`,
    `      .topbar .emcp-crumb::-webkit-scrollbar { display: none; }`,
    `      .topbar .nav-links { display: flex !important; width: 100%; border-left: none; padding-left: 0; padding-top: 0.28rem; border-top: 1px solid rgba(214, 173, 96, 0.16); gap: 0.15rem 0.62rem; font-size: 0.74rem; }`,
    `    }`,
    `  </style>`,
  ];
  return lines.join(eol);
}

function buildCrumbHtml(sectionKey, eol) {
  const link = (href, label, active) =>
    active
      ? `        <a class="emcp-site-link is-active" href="${href}" aria-current="page">${label}</a>`
      : `        <a class="emcp-site-link" href="${href}">${label}</a>`;

  const lines = [
    `<div class="emcp-crumb" data-pagefind-ignore role="navigation" aria-label="Site navigation">`,
    `        <a class="emcp-home" href="/"><img src="/mark.svg" width="18" height="18" alt="" aria-hidden="true"><span>EXILE-MCP</span></a>`,
    `        <span class="emcp-sep" aria-hidden="true">/</span>`,
    link('/farming/', 'Farming', sectionKey === 'farming'),
    link('/crafting/', 'Crafting', sectionKey === 'crafting'),
    link('/builds/', 'Builds', sectionKey === 'builds'),
    link('/regex/', 'Tools', false),
    `      </div>`,
  ];
  return lines.join(eol);
}

/**
 * Find the matching closing tag index (exclusive) for an HTML element starting at startIdx.
 * Handles nested elements with the same tagName (case-insensitive).
 */
function findBalancedElementEnd(html, startIdx, tagName) {
  const tagRe = new RegExp(`<(\\/)?${tagName}\\b[^>]*>`, 'gi');
  tagRe.lastIndex = startIdx;
  let depth = 0;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const full = match[0];
    const isClose = Boolean(match[1]);
    const isSelfClose = /\/>\s*$/.test(full);
    if (isClose) {
      depth -= 1;
      if (depth === 0) {
        return match.index + full.length;
      }
    } else if (!isSelfClose) {
      depth += 1;
    }
  }
  return -1;
}

/**
 * Remove the entire #exile-global-topbar <div> block using balanced tag counting.
 */
function removeGlobalTopbarDiv(html) {
  const startMatch = html.match(/^[ \t]*<div\b[^>]*\bid=["']exile-global-topbar["'][^>]*>/im);
  if (!startMatch || startMatch.index === undefined) {
    return { html, removed: false };
  }
  const divStart = html.indexOf('<div', startMatch.index);
  const divEnd = findBalancedElementEnd(html, divStart, 'div');
  if (divEnd === -1) {
    throw new Error('Unbalanced <div id="exile-global-topbar">');
  }
  // Consume trailing blank line(s) right after the removed block
  let cutEnd = divEnd;
  while (cutEnd < html.length && (html[cutEnd] === '\r' || html[cutEnd] === '\n')) {
    cutEnd += 1;
    if (cutEnd < html.length && html[cutEnd] === '\n' && html[cutEnd - 1] === '\r') {
      cutEnd += 1;
    }
    // Keep at most one newline transition cleanly between <body> and <header>
    break;
  }
  // Collapse any immediate blank line directly following the removed block
  const after = html.slice(cutEnd).replace(/^(?:[ \t]*\r?\n)+/, '');
  return { html: html.slice(0, startMatch.index) + after, removed: true };
}

/**
 * Remove <style id="exile-global-topbar-style"> or <style id="exile-global-topbar-css">.
 */
function removeGlobalTopbarStyle(html) {
  const re = /^[ \t]*<style\b[^>]*\bid=["']exile-global-topbar-(?:style|css)["'][^>]*>[\s\S]*?<\/style>[ \t]*\r?\n?/gim;
  let removed = false;
  const next = html.replace(re, () => {
    removed = true;
    return '';
  });
  return { html: next, removed };
}

/**
 * Reset sticky offset on .topbar CSS rule (e.g. top: 40px -> top: 0).
 */
function resetTopbarCssOffset(html) {
  let updated = 0;
  const next = html.replace(/(\.topbar\s*\{)([^}]*)(\})/gi, (full, open, body, close) => {
    const newBody = body.replace(/\btop\s*:\s*(?:3[6-9]|4[0-8])px\b/gi, () => {
      updated += 1;
      return 'top: 0';
    });
    return `${open}${newBody}${close}`;
  });
  return { html: next, updated };
}

/**
 * Insert or replace <style id="exile-unified-topbar-style"> immediately before </head>.
 */
function upsertUnifiedStyle(html, eol) {
  const block = buildUnifiedStyle(eol);
  const existingRe = new RegExp(`^[ \\t]*<style\\b[^>]*\\bid=["']${UNIFIED_STYLE_ID}["'][^>]*>[\\s\\S]*?<\\/style>`, 'im');
  if (existingRe.test(html)) {
    return html.replace(existingRe, block);
  }
  const headCloseIdx = html.search(/<\/head>/i);
  if (headCloseIdx === -1) {
    throw new Error('Missing </head> tag');
  }
  return `${html.slice(0, headCloseIdx)}${block}${eol}${html.slice(headCloseIdx)}`;
}

/**
 * Replace .brand (or an existing .emcp-crumb) inside <header class="topbar"> with the unified breadcrumb.
 */
function updateHeaderBreadcrumb(html, sectionKey, eol) {
  const headerOpenMatch = html.match(/<header\b[^>]*\bclass=["'][^"']*\btopbar\b[^"']*["'][^>]*>/i);
  if (!headerOpenMatch || headerOpenMatch.index === undefined) {
    throw new Error('Missing <header class="topbar">');
  }
  const headerStart = headerOpenMatch.index;
  const headerEnd = findBalancedElementEnd(html, headerStart, 'header');
  if (headerEnd === -1) {
    throw new Error('Unbalanced <header class="topbar">');
  }

  const headerHtml = html.slice(headerStart, headerEnd);
  const crumbHtml = buildCrumbHtml(sectionKey, eol);

  // Idempotent path: replace existing .emcp-crumb
  const existingCrumbMatch = headerHtml.match(/<div\b[^>]*\bclass=["'][^"']*\bemcp-crumb\b[^"']*["'][^>]*>/i);
  if (existingCrumbMatch && existingCrumbMatch.index !== undefined) {
    const start = existingCrumbMatch.index;
    const end = findBalancedElementEnd(headerHtml, start, 'div');
    if (end === -1) {
      throw new Error('Unbalanced <div class="emcp-crumb">');
    }
    const nextHeader = headerHtml.slice(0, start) + crumbHtml + headerHtml.slice(end);
    return html.slice(0, headerStart) + nextHeader + html.slice(headerEnd);
  }

  // Initial migration path: replace <a class="brand">...</a> or <div class="brand">...</div>
  const brandMatch = headerHtml.match(/<(a|div)\b[^>]*\bclass=["'][^"']*\bbrand\b[^"']*["'][^>]*>/i);
  if (!brandMatch || brandMatch.index === undefined) {
    throw new Error('Missing .brand element inside <header class="topbar">');
  }
  const tagName = brandMatch[1].toLowerCase();
  const start = brandMatch.index;
  const end = findBalancedElementEnd(headerHtml, start, tagName);
  if (end === -1) {
    throw new Error(`Unbalanced <${tagName} class="brand">`);
  }
  const nextHeader = headerHtml.slice(0, start) + crumbHtml + headerHtml.slice(end);
  return html.slice(0, headerStart) + nextHeader + html.slice(headerEnd);
}

function listTargetFiles() {
  const targets = [];
  for (const section of SECTIONS) {
    const sectionDir = path.join(publicDir, section.key);
    if (!fs.existsSync(sectionDir)) continue;
    const entries = fs.readdirSync(sectionDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (section.exclude?.has(entry.name)) continue;
      const htmlPath = path.join(sectionDir, entry.name, 'index.html');
      if (fs.existsSync(htmlPath)) {
        targets.push({ sectionKey: section.key, filePath: htmlPath });
      }
    }
  }
  return targets;
}

function main() {
  const targets = listTargetFiles();
  let modifiedCount = 0;
  let globalDivsRemoved = 0;
  let globalStylesRemoved = 0;
  let topOffsetsReset = 0;
  const bySection = { farming: 0, crafting: 0, builds: 0 };

  for (const { sectionKey, filePath } of targets) {
    const original = fs.readFileSync(filePath, 'utf8');
    const eol = original.includes('\r\n') ? '\r\n' : '\n';

    let next = original;
    const styleRes = removeGlobalTopbarStyle(next);
    next = styleRes.html;
    if (styleRes.removed) globalStylesRemoved += 1;

    const divRes = removeGlobalTopbarDiv(next);
    next = divRes.html;
    if (divRes.removed) globalDivsRemoved += 1;

    const offsetRes = resetTopbarCssOffset(next);
    next = offsetRes.html;
    topOffsetsReset += offsetRes.updated;

    next = upsertUnifiedStyle(next, eol);
    next = updateHeaderBreadcrumb(next, sectionKey, eol);

    bySection[sectionKey] += 1;
    if (next !== original) {
      fs.writeFileSync(filePath, next, 'utf8');
      modifiedCount += 1;
    }
  }

  console.log(
    JSON.stringify(
      {
        totalGuides: targets.length,
        bySection,
        modifiedCount,
        globalStylesRemoved,
        globalDivsRemoved,
        topOffsetsReset,
      },
      null,
      2,
    ),
  );
}

main();
