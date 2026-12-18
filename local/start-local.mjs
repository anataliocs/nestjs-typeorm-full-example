#!/usr/bin/env node
// @ts-check
/**
 * `pnpm start:local`: run the app in the sandbox with every external dependency
 * mocked on 127.0.0.1 (PostgreSQL, Ethereum, Solana, Bitcoin, peaq, Reap).
 *
 * Flags:
 *   --smoke            boot, run local/smoke-test.mjs, exit with its result (`pnpm test:local`)
 *   --exit-when-ready  boot, then exit; the app regenerates src/schema.gql and
 *                      src/graphql.ts while booting (`pnpm graphql:generate`)
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appEnv, bitcoinRpc, ports, settings } from './config.mjs';
import { close, listen } from './mocks/json-rpc.mjs';
import { createBitcoinRpcServer, RegtestChain } from './mocks/bitcoin.mjs';
import { createEthereumRpcServer, EvmChain } from './mocks/ethereum.mjs';
import { attachSolanaPubSub, createSolanaRpcServer, SolanaCluster } from './mocks/solana.mjs';
import { createPeaqNode } from './mocks/peaq.mjs';
import { createReapServer } from './mocks/reap.mjs';
import { startPostgres } from './mocks/postgres.mjs';
import { runSmokeTest } from './smoke-test.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const { host } = settings;
const mode = process.argv.includes('--smoke')
  ? 'smoke'
  : process.argv.includes('--exit-when-ready')
    ? 'ready'
    : 'serve';
// Mine faster in smoke mode so new-block checks complete quickly.
const bitcoinBlockIntervalMs =
  mode === 'smoke' && !process.env.LOCAL_BITCOIN_BLOCK_INTERVAL_MS
    ? 4_000
    : settings.bitcoinBlockIntervalMs;
const baseUrl = `http://${host}:${ports.app}`;
const guardReportDir = mkdtempSync(join(tmpdir(), 'offline-guard-'));
const guardReport = join(guardReportDir, 'blocked.txt');

const log = (/** @type {string} */ line) => console.log(`[local] ${line}`);
const requestLog = settings.verbose ? log : undefined;

/** @type {Array<() => Promise<void>>} */
const cleanups = [];

/**
 * Primary/fallback RPC mocks per chain, for fault injection in the smoke test.
 * @type {Record<'ethereum' | 'solana' | 'bitcoin', { primary: import('./mocks/json-rpc.mjs').JsonRpcServer, fallback: import('./mocks/json-rpc.mjs').JsonRpcServer }>}
 */
const rpcNodes = /** @type {any} */ ({});

async function startMocks() {
  const postgres = await startPostgres({
    port: ports.postgres,
    host,
    dataDir: settings.postgresDataDir,
  });
  cleanups.push(() => postgres.stop());

  const chain = new RegtestChain({ initialHeight: settings.bitcoinInitialHeight });
  const miner = setInterval(() => {
    const block = chain.mine();
    requestLog?.(`bitcoin mined block ${block.height} ${block.hash}`);
  }, bitcoinBlockIntervalMs);
  cleanups.push(async () => clearInterval(miner));

  const peaq = createPeaqNode({ log: requestLog });
  const solanaWs = http.createServer((_req, res) => res.writeHead(426).end());
  const solanaPubSub = attachSolanaPubSub(solanaWs);
  cleanups.push(async () => {
    peaq.wss.close();
    solanaPubSub.close();
  });

  // Primary and fallback providers share one chain, like two real RPC providers.
  const evmChain = new EvmChain();
  const solanaCluster = new SolanaCluster();
  rpcNodes.ethereum = {
    primary: createEthereumRpcServer({ chain: evmChain, log: requestLog }),
    fallback: createEthereumRpcServer({ chain: evmChain, log: requestLog }),
  };
  rpcNodes.solana = {
    primary: createSolanaRpcServer({ cluster: solanaCluster, log: requestLog }),
    fallback: createSolanaRpcServer({ cluster: solanaCluster, log: requestLog }),
  };
  rpcNodes.bitcoin = {
    primary: createBitcoinRpcServer({ chain, ...bitcoinRpc, log: requestLog }),
    fallback: createBitcoinRpcServer({ chain, ...bitcoinRpc, log: requestLog }),
  };

  /** @type {Array<[string, import('node:net').Server, number, string]>} */
  const servers = [
    ['Ethereum JSON-RPC', rpcNodes.ethereum.primary, ports.ethereum, 'http'],
    ['Ethereum JSON-RPC (fallback)', rpcNodes.ethereum.fallback, ports.ethereumFallback, 'http'],
    ['Solana RPC', rpcNodes.solana.primary, ports.solanaRpc, 'http'],
    ['Solana RPC (fallback)', rpcNodes.solana.fallback, ports.solanaRpcFallback, 'http'],
    ['Solana PubSub', solanaWs, ports.solanaWs, 'ws'],
    ['Bitcoin Core RPC (regtest)', rpcNodes.bitcoin.primary, ports.bitcoin, 'http'],
    ['Bitcoin Core RPC (fallback)', rpcNodes.bitcoin.fallback, ports.bitcoinFallback, 'http'],
    ['peaq Substrate node', peaq.server, ports.peaq, 'ws'],
    ['Reap API', createReapServer({ log: requestLog }), ports.reap, 'http'],
  ];
  for (const [, server, port] of servers) {
    await listen(server, port, host);
    cleanups.push(() => close(server));
  }

  log(`${'PostgreSQL'.padEnd(30)} postgres://${host}:${ports.postgres}/postgres  (${postgres.version})`);
  for (const [name, , port, scheme] of servers) {
    log(`${name.padEnd(30)} ${scheme}://${host}:${port}`);
  }
  log(`Bitcoin regtest tip ${chain.tip.height}, new block every ${bitcoinBlockIntervalMs / 1000}s`);
}

async function stopMocks() {
  for (const cleanup of cleanups.reverse()) {
    await cleanup().catch((err) => log(`cleanup failed: ${err.message}`));
  }
  cleanups.length = 0;
  rmSync(guardReportDir, { recursive: true, force: true });
}

/**
 * Same build as `pnpm build`. The app is then run with `node` directly rather
 * than `nest start`, whose flag parser crashes when the checkout path contains
 * "-no-" (e.g. `nestjs-typeorm-full-example-no-e2e-main`).
 *
 * @returns {Promise<number>} Exit code of the build.
 */
function buildApp() {
  log('Building app: nest build --builder swc --type-check');
  const build = spawn(
    join(root, 'node_modules', '.bin', 'nest'),
    ['build', '--builder', 'swc', '--type-check'],
    { cwd: root, stdio: 'inherit', env: process.env },
  );
  return new Promise((resolve) => build.once('exit', (code) => resolve(code ?? 1)));
}

function startApp() {
  log(`App: http://${host}:${ports.app}  Swagger: /api  GraphQL: /graphql`);
  return spawn(
    process.execPath,
    ['--require', join(here, 'offline-guard.cjs'), join(root, 'dist', 'main.js')],
    {
      cwd: root,
      stdio: 'inherit',
      env: {
        ...process.env,
        ...appEnv({ bitcoinBlockIntervalMs }),
        LOCAL_OFFLINE_GUARD_REPORT: guardReport,
      },
    },
  );
}

/** Resolve once the app serves requests (it listens after all SDKs connected). */
async function waitForReady(timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (app.exitCode !== null) throw new Error('App exited before it was ready');
    try {
      const res = await fetch(`${baseUrl}/v1/bitcoin/server-status`);
      if (res.ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`App was not ready after ${timeoutMs / 1000}s`);
}

/** Outbound connections the offline guard blocked in the app. */
function blockedConnections() {
  try {
    return readFileSync(guardReport, 'utf8').split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

try {
  await startMocks();
} catch (err) {
  log(`Failed to start mocks: ${/** @type {Error} */ (err).message}`);
  await stopMocks();
  process.exit(1);
}

const buildCode = await buildApp();
if (buildCode !== 0) {
  log(`Build failed (code ${buildCode})`);
  await stopMocks();
  process.exit(buildCode);
}

const app = startApp();
let stopping = false;

/** @param {number} code */
async function shutdown(code) {
  if (stopping) return;
  stopping = true;
  if (app.exitCode === null && app.signalCode === null) {
    app.kill('SIGTERM');
    const forceKill = setTimeout(() => app.kill('SIGKILL'), 5_000);
    await new Promise((resolve) => app.once('exit', resolve));
    clearTimeout(forceKill);
  }
  await stopMocks();
  log('Stopped.');
  process.exit(code);
}

app.on('exit', (code, signal) => {
  if (!stopping) log(`App exited (${signal ?? `code ${code}`})`);
  // Ctrl+C reaches the app too; any other signal is an unexpected death.
  void shutdown(code ?? (signal === 'SIGINT' || signal === 'SIGTERM' ? 0 : 1));
});
for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) {
  process.on(signal, () => void shutdown(0));
}

if (mode !== 'serve') {
  try {
    await waitForReady();
    let ok = true;
    if (mode === 'smoke') {
      log(`Smoke testing ${baseUrl}`);
      ok = await runSmokeTest(baseUrl, { rpcNodes });
      const blocked = blockedConnections();
      if (blocked.length) {
        ok = false;
        log(`\u2718 App attempted external connections: ${blocked.join(', ')}`);
      } else {
        log('\u2714 No external connections attempted');
      }
    } else {
      log('App is ready; src/schema.gql and src/graphql.ts were regenerated at boot.');
    }
    await shutdown(ok ? 0 : 1);
  } catch (err) {
    log(/** @type {Error} */ (err).message);
    await shutdown(1);
  }
}
