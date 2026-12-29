# exile-mcp for Path of Exile 2 Players

[exilemcp.com](https://exilemcp.com) · [Docs & Wiki](https://exilemcp.com/docs/) · [Overview](../README.md) · [Discord](https://discord.gg/s6dYqsBjGB) · [Overlay & GFN](OVERLAY-AND-GFN.md) · [Crafting & Pricing](CRAFTING-AND-PRICING.md) · [PoB2 Setup](POB2-SETUP.md) · [AI Clients](MCP-CLIENTS.md)

`exile-mcp` helps you avoid expensive crafting mistakes, price drops and dump tabs faster, roll safer Waystones, heal outdated loot filters, and find real PoB2 upgrades. It never reads PoE 2 game memory, injects DLLs, or sends automated inputs.

If you just want a quick check with nothing to install, try the browser tools:
- [Waystone & Stash Regex Compiler](https://exilemcp.com/regex/) (`poe2.re`-compatible, 0 false positives)
- [Is It in PoE 2?](https://exilemcp.com/check/) (check whether an item or currency is in PoE 2 `1.0.1`)
- [Craft Planner](https://exilemcp.com/craft/) (deterministic `1.0.1` crafting paths, modifier tiers & bailout math)
- [Conquerors War Calculator](https://exilemcp.com/war/) (interactive Conquerors of Wraeclast map & Commander ROI planner)

## Pick your play style

| If you want… | Best path | Requirements |
| --- | --- | --- |
| A live HUD while mapping or crafting | [In-Game Overlay](OVERLAY-AND-GFN.md) | Node.js 24+ (Python + `pywebview` optional for frameless Windows window) |
| To play on a cloud VM | [GeForce NOW mode](OVERLAY-AND-GFN.md#geforce-now-steam-overlay-browser) | Node.js 24+ on any home PC/server + tunnel (`cloudflared` or Tailscale Funnel) |
| Natural-language build & craft coaching | [AI Client (MCP)](MCP-CLIENTS.md) | Node.js 24+ + Claude Code, Claude Desktop, Cursor, Codex, or T3 Code |
| Fast commands with no AI subscription | [Terminal CLI](../README.md#3-offline-cli-no-ai-needed) | Node.js 24+ only |

> **Optional exact PoB2 math:** Build audits, rune gap fixes, and Waystone regexes work out of the box. If you want exact headless Path of Building DPS and EHP deltas (e.g. comparing 100 candidate rings or ranking passive nodes), add the optional [PoB2 + LuaJIT engine](POB2-SETUP.md).

## What you can do in 60 seconds

### Offline (instant, zero API calls, no rate limit)

```sh
# Compile a clean Waystone regex (0 false positives) under PoE 2's 50-char search cap
npx -y exile-mcp@latest regex compile --domain waystone --preset es_ci --max-chars 50

# Generate a clean PoE 2 1.0.1 loot filter
npx -y exile-mcp@latest filter generate --strictness strict --theme obsidian_gold

# Fix renamed/removed 1.0.1 BaseTypes in your existing filter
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

> **Regex tip (`"!..."`):** When pasting a multi-term hazard regex into the PoE 2 stash or Waystone search bar to *hide* bricked maps, keep `!` **inside** the quotes to match `poe2.re` (`"!pen|minus"`), or use `!corr` for a single word. Keep the final string at or under PoE 2's 50-character search cap.

## Local Player Memory (`poe2_memory`)

Your league, builds, notes, crafts, and upgrades stay in `~/.exile-mcp/memory.json` (never sent to telemetry). Schema v2 supports:

- **Multi-character profiles:** Switch between alts with `switch_character` and view them with `list_characters`. Each character keeps its own league, mode, ascendancy, main skill, PoB/filter path, budget, and active goal. Switching a character's league archives old-league active notes and crafts instead of deleting them.
- **Craft & upgrade ledger:** Track active crafting projects with `record_craft` (base, ilvl, target mods, `spent_div`, `bailout_div`, status) and log gear swaps with `record_upgrade` (slot, item summary, price, DPS/EHP delta, provenance).
- **Portable export/import:** Back up or move your memory across machines with `export` (pass `strip_paths: true` to redact local file paths before sharing) and merge snapshots back in with `import`.
- **Automatic secret scrubbing:** Auth secrets (`POESESSID`, `Bearer` tokens, credential assignments, and bare 32+ hex tokens) are redacted automatically before anything is written to disk.
- **Compact context:** `exile-mcp://memory/context` renders a short plain-text summary of your active character, crafts, recent upgrades, and notes alongside the full JSON profile at `exile-mcp://memory/profile`.

## Trust, safety, and PoE 2 1.0.1 accuracy

- **GGG ToS-safe:** Reads only text you copy (`Ctrl+C` / `Ctrl+Alt+C`), pasted/exported PoB2 data, and (in the separate overlay) read-only `logs/Client.txt`. Never reads process memory, never hooks the game, never sends clicks or keystrokes.
- **No PoE 1 hallucinations:** Crafting recommendations are checked against the bundled PoE 2 `1.0.1` mod pools and rules validator. Removed items such as `Orb of Alteration`, `Orb of Scouring`, `Orb of Regret`, `Chromatic Orb`, `Blessed Orb`, `Crafting Bench`, `Omen of Corruption`, `Omen of Recombination`, and `Expedition Recombinator` are blocked and never recommended.
- **Honest when data is missing:** If Trade2 comps are unavailable, pricing explicitly falls back to a low-confidence heuristic estimate. If no PoB2 LuaJIT engine is configured, upgrade tools refuse to invent DPS numbers.
- **Local-first & private:** Player memory stays in `~/.exile-mcp/memory.json`. Telemetry is strictly **OFF** by default on stable (`DO_NOT_TRACK=1` honored). See [PRIVACY.md](../PRIVACY.md).

## Release Channels (Stable vs. Nightly)

- **Stable (default):** `npx -y exile-mcp@latest init --all` — weekly releases verified on Node 24 & 26.
- **Nightly (opt-in):** `npx -y exile-mcp@nightly init --all` (or `npm install -g exile-mcp@nightly --prefer-online`) — daily prerelease builds from `main` at `05:00 UTC`. Never affects `@latest`. Anonymous diagnostic telemetry (Trade2 queue counters + scrubbed error fingerprints; zero PII) is ON by default on `@nightly` — opt out anytime via `exile-mcp telemetry disable` or `DO_NOT_TRACK=1`.
- **Rollback:** `npx -y exile-mcp@latest init --all` (or `npm install -g exile-mcp@latest`).

## Live website & field manuals (`exilemcp.com`)

Browse **[exilemcp.com](https://exilemcp.com)** with instant **`Ctrl+K` Pagefind search**:

- **[Docs & Wiki](https://exilemcp.com/docs/)** — setup guides, CLI docs, and PoE 2 `1.0.1` reference
- **[15 Interactive Juiced Farming Field Manuals](https://exilemcp.com/farming/)** — endgame farming strategies and Atlas setups
- **[10 Crafting Field Manuals](https://exilemcp.com/crafting/)** — deterministic PoE 2 `1.0.1` crafting walkthroughs
- **[11 PoE 2 `1.0.1` Build Field Manuals](https://exilemcp.com/builds/)** — current `1.0.1` build guides
- **10 Interactive Tools:** [`/anoint/`](https://exilemcp.com/anoint/) · [`/armour/`](https://exilemcp.com/armour/) · [`/bench/`](https://exilemcp.com/bench/) · [`/check/`](https://exilemcp.com/check/) · [`/craft/`](https://exilemcp.com/craft/) · [`/filter/`](https://exilemcp.com/filter/) · [`/regex/`](https://exilemcp.com/regex/) · [`/spectres/`](https://exilemcp.com/spectres/) · [`/spirit/`](https://exilemcp.com/spirit/) · [`/war/`](https://exilemcp.com/war/)

## Where to go next

- [Overlay & GeForce NOW Setup](OVERLAY-AND-GFN.md) — local HUD, `pywebview` desktop window, `Client.txt`, Steam Overlay browser, and GFN filters
- [Crafting & Pricing Guide](CRAFTING-AND-PRICING.md) — avoiding `Omen of Whittling` bricks, dump-tab batching, and honest backtest limits
- [Optional PoB2 + LuaJIT Setup](POB2-SETUP.md) — Windows, macOS, and Linux setup plus exact fallback behaviors
- [Benchmarks](../BENCHMARKS.md) — reproducible `113/113` universal benchmark, `65/65` player-bench results, and offline pricing backtest notes
- [Complete Tool & CLI Reference](REFERENCE.md) — all 68 tools, 10 core tools, and 14 resources
- [Discord Community](https://discord.gg/s6dYqsBjGB) — setup help, crafting & PoB2 chat, bug reports, and release announcements
