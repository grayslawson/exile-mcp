# Changelog

All notable changes to **`exile-mcp`** are documented in this file.
Releases are automated via [Release Please](https://github.com/googleapis/release-please) using [Conventional Commits](https://www.conventionalcommits.org/).

## [1.1.0](https://github.com/grayslawson/exile-mcp/compare/v1.0.0...v1.1.0) (2026-12-29)

First weekly Tuesday feature release of **`exile-mcp`** for Path of Exile 2 (`1.0.1` — *Conquerors of Wraeclast*).

### Highlights

* **Clean-room PoE 2 Timeless Jewel seed solver (`Heroic Tragedy` & `Undying Hate`):** Pure-TS `TinyMT32` 2-step seed solver inside `poe2_jewel_recommend` (`historic_jewel`) with DPS/EHP Pareto frontiers, `keep_original_node_ids`, "at least K of N" notable bucket matching, copy-pasteable PoB2 item text, Sinister Jewel Socket rejection, `Undying Hate` desecration warnings, and chunked Trade2 seed URLs (`buildTimelessSeedTradeUrls`, `poe2_trade_url` `timeless_seeds`) staying safely under Trade2's per-query stat-filter cap.
* **Major PoB2 engine & build-audit upgrades:**
  * `poe2_pob_audit`: unified `not_counted` ledger (dropped items, unmapped passives, unparsed mod lines) and optional `include_slot_impact` (`if_removed` marginal DPS/EHP/resist/Spirit deltas per worn slot).
  * `poe2_pob_compare`: optional `rank_swaps` ("Next Best Upgrade") evaluating each differing gear slot one at a time against `dps`, `ehp`, `life`, or `balanced`.
  * `poe2_pob_tree` & `poe2_pob_tree_next`: offline `Σ` folded passive stat summaries, multi-`<Spec>` progression diffs (`compare_specs`), BFS connectivity-safe `mode: "respec"` advice, and granular metric sweeps (`bleed_dps`, `ignite_dps`, `poison_dps`, `phys_max_hit`, `es`, `block`, `move_speed`, etc.).
  * `poe2_whatif`: Weapon Set I/II passive allocation (`weapon_set` / `active_weapon_set`), mutated PoB2 code & local XML export, Giant's Blood 2H upgrade support, hard gear-slot constraints, and Shaman Bonded guards.
* **3× faster cold start, ~50% fewer schema tokens & 70% smaller npm tarball:** Upgraded to the `2026-07-28` MCP spec with a leaner schema diet (`core` ~1,664 tokens), 15.9 ms cold-start probe, and excluded demo media from the npm tarball (**14.2 MB → 4.2 MB**) while bundling `apps/overlay/index.html` so `npx exile-mcp overlay` works out of the box.
* **Clean-room MIT GameDB & 113/113 universal benchmark:** Bundled `data/gamedb-1.0.json.gz` (914 keywords, 26 ascendancies, 1,246 gems, 642 spectres, 1,613 extended mods, 127 Vaal enchants, 959 anoints, 543 world areas) with `< 2 ms` offline lookups, pure-TS passive tree BFS/Steiner routing, `65/65` player-bench, and `113/113` universal benchmark.
* **Native Tauri overlay overhaul & in-app release schedule notices:** Rebuilt WebView2 overlay UI and progressive inspect pipeline, plus a dismissible in-app release-schedule banner (`#releaseNotice` + `#channelPill`), `exile-mcp_status` `release_channel` metadata, and `exile-mcp upgrade --nightly|--stable` supporting **weekly Tuesday stable releases (`@latest`)** and **daily opt-in builds (`@nightly`, 05:00 UTC)**.
* **`exilemcp.com` launch, Conquerors 1.0.1 & Tablet guides:** Launched the full site with 36+ Field Manuals, 49 programmatic PoE 2 SEO hubs, cartographic `/war/` Conquerors map, Precursor Tablet crafting/pricing/0-FP regex guide, and fixed regex tier prefixes, 20-use caps, 4-digit rolls, and `^/$` anchors.
* **Trade2 resilience & creator ecosystem:** Hardened Trade2 queue, stepped relaxation, rate-limit persistence, Expedition Logbook & Surrounded negated-bound mappings, 1.0 farming strategy DB, and added `Subtractem` + `Undying Hate` meta tracking.

### Features

* **builds,telemetry:** add 10 verified 1.0 builds, YouTube RSS creator ingestion, and fix /api/ecosystem mapping ([#241](https://github.com/grayslawson/exile-mcp/issues/241)) ([e98bd5b](https://github.com/grayslawson/exile-mcp/commit/e98bd5b07f3adab04bb2409fb69ef4eb1ba13120))
* **data,pob,trade:** integrate PoE2 1.0.1, automated patch sync, build intelligence, and invariant verifier ([#261](https://github.com/grayslawson/exile-mcp/issues/261)) ([d6fa0c7](https://github.com/grayslawson/exile-mcp/commit/d6fa0c757c55487b726d81384c646954fd736b14))
* **economy:** add PoE2 1.0 farming strategy database and rolling index ([#244](https://github.com/grayslawson/exile-mcp/issues/244)) ([7f35873](https://github.com/grayslawson/exile-mcp/commit/7f358733fdc6465246f47ad4780853d55c2fd1f8))
* **growth,seo:** 1-click README installs, 49 programmatic PoE 2 SEO hubs, 100% OG/JSON-LD, shareable URLs & GameDB hygiene ([#272](https://github.com/grayslawson/exile-mcp/issues/272)) ([1a00caf](https://github.com/grayslawson/exile-mcp/commit/1a00cafbeceacfb922eb81b6800dce5737a80473))
* **launch,seo,plg:** ship SEO/GEO overhaul, zero-backend web tools, SVG/PNG receipt cards, digest workflow, and engineering blog ([#235](https://github.com/grayslawson/exile-mcp/issues/235)) ([0b048b0](https://github.com/grayslawson/exile-mcp/commit/0b048b04959ea126d4e291624e6ffbbfa70325aa))
* **mcp:** append visible human-readable update banner block on once-per-session update poke ([#226](https://github.com/grayslawson/exile-mcp/issues/226)) ([660becd](https://github.com/grayslawson/exile-mcp/commit/660becded6056f44d00dbbfe9ff9c27240cd4232))
* **mcp:** cut tokens ~50%, 3x faster cold start, 2026-07-28 MCP spec, mobile layout CI & core engine fixes ([#270](https://github.com/grayslawson/exile-mcp/issues/270)) ([e44ed0b](https://github.com/grayslawson/exile-mcp/commit/e44ed0b9c941c7a71167aa6634668b64beeadbaa))
* **meta:** harden build-index store and seed from sanctioned sources ([#239](https://github.com/grayslawson/exile-mcp/issues/239)) ([5642c45](https://github.com/grayslawson/exile-mcp/commit/5642c45677798a81131ba4ae17360438a895c317))
* **nightly:** add nightly install UI/docs and opt-out diagnostics ([#248](https://github.com/grayslawson/exile-mcp/issues/248)) ([34f2f59](https://github.com/grayslawson/exile-mcp/commit/34f2f5995c0da3690a5cba0f8259bffea362f590))
* **pob,trade,overlay:** Timeless Jewel seed solver, PoB2 respec/swap/slot-impact upgrades, in-app release notices & v1.1.0 release hardening ([#280](https://github.com/grayslawson/exile-mcp/issues/280)) ([1cc2fe3](https://github.com/grayslawson/exile-mcp/commit/1cc2fe34b5d8cadaf816e51b3af50fb404f7d648))
* **pob:** export mutated PoB2 code and local XML from poe2_whatif ([#253](https://github.com/grayslawson/exile-mcp/issues/253)) ([feb41c2](https://github.com/grayslawson/exile-mcp/commit/feb41c2beb6b53ed14480615f2895e9398e923ca))
* **pob:** support weapon_set passive allocation and active_weapon_set in poe2_whatif ([#254](https://github.com/grayslawson/exile-mcp/issues/254)) ([3300b3f](https://github.com/grayslawson/exile-mcp/commit/3300b3f0d2d5ead4a0152fcf01719a44b7eb03c3))
* PoE2 1.0.1 accuracy, constraint ledger, memory v2, SVG visuals & docs polish ([#266](https://github.com/grayslawson/exile-mcp/issues/266)) ([29d9f3d](https://github.com/grayslawson/exile-mcp/commit/29d9f3d86d536f23ee1a27fcdbc4200672f54592))
* **telemetry:** upgrade Observatory dashboard to v2 ([#240](https://github.com/grayslawson/exile-mcp/issues/240)) ([5746390](https://github.com/grayslawson/exile-mcp/commit/574639073f19b654cfbe0ef0f25adc25d26c01de))
* **trade:** harden Trade2 queue, rate limiter, persistence, and caller bursts ([#243](https://github.com/grayslawson/exile-mcp/issues/243)) ([6abccf8](https://github.com/grayslawson/exile-mcp/commit/6abccf81614f61a1e06c16bef8629efa8f79a40e))
* universal 113-case benchmark, clean-room MIT GameDB, passive tree graph, fail-closed validation & schema diet ([#268](https://github.com/grayslawson/exile-mcp/issues/268)) ([bc0420e](https://github.com/grayslawson/exile-mcp/commit/bc0420e42226d48c720cfc82c7d7528e2d2eeaff))
* **website,pob,mcp:** launch exilemcp.com (36 Field Manuals + 6 tools), setup-pob, and fix [#257](https://github.com/grayslawson/exile-mcp/issues/257)/[#256](https://github.com/grayslawson/exile-mcp/issues/256)/[#251](https://github.com/grayslawson/exile-mcp/issues/251) ([#258](https://github.com/grayslawson/exile-mcp/issues/258)) ([6ccf021](https://github.com/grayslawson/exile-mcp/commit/6ccf02151f63ff3a2b517fc42efc39fe699c4b16))
* **website:** add Conquerors 1.0.1 guide, full sitemap/SEO/JSON-LD, unified 7-tool nav & viral share buttons ([#269](https://github.com/grayslawson/exile-mcp/issues/269)) ([b61174c](https://github.com/grayslawson/exile-mcp/commit/b61174cdbda9942a77fd9510987ba2c555c6bd36))
* **website:** cartographic /war/ map overhaul, unified NavDock toolbar & Google/Bing SEO CLI + IndexNow ([#271](https://github.com/grayslawson/exile-mcp/issues/271)) ([bcf5e65](https://github.com/grayslawson/exile-mcp/commit/bcf5e6520065312c80490aed40d3d2511a90e2df))


### Bug Fixes

* **builds:** fix 404/stale 1.0 guide URLs and dedup creator RSS builds ([#242](https://github.com/grayslawson/exile-mcp/issues/242)) ([3e5bb69](https://github.com/grayslawson/exile-mcp/commit/3e5bb69ca86976bbbab740aa4baf834f3991142d))
* **digest:** price Discord announcements and digest in chaos/div ([#238](https://github.com/grayslawson/exile-mcp/issues/238)) ([8541eb4](https://github.com/grayslawson/exile-mcp/commit/8541eb4e202cfdb9405dfa205202913caa0e605b))
* **knowledge:** document 2-row Conquerors army deployment grid and block middle-row hallucinations ([#276](https://github.com/grayslawson/exile-mcp/issues/276)) ([d6c79ac](https://github.com/grayslawson/exile-mcp/commit/d6c79ac3119ee8b1514760ea400b362f10b46fa3))
* **parser:** recognize anoints and telemetry-reported 1.0 mod wordings ([#231](https://github.com/grayslawson/exile-mcp/issues/231)) ([c513d04](https://github.com/grayslawson/exile-mcp/commit/c513d04cf0d523229a93497f6b2539897d977873))
* **pob,trade,knowledge:** hard gear-slot constraints, Shaman Bonded guard, stepped Trade2 relaxation, and 1.0.1 mechanics ([#278](https://github.com/grayslawson/exile-mcp/issues/278)) ([09686f3](https://github.com/grayslawson/exile-mcp/commit/09686f3a0ad06040957a7dad2e5f448a8dfcf8c8))
* **pob,trade,pricing,mcp:** Giant's Blood 2H upgrades, audit key_mods, supports warning, compact whatif, and bare rune pricing ([#249](https://github.com/grayslawson/exile-mcp/issues/249)) ([1bfaf5f](https://github.com/grayslawson/exile-mcp/commit/1bfaf5f0f50e44628c60651b36b97a5a64bd2688))
* **pob:** keep event loop ref while probing local LuaJIT engine ([#229](https://github.com/grayslawson/exile-mcp/issues/229)) ([203458f](https://github.com/grayslawson/exile-mcp/commit/203458f3d8d37219d10d3c42f855cbeafd5deec4))
* **pob:** use platform-specific LUA_CPATH and preserve inherited path ([#232](https://github.com/grayslawson/exile-mcp/issues/232)) ([ae2f0c4](https://github.com/grayslawson/exile-mcp/commit/ae2f0c4df3fb235405be4a43f770c719351c9ec5))
* **regex:** fix tier 1-9 prefix, 20-use cap, 4-digit rolls, ^/$ anchors, and tablet guide syntax ([#277](https://github.com/grayslawson/exile-mcp/issues/277)) ([6d456f7](https://github.com/grayslawson/exile-mcp/commit/6d456f720b75e31b28a4256255524d501ce205fc))
* **telemetry:** deduplicate closed auto-triage issues to stop duplicate reopen spam ([#200](https://github.com/grayslawson/exile-mcp/issues/200)) ([a8f4976](https://github.com/grayslawson/exile-mcp/commit/a8f49762099f088e79f171a98a61ed9791b43f08))
* **telemetry:** pass version into gate helpers for nightly test parity ([#250](https://github.com/grayslawson/exile-mcp/issues/250)) ([f2e567e](https://github.com/grayslawson/exile-mcp/commit/f2e567eadbc091aa5d1269306acfcccae1f7460b))
* **trade,economy,pob,crafting,mcp,overlay,data:** PoE2 1.0.1 resilience, pricing calibration, PoB2/crafting/overlay fixes ([#255](https://github.com/grayslawson/exile-mcp/issues/255)) ([8395ed4](https://github.com/grayslawson/exile-mcp/commit/8395ed442716d78d9a20b0e636341af7ad9c5304))
* **trade,pob,knowledge,meta:** harden Trade2 URLs/locked runes, live PoB2 stats, Tier-0 guardrails, meta fallback, and endgame base filters ([#233](https://github.com/grayslawson/exile-mcp/issues/233)) ([0052916](https://github.com/grayslawson/exile-mcp/commit/00529165a10164d779002f9389643797690dcc9b))
* **trade2:** accept Expedition Logbook base_type and hint non-gear catalog items ([#252](https://github.com/grayslawson/exile-mcp/issues/252)) ([5bedba8](https://github.com/grayslawson/exile-mcp/commit/5bedba8c783fb37fda210f07919c344f3159d647))
* **trade2:** alias dotted weapon.quarterstaff and common prefixed categories ([#230](https://github.com/grayslawson/exile-mcp/issues/230)) ([67d12d9](https://github.com/grayslawson/exile-mcp/commit/67d12d9fc88484bec6797ea6e6f7a90e2515d58d))
* **trade2:** map 'Require # fewer enemies to be Surrounded' with negated bounds ([#260](https://github.com/grayslawson/exile-mcp/issues/260)) ([9478539](https://github.com/grayslawson/exile-mcp/commit/94785397dd00f8f281137eb8ccc5f05510bf9807))


### Performance & Math

* **overlay:** overhaul native Tauri overlay, WebView2 UI, and progressive inspect pipeline ([#273](https://github.com/grayslawson/exile-mcp/issues/273)) ([a30ddd5](https://github.com/grayslawson/exile-mcp/commit/a30ddd5342d2b5bf2e62556be2a2d0bbc02163a3))

## [1.0.0](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.12...v1.0.0) (2026-12-23)

First general-availability release of **`exile-mcp`** for Path of Exile 2 (`1.0.1` — *Conquerors of Wraeclast*).

### Highlights

* **30/30 Player-Bench (100.0%, 0 known gaps):** Closed the remaining `trap-fake-skill` gap so unverified skill names refuse cleanly; `13/13` honesty checks pass (`13` caveated, `5` provisional, `4` refused) across all 68 MCP tools (`10` core + `poe2_module` progressive disclosure).
* **Hardened security & Trade2 rate-limit queue:** Built-in `X-Rate-Limit-*` pacing with 5m search / 10m item disk caching, seller deduplication, and zero-secret logging; optional `POESESSID` stays in the OS keyring.
* **No-fake-prices policy & honest PoB2 math:** Live Trade2 comps with dilution guards and outlier-stripped IQR quartiles; empty comps return direct Trade2 links and explicit `heuristic_fallback` labels, and exact DPS/EHP deltas require a real headless PathOfBuilding-PoE2 + LuaJIT run.
* **Crafting & 1.0.1 safety net:** Full Bellman SSP MDP + Desecrate planning, keeper-removal checks (`Omen of Whittling` / `Void Flux` / `Sinistral/Dextral Annulment`), and strict live-catalog allowlist blocking removed PoE 1 / EA items.
* **Experimental passive overlay & GeForce NOW mode:** Win32 `WM_CLIPBOARDUPDATE` cursor Mini-HUD, read-only `Client.txt` map timer, and tokenized `Shift+Tab` Steam Overlay HUD (`--mode gfn`) with zero memory reads or input automation.
* **Redesigned project site & real-player demos:** Six real-question MP4/GIF demos, interactive showcase, and one-paste AI installer (`llms-install.md`).

### Features

* v1.0 GA readiness overhaul (security, Trade2 queue, no-fake-prices, crafting/PoB2 honesty, AI overlay, 30/30 bench & site redesign) ([#170](https://github.com/grayslawson/exile-mcp/issues/170)) ([5b91e96](https://github.com/grayslawson/exile-mcp/commit/5b91e969a89675ec5455fc90da91cc0629f1f639))

## [0.2.0-alpha.12](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.11...v0.2.0-alpha.12) (2026-12-23)


### Features

* **benchmarks:** deterministic player-question runner with fixture mode ([#93](https://github.com/grayslawson/exile-mcp/issues/93)) ([16c9c8e](https://github.com/grayslawson/exile-mcp/commit/16c9c8e713c7ca9fca853ef0f6c2ae872be7e613))
* **benchmarks:** player-facing chart generator from committed results JSON ([#94](https://github.com/grayslawson/exile-mcp/issues/94)) ([0ba2873](https://github.com/grayslawson/exile-mcp/commit/0ba287392b6eb6ceb3a0b7b37eea7e6ce32c5599))
* **crafting:** unify Ex:Div pricing and flag provisional prices ([#79](https://github.com/grayslawson/exile-mcp/issues/79)) ([9449298](https://github.com/grayslawson/exile-mcp/commit/9449298c3860ed6b49017fd074fe6678cedd3ec8))
* **economy:** Conquerors 1.0 Castle Waystone tiers, per-row boss EV provenance, commander caveat ([#89](https://github.com/grayslawson/exile-mcp/issues/89)) ([3b4f2d6](https://github.com/grayslawson/exile-mcp/commit/3b4f2d6e9e8d4570a1ac7154de47ddce47f1d7dd))
* **knowledge:** add 1.0 Expedition, Strongbox and Temple of Atziri entries ([#110](https://github.com/grayslawson/exile-mcp/issues/110)) ([4a8e5d9](https://github.com/grayslawson/exile-mcp/commit/4a8e5d9437b72fb6e68097c60c31d7e14dfc9c5e))
* **knowledge:** reject empty queries, single-request wiki extract, lazy index, explain topic telemetry ([#86](https://github.com/grayslawson/exile-mcp/issues/86)) ([079d470](https://github.com/grayslawson/exile-mcp/commit/079d470d032cfb0b3044ae4d354fc63d4aa9c2c8))
* **mcp:** add poe2_entity static entity lookup tool (67→68) ([#91](https://github.com/grayslawson/exile-mcp/issues/91)) ([2611afa](https://github.com/grayslawson/exile-mcp/commit/2611afa8f73332695c53286b595049d6ebbfc6e2))
* **mcp:** add read-only poe2_client_log tool for Client.txt session logs ([#90](https://github.com/grayslawson/exile-mcp/issues/90)) ([7c9400c](https://github.com/grayslawson/exile-mcp/commit/7c9400ca208f9fee98b1f1b431983b3ee01cdc34))
* **mcp:** offline upgrade prompt, compact update payload, filter discovery and POESESSID docs ([#74](https://github.com/grayslawson/exile-mcp/issues/74)) ([4eb5d95](https://github.com/grayslawson/exile-mcp/commit/4eb5d95ae0e8be401272cd64f063220585e347df))
* **mcp:** slim tool descriptions into tools/guide resource and add next-tool hints ([#78](https://github.com/grayslawson/exile-mcp/issues/78)) ([033be03](https://github.com/grayslawson/exile-mcp/commit/033be036f2827e4468aac9ccec4c8b983490b3a5))
* **meta:** degrade poe.ninja internal endpoints to last-good cache with source/age provenance ([#70](https://github.com/grayslawson/exile-mcp/issues/70)) ([a95d245](https://github.com/grayslawson/exile-mcp/commit/a95d2450fd71a407a33e4855461e597982e3479e))
* **pob:** PoB2 0.27 bring-up, tree-next main skill docs, pob audit telemetry ([#84](https://github.com/grayslawson/exile-mcp/issues/84)) ([df2dc2c](https://github.com/grayslawson/exile-mcp/commit/df2dc2c9cc16ba83ecb991a20934d580bcce2883))
* **pricing:** honest pricingMethod/priceSource, KPI buckets, calibration feedback, faster comp ladder ([#77](https://github.com/grayslawson/exile-mcp/issues/77)) ([7f7fc2a](https://github.com/grayslawson/exile-mcp/commit/7f7fc2ac126a79d500a00a323aae7dd8d3fda6c0))
* single UA helper from EXILE_MCP_VERSION + dataset vintage stamps ([#76](https://github.com/grayslawson/exile-mcp/issues/76)) ([88ae051](https://github.com/grayslawson/exile-mcp/commit/88ae0517babbe9408dbe0c302535ba9cd970d29c))
* **trade2:** resilient stats loading, rate-limit caps, and zero-result recovery ([#73](https://github.com/grayslawson/exile-mcp/issues/73)) ([fd873fc](https://github.com/grayslawson/exile-mcp/commit/fd873fced1bb23a15ea0b46513a77260bf40c362))


### Bug Fixes

* **crafting:** Greater Exaltation validation, price override keys, route EV and bulk resale placeholder ([#99](https://github.com/grayslawson/exile-mcp/issues/99), [#100](https://github.com/grayslawson/exile-mcp/issues/100)) ([#116](https://github.com/grayslawson/exile-mcp/issues/116)) ([619acb9](https://github.com/grayslawson/exile-mcp/commit/619acb92d1f9bd27eaba14ea7b624c248169cd5f))
* **crafting:** key Desecrated odds off weightKnown, strip flavour/localized noise ([#82](https://github.com/grayslawson/exile-mcp/issues/82)) ([dd488ab](https://github.com/grayslawson/exile-mcp/commit/dd488ab06e2799fff8b68d3836ab543676984742))
* **mcp:** tell clients to verify PoE2 mechanics before stating them ([#134](https://github.com/grayslawson/exile-mcp/issues/134)) ([dee69d3](https://github.com/grayslawson/exile-mcp/commit/dee69d312ac5ff888410c7f0f5876ebe316962a0))
* **parser:** recognise telemetry-reported base mod templates ([#137](https://github.com/grayslawson/exile-mcp/issues/137), [#141](https://github.com/grayslawson/exile-mcp/issues/141)-[#144](https://github.com/grayslawson/exile-mcp/issues/144)) ([#145](https://github.com/grayslawson/exile-mcp/issues/145)) ([16bc340](https://github.com/grayslawson/exile-mcp/commit/16bc34026bb5aaccb9ef221960676ba6fbaf5392))
* **pob:** honest Luau-syntax diagnostics for PoB2 &gt;=0.24 ([#75](https://github.com/grayslawson/exile-mcp/issues/75), [#102](https://github.com/grayslawson/exile-mcp/issues/102)) ([#128](https://github.com/grayslawson/exile-mcp/issues/128)) ([1689718](https://github.com/grayslawson/exile-mcp/commit/1689718747cbc8a045f1521172000455017aba87))
* **regex:** return explicit warnings for unsupported stash/item/jewel ([4a8e5d9](https://github.com/grayslawson/exile-mcp/commit/4a8e5d9437b72fb6e68097c60c31d7e14dfc9c5e))
* **telemetry:** stop expected Trade2 client-input/rate-limit outcomes from filing telemetry issues ([#104](https://github.com/grayslawson/exile-mcp/issues/104)) ([959cc35](https://github.com/grayslawson/exile-mcp/commit/959cc358e1ff237b4ba5e31abe56acd65ea93d9c))


### Documentation

* **benchmarks:** lead with player-question answers and demote maintainer telemetry ([#101](https://github.com/grayslawson/exile-mcp/issues/101)) ([d67ec8b](https://github.com/grayslawson/exile-mcp/commit/d67ec8b8db7fe090743e8d82a72875023dba6285))
* **benchmarks:** player-question corpus, grading rules, result schema and chart inventory ([#92](https://github.com/grayslawson/exile-mcp/issues/92)) ([66933aa](https://github.com/grayslawson/exile-mcp/commit/66933aa1cc65642613b0e28da9e070b89612d322))
* refresh player-bench results, charts and docs for main HEAD ([#103](https://github.com/grayslawson/exile-mcp/issues/103)) ([263dc39](https://github.com/grayslawson/exile-mcp/commit/263dc39ef920568c54277bb3bfa55cf63b7395db))


### Tests & Benchmarks

* generator drift + data smoke tests, dashboard KPI delta fixes, phase timing for slow tools ([#83](https://github.com/grayslawson/exile-mcp/issues/83)) ([3f7c3a7](https://github.com/grayslawson/exile-mcp/commit/3f7c3a749a060899e7616f6edc01a5c110276e1e))

## [0.2.0-alpha.11](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.10...v0.2.0-alpha.11) (2026-12-22)


### Features

* mod pool inspector, farming kit, filter patcher and craft lever comparison ([#67](https://github.com/grayslawson/exile-mcp/issues/67)) ([7efd770](https://github.com/grayslawson/exile-mcp/commit/7efd770885f1fe02a7f4854b083f5b7f0fb24444))


### Bug Fixes

* **pricing:** price desecrated uniques and fractured bases from matching comps ([7efd770](https://github.com/grayslawson/exile-mcp/commit/7efd770885f1fe02a7f4854b083f5b7f0fb24444))
* **trade:** canonicalize item base names in Trade2 searches ([7efd770](https://github.com/grayslawson/exile-mcp/commit/7efd770885f1fe02a7f4854b083f5b7f0fb24444))

## [0.2.0-alpha.10](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.9...v0.2.0-alpha.10) (2026-12-22)


### Features

* **pob:** batch item comparison, assumed-charge detection, trade-item and audit accuracy fixes ([#63](https://github.com/grayslawson/exile-mcp/issues/63)) ([499ad42](https://github.com/grayslawson/exile-mcp/commit/499ad420b667bcbef79ed8c491ec05f7eeaece78))
* **telemetry:** surface actionable problem signals and file deduped issues ([8d07600](https://github.com/grayslawson/exile-mcp/commit/8d07600c3ebaa19a4a5ba3181873b85dc668d553))


### Bug Fixes

* **data:** sync PoE2 game data from PoB2 0.27.0 ([#50](https://github.com/grayslawson/exile-mcp/issues/50)) ([da5e073](https://github.com/grayslawson/exile-mcp/commit/da5e073bb80a80e093291eafae93d0fbe81b700d))
* **http:** deliver 413 instead of resetting oversized uploads ([499ad42](https://github.com/grayslawson/exile-mcp/commit/499ad420b667bcbef79ed8c491ec05f7eeaece78))
* **pob:** keep quality, sockets and implicits when equipping trade-search listings ([499ad42](https://github.com/grayslawson/exile-mcp/commit/499ad420b667bcbef79ed8c491ec05f7eeaece78))
* **pob:** measure assumed-charge DPS inflation and treat unset enemyIsBoss as Pinnacle ([499ad42](https://github.com/grayslawson/exile-mcp/commit/499ad420b667bcbef79ed8c491ec05f7eeaece78))
* **telemetry:** serve triage-state.json from the read-only file endpoint ([295aacb](https://github.com/grayslawson/exile-mcp/commit/295aacb5c518294e95b5cf01b6c8069d330cb7ed))
* **trade:** keep repeated mod lines on listings ([499ad42](https://github.com/grayslawson/exile-mcp/commit/499ad420b667bcbef79ed8c491ec05f7eeaece78))


### Documentation

* refresh project guides and GitHub Pages ([#55](https://github.com/grayslawson/exile-mcp/issues/55)) ([a078168](https://github.com/grayslawson/exile-mcp/commit/a078168a915f62806de2bea93314fda4c2a16b01))

## [0.2.0-alpha.9](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.8...v0.2.0-alpha.9) (2026-12-21)


### Bug Fixes

* **pob:** allocate campaign quest-reward tree nodes on PoB 0.27+ ([#46](https://github.com/grayslawson/exile-mcp/issues/46)) ([7cbfd46](https://github.com/grayslawson/exile-mcp/commit/7cbfd46cb1e3a0d8a4484a4ab9ab8ae36ac63da6))

## [0.2.0-alpha.8](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.7...v0.2.0-alpha.8) (2026-12-21)


### Features

* **pob:** choose the main skill and PoB config for poe2_pob_tree_next ranking ([1c52a09](https://github.com/grayslawson/exile-mcp/commit/1c52a0941635fe5467b1fd282b25e32c46a2b732))


### Bug Fixes

* **pob:** trust an explicit LUAJIT path and explain probe failures ([397f70f](https://github.com/grayslawson/exile-mcp/commit/397f70f41b35cc05665b9f534829368ae7d01257))
* **trade:** reject raw stat IDs missing from the live Trade2 stats list ([3a427f8](https://github.com/grayslawson/exile-mcp/commit/3a427f84ace9edc161383ec54aa03179b97ce426))

## [0.2.0-alpha.7](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.6...v0.2.0-alpha.7) (2026-12-20)


### Features

* **knowledge:** add Conquerors progression, Supplies priority and Waystone-tier caveat ([8f3b476](https://github.com/grayslawson/exile-mcp/commit/8f3b476637a0d4fb94e954671615bb8555fbbe44)), closes [#39](https://github.com/grayslawson/exile-mcp/issues/39)
* **trade:** add first-class Waystone map_filters, modifier count, and hazard/tablet aliases to Trade2 URL generator ([49bcd8e](https://github.com/grayslawson/exile-mcp/commit/49bcd8e4c5394a9961e7232ce4e2108ff7bbf8d2))


### Bug Fixes

* **filter:** use Augment class and valid 1.0 omen names in generated filters ([6728e12](https://github.com/grayslawson/exile-mcp/commit/6728e12a9b4e435f21aa914d1ed78b41fb9b729a))
* **release,glama:** repair auto-release pipeline and add Glama build spec ([c272bcc](https://github.com/grayslawson/exile-mcp/commit/c272bcc1160b3d04bb4ee7d9ce56898eaf2d49ef)), closes [#42](https://github.com/grayslawson/exile-mcp/issues/42)
* **runes:** stop suggesting removed Tempered Runes ([5fae6f2](https://github.com/grayslawson/exile-mcp/commit/5fae6f2c3454f7c39f92b90814be5ef52da6dd91))
* **trade:** resolve Movement Speed Penalty and item-text stat variants ([7a06d9f](https://github.com/grayslawson/exile-mcp/commit/7a06d9f0fa9e20437348b081a2f552d819b8a512)), closes [#40](https://github.com/grayslawson/exile-mcp/issues/40)
* **trade:** retry transient Trade2 HTTP 502/504 gateway errors ([2578393](https://github.com/grayslawson/exile-mcp/commit/257839360a75a5ccf74ce5dc1154c56b29d932a5)), closes [#41](https://github.com/grayslawson/exile-mcp/issues/41)

## [0.2.0-alpha.6](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.5...v0.2.0-alpha.6) (2026-12-18)


### Features

* **crafting:** enforce strict live-catalog allowlist and block Omen of Corruption ([#37](https://github.com/grayslawson/exile-mcp/issues/37)) ([9a4dca7](https://github.com/grayslawson/exile-mcp/commit/9a4dca70d9b63033826fdea00b43a7d84d859d30))


### Bug Fixes

* **crafting:** remove Expedition Recombinator and block in PoE 2 1.0 validator ([#36](https://github.com/grayslawson/exile-mcp/issues/36)) ([fc8afba](https://github.com/grayslawson/exile-mcp/commit/fc8afbaaa77a49440d223a6dc4ca2a94f3c74c0d))

## [0.2.0-alpha.3](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.2...v0.2.0-alpha.3) (2026-12-17)

### Bug Fixes

* **pob:** add retired 1.0 support `"Ballistics"` (`ProjectileAccelerationSupportThree`) to `POE2_REMOVED_SUPPORTS_1_0` and exclude removed supports in both `rankSupportGems` and `rankSupportGemsWithEngine` without blocking legal lower tiers (e.g., `Rapid Attacks II`)
* **filter:** stop flagging live-parsed Chaotic Ritual Omens (`Omen of Chaotic Rarity/Quantity/Monsters/Effectiveness`) as critical `parse_error` in `poe2_filter_audit`
* **skills/docs:** fix `Astrid's Creativity` (`isSocketBound: true`), add `"Ballistics"` to removed 1.0 support guardrails, replace stale pre-launch phrasing with live-1.0 language, and trim duplicated boilerplate across `skills/*/SKILL.md`

### Performance & Math

* **regex:** precompute minimal unique tokens and hoist regexes in `src/regex/compiler.ts` to eliminate `O(T²·L²·F)` set-cover recomputation
* **knowledge:** memoize stemming, pre-index category buckets and padded keyword phrases, and cache prepared clauses in `src/knowledge/search.ts`
* **crafting & economy:** consolidate duplicate currency price maps across `ssp.ts` / `midcraft.ts`, hoist hot-loop regexes, cache `ModTierSpec` templates and pricing fixtures, and skip redundant warning generation in internal solver loops
* **pob:** hoist hot-loop `RegExp` matchers in `src/pob/mapClear.ts` and `src/pob/explainCalc.ts`

## [0.2.0-alpha.2](https://github.com/grayslawson/exile-mcp/compare/v0.2.0-alpha.1...v0.2.0-alpha.2) (2026-12-17)


### Features

* add default core MCP profile, SQLite+FTS5 gamedata DB, .mcpb bundler, local PoB2 discovery, and doctor checks ([39cc735](https://github.com/grayslawson/exile-mcp/commit/39cc73530ca543e9213b85815c8707cb86da3999))
* add loot filter generator/restyler, ToS-safe Windows overlay companion, and multilingual i18n aliases + README_ZH ([5aa7eb0](https://github.com/grayslawson/exile-mcp/commit/5aa7eb0cfe1ddce47b720936246ce4ba2396a03f))
* add poe.ninja protobuf index, patch-impact/map-clear/explain-calc, joint cart, semi-finished trade, odds ranges, and OS keyring ([8aaa3d3](https://github.com/grayslawson/exile-mcp/commit/8aaa3d3ab8439db59e100df10d28960260191443))
* add poe2_module search, validated poe2_craft_coach, and GeForce NOW support for filter & overlay ([3558ad7](https://github.com/grayslawson/exile-mcp/commit/3558ad7203be23e3faf84ecae3d0ffb11278d647))
* add Raw vs Sustainable audit summary + Deflect, wiki lookup, strategic craft flow, Divine caveat, and roadmap rune deltas ([7e80ad4](https://github.com/grayslawson/exile-mcp/commit/7e80ad467e79d9033f7f4280a5eae306a18eb2b4))
* add Trade2 rate-limit pacing, PoB2 stat weights, buy-vs-craft, profit-craft scanner, telemetry pipelines, release train & docs refresh ([be871cb](https://github.com/grayslawson/exile-mcp/commit/be871cbbaef1abdd303c9458d588c29af8b3fd3d))
* **eval:** add public 22-task reproducible A/B LLM benchmark with stratified sample results ([2c0ed41](https://github.com/grayslawson/exile-mcp/commit/2c0ed41d5c5f352e9a7775ec9902ae586f1649c1))
* **mcp:** add tool annotations, schema descriptions, and routing cues ([#18](https://github.com/grayslawson/exile-mcp/issues/18)) ([4eab6d5](https://github.com/grayslawson/exile-mcp/commit/4eab6d574f514e5d453f92858d914939621a62d8))
* **mcp:** wire 8 new MCP tools (62 total), CLI commands, OS keyring fallback, and README_ZH link ([2ae9a0b](https://github.com/grayslawson/exile-mcp/commit/2ae9a0bbd80652d0f25cf3e6cbadab136d665404))


### Bug Fixes

* add live 1.0 catalog guardrail and fix stale gems, poe2scout slugs, and Magic base valuation ([47b002d](https://github.com/grayslawson/exile-mcp/commit/47b002dba146bb218c2962198866fa4a07829ff5))
* alias poe2scout categories (omens-&gt;ritual), clarify 20% quality orb cap, sync 1.0 Tacati/resist rune values, and reduce coach re-calls ([d173d4e](https://github.com/grayslawson/exile-mcp/commit/d173d4e221d4e09694f538dad46a28755f83ea9d))
* block removed Coronation, Alchemy, and Greater Annulment omens and sync live Regal prices ([dcd4256](https://github.com/grayslawson/exile-mcp/commit/dcd4256acec93db4b45dc0cb09d1900bc97bd77f))
* **crafting:** explicitly state Sinistral=prefix and Dextral=suffix in Magic base note ([0666c3f](https://github.com/grayslawson/exile-mcp/commit/0666c3fc97af9f626fc835fd596807e7633e3e52))
* refine generic (BASE) armour pools by targets, return null on unmatched sweetspot, support +% shorthand & score unmatched +N skill mods ([0f3b1c6](https://github.com/grayslawson/exile-mcp/commit/0f3b1c69fd5887511afaf2498206c21ac5d9668d))
* **telemetry:** honor receivedAt when filtering triage windows ([#14](https://github.com/grayslawson/exile-mcp/issues/14)) ([41c5a2f](https://github.com/grayslawson/exile-mcp/commit/41c5a2f89ffd5aa96992726cae959c3c295c19b7))
* value endgame Magic bases by chase-mod rarity, add Perfect Regal & Sinistral/Dextral Coronation in midcraft ([89d7efa](https://github.com/grayslawson/exile-mcp/commit/89d7efa9c1950bd161b54301bf62dcb3c19172ec))


### Performance & Math

* add poe2_module batch + inline param hints, multi-category poe2_prices_live, and 5-min poe2scout cache ([ad93144](https://github.com/grayslawson/exile-mcp/commit/ad93144941c86dc68b5266dbea9be18207879ecb))


### Documentation

* add llms-install.md, llms.txt, and 400x400 logo ([#16](https://github.com/grayslawson/exile-mcp/issues/16)) ([d1aee3b](https://github.com/grayslawson/exile-mcp/commit/d1aee3bda0835ff401e14dab9d1ba297aa01f69f))
* embed 7 real-world Claude Code demo videos and 60s highlight reel ([4bca808](https://github.com/grayslawson/exile-mcp/commit/4bca80883c993ce07baf9cccb0429e1fe7d03056))
* update benchmark charts & SVGs to 72/72 (100%), 53 tool calls, and 63 tools ([0a279e8](https://github.com/grayslawson/exile-mcp/commit/0a279e89e424d12cdf9e2d65ea34e42a17e56895))
* update to 63 tools (9 core), add anonymized benchmark charts, Glama/registry workflow, and .mcpb release asset ([a2f5e44](https://github.com/grayslawson/exile-mcp/commit/a2f5e4483938624b25f119fc48719ed5994fb083))

## [0.2.0-alpha.1](https://github.com/grayslawson/exile-mcp/releases/tag/v0.2.0-alpha.1) (2026-12-17)

### PoE 2 `1.0.0c` Crafting Overhaul, Clean-Room Oracle, Systemic Upgrade/Pricing Fixes & Privacy-First Telemetry

Validated across **132 varied scenarios** (campaign/leveling, early maps, endgame, adversarial edge cases, and 14 patch `1.0` creator guides — **0 `FAIL` / 0 P0 / 0 P1**).

- **EV & Route Optimization (`ssp.ts`, `mdp.ts`, `midcraft.ts`, `odds.ts`):**
  - Fixed `Omen of Catalysing Exaltation` 0-cost Catalyst bug — now charges actual consumed Catalyst quality cost (`quality * catalystUnitPriceEx`), preventing `Sibilant` (`168.65 ex/ea`) spam (`Breach Ring` `627 ex` fake → `1,972 ex` honest, zero Sibilant spam).
  - Added **`4-target ssp_mdp + 5th-mod Desecrate`** hybrid solving (`Ornate Greaves` `2.99M ex` → `7,933 ex`, **376× cheaper**; `Sekhema Sandals` `359k ex` → `6,195 ex`, **58× cheaper**), `Omen of Sinistral/Dextral Erasure`, exact order-statistic `Omen of Whittling` keeper-`ilvl` collision risk, and `alternatives[]` (`optimal`, `budget`, `deterministic`) with `max_step_cost_ex`.
  - Synced `DEFAULT_CRAFT_PRICES` & per-bone pricing (`Preserved Collarbone` `75.57` / `Rib` `12.32` / `Jawbone` `4.50` ex, `Omen of Light` `2,560.47 ex`, `Perfect Exalt` `416.63 ex`, `Whittling` `696.69 ex`, `Greater/Perfect Essence` `3.16 / 4.29 ex`) to live `1.0.0c` `poe2scout` medians and defaulted `include_essences` to `true`.
  - Fixed campaign & early-map crafting: Normal-base plans now prepend legal `Orb of Alchemy` / `Transmute -> Augment -> Regal` (never `Exalted Orb` Step 1), `adviseMidCraft` caps `slotPenaltyEx` by replacement/base value and filters by `max_budget` (stopping `777 ex` `Abyssal Echoes` recs and false `BAIL OUT`s on `1–14 ex` bases), and `ilvl`-unreachable targets explicitly report `ilvl X < Y`.
  - Fixed `Unique` early lock, `EXCLUSIVE_MOD_FAMILIES` (`IncreaseSocketedGemLevel`) enforcement across planner/validator/midcraft/odds, `2P/2S` Jewel setup & caps, 2-line hybrid mod merging (`validate.ts`), combined hybrid target queries & `"Added <ele> Damage"` normalization (`targetMatch.ts`), quoted-target `/chaos/i` hijack in `validate.ts`, and `removeRandom` `+1` mod inflation.
- **PoE 2 `1.0.0c` Conquerors & Creator-Guide Rules:**
  - Fixed `Sanguar Resin/Thread/Oil` (`<= ilvl 35`) to `+1 tier` Upgrading Forgemarks (no randomizing/fracturing), added `Raw Bloodstone` (13th Forgemark for Jewels), fixed multi-Forgemark (`N * forgemarkEx`) + 1 Bloodvial batch Reforge, fixed `Bloodvial of Eldra` scope (Armour only), updated Bloodforged segmented pool denominator (`~70` suffixes across 4 vials, not `3`), and added `Runeforged` Verisium Anvil warnings.
  - Added all **13 Verisium Remnant Alloys** (`src/data/alloys-1.0.ts`, enabling `Crystallisation` on Alloys and wiring `Transcendent Alloy` into `ssp.ts`/`midcraft.ts`), **5 `Flux`** resistance swaps, **Jewel `Liquid Emotions`**, `Omen of Putrefaction` (corrupts + Quality/Sockets-first warning), `Hinekora's Lock`, `Omen of Sanctification`, `"Traps"`/`"Claws"` in `MARTIAL_WEAPON`, full-side (`3P/3S`) un-omened `rare_replace` (`0%` opposite-side risk), and **6-mod Rare Desecrate save**.
  - Fixed `Astrid's Creativity` (`Socket-bound`, `Limited to: 1`) across data/planner/validator/runes and enforced the **1-Crafted-Modifier cap** (`2` with `Astrid's Creativity`).
  - Blocked removed `1.0.0` `Omen of Homogenising Exaltation/Coronation` and the 4 removed `Chaotic` Ritual Omens in `validate.ts`.
- **Independent Clean-Room Crafting Oracle (`scripts/verify-craft-oracle.mjs`, `npm run eval:oracle`):**
  - Zero-dep Monte Carlo oracle with zero imports from `src/crafting/` (6/6 self-check, 10/10 tests), validating Conquerors batch Reforge, Perfect Exalt odds within 3σ, Desecrate + `Omen of Light`, Essence vs Exalt A/B, and `Serle's Triumph`.
- **Systemic Upgrade, Pricing, Filter & Engine Fixes:**
  - Wired `auditPobBuildWithEngine` (`poe2_pob_audit` + CLI) and `assessBossReadinessWithPob` (`poe2_boss_readiness`, added `code_or_xml`).
  - Fixed `poe2_upgrade_efficiency` (`simulator.ts`) to rank feasible items strictly before resist/attribute-violating items, stopped fabricating `1 div` for unpriced listings, and tracked `delta_rarity`/`delta_move_speed`.
  - Fixed `poe2_bulk_craft` `Math.max(blueProb, 1)` 100% hit-probability bug, wired `computeCraftPlan` (`mdp_optimal`), synced live `1.0.0c` rates, and added `UNVERIFIED PLACEHOLDER` warning when `hit_resale_div` is omitted.
  - Added Level-0 → Level-1 dilution guard in `compPricing.ts`, uncapped/overcap resist resolution + `Huntress`/`Duelist`/`Shadow` `1.0` ascendancies in `audit.ts`, bow `+Attack Skills` (`stat_3035140377`) weighting in `toolkit.ts`, `price_asc` + `min_rarity`/`min_move_speed` in `upgradeSearch.ts`, `deltaStr/Dex/Int/Rarity/MoveSpeed` + `Flux` swap pairing in `roadmap.ts`, and `Retry-After` / `Cloudflare` handling in `trade/search.ts`.
  - Added `1.0.0c` renamed/removed `BaseType` detection (`Crimson Copper/Leather/Silver` → `Sanguar Resin/Thread/Oil`) and removed `Omen of Homogenising Exaltation` from `poe2_filter_audit`.
  - Synced stale `120` ex/div & `1.6`–`2` chaos defaults to `266` ex/div and `11.79` chaos/ex across pricing, simulator, bulkCraft, runes, anoints, jewels, telemetry, and CLI.
- **Privacy-First Opt-In Telemetry:**
  - Added allow-listed bucketed build fingerprints, pricing tier signatures, crafting demand, filter health, hardened `safeArgs` stripping, `scripts/build-community-aggregates.mjs` (`k >= 5` distinct-install gate), server-side `stripForbiddenKeys`, and updated `PRIVACY.md`.

## [0.1.0-alpha.28](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.28) (2026-12-16)

### Jewel Recommender, Full Boss Readiness, Auto-Detected PoB2 Engine, Cached Peer Snapshots & Hardened Guardrails (48 Tools)

- **New tool `poe2_jewel_recommend` (Tool #48):** Evaluates equipped jewels (flagging 1.0-removed mods, dead Life on CI, low ilvl, Limited-to-1 conflicts) and recommends unique & rare PoE2 1.0 jewels (`Prism of Belief`, `Heart of the Well`, `Pale Sovereign's Demand`, `Against the Darkness`, `Controlled Metamorphosis`, Rare Emerald/Sapphire/Ruby) with budget caps, Trade2 search URLs, optional live prices, and optional PoB2 what-if calculations.
- **Boss readiness (`poe2_boss_readiness`):** Populated grounded HP, resistances, damage profiles, and provenance across all 11 pinnacle & endgame bosses (`src/boss/profiles.ts`) — eliminating `unknown` verdicts.
- **Meta ladder & poe.ninja (`poe2_meta_snapshot`, `src/character/ninja.ts`):** Added persistent local peer cache (`src/meta/peerCache.ts`), optional `peers` auto-population (`metaSnapshotAsync`, `ingest`, `peers` actions), and PoE2 1.0 `classId`/`ascendClassId` resolution so imported poe.ninja JSONs can run through `poe2_whatif`.
- **Zero-config local PoB2 engine (`src/pob/engine.ts`):** Auto-detects installed `luajit` (PATH, Scoop, WinGet, standard dirs) and Path of Building Community (PoE2) when `EXILE_MCP_POB_SRC` / `LUAJIT` are unset.
- **Crafting & validation fixes:** Fixed `hitProb: 0` / `~1000000000` attempts on annulment steps (`src/crafting/ssp.ts`, `src/crafting/mdp.ts`), normalized case-insensitive `rarity` in `poe2_craft_validate`, and added regression tests for Traps (`Masterwork Trap`) and bow local Attack Speed.
- **Hardened anti-hallucination rules & evals:** Added the non-negotiable Tool-or-Refuse + Provenance Protocol to `POE2_RULES_MD` and all 5 bundled skills; expanded `data/real-questions-1.0.json` from 6 → 12 active fixtures (0 pending, 12/12 passing); upgraded `exile-mcp doctor` to report live PoB2 engine, Trade2 auth, and real-eval health.
- **CI hygiene:** Switched `.github/workflows/release-please.yml` to `workflow_dispatch` with concurrency guards to prevent duplicate release PRs.

## [0.1.0-alpha.27](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.27) (2026-12-16)

### Crafting Guardrails, Live-Comp Pricing, Real PoB What-Ifs, and Complete Game Data (47 Tools)

**Craft step validation (`poe2_craft_validate`)**
- Added `poe2_craft_validate` and wired it into `poe2_craft_plan`, `poe2_craft_next`, and the `craft plan`/`craft next` CLI commands. Every proposed step is simulated against the item state: item-level caps (e.g. Crimson Copper on an ilvl 79 item is blocked with the exact rule text), rarity, slot class, open prefix/suffix slots, omen side, and keeper-removal risk. Blocked steps are removed or replaced with a clear reason; unverified rules are labelled `unverified-rules-used`.

**Pricing (`poe2_price_item`)**
- Prices now use live Trade2 comparable listings first: pseudo resist/attribute/life/ES totals plus top mods, relaxed in four steps, with Tukey outlier trimming of the cheapest comps and live Trade2 Currency Exchange rates for consistent chaos/exalted/divine conversions. The old zero-comp heuristic remains only as a clearly labelled `heuristic_fallback` with low confidence.
- Added `eval --real` with a real-question pack (Gold Ring pricing, Origin Cradle boss search, Arbiter readiness, Subterfuge Mask helmet upgrade); the Subterfuge Mask case is now active and passes.

**Real Path of Building what-if calculations (`poe2_whatif`)**
- Added canonical character import (PoB code/XML, pobb.in/pob.codes/poe.ninja `/pob/`/maxroll links, local files, raw poe.ninja JSON for reading/audit) and the `poe2_whatif` tool. It applies equip/item, passive allocate/unallocate, support swap, jewel socket and config changes in headless Path of Building and returns before/after/delta DPS for every skill, life, ES, evasion, resists, attributes vs requirements and max hits. Supports local LuaJIT (`EXILE_MCP_POB_SRC`, `LUAJIT`) or HTTP (`POB_ENGINE_URL`) engines and refuses to invent numbers with no engine configured. poe.ninja character profile URLs return a clear Export-to-PoB/raw-JSON message; Cloudflare is never bypassed.

**Game data (`feat/gamedata` port)**
- Regenerated the passive tree from PoB2 0.26.0 plus the pinned public export: all 19 quest-reward nodes resolve (including `Gemcrust Skull` +40 Spirit), small nodes carry names and stats, and all previously missing live node IDs resolve. Added generated entity data (`data/entities-1.0.json.gz`: 516 uniques, 1,885 bases, 1,398 gems, 268 boss areas, 67 key items, 611 monsters) with alias/related links in knowledge search while hand-written entries keep precedence. Boss stats gain sourced export fields where available.

**Trade, search and agent setup**
- Every `poe2_trade_search` listing now carries a `direct_url` restricted to that seller/base/key stats; `poe2_trade_upgrade_search` accepts `character.notables` (e.g. `Subterfuge Mask` forces Energy Shield helmet candidates).
- Knowledge search no longer maps a stray `weather` query to the Arbiter of Ash through `weathered` stemming.
- Reddit scans now bound Arctic Shift requests to the last 14 days (30 days for creator discovery) instead of sending unbounded searches that timed out with HTTP 422/0 posts.
- `exile-mcp init --t3` installs the bundled skills/rules into `.agents/skills` (or `~/.agents/skills` with `--global`) for T3 Code and writes `.mcp.json`.
- `version:check` now compares manifests with normalized line endings, so Windows CRLF checkouts no longer report false drift.

## [0.1.0-alpha.26](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.26) (2026-12-16)

### Upgrades Measured in Path of Building, Correct Spirit, and Support Gems That Fit the Build

**Upgrade search (`poe2_upgrade_efficiency`)**

- **What was wrong.** `EXILE_MCP_POESESSID` was never read, so weighted searches always ran signed out and were rejected. The fallback only sampled listings right at your budget, and DPS/EHP gains were estimates from the item's text.
- **What changed.** The cookie is now sent to the official Trade2 API (and nowhere else) and weighted searches run signed in. Each slot is sampled twice, by strength and across the whole price range. Every listing is equipped in headless Path of Building and the change in main-skill DPS and Total EHP is read back.
- **How it affects you.**
  - Cheap upgrades can now show up; listings that are downgrades show negative numbers.
  - `calculation` and `method` say whether a number is from Path of Building (`pob_engine`) or the old estimate (`heuristic_estimate`, used only without the engine).
  - A listing that drops an elemental resist below its cap is flagged in `resist_violations`.
  - A unique quiver is left alone: Weapon 2 is skipped unless you ask for it with `slots`.
  - A full run makes about twice as many Trade2 requests and can wait up to a minute for a rate-limit window. If GGG refuses a search, a warning names the slots that are incomplete.

**Spirit and resists (`poe2_pob_spirit`, audit, supports, passives, anoints)**

- **What was wrong.** A PoB file with the campaign quest rewards unticked lost them all. A level 92 character with 151 Spirit read as 51 with none free.
- **What changed.** For characters of level 65 and up, unticked quest rewards are assumed completed (+100 Spirit, +10% to each elemental resistance), with a note saying so.
- **How it affects you.** Spirit and resists match the game more closely. Optional "choose one" rewards are still not assumed. Pass `assume_quest_rewards: false` or `max_spirit` to override.

**Support gems (`poe2_pob_supports`)**

- **What was wrong.** It could pick a granted copy of the skill instead of your main socket group, and suggested supports by keyword, including fire, Combo and freeze-breaking gems on a cold freeze bow build.
- **What changed.** It picks your main socket group (or the one with most supports) and says which. Each legal support is swapped into that group in Path of Building, replacing its weakest support, and ranked by the DPS change.
- **How it affects you.** Recommendations carry `dps_delta_pct` and `replaces`. Gems whose bonus depends on a condition are listed last and marked `conditional`; gems that do not fit are listed under `excluded` with the reason.

## [0.1.0-alpha.25](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.25) (2026-12-16)

### Correct Passive Point Count, and Anoints Ranked by Real Path of Building Calculations

**Passive points (`poe2_pob_tree`, `poe2_pob_audit`)**

- **What was wrong.** Both weapon-set allocations were counted as spent global points. A level 92 Ice Shot Deadeye with 22 passives on each set read as 136 points spent, so the audit could not see that one point was unspent.
- **What changed.** Points are counted the way Path of Building counts them: global points plus the largest weapon set, because a weapon-set point is spent once however many sets use it. The same build now reads 114 of 115. Weapon Set 3 passives are recognised too.
- **How it affects you.** `regular_points_spent` and `passive_points_spent` are lower on builds with weapon-set passives, and the audit may now report missing passive points it used to hide.

**Anoints (`poe2_anoint_plan`)**

- **What was wrong.** DPS and EHP gains were guesses from keywords in the Notable's text, not calculations.
- **What changed.** Each unallocated Notable replaces the amulet's current anoint in headless Path of Building, and the change in the main skill's DPS and in Total EHP is read back. Only Notables that come out ahead are recommended. New result fields: `calculation`, `main_skill`, `base_dps`, `base_ehp`.
- **How it affects you.**
  - The percentages are now net of giving up your current anoint, so a defensive option can show negative DPS.
  - The list can be shorter than `limit`, or empty with a warning when nothing beats the anoint you have.
  - Numbers need a build plus LuaJIT and Path of Building (see "Calculation engine" in the README). A call takes about 10 seconds.
  - Without them the tool lists candidates by Liquid Emotion cost with `null` DPS/EHP and `calculation: "candidates_only"`. That list is not a ranking by quality.
  - Two recipe entries (Inherited Strength, Shuriken) do not exist in Path of Building's tree and are left out of calculated results.

## [0.1.0-alpha.24](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.24) (2026-12-16)

### Game Data Refreshed to Path of Exile 2 1.0

The bundled data was still a pre-1.0 snapshot (Craft of Exile 0.5.5.10) with hand-written 1.0 corrections on top. It is now real 1.0 data.

**Sources** (fetched 2026-12-16; each pack records `sourceVersion` and `fetchedAt`):
- Mod pools and weights: Craft of Exile 1.0.0.1 (Conquerors of Wraeclast). Weights are community estimates, not game data. Mod values were cross-checked against Path of Building 0.26.0 for the mods both list.
- Bases, runes, passive tree, skills, quests and emotions: Path of Building (PoE2) 0.26.0.

**What changes for you** (craft odds, plans and advice use these numbers):
- **Bows:** weapon crit mods are now `% increased Critical Hit Chance` (10–16% up to 57–66%). New mods for Frenzy Charge gain, movement speed penalty and damaging ailment magnitude.
- **Quivers:** flat fire, cold and lightning still roll (top tiers ilvl 65); the ilvl 75 tiers are gone. Top Projectile Speed is 36–40% (was 42–46%) and top Damage with Bow Skills 41–45% (was 51–59%).
- **Rings:** top Life is 120–139 (was 100–119), top fire/cold/lightning/chaos damage 35–40% (was 27–30%), top Cast Speed 19–20% (was 22–24%).
- **Amulets:** top Life 140–159 (was 120–149), top Spell Damage 39–45% (was 27–30%), top Cast Speed 21–24% (was 25–28%), and new +1 to +3 Trap Skill levels.
- **Gloves:** higher Life tiers, and Critical Hit Chance (10–34%) now appears in the pool in place of Critical Damage Bonus.
- **Jewels:** ranges are much tighter (for example 5–15% is now 8–12%). New trap, hazard, impale, shade, sword and dagger mods; crit chance, weapon-specific attack speed, bleed, poison, blind and daze mods are gone.
- **Belts:** new Flask charges-per-second prefix (0.3–0.62).
- **Wands, staves, foci:** Spell Damage prefixes are now `% more Spell Damage`; the fire/cold/lightning/chaos/physical damage prefixes no longer roll.
- **Trap Tools:** they now have a full mod pool (before, there were no odds at all): up to +5 Trap Skill levels, 38% Trap cooldown recovery, +2 Trap Limit.
- **Weights:** for mods that existed before, only Grasping Mail's weights changed.
- **Names:** shields are now `Tower Shields`, `Crest Shields`, `Targes` (old names still work), and items pasted with a pre-1.0 base name (Mail Coat, Sword Spear, Magus Focus, ...) still resolve.
- **Other packs:** 136 new bases and 36 gone (mostly renames), 16 new runes, 80 more skills with scaling data, five Liquid Emotions with new jewel mods, and Abyssal Lich nodes on the tree now keep their names.

**Fixed along the way**
- Craft warnings no longer say the data is "pre-1.0" or "awaiting datamine".
- A mod pack cached by an old `exile-mcp update-data` no longer overrides the newer bundled data.
- Matching for "more Spell Damage" and weapon crit targets used old mod names and numbers.

**Not included:** Bloodmarked (Bloodvial) mods, whose weights are unknown; the essence catalogue, which is maintained by hand.

**For developers:** `npm run extract:modpools` rebuilds the mod pack. The `applyPoe2100PoolOverlay` export is removed. Test expectations that encoded 0.5.5 numbers were updated (ring and weapon tier ranges, pool weight totals that now include amulet Trap levels, shield class names, renamed crit mod ids, Titan Mitts' Strength requirement), and nine pricing fixtures now use real 1.0 mod lines at the same tiers.

## [0.1.0-alpha.23](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.23) (2026-12-16)

### Skill and Affinity Stats Resolve, and Searches Stop on Unknown Filters

- **Option stats like skill levels and affinities resolve from text (`src/trade/url.ts`, `src/trade/trade2-stat-options.ts`)**:
  - *Why it was wrong*: Trade2 models stats such as "+# to Level of all Ice Shot Skills" (Prism of Belief) and "Grants Greater Glacial Affinity" (Pale Sovereign's Demand) as one base stat with a numbered option. Those texts were not in the bundled dictionary, so they were reported as unresolved and dropped.
  - *What changed*: 542 option stats from Trade2's stat dictionary are bundled (regenerate with `scripts/extract-trade-stat-options.mjs`). "+# to Level of all Ice Shot Skills" resolves to `explicit.stat_448592698|61`, and "Grants Greater Glacial Affinity" to `explicit.stat_2541588780|2`. A number typed into the slot becomes the minimum: "+2 to Level of all Ice Shot Skills" sends `min: 2`.
  - *Scope*: exact text match. Fuzzy matching does not reach option stats, so a near-miss stays unresolved rather than matching a different skill. "Allocates <Notable>" still uses its runtime registry.
- **A search no longer runs without a stat filter it could not resolve (`src/trade/search.ts`)**:
  - *Why it was wrong*: the search ran without the dropped stat and returned unrelated listings. An Ice Shot jewel search that dropped its stat came back with "+1 to Level of all Enfeeble Skills" Prism of Belief listings.
  - *What changed*: the six tools that run a live search (`poe2_trade_search`, `poe2_trade_bases`, `poe2_trade_craft_snipe`, `poe2_trade_craft_fix_snipe`, `poe2_trade_upgrade` and `poe2_trade_upgrade_search`) now return an error that names each unresolved stat. No request is sent to Trade2. Reword the stat to its Trade2 text, or pass its raw Trade2 stat ID.
  - *Unchanged*: URL-only output (`poe2_trade_url`, or `execute: false`) still lists `unresolved_stats` with a warning and builds the link without the dropped stat, so the link can be inspected.
  - *Affects*: any live search with a stat that cannot be resolved now fails instead of running broader. Upgrade searches built from an item's own mods fail the same way when one of those mods is unresolved.

## [0.1.0-alpha.22](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.22) (2026-12-16)

### Passive Tree Planner Uses Real Path of Building Calculations

**What was wrong.** `poe2_pob_tree_next` returned nonsense on a real level 92 Ice Shot Deadeye:

- Its DPS and EHP numbers were guesses from keywords in the passive's text. Heartstopper, a keystone about damage over time taken, showed as +50% DPS per point, and Agonising Calamity, for Herald builds, as +17.6% DPS.
- Its path search could not walk through small passives, so it saw only 8 candidates and missed Spectral Ward (+31% EHP), Trained Deflection (+15% EHP), Immaterial (+11% EHP), Escape Velocity (+8% EHP), Kite Runner (+7.7% DPS), Storm Swell (+5.3%), Tenfold Attacks (+4.9%) and Killer Instinct (+2.7%).

**What changed.**

- Each candidate is now allocated with its shortest path in headless Path of Building, and the change in the main skill's DPS and in Total EHP is read back (`data/pob-engine/`, `src/pob/engine.ts`). Point costs and path node names are Path of Building's own.
- Path search walks through small passives, and Weapon Set passives count as allocated. Keystones and Jewel Sockets still need an unbroken path of global points.
- A passive reachable cheaply only through the weapon set your main skill does not use is no longer offered at that price: it is shown with its global-point path, or left out (a warning says how many, and `weapon_set` shows them).
- New result fields: `calculation`, `main_skill`, `base_dps`, `base_ehp`, `attaches_to_weapon_set`, `global_points_needed`.

**How it affects you.**

- To get DPS/EHP numbers you need LuaJIT and Path of Building (see "Calculation engine" in the README). On Windows with PoB2 installed, `scoop install luajit` is enough. A first call takes about 10 seconds.
- Without them the tool returns paths and point costs with `null` DPS/EHP and `calculation: "pathing_only"`. It no longer invents estimates.
- `poe2_anoint_plan` still scores notables with the old text heuristic.

## [0.1.0-alpha.21](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.21) (2026-12-15)

### Upgrade Suggestions Keep Your Defence Type

- **Upgrade suggestions stick to your gear's defence type (`src/trade/defence.ts`, `src/trade/upgradeSearch.ts`, `src/trade/toolkit.ts`)**:
  - *Why it was wrong*: the upgrade searches only filtered damage and attribute stats, so an evasion build with Polished Bracers could be offered Knightly Mitts (pure armour, Strength base).
  - *What changed*: the defence type of the equipped base (Armour, Evasion, Energy Shield or a mix) is read from base data. Trade2 searches exclude the defences the base does not carry, and every listing's base is checked again before it is shown. Unknown bases are rejected when a type is enforced, because their defence cannot be verified.
  - *Strength, Dexterity and Intelligence requirements*: bases the character cannot equip are dropped with a reason, when the character's attributes are known.
  - *Per-candidate fields*: `poe2_trade_upgrade_search` returns each candidate's base defence values, its defence profile and a `defence_warning` when it differs from the current item.
  - *Override*: `defence_profile` accepts `any` (old behaviour, no restriction) or a specific profile. `poe2_trade_upgrade_search` also takes `base_type` for the equipped item when only structured stats are given.
  - *Affects*: `poe2_trade_upgrade_search`, `poe2_trade_upgrade` and `poe2_upgrade_efficiency`.

## [0.1.0-alpha.20](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.20) (2026-12-15)

### Quiver Mod Fix, Vessel of Kulemak Boss EV & Data Corrections

- **Quivers can roll flat elemental damage again (`src/data/mechanics-1.0.ts`, `src/data/pools.ts`, `src/crafting/odds.ts`, `src/economy/pricing.ts`)**:
  - *Why it was wrong*: the 1.0 rule text said Quivers lost flat added Fire/Cold/Lightning Damage to Attacks (Cremating, Entombing, Electrocuting). poe2db lists the 1.0 quiver tiers (Blasting, Polar and Discharging at ilvl 65 are the top tiers), so the rule was false.
  - *What changed*: the rule text is corrected, the quiver pool no longer drops the flat elemental tiers, and odds and pricing no longer warn that they are removed. Only the pre-1.0 ilvl 75 names (Cremating, Entombing, Electrocuting) are still filtered out.
- **Vessel of Kulemak added to `poe2_boss_ev` (`src/economy/strategies.ts`)**: entry item Kulemak's Invitation. Drop rates are counts from a recorded 100-run empowered sample on Farm of Exile (Ancient Jawbone 36%, Ancient Rib 35%, Ancient Collarbone 29%, Divine Orb 16%, Darkness Enthroned 59%, The Unborn Lich 38%, Undying Hate 3%, Tecrod's Revenge 7%). Grip of Kulemak is excluded from EV. Divine Orb, Jawbone, Collarbone and Undying Hate use default ex prices; Rib, Darkness Enthroned, The Unborn Lich and Tecrod's Revenge are priced at 0 until live `priceOverrides` supply them, so ROI is understated until then. Each row now carries `provenance` (`community_sample_100_runs` for Kulemak, with `source_url`), and the other bosses stay `provisional_pre_launch_estimates`.
- **Trade searches find mods written with a + sign (`src/trade/url.ts`)**: Ctrl+C text like "Bow Attacks have +29% Surpassing chance to fire an additional Projectile" now resolves to the Trade2 stat (`explicit.stat_2463230181`), which was previously reported as unresolved. Trade2 text omits the "+", so the "+" is now ignored.
- **Essence of the Infinite (Lesser, normal, Greater)**: checked against poe2db, which lists the Dexterity tiers as spawning on quivers. The catalog already allowed quivers, so no data change; a regression test now pins it.

## [0.1.0-alpha.19](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.19) (2026-12-14)

### Smarter PoE2 Knowledge Search, 1.0 Pinnacle Boss Data & Calibrated Boss Readiness (44 -> 45 Tools)

- **Knowledge search no longer misses items, keys and bosses (`src/knowledge/search.ts`)**:
  - *Why it was broken*: there was no boss content at all, and entries could only be found by their own keywords, so a query naming a key item ("Origin Cradle") had nothing to land on.
  - *Entity and alias index*: entries can now carry `aliases` (key items, fragments, drops, alternate names) that score like strong keywords, plus `sources` (a URL per entry) and a `caveat` for conflicting sources.
  - *Relationship links*: entries carry `related: [{ id, via }]`. Search appends linked entries (room permitting) and reports them in `result_meta` with `confidence: "linked"`, a short `via` reason and `linked_from`.
  - *Typo tolerance*: unknown words of 6+ letters snap to the closest known word (same first letter, edit distance 1, or 2 from 8 letters), so `arbitor of divinty` finds the Arbiter of Divinity. Existing plural, stem and British/American folding is unchanged.
  - *Low-confidence fallback*: when nothing clears the confident bar but at least half the query words match, `poe2_search_knowledge` returns the closest candidates with `confidence: "low"` and a note instead of an empty list. `poe2_explain_mechanic` adds `low_confidence_candidates` (it keeps `matched: null`). `coverage_gap` now only appears when nothing relevant exists.
  - *Before / after, query `Origin Cradle boss`*:
    - Before: `results: []`, `coverage_gap: "Uncovered query: Origin Cradle boss"`.
    - After: `confidence: "high"`; results `arbiter-of-divinity-origin-tower` (Origin Core = Origin Spark + Origin Cradle, fought at the top of the Origin Tower), `matriarch-patriarch-halls-phya-phyx` (Phya drops the Cradle) and `arbiter-of-ash-burning-monolith`, each with sources.
- **New `bosses` content (`src/data/bosses-1.0.ts`)**: Arbiter of Divinity and the Origin Core chain, Phya and Phyx (Matriarch and Patriarch Halls), Arbiter of Ash and Crisis Fragments, Sevira, Sovereign of Silas and Sevira's Signets, and a keys overview for Xesht, Raven Trickster, Bodach, Aberration, Vessel of Kulemak and Atziri. Every entry cites sources and invents no HP or damage numbers. The Spark/Cradle drop assignment has a `caveat`: most sources say Phyx drops the Spark and Phya the Cradle, one guide reverses them.
- **`poe2_boss_readiness` (new tool, `src/boss/readiness.ts`, `src/data/boss-stats-1.0.ts`)**:
  - *Why*: an earlier readiness call told a level 88 Ice Shot Deadeye (148k sheet DPS, 1,521 life + 1,075 ES, 14.9k EHP) they were not ready for the Arbiter of Divinity; they killed it in about 5 seconds without taking damage. The tool had no boss HP, so it guessed a long fight and treated small resist gaps as disqualifying.
  - *What it does*: takes a boss name and character stats, estimates time to kill from sourced boss HP (75% of sheet DPS assumed to land, stated in the output), checks resists against the boss's sourced damage types only, and returns `ready`, `borderline`, `not_ready` or `unknown` with a confidence and notes.
  - *Missing data is never `not_ready`*: when boss life multiplier or phase heal is unpublished the time to kill is a lower bound and the verdict is `unknown` with an "attempt it, a failed attempt is cheap" note. `not_ready` needs a sourced time to kill that is far too long.
  - *Outcomes as evidence*: pass `record_outcome: { killed, seconds, damage_taken }` to log an attempt locally (`boss-outcomes.json` in the cache dir, nothing is sent anywhere). A recorded kill at similar or lower DPS makes later calls return `ready`.
  - *Calibration*: the build above against the Arbiter of Divinity is a regression test and an eval case (`boss-readiness-calibration`) and must never return `not_ready`.
  - *What the Arbiter data says*: poe2db lists Life 246,035 and Energy Shield 24,603 at monster level 79 (excluding map, buff and atlas bonuses), phase 2 at roughly 40% health. The boss life multiplier is not published, so 246k is a lower bound; at 148k sheet DPS that alone is about 2.4 s, and a 5 s kill is plausible only if real boss life is under roughly 1 million. Phase heal percentage and hit sizes are unsourced and left null.
- Doctor and docs now expect **45** tools; `eval` now runs **33** checks (two new: knowledge boss entity link, boss readiness calibration).

## [0.1.0-alpha.18](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.18) (2026-12-14)

### Constraint-Aware Gear Upgrade Search & Local Peer Snapshots (42 → 44 Tools)

- **`poe2_trade_upgrade_search` (`src/trade/upgradeSearch.ts`)**: finds a replacement for one slot (`ring`, `belt`, `boots`, `gloves`, `helmet`, `body_armour`, `amulet`, `bow`, `quiver`) that does not break your character.
  - *What it does*: from your resists, attributes, spirit, level and the item you are replacing, it works out the minimum each stat the new item must carry (for example `min fire res = 75 - (your effective fire res - what the old item gave)`), builds the exact Trade2 query, then runs it through the existing rate-limited `searchTrade2`. Every listing is re-checked after the simulated swap and rejected with a reason if it would drop a resist, an attribute, spirit, charm slots, exceed your level, or carry an excluded flat element.
  - *Why*: generic "best upgrade" searches return items that look strong but quietly uncap you or add a Strength requirement to an evasion build.
  - *Details*: `poe_ninja_source: true` adds the +15% elemental resist poe.ninja leaves out; evasion / evasion-ES / ES profiles add `req str max 0`; belts keep their current charm-slot count; `exclude_flat_elements: ["fire"]` becomes a Trade2 `not` group on the flat fire stats; results are ranked by a simple Ice Shot style DPS simulation (80% physical to cold, gain-as-extra, % increased cold, cold penetration, attack speed) and each comes with a direct one-item Trade2 link (seller account plus 1-2 exact stats). `preferences.dry_run` returns the query and constraint breakdown with no network call.
  - *Example*: `{ "slot": "boots", "budget_div": 5, "character": { "resists": { "fire": 70, "cold": 75, "lightning": 75 }, "poe_ninja_source": true, "defence_profile": "evasion" }, "current_item": "<Ctrl+C text>" }`.
  - `Trade2SearchParams` gained `max_req_str` and `seller_account` filters to support this.
- **`poe2_meta_snapshot` (`src/meta/snapshot.ts`)**: a local cache of peer builds so you can compare your gear without refetching the ladder.
  - `save` stores league, class, skill, level range, excluded items and peers (ascendancy, slot items, stats) as `<cache>/meta-snapshots/<slug>.json` (cache is `EXILE_MCP_CACHE_DIR` or `~/.exile-mcp/cache`; default TTL 24h); `get` returns freshness and slot consensus (ascendancy pick rates, base-type distribution, median/average evasion, ES, life, resists, movement speed, common runes); `compare` returns lines such as `Your boots 723 EV beat 100% of peers; median 482 EV (+241)`; `list` shows every snapshot with age and peer count. Slugs are validated, so path traversal is rejected.
- Doctor and docs now expect **44** tools.

## [0.1.0-alpha.17](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.17) (2026-12-14)

### Exact `poe2.re` Waystone, Vendor, Tablet & Relic Regex Compiler

- **Fixed Critical PoE2 Negation Syntax Bug (`src/regex/compiler.ts`)**:
  - Previously, `compilePoe2Regex` emitted `!"term1|term2"` (`!` *outside* quotes) and defaulted `max_chars` to `250`, causing PoE2's search parser to treat `!"first` as a literal token and split the remaining space-separated terms into positive `AND` clauses (filtering out 100% of maps) while emitting oversized multi-word fallback strings.
  - Updated to match `https://poe2.re` (`veiset/poe.re`) client rules: quoted exclusions always place `!` **inside** the quotes (`"!term1|term2"`), single-word uncorrupted state uses `!corr`, `max_chars` defaults to PoE2's universal **`50`-character** safe limit (with full support up to `250`), and `0` false positives are verified against both unselected mods and Waystone header/property lines (`Monster Effectiveness`, `Waystone Drop Chance`, `Item Rarity`, `Pack Size`, `(augmented)`, etc.).
- **Exact PoE2 1.0 (`1.0.0.3.3`) `poe2.re` Mod Tables, Optimization & Build Presets (`src/data/waystone-mods.ts`, `src/data/poe2re-tables.ts`, `src/regex/compiler.ts`)**:
  - Replaced the incomplete 18-hazard pool with all **32** canonical PoE2 1.0 Waystone explicit modifiers (`ailment_threshold` -> `hr`, `monster_ele_res` -> `r el`, `ele_pen` -> `tes`, `extra_es_monsters` -> `f m`, `minus_max_res` -> `% ma`, `temporal_chains` -> `emp`, `extra_chaos` -> `a ch`, `less_recovery` -> `f l`, `ignited_ground` -> `gn`, `less_cooldown` -> `wn`, etc.) plus safe `optimizationTable` compression (excluding `men` which collides with `(augmented)`).
  - Ported `poe2.re`'s `generateNumberRegex` (`round10`), Waystone Tier (`"er 1[456]\)"`), Revives (`"le: 0"`), Rarity (`"y: (m|r)"`), State (`delir`, `corr`, `!corr`), and Quantifier (`"k s.*"`, `"m rar.*"`, `"p c.*"`, `"r rar.*"`, `"r ef.*"`) formats, plus `Vendor` (including `#597` `"ysical damage($| to)"` fix), `Tablet` (86 mods + types + min uses), and `Relic` (31 mods) token tables.
  - Added `build_preset` & `poe2_re_compatible` support to `poe2_regex` and `exile-mcp regex compile --preset ...` (`cold_freeze` / `ice_shot_deadeye` -> `"!hr|r el|f m|% ma|emp|a ch"`, `es_evasion`, `mana_stacker`, `crit`, `chaos_low`, `es_ci`, `minion`, `bleed`, `melee`, `leech`).

## [0.1.0-alpha.16](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.16) (2026-12-14)

### Conquerors of Wraeclast (1.0) Reforging, Trade2 Clean-DPS Hardening, PoB2 Data Packs & 6 New MCP Tools (36 → 42 Tools)

- **Conquerors of Wraeclast (1.0) Forgemarks, Bloodvials, `Serle's Triumph` & `Astrid's Creativity` (`src/data/conquerors-1.0.ts`, `src/crafting/odds.ts`, `src/crafting/midcraft.ts`, `src/crafting/ssp.ts`, `src/crafting/mdp.ts`, `src/pob/runes.ts`)**:
  - Catalogued all **12 Forgemarks** (`Crimson Copper/Leather/Silver`, `Crimson Iron/Scarlet Hide/Vermilion Gold`, `Sanguine Iron/Incurable Hide/Auric Gold`, `Sovereign Iron/Undying Hide/Eternal Gold`) and **4 Bloodvials** (`Komaki`, `Eldra`, `Rithva`, `Sevira` — suffix-only, min mod level 65, max 1 per item) used at **Varric's Reforging Bench** (1 Reforge per item, replacement mods become Fractured, Desecrated mods non-fracturable).
  - Updated `Astrid's Creativity` (`socketBound: false`, `limit: 1`, `rune.stat_1963398329`) and `Serle's Triumph` (`socketBound: true`, `limit: 1`, `+1 Suffix Modifier allowed`, `rune.stat_718638445`); `midcraft` & `ssp` dynamically raise suffix caps to 4 and model 1-time Reforge (`reforged: 0 | 1`) + `craftedMods` tracking cleanly.
- **6 New Focused MCP Tools (36 → 42 Tools)**:
  - **`poe2_trade_craft_fix_snipe`** (`src/trade/toolkit.ts`): Snipes unfractured, uncorrupted, non-mirrored, non-sanctified Rares with keeper mods + 1–2 fixable junk mods and ranks validated Forgemark/Bloodvial/mid-craft fix plans via `adviseMidCraft` + `computeCraftOdds`.
  - **`poe2_pob_tree_next`** (`src/pob/tree.ts`): Exact BFS shortest-path passive tree planner on `data/tree-1.0.json.gz` `adj`, strictly enforcing PoE2's Weapon Set rule (`Jewel Sockets` and `Keystones` cannot be unlocked solely through `WeaponSet1`/`WeaponSet2` points -> flagged `blocked_by_weapon_set: true`).
  - **`poe2_upgrade_efficiency`** (`src/pob/simulator.ts`): Multi-slot `% DPS per div` and `% EHP per div` simulator using `skill-scaling-1.0.json`, `bases-1.0.json`, Iron-Rune-stripped `clean_q20_dps`, elemental conversion weighting, Extra-Ele/Attack Speed diminishing returns, and `candidate_items_override` / offline mode.
  - **`poe2_anoint_plan`** (`src/pob/anoint.ts`): Amulet Anoint & Liquid Emotion optimizer using `emotions-1.0.json`, live `poe2scout` prices (with offline fallback), explicit `inherited_from_0_5_verify_in_game` recipe provenance, and `Allocates <Notable>` Trade2 URLs.
  - **`poe2_rune_compare`** (`src/pob/runes.ts`): Weapon & Armour Rune/Soul Core comparator using `runes-1.0.json` + live `poe2scout` prices (`Saqawal's` vs `Seske's` vs `Greater/Perfect Iron`), local-mod math, `limit: 1`, and `isSocketBound` guards.
  - **`poe2_bulk_craft`** (`src/economy/bulkCraft.ts`): White-base (`rarity: "normal"`) bulk Essence & miss-resale EV planner using `ESSENCE_CATALOG_1_0` and live/offline pricing.
- **Trade2 Correctness Hardening, PoB2 1.0 Data Extraction, Campaign Checklist & `poe2_meta_live` Enhancements**:
  - `src/trade/search.ts` & `src/trade/url.ts`: Added `socketedItems`/`craftedMods`/`freeSockets`/`lockedSockets`/`lockedRuneNames`, `[Quality]` bracket handling, `aps`, `fire_dps`/`cold_dps`/`lightning_dps`/`chaos_dps`, Iron-Rune-stripped `clean_q20_pdps` & `clean_q20_dps`, `exclude_locked_sockets`, `exclude_base_types`, and `white_only` / `"normal"` default on plain `poe2_trade_bases` searches.
  - `scripts/extract-gamedata.mjs` & `scripts/extract-tree.mjs`: Bundled PoB2 1.0 `tree-1.0.json.gz` (with undirected `adj`, ~110 KB gzipped), `runes-1.0.json`, `skill-scaling-1.0.json`, `bases-1.0.json`, `emotions-1.0.json`, and `quests-1.0.json`; `poe2_pob_audit` now surfaces `campaign_checklist` (+100 Spirit, +30% Ele Res, +20 Life, +24 Weapon Set pts) and `config_warnings` for uncalibrated `enemyIsBoss`.
  - `poe2_meta_live` (`src/meta/fetchers.ts`): Added `ascendancy`, `skill`, `min_level`, `max_level`, and `include_top_builds` with graceful fallback to `data/builds-1.0.json` when live endpoints return 403/404.

## [0.1.0-alpha.15](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.15) (2026-12-13)

### PoE2 1.0 Passive Tree Decoder, Multi-Skill Supports, Mechanics Guardrails & Trade2 Polish

- **Bundled PoE2 1.0 Passive Tree Decoder (`poe2_pob_tree`, 35 → 36 MCP Tools, `scripts/extract-tree.mjs`, `data/tree-1.0.json.gz`, `src/pob/tree.ts`, `src/pob/parser.ts`, `src/pob/audit.ts`)**:
  - Extracted the compact PoE2 1.0.0 passive tree (`1,676` Keystones, Notables, Ascendancy nodes, and Jewel Sockets + `3,746` small node IDs = `5,422` total nodes, ~63.6 KB gzipped) from PoB2 `TreeData/1_0/tree.lua` via reproducible `npm run extract:tree`.
  - Preserves exact PoB2 `PassiveSpec.lua` class/ascendancy switchable resolution (`options[className] ?? options[ascendancy]`, so Ranger `Clean Shot` / `Vile Wounds` never leaks Huntress `Stalk and Leap` / `Eagle Eye`, and `Abyssal Lich` overrides `Lich` cleanly), `VariantOverride` resolution, and accurate Ascendancy point counting (excluding `isAscendancyStart`, `isFreeAllocate`, and `isMultipleChoiceOption`).
  - Hardened `<Item>` and `<Socket>` XML parsing to accept any attribute order, deduplicate `<Socket>` entries by `nodeId`, skip `<Skill removed="true">`, link each allocated Jewel Socket (`Jewel Socket`, `Sinister Jewel Socket`, `Zarokh's Gift`, `Crystalline Phylactery`) to its socketed Jewel item, and expose compact `tree_summary` + empty-socket / incomplete-Ascendancy bottlenecks in `poe2_pob_audit`.
- **Multi-Skill `poe2_pob_supports` & PoE2 1.0.0 Mechanics Hardening (`src/pob/supports.ts`, `src/pob/audit.ts`, `src/pob/roadmap.ts`, `src/data/mechanics-1.0.ts`, skills & docs)**:
  - Added optional `skill_name?: string` to `poe2_pob_supports` / `exile-mcp pob supports --skill <name>` so any skill group (`Snipe`, `Herald of Ice`, `Ice Shot`, etc.) can be audited/recommended, and expanded `POE2_SUPPORT_CATALOG` with verified PoE2 1.0.0 supports (`Window of Opportunity I/II`, `Concentrated Area`, `Cold Attunement`, `Ice Bite I/II`, `Freeze`, `Magnified Area I/II`, `Fork`, `Rapid Attacks I/II`, `Elemental Armament I/II`) while preserving `POE2_REMOVED_SUPPORTS_1_0`.
  - Added PoE2 1.0.0 rules-engine & doc guardrails: `Herald of Ice`'s explosion cannot freeze (`Elemental Focus` is optimal `+25% more` unless `Polcirkeln` or `Herald of Thunder` shock-chaining is present), Ascendancy- and weapon-granted skills (`Mirage Deadeye`, `Bow Shot`, `source="Tree:..."`) auto-scale support sockets with level and cannot take Jeweller's Orbs, and Quivers cap at `+1` to Level of all Projectile Skills.
- **Trade2 Slot Skill Caps, `Allocates <Notable>` Search & Enchants, Budget-Ceiling Sampling & `q20_dps` (`src/trade/url.ts`, `src/trade/search.ts`, `src/trade/toolkit.ts`, `src/economy/pricing.ts`)**:
  - Added `POE2_SKILL_LEVEL_CAPS` & `getTrade2SkillLevelCap` clamping impossible minimums (Quiver `+1` Projectile Skills, Focus `+1` Spell / `+2` Minion, Helmet `+2` Minion, Gloves `+2` Melee, Amulet `+3` specific / `+1` All, Wand `+3/+4`, Staff `+4/+5`, Bow/Spear/Sceptre/Trap/1H `+4`, Crossbow/2H `+5`), fixed `findPobUpgrades({ slot: "Quiver" })` `Weapon 2` lookup, and extended `detectLegacy100Mods` in `poe2_price_item`.
  - Added `enchantMods` normalization (string + `{ description: "Allocates [id|Name]" }` markup), `(enchant)` domain support, dynamic 24h-cached `/api/trade2/data/stats` resolution for `Allocates <Notable>` (e.g. `Distorted Amulet` anoints), and `q20_pdps` / `q20_dps` calculation & `dps_desc` / `pdps_desc` steal highlighting on uncorrupted `<20%` quality physical weapons (with 0%-quality baseline normalization in `findPobUpgrades`).
  - Fixed unauthenticated `weighted_stats` + `max_price` + `weight_desc` fallback to sample near the budget ceiling (`sort: { price: "desc" }` + top-heavy stratified 10-ID `/fetch/`) instead of returning only floor listings.

## [0.1.0-alpha.14](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.14) (2026-12-13)

### Authoritative PoE2 1.0.0 Essence Gating, `Ctrl+Alt+C` Parser Fixes & Trade2 Sort/Rarity Fixes

- **Authoritative 82-Essence PoE2 1.0.0 Catalog & Strict Rules-Engine Gating (`src/data/essences-1.0.ts`, `src/crafting/midcraft.ts`, `src/crafting/ssp.ts`, `src/crafting/mdp.ts`, `src/crafting/odds.ts`)**:
  - Added `ESSENCE_CATALOG_1_0` with all 82 PoE2 1.0.0 Essences (19 tiered families × 4 tiers + 6 corrupted/special Essences), `normalizeEssenceItemClass`, and `findMatchingEssences` enforcing strict `allowedClasses`, mod-text matching, and tier/numeric roll verification (`exactMatches` vs `budgetDowngrades`).
  - `poe2_craft_next`, `poe2_craft_plan`, and `poe2_craft_odds` now never recommend an Essence unless verified for `(itemClass, target)`, always emit the exact Essence name and exact guaranteed mod text (e.g., `Greater Essence of Ruin ("+(16-19)% to Chaos Resistance")`), enforce single-Essence-per-item semantics, and evaluate `Omen of Sinistral Crystallisation` / `Omen of Dextral Crystallisation` legality on Rare-replace (`Perfect`/`Corrupted`) Essences.
- **`poe2_parse_item` & `poe2_craft_next` `Ctrl+Alt+C` Parser & Slot-Counting Fixes (`src/crafting/parser.ts`, `src/crafting/midcraft.ts`, `src/types.ts`, `src/mcp/cli.ts`)**:
  - Strips inline `Ctrl+Alt+C` roll-range brackets (`11(6-15)%` -> `11%`, `+40(36-40)%` -> `+40%`) and `(unscalable)` / `(augmented)` / `(local)` tags in `cleanModLine`.
  - Adds a `Ctrl+Alt+C` header state machine routing `{ Implicit Modifier }`, `{ Enhancement }`, `{ Rune Modifier }` / `{ Soul Core Modifier }`, `{ Desecrated ... }`, and `{ Fractured ... }` cleanly without leaking implicits/enchants/runes into `explicits`, and groups 2-line hybrid modifiers sharing a single `{ Prefix/Suffix Modifier ... }` header via `affixGroupIds` so they consume 1 affix slot instead of 2.
  - Handles `Distorted Amulet` (`-1 Suffix Modifier allowed` -> `3P / 2S` Rare cap, `1P / 0S` Magic cap) and exposes `rare_open_prefixes` / `rare_open_suffixes` alongside Magic Slot Capacity notes.
- **Trade2 Browser `sort` Preservation & Finished-Upgrade Rarity (`src/trade/search.ts`, `src/trade/toolkit.ts`, `src/mcp/server.ts`, `src/mcp/cli.ts`)**:
  - `searchTrade2` now emits `?q=<encoded {query, sort}>` for `trade_url` whenever `sort !== "price_asc"` (while preserving `live_url` as `/{queryId}/live`) so GGG's browser UI retains non-default sorts (`dps_desc`, `pdps_desc`, `es_desc`, `weight_desc`, etc.).
  - `poe2_trade_upgrade` (`findPobUpgrades`) now defaults to `rarity: "rare"` instead of `"nonunique"` (with optional `rarity` override).

## [0.1.0-alpha.13](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.13) (2026-12-13)

### PoE2 Trade2 Power-Tools & Anti-Hallucination Hardening

- **3 New Trade2 Power Tools (32 → 35 Tools) & CLI (`exile-mcp trade bases|snipe|upgrade`)**:
  - **`poe2_trade_bases`**: Crafting base finder with automatic mod-pool T1/sweetspot `target_ilvl` derivation, `exceptional: true` (extra `rune_sockets` or `>20%` quality), `fractured_mod` domain rewriting (`fractured.stat_...`), and `uncorrupted`/`non_mirrored`/`sanctified: false` guards (`execute: false` for zero-API URL mode).
  - **`poe2_trade_craft_snipe`**: "Finish-me" rare craft snipes with `keeper_mods`, `open_prefixes`/`open_suffixes`/`open_affixes` guarantees, `fractured_mod`/`desecrated`/`unrevealed` filters, and rules-engine-validated mid-craft finish hints via `adviseMidCraft` (`execute: false` for zero-API URL mode).
  - **`poe2_trade_upgrade`**: PoB2-aware slot upgrade finder that detects **Subterfuge Mask** via `passiveNodeIds.includes(55193)` (never raw XML regex), **Chaos Inoculation (CI)**, and **Kalandra's Touch**, computes post-removal resist/attribute/spirit deficits and slot baseline floors, builds T1-normalized `weighted_stats` searches, and returns locally scored items alongside `trade_url`, `full_weighted_trade_url`, and `live_url` (`execute: false` for zero-API URL mode).
- **Trade2 URL & Live Search Hardening (`src/trade/url.ts`, `src/trade/search.ts`)**:
  - **Unauthenticated `weight` Complexity Fallback**: Never POSTs `type: "weight"` without auth (preventing HTTP 400 `"Query is too complex"`); transforms `weighted_stats` into a top-6 `count: { min: 1 }` live query, computes `weighted_score` and `score_per_exalted` locally, re-ranks results, and preserves the full `type: "weight"` + `statgroup.0` browser link in `full_weighted_trade_url` and `trade_url`.
  - **Invariant `statgroup.0`, `/live` URLs & New Filters/Sorts**: Places `weight`/`weight2` at `query.stats[0]`, adds `weight_desc`, `indexed_desc`, `spirit_desc`, `block_desc`, emits `live_url` on `searchTrade2` and offline `/live` gzip+base64url URLs on `buildTrade2SearchUrl`, fixes Belt `Has # Charm Slot` -> `implicit.stat_1416292992`, promotes live 1.0.0 stats (`explicit.stat_2039822488`, `731781020`, `3033371881`, `#% more Spell ... Damage`), adds Bow/Crossbow/Spear/Quarterstaff Attack Speed, Trap Skills, open/empty affix pseudos, `{ fractured, desecrated, implicit }` overrides, `min_rune_sockets`, `min_total_augment_sockets`, `open_prefixes`/`open_suffixes`/`open_affixes`, `min_charm_slots`, `uncorrupted`, `non_mirrored`, `desecrated`, `sanctified`, `unrevealed`, `twice_corrupted`, `min_block`, `min_ward`, `indexed`, `collapse`, and `sale_type`, while keeping `min_sockets` -> `gem_sockets` for backwards compatibility.
- **Anti-Hallucination & Support-Gem Hardening**:
  - Updated `skills/poe2-anti-hallucination/SKILL.md` and `skills/poe2-build-doctor/SKILL.md` with the **Removed 1.0.0 Support Gems** guardrail (`Cold/Fire/Lightning Penetration` -> `Elemental Penetration`, `Glaciation` -> `Freeze`, `Volatility` removed; added `Glaciation` to `POE2_REMOVED_SUPPORTS_1_0`) and the explicit rule never to trust PoB2's local `Data/Gems.lua` without verifying against `exile-mcp`'s `poe2_pob_supports` / `POE2_REMOVED_SUPPORTS_1_0` / `POE2_SUPPORT_CATALOG`, plus documented the new Trade2 tools in `skills/poe2-economy-regex/SKILL.md`.

## [0.1.0-alpha.12](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.12) (2026-12-13)

### Live PoE2 Trade2 Search Execution (`poe2_trade_search`)

- **New MCP Tool #32 & CLI (`poe2_trade_search` / `exile-mcp trade search`)**: Executes live `POST https://www.pathofexile.com/api/trade2/search/poe2/{league}` + `GET https://www.pathofexile.com/api/trade2/fetch/{ids}?query={id}` queries with a compliant `User-Agent`, reusing `poe2_trade_url`'s verified PoE2 Trade2 stat resolver and query builder.
- **Sorting, Level Requirement & Batch Limit**: Adds `sort` (`price_asc` default, `price_desc`, `dps_desc`, `pdps_desc`, `edps_desc`, `es_desc`, `evasion_desc`, `armour_desc`), `max_level_req` (`req_filters.filters.lvl.max`), and `limit` (default `5`, max `10` matching Trade2's fetch batch limit).
- **GGG Rate-Limit & Cache Protection**: Respects `X-Rate-Limit-Ip-State` and `Retry-After` headers with polite pacing and bounded retries (never hangs on long cooldowns), plus a 60s in-memory TTL cache to avoid duplicate hits.
- **PoE2 1.0 Item Normalization**: Safely parses both string mods and PoE2 1.0 object mods (stripping `[Tag|Text]` markup and routing `fractured`/`desecrated` flags cleanly) into structured `items[]` alongside `total`, `trade_url`, `resolved_stats`, `unresolved_stats`, `warnings`, and `provenance`.

## [0.1.0-alpha.11](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.11) (2026-12-12)

### Fix PoE2 1.0 Support Gem Legality Rules ([#2](https://github.com/grayslawson/exile-mcp/issues/2))

Removed the outdated Early Access (0.1/0.2) rule that limited standard support gems to one copy per character unless playing Gemling Legionnaire (thanks to [@Guillar1](https://github.com/Guillar1) for the detailed report):

- **Standard tiered supports (Tiers 1–5) work across multiple skills on any class/ascendancy**: `poe2_pob_supports` (`rankSupportGems`) no longer blocks standard supports simply because another skill group already uses them.
- **Same-skill & Lineage limits preserved**: `poe2_pob_supports` still blocks duplicate supports or same-family tiers (e.g., `Brutality I` + `Brutality II`) on the **same** skill, and still enforces the **1-copy-per-character** cap on **Lineage Supports** across all skills.
- **Updated docs, MCP resources, and prompts**: Updated `exile-mcp://mechanics/1.0`, `exile-mcp://rules/anti-hallucination`, `exile-mcp init`, `README.md`, and the bundled agent/command/skill guides to reflect PoE2 1.0 support gem rules (per-skill/same-family uniqueness, `+5` Str/Dex/Int attribute requirement per socketed Red/Green/Blue support, and 1-copy-per-character Lineage Supports) without the removed Gemling Legionnaire exception.

## [0.1.0-alpha.10](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.10) (2026-12-11)

### PoE2 1.0.0 Game-Data Alignment (Shadow Traps, New Bases & Support Gems)

Updated `exile-mcp` using the clean PoE2 1.0.0 game-data export (Steam build `27312575`), while keeping mod roll weights transparently marked as pre-1.0 community estimates until Craft of Exile publishes a 1.0 export:

- **Shadow Traps Knowledge & Support Coverage (`poe2_explain_mechanic`, `poe2_pob_supports`, `poe2_pob_audit`)**:
  - Added confirmed 1.0.0 game-data coverage for all **22 two-handed Trap Tool weapons** (`Basket Trap` through `Masterwork Trap`), **10 Trap active skills** (`Cluster Trap`, `Null Trap`, `Poison Trap`, `Fire Trap`, `Freezing Trap`, `Electrocution Trap`, `Concussive Trap`, `Shrapnel Trap`, `Weaver's Trap`, `Conduit`), and confirmed Trap Tool affixes (`+1–4 to Level of all Trap Skills`, `Trap Cooldown Recovery Rate`, `+1 to Trap Limit`; removed pre-launch `Trap Throwing Speed`).
  - Fixed `poe2_pob_audit` and `poe2_pob_roadmap` so Trap Tool weapons are treated as two-handed weapons instead of falsely warning about an empty off-hand.
  - Added **`Rearm I`** (20% hazard rearm, 1.10x cost), **`Rearm II`** (30% hazard rearm, 1.10x cost), **`Calculated Traps`**, **`First Blood`**, **`Open Wound II`**, and **`Decaying Hex`** (1.30x cost), and updated 1.0 descriptions across Lineage & regular supports (`Multitrap`, `Conceal`, `Combustion`, `Decay`, `Sand and Death`, `Blood Reave`, `Gouge`, `Impaling Blade`, `Sin's Lament`, `Solerai's Spite`, `Greatwolf's Bane`, `Hyrri's Draw`, `Innocence's Ambition`, `Ngamahu's Fire`, `Meginord's Pride`).
- **57 New 1.0.0 Released Base Types Mapped (`poe2_craft_odds`, `poe2_craft_next`, `poe2_price_item`)**:
  - Mapped all 22 Trap Tools (`Basket Trap`–`Masterwork Trap`), new Duelist Swords (`Kopis`, `Sabre`, `Machete`, `Slaughter Blade`, `Temporal Blade`, `Arced Blade`, `Saw Blade`, `Montante`, `Khanda`, `Flamberge`, `Lithe Blade`, `Tyrant Blade`, etc.), Shadow Daggers (`Ethereal Blade`, `Hexed Blade`), and new 1.0 Armour/Weapon/Jewellery bases (`Scholar's Raiment`, `Overclad Armour`, `Umbral Garb`, `Plumed Cap`, `Warbow`, `Scarlet Pendant`, `Runemastered` variants).
- **1.0.0 Socketables & Runes (`poe2_pob_fix_gaps`, `poe2_pob_audit`)**:
  - Added `Rune of the Ancients` to removed pre-1.0 runes and added the `Aldur's Legacy` limit-1 socketable guardrail.

## [0.1.0-alpha.9](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.9) (2026-12-11)

### PoB2 v0.25.0 Support & Multi-Stage `.build` Level Ordering

- **Multi-stage `.build` imports keep the right level order**: Build bundles like Fubgun's Mobalytics downloads name their stages `lvl  15-30 - [1.0] Shadow leveling Guide`. Previously the importer didn't strip the `lvl` prefix, so every stage defaulted to levels 1–65, sorted by filename instead of level, and picked the wrong main skill. Leading `lvl`, `lv`, and `level` prefixes are now parsed cleanly so `poe2_import_build_file` and `poe2_build_guides` display stages in true level order with the right main skill. If you imported an affected build earlier, re-import with `save: true` to refresh your saved copy.
- **Path of Building PoE2 v0.25.0 compatibility**:
  - **Third Weapon Set (`weaponSet="1|2|3"`)**: Reads PoB2 v0.25.0's new `weaponSet` XML attribute and `Weapon 1/2 Set 3` slots (while keeping backward compatibility with legacy `useSecondWeaponSet="true"` builds) across `poe2_pob_audit` and `poe2_pob_roadmap`.
  - **`pob.codes` build sharing links**: `poe2_pob_audit`, `poe2_pob_supports`, `poe2_pob_compare`, `poe2_pob_spirit`, `poe2_pob_fix_gaps`, `poe2_pob_roadmap`, and the `exile-mcp pob` CLI now resolve `https://pob.codes/b/<id>` links alongside `pobb.in`, `poe.ninja`, and `maxroll.gg`.
  - **Withered 1.0 stack cap**: Tightens the PoB config audit bound on `multiplierWitheredStackCount` / `multiplierWitheredStackCountSelf` from `20` down to PoE2 1.0.0's `10`-stack cap.

## [0.1.0-alpha.8](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.8) (2026-12-11)

### MCP Protocol Stability

- **Clean JSON-RPC notification handling & resource templates**: Ignores all JSON-RPC notifications (any message without an `id` or any `notifications/*` method) without emitting spurious error responses, and responds cleanly to `resources/templates/list` requests for stricter MCP clients.

## [0.1.0-alpha.7](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.7) (2026-12-10)

### Full PoE2 1.0.0 ("Conquerors of Wraeclast") Patch-Notes Alignment

Integrated the full official PoE2 1.0.0 patch notes (including Dec 8 & Dec 10, 2026 updates) across every MCP tool, solver, knowledge entry, CLI command, `exile-mcp init` rules file, agent/skill/slash-command doc, and benchmark:

- **Crafting Engine & Live 1.0.0 Pool Overlay (`pools.ts`, `parser.ts`, `odds.ts`, `midcraft.ts`, `ssp.ts`, `mdp.ts`)**:
  - **4-Fracturable-Mod Rule (No Pre-1.0 1-in-3 Desecrate Trick)**: Fracturing Orbs now require at least 4 fracturable (non-Desecrated) modifiers; Desecrated mods cannot be fractured and do not count toward the 4-mod minimum (1-in-4 / 25% floor).
  - **Spell Gem Level Prefix Flip & Caps**: Live pre-datamine 1.0.0 pool overlay flips `+Level of Spell Skills` on Wands (`+3` all / `+4` specific), Staves (`+4` all / `+5` specific), and Foci (`+1` all) from Suffix to Prefix so `poe2_craft_next`, `poe2_craft_odds`, and `poe2_craft_plan` correctly evaluate Prefix omens (`Omen of Sinistral Exaltation`) instead of Suffix omens, plus `#% more` spell/elemental damage prefixes.
  - **Removed 1.0.0 Mods Filtered & Flagged**: Strips removed pre-1.0 rolls from active odds/plans with explicit warnings — Quiver flat elemental (`Cremating`/`Entombing`/`Electrocuting`), Jewel `Critical Hit Chance` / weapon-specific Attack Speed & Crit Damage / Bleed / Blind / Daze / Incision / Poison, Gloves `Critical Damage Bonus` & Desecrated Daze/Incision, and Wand Desecrated Bleeding Magnitude.
  - **50% Quality Cap, Alloys, Fluxes, Shields & New Classes**: Raised hard item quality cap from 40% to 50% (`Essence of the Breach` `+20% to Maximum Quality` fractured modifier), added Alloy & Flux lever guardrails (`Celestial Alloy`, `Swift Alloy`, `Omen of Sinistral/Dextral Crystallisation`, non-duplicating Fluxes), warned on removed Ritual Omens (`Omen of Chaotic Rarity/Quantity/Monsters/Effectiveness`), added Shield 3-way split (`Tower Shields`, `Crest Shields`, `Targes`), `Bladed Spear` (renamed from `Sword Spear`), Duelist/Shadow classes (`One Hand Swords`, `Two Hand Swords`, `Daggers`, `Traps`), 1.0.0 Martial Weapon local `% increased Critical Hit Chance` (`57-66%` T1) & T1 Cast Speed / Quiver / Ring / Amulet / Body Armour tier ranges, and clearly labeled `Forgemark`/`Bloodvial` as provisional pre-launch placeholders for Conquerors Castle Treasury Reforging.
  - **Real-World Crafting & Parser Fixes**: Stop counting `Requires: Level ...` and metadata lines as explicit mods; parse catalyst quality labels and PoB2-format item blocks; enforce `minModLevel` floors on all Greater/Perfect orbs; support combined omens + jewelry catalyst weight boosts; protect fractured, kept, and chase Desecrated keepers from Whittling/Omen of Light; add `buy_div` / `--buy "50 div"` conversion.

- **PoB2 Audit, Roadmap, Supports, Spirit, Runes & Compare (`pob/*`)**:
  - **1.0.0 Migration & Unique Detection**: Flags all removed 1.0.0 supports (`POE2_REMOVED_SUPPORTS_1_0` including `Volatility`, `Catharsis`, `Rapid Attacks III`, `Armour Break I-III`, `Bleed I-IV`, `Poison I-III`, `Cold/Fire/Lightning Penetration`), renamed gems (`Mirage Archer` → `Projected Mirage`, `Galvanic Shards` ↔ `Shockburst Shards`, `Ambush` → `Find Weakness`), renamed Uniques (`Aerisvane's Wings` → `Pledge of Absolution`, `Infernoclasp` → `Molten Tenet`, `Kingsguard` → `The Biting Gale`, `The Dancing Mirage` → `Vow of Noama`, `Runeforged` → `Runemastered`), and legacy Unique rolls (`Sacred Flame`, `Alpha's Howl`, `Olroth's Resolve`, `The Brass Dome`, `Icefang's Orbit`, `Xoph's Blood`, `Nebuloch`, `Against the Darkness`).
  - **Supports, Spirit & Runes 1.0.0 Catalogs**: Removed unverified support entries; added verified 1.0.0 Lineage & regular supports (`Rakiata's Flow`, `Tasalio's Rhythm`, `Sin's Lament`, `Sand and Death`, `Combo Finisher I/II`, `Heavy Projectiles I/II`, `Find Weakness`, `Feeding Frenzy II`, `Withering Touch`); Ascendancy-locked `Herald of Chayula` to Acolyte of Chayula; added `Cast on Elemental Ailment`, `Ravenous Swarm`, `Spirits of Solerai`, `Projected Mirage`; updated 1.0.0 Rune/Soul Core/Idol values (Body/Stone/Ele/Iron Runes, `Rune of Liberation`, `Soul Core of Vizoma`, `Soul Core of Quipolatl` limit-1, removed `Vision Rune` & `Legacy of Kingsguard Rune`).
  - **Real-World PoB2 Fixes**: Use active `Build@mainSocketGroup` (#140); fix `FullDPS="0"` hiding `CombinedDPS`; shrink `poe2_pob_roadmap` payloads from 357–497 KB down to `< 25 KB`; recognize `useSecondWeaponSet`, CI (`is_ci`), Duelist/Shadow classes, Tower/Crest/Targe off-hands, 6 Charm slots, Sorcery Ward 5,000 cap, `Embrace the Night` & `Arcane Archery` keystones; detect `customMods` & unrealistic numeric overrides (`multiplierRage=676767`); label heuristic boss DPS honestly; add resistance diffs + color-code stripping to `poe2_pob_compare`; wire attribute deficits in `poe2_pob_fix_gaps`; make `poe2_pob_spirit` build-aware; accept local `.pob`/`.xml` paths.

- **Knowledge Base, Trade2, Item Pricing, Economy & Live Meta (`data/*`, `trade/*`, `economy/*`, `meta/*`, `regex/*`)**:
  - **Complete 1.0.0 Knowledge Coverage**: Updated ailment/combat rules (Bleed `30%` pre-mitigation phys / `8s`, Poison `4s` + Necrotic Poison, Ignite `5s`, Exposure `-30%`, Arcane Surge `8s`, Withered `5% inc DoT taken`, Volatility removed, 6 Charms, Impale/Armour Break/Corrupted Blood), Passive Tree overhaul & all 6 new Keystones, all major Ascendancy reworks (`Gore Spike` / `Bringer of Flame` / `Inner Turmoil` removed, `Sorcery Ward` 5,000 cap, `Herald of the Dreamer`, `Wildwood Persistence`), Unique reworks/renames, `Forgemaster's Bench`, Hooded One gold gem reshaping, and Totem resource/cooldown rules.
  - **Trade2 & Item Pricing**: Added ~120+ live-verified PoE2 Trade2 stat IDs, local vs. global Physical/ES/Crit disambiguation, 1.0.0 item classes & Alloy/Flux/Breach Essence slugs, removed Ritual Omen & flat weapon crit warnings; fixed `Ruby`/`Sapphire` Ring Jewel false positive and elemental/`more` damage synergy scoring; added comprehensive 1.0.0 legacy-roll caveats.
  - **Economy, Boss EV, Live Meta & Curated Builds**: Removed `Beetlebite` from King in the Mists Boss EV (moved to Act 2 in 1.0.0) and added provisional provenance caveats to `poe2_boss_ev` and `poe2_commander_plan`; updated `poe2_farming_strategy` for 75-pt Core Atlas / 3-pt League Pinnacle Bosses, Boss Fragment Waystone-only scaling, Archaic Corruption, mid-encounter Simulacrum Splinters, and fail-on-death maps; fixed `shattering-spite-bleed-blood-mage` (`Atziri's Contempt` Spear) and added provisional 1.0.0 Duelist/Shadow/Ritualist curated builds; updated `STALE_PRE_1_0_RE` and league fallback honesty.
  - **CLI, Waystone Regex, Conformance Eval & Release Automation**: Fixed `parseCliArgs` boolean flags preserving positional args, fixed exact digit-range Waystone numeric threshold regexes and archetype aliases (`es`, `ci`, `minion`, `bleed`, `melee`), expanded `exile-mcp eval` to **31 checks**, expanded real-world test coverage to **49 scenarios** (including 6 new 1.0.0 headline scenarios), hardened Dec 11 patch-day cutover & standalone export hygiene, and updated `.github/workflows/release.yml` to publish human-readable `CHANGELOG.md` notes automatically on every GitHub Release.

## [0.1.0-alpha.6](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.6) (2026-12-10)

### Features

- **Official PoE2 1.0 `.build` & `.zip` Importer (Zero Dependencies)**: Added pure-Node `.zip` + `.build` JSON parser (`src/pob/buildFile.ts`), GGG internal Ascendancy ID mapping (`Monk3` -> `Acolyte of Chayula`, etc.), gem metadata humanization (`SupportGemMagnifiedEffectTwo` -> `Magnified Effect II`), CLI `exile-mcp builds import <path.zip|.build|dir>`, MCP Tool #31 (`poe2_import_build_file`), custom persistent build storage (`~/.exile-mcp/builds-custom.json`), and bundled Jungroan's 4-stage `[1.0] Chaos Trapper Chayula League Starter` into `data/builds-1.0.json`.

## [0.1.0-alpha.5](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.5) (2026-12-10)

### Features

- **Bundled & Hot-Updatable PoE2 1.0 Build Index (`data/builds-1.0.json`)**: Ships structured build metadata (ascendancy, main skill, key bases, desired mods, creator attribution & guide links — never republished guide prose) as MCP Resource #8 (`exile-mcp://builds/1.0`), instant offline support in `poe2_build_guides` / `exile-mcp guides search --offline`, dynamic build-demand matching in `poe2_price_item`, and SHA-256-verified hot refreshes in `exile-mcp update-data`.

## [0.1.0-alpha.4](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.4) (2026-12-10)

### Features

- **Privacy-First Opt-In Telemetry (`PRIVACY.md`)**: Strictly OFF by default (`DO_NOT_TRACK=1` & `EXILE_MCP_TELEMETRY=0` honored), with interactive `[y/N]` opt-in prompt during TTY `exile-mcp init`, `exile-mcp telemetry status|enable|disable|preview`, PII/path/token/PoB-name scrubbing, and SSRF public-HTTPS guard.
- **Explicit Rare Sale Reporting (`exile-mcp report-sale` & MCP Tool #30 `poe2_report_outcome`)**: Players and AI agents can report actual sold prices (`4 div`, `180 ex`, `50 chaos`) with `--dry-run` preview to calibrate zero-comp pricing and open PoE2 fine-tuning datasets.
- **Zero-Dependency Self-Hostable Collector**: Added `deploy/telemetry/ingest-server.mjs` and hardened NixOS + Traefik HTTP-01 module (`deploy/telemetry/vps-nixos-module.nix`), targeting `https://exilemcp.duckdns.org/v1/events` by default.

## [0.1.0-alpha.1](https://github.com/grayslawson/exile-mcp/releases/tag/v0.1.0-alpha.1) (2026-12-10)

### Features

- **Exact Bellman SSP MDP Crafting Solver**: Howard Policy Iteration + Gauss-Seidel solver with Greater/Perfect Essence crystallisation, Conquerors 1.0 Forgemark/Bloodvial lock transitions, true finished-item quantiles (`p10 / p50 / p80 / p95`), and exact restart thresholds (`31.6x` cheaper than naive exalt-and-restart on ilvl 82 Breach Rings).
- **Mid-Craft `Ctrl+C` Advisor**: Parses pasted in-game PoE2 items, tracks fractured and desecrated mods, catches Omen of Whittling keeper traps, recommends 0%-risk Omen of Light cleanup, and surfaces the Unrevealed Desecrate + Fracture 1-in-3 lock trick (including SSF mode).
- **Calibrated Zero-Comp Meta-Aware Rare Pricing**: Prices rares with zero Trade2 comps using mod tiers, synergy, defence ceilings, and live meta overlap (`100%` strict overlap, `0.982` Spearman correlation, `18.8%` MdAPE across 16 PoE2 1.0 fixtures) plus pre-filtered Trade2 links.
- **Live Creator Pulse, 1.0 Build Guides & Extensible Sources**: Live-scans 52+ verified PoE2 YouTube creators via Atom RSS (`poe2_creator_pulse`), extracts 1.0 `pobb.in` / Mobalytics / Maxroll / `poe.ninja` guide links (`poe2_build_guides`), fuses Reddit + creator hype (`poe2_hype_scan`), and lets users discover, add, or remove custom channels/RSS feeds (`poe2_creators_manage`).
- **PoB2 Build Doctor & Upgrade Roadmaps**: Resolves raw codes, `pobb.in`, `poe.ninja/poe2/pob`, and `maxroll.gg`, strips inflated config boxes, compares PoBs side-by-side, solves Spirit 0/1 knapsack and Rune/Soul Core gaps, and builds budget-tiered Pareto upgrade plans.
- **0-False-Positive Regex, Trade2 URLs & 1.0 Economy**: Compiles `<=50`-char Waystone/stash regexes with `0` false positives, builds zero-rate-limit Trade2 search/exchange URLs, and computes Alva Currency Exchange arbitrage, Pinnacle Boss EV, Atlas farming strats, and 1.0 offline Commander ROI.
- **Universal Agent & Deployment Support**: 29 MCP `2026-07-28` tools, 7 resources (including interactive MCP Apps HTML cards), 6 prompts, Form-Mode Elicitation, OpenAPI 3.1.0 REST, OpenAI/Anthropic SDK adapters, 1-command `exile-mcp init` across 10 AI clients, zero runtime npm dependencies, Docker, Nix flake, and Helm/Flux Kubernetes charts.
