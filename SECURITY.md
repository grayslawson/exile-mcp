# Security

[Overview](README.md) · [Client setup](docs/MCP-CLIENTS.md) · [Privacy](PRIVACY.md)

## Supported versions

| Version | Supported |
| --- | --- |
| `0.2.x` | Yes |
| `< 0.2.0` | No |

## HTTP server configuration

When running `exile-mcp --http`:
- Set a strong bearer token via `--token=...` or `EXILE_MCP_TOKEN` whenever binding beyond `127.0.0.1` (verified with constant-time SHA-256 comparison).
- Request payloads on `POST /mcp` and `POST /api/tools/:name` are strictly capped at **2 MiB**.
- `exile-mcp` never executes shell commands or arbitrary code from user input; PoB2 XML/base64 decoding and regex compilation run strictly in-memory.

## Report a vulnerability

Please report security issues privately via GitHub Security Advisories at <https://github.com/grayslawson/exile-mcp/security/advisories/new> instead of opening a public issue. Include reproduction steps, affected version, and impact assessment.
