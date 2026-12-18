#!/bin/bash
# Subscribe to the Bitcoin WebSocket gateway.
#
# cURL verifies the WebSocket upgrade handshake; the subscription itself is
# sent with Node.js and the `ws` package from this repo, because the cURL CLI
# (without WebSocket support, e.g. curl 8.5) cannot send WebSocket frames.
#
# Usage: ./scripts/bitcoin/ws-curl.sh [block-number|finalized-blocks] [max-messages]
#   max-messages  stop after this many messages (default 0: stream until Ctrl+C)
#   BASE_URL      app URL (default http://127.0.0.1:3000)

set -eu

topic="${1:-block-number}"
maxMessages="${2:-0}"
baseUrl="${BASE_URL:-http://127.0.0.1:3000}"
wsUrl="${baseUrl/#http/ws}"
repoRoot="$(cd "$(dirname "$0")/../.." && pwd)"

printf "\n Verifying WebSocket upgrade handshake with cURL \n"
printf " %s \n" "$wsUrl"
printf "\n ------------------------- \n"

# RFC 6455 sample key; the server must answer with its fixed accept value.
handshake=$(curl -s -i -N --http1.1 --max-time 2 \
  -H "Connection: Upgrade" -H "Upgrade: websocket" \
  -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" \
  "$baseUrl/" 2>/dev/null | tr -d '\r' || true)
statusLine=$(printf '%s\n' "$handshake" | head -1)
echo "$statusLine"
if [[ "$statusLine" != *" 101 "* ]] ||
  ! printf '%s\n' "$handshake" | grep -qi '^sec-websocket-accept: s3pPLMBiTxaQ9kYGzzhZRbK+xOo=$'; then
  echo "WebSocket upgrade failed (is the app running?)" >&2
  exit 1
fi
echo "Sec-WebSocket-Accept verified"

printf "\n Subscribing: bitcoin-subscribe-blocks, topic %s \n" "$topic"
printf "\n ------------------------- \n"

cd "$repoRoot"
node - "$wsUrl" "$topic" "$maxMessages" <<'NODE'
const WebSocket = require('ws');
const [url, topic, max] = process.argv.slice(2);
const maxMessages = Number(max);

const message = JSON.stringify({
  event: 'bitcoin-subscribe-blocks',
  data: { client: 'ws-curl.sh', topic },
});
const ws = new WebSocket(url);
let count = 0;

ws.on('open', () => {
  console.log(`Sent: ${message}`);
  ws.send(message);
});
ws.on('message', (raw) => {
  count++;
  console.log(`Received message: ${raw}`);
  if (JSON.parse(raw).event === 'error') process.exitCode = 1;
  if (maxMessages > 0 && count >= maxMessages) ws.close(1000);
});
ws.on('error', (err) => {
  console.error(`WebSocket error: ${err.message}`);
  process.exitCode = 1;
});
process.on('SIGINT', () => ws.close(1000));
NODE
