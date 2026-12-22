# Self-Hosted Telemetry & Sale-Report Collector

`ingest-server.mjs` is the zero-dependency HTTP collector used to receive opt-in `exile-mcp` telemetry and explicit `exile-mcp report-sale` submissions.

## Privacy Guarantees

- Binds to `127.0.0.1:8095` by default (designed to sit behind Traefik, Caddy, or Nginx TLS).
- Rejects payloads over **16 KiB** (`413`) and malformed schemas (`400`).
- Uses an in-memory per-IP rate limiter (`60 req/min` default) and **immediately discards the IP** — no IP addresses, `User-Agent`, or HTTP headers are ever logged or written to disk.
- Appends validated JSON objects to daily-rotated files: `/var/lib/exile-mcp-telemetry/events-YYYY-MM-DD.jsonl`.
- Serves `GET /v1/latest.json` (and `HEAD /v1/latest.json` / `?nocount=1` without counting) with an in-memory cached response from npm (`EXILE_MCP_NPM_LATEST_URL`, default `https://registry.npmjs.org/exile-mcp/latest`; `EXILE_MCP_LATEST_CACHE_MS`, default `900000` = 15 minutes). Daily update-check counts are deduplicated in RAM with a random 32-byte daily salt (wiped at UTC midnight) and written strictly as aggregate counters (`totalChecks`, `approxUniqueIps`, `byVersion`, `byOs`) to `/var/lib/exile-mcp-telemetry/update-checks-YYYY-MM-DD.json`.

## User Feedback → GitHub Issues

Each `user_feedback` event (from `poe2_submit_feedback`) can open a PII-scrubbed GitHub issue labelled `user-feedback` (no installId or IP; at most `EXILE_MCP_GH_MAX_PER_HOUR`, default 5, per client per hour). It is off until a token is provided:

1. Create a fine-grained GitHub token limited to the repo with **Issues: Read and write**.
2. Provide it as `EXILE_MCP_GH_TOKEN`, a file path in `EXILE_MCP_GH_TOKEN_FILE`, or (NixOS) `services.exileMcpTelemetry.githubTokenFile = config.sops.secrets.EXILE_MCP_GH_TOKEN.path;`, which loads it as a systemd credential so it never lands in the Nix store. `EXILE_MCP_GH_REPO` / `githubRepo` picks the repo (default `grayslawson/exile-mcp`).

A rejected request logs only `GitHub issue forwarding failed: HTTP <status>` to the journal.

## Quick Start (NixOS + Traefik)

1. Point a dedicated public hostname (e.g. `exilemcp.duckdns.org` on DuckDNS or a custom domain) at your VPS public IPv4 address.
2. Import [`vps-nixos-module.nix`](./vps-nixos-module.nix) in your NixOS host config:

```nix
{
  imports = [ ./exile-mcp-telemetry/vps-nixos-module.nix ];

  services.exileMcpTelemetry = {
    enable = true;
    domain = "exilemcp.duckdns.org";
    # Uses an HTTP-01 Let's Encrypt resolver ("letsencrypt-http") so it works
    # seamlessly alongside an existing Cloudflare DNS-01 resolver.
    enableHttpChallengeResolver = true;
    acmeEmail = "you@example.com";
  };
}
```

3. Verify the endpoint:

```bash
curl -sS https://exilemcp.duckdns.org/health
# {"ok":true,"service":"exile-mcp-telemetry","schemaVersion":1}
```

## Quick Start (Standalone Node 24+)

```bash
EXILE_MCP_TELEMETRY_DIR=./telemetry-data \
EXILE_MCP_TELEMETRY_PORT=8095 \
node deploy/telemetry/ingest-server.mjs
```

Users can point `exile-mcp` at any collector instance via:

```bash
exile-mcp telemetry enable --endpoint https://your-collector.example/v1/events
# or per-command:
EXILE_MCP_TELEMETRY_URL=https://your-collector.example/v1/events exile-mcp report-sale ...
```

## Observatory Dashboard (`dashboard/server.mjs`)

Run the zero-dependency live dashboard:

```bash
node deploy/telemetry/dashboard/server.mjs
```

- `GET /api/traffic` (and `POST /api/traffic/refresh` or `?refresh=1`): aggregates in-memory cached public metrics (npm daily/point downloads with release-day bot/mirror spike clamping, GitHub repository stats & release asset downloads, Glama score badge, and opt-in telemetry install counts; default 10m TTL via `EXILE_MCP_TRAFFIC_CACHE_MS`). Deep-link directly via `#traffic` or `?tab=traffic`.
- `EXILE_MCP_GITHUB_TOKEN` (optional fine-grained PAT with **Administration: Read** and **Contents: Read**): unlocks 14-day GitHub Traffic views, unique visitors, clones, top referrers, and popular paths, and raises GitHub API rate limits.

## Automatic Triage Issues (`triage-state.json`)

The ingest collector can also open deduplicated GitHub issues on `EXILE_MCP_GH_REPO` (default `grayslawson/exile-mcp`) using `EXILE_MCP_GH_TOKEN`. It runs shortly after startup and then every `EXILE_MCP_TRIAGE_INTERVAL_MS` (default 30 minutes, `0` disables). The read-only file server exposes `triage-state.json`; the dashboard's **Problems** tab reads it for the Auto-Triage panel.

- **Thresholds (rolling 168h window):** error signature count `>= 3` (`EXILE_MCP_TRIAGE_ERROR_MIN`), unknown mod template `>= 2` (`EXILE_MCP_TRIAGE_UNKNOWN_MOD_MIN`), blocked/unrecognized craft action `>= 2` (`EXILE_MCP_TRIAGE_CRAFT_MIN`). At most 5 new issues per run (`EXILE_MCP_TRIAGE_MAX_NEW_PER_RUN`).
- **Dedup:** open issues labelled `telemetry-auto` contain a hidden `<!-- telemetry-fp: <sha256(key)> -->` marker. Recurring signals PATCH the existing issue body with fresh counts instead of opening a duplicate; the label is created automatically if missing.
- **Privacy:** public issue bodies contain only the tool name, normalized error signature, template or action token, counts, affected version labels/install count, timestamps and dashboard link. URLs/query strings, emails, tokens, paths and install IDs are stripped before publication.
- **Fail-open:** any GitHub failure is logged in one line and recorded in `triage-state.json`'s `lastRun`; ingest continues normally. `scripts/triage-telemetry.mjs` remains for local/ad-hoc analysis.
