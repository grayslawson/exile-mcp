# Desktop 1-Click Portable Bundle & Node SEA Guide

[Overview](../README.md) · [Overlay & GeForce NOW](OVERLAY-AND-GFN.md) · [MCP Clients](MCP-CLIENTS.md) · [Privacy](../PRIVACY.md)

The portable desktop bundle packages `exile-mcp` so you can double-click to start the passive Path of Exile 2 overlay companion, toggle GeForce NOW mode, or copy your AI client MCP config — with **lightweight, pure-JS dependencies (no native addons)** and **zero registry installs**.

## Safety & ToS Guarantees

The launcher and overlay companion are strictly passive and read-only:

- **Never** reads PoE 2 process memory
- **Never** injects DLLs or hooks into the game client
- **Never** modifies game files
- **Never** sends keyboard or mouse input to PoE 2

It only serves the local companion web HUD (`127.0.0.1:4320`), reads clipboard text when **you** press `Ctrl+C` / `Ctrl+Alt+C` (or paste `Ctrl+V`), and tails `logs/Client.txt` read-only.

---

## 1. Windows 1-Click Launch (Portable Zip)

### Requirements

- **Node.js 24+** — if missing or older, the launcher offers a 1-click install via `winget` (`OpenJS.NodeJS.LTS`) or opens `https://nodejs.org/`.
- **Optional:** Python 3 + `pywebview` (`pip install pywebview`) for the frameless always-on-top HUD and click-through Mini-HUD. Without Python, the launcher opens the HUD cleanly in your default browser.

### Steps

1. Extract `exile-mcp-win-portable.zip` to a folder you keep (for example, `C:\Tools\exile-mcp-win-portable`).
2. Double-click `apps\launcher\ExileMCP.cmd`.
   - This starts `apps\launcher\exile-mcp-launcher.ps1` silently with no lingering console window.
3. In Path of Exile 2 **Options → Graphics**, set **Display Mode** to **Windowed Fullscreen** (or **Windowed**) so an always-on-top HUD can render over the game.
4. Look for the obsidian-and-gold **ExileMCP** icon in your Windows system tray (double-click it anytime to reopen the HUD).

### System Tray Menu Actions

| Menu Item | What it does |
| --- | --- |
| **Open HUD** | Opens the frameless always-on-top HUD (if `pywebview` is installed) or your default browser HUD |
| **Open in Browser** | Always opens `http://127.0.0.1:4320` in your default browser |
| **GeForce NOW Mode** | Restarts the companion server in token-protected GFN mode, copies the private `/?token=...` URL, and shows tunnel setup steps |
| **Toggle Mini-HUD** | Switches the frameless HUD to click-through, cursor-anchored Mini-HUD mode (requires `pip install pywebview`) |
| **Copy MCP Config** | Copies ready-to-paste `mcpServers` JSON pointing to the bundled `dist\mcp\cli.js` for Claude Desktop, Cursor, Windsurf, etc. |
| **Quit** | Stops both the HUD window and local overlay server cleanly |

### Optional PowerShell Flags

You can also invoke the launcher from PowerShell or a shortcut with arguments:

```powershell
apps\launcher\ExileMCP.cmd -Port 4321
apps\launcher\ExileMCP.cmd -Mode gfn
apps\launcher\ExileMCP.cmd -MiniHud -League "Conquerors of Wraeclast"
```

Supported parameters: `-Port`, `-Mode local|gfn`, `-MiniHud`, `-NoAutoOpen`, `-League`, `-ClientLog`, `-BuildPath`.

---

## 2. macOS & Linux 1-Click Launcher

Make the script executable once, then run it:

```sh
chmod +x apps/launcher/exile-mcp-launcher.sh
./apps/launcher/exile-mcp-launcher.sh
```

Useful flags:

```sh
./apps/launcher/exile-mcp-launcher.sh --port 4321
./apps/launcher/exile-mcp-launcher.sh --mode gfn
./apps/launcher/exile-mcp-launcher.sh --mini-hud
./apps/launcher/exile-mcp-launcher.sh --copy-mcp-config
```

Press `Ctrl+C` in the terminal to stop the companion server cleanly.

---

## 3. GeForce NOW Mode

When playing on GeForce NOW, PoE 2 runs on a cloud VM, so local clipboard hooks and `Client.txt` tailing cannot see the game. Use **GeForce NOW Mode** from the tray menu (or `--mode gfn`):

1. The launcher starts `127.0.0.1:4320` with a fresh random 32-byte token and copies your private tokenized URL to the clipboard.
2. Expose port `4320` through an HTTPS tunnel:

   ```sh
   cloudflared tunnel --url http://127.0.0.1:4320
   ```

   (Tailscale Funnel or a reverse proxy with TLS also works.)
3. In PoE 2 on GeForce NOW, press `Shift+Tab` to open the Steam Overlay browser, paste `<tunnel-url>/?token=<your-token>`, and pin the tab.
4. Copy items in-game with `Ctrl+C`, press `Shift+Tab`, and press `Ctrl+V` in the HUD to inspect immediately.

> **Keep your token private:** Do not share the full `/?token=...` URL in screenshots or streams.

---

## 4. Building the Portable Bundle from Source

Build the TypeScript output first, then run the zero-dependency packager:

```sh
npm run build
node scripts/build-desktop-bundle.mjs
```

Output: `dist-desktop/exile-mcp-win-portable.zip`, containing:

- `dist/` (compiled server & CLI, excluding `.d.ts`/`.map`/`.tsbuildinfo`)
- `data/` (bundled PoE 2 1.0 mod pools, trees, bases, and catalogs)
- `apps/overlay/` (local web HUD + optional `pywebview` launcher)
- `apps/launcher/` (`ExileMCP.cmd`, `exile-mcp-launcher.ps1`, `exile-mcp-launcher.sh`)
- `package.json`, `LICENSE`, and `README-PORTABLE.txt`

### Useful Build Flags

```sh
# Validate inputs and inspect uncompressed size without writing files
node scripts/build-desktop-bundle.mjs --dry-run

# Customize output directory and archive name
node scripts/build-desktop-bundle.mjs --out release-out --zip-name exile-mcp-portable.zip
```

---

## 5. Building the Optional Node.js 24+ SEA Executable (`.exe`)

On Node.js 24+, pass `--sea` to generate a Single Executable Application prep blob (`node --experimental-sea-config`) using a zero-dependency CommonJS bootstrap:

```sh
npm run build
node scripts/build-desktop-bundle.mjs --sea
```

What this produces:

- `dist-desktop/sea/sea-entry.cjs` — tiny CommonJS bootstrap that dynamically imports the sibling ESM `dist/mcp/cli.js` (so `data/` and `apps/overlay/` paths keep working cleanly)
- `dist-desktop/sea/sea-config.json` — Node SEA config with `useSnapshot: false` and `useCodeCache: false`
- `dist-desktop/sea/sea-prep.blob` — generated V8 SEA blob ready for injection

If `postject` is already installed locally (on `PATH` or in `node_modules/.bin`), the script automatically copies your Node binary to `dist-desktop/exile-mcp.exe` (or `dist-desktop/exile-mcp` on macOS/Linux) and injects the blob.

If `postject` is not installed, the script keeps `exile-mcp` free of extra build dependencies and prints the exact commands to finish injection:

```powershell
Copy-Item (Get-Command node).Source dist-desktop\exile-mcp.exe
npx postject dist-desktop\exile-mcp.exe NODE_SEA_BLOB dist-desktop\sea\sea-prep.blob --sentinel-fuse NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2
```

On macOS, append `--macho-segment-name NODE_SEA` and re-sign locally with `codesign --sign - dist-desktop/exile-mcp`.

> **Keep companion folders beside the executable:** Place `exile-mcp.exe` in the same folder as the extracted `dist/`, `data/`, and `apps/overlay/` directories.

---

## 6. Troubleshooting

- **Windows SmartScreen prompt:** Local unsigned `.cmd` / `.ps1` scripts or self-built `.exe` binaries can trigger SmartScreen. Inspect the source in `apps/launcher/` or build the bundle yourself from this repo.
- **Node.js 24+ just installed, still says missing:** Restart `ExileMCP.cmd` so it picks up the updated user/system `PATH` (it also checks `C:\Program Files\nodejs\node.exe` automatically).
- **Port 4320 already in use:** Launch with `-Port 4321` (Windows) or `--port 4321` (macOS/Linux), or quit the existing tray instance first.
- **Overlay window hides behind PoE 2:** Set PoE 2 **Display Mode** to **Windowed Fullscreen** or **Windowed**.
- **Mini-HUD opens in browser instead:** Install `pywebview` once with `pip install pywebview`.
- **Logs (local desktop mode):** Check `%LOCALAPPDATA%\exile-mcp\overlay-launcher.log` for server stderr output. Private GFN tokens are never written to disk logs.
