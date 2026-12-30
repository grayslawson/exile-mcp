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

## GeForce NOW (Steam Overlay Browser) Setup

GeForce NOW runs PoE 2 in a cloud VM, so a local clipboard watcher and `Client.txt` tailer cannot see the game. The HUD instead runs as a web page you open in the Steam Overlay browser (`Shift+Tab`) and you paste items into it. Still passive: no memory reads, injection, or input automation.

1. Start the server in GFN mode (generates a random 32-byte token and prints a tokenized URL locally; never share it):

   ```powershell
   exile-mcp overlay --mode gfn
   ```

2. Expose it with a tunnel (keeps the server bound to `127.0.0.1`), e.g.:

   ```powershell
   cloudflared tunnel --url http://127.0.0.1:4320
   ```

   Tailscale Funnel or a homelab reverse proxy work too. Binding a non-loopback host (`0.0.0.0`) is only allowed in `gfn` mode with a token; every request (`/`, `/api/*`, `/events`) needs `?token=<tok>` or `Authorization: Bearer <tok>`, otherwise it gets `401`.

3. Open `<tunnel-url>/?token=<token>` once in the Steam Overlay browser and pin it. The page passes the token on its API and event calls.
4. In game: `Ctrl+C` on an item, `Shift+Tab`, `Ctrl+V` in the page. It inspects automatically, with no button click.

## GeForce NOW Tablet Tab Price & Triage Overlay

Drop Precursor Tablets into a **public, unpriced premium stash tab** (12×12 or 24×24 quad) inside PoE 2 on GeForce NOW. `exile-mcp` reads the tab directly from GGG's official Trade2 API (or optional OAuth Stash API) with exact `(x, y)` coordinates — no local `Client.txt`, no remote file access, and no OCR needed.

1. Open the main HUD (`http://127.0.0.1:4320/`), enter your `AccountName#1234`, tab name, and pick the league from the live dropdown in **Tablet Tab Overlay (GFN-ready)**, then click **Refresh Tab**.
2. Open the transparent click-through grid at **`http://127.0.0.1:4320/tablet-grid`** (or launch via the Tauri desktop app / `python apps/overlay/launch-overlay.py --tablet-grid`).
3. Hotkeys (with conflict fallback chains + env overrides `EXILE_MCP_TABLET_GRID_HOTKEY` / `EXILE_MCP_TABLET_CALIBRATE_HOTKEY`):
   - `Ctrl+Shift+T` (fallback: `Alt+Shift+T`) — show / hide the Tablet Grid overlay
   - `Ctrl+Shift+G` (fallback: `Alt+Shift+G`) — toggle interactive / calibration mode over GeForce NOW or PoE 2
4. AI agents can read the latest evaluated snapshot anytime via the MCP resource **`exile-mcp://overlay/tablet-tab`**.

*Note on GeForce NOW VM limits:* Nvidia isolates the remote VM filesystem and blocks File Explorer / `Client.txt` tailing (and `Alt+Tab` stays local). Only clipboard text (`Ctrl+C` → `Shift+Tab` Steam Overlay → `Ctrl+V`) and official GGG APIs (Trade2 public tabs / OAuth stash API / cloud loot filters) work inside GeForce NOW.

## Hotkeys & Controls

| Shortcut | Action |
|---|---|
| `Ctrl+C` / `Ctrl+Alt+C` (in PoE 2) | Copies item tooltip; the Windows launcher forwards it automatically to `127.0.0.1:4320/api/inspect` |
| `Ctrl+V` (in browser HUD) | Inspects pasted item immediately |
| `Ctrl+Shift+O` (fallback: `Alt+Shift+O`, Windows launcher) | Show / hide the overlay window |
| `Ctrl+Shift+T` (fallback: `Alt+Shift+T`) | Show / hide the Tablet Tab Grid overlay |
| `Ctrl+Shift+G` (fallback: `Alt+Shift+G`) | Toggle interactive / calibration mode on the Tablet Grid |
| `` ` `` (backtick, when HUD focused) or `—` button | Collapse / expand the HUD to a compact zone/level bar |

## Environment Variables & Integration

| Variable | Purpose |
|---|---|
| `EXILE_MCP_CLIENT_TXT` | Override path to PoE 2 `logs/Client.txt` (auto-discovers Steam & Standalone default paths on Windows) |
| `EXILE_MCP_POB_BUILDS_DIR` | Override directory scanned for local PoB2 `.xml` builds (`src/pob/localDiscovery.ts`) |
| `EXILE_MCP_LIVE_COMPS` | Set to `0` to disable live Trade2 comp fetching when the "Live Trade2 comps" toggle is checked |

### Local HTTP Endpoints (`127.0.0.1:4320`)

- `GET /` — Serves `apps/overlay/index.html`
- `GET /tablet-grid` — Serves `apps/overlay/tablet-grid.html` (transparent `%vh`-scaled 12×12 / 24×24 grid)
- `GET /api/leagues` — Returns live PoE 2 leagues from Trade2 `/api/trade2/data/leagues` (24h cached)
- `GET /api/stash/tablets` — Returns tablet tab config, latest evaluated snapshot, and available leagues
- `POST /api/stash/tablets/config` — Persists tab settings and calibration (strips any secrets)
- `POST /api/stash/tablets/refresh` — Fetches the public unpriced tab (or OAuth tab) and re-evaluates all tablets
- `POST /api/stash/tablets/evaluate` — Evaluates a supplied `cells` batch and persists the snapshot
- `GET /api/status` — Returns current `Client.txt` zone/level/death state, tailer path, GFN capability summary (in `gfn` mode), loaded PoB2 build, and local build list
- `GET /events` — Server-Sent Events (`state`, `log`, `inspect`, `inspect_patch`, `build`, `tablet_tab`)
- `POST /api/inspect` (and `POST /api/compare`) — Body `{ rawText, targets?, slot?, liveComps?, buildPath?, progressive? }` (64 KB cap); returns parsed item (`parsePoe2Item`), prefix/suffix slot counts, offline price estimate (`pricePoe2Item`), optional `adviseMidCraft` next craft step, and optional PoB2 item-swap delta
- `POST /api/build` — Body `{ buildPath }`; loads or clears a local PoB2 `.xml` build for swap comparison
