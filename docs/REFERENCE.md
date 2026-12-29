# Tool and CLI reference

[Overview](../README.md) · [Players](PLAYERS.md) · [Overlay & GFN](OVERLAY-AND-GFN.md) · [Crafting & Pricing](CRAFTING-AND-PRICING.md) · [PoB2 Setup](POB2-SETUP.md) · [Client setup](MCP-CLIENTS.md) · [Benchmarks](../BENCHMARKS.md)

## Calculation engine and Trade2

### Headless PoB2 LuaJIT Simulation (Batched)

`exile-mcp` runs real headless **Path of Building (PoE2)** calculations via a long-lived LuaJIT process (or optional HTTP `services/pob-engine`). Use **PathOfBuilding-PoE2 v0.27.0 or newer** (the current 1.0 tree and headless wrapper semantics); older checkouts fail with a 1_0 passive-tree hint. Use **LuaJIT v2.1 build `2.1.1784535649` (2026-07-20) or newer**: PoB2 >=0.24 uses Luau-style syntax (`+=`, `?.`, `??`, `continue`) that upstream LuaJIT only parses after commit `a2ce811` ("Backport some v3.0 syntax extensions"); older stock LuaJIT (e.g. distro `2.1.0-beta3`) dies with `Modules/Main.lua:340: '=' expected near '+'`. PoB2's own `runtime/lua51.dll` is LuaJIT `2.1.1784580905`; pre-0.24 checkouts still parse under older LuaJIT. Batched simulations power:

- **`poe2_pob_weights`**: Single-call batched perturbation pass (~`478ms` warm) deriving exact `dDPS%`/`dEHP%` per unit + Trade2 weighted stat filter entries (refuses cleanly with `unavailable` if no engine is configured).
- **`poe2_whatif`**: Equip items, allocate/unallocate passives, add/remove/swap supports, socket jewels, or toggle config flags and read back exact before/after/delta DPS (every skill), life, ES, evasion, resists, attribute requirements, and max hits. Pass `compare` (up to 100 candidate items, ranked in one engine call) to sift trade results; `skill_dps: true` adds the slower per-skill pass to a comparison. Warns when charges are assumed up.
- **`poe2_jewel_recommend`**: Audits socketed jewels (flagging 1.0-removed mods, dead Life on CI, low ilvl, Limited-to-1 conflicts) and simulates unique & rare PoE2 1.0 jewel candidates in your target jewel socket.
- **`poe2_rune_compare`**: Compares 1.0 Runes, Soul Cores, Idols, `Flux` swaps, and socket-bound Augments with exact local-mod & Extra-Ele math and optional PoB2 simulation.
- **`poe2_pob_audit`**, **`poe2_boss_readiness`**, **`poe2_pob_tree_next`**, **`poe2_anoint_plan`**, **`poe2_pob_supports`**, **`poe2_upgrade_efficiency`**, **`poe2_pob_roadmap`**: Wired `auditPobBuildWithEngine` & `assessBossReadinessWithPob`, passive paths, amulet anoints, support swaps, and feasibility-first **Buy vs. Craft vs. Finish-Current** (`p50`/`p80` variance, goal presets `balanced`/`bossing`/`mapping`/`mf_rarity`, `Flux` pairing).

**Zero-hallucination rule:** Without a configured calc engine, tools never invent DPS or EHP numbers — `poe2_pob_weights` returns `unavailable`, `poe2_whatif` returns `no calc engine configured`, `poe2_pob_tree_next` returns paths only (`pathing_only`), and `poe2_anoint_plan` lists Emotion costs only (`candidates_only`).

**Auto-detection & Setup (Windows / macOS / Linux):**
- **One-command setup (Linux, PoB2 v0.27.0+):** `git clone --depth 1 https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2 ~/PathOfBuilding-PoE2 && git clone --depth 1 https://github.com/LuaJIT/LuaJIT.git ~/luajit && make -C ~/luajit -j4 && sudo make -C ~/luajit install && sudo apt-get install -y luarocks && sudo luarocks install luautf8 && export LUAJIT=/usr/local/bin/luajit EXILE_MCP_POB_SRC=~/PathOfBuilding-PoE2`. Confirm `luajit -v` reports `2.1.1784535649` or newer (distro `luajit` packages often predate the Luau-syntax backport), and keep the `luautf8` rock (or a `lua-utf8.so` in the PoB `runtime/` folder): PoB2 0.27 requires `lua-utf8` at startup. `exile-mcp doctor` prints the matching command for Windows/macOS/Linux and `NoEngineError` names the candidates it tried.
- **Windows:** Installed PoB2 (`%APPDATA%\Path of Building Community (PoE2)`, `%LOCALAPPDATA%\Programs\...`, `Program Files`) and `luajit` (`PATH`, Scoop, Winget, Chocolatey) are auto-detected. Since the Windows PoB2 installer does not bundle `luajit.exe`, install a current LuaJIT once with `scoop install luajit` (2.1.1795877850 as of 2026-12-23) and check `luajit -v` is `2.1.1784535649` or newer; older Winget/Chocolatey builds fail on PoB2 >=0.24. Wrapper hosts around PoB's own `lua51.dll` that do not answer `-v` must be set as an explicit `LUAJIT` path.
- **macOS / Linux:** On macOS `brew install luajit luarocks && luarocks install luautf8` now installs a current LuaJIT (2.1.1795877850). On Linux build LuaJIT from the git recipe above instead of distro packages, then `sudo luarocks install luautf8`; install `luautf8` if your PoB checkout needs it. Point `EXILE_MCP_POB_SRC` at a [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) checkout or install folder (auto-detected if present in standard paths; nothing is ever written to it).
- `exile-mcp doctor` probes the runtime's `-v` banner and, when the version is unknown (wrapper host) or the checkout uses Luau-style syntax, actually loads the configured checkout before calling it usable. An unparseable checkout is reported as `pob-engine` **fail** with `failure_stage=syntax` and the setup command — never ACTIVE — and engine-backed tools raise an `EngineError` naming the Luau-syntax cause instead of returning zeros or a raw LuaJIT exit.
- A first cold calculation on a build takes ~10 seconds; subsequent batched ops reuse the warm LuaJIT worker.

| Variable | Value |
| --- | --- |
| `EXILE_MCP_POB_SRC` | Path to a [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) checkout or installed PoB2 folder (nothing is written to it). Auto-detected on Windows/macOS/Linux when installed in standard locations. |
| `LUAJIT` | Path to a `luajit` executable (default: `luajit` on `PATH`, or auto-detected Scoop/Winget/Chocolatey installs on Windows). An explicit file path is used as-is; its `-v` banner is read when it answers (5s probe), and `doctor` falls back to an actual load probe when it does not, so a host/wrapper around PoB's own Lua runtime works too. Needs LuaJIT v2.1 build `2.1.1784535649`+ for PoB2 >=0.24. |
| `POB_ENGINE_URL` | Optional. An Orbweaver-style `services/pob-engine` HTTP service (`POST /op`). Alternative to the local LuaJIT engine. |
| `EXILE_MCP_POESESSID` | Optional. Your `pathofexile.com` session cookie for **signed-in Trade2** weighted searches. It does **not** raise limits: GGG tracks the trade-search bucket against your account instead of your IP, with the same limits, so it mainly helps shared IPs and unlocks weighted queries the anonymous complexity cap rejects. Prefer `exile-mcp auth login` (OS keyring, hidden prompt); sent **only** to the official Trade2 API; never logged, stored in telemetry, or returned in tool output. |
| `EXILE_MCP_LATEST` | Optional. Known-latest version (e.g. `0.2.0-alpha.12`) for the offline upgrade prompt; no network call or cache read. |
| `EXILE_MCP_NO_UPDATE_CHECK` | Optional. Set `1` to disable update checks and the `update_available` notice. |
| `EXILE_MCP_LIVE_COMPS` | Optional. Set `0` to make `poe2_price_item` skip live Trade2 comps and use the zero-comp heuristic only (default on). |

Build inputs accepted by PoB2 tools (and `poe2_meta_snapshot` via `code_or_xml`): PoB export code, PoB XML, `pobb.in` / `pob.codes` / `poe.ninja` `/pob/` / Maxroll links, local `.pob`/`.xml` file paths, and raw `poe.ninja` character JSON (read/audit only — lacks PoB class IDs for LuaJIT calc). `poe.ninja` character *page* URLs sit behind a Cloudflare-protected endpoint that `exile-mcp` never calls; use the "Export to PoB" code instead. Link imports are cached for 6h under `$EXILE_MCP_CACHE_DIR/characters`.

---

## 68-Tool Matrix

**Category breakdown (68 tools; the default `core` profile exposes 10 tools including the `poe2_module` progressive disclosure dispatcher):** System (2) · Memory (1) · Crafting (9) · PoB2 (17) · Regex & Filter (5) · Trade2 (10) · Economy (9) · Live & Builds (9) · Knowledge (3) · Glossary & QA (3).

| Domain | Tool | Purpose |
| --- | --- | --- |
| **System** | `exile-mcp_status` | Version, MIT license, patch coverage, bundled mod pools, live `trade_rate_limit` stats, `update_available`/`update_notice` when a newer release is known, and capabilities |
| **System** | `poe2_client_log` | Read-only PoE 2 `Client.txt` session-log parser: zone entries, level ups, deaths, whispers, and area generation; returns current session state plus recent events. Accepts pasted log text or a local `Client.txt` path. No file watching, no overlay daemon. |
| **Memory** | `poe2_memory` | 100% local PoE2 player memory (`~/.exile-mcp/memory.json`, zero cloud): recalls & saves your league, PoB/filter paths, budget, active goals, and preferences across chats |
| **Crafting** | `poe2_parse_item` | Parse raw `Ctrl+C` / `Ctrl+Alt+C` PoE2 item tooltip into rarity, item level, affixes, craftedMods, and tags |
| **Crafting** | `poe2_mod_pool` | Inspect the rollable mods for a base type by affix side, item level, and Abyssal influence |
| **Crafting** | `poe2_craft_odds` | Exact conditional mod-pool hit odds for orbs, tiered currency, Essences, 13 Forgemarks (incl. `Sanguar Resin/Thread/Oil` & `Raw Bloodstone`), 13 Alloys, Bloodvials, and omens |
| **Crafting** | `poe2_craft_sweetspot` | Sweep item levels `1..84` to locate peak hit rate before pool dilution |
| **Crafting** | `poe2_craft_plan` | `4t ssp_mdp + 5th-mod Desecrate` Bellman SSP MDP + Monte Carlo quantiles (`p10/p50/p80/p95`), `alternatives[]` (`optimal`/`budget`/`deterministic`), real Catalyst quality drain, Well of Souls / Omen of Abyssal Echoes & Light, Sinistral/Dextral Annulment vs Erasure, multi-Forgemark + Bloodvial Reforge, `Transcendent Alloy`, bailout, buy-vs-craft |
| **Crafting** | `poe2_craft_next` | Mid-craft `Ctrl+C` advisor: open affix slots, safe omen/exalt/Well of Souls/forgemark/6-mod Desecrate save moves, `Whittling` keeper-`ilvl` risk, `Runeforged` Verisium Anvil & `Astrid's Creativity` warnings, sunk-cost bailout |
| **Crafting** | `poe2_craft_coach` | End-to-end validated mid-craft `Ctrl+C` coach: compares Greater vs Perfect Exalted Orb odds (with hit-chance ranges) and runs every recommended step through the rules engine |
| **Crafting** | `poe2_craft_validate` | Pre-flight rules validator for a craft sequence on a pasted item: item-level caps, rarity, open slots, omen side, keeper-removal risk; blocked steps cite the exact rule; `valid` / `invalid` / `unverified-rules-used` verdict. `poe2_craft_plan` and `poe2_craft_next` run every step through it |
| **Crafting** | `poe2_bulk_craft` | White-base (`rarity: "normal"`) batch Essence & miss-resale EV planner (omitted `hit_resale_div` uses a visible 4-div placeholder flagged in warnings/assumptions) |
| **PoB2** | `poe2_pob_audit` | Wired `auditPobBuildWithEngine` Pinnacle Boss config-inflation audit, campaign checklist, config warnings, and top bottlenecks |
| **PoB2** | `poe2_pob_weights` | Batched single-call headless LuaJIT perturbation pass (~`478ms` warm) deriving exact `dDPS%`/`dEHP%` per unit + Trade2 weighted stat filter entries (refuses cleanly if no engine is configured) |
| **PoB2** | `poe2_whatif` | Real Path of Building calc for batched what-if changes (equip item, allocate nodes, swap supports, socket jewel, config): before/after/delta DPS, defences, attributes vs requirements, max hits; `compare` ranks up to 100 candidate items in one call |
| **PoB2** | `poe2_pob_tree` | Decode allocated PoE2 1.0 passive tree (Keystones, class-switchable Notables, Jewel Sockets) |
| **PoB2** | `poe2_pob_tree_next` | Next Notables/Keystones/Jewel Sockets ranked by Path of Building's calculated DPS/EHP per point, enforcing Weapon Set rules; `main_skill`/`config` pick the skill and Config-tab overrides (`pathing_only` without an engine) |
| **PoB2** | `poe2_pob_spirit` | Exact 0/1 knapsack Spirit reservation solver and next Spirit breakpoint |
| **PoB2** | `poe2_pob_fix_gaps` | Minimal Rune, Soul Core, and 5 `Flux` swap socket plan for elemental/chaos res and attributes |
| **PoB2** | `poe2_rune_compare` | Compare 1.0 Runes, Soul Cores, Idols, `Flux` swaps & socket-bound Augments with local-mod & Extra-Ele math and batched PoB2 simulation |
| **PoB2** | `poe2_anoint_plan` | Amulet Anoint & Liquid Emotion (incl. Jewel `Liquid Emotions`) optimizer: DPS/EHP changes calculated by Path of Building, live `poe2scout` prices and Trade2 URLs; returns `candidates_only` (Emotion costs, no DPS ranking) without an engine |
| **PoB2** | `poe2_pob_supports` | Legal PoE2 support gem ranker (Tiers 1–5 + Lineage) enforcing per-skill uniqueness & 1-copy Lineage cap |
| **PoB2** | `poe2_pob_compare` | Side-by-side PoB2 comparison across DPS, EHP, gear slots, and Gold respec cost |
| **PoB2** | `poe2_pob_roadmap` | Multi-slot joint gear/rune/`Flux`/passive optimizer across 4 budget tiers (`0.5` to `50+ div`) with goal presets (`balanced`, `bossing`, `mapping`, `mf_rarity`) and real Craft/Finish candidates |
| **PoB2** | `poe2_upgrade_efficiency` | Multi-slot `% DPS/EHP per div` simulator with **Buy vs. Craft vs. Finish-Current** (`p50`/`p80` variance), feasibility-first ranking, `Flux` pairing, and goal presets |
| **PoB2** | `poe2_jewel_recommend` | Audit equipped jewels (1.0 removals, dead Life on CI, low ilvl, Limited-to-1) and recommend & PoB2-simulate unique/rare 1.0 jewels with budget filtering and Trade2 URLs |
| **PoB2** | `poe2_pob_patch_impact` | Scan a PoB2 build's gems, supports, runes, uniques, ascendancy, and keystones against PoE2 `1.0.0`/`1.0.0c` patch changes and mechanics rules |
| **PoB2** | `poe2_map_clear` | Simulate PoE2 1.0 Waystone clear safety, white/magic/rare/boss TTK, revive count, and lethal map-mod flags against a PoB2 build |
| **PoB2** | `poe2_explain_calc` | Explain how a core PoB2 stat (`dps`, `life`, `ehp`, resists, `spirit`, etc.) is composed from exported PoB stats plus gear, rune, jewel, and quest contributions |
| **Regex & Filter** | `poe2_regex` | Exact `poe2.re`-compatible Waystone/Vendor/Tablet/Relic/Stash regex (`"!..."` negation, `build_preset`, 0 FP, `<=50`/`<=250` chars) |
| **Regex & Filter** | `poe2_filter_audit` | Audit a PoE2 `1.0.0c` `.filter` file or text — catches mid-league renamed/removed `BaseType`s (`Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil`, removed `Homogenising` Omens) before PoE 2 fails to parse, guards valuables/build bases, and emits a ready-to-paste patch |
| **Regex & Filter** | `poe2_filter_patch` | Patch an existing `.filter` with targeted unidentified-tier and value rules, then re-audit it |
| **Regex & Filter** | `poe2_filter_generate` | Generate a clean-room PoE2 `1.0.0c` `.filter` file with configurable strictness, visual theme, PoB2 equipped base highlighting, Exceptional rules, Waystone floor, and GFN-safe option |
| **Regex & Filter** | `poe2_filter_restyle` | Heal and restyle an existing `.filter` file: renames/strips `1.0.0c` deprecated BaseTypes, applies palette themes, injects PoB2 priority bases, and supports GFN-safe sound mode |
| **Trade2** | `poe2_trade_url` | Deterministic official Trade2 search URL (zero API rate-limit cost) |
| **Trade2** | `poe2_trade_search` | Rate-limit-safe live PoE2 Trade2 search (`X-Rate-Limit-*` pacing, 10-item fetch batching, 10m per-ID / 5m search disk cache, cross-process lock) with sorting, `direct_url`, `clean_q20_dps` & socket parsing |
| **Trade2** | `poe2_trade_bases` | Crafting base finder (white/normal default, sweetspot ilvl, Exceptional sockets/quality, fractured mods) |
| **Trade2** | `poe2_trade_craft_snipe` | Finish-me Rare snipes with open affix guarantees & rules-engine finish hints |
| **Trade2** | `poe2_trade_craft_fix_snipe` | Unfractured Rare repair snipes ranked by validated Forgemark / Bloodvial / mid-craft fix plans |
| **Trade2** | `poe2_trade_upgrade` | PoB2-aware slot upgrade search with Subterfuge Mask / CI / Kalandra's Touch detection |
| **Trade2** | `poe2_trade_upgrade_search` | Constraint-aware upgrade finder: min resists / attributes / spirit / charm slots / rarity / move speed / Str-requirement guard, passive-tree notable context (`character.notables`), DPS simulation, post-swap verification, direct one-item Trade2 links |
| **Trade2** | `poe2_trade_exchange` | Deterministic Currency Exchange bulk trade URL for `want`/`have` pairs |
| **Trade2** | `poe2_trade_joint_cart` | Beam-search multi-slot upgrade combinations within a total div budget, enforcing joint elemental resist caps, attribute requirements, Spirit constraints, and safe equip order |
| **Trade2** | `poe2_trade_semi_finished` | Compare finished Trade2 listings against semi-finished craft bases by ranking total expected cost (`listing price + finish EV`) via the crafting rules engine |
| **Economy** | `poe2_price_item` | Live-comp pricer for Uniques, Weapons (pDPS/eDPS), Defence/Spirit/Charm gear & Jewels: progressive Trade2 comp search with dilution guard, outlier-stripped quartiles, live Currency Exchange conversion; falls back to heuristic (`heuristic_fallback`, low confidence) only when comps are insufficient |
| **Economy** | `poe2_price_batch` | Bulk price-check a dump tab or list of up to 25 `Ctrl+C` items in one rate-limit-aware pass with shared Currency Exchange rates, 429-safe heuristic fallback, and multi-div gem highlights |
| **Economy** | `poe2_profit_craft` | `1.0.0c` profit-craft scanner across 12 verified meta archetypes using `computeCraftPlan`, live `poe2scout` prices, tiered partial-hit resale, `p50`/`p90` bankroll needed, and honest `break_even_resale_div` without fabricating profit |
| **Economy** | `poe2_commander_plan` | Conquerors 1.0 Offline NPC Commander Waystone & Tablet ROI planner (dispatch vs manual vs sell) |
| **Economy** | `poe2_econ_arbitrage` | Currency Exchange bid-ask spread scanner ranked by `ex` profit per 10k Gold |
| **Economy** | `poe2_boss_ev` | Pinnacle boss entry cost vs chase drop EV and ROI |
| **Economy** | `poe2_boss_readiness` | Wired `assessBossReadinessWithPob` boss readiness: sourced-HP time to kill, defence checks, `ready`/`borderline`/`not_ready`/`unknown` verdict (missing data is never `not_ready`), local kill-outcome evidence |
| **Economy** | `poe2_farming_strategy` | Atlas 1.0 farming strategy ranker by league stage and budget |
| **Economy** | `poe2_farming_kit` | One-call farming preset: waystone regex, tablet guidance, and Trade2 URLs |
| **Live & Builds** | `poe2_meta_live` | Live `poe.ninja` PoE2 meta, ascendancy/skill/level filtering & top builds (with 1.0 fallback) |
| **Live & Builds** | `poe2_meta_snapshot` | Local cached `poe.ninja` peer/ladder snapshots (`save` / `get` / `compare` / `list` / `ingest` / `peers`) with slot consensus, TTL freshness, and direct `code_or_xml` peer comparison |
| **Live & Builds** | `poe2_ninja_builds` | Query the local indexed `poe.ninja` build SQLite database by league, ascendancy, main skill, uniques, DPS/EHP floors, and ranking preset (`dps`, `tanky`, `fast`, `sleeper`) |
| **Live & Builds** | `poe2_prices_live` | Live public `poe2scout` PoE2 currency and item prices |
| **Live & Builds** | `poe2_creator_pulse` | Live YouTube RSS velocity & bait/nerf scan across curated PoE2 1.0 creators |
| **Live & Builds** | `poe2_build_guides` | Indexed & live creator build guide matcher with stage filtering |
| **Live & Builds** | `poe2_creators_manage` | Discover, list, add, or remove custom YouTube/RSS creator sources |
| **Live & Builds** | `poe2_hype_scan` | Community breakout scanner (Reddit PoE2 + optional local creator transcripts) |
| **Live & Builds** | `poe2_import_build_file` | Parse and save `.build` / `.zip` PoE2 1.0 multi-stage build bundles |
| **Knowledge** | `poe2_explain_mechanic` | Authoritative PoE2 1.0 mechanics and anti-hallucination rule lookup |
| **Knowledge** | `poe2_search_knowledge` | Full-text search across PoE2 1.0 mechanics, crafting, and ascendancies |
| **Knowledge** | `poe2_entity` | Unified PoE2 1.0 entity lookup across uniques, skills/gems, passives, ascendancies, keywords, spectres, and anoints |
| **Glossary & QA** | `poe2_check_copy` | Validate PoE2 guides, alerts, and chat copy against player-natural glossary rules |
| **Glossary & QA** | `poe2_report_outcome` | Opt-in sanitized sale reporting (`dry_run` preview supported) |
| **Glossary & QA** | `poe2_submit_feedback` | Zero-friction bug, wrong-data, or feature report sent directly to maintainers (no GitHub login, auto-strips PII/PoB codes/cookies/paths) |

---

## Regex & Filter quick start

The five **Regex & Filter** tools are offline (no API key, no rate limit) and live in the `filter` module, so the default `core` profile reaches them through `poe2_module`:

```json
{ "tool": "poe2_module", "arguments": { "action": "describe", "module": "filter" } }
{ "tool": "poe2_regex", "arguments": { "domain": "waystone", "build_preset": "es_ci" } }
{ "tool": "poe2_filter_audit", "arguments": { "filter_text": "@C:\\Path\\Of\\Exile 2\\filter.filter" } }
{ "tool": "poe2_filter_patch", "arguments": { "filter_text": "@filter.filter" } }
{ "tool": "poe2_filter_restyle", "arguments": { "filter_text": "@filter.filter", "theme": "clean_minimal" } }
{ "tool": "poe2_filter_generate", "arguments": { "strictness": "strict", "theme": "obsidian_gold" } }
```

`poe2_module({ action: "list" })` and `action: "describe"` return `examples` for the `filter` module, and `action: "search"` with words like `filter`, `regex`, or `waystone` finds the tools by keyword. From the terminal:

```sh
exile-mcp regex compile --domain waystone --preset es_ci --max-chars 50
exile-mcp filter generate --strictness strict --theme obsidian_gold
exile-mcp filter restyle --filter @filter.filter --theme clean_minimal --heal-deprecated
```

---

## 14 MCP Resources, 3 Templates & 6 MCP Prompts

`tools/list` descriptions stay under 350 characters (lead sentence <= 140); long-form tool notes and routing guidance live in `exile-mcp://tools/guide`. Tool errors and empty results add `next_tools` hints pointing at the next concrete call.

### Resources

| URI | MIME | Contents |
| --- | --- | --- |
| `exile-mcp://mechanics/1.0` | `application/json` | Authoritative PoE2 1.0 combat, defence, crafting, and class/ascendancy reference |
| `exile-mcp://rules/anti-hallucination` | `text/markdown` | Critical PoE1 vs PoE2 differences (50% block cap, T1 best, no Scour/Alt/Bench) |
| `exile-mcp://glossary` | `application/json` | Player-natural PoE2 currency, crafting, and trade copy conventions |
| `exile-mcp://waystone-hazards` | `application/json` | Curated Waystone explicit mod pool used for 0-false-positive regex checks |
| `exile-mcp://mod-pools` | `application/json` | Item classes and base types bundled in offline mod-pool storage |
| `exile-mcp://builds/1.0` | `application/json` | Bundled PoE2 1.0 build index (ascendancy, main skill, key bases, desired mods, creator links) |
| `exile-mcp://memory/profile` | `application/json` | 100% local player profile and saved notes (`~/.exile-mcp/memory.json`) for league, PoB/filter paths, budget, and goals |
| `exile-mcp://memory/context` | `text/plain` | Compact plain-text player context summary (active character, crafts, recent upgrades, and notes) |
| `exile-mcp://tools/guide` | `application/json` | Long-form tool notes, removed description prose, and routing guidance moved out of `tools/list` |
| `exile-mcp://ui/craft-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for Bellman SSP crafting plans |
| `exile-mcp://ui/price-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for live-comp & zero-comp rare appraisals |
| `exile-mcp://ui/batch-price-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for sortable dump-tab batch price checks |
| `exile-mcp://ui/peer-diff-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for PoB2 vs `poe.ninja` peer diffs |
| `exile-mcp://ui/filter-diff-card` | `text/html;profile=mcp-app` | Interactive MCP Apps HTML card for loot filter audits & 1-click `.filter` patches |

### Guided Prompts

| Prompt | Arguments | Workflow |
| --- | --- | --- |
| `plan-craft` | `base`, `targets`, `ilvl?`, `buy_exalted?` | Sweetspot check -> SSP MDP plan -> Trade2 link -> copy check |
| `mid-craft-coach` | `item_text`, `targets`, `buy_exalted?` | Parse `Ctrl+C` item -> collateral-safe Omen/Exalt step & bailout |
| `audit-build` | `code_or_xml` | Config-inflation audit -> legal support check -> rune gap & Spirit solve |
| `waystone-regex` | `archetypes?`, `max_chars?` | Verified 0-false-positive Waystone regex under client cap |
| `league-start-plan` | `stage?`, `budget?` | Ranked Atlas 1.0 strategies + Pinnacle boss EV & live prices |
| `hype-breakout-scan` | `query?`, `transcript_dir?` | Reddit + transcript breakout scan cross-checked with `poe.ninja` / `poe2scout` |

---

## CLI commands

Add `--json` to any subcommand for machine-readable output:

```bash
# Server & Setup
exile-mcp                                  # Start MCP stdio server (default)
exile-mcp --http --port=8091               # Localhost (127.0.0.1) HTTP MCP + OpenAPI 3.1 server
exile-mcp --http --host=0.0.0.0 --port=8091 --token=...  # Network-exposed HTTP server (token required)
exile-mcp init --all [--dir <path>]        # Install configs & skills for all supported agents
exile-mcp doctor                           # Verify Node >=24 (LTS 26), mod pools, 68 tools, 14 resources, 6 prompts
exile-mcp watch [--league ...] [--offline] # In-game Ctrl+C clipboard watcher for instant live Trade2 comp pricing
exile-mcp eval [--pricing|--real]          # 33-check offline conformance, pricing backtest, or real-question evals (fixtured network)
npm run eval:oracle                        # Independent clean-room Monte Carlo crafting oracle (6/6, zero src/crafting imports)
exile-mcp telemetry status|enable|disable|preview  # Inspect or toggle strictly opt-in anonymous telemetry (OFF by default)
exile-mcp report-sale --item @item.txt --sold "4 div" [--dry-run]  # Contribute an actual rare sale for pricing calibration

# Crafting & Mid-Craft
exile-mcp craft odds --base "Rings" --ilvl 82 --target "T1 maximum Life" --lever exalt_perfect
exile-mcp craft sweetspot --base "Rings" --targets "T1 maximum Life,T1 Fire Resistance"
exile-mcp craft plan --base "Ornate Greaves" --ilvl 83 --targets "35% MS,Life,Armour,Cold Res,Chaos Res"
exile-mcp craft next --item @item.txt --targets "T1 maximum Life,T1 Fire Resistance"
exile-mcp craft profit [--max-bankroll 20] [--execute]

# PoB2 Build Doctor
exile-mcp pob audit <code|xml|pobb.in|@file>
exile-mcp pob weights <code|xml|pobb.in|@file>
exile-mcp pob supports <code|xml|pobb.in|@file> --top 10
exile-mcp pob spirit --max 150 --objective balanced
exile-mcp pob runes --fire 58 --cold 75 --lightning 64 --chaos 10 --sockets 8
exile-mcp pob compare <codeA> <codeB>
exile-mcp pob roadmap --code <code|xml|pobb.in|@file>

# Regex, Filters, Trade2, Economy, Meta & Knowledge
exile-mcp regex compile --domain waystone --avoid-hazards --archetypes es_ci --max-chars 50
exile-mcp filter generate --strictness strict --theme obsidian_gold
exile-mcp filter restyle --filter @filter.filter --theme clean_minimal --heal-deprecated
exile-mcp auth login                       # hidden stdin prompt, stores POESESSID in OS keyring
exile-mcp auth status                      # configured? env or keyring
exile-mcp trade url --base "Breach Ring" --min-ilvl 82 --max-price "2 div"
exile-mcp trade search --base "Breach Ring" --min-ilvl 82 --sort price_asc --limit 5
exile-mcp trade exchange --want div --have ex
exile-mcp econ price --item @item.txt --stage week1_2
exile-mcp econ profit-craft [--max-bankroll 20] [--execute]
exile-mcp econ commander --tier 15 --mods 6 --cost 4
exile-mcp econ boss-ev
exile-mcp econ farm --stage league_start --budget low
exile-mcp econ arbitrage --quotes @quotes.json
exile-mcp econ prices --category currency
exile-mcp meta live --mode sc
exile-mcp hype scan --query "Deadeye" [--transcripts ./transcripts]
exile-mcp creators list|pulse|discover|add|remove
exile-mcp guides search "Deadeye" --pob-only
exile-mcp builds import ./my-mobalytics-build.zip   # Parse & save multi-stage PoE2 1.0 .zip / .build files
exile-mcp knowledge search "fracturing orb"
exile-mcp knowledge explain "block cap deflection"
```

---

## Generated Game Data

`poe2_search_knowledge` and `poe2_explain_mechanic` also search entities generated from public data exports (hand-written mechanic entries always rank first):

- `data/entities-1.0.json.gz`: uniques with mods, base items, skill/support gems with tags, key items and fragments, boss areas, monster resistances and per-level base life. Built by `npm run extract:entities` from [repoe-fork/poe2](https://github.com/repoe-fork/poe2) (pinned commit, recorded in the file's `source`) plus the PoB2 install for unique mods and monster resistances, which the repoe export lacks.
- `data/tree-1.0.json.gz`: every passive node (small nodes with stats, quest-reward passives, ascendancy, sockets), plus PoB2 `sourceVersion`/`fetchedAt` provenance. `npm run extract:tree`.
- Env: `EXILE_MCP_ENTITIES_PATH` / `EXILE_MCP_TREE_PATH` point at replacement packs. Boss life multipliers and boss resistances are not in the export and are never guessed.

---

## Privacy-First Opt-In Telemetry & `report-sale`

Anonymous telemetry is **strictly OFF by default** (`DO_NOT_TRACK=1` and the `EXILE_MCP_TELEMETRY=0` kill-switch are always honored).

```bash
exile-mcp telemetry preview                                        # Inspect exact JSON payload first
exile-mcp telemetry enable                                         # Opt in to anonymous calibration data
exile-mcp telemetry disable                                        # Turn off immediately (0 telemetry traffic)
exile-mcp report-sale --item @item.txt --sold "4 div" --dry-run    # Preview a sanitized rare sale report
exile-mcp report-sale --item @item.txt --sold "4 div"              # Submit actual sale price for calibration
```

- **What is collected (only when opted in or explicitly submitted):** allow-listed bucketed signals (monthly rotating anonymous ID salt over `~/.exile-mcp/config.json`, tool name, sanitized bucketed parameters/outcomes, latency band, `exile-mcp` version & PoE2 patch) and sanitized `report-sale` / `poe2_report_outcome` item/price records. Community empirical craft weight aggregation enforces a **`k >= 5` + `n >= 50`** privacy & statistical gate.
- **What is NEVER collected:** no IP addresses written to datasets, no PoB export codes, no `EXILE_MCP_POESESSID` session cookies, no GGG account/character names, no local file paths, no chat transcripts, and no game memory or overlays.
- **Why opt in:** Real-world tool outcomes and `report-sale` submissions directly calibrate PoE2 `1.0.0c` rare pricing fixtures (`pricing-fixtures-1.0.json`), mod-pool edge cases, and crafting accuracy. Full schema and details in [**`PRIVACY.md`**](https://github.com/grayslawson/exile-mcp/blob/main/PRIVACY.md).

---

## License & Attribution

- **Code License**: Released under the [MIT License](https://github.com/grayslawson/exile-mcp/blob/main/LICENSE) (`Copyright (c) 2026 Grayswandir`).
- **Non-Affiliation**: `exile-mcp` is an independent open-source project and is **not** affiliated with, endorsed by, or sponsored by Grinding Gear Games (GGG). Path of Exile 2 is a trademark of Grinding Gear Games.
- **Game Data Separation**: Mod weights and item pool tables bundled in `data/mod-pools-1.0.json.gz` are community-curated empirical estimates for PoE2 1.0 and are clearly separated from the MIT-licensed solver, parser, and MCP server code. Live endpoints optionally query public `poe.ninja`, `poe2scout`, `pobb.in`, and Reddit JSON feeds only when invoked.
- **Privacy & Opt-In Telemetry**: Anonymous usage telemetry is **strictly OFF by default** (`DO_NOT_TRACK=1` honored). See [**`PRIVACY.md`**](https://github.com/grayslawson/exile-mcp/blob/main/PRIVACY.md) for the exact payload schema, `exile-mcp telemetry preview`, and how `exile-mcp report-sale` / `poe2_report_outcome` helps calibrate PoE2 1.0 rare pricing.
