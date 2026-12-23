"""
Deterministic Playwright + FFmpeg demo generator for exile-mcp.

Produces 3 calm, ultra-legible 15.0s MP4 videos (1280x720, H.264 yuv420p, faststart)
and 3 GitHub-ready GIFs (960x540, <= 1.6 MB, 2-pass palettegen/paletteuse) in assets/,
and copies the MP4s into site/media/ for native GitHub Pages playback.

Usage:
    python scripts/record-demos.py
"""

from __future__ import annotations

import os
import shutil
import subprocess
import tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT / "assets"
SITE_MEDIA_DIR = ROOT / "site" / "media"

WIDTH = 1280
HEIGHT = 720
FPS = 20
GIF_WIDTH = 960
GIF_HEIGHT = 540
MAX_GIF_BYTES = 1_550_000
DURATION_MS = 15000
TOTAL_FRAMES = int((DURATION_MS / 1000.0) * FPS)

SHARED_CSS = r"""
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 1280px;
  height: 720px;
  overflow: hidden;
  background: #07080d;
  color: #f3ecdd;
  font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
}

.stage {
  position: relative;
  width: 1280px;
  height: 720px;
  padding: 48px;
  display: flex;
  flex-direction: column;
  gap: 28px;
  background:
    radial-gradient(ellipse 64% 52% at 82% 14%, rgba(214, 173, 96, 0.13), transparent 64%),
    radial-gradient(ellipse 52% 46% at 16% 86%, rgba(90, 210, 197, 0.08), transparent 64%),
    linear-gradient(180deg, #0a0b12 0%, #06070b 100%);
}

.stage::after {
  content: "";
  position: absolute;
  inset: 14px;
  border: 1px solid rgba(214, 173, 96, 0.14);
  border-radius: 20px;
  pointer-events: none;
}

.mono {
  font-family: "Cascadia Code", "Cascadia Mono", Consolas, monospace;
}

.serif {
  font-family: Georgia, "Times New Roman", serif;
}

/* Header row: player question + clean exile-mcp pill */
.header-row {
  position: relative;
  z-index: 3;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  min-height: 76px;
}

.question-wrap {
  flex: 1;
  transform-origin: left center;
  will-change: transform;
}

.question-label {
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: #b7b3a8;
  margin-bottom: 8px;
}

.question-text {
  font-size: 27px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: -0.02em;
  color: #faf6ed;
  white-space: nowrap;
}

.caret {
  display: inline-block;
  width: 3px;
  height: 26px;
  background: #f2c977;
  vertical-align: -4px;
  margin-left: 4px;
  border-radius: 2px;
}

.brand-pill {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 10px 18px;
  border-radius: 999px;
  background: rgba(16, 20, 32, 0.94);
  border: 1.5px solid rgba(94, 230, 142, 0.45);
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 15px;
  font-weight: 700;
  color: #7ef4a8;
  box-shadow: 0 12px 30px -16px rgba(0, 0, 0, 0.85);
  white-space: nowrap;
}

.brand-dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #5ee68e;
  box-shadow: 0 0 10px rgba(94, 230, 142, 0.85);
}

/* Exactly 2 clean panels, 28px gap */
.panels {
  position: relative;
  z-index: 2;
  flex: 1;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 28px;
  min-height: 0;
  align-items: stretch;
}

.panel-col {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 24px;
  min-height: 0;
}

/* Focal PoE 2 item card — spacious, 4 lines max */
.item-card {
  border-radius: 18px;
  overflow: hidden;
  background: rgba(13, 15, 23, 0.96);
  border: 1.5px solid rgba(214, 173, 96, 0.52);
  box-shadow: 0 24px 50px -22px rgba(0, 0, 0, 0.92), inset 0 1px 0 rgba(255, 245, 220, 0.08);
  height: 100%;
  display: flex;
  flex-direction: column;
}

.item-head {
  padding: 28px 30px 22px;
  background: linear-gradient(180deg, rgba(160, 118, 42, 0.30) 0%, rgba(74, 54, 22, 0.16) 100%);
  border-bottom: 1.5px solid rgba(214, 173, 96, 0.38);
}

.item-name {
  font-family: Georgia, "Times New Roman", serif;
  font-size: 30px;
  font-weight: 700;
  color: #f4d07d;
  letter-spacing: 0.015em;
  line-height: 1.15;
}

.item-base {
  margin-top: 8px;
  font-size: 17px;
  font-weight: 600;
  color: #dfd4bd;
}

.item-body {
  flex: 1;
  padding: 26px 30px 28px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 16px;
}

.mod-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 14px 18px;
  border-radius: 12px;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.3;
  border: 1.5px solid transparent;
  background: rgba(255, 255, 255, 0.03);
  color: #9ec0ff;
}

.mod-row.fractured { color: #e8c78a; }
.mod-row.keeper { color: #8eeab0; }
.mod-row.neutral { color: #e8e1d2; }

.tag {
  flex: 0 0 auto;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 14px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  white-space: nowrap;
}

.tag-gold { background: rgba(217, 185, 130, 0.14); border-color: rgba(217, 185, 130, 0.45); color: #edd09b; }
.tag-keep { background: rgba(94, 230, 142, 0.13); border-color: rgba(94, 230, 142, 0.45); color: #7ef4a8; }
.tag-red  { background: rgba(239, 68, 68, 0.22); border-color: rgba(248, 113, 113, 0.65); color: #ff9a9a; }
.tag-amber { background: rgba(245, 158, 11, 0.18); border-color: rgba(251, 191, 36, 0.55); color: #ffd97d; }
.tag-teal { background: rgba(90, 210, 197, 0.15); border-color: rgba(90, 210, 197, 0.5); color: #86f0e5; }

/* Verdict cards — calm, spacious, large type */
.verdict {
  flex: 1;
  border-radius: 18px;
  padding: 28px 30px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
  border: 1.5px solid rgba(243, 236, 221, 0.12);
  background: rgba(15, 17, 26, 0.96);
}

.verdict-danger {
  background: linear-gradient(180deg, rgba(64, 17, 24, 0.90), rgba(34, 10, 15, 0.96));
  border-color: rgba(255, 107, 107, 0.62);
  box-shadow: 0 18px 44px -20px rgba(255, 72, 72, 0.55);
}

.verdict-safe {
  background: linear-gradient(180deg, rgba(14, 48, 29, 0.90), rgba(10, 28, 18, 0.96));
  border-color: rgba(94, 230, 142, 0.56);
  box-shadow: 0 18px 44px -20px rgba(74, 222, 128, 0.45);
}

.verdict-teal {
  background: linear-gradient(180deg, rgba(12, 46, 46, 0.92), rgba(9, 26, 28, 0.96));
  border-color: rgba(90, 210, 197, 0.55);
  box-shadow: 0 18px 44px -20px rgba(90, 210, 197, 0.42);
}

.verdict-warn {
  background: linear-gradient(180deg, rgba(58, 39, 10, 0.92), rgba(32, 22, 8, 0.96));
  border-color: rgba(245, 190, 74, 0.60);
  box-shadow: 0 18px 44px -20px rgba(245, 190, 74, 0.42);
}

.verdict-kicker {
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
}

.verdict-title {
  font-size: 24px;
  font-weight: 800;
  letter-spacing: -0.02em;
  line-height: 1.22;
}

.verdict-hero {
  font-family: Georgia, "Times New Roman", serif;
  font-size: 36px;
  font-weight: 700;
  line-height: 1.1;
  color: #f4d07d;
}

.verdict-body {
  font-size: 18px;
  line-height: 1.45;
  color: #ece5d8;
}

/* Comparison bars (Demo 1) */
.bar-group {
  display: flex;
  flex-direction: column;
  gap: 10px;
  margin-top: 4px;
}

.bar-row {
  display: grid;
  grid-template-columns: 120px 1fr 72px;
  align-items: center;
  gap: 14px;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 16px;
  font-weight: 700;
}

.bar-track {
  height: 14px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.10);
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
}

/* 50/50 split bar (Demo 2) */
.split-bar {
  display: flex;
  height: 40px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.16);
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 15px;
  font-weight: 800;
  margin-top: 6px;
}

.split-half {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #090a10;
  white-space: nowrap;
  overflow: hidden;
}

/* Regex + 2x2 stash preview (Demo 3) */
.regex-box {
  padding: 16px 20px;
  border-radius: 12px;
  background: #06070c;
  border: 1.5px solid rgba(94, 230, 142, 0.55);
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 20px;
  font-weight: 700;
  color: #7ef4a8;
  text-align: center;
  letter-spacing: 0.01em;
}

.stash-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
  margin-top: 6px;
}

.waystone {
  padding: 12px 14px;
  border-radius: 10px;
  font-size: 16px;
  font-weight: 700;
  text-align: center;
  border: 1.5px solid rgba(243, 236, 221, 0.16);
  background: rgba(18, 20, 30, 0.9);
  color: #dcd6c8;
}

.waystone.safe-hit {
  border-color: rgba(94, 230, 142, 0.8);
  background: rgba(20, 56, 34, 0.85);
  color: #8cf5b2;
}

.waystone.danger-dim {
  border-color: rgba(255, 107, 107, 0.72);
  background: rgba(54, 14, 20, 0.82);
  color: #ff9c9c;
  text-decoration: line-through;
  opacity: 0.72;
}

/* Seamless loop curtain */
.loop-fade {
  position: absolute;
  inset: 0;
  background: #07080d;
  pointer-events: none;
  z-index: 20;
  opacity: 0;
}
"""

SHARED_JS_HELPERS = r"""
function clamp01(x) { return Math.max(0, Math.min(1, x)); }
function easeOut(x) { const t = clamp01(x); return 1 - Math.pow(1 - t, 3); }
function easeInOut(x) {
  const t = clamp01(x);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function animateQuestion(ms, promptText) {
  // 0.0s -> 2.7s typing calmly, centered on screen
  const typeP = clamp01((ms - 180) / 2520);
  document.getElementById("promptTyped").textContent = promptText.slice(0, Math.floor(promptText.length * typeP));
  const caretOn = ms < 3100 ? (Math.floor(ms / 380) % 2 === 0) : false;
  document.getElementById("caret").style.opacity = caretOn ? "1" : "0";

  // Smoothly lift question from centered solo view to header row (3.1s -> 3.9s)
  const lift = easeInOut((ms - 3100) / 800);
  const qw = document.getElementById("questionWrap");
  const startY = 225;
  const startX = 60;
  const scale = 1.05 - 0.05 * lift;
  qw.style.transform = `translate(${(1 - lift) * startX}px, ${(1 - lift) * startY}px) scale(${scale})`;

  // Clean brand pill fades in with the focal card (3.4s -> 4.2s)
  const bp = easeOut((ms - 3400) / 700);
  const pill = document.getElementById("brandPill");
  pill.style.opacity = String(bp);
  pill.style.transform = `translateY(${(1 - bp) * 10}px)`;
}

function animateCard(id, ms, startMs, durMs = 650) {
  const p = easeOut((ms - startMs) / durMs);
  const el = document.getElementById(id);
  el.style.opacity = String(p);
  el.style.transform = `translateY(${(1 - p) * 20}px)`;
}

function animateLoopFade(ms) {
  // Gentle fade-in (0 -> 250ms) and fade-out (14550 -> 15000ms)
  const fadeIn = 1 - clamp01(ms / 250);
  const fadeOut = clamp01((ms - 14550) / 450);
  document.getElementById("loopFade").style.opacity = String(Math.max(fadeIn, fadeOut));
}
"""


def render_html_demo1() -> str:
    return f"""<!doctype html>
<html>
<head><meta charset="utf-8"><style>{SHARED_CSS}</style></head>
<body>
<div class="stage">
  <div class="header-row">
    <div class="question-wrap" id="questionWrap">
      <div class="question-label">Player Question</div>
      <div class="question-text"><span id="promptTyped"></span><span class="caret" id="caret"></span></div>
    </div>
    <div class="brand-pill" id="brandPill"><span class="brand-dot"></span><span>exile-mcp · 1.0.0c</span></div>
  </div>

  <div class="panels">
    <!-- Panel 1: Focal Solar Amulet (4 crisp lines) -->
    <div class="panel-col">
      <div class="item-card" id="itemCard">
        <div class="item-head">
          <div class="item-name">Vortex Charm</div>
          <div class="item-base">Solar Amulet · ilvl 82 · ~85 div</div>
        </div>
        <div class="item-body">
          <div class="mod-row fractured"><span>+50 to Spirit</span><span class="tag tag-gold">Fractured</span></div>
          <div class="mod-row neutral" id="manaRow"><span>+185 max Mana (lvl 82)</span><span class="tag tag-amber" id="manaTag">Slammed</span></div>
          <div class="mod-row keeper"><span>+3 Spell Skills (lvl 75)</span><span class="tag tag-keep">Keeper</span></div>
          <div class="mod-row keeper" id="castRow"><span>24% Cast Speed (lvl 66)</span><span class="tag tag-keep" id="castTag">Keeper</span></div>
        </div>
      </div>
    </div>

    <!-- Panel 2: 2 key verdicts spaced smoothly -->
    <div class="panel-col">
      <div class="verdict verdict-danger" id="verdict1">
        <div class="verdict-kicker" style="color:#ff9a9a;">Do Not Whittle</div>
        <div class="verdict-title" style="color:#ff9090;">Whittling deletes 24% Cast Speed</div>
        <div class="verdict-body">Cast Speed (lvl 66) is lower than Mana (lvl 82).</div>
        <div class="bar-group">
          <div class="bar-row">
            <span style="color:#ff9a9a;">Cast Speed</span>
            <div class="bar-track"><div class="bar-fill" id="barCast" style="width:0%;background:linear-gradient(90deg,#ef4444,#ff8a8a);"></div></div>
            <span style="color:#ff9a9a;text-align:right;">lvl 66</span>
          </div>
          <div class="bar-row">
            <span style="color:#dfd4bd;">+185 Mana</span>
            <div class="bar-track"><div class="bar-fill" id="barMana" style="width:0%;background:linear-gradient(90deg,#a68139,#f2c977);"></div></div>
            <span style="color:#f2c977;text-align:right;">lvl 82</span>
          </div>
        </div>
      </div>

      <div class="verdict verdict-safe" id="verdict2">
        <div class="verdict-kicker" style="color:#7ef4a8;">Safe Play</div>
        <div class="verdict-title" style="color:#88f5b0;">Omen of Sinistral Annulment</div>
        <div class="verdict-body">Pair with Orb of Annulment. Removes a Prefix only — all 3 Suffixes stay safe.</div>
      </div>
    </div>
  </div>

  <div class="loop-fade" id="loopFade"></div>
</div>

<script>
const PROMPT = "I slammed T1 mana on my Solar Amulet. Can I whittle it off?";
{SHARED_JS_HELPERS}
window.__setTime = function(ms) {{
  animateQuestion(ms, PROMPT);
  animateCard("itemCard", ms, 3450, 700);
  animateCard("verdict1", ms, 5200, 650);
  animateCard("verdict2", ms, 7100, 650);

  // Bars animate softly after verdict 1 lands
  const barP = easeOut((ms - 5500) / 850);
  document.getElementById("barCast").style.width = `${{barP * 66}}%`;
  document.getElementById("barMana").style.width = `${{barP * 86}}%`;

  // Highlight lowest-level Cast Speed row once verdict 1 lands
  const castRow = document.getElementById("castRow");
  const castTag = document.getElementById("castTag");
  if (ms >= 5400) {{
    castRow.style.background = "rgba(239, 68, 68, 0.18)";
    castRow.style.borderColor = "rgba(255, 107, 107, 0.65)";
    castRow.style.color = "#ffb4b4";
    castTag.className = "tag tag-red";
    castTag.textContent = "Lowest · 66";
  }} else {{
    castRow.style.background = "rgba(255, 255, 255, 0.03)";
    castRow.style.borderColor = "transparent";
    castRow.style.color = "#8eeab0";
    castTag.className = "tag tag-keep";
    castTag.textContent = "Keeper";
  }}

  // Highlight Mana row green once safe play lands
  const manaRow = document.getElementById("manaRow");
  const manaTag = document.getElementById("manaTag");
  if (ms >= 7300) {{
    manaRow.style.background = "rgba(94, 230, 142, 0.14)";
    manaRow.style.borderColor = "rgba(94, 230, 142, 0.55)";
    manaRow.style.color = "#96f4b8";
    manaTag.className = "tag tag-keep";
    manaTag.textContent = "Prefix · Safe";
  }} else {{
    manaRow.style.background = "rgba(255, 255, 255, 0.03)";
    manaRow.style.borderColor = "transparent";
    manaRow.style.color = "#e8e1d2";
    manaTag.className = "tag tag-amber";
    manaTag.textContent = "Slammed";
  }}

  animateLoopFade(ms);
}};
window.__setTime(0);
</script>
</body>
</html>"""


def render_html_demo2() -> str:
    return f"""<!doctype html>
<html>
<head><meta charset="utf-8"><style>{SHARED_CSS}</style></head>
<body>
<div class="stage">
  <div class="header-row">
    <div class="question-wrap" id="questionWrap">
      <div class="question-label">Player Question</div>
      <div class="question-text"><span id="promptTyped"></span><span class="caret" id="caret"></span></div>
    </div>
    <div class="brand-pill" id="brandPill"><span class="brand-dot"></span><span>exile-mcp · 1.0.0c</span></div>
  </div>

  <div class="panels">
    <!-- Panel 1: Focal Breach Ring (4 crisp lines) -->
    <div class="panel-col">
      <div class="item-card" id="itemCard">
        <div class="item-head">
          <div class="item-name">Tempest Coil</div>
          <div class="item-base">Breach Ring · ilvl 82 · +50% Attack Quality</div>
        </div>
        <div class="item-body">
          <div class="mod-row keeper"><span>Triple-T1 Flat Attack</span><span class="tag tag-keep">Prefixes</span></div>
          <div class="mod-row neutral" id="fireRow"><span>+45% Fire Resistance</span><span class="tag tag-keep" id="fireTag">Keeper</span></div>
          <div class="mod-row neutral" id="coldRow"><span>+42% Cold Resistance</span><span class="tag tag-amber" id="coldTag">Target</span></div>
          <div class="mod-row fractured"><span>+16% all Elemental Res</span><span class="tag tag-teal">Safe</span></div>
        </div>
      </div>
    </div>

    <!-- Panel 2: 2 key verdicts spaced smoothly -->
    <div class="panel-col">
      <div class="verdict verdict-teal" id="verdict1">
        <div class="verdict-kicker" style="color:#86f0e5;">Trade2 Comps · 6 Unique Sellers</div>
        <div style="display:flex;align-items:baseline;gap:16px;flex-wrap:wrap;">
          <span class="verdict-hero">21.5 div</span>
          <span class="mono" style="font-size:18px;font-weight:700;color:#bce2de;">IQR 18.5–25.0 div</span>
        </div>
        <div class="verdict-body">Seller-deduped live listings. Comparable rings clear in 1–4 hours.</div>
      </div>

      <div class="verdict verdict-warn" id="verdict2">
        <div class="verdict-kicker" style="color:#ffd97d;">Void Flux · 50/50 Warning</div>
        <div class="verdict-title" style="color:#ffe08a;">50% chance to overwrite Fire Res</div>
        <div class="verdict-body">Void Flux hits one random single resist — it cannot target Cold alone.</div>
        <div class="split-bar">
          <div class="split-half" id="halfFire" style="width:0%;background:linear-gradient(90deg,#ef4444,#f87171);">50% Fire · BRICK</div>
          <div class="split-half" id="halfCold" style="width:0%;background:linear-gradient(90deg,#38bdf8,#5ad2c5);">50% Cold · HIT</div>
        </div>
      </div>
    </div>
  </div>

  <div class="loop-fade" id="loopFade"></div>
</div>

<script>
const PROMPT = "Price check this Breach Ring — can I Void Flux Cold to Chaos?";
{SHARED_JS_HELPERS}
window.__setTime = function(ms) {{
  animateQuestion(ms, PROMPT);
  animateCard("itemCard", ms, 3450, 700);
  animateCard("verdict1", ms, 5200, 650);
  animateCard("verdict2", ms, 7100, 650);

  // Split bar animates smoothly after verdict 2 lands
  const spP = easeOut((ms - 7400) / 850);
  document.getElementById("halfFire").style.width = `${{spP * 50}}%`;
  document.getElementById("halfCold").style.width = `${{spP * 50}}%`;

  const fireRow = document.getElementById("fireRow");
  const coldRow = document.getElementById("coldRow");
  const fireTag = document.getElementById("fireTag");
  const coldTag = document.getElementById("coldTag");
  if (ms >= 7300) {{
    fireRow.style.background = "rgba(239, 68, 68, 0.18)";
    fireRow.style.borderColor = "rgba(248, 113, 113, 0.65)";
    fireRow.style.color = "#ffb4b4";
    fireTag.className = "tag tag-red";
    fireTag.textContent = "50% Risk";

    coldRow.style.background = "rgba(90, 210, 197, 0.15)";
    coldRow.style.borderColor = "rgba(90, 210, 197, 0.58)";
    coldRow.style.color = "#96f2e8";
    coldTag.className = "tag tag-teal";
    coldTag.textContent = "50% Hit";
  }} else {{
    fireRow.style.background = "rgba(255, 255, 255, 0.03)";
    fireRow.style.borderColor = "transparent";
    fireRow.style.color = "#e8e1d2";
    fireTag.className = "tag tag-keep";
    fireTag.textContent = "Keeper";

    coldRow.style.background = "rgba(255, 255, 255, 0.03)";
    coldRow.style.borderColor = "transparent";
    coldRow.style.color = "#e8e1d2";
    coldTag.className = "tag tag-amber";
    coldTag.textContent = "Target";
  }}

  animateLoopFade(ms);
}};
window.__setTime(0);
</script>
</body>
</html>"""


def render_html_demo3() -> str:
    return f"""<!doctype html>
<html>
<head><meta charset="utf-8"><style>{SHARED_CSS}</style></head>
<body>
<div class="stage">
  <div class="header-row">
    <div class="question-wrap" id="questionWrap">
      <div class="question-label">Player Question</div>
      <div class="question-text"><span id="promptTyped"></span><span class="caret" id="caret"></span></div>
    </div>
    <div class="brand-pill" id="brandPill"><span class="brand-dot"></span><span>exile-mcp · 1.0.0c</span></div>
  </div>

  <div class="panels">
    <!-- Panel 1: Focal Ritual Tablet (4 crisp lines) -->
    <div class="panel-col">
      <div class="item-card" id="itemCard">
        <div class="item-head">
          <div class="item-name">Omenbound Covenant</div>
          <div class="item-base">Ritual Tablet · ilvl 82 · 10 uses</div>
        </div>
        <div class="item-body">
          <div class="mod-row keeper"><span>68% increased chance for Omens</span></div>
          <div class="mod-row keeper"><span>Reroll Favours an extra time</span></div>
          <div class="mod-row keeper"><span>6% chance rerolls cost no Tribute</span></div>
          <div class="mod-row neutral"><span>7% increased Pack Size in Map</span></div>
        </div>
      </div>
    </div>

    <!-- Panel 2: 2 key verdicts spaced smoothly -->
    <div class="panel-col">
      <div class="verdict verdict-safe" id="verdict1">
        <div class="verdict-kicker" style="color:#7ef4a8;">0-FP CI Waystone Regex · 33 / 50 chars</div>
        <div class="regex-box">"!f l|tes|kn|% ma|a ch|bui|nu|gn"</div>
        <div class="stash-grid">
          <div class="waystone" data-safe="1">T15 · +64% Rarity</div>
          <div class="waystone" data-safe="0">T15 · -8% Max Res</div>
          <div class="waystone" data-safe="1">T15 · +38% Pack Size</div>
          <div class="waystone" data-safe="0">T15 · Less Recovery</div>
        </div>
      </div>

      <div class="verdict verdict-teal" id="verdict2">
        <div class="verdict-kicker" style="color:#86f0e5;">Ritual Tablet Valuation · 2.2× Synergy</div>
        <div style="display:flex;align-items:baseline;gap:16px;flex-wrap:wrap;">
          <span class="verdict-hero">8.2–17.9 div</span>
          <span class="mono" style="font-size:18px;font-weight:700;color:#bce2de;">score 71.8</span>
        </div>
        <div class="verdict-body">Omen + extra reroll + free reroll hit jackpot tier. Verify live on Trade2.</div>
      </div>
    </div>
  </div>

  <div class="loop-fade" id="loopFade"></div>
</div>

<script>
const PROMPT = "Safe T15 regex for CI, and is this Ritual Tablet worth much?";
{SHARED_JS_HELPERS}
window.__setTime = function(ms) {{
  animateQuestion(ms, PROMPT);
  animateCard("itemCard", ms, 3450, 700);
  animateCard("verdict1", ms, 5200, 650);
  animateCard("verdict2", ms, 7100, 650);

  // Stash tiles highlight smoothly after regex verdict lands
  const filtered = ms >= 5850;
  document.querySelectorAll(".waystone").forEach(el => {{
    if (!filtered) {{
      el.className = "waystone";
    }} else if (el.dataset.safe === "1") {{
      el.className = "waystone safe-hit";
    }} else {{
      el.className = "waystone danger-dim";
    }}
  }});

  animateLoopFade(ms);
}};
window.__setTime(0);
</script>
</body>
</html>"""


DEMOS = [
    ("demo-midcraft-save", render_html_demo1),
    ("demo-breach-ring-flux", render_html_demo2),
    ("demo-waystone-regex", render_html_demo3),
]


def encode_mp4_and_gif(frames_dir: Path, name: str) -> tuple[Path, Path]:
    mp4_path = ASSETS_DIR / f"{name}.mp4"
    gif_path = ASSETS_DIR / f"{name}.gif"
    pattern = str(frames_dir / "frame_%04d.png")

    # 1. Razor-sharp H.264 MP4 (1280x720, yuv420p, faststart)
    subprocess.run(
        [
            "ffmpeg", "-y", "-framerate", str(FPS),
            "-i", pattern,
            "-c:v", "libx264", "-preset", "slow", "-crf", "20",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart",
            str(mp4_path),
        ],
        check=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )

    # 2. Compact GitHub-ready GIF (960x540, 8-10 fps, <= 1.6 MB, 2-pass palettegen/paletteuse)
    palette_path = frames_dir / "palette.png"
    candidates = [
        (10, 128, "bayer:bayer_scale=3"),
        (9, 128, "bayer:bayer_scale=3"),
        (8, 128, "bayer:bayer_scale=3"),
        (8, 96, "bayer:bayer_scale=3"),
        (8, 80, "none"),
        (8, 64, "none"),
    ]
    for gif_fps, max_colors, dither in candidates:
        vf_base = f"fps={gif_fps},scale={GIF_WIDTH}:{GIF_HEIGHT}:flags=lanczos"
        subprocess.run(
            [
                "ffmpeg", "-y", "-framerate", str(FPS),
                "-i", pattern,
                "-vf", f"{vf_base},palettegen=max_colors={max_colors}:stats_mode=diff",
                str(palette_path),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        subprocess.run(
            [
                "ffmpeg", "-y", "-framerate", str(FPS),
                "-i", pattern, "-i", str(palette_path),
                "-lavfi", f"{vf_base}[x];[x][1:v]paletteuse=dither={dither}:diff_mode=rectangle",
                "-loop", "0",
                str(gif_path),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        size = gif_path.stat().st_size
        print(f"    GIF ({gif_fps}fps, {max_colors}c, {dither}): {size / 1024:.1f} KB")
        if size <= MAX_GIF_BYTES:
            break

    if gif_path.stat().st_size > 1_600_000:
        raise RuntimeError(f"{gif_path.name} exceeded 1.6 MB ({gif_path.stat().st_size} bytes)")

    return mp4_path, gif_path


def main() -> None:
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    SITE_MEDIA_DIR.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as p:
        launch_kwargs: dict[str, object] = {"headless": True}
        ms_pw = Path(os.environ.get("LOCALAPPDATA", "")) / "ms-playwright"
        if ms_pw.is_dir():
            shells = sorted(ms_pw.glob("chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe"), reverse=True)
            if not shells:
                shells = sorted(ms_pw.glob("chromium-*/chrome-win64/chrome.exe"), reverse=True)
            if shells:
                launch_kwargs["executable_path"] = str(shells[0])
        browser = p.chromium.launch(**launch_kwargs)
        context = browser.new_context(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1)
        page = context.new_page()

        for name, html_fn in DEMOS:
            print(f"[render] {name} ({TOTAL_FRAMES} frames @ {FPS}fps = {DURATION_MS / 1000:.1f}s)...")
            with tempfile.TemporaryDirectory(prefix=f"exile_demo_{name}_") as tmp:
                tmp_path = Path(tmp)
                html_file = tmp_path / "index.html"
                html_file.write_text(html_fn(), encoding="utf-8")
                page.goto(html_file.as_uri(), wait_until="load")

                for idx in range(TOTAL_FRAMES):
                    ms = int(round((idx / FPS) * 1000))
                    page.evaluate(f"window.__setTime({ms})")
                    page.screenshot(path=str(tmp_path / f"frame_{idx:04d}.png"), animations="disabled")

                mp4_path, gif_path = encode_mp4_and_gif(tmp_path, name)
                shutil.copy2(mp4_path, SITE_MEDIA_DIR / mp4_path.name)

                mp4_mb = mp4_path.stat().st_size / (1024 * 1024)
                gif_mb = gif_path.stat().st_size / (1024 * 1024)
                print(f"  -> {mp4_path.name}: {mp4_mb:.2f} MB | {gif_path.name}: {gif_mb:.2f} MB")

        browser.close()
    print("[done] All 3 demos rendered and copied to site/media/.")


if __name__ == "__main__":
    main()
