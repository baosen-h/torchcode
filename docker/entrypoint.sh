#!/usr/bin/env sh
set -eu

mkdir -p /app/data

python -m uvicorn api.main:app --host 127.0.0.1 --port 8000 &
API_PID=$!

cd /app/web
node ./node_modules/next/dist/bin/next start --hostname 0.0.0.0 --port 3000 &
WEB_PID=$!

trap 'kill "$API_PID" "$WEB_PID" 2>/dev/null || true' INT TERM

wait "$WEB_PID"
STATUS=$?
kill "$API_PID" 2>/dev/null || true
exit "$STATUS"
