# Self-Hosted Telemetry & Sale-Report Collector

`ingest-server.mjs` is the zero-dependency HTTP collector used to receive opt-in `exile-mcp` telemetry and explicit `exile-mcp report-sale` submissions.

## Privacy Guarantees

- Binds to `127.0.0.1:8095` by default (designed to sit behind Traefik, Caddy, or Nginx TLS).
- Rejects payloads over **16 KiB** (`413`) and malformed schemas (`400`).
- Uses an in-memory per-IP rate limiter (`60 req/min` default) and **immediately discards the IP** — no IP addresses, `User-Agent`, or HTTP headers are ever logged or written to disk.
- Appends validated JSON objects to daily-rotated files: `/var/lib/exile-mcp-telemetry/events-YYYY-MM-DD.jsonl`.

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
