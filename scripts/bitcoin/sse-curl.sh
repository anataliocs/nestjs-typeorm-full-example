#!/bin/bash
# Subscribe to Bitcoin Server-Sent Events with cURL.
#
# Usage: ./scripts/bitcoin/sse-curl.sh [block-number|finalized-blocks] [max-events]
#   max-events  stop after this many events (default 0: stream until Ctrl+C)
#   BASE_URL    app URL (default http://127.0.0.1:3000)

set -eu

topic="${1:-block-number}"
maxEvents="${2:-0}"
case "$topic" in
  block-number | finalized-blocks) ;;
  *) echo "Unknown topic '$topic' (expected block-number or finalized-blocks)" >&2; exit 1 ;;
esac

# URL of the SSE endpoint
sseUrl="${BASE_URL:-http://127.0.0.1:3000}/bitcoin/sse/${topic}/"

printf "\n Executing Server Sent Events cURL request for Bitcoin %s \n" "$topic"
printf " %s \n" "$sseUrl"
printf "\n ------------------------- \n"

# -N to prevent buffering -s for silent mode. Reading from a file descriptor
# lets the script stop cURL as soon as max-events is reached.
exec 3< <(curl -s -N -H "Accept: text/event-stream" "$sseUrl")
curlPid=$!
trap 'kill "$curlPid" 2>/dev/null || true' EXIT

count=0
eventId=""
while IFS= read -r line <&3; do
  if [[ "$line" == id:* ]]; then
    eventId="${line#id: }"
  elif [[ "$line" == data:* ]]; then
    payload="${line#data: }"
    count=$((count + 1))

    echo "Received event (id ${eventId}): $payload"
    if [[ "$maxEvents" -gt 0 && "$count" -ge "$maxEvents" ]]; then
      break
    fi
  fi
done

if [[ "$count" -eq 0 ]]; then
  echo "No events received from $sseUrl (is the app running?)" >&2
  exit 1
fi
