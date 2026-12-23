#!/usr/bin/env python3
"""
Optional lightweight frameless always-on-top WebView wrapper for the exile-mcp PoE 2 overlay.

100% GGG ToS-safe:
- NEVER reads game memory, NEVER injects DLLs, NEVER modifies game files, NEVER sends input to PoE 2.
- Uses Win32 WM_CLIPBOARDUPDATE (with safe polling fallback) to detect standard OS clipboard text
  when the user presses Ctrl+C in-game and forwards valid PoE 2 item blocks (including localized tooltips)
  to the local companion server at http://127.0.0.1:4320/api/inspect.
- Optional click-through cursor-anchored mini-HUD mode (WS_EX_TRANSPARENT | WS_EX_LAYERED).
- Registers Ctrl+Shift+O (show/hide overlay window) and Ctrl+Shift+A (ask AI sidecar for verdict).
- Optional opt-in passive hover-dwell / Alt screen-region OCR sidecar (--ocr).

Requirements:
  pip install pywebview
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import threading
import time
import urllib.error
import urllib.request

DEFAULT_URL = os.environ.get("EXILE_MCP_OVERLAY_URL", "http://127.0.0.1:4320")
MAX_ITEM_BYTES = 64 * 1024
HTTP_TIMEOUT_SEC = 12.0

LOCALIZED_ITEM_CLASS_LABELS = frozenset({
    "item class",
    "物品类别",
    "物品種類",
    "アイテムクラス",
    "아이템 종류",
    "класс предмета",
    "ประเภทไอเทม",
    "ประเภทไอเท็ม",
    "คลาสไอเทม",
    "classe do item",
    "gegenstandsklasse",
    "classe d'objet",
    "clase de objeto",
})

LOCALIZED_RARITY_LABELS = frozenset({
    "rarity",
    "稀有度",
    "レアリティ",
    "희귀도",
    "редкость",
    "ความหายาก",
    "raridade",
    "seltenheit",
    "rareté",
    "rareza",
    "rzadkość",
})

_HEADER_LINE_RE = re.compile(r"^\s*([^:：]{1,48}?)\s*[:：]\s*(.+?)\s*$")


def _extract_label(line: str) -> str | None:
    m = _HEADER_LINE_RE.match(line)
    if not m:
        return None
    return re.sub(r"\s+", " ", m.group(1)).strip().lower()


def looks_like_poe2_item(text: str) -> bool:
    """Detects English and localized PoE 2 tooltip clipboard text (matching src/crafting/parser.ts)."""
    if not text or len(text.encode("utf-8", errors="ignore")) > MAX_ITEM_BYTES:
        return False
    lines = [line.strip() for line in text.replace("\r\n", "\n").split("\n") if line.strip()]
    if len(lines) < 3:
        return False
    first_label = _extract_label(lines[0])
    if not first_label or first_label not in LOCALIZED_ITEM_CLASS_LABELS:
        return False
    has_rarity = any((_extract_label(line) in LOCALIZED_RARITY_LABELS) for line in lines[1:6])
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


def _build_headers(auth_token: str | None) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if auth_token:
        headers["Authorization"] = f"Bearer {auth_token}"
    return headers


def post_item_to_server(
    base_url: str,
    raw_text: str,
    *,
    targets: list[str] | None = None,
    live_comps: bool = False,
    auth_token: str | None = None,
    league: str | None = None,
    build_path: str | None = None,
    source: str = "clipboard",
    timeout_sec: float = HTTP_TIMEOUT_SEC,
) -> bool:
    endpoint = base_url.rstrip("/") + "/api/inspect"
    payload: dict[str, object] = {
        "rawText": raw_text,
        "broadcast": True,
        "source": source,
    }
    if targets:
        payload["targets"] = targets
    if live_comps:
        payload["liveComps"] = True
    if league:
        payload["league"] = league
    if build_path:
        payload["buildPath"] = build_path
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=data,
        headers=_build_headers(auth_token),
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            resp.read()
        return True
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def post_ai_advise(
    base_url: str,
    *,
    auth_token: str | None = None,
    force_refresh: bool = False,
    timeout_sec: float = HTTP_TIMEOUT_SEC,
) -> bool:
    endpoint = base_url.rstrip("/") + "/api/ai/advise"
    payload: dict[str, object] = {"forceRefresh": force_refresh}
    data = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=data,
        headers=_build_headers(auth_token),
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_sec) as resp:
            resp.read()
        return True
    except (urllib.error.URLError, TimeoutError, OSError):
        return False


def _get_cursor_pos_windows() -> tuple[int, int] | None:
    if sys.platform != "win32":
        return None
    import ctypes
    from ctypes import wintypes

    pt = wintypes.POINT()
    if ctypes.windll.user32.GetCursorPos(ctypes.byref(pt)):
        return int(pt.x), int(pt.y)
    return None


def _apply_click_through_windows(hwnd: int, enable: bool, alpha: int = 235) -> bool:
    """Applies WS_EX_TRANSPARENT | WS_EX_LAYERED so mouse clicks pass cleanly to PoE 2."""
    if sys.platform != "win32" or not hwnd:
        return False
    import ctypes

    GWL_EXSTYLE = -20
    WS_EX_LAYERED = 0x00080000
    WS_EX_TRANSPARENT = 0x00000020
    WS_EX_NOACTIVATE = 0x08000000
    LWA_ALPHA = 0x00000002

    user32 = ctypes.windll.user32
    style = user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    if enable:
        new_style = style | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE
    else:
        new_style = style & ~(WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)
    user32.SetWindowLongW(hwnd, GWL_EXSTYLE, new_style)
    if enable:
        user32.SetLayeredWindowAttributes(hwnd, 0, max(120, min(255, alpha)), LWA_ALPHA)
    return True


def _anchor_window_near_cursor(hwnd: int, width: int, height: int) -> None:
    """Positions the mini-HUD near the user cursor without stealing focus (SWP_NOACTIVATE)."""
    if sys.platform != "win32" or not hwnd:
        return
    import ctypes

    pos = _get_cursor_pos_windows()
    if not pos:
        return
    user32 = ctypes.windll.user32
    screen_w = user32.GetSystemMetrics(0) or 1920
    screen_h = user32.GetSystemMetrics(1) or 1080
    offset_x, offset_y = 22, 18
    x = pos[0] + offset_x
    y = pos[1] + offset_y
    if x + width > screen_w - 12:
        x = max(12, pos[0] - width - offset_x)
    if y + height > screen_h - 12:
        y = max(12, screen_h - height - 12)
    SWP_NOSIZE = 0x0001
    SWP_NOZORDER = 0x0004
    SWP_NOACTIVATE = 0x0010
    user32.SetWindowPos(hwnd, 0, int(x), int(y), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)


def _find_overlay_hwnd(title: str) -> int:
    if sys.platform != "win32":
        return 0
    import ctypes

    return int(ctypes.windll.user32.FindWindowW(None, title) or 0)


def clipboard_poll_loop(
    base_url: str,
    stop_event: threading.Event,
    *,
    interval_sec: float = 0.35,
    on_item: object | None = None,
    forward_kwargs: dict[str, object] | None = None,
) -> None:
    last_hash: str | None = None
    kwargs = forward_kwargs or {}
    while not stop_event.is_set():
        try:
            text = read_windows_clipboard()
            if text and looks_like_poe2_item(text):
                digest = hashlib.sha256(text.encode("utf-8", errors="ignore")).hexdigest()
                if digest != last_hash:
                    last_hash = digest
                    post_item_to_server(base_url, text, **kwargs)  # type: ignore[arg-type]
                    if callable(on_item):
                        on_item()
        except Exception:
            pass
        stop_event.wait(interval_sec)


def clipboard_event_loop_windows(
    base_url: str,
    stop_event: threading.Event,
    *,
    on_item: object | None = None,
    forward_kwargs: dict[str, object] | None = None,
) -> None:
    """
    Event-driven Win32 WM_CLIPBOARDUPDATE listener using a message-only window.
    Falls back automatically to polling if AddClipboardFormatListener cannot be registered.
    """
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    WM_CLIPBOARDUPDATE = 0x031D
    WM_DESTROY = 0x0002
    PM_REMOVE = 0x0001
    HWND_MESSAGE = wintypes.HWND(-3)

    user32 = ctypes.windll.user32
    kernel32 = ctypes.windll.kernel32
    WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

    last_hash: list[str | None] = [None]
    kwargs = forward_kwargs or {}

    def handle_update() -> None:
        text = read_windows_clipboard()
        if not text or not looks_like_poe2_item(text):
            return
        digest = hashlib.sha256(text.encode("utf-8", errors="ignore")).hexdigest()
        if digest == last_hash[0]:
            return
        last_hash[0] = digest
        threading.Thread(
            target=post_item_to_server,
            args=(base_url, text),
            kwargs=kwargs,
            daemon=True,
        ).start()
        if callable(on_item):
            on_item()

    def wnd_proc(hwnd: int, msg: int, wparam: int, lparam: int) -> int:
        if msg == WM_CLIPBOARDUPDATE:
            try:
                handle_update()
            except Exception:
                pass
            return 0
        if msg == WM_DESTROY:
            user32.PostQuitMessage(0)
            return 0
        return int(user32.DefWindowProcW(hwnd, msg, wparam, lparam))

    proc_ref = WNDPROC(wnd_proc)
    class_name = f"ExileMcpClipboardWatcher_{os.getpid()}"
    hinst = kernel32.GetModuleHandleW(None)

    class WNDCLASSEXW(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.UINT),
            ("style", wintypes.UINT),
            ("lpfnWndProc", WNDPROC),
            ("cbClsExtra", ctypes.c_int),
            ("cbWndExtra", ctypes.c_int),
            ("hInstance", wintypes.HINSTANCE),
            ("hIcon", wintypes.HICON),
            ("hCursor", wintypes.HCURSOR),
            ("hbrBackground", wintypes.HBRUSH),
            ("lpszMenuName", wintypes.LPCWSTR),
            ("lpszClassName", wintypes.LPCWSTR),
            ("hIconSm", wintypes.HICON),
        ]

    wc = WNDCLASSEXW()
    wc.cbSize = ctypes.sizeof(WNDCLASSEXW)
    wc.lpfnWndProc = proc_ref
    wc.hInstance = hinst
    wc.lpszClassName = class_name

    atom = user32.RegisterClassExW(ctypes.byref(wc))
    if not atom:
        clipboard_poll_loop(base_url, stop_event, on_item=on_item, forward_kwargs=forward_kwargs)
        return

    hwnd = user32.CreateWindowExW(0, class_name, "exile-mcp-clip", 0, 0, 0, 0, 0, HWND_MESSAGE, None, hinst, None)
    if not hwnd or not user32.AddClipboardFormatListener(hwnd):
        if hwnd:
            user32.DestroyWindow(hwnd)
        user32.UnregisterClassW(class_name, hinst)
        clipboard_poll_loop(base_url, stop_event, on_item=on_item, forward_kwargs=forward_kwargs)
        return

    msg = wintypes.MSG()
    try:
        while not stop_event.is_set():
            while user32.PeekMessageW(ctypes.byref(msg), hwnd, 0, 0, PM_REMOVE):
                user32.TranslateMessage(ctypes.byref(msg))
                user32.DispatchMessageW(ctypes.byref(msg))
            stop_event.wait(0.05)
    finally:
        user32.RemoveClipboardFormatListener(hwnd)
        user32.DestroyWindow(hwnd)
        user32.UnregisterClassW(class_name, hinst)


def hotkey_loop_windows(
    window: object,
    base_url: str,
    stop_event: threading.Event,
    *,
    auth_token: str | None = None,
) -> None:
    """
    Registers:
      - Ctrl+Shift+O: toggle overlay visibility
      - Ctrl+Shift+A: ask AI advisory sidecar for verdict on current item
    """
    if sys.platform != "win32":
        return
    import ctypes
    from ctypes import wintypes

    MOD_CONTROL = 0x0002
    MOD_SHIFT = 0x0004
    MOD_NOREPEAT = 0x4000
    VK_O = 0x4F
    VK_A = 0x41
    WM_HOTKEY = 0x0312
    HOTKEY_TOGGLE_ID = 1
    HOTKEY_AI_ID = 2

    user32 = ctypes.windll.user32
    has_toggle = bool(user32.RegisterHotKey(None, HOTKEY_TOGGLE_ID, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_O))
    has_ai = bool(user32.RegisterHotKey(None, HOTKEY_AI_ID, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_A))
    if not has_toggle and not has_ai:
        return

    visible = True
    msg = wintypes.MSG()
    PM_REMOVE = 0x0001
    try:
        while not stop_event.is_set():
            while user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, PM_REMOVE):
                if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_TOGGLE_ID:
                    visible = not visible
                    try:
                        if visible:
                            window.show()  # type: ignore[attr-defined]
                        else:
                            window.hide()  # type: ignore[attr-defined]
                    except Exception:
                        pass
                elif msg.message == WM_HOTKEY and msg.wParam == HOTKEY_AI_ID:
                    threading.Thread(
                        target=post_ai_advise,
                        args=(base_url,),
                        kwargs={"auth_token": auth_token},
                        daemon=True,
                    ).start()
            stop_event.wait(0.08)
    finally:
        if has_toggle:
            user32.UnregisterHotKey(None, HOTKEY_TOGGLE_ID)
        if has_ai:
            user32.UnregisterHotKey(None, HOTKEY_AI_ID)


def main() -> int:
    parser = argparse.ArgumentParser(description="Launch the ToS-safe exile-mcp PoE 2 overlay HUD.")
    parser.add_argument("--url", default=DEFAULT_URL, help=f"Overlay server URL (default: {DEFAULT_URL})")
    parser.add_argument("--width", type=int, default=440, help="Window width in pixels")
    parser.add_argument("--height", type=int, default=560, help="Window height in pixels")
    parser.add_argument("--x", type=int, default=24, help="Initial X position")
    parser.add_argument("--y", type=int, default=24, help="Initial Y position")
    parser.add_argument("--no-clipboard", action="store_true", help="Disable Windows Ctrl+C clipboard watcher")
    parser.add_argument("--no-hotkey", action="store_true", help="Disable Ctrl+Shift+O / Ctrl+Shift+A hotkeys")
    parser.add_argument("--targets", default="", help="Optional comma-separated craft targets")
    parser.add_argument("--live-comps", action="store_true", help="Forward liveComps=true on clipboard inspect")
    parser.add_argument("--auth-token", default=os.environ.get("EXILE_MCP_OVERLAY_TOKEN", ""), help="Optional Bearer token")
    parser.add_argument("--league", default=os.environ.get("EXILE_MCP_LEAGUE", ""), help="Optional PoE 2 league name")
    parser.add_argument("--build-path", default="", help="Optional PoB2 .xml build path to forward")
    parser.add_argument("--mini-hud", action="store_true", help="Enable click-through cursor-anchored mini-HUD mode")
    parser.add_argument("--ocr", action="store_true", help="Enable opt-in passive hover-dwell / Alt local OCR helper")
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
    auth_token = args.auth_token.strip() or None
    league = args.league.strip() or None
    build_path = args.build_path.strip() or None
    stop_event = threading.Event()
    window_title = "exile-mcp Overlay"

    width = min(args.width, 360) if args.mini_hud else args.width
    height = min(args.height, 260) if args.mini_hud else args.height

    window = webview.create_window(
        window_title,
        url=f"{args.url}?token={auth_token}" if auth_token and "token=" not in args.url else args.url,
        width=width,
        height=height,
        x=args.x,
        y=args.y,
        frameless=True,
        on_top=True,
        easy_drag=False,
        background_color="#0b0d13",
    )

    forward_kwargs: dict[str, object] = {
        "targets": targets,
        "live_comps": bool(args.live_comps),
        "auth_token": auth_token,
        "league": league,
        "build_path": build_path,
    }

    def on_item_mini_hud() -> None:
        if not args.mini_hud or sys.platform != "win32":
            return
        hwnd = _find_overlay_hwnd(window_title)
        if hwnd:
            _anchor_window_near_cursor(hwnd, width, height)

    def on_start() -> None:
        if args.mini_hud and sys.platform == "win32":
            def apply_mini_style() -> None:
                for _ in range(20):
                    hwnd = _find_overlay_hwnd(window_title)
                    if hwnd:
                        _apply_click_through_windows(hwnd, True)
                        return
                    stop_event.wait(0.15)
            threading.Thread(target=apply_mini_style, daemon=True).start()

        if sys.platform == "win32" and not args.no_clipboard:
            t_clip = threading.Thread(
                target=clipboard_event_loop_windows,
                args=(args.url, stop_event),
                kwargs={"on_item": on_item_mini_hud, "forward_kwargs": forward_kwargs},
                daemon=True,
            )
            t_clip.start()

        if sys.platform == "win32" and not args.no_hotkey:
            t_key = threading.Thread(
                target=hotkey_loop_windows,
                args=(window, args.url, stop_event),
                kwargs={"auth_token": auth_token},
                daemon=True,
            )
            t_key.start()

        if args.ocr:
            try:
                import ocr_worker  # type: ignore[import-not-found]
                t_ocr = threading.Thread(
                    target=ocr_worker.run_ocr_loop,
                    kwargs={
                        "base_url": args.url,
                        "stop_event": stop_event,
                        "auth_token": auth_token,
                        "live_comps": bool(args.live_comps),
                        "league": league,
                    },
                    daemon=True,
                )
                t_ocr.start()
            except Exception as exc:
                print(f"OCR worker disabled: {exc}", file=sys.stderr)

    try:
        webview.start(on_start)
    finally:
        stop_event.set()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
