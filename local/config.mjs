// @ts-check
/**
 * Single source of truth for `pnpm start:local`: mock ports and the
 * environment handed to the NestJS app. Ports follow each tool's local default
 * (anvil/hardhat, solana-test-validator, bitcoind regtest, substrate node).
 * Postgres uses 55432 so it never collides with a real local PostgreSQL.
 */
const HOST = '127.0.0.1';
const port = (/** @type {string} */ name, /** @type {number} */ fallback) =>
  Number(process.env[name] ?? fallback);

export const ports = {
  app: port('PORT', 3000),
  postgres: port('LOCAL_POSTGRES_PORT', 55432),
  ethereum: port('LOCAL_ETHEREUM_PORT', 8545),
  ethereumFallback: port('LOCAL_ETHEREUM_FALLBACK_PORT', 8546),
  solanaRpc: port('LOCAL_SOLANA_RPC_PORT', 8899),
  solanaRpcFallback: port('LOCAL_SOLANA_RPC_FALLBACK_PORT', 8897),
  solanaWs: port('LOCAL_SOLANA_WS_PORT', 8900),
  bitcoin: port('LOCAL_BITCOIN_PORT', 18443),
  bitcoinFallback: port('LOCAL_BITCOIN_FALLBACK_PORT', 18444),
  peaq: port('LOCAL_PEAQ_PORT', 9944),
  reap: port('LOCAL_REAP_PORT', 4010),
};

export const bitcoinRpc = { user: 'local', password: 'local' };

export const settings = {
  host: HOST,
  /** Blocks already mined on top of regtest genesis at startup. */
  bitcoinInitialHeight: port('LOCAL_BITCOIN_INITIAL_HEIGHT', 200),
  /** A new regtest block is mined on this interval (real Bitcoin: ~10 minutes). */
  bitcoinBlockIntervalMs: port('LOCAL_BITCOIN_BLOCK_INTERVAL_MS', 15_000),
  /** Persist the PGlite database here; in-memory (fresh each run) when unset. */
  postgresDataDir: process.env.LOCAL_POSTGRES_DATA_DIR || undefined,
  /** Log every mock request. */
  verbose: process.env.LOCAL_VERBOSE === '1',
};

/** Local mocks answer in milliseconds: fail over quickly. */
const resilience = (/** @type {string} */ prefix) => ({
  [`${prefix}_RPC_TIMEOUT_MS`]: '2000',
  [`${prefix}_RPC_MAX_RETRIES`]: '3',
  [`${prefix}_RPC_FAILBACK_MS`]: '15000',
});

/**
 * Environment for the app. Runtime env takes precedence over `.env` files in
 * `@nestjs/config`, so every key the app reads is set explicitly here.
 * Each chain has a primary and a fallback provider (same chain data).
 *
 * @param {{ bitcoinBlockIntervalMs: number }} options
 */
export const appEnv = ({ bitcoinBlockIntervalMs }) => ({
  NODE_ENV: 'development',
  APP_URL: HOST,
  PORT: String(ports.app),

  POSTGRES_HOST: HOST,
  POSTGRES_PORT: String(ports.postgres),
  POSTGRES_USER: 'postgres',
  POSTGRES_PW: 'postgres',
  POSTGRES_DB: 'postgres',

  REAP_BASE_URL: `http://${HOST}:${ports.reap}/`,
  REAP_API_KEY: 'local-mock-api-key',

  PEAQ_WSS_SERVER_URL: `ws://${HOST}:${ports.peaq}`,

  ETHERS_RPC_SERVER_URL: `http://${HOST}:${ports.ethereum}/`,
  ETHERS_RPC_API_KEY: '',
  ETHERS_RPC_FALLBACK_URLS: `http://${HOST}:${ports.ethereumFallback}/`,
  ...resilience('ETHERS'),

  SOLKIT_RPC_SERVER_URL: `http://${HOST}:${ports.solanaRpc}`,
  SOLKIT_WS_SERVER_URL: `ws://${HOST}:${ports.solanaWs}`,
  SOLKIT_RPC_PROVIDER_KEY_PREFIX: '',
  SOLKIT_RPC_API_KEY: '',
  SOLKIT_RPC_FALLBACK_URLS: `http://${HOST}:${ports.solanaRpcFallback}`,
  ...resilience('SOLKIT'),

  BITCOIN_RPC_SERVER_URL: `http://${bitcoinRpc.user}:${bitcoinRpc.password}@${HOST}:${ports.bitcoin}/`,
  BITCOIN_RPC_API_KEY: '',
  BITCOIN_RPC_FALLBACK_URLS: `http://${bitcoinRpc.user}:${bitcoinRpc.password}@${HOST}:${ports.bitcoinFallback}/`,
  BITCOIN_NETWORK: 'regtest',
  ...resilience('BITCOIN'),
  // Regtest blocks are mined on an interval; poll on that cadence.
  BITCOIN_BLOCK_TIME_MS: String(bitcoinBlockIntervalMs),
  BITCOIN_FINALIZED_BLOCK_TIME_MS: String(bitcoinBlockIntervalMs),
  BITCOIN_MIN_POLL_MS: '1000',
  BITCOIN_MAX_POLL_MS: String(bitcoinBlockIntervalMs),
});
