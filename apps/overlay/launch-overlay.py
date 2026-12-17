#!/usr/bin/env python3
"""
Optional lightweight frameless always-on-top WebView wrapper for the exile-mcp PoE 2 overlay.

100% GGG ToS-safe:
- NEVER reads game memory, NEVER injects DLLs, NEVER modifies game files, NEVER sends input to PoE 2.
- Only reads standard OS clipboard text when the user presses Ctrl+C in-game and forwards
  valid PoE 2 item blocks to the local companion server at http://127.0.0.1:4320/api/inspect.
- Registers an optional Ctrl+Shift+O global hotkey to show/hide this overlay window itself.

Requirements:
  pip install pywebview
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import threading
import time
import urllib.error
import urllib.request

DEFAULT_URL = os.environ.get("EXILE_MCP_OVERLAY_URL", "http://127.0.0.1:4320")
MAX_ITEM_BYTES = 64 * 1024


def looks_like_poe2_item(text: str) -> bool:
    if not text or len(text.encode("utf-8", errors="ignore")) > MAX_ITEM_BYTES:
        return False
    lines = [line.strip() for line in text.replace("\r\n", "\n").split("\n") if line.strip()]
    if len(lines) < 3:
        return False
    if not lines[0].lower().startswith("item class:"):
        return False
    has_rarity = any(line.lower().startswith("rarity:") for line in lines[1:6])
    has_sep = any(line.startswith("--------") for line in lines[1:])
    return has_rarity and has_sep


def read_windows_clipboard() -> str | None:
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes

    CF_UNICODETEXT = 13
    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32

    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    user32.GetClipboardData.restype = wintypes.HANDLE
    user32.CloseClipboard.argtypes = []
    user32.CloseClipboard.restype = wintypes.BOOL
    kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalLock.restype = wintypes.LPVOID
    kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalUnlock.restype = wintypes.BOOL

    if not user32.OpenClipboard(None):
        return None
    try:
        handle = user32.GetClipboardData(CF_UNICODETEXT)
        if not handle:
            return None
        ptr = kernel32.GlobalLock(handle)
        if not ptr:
            return None
        try:
            return ctypes.wstring_at(ptr)
        finally:
            kernel32.GlobalUnlock(handle)
    finally:
        user32.CloseClipboard()


def post_item_to_server(base_url: str, raw_text: str, targets: list[str] | None = None) -> None:
    endpoint = base_url.rstrip("/") + "/api/inspect"
    payload: dict[str, object] = {"rawText": raw_text, "broadcast": True}
    if targets:
        payload["targets"] = targets
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=3.0) as resp:
            resp.read()
    except urllib.error.URLError:
        pass


def clipboard_watcher_loop(
    base_url: str,
    stop_event: threading.Event,
    interval_sec: float = 0.35,
    targets: list[str] | None = None,
) -> None:
    last_hash: str | None = None
    while not stop_event.is_set():
        try:
            text = read_windows_clipboard()
            if text and looks_like_poe2_item(text):
                digest = hashlib.sha256(text.encode("utf-8", errors="ignore")).hexdigest()
                if digest != last_hash:
                    last_hash = digest
                    post_item_to_server(base_url, text, targets=targets)
        except Exception:
            pass
        stop_event.wait(interval_sec)


def hotkey_loop_windows(window: object, stop_event: threading.Event) -> None:
    """Registers Ctrl+Shift+O on Windows to toggle overlay visibility without touching PoE 2."""
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    MOD_CONTROL = 0x0002
    MOD_SHIFT = 0x0004
    MOD_NOREPEAT = 0x4000
    VK_O = 0x4F
    WM_HOTKEY = 0x0312
    HOTKEY_ID = 1

    user32 = ctypes.windll.user32
    if not user32.RegisterHotKey(None, HOTKEY_ID, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_O):
        return

    visible = True
    msg = wintypes.MSG()
    PM_REMOVE = 0x0001
    try:
        while not stop_event.is_set():
            while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, PM_REMOVE):
                if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_ID:
                    visible = not visible
                    try:
                        if visible:
                            window.show()  # type: ignore[attr-defined]
                        else:
                            window.hide()  # type: ignore[attr-defined]
                    except Exception:
                        pass
            stop_event.wait(0.08)
    finally:
        user32.UnregisterHotKey(None, HOTKEY_ID)


def main() -> int:
    parser = argparse.ArgumentParser(description="Launch the ToS-safe exile-mcp PoE 2 overlay HUD.")
    parser.add_argument("--url", default=DEFAULT_URL, help=f"Overlay server URL (default: {DEFAULT_URL})")
    parser.add_argument("--width", type=int, default=440, help="Window width in pixels")
    parser.add_argument("--height", type=int, default=560, help="Window height in pixels")
    parser.add_argument("--x", type=int, default=24, help="Initial X position")
    parser.add_argument("--y", type=int, default=24, help="Initial Y position")
    parser.add_argument("--no-clipboard", action="store_true", help="Disable Windows Ctrl+C clipboard watcher")
    parser.add_argument("--no-hotkey", action="store_true", help="Disable Ctrl+Shift+O show/hide hotkey")
    parser.add_argument("--targets", default="", help="Optional comma-separated craft targets")
    args = parser.parse_args()

    try:
        import webview  # type: ignore[import-not-found]
    except ImportError:
        print(
            "pywebview is required for the frameless desktop overlay.\n"
            "Install it with:\n"
            "  pip install pywebview\n\n"
            f"Or open {args.url} directly in any browser on Windows, macOS, or Linux.",
            file=sys.stderr,
        )
        return 1

    targets = [t.strip() for t in args.targets.split(",") if t.strip()] if args.targets else None
    stop_event = threading.Event()

    window = webview.create_window(
        "exile-mcp Overlay",
        url=args.url,
        width=args.width,
        height=args.height,
        x=args.x,
        y=args.y,
        frameless=True,
        on_top=True,
        easy_drag=False,
        background_color="#0b0d13",
    )

    def on_start() -> None:
        if sys.platform == "win32" and not args.no_clipboard:
            t_clip = threading.Thread(
                target=clipboard_watcher_loop,
                args=(args.url, stop_event, 0.35, targets),
                daemon=True,
            )
            t_clip.start()

        if sys.platform == "win32" and not args.no_hotkey:
            t_key = threading.Thread(
                target=hotkey_loop_windows,
                args=(window, stop_event),
                daemon=True,
            )
            t_key.start()

    try:
        webview.start(on_start)
    finally:
        stop_event.set()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
