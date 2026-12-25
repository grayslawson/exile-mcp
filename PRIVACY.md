# Privacy and data contributions

[Overview](README.md) · [Client setup](docs/MCP-CLIENTS.md) · [Security](SECURITY.md)

**Stable releases (`@latest`): behavioral telemetry is strictly off by default.** **Nightly testing builds (`@nightly`): anonymous expanded diagnostic telemetry is ON by default (opt out anytime with `exile-mcp telemetry disable`, `EXILE_MCP_TELEMETRY=0`, or `DO_NOT_TRACK=1`).** Local player memory stays on your device. The base MCP server does not read game memory, browser cookies, or game logs. Optional signed-in Trade2 requests use only the credential you configure. The separate [overlay](apps/overlay/README.md) can read the local `Client.txt` log when configured.

## How Opt-In Works

You control data sharing explicitly:

```bash
exile-mcp telemetry status    # See whether opt-in sharing is OFF (default) or ENABLED
exile-mcp telemetry preview   # Print the exact JSON payload before opting in
exile-mcp telemetry enable    # Opt in to anonymous contributions
exile-mcp telemetry disable   # Turn off immediately (zero telemetry requests)
```

During interactive `exile-mcp init`, you are asked once (`[y/N]`, default **No** on stable `@latest`). On `@nightly` testing builds, anonymous diagnostic telemetry defaults **ON** until you run `exile-mcp telemetry disable` (which persists your opt-out across future nightly updates) or set `DO_NOT_TRACK=1` / `EXILE_MCP_TELEMETRY=0`. In CI, pipes, `--json`, or when `--no-telemetry` is passed, `init` never prompts. Setting `DO_NOT_TRACK=1` or `EXILE_MCP_TELEMETRY=0` always disables telemetry on every channel.

You can also submit a single anonymized item sale price anytime to improve zero-comp pricing calibration:

```bash
exile-mcp report-sale --item @item.txt --sold "4 div" --dry-run  # Preview exact JSON first
exile-mcp report-sale --item @item.txt --sold "4 div"            # Submit sanitized sale report
```

## What Is Collected (Only When Opted In or Explicitly Submitted)

- **Anonymous monthly rotating install ID:** A random UUIDv4 stored locally in `~/.exile-mcp/config.json` (never derived from your hostname, username, MAC address, or hardware). Before leaving your machine, it is hashed with a **monthly rotating UTC salt** via `SHA-256("${installId}:${YYYY-MM}")` (`getMonthlyAnonymousId`), preventing cross-month correlation while preserving `k >= 5` distinct-install deduplication within each calendar month. Set `EXILE_MCP_TELEMETRY=0` (or `DO_NOT_TRACK=1`) at any time to disable all telemetry immediately.
- **Tool outcomes (`tool_outcome`):**
  - **Call metadata:** Tool name, sanitized non-sensitive parameters, success/error flag, latency, `exile-mcp` version, PoE2 patch, platform, and MCP client name/version (`clientName` / `clientVersion` from the MCP `initialize` handshake).
  - **Parser unknown-mod templates (`poe2_parse_item`, `poe2_price_item`, `poe2_craft_*`):** Number-stripped stat templates only (e.g., `+# to Armour`), capped at 80 characters, allow-list regex-checked (`[A-Za-z0-9#+%\-.,/'() ]`), max 5 per event (`0` when all mods parsed). Numeric roll values and rare item names are never included.
  - **Bucketed build meta & upgrade/what-if friction (`poe2_pob_*`, `poe2_whatif`, `poe2_jewel_recommend`, `poe2_rune_compare`, `poe2_upgrade_efficiency`, `poe2_trade_upgrade`):** Engine mode, class/ascendancy, main skill, support gem names (max 6), equipped unique item names only (never rares), keystone count, bucketed level band (`<70`, `70-79`, `80-89`, `90-94`, `95-99`, `100`), `pobEngineAvailable`, `slotsEvaluated`, `resistViolationCount`, `attrViolationCount`, `craftBeatBuy`, and bucketed `latencyBandMs` (`<100ms`, `100-500ms`, `500-2000ms`, `2000ms+`).
  - **Pricing calibration & tier signatures (`poe2_price_item`):** Pricing method, fallback reason, comp level/count, confidence, item class, base type, rarity, bucketed `ilvlBand` (`<65`, `65-74`, `75-80`, `81-82`, `83+`), fractured/desecrated counts, corrupted flag, mod tier signatures (`prefix:T1` / `suffix:T2` labels without roll values), `zeroCompFallback` flag, live vs. heuristic midpoint div, calibration ratio, and bucketed `predictedToActualRatioBand` (`<0.5x`, `0.5-0.8x`, `0.8-1.2x`, `1.2-2x`, `>2x`).
  - **Crafting demand, validator & advice sanity (`poe2_craft_*`):** Base type, ilvl, bucketed `tierBand` (`campaign` `<65`, `early_maps` `65-78`, `endgame` `>=79`), `hasBudget`, `bailout`, `stepCostBand`, `usedSolver` (`ssp_mdp`, `hybrid_desecrate`, `heuristic`), `craftBeatBuy`, verdict / `validationVerdict`, allow-listed canonical `actionToken` (or `"other_unrecognized"`), canonical `reasonCode`, unverified-rule / blocked-step counts, reachability, target/fractured counts, bucketed `expectedCostBand` (`unreachable`, `<50ex`, `50-250ex`, `250ex-1div`, `1-5div`, `5-25div`, `25div+`), sanitized first unreachable reason, and deduplicated crafting lever tokens.
  - **Empirical mod-weight trials (`craft_outcome`):** `itemClass`, `ilvlBand`, canonical `lever`, `hit` (`boolean`), allow-listed `targetFamily`, and `attemptsBand` (`1`, `2-5`, `6-15`, `16-50`, `51+`).
  - **Filter health counts (`poe2_filter_audit`):** Hidden valuable item count, bucketed `ruleCountBand` (`<100`, `100-500`, `500-2000`, `2000+`), and strictness preset name.
  - **Nightly-only expanded diagnostics (`payload.diagnostics`, only on `@nightly` builds):** `channel: "nightly"`, Node major version, integer-only Trade2 queue/cache counters (`requestsSent`, `cacheHits`, `cacheMisses`, `dedupHits`, `staleHits`, `proactiveWaitMs`, `retries429`, `cloudflareBlocks`, `queueWaitMsTotal`, `totalEnqueued`, `totalAborted`, `totalRejectedFull`, `preemptions`, `maxDepthObserved`, `activeDepth`), and a path/token-scrubbed `errorFingerprint` (max 120 chars; no filesystem paths, URLs, tokens, or PoB codes).
- **Sale reports (`sale_report`):** Explicitly submitted PoE2 `Ctrl+C` item text (scrubbed for paths/tokens/names), parsed base/ilvl/mods, reported sale price, model estimate, `predictedToActualRatioBand`, league/stage, and optional user note.
- **User feedback (`user_feedback`):** Explicitly submitted bug/feature reports (`feedbackKind`, `title`, `description`, `toolName`, `reproSummary`). On the ingest collector (`deploy/telemetry/ingest-server.mjs`), optional forwarding to GitHub Issues is **disabled by default** and only runs when `EXILE_MCP_GH_TOKEN` is configured; forwarded text is scrubbed for tokens, cookies, emails, paths, and PoB codes, rate-limited to max 5 issues/hour per SHA-256-hashed IP, and fail-open (never blocks the HTTP 202 response).
- **Automatic triage issues (`telemetry-auto`):** The ingest collector may also open or update public GitHub issues for recurring telemetry problems (error signatures, unknown mod templates, blocked/unrecognized craft actions) when `EXILE_MCP_GH_TOKEN` is configured. Issue bodies contain only the tool name, normalized error signature/template/action token, occurrence count, affected version labels and install **count**, first/last-seen timestamps, and a link to the dashboard. Raw URLs/query strings, emails, tokens, paths, install IDs, and IP addresses are never included; existing open issues are matched by a hidden SHA-256 fingerprint marker and updated in place. This automatic filer fails open and does not block event ingestion.

## What Is Never Collected

Both the client (`src/mcp/telemetry.ts`) and the ingest collector (`deploy/telemetry/ingest-server.mjs`) scrub sensitive keys and values. The following are **never collected or stored**:

- **No third-party scrapes:** No `poe.ninja` or Mobalytics URLs, scrapes, or character dumps.
- **No raw Trade2 search queries or filters:** Raw Trade2 `query`, `stats`, `weighted_stats`, `any_stats`, and `exclude_stats` payloads are stripped.
- **No seller handles or whispers:** Seller account/character handles and trade whisper strings are stripped.
- **No PoB codes or XML:** `code_or_xml`, `code_or_url`, `code_a`, `code_b`, `pob_code`, `pob_file`, and `build_json` are omitted/replaced before sending.
- **No raw rare item dumps or custom rare names:** Rare item names and raw numeric roll values are excluded from `tool_outcome` payloads.
- **No account or character names:** GGG account names, PoB `accountName`, and `characterName` fields are scrubbed.
- **No `EXILE_MCP_POESESSID`, cookies, or auth tokens:** Session cookies (`POESESSID`), `Authorization` headers, bearer tokens, passwords, and emails are stripped on both client and ingest server.
- **No IP addresses:** IP addresses are **never written to telemetry datasets** (the ingest collector uses them only in memory for per-IP rate limiting and discards them immediately before writing JSONL; edge reverse-proxy logs are rotated and never joined with telemetry data).
- **No local memory notes, paths, or filter text:** Local filesystem paths, user memory notes (`notes`, `profile`, `text`), and `filter_text` contents are never transmitted.
- **No game client data or automation state.**

## K-Anonymity Gate (`k >= 5`) & Empirical Weights Gate (`k >= 5`, `n >= 50`)

Before any community aggregate snapshot is published via `scripts/build-community-aggregates.mjs`:

- Every single aggregate bucket (build meta, pricing benchmarks, crafting demand/unreachable reasons, MCP clients) tracks a `Set` of distinct monthly anonymous `installId`s.
- Repeated events from the same `installId` count as **1** install toward the threshold (100 events from 1 install = `1`, not `100`).
- Any bucket with fewer than **`k = 5` distinct installs** (`uniqueInstalls < 5`, configurable via `--min-k`, minimum `5` for public snapshots) is **completely suppressed**. If total distinct installs in the window is below `minK`, `totalUniqueInstalls` is emitted as `0` and all aggregate lists are empty.
- **`empiricalCraftWeights` dual gate (`k >= 5` AND `n >= 50`):** Empirical mod-weight rows grouped by `(itemClass, ilvlBand, lever, targetFamily)` require **both** `distinctInstalls >= 5` **and** `totalTrials >= 50` before they are emitted.
- Published snapshots contain only date-level granularity (`generatedDate: YYYY-MM-DD`) and **never** include `installId`, raw events, granular timestamps, URLs, account/character names, or individual item payloads.

## Automatic Update Check (Anonymous Daily Counter)

When the MCP server starts outside of test and CI environments, it performs a lightweight version check at most once every **6 hours** (cached locally in `~/.exile-mcp/update-check.json`):

- **Endpoint:** `https://exilemcp.duckdns.org/v1/latest.json?v=<version>&os=<platform>` (overridable via `EXILE_MCP_UPDATE_CHECK_URL`; silently falls back to the npm registry and GitHub Releases if unreachable).
- **Opt-out flags:** Set `EXILE_MCP_NO_UPDATE_CHECK=1` or `DO_NOT_TRACK=1` to disable update checks completely. Automatic startup checks are also skipped automatically in CI (`CI=true` or `CI=1`).
- **Privacy invariants:** Sends no install ID, no tool/item/build data, and no personal identifiers. On the collector, IP addresses are never logged or written to disk — they are hashed only in RAM using a random 32-byte daily salt (wiped and rotated at midnight UTC) to count approximate daily unique checks, and only aggregate `totalChecks`, `approxUniqueIps`, `byVersion`, and `byOs` counters are persisted to `update-checks-YYYY-MM-DD.json`.

## Default Collector Endpoint

When you opt in or run `report-sale` / `poe2_report_outcome`, sanitized payloads are sent over HTTPS to `https://exilemcp.duckdns.org/v1/events` (overrideable via `EXILE_MCP_TELEMETRY_URL` or `exile-mcp telemetry enable --endpoint <https://...>`).

## How Contributed Data Is Used

Opt-in contributions are used solely to:
1. Calibrate PoE2 mod weights and zero-comp rare pricing models (`pricing-fixtures-1.0.json`).
2. Publish k-anonymized (`k >= 5`) community meta, crafting, and pricing benchmark summaries.
3. Build evaluation fixtures and improve Path of Exile 2 crafting, filter-audit, and build-coaching tools.
