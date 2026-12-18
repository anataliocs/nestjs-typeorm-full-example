// @ts-check
import { id, toBeHex, zeroPadValue } from 'ethers';
import { createJsonRpcServer, JsonRpcError } from './json-rpc.mjs';

const INVALID_PARAMS = -32602;

/**
 * Deterministic, time-driven EVM chain: block `n` always has the same hash,
 * and a new block is produced every `blockTimeMs`.
 */
export class EvmChain {
  /**
   * @param {object} [options]
   * @param {number} [options.chainId]
   * @param {number} [options.startBlock] Head block number at startup.
   * @param {number} [options.blockTimeMs]
   * @param {() => number} [options.now] Clock in ms, for tests.
   */
  constructor({
    chainId = 31337,
    startBlock = 24_000_000,
    blockTimeMs = 12_000,
    now = Date.now,
  } = {}) {
    this.chainId = chainId;
    this.startBlock = startBlock;
    this.blockTimeMs = blockTimeMs;
    this.now = now;
    this.startedAt = now();
  }

  get head() {
    return this.startBlock + Math.floor((this.now() - this.startedAt) / this.blockTimeMs);
  }

  /**
   * Post-merge: `safe` and `finalized` are epoch boundary blocks (every 32
   * slots), one and two epochs behind. `finalized` jumps by 32 blocks once
   * per epoch (6.4 minutes).
   */
  get safe() {
    return Math.floor(this.head / 32) * 32 - 32;
  }

  get finalized() {
    return Math.floor(this.head / 32) * 32 - 64;
  }

  /** @param {number} n */
  hash(n) {
    return id(`local-evm-block:${this.chainId}:${n}`);
  }

  /** @param {number} n */
  timestamp(n) {
    const startSec = Math.floor(this.startedAt / 1000);
    return startSec - (this.startBlock - n) * Math.round(this.blockTimeMs / 1000);
  }

  /**
   * @param {unknown} tag Block tag or hex quantity.
   * @returns {number}
   */
  resolve(tag) {
    switch (tag) {
      case 'latest':
      case 'pending':
        return this.head;
      case 'safe':
        return this.safe;
      case 'finalized':
        return this.finalized;
      case 'earliest':
        return 0;
    }
    if (typeof tag === 'string' && /^0x[0-9a-f]+$/i.test(tag)) return Number(BigInt(tag));
    throw new JsonRpcError(INVALID_PARAMS, `invalid block tag: ${String(tag)}`);
  }

  /**
   * `eth_getBlockByNumber` result (transaction hashes only).
   *
   * @param {number} n
   */
  block(n) {
    if (n < 0 || n > this.head) return null;
    const txCount = 50 + (n % 200);
    const gasUsed = 21_000 * txCount;
    return {
      number: toBeHex(n),
      hash: this.hash(n),
      parentHash: n === 0 ? zeroPadValue('0x', 32) : this.hash(n - 1),
      timestamp: toBeHex(this.timestamp(n)),
      nonce: '0x0000000000000000',
      difficulty: '0x0',
      gasLimit: toBeHex(30_000_000),
      gasUsed: toBeHex(gasUsed),
      baseFeePerGas: toBeHex(1_000_000_000 + (n % 1_000) * 1_000_000),
      miner: '0x4838b106fce9647bdf1e7877bf73ce8b0bad5f97',
      extraData: '0x',
      mixHash: id(`local-evm-randao:${n}`),
      stateRoot: id(`local-evm-state:${n}`),
      receiptsRoot: id(`local-evm-receipts:${n}`),
      transactionsRoot: id(`local-evm-txroot:${n}`),
      logsBloom: `0x${'00'.repeat(256)}`,
      sha3Uncles: id('local-evm-uncles'),
      size: toBeHex(1_000 + txCount * 120),
      uncles: [],
      transactions: Array.from({ length: txCount }, (_, i) => id(`local-evm-tx:${n}:${i}`)),
    };
  }
}

/**
 * Ethereum JSON-RPC server (subset used by ethers' `JsonRpcProvider`).
 *
 * @param {object} options
 * @param {EvmChain} options.chain
 * @param {(line: string) => void} [options.log]
 */
export function createEthereumRpcServer({ chain, log }) {
  return createJsonRpcServer({
    name: 'ethereum',
    log,
    methods: {
      eth_chainId: () => toBeHex(chain.chainId),
      net_version: () => String(chain.chainId),
      web3_clientVersion: () => 'local-mock/evm',
      eth_blockNumber: () => toBeHex(chain.head),
      eth_getBlockByNumber: ([tag]) => chain.block(chain.resolve(tag)),
      eth_getBlockByHash: ([hash]) => {
        // Only recent blocks are searchable by hash.
        for (let n = chain.head; n > chain.head - 1_000; n--) {
          if (chain.hash(n) === String(hash).toLowerCase()) return chain.block(n);
        }
        return null;
      },
    },
  });
}
