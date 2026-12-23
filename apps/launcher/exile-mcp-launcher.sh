#!/usr/bin/env bash
# 1-click macOS / Linux launcher for the ExileMCP PoE 2 Overlay Companion.
#
# GGG ToS-safe, passive, read-only:
# - NEVER reads game memory, injects libraries, modifies game files, or sends input to PoE 2.
# - Starts the local companion server on http://127.0.0.1:<port> (or tokenized GFN mode)
#   and opens the HUD in your browser (or optional PyWebView HUD when available).

set -euo pipefail

PORT="${EXILE_MCP_OVERLAY_PORT:-4320}"
MODE="local"
MINI_HUD=0
NO_OPEN=0
COPY_MCP_CONFIG=0
LEAGUE="${POE2_LEAGUE:-}"
CLIENT_LOG="${EXILE_MCP_CLIENT_TXT:-}"
BUILD_PATH=""

usage() {
  cat <<'EOF'
Usage: exile-mcp-launcher.sh [options]

Options:
  --port <port>        Overlay server port (default: 4320)
  --mode <local|gfn>   Run in local desktop mode or GeForce NOW tokenized mode (default: local)
  --mini-hud           Enable compact PyWebView Mini-HUD mode when pywebview is installed
  --no-open            Start server without automatically opening a browser window
  --league <name>      Override PoE 2 league name
  --client-log <path>  Override path to PoE 2 logs/Client.txt
  --build <path>       Path to a local PoB2 .xml build file for swap comparisons
  --copy-mcp-config    Print and copy MCP client JSON config, then exit
  -h, --help           Show this help message
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --port)
      PORT="$2"; shift 2 ;;
    --mode)
      MODE="$2"; shift 2 ;;
    --mini-hud)
      MINI_HUD=1; shift ;;
    --no-open)
      NO_OPEN=1; shift ;;
    --league)
      LEAGUE="$2"; shift 2 ;;
    --client-log)
      CLIENT_LOG="$2"; shift 2 ;;
    --build)
      BUILD_PATH="$2"; shift 2 ;;
    --copy-mcp-config)
      COPY_MCP_CONFIG=1; shift ;;
    -h|--help)
      usage; exit 0 ;;
    *)
      echo "[ExileMCP] Unknown option: $1" >&2
      usage >&2
      exit 1 ;;
  esac
done

if [[ "$MODE" != "local" && "$MODE" != "gfn" ]]; then
  echo "[ExileMCP] Invalid --mode '$MODE'. Expected 'local' or 'gfn'." >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Resolve portable bundle root (<root>/apps/launcher) or repo root (<repo>/apps/launcher)
APP_ROOT=""
CLI_JS=""
OVERLAY_PY=""
for cand in "$SCRIPT_DIR/.." "$SCRIPT_DIR/../.."; do
  if [[ -f "$cand/dist/mcp/cli.js" ]]; then
    APP_ROOT="$(cd "$cand" && pwd)"
    CLI_JS="$APP_ROOT/dist/mcp/cli.js"
    if [[ -f "$APP_ROOT/apps/overlay/launch-overlay.py" ]]; then
      OVERLAY_PY="$APP_ROOT/apps/overlay/launch-overlay.py"
    fi
    break
  fi
done

copy_to_clipboard() {
  local text="$1"
  if command -v pbcopy >/dev/null 2>&1; then
    printf '%s' "$text" | pbcopy
    return 0
  elif command -v wl-copy >/dev/null 2>&1; then
    printf '%s' "$text" | wl-copy
    return 0
  elif command -v xclip >/dev/null 2>&1; then
    printf '%s' "$text" | xclip -selection clipboard
    return 0
  elif command -v xsel >/dev/null 2>&1; then
    printf '%s' "$text" | xsel --clipboard --input
    return 0
  fi
  return 1
}

open_url() {
  local url="$1"
  if command -v open >/dev/null 2>&1; then
    open "$url" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$url" >/dev/null 2>&1 || true
  else
    echo "[ExileMCP] Open this URL in your browser: $url"
  fi
}

if [[ "$COPY_MCP_CONFIG" -eq 1 ]]; then
  if [[ -n "$CLI_JS" ]]; then
    CFG=$(cat <<EOF
{
  "mcpServers": {
    "exile-mcp": {
      "command": "node",
      "args": ["$CLI_JS"],
      "env": {
        "EXILE_MCP_PROFILE": "core"
      }
    }
  }
}
EOF
)
  else
    CFG=$(cat <<'EOF'
{
  "mcpServers": {
    "exile-mcp": {
      "command": "npx",
      "args": ["-y", "exile-mcp@latest"]
    }
  }
}
EOF
)
  fi
  printf '%s\n' "$CFG"
  if copy_to_clipboard "$CFG"; then
    echo "[ExileMCP] MCP config copied to clipboard." >&2
  fi
  exit 0
fi

# Check Node.js 24+
check_node() {
  if ! command -v node >/dev/null 2>&1; then
    cat >&2 <<'EOF'
[ExileMCP] Node.js 24+ is required but was not found on your PATH.
Install it via one of:
  macOS (Homebrew):  brew install node@24
  nvm:               nvm install 24 && nvm use 24
  Official installer: https://nodejs.org/
EOF
    exit 1
  fi
  local ver major
  ver="$(node -p 'process.versions.node')"
  major="${ver%%.*}"
  if [[ -z "$major" || "$major" -lt 24 ]]; then
    cat >&2 <<EOF
[ExileMCP] Found Node.js v$ver, but ExileMCP requires Node.js 24 or newer.
Upgrade via Homebrew (brew install node@24), nvm (nvm install 24), or https://nodejs.org/
EOF
    exit 1
  fi
}

check_node

BASE_URL="http://127.0.0.1:${PORT}"
ACCESS_URL="$BASE_URL"
AUTH_TOKEN=""

if [[ "$MODE" == "gfn" ]]; then
  AUTH_TOKEN="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
  ACCESS_URL="${BASE_URL}/?token=${AUTH_TOKEN}"
fi

CMD=()
if [[ -n "$CLI_JS" ]]; then
  CMD=(node "$CLI_JS")
  cd "$APP_ROOT"
elif command -v npx >/dev/null 2>&1; then
  CMD=(npx -y exile-mcp@latest)
else
  echo "[ExileMCP] Could not find dist/mcp/cli.js or npx. Run 'npm run build' or use the portable bundle." >&2
  exit 1
fi

CMD+=(overlay --port "$PORT" --host "127.0.0.1" --mode "$MODE")
if [[ "$MODE" == "gfn" ]]; then
  CMD+=(--token "$AUTH_TOKEN")
fi
if [[ -n "$LEAGUE" ]]; then
  CMD+=(--league "$LEAGUE")
fi
if [[ -n "$CLIENT_LOG" ]]; then
  CMD+=(--client-log "$CLIENT_LOG")
fi
if [[ -n "$BUILD_PATH" ]]; then
  CMD+=(--build "$BUILD_PATH")
fi

SERVER_PID=""
HUD_PID=""

cleanup() {
  if [[ -n "$HUD_PID" ]] && kill -0 "$HUD_PID" >/dev/null 2>&1; then
    kill "$HUD_PID" >/dev/null 2>&1 || true
    wait "$HUD_PID" >/dev/null 2>&1 || true
  fi
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    kill "$SERVER_PID" >/dev/null 2>&1 || true
    wait "$SERVER_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup EXIT INT TERM

echo "[ExileMCP] Starting overlay companion (${MODE}) on ${BASE_URL}..."
"${CMD[@]}" &
SERVER_PID=$!

# Wait for HTTP readiness
READY=0
for _ in $(seq 1 40); do
  if ! kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    echo "[ExileMCP] Overlay server exited unexpectedly." >&2
    exit 1
  fi
  if node -e '
    const [url, token] = process.argv.slice(1);
    const headers = token ? { Authorization: "Bearer " + token } : {};
    fetch(url + "/api/status", { headers, signal: AbortSignal.timeout(1500) })
      .then((r) => process.exit(r.ok ? 0 : 1))
      .catch(() => process.exit(1));
  ' "$BASE_URL" "$AUTH_TOKEN" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.25
done

if [[ "$READY" -ne 1 ]]; then
  echo "[ExileMCP] Timed out waiting for overlay server at ${BASE_URL}." >&2
  exit 1
fi

if [[ "$MODE" == "gfn" ]]; then
  if copy_to_clipboard "$ACCESS_URL"; then
    echo "[ExileMCP] Private GFN URL copied to clipboard (do not share this URL)."
  else
    echo "[ExileMCP] Private GFN URL (do not share): ${ACCESS_URL}"
  fi
  echo "[ExileMCP] Expose port ${PORT} via: cloudflared tunnel --url ${BASE_URL}"
  echo "[ExileMCP] Open <tunnel-url>/?token=<token> in Steam Overlay (Shift+Tab) and press Ctrl+V to inspect."
fi

if [[ "$NO_OPEN" -eq 0 ]]; then
  if [[ "$MODE" == "local" && -n "$OVERLAY_PY" && "$MINI_HUD" -eq 1 ]] && command -v python3 >/dev/null 2>&1 && python3 -c "import webview" >/dev/null 2>&1; then
    PY_ARGS=("$OVERLAY_PY" --url "$BASE_URL" --mini-hud)
    [[ -n "$LEAGUE" ]] && PY_ARGS+=(--league "$LEAGUE")
    [[ -n "$BUILD_PATH" ]] && PY_ARGS+=(--build-path "$BUILD_PATH")
    python3 "${PY_ARGS[@]}" &
    HUD_PID=$!
  else
    open_url "$ACCESS_URL"
  fi
fi

echo "[ExileMCP] Press Ctrl+C to stop."
wait "$SERVER_PID"
