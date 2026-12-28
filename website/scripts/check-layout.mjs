import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');

const ROUTES = [
  '/',
  '/blog/',
  '/docs/',
  '/farming/',
  '/war/',
  '/anoint/',
  '/spectres/',
  '/armour/',
  '/craft/',
  '/regex/',
  '/spirit/',
  '/filter/',
  '/check/',
  '/bench/',
  '/blog/conquerors-of-wraeclast-1-0-1-guide.html',
];

const VIEWPORTS = [
  { width: 360, height: 800, label: '360x800' },
  { width: 390, height: 844, label: '390x844' },
  { width: 768, height: 1024, label: '768x1024' },
  { width: 1440, height: 900, label: '1440x900' },
];

const CANONICAL_NAV_LABELS = [
  'Docs & Wiki',
  'Farming',
  'Crafting',
  'Builds',
  'War Map',
  'Tools',
  'Blog',
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
      if (reqUrl.pathname.startsWith('/api/')) {
        res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'offline layout check' }));
        return;
      }

      let relPath;
      try {
        relPath = decodeURIComponent(reqUrl.pathname);
      } catch {
        res.writeHead(400);
        res.end('Bad Request');
        return;
      }

      const candidate = path.resolve(rootDir, `.${relPath}`);
      if (candidate !== rootDir && !candidate.startsWith(rootDir + path.sep)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      let filePath = candidate;
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        filePath = path.join(filePath, 'index.html');
      } else if (!path.extname(filePath) && fs.existsSync(path.join(filePath, 'index.html'))) {
        filePath = path.join(filePath, 'index.html');
      }

      if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Not Found');
        return;
      }

      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'content-type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });

    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function findCachedChromium() {
  const candidates = [];
  const cacheDirs = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0') {
    cacheDirs.push(process.env.PLAYWRIGHT_BROWSERS_PATH);
  }
  if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    cacheDirs.push(path.join(process.env.LOCALAPPDATA, 'ms-playwright'));
  } else if (process.platform === 'darwin') {
    cacheDirs.push(path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright'));
  } else {
    cacheDirs.push(path.join(os.homedir(), '.cache', 'ms-playwright'));
  }

  for (const dir of cacheDirs) {
    if (!fs.existsSync(dir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const match = entry.name.match(/^chromium(?:_headless_shell)?-(\d+)$/);
      if (!match) continue;
      const rev = Number(match[1]);
      const base = path.join(dir, entry.name);
      const isShell = entry.name.startsWith('chromium_headless_shell-');
      const relBins =
        process.platform === 'win32'
          ? [
              'chrome-win64/chrome.exe',
              'chrome-win/chrome.exe',
              'chrome-headless-shell-win64/chrome-headless-shell.exe',
              'chrome-headless-shell-win/chrome-headless-shell.exe',
            ]
          : process.platform === 'darwin'
            ? [
                'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
                'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
                'chrome-headless-shell-mac-arm64/chrome-headless-shell',
                'chrome-headless-shell-mac-x64/chrome-headless-shell',
              ]
            : [
                'chrome-linux64/chrome',
                'chrome-linux/chrome',
                'chrome-headless-shell-linux64/chrome-headless-shell',
                'chrome-headless-shell-linux/chrome-headless-shell',
              ];
      for (const rel of relBins) {
        const bin = path.join(base, rel);
        if (fs.existsSync(bin)) {
          candidates.push({ rev, isShell, bin });
        }
      }
    }
  }

  candidates.sort((a, b) => b.rev - a.rev || Number(a.isShell) - Number(b.isShell));
  return candidates[0]?.bin || null;
}

async function launchBrowser() {
  if (process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH) {
    return chromium.launch({
      headless: true,
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    });
  }
  try {
    return await chromium.launch({ headless: true });
  } catch (err) {
    const cached = findCachedChromium();
    if (cached) {
      return chromium.launch({ headless: true, executablePath: cached });
    }
    throw new Error(
      `Failed to launch Chromium. Run "npx --prefix website playwright-core install --with-deps chromium" or set PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.\nOriginal error: ${err.message}`,
    );
  }
}

async function runCheck(page, baseUrl, route, viewport) {
  const url = `${baseUrl}${route}`;
  const errors = [];
  const pageErrors = [];
  const onPageError = (err) => pageErrors.push(err?.message || String(err));
  page.on('pageerror', onPageError);

  try {
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    if (!response || response.status() >= 400) {
      errors.push(`HTTP ${response ? response.status() : 'no response'} for ${route}`);
      return { route, viewport: viewport.label, ok: false, errors, navToggleChecked: false };
    }

    await page.evaluate(async () => {
      if (document.fonts && document.fonts.ready) {
        await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 400))]);
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    });

    const result = await page.evaluate(({ vw, expectedNavLabels }) => {
      const issues = [];
      const TOL = 1;
      let navHeight = null;

      const isVisibleBox = (el) => {
        if (!el) return false;
        const style = getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
          return false;
        }
        const rect = el.getBoundingClientRect();
        return rect.width > 0.5 && rect.height > 0.5;
      };

      const isPositionedOutOfFlow = (el) => {
        const pos = getComputedStyle(el).position;
        return pos === 'fixed' || pos === 'absolute';
      };

      const rectsOverlap = (a, b) => {
        const overlapW = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const overlapH = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        return overlapW > TOL && overlapH > TOL;
      };

      const labelOf = (el) => {
        const id = el.id ? `#${el.id}` : '';
        const cls =
          typeof el.className === 'string' && el.className.trim()
            ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.')
            : '';
        const text = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24);
        return `${el.tagName.toLowerCase()}${id}${cls}${text ? `("${text}")` : ''}`;
      };

      // (a) Horizontal page overflow
      const scrollW = document.documentElement.scrollWidth;
      if (scrollW > window.innerWidth + TOL) {
        issues.push(`horizontal overflow: scrollWidth=${scrollW} > innerWidth=${window.innerWidth}`);
      }

      // (b) .nav-island containment, clipping, and overlap checks
      const island = document.querySelector('.nav-island');
      if (island && isVisibleBox(island)) {
        const islandRect = island.getBoundingClientRect();
        if (islandRect.left < -TOL || islandRect.right > window.innerWidth + TOL) {
          issues.push(
            `.nav-island overflows viewport: left=${islandRect.left.toFixed(1)}, right=${islandRect.right.toFixed(1)}, vw=${window.innerWidth}`,
          );
        }

        const directChildren = Array.from(island.children).filter(
          (el) => isVisibleBox(el) && !isPositionedOutOfFlow(el),
        );
        for (const child of directChildren) {
          const r = child.getBoundingClientRect();
          if (
            r.left < islandRect.left - TOL ||
            r.right > islandRect.right + TOL ||
            r.top < islandRect.top - TOL ||
            r.bottom > islandRect.bottom + TOL
          ) {
            issues.push(
              `.nav-island child clips outside island: ${labelOf(child)} [${r.left.toFixed(1)}..${r.right.toFixed(1)}] vs island [${islandRect.left.toFixed(1)}..${islandRect.right.toFixed(1)}]`,
            );
          }
        }
        for (let i = 0; i < directChildren.length; i++) {
          const ra = directChildren[i].getBoundingClientRect();
          for (let j = i + 1; j < directChildren.length; j++) {
            const rb = directChildren[j].getBoundingClientRect();
            if (rectsOverlap(ra, rb)) {
              issues.push(
                `.nav-island direct children overlap: ${labelOf(directChildren[i])} & ${labelOf(directChildren[j])}`,
              );
            }
          }
        }

        const leafControls = Array.from(
          island.querySelectorAll(
            ':scope > .brand, :scope > .nav-links > a, :scope > .nav-links > .nav-dropdown > .nav-dropdown-btn, :scope > .nav-actions > a, :scope > .nav-actions > button, :scope > .nav-actions-war > a, :scope > .nav-actions-war > button',
          ),
        ).filter((el) => {
          if (!isVisibleBox(el)) return false;
          let cur = el;
          while (cur && cur !== island) {
            if (isPositionedOutOfFlow(cur)) return false;
            cur = cur.parentElement;
          }
          return true;
        });

        for (const ctrl of leafControls) {
          const r = ctrl.getBoundingClientRect();
          if (r.left < islandRect.left - TOL || r.right > islandRect.right + TOL) {
            issues.push(
              `.nav-island control clips outside island: ${labelOf(ctrl)} [${r.left.toFixed(1)}..${r.right.toFixed(1)}] vs island [${islandRect.left.toFixed(1)}..${islandRect.right.toFixed(1)}]`,
            );
          }
        }
        for (let i = 0; i < leafControls.length; i++) {
          const ra = leafControls[i].getBoundingClientRect();
          for (let j = i + 1; j < leafControls.length; j++) {
            const rb = leafControls[j].getBoundingClientRect();
            if (rectsOverlap(ra, rb)) {
              issues.push(
                `.nav-island controls overlap: ${labelOf(leafControls[i])} & ${labelOf(leafControls[j])}`,
              );
            }
          }
        }

        // (b2) On desktop (1440x900), enforce canonical top-level nav labels and record .nav-island height
        if (vw.width === 1440 && vw.height === 900) {
          navHeight = Number(islandRect.height.toFixed(2));
          const topNavItems = Array.from(
            island.querySelectorAll(':scope > .nav-links > a, :scope > .nav-links > .nav-dropdown > .nav-dropdown-btn'),
          ).map((el) => (el.textContent || '').trim().replace(/\s+/g, ' '));
          const labelsMatch =
            topNavItems.length === expectedNavLabels.length &&
            topNavItems.every((label, idx) => label === expectedNavLabels[idx]);
          if (!labelsMatch) {
            issues.push(
              `non-canonical top-level nav labels: [${topNavItems.join(', ')}] (expected [${expectedNavLabels.join(', ')}])`,
            );
          }
        }
      }

      // (c) On mobile (<= 640px), .search-trigger kbd must be hidden
      if (vw.width <= 640) {
        const kbds = Array.from(document.querySelectorAll('.search-trigger kbd'));
        for (const kbd of kbds) {
          const style = getComputedStyle(kbd);
          const rect = kbd.getBoundingClientRect();
          if (style.display !== 'none' && rect.width > 0.5) {
            issues.push(
              `.search-trigger kbd visible on mobile (${vw.width}px): display=${style.display}, width=${rect.width.toFixed(1)}`,
            );
          }
        }
      }

      // (d) On / at 390x844, primary hero CTA row must be visible above the fold
      if (location.pathname === '/' && vw.width === 390 && vw.height === 844) {
        const ctaRow = document.querySelector('.hero-cta-row');
        if (!ctaRow) {
          issues.push('missing .hero-cta-row on / at 390x844');
        } else {
          const r = ctaRow.getBoundingClientRect();
          if (r.height <= 0.5 || r.top < 0 || r.bottom > 844) {
            issues.push(
              `.hero-cta-row not above fold at 390x844: top=${r.top.toFixed(1)}, bottom=${r.bottom.toFixed(1)}`,
            );
          }
        }
      }

      return { issues, navHeight };
    }, { vw: viewport, expectedNavLabels: CANONICAL_NAV_LABELS });

    errors.push(...result.issues);

    // (e) On mobile (390x844), clicking #mobile-nav-toggle opens #primary-nav cleanly without overflow
    let navToggleChecked = false;
    if (viewport.width === 390 && viewport.height === 844) {
      const toggleState = await page.evaluate(() => {
        const toggle = document.getElementById('mobile-nav-toggle');
        const nav = document.getElementById('primary-nav');
        if (!toggle || !nav) return { exists: false };
        const style = getComputedStyle(toggle);
        const rect = toggle.getBoundingClientRect();
        return {
          exists: true,
          visible: style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0.5,
        };
      });

      if (toggleState.exists && toggleState.visible) {
        navToggleChecked = true;
        await page.click('#mobile-nav-toggle');
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

        const postOpen = await page.evaluate(() => {
          const toggle = document.getElementById('mobile-nav-toggle');
          const nav = document.getElementById('primary-nav');
          const issues = [];
          const expanded = toggle?.getAttribute('aria-expanded');
          const navStyle = nav ? getComputedStyle(nav) : null;
          const navRect = nav ? nav.getBoundingClientRect() : null;

          if (!nav || !nav.classList.contains('open')) {
            issues.push('#primary-nav missing .open class after clicking #mobile-nav-toggle');
          }
          if (expanded !== 'true') {
            issues.push(`#mobile-nav-toggle aria-expanded="${expanded}" (expected "true")`);
          }
          if (!navStyle || navStyle.display === 'none' || !navRect || navRect.height <= 0.5 || navRect.width <= 0.5) {
            issues.push('#primary-nav not visible after clicking #mobile-nav-toggle');
          } else if (navRect.left < -1 || navRect.right > window.innerWidth + 1) {
            issues.push(
              `opened #primary-nav overflows viewport: left=${navRect.left.toFixed(1)}, right=${navRect.right.toFixed(1)}, vw=${window.innerWidth}`,
            );
          }

          const scrollW = document.documentElement.scrollWidth;
          if (scrollW > window.innerWidth + 1) {
            issues.push(
              `horizontal overflow after opening mobile nav: scrollWidth=${scrollW} > innerWidth=${window.innerWidth}`,
            );
          }
          return { issues };
        });

        errors.push(...postOpen.issues);
      } else {
        errors.push('#mobile-nav-toggle or #primary-nav missing/hidden at 390x844');
      }
    }

    // (f) Zero uncaught pageerror exceptions
    for (const msg of pageErrors) {
      errors.push(`pageerror: ${msg}`);
    }

    return { route, viewport: viewport.label, ok: errors.length === 0, errors, navToggleChecked, navHeight: result.navHeight };
  } catch (err) {
    errors.push(`exception: ${err.message}`);
    return { route, viewport: viewport.label, ok: false, errors, navToggleChecked: false };
  } finally {
    page.off('pageerror', onPageError);
  }
}

function formatSummaryTable(results) {
  const byRoute = new Map();
  for (const r of results) {
    if (!byRoute.has(r.route)) byRoute.set(r.route, new Map());
    byRoute.get(r.route).set(r.viewport, r);
  }

  const routeWidth = Math.max('Route'.length, ...ROUTES.map((r) => r.length));
  const vpHeaders = VIEWPORTS.map((v) => v.label.padEnd(8));
  const lines = [
    `${'Route'.padEnd(routeWidth)}  ${vpHeaders.join('  ')}`,
    `${'-'.repeat(routeWidth)}  ${VIEWPORTS.map(() => '--------').join('  ')}`,
  ];

  for (const route of ROUTES) {
    const row = byRoute.get(route) || new Map();
    const cells = VIEWPORTS.map((v) => {
      const r = row.get(v.label);
      if (!r) return 'SKIP'.padEnd(8);
      if (!r.ok) return 'FAIL'.padEnd(8);
      return (r.navToggleChecked ? 'PASS*' : 'PASS').padEnd(8);
    });
    lines.push(`${route.padEnd(routeWidth)}  ${cells.join('  ')}`);
  }
  lines.push('');
  lines.push('* = also verified #mobile-nav-toggle opens #primary-nav cleanly without overflow');
  return lines.join('\n');
}

async function main() {
  const started = Date.now();
  if (!fs.existsSync(distDir)) {
    console.error(`ERROR: ${distDir} does not exist. Run "npm --prefix website run build" first.`);
    process.exit(1);
  }

  const { server, baseUrl } = await startStaticServer(distDir);
  let browser;
  const results = [];

  try {
    browser = await launchBrowser();

    for (const viewport of VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        reducedMotion: 'reduce',
      });
      await context.route('**/*', (route) => {
        const reqUrl = route.request().url();
        if (reqUrl.startsWith(baseUrl) || reqUrl.startsWith('data:') || reqUrl.startsWith('blob:')) {
          return route.continue();
        }
        if (route.request().resourceType() === 'stylesheet') {
          return route.fulfill({ status: 200, contentType: 'text/css', body: '' });
        }
        return route.abort();
      });

      const page = await context.newPage();
      for (const routePath of ROUTES) {
        const check = await runCheck(page, baseUrl, routePath, viewport);
        results.push(check);
      }
      await context.close();
    }
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }

  const elapsedSec = ((Date.now() - started) / 1000).toFixed(1);

  // Verify consistent .nav-island height across all routes at 1440x900
  const desktopHeights = results
    .filter((r) => r.viewport === '1440x900' && typeof r.navHeight === 'number')
    .map((r) => ({ route: r.route, height: r.navHeight }));
  if (desktopHeights.length > 1) {
    const sorted = [...desktopHeights.map((d) => d.height)].sort((a, b) => a - b);
    const minH = sorted[0];
    const maxH = sorted[sorted.length - 1];
    const medianH = sorted[Math.floor(sorted.length / 2)];
    if (maxH - minH > 2) {
      const detail = desktopHeights.map((d) => `${d.route}=${d.height}px`).join(', ');
      for (const r of results) {
        if (r.viewport === '1440x900' && typeof r.navHeight === 'number' && Math.abs(r.navHeight - medianH) > 2) {
          r.ok = false;
          r.errors.push(`.nav-island height drift at 1440x900: ${r.navHeight}px (median=${medianH}px, min=${minH}px, max=${maxH}px; all: ${detail})`);
        }
      }
    }
  }

  const failed = results.filter((r) => !r.ok);
  const passed = results.length - failed.length;

  console.log('\nLayout Check Summary');
  console.log('====================');
  console.log(formatSummaryTable(results));
  console.log(`\nChecks: ${passed}/${results.length} passed (${failed.length} failed) in ${elapsedSec}s`);

  if (failed.length > 0) {
    console.error('\nFailures:');
    for (const f of failed) {
      console.error(`  ${f.route} @ ${f.viewport}:`);
      for (const err of f.errors) {
        console.error(`    - ${err}`);
      }
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(`FATAL: ${err.message}`);
  process.exit(1);
});
