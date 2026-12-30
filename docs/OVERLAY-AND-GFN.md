# Overlay Companion & GeForce NOW Setup

[Overview](../README.md) · [Player Guide](PLAYERS.md) · [Privacy](../PRIVACY.md)

The `exile-mcp` overlay companion is a **MIT open-source, GGG ToS-safe** HUD for Path of Exile 2. It gives you instant item pricing, prefix/suffix slot checks, mid-craft keeper warnings, zone/level/death tracking, and optional PoB2 item-swap deltas.

## Safety guarantees

The overlay is strictly passive and read-only:

- **Never** reads PoE 2 process memory
- **Never** injects DLLs or hooks into the game client
- **Never** modifies game files
- **Never** sends keyboard or mouse input to PoE 2

It only reads clipboard text after **you** press `Ctrl+C` / `Ctrl+Alt+C` while Path of Exile 2 is the foreground window (or paste `Ctrl+V` into the page) and reads `logs/Client.txt` strictly read-only.

### Privacy & UX protections

- **Foreground-only PoE 2 clipboard watching:** On Windows, the `WM_CLIPBOARDUPDATE` listener (and its polling fallback) checks the active foreground window before touching the clipboard. Non-PoE clipboard contents such as passwords or chats are never read, logged, or sent anywhere.
- **Dynamic PoE 2-only hotkeys:** `Ctrl+Shift+O` and `Ctrl+Shift+A` are registered only while Path of Exile 2 or the overlay window is focused and unregistered when you Alt-Tab out, so they never hijack shortcuts in other apps.
- **Persistent window anchor & session:** The overlay saves its screen edge/position anchor to `~/.exile-mcp/overlay-window.json` and clamps it inside the active monitor's work area on restart. Session reports and preferences (`autoCompareClipboard`, `autoHideOutsidePoe2`, `opacity`) save atomically to `~/.exile-mcp/overlay-session.json`. Click-through mode is intentionally never persisted so you cannot get locked out across restarts.
- **Guarded `POST /api/overlay/mark-equipped`:** Records an `equip` entry in your session reports only after passing freshness and build checks: rejects missing comparisons (`no_recent_comparison`), switched builds (`different_build`), comparisons older than 15 minutes (`comparison_too_old`), duplicate clicks (`already_equipped`), and dual-ring comparisons without an explicit `Ring 1` or `Ring 2` slot (`slot_required`).
- **Multi-drive `Client.txt` auto-discovery:** Automatically parses Steam `libraryfolders.vdf` across Windows, Linux, and Flatpak Steam installs (plus common Windows `C:`–`G:` and macOS paths) and selects the most recently modified `Client.txt`.
- **Locale-agnostic zone detection:** Tracks both English `You have entered ...` lines and `[LOADING SCREEN] (<zone>) Duration = ...` lines so zone and hideout tracking works across non-English game clients.
- **Anti-spoofing log parsing:** System log lines (`zone`, `level_up`, `death`, `trade_complete`) require the leading `: ` client prefix so player chat messages cannot fake zone entries, deaths, level-ups, or completed trades.

## Requirements

| Mode | Required | Optional |
| --- | --- | --- |
| Browser HUD (Windows, macOS, Linux) | Node.js 24+ | Local PoB2 `.xml` build for swap comparisons (+ [LuaJIT](POB2-SETUP.md) for exact deltas) |
| Frameless Windows Desktop HUD | Node.js 24+ | Python 3 + `pywebview` (`pip install pywebview`) |
| GeForce NOW (Steam Overlay) | Node.js 24+ on a machine you control + HTTPS tunnel (`cloudflared` or Tailscale Funnel) | — |

## 1. Local Desktop Setup (Browser or Windows HUD)

Start the local-only companion server (`http://127.0.0.1:4320`, loopback only):

```sh
npx -y exile-mcp@latest overlay
```

(If running from a source checkout: `npm run build` first, then run `node dist/mcp/cli.js overlay` or follow [apps/overlay/README.md](../apps/overlay/README.md).)

### Option A — Browser HUD (zero Python required)

1. Open `http://127.0.0.1:4320` in any browser (or on a second monitor).
2. In PoE 2, press `Ctrl+C` (or `Ctrl+Alt+C`) on an item.
3. Press `Ctrl+V` anywhere in the HUD page to inspect it immediately — no button click required.

### Option B — Frameless Always-on-Top Windows HUD (`pywebview`)

1. In Path of Exile 2 **Options → Graphics**, set **Display Mode** to **Windowed Fullscreen** (or **Windowed**). Exclusive fullscreen blocks any always-on-top overlay window.
2. Install `pywebview` once and launch the desktop wrapper:

```powershell
pip install pywebview
python apps/overlay/launch-overlay.py
```

The launcher automatically forwards `Ctrl+C` / `Ctrl+Alt+C` item copies to `http://127.0.0.1:4320/api/inspect`.

### Hotkeys & controls

| Shortcut | Action |
| --- | --- |
| `Ctrl+C` / `Ctrl+Alt+C` (in PoE 2) | Copies item tooltip; Windows launcher inspects it automatically only when PoE 2 is focused |
| `Ctrl+V` (in browser HUD) | Inspects pasted item immediately |
| `Ctrl+Shift+O` (PoE 2 or overlay focused) | Show / hide the overlay window |
| `Ctrl+Shift+A` (PoE 2 or overlay focused) | Ask the AI advisory sidecar for a verdict on the current item |
| `` ` `` (backtick, HUD focused) or `—` | Collapse / expand the HUD into a compact zone/level bar |

### Optional overlay environment variables

| Variable | Purpose |
| --- | --- |
| `EXILE_MCP_CLIENT_TXT` | Override path to PoE 2 `logs/Client.txt` (auto-discovered via Steam `libraryfolders.vdf`, multi-drive Windows paths, macOS, Linux, and Flatpak) |
| `EXILE_MCP_POB_BUILDS_DIR` | Override directory scanned for local PoB2 `.xml` builds |
| `EXILE_MCP_LIVE_COMPS` | Set `0` to disable live Trade2 comp fetching when the live-comps toggle is enabled |

---

## 2. GeForce NOW (Steam Overlay Browser)

Because GeForce NOW streams PoE 2 from a cloud VM, a local clipboard watcher or `Client.txt` tailer cannot see the game. Instead, run the companion HUD in **GFN mode** and open it inside the Steam Overlay browser (`Shift+Tab`). It stays 100% passive: no memory reads, no injection, no automation.

### Step-by-step

1. Start the server in GFN mode on your PC, homelab, or VPS. This binds to `127.0.0.1:4320`, generates a random 32-byte access token, and prints a private tokenized URL (do **not** share it):

   ```sh
   npx -y exile-mcp@latest overlay --mode gfn
   ```

2. Expose `http://127.0.0.1:4320` through an HTTPS tunnel:

   ```sh
   cloudflared tunnel --url http://127.0.0.1:4320
   ```

   Tailscale Funnel or a reverse proxy with TLS also works. Non-loopback binding (`--host 0.0.0.0`) is only allowed in `gfn` mode with a token; every request (`/`, `/api/*`, `/events`) requires `?token=<tok>` or `Authorization: Bearer <tok>` and returns `401` otherwise.

3. Launch PoE 2 on GeForce NOW, open the Steam Overlay (`Shift+Tab`), open `<tunnel-url>/?token=<token>` once, and pin the tab.
4. While playing: press `Ctrl+C` on an item, `Shift+Tab`, and `Ctrl+V` in the HUD page. Pricing, slot math, and crafting checks run immediately.

### Tablet Tab Price & Triage Overlay (works with GeForce NOW)

Because GeForce NOW blocks File Explorer, local mod folders, and live `Client.txt` access inside the remote VM (and `Alt+Tab` stays on your local PC), the fastest way to triage an entire tab of Precursor Tablets is through GGG's official Trade2 API:

1. In PoE 2 on GeForce NOW, put your tablets into a **public, unpriced premium stash tab** (12×12 normal or 24×24 quad, e.g. `tablets`).
2. In the local overlay HUD (`http://127.0.0.1:4320/`), enter your `AccountName#1234`, tab name, and select your league from the dropdown, then click **Refresh Tab**.
3. Open the click-through grid at **`http://127.0.0.1:4320/tablet-grid`** (Tauri desktop app or `python apps/overlay/launch-overlay.py --tablet-grid`).
   - `Ctrl+Shift+T` (fallback `Alt+Shift+T`, override `EXILE_MCP_TABLET_GRID_HOTKEY`) — show/hide the grid
   - `Ctrl+Shift+G` (fallback `Alt+Shift+G`, override `EXILE_MCP_TABLET_CALIBRATE_HOTKEY`) — toggle interactive / calibration mode (works while GeForce NOW is focused)
4. Each cell overlays estimated price (`div` / `ex` / `trash`), craft/sell action (`SELL`, `ALCH`, `AUG`, `REGAL`, `EXALT`, `RUN`, `JUNK`), and color-coded **Forgemaster's Bench `3→1`** triples (strictly matching canonical base + rarity, excluding corrupted). AI agents can read the latest snapshot via MCP resource **`exile-mcp://overlay/tablet-tab`**.

*Limits:* New items take ~1–3 minutes to index on Trade2, and unpriced searches cap at the newest 100 items across your public unpriced tabs (keep other dump tabs private or priced, or use the optional OAuth Stash API fallback).

---

## 3. GeForce NOW-Safe Loot Filters

GeForce NOW cannot read custom `.filter` files from your local `Documents` folder or play custom local sound files. Generate or heal a filter using built-in PoE 2 sounds and compact formatting ready for GGG's cloud filter sync:

```sh
# Generate a new GFN-safe PoE 2 1.0.1 loot filter
npx -y exile-mcp@latest filter generate --strictness strict --theme obsidian_gold --gfn --compact --gfn-sound-mode builtin

# Heal & convert an existing .filter for 1.0.1 + GeForce NOW
npx -y exile-mcp@latest filter restyle --filter @myfilter.filter --heal-deprecated --gfn --compact --gfn-sound-mode builtin
```

Pass `--copy` to put the generated filter directly on your clipboard for pasting into GGG's online filter manager.

## Troubleshooting

- **Overlay disappears behind PoE 2:** Switch PoE 2 **Display Mode** to **Windowed Fullscreen** or **Windowed**.
- **`401 Unauthorized` in GFN mode:** Open the full URL including `?token=<token>` printed by `exile-mcp overlay --mode gfn`.
- **Zone/level bar not updating:** Local `Client.txt` tailing only works on local installs; pass `--client-log <path>` or set `EXILE_MCP_CLIENT_TXT`. GFN cloud VMs do not expose `Client.txt`.
- **Live Trade2 prices show offline heuristic:** Check connectivity, or remember you can paste/inspect items even when Trade2 is unreachable or rate-limited.
