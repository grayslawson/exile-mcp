# ExileMCP Native Desktop App (`apps/desktop/`)

A lightweight, **Tauri v2** native desktop overlay wrapper for `exile-mcp` (Path of Exile 2).

## GGG ToS Safety

Strictly passive and read-only:

- **NEVER** reads PoE 2 process memory
- **NEVER** injects DLLs or hooks into the game client
- **NEVER** modifies game files
- **NEVER** sends keyboard or mouse input to PoE 2

It watches the standard OS clipboard every 350ms (with SHA-256 deduplication and localized PoE 2 tooltip detection) only after **you** press `Ctrl+C` in-game, then POSTs the tooltip JSON to the local companion server at `http://127.0.0.1:4320/api/inspect`.

## Features

- **Frameless transparent always-on-top overlay** (`460×760`, hidden at launch, skips taskbar).
- **Managed local sidecar**: auto-spawns `exile-mcp overlay --port 4320 --host 127.0.0.1 --no-open` using `dist/mcp/cli.js` (or `npx -y exile-mcp@latest` fallback) and cleanly kills it on exit. Reuses an already-running overlay server if present.
- **Native System Tray**:
  - Toggle Overlay (`Ctrl+Shift+O`) or left-click tray icon
  - Toggle Click-Through Mini-HUD (`set_ignore_cursor_events`)
  - Trigger AI Advice (`Ctrl+Shift+A` → `POST /api/ai/advise`)
  - Open in Browser (GFN/Local)
  - Quit
- **Global Shortcuts**: `Ctrl+Shift+O` (show/hide overlay) and `Ctrl+Shift+A` (request AI advice).

## Display Mode Requirement

In Path of Exile 2 **Options → Graphics**, use **Windowed Fullscreen** or **Windowed** so the always-on-top overlay window can render above the game.

## Development & Verification

Prerequisites:
- Rust stable toolchain (`rustc` / `cargo`)
- Node.js `>=24`
- Platform WebView dependencies (WebView2 on Windows, WebKit on macOS, `libwebkit2gtk-4.1-dev` + `libayatana-appindicator3-dev` on Ubuntu/Debian)

Check compilation:

```powershell
cd apps/desktop/src-tauri
cargo check
```

Build native installers (requires `@tauri-apps/cli` or `cargo install tauri-cli`):

```powershell
cargo tauri build
```

Cross-platform release bundles (Windows `.msi`/`.exe`, macOS `.dmg`, Linux `.AppImage`) are built automatically via `.github/workflows/desktop-release.yml` on `release: [published]` or manual `workflow_dispatch`.

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `EXILE_MCP_OVERLAY_URL` | `http://127.0.0.1:4320` | Override local companion server URL |
| `EXILE_MCP_OVERLAY_TOKEN` | _(unset)_ | Optional bearer token for GFN/authenticated mode |
| `EXILE_MCP_CLI_PATH` | _(auto)_ | Explicit path to `dist/mcp/cli.js` |
