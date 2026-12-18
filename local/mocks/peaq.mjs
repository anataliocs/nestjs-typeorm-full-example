// @ts-check
import { createHash } from 'node:crypto';
import http from 'node:http';
import { WebSocketServer } from 'ws';
// Substrate node runtime metadata shipped for @polkadot/api 12.x tests.
import substrateMetadata from '@polkadot/types-support/metadata/static-substrate';
import { METHOD_NOT_FOUND } from './json-rpc.mjs';

const hash32 = (/** @type {string} */ label) =>
  `0x${createHash('sha256').update(label).digest('hex')}`;

const RUNTIME_VERSION = {
  specName: 'peaq-local-mock',
  implName: 'peaq-local-mock',
  authoringVersion: 1,
  specVersion: 1,
  implVersion: 0,
  apis: [],
  transactionVersion: 1,
  stateVersion: 1,
};

/**
 * Substrate JSON-RPC WebSocket node: just enough for `@polkadot/api`
 * (`ApiPromise`) to initialize, which is what `@peaq-network/sdk` connects with.
 *
 * @param {object} [options]
 * @param {number} [options.blockTimeMs]
 * @param {(line: string) => void} [options.log]
 */
export function createPeaqNode({ blockTimeMs = 6_000, log = () => {} } = {}) {
  const startedAt = Date.now();
  const head = () => Math.floor((Date.now() - startedAt) / blockTimeMs);
  let nextSubscriptionId = 1;

  /** @type {Record<string, (params: any[]) => unknown>} */
  const methods = {
    system_chain: () => 'peaq local mock',
    system_name: () => 'peaq-local-mock',
    system_version: () => '0.0.0-local',
    system_properties: () => ({ ss58Format: 42, tokenDecimals: 18, tokenSymbol: 'PEAQ' }),
    system_health: () => ({ peers: 0, isSyncing: false, shouldHavePeers: false }),
    chain_getBlockHash: ([n]) => hash32(`local-peaq-block:${n ?? head()}`),
    chain_getHeader: () => ({
      parentHash: hash32(`local-peaq-block:${Math.max(0, head() - 1)}`),
      number: `0x${head().toString(16)}`,
      stateRoot: hash32(`local-peaq-state:${head()}`),
      extrinsicsRoot: hash32(`local-peaq-extrinsics:${head()}`),
      digest: { logs: [] },
    }),
    state_getRuntimeVersion: () => RUNTIME_VERSION,
    state_getMetadata: () => substrateMetadata,
    state_unsubscribeRuntimeVersion: () => true,
  };
  methods.rpc_methods = () => ({
    version: 1,
    methods: [...Object.keys(methods), 'state_subscribeRuntimeVersion'].sort(),
  });

  const server = http.createServer((_req, res) => res.writeHead(426).end('Upgrade Required'));
  const wss = new WebSocketServer({ server });

  wss.on('connection', (socket) => {
    socket.on('message', (raw) => {
      /** @type {{ id?: number, method?: string, params?: any[] }} */
      let request;
      try {
        request = JSON.parse(String(raw));
      } catch {
        return;
      }
      const { id, method = '', params = [] } = request;
      const send = (/** @type {object} */ body) =>
        socket.send(JSON.stringify({ jsonrpc: '2.0', ...body }));

      if (method === 'state_subscribeRuntimeVersion') {
        const subscription = String(nextSubscriptionId++);
        send({ id, result: subscription });
        send({
          method: 'state_runtimeVersion',
          params: { subscription, result: RUNTIME_VERSION },
        });
        return;
      }

      const handler = methods[method];
      if (!handler) {
        log(`peaq <- ${method} (method not found)`);
        send({ id, error: { code: METHOD_NOT_FOUND, message: `Method not found: ${method}` } });
        return;
      }
      send({ id, result: handler(params) });
    });
  });

  return { server, wss };
}
