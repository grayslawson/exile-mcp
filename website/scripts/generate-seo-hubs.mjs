#!/usr/bin/env node
/**
 * Programmatic SEO Hubs Generator for exilemcp.com (PoE 2 1.0.1).
 * Pure zero-dependency Node ESM, idempotent, deterministic.
 *
 * Generates:
 *   1. Per-slot Crafting Mod-Pool & ilvl Sweetspot pages:
 *      website/public/crafting/mod-pools/index.html + 29 slot pages
 *   2. Liquid Emotion Anoint Hub pages:
 *      website/public/anoint/emotion/index.html + 13 recipe emotion pages
 *      (index also documents all 13 Ancient Liquid Emotions for Time-Lost Jewels)
 *   3. Static Spectre Spirit-Bracket Hub pages:
 *      website/public/spectres/spirit/index.html + 4 bracket pages (all 642 spectres)
 *
 * Runs automatically before `astro build` so @astrojs/sitemap & Pagefind index every page.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEBSITE_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(WEBSITE_DIR, '..');
const PUBLIC_DIR = path.join(WEBSITE_DIR, 'public');

const MOD_POOLS_PATH = path.join(REPO_ROOT, 'data', 'mod-pools-1.0.json.gz');
const ANOINTS_PATH = path.join(PUBLIC_DIR, 'data', 'anoints-1.0.json');
const SPECTRES_PATH = path.join(PUBLIC_DIR, 'data', 'spectres-1.0.json');
const LIVE_PRICES_PATH = path.join(PUBLIC_DIR, 'data', 'live-prices.json');

const OUT_MOD_POOLS = path.join(PUBLIC_DIR, 'crafting', 'mod-pools');
const OUT_ANOINT_EMOTIONS = path.join(PUBLIC_DIR, 'anoint', 'emotion');
const OUT_SPECTRE_SPIRIT = path.join(PUBLIC_DIR, 'spectres', 'spirit');

const SITE_URL = 'https://exilemcp.com';
const PATCH = '1.0.1';
const LAST_UPDATED = '2026-12-28';

// Exact baseline fallback estimates in exalted orbs matching website/public/anoint/index.html
const BASELINE_EMOTION_PRICES_EX = {
  'Diluted Liquid Ire': 0.5,
  'Diluted Liquid Guilt': 0.5,
  'Diluted Liquid Greed': 1,
  'Liquid Paranoia': 2,
  'Liquid Envy': 2,
  'Liquid Disgust': 3,
  'Liquid Despair': 5,
  'Concentrated Liquid Fear': 18,
  'Concentrated Liquid Suffering': 45,
  'Concentrated Liquid Isolation': 240,
  'Potent Liquid Melancholy': 180,
  'Potent Liquid Ferocity': 300,
  'Potent Liquid Contempt': 420,
};

// All 13 Ancient Liquid Emotions (PoE 2 1.0.1 live catalog — Time-Lost / Radius Jewel crafting, NOT amulet anointing)
const ANCIENT_LIQUID_EMOTIONS = [
  { name: 'Ancient Diluted Liquid Ire', tier: 'Diluted' },
  { name: 'Ancient Diluted Liquid Guilt', tier: 'Diluted' },
  { name: 'Ancient Diluted Liquid Greed', tier: 'Diluted' },
  { name: 'Ancient Liquid Paranoia', tier: 'Standard' },
  { name: 'Ancient Liquid Envy', tier: 'Standard' },
  { name: 'Ancient Liquid Disgust', tier: 'Standard' },
  { name: 'Ancient Liquid Despair', tier: 'Standard' },
  { name: 'Ancient Concentrated Liquid Fear', tier: 'Concentrated' },
  { name: 'Ancient Concentrated Liquid Suffering', tier: 'Concentrated' },
  { name: 'Ancient Concentrated Liquid Isolation', tier: 'Concentrated' },
  { name: 'Ancient Potent Liquid Melancholy', tier: 'Potent' },
  { name: 'Ancient Potent Liquid Ferocity', tier: 'Potent' },
  { name: 'Ancient Potent Liquid Contempt', tier: 'Potent' },
];

// 29 highest-demand PoE 2 1.0.1 slots in mod-pools-1.0.json.gz
const MOD_POOL_SLOTS = [
  { key: 'Rings', slug: 'rings', label: 'Rings', category: 'Jewellery', guide: '/crafting/jewellery-profit-craft/' },
  { key: 'Amulets', slug: 'amulets', label: 'Amulets', category: 'Jewellery', guide: '/crafting/jewellery-profit-craft/' },
  { key: 'Belts', slug: 'belts', label: 'Belts', category: 'Jewellery', guide: null },
  { key: 'Quivers', slug: 'quivers', label: 'Quivers', category: 'Weapons & Off-Hands', guide: '/crafting/bows-crossbows-quivers/' },
  { key: 'Bows', slug: 'bows', label: 'Bows', category: 'Weapons & Off-Hands', guide: '/crafting/bows-crossbows-quivers/' },
  { key: 'Crossbows', slug: 'crossbows', label: 'Crossbows', category: 'Weapons & Off-Hands', guide: '/crafting/bows-crossbows-quivers/' },
  { key: 'Wands', slug: 'wands', label: 'Wands', category: 'Weapons & Off-Hands', guide: '/crafting/caster-wands-staves/' },
  { key: 'Staves', slug: 'staves', label: 'Staves', category: 'Weapons & Off-Hands', guide: '/crafting/caster-wands-staves/' },
  { key: 'Sceptres', slug: 'sceptres', label: 'Sceptres', category: 'Weapons & Off-Hands', guide: '/crafting/minion-sceptres-helms/' },
  { key: 'Quarterstaves', slug: 'quarterstaves', label: 'Quarterstaves', category: 'Weapons & Off-Hands', guide: null },
  { key: 'Two Hand Swords', slug: 'two-hand-swords', label: 'Two Hand Swords', category: 'Weapons & Off-Hands', guide: '/crafting/2h-sword-profit-craft/' },
  { key: 'Two Hand Maces', slug: 'two-hand-maces', label: 'Two Hand Maces', category: 'Weapons & Off-Hands', guide: null },
  { key: 'Spears', slug: 'spears', label: 'Spears', category: 'Weapons & Off-Hands', guide: null },
  { key: 'Bucklers', slug: 'bucklers', label: 'Bucklers', category: 'Weapons & Off-Hands', guide: '/crafting/block-shields-targes/' },
  { key: 'Foci', slug: 'foci', label: 'Foci', category: 'Weapons & Off-Hands', guide: '/crafting/minion-sceptres-helms/' },
  { key: 'Tower Shields', slug: 'tower-shields', label: 'Tower Shields', category: 'Weapons & Off-Hands', guide: '/crafting/block-shields-targes/' },
  { key: 'Body Armours (INT)', slug: 'body-armours-int', label: 'Body Armours (INT)', category: 'Armour', guide: '/crafting/boots-body-armour/' },
  { key: 'Body Armours (DEX)', slug: 'body-armours-dex', label: 'Body Armours (DEX)', category: 'Armour', guide: '/crafting/boots-body-armour/' },
  { key: 'Body Armours (STR)', slug: 'body-armours-str', label: 'Body Armours (STR)', category: 'Armour', guide: '/crafting/boots-body-armour/' },
  { key: 'Helmets (INT)', slug: 'helmets-int', label: 'Helmets (INT)', category: 'Armour', guide: '/crafting/minion-sceptres-helms/' },
  { key: 'Helmets (DEX)', slug: 'helmets-dex', label: 'Helmets (DEX)', category: 'Armour', guide: '/crafting/minion-sceptres-helms/' },
  { key: 'Helmets (STR)', slug: 'helmets-str', label: 'Helmets (STR)', category: 'Armour', guide: '/crafting/minion-sceptres-helms/' },
  { key: 'Boots (INT)', slug: 'boots-int', label: 'Boots (INT)', category: 'Armour', guide: '/crafting/boots-body-armour/' },
  { key: 'Boots (DEX)', slug: 'boots-dex', label: 'Boots (DEX)', category: 'Armour', guide: '/crafting/boots-body-armour/' },
  { key: 'Boots (STR)', slug: 'boots-str', label: 'Boots (STR)', category: 'Armour', guide: '/crafting/boots-body-armour/' },
  { key: 'Gloves (INT)', slug: 'gloves-int', label: 'Gloves (INT)', category: 'Armour', guide: '/crafting/proj-crit-gloves/' },
  { key: 'Gloves (DEX)', slug: 'gloves-dex', label: 'Gloves (DEX)', category: 'Armour', guide: '/crafting/proj-crit-gloves/' },
  { key: 'Gloves (STR)', slug: 'gloves-str', label: 'Gloves (STR)', category: 'Armour', guide: '/crafting/proj-crit-gloves/' },
  { key: 'Waystones (HIGH)', slug: 'waystones', label: 'Waystones (T11–T16 High)', category: 'Maps', guide: null },
];

const SPECTRE_BRACKETS = [
  { slug: '16-40', label: '16–40 Spirit', shortLabel: 'Low Cost (16–40)', min: 16, max: 40, desc: 'Swarm & budget Bind Spectre minions fitting 5–12 summons in a 200 Spirit pool.' },
  { slug: '41-60', label: '41–60 Spirit', shortLabel: 'Mid Cost (41–60)', min: 41, max: 60, desc: 'Balanced core Bind Spectre options fitting 3–4 summons in a 200 Spirit pool.' },
  { slug: '61-80', label: '61–80 Spirit', shortLabel: 'Heavy Cost (61–80)', min: 61, max: 80, desc: 'High-impact elemental & caster Bind Spectre choices fitting 2–3 summons in a 200 Spirit pool.' },
  { slug: '81-plus', label: '81+ Spirit', shortLabel: 'Elite Cost (81–127)', min: 81, max: Infinity, desc: 'Heavyweight apex Bind Spectre summons fitting 1–2 copies in a 200 Spirit pool.' },
];

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function slugify(str) {
  return String(str)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function fmtNum(n, digits = 0) {
  if (!Number.isFinite(n)) return '0';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function fmtPct(ratio) {
  if (!Number.isFinite(ratio) || ratio <= 0) return '0%';
  const pct = ratio * 100;
  if (pct >= 10) return `${pct.toFixed(1)}%`;
  if (pct >= 1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(2)}%`;
}

function fmtEx(val) {
  if (!Number.isFinite(val)) return '0 ex';
  if (val >= 100) return `${Math.round(val).toLocaleString('en-US')} ex`;
  if (Number.isInteger(val)) return `${val} ex`;
  return `${val.toFixed(1)} ex`;
}

function fmtDiv(val, exPerDiv) {
  if (!Number.isFinite(val) || !exPerDiv) return '0 div';
  const d = val / exPerDiv;
  if (d >= 10) return `${d.toFixed(1)} div`;
  if (d >= 1) return `${d.toFixed(2)} div`;
  if (d >= 0.05) return `${d.toFixed(2)} div`;
  return `${d.toFixed(3)} div`;
}

function emotionTier(name) {
  if (name.startsWith('Diluted ')) return { key: 'diluted', label: 'Diluted' };
  if (name.startsWith('Concentrated ')) return { key: 'concentrated', label: 'Concentrated' };
  if (name.startsWith('Potent ')) return { key: 'potent', label: 'Potent' };
  return { key: 'standard', label: 'Standard' };
}

function cleanDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
}

function writeHtml(filePath, html) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, html, 'utf8');
}

function getForgemarkInfo(slotKey) {
  if (slotKey === 'Waystones (HIGH)') {
    return {
      supported: false,
      summary: 'Waystones cannot be Forgemarked or Bloodvialed at Varric\'s Reforging Bench.',
      forgemarks: [],
      bloodvials: [],
    };
  }
  if (['Rings'].includes(slotKey)) {
    return {
      supported: true,
      forgemarks: ['Sanguar Oil (ilvl ≤ 35, +1 tier)', 'Vermilion Gold Forgemark (ilvl ≤ 64)', 'Auric Gold Forgemark (mod lv ≥ 35)', 'Eternal Gold Forgemark (mod lv ≥ 50)'],
      bloodvials: ['Bloodvial of Rithva (suffix, mod lv ≥ 65, max 1)'],
    };
  }
  if (['Amulets'].includes(slotKey)) {
    return {
      supported: true,
      forgemarks: ['Sanguar Oil (ilvl ≤ 35, +1 tier)', 'Vermilion Gold Forgemark (ilvl ≤ 64)', 'Auric Gold Forgemark (mod lv ≥ 35)', 'Eternal Gold Forgemark (mod lv ≥ 50)'],
      bloodvials: ['Bloodvial of Rithva (suffix, mod lv ≥ 65, max 1)', 'Bloodvial of Sevira (suffix, mod lv ≥ 65, max 1)'],
    };
  }
  if (['Belts'].includes(slotKey)) {
    return {
      supported: true,
      forgemarks: ['Sanguar Thread (ilvl ≤ 35, +1 tier)', 'Scarlet Hide Forgemark (ilvl ≤ 64)', 'Incurable Hide Forgemark (mod lv ≥ 35)', 'Undying Hide Forgemark (mod lv ≥ 50)'],
      bloodvials: ['Bloodvial of Sevira (suffix, mod lv ≥ 65, max 1)'],
    };
  }
  if (
    slotKey.startsWith('Body Armours') ||
    slotKey.startsWith('Helmets') ||
    slotKey.startsWith('Boots') ||
    slotKey.startsWith('Gloves') ||
    ['Bucklers', 'Foci', 'Tower Shields'].includes(slotKey)
  ) {
    return {
      supported: true,
      forgemarks: ['Sanguar Thread (ilvl ≤ 35, +1 tier)', 'Scarlet Hide Forgemark (ilvl ≤ 64)', 'Incurable Hide Forgemark (mod lv ≥ 35)', 'Undying Hide Forgemark (mod lv ≥ 50)'],
      bloodvials: ['Bloodvial of Eldra (suffix, mod lv ≥ 65, max 1)'],
    };
  }
  return {
    supported: true,
    forgemarks: ['Sanguar Resin (ilvl ≤ 35, +1 tier)', 'Crimson Iron Forgemark (ilvl ≤ 64)', 'Sanguine Iron Forgemark (mod lv ≥ 35)', 'Sovereign Iron Forgemark (mod lv ≥ 50)'],
    bloodvials: ['Bloodvial of Komaki (suffix, mod lv ≥ 65, max 1)'],
  };
}

function formatModRanges(tierObj) {
  if (Array.isArray(tierObj.ranges) && tierObj.ranges.length > 0) {
    return tierObj.ranges
      .map((r) => {
        const val = r.min === r.max ? `${r.min}` : `(${r.min}–${r.max})`;
        return String(r.text || '').replace(/#/g, val);
      })
      .join(' · ');
  }
  return String(tierObj.text || tierObj.name || tierObj.id || '');
}

const HUB_CSS = `
  .hub-shell {
    padding-block: 6.75rem 4.5rem;
    width: min(100% - 2.25rem, 72rem);
    margin-inline: auto;
  }
  .hub-crumb {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    font-family: var(--font-mono);
    font-size: 0.76rem;
    color: var(--stone);
    margin-bottom: 1.25rem;
  }
  .hub-crumb a { color: var(--stone); text-decoration: none; }
  .hub-crumb a:hover { color: var(--gold-bright); }
  .hub-head {
    margin-bottom: 1.85rem;
    padding-bottom: 1.45rem;
    border-bottom: 1px solid var(--hairline);
  }
  .hub-eyebrow {
    font-family: var(--font-mono);
    font-size: 0.72rem;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--gold-bright);
    margin-bottom: 0.5rem;
  }
  .hub-head h1 {
    font-family: var(--font-display);
    font-size: clamp(1.75rem, 3.6vw, 2.6rem);
    line-height: 1.15;
    margin: 0 0 0.75rem;
    color: var(--parchment);
  }
  .hub-lead {
    margin: 0;
    font-size: 1rem;
    line-height: 1.62;
    color: var(--parchment-dim);
    max-width: 72ch;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
    gap: 0.75rem;
    margin: 0 0 1.6rem;
  }
  .kpi-card {
    padding: 0.9rem 1.05rem;
    border-radius: var(--radius-md);
    background: var(--surface-core);
    border: 1px solid var(--hairline-strong);
  }
  .kpi-label {
    display: block;
    font-family: var(--font-mono);
    font-size: 0.68rem;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--stone);
    margin-bottom: 0.25rem;
  }
  .kpi-val {
    display: block;
    font-family: var(--font-mono);
    font-size: 1.05rem;
    font-weight: 700;
    color: var(--gold-bright);
    margin-bottom: 0.18rem;
  }
  .kpi-sub {
    display: block;
    font-size: 0.78rem;
    color: var(--parchment-dim);
    line-height: 1.38;
  }
  .hub-callout {
    margin: 0 0 1.5rem;
    padding: 0.95rem 1.15rem;
    border-radius: var(--radius-md);
    background: rgba(214, 173, 96, 0.08);
    border: 1px solid var(--gold-line);
    font-size: 0.9rem;
    line-height: 1.55;
    color: var(--parchment-dim);
  }
  .hub-callout.hazard {
    background: rgba(224, 79, 127, 0.08);
    border-color: rgba(224, 79, 127, 0.36);
  }
  .hub-callout.jade {
    background: rgba(88, 214, 163, 0.08);
    border-color: rgba(88, 214, 163, 0.34);
  }
  .hub-callout-label {
    display: block;
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--gold-bright);
    margin-bottom: 0.3rem;
  }
  .hub-callout.hazard .hub-callout-label { color: #f68fb0; }
  .hub-callout.jade .hub-callout-label { color: #8eeac5; }
  .hub-section-title {
    margin: 2.1rem 0 0.75rem;
    font-family: var(--font-display);
    font-size: clamp(1.22rem, 2.2vw, 1.52rem);
    color: var(--parchment);
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .hub-section-title small {
    font-family: var(--font-mono);
    font-size: 0.76rem;
    font-weight: 500;
    color: var(--stone);
  }
  .table-wrap {
    width: 100%;
    overflow-x: auto;
    border-radius: var(--radius-md);
    border: 1px solid var(--hairline-strong);
    background: var(--surface-core);
    margin: 0 0 1.4rem;
    -webkit-overflow-scrolling: touch;
  }
  .hub-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.87rem;
    min-width: 38rem;
  }
  .hub-table thead th {
    text-align: left;
    font-family: var(--font-mono);
    font-size: 0.7rem;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--stone);
    background: #0d0f18;
    padding: 0.65rem 0.8rem;
    border-bottom: 1px solid var(--hairline-strong);
    white-space: nowrap;
  }
  .hub-table tbody td {
    padding: 0.6rem 0.8rem;
    border-bottom: 1px solid var(--hairline);
    color: var(--parchment-dim);
    vertical-align: top;
    line-height: 1.45;
  }
  .hub-table tbody tr:last-child td { border-bottom: 0; }
  .hub-table tbody tr:hover { background: rgba(255, 255, 255, 0.02); }
  .hub-table a { color: var(--parchment); text-decoration: none; border-bottom: 1px solid rgba(214, 173, 96, 0.3); }
  .hub-table a:hover { color: var(--gold-bright); border-bottom-color: var(--gold-bright); }
  .mono { font-family: var(--font-mono); }
  .nowrap { white-space: nowrap; }
  .num { text-align: right; font-family: var(--font-mono); white-space: nowrap; }
  .pill-row { display: flex; flex-wrap: wrap; gap: 0.35rem; margin: 0.6rem 0 1.2rem; }
  .tag-chip {
    display: inline-block;
    padding: 0.14rem 0.45rem;
    border-radius: 999px;
    font-family: var(--font-mono);
    font-size: 0.66rem;
    border: 1px solid var(--hairline-strong);
    color: var(--stone);
    background: rgba(255, 255, 255, 0.02);
    margin: 0.1rem 0.18rem 0.1rem 0;
    white-space: nowrap;
  }
  .nav-pill {
    display: inline-flex;
    align-items: center;
    padding: 0.34rem 0.68rem;
    border-radius: 999px;
    font-family: var(--font-mono);
    font-size: 0.74rem;
    color: var(--parchment-dim);
    background: var(--surface-core);
    border: 1px solid var(--hairline-strong);
    text-decoration: none;
    transition: border-color 0.15s ease, color 0.15s ease;
  }
  .nav-pill:hover, .nav-pill.active {
    color: var(--gold-bright);
    border-color: var(--gold-line);
    background: rgba(214, 173, 96, 0.08);
  }
  .em-chip {
    display: inline-block;
    padding: 0.16rem 0.5rem;
    border-radius: 999px;
    font-family: var(--font-mono);
    font-size: 0.69rem;
    border: 1px solid var(--hairline-strong);
    text-decoration: none;
    white-space: nowrap;
    margin: 0.1rem 0.22rem 0.1rem 0;
  }
  .em-chip.tier-diluted { border-color: rgba(158, 158, 176, 0.35); color: #d0d0dc; }
  .em-chip.tier-standard { border-color: rgba(138, 180, 248, 0.38); background: rgba(138, 180, 248, 0.08); color: #bdd5fb; }
  .em-chip.tier-concentrated { border-color: rgba(214, 173, 96, 0.44); background: rgba(214, 173, 96, 0.1); color: #f6d893; }
  .em-chip.tier-potent { border-color: rgba(90, 210, 197, 0.48); background: rgba(90, 210, 197, 0.1); color: #8be6db; }
  .em-chip:hover { filter: brightness(1.18); }
  .dmg-physical { color: #cfc5b0; border-color: rgba(207, 197, 176, 0.32); }
  .dmg-fire { color: #ff9a76; border-color: rgba(255, 154, 118, 0.35); }
  .dmg-cold { color: #5ad2c5; border-color: rgba(90, 210, 197, 0.35); }
  .dmg-lightning { color: #f2c977; border-color: rgba(242, 201, 119, 0.35); }
  .dmg-chaos { color: #c59bff; border-color: rgba(197, 155, 255, 0.35); }
  .hub-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(16.5rem, 1fr));
    gap: 0.85rem;
    margin: 0 0 1.8rem;
  }
  .hub-card {
    display: block;
    padding: 1rem 1.1rem;
    border-radius: var(--radius-md);
    background: var(--surface-core);
    border: 1px solid var(--hairline-strong);
    text-decoration: none;
    transition: transform 0.15s ease, border-color 0.15s ease;
  }
  .hub-card:hover {
    transform: translateY(-2px);
    border-color: var(--gold-bright);
  }
  .hub-card-kicker {
    font-family: var(--font-mono);
    font-size: 0.68rem;
    letter-spacing: 0.07em;
    text-transform: uppercase;
    color: var(--gold-bright);
    margin-bottom: 0.3rem;
  }
  .hub-card h3 {
    margin: 0 0 0.35rem;
    font-size: 1rem;
    color: var(--parchment);
  }
  .hub-card p {
    margin: 0;
    font-size: 0.82rem;
    color: var(--parchment-dim);
    line-height: 1.45;
  }
  .cta-bar {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr));
    gap: 0.8rem;
    margin: 1.8rem 0 0.5rem;
  }
  .cta-box {
    display: block;
    padding: 0.95rem 1.1rem;
    border-radius: var(--radius-md);
    background: var(--surface-core);
    border: 1px solid var(--gold-line);
    text-decoration: none;
    transition: transform 0.15s ease, border-color 0.15s ease;
  }
  .cta-box:hover { transform: translateY(-2px); border-color: var(--gold-bright); }
  .cta-box strong {
    display: block;
    font-family: var(--font-mono);
    font-size: 0.82rem;
    color: var(--gold-bright);
    margin-bottom: 0.22rem;
  }
  .cta-box span {
    display: block;
    font-size: 0.8rem;
    color: var(--parchment-dim);
    line-height: 1.42;
  }
  .ilvl-badge {
    display: inline-block;
    padding: 0.12rem 0.42rem;
    border-radius: 4px;
    font-family: var(--font-mono);
    font-size: 0.76rem;
    font-weight: 600;
    background: rgba(255, 255, 255, 0.05);
    color: var(--parchment);
  }
  .ilvl-badge.warn {
    background: rgba(224, 79, 127, 0.16);
    color: #f8a4c0;
    border: 1px solid rgba(224, 79, 127, 0.38);
  }
  @media (max-width: 640px) {
    .hub-shell { width: min(100% - 1.5rem, 72rem); padding-top: 5.25rem; }
  }
`;

function renderNav(activeSection) {
  const act = (s) => (activeSection === s ? ' class="active" aria-current="page"' : '');
  return `<header class="nav-dock" data-pagefind-ignore>
  <div class="nav-island">
    <a class="brand" href="/">
      <img src="/mark.svg" width="26" height="26" alt="exile-mcp mark">
      <span>EXILE-MCP</span>
    </a>

    <nav class="nav-links" id="primary-nav" aria-label="Primary navigation">
      <a href="/docs/"${act('docs')}>Docs &amp; Wiki</a>
      <a href="/farming/"${act('farming')}>Farming</a>
      <a href="/crafting/"${act('crafting')}>Crafting</a>
      <a href="/builds/"${act('builds')}>Builds</a>
      <a href="/war/"${act('war')}>War Map</a>

      <div class="nav-dropdown">
        <button class="nav-dropdown-btn" type="button" aria-haspopup="true">
          Tools
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </button>
        <div class="nav-dropdown-menu" role="menu">
          <a href="/war/" role="menuitem">
            <strong>Live Conquerors War Map</strong>
            <span>Real-time GGG castle control &amp; frontlines</span>
          </a>
          <a href="/regex/" role="menuitem">
            <strong>PoE 2 Regex Studio</strong>
            <span>poe2.re parity+ Waystone/Vendor/Tablet/Relic</span>
          </a>
          <a href="/craft/" role="menuitem">
            <strong>Mid-Craft Coach &amp; ilvl</strong>
            <span>Paste Ctrl+C items for dilution &amp; EV checks</span>
          </a>
          <a href="/spirit/" role="menuitem">
            <strong>Spirit Knapsack &amp; Runes</strong>
            <span>0/1 Spirit solver &amp; resist/attribute gap fixer</span>
          </a>
          <a href="/anoint/" role="menuitem">
            <strong>Anoint Recipe Finder</strong>
            <span>959 Liquid Emotion recipes &amp; live cost ranker</span>
          </a>
          <a href="/spectres/" role="menuitem">
            <strong>Bind Spectre Database</strong>
            <span>642 Spectres &amp; Spirit pool count calculator</span>
          </a>
          <a href="/armour/" role="menuitem">
            <strong>Armour DR Calculator</strong>
            <span>A / (A + 10·Hit) curve &amp; Pinnacle slam presets</span>
          </a>
          <a href="/filter/" role="menuitem">
            <strong>1.0 Loot Filter Healer</strong>
            <span>Fix legacy EA/PoE 1 filter breaks in-browser</span>
          </a>
          <a href="/check/" role="menuitem">
            <strong>1.0 Live Catalog Checker</strong>
            <span>Verify live vs. removed currencies &amp; omens</span>
          </a>
          <a href="/bench/" role="menuitem">
            <strong>1.0.1 Benchmarks &amp; H2H</strong>
            <span>112/113 Universal · 65/65 Player · 20/20 H2H</span>
          </a>
        </div>
      </div>

      <a href="/blog/"${act('blog')}>Blog</a>

      <div class="nav-drawer-actions">
        <a class="nav-drawer-discord" href="https://discord.gg/s6dYqsBjGB" target="_blank" rel="noopener noreferrer">Discord</a>
        <a class="nav-drawer-github" href="https://github.com/grayslawson/exile-mcp" target="_blank" rel="noopener noreferrer">GitHub</a>
      </div>
    </nav>

    <div class="nav-actions">
      <a class="nav-discord" href="https://discord.gg/s6dYqsBjGB" target="_blank" rel="noopener noreferrer" aria-label="Join Discord">Discord</a>
      <a class="nav-cta" href="https://github.com/grayslawson/exile-mcp" target="_blank" rel="noopener noreferrer">GitHub</a>
      <button type="button" class="nav-mobile-toggle" id="mobile-nav-toggle" aria-expanded="false" aria-controls="primary-nav" aria-label="Toggle navigation menu">Menu</button>
    </div>
  </div>
</header>`;
}

function renderFooter() {
  return `<footer class="site-footer" data-pagefind-ignore>
  <div class="wrap footer-inner">
    <div class="footer-brand">
      <strong>exile-mcp</strong>
      <span>Independent MIT open-source project. Not affiliated with Grinding Gear Games.</span>
    </div>
    <nav class="footer-links" aria-label="Footer links">
      <a href="/">Home</a>
      <a href="/crafting/mod-pools/">Mod Pools</a>
      <a href="/anoint/emotion/">Anoints</a>
      <a href="/spectres/spirit/">Spectres</a>
      <a href="/craft/">Craft Coach</a>
      <a href="/regex/">Regex Studio</a>
      <a href="/blog/">Blog</a>
      <a href="https://github.com/grayslawson/exile-mcp" target="_blank" rel="noopener noreferrer">GitHub</a>
    </nav>
  </div>
</footer>
<script>
(() => {
  const toggle = document.getElementById('mobile-nav-toggle');
  const nav = document.getElementById('primary-nav');
  if (!toggle || !nav) return;
  const closeNav = () => {
    nav.classList.remove('open');
    toggle.setAttribute('aria-expanded', 'false');
  };
  toggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const open = nav.classList.toggle('open');
    toggle.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('click', (e) => {
    if (nav.classList.contains('open') && !nav.contains(e.target) && e.target !== toggle) closeNav();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && nav.classList.contains('open')) {
      closeNav();
      toggle.focus();
    }
  });
})();
</script>`;
}

function renderPage({ title, description, canonicalPath, activeSection, jsonLd, bodyHtml }) {
  const canonicalUrl = `${SITE_URL}${canonicalPath}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${esc(title)} | exile-mcp</title>
  <meta name="description" content="${esc(description)}">
  <meta name="theme-color" content="#07070b">
  <link rel="canonical" href="${esc(canonicalUrl)}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="exile-mcp">
  <meta property="og:url" content="${esc(canonicalUrl)}">
  <meta property="og:title" content="${esc(title)}">
  <meta property="og:description" content="${esc(description)}">
  <meta property="og:image" content="${SITE_URL}/og-card.png">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(title)}">
  <meta name="twitter:description" content="${esc(description)}">
  <meta name="twitter:image" content="${SITE_URL}/og-card.png">
  <link rel="icon" href="/mark.svg" type="image/svg+xml">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@400;600;700&amp;family=JetBrains+Mono:wght@400;500;600;700&amp;family=Plus+Jakarta+Sans:wght@400;500;600;700&amp;display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/styles.css">
  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  <style>${HUB_CSS}</style>
</head>
<body data-pagefind-body>
  <a class="skip-link" href="#main-content">Skip to content</a>
  ${renderNav(activeSection)}
  <main id="main-content" class="hub-shell">
    ${bodyHtml}
  </main>
  ${renderFooter()}
</body>
</html>
`;
}

function summarizeModGroups(cls) {
  const prefixesRaw = cls.tiers.filter((t) => t.side === 'prefix');
  const suffixesRaw = cls.tiers.filter((t) => t.side === 'suffix');

  const groupSide = (tiers) => {
    const totalWeight = tiers.reduce((sum, t) => sum + (Number(t.weight) || 0), 0);
    const map = new Map();
    for (const t of tiers) {
      const key = String(t.group || t.families?.[0] || t.name || t.id);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(t);
    }
    const groups = [...map.entries()].map(([groupKey, list]) => {
      // In PoE 2, T1 is always the highest/best tier
      const sorted = [...list].sort((a, b) => (a.tier ?? 99) - (b.tier ?? 99) || (b.ilvl ?? 0) - (a.ilvl ?? 0));
      const best = sorted[0];
      const worst = sorted[sorted.length - 1];
      const groupWeight = sorted.reduce((sum, t) => sum + (Number(t.weight) || 0), 0);
      const t1Weight = Number(best.weight) || 0;
      const tags = [...new Set(sorted.flatMap((t) => Array.isArray(t.tags) ? t.tags : []))].slice(0, 4);
      return {
        groupKey,
        family: best.families?.[0] || best.name || groupKey,
        bestName: best.name || best.id,
        bestText: formatModRanges(best),
        t1Ilvl: Number(best.ilvl) || 1,
        minIlvl: Math.min(...sorted.map((t) => Number(t.ilvl) || 1)),
        maxIlvl: Math.max(...sorted.map((t) => Number(t.ilvl) || 1)),
        tierCount: sorted.length,
        groupWeight,
        groupShare: totalWeight > 0 ? groupWeight / totalWeight : 0,
        t1Weight,
        t1Share: totalWeight > 0 ? t1Weight / totalWeight : 0,
        tags,
        worstText: formatModRanges(worst),
      };
    });
    groups.sort((a, b) => b.groupWeight - a.groupWeight || b.t1Ilvl - a.t1Ilvl || a.bestText.localeCompare(b.bestText));
    return { totalWeight, groups };
  };

  return {
    prefix: groupSide(prefixesRaw),
    suffix: groupSide(suffixesRaw),
    allTiers: cls.tiers,
  };
}

function generateModPools() {
  const mp = JSON.parse(zlib.gunzipSync(fs.readFileSync(MOD_POOLS_PATH)));
  cleanDir(OUT_MOD_POOLS);

  const slotSummaries = [];

  for (const slot of MOD_POOL_SLOTS) {
    const cls = mp.classes[slot.key];
    if (!cls) {
      throw new Error(`Missing mod-pool class key: ${slot.key}`);
    }
    const stats = summarizeModGroups(cls);
    const allGroups = [...stats.prefix.groups, ...stats.suffix.groups];
    const maxT1Ilvl = Math.max(...allGroups.map((g) => g.t1Ilvl));
    const minT1Ilvl = Math.min(...allGroups.map((g) => g.t1Ilvl));

    // Omen of Whittling lowest-ilvl T1 hazards (excluding Waystones)
    const isWaystone = slot.key === 'Waystones (HIGH)';
    const lowIlvlT1 = [...allGroups]
      .sort((a, b) => a.t1Ilvl - b.t1Ilvl || a.bestText.localeCompare(b.bestText))
      .slice(0, 5);
    const whittlingThreshold = Math.min(65, Math.max(40, lowIlvlT1[0]?.t1Ilvl ?? 54));

    const t1At65 = allGroups.filter((g) => g.t1Ilvl <= 65).length;
    const t1At71 = allGroups.filter((g) => g.t1Ilvl <= 71).length;
    const t1At75 = allGroups.filter((g) => g.t1Ilvl <= 75).length;
    const t1At82 = allGroups.filter((g) => g.t1Ilvl <= 82).length;

    const fm = getForgemarkInfo(slot.key);
    slotSummaries.push({
      ...slot,
      prefixCount: stats.prefix.groups.length,
      suffixCount: stats.suffix.groups.length,
      maxT1Ilvl,
      totalTiers: cls.tiers.length,
    });

    const renderGroupRows = (groups) =>
      groups
        .map((g) => {
          const isLowHazard = !isWaystone && g.t1Ilvl <= Math.min(65, lowIlvlT1[2]?.t1Ilvl ?? 60);
          return `<tr>
            <td>
              <strong>${esc(g.bestText)}</strong>
              <div style="font-size:0.74rem;color:var(--stone);margin-top:0.15rem;">
                T1: <code>${esc(g.bestName)}</code> · ${g.tierCount} tier${g.tierCount === 1 ? '' : 's'}
                ${g.tags.map((t) => `<span class="tag-chip">${esc(t)}</span>`).join('')}
              </div>
            </td>
            <td class="num"><span class="ilvl-badge${isLowHazard ? ' warn' : ''}">ilvl ${g.t1Ilvl}</span></td>
            <td class="num mono">ilvl ${g.minIlvl}</td>
            <td class="num mono">${fmtNum(g.groupWeight)}</td>
            <td class="num mono">${fmtPct(g.groupShare)}</td>
            <td class="num mono">${fmtPct(g.t1Share)}</td>
          </tr>`;
        })
        .join('\n');

    const whittlingHtml = isWaystone
      ? `<div class="hub-callout">
          <span class="hub-callout-label">Waystone Rolling Note</span>
          High-tier Waystones (T11–T16) roll <strong>${stats.prefix.groups.length}</strong> prefix and <strong>${stats.suffix.groups.length}</strong> suffix modifiers with equal relative weights in the offline table. Build a 0-false-positive Waystone danger &amp; reward filter in the <a href="/regex/">PoE 2 Regex Studio</a> before running bulk maps.
        </div>`
      : `<div class="hub-callout hazard">
          <span class="hub-callout-label">Omen of Whittling Lowest-ilvl Hazard Check</span>
          <strong>Omen of Whittling + Chaos Orb</strong> always rerolls the non-fractured modifier with the <strong>lowest required mod ilvl</strong> (skipping Fractured mods) — never the "worst" stat or highest tier number. On <strong>${esc(slot.label)}</strong>, the lowest-ilvl T1 modifiers include:
          ${lowIlvlT1.map((g) => `<strong>${esc(g.bestText)}</strong> (T1 ilvl ${g.t1Ilvl})`).join(', ')}.
          If a keeper mod sits near or below ilvl ${whittlingThreshold} — or ties with a junk mod — Whittling can wipe it. Always verify the highlighted mod in-game before clicking.
        </div>`;

    const fgHtml = fm.supported
      ? `<div class="hub-callout jade">
          <span class="hub-callout-label">Conquerors 1.0.1 Reforging Compatibility (Varric's Bench)</span>
          <strong>Forgemarks:</strong> ${fm.forgemarks.map(esc).join(' · ')}<br>
          <strong>Bloodvials (suffix-only, mod lv ≥ 65, max 1):</strong> ${fm.bloodvials.map(esc).join(' · ')}.<br>
          <em>Note:</em> Only 1 Reforge per item (Desecrated mods cannot be fractured). See the <a href="/blog/forgemarks-bloodvials-1-0-1-cheat-sheet.html">Forgemarks &amp; Bloodvials 1.0.1 Cheat Sheet</a>.
        </div>`
      : '';

    const siblingPills = MOD_POOL_SLOTS.filter((s) => s.category === slot.category)
      .map((s) => `<a class="nav-pill${s.slug === slot.slug ? ' active' : ''}" href="/crafting/mod-pools/${s.slug}/">${esc(s.label)}</a>`)
      .join('');

    const canonicalPath = `/crafting/mod-pools/${slot.slug}/`;
    const title = `PoE 2 1.0.1 ${slot.label} Mod Pool, T1 ilvl & Weight Table`;
    const description = `Complete Path of Exile 2 (1.0.1) ${slot.label} crafting mod pool: ${stats.prefix.groups.length} prefix and ${stats.suffix.groups.length} suffix groups, T1 ilvl unlocks (max ilvl ${maxT1Ilvl}), exact weight shares, and Omen of Whittling hazard notes.`;

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
            { '@type': 'ListItem', position: 2, name: 'Crafting', item: `${SITE_URL}/crafting/` },
            { '@type': 'ListItem', position: 3, name: 'Mod Pools', item: `${SITE_URL}/crafting/mod-pools/` },
            { '@type': 'ListItem', position: 4, name: slot.label, item: `${SITE_URL}${canonicalPath}` },
          ],
        },
        {
          '@type': 'Dataset',
          name: title,
          description,
          url: `${SITE_URL}${canonicalPath}`,
          version: PATCH,
          isAccessibleForFree: true,
        },
      ],
    };

    const bodyHtml = `
      <nav class="hub-crumb" aria-label="Breadcrumb">
        <a href="/">Home</a><span>/</span>
        <a href="/crafting/">Crafting</a><span>/</span>
        <a href="/crafting/mod-pools/">Mod Pools</a><span>/</span>
        <span style="color:var(--parchment);">${esc(slot.label)}</span>
      </nav>
      <header class="hub-head">
        <div class="hub-eyebrow">PoE 2 ${PATCH} · Offline Mod-Pool Reference</div>
        <h1>${esc(slot.label)} Mod Pool &amp; ilvl Sweetspots</h1>
        <p class="hub-lead">
          Verified Prefix &amp; Suffix modifier groups for <strong>${esc(slot.label)}</strong> in Path of Exile 2 (${PATCH}).
          In PoE 2, <strong>Tier 1 (T1) is always the best tier</strong>. Compare exact T1 unlock item levels, group weight shares, and Omen of Whittling lowest-ilvl traps before rolling.
        </p>
      </header>

      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-label">Mod Groups</span>
          <span class="kpi-val">${stats.prefix.groups.length}P / ${stats.suffix.groups.length}S</span>
          <span class="kpi-sub">${cls.tiers.length} total modifier tiers indexed</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">T1 Unlock Range</span>
          <span class="kpi-val">ilvl ${minT1Ilvl}–${maxT1Ilvl}</span>
          <span class="kpi-sub">All T1 mods available at ilvl ${maxT1Ilvl}+</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Waystone Breakpoints</span>
          <span class="kpi-val">${t1At65} / ${t1At71} / ${t1At75} / ${t1At82}</span>
          <span class="kpi-sub">T1 groups unlocked at ilvl 65 / 71 / 75 / 82</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-label">Total Side Weight</span>
          <span class="kpi-val">${fmtNum(stats.prefix.totalWeight)} / ${fmtNum(stats.suffix.totalWeight)}</span>
          <span class="kpi-sub">Prefix / Suffix aggregate pool weight</span>
        </div>
      </div>

      ${whittlingHtml}
      ${fgHtml}

      <div class="pill-row" aria-label="Related ${esc(slot.category)} slots">${siblingPills}</div>

      <h2 class="hub-section-title">Prefix Mod Groups <small>${stats.prefix.groups.length} groups · total weight ${fmtNum(stats.prefix.totalWeight)}</small></h2>
      <div class="table-wrap">
        <table class="hub-table">
          <thead>
            <tr>
              <th>T1 Modifier &amp; Tags</th>
              <th style="text-align:right;">T1 ilvl</th>
              <th style="text-align:right;">Min ilvl</th>
              <th style="text-align:right;">Group Wt</th>
              <th style="text-align:right;">Family %</th>
              <th style="text-align:right;">T1 Hit %</th>
            </tr>
          </thead>
          <tbody>${renderGroupRows(stats.prefix.groups)}</tbody>
        </table>
      </div>

      <h2 class="hub-section-title">Suffix Mod Groups <small>${stats.suffix.groups.length} groups · total weight ${fmtNum(stats.suffix.totalWeight)}</small></h2>
      <div class="table-wrap">
        <table class="hub-table">
          <thead>
            <tr>
              <th>T1 Modifier &amp; Tags</th>
              <th style="text-align:right;">T1 ilvl</th>
              <th style="text-align:right;">Min ilvl</th>
              <th style="text-align:right;">Group Wt</th>
              <th style="text-align:right;">Family %</th>
              <th style="text-align:right;">T1 Hit %</th>
            </tr>
          </thead>
          <tbody>${renderGroupRows(stats.suffix.groups)}</tbody>
        </table>
      </div>

      <div class="cta-bar">
        <a class="cta-box" href="/craft/">
          <strong>/craft/ · Paste Your ${esc(slot.label)} →</strong>
          <span>Run live ilvl dilution checks, Whittling trap detection, and Bellman MDP EV planning on your exact Ctrl+C item.</span>
        </a>
        ${slot.guide ? `<a class="cta-box" href="${slot.guide}">
          <strong>Field Manual: ${esc(slot.label)} Profit Craft →</strong>
          <span>Step-by-step omen sequencing, breakpoints, and interactive EV calculator.</span>
        </a>` : `<a class="cta-box" href="${isWaystone ? '/regex/' : '/crafting/mod-pools/'}">
          <strong>${isWaystone ? '/regex/ · Waystone Regex Studio →' : 'All 29 Slot Mod Pools →'}</strong>
          <span>${isWaystone ? 'Build 0-false-positive Waystone danger and reward filters under the PoE 2 character cap.' : 'Compare T1 unlock ilvls and weights across every major PoE 2 1.0.1 slot.'}</span>
        </a>`}
        <a class="cta-box" href="/blog/forgemarks-bloodvials-1-0-1-cheat-sheet.html">
          <strong>Forgemarks &amp; Bloodvials Cheat Sheet →</strong>
          <span>All 13 Forgemarks, 4 Bloodvials, Sanguar 1.0.0c renames, and Varric's Bench rules.</span>
        </a>
      </div>
    `;

    writeHtml(path.join(OUT_MOD_POOLS, slot.slug, 'index.html'), renderPage({
      title,
      description,
      canonicalPath,
      activeSection: 'crafting',
      jsonLd,
      bodyHtml,
    }));
  }

  // Index page /crafting/mod-pools/index.html
  const categories = ['Jewellery', 'Weapons & Off-Hands', 'Armour', 'Maps'];
  const catSections = categories
    .map((cat) => {
      const items = slotSummaries.filter((s) => s.category === cat);
      const cards = items
        .map(
          (s) => `<a class="hub-card" href="/crafting/mod-pools/${s.slug}/">
            <div class="hub-card-kicker">${esc(s.category)} · max T1 ilvl ${s.maxT1Ilvl}</div>
            <h3>${esc(s.label)}</h3>
            <p>${s.prefixCount} Prefix / ${s.suffixCount} Suffix groups · ${s.totalTiers} tiers indexed</p>
          </a>`,
        )
        .join('\n');
      return `<h2 class="hub-section-title">${esc(cat)} <small>${items.length} slot${items.length === 1 ? '' : 's'}</small></h2>
      <div class="hub-grid">${cards}</div>`;
    })
    .join('\n');

  const indexTitle = 'PoE 2 1.0.1 Crafting Mod Pools & ilvl Sweetspot Index (29 Slots)';
  const indexDesc = 'Browse verified Path of Exile 2 (1.0.1) Prefix & Suffix mod pools, T1 unlock item levels, weight shares, and Omen of Whittling hazard notes across 29 endgame item slots.';
  const indexJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    name: indexTitle,
    description: indexDesc,
    url: `${SITE_URL}/crafting/mod-pools/`,
  };

  writeHtml(path.join(OUT_MOD_POOLS, 'index.html'), renderPage({
    title: indexTitle,
    description: indexDesc,
    canonicalPath: '/crafting/mod-pools/',
    activeSection: 'crafting',
    jsonLd: indexJsonLd,
    bodyHtml: `
      <nav class="hub-crumb" aria-label="Breadcrumb">
        <a href="/">Home</a><span>/</span>
        <a href="/crafting/">Crafting</a><span>/</span>
        <span style="color:var(--parchment);">Mod Pools</span>
      </nav>
      <header class="hub-head">
        <div class="hub-eyebrow">PoE 2 ${PATCH} · Programmatic Crafting Reference</div>
        <h1>Per-Slot Crafting Mod Pools &amp; ilvl Sweetspots</h1>
        <p class="hub-lead">
          Full static Prefix &amp; Suffix weight tables, Tier 1 (best) unlock item levels, Conquerors Forgemark/Bloodvial compatibility, and Omen of Whittling lowest-ilvl warnings across <strong>${slotSummaries.length} high-demand PoE 2 ${PATCH} slots</strong>.
        </p>
      </header>
      ${catSections}
      <div class="cta-bar">
        <a class="cta-box" href="/craft/">
          <strong>/craft/ · Mid-Craft Coach →</strong>
          <span>Paste any Ctrl+C item for exact dilution checks and MDP hit odds.</span>
        </a>
        <a class="cta-box" href="/blog/forgemarks-bloodvials-1-0-1-cheat-sheet.html">
          <strong>Forgemarks &amp; Bloodvials 1.0.1 Cheat Sheet →</strong>
          <span>Verify all 13 Forgemarks, 4 Bloodvials, and Fractured blocking rules.</span>
        </a>
      </div>
    `,
  }));

  return { modPoolPages: slotSummaries.length + 1 };
}

function generateAnointEmotions() {
  const data = JSON.parse(fs.readFileSync(ANOINTS_PATH, 'utf8'));
  const livePrices = fs.existsSync(LIVE_PRICES_PATH)
    ? JSON.parse(fs.readFileSync(LIVE_PRICES_PATH, 'utf8'))
    : { exPerDiv: 120, prices: {} };
  const exPerDiv = Number(livePrices.exPerDiv) > 0 ? Number(livePrices.exPerDiv) : 120;

  cleanDir(OUT_ANOINT_EMOTIONS);

  const emotionPriceEx = (name) => {
    const quoted = livePrices.prices?.[name]?.ex;
    if (Number.isFinite(quoted) && quoted > 0) return Number(quoted);
    return BASELINE_EMOTION_PRICES_EX[name] ?? 1;
  };

  const emotionMeta = data.emotions.map((name, idx) => {
    const slug = slugify(name);
    const tier = emotionTier(name);
    const priceEx = emotionPriceEx(name);
    const recipes = data.anoints
      .filter((a) => a.e.includes(idx))
      .map((a) => {
        const names = a.e.map((i) => data.emotions[i]);
        const costEx = names.reduce((sum, em) => sum + emotionPriceEx(em), 0);
        return {
          notable: a.n,
          emotions: names,
          stats: a.s,
          costEx,
        };
      })
      .sort((a, b) => a.costEx - b.costEx || a.notable.localeCompare(b.notable));

    return { idx, name, slug, tier, priceEx, recipes };
  });

  const allEmotionPills = (activeSlug) =>
    emotionMeta
      .map((em) => `<a class="em-chip tier-${em.tier.key}"${em.slug === activeSlug ? ' style="outline:1px solid var(--gold-bright);"' : ''} href="/anoint/emotion/${em.slug}/">${esc(em.name)} (${em.recipes.length})</a>`)
      .join('');

  for (const em of emotionMeta) {
    const cheapest = em.recipes[0];
    const median = em.recipes[Math.floor(em.recipes.length / 2)];
    const canonicalPath = `/anoint/emotion/${em.slug}/`;
    const title = `PoE 2 1.0.1 ${em.name} Anoint Recipes (${em.recipes.length} Notables)`;
    const description = `Complete list of all ${em.recipes.length} Path of Exile 2 (1.0.1) passive notable anoint recipes using ${em.name}, sorted by estimated exalted orb and divine orb cost.`;

    const rows = em.recipes
      .map((r) => {
        const comboHtml = r.emotions
          .map((eName) => {
            const t = emotionTier(eName);
            return `<a class="em-chip tier-${t.key}" href="/anoint/emotion/${slugify(eName)}/">${esc(eName)}</a>`;
          })
          .join('');
        const statsHtml = r.stats.map(esc).join('<br>');
        return `<tr>
          <td>
            <a href="/anoint/?q=${encodeURIComponent(r.notable)}"><strong>${esc(r.notable)}</strong></a>
          </td>
          <td>${comboHtml}</td>
          <td>${statsHtml}</td>
          <td class="num mono">${fmtEx(r.costEx)}<div style="font-size:0.72rem;color:var(--stone);">${fmtDiv(r.costEx, exPerDiv)}</div></td>
        </tr>`;
      })
      .join('\n');

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
            { '@type': 'ListItem', position: 2, name: 'Anoint Finder', item: `${SITE_URL}/anoint/` },
            { '@type': 'ListItem', position: 3, name: 'Liquid Emotions', item: `${SITE_URL}/anoint/emotion/` },
            { '@type': 'ListItem', position: 4, name: em.name, item: `${SITE_URL}${canonicalPath}` },
          ],
        },
        {
          '@type': 'Dataset',
          name: title,
          description,
          url: `${SITE_URL}${canonicalPath}`,
          version: PATCH,
          isAccessibleForFree: true,
        },
      ],
    };

    writeHtml(path.join(OUT_ANOINT_EMOTIONS, em.slug, 'index.html'), renderPage({
      title,
      description,
      canonicalPath,
      activeSection: 'crafting',
      jsonLd,
      bodyHtml: `
        <nav class="hub-crumb" aria-label="Breadcrumb">
          <a href="/">Home</a><span>/</span>
          <a href="/anoint/">Anoint Finder</a><span>/</span>
          <a href="/anoint/emotion/">Liquid Emotions</a><span>/</span>
          <span style="color:var(--parchment);">${esc(em.name)}</span>
        </nav>
        <header class="hub-head">
          <div class="hub-eyebrow">PoE 2 ${PATCH} · ${esc(em.tier.label)} Liquid Emotion</div>
          <h1>${esc(em.name)} Anoint Recipes</h1>
          <p class="hub-lead">
            Every passive notable amulet anoint using <strong>${esc(em.name)}</strong> (${em.recipes.length} of ${data.count} total recipes), sorted cheapest first using estimated exalted orb / divine orb baseline pricing (${exPerDiv} ex = 1 div). Click any notable to open it inside the interactive <a href="/anoint/">Anoint Recipe Finder</a>.
          </p>
        </header>

        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Recipes Using This</span>
            <span class="kpi-val">${em.recipes.length}</span>
            <span class="kpi-sub">Out of ${data.count} total ${PATCH} notables</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Baseline Unit Cost</span>
            <span class="kpi-val">${fmtEx(em.priceEx)}</span>
            <span class="kpi-sub">${fmtDiv(em.priceEx, exPerDiv)} (editable on /anoint/)</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Cheapest Recipe</span>
            <span class="kpi-val">${cheapest ? fmtEx(cheapest.costEx) : '—'}</span>
            <span class="kpi-sub">${cheapest ? esc(cheapest.notable) : 'None'}</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Median Recipe Cost</span>
            <span class="kpi-val">${median ? fmtEx(median.costEx) : '—'}</span>
            <span class="kpi-sub">${median ? fmtDiv(median.costEx, exPerDiv) : ''}</span>
          </div>
        </div>

        <div class="hub-callout">
          <span class="hub-callout-label">Pricing Note</span>
          Estimated costs sum the three required Liquid Emotions using baseline exalted orb values from <code>/anoint/</code> and the snapshot ratio (${exPerDiv} ex per divine orb). Live market quotes shift quickly — override any emotion price in <a href="/anoint/">Anoint Recipe Finder</a> for exact live ranking.
        </div>

        <div class="pill-row" aria-label="Browse other Liquid Emotions">${allEmotionPills(em.slug)}</div>

        <h2 class="hub-section-title">All ${em.recipes.length} Recipes with ${esc(em.name)} <small>Sorted by est. cost ascending</small></h2>
        <div class="table-wrap">
          <table class="hub-table">
            <thead>
              <tr>
                <th>Passive Notable</th>
                <th>Exact 3-Emotion Combo</th>
                <th>Notable Stats</th>
                <th style="text-align:right;">Est. Cost</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>

        <div class="cta-bar">
          <a class="cta-box" href="/anoint/">
            <strong>/anoint/ · Interactive Cost Ranker →</strong>
            <span>Search all ${data.count} recipes by stat text, customize emotion prices, and copy Reddit/Discord Markdown.</span>
          </a>
          <a class="cta-box" href="/anoint/emotion/">
            <strong>All 13 Anoint Emotions + 13 Ancient Variants →</strong>
            <span>Compare recipe counts across every live ${PATCH} Liquid Emotion.</span>
          </a>
        </div>
      `,
    }));
  }

  // Index page covering 13 anoint emotions + accurate note on 13 Ancient Time-Lost Jewel emotions (26 total live catalog)
  const indexCards = emotionMeta
    .map(
      (em) => `<a class="hub-card" href="/anoint/emotion/${em.slug}/">
        <div class="hub-card-kicker">${esc(em.tier.label)} · Est. ${fmtEx(em.priceEx)}</div>
        <h3>${esc(em.name)}</h3>
        <p>${em.recipes.length} notable anoint recipes · Cheapest: ${esc(em.recipes[0]?.notable || '—')} (${em.recipes[0] ? fmtEx(em.recipes[0].costEx) : '—'})</p>
      </a>`,
    )
    .join('\n');

  const ancientRows = ANCIENT_LIQUID_EMOTIONS.map(
    (a) => `<tr>
      <td><strong>${esc(a.name)}</strong></td>
      <td class="mono">${esc(a.tier)}</td>
      <td>Time-Lost / Radius Jewel crafting (not used in amulet anoint recipes)</td>
    </tr>`,
  ).join('\n');

  const idxTitle = 'PoE 2 1.0.1 Liquid Emotion Anoint Hubs (13 Anoint + 13 Ancient)';
  const idxDesc = 'Browse every Path of Exile 2 (1.0.1) amulet anoint recipe grouped by Liquid Emotion (959 total notables across 13 emotions), plus reference notes for all 13 Ancient Liquid Emotions.';

  writeHtml(path.join(OUT_ANOINT_EMOTIONS, 'index.html'), renderPage({
    title: idxTitle,
    description: idxDesc,
    canonicalPath: '/anoint/emotion/',
    activeSection: 'crafting',
    jsonLd: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: idxTitle, description: idxDesc, url: `${SITE_URL}/anoint/emotion/` },
    bodyHtml: `
      <nav class="hub-crumb" aria-label="Breadcrumb">
        <a href="/">Home</a><span>/</span>
        <a href="/anoint/">Anoint Finder</a><span>/</span>
        <span style="color:var(--parchment);">Liquid Emotions</span>
      </nav>
      <header class="hub-head">
        <div class="hub-eyebrow">PoE 2 ${PATCH} · 26 Live-Catalog Liquid Emotions</div>
        <h1>Liquid Emotion Anoint Recipe Hubs</h1>
        <p class="hub-lead">
          Path of Exile 2 (${PATCH}) has <strong>26 live-catalog Liquid Emotions</strong>: <strong>13 standard Liquid Emotions</strong> used to anoint all <strong>${data.count} passive notables</strong> on amulets, and <strong>13 Ancient Liquid Emotions</strong> used for Time-Lost / Radius Jewel crafting.
        </p>
      </header>
      <h2 class="hub-section-title">13 Anoint Liquid Emotions <small>${data.count} total amulet recipes</small></h2>
      <div class="hub-grid">${indexCards}</div>

      <h2 class="hub-section-title">13 Ancient Liquid Emotions (Jewel Crafting) <small>Not used in amulet anoints</small></h2>
      <div class="hub-callout jade">
        <span class="hub-callout-label">Anti-Hallucination Note</span>
        Ancient Liquid Emotions do <strong>not</strong> have amulet anoint recipes in PoE 2 ${PATCH}. They act like rare-replace crafting currencies on Time-Lost / Radius Jewels (for example, <strong>Ancient Liquid Contempt</strong> and <strong>Ancient Potent Liquid Contempt</strong> add +1 Prefix / +1 Suffix as Fractured modifiers).
      </div>
      <div class="table-wrap">
        <table class="hub-table">
          <thead>
            <tr>
              <th>Ancient Liquid Emotion</th>
              <th>Tier</th>
              <th>PoE 2 ${PATCH} Usage</th>
            </tr>
          </thead>
          <tbody>${ancientRows}</tbody>
        </table>
      </div>
      <div class="cta-bar">
        <a class="cta-box" href="/anoint/">
          <strong>/anoint/ · Interactive Recipe Finder →</strong>
          <span>Filter all ${data.count} notables live, customize prices, and share Markdown tables.</span>
        </a>
        <a class="cta-box" href="/crafting/timelost-jewels/">
          <strong>Time-Lost Jewel Crafting Manual →</strong>
          <span>50/50 Ancient Potent Liquid Contempt state machine &amp; radius guides.</span>
        </a>
      </div>
    `,
  }));

  return { anointEmotionPages: emotionMeta.length + 1 };
}

function generateSpectreBrackets() {
  const data = JSON.parse(fs.readFileSync(SPECTRES_PATH, 'utf8'));
  cleanDir(OUT_SPECTRE_SPIRIT);

  const all = data.spectres;
  const minSp = Math.min(...all.map((s) => s.sp));
  const maxSp = Math.max(...all.map((s) => s.sp));

  let covered = 0;
  const bracketMeta = SPECTRE_BRACKETS.map((b) => {
    const list = all
      .filter((s) => s.sp >= b.min && s.sp <= b.max)
      .sort((a, c) => a.sp - c.sp || a.n.localeCompare(c.n));
    covered += list.length;
    return { ...b, list };
  });

  if (covered !== all.length) {
    throw new Error(`Spectre bracket coverage mismatch: ${covered} !== ${all.length}`);
  }

  const bracketPills = (activeSlug) =>
    bracketMeta
      .map((b) => `<a class="nav-pill${b.slug === activeSlug ? ' active' : ''}" href="/spectres/spirit/${b.slug}/">${esc(b.label)} (${b.list.length})</a>`)
      .join('');

  for (const b of bracketMeta) {
    const canonicalPath = `/spectres/spirit/${b.slug}/`;
    const title = `PoE 2 1.0.1 Bind Spectres (${b.label}) — ${b.list.length} Spectres`;
    const description = `Complete static table of all ${b.list.length} Path of Exile 2 (1.0.1) Bind Spectre monsters costing ${b.label}: exact Spirit cost, damage types, skills, and max count at 200 Spirit.`;

    const rows = b.list
      .map((s) => {
        const maxAt200 = Math.floor(200 / s.sp);
        const leftover = 200 - maxAt200 * s.sp;
        const dmgHtml = (s.dt || [])
          .map((d) => `<span class="tag-chip dmg-${esc(d.toLowerCase())}">${esc(d)}</span>`)
          .join('');
        const skillsHtml = (s.sk || []).length > 0 ? s.sk.map(esc).join(', ') : '—';
        return `<tr>
          <td><a href="/spectres/?q=${encodeURIComponent(s.n)}"><strong>${esc(s.n)}</strong></a></td>
          <td class="num mono">${s.sp}</td>
          <td>${dmgHtml || '—'}</td>
          <td>${skillsHtml}</td>
          <td class="num mono">${maxAt200}<div style="font-size:0.71rem;color:var(--stone);">${leftover} sp left</div></td>
        </tr>`;
      })
      .join('\n');

    const jsonLd = {
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'BreadcrumbList',
          itemListElement: [
            { '@type': 'ListItem', position: 1, name: 'Home', item: `${SITE_URL}/` },
            { '@type': 'ListItem', position: 2, name: 'Spectre Database', item: `${SITE_URL}/spectres/` },
            { '@type': 'ListItem', position: 3, name: 'Spirit Brackets', item: `${SITE_URL}/spectres/spirit/` },
            { '@type': 'ListItem', position: 4, name: b.label, item: `${SITE_URL}${canonicalPath}` },
          ],
        },
        {
          '@type': 'Dataset',
          name: title,
          description,
          url: `${SITE_URL}${canonicalPath}`,
          version: PATCH,
          isAccessibleForFree: true,
        },
      ],
    };

    writeHtml(path.join(OUT_SPECTRE_SPIRIT, b.slug, 'index.html'), renderPage({
      title,
      description,
      canonicalPath,
      activeSection: 'builds',
      jsonLd,
      bodyHtml: `
        <nav class="hub-crumb" aria-label="Breadcrumb">
          <a href="/">Home</a><span>/</span>
          <a href="/spectres/">Spectre Database</a><span>/</span>
          <a href="/spectres/spirit/">Spirit Brackets</a><span>/</span>
          <span style="color:var(--parchment);">${esc(b.label)}</span>
        </nav>
        <header class="hub-head">
          <div class="hub-eyebrow">PoE 2 ${PATCH} · Bind Spectre Spirit Bracket</div>
          <h1>Bind Spectres: ${esc(b.label)}</h1>
          <p class="hub-lead">
            ${esc(b.desc)} Complete static index of all <strong>${b.list.length}</strong> Path of Exile 2 (${PATCH}) entries in the ${esc(b.label)} tier (${all.length} total spectres indexed across all 4 brackets).
          </p>
        </header>

        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Spectres in Bracket</span>
            <span class="kpi-val">${b.list.length}</span>
            <span class="kpi-sub">Out of ${all.length} total ${PATCH} Spectres</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Spirit Range</span>
            <span class="kpi-val">${b.list[0]?.sp ?? b.min}–${b.list[b.list.length - 1]?.sp ?? b.max}</span>
            <span class="kpi-sub">Full database spans ${minSp}–${maxSp} Spirit</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Max @ 200 Spirit</span>
            <span class="kpi-val">${Math.floor(200 / (b.list[b.list.length - 1]?.sp || b.min))}–${Math.floor(200 / (b.list[0]?.sp || b.min))}</span>
            <span class="kpi-sub">Use /spectres/ for custom Spirit pools</span>
          </div>
        </div>

        <div class="pill-row" aria-label="Other Spirit brackets">${bracketPills(b.slug)}</div>

        <h2 class="hub-section-title">All ${b.list.length} Spectres (${esc(b.label)}) <small>Sorted by Spirit cost ascending</small></h2>
        <div class="table-wrap">
          <table class="hub-table">
            <thead>
              <tr>
                <th>Spectre Name</th>
                <th style="text-align:right;">Spirit</th>
                <th>Damage Types</th>
                <th>Skills</th>
                <th style="text-align:right;">Max @ 200 Sp</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>

        <div class="cta-bar">
          <a class="cta-box" href="/spectres/">
            <strong>/spectres/ · Interactive Pool Calculator →</strong>
            <span>Search all ${all.length} Spectres live by skill, damage type, and your exact Spirit pool.</span>
          </a>
          <a class="cta-box" href="/spirit/">
            <strong>/spirit/ · Spirit 0/1 Knapsack Solver →</strong>
            <span>Optimize auras, persistent buffs, and minion reservations without wasting Spirit.</span>
          </a>
        </div>
      `,
    }));
  }

  // Index page /spectres/spirit/index.html
  const cards = bracketMeta
    .map(
      (b) => `<a class="hub-card" href="/spectres/spirit/${b.slug}/">
        <div class="hub-card-kicker">${esc(b.shortLabel)} · ${b.list.length} entries</div>
        <h3>${esc(b.label)}</h3>
        <p>${esc(b.desc)}</p>
      </a>`,
    )
    .join('\n');

  const idxTitle = `PoE 2 1.0.1 Bind Spectre Spirit Brackets (${all.length} Total Spectres)`;
  const idxDesc = `Static HTML directory of all ${all.length} Path of Exile 2 (1.0.1) Bind Spectre monsters grouped by Spirit reservation cost (16–40, 41–60, 61–80, 81+).`;

  writeHtml(path.join(OUT_SPECTRE_SPIRIT, 'index.html'), renderPage({
    title: idxTitle,
    description: idxDesc,
    canonicalPath: '/spectres/spirit/',
    activeSection: 'builds',
    jsonLd: { '@context': 'https://schema.org', '@type': 'CollectionPage', name: idxTitle, description: idxDesc, url: `${SITE_URL}/spectres/spirit/` },
    bodyHtml: `
      <nav class="hub-crumb" aria-label="Breadcrumb">
        <a href="/">Home</a><span>/</span>
        <a href="/spectres/">Spectre Database</a><span>/</span>
        <span style="color:var(--parchment);">Spirit Brackets</span>
      </nav>
      <header class="hub-head">
        <div class="hub-eyebrow">PoE 2 ${PATCH} · Complete Static Directory</div>
        <h1>Bind Spectre Spirit-Bracket Hubs</h1>
        <p class="hub-lead">
          All <strong>${all.length} Bind Spectre entries</strong> in Path of Exile 2 (${PATCH}) spanning <strong>${minSp}–${maxSp} Spirit</strong>, organized into 4 fast-loading static HTML tables for instant lookup and indexing.
        </p>
      </header>
      <div class="hub-grid">${cards}</div>
      <div class="cta-bar">
        <a class="cta-box" href="/spectres/">
          <strong>/spectres/ · Live Search &amp; Pool Math →</strong>
          <span>Filter interactively by damage type, skill, and custom Spirit pool.</span>
        </a>
        <a class="cta-box" href="/spirit/">
          <strong>/spirit/ · Spirit Knapsack Solver →</strong>
          <span>Balance Spectres alongside persistent aura reservations.</span>
        </a>
      </div>
    `,
  }));

  return { spectrePages: bracketMeta.length + 1, spectreCount: covered };
}

function main() {
  const mp = generateModPools();
  const an = generateAnointEmotions();
  const sp = generateSpectreBrackets();
  const total = mp.modPoolPages + an.anointEmotionPages + sp.spectrePages;
  console.log(
    `[generate-seo-hubs] Generated ${total} static SEO hub pages (${mp.modPoolPages} mod-pool, ${an.anointEmotionPages} anoint-emotion, ${sp.spectrePages} spectre-spirit covering ${sp.spectreCount} spectres) [updated ${LAST_UPDATED}]`,
  );
}

main();
