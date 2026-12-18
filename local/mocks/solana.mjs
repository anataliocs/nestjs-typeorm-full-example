// @ts-check
import { createHash } from 'node:crypto';
import { getBase58Decoder } from '@solana/kit';
import { WebSocketServer } from 'ws';
import { createJsonRpcServer, JsonRpcError, METHOD_NOT_FOUND } from './json-rpc.mjs';

// Solana RPC error codes: no block yet / slot skipped (no block produced).
const BLOCK_NOT_AVAILABLE = -32004;
const SLOT_SKIPPED = -32007;

const base58 = getBase58Decoder();
const digest = (/** @type {string} */ label, bytes = 32) => {
  const out = new Uint8Array(bytes);
  for (let offset = 0, i = 0; offset < bytes; offset += 32, i++) {
    out.set(createHash('sha256').update(`${label}:${i}`).digest().subarray(0, bytes - offset), offset);
  }
  return base58.decode(out);
};

/**
 * Deterministic, time-driven Solana cluster: a new slot every `slotTimeMs`.
 * Like mainnet, some slots are skipped (no block): every 20th slot (~5%).
 */
export class SolanaCluster {
  /**
   * @param {object} [options]
   * @param {number} [options.startSlot] Processed slot at startup.
   * @param {number} [options.slotTimeMs]
   * @param {() => number} [options.now] Clock in ms, for tests.
   */
  constructor({
    startSlot = 380_000_000,
    slotTimeMs = 400,
    now = Date.now,
  } = {}) {
    this.startSlot = startSlot;
    this.slotTimeMs = slotTimeMs;
    this.now = now;
    this.startedAt = now();
  }

  /**
   * @param {unknown} [config] RPC config with an optional `commitment`.
   */
  slot(config) {
    const processed = this.startSlot + Math.floor((this.now() - this.startedAt) / this.slotTimeMs);
    const commitment = /** @type {{ commitment?: string }} */ (config ?? {}).commitment ?? 'finalized';
    if (commitment === 'processed') return processed;
    if (commitment === 'confirmed') return processed - 2;
    return processed - 32; // finalized (default commitment)
  }

  /** @param {number} slot */
  isSkipped(slot) {
    return slot % 20 === 7;
  }

  /**
   * Block height: the number of blocks (non-skipped slots) before `slot`.
   * A skipped slot has the height of the previous block.
   *
   * @param {number} slot
   */
  blockHeight(slot) {
    return slot - Math.floor((slot + 13) / 20);
  }

  /** @param {number} slot */
  blockTime(slot) {
    const processed = this.slot({ commitment: 'processed' });
    return Math.floor((this.now() - (processed - slot) * this.slotTimeMs) / 1000);
  }

  /** @param {number} slot */
  blockhash(slot) {
    return digest(`local-solana-blockhash:${slot}`);
  }

  /**
   * `getBlock` result with `transactionDetails: 'full'`, `encoding: 'json'`.
   *
   * @param {number} slot
   */
  block(slot) {
    const blockhash = this.blockhash(slot);
    const txCount = 50 + (slot % 150);
    return {
      blockHeight: this.blockHeight(slot),
      blockTime: this.blockTime(slot),
      blockhash,
      parentSlot: slot - 1,
      previousBlockhash: this.blockhash(slot - 1),
      rewards: [],
      transactions: Array.from({ length: txCount }, (_, i) => ({
        meta: {
          err: null,
          fee: 5_000,
          computeUnitsConsumed: 150,
          innerInstructions: [],
          logMessages: [],
          preBalances: [1_000_000_000],
          postBalances: [999_995_000],
          preTokenBalances: [],
          postTokenBalances: [],
          rewards: [],
          status: { Ok: null },
        },
        transaction: {
          message: {
            accountKeys: [digest(`local-solana-payer:${slot}:${i}`)],
            header: {
              numRequiredSignatures: 1,
              numReadonlySignedAccounts: 0,
              numReadonlyUnsignedAccounts: 0,
            },
            instructions: [],
            recentBlockhash: this.blockhash(slot - 10),
          },
          signatures: [digest(`local-solana-signature:${slot}:${i}`, 64)],
        },
        version: 0,
      })),
    };
  }
}

/**
 * Solana JSON-RPC server (subset used by `@solana/kit`).
 *
 * @param {object} options
 * @param {SolanaCluster} options.cluster
 * @param {(line: string) => void} [options.log]
 */
export function createSolanaRpcServer({ cluster, log }) {
  return createJsonRpcServer({
    name: 'solana',
    log,
    methods: {
      getHealth: () => 'ok',
      getVersion: () => ({ 'solana-core': 'local-mock', 'feature-set': 0 }),
      getGenesisHash: () => digest('local-solana-genesis'),
      getSlot: ([config]) => cluster.slot(config),
      getBlockHeight: ([config]) => cluster.blockHeight(cluster.slot(config)),
      getBlock: ([slot, config]) => {
        if (!Number.isInteger(slot) || slot < 0 || slot > cluster.slot(config)) {
          throw new JsonRpcError(
            BLOCK_NOT_AVAILABLE,
            `Block not available for slot ${slot}`,
          );
        }
        if (cluster.isSkipped(slot)) {
          throw new JsonRpcError(
            SLOT_SKIPPED,
            `Slot ${slot} was skipped, or missing due to ledger jump to recent snapshot`,
          );
        }
        const block = cluster.block(slot);
        // transactionDetails: 'none' omits transactions (used by the streams).
        if (config?.transactionDetails === 'none') delete block.transactions;
        if (config?.rewards === false) delete block.rewards;
        return block;
      },
    },
  });
}

/**
 * Solana PubSub WebSocket endpoint. The app creates a subscriptions client but
 * does not subscribe, so every method replies "Method not found".
 *
 * @param {import('node:http').Server} server HTTP server to attach to.
 */
export function attachSolanaPubSub(server) {
  const wss = new WebSocketServer({ server });
  wss.on('connection', (socket) => {
    socket.on('message', (raw) => {
      let id = null;
      try {
        id = JSON.parse(String(raw)).id ?? null;
      } catch {
        /* reply with id null */
      }
      socket.send(
        JSON.stringify({
          jsonrpc: '2.0',
          id,
          error: { code: METHOD_NOT_FOUND, message: 'Subscriptions are not supported by the local mock' },
        }),
      );
    });
  });
  return wss;
}
