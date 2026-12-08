#!/usr/bin/env bash
# Same requests against a real arra server twice: with core's forum on (ORACLE_DISABLE_EXTENSION=none) and with it off, so
# the installed plugin answers (=forum). Temp HOME and data dir: nothing of the real install is read or written.
# ARRA_DIR: an arra checkout with node_modules. E2E_PORT: default 47893 (never the live 47790). Prints the diff of the two.
set -u
W=${ARRA_DIR:?set ARRA_DIR to an arra-oracle-v3 checkout}
PORT=${E2E_PORT:-47893}
HERE=$(cd "$(dirname "$0")/.." && pwd)
OUT=$(mktemp -d /tmp/arra-forum-e2e-XXXX)
run() {
  local mode=$1 out=$2 T; T=$(mktemp -d /tmp/arra-forum-e2e-XXXX)
  mkdir -p "$T/home/.arra/plugins" "$T/data"
  rsync -a --exclude .git --exclude tests --exclude .github $HERE/ "$T/home/.arra/plugins/forum/"
  cd "$W"
  HOME="$T/home" ORACLE_DATA_DIR="$T/data" ORACLE_DB_PATH="$T/data/oracle.db" ORACLE_PORT=$PORT ORACLE_DISABLE_EXTENSION=$mode ORACLE_HTTP_AUTOSTART=0 timeout 90 bun src/server.ts > "$T/server.log" 2>&1 &
  local PID=$!
  for i in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:$PORT/api/health && break; sleep 0.5; done
  local B=http://127.0.0.1:$PORT J='content-type: application/json'
  req() { echo "### $*" >> "$out"; curl -sL -i "$@" 2>/dev/null | rg -v -i '^(date|x-request-id|x-response-time|x-correlation-id|content-length|server|connection|keep-alive|etag)' | sed -E 's/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/TS/g; s/"correlationId":"[^"]*"/"correlationId":"X"/' >> "$out"; echo >> "$out"; }
  : > "$out"
  req -XPOST $B/api/thread -H "$J" -d '{"message":"hello","title":"e2e"}'
  req -XPOST $B/api/thread -H "$J" -d '{"message":"more","thread_id":1,"role":"oracle"}'
  req -XPOST $B/api/thread -H "$J" -d '{"message":"x","role":"robot"}'
  req -XPOST $B/api/thread -H "$J" -d '{"message":"x","thread_id":999}'
  req -XPOST $B/api/thread -H "$J" -d '{"message":"   "}'
  req -XPOST $B/api/thread -H "$J" -d 'not json'
  req $B/api/threads; req "$B/api/threads?status=bad"; req "$B/api/threads?limit=abc"
  req $B/api/thread/1; req $B/api/thread/999; req $B/api/thread/abc
  req -XPATCH $B/api/thread/1/status -H "$J" -d '{"status":"closed"}'
  req -XPATCH $B/api/thread/1/status -H "$J" -d '{"status":"nope"}'
  req -XPATCH $B/api/thread/999/status -H "$J" -d '{"status":"closed"}'
  req -XPOST $B/api/thread -H "$J" -d '{"message":"into closed","thread_id":1}'
  req -XPOST $B/api/thread -H "$J" -d '{"message":"reopen","thread_id":1,"reopen":true}'
  req $B/api/threads -H 'x-oracle-tenant: other'
  req $B/api/threads -H 'x-oracle-tenant: -bad'
  req $B/api/v1/threads; req $B/api/v1/thread/1; req -XPATCH $B/api/v1/thread/1/status -H "$J" -d '{"status":"answered"}'
  req -XDELETE $B/api/thread/1
  kill $PID 2>/dev/null; wait $PID 2>/dev/null
}
run none $OUT/core.txt
run forum $OUT/plugin.txt
diff $OUT/core.txt $OUT/plugin.txt && echo "IDENTICAL: $(rg -c '^###' $OUT/core.txt) requests"
