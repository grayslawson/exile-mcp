# Privacy & Opt-In Data Contributions (`exile-mcp`)

**Telemetry is OFF by default.** `exile-mcp` never sends background analytics, never tracks you without explicit consent, and never reads Path of Exile 2 game memory, `Client.txt`, overlays, or GGG login cookies.

## How Opt-In Works

You control data sharing explicitly:

```bash
exile-mcp telemetry status    # See whether opt-in sharing is OFF (default) or ENABLED
exile-mcp telemetry preview   # Print the exact JSON payload before opting in
exile-mcp telemetry enable    # Opt in to anonymous contributions
exile-mcp telemetry disable   # Turn off immediately (zero telemetry requests)
```

During interactive `exile-mcp init`, you are asked once (`[y/N]`, default **No**). In CI, pipes, `--json`, or when `--no-telemetry` is passed, `init` never prompts and stays OFF. Setting `DO_NOT_TRACK=1` or `EXILE_MCP_TELEMETRY=0` always disables telemetry.

You can also submit a single anonymized item sale price anytime to improve zero-comp pricing calibration:

```bash
exile-mcp report-sale --item @item.txt --sold "4 div" --dry-run  # Preview exact JSON first
exile-mcp report-sale --item @item.txt --sold "4 div"            # Submit sanitized sale report
```

## What Is Collected (Only When Opted In or Explicitly Submitted)

- **Anonymous random install ID:** A random UUIDv4 stored in `~/.exile-mcp/config.json` (never derived from your hostname, username, MAC address, or hardware).
- **Tool outcomes (`tool_outcome`):** Tool name (crafting, pricing, regex, PoB audit, Commander ROI), sanitized tool parameters (excluding raw PoB codes and file paths), success/error flag, latency, `exile-mcp` version, and PoE2 patch.
- **Sale reports (`sale_report`):** Sanitized PoE2 `Ctrl+C` item text, parsed base/ilvl/mods, reported sale price, model estimate, league/stage, and optional user note.

## What Is Never Collected

- IP addresses are **never written to telemetry datasets** (the ingest collector uses them only in memory for abuse rate-limiting and discards them before writing JSONL; standard edge reverse-proxy/WAF logs are rotated and never joined with telemetry data)
- Usernames, emails, GGG account names, or PoB character names (scrubbed before sending)
- Local filesystem paths, custom creator URLs, tokens, or raw chat transcripts
- Any game client data or automation state

## Default Collector Endpoint

When you opt in or run `report-sale` / `poe2_report_outcome`, sanitized payloads are sent over HTTPS to `https://exilemcp.duckdns.org/v1/events` (overrideable via `EXILE_MCP_TELEMETRY_URL` or `exile-mcp telemetry enable --endpoint <https://...>`).

## How Contributed Data Is Used

Opt-in contributions are used solely to:
1. Calibrate PoE2 mod weights and zero-comp rare pricing models (`pricing-fixtures-1.0.json`).
2. Build evaluation fixtures and fine-tune open Path of Exile 2 crafting and build-coaching models.
