#!/usr/bin/env python3
"""
Opt-in passive hover-dwell / Alt screen-region OCR helper for the exile-mcp PoE 2 overlay.

100% GGG ToS-safe:
- Strictly read-only desktop screen pixels captured into RAM only (never written to disk).
- ZERO game memory reads, ZERO DLL injection, ZERO game hooks, ZERO automated keypresses/clicks.
- Runs local Windows.Media.Ocr (via winrt if installed, otherwise PowerShell fallback).
- Posts fuzzy-reconciled tooltip text with source="ocr" so the HUD displays:
  "OCR — press Ctrl+C to confirm".
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request

DEFAULT_URL = os.environ.get("EXILE_MCP_OVERLAY_URL", "http://127.0.0.1:4320")
HTTP_TIMEOUT_SEC = 12.0

_OCR_HEADER_FIXES: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"^\s*[|lI1!]tem\s+C[l1I]ass\s*[:;]", re.IGNORECASE | re.MULTILINE), "Item Class:"),
    (re.compile(r"^\s*Rar[i1l]ty\s*[:;]", re.IGNORECASE | re.MULTILINE), "Rarity:"),
    (re.compile(r"^\s*[|lI1!]tem\s+Leve[l1]\s*[:;]", re.IGNORECASE | re.MULTILINE), "Item Level:"),
    (re.compile(r"^[—–\-_=]{5,}\s*$", re.MULTILINE), "--------"),
]


def normalize_ocr_text(raw: str) -> str:
    """Reconciles common PoE 2 tooltip font OCR misreads into clean item text."""
    text = raw.replace("\r\n", "\n").replace("\r", "\n").strip()
    if not text:
        return ""
    for pat, repl in _OCR_HEADER_FIXES:
        text = pat.sub(repl, text)
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    return "\n".join(lines)


def looks_like_ocr_item(text: str) -> bool:
    """Checks whether normalized OCR output resembles a PoE 2 item tooltip."""
    norm = normalize_ocr_text(text)
    if len(norm) < 20:
        return False
    lower = norm.lower()
    has_rarity = "rarity:" in lower
    has_item_class = "item class:" in lower
    has_ilvl = "item level:" in lower
    has_sep = "--------" in norm
    return (has_rarity and (has_item_class or has_ilvl or has_sep)) or (has_ilvl and has_sep)


def _get_cursor_pos() -> tuple[int, int] | None:
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes

    pt = wintypes.POINT()
    if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
        return int(pt.x), int(pt.y)
    return None


def _is_alt_pressed() -> bool:
    if sys.platform != "win32":
        return False
    import ctypes

    VK_MENU = 0x12
    return bool(ctypes.windll.user32.GetAsyncKeyState(VK_MENU) & 0x8000)


def capture_region_png_bytes(cx: int, cy: int, width: int = 560, height: int = 540) -> bytes | None:
    """Captures a read-only screen region around (cx, cy) strictly in RAM as PNG bytes."""
    if sys.platform != "win32":
        return None
    try:
        from PIL import ImageGrab  # type: ignore[import-not-found]
    except ImportError:
        return None

    import ctypes

    user32 = ctypes.windll.user32
    screen_w = int(user32.GetSystemMetrics(0) or 1920)
    screen_h = int(user32.GetSystemMetrics(1) or 1080)
    left = max(0, cx - width // 2)
    top = max(0, cy - height // 2)
    right = min(screen_w, left + width)
    bottom = min(screen_h, top + height)
    if right <= left or bottom <= top:
        return None

    img = ImageGrab.grab(bbox=(left, top, right, bottom))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def run_windows_media_ocr_powershell(png_bytes: bytes, timeout_sec: float = 8.0) -> str | None:
    """
    Runs local Windows.Media.Ocr strictly in memory via PowerShell stdin base64 payload.
    Zero files written to disk.
    """
    if sys.platform != "win32" or not png_bytes:
        return None

    b64 = base64.b64encode(png_bytes).decode("ascii")
    ps_script = r"""
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.InMemoryRandomAccessStream, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Storage.Streams.DataWriter, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
function Await($op, $t) {
  $m = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
  $task = $m.MakeGenericMethod($t).Invoke($null, @($op))
  $task.Wait() | Out-Null
  return $task.Result
}
$b64 = [Console]::In.ReadToEnd().Trim()
$bytes = [Convert]::FromBase64String($b64)
$stream = New-Object Windows.Storage.Streams.InMemoryRandomAccessStream
$writer = New-Object Windows.Storage.Streams.DataWriter($stream)
$writer.WriteBytes($bytes)
$writer.StoreAsync() | Out-Null
$stream.Seek(0)
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { exit 0 }
$res = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
Write-Output $res.Text
"""
    try:
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
            input=b64,
            text=True,
            capture_output=True,
            timeout=timeout_sec,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        if proc.returncode != 0:
            return None
        return proc.stdout.strip() or None
    except (subprocess.SubprocessError, OSError):
        return None


def post_ocr_item(
    base_url: str,
    raw_text: str,
    *,
    auth_token: str | None = None,
    live_comps: bool = False,
    league: str | None = None,
    timeout_sec: float = HTTP_TIMEOUT_SEC,
) -> bool:
    endpoint = base_url.rstrip("/") + "/api/inspect"
    payload: dict[str, object] = {
        "rawText": normalize_ocr_text(raw_text),
        "source": "ocr",
        "broadcast": True,
    }
    if live_comps:
        payload["liveComps"] = True
    if league:
        payload["league"] = league
    headers = {"Content-Type": "application/json"}
    if auth_token:
        headers["Authorization"] = f"Bearer {auth_token}"
    req = urllib.request.Request(
        endpoint,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            resp.read()
        return True
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def run_ocr_loop(
    base_url: str = DEFAULT_URL,
    stop_event: threading.Event | None = None,
    *,
    dwell_sec: float = 0.7,
    require_alt: bool = False,
    auth_token: str | None = None,
    live_comps: bool = False,
    league: str | None = None,
) -> None:
    """
    Passive hover-dwell / Alt trigger loop. Captures desktop pixels strictly in RAM
    after the cursor remains still for `dwell_sec` (or while holding Alt).
    """
    if sys.platform != "win32":
        print("ocr_worker: Windows.Media.Ocr is only available on Windows.", file=sys.stderr)
        return

    ev = stop_event or threading.Event()
    last_pos: tuple[int, int] | None = None
    last_move_time = time.monotonic()
    captured_for_dwell = False
    last_digest: str | None = None

    while not ev.is_set():
        pos = _get_cursor_pos()
        now = time.monotonic()
        alt_down = _is_alt_pressed()

        if pos is None:
            ev.wait(0.15)
            continue

        if last_pos is None or abs(pos[0] - last_pos[0]) > 6 or abs(pos[1] - last_pos[1]) > 6:
            last_pos = pos
            last_move_time = now
            captured_for_dwell = False

        should_capture = (alt_down and not captured_for_dwell) or (
            not require_alt and (now - last_move_time >= dwell_sec) and not captured_for_dwell
        )
        if should_capture:
            captured_for_dwell = True
            png = capture_region_png_bytes(pos[0], pos[1])
            if png:
                raw_ocr = run_windows_media_ocr_powershell(png)
                if raw_ocr and looks_like_ocr_item(raw_ocr):
                    norm = normalize_ocr_text(raw_ocr)
                    digest = hashlib.sha256(norm.encode("utf-8", errors="ignore")).hexdigest()
                    if digest != last_digest:
                        last_digest = digest
                        post_ocr_item(
                            base_url,
                            norm,
                            auth_token=auth_token,
                            live_comps=live_comps,
                            league=league,
                        )
        ev.wait(0.12)


def main() -> int:
    parser = argparse.ArgumentParser(description="Opt-in passive local Windows.Media.Ocr helper for exile-mcp.")
    parser.add_argument("--url", default=DEFAULT_URL, help=f"Overlay server URL (default: {DEFAULT_URL})")
    parser.add_argument("--dwell", type=float, default=0.7, help="Hover dwell duration in seconds")
    parser.add_argument("--alt-only", action="store_true", help="Only capture when holding Alt")
    parser.add_argument("--live-comps", action="store_true", help="Forward liveComps=true")
    parser.add_argument("--auth-token", default=os.environ.get("EXILE_MCP_OVERLAY_TOKEN", ""))
    parser.add_argument("--league", default=os.environ.get("EXILE_MCP_LEAGUE", ""))
    args = parser.parse_args()

    stop_event = threading.Event()
    try:
        run_ocr_loop(
            args.url,
            stop_event,
            dwell_sec=args.dwell,
            require_alt=bool(args.alt_only),
            auth_token=args.auth_token.strip() or None,
            live_comps=bool(args.live_comps),
            league=args.league.strip() or None,
        )
    except KeyboardInterrupt:
        stop_event.set()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
