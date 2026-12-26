# Optional PoB2 + LuaJIT Setup

[Overview](../README.md) · [Player Guide](PLAYERS.md) · [Tool Reference](REFERENCE.md)

You do **not** need Path of Building installed to use `exile-mcp` for crafting, Trade2 pricing, Waystone regexes, loot filters, Spirit knapsacks, rune/Soul Core/`Flux` gap checks, or basic PoB2 export audits.

You **only** need this optional setup if you want **exact headless PoB2 DPS and EHP math** — for example, ranking up to 100 Trade2 candidate items in `poe2_whatif`, computing `dDPS%`/`dEHP%` Trade2 weights in `poe2_pob_weights`, or simulating passive/support/jewel/anoint swaps.

## Zero-hallucination fallback behavior

When no PoB2 LuaJIT engine is detected, `exile-mcp` **never** invents DPS or EHP numbers:

| Tool | Without LuaJIT engine | With LuaJIT engine |
| --- | --- | --- |
| `poe2_pob_weights` | Returns `unavailable` | Batched perturbation pass (~`478ms` warm) + Trade2 weighted filter |
| `poe2_whatif` | Returns `no calc engine configured` | Exact before/after/delta DPS, ES, Life, resists, max hits; ranks up to 100 items |
| `poe2_pob_tree_next` | Returns `pathing_only` | Exact DPS/EHP per allocated point |
| `poe2_anoint_plan` | Returns `candidates_only` (Emotion costs only) | Simulated DPS/EHP change + live `poe2scout` costs |
| `poe2_pob_audit` | Export/config/res/EHP audit + warnings | Adds `auditPobBuildWithEngine` simulation |

## Required versions

1. **PathOfBuilding-PoE2 `v0.27.0` or newer** (matches the PoE 2 `1.0` passive tree and headless wrapper semantics).
2. **LuaJIT `2.1` build `2.1.1784535649` (2026-07-20) or newer** — PoE 2 builds of PoB2 (`>=0.24`) use Luau-style syntax (`+=`, `?.`, `??`, `continue`). Older distro/Winget/Chocolatey LuaJIT builds fail with `Modules/Main.lua:340: '=' expected near '+'`.
3. **`luautf8`** (on macOS/Linux) — PoB2 `0.27+` requires `lua-utf8` at startup.

## One-Command Auto-Setup (Recommended)

`exile-mcp` can automatically provision `PathOfBuilding-PoE2` (`~/.exile-mcp/pob2`) and a compatible LuaJIT runtime with **zero environment variables required**:

```sh
# Provision PoB2 + LuaJIT only
npx -y exile-mcp@latest setup-pob

# Preview planned steps without executing anything
npx -y exile-mcp@latest setup-pob --dry-run

# Configure your AI client AND provision PoB2 + LuaJIT in one command
npx -y exile-mcp@latest init --with-pob
```

What `setup-pob` does automatically:
- **Checks if you're already set up**: if a valid PoB2 checkout and compatible LuaJIT are already detected, it exits as a no-op (pass `--force` to update/reinstall).
- **PoB2 checkout**: clones `PathOfBuilding-PoE2` (`--depth 1`) to `~/.exile-mcp/pob2` (or updates with `git pull --ff-only` if already present).
- **LuaJIT runtime**:
  - **Windows**: installs/updates LuaJIT via Scoop (`scoop install luajit` / `scoop update luajit`).
  - **macOS**: installs `luajit` + `luarocks` via Homebrew and runs `luarocks install luautf8`.
  - **Linux**: clones `LuaJIT/LuaJIT` to `~/.exile-mcp/luajit-src`, builds with `make`, and installs to `~/.local/bin/luajit` (no `sudo` required).
- **Zero env vars**: `~/.exile-mcp/pob2` and `~/.local/bin/luajit` are automatically detected by `exile-mcp`.

Pass `--dir <path>` to use a custom PoB2 directory, or `--json` for machine-readable output.

## Manual Setup by OS (Fallback)

### Windows

Installed PoB2 (`%APPDATA%\Path of Building Community (PoE2)`, `%LOCALAPPDATA%\Programs\...`, `Program Files`) and `luajit` (`PATH`, Scoop, Winget, Chocolatey) are auto-detected. Because the Windows PoB2 installer does not bundle `luajit.exe`, install a current LuaJIT once via Scoop:

```powershell
scoop install luajit
luajit -v
```

Confirm `luajit -v` reports `2.1.1784535649` or newer (older Winget/Chocolatey builds fail on PoB2 `>=0.24`).

### macOS

```sh
brew install luajit luarocks
luarocks install luautf8
git clone --depth 1 https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2 ~/PathOfBuilding-PoE2
export EXILE_MCP_POB_SRC=~/PathOfBuilding-PoE2
```

### Linux

Distro `luajit` packages often predate the 2026-07-20 Luau-syntax backport, so build LuaJIT v2.1 from git:

```sh
git clone --depth 1 https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2 ~/PathOfBuilding-PoE2
git clone --depth 1 https://github.com/LuaJIT/LuaJIT.git ~/luajit
make -C ~/luajit -j4
sudo make -C ~/luajit install
sudo apt-get install -y luarocks
sudo luarocks install luautf8
export LUAJIT=/usr/local/bin/luajit
export EXILE_MCP_POB_SRC=~/PathOfBuilding-PoE2
```

## Verify with `exile-mcp doctor`

```sh
npx -y exile-mcp@latest doctor
```

`exile-mcp doctor` checks `luajit -v` and actually loads your configured PoB2 checkout before reporting the engine active. If your LuaJIT is too old for the checkout's syntax, it fails clearly with `failure_stage=syntax` and prints the exact upgrade command rather than reporting fake zeros.

The first cold calculation for a build takes ~10 seconds; subsequent batched ops reuse the warm LuaJIT worker.

## Environment variables (optional)

| Variable | Default | Purpose |
| --- | --- | --- |
| `EXILE_MCP_POB_SRC` | Auto-detected | Path to a `PathOfBuilding-PoE2` checkout or install folder (read-only; nothing is written to it) |
| `LUAJIT` | `luajit` on `PATH` (or Scoop/Winget/Choco) | Path to the `luajit` executable |
| `POB_ENGINE_URL` | _(unset)_ | Optional HTTP `services/pob-engine` URL (`POST /op`) instead of local LuaJIT |

## Supported build inputs

PoB2 tools accept:
- PoB export codes
- PoB `.xml` files or pasted XML
- `pobb.in`, `pob.codes`, `poe.ninja` `/pob/`, and Maxroll build links (cached 6h locally)
- Raw `poe.ninja` character JSON (read/audit only — lacks PoB class IDs required for LuaJIT calculations)

> `poe.ninja` character *page* URLs sit behind Cloudflare, so `exile-mcp` never calls them. Use the page's **"Export to PoB"** code instead.
