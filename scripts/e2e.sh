#!/usr/bin/env bash
# A real arra server, started from an arra checkout on a free port with a temp HOME and data dir (the live database is never
# read), asked the same requests twice: with this plugin installed, then without it. Prints both answers.
#   ARRA_DIR=<arra checkout, node_modules installed> E2E_PORT=<free port, not arra's own> scripts/e2e.sh [with|without|both]
set -u
W=${ARRA_DIR:?set ARRA_DIR to an arra-oracle-v3 checkout}
PORT=${E2E_PORT:?set E2E_PORT to a free port (47860-47899); never the live arra port}
MODE=${1:-both}
HERE=$(cd "$(dirname "$0")/.." && pwd)
run() {
  local plugin=$1 T; T=$(mktemp -d /tmp/arra-forum-e2e-XXXX)
  mkdir -p "$T/home/.arra/plugins" "$T/data"
  [ "$plugin" = with ] && rsync -a --exclude .git --exclude tests --exclude .github --exclude node_modules "$HERE/" "$T/home/.arra/plugins/forum/"
  ( cd "$W" && HOME="$T/home" ORACLE_DATA_DIR="$T/data" ORACLE_DB_PATH="$T/data/oracle.db" ORACLE_PORT=$PORT ORACLE_HTTP_AUTOSTART=0 ORACLE_EMBEDDER=none exec bun src/server.ts > "$T/server.log" 2>&1 ) &
  local PID=$!
  for _ in $(seq 1 80); do curl -s -o /dev/null "http://127.0.0.1:$PORT/api/health" && break; sleep 0.5; done
  local B=http://127.0.0.1:$PORT J='content-type: application/json'
  echo "=== plugin $plugin ==="
  req() { echo "### $*"; curl -sL -i --max-time 10 "$@" 2>/dev/null | rg -v -i '^(date|x-request-id|x-response-time|x-correlation-id|content-length|server|connection|keep-alive|etag)' | sed -E 's/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/TS/g'; echo; }
  req -XPOST $B/api/thread -H "$J" -d '{"message":"hello","title":"e2e"}'
  req -XPOST $B/api/thread -H "$J" -d '{"message":"more","thread_id":1,"role":"oracle"}'
  req $B/api/threads; req $B/api/thread/1; req $B/api/thread/999
  req -XPATCH $B/api/thread/1/status -H "$J" -d '{"status":"closed"}'
  req $B/api/threads -H 'x-oracle-tenant: other'
  req -XPOST $B/api/thread -H "$J" -d 'not json'
  echo "### MCP tools listed over REST:"; curl -s $B/api/v1/mcp/tools | rg -o '"oracle_thread[a-z_]*"' | sort -u; echo
  req -H 'accept: text/html' $B/forum | head -4; req $B/api/v1/plugins/forum/ui/forum.page.css | head -3
  kill $PID 2>/dev/null; wait $PID 2>/dev/null
  echo "server log tail:"; tail -3 "$T/server.log"
}
[ "$MODE" != without ] && run with
[ "$MODE" != with ] && run without
