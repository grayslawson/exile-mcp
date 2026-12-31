import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/og');
const WIDTH = 1200;
const HEIGHT = 630;

const COLORS = {
  bg: '#08080e',
  surface: '#0f111a',
  surfaceAlt: '#141726',
  gold: '#d6ad60',
  goldBright: '#f2c977',
  teal: '#5ad2c5',
  crimson: '#e04f7f',
  emerald: '#58d6a3',
  blue: '#84b2ff',
  text: '#f3ecdd',
  dim: '#d4cab5',
  ash: '#8d8ea3',
};

function esc(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function approxTextWidth(text, fontSize, factor = 0.56) {
  return Math.ceil(String(text).length * fontSize * factor);
}

function logoMark(x, y, size) {
  const s = size / 64;
  return `
  <g transform="translate(${x}, ${y}) scale(${s.toFixed(4)})">
    <rect width="64" height="64" rx="14" fill="#131c30" stroke="rgba(214,173,96,0.45)" stroke-width="2"/>
    <circle cx="32" cy="32" r="20" fill="none" stroke="#e3bd80" stroke-width="2.4"/>
    <path d="M32 7v10m0 30v10M7 32h10m30 0h10" stroke="#e3bd80" stroke-width="2.4"/>
    <path d="m32 18 11 14-11 14-11-14z" fill="#84b2ff"/>
    <path d="m32 18 11 14-11 4z" fill="#415b91"/>
  </g>`;
}

function gridPattern() {
  const lines = [];
  for (let x = 0; x <= WIDTH; x += 60) {
    lines.push(`<line x1="${x}" y1="0" x2="${x}" y2="${HEIGHT}" />`);
  }
  for (let y = 0; y <= HEIGHT; y += 60) {
    lines.push(`<line x1="0" y1="${y}" x2="${WIDTH}" y2="${y}" />`);
  }
  return `<g stroke="rgba(243,236,221,0.032)" stroke-width="1">${lines.join('')}</g>`;
}

function cornerTicks(x, y, w, h, color = 'rgba(214,173,96,0.55)', len = 14) {
  return `
  <g stroke="${color}" stroke-width="2" fill="none" stroke-linecap="square">
    <path d="M${x} ${y + len} V${y} H${x + len}"/>
    <path d="M${x + w - len} ${y} H${x + w} V${y + len}"/>
    <path d="M${x} ${y + h - len} V${y + h} H${x + len}"/>
    <path d="M${x + w - len} ${y + h} H${x + w} V${y + h - len}"/>
  </g>`;
}

function renderPills(pills, startX, y) {
  const gap = 14;
  let cursorX = startX;
  const maxRight = 762;
  const rendered = [];

  for (const pill of pills) {
    const labelW = approxTextWidth(pill.label, 12, 0.72);
    const valueW = approxTextWidth(pill.value, 18, 0.62);
    const w = Math.max(132, Math.max(labelW, valueW) + 34);
    const clampedW = cursorX + w > maxRight ? Math.max(110, maxRight - cursorX) : w;
    const accent = pill.tone === 'teal' ? COLORS.teal : pill.tone === 'emerald' ? COLORS.emerald : COLORS.goldBright;
    const border =
      pill.tone === 'teal'
        ? 'rgba(90,210,197,0.42)'
        : pill.tone === 'emerald'
          ? 'rgba(88,214,163,0.42)'
          : 'rgba(214,173,96,0.42)';
    const bgTint =
      pill.tone === 'teal'
        ? 'rgba(90,210,197,0.065)'
        : pill.tone === 'emerald'
          ? 'rgba(88,214,163,0.065)'
          : 'rgba(214,173,96,0.065)';

    rendered.push(`
    <g transform="translate(${cursorX}, ${y})">
      <rect width="${clampedW}" height="68" rx="11" fill="#0f111c" stroke="${border}" stroke-width="1.4"/>
      <rect width="${clampedW}" height="68" rx="11" fill="${bgTint}"/>
      <rect x="0" y="14" width="3.5" height="40" rx="1.75" fill="${accent}"/>
      <text x="18" y="27" fill="${COLORS.ash}" font-family="'Segoe UI', Arial, sans-serif" font-size="11.5" font-weight="600" letter-spacing="1.2">${esc(pill.label.toUpperCase())}</text>
      <text x="18" y="52" fill="${COLORS.text}" font-family="'Cascadia Mono', Consolas, monospace" font-size="18.5" font-weight="700">${esc(pill.value)}</text>
    </g>`);

    cursorX += clampedW + gap;
  }

  return rendered.join('');
}

function renderArtworkRegex() {
  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(90,210,197,0.34)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(90,210,197,0.55)', 12)}
    <rect x="20" y="22" width="282" height="32" rx="8" fill="#131624" stroke="rgba(243,236,221,0.1)" stroke-width="1"/>
    <circle cx="36" cy="38" r="4.5" fill="#e04f7f"/>
    <circle cx="51" cy="38" r="4.5" fill="#d6ad60"/>
    <circle cx="66" cy="38" r="4.5" fill="#58d6a3"/>
    <text x="84" y="42" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="600">poe2-regex-compiler</text>

    <rect x="20" y="72" width="282" height="84" rx="10" fill="#080a12" stroke="rgba(214,173,96,0.45)" stroke-width="1.5"/>
    <text x="34" y="96" fill="#8d8ea3" font-family="'Segoe UI', Arial, sans-serif" font-size="10.5" font-weight="700" letter-spacing="1.4">COMPILED OUTPUT</text>
    <text x="34" y="128" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="22" font-weight="700">"!ele|no r|ch"</text>
    <text x="34" y="146" fill="#d6ad60" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">match: "pack"  exclude: 3 mods</text>

    <text x="22" y="184" fill="#d4cab5" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="600">LENGTH BUDGET</text>
    <text x="298" y="184" text-anchor="end" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">14 / 50</text>
    <rect x="20" y="194" width="282" height="10" rx="5" fill="#171a2b"/>
    <rect x="20" y="194" width="118" height="10" rx="5" fill="url(#tealGoldBar)"/>

    <g transform="translate(20, 224)">
      <rect width="135" height="44" rx="9" fill="#121623" stroke="rgba(88,214,163,0.45)" stroke-width="1.2"/>
      <circle cx="18" cy="22" r="5" fill="#58d6a3"/>
      <text x="30" y="20" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">0-FP PASS</text>
      <text x="30" y="34" fill="#8d8ea3" font-family="'Segoe UI', Arial, sans-serif" font-size="10">0 collisions</text>

      <rect x="147" width="135" height="44" rx="9" fill="#121623" stroke="rgba(214,173,96,0.4)" stroke-width="1.2"/>
      <circle cx="165" cy="22" r="5" fill="#f2c977"/>
      <text x="177" y="20" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">SANDBOX</text>
      <text x="177" y="34" fill="#8d8ea3" font-family="'Segoe UI', Arial, sans-serif" font-size="10">Live item test</text>
    </g>

    <g transform="translate(20, 286)">
      <rect width="282" height="32" rx="7" fill="#121524" stroke="rgba(243,236,221,0.08)"/>
      <text x="12" y="20" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">✓</text>
      <text x="30" y="20" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12.5" font-weight="600">Waystones</text>
      <text x="270" y="20" text-anchor="end" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">50c cap</text>
    </g>
    <g transform="translate(20, 326)">
      <rect width="282" height="32" rx="7" fill="#121524" stroke="rgba(243,236,221,0.08)"/>
      <text x="12" y="20" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">✓</text>
      <text x="30" y="20" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12.5" font-weight="600">Tablets &amp; Relics</text>
      <text x="270" y="20" text-anchor="end" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">poe2.re</text>
    </g>
    <g transform="translate(20, 366)">
      <rect width="282" height="24" rx="6" fill="transparent"/>
      <text x="141" y="16" text-anchor="middle" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" letter-spacing="1">VENDORS · STASH · RUNES</text>
    </g>
  </g>`;
}

function renderArtworkWar() {
  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <rect x="20" y="20" width="282" height="28" rx="7" fill="#141725" stroke="rgba(88,214,163,0.35)"/>
    <circle cx="36" cy="34" r="4.5" fill="#58d6a3"/>
    <text x="48" y="38" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1">LIVE FEED · 4 LEAGUES</text>

    <g transform="translate(161, 198)">
      <circle r="118" fill="none" stroke="rgba(214,173,96,0.14)" stroke-width="1"/>
      <circle r="84" fill="none" stroke="rgba(90,210,197,0.18)" stroke-width="1" stroke-dasharray="5 5"/>
      <circle r="48" fill="none" stroke="rgba(214,173,96,0.22)" stroke-width="1"/>
      <line x1="-118" y1="0" x2="118" y2="0" stroke="rgba(243,236,221,0.08)"/>
      <line x1="0" y1="-118" x2="0" y2="118" stroke="rgba(243,236,221,0.08)"/>

      <!-- Frontline edges -->
      <line x1="-74" y1="-54" x2="0" y2="-10" stroke="#f2c977" stroke-width="2.2" opacity="0.8"/>
      <line x1="78" y1="-34" x2="0" y2="-10" stroke="#5ad2c5" stroke-width="2.2" opacity="0.8"/>
      <line x1="0" y1="-10" x2="-12" y2="74" stroke="#e04f7f" stroke-width="2.2" opacity="0.8"/>
      <line x1="-74" y1="-54" x2="-12" y2="74" stroke="rgba(243,236,221,0.22)" stroke-width="1.2" stroke-dasharray="4 4"/>
      <line x1="78" y1="-34" x2="-12" y2="74" stroke="rgba(243,236,221,0.22)" stroke-width="1.2" stroke-dasharray="4 4"/>
      <line x1="-74" y1="-54" x2="78" y2="-34" stroke="rgba(243,236,221,0.22)" stroke-width="1.2" stroke-dasharray="4 4"/>

      <!-- Maraketh bastion -->
      <g transform="translate(-74, -54)">
        <circle r="21" fill="rgba(214,173,96,0.16)" stroke="#f2c977" stroke-width="2"/>
        <polygon points="0,-10 9,0 0,10 -9,0" fill="#f2c977"/>
      </g>
      <!-- Ezomyte bastion -->
      <g transform="translate(78, -34)">
        <circle r="21" fill="rgba(90,210,197,0.16)" stroke="#5ad2c5" stroke-width="2"/>
        <polygon points="0,-10 9,0 0,10 -9,0" fill="#5ad2c5"/>
      </g>
      <!-- Karui bastion -->
      <g transform="translate(-12, 74)">
        <circle r="21" fill="rgba(224,79,127,0.16)" stroke="#e04f7f" stroke-width="2"/>
        <polygon points="0,-10 9,0 0,10 -9,0" fill="#e04f7f"/>
      </g>
      <!-- Contested castle -->
      <g transform="translate(0, -10)">
        <circle r="16" fill="#08080e" stroke="#f3ecdd" stroke-width="2.2"/>
        <circle r="6" fill="#f2c977"/>
      </g>
    </g>

    <g transform="translate(20, 326)">
      <rect width="88" height="58" rx="9" fill="#121523" stroke="rgba(242,201,119,0.4)"/>
      <circle cx="15" cy="18" r="4" fill="#f2c977"/>
      <text x="25" y="21" fill="#f2c977" font-family="'Segoe UI', Arial, sans-serif" font-size="10.5" font-weight="700">MARAKETH</text>
      <text x="44" y="45" text-anchor="middle" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="13" font-weight="700">SIEGE</text>

      <rect x="97" width="88" height="58" rx="9" fill="#121523" stroke="rgba(90,210,197,0.4)"/>
      <circle cx="112" cy="18" r="4" fill="#5ad2c5"/>
      <text x="122" y="21" fill="#5ad2c5" font-family="'Segoe UI', Arial, sans-serif" font-size="10.5" font-weight="700">EZOMYTE</text>
      <text x="141" y="45" text-anchor="middle" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="13" font-weight="700">FRONT</text>

      <rect x="194" width="88" height="58" rx="9" fill="#121523" stroke="rgba(224,79,127,0.4)"/>
      <circle cx="213" cy="18" r="4" fill="#e04f7f"/>
      <text x="223" y="21" fill="#e04f7f" font-family="'Segoe UI', Arial, sans-serif" font-size="10.5" font-weight="700">KARUI</text>
      <text x="238" y="45" text-anchor="middle" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="13" font-weight="700">HOLD</text>
    </g>
  </g>`;
}

function renderArtworkCraft() {
  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <text x="24" y="40" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4">BELLMAN SSP MDP GRAPH</text>

    <!-- Decision tree -->
    <g stroke-width="2" fill="none">
      <path d="M161 92 L84 156" stroke="#58d6a3"/>
      <path d="M161 92 L238 156" stroke="#e04f7f" stroke-dasharray="4 4"/>
      <path d="M84 188 L84 228" stroke="#f2c977"/>
    </g>

    <rect x="82" y="58" width="158" height="36" rx="9" fill="#141826" stroke="#f2c977" stroke-width="1.6"/>
    <text x="161" y="81" text-anchor="middle" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="12.5" font-weight="700">STATE s₀ (ilvl 82)</text>

    <rect x="24" y="156" width="120" height="34" rx="8" fill="rgba(88,214,163,0.12)" stroke="#58d6a3" stroke-width="1.4"/>
    <text x="84" y="178" text-anchor="middle" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">OMEN + EXALT</text>

    <rect x="178" y="156" width="120" height="34" rx="8" fill="rgba(224,79,127,0.12)" stroke="#e04f7f" stroke-width="1.4"/>
    <text x="238" y="178" text-anchor="middle" fill="#e04f7f" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">BAIL / SELL</text>

    <rect x="24" y="226" width="274" height="34" rx="8" fill="#131726" stroke="rgba(214,173,96,0.42)" stroke-width="1.2"/>
    <text x="40" y="248" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">GATE CHECK:</text>
    <text x="284" y="248" text-anchor="end" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">0 DILUTION</text>

    <!-- EV bars -->
    <g transform="translate(24, 286)">
      <text x="0" y="14" fill="#d4cab5" font-family="'Segoe UI', Arial, sans-serif" font-size="11.5" font-weight="700">CRAFT EXPECTED COST</text>
      <text x="274" y="14" text-anchor="end" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">OPTIMAL</text>
      <rect y="24" width="274" height="14" rx="7" fill="#181c2e"/>
      <rect y="24" width="172" height="14" rx="7" fill="url(#tealGoldBar)"/>

      <text x="0" y="64" fill="#d4cab5" font-family="'Segoe UI', Arial, sans-serif" font-size="11.5" font-weight="700">BRICK / RE-BASE RISK</text>
      <text x="274" y="64" text-anchor="end" fill="#e04f7f" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">HIGH TRAP</text>
      <rect y="74" width="274" height="14" rx="7" fill="#181c2e"/>
      <rect y="74" width="246" height="14" rx="7" fill="#e04f7f" opacity="0.82"/>
    </g>
  </g>`;
}

function renderArtworkSpectres() {
  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(90,210,197,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(90,210,197,0.55)', 12)}

    <text x="161" y="38" text-anchor="middle" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4">SPIRIT POOL GAUGE</text>

    <g transform="translate(161, 152)">
      <circle r="86" fill="none" stroke="#181c2f" stroke-width="18"/>
      <circle r="86" fill="none" stroke="url(#tealGoldBar)" stroke-width="18" stroke-linecap="round"
              stroke-dasharray="405 540" transform="rotate(-135)"/>
      <circle r="60" fill="rgba(90,210,197,0.08)" stroke="rgba(90,210,197,0.34)" stroke-width="1.4"/>
      <polygon points="0,-42 28,0 0,42 -28,0" fill="rgba(90,210,197,0.12)" stroke="#5ad2c5" stroke-opacity="0.32" stroke-width="1.5"/>
      <text x="0" y="6" text-anchor="middle" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="27" font-weight="800">642</text>
      <text x="0" y="25" text-anchor="middle" fill="#5ad2c5" font-family="'Segoe UI', Arial, sans-serif" font-size="10.5" font-weight="700" letter-spacing="1.2">SPECTRES</text>
    </g>

    <g transform="translate(24, 266)">
      <rect width="274" height="32" rx="8" fill="#121523" stroke="rgba(90,210,197,0.28)"/>
      <text x="12" y="20" fill="#d4cab5" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Low Cost Swarm</text>
      <text x="262" y="20" text-anchor="end" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">16–39 sp</text>
    </g>
    <g transform="translate(24, 306)">
      <rect width="274" height="32" rx="8" fill="#121523" stroke="rgba(214,173,96,0.34)"/>
      <text x="12" y="20" fill="#d4cab5" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Mid Bracket Elites</text>
      <text x="262" y="20" text-anchor="end" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">40–79 sp</text>
    </g>
    <g transform="translate(24, 346)">
      <rect width="274" height="32" rx="8" fill="#121523" stroke="rgba(224,79,127,0.34)"/>
      <text x="12" y="20" fill="#d4cab5" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Apex Heavy Hitters</text>
      <text x="262" y="20" text-anchor="end" fill="#e04f7f" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">80–127 sp</text>
    </g>
  </g>`;
}

function renderArtworkAnoint() {
  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.38)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <text x="161" y="38" text-anchor="middle" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4">LIQUID EMOTION TRIAD</text>

    <g transform="translate(161, 162)">
      <circle r="86" fill="none" stroke="rgba(214,173,96,0.16)" stroke-width="1.2" stroke-dasharray="6 5"/>
      <polygon points="0,-64 60,44 -60,44" fill="rgba(214,173,96,0.06)" stroke="#d6ad60" stroke-width="2"/>

      <!-- Center jewel -->
      <polygon points="0,-16 14,4 0,24 -14,4" fill="rgba(242,201,119,0.22)" stroke="#f2c977" stroke-width="1.6"/>

      <!-- Top gem -->
      <circle cx="0" cy="-64" r="24" fill="#101320" stroke="#5ad2c5" stroke-width="2.4"/>
      <circle cx="0" cy="-64" r="10" fill="#5ad2c5"/>

      <!-- Right gem -->
      <circle cx="60" cy="44" r="24" fill="#101320" stroke="#f2c977" stroke-width="2.4"/>
      <circle cx="60" cy="44" r="10" fill="#f2c977"/>

      <!-- Left gem -->
      <circle cx="-60" cy="44" r="24" fill="#101320" stroke="#e04f7f" stroke-width="2.4"/>
      <circle cx="-60" cy="44" r="10" fill="#e04f7f"/>
    </g>

    <g transform="translate(24, 278)">
      <rect width="274" height="30" rx="7" fill="#121524" stroke="rgba(88,214,163,0.4)"/>
      <text x="12" y="19" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">#1</text>
      <text x="38" y="19" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Diluted · Liquid · Potent</text>
      <text x="262" y="19" text-anchor="end" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">LOW ex</text>
    </g>
    <g transform="translate(24, 316)">
      <rect width="274" height="30" rx="7" fill="#121524" stroke="rgba(214,173,96,0.3)"/>
      <text x="12" y="19" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">#2</text>
      <text x="38" y="19" fill="#d4cab5" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Concentrated Tier Rank</text>
      <text x="262" y="19" text-anchor="end" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">MID ex</text>
    </g>
    <g transform="translate(24, 354)">
      <rect width="274" height="30" rx="7" fill="#121524" stroke="rgba(243,236,221,0.1)"/>
      <text x="12" y="19" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">ALL</text>
      <text x="44" y="19" fill="#d4cab5" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">959 Notables Indexed</text>
      <text x="262" y="19" text-anchor="end" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">ex / div</text>
    </g>
  </g>`;
}

function renderArtworkTablets() {
  const tiles = [
    { name: 'BREACH', token: '"eac"', color: '#e04f7f' },
    { name: 'DELIRIUM', token: '"liri"', color: '#5ad2c5' },
    { name: 'RITUAL', token: '"tual"', color: '#f2c977' },
    { name: 'EXPED.', token: '"xped"', color: '#84b2ff' },
    { name: 'ABYSS', token: '"byss"', color: '#58d6a3' },
    { name: 'IRRAD.', token: '"rra"', color: '#f2c977' },
    { name: 'TEMPLE', token: '"empl"', color: '#e04f7f' },
    { name: 'OVERSEER', token: '"eer"', color: '#5ad2c5' },
  ];

  const tileMarkup = tiles
    .map((tile, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 22 + col * 144;
      const y = 62 + row * 64;
      return `
      <g transform="translate(${x}, ${y})">
        <rect width="134" height="54" rx="10" fill="#121523" stroke="${tile.color}" stroke-opacity="0.52" stroke-width="1.4"/>
        <rect x="10" y="10" width="8" height="34" rx="4" fill="${tile.color}" opacity="0.85"/>
        <text x="28" y="26" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">${tile.name}</text>
        <text x="28" y="42" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.5">${esc(tile.token)}</text>
      </g>`;
    })
    .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <text x="161" y="38" text-anchor="middle" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700" letter-spacing="1.4">8 PRECURSOR TABLET TYPES</text>
    ${tileMarkup}

    <rect x="22" y="330" width="278" height="52" rx="10" fill="rgba(88,214,163,0.09)" stroke="rgba(88,214,163,0.48)" stroke-width="1.5"/>
    <text x="161" y="352" text-anchor="middle" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="15" font-weight="800">56 VERIFIED REGEXES</text>
    <text x="161" y="371" text-anchor="middle" fill="#d4cab5" font-family="'Segoe UI', Arial, sans-serif" font-size="11.5">poe2.re-tested · &lt;= 50 chars each</text>
  </g>`;
}

function renderArtworkPrices() {
  const rows = [
    { name: 'Divine Orb', price: '120 ex', delta: '+4.2%', color: '#f2c977', trend: '#58d6a3' },
    { name: 'Fracturing Orb', price: '4.6 div', delta: '+1.8%', color: '#5ad2c5', trend: '#58d6a3' },
    { name: 'Omen of Whittling', price: '3.2 div', delta: '-0.9%', color: '#e04f7f', trend: '#e04f7f' },
    { name: 'Liquid Isolation', price: '2.0 div', delta: '+6.1%', color: '#84b2ff', trend: '#58d6a3' },
  ];
  const rowMarkup = rows
    .map(
      (r, idx) => `
    <g transform="translate(22, ${188 + idx * 48})">
      <rect width="278" height="40" rx="8" fill="#121524" stroke="rgba(243,236,221,0.09)"/>
      <circle cx="16" cy="20" r="4.5" fill="${r.color}"/>
      <text x="29" y="24" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">${esc(r.name)}</text>
      <text x="220" y="24" text-anchor="end" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">${esc(r.price)}</text>
      <text x="268" y="24" text-anchor="end" fill="${r.trend}" font-family="'Cascadia Mono', Consolas, monospace" font-size="10" font-weight="700">${esc(r.delta)}</text>
    </g>`,
    )
    .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <rect x="22" y="20" width="278" height="28" rx="7" fill="#141725" stroke="rgba(88,214,163,0.38)"/>
    <circle cx="38" cy="34" r="4.5" fill="#58d6a3"/>
    <text x="50" y="38" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1">15M EDGE CACHE · LIVE</text>

    <rect x="22" y="62" width="278" height="110" rx="10" fill="#090b13" stroke="rgba(90,210,197,0.28)"/>
    <path d="M36 146 L72 134 L106 140 L142 114 L178 122 L214 96 L250 102 L284 82" fill="none" stroke="url(#tealGoldBar)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M36 146 L72 134 L106 140 L142 114 L178 122 L214 96 L250 102 L284 82 L284 158 L36 158 Z" fill="rgba(90,210,197,0.09)"/>
    <circle cx="284" cy="82" r="5" fill="#f2c977" stroke="#08080e" stroke-width="2"/>
    <text x="36" y="84" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.5" font-weight="700" letter-spacing="1">EX/DIV INDEX</text>

    ${rowMarkup}
  </g>`;
}

function renderArtworkFilter() {
  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(88,214,163,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(88,214,163,0.52)', 12)}

    <rect x="22" y="20" width="278" height="30" rx="8" fill="#131726" stroke="rgba(243,236,221,0.1)"/>
    <text x="36" y="39" fill="#d4cab5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">filter-healer.ast</text>
    <rect x="224" y="26" width="66" height="18" rx="9" fill="rgba(88,214,163,0.16)" stroke="rgba(88,214,163,0.48)"/>
    <text x="257" y="38.5" text-anchor="middle" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10" font-weight="700">HEALED</text>

    <g transform="translate(22, 68)">
      <rect width="278" height="68" rx="9" fill="rgba(224,79,127,0.08)" stroke="rgba(224,79,127,0.38)"/>
      <text x="14" y="20" fill="#e04f7f" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.5" font-weight="700">- BROKEN LEGACY EA</text>
      <text x="14" y="39" fill="#ff9abb" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5">BaseType "Distilled Despair"</text>
      <text x="14" y="56" fill="#ff9abb" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">PlayAlertSound 24 350</text>
    </g>

    <g transform="translate(161, 152)">
      <polygon points="0,12 -10,-2 10,-2" fill="#58d6a3"/>
    </g>

    <g transform="translate(22, 174)">
      <rect width="278" height="68" rx="9" fill="rgba(88,214,163,0.09)" stroke="rgba(88,214,163,0.42)"/>
      <text x="14" y="20" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.5" font-weight="700">+ POE 2 1.0.1 CLEAN</text>
      <text x="14" y="39" fill="#b7f5db" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5">BaseType "Liquid Despair"</text>
      <text x="14" y="56" fill="#b7f5db" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">PlayAlertSound 8 300</text>
    </g>

    <g transform="translate(22, 262)">
      <rect width="278" height="32" rx="7" fill="#121524" stroke="rgba(243,236,221,0.08)"/>
      <text x="14" y="20" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">✓</text>
      <text x="32" y="20" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Strip Expert / Advanced</text>
    </g>
    <g transform="translate(22, 302)">
      <rect width="278" height="32" rx="7" fill="#121524" stroke="rgba(243,236,221,0.08)"/>
      <text x="14" y="20" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">✓</text>
      <text x="32" y="20" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Block Removed PoE 1 Rules</text>
    </g>
    <g transform="translate(22, 342)">
      <rect width="278" height="42" rx="9" fill="rgba(214,173,96,0.1)" stroke="rgba(214,173,96,0.42)"/>
      <text x="139" y="26" text-anchor="middle" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">AST VERDICT: SAFE TO LOAD</text>
    </g>
  </g>`;
}

function renderArtworkSpirit() {
  const skills = [
    { name: 'Raging Spirits', sp: '30', color: '#f2c977' },
    { name: 'Herald of Ice', sp: '30', color: '#5ad2c5' },
    { name: 'Ghost Dance', sp: '30', color: '#84b2ff' },
    { name: 'Blasphemy', sp: '60', color: '#e04f7f' },
  ];
  const bars = skills
    .map(
      (s, i) => `
    <g transform="translate(22, ${142 + i * 38})">
      <rect width="278" height="30" rx="7" fill="#121524" stroke="${s.color}" stroke-opacity="0.45"/>
      <rect x="0" y="6" width="4" height="18" rx="2" fill="${s.color}"/>
      <text x="16" y="19.5" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">${esc(s.name)}</text>
      <text x="264" y="19.5" text-anchor="end" fill="${s.color}" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">${s.sp} sp</text>
    </g>`,
    )
    .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(90,210,197,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(90,210,197,0.55)', 12)}

    <text x="161" y="36" text-anchor="middle" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4">0/1 KNAPSACK DP SOLVER</text>

    <g transform="translate(22, 54)">
      <rect width="278" height="72" rx="10" fill="#090b13" stroke="rgba(214,173,96,0.4)"/>
      <text x="16" y="24" fill="#8d8ea3" font-family="'Segoe UI', Arial, sans-serif" font-size="10.5" font-weight="700" letter-spacing="1">OPTIMAL ALLOCATION</text>
      <text x="16" y="51" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="22" font-weight="800">150 / 180 sp</text>
      <rect x="16" y="59" width="246" height="6" rx="3" fill="#181c2e"/>
      <rect x="16" y="59" width="205" height="6" rx="3" fill="url(#tealGoldBar)"/>
    </g>

    ${bars}

    <g transform="translate(22, 306)">
      <rect width="278" height="76" rx="10" fill="#121524" stroke="rgba(88,214,163,0.36)"/>
      <text x="16" y="22" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700">RUNE &amp; RESIST GAP FILL</text>
      <text x="16" y="42" fill="#d4cab5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">Fire: 75% ✓   Cold: 75% ✓</text>
      <text x="16" y="60" fill="#d4cab5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">Light: 75% ✓  Chaos: Tacati</text>
    </g>
  </g>`;
}

function renderArtworkForgemark() {
  const meters = [
    { lbl: 'REFORGES', val: '1 / 1', color: '#f2c977', bg: 'rgba(214,173,96,0.12)' },
    { lbl: 'BLOODVIALS', val: '1 / 1', color: '#e04f7f', bg: 'rgba(224,79,127,0.12)' },
    { lbl: 'CRAFTED ALLOY', val: '2 / 2', color: '#5ad2c5', bg: 'rgba(90,210,197,0.12)' },
    { lbl: 'RUNE SOCKETS', val: '2 / 2', color: '#58d6a3', bg: 'rgba(88,214,163,0.12)' },
  ];
  const mMarkup = meters
    .map((m, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = 22 + col * 144;
      const y = 58 + row * 68;
      return `
      <g transform="translate(${x}, ${y})">
        <rect width="134" height="58" rx="10" fill="${m.bg}" stroke="${m.color}" stroke-opacity="0.48" stroke-width="1.3"/>
        <text x="14" y="22" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="9.5" font-weight="700" letter-spacing="0.8">${m.lbl}</text>
        <text x="14" y="46" fill="${m.color}" font-family="'Cascadia Mono', Consolas, monospace" font-size="18.5" font-weight="800">${m.val}</text>
      </g>`;
    })
    .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.38)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <text x="161" y="36" text-anchor="middle" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4">VARRIC GUARDRAIL MATRIX</text>
    ${mMarkup}

    <g transform="translate(22, 206)">
      <rect width="278" height="36" rx="8" fill="#121524" stroke="rgba(243,236,221,0.1)"/>
      <text x="14" y="22" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">1.</text>
      <text x="34" y="22" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Runeforge Base FIRST</text>
    </g>
    <g transform="translate(22, 250)">
      <rect width="278" height="36" rx="8" fill="#121524" stroke="rgba(224,79,127,0.35)"/>
      <text x="14" y="22" fill="#e04f7f" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">2.</text>
      <text x="34" y="22" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Mark Forgemark + Bloodvial</text>
    </g>
    <g transform="translate(22, 294)">
      <rect width="278" height="36" rx="8" fill="#121524" stroke="rgba(90,210,197,0.35)"/>
      <text x="14" y="22" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">3.</text>
      <text x="34" y="22" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">Astrid's Rune + 2nd Alloy</text>
    </g>
    <g transform="translate(22, 342)">
      <rect width="278" height="40" rx="9" fill="rgba(88,214,163,0.1)" stroke="rgba(88,214,163,0.45)"/>
      <text x="139" y="25" text-anchor="middle" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">SAFE ORDER · 0 CONFLICTS</text>
    </g>
  </g>`;
}

function renderArtworkSupports() {
  const rows = [
    { name: 'Rapid Casting II', tag: 'RENAMED', color: '#f2c977', bg: 'rgba(214,173,96,0.14)' },
    { name: 'Elemental Pen.', tag: 'LIVE', color: '#58d6a3', bg: 'rgba(88,214,163,0.13)' },
    { name: "Rakiata's Flow", tag: '1-COPY', color: '#5ad2c5', bg: 'rgba(90,210,197,0.13)' },
    { name: 'Armour Break II', tag: 'REMOVED', color: '#e04f7f', bg: 'rgba(224,79,127,0.14)' },
    { name: 'Mirage Deadeye', tag: 'NO ORB', color: '#84b2ff', bg: 'rgba(132,178,255,0.13)' },
  ];
  const rMarkup = rows
    .map(
      (r, idx) => `
    <g transform="translate(22, ${64 + idx * 54})">
      <rect width="278" height="44" rx="9" fill="#121524" stroke="${r.color}" stroke-opacity="0.42"/>
      <text x="14" y="27" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12.5" font-weight="600">${esc(r.name)}</text>
      <rect x="194" y="11" width="72" height="22" rx="11" fill="${r.bg}" stroke="${r.color}" stroke-opacity="0.55"/>
      <text x="230" y="26" text-anchor="middle" fill="${r.color}" font-family="'Cascadia Mono', Consolas, monospace" font-size="9.5" font-weight="700">${esc(r.tag)}</text>
    </g>`,
    )
    .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(90,210,197,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(90,210,197,0.52)', 12)}

    <text x="161" y="38" text-anchor="middle" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.3">LINK LEGALITY AUDITOR</text>
    ${rMarkup}

    <rect x="22" y="340" width="278" height="44" rx="10" fill="rgba(214,173,96,0.09)" stroke="rgba(214,173,96,0.44)"/>
    <text x="161" y="366" text-anchor="middle" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">53 REMOVED · 1-COPY CAP</text>
  </g>`;
}

function renderArtworkChecklist() {
  const items = [
    { label: 'Beira · Cold Res', bonus: '+10% C', done: true, color: '#84b2ff' },
    { label: 'King In The Mists', bonus: '+30 sp', done: true, color: '#5ad2c5' },
    { label: 'Blackjaw · Fire Res', bonus: '+10% F', done: true, color: '#f2c977' },
    { label: 'Lythara · Interlude', bonus: '+40 sp', done: false, color: '#e04f7f' },
    { label: 'Siege Of Oriath', bonus: '+2 pts', done: false, color: '#58d6a3' },
  ];
  const iMarkup = items
    .map(
      (it, idx) => `
    <g transform="translate(22, ${120 + idx * 46})">
      <rect width="278" height="38" rx="8" fill="#121524" stroke="${it.done ? 'rgba(88,214,163,0.42)' : 'rgba(243,236,221,0.1)'}"/>
      <rect x="12" y="10" width="18" height="18" rx="5" fill="${it.done ? '#58d6a3' : '#080a12'}" stroke="${it.done ? '#58d6a3' : 'rgba(214,173,96,0.55)'}" stroke-width="1.4"/>
      ${it.done ? '<path d="M16 19 L19.5 22.5 L26 15.5" fill="none" stroke="#08080e" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>' : ''}
      <text x="40" y="23.5" fill="${it.done ? '#d4cab5' : '#f3ecdd'}" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">${esc(it.label)}</text>
      <text x="264" y="23.5" text-anchor="end" fill="${it.color}" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700">${esc(it.bonus)}</text>
    </g>`,
    )
    .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <text x="161" y="34" text-anchor="middle" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4">PERMANENT BONUSES</text>
    <g transform="translate(22, 48)">
      <rect width="278" height="58" rx="10" fill="#090b13" stroke="rgba(88,214,163,0.38)"/>
      <text x="16" y="26" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="19" font-weight="800">18 / 24</text>
      <text x="262" y="26" text-anchor="end" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">75% DONE</text>
      <rect x="16" y="38" width="246" height="8" rx="4" fill="#181c2e"/>
      <rect x="16" y="38" width="185" height="8" rx="4" fill="url(#tealGoldBar)"/>
    </g>

    ${iMarkup}

    <text x="161" y="376" text-anchor="middle" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="0.8">MULTI-CHAR · LOCALSTORAGE</text>
  </g>`;
}

function renderArtworkTimeless() {
  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(90,210,197,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(90,210,197,0.55)', 12)}

    <rect x="20" y="20" width="282" height="28" rx="7" fill="#141725" stroke="rgba(214,173,96,0.36)"/>
    <circle cx="36" cy="34" r="4.5" fill="#5ad2c5"/>
    <text x="48" y="38" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.8" font-weight="700" letter-spacing="1">TINYMT32 · RADIUS 1260</text>

    <g transform="translate(161, 178)">
      <circle r="102" fill="rgba(90,210,197,0.04)" stroke="rgba(90,210,197,0.28)" stroke-width="1.4" stroke-dasharray="6 5"/>
      <circle r="72" fill="none" stroke="rgba(214,173,96,0.28)" stroke-width="1.2"/>
      <circle r="40" fill="rgba(224,79,127,0.08)" stroke="rgba(224,79,127,0.42)" stroke-width="1.3"/>

      <line x1="-102" y1="0" x2="102" y2="0" stroke="rgba(243,236,221,0.08)"/>
      <line x1="0" y1="-102" x2="0" y2="102" stroke="rgba(243,236,221,0.08)"/>

      <!-- 3 Heroic Tragedy (Kalguur) nodes -->
      <circle cx="-62" cy="-36" r="10" fill="#101320" stroke="#5ad2c5" stroke-width="2.2"/>
      <circle cx="62" cy="-36" r="10" fill="#101320" stroke="#5ad2c5" stroke-width="2.2"/>
      <circle cx="0" cy="-72" r="10" fill="#101320" stroke="#5ad2c5" stroke-width="2.2"/>

      <!-- 5 Undying Hate (Abyssal) nodes -->
      <circle cx="-70" cy="24" r="8.5" fill="#101320" stroke="#e04f7f" stroke-width="2"/>
      <circle cx="-36" cy="64" r="8.5" fill="#101320" stroke="#e04f7f" stroke-width="2"/>
      <circle cx="0" cy="72" r="8.5" fill="#101320" stroke="#f2c977" stroke-width="2"/>
      <circle cx="36" cy="64" r="8.5" fill="#101320" stroke="#e04f7f" stroke-width="2"/>
      <circle cx="70" cy="24" r="8.5" fill="#101320" stroke="#e04f7f" stroke-width="2"/>

      <!-- Center socket jewel -->
      <polygon points="0,-24 22,0 0,24 -22,0" fill="rgba(242,201,119,0.2)" stroke="#f2c977" stroke-width="2"/>
      <polygon points="0,-10 9,0 0,10 -9,0" fill="#f2c977"/>
    </g>

    <g transform="translate(22, 298)">
      <rect width="134" height="40" rx="8" fill="#121524" stroke="rgba(90,210,197,0.4)"/>
      <text x="12" y="17" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="9.5" font-weight="700">HEROIC TRAGEDY</text>
      <text x="12" y="32" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">100–8,000</text>

      <rect x="144" width="134" height="40" rx="8" fill="#121524" stroke="rgba(224,79,127,0.4)"/>
      <text x="156" y="17" fill="#e04f7f" font-family="'Cascadia Mono', Consolas, monospace" font-size="9.5" font-weight="700">UNDYING HATE</text>
      <text x="156" y="32" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">79–30,977</text>
    </g>

    <rect x="22" y="348" width="278" height="38" rx="9" fill="rgba(88,214,163,0.1)" stroke="rgba(88,214,163,0.46)"/>
    <text x="161" y="371" text-anchor="middle" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">TRADE2 CHUNKS · 30 SEEDS/URL</text>
  </g>`;
}

function renderArtworkCommanders() {
  const frontRow = [
    { lbl: 'EZO', c: '#5ad2c5', bg: 'rgba(90,210,197,0.14)' },
    { lbl: 'EZO', c: '#5ad2c5', bg: 'rgba(90,210,197,0.14)' },
    { lbl: 'KAR', c: '#e04f7f', bg: 'rgba(224,79,127,0.14)' },
    { lbl: 'EMPTY', c: '#5a5b70', bg: 'rgba(255,255,255,0.03)' },
  ];
  const backRow = [
    { lbl: 'MRK', c: '#f2c977', bg: 'rgba(242,201,119,0.14)' },
    { lbl: 'SRPH', c: '#58d6a3', bg: 'rgba(88,214,163,0.14)' },
    { lbl: 'EMPTY', c: '#5a5b70', bg: 'rgba(255,255,255,0.03)' },
    { lbl: 'EMPTY', c: '#5a5b70', bg: 'rgba(255,255,255,0.03)' },
  ];
  const drawRow = (row, y) =>
    row
      .map((s, i) => {
        const x = 22 + i * 71;
        return `
      <g transform="translate(${x}, ${y})">
        <rect width="65" height="58" rx="9" fill="${s.bg}" stroke="${s.c}" stroke-opacity="${s.lbl === 'EMPTY' ? '0.35' : '0.68'}" stroke-dasharray="${s.lbl === 'EMPTY' ? '4 3' : 'none'}" stroke-width="1.4"/>
        <circle cx="32.5" cy="22" r="8" fill="none" stroke="${s.c}" stroke-width="1.6"/>
        <text x="32.5" y="45" text-anchor="middle" fill="${s.lbl === 'EMPTY' ? '#8d8ea3' : s.c}" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.5" font-weight="700">${s.lbl}</text>
      </g>`;
      })
      .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <text x="161" y="34" text-anchor="middle" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11" font-weight="700" letter-spacing="1.4">2-ROW ARMY DEPLOYMENT</text>

    <text x="24" y="60" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10" font-weight="700" letter-spacing="1.1">FRONT ROW · TANKS &amp; SUSTAIN</text>
    ${drawRow(frontRow, 68)}

    <text x="24" y="148" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10" font-weight="700" letter-spacing="1.1">BACK ROW · RANGED &amp; ELITES</text>
    ${drawRow(backRow, 156)}

    <g transform="translate(22, 234)">
      <rect width="278" height="72" rx="10" fill="#090b13" stroke="rgba(90,210,197,0.32)"/>
      <text x="14" y="21" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10" font-weight="700" letter-spacing="0.9">ENEMY DE-SCALING METER</text>
      <text x="14" y="42" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">NORM ~50%</text>
      <text x="264" y="42" text-anchor="end" fill="#e04f7f" font-family="'Cascadia Mono', Consolas, monospace" font-size="12" font-weight="700">FIRE ~75%</text>
      <rect x="14" y="51" width="250" height="8" rx="4" fill="#181c2e"/>
      <rect x="14" y="51" width="128" height="8" rx="4" fill="#5ad2c5"/>
      <rect x="142" y="51" width="60" height="8" rx="4" fill="#e04f7f" opacity="0.8"/>
    </g>

    <g transform="translate(22, 318)">
      <rect width="278" height="66" rx="10" fill="rgba(214,173,96,0.08)" stroke="rgba(214,173,96,0.4)"/>
      <text x="14" y="22" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.5" font-weight="700">RECRUITMENT CAP BREAKPOINT</text>
      <text x="14" y="48" fill="#f3ecdd" font-family="'Cascadia Mono', Consolas, monospace" font-size="18" font-weight="800">3,031 → 1,000</text>
      <text x="264" y="48" text-anchor="end" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">MAX CAP</text>
    </g>
  </g>`;
}

function renderArtworkPob() {
  const checks = [
    { name: 'Pinnacle Boss Config', tag: 'FLAGGED', color: '#f2c977', bg: 'rgba(214,173,96,0.14)' },
    { name: 'Weapon Set Block (50%)', tag: 'DESYNC', color: '#e04f7f', bg: 'rgba(224,79,127,0.14)' },
    { name: '10× Armour Slam Rule', tag: 'AUDITED', color: '#5ad2c5', bg: 'rgba(90,210,197,0.13)' },
    { name: 'Lineage 1-Copy Cap', tag: 'PASS', color: '#58d6a3', bg: 'rgba(88,214,163,0.13)' },
  ];
  const rows = checks
    .map(
      (c, i) => `
    <g transform="translate(22, ${172 + i * 42})">
      <rect width="278" height="34" rx="8" fill="#121524" stroke="${c.color}" stroke-opacity="0.42"/>
      <text x="12" y="21.5" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="11.8" font-weight="600">${esc(c.name)}</text>
      <rect x="200" y="7" width="68" height="20" rx="10" fill="${c.bg}" stroke="${c.color}" stroke-opacity="0.55"/>
      <text x="234" y="20.5" text-anchor="middle" fill="${c.color}" font-family="'Cascadia Mono', Consolas, monospace" font-size="9.2" font-weight="700">${esc(c.tag)}</text>
    </g>`,
    )
    .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(90,210,197,0.36)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(90,210,197,0.52)', 12)}

    <rect x="22" y="20" width="278" height="28" rx="7" fill="#141725" stroke="rgba(88,214,163,0.38)"/>
    <circle cx="38" cy="34" r="4.5" fill="#58d6a3"/>
    <text x="50" y="38" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.8" font-weight="700" letter-spacing="1">100% LOCAL · ZERO UPLOAD</text>

    <g transform="translate(22, 62)">
      <rect width="278" height="96" rx="10" fill="#090b13" stroke="rgba(214,173,96,0.38)"/>
      <text x="14" y="22" fill="#8d8ea3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10" font-weight="700" letter-spacing="1">PINNACLE DPS DEWATER</text>
      <text x="14" y="42" fill="#e04f7f" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">SHEET INFLATED</text>
      <rect x="14" y="48" width="250" height="8" rx="4" fill="#181c2e"/>
      <rect x="14" y="48" width="232" height="8" rx="4" fill="#e04f7f" opacity="0.78"/>
      <text x="14" y="72" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700">TRUE PINNACLE</text>
      <rect x="14" y="78" width="250" height="8" rx="4" fill="#181c2e"/>
      <rect x="14" y="78" width="136" height="8" rx="4" fill="url(#tealGoldBar)"/>
    </g>

    ${rows}

    <rect x="22" y="348" width="278" height="38" rx="9" fill="rgba(214,173,96,0.09)" stroke="rgba(214,173,96,0.44)"/>
    <text x="161" y="371" text-anchor="middle" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.2" font-weight="700">BASE64 &amp; XML · DECOMPRESSIONSTREAM</text>
  </g>`;
}

function renderArtworkBosses() {
  const bosses = [
    { name: 'Arbiter of Ash', verdict: 'RUN', color: '#58d6a3', bg: 'rgba(88,214,163,0.13)' },
    { name: 'King in the Mists', verdict: 'RUN', color: '#58d6a3', bg: 'rgba(88,214,163,0.13)' },
    { name: 'Olroth (Aberration)', verdict: 'VAR', color: '#f2c977', bg: 'rgba(214,173,96,0.14)' },
    { name: 'Xesht / Simulacrum', verdict: 'VAR', color: '#5ad2c5', bg: 'rgba(90,210,197,0.13)' },
    { name: 'Vessel of Kulemak', verdict: 'SELL', color: '#e04f7f', bg: 'rgba(224,79,127,0.14)' },
  ];
  const rows = bosses
    .map(
      (b, i) => `
    <g transform="translate(22, ${62 + i * 48})">
      <rect width="278" height="40" rx="8" fill="#121524" stroke="${b.color}" stroke-opacity="0.4"/>
      <circle cx="15" cy="20" r="4" fill="${b.color}"/>
      <text x="27" y="24" fill="#f3ecdd" font-family="'Segoe UI', Arial, sans-serif" font-size="12" font-weight="600">${esc(b.name)}</text>
      <rect x="210" y="9" width="58" height="22" rx="11" fill="${b.bg}" stroke="${b.color}" stroke-opacity="0.55"/>
      <text x="239" y="24" text-anchor="middle" fill="${b.color}" font-family="'Cascadia Mono', Consolas, monospace" font-size="10" font-weight="700">${b.verdict}</text>
    </g>`,
    )
    .join('');

  return `
  <g transform="translate(806, 82)">
    <rect width="322" height="406" rx="16" fill="#0c0e17" stroke="rgba(214,173,96,0.38)" stroke-width="1.5"/>
    ${cornerTicks(10, 10, 302, 386, 'rgba(214,173,96,0.55)', 12)}

    <rect x="22" y="20" width="278" height="28" rx="7" fill="#141725" stroke="rgba(88,214,163,0.38)"/>
    <circle cx="38" cy="34" r="4.5" fill="#58d6a3"/>
    <text x="50" y="38" fill="#58d6a3" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.8" font-weight="700" letter-spacing="1">8 BOSSES · 15M LIVE KEYS</text>

    ${rows}

    <g transform="translate(22, 312)">
      <rect width="278" height="72" rx="10" fill="#090b13" stroke="rgba(90,210,197,0.35)"/>
      <text x="14" y="22" fill="#f2c977" font-family="'Cascadia Mono', Consolas, monospace" font-size="10.5" font-weight="700">MAX-HIT SURVIVAL MATRIX</text>
      <text x="14" y="42" fill="#d4cab5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">Phys: A / (A + 10·Hit) ≤ 90%</text>
      <text x="14" y="59" fill="#5ad2c5" font-family="'Cascadia Mono', Consolas, monospace" font-size="11">Chaos: 2× ES Overflow Check</text>
    </g>
  </g>`;
}

const CARDS = [
  {
    slug: 'regex',
    route: 'regex/',
    badge: 'TOOL · 0-FP COMPILER',
    accent: COLORS.teal,
    titleLines: ['PoE 2 Regex Studio'],
    titleSize: 58,
    subtitle: 'Waystones · Tablets · Relics · Vendors',
    pills: [
      { label: 'Accuracy', value: '0-FP Verified', tone: 'emerald' },
      { label: 'Limit', value: '<=50 Chars', tone: 'teal' },
      { label: 'Sandbox', value: 'Live Tester', tone: 'gold' },
    ],
    footerRight: 'FREE · ZERO-BACKEND · POE 2 1.0.1',
    artwork: renderArtworkRegex,
  },
  {
    slug: 'war',
    route: 'war/',
    badge: 'LIVE MAP · 4 LEAGUES',
    accent: COLORS.goldBright,
    titleLines: ['Live Conquerors', 'War Map'],
    titleSize: 54,
    subtitle: 'Maraketh · Ezomyte · Karui Castles',
    pills: [
      { label: 'Feed', value: 'Real-Time', tone: 'emerald' },
      { label: 'Coverage', value: '4 Leagues', tone: 'gold' },
      { label: 'Factions', value: '3 Castles', tone: 'teal' },
    ],
    footerRight: 'FREE · REAL-TIME CONQUERORS CDN',
    artwork: renderArtworkWar,
  },
  {
    slug: 'craft',
    route: 'craft/',
    badge: 'TOOL · EV & ILVL COACH',
    accent: COLORS.goldBright,
    titleLines: ['Mid-Craft EV Coach'],
    titleSize: 58,
    subtitle: 'Bellman SSP MDP · ilvl Dilution Checks',
    pills: [
      { label: 'Savings', value: 'Save 20+ div', tone: 'gold' },
      { label: 'Solver', value: 'Exact MDP', tone: 'teal' },
      { label: 'Safety', value: 'Trap Checks', tone: 'emerald' },
    ],
    footerRight: 'FREE · CTRL+C ITEM PARSER · 1.0.1',
    artwork: renderArtworkCraft,
  },
  {
    slug: 'spectres',
    route: 'spectres/',
    badge: 'DATABASE · SUMMONER',
    accent: COLORS.teal,
    titleLines: ['Bind Spectre', 'Database'],
    titleSize: 55,
    subtitle: '642 PoE 2 1.0.1 Spectres',
    pills: [
      { label: 'Indexed', value: '642 Monsters', tone: 'teal' },
      { label: 'Spirit', value: '16–127 Cost', tone: 'gold' },
      { label: 'Planner', value: 'Pool Calc', tone: 'emerald' },
    ],
    footerRight: 'FREE · SPIRIT POOL CALCULATOR',
    artwork: renderArtworkSpectres,
  },
  {
    slug: 'anoint',
    route: 'anoint/',
    badge: 'TOOL · LIQUID EMOTIONS',
    accent: COLORS.goldBright,
    titleLines: ['Anoint Recipe', 'Finder'],
    titleSize: 55,
    subtitle: '959 Notables · Liquid Emotion Prices',
    pills: [
      { label: 'Notables', value: '959 Recipes', tone: 'gold' },
      { label: 'Ranking', value: 'ex/div Cost', tone: 'emerald' },
      { label: 'Pricing', value: 'Live Tiers', tone: 'teal' },
    ],
    footerRight: 'FREE · CHEAPEST EX/DIV RANKING',
    artwork: renderArtworkAnoint,
  },
  {
    slug: 'tablet-rolling',
    route: 'crafting/tablet-rolling/',
    badge: 'PLAYBOOK · ENDGAME JUICE',
    accent: COLORS.goldBright,
    titleLines: ['Tablet Rolling', 'Regex Playbook'],
    titleSize: 52,
    subtitle: 'All 8 Precursor Tablet Types',
    pills: [
      { label: 'Verified', value: '56 Regexes', tone: 'emerald' },
      { label: 'Source', value: 'poe2.re', tone: 'teal' },
      { label: 'Budget', value: '<=50c Each', tone: 'gold' },
    ],
    footerRight: 'FREE · ALL 8 TABLET TYPES · 1.0.1',
    artwork: renderArtworkTablets,
  },
  {
    slug: 'prices',
    route: 'prices/',
    badge: 'LIVE MARKET · 15M CACHE',
    accent: COLORS.goldBright,
    titleLines: ['Currency, Omens &', 'Emotions Prices'],
    titleSize: 51,
    subtitle: 'Live PoE 2 1.0.1 Market Feed (15m Edge Cache)',
    pills: [
      { label: 'Refresh', value: '15m Edge', tone: 'emerald' },
      { label: 'Coverage', value: 'Omens & Liq.', tone: 'gold' },
      { label: 'Source', value: 'poe2scout', tone: 'teal' },
    ],
    footerRight: 'LIVE · 15M EDGE CACHE · POE 2 1.0.1',
    artwork: renderArtworkPrices,
  },
  {
    slug: 'filter',
    route: 'filter/',
    badge: 'TOOL · AST VALIDATOR',
    accent: COLORS.emerald,
    titleLines: ['Loot Filter Error', 'Healer & Validator'],
    titleSize: 52,
    subtitle: 'Fix Distilled → Liquid · Expert Bases · Sounds',
    pills: [
      { label: 'Renames', value: '13 Emotions', tone: 'gold' },
      { label: 'Engine', value: 'AST Audit', tone: 'teal' },
      { label: 'Output', value: '1-Click Fix', tone: 'emerald' },
    ],
    footerRight: 'FREE · ZERO-BACKEND · POE 2 1.0.1',
    artwork: renderArtworkFilter,
  },
  {
    slug: 'spirit',
    route: 'spirit/',
    badge: 'SOLVER · 0/1 KNAPSACK',
    accent: COLORS.teal,
    titleLines: ['Spirit & Rune', 'Knapsack Solver'],
    titleSize: 54,
    subtitle: 'Exact DP Allocation · Resist & Attribute Gaps',
    pills: [
      { label: 'Solver', value: 'Exact 0/1 DP', tone: 'teal' },
      { label: 'Pool', value: '30+ Skills', tone: 'gold' },
      { label: 'Sockets', value: 'Live Runes', tone: 'emerald' },
    ],
    footerRight: 'FREE · LIVE-CATALOG RUNES · 1.0.1',
    artwork: renderArtworkSpirit,
  },
  {
    slug: 'forgemark',
    route: 'forgemark/',
    badge: 'PLANNER · CONQUERORS 1.0',
    accent: COLORS.goldBright,
    titleLines: ['Forgemark &', 'Runeforging Planner'],
    titleSize: 52,
    subtitle: '13 Forgemarks · 4 Bloodvials · 13 Alloys · 15 Runes',
    pills: [
      { label: 'Slots', value: '19 Item Bases', tone: 'gold' },
      { label: 'Guardrail', value: 'Order Check', tone: 'emerald' },
      { label: 'Updates', value: '1.0.0c Ready', tone: 'teal' },
    ],
    footerRight: 'FREE · CONFLICT GUARDRAILS · 1.0.1',
    artwork: renderArtworkForgemark,
  },
  {
    slug: 'supports',
    route: 'supports/',
    badge: 'AUDITOR · LINK LEGALITY',
    accent: COLORS.teal,
    titleLines: ['Support Gem &', 'Lineage Cap Checker'],
    titleSize: 52,
    subtitle: '53 Removed Gems · 1.0.1 Renames · 1-Copy Cap',
    pills: [
      { label: 'Removed', value: '53 Flagged', tone: 'gold' },
      { label: 'Lineage', value: '1-Copy Cap', tone: 'teal' },
      { label: 'Auto-Fix', value: '1.0 Renames', tone: 'emerald' },
    ],
    footerRight: 'FREE · MULTI-SKILL AUDITOR · 1.0.1',
    artwork: renderArtworkSupports,
  },
  {
    slug: 'checklist',
    route: 'checklist/',
    badge: 'TRACKER · ZERO-LOGIN',
    accent: COLORS.goldBright,
    titleLines: ['Campaign Bonus', 'Checklist Tracker'],
    titleSize: 52,
    subtitle: '24 Quests · +18 Pts · +100 Spirit · +30% Ele Res',
    pills: [
      { label: 'Quests', value: '24 Bonuses', tone: 'gold' },
      { label: 'Spirit', value: '+100 Total', tone: 'teal' },
      { label: 'Storage', value: 'Multi-Char', tone: 'emerald' },
    ],
    footerRight: 'FREE · LOCALSTORAGE · POE 2 1.0.1',
    artwork: renderArtworkChecklist,
  },
  {
    slug: 'timeless',
    route: 'timeless/',
    badge: 'SOLVER · TINYMT32 SEEDS',
    accent: COLORS.teal,
    titleLines: ['Timeless Jewel', 'Seed Solver'],
    titleSize: 54,
    subtitle: 'Heroic Tragedy · Undying Hate · Trade2 Links',
    pills: [
      { label: 'Leaders', value: '8 Keystones', tone: 'teal' },
      { label: 'Radius', value: '1260 Units', tone: 'gold' },
      { label: 'Queries', value: '30/Chunk', tone: 'emerald' },
    ],
    footerRight: 'FREE · ZERO-API-QUOTA · POE 2 1.0.1',
    artwork: renderArtworkTimeless,
  },
  {
    slug: 'commanders',
    route: 'commanders/',
    badge: 'PLANNER · CONQUERORS 1.0.1',
    accent: COLORS.goldBright,
    titleLines: ['Army & Commander', 'ROI Planner'],
    titleSize: 52,
    subtitle: '2-Row Front/Back Grid · Enemy De-Scaling',
    pills: [
      { label: 'Grid', value: '2×4 Slots', tone: 'gold' },
      { label: 'Scaling', value: '~50% / ~75%', tone: 'teal' },
      { label: 'Cap', value: '3,031 Power', tone: 'emerald' },
    ],
    footerRight: 'FREE · OFFLINE WAYSTONE ROI · 1.0.1',
    artwork: renderArtworkCommanders,
  },
  {
    slug: 'pob',
    route: 'pob/',
    badge: 'AUDITOR · ZERO UPLOAD',
    accent: COLORS.teal,
    titleLines: ['PoB2 Paste Auditor', '& DPS Dewaterer'],
    titleSize: 52,
    subtitle: 'Pinnacle Config · Block Desync · Lineage Cap',
    pills: [
      { label: 'Privacy', value: '100% Local', tone: 'emerald' },
      { label: 'Armour', value: '10× Slam', tone: 'gold' },
      { label: 'Lineage', value: '1-Copy Cap', tone: 'teal' },
    ],
    footerRight: 'FREE · CLIENT-SIDE XML · POE 2 1.0.1',
    artwork: renderArtworkPob,
  },
  {
    slug: 'bosses',
    route: 'bosses/',
    badge: 'MATRIX · LIVE 15M CACHE',
    accent: COLORS.goldBright,
    titleLines: ['Pinnacle Boss', 'Run vs Sell EV'],
    titleSize: 53,
    subtitle: '8 Bosses · Live Key Costs · Max-Hit Checks',
    pills: [
      { label: 'Cache', value: '15m Live', tone: 'emerald' },
      { label: 'Verdicts', value: 'Run / Sell', tone: 'gold' },
      { label: 'Chaos ES', value: '2× Rule', tone: 'teal' },
    ],
    footerRight: 'LIVE · POE2SCOUT KEYS · POE 2 1.0.1',
    artwork: renderArtworkBosses,
  },
];

function buildSvg(card) {
  const isTwoLine = card.titleLines.length === 2;
  const titleMarkup = isTwoLine
    ? `
    <text x="68" y="232" fill="${COLORS.text}" font-family="Georgia, 'Times New Roman', serif" font-size="${card.titleSize}" font-weight="700" letter-spacing="-0.6">${esc(card.titleLines[0])}</text>
    <text x="68" y="292" fill="${COLORS.text}" font-family="Georgia, 'Times New Roman', serif" font-size="${card.titleSize}" font-weight="700" letter-spacing="-0.6">${esc(card.titleLines[1])}</text>`
    : `
    <text x="68" y="256" fill="${COLORS.text}" font-family="Georgia, 'Times New Roman', serif" font-size="${card.titleSize}" font-weight="700" letter-spacing="-0.8">${esc(card.titleLines[0])}</text>`;

  const ruleY = isTwoLine ? 316 : 292;
  const subY = isTwoLine ? 360 : 344;
  const badgeW = Math.max(180, approxTextWidth(card.badge, 12, 0.78) + 34);
  const glowColor = card.accent === COLORS.teal ? 'rgba(90,210,197,0.16)' : 'rgba(214,173,96,0.18)';
  const secondaryGlow = card.accent === COLORS.teal ? 'rgba(214,173,96,0.12)' : 'rgba(90,210,197,0.11)';

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#07070d"/>
      <stop offset="52%" stop-color="#0c0e18"/>
      <stop offset="100%" stop-color="#080a12"/>
    </linearGradient>
    <radialGradient id="topGlow" cx="78%" cy="18%" r="48%">
      <stop offset="0%" stop-color="${glowColor}"/>
      <stop offset="100%" stop-color="rgba(8,8,14,0)"/>
    </radialGradient>
    <radialGradient id="bottomGlow" cx="18%" cy="88%" r="44%">
      <stop offset="0%" stop-color="${secondaryGlow}"/>
      <stop offset="100%" stop-color="rgba(8,8,14,0)"/>
    </radialGradient>
    <linearGradient id="topAccent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#d6ad60"/>
      <stop offset="48%" stop-color="#f2c977"/>
      <stop offset="100%" stop-color="#5ad2c5"/>
    </linearGradient>
    <linearGradient id="tealGoldBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#5ad2c5"/>
      <stop offset="100%" stop-color="#f2c977"/>
    </linearGradient>
    <clipPath id="frameClip">
      <rect x="24" y="24" width="1152" height="582" rx="20"/>
    </clipPath>
  </defs>

  <!-- Base obsidian canvas -->
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bgGrad)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#topGlow)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#bottomGlow)"/>
  ${gridPattern()}

  <!-- Outer card frame -->
  <g clip-path="url(#frameClip)">
    <rect x="24" y="24" width="1152" height="582" rx="20" fill="rgba(12,14,22,0.42)"/>
    <rect x="24" y="24" width="1152" height="6" fill="url(#topAccent)"/>
    <rect x="24" y="528" width="1152" height="78" fill="rgba(7,8,14,0.72)"/>
  </g>
  <rect x="24" y="24" width="1152" height="582" rx="20" fill="none" stroke="rgba(214,173,96,0.28)" stroke-width="1.5"/>

  <!-- Eyebrow brand bar -->
  ${logoMark(68, 66, 38)}
  <text x="120" y="91" fill="${COLORS.goldBright}" font-family="'Cascadia Mono', Consolas, monospace" font-size="16" font-weight="700" letter-spacing="2.2">EXILE-MCP</text>
  <circle cx="248" cy="85" r="2.8" fill="rgba(243,236,221,0.38)"/>
  <text x="264" y="91" fill="${COLORS.teal}" font-family="'Cascadia Mono', Consolas, monospace" font-size="15.5" font-weight="700" letter-spacing="1.6">POE 2 1.0.1</text>

  <!-- Category pill -->
  <rect x="68" y="132" width="${badgeW}" height="30" rx="15" fill="rgba(214,173,96,0.09)" stroke="rgba(214,173,96,0.38)" stroke-width="1.2"/>
  <circle cx="85" cy="147" r="3.5" fill="${card.accent}"/>
  <text x="97" y="151" fill="${COLORS.goldBright}" font-family="'Cascadia Mono', Consolas, monospace" font-size="11.5" font-weight="700" letter-spacing="1.3">${esc(card.badge)}</text>

  <!-- Main title -->
  ${titleMarkup}

  <!-- Accent divider -->
  <rect x="68" y="${ruleY}" width="112" height="3.5" rx="2" fill="url(#topAccent)"/>

  <!-- Subtitle -->
  <text x="68" y="${subY}" fill="${COLORS.dim}" font-family="'Segoe UI', Arial, sans-serif" font-size="25" font-weight="500">${esc(card.subtitle)}</text>

  <!-- Metric pills -->
  ${renderPills(card.pills, 68, 408)}

  <!-- Right bespoke graphic -->
  ${card.artwork()}

  <!-- Footer divider + bar -->
  <line x1="24" y1="528" x2="1176" y2="528" stroke="rgba(214,173,96,0.24)" stroke-width="1.2"/>
  <text x="68" y="575" fill="${COLORS.goldBright}" font-family="'Cascadia Mono', Consolas, monospace" font-size="21" font-weight="700">exilemcp.com/${esc(card.route)}</text>
  <text x="1128" y="574" text-anchor="end" fill="${COLORS.ash}" font-family="'Cascadia Mono', Consolas, monospace" font-size="13.5" font-weight="600" letter-spacing="1.4">${esc(card.footerRight)}</text>
</svg>`;
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (const card of CARDS) {
    const svg = buildSvg(card);
    const outPath = path.join(OUT_DIR, `${card.slug}.png`);
    const buf = await sharp(Buffer.from(svg), { density: 144 })
      .resize(WIDTH, HEIGHT)
      .png({ compressionLevel: 9, palette: false })
      .toBuffer();

    fs.writeFileSync(outPath, buf);
    const meta = await sharp(outPath).metadata();
    console.log(
      `generated ${path.relative(process.cwd(), outPath)}: ${meta.width}x${meta.height} (${buf.length} bytes)`,
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
