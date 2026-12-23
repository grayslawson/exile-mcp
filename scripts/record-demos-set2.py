#!/usr/bin/env python3
"""Deterministic Playwright frame-by-frame demo video & GIF producer (Set 2) for exile-mcp.

Generates:
  - assets/demo-upgrade-under-100div.{mp4,gif} + site/media/demo-upgrade-under-100div.mp4
  - assets/demo-price-this-item.{mp4,gif}      + site/media/demo-price-this-item.mp4
  - assets/demo-lucrative-farming.{mp4,gif}    + site/media/demo-lucrative-farming.mp4

All numbers for Demo 3 (farming strategies, Waystone regex, Offline Commander ROI)
and the ex/div exchange rate (266 ex/div) are pulled from compiled dist/ outputs.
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
DURATION_SEC = 9.0
FPS = 18
TOTAL_FRAMES = int(DURATION_SEC * FPS)  # 162 frames
MAX_GIF_BYTES = int(1.5 * 1024 * 1024)  # 1.5 MB hard cap

MARK_SVG = """<svg viewBox="0 0 64 64" width="24" height="24" xmlns="http://www.w3.org/2000/svg">
  <rect width="64" height="64" rx="12" fill="#172238"/>
  <circle cx="32" cy="32" r="20" fill="none" stroke="#e3bd80" stroke-width="2.4"/>
  <path d="M32 7v10m0 30v10M7 32h10m30 0h10" stroke="#e3bd80" stroke-width="2.4"/>
  <path d="m32 19 10 13-10 13-10-13z" fill="#a9c4ff"/>
  <path d="m32 19 10 13-10 4z" fill="#415b91"/>
</svg>"""

COMMON_CSS = r"""
* { box-sizing: border-box; margin: 0; padding: 0; }
:root {
  --obsidian: #07070b;
  --surface: #0d0e14;
  --surface-core: #12141e;
  --surface-hi: #171a26;
  --parchment: #f3ecdd;
  --parchment-dim: #cfc5b0;
  --stone: #9e9eb0;
  --stone-dim: #737386;
  --gold: #d6ad60;
  --gold-bright: #f2c977;
  --gold-soft: rgba(214, 173, 96, 0.13);
  --gold-line: rgba(214, 173, 96, 0.28);
  --gold-line-strong: rgba(214, 173, 96, 0.56);
  --hairline: rgba(243, 236, 221, 0.09);
  --teal: #5ad2c5;
  --teal-soft: rgba(90, 210, 197, 0.11);
  --teal-line: rgba(90, 210, 197, 0.36);
  --safe: #5ee68e;
  --safe-soft: rgba(34, 197, 94, 0.12);
  --safe-line: rgba(74, 222, 128, 0.38);
  --magic: #8ab4f8;
  --magic-soft: rgba(138, 180, 248, 0.11);
  --magic-line: rgba(138, 180, 248, 0.34);
  --font-display: "Cinzel", "Palatino Linotype", Georgia, serif;
  --font-body: "Plus Jakarta Sans", "Segoe UI Variable", "Segoe UI", system-ui, sans-serif;
  --font-mono: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
}
html, body {
  width: 1280px;
  height: 720px;
  overflow: hidden;
  background: var(--obsidian);
  color: var(--parchment);
  font-family: var(--font-body);
  -webkit-font-smoothing: antialiased;
}
.bg {
  position: relative;
  width: 1280px;
  height: 720px;
  padding: 24px 32px 20px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  background:
    radial-gradient(ellipse 68% 48% at 78% 10%, rgba(214, 173, 96, 0.12), transparent 64%),
    radial-gradient(ellipse 52% 44% at 14% 88%, rgba(90, 210, 197, 0.065), transparent 64%),
    radial-gradient(ellipse 40% 35% at 50% 45%, rgba(242, 201, 119, 0.03), transparent 70%),
    linear-gradient(180deg, #090910 0%, #06060a 100%);
}
.bg::before {
  content: "";
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(rgba(214, 173, 96, 0.025) 1px, transparent 1px),
    linear-gradient(90deg, rgba(214, 173, 96, 0.025) 1px, transparent 1px);
  background-size: 48px 48px;
  mask-image: radial-gradient(ellipse 85% 80% at 50% 45%, black 20%, transparent 100%);
  pointer-events: none;
}
.corner {
  position: absolute;
  width: 18px;
  height: 18px;
  border-color: rgba(214, 173, 96, 0.35);
  border-style: solid;
  pointer-events: none;
}
.corner.tl { top: 12px; left: 12px; border-width: 1.5px 0 0 1.5px; }
.corner.tr { top: 12px; right: 12px; border-width: 1.5px 1.5px 0 0; }
.corner.bl { bottom: 12px; left: 12px; border-width: 0 0 1.5px 1.5px; }
.corner.br { bottom: 12px; right: 12px; border-width: 0 1.5px 1.5px 0; }

/* Header chrome */
.topbar {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border: 1px solid var(--gold-line);
  border-radius: 14px;
  background: linear-gradient(180deg, rgba(18, 20, 30, 0.92), rgba(11, 12, 19, 0.94));
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 240, 200, 0.08);
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
}
.brand-name {
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 16px;
  letter-spacing: 0.12em;
  color: var(--gold-bright);
}
.brand-sub {
  font-size: 11.5px;
  color: var(--stone);
  border-left: 1px solid var(--hairline);
  padding-left: 10px;
  letter-spacing: 0.03em;
}
.top-pills {
  display: flex;
  align-items: center;
  gap: 8px;
}
.pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  border-radius: 999px;
  font-family: var(--font-mono);
  font-size: 11px;
  letter-spacing: 0.01em;
  border: 1px solid var(--hairline);
  background: rgba(255, 255, 255, 0.03);
  color: var(--parchment-dim);
}
.pill.gold {
  border-color: var(--gold-line-strong);
  background: var(--gold-soft);
  color: var(--gold-bright);
}
.pill.teal {
  border-color: var(--teal-line);
  background: var(--teal-soft);
  color: var(--teal);
}
.pill.safe {
  border-color: var(--safe-line);
  background: var(--safe-soft);
  color: var(--safe);
}
.dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: currentColor;
  box-shadow: 0 0 8px currentColor;
}

/* Prompt bar */
.prompt-row {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  padding: 13px 18px;
  border-radius: 14px;
  border: 1px solid var(--hairline);
  background: linear-gradient(90deg, rgba(19, 21, 31, 0.96), rgba(14, 15, 23, 0.94));
  box-shadow: 0 6px 20px rgba(0, 0, 0, 0.35);
}
.prompt-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex: 1;
}
.prompt-avatar {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  display: grid;
  place-items: center;
  background: var(--gold-soft);
  border: 1px solid var(--gold-line);
  color: var(--gold-bright);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 700;
  flex-shrink: 0;
}
.prompt-text {
  font-size: 18px;
  font-weight: 600;
  color: var(--parchment);
  letter-spacing: -0.01em;
  white-space: nowrap;
  overflow: hidden;
}
.cursor {
  display: inline-block;
  width: 2px;
  height: 18px;
  background: var(--gold-bright);
  margin-left: 3px;
  vertical-align: -3px;
  box-shadow: 0 0 8px rgba(242, 201, 119, 0.8);
}
.status-chip {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 12px;
  border-radius: 999px;
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
  flex-shrink: 0;
}

/* Main stage */
.stage {
  position: relative;
  z-index: 2;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 0;
}

.card {
  border-radius: 14px;
  border: 1px solid var(--hairline);
  background: linear-gradient(180deg, rgba(19, 21, 31, 0.94), rgba(12, 13, 20, 0.96));
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 248, 232, 0.04);
}
.card.gold-border {
  border-color: var(--gold-line-strong);
  box-shadow: 0 12px 34px rgba(0, 0, 0, 0.5), 0 0 0 1px rgba(214, 173, 96, 0.14), inset 0 1px 0 rgba(242, 201, 119, 0.14);
}

/* Footer timeline bar */
.footer {
  position: relative;
  z-index: 2;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-top: 4px;
}
.footer-left {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--stone);
  display: flex;
  align-items: center;
  gap: 10px;
}
.progress-wrap {
  width: 220px;
  height: 4px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, var(--gold), var(--gold-bright));
  box-shadow: 0 0 10px rgba(242, 201, 119, 0.5);
}

.mono { font-family: var(--font-mono); }
.gold-txt { color: var(--gold-bright); }
.teal-txt { color: var(--teal); }
.safe-txt { color: var(--safe); }
.dim-txt { color: var(--stone); }
.muted-txt { color: var(--parchment-dim); }
"""

HELPER_JS = r"""
function clamp(x, a, b) { return Math.max(a, Math.min(b, x)); }
function prog(t, start, dur) { return clamp((t - start) / dur, 0, 1); }
function easeOut(x) { return 1 - Math.pow(1 - x, 3); }
function easeSpring(x) {
  const c1 = 1.70158, c3 = c1 + 1;
  return x <= 0 ? 0 : x >= 1 ? 1 : 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}
function enterStyle(el, p, dy = 14) {
  const e = easeOut(p);
  el.style.opacity = e.toFixed(3);
  el.style.transform = `translateY(${((1 - e) * dy).toFixed(2)}px)`;
}
function loopEnvelope(t, total) {
  // Subtle fade only on final 0.35s for seamless replay while keeping t=0 crisp.
  if (t > total - 0.35) {
    return clamp(1 - (t - (total - 0.35)) / 0.35, 0.18, 1);
  }
  return 1;
}
"""


def fetch_real_dist_data() -> dict[str, Any]:
    """Pull real Conquerors 1.0.0c strategies, farming kits, commander ROI, and ex/div rate from dist/."""
    script = r"""
import { POE2_FARMING_STRATEGIES } from './dist/economy/strategies.js';
import { generateFarmingKit } from './dist/economy/farmingKit.js';
import { planCommanderDispatch } from './dist/economy/commanders.js';
import { DEFAULT_EX_PER_DIV } from './dist/economy/divineRate.js';

const pick = (id) => POE2_FARMING_STRATEGIES.find((s) => s.id === id);
const ritualKit = generateFarmingKit({ strategy: 'ritual' });
const breachKit = generateFarmingKit({ strategy: 'breach' });
const abyssHighKit = generateFarmingKit({ strategy: 'abyss_high' });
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
    biomes: ritualKit.biomes,
    tablet_notes: ritualKit.tablet_notes,
    waystone_regex: ritualKit.waystone_regex,
  },
  breachKit: {
    title: breachKit.title,
    master: breachKit.master,
    biomes: breachKit.biomes,
    tablet_notes: breachKit.tablet_notes,
    waystone_regex: breachKit.waystone_regex,
  },
  abyssHighKit: {
    title: abyssHighKit.title,
    master: abyssHighKit.master,
    waystone_regex: abyssHighKit.waystone_regex,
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
    extra_css = """
.build-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 16px;
  border-radius: 12px;
  border: 1px solid var(--gold-line);
  background: linear-gradient(90deg, rgba(214, 173, 96, 0.08), rgba(18, 20, 30, 0.92) 48%, rgba(90, 210, 197, 0.06));
}
.build-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 13px;
  font-weight: 600;
}
.build-sep { color: var(--gold); opacity: 0.6; }
.build-guards {
  display: flex;
  align-items: center;
  gap: 8px;
}
.upgrades-list {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 16px;
  flex: 1;
}
.upg-card {
  display: grid;
  grid-template-columns: 44px 1.6fr 210px 180px 170px;
  align-items: center;
  gap: 14px;
  padding: 23px 20px;
  transition: none;
}
.upg-rank {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  display: grid;
  place-items: center;
  font-family: var(--font-display);
  font-weight: 700;
  font-size: 16px;
  border: 1px solid var(--gold-line);
  background: var(--gold-soft);
  color: var(--gold-bright);
}
.upg-rank.r2 { color: var(--parchment); border-color: var(--hairline); background: rgba(255,255,255,0.04); }
.upg-rank.r3 { color: var(--teal); border-color: var(--teal-line); background: var(--teal-soft); }
.upg-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}
.upg-title {
  font-size: 15.5px;
  font-weight: 700;
  color: var(--parchment);
}
.upg-slot {
  font-family: var(--font-mono);
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: 6px;
  background: rgba(255,255,255,0.05);
  color: var(--stone);
  border: 1px solid var(--hairline);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}
.upg-detail {
  font-size: 12px;
  color: var(--stone);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.delta-box {
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.delta-nums {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-family: var(--font-mono);
}
.delta-dps {
  font-size: 16px;
  font-weight: 700;
  color: var(--safe);
}
.delta-ehp {
  font-size: 12px;
  color: var(--teal);
}
.bar-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(255,255,255,0.07);
  overflow: hidden;
}
.bar-fill {
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #2fb86f, var(--safe));
  box-shadow: 0 0 10px rgba(94, 230, 142, 0.35);
}
.cost-box {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.cost-div {
  font-family: var(--font-mono);
  font-size: 15.5px;
  font-weight: 700;
  color: var(--gold-bright);
}
.cost-eff {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--stone);
}
.trade-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 9px 13px;
  border-radius: 10px;
  border: 1px solid var(--gold-line-strong);
  background: linear-gradient(180deg, rgba(214, 173, 96, 0.16), rgba(214, 173, 96, 0.08));
  color: var(--gold-bright);
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}
.trade-btn.active {
  background: linear-gradient(180deg, rgba(242, 201, 119, 0.3), rgba(214, 173, 96, 0.18));
  box-shadow: 0 0 22px rgba(242, 201, 119, 0.34), inset 0 1px 0 rgba(255, 244, 210, 0.35);
  border-color: var(--gold-bright);
  color: #fff8e7;
}
.bundle-bar {
  display: grid;
  grid-template-columns: 1.25fr 1fr 1.15fr;
  align-items: center;
  gap: 14px;
  padding: 13px 18px;
  border-radius: 13px;
  border: 1px solid var(--safe-line);
  background: linear-gradient(90deg, rgba(34, 197, 94, 0.09), rgba(14, 16, 24, 0.96) 55%, rgba(214, 173, 96, 0.09));
}
.bundle-label {
  font-family: var(--font-mono);
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--stone);
  margin-bottom: 3px;
}
.bundle-val {
  font-family: var(--font-mono);
  font-size: 15px;
  font-weight: 700;
  color: var(--parchment);
}
.safety-row {
  display: flex;
  flex-wrap: nowrap;
  gap: 7px;
  justify-content: flex-end;
}
.res-chip {
  font-family: var(--font-mono);
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 8px;
  background: rgba(34, 197, 94, 0.1);
  border: 1px solid var(--safe-line);
  color: var(--safe);
  white-space: nowrap;
}
.cursor-svg {
  position: absolute;
  width: 24px;
  height: 24px;
  z-index: 20;
  pointer-events: none;
  filter: drop-shadow(0 3px 6px rgba(0,0,0,0.75));
}
.click-ring {
  position: absolute;
  width: 34px;
  height: 34px;
  border-radius: 999px;
  border: 2px solid var(--gold-bright);
  pointer-events: none;
  z-index: 19;
  opacity: 0;
  transform: translate(-50%, -50%) scale(0.4);
}
"""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>{COMMON_CSS}{extra_css}</style>
</head>
<body>
<div class="bg" id="root">
  <div class="corner tl"></div><div class="corner tr"></div>
  <div class="corner bl"></div><div class="corner br"></div>

  <div class="topbar">
    <div class="brand">
      {MARK_SVG}
      <span class="brand-name">EXILE-MCP</span>
      <span class="brand-sub">PoB2 LuaJIT Upgrade Roadmap &amp; Joint Trade Cart</span>
    </div>
    <div class="top-pills">
      <span class="pill teal"><span class="dot"></span>Conquerors 1.0.0c</span>
      <span class="pill gold">exile-mcp · poe2_pob_roadmap + poe2_trade_joint_cart</span>
    </div>
  </div>

  <div class="prompt-row">
    <div class="prompt-left">
      <div class="prompt-avatar">YOU</div>
      <div class="prompt-text"><span id="typed"></span><span class="cursor" id="caret"></span></div>
    </div>
    <div class="status-chip pill" id="statusChip"><span class="dot"></span><span id="statusTxt">Parsing PoB2 build...</span></div>
  </div>

  <div class="stage" id="stage">
    <div class="build-bar" id="buildBar">
      <div class="build-meta">
        <span class="gold-txt">Deadeye</span>
        <span class="build-sep">·</span>
        <span>lvl 95</span>
        <span class="build-sep">·</span>
        <span>Lightning Arrow</span>
        <span class="build-sep">·</span>
        <span class="teal-txt mono">100 div budget</span>
        <span class="build-sep">·</span>
        <span class="dim-txt" style="font-weight:500;">PoB2 LuaJIT · {ex_per_div} ex/div</span>
      </div>
      <div class="build-guards">
        <span class="pill safe">✓ Res/Spirit guarded</span>
        <span class="pill">4 slots simulated</span>
      </div>
    </div>

    <div class="upgrades-list">
      <div class="card upg-card gold-border" id="u1">
        <div class="upg-rank">#1</div>
        <div>
          <div class="upg-title-row">
            <span class="upg-title">Dualstring Bow Upgrade</span>
            <span class="upg-slot">Weapon</span>
            <span class="pill safe" style="font-size:10px;padding:2px 7px;">Best Raw DPS</span>
          </div>
          <div class="upg-detail">+2 Arrows · T1 flat lightning · 1.62 APS · +24% crit dmg · +0% res conflict</div>
        </div>
        <div class="delta-box">
          <div class="delta-nums">
            <span class="delta-dps">+24.8% DPS</span>
            <span class="delta-ehp">+1.4% EHP</span>
          </div>
          <div class="bar-track"><div class="bar-fill" id="bar1" style="width:0%"></div></div>
        </div>
        <div class="cost-box">
          <span class="cost-div">42 div</span>
          <span class="cost-eff">0.59% DPS / div · ilvl 82+</span>
        </div>
        <div class="trade-btn" id="btn1">Trade2 Search ↗</div>
      </div>

      <div class="card upg-card" id="u2">
        <div class="upg-rank r2">#2</div>
        <div>
          <div class="upg-title-row">
            <span class="upg-title">50% Quality Breach Ring</span>
            <span class="upg-slot">Ring 1</span>
            <span class="pill teal" style="font-size:10px;padding:2px 7px;">1.0 Quality Cap</span>
          </div>
          <div class="upg-detail">High flat lightning + cold · +34% Fire Res · +28% Light Res · +19 Dex</div>
        </div>
        <div class="delta-box">
          <div class="delta-nums">
            <span class="delta-dps">+11.4% DPS</span>
            <span class="delta-ehp">+3.8% EHP</span>
          </div>
          <div class="bar-track"><div class="bar-fill" id="bar2" style="width:0%;background:linear-gradient(90deg,#39a8a0,var(--teal));box-shadow:0 0 10px rgba(90,210,197,0.35);"></div></div>
        </div>
        <div class="cost-box">
          <span class="cost-div">34 div</span>
          <span class="cost-eff">0.34% DPS / div · Res cover</span>
        </div>
        <div class="trade-btn" id="btn2">Trade2 Search ↗</div>
      </div>

      <div class="card upg-card" id="u3">
        <div class="upg-rank r3">#3</div>
        <div>
          <div class="upg-title-row">
            <span class="upg-title">Jewel + Anoint Swap</span>
            <span class="upg-slot">Jewel / Amulet</span>
            <span class="pill gold" style="font-size:10px;padding:2px 7px;">Best Efficiency</span>
          </div>
          <div class="upg-detail">Emerald crit multi + proj dmg · Anoint Distilled swap · +12 Spirit preserved</div>
        </div>
        <div class="delta-box">
          <div class="delta-nums">
            <span class="delta-dps">+6.2% DPS</span>
            <span class="delta-ehp">+2.1% EHP</span>
          </div>
          <div class="bar-track"><div class="bar-fill" id="bar3" style="width:0%;background:linear-gradient(90deg,#b88c3f,var(--gold-bright));box-shadow:0 0 10px rgba(242,201,119,0.35);"></div></div>
        </div>
        <div class="cost-box">
          <span class="cost-div">8 div</span>
          <span class="cost-eff">0.78% DPS / div · Low risk</span>
        </div>
        <div class="trade-btn" id="btn3">Trade2 Search ↗</div>
      </div>
    </div>

    <div class="bundle-bar" id="bundleBar">
      <div>
        <div class="bundle-label">Joint Bundle · 3 Upgrades Selected</div>
        <div class="bundle-val"><span class="gold-txt">84 div</span> <span class="dim-txt" style="font-weight:400;">/ 100 div budget · 16 div left</span></div>
      </div>
      <div>
        <div class="bundle-label">Compounded PoB2 Delta</div>
        <div class="bundle-val"><span class="safe-txt" id="totalDps">+47.6% DPS</span> <span class="dim-txt">·</span> <span class="teal-txt">+7.5% EHP</span></div>
      </div>
      <div class="safety-row">
        <span class="res-chip">✓ Fire/Cold/Light capped</span>
        <span class="res-chip">✓ +12 Spirit headroom</span>
      </div>
    </div>
  </div>

  <div class="footer">
    <div class="footer-left">
      <span class="gold-txt">STEP <span id="stepNum">01</span>/03</span>
      <span id="stepLabel">Simulating candidate upgrades in PoB2 LuaJIT</span>
    </div>
    <div class="progress-wrap"><div class="progress-fill" id="progFill" style="width:0%"></div></div>
  </div>

  <div class="click-ring" id="clickRing"></div>
  <svg class="cursor-svg" id="pointer" viewBox="0 0 24 24" style="left:1180px;top:650px;opacity:0;">
    <path d="M4 2 L20 11 L12.5 13 L9.5 21 Z" fill="#f3ecdd" stroke="#07070b" stroke-width="1.6" stroke-linejoin="round"/>
  </svg>
</div>

<script>
{HELPER_JS}
const PROMPT = "What's my next big upgrade for damage under 100 div?";
const TOTAL = {DURATION_SEC};

window.__setTime = function(t) {{
  const root = document.getElementById('stage');
  root.style.opacity = loopEnvelope(t, TOTAL).toFixed(3);

  // Typing (starts immediately at 35% visible so frame 0 looks rich)
  const tp = clamp((t + 0.35) / 1.25, 0.25, 1);
  const chars = Math.floor(tp * PROMPT.length);
  document.getElementById('typed').textContent = PROMPT.slice(0, chars);
  const blink = (Math.floor(t * 2.5) % 2 === 0) && t < 5.0;
  document.getElementById('caret').style.opacity = blink ? '1' : '0';

  // Status chip
  const chip = document.getElementById('statusChip');
  const stxt = document.getElementById('statusTxt');
  if (t < 1.3) {{
    chip.className = 'status-chip pill gold';
    stxt.textContent = 'Running PoB2 LuaJIT...';
    document.getElementById('stepNum').textContent = '01';
    document.getElementById('stepLabel').textContent = 'Simulating candidate upgrades in PoB2 LuaJIT';
  }} else if (t < 4.4) {{
    chip.className = 'status-chip pill teal';
    stxt.textContent = 'Checking res & Spirit caps';
    document.getElementById('stepNum').textContent = '02';
    document.getElementById('stepLabel').textContent = 'Solving 100 div joint cart with resistance & Spirit guards';
  }} else {{
    chip.className = 'status-chip pill safe';
    stxt.textContent = '3 safe upgrades · 84 div';
    document.getElementById('stepNum').textContent = '03';
    document.getElementById('stepLabel').textContent = 'Ready · Direct Trade2 search links attached';
  }}

  enterStyle(document.getElementById('buildBar'), prog(t, 0.55, 0.5), 10);
  enterStyle(document.getElementById('u1'), prog(t, 1.15, 0.55), 18);
  enterStyle(document.getElementById('u2'), prog(t, 1.55, 0.55), 18);
  enterStyle(document.getElementById('u3'), prog(t, 1.95, 0.55), 18);
  enterStyle(document.getElementById('bundleBar'), prog(t, 2.55, 0.55), 14);

  // DPS bar animations
  document.getElementById('bar1').style.width = (easeOut(prog(t, 1.35, 0.9)) * 100).toFixed(1) + '%';
  document.getElementById('bar2').style.width = (easeOut(prog(t, 1.75, 0.85)) * 46).toFixed(1) + '%';
  document.getElementById('bar3').style.width = (easeOut(prog(t, 2.15, 0.85)) * 25).toFixed(1) + '%';

  // Count-up total DPS
  const dp = easeOut(prog(t, 2.65, 0.9));
  document.getElementById('totalDps').textContent = '+' + (47.6 * dp).toFixed(1) + '% DPS';

  // Pointer glides onto #1 Trade2 Search button around t=4.2 -> 5.05
  const ptr = document.getElementById('pointer');
  const ring = document.getElementById('clickRing');
  const btn1 = document.getElementById('btn1');
  if (t >= 4.2 && t <= 7.8) {{
    const moveP = easeOut(prog(t, 4.2, 0.85));
    const x = 1170 + (1146 - 1170) * moveP;
    const y = 470 + (266 - 470) * moveP;
    const fadeOut = t > 7.2 ? clamp(1 - (t - 7.2) / 0.6, 0, 1) : 1;
    ptr.style.opacity = (easeOut(prog(t, 4.2, 0.3)) * fadeOut).toFixed(3);
    ptr.style.left = x.toFixed(1) + 'px';
    ptr.style.top = y.toFixed(1) + 'px';
  }} else {{
    ptr.style.opacity = '0';
  }}

  // Click ring + button highlight on #1
  if (t >= 5.1) {{
    btn1.classList.add('active');
  }} else {{
    btn1.classList.remove('active');
  }}
  if (t >= 5.05 && t <= 5.85) {{
    const rp = prog(t, 5.05, 0.75);
    ring.style.left = '1146px';
    ring.style.top = '266px';
    ring.style.opacity = (1 - rp).toFixed(3);
    ring.style.transform = `translate(-50%, -50%) scale(${{(0.4 + rp * 1.45).toFixed(2)}})`;
  }} else {{
    ring.style.opacity = '0';
  }}

  document.getElementById('progFill').style.width = ((t / TOTAL) * 100).toFixed(1) + '%';
}};
window.__setTime(0);
</script>
</body>
</html>"""


def build_demo2_html(ex_per_div: int) -> str:
    """Demo 2: Price this item for me (Ctrl+C Twilight Tiara + live Trade2 comps receipt)."""
    median_ex = f"{round(5.5 * ex_per_div):,}"
    extra_css = """
.price-grid {
  display: grid;
  grid-template-columns: 390px 1fr;
  gap: 16px;
  flex: 1;
  min-height: 0;
}
/* PoE2 authentic item tooltip */
.poe-item {
  display: flex;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
  border: 1px solid rgba(214, 173, 96, 0.5);
  background: linear-gradient(180deg, #100e10 0%, #09090d 100%);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65), inset 0 0 0 1px rgba(242, 201, 119, 0.14);
}
.poe-hdr {
  padding: 13px 16px 11px;
  text-align: center;
  border-bottom: 1px solid rgba(214, 173, 96, 0.42);
  background:
    radial-gradient(ellipse 90% 100% at 50% 0%, rgba(214, 173, 96, 0.24), transparent 72%),
    linear-gradient(180deg, #2a2113, #17130d);
}
.poe-rarity-bar {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--gold-bright);
  opacity: 0.9;
  margin-bottom: 4px;
}
.poe-name {
  font-family: var(--font-display);
  font-size: 20px;
  font-weight: 700;
  color: #ffe39a;
  letter-spacing: 0.04em;
  line-height: 1.2;
}
.poe-base {
  font-family: var(--font-display);
  font-size: 14px;
  color: var(--gold);
  margin-top: 2px;
}
.poe-body {
  padding: 14px 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  text-align: center;
  flex: 1;
}
.poe-sep {
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(214, 173, 96, 0.35), transparent);
  margin: 2px 10px;
}
.poe-stat {
  font-size: 13.5px;
  color: var(--stone);
}
.poe-stat b { color: #8ab4f8; font-weight: 600; }
.poe-mod {
  font-size: 14px;
  color: #8ab4f8;
  font-weight: 500;
  line-height: 1.38;
}
.poe-mod.key-hi {
  color: #b4d0ff;
}
.poe-paste-bar {
  margin-top: auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
  background: rgba(255, 255, 255, 0.03);
  border-top: 1px solid var(--hairline);
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--stone);
}
.kbd {
  display: inline-block;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid var(--gold-line-strong);
  background: var(--gold-soft);
  color: var(--gold-bright);
  font-weight: 700;
  font-size: 10.5px;
}

/* Right receipt panel */
.receipt {
  padding: 16px 20px;
  display: flex;
  flex-direction: column;
  gap: 13px;
}
.receipt-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.rec-kicker {
  display: flex;
  align-items: center;
  gap: 8px;
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--safe);
  margin-bottom: 4px;
}
.rec-range {
  font-family: var(--font-display);
  font-size: 31px;
  font-weight: 700;
  color: var(--gold-bright);
  letter-spacing: 0.02em;
  line-height: 1.1;
}
.rec-sub {
  margin-top: 4px;
  font-family: var(--font-mono);
  font-size: 12.5px;
  color: var(--parchment-dim);
}
.dedupe-note {
  text-align: right;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--stone);
  line-height: 1.5;
}
/* IQR Range visualization */
.iqr-box {
  padding: 13px 16px 12px;
  border-radius: 10px;
  border: 1px solid var(--hairline);
  background: rgba(255, 255, 255, 0.025);
}
.iqr-track {
  position: relative;
  height: 12px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.07);
  margin: 12px 0 6px;
}
.iqr-band {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 15.1%;
  width: 51.9%;
  border-radius: 999px;
  background: linear-gradient(90deg, rgba(94, 230, 142, 0.45), rgba(242, 201, 119, 0.72), rgba(94, 230, 142, 0.45));
  border: 1px solid rgba(242, 201, 119, 0.65);
  box-shadow: 0 0 14px rgba(242, 201, 119, 0.25);
}
.iqr-pin {
  position: absolute;
  top: -5px;
  width: 4px;
  height: 22px;
  border-radius: 2px;
  background: #fff8e7;
  box-shadow: 0 0 10px rgba(242, 201, 119, 0.95);
  left: 24.5%;
  transform: translateX(-50%);
}
.iqr-labels {
  position: relative;
  height: 16px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--stone);
}
.iqr-lbl {
  position: absolute;
  top: 0;
  white-space: nowrap;
}
/* Comp rows */
.comps-hdr {
  display: grid;
  grid-template-columns: 95px 1fr 90px 80px;
  padding: 0 14px 6px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: var(--stone-dim);
}
.comps-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.comp-row {
  display: grid;
  grid-template-columns: 95px 1fr 90px 80px;
  align-items: center;
  padding: 13px 14px;
  border-radius: 10px;
  border: 1px solid var(--hairline);
  background: rgba(255, 255, 255, 0.025);
  font-family: var(--font-mono);
  font-size: 12.5px;
}
.comp-row.median {
  border-color: var(--gold-line-strong);
  background: linear-gradient(90deg, rgba(214, 173, 96, 0.14), rgba(255, 255, 255, 0.03));
  box-shadow: 0 0 18px rgba(214, 173, 96, 0.15);
}
.comp-price {
  font-weight: 700;
  font-size: 14px;
  color: var(--gold-bright);
}
.comp-rolls {
  font-family: var(--font-body);
  font-size: 12.5px;
  color: var(--parchment-dim);
}
.comp-tag {
  font-size: 10.5px;
  text-align: center;
  padding: 2px 7px;
  border-radius: 6px;
}
.comp-age {
  text-align: right;
  font-size: 11.5px;
  color: var(--stone);
}
.drivers-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: nowrap;
}
.driver-label {
  font-family: var(--font-mono);
  font-size: 10.5px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--stone);
  margin-right: 2px;
}
.honest-note {
  margin-top: auto;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 9px;
  border: 1px solid var(--teal-line);
  background: rgba(90, 210, 197, 0.07);
  font-size: 12px;
  color: var(--parchment-dim);
}
"""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>{COMMON_CSS}{extra_css}</style>
</head>
<body>
<div class="bg">
  <div class="corner tl"></div><div class="corner tr"></div>
  <div class="corner bl"></div><div class="corner br"></div>

  <div class="topbar">
    <div class="brand">
      {MARK_SVG}
      <span class="brand-name">EXILE-MCP</span>
      <span class="brand-sub">ExileMCP Overlay · Live Trade2 Comp Appraisal</span>
    </div>
    <div class="top-pills">
      <span class="pill teal"><span class="dot"></span>Conquerors 1.0.0c</span>
      <span class="pill gold">exile-mcp · poe2_price_item</span>
    </div>
  </div>

  <div class="prompt-row">
    <div class="prompt-left">
      <div class="prompt-avatar">YOU</div>
      <div class="prompt-text"><span id="typed"></span><span class="cursor" id="caret"></span></div>
    </div>
    <div class="status-chip pill" id="statusChip"><span class="dot"></span><span id="statusTxt">Awaiting item paste...</span></div>
  </div>

  <div class="stage" id="stage">
    <div class="price-grid">
      <!-- Left: PoE2 Rare Item Tooltip -->
      <div class="card poe-item" id="itemCard">
        <div class="poe-hdr">
          <div class="poe-rarity-bar">✦ Rare Helmet · Conquerors 1.0.0c</div>
          <div class="poe-name">Entropy Veil</div>
          <div class="poe-base">Twilight Tiara</div>
        </div>
        <div class="poe-body">
          <div class="poe-stat">Quality: <b>+20%</b> · Sockets: <b>2</b></div>
          <div class="poe-stat">Energy Shield: <b style="color:#b4d0ff;">512</b></div>
          <div class="poe-stat">Requires Level <b>78</b>, <b>148</b> Int</div>
          <div class="poe-sep"></div>
          <div class="poe-stat">Item Level: <b style="color:#f3ecdd;">82</b></div>
          <div class="poe-sep"></div>
          <div class="poe-mod key-hi">+84 to maximum Energy Shield</div>
          <div class="poe-mod key-hi">98% increased Energy Shield</div>
          <div class="poe-mod key-hi">+41% to Fire Resistance</div>
          <div class="poe-mod key-hi">+37% to Cold Resistance</div>
          <div class="poe-mod">+29% to Lightning Resistance</div>
          <div class="poe-mod">+28 to Intelligence</div>
          <div class="poe-sep"></div>
          <div class="poe-stat" style="font-family:var(--font-mono);font-size:11px;color:var(--teal);">✓ Clean uncorrupted · 6/6 mods parsed</div>
        </div>
        <div class="poe-paste-bar">
          <span>Captured from clipboard</span>
          <span><span class="kbd">Ctrl</span> + <span class="kbd">C</span></span>
        </div>
      </div>

      <!-- Right: Live Trade2 Receipt -->
      <div class="card receipt gold-border" id="receiptCard">
        <div class="receipt-top">
          <div>
            <div class="rec-kicker"><span class="dot"></span>Live Trade2 Comps · <span class="pill safe" style="font-size:10px;padding:2px 7px;">live_verified</span></div>
            <div class="rec-range" id="rangeVal">5.0 – 7.75 div</div>
            <div class="rec-sub">median <span class="gold-txt" style="font-weight:700;">5.5 div</span> <span class="dim-txt">(≈ {median_ex} ex at {ex_per_div} ex/div)</span></div>
          </div>
          <div class="dedupe-note">
            <div style="color:var(--parchment);font-weight:600;">Seller-deduped IQR</div>
            <div>12 raw → 9 unique sellers</div>
            <div class="teal-txt">Conquerors of Wraeclast</div>
          </div>
        </div>

        <div class="iqr-box" id="iqrBox">
          <div class="iqr-labels">
            <span class="iqr-lbl" style="left:0;">4.2 min</span>
            <span class="iqr-lbl gold-txt" style="left:15.1%;transform:translateX(-50%);">P25 5.0</span>
            <span class="iqr-lbl" style="left:24.5%;transform:translateX(-2%);color:#fff8e7;font-weight:700;">Median 5.5 div</span>
            <span class="iqr-lbl gold-txt" style="left:67.0%;transform:translateX(-50%);">P75 7.75 div</span>
            <span class="iqr-lbl" style="right:0;">9.5 max</span>
          </div>
          <div class="iqr-track">
            <div class="iqr-band" id="iqrBand" style="width:0%;opacity:0;"></div>
            <div class="iqr-pin" id="iqrPin" style="opacity:0;"></div>
          </div>
        </div>

        <div>
          <div class="comps-hdr">
            <span>Price</span>
            <span>Matched Comp Rolls</span>
            <span style="text-align:center;">Match</span>
            <span style="text-align:right;">Listed</span>
          </div>
          <div class="comps-list">
            <div class="comp-row" id="c1">
              <span class="comp-price">5.0 div</span>
              <span class="comp-rolls">ES 498 · 108% ele res · +24 Int · ilvl 82</span>
              <span class="comp-tag pill" style="color:var(--parchment-dim);">P25 Floor</span>
              <span class="comp-age">14m ago</span>
            </div>
            <div class="comp-row" id="c2">
              <span class="comp-price">5.5 div</span>
              <span class="comp-rolls">ES 516 · 102% ele res · +31 Int · ilvl 82</span>
              <span class="comp-tag pill gold" id="medTag">Median</span>
              <span class="comp-age">1h ago</span>
            </div>
            <div class="comp-row" id="c3">
              <span class="comp-price">7.75 div</span>
              <span class="comp-rolls">ES 544 · 114% ele res · +26 Int · ilvl 83</span>
              <span class="comp-tag pill teal">P75 High</span>
              <span class="comp-age">3h ago</span>
            </div>
          </div>
        </div>

        <div class="drivers-row" id="driversRow">
          <span class="driver-label">Value drivers:</span>
          <span class="pill gold">512 ES · T1/T2 rolls</span>
          <span class="pill safe">107% total ele res</span>
          <span class="pill teal">+28 Int · ilvl 82</span>
        </div>

        <div class="honest-note" id="honestNote">
          <span class="teal-txt" style="font-size:14px;">◈</span>
          <span>Zero fake prices — if comps are empty, shows a direct Trade2 link instead of guessing.</span>
        </div>
      </div>
    </div>
  </div>

  <div class="footer">
    <div class="footer-left">
      <span class="gold-txt">STEP <span id="stepNum">01</span>/03</span>
      <span id="stepLabel">Parsing Ctrl+C item text into Trade2 stat filters</span>
    </div>
    <div class="progress-wrap"><div class="progress-fill" id="progFill" style="width:0%"></div></div>
  </div>
</div>

<script>
{HELPER_JS}
const PROMPT = "Price this item for me";
const TOTAL = {DURATION_SEC};

window.__setTime = function(t) {{
  const stage = document.getElementById('stage');
  stage.style.opacity = loopEnvelope(t, TOTAL).toFixed(3);

  const tp = clamp((t + 0.3) / 0.85, 0.35, 1);
  document.getElementById('typed').textContent = PROMPT.slice(0, Math.floor(tp * PROMPT.length));
  document.getElementById('caret').style.opacity = ((Math.floor(t * 2.5) % 2 === 0) && t < 3.0) ? '1' : '0';

  const chip = document.getElementById('statusChip');
  const stxt = document.getElementById('statusTxt');
  if (t < 1.2) {{
    chip.className = 'status-chip pill gold';
    stxt.textContent = 'Parsing Twilight Tiara...';
    document.getElementById('stepNum').textContent = '01';
    document.getElementById('stepLabel').textContent = 'Parsing Ctrl+C item text into Trade2 stat filters';
  }} else if (t < 3.0) {{
    chip.className = 'status-chip pill teal';
    stxt.textContent = 'Deduping Trade2 sellers...';
    document.getElementById('stepNum').textContent = '02';
    document.getElementById('stepLabel').textContent = 'Querying live Trade2 comps & computing seller-deduped IQR';
  }} else {{
    chip.className = 'status-chip pill safe';
    stxt.textContent = 'live_verified · 9 unique sellers';
    document.getElementById('stepNum').textContent = '03';
    document.getElementById('stepLabel').textContent = 'Receipt ready · Median 5.5 div (5.0 – 7.75 div IQR)';
  }}

  // Item card slides in fast (already crisp at frame 0)
  const ip = easeOut(clamp((t + 0.35) / 0.65, 0.55, 1));
  const ic = document.getElementById('itemCard');
  ic.style.opacity = ip.toFixed(3);
  ic.style.transform = `translateX(${{((1 - ip) * -18).toFixed(2)}}px)`;

  enterStyle(document.getElementById('receiptCard'), prog(t, 0.7, 0.55), 14);
  enterStyle(document.getElementById('iqrBox'), prog(t, 1.35, 0.45), 8);

  const bp = easeOut(prog(t, 1.55, 0.85));
  const band = document.getElementById('iqrBand');
  band.style.opacity = bp.toFixed(3);
  band.style.width = (bp * 51.9).toFixed(1) + '%';

  const pin = document.getElementById('iqrPin');
  pin.style.opacity = easeOut(prog(t, 2.05, 0.35)).toFixed(3);

  enterStyle(document.getElementById('c1'), prog(t, 2.1, 0.45), 12);
  enterStyle(document.getElementById('c2'), prog(t, 2.45, 0.45), 12);
  enterStyle(document.getElementById('c3'), prog(t, 2.8, 0.45), 12);

  // Highlight median row after reveal
  const c2 = document.getElementById('c2');
  if (t >= 4.2) {{
    c2.classList.add('median');
  }} else {{
    c2.classList.remove('median');
  }}

  enterStyle(document.getElementById('driversRow'), prog(t, 3.25, 0.45), 8);
  enterStyle(document.getElementById('honestNote'), prog(t, 3.65, 0.45), 8);

  document.getElementById('progFill').style.width = ((t / TOTAL) * 100).toFixed(1) + '%';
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
    cmd_div = round(cmd["expectedOfflineProfitEx"] / ex_per_div, 2)
    success_pct = round(cmd["estimatedSuccessRate"] * 100)
    regex_str = r_kit["waystone_regex"]
    # HTML-escape regex
    regex_html = regex_str.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    extra_css = """
.strat-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
  flex: 1;
}
.strat-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 20px 18px;
}
.strat-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.strat-rank {
  font-family: var(--font-display);
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.06em;
  color: var(--gold-bright);
}
.strat-rate {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--safe-line);
  background: var(--safe-soft);
  color: var(--safe);
  white-space: nowrap;
}
.strat-name {
  font-family: var(--font-display);
  font-size: 17px;
  font-weight: 700;
  color: var(--parchment);
  line-height: 1.3;
  min-height: 46px;
}
.roi-track {
  width: 100%;
  height: 7px;
  border-radius: 999px;
  background: rgba(255,255,255,0.07);
  overflow: hidden;
}
.roi-fill {
  height: 100%;
  border-radius: 999px;
}
.strat-meta {
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--stone);
}
.meta-tag {
  padding: 3px 8px;
  border-radius: 6px;
  border: 1px solid var(--hairline);
  background: rgba(255,255,255,0.035);
  white-space: nowrap;
}
.strat-bullets {
  display: flex;
  flex-direction: column;
  gap: 9px;
  font-size: 13px;
  color: var(--parchment-dim);
  line-height: 1.45;
  margin-top: 2px;
}
.strat-bullets span strong {
  color: var(--gold-bright);
  font-weight: 600;
}
.patch-strip {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 16px;
  border-radius: 10px;
  border: 1px solid var(--gold-line);
  background: linear-gradient(90deg, rgba(214, 173, 96, 0.08), rgba(18, 20, 30, 0.9), rgba(90, 210, 197, 0.07));
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--parchment-dim);
}
/* Bottom drawer: Regex Preset + Commander ROI */
.bottom-split {
  display: grid;
  grid-template-columns: 1.05fr 1.15fr;
  gap: 14px;
}
.drawer {
  padding: 15px 18px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.drawer-hdr {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.drawer-title {
  font-family: var(--font-mono);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--gold-bright);
  display: flex;
  align-items: center;
  gap: 7px;
}
.regex-box {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid var(--gold-line);
  background: rgba(7, 7, 11, 0.72);
}
.regex-code {
  font-family: var(--font-mono);
  font-size: 13px;
  color: var(--teal);
  letter-spacing: 0.01em;
}
.copy-btn {
  padding: 5px 11px;
  border-radius: 8px;
  border: 1px solid var(--gold-line-strong);
  background: var(--gold-soft);
  color: var(--gold-bright);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
}
.copy-btn.copied {
  border-color: var(--safe-line);
  background: var(--safe-soft);
  color: var(--safe);
  box-shadow: 0 0 16px rgba(94, 230, 142, 0.25);
}
.cmd-kpis {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.kpi {
  padding: 7px 10px;
  border-radius: 9px;
  border: 1px solid var(--hairline);
  background: rgba(255,255,255,0.025);
}
.kpi-l {
  font-family: var(--font-mono);
  font-size: 9.5px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--stone);
}
.kpi-v {
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 700;
  margin-top: 2px;
}
.note-line {
  font-size: 11.5px;
  color: var(--stone);
  line-height: 1.35;
}
"""
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>{COMMON_CSS}{extra_css}</style>
</head>
<body>
<div class="bg">
  <div class="corner tl"></div><div class="corner tr"></div>
  <div class="corner bl"></div><div class="corner br"></div>

  <div class="topbar">
    <div class="brand">
      {MARK_SVG}
      <span class="brand-name">EXILE-MCP</span>
      <span class="brand-sub">Conquerors of Wraeclast 1.0.0c Farming &amp; Commander Kit</span>
    </div>
    <div class="top-pills">
      <span class="pill teal"><span class="dot"></span>Conquerors 1.0.0c</span>
      <span class="pill gold">exile-mcp · poe2_farming_strategy + poe2_farming_kit</span>
    </div>
  </div>

  <div class="prompt-row">
    <div class="prompt-left">
      <div class="prompt-avatar">YOU</div>
      <div class="prompt-text"><span id="typed"></span><span class="cursor" id="caret"></span></div>
    </div>
    <div class="status-chip pill" id="statusChip"><span class="dot"></span><span id="statusTxt">Ranking 1.0.0c strats...</span></div>
  </div>

  <div class="stage" id="stage">
    <div class="strat-grid">
      <div class="card strat-card gold-border" id="s1">
        <div class="strat-top">
          <span class="strat-rank">#1 · HIGH BUDGET</span>
          <span class="strat-rate">{s1["estDivPerHour"]}</span>
        </div>
        <div class="strat-name">Conquerors Fortress Siege &amp; Pinnacle Boss Rush</div>
        <div class="roi-track"><div class="roi-fill" id="r1" style="width:0%;background:linear-gradient(90deg,var(--gold),var(--gold-bright));"></div></div>
        <div class="strat-meta">
          <span class="meta-tag">{s1["atlasPointsNeeded"]} Core Atlas pts</span>
          <span class="meta-tag">3-Faction Sieges</span>
        </div>
        <div class="strat-bullets">
          <span>• <strong>Tablets:</strong> Expedition (Verisium Alloys added in 1.0.0c)</span>
          <span>• <strong>Boss Frags:</strong> Roll Waystone-chance on Waystones, <em>not</em> Tablets</span>
          <span>• <strong>Loot:</strong> Castle Treasury reforging + Origin Cradle/Spark</span>
        </div>
      </div>

      <div class="card strat-card" id="s2">
        <div class="strat-top">
          <span class="strat-rank" style="color:var(--teal);">#2 · MID BUDGET</span>
          <span class="strat-rate">{s2["estDivPerHour"]}</span>
        </div>
        <div class="strat-name">Ritual Omen &amp; Audience with the King</div>
        <div class="roi-track"><div class="roi-fill" id="r2" style="width:0%;background:linear-gradient(90deg,#2d9e95,var(--teal));"></div></div>
        <div class="strat-meta">
          <span class="meta-tag">{s2["atlasPointsNeeded"]} Core Atlas pts</span>
          <span class="meta-tag">Master: {r_kit["master"]}</span>
        </div>
        <div class="strat-bullets">
          <span>• <strong>Tablets:</strong> Ritual Omens chance + reduced defer Tribute</span>
          <span>• <strong>Bonus:</strong> Stack free reroll chance on Cleansed / Cities</span>
          <span>• <strong>Jackpots:</strong> Omen of Whittling &amp; Audience with the King</span>
        </div>
      </div>

      <div class="card strat-card" id="s3">
        <div class="strat-top">
          <span class="strat-rank" style="color:var(--parchment-dim);">#3 · MID BUDGET</span>
          <span class="strat-rate">{s3["estDivPerHour"]}</span>
        </div>
        <div class="strat-name">Breach + Delirium High Pack-Size T15/T16</div>
        <div class="roi-track"><div class="roi-fill" id="r3" style="width:0%;background:linear-gradient(90deg,#30a866,var(--safe));"></div></div>
        <div class="strat-meta">
          <span class="meta-tag">{s3["atlasPointsNeeded"]} Core Atlas pts</span>
          <span class="meta-tag">Master: Doryani</span>
        </div>
        <div class="strat-bullets">
          <span>• <strong>Tablets:</strong> Breach Pack Size + additional Breaches</span>
          <span>• <strong>Patch 1.0:</strong> Simulacrum Splinters drop mid-encounter</span>
          <span>• <strong>Exits:</strong> Breach Rings, raw div &amp; Liquid Emotions</span>
        </div>
      </div>
    </div>

    <div class="patch-strip" id="patchStrip">
      <span><span class="gold-txt">1.0.0c LIVE</span> · 75 Core Atlas pts</span>
      <span class="safe-txt">✓ Expedition Tablets → Verisium Alloys</span>
      <span class="teal-txt">✓ Troop Gold costs halved</span>
      <span><span class="gold-txt">Note:</span> Boss Frags scale on Waystones only</span>
    </div>

    <div class="bottom-split">
      <div class="card drawer" id="kitDrawer">
        <div class="drawer-hdr">
          <div class="drawer-title">◈ Waystone Regex Preset · {r_kit["master"]} / Ritual &amp; Abyss</div>
          <span class="pill" style="font-size:10px;padding:2px 7px;">Exclude hazards</span>
        </div>
        <div class="regex-box">
          <code class="regex-code">{regex_html}</code>
          <span class="copy-btn" id="copyBtn">Copy Regex</span>
        </div>
        <div class="note-line">
          Excludes <span class="muted-txt">temp chains</span>, <span class="muted-txt">enfeeble</span>, &amp; <span class="muted-txt">monster ailment threshold</span> · targets corrupted T16 Waystones.
        </div>
      </div>

      <div class="card drawer" id="cmdDrawer" style="border-color:var(--teal-line);">
        <div class="drawer-hdr">
          <div class="drawer-title" style="color:var(--teal);">◈ Offline NPC Commander ROI (1.0.0c)</div>
          <span class="pill safe" style="font-size:10px;padding:2px 7px;">{cmd["recommendation"]}</span>
        </div>
        <div class="cmd-kpis">
          <div class="kpi">
            <div class="kpi-l">Net / Map</div>
            <div class="kpi-v safe-txt">+{cmd["expectedNetProfitExPerMap"]} ex</div>
          </div>
          <div class="kpi">
            <div class="kpi-l">8h Offline (3x)</div>
            <div class="kpi-v gold-txt">+{cmd["expectedOfflineProfitEx"]} ex</div>
          </div>
          <div class="kpi">
            <div class="kpi-l">Success · Maps</div>
            <div class="kpi-v teal-txt">{success_pct}% · {cmd["totalMapsQueued"]}</div>
          </div>
        </div>
        <div class="note-line">
          T15 5-mod · 2x Tablets · Veteran (+50%) troops (~{cmd_div} div / 8h) · provisional heuristic.
        </div>
      </div>
    </div>
  </div>

  <div class="footer">
    <div class="footer-left">
      <span class="gold-txt">STEP <span id="stepNum">01</span>/03</span>
      <span id="stepLabel">Pulling Conquerors 1.0.0c strategy rankings</span>
    </div>
    <div class="progress-wrap"><div class="progress-fill" id="progFill" style="width:0%"></div></div>
  </div>
</div>

<script>
{HELPER_JS}
const PROMPT = "What's the most lucrative farming strats out right now?";
const TOTAL = {DURATION_SEC};

window.__setTime = function(t) {{
  const stage = document.getElementById('stage');
  stage.style.opacity = loopEnvelope(t, TOTAL).toFixed(3);

  const tp = clamp((t + 0.35) / 1.2, 0.25, 1);
  document.getElementById('typed').textContent = PROMPT.slice(0, Math.floor(tp * PROMPT.length));
  document.getElementById('caret').style.opacity = ((Math.floor(t * 2.5) % 2 === 0) && t < 4.5) ? '1' : '0';

  const chip = document.getElementById('statusChip');
  const stxt = document.getElementById('statusTxt');
  if (t < 1.25) {{
    chip.className = 'status-chip pill gold';
    stxt.textContent = 'Ranking 1.0.0c strats...';
    document.getElementById('stepNum').textContent = '01';
    document.getElementById('stepLabel').textContent = 'Pulling Conquerors 1.0.0c strategy rankings';
  }} else if (t < 3.6) {{
    chip.className = 'status-chip pill teal';
    stxt.textContent = 'Building kits & regex...';
    document.getElementById('stepNum').textContent = '02';
    document.getElementById('stepLabel').textContent = 'Attaching Ritual/Breach tablets, Waystone regex & Commander ROI';
  }} else {{
    chip.className = 'status-chip pill safe';
    stxt.textContent = 'Top 3 strats · 5–16 div/hr';
    document.getElementById('stepNum').textContent = '03';
    document.getElementById('stepLabel').textContent = 'Ready · Regex preset copied & offline Commanders dispatched';
  }}

  enterStyle(document.getElementById('s1'), prog(t, 0.75, 0.55), 16);
  enterStyle(document.getElementById('s2'), prog(t, 1.15, 0.55), 16);
  enterStyle(document.getElementById('s3'), prog(t, 1.55, 0.55), 16);

  document.getElementById('r1').style.width = (easeOut(prog(t, 1.0, 0.9)) * 100).toFixed(1) + '%';
  document.getElementById('r2').style.width = (easeOut(prog(t, 1.4, 0.9)) * 71).toFixed(1) + '%';
  document.getElementById('r3').style.width = (easeOut(prog(t, 1.8, 0.9)) * 56).toFixed(1) + '%';

  enterStyle(document.getElementById('patchStrip'), prog(t, 2.0, 0.45), 10);
  enterStyle(document.getElementById('kitDrawer'), prog(t, 2.25, 0.55), 14);
  enterStyle(document.getElementById('cmdDrawer'), prog(t, 2.65, 0.55), 14);

  const cbtn = document.getElementById('copyBtn');
  if (t >= 4.75) {{
    cbtn.classList.add('copied');
    cbtn.textContent = 'Copied! ✓';
  }} else {{
    cbtn.classList.remove('copied');
    cbtn.textContent = 'Copy Regex';
  }}

  document.getElementById('progFill').style.width = ((t / TOTAL) * 100).toFixed(1) + '%';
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
    # Try high-quality settings first; step down smoothly if > 1.5 MB.
    attempts = [
        (12, 160),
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
    raise RuntimeError(f"Could not compress {out_gif.name} under 1.5 MB")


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

        for i in range(TOTAL_FRAMES):
            t = i / FPS
            page.evaluate(f"window.__setTime({t:.6f})")
            frame_path = tmp_dir / f"frame_{i:04d}.png"
            page.screenshot(path=str(frame_path), type="png")
            if preview_dir is not None and i == int(6.5 * FPS):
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
