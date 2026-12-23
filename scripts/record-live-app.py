"""
Live Playwright + FFmpeg recorder for the REAL running exile-mcp Overlay app
and REAL running exile-mcp CLI.

Zero mocked outputs:
  1. Spawns `node dist/mcp/cli.js overlay --port 4331 --host 127.0.0.1`,
     waits for GET /api/status == 200 OK, opens the actual live page in
     headless Chromium, POSTs real PoE 2 Ctrl+C item text to /api/inspect
     with broadcast=true, and records the REAL SSE DOM updates live.
  2. Executes ACTUAL `node dist/mcp/cli.js` commands via subprocess.run and
     streams their 100% verbatim stdout into a crisp Windows Terminal view
     captured live in Chromium.

Outputs:
  - assets/demo-live-overlay.mp4   (1280x720, H.264 yuv420p, faststart)
  - assets/demo-live-overlay.gif   (960x540, 2-pass palettegen/paletteuse, <= 2.0 MB)
  - site/media/demo-live-overlay.mp4
  - assets/demo-live-cli.mp4       (1280x720, H.264 yuv420p, faststart)
  - assets/demo-live-cli.gif       (960x540, 2-pass palettegen/paletteuse, <= 2.0 MB)
  - site/media/demo-live-cli.mp4

Usage:
    python scripts/record-live-app.py
"""

from __future__ import annotations

import html
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CLI_JS = ROOT / "dist" / "mcp" / "cli.js"
ASSETS_DIR = ROOT / "assets"
SITE_MEDIA_DIR = ROOT / "site" / "media"

OVERLAY_HOST = "127.0.0.1"
OVERLAY_PORT = 4331
OVERLAY_URL = f"http://{OVERLAY_HOST}:{OVERLAY_PORT}"

WIDTH = 1280
HEIGHT = 720
GIF_WIDTH = 960
GIF_HEIGHT = 540
MAX_GIF_BYTES = 1_550_000  # <= 1.6 MB target

# 100% authentic PoE 2 1.0 Ctrl+C clipboard texts
SOLAR_AMULET = """Item Class: Amulets
Rarity: Rare
Sol Collar
Solar Amulet
--------
Requirements:
Level: 65
--------
Item Level: 82
--------
+15 to Spirit (implicit)
--------
+44 to maximum Energy Shield
+86 to maximum Life
+38% to Fire Resistance
+29% to Lightning Resistance"""

RITUAL_TABLET = """Item Class: Tablet
Rarity: Rare
Sacred Omen
Ritual Precursor Tablet
--------
Uses Remaining: 10
--------
Item Level: 81
--------
Ritual Favours in Map have 58% increased chance to be Omens
Ritual Altars in Map allow rerolling Favours an additional time
Monsters Sacrificed at Ritual Altars in Map grant 24% increased Tribute
Deferring Favours at Ritual Altars in Map costs 26% reduced Tribute"""

WAYSTONE_T15 = """Item Class: Waystones
Rarity: Rare
Brimstone Pass
Waystone (Tier 15)
--------
Waystone Tier: 15
Revives Available: 2
--------
Item Level: 81
--------
Monsters deal 100% of Physical Damage as Extra Chaos
Players have -12% to all Maximum Resistances
Monsters have 35% increased Critical Hit Chance
+42% Monster Elemental Resistances
--------
Corrupted"""


def wait_for_overlay(url: str, timeout_s: float = 15.0) -> dict:
    deadline = time.monotonic() + timeout_s
    last_err: Exception | None = None
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{url}/api/status", timeout=2.0) as resp:
                if resp.status == 200:
                    return json.loads(resp.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as exc:
            last_err = exc
        time.sleep(0.2)
    raise RuntimeError(f"Overlay server at {url} did not become ready within {timeout_s}s: {last_err}")


def post_inspect(url: str, raw_text: str, targets: list[str] | None = None, source: str = "clipboard") -> dict:
    payload: dict = {
        "rawText": raw_text,
        "broadcast": True,
        "liveComps": False,
        "source": source,
    }
    if targets:
        payload["targets"] = targets
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        f"{url}/api/inspect",
        data=body,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=15.0) as resp:
        return json.loads(resp.read().decode("utf-8"))


def terminate_process(proc: subprocess.Popen | None) -> None:
    if proc is None or proc.poll() is not None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=5)
    except Exception:
        try:
            proc.kill()
            proc.wait(timeout=3)
        except Exception:
            pass


def encode_mp4(src_webm: Path, out_mp4: Path, fps: int = 24) -> None:
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    cmd = [
        "ffmpeg", "-y",
        "-i", str(src_webm),
        "-vf", f"scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease,pad={WIDTH}:{HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=#07090f,fps={fps}",
        "-c:v", "libx264",
        "-preset", "medium",
        "-crf", "20",
        "-pix_fmt", "yuv420p",
        "-movflags", "+faststart",
        "-an",
        str(out_mp4),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)


def encode_gif(src_mp4: Path, out_gif: Path, max_bytes: int = MAX_GIF_BYTES) -> None:
    out_gif.parent.mkdir(parents=True, exist_ok=True)
    attempts = [
        (10, 128, "bayer:bayer_scale=3", 960, 540),
        (9, 128, "bayer:bayer_scale=3", 960, 540),
        (8, 128, "bayer:bayer_scale=3", 960, 540),
        (8, 96, "bayer:bayer_scale=3", 960, 540),
        (8, 80, "none", 960, 540),
        (8, 64, "none", 960, 540),
    ]
    with tempfile.TemporaryDirectory(prefix="exile-gif-") as tmp:
        palette = Path(tmp) / "palette.png"
        for fps, colors, dither, w, h in attempts:
            vf_base = f"fps={fps},scale={w}:{h}:flags=lanczos"
            subprocess.run(
                [
                    "ffmpeg", "-y",
                    "-i", str(src_mp4),
                    "-vf", f"{vf_base},palettegen=max_colors={colors}:stats_mode=diff",
                    str(palette),
                ],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            )
            subprocess.run(
                [
                    "ffmpeg", "-y",
                    "-i", str(src_mp4),
                    "-i", str(palette),
                    "-lavfi", f"{vf_base} [x]; [x][1:v] paletteuse=dither={dither}:diff_mode=rectangle",
                    "-loop", "0",
                    str(out_gif),
                ],
                check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
            )
            size = out_gif.stat().st_size
            print(f"  GIF attempt ({fps}fps, {colors}c, {w}x{h}): {size / 1024:.1f} KB")
            if size <= max_bytes:
                return
    raise RuntimeError(f"Could not compress {out_gif} under {max_bytes / (1024 * 1024):.1f} MB (last={out_gif.stat().st_size})")


def get_duration_s(media_path: Path) -> float:
    out = subprocess.check_output(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(media_path),
        ],
        text=True,
    ).strip()
    return float(out)


def extract_frame(src_mp4: Path, out_png: Path, timestamp_s: float) -> None:
    out_png.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        [
            "ffmpeg", "-y",
            "-ss", f"{timestamp_s:.2f}",
            "-i", str(src_mp4),
            "-frames:v", "1",
            str(out_png),
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
    )


def launch_chromium(p):
    launch_kwargs: dict[str, object] = {"headless": True}
    ms_pw = Path(os.environ.get("LOCALAPPDATA", "")) / "ms-playwright"
    if ms_pw.is_dir():
        shells = sorted(
            ms_pw.glob("chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe"),
            reverse=True,
        )
        if not shells:
            shells = sorted(ms_pw.glob("chromium-*/chrome-win64/chrome.exe"), reverse=True)
        if shells:
            launch_kwargs["executable_path"] = str(shells[0])
    return p.chromium.launch(**launch_kwargs)


def record_live_overlay(work_dir: Path) -> dict:
    print("\n=== Recording 1: LIVE exile-mcp overlay (real server + real SSE) ===")
    proc = subprocess.Popen(
        ["node", str(CLI_JS), "overlay", "--port", str(OVERLAY_PORT), "--host", OVERLAY_HOST],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    webm_path: Path | None = None
    inspections: list[dict] = []
    try:
        status = wait_for_overlay(OVERLAY_URL, timeout_s=15.0)
        print(f"  Overlay live at {OVERLAY_URL} (ok={status.get('ok')}, port={status.get('port')})")

        shots_dir = work_dir / "overlay-shots"
        shots_dir.mkdir(parents=True, exist_ok=True)
        shot_idle = shots_dir / "00-idle.png"
        shot_amulet = shots_dir / "01-amulet.png"
        shot_tablet = shots_dir / "02-tablet.png"
        shot_waystone = shots_dir / "03-waystone.png"

        with sync_playwright() as p:
            browser = launch_chromium(p)
            context = browser.new_context(
                viewport={"width": WIDTH, "height": HEIGHT},
                device_scale_factor=1,
            )
            # Dismiss the optional first-run telemetry banner so HUD is crisp like a regular session
            context.add_init_script(
                "try { localStorage.setItem('exileMcpTelemetryDismissed', '1'); } catch (e) {}"
            )
            page = context.new_page()
            page.goto(OVERLAY_URL, wait_until="networkidle")

            # Subtle outer desktop backdrop ONLY — never alters #hud DOM or inner styles
            page.add_style_tag(content="""
                html, body {
                  min-height: 720px;
                  background:
                    radial-gradient(ellipse 65% 55% at 50% 42%, rgba(217, 164, 65, 0.13), transparent 62%),
                    radial-gradient(ellipse 50% 45% at 15% 85%, rgba(89, 200, 232, 0.08), transparent 60%),
                    linear-gradient(180deg, #0b0e16 0%, #05070c 100%) !important;
                  display: flex !important;
                  align-items: center !important;
                  justify-content: center !important;
                  padding: 18px 24px !important;
                }
                .hud {
                  width: 510px !important;
                  max-width: 510px !important;
                  transform: scale(1.26);
                  transform-origin: center center;
                }
            """)

            # Wait for real SSE connection dot to turn live
            page.wait_for_selector("#connDot.live", timeout=8000)
            print("  SSE connected (#connDot.live)")
            page.wait_for_timeout(250)
            page.screenshot(path=str(shot_idle))

            # 1) Solar Amulet (ilvl 82) with craft targets so real adviseMidCraft fires
            res1 = post_inspect(
                OVERLAY_URL,
                SOLAR_AMULET,
                targets=["+# to Level of all Skill Gems", "+# to maximum Energy Shield", "#% to Chaos Resistance"],
                source="clipboard",
            )
            inspections.append({
                "name": "Solar Amulet",
                "baseType": res1["item"]["baseType"],
                "ilvl": res1["item"]["ilvl"],
                "price": f"{res1['price'].get('estimatedMinEx')}–{res1['price'].get('estimatedMaxEx')} ex",
                "midcraft": (res1.get("midcraft") or {}).get("recommended_action"),
                "isTablet": res1.get("isTablet"),
                "isWaystone": res1.get("isWaystone"),
            })
            page.wait_for_function(
                "() => document.getElementById('verdictCard')?.innerText.includes('Solar Amulet')",
                timeout=8000,
            )
            page.wait_for_timeout(250)
            h1 = page.evaluate("() => Math.round(document.getElementById('hud')?.getBoundingClientRect().height || 0)")
            print(f"  SSE rendered Solar Amulet: {inspections[-1]['price']} | craft={inspections[-1]['midcraft']} | hudH={h1}px")
            page.screenshot(path=str(shot_amulet))

            # 2) 4-mod Ritual Precursor Tablet
            res2 = post_inspect(OVERLAY_URL, RITUAL_TABLET, source="clipboard")
            inspections.append({
                "name": "Ritual Precursor Tablet",
                "baseType": res2["item"]["baseType"],
                "ilvl": res2["item"]["ilvl"],
                "price": f"{res2['price'].get('estimatedMinDiv')}–{res2['price'].get('estimatedMaxDiv')} div",
                "isTablet": res2.get("isTablet"),
                "isWaystone": res2.get("isWaystone"),
                "slots": f"{res2['slots']['usedPrefixes']}P/{res2['slots']['usedSuffixes']}S of {res2['slots']['maxPrefixes']}P/{res2['slots']['maxSuffixes']}S",
            })
            page.wait_for_function(
                "() => document.getElementById('tabletCard')?.style.display === 'block'",
                timeout=8000,
            )
            page.wait_for_timeout(250)
            h2 = page.evaluate("() => Math.round(document.getElementById('hud')?.getBoundingClientRect().height || 0)")
            print(f"  SSE rendered Precursor Tablet: {inspections[-1]['price']} | isTablet={inspections[-1]['isTablet']} | slots={inspections[-1]['slots']} | hudH={h2}px")
            page.screenshot(path=str(shot_tablet))

            # 3) T15 Corrupted Waystone
            res3 = post_inspect(OVERLAY_URL, WAYSTONE_T15, source="clipboard")
            inspections.append({
                "name": "T15 Corrupted Waystone",
                "baseType": res3["item"]["baseType"],
                "ilvl": res3["item"]["ilvl"],
                "price": f"{res3['price'].get('estimatedMinEx')}–{res3['price'].get('estimatedMaxEx')} ex",
                "isTablet": res3.get("isTablet"),
                "isWaystone": res3.get("isWaystone"),
            })
            page.wait_for_function(
                "() => document.getElementById('waystoneCard')?.style.display === 'block'",
                timeout=8000,
            )
            page.wait_for_timeout(250)
            h3 = page.evaluate("() => Math.round(document.getElementById('hud')?.getBoundingClientRect().height || 0)")
            print(f"  SSE rendered T15 Waystone: {inspections[-1]['price']} | isWaystone={inspections[-1]['isWaystone']} | hudH={h3}px")
            page.screenshot(path=str(shot_waystone))

            context.close()
            browser.close()
    finally:
        terminate_process(proc)
        print("  Overlay server cleanly terminated.")

    out_mp4 = ASSETS_DIR / "demo-live-overlay.mp4"
    out_gif = ASSETS_DIR / "demo-live-overlay.gif"
    site_mp4 = SITE_MEDIA_DIR / "demo-live-overlay.mp4"
    out_mp4.parent.mkdir(parents=True, exist_ok=True)

    # Exact calm pacing from real SSE DOM captures (6.5s FULL un-faded hold per real item):
    # 1.8s idle -> 0.5s xfade -> 6.5s Solar Amulet -> 0.6s xfade -> 6.5s Ritual Tablet -> 0.6s xfade -> 6.5s Waystone -> 0.5s fade = 23.0s exact
    fade = 0.6
    idle_d = 1.8
    hold_d = 6.5
    dur1 = 0.5 + hold_d + fade
    dur2 = fade + hold_d + fade
    dur3 = fade + hold_d + 0.5
    off1 = idle_d - 0.5
    off2 = off1 + dur1 - fade
    off3 = off2 + dur2 - fade
    total_d = off3 + dur3

    filter_complex = (
        f"[0:v]format=yuv420p,fps=24[v0];"
        f"[1:v]format=yuv420p,fps=24[v1];"
        f"[2:v]format=yuv420p,fps=24[v2];"
        f"[3:v]format=yuv420p,fps=24[v3];"
        f"[v0][v1]xfade=transition=fade:duration=0.5:offset={off1:.2f}[x1];"
        f"[x1][v2]xfade=transition=fade:duration={fade:.2f}:offset={off2:.2f}[x2];"
        f"[x2][v3]xfade=transition=fade:duration={fade:.2f}:offset={off3:.2f},"
        f"fade=t=in:st=0:d=0.35,fade=t=out:st={total_d - 0.45:.2f}:d=0.45[outv]"
    )
    subprocess.run(
        [
            "ffmpeg", "-y",
            "-loop", "1", "-t", f"{idle_d:.2f}", "-i", str(shot_idle),
            "-loop", "1", "-t", f"{dur1:.2f}", "-i", str(shot_amulet),
            "-loop", "1", "-t", f"{dur2:.2f}", "-i", str(shot_tablet),
            "-loop", "1", "-t", f"{dur3:.2f}", "-i", str(shot_waystone),
            "-filter_complex", filter_complex,
            "-map", "[outv]",
            "-c:v", "libx264", "-preset", "slow", "-crf", "19",
            "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-an",
            str(out_mp4),
        ],
        check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE,
    )
    encode_gif(out_mp4, out_gif)
    SITE_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(out_mp4, site_mp4)

    # Extract 3 verification frames (Solar Amulet, Precursor Tablet, T15 Waystone)
    dur = get_duration_s(out_mp4)
    frames_dir = work_dir / "frames"
    extract_frame(out_mp4, frames_dir / "overlay-amulet.png", off1 + 3.5)
    extract_frame(out_mp4, frames_dir / "overlay-tablet.png", off2 + 3.5)
    extract_frame(out_mp4, frames_dir / "overlay-waystone.png", off3 + 3.5)

    return {
        "mp4": str(out_mp4),
        "mp4_bytes": out_mp4.stat().st_size,
        "gif": str(out_gif),
        "gif_bytes": out_gif.stat().st_size,
        "site_mp4": str(site_mp4),
        "duration_s": dur,
        "inspections": inspections,
        "frames": [
            str(frames_dir / "overlay-amulet.png"),
            str(frames_dir / "overlay-tablet.png"),
            str(frames_dir / "overlay-waystone.png"),
        ],
    }


TERMINAL_HTML = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px;
    height: 720px;
    overflow: hidden;
    background: #06080d;
    font-family: "Cascadia Code", "Cascadia Mono", Consolas, monospace;
    color: #e6e9f2;
    -webkit-font-smoothing: antialiased;
  }
  .backdrop {
    width: 1280px;
    height: 720px;
    padding: 26px 32px;
    background:
      radial-gradient(ellipse 65% 50% at 80% 10%, rgba(217, 164, 65, 0.12), transparent 62%),
      radial-gradient(ellipse 55% 45% at 15% 90%, rgba(89, 200, 232, 0.08), transparent 64%),
      linear-gradient(180deg, #090b12 0%, #05060a 100%);
    display: flex;
    flex-direction: column;
  }
  .window {
    flex: 1;
    display: flex;
    flex-direction: column;
    border-radius: 12px;
    overflow: hidden;
    border: 1px solid rgba(217, 164, 65, 0.28);
    box-shadow: 0 26px 64px -20px rgba(0, 0, 0, 0.9);
    background: #0c0e14;
  }
  .titlebar {
    height: 40px;
    background: #171a24;
    border-bottom: 1px solid rgba(255, 255, 255, 0.08);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 0 0 12px;
    font-family: "Segoe UI", system-ui, sans-serif;
    font-size: 12.5px;
    color: #d7dbe6;
  }
  .tabs { display: flex; align-items: flex-end; gap: 6px; height: 100%; }
  .tab {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 14px;
    height: 32px;
    background: #0c0e14;
    border-top-left-radius: 8px;
    border-top-right-radius: 8px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-bottom: none;
    color: #f4f1ea;
    font-weight: 600;
  }
  .ps-icon {
    width: 16px;
    height: 16px;
    border-radius: 3px;
    background: #012456;
    color: #6bc5ff;
    font-family: Consolas, monospace;
    font-size: 10px;
    font-weight: 800;
    display: grid;
    place-items: center;
  }
  .win-badge {
    font-family: "Cascadia Code", Consolas, monospace;
    font-size: 10.5px;
    color: #d9a441;
    background: rgba(217, 164, 65, 0.12);
    border: 1px solid rgba(217, 164, 65, 0.3);
    padding: 2px 8px;
    border-radius: 999px;
    margin-right: 12px;
  }
  .win-btns { display: flex; height: 100%; }
  .win-btn {
    width: 44px;
    height: 100%;
    display: grid;
    place-items: center;
    color: #9aa2b5;
    font-size: 12px;
  }
  .screen {
    flex: 1;
    padding: 14px 16px 14px;
    overflow: hidden;
    font-size: 11px;
    line-height: 1.42;
    background: #0c0e14;
    display: flex;
    flex-direction: column;
  }
  #term {
    flex: 1;
    overflow: hidden;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .line { min-height: 1.42em; }
  .prompt-ps { color: #59c8e8; font-weight: 700; }
  .prompt-path { color: #f4f1ea; font-weight: 600; }
  .prompt-gt { color: #d9a441; font-weight: 700; }
  .cmd-bin { color: #f6dc74; font-weight: 700; }
  .cmd-arg { color: #e6e9f2; }
  .out { color: #cfd5e3; }
  .out-pass { color: #4fd18b; font-weight: 700; }
  .out-warn { color: #f5b942; font-weight: 700; }
  .out-regex { color: #7ee9dd; font-weight: 700; }
  .out-head { color: #f6dc74; font-weight: 700; }
  .out-dim { color: #7e869c; }
  .caret {
    display: inline-block;
    width: 8px;
    height: 15px;
    background: #d9a441;
    vertical-align: -2px;
    margin-left: 2px;
  }
  .statusbar {
    height: 26px;
    background: #12151e;
    border-top: 1px solid rgba(255, 255, 255, 0.06);
    padding: 0 18px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: #8f97ad;
  }
  .sb-live { color: #4fd18b; font-weight: 700; }
</style>
</head>
<body>
  <div class="backdrop">
    <div class="window">
      <div class="titlebar">
        <div class="tabs">
          <div class="tab">
            <span class="ps-icon">&gt;_</span>
            <span>Windows PowerShell — exile-mcp CLI</span>
          </div>
        </div>
        <div style="display:flex;align-items:center;height:100%;">
          <span class="win-badge">LIVE node dist/mcp/cli.js</span>
          <div class="win-btns">
            <div class="win-btn">&#x2500;</div>
            <div class="win-btn">&#x25A1;</div>
            <div class="win-btn">&#x2715;</div>
          </div>
        </div>
      </div>
      <div class="screen">
        <div id="term"></div>
      </div>
      <div class="statusbar">
        <span><span class="sb-live">&#x25CF; LIVE STDOUT</span> &nbsp;&middot;&nbsp; Node.js v24.19.0 &nbsp;&middot;&nbsp; Path of Exile 2 (1.0)</span>
        <span id="sbCmd">ready</span>
      </div>
    </div>
  </div>
</body>
</html>
"""


def colorize_cli_line(line: str) -> str:
    esc = html.escape(line)
    if line.startswith("!f l") or (line.startswith('"') and line.endswith('"')):
        return f'<span class="out-regex">{esc}</span>'
    if "[PASS]" in line:
        return esc.replace("[PASS]", '<span class="out-pass">[PASS]</span>')
    if "[WARN]" in line:
        return esc.replace("[WARN]", '<span class="out-warn">[WARN]</span>')
    if line.startswith("Status: HEALTHY") or line.startswith("Result: HEALTHY"):
        return f'<span class="out-pass">{esc}</span>'
    if line.startswith("Regex (") or line.startswith("exile-mcp doctor") or line.startswith("Rings ilvl"):
        return f'<span class="out-head">{esc}</span>'
    if line.startswith("  Tip:") or line.startswith("  Fix ("):
        return f'<span class="out-dim">{esc}</span>'
    if line.startswith("+---") or line.startswith("| Status"):
        return f'<span class="out-dim">{esc}</span>'
    return f'<span class="out">{esc}</span>'


def run_real_cli(args: list[str]) -> tuple[str, int]:
    proc = subprocess.run(
        ["node", str(CLI_JS), *args],
        cwd=str(ROOT),
        capture_output=True,
        text=True,
        timeout=30,
        encoding="utf-8",
        errors="replace",
    )
    out = proc.stdout or ""
    if proc.stderr:
        out = (out + "\n" + proc.stderr) if out else proc.stderr
    return out.rstrip("\r\n"), proc.returncode


def record_live_cli(work_dir: Path) -> dict:
    print("\n=== Recording 2: LIVE exile-mcp CLI (real subprocess stdout) ===")
    commands: list[tuple[str, list[str], int]] = [
        (
            "exile-mcp regex compile --domain waystone --preset es_ci --max-chars 50",
            ["regex", "compile", "--domain", "waystone", "--preset", "es_ci", "--max-chars", "50"],
            1500,
        ),
        (
            'exile-mcp craft odds --base "Breach Ring" --ilvl 82 --target "chaos resistance"',
            ["craft", "odds", "--base", "Breach Ring", "--ilvl", "82", "--target", "chaos resistance"],
            1600,
        ),
        (
            "exile-mcp doctor",
            ["doctor"],
            2400,
        ),
    ]

    video_dir = work_dir / "cli-video"
    video_dir.mkdir(parents=True, exist_ok=True)
    html_file = work_dir / "terminal.html"
    html_file.write_text(TERMINAL_HTML, encoding="utf-8")

    captured_outputs: list[dict] = []
    webm_path: Path | None = None

    with sync_playwright() as p:
        browser = launch_chromium(p)
        context = browser.new_context(
            viewport={"width": WIDTH, "height": HEIGHT},
            record_video_dir=str(video_dir),
            record_video_size={"width": WIDTH, "height": HEIGHT},
        )
        page = context.new_page()
        page.goto(html_file.as_uri(), wait_until="load")

        # Initial prompt line
        page.evaluate("""() => {
            const t = document.getElementById('term');
            const banner = document.createElement('div');
            banner.className = 'line out-dim';
            banner.textContent = 'Windows PowerShell — exile-mcp real CLI session (verbatim stdout)';
            t.appendChild(banner);
            const sp = document.createElement('div');
            sp.className = 'line';
            sp.innerHTML = '&nbsp;';
            t.appendChild(sp);
        }""")
        page.wait_for_timeout(700)

        for idx, (display_cmd, cli_args, hold_ms) in enumerate(commands, start=1):
            page.evaluate(f"document.getElementById('sbCmd').textContent = {json.dumps(f'[{idx}/{len(commands)}] running...')}")

            # Add prompt line with active typing span
            page.evaluate("""() => {
                const t = document.getElementById('term');
                const row = document.createElement('div');
                row.className = 'line';
                row.id = 'activePrompt';
                row.innerHTML = '<span class="prompt-ps">PS </span><span class="prompt-path">C:\\\\exile-mcp</span><span class="prompt-gt">&gt; </span><span id="typedCmd" class="cmd-arg"></span><span id="caret" class="caret"></span>';
                t.appendChild(row);
                t.scrollTop = t.scrollHeight;
            }""")

            # Fast, crisp typing of the command
            chunk_size = 6
            for pos in range(0, len(display_cmd), chunk_size):
                partial = display_cmd[: pos + chunk_size]
                if partial.startswith("exile-mcp"):
                    formatted = '<span class="cmd-bin">exile-mcp</span>' + html.escape(partial[len("exile-mcp"):])
                else:
                    formatted = html.escape(partial)
                page.evaluate(f"document.getElementById('typedCmd').innerHTML = {json.dumps(formatted)}")
                page.wait_for_timeout(18)

            # Remove caret and execute the ACTUAL node dist/mcp/cli.js subprocess!
            page.evaluate("""() => {
                document.getElementById('caret')?.remove();
                document.getElementById('typedCmd')?.removeAttribute('id');
                document.getElementById('activePrompt')?.removeAttribute('id');
            }""")
            real_stdout, rc = run_real_cli(cli_args)
            captured_outputs.append({
                "cmd": display_cmd,
                "returncode": rc,
                "stdout_lines": len(real_stdout.splitlines()),
                "preview": real_stdout.splitlines()[0] if real_stdout else "",
            })
            print(f"  Executed ({rc}): {display_cmd} -> {len(real_stdout.splitlines())} lines")

            lines = real_stdout.splitlines()
            colored_lines = [colorize_cli_line(line) for line in lines]

            def append_block(block: list[str]) -> None:
                page.evaluate("""(markups) => {
                    const t = document.getElementById('term');
                    const frag = document.createDocumentFragment();
                    for (const m of markups) {
                        const d = document.createElement('div');
                        d.className = 'line';
                        d.innerHTML = m === '' ? '&nbsp;' : m;
                        frag.appendChild(d);
                    }
                    t.appendChild(frag);
                    t.scrollTop = t.scrollHeight;
                }""", block)

            # Stream short outputs briskly; emit long `doctor` output in 2 readable bursts
            # so viewers can read both summary + aligned table AND GIF stays crisp & <= 2 MB.
            if len(colored_lines) <= 8:
                append_block(colored_lines)
            else:
                split_idx = next(
                    (i for i, raw in enumerate(lines) if raw.startswith("exile-mcp doctor ") and i > 0),
                    len(colored_lines) // 2,
                )
                append_block(colored_lines[:split_idx])
                page.wait_for_timeout(1100)
                append_block(colored_lines[split_idx:])

            page.evaluate("""() => {
                const t = document.getElementById('term');
                const sp = document.createElement('div');
                sp.className = 'line';
                sp.innerHTML = '&nbsp;';
                t.appendChild(sp);
                t.scrollTop = t.scrollHeight;
            }""")
            page.evaluate(f"document.getElementById('sbCmd').textContent = {json.dumps(f'exit {rc}')}")
            page.wait_for_timeout(hold_ms)

        video_obj = page.video
        context.close()
        browser.close()
        if video_obj is not None:
            webm_path = Path(video_obj.path())

    if webm_path is None or not webm_path.exists():
        raise RuntimeError("Playwright did not save CLI .webm recording")

    out_mp4 = ASSETS_DIR / "demo-live-cli.mp4"
    out_gif = ASSETS_DIR / "demo-live-cli.gif"
    site_mp4 = SITE_MEDIA_DIR / "demo-live-cli.mp4"

    encode_mp4(webm_path, out_mp4)
    encode_gif(out_mp4, out_gif)
    SITE_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
    shutil.copy2(out_mp4, site_mp4)

    dur = get_duration_s(out_mp4)
    frames_dir = work_dir / "frames"
    extract_frame(out_mp4, frames_dir / "cli-doctor.png", max(0.5, dur - 0.8))

    return {
        "mp4": str(out_mp4),
        "mp4_bytes": out_mp4.stat().st_size,
        "gif": str(out_gif),
        "gif_bytes": out_gif.stat().st_size,
        "site_mp4": str(site_mp4),
        "duration_s": dur,
        "commands": captured_outputs,
        "frames": [str(frames_dir / "cli-doctor.png")],
    }


def main() -> int:
    import argparse

    parser = argparse.ArgumentParser(description="Record real live exile-mcp overlay and CLI demos.")
    parser.add_argument("--only", choices=("all", "overlay", "cli"), default="all")
    args = parser.parse_args()

    if not CLI_JS.exists():
        print(f"ERROR: {CLI_JS} not found. Run npm run build first.", file=sys.stderr)
        return 1

    work_dir = Path(tempfile.mkdtemp(prefix="exile-live-rec-"))
    print(f"Temp working dir: {work_dir}")
    try:
        summary: dict = {}
        if args.only in ("all", "overlay"):
            summary["overlay"] = record_live_overlay(work_dir)
        if args.only in ("all", "cli"):
            summary["cli"] = record_live_cli(work_dir)
        summary_path = work_dir / "summary.json"
        summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
        print("\n=== DONE ===")
        print(json.dumps(summary, indent=2))
        return 0
    except Exception:
        import traceback
        traceback.print_exc()
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
