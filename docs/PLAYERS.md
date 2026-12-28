# exile-mcp for Path of Exile 2 Players

[exilemcp.com](https://exilemcp.com) · [Docs & Wiki](https://exilemcp.com/docs/) · [Overview](../README.md) · [Discord](https://discord.gg/s6dYqsBjGB) · [Overlay & GFN](OVERLAY-AND-GFN.md) · [Crafting & Pricing](CRAFTING-AND-PRICING.md) · [PoB2 Setup](POB2-SETUP.md) · [AI Clients](MCP-CLIENTS.md)

`exile-mcp` helps you avoid expensive crafting mistakes, price drops and dump tabs faster, roll safer Waystones, heal outdated loot filters, and find real PoB2 upgrades — without ever reading PoE 2 game memory, injecting DLLs, or sending automated inputs.

## Pick your play style

| If you want… | Best path | Requirements |
| --- | --- | --- |
| A live HUD while mapping or crafting | [In-Game Overlay](OVERLAY-AND-GFN.md) | Node.js 24+ (Python + `pywebview` optional for frameless Windows window) |
| To play on a cloud VM | [GeForce NOW mode](OVERLAY-AND-GFN.md#geforce-now-steam-overlay-browser) | Node.js 24+ on any home PC/server + tunnel (`cloudflared` or Tailscale Funnel) |
| Natural-language build & craft coaching | [AI Client (MCP)](MCP-CLIENTS.md) | Node.js 24+ + Claude Code, Claude Desktop, Cursor, Codex, or T3 Code |
| Fast commands with no AI subscription | [Terminal CLI](../README.md#3-offline-terminal-cli-no-ai-needed) | Node.js 24+ only |

> **Optional exact PoB2 math:** Build audits, rune gap fixes, and Waystone regexes work out of the box. If you want exact headless Path of Building DPS and EHP deltas (e.g. comparing 100 candidate rings or ranking passive nodes), add the optional [PoB2 + LuaJIT engine](POB2-SETUP.md).

## What you can do in 60 seconds

### Offline (instant, zero API calls, no rate limit)

```sh
# Compile a 0-false-positive Waystone regex under PoE 2's 50-char search cap
npx -y exile-mcp@latest regex compile --domain waystone --preset es_ci --max-chars 50

# Generate a clean PoE 2 1.0.0c loot filter
npx -y exile-mcp@latest filter generate --strictness strict --theme obsidian_gold

# Fix renamed/removed 1.0.0c BaseTypes in your existing filter
npx -y exile-mcp@latest filter restyle --filter @myfilter.filter --heal-deprecated

# Get mid-craft advice from a Ctrl+C item tooltip saved to item.txt
npx -y exile-mcp@latest craft next --item @item.txt --targets "T1 maximum Life,T1 Fire Resistance"
```

### With live Trade2 & economy data

```sh
# Price-check a single copied item with Trade2 comparables
npx -y exile-mcp@latest econ price --item @item.txt

# Watch your clipboard as you press Ctrl+C in-game
npx -y exile-mcp@latest watch

# Check current currency prices and profit-craft candidates
npx -y exile-mcp@latest econ prices --category currency
npx -y exile-mcp@latest econ profit-craft --max-bankroll 20
```

## Trust, safety, and PoE 2 1.0 accuracy

- **GGG ToS-safe:** Reads only text you copy (`Ctrl+C` / `Ctrl+Alt+C`), pasted/exported PoB2 data, and (in the separate overlay) read-only `logs/Client.txt`. Never reads process memory, never hooks the game, never sends clicks or keystrokes.
- **No PoE 1 hallucinations:** Crafting recommendations are checked against the bundled PoE 2 `1.0.0c` mod pools and rules validator. Removed items such as `Orb of Alteration`, `Orb of Scouring`, `Orb of Regret`, `Chromatic Orb`, `Blessed Orb`, `Crafting Bench`, `Omen of Corruption`, `Omen of Recombination`, and `Expedition Recombinator` are blocked — never recommended.
- **Honest when data is missing:** If Trade2 comps are unavailable, pricing explicitly falls back to a low-confidence heuristic estimate. If no PoB2 LuaJIT engine is configured, upgrade tools refuse to invent DPS numbers.
- **Local-first & private:** Player memory stays in `~/.exile-mcp/memory.json`. Telemetry is strictly **OFF** by default (`DO_NOT_TRACK=1` honored). See [PRIVACY.md](../PRIVACY.md).

## Release Channels (Stable vs. Nightly)

- **Stable (default):** `npx -y exile-mcp@latest init --all` — weekly releases verified on Node 24 & 26.
- **Nightly (opt-in):** `npx -y exile-mcp@nightly init --all` (or `npm install -g exile-mcp@nightly --prefer-online`) — daily prerelease builds from `main` at `05:00 UTC`. Never affects `@latest`. Anonymous diagnostic telemetry (Trade2 queue counters + scrubbed error fingerprints; zero PII) is ON by default on `@nightly` — opt out anytime via `exile-mcp telemetry disable` or `DO_NOT_TRACK=1`.
- **Rollback:** `npx -y exile-mcp@latest init --all` (or `npm install -g exile-mcp@latest`).

## Live website & field manuals (`exilemcp.com`)

Browse **[exilemcp.com](https://exilemcp.com)** with instant **`Ctrl+K` Pagefind search**:

- **[Docs & Wiki](https://exilemcp.com/docs/)** — setup guides, CLI docs, and PoE 2 `1.0.1` reference
- **[8 Interactive Juiced Farming Field Manuals](https://exilemcp.com/farming/)** — endgame farming strategies and Atlas setups
- **[3 Crafting Field Manuals](https://exilemcp.com/crafting/)** — deterministic PoE 2 `1.0.1` crafting walkthroughs
- **[3 PoE 2 `1.0.1` Build Field Manuals](https://exilemcp.com/builds/)** — current `1.0.1` build guides
- **Interactive Tools:** [`/regex/`](https://exilemcp.com/regex/) · [`/check/`](https://exilemcp.com/check/) · [`/bench/`](https://exilemcp.com/bench/)

## Where to go next

- [Overlay & GeForce NOW Setup](OVERLAY-AND-GFN.md) — local HUD, `pywebview` desktop window, `Client.txt`, Steam Overlay browser, and GFN filters
- [Crafting & Pricing Guide](CRAFTING-AND-PRICING.md) — avoiding `Omen of Whittling` bricks, dump-tab batching, and honest backtest limits
- [Optional PoB2 + LuaJIT Setup](POB2-SETUP.md) — Windows, macOS, and Linux setup plus exact fallback behaviors
- [Benchmarks](../BENCHMARKS.md) — reproducible `29/30` player-bench results and offline pricing backtest notes
- [Complete Tool & CLI Reference](REFERENCE.md) — all 68 tools, 10 core tools, and 13 resources
- [Discord Community](https://discord.gg/s6dYqsBjGB) — setup help, crafting & PoB2 chat, bug reports, and release announcements
