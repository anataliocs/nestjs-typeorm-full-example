#!/bin/bash
# Query a Bitcoin block by number (height) over GraphQL with cURL.
#
# Usage: ./scripts/bitcoin/graphql-curl.sh [block-number]
#   block-number  defaults to the latest finalized block (GET /v1/bitcoin/finalized-block)
#   BASE_URL      app URL (default http://127.0.0.1:3000)

set -eu

baseUrl="${BASE_URL:-http://127.0.0.1:3000}"
blockNumber="${1:-}"

if [[ -z "$blockNumber" ]]; then
  finalized=$(curl -s "$baseUrl/v1/bitcoin/finalized-block" || true)
  blockNumber=$(printf '%s' "$finalized" | sed -nE 's/.*"blockNumber":([0-9]+).*/\1/p')
  if [[ -z "$blockNumber" ]]; then
    echo "Could not read the latest finalized block: ${finalized:-no response (is the app running?)}" >&2
    exit 1
  fi
fi
if ! [[ "$blockNumber" =~ ^[0-9]+$ ]]; then
  echo "Block number must be a non-negative integer, received: $blockNumber" >&2
  exit 1
fi

printf "\n Executing Graph QL cURL request for Bitcoin block by number %s \n" "$blockNumber"
printf "\n ------------------------- \n"

query='query GetBitcoinBlockByNumber($blockNumber: Int!) { getBitcoinBlockByNumber(blockNumber: $blockNumber) { blockNumber creationDate hash nonce transactionCount } }'

response=$(curl -s "$baseUrl/graphql" \
  -H 'Content-Type: application/json' -H 'Accept: application/json' \
  --data-binary "{\"query\":\"${query//\"/\\\"}\",\"variables\":{\"blockNumber\":${blockNumber}}}" || true)

if [[ -z "$response" ]]; then
  echo "No response from $baseUrl/graphql (is the app running?)" >&2
  exit 1
fi
echo "$response"
if [[ "$response" == *'"errors"'* ]]; then
  exit 1
fi
