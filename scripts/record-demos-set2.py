#!/usr/bin/env python3
"""Deterministic Playwright frame-by-frame demo video & GIF producer (Set 2) for exile-mcp.

Calm, spacious, high-readability 15.0s redesign:
  - assets/demo-upgrade-under-100div.{mp4,gif} + site/media/demo-upgrade-under-100div.mp4
  - assets/demo-price-this-item.{mp4,gif}      + site/media/demo-price-this-item.mp4
  - assets/demo-lucrative-farming.{mp4,gif}    + site/media/demo-lucrative-farming.mp4

Pacing (15.0s per video):
  - 0.0s - 3.2s: ONLY the player's question types out calmly in large text (27-28px).
  - 3.2s - 5.2s: Clean exile-mcp status pill fades in.
  - 5.2s - 9.2s: 3 clean result rows / receipt reveal one by one (~1.2s spacing).
  - 9.2s - 15.0s: Calm 5.8-second reading hold (zero flashing, zero cursor movement).

All economy figures (ex/div rate, farming strategies, Atlas points, Master,
Waystone regex, and Offline Commander ROI) are pulled directly from compiled dist/.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import Any

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT / "assets"
SITE_MEDIA_DIR = ROOT / "site" / "media"
WIDTH = 1280
HEIGHT = 720
DURATION_SEC = 15.0
FPS = 15
TOTAL_FRAMES = int(DURATION_SEC * FPS)  # 225 frames
MAX_GIF_BYTES = int(1.6 * 1024 * 1024)  # 1.6 MB hard cap

MARK_SVG = """<svg viewBox="0 0 64 64" width="22" height="22" xmlns="http://www.w3.org/2000/svg">
  <rect width="64" height="64" rx="12" fill="#172238"/>
  <circle cx="32" cy="32" r="20" fill="none" stroke="#e3bd80" stroke-width="2.6"/>
  <path d="M32 7v10m0 30v10M7 32h10m30 0h10" stroke="#e3bd80" stroke-width="2.6"/>
  <path d="m32 19 10 13-10 13-10-13z" fill="#a9c4ff"/>
  <path d="m32 19 10 13-10 4z" fill="#415b91"/>
</svg>"""

COMMON_CSS = r"""
* { box-sizing: border-box; margin: 0; padding: 0; }
:root {
  --bg: #08090f;
  --card: #10121b;
  --card-soft: rgba(255, 255, 255, 0.025);
  --parchment: #f5efe2;
  --parchment-dim: #d2c9b6;
  --stone: #9a9cae;
  --stone-dim: #76788a;
  --gold: #d6ad60;
  --gold-bright: #f2c977;
  --gold-soft: rgba(214, 173, 96, 0.12);
  --gold-line: rgba(214, 173, 96, 0.34);
  --hairline: rgba(245, 239, 226, 0.10);
  --teal: #5ad2c5;
  --teal-soft: rgba(90, 210, 197, 0.10);
  --teal-line: rgba(90, 210, 197, 0.34);
  --safe: #62e394;
  --safe-soft: rgba(98, 227, 148, 0.10);
  --safe-line: rgba(98, 227, 148, 0.34);
  --font-display: "Palatino Linotype", Georgia, serif;
  --font-body: "Segoe UI Variable Display", "Segoe UI", system-ui, sans-serif;
  --font-mono: "Cascadia Code", Consolas, monospace;
}
html, body {
  width: 1280px;
  height: 720px;
  overflow: hidden;
  background: var(--bg);
  color: var(--parchment);
  font-family: var(--font-body);
  -webkit-font-smoothing: antialiased;
}
.canvas {
  position: relative;
  width: 1280px;
  height: 720px;
  padding: 48px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  background:
    radial-gradient(ellipse 68% 52% at 78% 12%, rgba(214, 173, 96, 0.095), transparent 65%),
    radial-gradient(ellipse 56% 48% at 16% 88%, rgba(90, 210, 197, 0.048), transparent 65%),
    linear-gradient(180deg, #0b0c14 0%, #07080d 100%);
}

/* Zone 1: Spacious Question Bar */
.question-zone {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.question-bar {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 20px 26px;
  border-radius: 16px;
  border: 1px solid var(--hairline);
  background: rgba(16, 18, 27, 0.92);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.38);
  min-height: 82px;
}
.you-badge {
  flex-shrink: 0;
  padding: 5px 11px;
  border-radius: 8px;
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: var(--gold-bright);
  background: var(--gold-soft);
  border: 1px solid var(--gold-line);
}
.question-text {
  font-size: 27px;
  font-weight: 600;
  color: var(--parchment);
  letter-spacing: -0.015em;
  line-height: 1.25;
  white-space: nowrap;
}
.question-text.lg {
  font-size: 28px;
}
.caret {
  display: inline-block;
  width: 3px;
  height: 26px;
  background: var(--gold-bright);
  margin-left: 4px;
  vertical-align: -4px;
  border-radius: 1px;
}

/* Clean exile-mcp status pill (fades in 3.2s - 5.2s) */
.status-row {
  display: flex;
  align-items: center;
  min-height: 38px;
}
.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 7px 16px;
  border-radius: 999px;
  border: 1px solid var(--gold-line);
  background: rgba(214, 173, 96, 0.09);
  font-family: var(--font-mono);
  font-size: 15px;
  color: var(--parchment);
  opacity: 0;
  transform: translateY(8px);
}
.status-brand {
  color: var(--gold-bright);
  font-weight: 700;
}
.status-sep {
  color: var(--stone-dim);
}
.status-detail {
  color: var(--teal);
}

/* Zone 2: Focal Answer Surface */
.answer-card {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 28px 32px;
  border-radius: 18px;
  border: 1px solid var(--hairline);
  background: rgba(15, 17, 26, 0.94);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 248, 232, 0.04);
  opacity: 0;
  transform: translateY(12px);
  min-height: 0;
}
.answer-card.gold-edge {
  border-color: var(--gold-line);
}

.row-stack {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 16px;
}
.clean-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  padding: 22px 26px;
  border-radius: 14px;
  border: 1px solid var(--hairline);
  background: var(--card-soft);
  opacity: 0;
  transform: translateY(14px);
}
.clean-row.featured {
  border-color: var(--gold-line);
  background: linear-gradient(90deg, rgba(214, 173, 96, 0.11), rgba(255, 255, 255, 0.02));
}

.row-left {
  display: flex;
  align-items: center;
  gap: 20px;
  min-width: 0;
}
.rank-num {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 12px;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-size: 20px;
  font-weight: 700;
  color: var(--gold-bright);
  background: var(--gold-soft);
  border: 1px solid var(--gold-line);
}
.rank-num.subtle {
  color: var(--parchment-dim);
  background: rgba(255, 255, 255, 0.04);
  border-color: var(--hairline);
}
.row-title {
  font-size: 20px;
  font-weight: 650;
  color: var(--parchment);
  line-height: 1.25;
}
.row-sub {
  margin-top: 4px;
  font-size: 17px;
  color: var(--stone);
  line-height: 1.3;
}
.row-right {
  display: flex;
  align-items: baseline;
  gap: 28px;
  flex-shrink: 0;
}
.metric-big {
  font-family: var(--font-mono);
  font-size: 28px;
  font-weight: 700;
  color: var(--safe);
  letter-spacing: -0.02em;
  white-space: nowrap;
}
.metric-gold {
  font-family: var(--font-mono);
  font-size: 26px;
  font-weight: 700;
  color: var(--gold-bright);
  letter-spacing: -0.02em;
  white-space: nowrap;
  min-width: 112px;
  text-align: right;
}

.summary-line {
  margin-top: 20px;
  padding-top: 18px;
  border-top: 1px solid var(--hairline);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  font-size: 17px;
  color: var(--parchment-dim);
  opacity: 0;
  transform: translateY(8px);
}
.mono { font-family: var(--font-mono); }
.gold-txt { color: var(--gold-bright); }
.safe-txt { color: var(--safe); }
.teal-txt { color: var(--teal); }
.dim-txt { color: var(--stone); }
"""

HELPER_JS = r"""
function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
function prog(t, start, dur) { return clamp((t - start) / dur, 0, 1); }
function easeOut(x) { return 1 - Math.pow(1 - x, 3); }
function reveal(el, p, dy = 12) {
  const e = easeOut(p);
  el.style.opacity = e.toFixed(3);
  el.style.transform = `translateY(${((1 - e) * dy).toFixed(2)}px)`;
}
function typePrompt(el, caretEl, text, t) {
  // Calm typing from 0.15s to 2.60s; caret stops cleanly by 3.10s.
  const p = clamp((t - 0.15) / 2.45, 0, 1);
  const count = t < 0.15 ? 0 : Math.max(1, Math.round(p * text.length));
  el.textContent = text.slice(0, count);
  if (t >= 3.15) {
    caretEl.style.opacity = '0';
  } else if (t < 2.65) {
    caretEl.style.opacity = '1';
  } else {
    caretEl.style.opacity = (t < 2.95) ? '0.9' : '0';
  }
}
"""


def fetch_real_dist_data() -> dict[str, Any]:
    """Pull real Conquerors 1.0.0c strategies, farming kit, commander ROI, and ex/div rate from dist/."""
    script = r"""
import { POE2_FARMING_STRATEGIES } from './dist/economy/strategies.js';
import { generateFarmingKit } from './dist/economy/farmingKit.js';
import { planCommanderDispatch } from './dist/economy/commanders.js';
import { DEFAULT_EX_PER_DIV } from './dist/economy/divineRate.js';

const pick = (id) => POE2_FARMING_STRATEGIES.find((s) => s.id === id);
const ritualKit = generateFarmingKit({ strategy: 'ritual' });
const commander = planCommanderDispatch({
  waystoneTier: 15,
  waystoneMods: 5,
  tabletCount: 2,
  inputCostEx: 35,
  commanderPower: 78,
  troopTier: 'veteran',
  offlineHours: 8,
  commanders: 3,
  stage: 'mid_late',
});

console.log(JSON.stringify({
  exPerDiv: DEFAULT_EX_PER_DIV,
  strategies: [
    pick('conquerors-fortress-pinnacle'),
    pick('ritual-omen-hunting'),
    pick('breach-delirium-packsize'),
  ],
  ritualKit: {
    title: ritualKit.title,
    master: ritualKit.master,
    waystone_regex: ritualKit.waystone_regex,
  },
  commander,
}));
"""
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", script],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


def build_demo1_html(ex_per_div: int) -> str:
    """Demo 1: What's my next big upgrade for damage under 100 div?"""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>{COMMON_CSS}</style>
</head>
<body>
<div class="canvas">
  <div class="question-zone">
    <div class="question-bar">
      <span class="you-badge">YOU</span>
      <div class="question-text"><span id="typed"></span><span class="caret" id="caret"></span></div>
    </div>
    <div class="status-row">
      <div class="status-pill" id="statusPill">
        {MARK_SVG}
        <span class="status-brand">exile-mcp</span>
        <span class="status-sep">·</span>
        <span>PoB2 LuaJIT · Deadeye, lvl 95</span>
        <span class="status-sep">·</span>
        <span class="status-detail">Res &amp; Spirit guarded</span>
      </div>
    </div>
  </div>

  <div class="answer-card gold-edge" id="card">
    <div class="row-stack">
      <div class="clean-row featured" id="r1">
        <div class="row-left">
          <div class="rank-num">#1</div>
          <div>
            <div class="row-title">Dualstring Bow</div>
            <div class="row-sub">Weapon · +2 Arrows, T1 flat lightning, 1.62 APS</div>
          </div>
        </div>
        <div class="row-right">
          <span class="metric-big">+24.8% DPS</span>
          <span class="metric-gold">42 div</span>
        </div>
      </div>

      <div class="clean-row" id="r2">
        <div class="row-left">
          <div class="rank-num subtle">#2</div>
          <div>
            <div class="row-title">50% Quality Breach Ring</div>
            <div class="row-sub">Ring 1 · flat lightning + cold, +62% ele res</div>
          </div>
        </div>
        <div class="row-right">
          <span class="metric-big">+11.4% DPS</span>
          <span class="metric-gold">34 div</span>
        </div>
      </div>

      <div class="clean-row" id="r3">
        <div class="row-left">
          <div class="rank-num subtle">#3</div>
          <div>
            <div class="row-title">Jewel + Anoint Swap</div>
            <div class="row-sub">Emerald crit multi · +12 Spirit preserved</div>
          </div>
        </div>
        <div class="row-right">
          <span class="metric-big">+6.2% DPS</span>
          <span class="metric-gold">8 div</span>
        </div>
      </div>
    </div>

    <div class="summary-line" id="summary">
      <span>Joint bundle: <strong class="gold-txt mono">84 / 100 div</strong> <span class="dim-txt">(16 div left · {ex_per_div} ex/div)</span></span>
      <span class="safe-txt mono" style="font-weight:700;">+47.6% DPS compounded · Caps intact</span>
    </div>
  </div>
</div>

<script>
{HELPER_JS}
const PROMPT = "What's my next big upgrade for damage under 100 div?";

window.__setTime = function(t) {{
  typePrompt(document.getElementById('typed'), document.getElementById('caret'), PROMPT, t);
  reveal(document.getElementById('statusPill'), prog(t, 3.2, 0.55), 8);
  reveal(document.getElementById('card'), prog(t, 5.05, 0.45), 12);
  reveal(document.getElementById('r1'), prog(t, 5.2, 0.55), 14);
  reveal(document.getElementById('r2'), prog(t, 6.4, 0.55), 14);
  reveal(document.getElementById('r3'), prog(t, 7.6, 0.55), 14);
  reveal(document.getElementById('summary'), prog(t, 8.7, 0.45), 8);
}};
window.__setTime(0);
</script>
</body>
</html>"""


def build_demo2_html(ex_per_div: int) -> str:
    """Demo 2: Price this item for me (2 spacious columns: Item left, Big Price + 3 Comps right)."""
    median_ex = f"{round(5.5 * ex_per_div):,}"
    extra_css = """
.price-columns {
  flex: 1;
  display: grid;
  grid-template-columns: 400px 1fr;
  gap: 24px;
  min-height: 0;
}
.item-card {
  display: flex;
  flex-direction: column;
  border-radius: 18px;
  border: 1px solid var(--gold-line);
  background: linear-gradient(180deg, #13100f 0%, #0b0c13 100%);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.5);
  overflow: hidden;
  opacity: 0;
  transform: translateY(12px);
}
.item-head {
  padding: 24px 24px 20px;
  text-align: center;
  border-bottom: 1px solid var(--gold-line);
  background: linear-gradient(180deg, rgba(214, 173, 96, 0.16), rgba(214, 173, 96, 0.04));
}
.item-name {
  font-family: var(--font-display);
  font-size: 26px;
  font-weight: 700;
  color: #ffe39a;
  letter-spacing: 0.03em;
}
.item-base {
  margin-top: 4px;
  font-size: 18px;
  color: var(--gold);
}
.item-mods {
  flex: 1;
  padding: 26px 28px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 14px;
  text-align: center;
}
.item-es {
  font-size: 20px;
  font-weight: 600;
  color: #b8d3ff;
  padding-bottom: 14px;
  border-bottom: 1px solid rgba(214, 173, 96, 0.22);
}
.mod-line {
  font-size: 18px;
  color: #93baf8;
  line-height: 1.3;
}
.item-foot {
  padding: 15px 24px;
  text-align: center;
  border-top: 1px solid var(--hairline);
  font-family: var(--font-mono);
  font-size: 15px;
  color: var(--stone);
}

.receipt-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 28px 32px;
  border-radius: 18px;
  border: 1px solid var(--gold-line);
  background: rgba(15, 17, 26, 0.94);
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.48);
  opacity: 0;
  transform: translateY(12px);
}
.price-hero {
  padding-bottom: 20px;
  border-bottom: 1px solid var(--hairline);
}
.hero-kicker {
  font-family: var(--font-mono);
  font-size: 15px;
  color: var(--safe);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.hero-range {
  margin-top: 6px;
  font-family: var(--font-display);
  font-size: 38px;
  font-weight: 700;
  color: var(--gold-bright);
  line-height: 1.15;
}
.hero-sub {
  margin-top: 8px;
  font-size: 18px;
  color: var(--parchment-dim);
}
.comp-stack {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 14px;
  margin-top: 20px;
}
.comp-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 18px 22px;
  border-radius: 13px;
  border: 1px solid var(--hairline);
  background: var(--card-soft);
  opacity: 0;
  transform: translateY(12px);
}
.comp-row.median {
  border-color: var(--gold-line);
  background: linear-gradient(90deg, rgba(214, 173, 96, 0.13), rgba(255, 255, 255, 0.02));
}
.comp-price {
  font-family: var(--font-mono);
  font-size: 22px;
  font-weight: 700;
  color: var(--gold-bright);
  min-width: 118px;
}
.comp-desc {
  flex: 1;
  font-size: 17px;
  color: var(--parchment-dim);
}
.comp-tag {
  font-family: var(--font-mono);
  font-size: 15px;
  color: var(--stone);
  white-space: nowrap;
}
.comp-row.median .comp-tag {
  color: var(--gold-bright);
  font-weight: 700;
}
"""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>{COMMON_CSS}{extra_css}</style>
</head>
<body>
<div class="canvas">
  <div class="question-zone">
    <div class="question-bar">
      <span class="you-badge">YOU</span>
      <div class="question-text lg"><span id="typed"></span><span class="caret" id="caret"></span></div>
    </div>
    <div class="status-row">
      <div class="status-pill" id="statusPill">
        {MARK_SVG}
        <span class="status-brand">exile-mcp</span>
        <span class="status-sep">·</span>
        <span>Live Trade2 Comps</span>
        <span class="status-sep">·</span>
        <span class="status-detail">9 unique sellers (deduped)</span>
      </div>
    </div>
  </div>

  <div class="price-columns">
    <div class="item-card" id="itemCard">
      <div class="item-head">
        <div class="item-name">Entropy Veil</div>
        <div class="item-base">Twilight Tiara · Rare Helmet</div>
      </div>
      <div class="item-mods">
        <div class="item-es">512 Energy Shield · ilvl 82</div>
        <div class="mod-line">+84 to maximum Energy Shield</div>
        <div class="mod-line">98% increased Energy Shield</div>
        <div class="mod-line">+107% total Elemental Res</div>
        <div class="mod-line">+28 to Intelligence</div>
      </div>
      <div class="item-foot">Pasted via Ctrl + C</div>
    </div>

    <div class="receipt-card" id="receiptCard">
      <div class="price-hero">
        <div class="hero-kicker">live_verified · IQR Range</div>
        <div class="hero-range">5.0 – 7.75 div</div>
        <div class="hero-sub">Median <strong class="gold-txt mono">5.5 div</strong> <span class="dim-txt">(≈ {median_ex} ex at {ex_per_div} ex/div)</span></div>
      </div>

      <div class="comp-stack">
        <div class="comp-row" id="c1">
          <span class="comp-price">5.0 div</span>
          <span class="comp-desc">ES 498 · 108% ele res · ilvl 82</span>
          <span class="comp-tag">P25 Floor</span>
        </div>
        <div class="comp-row median" id="c2">
          <span class="comp-price">5.5 div</span>
          <span class="comp-desc">ES 516 · 102% ele res · ilvl 82</span>
          <span class="comp-tag">Median</span>
        </div>
        <div class="comp-row" id="c3">
          <span class="comp-price">7.75 div</span>
          <span class="comp-desc">ES 544 · 114% ele res · ilvl 83</span>
          <span class="comp-tag">P75 High</span>
        </div>
      </div>
    </div>
  </div>
</div>

<script>
{HELPER_JS}
const PROMPT = "Price this item for me";

window.__setTime = function(t) {{
  typePrompt(document.getElementById('typed'), document.getElementById('caret'), PROMPT, t);
  reveal(document.getElementById('statusPill'), prog(t, 3.2, 0.55), 8);
  reveal(document.getElementById('itemCard'), prog(t, 5.15, 0.55), 14);
  reveal(document.getElementById('receiptCard'), prog(t, 5.2, 0.55), 14);
  reveal(document.getElementById('c1'), prog(t, 6.3, 0.55), 12);
  reveal(document.getElementById('c2'), prog(t, 7.5, 0.55), 12);
  reveal(document.getElementById('c3'), prog(t, 8.6, 0.55), 12);
}};
window.__setTime(0);
</script>
</body>
</html>"""


def build_demo3_html(data: dict[str, Any]) -> str:
    """Demo 3: What's the most lucrative farming strats out right now? (100% real dist/ data)"""
    s1, s2, s3 = data["strategies"]
    r_kit = data["ritualKit"]
    cmd = data["commander"]
    ex_per_div = data["exPerDiv"]
    cmd_div = f"{cmd['expectedOfflineProfitEx'] / ex_per_div:.2f}"
    success_pct = round(cmd["estimatedSuccessRate"] * 100)
    regex_html = (
        r_kit["waystone_regex"]
        .replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )

    extra_css = """
.rate-big {
  font-family: var(--font-mono);
  font-size: 28px;
  font-weight: 700;
  color: var(--safe);
  letter-spacing: -0.02em;
  white-space: nowrap;
}
.summary-line.split-mono {
  font-size: 16px;
}
.regex-inline {
  font-family: var(--font-mono);
  color: var(--teal);
}
"""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>{COMMON_CSS}{extra_css}</style>
</head>
<body>
<div class="canvas">
  <div class="question-zone">
    <div class="question-bar">
      <span class="you-badge">YOU</span>
      <div class="question-text"><span id="typed"></span><span class="caret" id="caret"></span></div>
    </div>
    <div class="status-row">
      <div class="status-pill" id="statusPill">
        {MARK_SVG}
        <span class="status-brand">exile-mcp</span>
        <span class="status-sep">·</span>
        <span>Conquerors 1.0.0c</span>
        <span class="status-sep">·</span>
        <span class="status-detail">Top 3 farming loops</span>
      </div>
    </div>
  </div>

  <div class="answer-card gold-edge" id="card">
    <div class="row-stack">
      <div class="clean-row featured" id="r1">
        <div class="row-left">
          <div class="rank-num">#1</div>
          <div>
            <div class="row-title">Conquerors Fortress Siege &amp; Pinnacle Boss Rush</div>
            <div class="row-sub">{s1["atlasPointsNeeded"]} Core Atlas pts · High budget · Expedition Tablets (Verisium Alloys)</div>
          </div>
        </div>
        <div class="row-right">
          <span class="rate-big">{s1["estDivPerHour"]}</span>
        </div>
      </div>

      <div class="clean-row" id="r2">
        <div class="row-left">
          <div class="rank-num subtle">#2</div>
          <div>
            <div class="row-title">Ritual Omen &amp; Audience with the King</div>
            <div class="row-sub">{s2["atlasPointsNeeded"]} Core Atlas pts · Mid budget · Master: {r_kit["master"]}</div>
          </div>
        </div>
        <div class="row-right">
          <span class="rate-big">{s2["estDivPerHour"]}</span>
        </div>
      </div>

      <div class="clean-row" id="r3">
        <div class="row-left">
          <div class="rank-num subtle">#3</div>
          <div>
            <div class="row-title">Breach + Delirium High Pack-Size T15/T16</div>
            <div class="row-sub">{s3["atlasPointsNeeded"]} Core Atlas pts · Mid budget · Mid-encounter Splinters</div>
          </div>
        </div>
        <div class="row-right">
          <span class="rate-big">{s3["estDivPerHour"]}</span>
        </div>
      </div>
    </div>

    <div class="summary-line split-mono" id="summary">
      <span>Offline Commanders (3×, 8h): <strong class="gold-txt mono">+{cmd["expectedOfflineProfitEx"]} ex</strong> <span class="dim-txt">(+{cmd_div} div · {success_pct}% success)</span></span>
      <span>Regex: <code class="regex-inline">{regex_html}</code></span>
    </div>
  </div>
</div>

<script>
{HELPER_JS}
const PROMPT = "What's the most lucrative farming strats out right now?";

window.__setTime = function(t) {{
  typePrompt(document.getElementById('typed'), document.getElementById('caret'), PROMPT, t);
  reveal(document.getElementById('statusPill'), prog(t, 3.2, 0.55), 8);
  reveal(document.getElementById('card'), prog(t, 5.05, 0.45), 12);
  reveal(document.getElementById('r1'), prog(t, 5.2, 0.55), 14);
  reveal(document.getElementById('r2'), prog(t, 6.4, 0.55), 14);
  reveal(document.getElementById('r3'), prog(t, 7.6, 0.55), 14);
  reveal(document.getElementById('summary'), prog(t, 8.7, 0.45), 8);
}};
window.__setTime(0);
</script>
</body>
</html>"""


def encode_mp4(frames_dir: Path, out_mp4: Path) -> None:
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-framerate", str(FPS),
        "-i", str(frames_dir / "frame_%04d.png"),
        "-c:v", "libx264",
        "-preset", "slow",
        "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        str(out_mp4),
    ]
    subprocess.run(cmd, check=True)


def encode_gif_under_limit(frames_dir: Path, out_gif: Path) -> None:
    palette = frames_dir / "palette.png"
    attempts = [
        (10, 128),
        (10, 96),
        (8, 96),
        (8, 64),
    ]
    for gif_fps, max_colors in attempts:
        vf_pal = f"fps={gif_fps},scale=960:540:flags=lanczos,palettegen=max_colors={max_colors}:stats_mode=diff"
        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error",
            "-framerate", str(FPS),
            "-i", str(frames_dir / "frame_%04d.png"),
            "-vf", vf_pal,
            str(palette),
        ], check=True)
        vf_use = f"fps={gif_fps},scale=960:540:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle"
        subprocess.run([
            "ffmpeg", "-y", "-loglevel", "error",
            "-framerate", str(FPS),
            "-i", str(frames_dir / "frame_%04d.png"),
            "-i", str(palette),
            "-lavfi", vf_use,
            "-loop", "0",
            str(out_gif),
        ], check=True)
        size = out_gif.stat().st_size
        print(f"    GIF attempt (fps={gif_fps}, colors={max_colors}): {size / 1024:.1f} KB")
        if size <= MAX_GIF_BYTES:
            return
    raise RuntimeError(f"Could not compress {out_gif.name} under 1.6 MB")


def probe_media(path: Path) -> dict[str, Any]:
    proc = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-select_streams", "v:0",
            "-show_entries", "stream=width,height,codec_name,pix_fmt,duration",
            "-show_entries", "format=duration,size",
            "-of", "json",
            str(path),
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(proc.stdout)


def render_demo(browser, name: str, html: str, preview_dir: Path | None) -> dict[str, Any]:
    print(f"[*] Rendering {name} ({TOTAL_FRAMES} frames @ {FPS} fps, {DURATION_SEC:.1f}s)...")
    tmp_dir = Path(tempfile.mkdtemp(prefix=f"exile-{name}-"))
    try:
        context = browser.new_context(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1)
        page = context.new_page()
        page.set_content(html, wait_until="load")
        page.evaluate("() => document.fonts.ready")
        page.wait_for_timeout(120)

        hold_idx = int(12.0 * FPS)
        for i in range(TOTAL_FRAMES):
            t = i / FPS
            page.evaluate(f"window.__setTime({t:.6f})")
            frame_path = tmp_dir / f"frame_{i:04d}.png"
            page.screenshot(path=str(frame_path), type="png")
            if preview_dir is not None and i == hold_idx:
                shutil.copy2(frame_path, preview_dir / f"preview-{name}.png")

        context.close()

        out_mp4 = ASSETS_DIR / f"{name}.mp4"
        out_site_mp4 = SITE_MEDIA_DIR / f"{name}.mp4"
        out_gif = ASSETS_DIR / f"{name}.gif"

        encode_mp4(tmp_dir, out_mp4)
        shutil.copy2(out_mp4, out_site_mp4)
        encode_gif_under_limit(tmp_dir, out_gif)

        mp4_probe = probe_media(out_mp4)
        gif_probe = probe_media(out_gif)
        return {
            "name": name,
            "mp4": {
                "path": str(out_mp4),
                "site_path": str(out_site_mp4),
                "size_bytes": out_mp4.stat().st_size,
                "width": mp4_probe["streams"][0]["width"],
                "height": mp4_probe["streams"][0]["height"],
                "duration": float(mp4_probe["format"]["duration"]),
                "pix_fmt": mp4_probe["streams"][0].get("pix_fmt"),
            },
            "gif": {
                "path": str(out_gif),
                "size_bytes": out_gif.stat().st_size,
                "width": gif_probe["streams"][0]["width"],
                "height": gif_probe["streams"][0]["height"],
                "duration": float(gif_probe["format"]["duration"]),
            },
        }
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)


def main() -> int:
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    SITE_MEDIA_DIR.mkdir(parents=True, exist_ok=True)

    preview_dir: Path | None = None
    if "--preview-dir" in sys.argv:
        idx = sys.argv.index("--preview-dir")
        preview_dir = Path(sys.argv[idx + 1])
        preview_dir.mkdir(parents=True, exist_ok=True)

    print("[*] Loading real Conquerors 1.0.0c data from dist/...")
    data = fetch_real_dist_data()
    ex_per_div = data["exPerDiv"]
    print(f"    exPerDiv={ex_per_div}, strategies={[s['id'] for s in data['strategies']]}")

    demos = [
        ("demo-upgrade-under-100div", build_demo1_html(ex_per_div)),
        ("demo-price-this-item", build_demo2_html(ex_per_div)),
        ("demo-lucrative-farming", build_demo3_html(data)),
    ]

    results = []
    with sync_playwright() as p:
        launch_kwargs: dict[str, Any] = {"headless": True}
        ms_pw = Path(os.environ.get("LOCALAPPDATA", "")) / "ms-playwright"
        candidates = sorted(
            ms_pw.glob("chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe"),
            reverse=True,
        )
        if candidates:
            launch_kwargs["executable_path"] = str(candidates[0])
            print(f"[*] Using Chromium executable: {candidates[0]}")
        else:
            chrome = Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
            if chrome.exists():
                launch_kwargs["executable_path"] = str(chrome)
                print(f"[*] Using system Chrome: {chrome}")
        browser = p.chromium.launch(**launch_kwargs)
        try:
            for name, html in demos:
                results.append(render_demo(browser, name, html, preview_dir))
        finally:
            browser.close()

    print("\n=== SET 2 SUMMARY ===")
    for r in results:
        m, g = r["mp4"], r["gif"]
        print(
            f"{r['name']}:\n"
            f"  MP4: {m['width']}x{m['height']} {m['pix_fmt']} {m['duration']:.2f}s {m['size_bytes']/1024:.1f} KB -> {m['path']}\n"
            f"  SITE:{m['site_path']}\n"
            f"  GIF: {g['width']}x{g['height']} {g['duration']:.2f}s {g['size_bytes']/1024:.1f} KB -> {g['path']}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
