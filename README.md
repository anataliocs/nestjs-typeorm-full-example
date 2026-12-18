<p align="center">
  <a href="https://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="60" alt="Nest Logo" /></a>
</p>

----

<div style="text-align: center;" align="center"> 

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![WebStorm](https://img.shields.io/badge/WebStorm-000?logo=webstorm&logoColor=fff)](https://www.jetbrains.com/webstorm)
[![Polkadot](https://img.shields.io/badge/Polkadot-E6007A?logo=polkadot&logoColor=white)](https://wiki.polkadot.com/)
[![Ethereum](https://img.shields.io/badge/Ethereum-3C3C3D?logo=ethereum&logoColor=white)](https://ethereum.org/)
[![Solana](https://img.shields.io/badge/Solana-9945FF?logo=solana&logoColor=fff)](https://solana.com/)
[![Bitcoin](https://img.shields.io/badge/Bitcoin-F7931A?logo=bitcoin&logoColor=white)](https://bitcoin.org/)

<a href="https://github.com/anataliocs/nestjs-typeorm-full-example/actions/workflows/pnpm-check.yml">
    <img alt="Build+Test Status" src="https://github.com/anataliocs/nestjs-typeorm-full-example/actions/workflows/pnpm-check.yml/badge.svg">
</a>
<a href="https://github.com/anataliocs/nestjs-typeorm-full-example/actions/workflows/github-code-scanning/codeql">
    <img alt="Code QL Status" src="https://github.com/anataliocs/nestjs-typeorm-full-example/actions/workflows/github-code-scanning/codeql/badge.svg">
</a>

</div>

----

<div style="text-align: center;" align="center"> 
    <a href="https://codespaces.new/anataliocs/nestjs-typeorm-full-example">
        <img alt="Build Status" src="https://github.com/codespaces/badge.svg">
    </a>
</div>

# Nestjs TypeORM Full Example for Web3 SDKs

A **NestJS** application with **PostgreSQL** and **Axios** that integrates multiple Web3 SDKs: Ethereum
([ethers.js](https://docs.ethers.org/v6/)), Solana ([Solana Kit](https://www.solanakit.com/)), Bitcoin
([bitcoinjs-lib](https://github.com/bitcoinjs/bitcoinjs-lib)), [peaq](https://docs.peaq.xyz/build/getting-started/install-peaq-sdk),
[Wormhole](https://wormhole.com/docs/tools/typescript-sdk/sdk-reference/) and
[Reap](https://reap.readme.io/reference/test-environment) stablecoin cards.

Each SDK is wrapped in a NestJS module that manages its lifecycle and configuration, and exposes on-chain data as
reactive RxJS streams over **REST**, **GraphQL**, **WebSocket** and **SSE (Server-Sent Events)**. The endpoints are
consumed by ultra-lightweight clients: plain HTML + vanilla.js, [htmx](https://htmx.org/), Swagger UI and the
GraphQL Playground.

## Quick Start

**Offline** (no database, RPC keys or internet needed): every external dependency is mocked locally,
see [local/README.md](local/README.md).

```bash
pnpm install
pnpm start:local   # app + mocks on http://127.0.0.1:3000
pnpm test:local    # end-to-end smoke test against the mocks
```

**Against real services:**

```bash
pnpm install
cp .env.example .env   # then fill in the RPC URLs / API keys, see Configuration
pnpm db                # local PostgreSQL via Endor CLI (npm i -g @endorhq/cli)
pnpm start:dev
```

Then open Swagger at http://127.0.0.1:3000/api (OpenAPI JSON: `/api-json`) and the GraphQL Playground at
http://127.0.0.1:3000/graphql.

## Configuration

Environment variables are read from `.env` (see [.env.example](.env.example)); runtime variables take precedence.

| Variables | Used for |
|---|---|
| `POSTGRES_HOST`, `POSTGRES_PORT`, `POSTGRES_USER`, `POSTGRES_PW`, `POSTGRES_DB` | PostgreSQL (TypeORM) |
| `ETHERS_RPC_SERVER_URL`, `ETHERS_RPC_API_KEY` | Ethereum JSON-RPC, e.g. [Infura](https://www.infura.io/) (URL + key) |
| `SOLKIT_RPC_SERVER_URL`, `SOLKIT_WS_SERVER_URL`, `SOLKIT_RPC_PROVIDER_KEY_PREFIX`, `SOLKIT_RPC_API_KEY` | Solana RPC and PubSub, e.g. [Helius](https://www.helius.dev/) (URL + prefix + key) |
| `BITCOIN_RPC_SERVER_URL`, `BITCOIN_RPC_API_KEY`, `BITCOIN_NETWORK` | Bitcoin Core compatible JSON-RPC, e.g. [Alchemy](https://www.alchemy.com/); network `bitcoin` (default), `testnet` or `regtest` |
| `<PREFIX>_RPC_FALLBACK_URLS`, `<PREFIX>_RPC_*`, `<PREFIX>_*_POLL_MS`, ... | Failover, timeouts, backoff and polling per chain (`ETHERS`, `SOLKIT`, `BITCOIN`), see [Resilient block streams](#resilient-block-streams) |
| `PEAQ_WSS_SERVER_URL` | peaq Substrate node (`wss://`) |
| `REAP_BASE_URL`, `REAP_API_KEY` | Reap API ([dashboard](https://dashboard.reap.global/login)) |
| `PORT`, `APP_URL` | HTTP port (default `3000`) and host used in logs |

## API

### Block data (Ethereum, Solana, Bitcoin)

|  | Ethereum | Solana | Bitcoin |
|---|---|---|---|
| REST `GET /v1/<chain>/…` | `ethers/server-status`, `ethers/block-number`, `ethers/finalized-block` | `solkit/…` (same) | `bitcoin/…` (same) |
| SSE `GET /<chain>/sse/…` | `ethers/sse/block-number`, `ethers/sse/finalized-blocks` | `solkit/sse/…` (same) | `bitcoin/sse/…` (same) |
| WebSocket event on `ws://<host>:3000` | `ethers-subscribe-blocks` | `solkit-subscribe-blocks` | `bitcoin-subscribe-blocks` |
| GraphQL query | `getBlockByNumber(blockNumber: Float!)` | `getSolanaBlockByNumber(blockNumber: String!)` (slot) | `getBitcoinBlockByNumber(blockNumber: Int!)` (`null` above the tip) |

- WebSocket subscription: `{"event":"bitcoin-subscribe-blocks","data":{"client":"<name>","topic":"block-number"}}`,
  topics `block-number` or `finalized-blocks`. Messages are `{"type":"events","data":{...}}`; an unknown topic
  replies `{"event":"error",...}`.
- Streams emit every new block in order. SSE event ids are block heights (slots for the Solana finalized stream).
- "Finalized" means: Ethereum `finalized` tag, Solana `finalized` commitment, Bitcoin 6 confirmations.
- Solana block numbers are finalized block heights; the finalized stream and GraphQL query are indexed by slot.

### Other modules

| Module | Endpoints |
|---|---|
| peaq | `GET /v1/peaq/server-status` |
| Wormhole | `GET /v1/wormhole/server-status`, `GET /v1/wormhole/network`, `GET /v1/wormhole/chain-context/:platform` |
| Reap | `GET /v1/reap/balance`, `GET /v1/reap/cards`, `POST /v1/reap/cards` |
| User (PostgreSQL) | `POST /user`, `GET /user`, `GET /user/:id`, `PATCH /user/:id`, `DELETE /user/:id` |

## Clients and scripts

Single-file HTML clients in [client/src](client/src) and scripts in [scripts](scripts):

|  | Ethereum | Solana | Bitcoin |
|---|---|---|---|
| REST | [rest-finalized-block](client/src/restapi/ethers/rest-finalized-block.html) | [sol-rest-block-number](client/src/restapi/solkit/sol-rest-block-number.html) | [get-bitcoin.http](scripts/bitcoin/get-bitcoin.http) |
| GraphQL | [graphql-block-query](client/src/graphql/ethers/graphql-block-query.html) | [sol-graphql-block-query](client/src/graphql/solkit/sol-graphql-block-query.html) | [btc-graphql-block-query](client/src/graphql/bitcoin/btc-graphql-block-query.html) |
| WebSocket | [ws-block-number](client/src/ws/ethers/ws-block-number.html), [ws-finalized-blocks](client/src/ws/ethers/ws-finalized-blocks.html) | [ws-sol-block-number](client/src/ws/solkit/ws-sol-block-number.html), [ws-sol-finalized-blocks](client/src/ws/solkit/ws-sol-finalized-blocks.html) | [ws-btc-block-number](client/src/ws/bitcoin/ws-btc-block-number.html), [ws-btc-finalized-blocks](client/src/ws/bitcoin/ws-btc-finalized-blocks.html) |
| SSE | [block-number](client/src/sse/ethers/block-number.html), [finalized-blocks](client/src/sse/ethers/finalized-blocks.html) | [sol-block-number](client/src/sse/solkit/sol-block-number.html) | [btc-block-number](client/src/sse/bitcoin/btc-block-number.html), [btc-finalized-blocks](client/src/sse/bitcoin/btc-finalized-blocks.html) |
| SSE with htmx | [htmx-block-number](client/src/sse/ethers/htmx-block-number.html) | | [htmx-btc-block-number](client/src/sse/bitcoin/htmx-btc-block-number.html), [htmx-btc-finalized-blocks](client/src/sse/bitcoin/htmx-btc-finalized-blocks.html) |
| Scripts | [scripts/ethers](scripts/ethers) | [scripts/solkit](scripts/solkit) | [scripts/bitcoin](scripts/bitcoin): `sse-curl.sh`, `ws-curl.sh`, `graphql-curl.sh` |

- [scripts/get.http](scripts/get.http), [scripts/graphql.http](scripts/graphql.http) and [scripts/ws.http](scripts/ws.http)
  cover every chain (JetBrains HTTP client, environment in [scripts/http-client.env.json](scripts/http-client.env.json)).
- The Bitcoin scripts take `BASE_URL` (default `http://127.0.0.1:3000`) and an optional topic and event count, e.g.
  `./scripts/bitcoin/sse-curl.sh finalized-blocks 3`. `ws-curl.sh` verifies the WebSocket handshake with cURL and
  subscribes with Node.js (`ws`).
- Serve the HTML clients from an origin allowed by CORS in [src/main.ts](src/main.ts): the WebStorm built-in server
  (`http://localhost:63342`) or `python3 -m http.server 63342 --directory client`, then open e.g.
  `http://localhost:63342/src/sse/bitcoin/btc-block-number.html`.

The clients use the browser APIs directly ([pico.css](https://picocss.com/) for styling):

```js
new EventSource('http://127.0.0.1:3000/bitcoin/sse/block-number/').onmessage = (e) => JSON.parse(e.data);

const ws = new WebSocket('ws://localhost:3000');
ws.onopen = () => ws.send(JSON.stringify({ event: 'bitcoin-subscribe-blocks', data: { client: 'js', topic: 'block-number' } }));

await fetch('http://127.0.0.1:3000/graphql', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ query, variables: { blockNumber } }),
});
```

The htmx clients need no custom JavaScript:

```html
<div hx-ext="sse" sse-connect="http://127.0.0.1:3000/bitcoin/sse/block-number/"
     sse-swap="message" hx-target="#messages"></div>
<article id="messages"></article>
```

## Resilient block streams

The SSE and WebSocket streams of every chain share one RxJS pipeline ([src/common/block-stream.ts](src/common/block-stream.ts))
on top of a resilient RPC provider pool ([src/sdk/rpc-provider-pool.ts](src/sdk/rpc-provider-pool.ts)).

**RPC provider pool**

- **Timeout**: each attempt is aborted after `<PREFIX>_RPC_TIMEOUT_MS` (RxJS `timeout` + `AbortSignal`).
- **Hotswap failover**: a failed request switches to the next provider in `<PREFIX>_RPC_FALLBACK_URLS` and is
  retried there immediately; the primary is tried again after `<PREFIX>_RPC_FAILBACK_MS`.
- **Exponential backoff**: once every provider failed, retries wait `initial * multiplier^n` (capped, jittered),
  up to `<PREFIX>_RPC_MAX_RETRIES`.
- Node answers (Bitcoin "height out of range", a skipped Solana slot) are returned without retry. A Bitcoin block
  that fails `bitcoinjs-lib` hash/merkle verification counts as a provider failure. Ethereum fallbacks serving
  another chain id are removed at startup.

**Block stream**

- **Sequential indexing**: `concatMap` walks every height from the last indexed block to the head, in order (at most
  `<PREFIX>_MAX_CATCH_UP_BLOCKS` per poll), and never goes backwards.
- **Safe fallbacks**: `catchError` treats a failed poll as "no new block"; a failed block is retried next poll (no
  gaps) and skipped after `<PREFIX>_MAX_BLOCK_FAILURES` attempts. Streams never error out.
- **Smart polling**: the next poll is scheduled when the next block is due, clamped to
  `[<PREFIX>_MIN_POLL_MS, <PREFIX>_MAX_POLL_MS]`. Polls never overlap.
- **Shared**: one poller per stream for all clients; a new client immediately gets the latest block.

| Network | Block time | Finalized updates | Poll interval | Catch-up per poll |
|---|---|---|---|---|
| Ethereum (`ETHERS_`) | 12s | every epoch (6.4 min) | 2s - 12s | 64 blocks |
| Solana (`SOLKIT_`) | 400ms | every slot | 1s - 5s | 20 blocks |
| Bitcoin (`BITCOIN_`) | ~10 min | every block (6 confirmations) | 5s - 30s | 6 blocks |

Every setting is listed in [.env.example](.env.example).

## Project structure

```
src/
  <sdk>sdk/    SDK module per integration (etherssdk, solkitsdk, bitcoinsdk, peaqsdk, wormholesdk):
               configuration, lifecycle and the RPC provider pool
  <sdk>/       feature module: service (SDK data -> DTOs and RxJS streams), REST and SSE controllers,
               WebSocket gateway, GraphQL resolver
  sdk/         shared SDK base class, RPC provider pool, resilience and polling settings
  common/      block stream and SSE/WebSocket message mapping
  reap/, user/ Reap API (Axios) and PostgreSQL (TypeORM) examples
local/         offline mode: mocks, offline guard, smoke test
client/        HTML, vanilla.js and htmx clients
scripts/       HTTP client and cURL scripts
```

Integration pattern: an SDK module (`registerAsync` with config from the environment) provides the SDK service; the
feature module's service maps SDK results to DTOs and streams; controllers, gateways and resolvers only map those to
their transport. Bitcoin is the most complete example: [src/bitcoinsdk](src/bitcoinsdk) and [src/bitcoin](src/bitcoin).

## Commands

| Command | Description |
|---|---|
| `pnpm start:local` | Run offline with every external dependency mocked |
| `pnpm start:dev` / `pnpm start` / `pnpm start:prod` | Run in watch mode / once / from `dist` |
| `pnpm build` | Build with SWC and type-check |
| `pnpm check` | Quality gate: typecheck, build, lint, unit tests |
| `pnpm test` / `pnpm test:cov` | Unit tests / with coverage |
| `pnpm test:local` | End-to-end smoke test (REST, GraphQL, SSE, WebSocket, failover) against the local mocks |
| `pnpm graphql:generate` | Regenerate `src/schema.gql` and `src/graphql.ts` (code first, generated on boot) |
| `pnpm lint` / `pnpm format` | ESLint with fixes / Prettier |
| `pnpm db` | Local PostgreSQL via [Endor CLI](https://docs.endor.dev/cli/services/postgres/) |
| `pnpm dep:audit` | Dependency audit report |

CI runs `pnpm install --frozen-lockfile` and `pnpm test:ci` ([workflow](.github/workflows/pnpm-check.yml)).

## Optional tools

- **PostgreSQL CLI**: `psql -h localhost -U postgres -d postgres`
- **EVM wallet** with [Foundry](https://getfoundry.sh/introduction/installation): `cast wallet new` (set as
  `ETH_DEV_SEED`, dev only); local fork: `anvil --fork-url https://reth-ethereum.ithaca.xyz/rpc`
- **Faucets**: [Ethereum](https://cloud.google.com/application/web3/faucet/ethereum),
  [peaq](https://docs.peaq.xyz/build/getting-started/fund-your-wallet)
- **Nest CLI**: `nest g resource new-resource` (module, controller, service, entity, DTOs);
  new project: `nest n project-name -p pnpm -l TS --strict`

----

## Misc

### API URL Best Practices

Format `/[version]/[domain]/[resource]/[resource_id]/[hierarchical_resource]/[hierarchical_resource_id]`,
e.g. `GET /v1/treasury/customers/{customer_id}/orders/{order_id}`.

1. **Versioning** (`/v1/`): backward compatibility when introducing breaking changes.
2. **Domain** (`/treasury/`): organizes APIs by business domain or bounded context.
3. **Resource** (`/customers/`): everything is a resource; collection → item → subcollection → subitem.
4. **Hierarchical resource** (`/orders/`): child access in parent scope (`customers ONEtoMANY orders`), mirroring
   the database schema. Prefer `GET /v1/treasury/customers/123/orders/456` over the ambiguous `GET /v1/orders/456`.

### Block Explorers

- https://etherscan.io/
- https://solscan.io/
- https://mempool.space/
- https://peaqscan.xyz/
- https://wormholescan.io/

### Related Articles

- https://hella.website/websocket-sse-graphql-nestjs-thinclient

----

## License

This project is licensed under the MIT License—see the [LICENSE](./LICENSE) file for details.

Maintained by [Hella Labs](https://hellalabs.dev/).

----

<p align="center">
  <a href="https://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

----

[🥚](%F0%9F%A5%9A)

----

[Chris Anatalio](https://twitter.com/chris_anatalio)
