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
import json
import os
from pathlib import Path
import re
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_URL = os.environ.get("EXILE_MCP_OVERLAY_URL", "http://127.0.0.1:4320")
MAX_ITEM_BYTES = 64 * 1024
HTTP_TIMEOUT_SEC = 12.0

GAME_EXE_PREFIX = "pathofexile"
GAME_WINDOW_TITLE = "path of exile 2"
GFN_EXE_PREFIX = "geforcenow"
GFN_WINDOW_SUBSTR = "geforce now"
OWN_PID = os.getpid()
CLIP_DEBOUNCE_SECONDS = 1.5
TOPMOST_REASSERT_SECONDS = 2.0
PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
MONITOR_DEFAULTTONULL = 0
WINDOW_ANCHOR_PATH = Path.home() / ".exile-mcp" / "overlay-window.json"

Anchor = tuple[int, int, str]  # (edge_x, top_y, "left" | "right")

if sys.platform == "win32":
    import ctypes
    from ctypes import wintypes

    class _MONITORINFO(ctypes.Structure):
        _fields_ = [
            ("cbSize", wintypes.DWORD),
            ("rcMonitor", wintypes.RECT),
            ("rcWork", wintypes.RECT),
            ("dwFlags", wintypes.DWORD),
        ]

    _user32 = ctypes.WinDLL("user32", use_last_error=True)
    _kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

    _user32.GetForegroundWindow.argtypes = []
    _user32.GetForegroundWindow.restype = wintypes.HWND

    _user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
    _user32.GetWindowTextLengthW.restype = ctypes.c_int

    _user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
    _user32.GetWindowTextW.restype = ctypes.c_int

    _user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
    _user32.GetWindowThreadProcessId.restype = wintypes.DWORD

    _kernel32.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    _kernel32.OpenProcess.restype = wintypes.HANDLE

    _kernel32.QueryFullProcessImageNameW.argtypes = [
        wintypes.HANDLE,
        wintypes.DWORD,
        wintypes.LPWSTR,
        ctypes.POINTER(wintypes.DWORD),
    ]
    _kernel32.QueryFullProcessImageNameW.restype = wintypes.BOOL

    _kernel32.CloseHandle.argtypes = [wintypes.HANDLE]
    _kernel32.CloseHandle.restype = wintypes.BOOL

    _user32.MonitorFromPoint.argtypes = [wintypes.POINT, wintypes.DWORD]
    _user32.MonitorFromPoint.restype = wintypes.HMONITOR

    _user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.POINTER(_MONITORINFO)]
    _user32.GetMonitorInfoW.restype = wintypes.BOOL

    _user32.IsIconic.argtypes = [wintypes.HWND]
    _user32.IsIconic.restype = wintypes.BOOL

    _user32.IsWindow.argtypes = [wintypes.HWND]
    _user32.IsWindow.restype = wintypes.BOOL

    _user32.IsWindowVisible.argtypes = [wintypes.HWND]
    _user32.IsWindowVisible.restype = wintypes.BOOL

    _user32.FindWindowW.argtypes = [wintypes.LPCWSTR, wintypes.LPCWSTR]
    _user32.FindWindowW.restype = wintypes.HWND

    _user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
    _user32.GetWindowRect.restype = wintypes.BOOL

    _user32.GetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int]
    _user32.GetWindowLongW.restype = wintypes.LONG

    _user32.SetWindowLongW.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.LONG]
    _user32.SetWindowLongW.restype = wintypes.LONG

    _user32.SetWindowPos.argtypes = [
        wintypes.HWND,
        wintypes.HWND,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.UINT,
    ]
    _user32.SetWindowPos.restype = wintypes.BOOL

    _user32.SetLayeredWindowAttributes.argtypes = [
        wintypes.HWND,
        wintypes.COLORREF,
        wintypes.BYTE,
        wintypes.DWORD,
    ]
    _user32.SetLayeredWindowAttributes.restype = wintypes.BOOL

    _user32.GetCursorPos.argtypes = [ctypes.POINTER(wintypes.POINT)]
    _user32.GetCursorPos.restype = wintypes.BOOL

    _user32.GetSystemMetrics.argtypes = [ctypes.c_int]
    _user32.GetSystemMetrics.restype = ctypes.c_int

    _user32.IsClipboardFormatAvailable.argtypes = [wintypes.UINT]
    _user32.IsClipboardFormatAvailable.restype = wintypes.BOOL

    _user32.OpenClipboard.argtypes = [wintypes.HWND]
    _user32.OpenClipboard.restype = wintypes.BOOL

    _user32.GetClipboardData.argtypes = [wintypes.UINT]
    _user32.GetClipboardData.restype = wintypes.HANDLE

    _user32.CloseClipboard.argtypes = []
    _user32.CloseClipboard.restype = wintypes.BOOL

    _kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    _kernel32.GlobalLock.restype = wintypes.LPVOID

    _kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    _kernel32.GlobalUnlock.restype = wintypes.BOOL

    _user32.RegisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int, wintypes.UINT, wintypes.UINT]
    _user32.RegisterHotKey.restype = wintypes.BOOL

    _user32.UnregisterHotKey.argtypes = [wintypes.HWND, ctypes.c_int]
    _user32.UnregisterHotKey.restype = wintypes.BOOL

    _user32.PeekMessageW.argtypes = [
        ctypes.POINTER(wintypes.MSG),
        wintypes.HWND,
        wintypes.UINT,
        wintypes.UINT,
        wintypes.UINT,
    ]
    _user32.PeekMessageW.restype = wintypes.BOOL

    _user32.TranslateMessage.argtypes = [ctypes.POINTER(wintypes.MSG)]
    _user32.TranslateMessage.restype = wintypes.BOOL

    _user32.DispatchMessageW.argtypes = [ctypes.POINTER(wintypes.MSG)]
    _user32.DispatchMessageW.restype = ctypes.c_ssize_t

    _user32.DefWindowProcW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
    _user32.DefWindowProcW.restype = ctypes.c_ssize_t

    _user32.PostQuitMessage.argtypes = [ctypes.c_int]
    _user32.PostQuitMessage.restype = None

    _kernel32.GetModuleHandleW.argtypes = [wintypes.LPCWSTR]
    _kernel32.GetModuleHandleW.restype = wintypes.HMODULE

    _user32.AddClipboardFormatListener.argtypes = [wintypes.HWND]
    _user32.AddClipboardFormatListener.restype = wintypes.BOOL

    _user32.RemoveClipboardFormatListener.argtypes = [wintypes.HWND]
    _user32.RemoveClipboardFormatListener.restype = wintypes.BOOL

    _user32.DestroyWindow.argtypes = [wintypes.HWND]
    _user32.DestroyWindow.restype = wintypes.BOOL

    _user32.UnregisterClassW.argtypes = [wintypes.LPCWSTR, wintypes.HINSTANCE]
    _user32.UnregisterClassW.restype = wintypes.BOOL

    _user32.RegisterClassExW.argtypes = [ctypes.c_void_p]
    _user32.RegisterClassExW.restype = wintypes.ATOM

    _user32.CreateWindowExW.argtypes = [
        wintypes.DWORD,
        wintypes.LPCWSTR,
        wintypes.LPCWSTR,
        wintypes.DWORD,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        ctypes.c_int,
        wintypes.HWND,
        wintypes.HMENU,
        wintypes.HINSTANCE,
        wintypes.LPVOID,
    ]
    _user32.CreateWindowExW.restype = wintypes.HWND

    _HWND_TOPMOST = wintypes.HWND(-1)
else:
    _user32 = None  # type: ignore[assignment]
    _kernel32 = None  # type: ignore[assignment]
    _HWND_TOPMOST = -1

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


def _is_game_window(title: str, exe: str) -> bool:
    """True only when the foreground window belongs to Path of Exile 2."""
    if exe:
        return exe.lower().startswith(GAME_EXE_PREFIX)
    return title.strip().lower() == GAME_WINDOW_TITLE


def _is_gfn_window(title: str, exe: str) -> bool:
    """True when the foreground window belongs to GeForce NOW (desktop app or browser)."""
    if exe and exe.lower().startswith(GFN_EXE_PREFIX):
        return True
    return GFN_WINDOW_SUBSTR in title.strip().lower()


def _hotkey_allowed(
    title: str,
    exe: str,
    pid: int,
    own_pid: int = OWN_PID,
    *,
    allow_gfn: bool = False,
) -> bool:
    """True while PoE 2, this overlay process, or (when opted in) GeForce NOW is foregrounded."""
    if pid and pid == own_pid:
        return True
    if _is_game_window(title, exe):
        return True
    return allow_gfn and _is_gfn_window(title, exe)


def _append_token_query(url: str, auth_token: str | None) -> str:
    if not auth_token or "token=" in url:
        return url
    sep = "&" if "?" in url else "?"
    return f"{url}{sep}token={urllib.parse.quote(auth_token, safe='')}"


def _foreground_window_info() -> tuple[str, str, int]:
    """Returns (title, exe_basename, pid) for the active foreground window."""
    if sys.platform != "win32":
        return ("", "", 0)
    hwnd = _user32.GetForegroundWindow()
    if not hwnd:
        return ("", "", 0)
    title = ""
    length = _user32.GetWindowTextLengthW(hwnd)
    if length > 0:
        buf = ctypes.create_unicode_buffer(length + 1)
        _user32.GetWindowTextW(hwnd, buf, length + 1)
        title = buf.value
    pid = wintypes.DWORD()
    _user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    exe = ""
    if pid.value:
        handle = _kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid.value)
        if handle:
            try:
                buf = ctypes.create_unicode_buffer(1024)
                size = wintypes.DWORD(len(buf))
                if _kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size)):
                    exe = Path(buf.value).name
            finally:
                _kernel32.CloseHandle(handle)
    return (title, exe, int(pid.value))


def _is_new_clip(text: str, now: float, last_text: str, last_at: float) -> bool:
    return text != last_text or (now - last_at) >= CLIP_DEBOUNCE_SECONDS


def _anchor_from_rect(rect: tuple[int, int, int, int], work: tuple[int, int, int, int] | None) -> Anchor:
    """Stores [edge_x, top_y, 'left'|'right'] anchored to whichever side of the monitor holds the window."""
    left, top, right, _bottom = rect
    if work is not None:
        mid = (work[0] + work[2]) // 2
        if (left + right) // 2 > mid:
            return (right, top, "right")
    return (left, top, "left")


def _origin_from_anchor(anchor: Anchor, size: tuple[int, int]) -> tuple[int, int]:
    edge_x, top_y, side = anchor
    return (edge_x - size[0], top_y) if side == "right" else (edge_x, top_y)


def _clamp_to_work_area(
    origin: tuple[int, int],
    size: tuple[int, int],
    work: tuple[int, int, int, int] | None,
) -> tuple[int, int]:
    if work is None:
        return origin
    left, top, right, bottom = work
    w, h = size
    x = max(left, min(origin[0], right - w))
    y = max(top, min(origin[1], bottom - h))
    return (x, y)


def _load_window_anchor(path: Path = WINDOW_ANCHOR_PATH) -> Anchor | None:
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        if not isinstance(raw, dict):
            return None
        anchor = raw.get("anchor")
        if not isinstance(anchor, (list, tuple)) or len(anchor) != 3:
            return None
        edge_x, top_y, side = anchor
        if side not in ("left", "right"):
            return None
        if isinstance(edge_x, bool) or isinstance(top_y, bool):
            return None
        return (int(edge_x), int(top_y), side)
    except Exception:
        return None


def _save_window_anchor(anchor: Anchor, path: Path = WINDOW_ANCHOR_PATH) -> None:
    """Atomically persists window anchor JSON (never persists click_through)."""
    tmp_path = path.with_name(f"{path.name}.{os.getpid()}.tmp")
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {"anchor": [int(anchor[0]), int(anchor[1]), anchor[2]]}
        tmp_path.write_text(json.dumps(payload), encoding="utf-8")
        os.replace(tmp_path, path)
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except Exception:
            pass


def _monitor_work_area_at(x: int, y: int) -> tuple[int, int, int, int] | None:
    if sys.platform != "win32":
        return None
    hmon = _user32.MonitorFromPoint(wintypes.POINT(int(x), int(y)), MONITOR_DEFAULTTONULL)
    if not hmon:
        return None
    info = _MONITORINFO()
    info.cbSize = ctypes.sizeof(_MONITORINFO)
    if not _user32.GetMonitorInfoW(hmon, ctypes.byref(info)):
        return None
    r = info.rcWork
    return (int(r.left), int(r.top), int(r.right), int(r.bottom))


def _persist_window_anchor_windows(hwnd: int, path: Path = WINDOW_ANCHOR_PATH) -> None:
    if sys.platform != "win32" or not hwnd:
        return
    if not _user32.IsWindow(hwnd) or _user32.IsIconic(hwnd) or not _user32.IsWindowVisible(hwnd):
        return
    rect = wintypes.RECT()
    if not _user32.GetWindowRect(hwnd, ctypes.byref(rect)):
        return
    cur = (int(rect.left), int(rect.top), int(rect.right), int(rect.bottom))
    work = _monitor_work_area_at((cur[0] + cur[2]) // 2, cur[1] + 8)
    if work is None:
        return
    _save_window_anchor(_anchor_from_rect(cur, work), path)


def read_windows_clipboard() -> str | None:
    if sys.platform != "win32":
        return None

    CF_UNICODETEXT = 13
    if not _user32.IsClipboardFormatAvailable(CF_UNICODETEXT):
        return None

    for _ in range(3):
        if _user32.OpenClipboard(None):
            try:
                handle = _user32.GetClipboardData(CF_UNICODETEXT)
                if not handle:
                    return None
                ptr = _kernel32.GlobalLock(handle)
                if not ptr:
                    return None
                try:
                    return ctypes.wstring_at(ptr)
                finally:
                    _kernel32.GlobalUnlock(handle)
            finally:
                _user32.CloseClipboard()
        time.sleep(0.02)
    return None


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
    pt = wintypes.POINT()
    if _user32.GetCursorPos(ctypes.byref(pt)):
        return int(pt.x), int(pt.y)
    return None


def _apply_click_through_windows(hwnd: int, enable: bool, alpha: int = 235) -> bool:
    """Applies WS_EX_TRANSPARENT | WS_EX_LAYERED so mouse clicks pass cleanly to PoE 2."""
    if sys.platform != "win32" or not hwnd:
        return False

    GWL_EXSTYLE = -20
    WS_EX_LAYERED = 0x00080000
    WS_EX_TRANSPARENT = 0x00000020
    WS_EX_NOACTIVATE = 0x08000000
    LWA_ALPHA = 0x00000002

    style = _user32.GetWindowLongW(hwnd, GWL_EXSTYLE)
    if enable:
        new_style = style | WS_EX_LAYERED | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE
    else:
        new_style = style & ~(WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)
    _user32.SetWindowLongW(hwnd, GWL_EXSTYLE, new_style)
    if enable:
        _user32.SetLayeredWindowAttributes(hwnd, 0, max(120, min(255, alpha)), LWA_ALPHA)
    return True


def _reassert_topmost_windows(hwnd: int) -> None:
    if sys.platform != "win32" or not hwnd:
        return
    if not _user32.IsWindow(hwnd) or _user32.IsIconic(hwnd) or not _user32.IsWindowVisible(hwnd):
        return
    SWP_NOMOVE = 0x0002
    SWP_NOSIZE = 0x0001
    SWP_NOACTIVATE = 0x0010
    _user32.SetWindowPos(hwnd, _HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE)


def _anchor_window_near_cursor(hwnd: int, width: int, height: int) -> None:
    """Positions the mini-HUD near the user cursor without stealing focus (SWP_NOACTIVATE)."""
    if sys.platform != "win32" or not hwnd:
        return
    pos = _get_cursor_pos_windows()
    if not pos:
        return
    screen_w = _user32.GetSystemMetrics(0) or 1920
    screen_h = _user32.GetSystemMetrics(1) or 1080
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
    _user32.SetWindowPos(hwnd, 0, int(x), int(y), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE)


def _find_overlay_hwnd(title: str) -> int:
    if sys.platform != "win32":
        return 0
    return int(_user32.FindWindowW(None, title) or 0)


def clipboard_poll_loop(
    base_url: str,
    stop_event: threading.Event,
    *,
    interval_sec: float = 0.35,
    on_item: object | None = None,
    forward_kwargs: dict[str, object] | None = None,
) -> None:
    last_text = ""
    last_at = 0.0
    kwargs = forward_kwargs or {}
    while not stop_event.is_set():
        try:
            title, exe, _pid = _foreground_window_info()
            if _is_game_window(title, exe):
                text = read_windows_clipboard()
                if text and looks_like_poe2_item(text):
                    now = time.monotonic()
                    if _is_new_clip(text, now, last_text, last_at):
                        last_text = text
                        last_at = now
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
    Gates clipboard reads on Path of Exile 2 being the foreground window so non-PoE2
    clipboard contents (passwords, chats) are never read. Falls back automatically
    to polling if AddClipboardFormatListener cannot be registered.
    """
    if sys.platform != "win32":
        return

    WM_CLIPBOARDUPDATE = 0x031D
    WM_DESTROY = 0x0002
    PM_REMOVE = 0x0001
    HWND_MESSAGE = wintypes.HWND(-3)

    WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)

    last_text: list[str] = [""]
    last_at: list[float] = [0.0]
    kwargs = forward_kwargs or {}

    def handle_update() -> None:
        title, exe, _pid = _foreground_window_info()
        if not _is_game_window(title, exe):
            return
        text = read_windows_clipboard()
        if not text or not looks_like_poe2_item(text):
            return
        now = time.monotonic()
        if not _is_new_clip(text, now, last_text[0], last_at[0]):
            return
        last_text[0] = text
        last_at[0] = now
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
            _user32.PostQuitMessage(0)
            return 0
        return int(_user32.DefWindowProcW(hwnd, msg, wparam, lparam))

    proc_ref = WNDPROC(wnd_proc)
    class_name = f"ExileMcpClipboardWatcher_{os.getpid()}"
    hinst = _kernel32.GetModuleHandleW(None)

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

    atom = _user32.RegisterClassExW(ctypes.byref(wc))
    if not atom:
        clipboard_poll_loop(base_url, stop_event, on_item=on_item, forward_kwargs=forward_kwargs)
        return

    hwnd = _user32.CreateWindowExW(0, class_name, "exile-mcp-clip", 0, 0, 0, 0, 0, HWND_MESSAGE, None, hinst, None)
    if not hwnd or not _user32.AddClipboardFormatListener(hwnd):
        if hwnd:
            _user32.DestroyWindow(hwnd)
        _user32.UnregisterClassW(class_name, hinst)
        clipboard_poll_loop(base_url, stop_event, on_item=on_item, forward_kwargs=forward_kwargs)
        return

    msg = wintypes.MSG()
    try:
        while not stop_event.is_set():
            while _user32.PeekMessageW(ctypes.byref(msg), hwnd, 0, 0, PM_REMOVE):
                _user32.TranslateMessage(ctypes.byref(msg))
                _user32.DispatchMessageW(ctypes.byref(msg))
            stop_event.wait(0.05)
    finally:
        _user32.RemoveClipboardFormatListener(hwnd)
        _user32.DestroyWindow(hwnd)
        _user32.UnregisterClassW(class_name, hinst)


def hotkey_loop_windows(
    window: object,
    base_url: str,
    stop_event: threading.Event,
    *,
    auth_token: str | None = None,
    window_title: str = "exile-mcp Overlay",
    tablet_grid: bool = False,
    allow_gfn_window: bool = False,
) -> None:
    """
    Dynamically registers hotkeys only while PoE 2, the overlay itself, or (for GFN tablet
    grid mode) GeForce NOW is foregrounded:
      - Standard HUD mode: Ctrl+Shift+O (fallback: Alt+Shift+O) toggle, Ctrl+Shift+A AI advice
      - Tablet Grid mode: Ctrl+Shift+T (fallback: Alt+Shift+T) toggle, Ctrl+Shift+G calibrate/click-through
    Also periodically re-asserts HWND_TOPMOST (~2s) and persists the window anchor (standard mode).
    """
    if sys.platform != "win32":
        return

    MOD_ALT = 0x0001
    MOD_CONTROL = 0x0002
    MOD_SHIFT = 0x0004
    MOD_NOREPEAT = 0x4000
    VK_O = 0x4F
    VK_A = 0x41
    VK_T = 0x54
    VK_G = 0x47
    WM_HOTKEY = 0x0312
    HOTKEY_TOGGLE_ID = 1
    HOTKEY_AI_ID = 2
    HOTKEY_INTERACT_ID = 3
    PM_REMOVE = 0x0001

    has_toggle = False
    has_ai = False
    has_interact = False

    def register_all() -> None:
        nonlocal has_toggle, has_ai, has_interact
        if tablet_grid:
            if not has_toggle:
                has_toggle = bool(
                    _user32.RegisterHotKey(None, HOTKEY_TOGGLE_ID, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_T)
                    or _user32.RegisterHotKey(None, HOTKEY_TOGGLE_ID, MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_T)
                )
            if not has_interact:
                has_interact = bool(
                    _user32.RegisterHotKey(None, HOTKEY_INTERACT_ID, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_G)
                    or _user32.RegisterHotKey(None, HOTKEY_INTERACT_ID, MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_G)
                )
        else:
            if not has_toggle:
                has_toggle = bool(
                    _user32.RegisterHotKey(None, HOTKEY_TOGGLE_ID, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_O)
                    or _user32.RegisterHotKey(None, HOTKEY_TOGGLE_ID, MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_O)
                )
            if not has_ai:
                has_ai = bool(
                    _user32.RegisterHotKey(None, HOTKEY_AI_ID, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_A)
                    or _user32.RegisterHotKey(None, HOTKEY_AI_ID, MOD_ALT | MOD_SHIFT | MOD_NOREPEAT, VK_A)
                )

    def unregister_all() -> None:
        nonlocal has_toggle, has_ai, has_interact
        if has_toggle:
            _user32.UnregisterHotKey(None, HOTKEY_TOGGLE_ID)
            has_toggle = False
        if has_ai:
            _user32.UnregisterHotKey(None, HOTKEY_AI_ID)
            has_ai = False
        if has_interact:
            _user32.UnregisterHotKey(None, HOTKEY_INTERACT_ID)
            has_interact = False

    visible = True
    click_through = tablet_grid
    msg = wintypes.MSG()
    last_topmost_at = 0.0
    try:
        while not stop_event.is_set():
            title, exe, pid = _foreground_window_info()
            if _hotkey_allowed(title, exe, pid, allow_gfn=allow_gfn_window or tablet_grid):
                register_all()
            else:
                unregister_all()

            now = time.monotonic()
            if now - last_topmost_at >= TOPMOST_REASSERT_SECONDS:
                last_topmost_at = now
                hwnd = _find_overlay_hwnd(window_title)
                if hwnd:
                    _reassert_topmost_windows(hwnd)
                    if not tablet_grid:
                        _persist_window_anchor_windows(hwnd)

            while _user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, PM_REMOVE):
                if msg.message == WM_HOTKEY and msg.wParam == HOTKEY_TOGGLE_ID:
                    visible = not visible
                    try:
                        if visible:
                            window.show()  # type: ignore[attr-defined]
                        else:
                            window.hide()  # type: ignore[attr-defined]
                    except Exception:
                        pass
                elif msg.message == WM_HOTKEY and msg.wParam == HOTKEY_INTERACT_ID and tablet_grid:
                    click_through = not click_through
                    hwnd = _find_overlay_hwnd(window_title)
                    if hwnd:
                        _apply_click_through_windows(hwnd, click_through, alpha=255 if not click_through else 245)
                elif msg.message == WM_HOTKEY and msg.wParam == HOTKEY_AI_ID and not tablet_grid:
                    threading.Thread(
                        target=post_ai_advise,
                        args=(base_url,),
                        kwargs={"auth_token": auth_token},
                        daemon=True,
                    ).start()
            stop_event.wait(0.08)
    finally:
        unregister_all()


def main() -> int:
    parser = argparse.ArgumentParser(description="Launch the ToS-safe exile-mcp PoE 2 overlay HUD.")
    parser.add_argument("--url", default=DEFAULT_URL, help=f"Overlay server URL (default: {DEFAULT_URL})")
    parser.add_argument("--host", default="", help="Optional overlay server host override")
    parser.add_argument("--port", type=int, default=0, help="Optional overlay server port override")
    parser.add_argument("--width", type=int, default=440, help="Window width in pixels")
    parser.add_argument("--height", type=int, default=560, help="Window height in pixels")
    parser.add_argument("--x", type=int, default=24, help="Initial X position")
    parser.add_argument("--y", type=int, default=24, help="Initial Y position")
    parser.add_argument("--no-clipboard", action="store_true", help="Disable Windows Ctrl+C clipboard watcher")
    parser.add_argument("--no-hotkey", action="store_true", help="Disable global hotkeys")
    parser.add_argument("--targets", default="", help="Optional comma-separated craft targets")
    parser.add_argument("--live-comps", action="store_true", help="Forward liveComps=true on clipboard inspect")
    parser.add_argument("--auth-token", "--token", dest="auth_token", default=os.environ.get("EXILE_MCP_OVERLAY_TOKEN", ""), help="Optional Bearer token")
    parser.add_argument("--league", default=os.environ.get("EXILE_MCP_LEAGUE", ""), help="Optional PoE 2 league name")
    parser.add_argument("--build-path", default="", help="Optional PoB2 .xml build path to forward")
    parser.add_argument("--mini-hud", action="store_true", help="Enable click-through cursor-anchored mini-HUD mode")
    parser.add_argument("--tablet-grid", action="store_true", help="Launch transparent click-through Tablet Tab Grid overlay (GFN-ready)")
    parser.add_argument("--allow-gfn-window", action="store_true", help="Keep hotkeys active while GeForce NOW is foregrounded")
    parser.add_argument("--ocr", action="store_true", help="Enable opt-in passive hover-dwell / Alt local OCR helper")
    args = parser.parse_args()

    base_url = args.url
    if args.host or args.port:
        parsed = urllib.parse.urlparse(args.url)
        host = args.host or parsed.hostname or "127.0.0.1"
        port = args.port or parsed.port or 4320
        scheme = parsed.scheme or "http"
        base_url = f"{scheme}://{host}:{port}"

    try:
        import webview  # type: ignore[import-not-found]
    except ImportError:
        print(
            "pywebview is required for the frameless desktop overlay.\n"
            "Install it with:\n"
            "  pip install pywebview\n\n"
            f"Or open {base_url}{'/tablet-grid' if args.tablet_grid else ''} directly in any browser on Windows, macOS, or Linux.",
            file=sys.stderr,
        )
        return 1

    targets = [t.strip() for t in args.targets.split(",") if t.strip()] if args.targets else None
    auth_token = args.auth_token.strip() or None
    league = args.league.strip() or None
    build_path = args.build_path.strip() or None
    stop_event = threading.Event()
    is_tablet_grid = bool(args.tablet_grid)
    window_title = "exile-mcp Tablet Grid" if is_tablet_grid else "exile-mcp Overlay"

    if is_tablet_grid:
        screen_w = int(_user32.GetSystemMetrics(0)) if sys.platform == "win32" else 1920
        screen_h = int(_user32.GetSystemMetrics(1)) if sys.platform == "win32" else 1080
        width, height = screen_w or 1920, screen_h or 1080
        initial_x, initial_y = 0, 0
        target_url = _append_token_query(base_url.rstrip("/") + "/tablet-grid", auth_token)
    else:
        width = min(args.width, 360) if args.mini_hud else args.width
        height = min(args.height, 260) if args.mini_hud else args.height
        initial_x, initial_y = args.x, args.y
        saved_anchor = _load_window_anchor()
        if saved_anchor is not None:
            origin = _origin_from_anchor(saved_anchor, (width, height))
            work = _monitor_work_area_at(origin[0] + width // 2, origin[1] + 8)
            if work is not None:
                initial_x, initial_y = _clamp_to_work_area(origin, (width, height), work)
        target_url = _append_token_query(base_url, auth_token)

    window = webview.create_window(
        window_title,
        url=target_url,
        width=width,
        height=height,
        x=initial_x,
        y=initial_y,
        frameless=True,
        on_top=True,
        transparent=is_tablet_grid,
        easy_drag=False,
        background_color="#000000" if is_tablet_grid else "#0b0d13",
    )

    forward_kwargs: dict[str, object] = {
        "targets": targets,
        "live_comps": bool(args.live_comps),
        "auth_token": auth_token,
        "league": league,
        "build_path": build_path,
    }

    def on_item_mini_hud() -> None:
        if not args.mini_hud or is_tablet_grid or sys.platform != "win32":
            return
        hwnd = _find_overlay_hwnd(window_title)
        if hwnd:
            _anchor_window_near_cursor(hwnd, width, height)

    def on_start() -> None:
        if (args.mini_hud or is_tablet_grid) and sys.platform == "win32":
            def apply_click_through_style() -> None:
                for _ in range(20):
                    hwnd = _find_overlay_hwnd(window_title)
                    if hwnd:
                        _apply_click_through_windows(hwnd, True, alpha=245 if is_tablet_grid else 235)
                        return
                    stop_event.wait(0.15)
            threading.Thread(target=apply_click_through_style, daemon=True).start()

        if sys.platform == "win32" and not args.no_clipboard and not is_tablet_grid:
            t_clip = threading.Thread(
                target=clipboard_event_loop_windows,
                args=(base_url, stop_event),
                kwargs={"on_item": on_item_mini_hud, "forward_kwargs": forward_kwargs},
                daemon=True,
            )
            t_clip.start()

        if sys.platform == "win32" and not args.no_hotkey:
            t_key = threading.Thread(
                target=hotkey_loop_windows,
                args=(window, base_url, stop_event),
                kwargs={
                    "auth_token": auth_token,
                    "window_title": window_title,
                    "tablet_grid": is_tablet_grid,
                    "allow_gfn_window": bool(args.allow_gfn_window or is_tablet_grid),
                },
                daemon=True,
            )
            t_key.start()

        if args.ocr and not is_tablet_grid:
            try:
                import ocr_worker  # type: ignore[import-not-found]
                t_ocr = threading.Thread(
                    target=ocr_worker.run_ocr_loop,
                    kwargs={
                        "base_url": base_url,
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
        if sys.platform == "win32" and not is_tablet_grid:
            hwnd = _find_overlay_hwnd(window_title)
            if hwnd:
                _persist_window_anchor_windows(hwnd)
        stop_event.set()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
