# Local mode

Run the whole app offline: every external dependency is replaced by a mock on
`127.0.0.1`, started by a single command. No `.env`, API keys, database or
internet access needed.

```bash
pnpm start:local       # mocks + app on http://127.0.0.1:3000 (Ctrl+C stops everything)
pnpm test:local        # boot, run the end-to-end smoke test, shut down (exit code = result)
pnpm graphql:generate  # boot once so the app regenerates src/schema.gql and src/graphql.ts
```

The app is built with the same command as `pnpm build` and started with
`node dist/main.js`, with the environment in [`config.mjs`](config.mjs). Runtime
environment variables take precedence over `.env` files, so keys in your own
`.env` are never used in local mode.

## What is mocked

| Dependency | Mock | Address |
|---|---|---|
| PostgreSQL (TypeORM) | [PGlite](https://pglite.dev) (Postgres compiled to WASM) over the Postgres wire protocol, in-memory | `postgres://127.0.0.1:55432/postgres` |
| Ethereum RPC (ethers) | JSON-RPC, chain id 31337, new block every 12s, `finalized` moves per 32-block epoch | `http://127.0.0.1:8545`, fallback `:8546` |
| Solana RPC (@solana/kit) | JSON-RPC, new slot every 400ms, every 20th slot skipped, commitment-aware | `http://127.0.0.1:8899`, fallback `:8897`, `ws://127.0.0.1:8900` |
| Bitcoin Core RPC (bitcoinjs-lib) | Regtest chain, Basic auth `local:local`, new block every 15s | `http://127.0.0.1:18443`, fallback `:18444` |
| peaq node (@peaq-network/sdk) | Substrate JSON-RPC WebSocket serving real runtime metadata | `ws://127.0.0.1:9944` |
| Reap API | REST: `account/balance`, `cards` (GET/POST, kept in memory) | `http://127.0.0.1:4010` |
| Wormhole SDK | Nothing to mock: it only builds configuration at startup | |

Chain data is deterministic and advances with wall-clock time, so the SSE and
WebSocket streams emit new blocks. Each RPC chain has a primary and a fallback
provider serving the same chain; the app is configured with both
(`<PREFIX>_RPC_FALLBACK_URLS`), a 2s RPC timeout and a 15s failback window. The Bitcoin mock builds real blocks with
`bitcoinjs-lib`: it starts from the actual regtest genesis block
(`0f9188f1…2206`), mines 200 blocks at startup, then one per interval. Every
block has a BIP34 coinbase, a valid merkle root and regtest proof-of-work, so
the SDK's hash and merkle root verification runs against real data.

## Failover checks

The mock RPC nodes support fault injection (`setMode('down' | 'hang' | 'ok')`).
`pnpm test:local` uses it to verify, against the running app, that:

- with the Bitcoin primary down, REST and the SSE stream are served by the fallback
  and keep indexing every new block in order;
- a hanging Ethereum primary is abandoned after the timeout and the fallback answers;
- with the Solana primary down, the WebSocket stream continues with consecutive heights;
- the app fails back to the primary after the failback window.

It also checks sequential indexing: SSE event ids are consecutive block heights, and
the Solana finalized stream passes over skipped slots.

## Offline guard

[`offline-guard.cjs`](offline-guard.cjs) is preloaded into the app. It blocks
every outbound connection that is not to a loopback address and logs it, so a
missed endpoint fails loudly instead of silently reaching a real network.
`pnpm test:local` fails if the app attempted any external connection.
Disable with `LOCAL_OFFLINE_GUARD=0`.

## Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `3000` | App port |
| `LOCAL_POSTGRES_PORT`, `LOCAL_ETHEREUM_PORT`, `LOCAL_ETHEREUM_FALLBACK_PORT`, `LOCAL_SOLANA_RPC_PORT`, `LOCAL_SOLANA_RPC_FALLBACK_PORT`, `LOCAL_SOLANA_WS_PORT`, `LOCAL_BITCOIN_PORT`, `LOCAL_BITCOIN_FALLBACK_PORT`, `LOCAL_PEAQ_PORT`, `LOCAL_REAP_PORT` | see table above | Mock ports |
| `LOCAL_BITCOIN_BLOCK_INTERVAL_MS` | `15000` (`4000` in `test:local`) | Regtest block interval |
| `LOCAL_BITCOIN_INITIAL_HEIGHT` | `200` | Blocks mined at startup |
| `LOCAL_POSTGRES_DATA_DIR` | in-memory | Persist the database between runs |
| `LOCAL_VERBOSE` | `0` | `1` logs every mock request |

## Files

- `start-local.mjs`: orchestrator (mocks, build, app, shutdown, `--smoke`, `--exit-when-ready`)
- `config.mjs`: ports and the app environment
- `smoke-test.mjs`: end-to-end checks over REST, GraphQL, SSE and WebSocket; also runs
  against any running instance with `node local/smoke-test.mjs http://127.0.0.1:3000`
- `offline-guard.cjs`: blocks non-loopback connections in the app
- `mocks/`: one module per dependency

The mocks are plain Node.js ES modules (no build step). They are not part of
the Nest build, `tsc` or the Jest suite.
