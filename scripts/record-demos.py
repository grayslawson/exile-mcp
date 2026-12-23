"""
Deterministic Playwright + FFmpeg demo generator for exile-mcp.

Produces 3 crisp animated MP4 videos (1280x720, H.264 yuv420p, faststart)
and 3 GitHub-ready GIFs (960x540, 2-pass palettegen/paletteuse) in assets/,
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
GIF_FPS = 12
GIF_WIDTH = 960
GIF_HEIGHT = 540
DURATION_MS = 9000
TOTAL_FRAMES = int((DURATION_MS / 1000.0) * FPS)

SHARED_CSS = r"""
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 1280px;
  height: 720px;
  overflow: hidden;
  background: #06070c;
  color: #f3ecdd;
  font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
  -webkit-font-smoothing: antialiased;
}

.stage {
  position: relative;
  width: 1280px;
  height: 720px;
  padding: 26px 34px 24px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  background:
    radial-gradient(ellipse 68% 52% at 84% 12%, rgba(214, 173, 96, 0.14), transparent 62%),
    radial-gradient(ellipse 52% 48% at 14% 88%, rgba(90, 210, 197, 0.08), transparent 64%),
    linear-gradient(180deg, #090a11 0%, #05060a 100%);
}

.stage::before {
  content: "";
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(214, 173, 96, 0.032) 1px, transparent 1px),
    linear-gradient(90deg, rgba(214, 173, 96, 0.032) 1px, transparent 1px);
  background-size: 40px 40px;
  pointer-events: none;
}

.stage::after {
  content: "";
  position: absolute;
  inset: 10px;
  border: 1px solid rgba(214, 173, 96, 0.18);
  border-radius: 18px;
  pointer-events: none;
}

.mono {
  font-family: "Cascadia Code", "Cascadia Mono", Consolas, monospace;
}

.serif {
  font-family: Georgia, "Times New Roman", serif;
}

/* Chrome bar */
.chrome {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 18px;
  border-radius: 12px;
  background: rgba(15, 17, 26, 0.92);
  border: 1px solid rgba(214, 173, 96, 0.25);
  box-shadow: 0 12px 30px -16px rgba(0,0,0,0.85);
}

.chrome-left {
  display: flex;
  align-items: center;
  gap: 11px;
}

.dot {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #5ee68e;
  box-shadow: 0 0 12px rgba(94, 230, 142, 0.85);
}

.brand-mark {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1.5px solid #d6ad60;
  display: grid;
  place-items: center;
  font-family: Georgia, serif;
  font-size: 13px;
  font-weight: 700;
  color: #f2c977;
  background: rgba(214, 173, 96, 0.12);
}

.chrome-title {
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: #f3ecdd;
}

.chrome-sep { color: rgba(243, 236, 221, 0.25); }
.chrome-sub { font-size: 13px; color: #b7b3a8; font-weight: 500; }

.chrome-right {
  display: flex;
  align-items: center;
  gap: 10px;
}

.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  border: 1px solid transparent;
  white-space: nowrap;
}

.pill-gold {
  background: rgba(214, 173, 96, 0.14);
  border-color: rgba(214, 173, 96, 0.45);
  color: #f2c977;
}
.pill-green {
  background: rgba(34, 197, 94, 0.14);
  border-color: rgba(74, 222, 128, 0.45);
  color: #6ef09c;
}
.pill-red {
  background: rgba(239, 68, 68, 0.18);
  border-color: rgba(248, 113, 113, 0.55);
  color: #ff8a8a;
}
.pill-amber {
  background: rgba(245, 158, 11, 0.16);
  border-color: rgba(251, 191, 36, 0.5);
  color: #fcd34d;
}
.pill-teal {
  background: rgba(90, 210, 197, 0.14);
  border-color: rgba(90, 210, 197, 0.45);
  color: #7ee9dd;
}
.pill-blue {
  background: rgba(138, 180, 248, 0.14);
  border-color: rgba(138, 180, 248, 0.4);
  color: #9dc2ff;
}

/* Prompt bar */
.prompt-bar {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 13px 20px;
  border-radius: 14px;
  background: rgba(20, 22, 34, 0.94);
  border: 1px solid rgba(243, 236, 221, 0.14);
  box-shadow: 0 14px 36px -18px rgba(0,0,0,0.85);
  min-height: 58px;
}

.avatar {
  flex: 0 0 auto;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, #2d354f, #1a1f30);
  border: 1px solid rgba(138, 180, 248, 0.45);
  display: grid;
  place-items: center;
  font-size: 13px;
  font-weight: 800;
  color: #9dc2ff;
  letter-spacing: 0.03em;
}

.prompt-text {
  font-size: 18px;
  font-weight: 600;
  color: #f8f4ea;
  letter-spacing: -0.005em;
  line-height: 1.3;
}

.caret {
  display: inline-block;
  width: 2.5px;
  height: 20px;
  background: #f2c977;
  vertical-align: -3px;
  margin-left: 3px;
}

/* Main split grid */
.main-grid {
  position: relative;
  z-index: 2;
  flex: 1;
  display: grid;
  grid-template-columns: 540px 1fr;
  gap: 20px;
  min-height: 0;
}

.main-grid.balanced {
  grid-template-columns: 1.02fr 0.98fr;
}

.col {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 0;
}

/* Authentic PoE 2 tooltip card */
.poe-tip {
  border-radius: 14px;
  overflow: hidden;
  background: #0c0d14;
  border: 1.5px solid rgba(214, 173, 96, 0.55);
  box-shadow: 0 18px 42px -18px rgba(0,0,0,0.9), inset 0 1px 0 rgba(255,245,220,0.08);
}

.poe-tip-head {
  padding: 13px 18px;
  background: linear-gradient(180deg, rgba(160, 118, 42, 0.34) 0%, rgba(74, 54, 22, 0.22) 100%);
  border-bottom: 1.5px solid rgba(214, 173, 96, 0.45);
  text-align: center;
}

.poe-tip-name {
  font-family: Georgia, "Times New Roman", serif;
  font-size: 24px;
  font-weight: 700;
  color: #f4d07d;
  letter-spacing: 0.02em;
  line-height: 1.15;
}

.poe-tip-base {
  margin-top: 3px;
  font-size: 14px;
  font-weight: 600;
  color: #dfd4bd;
  letter-spacing: 0.02em;
}

.poe-tip-body {
  padding: 12px 16px 14px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.poe-meta {
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 12px;
  color: #a6a5b5;
  text-align: center;
  padding-bottom: 7px;
  border-bottom: 1px solid rgba(243, 236, 221, 0.1);
  margin-bottom: 2px;
}

.mod-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 7px 11px;
  border-radius: 8px;
  font-size: 14.5px;
  font-weight: 600;
  border: 1px solid transparent;
  background: rgba(255, 255, 255, 0.02);
  color: #93baff;
}

.mod-row.implicit {
  color: #d7e3ff;
  border-bottom: 1px dashed rgba(214, 173, 96, 0.25);
  margin-bottom: 3px;
  background: rgba(214, 173, 96, 0.06);
}

.mod-row.fractured { color: #e2be82; }
.mod-row.keeper { color: #8be6aa; }
.mod-row.target { color: #f6d58b; }

.tag {
  flex: 0 0 auto;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 5px;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  border: 1px solid transparent;
}

.tag-frac { background: rgba(217, 185, 130, 0.14); border-color: rgba(217, 185, 130, 0.45); color: #edd09b; }
.tag-keep { background: rgba(94, 230, 142, 0.12); border-color: rgba(94, 230, 142, 0.42); color: #75f0a2; }
.tag-red  { background: rgba(239, 68, 68, 0.2); border-color: rgba(248, 113, 113, 0.6); color: #ff9494; }
.tag-warn { background: rgba(245, 158, 11, 0.16); border-color: rgba(251, 191, 36, 0.55); color: #ffd470; }
.tag-teal { background: rgba(90, 210, 197, 0.14); border-color: rgba(90, 210, 197, 0.48); color: #7dece0; }

/* Tool pill */
.tool-pill {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 14px;
  border-radius: 10px;
  background: rgba(16, 22, 36, 0.92);
  border: 1px solid rgba(138, 180, 248, 0.35);
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 12.5px;
  color: #b7d2ff;
}

.tool-left {
  display: flex;
  align-items: center;
  gap: 9px;
}

.spinner {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  border: 2px solid rgba(138, 180, 248, 0.28);
  border-top-color: #8ab4f8;
}

/* Alert cards */
.card {
  border-radius: 14px;
  padding: 15px 18px;
  background: rgba(15, 17, 26, 0.94);
  border: 1px solid rgba(243, 236, 221, 0.12);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.card-danger {
  background: linear-gradient(180deg, rgba(64, 16, 22, 0.88), rgba(34, 10, 15, 0.94));
  border: 1.5px solid rgba(255, 107, 107, 0.65);
  box-shadow: 0 0 36px -14px rgba(255, 72, 72, 0.65);
}

.card-safe {
  background: linear-gradient(180deg, rgba(14, 48, 28, 0.88), rgba(10, 28, 18, 0.95));
  border: 1.5px solid rgba(94, 230, 142, 0.58);
  box-shadow: 0 0 34px -14px rgba(74, 222, 128, 0.5);
}

.card-warn {
  background: linear-gradient(180deg, rgba(58, 39, 10, 0.9), rgba(32, 22, 8, 0.95));
  border: 1.5px solid rgba(245, 190, 74, 0.6);
  box-shadow: 0 0 34px -14px rgba(245, 190, 74, 0.48);
}

.card-teal {
  background: linear-gradient(180deg, rgba(12, 46, 46, 0.9), rgba(9, 26, 28, 0.95));
  border: 1.5px solid rgba(90, 210, 197, 0.55);
  box-shadow: 0 0 32px -14px rgba(90, 210, 197, 0.42);
}

.card-kicker {
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.card-title {
  font-size: 20px;
  font-weight: 800;
  letter-spacing: -0.015em;
  line-height: 1.22;
}

.card-body {
  font-size: 14.5px;
  color: #e6dfd0;
  line-height: 1.45;
}

/* Bars */
.bar-row {
  display: grid;
  grid-template-columns: 155px 1fr 68px;
  align-items: center;
  gap: 10px;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 12.5px;
}

.bar-track {
  height: 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}

.bar-fill {
  height: 100%;
  border-radius: 999px;
}

/* Footer strip */
.footer-bar {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 8px 0;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 11.5px;
  color: #9e9eb0;
}

.footer-bar strong { color: #d6ad60; }

/* Fade curtain for seamless loop */
.loop-fade {
  position: absolute;
  inset: 0;
  background: #06070c;
  pointer-events: none;
  z-index: 20;
  opacity: 0;
}
"""


def render_html_demo1() -> str:
    return f"""<!doctype html>
<html>
<head><meta charset="utf-8"><style>{SHARED_CSS}
.vs-box {{
  margin-top: 4px;
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(7, 7, 12, 0.65);
  border: 1px solid rgba(255, 120, 120, 0.28);
  display: flex;
  flex-direction: column;
  gap: 7px;
}}
.saved-strip {{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 16px;
  border-radius: 12px;
  background: rgba(15, 17, 26, 0.94);
  border: 1px solid rgba(214, 173, 96, 0.34);
}}
</style></head>
<body>
<div class="stage">
  <div class="chrome">
    <div class="chrome-left">
      <div class="brand-mark">E</div>
      <span class="chrome-title">exile-mcp</span>
      <span class="chrome-sep">·</span>
      <span class="chrome-sub">Mid-Craft Safety Coach</span>
      <span class="dot" id="liveDot"></span>
    </div>
    <div class="chrome-right">
      <span class="pill pill-gold">PoE 2 · 1.0.0c</span>
      <span class="pill pill-blue">Ctrl+C Import</span>
    </div>
  </div>

  <div class="prompt-bar">
    <div class="avatar">U</div>
    <div class="prompt-text"><span id="promptTyped"></span><span class="caret" id="caret"></span></div>
  </div>

  <div class="main-grid">
    <!-- Left: Solar Amulet tooltip -->
    <div class="col">
      <div class="poe-tip" id="itemCard">
        <div class="poe-tip-head">
          <div class="poe-tip-name">Vortex Charm</div>
          <div class="poe-tip-base">Solar Amulet · 85 div value</div>
        </div>
        <div class="poe-tip-body">
          <div class="poe-meta">Rare · Item Level: 82 · 3P / 3S (0 open)</div>
          <div class="mod-row implicit"><span>+15 to Spirit</span><span class="tag tag-frac">Implicit</span></div>
          <div class="mod-row fractured"><span>+50 to Spirit</span><span class="tag tag-frac">Fractured</span></div>
          <div class="mod-row keeper"><span>+87 to maximum Energy Shield (T1 · lvl 80)</span><span class="tag tag-keep">Keeper</span></div>
          <div class="mod-row target" id="manaRow"><span>+185 to maximum Mana (T1 · lvl 82)</span><span class="tag tag-warn" id="manaTag">Slammed</span></div>
          <div class="mod-row keeper"><span>+3 to Level of all Spell Skills (T1 · lvl 75)</span><span class="tag tag-keep">Keeper</span></div>
          <div class="mod-row keeper" id="castRow"><span>24% increased Cast Speed (T1 · lvl 66)</span><span class="tag tag-keep" id="castTag">Keeper</span></div>
          <div class="mod-row keeper"><span>+27% to Chaos Resistance (T1 · lvl 81)</span><span class="tag tag-keep">Keeper</span></div>
        </div>
      </div>

      <div class="saved-strip" id="savedStrip">
        <span style="font-size:13.5px;font-weight:700;color:#f2c977;">Estimated Craft Protected</span>
        <div style="display:flex;gap:8px;">
          <span class="pill pill-gold">85 div at risk</span>
          <span class="pill pill-green">100% Suffix-Safe</span>
        </div>
      </div>
    </div>

    <!-- Right: AI Tool + Crimson Danger + Emerald Safe -->
    <div class="col">
      <div class="tool-pill" id="toolPill">
        <div class="tool-left">
          <div class="spinner" id="toolSpinner"></div>
          <span id="toolText">exile-mcp · poe2_craft_coach</span>
        </div>
        <span id="toolBadge" class="pill pill-blue">checking 1.0.0c</span>
      </div>

      <div class="card card-danger" id="dangerCard">
        <div class="card-kicker" style="color:#ff9494;">
          <span>⚠ KEEPER DELETION ALERT</span>
          <span class="pill pill-red">DO NOT WHITTLE</span>
        </div>
        <div class="card-title" style="color:#ff8a8a;">STOP — Omen of Whittling will DELETE 24% Cast Speed!</div>
        <div class="card-body">
          <strong style="color:#ffbbbb;">24% Cast Speed</strong> is mod <span class="mono" style="color:#ff9494;font-weight:700;">lvl 66</span> — lower than your slammed <strong>+185 Mana</strong> (<span class="mono" style="color:#f2c977;">lvl 82</span>). Whittling targets the lowest-level mod and bricks your Suffixes.
        </div>
        <div class="vs-box">
          <div class="bar-row">
            <span style="color:#ff9494;font-weight:700;">Cast Speed (T1)</span>
            <div class="bar-track"><div class="bar-fill" id="barCast" style="width:0%;background:linear-gradient(90deg,#ef4444,#ff8a8a);"></div></div>
            <span style="color:#ff9494;font-weight:700;text-align:right;">lvl 66</span>
          </div>
          <div class="bar-row">
            <span style="color:#dfd4bd;">+185 Mana (T1)</span>
            <div class="bar-track"><div class="bar-fill" id="barMana" style="width:0%;background:linear-gradient(90deg,#9c7b38,#f2c977);"></div></div>
            <span style="color:#f2c977;text-align:right;">lvl 82</span>
          </div>
        </div>
      </div>

      <div class="card card-safe" id="safeCard">
        <div class="card-kicker" style="color:#75f0a2;">
          <span>✓ VERIFIED SAFE PLAY · 1.0.0c</span>
          <span class="pill pill-green">PREFIX ONLY</span>
        </div>
        <div class="card-title" style="color:#7ef4a8;">Omen of Sinistral Annulment + Orb of Annulment</div>
        <div class="card-body">
          Restricts removal to <strong style="color:#7ef4a8;">Prefixes only</strong> — protects all 3 T1 Suffixes (<strong>+3 Spell Skills</strong>, <strong>24% Cast Speed</strong>, <strong>+27% Chaos Res</strong>) 100%.
        </div>
        <div style="display:flex;gap:8px;margin-top:2px;">
          <span class="pill pill-green">0% Suffix brick chance</span>
          <span class="pill pill-gold">1.0.0c Rules Verified</span>
        </div>
      </div>
    </div>
  </div>

  <div class="footer-bar">
    <span><strong>exile-mcp</strong> · Zero memory reads · GGG ToS-safe · GeForce NOW ready</span>
    <span>github.com/grayslawson/exile-mcp</span>
  </div>
  <div class="loop-fade" id="loopFade"></div>
</div>

<script>
const PROMPT = "just slammed T1 mana on my 85 div solar amulet lmao... can i whittle it off or am i gonna brick it?";

function clamp01(x) {{ return Math.max(0, Math.min(1, x)); }}
function easeOut(x) {{ const t = clamp01(x); return 1 - Math.pow(1 - t, 3); }}
function easeBack(x) {{
  const t = clamp01(x);
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}}

window.__setTime = function(ms) {{
  // Prompt typing (150ms -> 1950ms)
  const typeP = clamp01((ms - 150) / 1800);
  const chars = Math.floor(PROMPT.length * typeP);
  document.getElementById("promptTyped").textContent = PROMPT.slice(0, chars);
  const caretOn = ms < 2250 ? (Math.floor(ms / 340) % 2 === 0) : false;
  document.getElementById("caret").style.opacity = caretOn ? "1" : "0";

  // Item card entrance (400 -> 900)
  const itemE = easeOut((ms - 400) / 480);
  const itemCard = document.getElementById("itemCard");
  itemCard.style.opacity = String(itemE);
  itemCard.style.transform = `translateY(${{(1 - itemE) * 18}}px)`;

  // Tool pill (1900 -> 2600)
  const toolE = easeOut((ms - 1900) / 360);
  const toolPill = document.getElementById("toolPill");
  toolPill.style.opacity = String(toolE);
  toolPill.style.transform = `translateY(${{(1 - toolE) * 12}}px)`;

  const done = ms >= 2550;
  const sp = document.getElementById("toolSpinner");
  sp.style.transform = `rotate(${{(ms * 0.6) % 360}}deg)`;
  if (done) {{
    sp.style.display = "none";
    document.getElementById("toolText").textContent = "✓ exile-mcp · poe2_craft_coach (128 ms)";
    document.getElementById("toolText").style.color = "#7ef4a8";
    const tb = document.getElementById("toolBadge");
    tb.className = "pill pill-green";
    tb.textContent = "1.0.0c verified";
    toolPill.style.borderColor = "rgba(94, 230, 142, 0.48)";
  }} else {{
    sp.style.display = "block";
    document.getElementById("toolText").textContent = "exile-mcp · poe2_craft_coach";
    document.getElementById("toolText").style.color = "#b7d2ff";
    const tb = document.getElementById("toolBadge");
    tb.className = "pill pill-blue";
    tb.textContent = "checking 1.0.0c";
    toolPill.style.borderColor = "rgba(138, 180, 248, 0.35)";
  }}

  // Dramatic Crimson Alert (2650 -> 3100)
  const dE = easeBack((ms - 2650) / 420);
  const dOp = easeOut((ms - 2650) / 260);
  const dc = document.getElementById("dangerCard");
  dc.style.opacity = String(dOp);
  dc.style.transform = `translateY(${{(1 - clamp01(dE)) * 20}}px) scale(${{0.96 + 0.04 * dE}})`;

  // Bars inside danger card (3000 -> 3700)
  const barP = easeOut((ms - 2950) / 700);
  document.getElementById("barCast").style.width = `${{barP * 68}}%`;
  document.getElementById("barMana").style.width = `${{barP * 88}}%`;

  // Cast Speed row crimson alert pulse on item card (2750+)
  const castRow = document.getElementById("castRow");
  const castTag = document.getElementById("castTag");
  if (ms >= 2750) {{
    const pulse = 0.55 + 0.45 * Math.sin((ms - 2750) * 0.008);
    castRow.style.background = `rgba(239, 68, 68, ${{0.16 + 0.14 * pulse}})`;
    castRow.style.borderColor = `rgba(255, 107, 107, ${{0.55 + 0.4 * pulse}})`;
    castRow.style.color = "#ffb0b0";
    castTag.className = "tag tag-red";
    castTag.textContent = "LOWEST · 66";
  }} else {{
    castRow.style.background = "rgba(255, 255, 255, 0.02)";
    castRow.style.borderColor = "transparent";
    castRow.style.color = "#8be6aa";
    castTag.className = "tag tag-keep";
    castTag.textContent = "Keeper";
  }}

  // Emerald Safe Play (4450 -> 4950)
  const sOp = easeOut((ms - 4450) / 300);
  const sE = easeBack((ms - 4450) / 440);
  const sc = document.getElementById("safeCard");
  sc.style.opacity = String(sOp);
  sc.style.transform = `translateY(${{(1 - clamp01(sE)) * 20}}px) scale(${{0.96 + 0.04 * sE}})`;

  // Mana row safe highlight (4600+)
  const manaRow = document.getElementById("manaRow");
  const manaTag = document.getElementById("manaTag");
  if (ms >= 4600) {{
    manaRow.style.background = "rgba(94, 230, 142, 0.12)";
    manaRow.style.borderColor = "rgba(94, 230, 142, 0.55)";
    manaRow.style.color = "#96f4b8";
    manaTag.className = "tag tag-keep";
    manaTag.textContent = "PREFIX · SAFE";
  }} else {{
    manaRow.style.background = "rgba(255, 255, 255, 0.02)";
    manaRow.style.borderColor = "transparent";
    manaRow.style.color = "#f6d58b";
    manaTag.className = "tag tag-warn";
    manaTag.textContent = "Slammed";
  }}

  // Saved strip (4850+)
  const svE = easeOut((ms - 4850) / 380);
  const sv = document.getElementById("savedStrip");
  sv.style.opacity = String(svE);
  sv.style.transform = `translateY(${{(1 - svE) * 12}}px)`;

  // Seamless loop fade (8450 -> 9000) and gentle fade-in (0 -> 220)
  const fadeOut = clamp01((ms - 8450) / 500);
  const fadeIn = 1 - clamp01(ms / 220);
  document.getElementById("loopFade").style.opacity = String(Math.max(fadeOut, fadeIn));
}};
window.__setTime(0);
</script>
</body>
</html>"""


def render_html_demo2() -> str:
    return f"""<!doctype html>
<html>
<head><meta charset="utf-8"><style>{SHARED_CSS}
.comp-table {{
  width: 100%;
  border-collapse: collapse;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 12.5px;
}}
.comp-table td {{
  padding: 5.5px 6px;
  border-bottom: 1px solid rgba(243, 236, 221, 0.08);
}}
.comp-table tr:last-child td {{ border-bottom: none; }}
.split-bar {{
  display: flex;
  height: 26px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.14);
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 11.5px;
  font-weight: 700;
  margin-top: 4px;
}}
.split-half {{
  display: flex;
  align-items: center;
  justify-content: center;
  color: #090a10;
  white-space: nowrap;
  overflow: hidden;
}}
.verdict-bar {{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 18px;
  border-radius: 13px;
  background: linear-gradient(135deg, rgba(20, 26, 38, 0.96), rgba(14, 18, 28, 0.96));
  border: 1.5px solid rgba(214, 173, 96, 0.55);
  box-shadow: 0 14px 36px -18px rgba(214, 173, 96, 0.35);
}}
.verdict-cta {{
  padding: 7px 14px;
  border-radius: 999px;
  background: linear-gradient(180deg, #f6d58b, #d6ad60);
  color: #07070b;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 12.5px;
  font-weight: 800;
  letter-spacing: 0.05em;
  box-shadow: 0 0 22px -6px rgba(242, 201, 119, 0.75);
  white-space: nowrap;
}}
</style></head>
<body>
<div class="stage">
  <div class="chrome">
    <div class="chrome-left">
      <div class="brand-mark">E</div>
      <span class="chrome-title">exile-mcp</span>
      <span class="chrome-sep">·</span>
      <span class="chrome-sub">Overlay HUD · Trade2 + Void Flux</span>
      <span class="dot"></span>
    </div>
    <div class="chrome-right">
      <span class="pill pill-gold">PoE 2 · 1.0.0c</span>
      <span class="pill pill-teal">Ctrl+Shift+A</span>
    </div>
  </div>

  <div class="prompt-bar">
    <div class="avatar">U</div>
    <div class="prompt-text"><span id="promptTyped"></span><span class="caret" id="caret"></span></div>
  </div>

  <div class="main-grid">
    <!-- Left: Breach Ring -->
    <div class="col">
      <div class="poe-tip" id="itemCard">
        <div class="poe-tip-head">
          <div class="poe-tip-name">Tempest Coil</div>
          <div class="poe-tip-base">Breach Ring · +50% Attack Quality</div>
        </div>
        <div class="poe-tip-body">
          <div class="poe-meta">Rare · Item Level: 82 · Triple-T1 Flat Attack</div>
          <div class="mod-row fractured"><span>Adds 18 to 31 Physical Damage to Attacks</span><span class="tag tag-frac">Fractured</span></div>
          <div class="mod-row keeper"><span>Adds 4 to 70 Lightning Damage to Attacks</span><span class="tag tag-keep">T1</span></div>
          <div class="mod-row keeper"><span>Adds 24 to 36 Cold Damage to Attacks</span><span class="tag tag-keep">T1</span></div>
          <div class="mod-row target" id="fireRow"><span>+45% to Fire Resistance (T1 · Suffix)</span><span class="tag tag-keep" id="fireTag">Keeper</span></div>
          <div class="mod-row target" id="coldRow"><span>+42% to Cold Resistance (T1 · Suffix)</span><span class="tag tag-warn" id="coldTag">Target?</span></div>
          <div class="mod-row keeper"><span>+16% to all Elemental Resistances</span><span class="tag tag-teal">All Res</span></div>
        </div>
      </div>

      <div class="verdict-bar" id="verdictBar">
        <div>
          <div class="mono" style="font-size:10.5px;color:#9e9eb0;letter-spacing:0.1em;font-weight:700;">AI VERDICT · 1.0.0c</div>
          <div style="font-size:14px;font-weight:700;color:#f3ecdd;margin-top:2px;">Protects all 3 T1 Flat Attack Prefixes 100%</div>
        </div>
        <div class="verdict-cta">SELL OR DEXTRAL ERASURE</div>
      </div>
    </div>

    <!-- Right: Trade2 Receipt + Void Flux 50/50 -->
    <div class="col">
      <div class="tool-pill" id="toolPill">
        <div class="tool-left">
          <div class="spinner" id="toolSpinner"></div>
          <span id="toolText">exile-mcp · poe2_price_check + flux_check</span>
        </div>
        <span id="toolBadge" class="pill pill-blue">fetching comps</span>
      </div>

      <div class="card card-teal" id="compCard">
        <div class="card-kicker" style="color:#7ee9dd;">
          <span>TRADE2 RECEIPT · SELLER-DEDUPED</span>
          <span class="pill pill-teal">Zero Fake Prices</span>
        </div>
        <div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;">
          <div>
            <span class="serif" style="font-size:32px;font-weight:700;color:#f4d07d;">21.5 div</span>
            <span class="mono" style="font-size:12.5px;color:#b7d8d4;margin-left:8px;">IQR 18.5–25.0 div</span>
          </div>
          <span class="mono" style="font-size:11.5px;color:#7ee9dd;font-weight:700;">6 unique sellers</span>
        </div>
        <table class="comp-table">
          <tr id="c1">
            <td style="color:#e6dfd0;">Triple-T1 Flat · +44% Fire · +38% Cold</td>
            <td style="color:#9e9eb0;text-align:right;">24m</td>
            <td style="color:#f4d07d;font-weight:700;text-align:right;">18.5 div</td>
          </tr>
          <tr id="c2">
            <td style="color:#e6dfd0;">Triple-T1 Flat · +45% Fire · +41% Light</td>
            <td style="color:#9e9eb0;text-align:right;">1h</td>
            <td style="color:#f4d07d;font-weight:700;text-align:right;">21.5 div</td>
          </tr>
          <tr id="c3">
            <td style="color:#e6dfd0;">Triple-T1 Flat · +42% Cold · +15% All Res</td>
            <td style="color:#9e9eb0;text-align:right;">4h</td>
            <td style="color:#f4d07d;font-weight:700;text-align:right;">25.0 div</td>
          </tr>
          <tr id="c4">
            <td style="color:#7c8294;text-decoration:line-through;">Duplicate seller listing (deduped)</td>
            <td style="color:#7c8294;text-align:right;">5h</td>
            <td style="color:#7c8294;text-decoration:line-through;text-align:right;">16.0 div</td>
          </tr>
        </table>
      </div>

      <div class="card card-warn" id="fluxCard">
        <div class="card-kicker" style="color:#fcd34d;">
          <span>⚠ VOID FLUX · 50/50 BRICK WARNING</span>
          <span class="pill pill-amber">RANDOM TARGET</span>
        </div>
        <div class="card-title" style="color:#ffd875;">50% chance to overwrite your T1 +45% Fire Res!</div>
        <div class="card-body">
          <strong>Void Flux</strong> converts <em>one random</em> single elemental resistance to Chaos Res — it cannot target Cold Res alone. (+16% All Res is untouched.)
        </div>
        <div class="split-bar">
          <div class="split-half" id="halfFire" style="width:0%;background:linear-gradient(90deg,#ef4444,#f87171);">50% Fire → BRICK</div>
          <div class="split-half" id="halfCold" style="width:0%;background:linear-gradient(90deg,#38bdf8,#5ad2c5);">50% Cold → HIT</div>
        </div>
      </div>
    </div>
  </div>

  <div class="footer-bar">
    <span><strong>exile-mcp</strong> · Seller deduped · X-Rate-Limit safe · GeForce NOW ready</span>
    <span>github.com/grayslawson/exile-mcp</span>
  </div>
  <div class="loop-fade" id="loopFade"></div>
</div>

<script>
const PROMPT = "yo price check this breach ring and can i void flux the cold res to chaos?";
function clamp01(x) {{ return Math.max(0, Math.min(1, x)); }}
function easeOut(x) {{ const t = clamp01(x); return 1 - Math.pow(1 - t, 3); }}
function easeBack(x) {{
  const t = clamp01(x);
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}}

window.__setTime = function(ms) {{
  const typeP = clamp01((ms - 150) / 1600);
  document.getElementById("promptTyped").textContent = PROMPT.slice(0, Math.floor(PROMPT.length * typeP));
  document.getElementById("caret").style.opacity = (ms < 2050 && Math.floor(ms / 340) % 2 === 0) ? "1" : "0";

  const itemE = easeOut((ms - 350) / 450);
  const ic = document.getElementById("itemCard");
  ic.style.opacity = String(itemE);
  ic.style.transform = `translateY(${{(1 - itemE) * 18}}px)`;

  const toolE = easeOut((ms - 1750) / 340);
  const tp = document.getElementById("toolPill");
  tp.style.opacity = String(toolE);
  tp.style.transform = `translateY(${{(1 - toolE) * 10}}px)`;
  const done = ms >= 2400;
  const sp = document.getElementById("toolSpinner");
  sp.style.transform = `rotate(${{(ms * 0.65) % 360}}deg)`;
  if (done) {{
    sp.style.display = "none";
    document.getElementById("toolText").textContent = "✓ exile-mcp · price + flux (164 ms)";
    document.getElementById("toolText").style.color = "#7ee9dd";
    const tb = document.getElementById("toolBadge");
    tb.className = "pill pill-teal";
    tb.textContent = "verified";
    tp.style.borderColor = "rgba(90, 210, 197, 0.5)";
  }} else {{
    sp.style.display = "block";
    document.getElementById("toolText").textContent = "exile-mcp · poe2_price_check + flux_check";
    document.getElementById("toolText").style.color = "#b7d2ff";
    const tb = document.getElementById("toolBadge");
    tb.className = "pill pill-blue";
    tb.textContent = "fetching comps";
    tp.style.borderColor = "rgba(138, 180, 248, 0.35)";
  }}

  // Trade2 receipt card (2500+)
  const cOp = easeOut((ms - 2500) / 340);
  const cE = easeBack((ms - 2500) / 420);
  const cc = document.getElementById("compCard");
  cc.style.opacity = String(cOp);
  cc.style.transform = `translateY(${{(1 - clamp01(cE)) * 18}}px)`;
  ["c1", "c2", "c3", "c4"].forEach((id, i) => {{
    document.getElementById(id).style.opacity = String(easeOut((ms - (2700 + i * 160)) / 240));
  }});

  // Flux warning card (3950+)
  const fOp = easeOut((ms - 3950) / 320);
  const fE = easeBack((ms - 3950) / 440);
  const fc = document.getElementById("fluxCard");
  fc.style.opacity = String(fOp);
  fc.style.transform = `translateY(${{(1 - clamp01(fE)) * 18}}px) scale(${{0.96 + 0.04 * fE}})`;

  // 50/50 split bar fill (4200 -> 4900)
  const spP = easeOut((ms - 4200) / 680);
  document.getElementById("halfFire").style.width = `${{spP * 50}}%`;
  document.getElementById("halfCold").style.width = `${{spP * 50}}%`;

  // Pulse both Fire and Cold res rows on Breach Ring (4050+)
  const fireRow = document.getElementById("fireRow");
  const coldRow = document.getElementById("coldRow");
  const fireTag = document.getElementById("fireTag");
  const coldTag = document.getElementById("coldTag");
  if (ms >= 4050) {{
    const pulse = 0.5 + 0.5 * Math.sin((ms - 4050) * 0.0085);
    fireRow.style.background = `rgba(239, 68, 68, ${{0.14 + 0.14 * pulse}})`;
    fireRow.style.borderColor = `rgba(248, 113, 113, ${{0.55 + 0.35 * pulse}})`;
    fireRow.style.color = "#ffb3b3";
    fireTag.className = "tag tag-red";
    fireTag.textContent = "50% RISK";

    coldRow.style.background = `rgba(90, 210, 197, ${{0.12 + 0.1 * (1 - pulse)}})`;
    coldRow.style.borderColor = `rgba(90, 210, 197, ${{0.5 + 0.3 * (1 - pulse)}})`;
    coldRow.style.color = "#96f2e8";
    coldTag.className = "tag tag-teal";
    coldTag.textContent = "50% HIT";
  }} else {{
    fireRow.style.background = "rgba(255, 255, 255, 0.02)";
    fireRow.style.borderColor = "transparent";
    fireRow.style.color = "#f6d58b";
    fireTag.className = "tag tag-keep";
    fireTag.textContent = "Keeper";

    coldRow.style.background = "rgba(255, 255, 255, 0.02)";
    coldRow.style.borderColor = "transparent";
    coldRow.style.color = "#f6d58b";
    coldTag.className = "tag tag-warn";
    coldTag.textContent = "Target?";
  }}

  // Verdict bar (5200+)
  const vOp = easeOut((ms - 5200) / 320);
  const vE = easeBack((ms - 5200) / 420);
  const vb = document.getElementById("verdictBar");
  vb.style.opacity = String(vOp);
  vb.style.transform = `translateY(${{(1 - clamp01(vE)) * 16}}px)`;

  const fadeOut = clamp01((ms - 8450) / 500);
  const fadeIn = 1 - clamp01(ms / 220);
  document.getElementById("loopFade").style.opacity = String(Math.max(fadeOut, fadeIn));
}};
window.__setTime(0);
</script>
</body>
</html>"""


def render_html_demo3() -> str:
    return f"""<!doctype html>
<html>
<head><meta charset="utf-8"><style>{SHARED_CSS}
.regex-box {{
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 13px 15px;
  border-radius: 10px;
  background: #06070c;
  border: 1.5px solid rgba(94, 230, 142, 0.5);
}}
.regex-str {{
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 19px;
  font-weight: 700;
  color: #7ef4a8;
  letter-spacing: 0.01em;
}}
.copy-btn {{
  flex: 0 0 auto;
  padding: 7px 14px;
  border-radius: 8px;
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 12px;
  font-weight: 800;
  border: 1px solid rgba(94, 230, 142, 0.55);
  background: rgba(94, 230, 142, 0.14);
  color: #7ef4a8;
}}
.copy-btn.copied {{
  background: #5ee68e;
  color: #06070c;
  box-shadow: 0 0 22px -4px rgba(94, 230, 142, 0.85);
}}
.stash-grid {{
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 9px;
  margin-top: 4px;
}}
.waystone {{
  position: relative;
  padding: 10px 8px;
  border-radius: 9px;
  text-align: center;
  border: 1.5px solid rgba(243, 236, 221, 0.14);
  background: rgba(18, 20, 30, 0.9);
  display: flex;
  flex-direction: column;
  gap: 3px;
}}
.waystone .ws-tier {{
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 11px;
  font-weight: 800;
  color: #f2c977;
}}
.waystone .ws-mod {{
  font-size: 11px;
  font-weight: 600;
  color: #c8c5ba;
  line-height: 1.2;
}}
.waystone.safe-hit {{
  border-color: rgba(94, 230, 142, 0.8);
  background: rgba(20, 56, 34, 0.82);
  box-shadow: 0 0 18px -6px rgba(94, 230, 142, 0.7);
}}
.waystone.danger-dim {{
  opacity: 0.48;
  border-color: rgba(255, 107, 107, 0.75);
  background: rgba(54, 14, 20, 0.78);
}}
.waystone.danger-dim .ws-mod {{
  color: #ff9c9c;
  text-decoration: line-through;
}}
.score-pill-row {{
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 10px;
  margin-top: 2px;
}}
.stat-tile {{
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(7, 7, 12, 0.65);
  border: 1px solid rgba(90, 210, 197, 0.28);
}}
.stat-label {{
  font-family: "Cascadia Code", Consolas, monospace;
  font-size: 10px;
  color: #9bb8b5;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}}
.stat-val {{
  font-family: Georgia, serif;
  font-size: 22px;
  font-weight: 700;
  color: #f4d07d;
  margin-top: 2px;
}}
</style></head>
<body>
<div class="stage">
  <div class="chrome">
    <div class="chrome-left">
      <div class="brand-mark">E</div>
      <span class="chrome-title">exile-mcp</span>
      <span class="chrome-sep">·</span>
      <span class="chrome-sub">0-FP Waystone Regex + Precursor Tablet Pricing</span>
      <span class="dot"></span>
    </div>
    <div class="chrome-right">
      <span class="pill pill-green">0 False Positives</span>
      <span class="pill pill-gold">PoE 2 · 1.0.0c</span>
    </div>
  </div>

  <div class="prompt-bar">
    <div class="avatar">U</div>
    <div class="prompt-text" style="font-size:16.5px;"><span id="promptTyped"></span><span class="caret" id="caret"></span></div>
  </div>

  <div class="main-grid balanced">
    <!-- Left: 0-FP CI Waystone Regex + Stash highlight -->
    <div class="col">
      <div class="tool-pill" id="toolPill1">
        <div class="tool-left">
          <div class="spinner" id="sp1"></div>
          <span id="tt1">exile-mcp · regex compile --preset es_ci</span>
        </div>
        <span class="pill pill-green" id="tb1">offline</span>
      </div>

      <div class="card card-safe" id="regexCard">
        <div class="card-kicker" style="color:#7ef4a8;">
          <span>0-FP CI WAYSTONE REGEX (MAX 50)</span>
          <span class="pill pill-green">33 / 50 chars</span>
        </div>
        <div class="regex-box">
          <span class="regex-str" id="regexStr">"!f l|tes|kn|% ma|a ch|bui|nu|gn"</span>
          <button class="copy-btn" id="copyBtn">Copy</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <span class="pill pill-green">0 false positives</span>
          <span class="pill pill-teal">8 CI hazards blocked</span>
          <span class="pill pill-gold">poe2.re compatible</span>
        </div>
      </div>

      <div class="card" id="stashCard" style="flex:1;justify-content:center;">
        <div class="card-kicker" style="color:#d6ad60;">
          <span>STASH FILTER PREVIEW · T15 WAYSTONES</span>
          <span class="pill pill-blue" id="stashBadge">paste regex</span>
        </div>
        <div class="stash-grid">
          <div class="waystone" data-safe="1"><span class="ws-tier">T15</span><span class="ws-mod">+38% Pack Size</span></div>
          <div class="waystone" data-safe="0"><span class="ws-tier">T15</span><span class="ws-mod">-8% Max Res</span></div>
          <div class="waystone" data-safe="1"><span class="ws-tier">T15</span><span class="ws-mod">+64% Rarity</span></div>
          <div class="waystone" data-safe="1"><span class="ws-tier">T15</span><span class="ws-mod">Extra Rare</span></div>
          <div class="waystone" data-safe="0"><span class="ws-tier">T15</span><span class="ws-mod">20% Extra Chaos</span></div>
          <div class="waystone" data-safe="1"><span class="ws-tier">T15</span><span class="ws-mod">+42% Gold</span></div>
          <div class="waystone" data-safe="0"><span class="ws-tier">T15</span><span class="ws-mod">Less Recovery</span></div>
          <div class="waystone" data-safe="1"><span class="ws-tier">T15</span><span class="ws-mod">+55% Waystone</span></div>
        </div>
      </div>
    </div>

    <!-- Right: 4-Mod Ritual Tablet + priceTablet Synergy -->
    <div class="col">
      <div class="poe-tip" id="tabletCard">
        <div class="poe-tip-head">
          <div class="poe-tip-name">Omenbound Covenant</div>
          <div class="poe-tip-base">Ritual Tablet · 10/10 Uses Remaining</div>
        </div>
        <div class="poe-tip-body">
          <div class="poe-meta">Rare · Item Level: 82 · 4-Mod Chase Roll</div>
          <div class="mod-row keeper"><span>68% increased chance to be Omens</span><span class="tag tag-teal">10.37</span></div>
          <div class="mod-row keeper"><span>Rerolling Favours an additional time</span><span class="tag tag-teal">7.50</span></div>
          <div class="mod-row keeper"><span>6% chance Rerolled Favours cost no Tribute</span><span class="tag tag-teal">8.50</span></div>
          <div class="mod-row target"><span>7% increased Pack Size in Map</span><span class="tag tag-warn">6.25</span></div>
        </div>
      </div>

      <div class="card card-teal" id="synergyCard" style="flex:1;justify-content:center;">
        <div class="card-kicker" style="color:#7ee9dd;">
          <span>PRICE TABLET · JACKPOT SYNERGY</span>
          <span class="pill pill-gold">gg_premium</span>
        </div>
        <div class="card-title" style="color:#8cf2e6;">Ritual Omen + Free Reroll + Extra Reroll</div>
        <div class="score-pill-row">
          <div class="stat-tile">
            <div class="stat-label">Synergy Score</div>
            <div class="stat-val" id="scoreVal">71.8</div>
          </div>
          <div class="stat-tile">
            <div class="stat-label">Multiplier</div>
            <div class="stat-val" style="color:#7ef4a8;">2.2×</div>
          </div>
          <div class="stat-tile">
            <div class="stat-label">Est. Range</div>
            <div class="stat-val" style="font-size:18px;margin-top:5px;">8.2–17.9 div</div>
          </div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;">
          <span class="pill pill-amber">heuristic_fallback · verify live</span>
          <span class="pill pill-blue">Trade2 link ↗</span>
        </div>
      </div>
    </div>
  </div>

  <div class="footer-bar">
    <span><strong>exile-mcp</strong> · Real compiled regex &amp; priceTablet() output from dist/ · 1.0.0c</span>
    <span>github.com/grayslawson/exile-mcp</span>
  </div>
  <div class="loop-fade" id="loopFade"></div>
</div>

<script>
const PROMPT = "give me a t15 waystone regex so i dont brick my CI build + is this 4-mod ritual tablet actually worth anything?";
function clamp01(x) {{ return Math.max(0, Math.min(1, x)); }}
function easeOut(x) {{ const t = clamp01(x); return 1 - Math.pow(1 - t, 3); }}
function easeBack(x) {{
  const t = clamp01(x);
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}}

window.__setTime = function(ms) {{
  const typeP = clamp01((ms - 140) / 1800);
  document.getElementById("promptTyped").textContent = PROMPT.slice(0, Math.floor(PROMPT.length * typeP));
  document.getElementById("caret").style.opacity = (ms < 2200 && Math.floor(ms / 340) % 2 === 0) ? "1" : "0";

  // Tool pill
  const t1 = easeOut((ms - 1850) / 300);
  const tp = document.getElementById("toolPill1");
  tp.style.opacity = String(t1);
  const sp = document.getElementById("sp1");
  sp.style.transform = `rotate(${{(ms * 0.7) % 360}}deg)`;
  if (ms >= 2250) {{
    sp.style.display = "none";
    document.getElementById("tt1").textContent = "✓ exile-mcp · regex compile + priceTablet (14 ms)";
    document.getElementById("tt1").style.color = "#7ef4a8";
    document.getElementById("tb1").textContent = "0 FP";
    tp.style.borderColor = "rgba(94, 230, 142, 0.45)";
  }} else {{
    sp.style.display = "block";
    document.getElementById("tt1").textContent = "exile-mcp · regex compile --preset es_ci";
    document.getElementById("tt1").style.color = "#b7d2ff";
    document.getElementById("tb1").textContent = "offline";
    tp.style.borderColor = "rgba(138, 180, 248, 0.35)";
  }}

  // Regex card (2200+)
  const rOp = easeOut((ms - 2200) / 300);
  const rE = easeBack((ms - 2200) / 400);
  const rc = document.getElementById("regexCard");
  rc.style.opacity = String(rOp);
  rc.style.transform = `translateY(${{(1 - clamp01(rE)) * 16}}px)`;

  // Copy button press & confirmation (3450+)
  const copyBtn = document.getElementById("copyBtn");
  if (ms >= 3550) {{
    copyBtn.className = "copy-btn copied";
    copyBtn.textContent = "✓ Copied!";
    copyBtn.style.transform = ms < 3720 ? "scale(0.93)" : "scale(1)";
  }} else {{
    copyBtn.className = "copy-btn";
    copyBtn.textContent = "Copy";
    copyBtn.style.transform = "scale(1)";
  }}

  // Tablet card (2050+)
  const tabOp = easeOut((ms - 2050) / 380);
  const tabC = document.getElementById("tabletCard");
  tabC.style.opacity = String(tabOp);
  tabC.style.transform = `translateY(${{(1 - tabOp) * 16}}px)`;

  // Stash preview (2600+) and regex filter highlight (3800+)
  const stOp = easeOut((ms - 2600) / 340);
  document.getElementById("stashCard").style.opacity = String(stOp);
  const filtered = ms >= 3800;
  document.getElementById("stashBadge").textContent = filtered ? "5 safe · 3 blocked" : "paste regex";
  document.getElementById("stashBadge").className = filtered ? "pill pill-green" : "pill pill-blue";
  document.querySelectorAll(".waystone").forEach(el => {{
    if (!filtered) {{
      el.className = "waystone";
    }} else if (el.dataset.safe === "1") {{
      el.className = "waystone safe-hit";
    }} else {{
      el.className = "waystone danger-dim";
    }}
  }});

  // Synergy valuation card (4300+) + animated score count-up
  const syOp = easeOut((ms - 4300) / 320);
  const syE = easeBack((ms - 4300) / 440);
  const syC = document.getElementById("synergyCard");
  syC.style.opacity = String(syOp);
  syC.style.transform = `translateY(${{(1 - clamp01(syE)) * 18}}px) scale(${{0.96 + 0.04 * syE}})`;
  const countP = easeOut((ms - 4450) / 700);
  document.getElementById("scoreVal").textContent = (71.8 * countP).toFixed(1);

  const fadeOut = clamp01((ms - 8450) / 500);
  const fadeIn = 1 - clamp01(ms / 220);
  document.getElementById("loopFade").style.opacity = String(Math.max(fadeOut, fadeIn));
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

    # 2. Compact GitHub-ready GIF (960x540, 2-pass palettegen/paletteuse)
    palette_path = frames_dir / "palette.png"
    candidates = [
        (128, "bayer:bayer_scale=3"),
        (96, "bayer:bayer_scale=3"),
        (96, "none"),
        (64, "none"),
    ]
    for max_colors, dither in candidates:
        vf_base = f"fps={GIF_FPS},scale={GIF_WIDTH}:{GIF_HEIGHT}:flags=lanczos"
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
        if gif_path.stat().st_size <= 1_480_000:
            break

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
            print(f"[render] {name} ({TOTAL_FRAMES} frames @ {FPS}fps)...")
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
