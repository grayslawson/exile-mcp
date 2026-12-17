# exile-mcp Overlay Companion (`apps/overlay/`)

A lightweight, **100% clean-room MIT**, **GGG ToS-safe** in-game HUD companion for Path of Exile 2.

## GGG ToS Safety

This overlay is strictly passive and read-only:

- **NEVER** reads PoE 2 process memory
- **NEVER** injects DLLs or hooks into the game client
- **NEVER** modifies game files
- **NEVER** sends keyboard or mouse input to PoE 2

What it **does**:

1. Reads clipboard text only after **you** press `Ctrl+C` (or `Ctrl+Alt+C`) on an item in-game, or when you paste (`Ctrl+V`) into the HUD.
2. Tails `logs/Client.txt` strictly read-only (`fs.openSync(..., "r")`) for zone changes, area levels, level-ups, deaths, and incoming whispers.
3. Serves a local-only HTTP + SSE companion on `http://127.0.0.1:4320` (loopback only — refuses `0.0.0.0`).

## Display Mode Requirement (Windows)

In Path of Exile 2 **Options → Graphics**, set **Display Mode** to **Windowed Fullscreen** (or **Windowed**). Exclusive fullscreen prevents any always-on-top WebView2 / PyWebView overlay window from rendering above the game.

## Quick Start

### 1. Start the companion server

Build first if running from source:

```powershell
npm run build
```

Start the overlay server (or via the `exile-mcp overlay` CLI hook once wired, or directly via Node):

```powershell
node -e "import('./dist/overlay/server.js').then(m => m.startOverlayServer({ port: 4320 }))"
```

### 2. Open the HUD

- **Option A — Browser HUD (Windows, macOS, Linux):**
  Open `http://127.0.0.1:4320` in your browser and press `Ctrl+V` anywhere in the page after copying an item in PoE 2.
- **Option B — Frameless Always-on-Top Windows HUD (`pywebview`):**
  ```powershell
  pip install pywebview
  python apps/overlay/launch-overlay.py
  ```

## Hotkeys & Controls

| Shortcut | Action |
|---|---|
| `Ctrl+C` / `Ctrl+Alt+C` (in PoE 2) | Copies item tooltip; the Windows launcher forwards it automatically to `127.0.0.1:4320/api/inspect` |
| `Ctrl+V` (in browser HUD) | Inspects pasted item immediately |
| `Ctrl+Shift+O` (Windows launcher) | Show / hide the overlay window |
| `` ` `` (backtick, when HUD focused) or `—` button | Collapse / expand the HUD to a compact zone/level bar |

## Environment Variables & Integration

| Variable | Purpose |
|---|---|
| `EXILE_MCP_CLIENT_TXT` | Override path to PoE 2 `logs/Client.txt` (auto-discovers Steam & Standalone default paths on Windows) |
| `EXILE_MCP_POB_BUILDS_DIR` | Override directory scanned for local PoB2 `.xml` builds (`src/pob/localDiscovery.ts`) |
| `EXILE_MCP_LIVE_COMPS` | Set to `0` to disable live Trade2 comp fetching when the "Live Trade2 comps" toggle is checked |

### Local HTTP Endpoints (`127.0.0.1:4320`)

- `GET /` — Serves `apps/overlay/index.html`
- `GET /api/status` — Returns current `Client.txt` zone/level/death state, tailer path, loaded PoB2 build, and local build list
- `GET /events` — Server-Sent Events (`state`, `log`, `inspect`, `build`)
- `POST /api/inspect` (and `POST /api/compare`) — Body `{ rawText, targets?, slot?, liveComps?, buildPath? }` (64 KB cap); returns parsed item (`parsePoe2Item`), prefix/suffix slot counts, offline price estimate (`pricePoe2Item`), optional `adviseMidCraft` next craft step, and optional PoB2 item-swap delta
- `POST /api/build` — Body `{ buildPath }`; loads or clears a local PoB2 `.xml` build for swap comparison
