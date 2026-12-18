// @ts-check
import { createHash } from 'node:crypto';
import { Block, Transaction, payments, script } from 'bitcoinjs-lib';
import { createJsonRpcServer, JsonRpcError } from './json-rpc.mjs';

// Bitcoin Core RPC error codes (src/rpc/protocol.h).
const RPC_TYPE_ERROR = -3;
const RPC_INVALID_ADDRESS_OR_KEY = -5;
const RPC_INVALID_PARAMETER = -8;

const REGTEST_BITS = 0x207fffff;
const HALVING_INTERVAL = 150; // regtest
const COIN = 100_000_000n;

/**
 * The real regtest genesis block: same coinbase as mainnet genesis,
 * with regtest time/bits/nonce.
 * Hash: 0f9188f13cb7b2c71f2a335e3a4fc328bf5beb436012afca590b1a11466e2206
 */
const GENESIS_COINBASE_BLOCK_HEX =
  '0100000000000000000000000000000000000000000000000000000000000000000000003ba3edfd7a7b12b27ac72c3e67768f617fc81bc3888a51323a9fb8aa4b1e5e4a29ab5f49ffff001d1dac2b7c0101000000010000000000000000000000000000000000000000000000000000000000000000ffffffff4d04ffff001d0104455468652054696d65732030332f4a616e2f32303039204368616e63656c6c6f72206f6e206272696e6b206f66207365636f6e64206261696c6f757420666f722062616e6b73ffffffff0100f2052a01000000434104678afdb0fe5548271967f1a67130b7105cd6a828e03909a67962e0ea1f61deb649f6bc3f4cef38c4f35504e51ec112de5c384df7ba0b8d578a4c702b6bf11d5fac00000000';

const sha256 = (/** @type {string} */ data) =>
  new Uint8Array(createHash('sha256').update(data).digest());

/** Deterministic P2WPKH output used for coinbase and synthetic payments. */
const outputScript = (/** @type {string} */ label) =>
  /** @type {Uint8Array} */ (
    payments.p2wpkh({ hash: sha256(label).subarray(0, 20) }).output
  );

function regtestGenesis() {
  const block = Block.fromHex(GENESIS_COINBASE_BLOCK_HEX);
  block.timestamp = 1296688602;
  block.bits = REGTEST_BITS;
  block.nonce = 2;
  return block;
}

/**
 * @typedef {object} ChainEntry
 * @property {number} height
 * @property {string} hash
 * @property {Block} block
 * @property {string} hex Serialized block.
 * @property {string} headerHex Serialized 80 byte header.
 */

/**
 * In-memory regtest chain. Every block is built and mined with `bitcoinjs-lib`
 * so it passes `checkTxRoots()` and `checkProofOfWork()`.
 */
export class RegtestChain {
  /** @type {ChainEntry[]} */
  entries = [];
  /** @type {Map<string, ChainEntry>} */
  byHash = new Map();

  /**
   * @param {object} [options]
   * @param {number} [options.initialHeight] Blocks mined on top of genesis at startup.
   * @param {() => number} [options.now] Clock in ms, for tests.
   */
  constructor({ initialHeight = 200, now = Date.now } = {}) {
    this.now = now;
    this.#append(regtestGenesis());
    // Back-date the initial blocks ~10 minutes apart, ending now.
    const nowSec = Math.floor(now() / 1000);
    for (let h = 1; h <= initialHeight; h++) {
      this.mine(nowSec - (initialHeight - h) * 600);
    }
  }

  get tip() {
    return this.entries[this.entries.length - 1];
  }

  /**
   * Mine a new block on top of the tip.
   *
   * @param {number} [timestamp] Block time in unix seconds.
   * @returns {ChainEntry}
   */
  mine(timestamp = Math.floor(this.now() / 1000)) {
    const height = this.entries.length;
    const transactions = [this.#coinbase(height)];
    // 0-4 synthetic payments so transaction counts vary between blocks.
    for (let i = 0; i < height % 5; i++) {
      const tx = new Transaction();
      tx.version = 2;
      tx.addInput(sha256(`local-utxo:${height}:${i}`), i, 0xfffffffd);
      tx.addOutput(outputScript(`local-payee:${height}:${i}`), 10_000n * BigInt(i + 1));
      transactions.push(tx);
    }

    const block = new Block();
    block.version = 0x20000000;
    block.prevHash = this.tip.block.getHash();
    block.merkleRoot = Block.calculateMerkleRoot(transactions);
    block.timestamp = Math.max(timestamp, this.tip.block.timestamp + 1);
    block.bits = REGTEST_BITS;
    block.transactions = transactions;
    block.nonce = 0;
    while (!block.checkProofOfWork()) block.nonce++;

    return this.#append(block);
  }

  /** @param {number} height */
  #coinbase(height) {
    const tx = new Transaction();
    tx.version = 2;
    // BIP34: the block height is the first push of the coinbase scriptSig.
    tx.addInput(
      new Uint8Array(32),
      0xffffffff,
      0xffffffff,
      script.compile([script.number.encode(height), Buffer.from('local-mock')]),
    );
    const subsidy = (50n * COIN) >> BigInt(Math.floor(height / HALVING_INTERVAL));
    tx.addOutput(outputScript('local-miner'), subsidy);
    return tx;
  }

  /** @param {Block} block */
  #append(block) {
    const entry = {
      height: this.entries.length,
      hash: block.getId(),
      block,
      hex: block.toHex(),
      headerHex: block.toHex(true),
    };
    this.entries.push(entry);
    this.byHash.set(entry.hash, entry);
    return entry;
  }

  /** @param {unknown} hash */
  entryByHash(hash) {
    if (typeof hash !== 'string') {
      throw new JsonRpcError(RPC_TYPE_ERROR, 'Expected type string for blockhash');
    }
    const entry = this.byHash.get(hash.toLowerCase());
    if (!entry) throw new JsonRpcError(RPC_INVALID_ADDRESS_OR_KEY, 'Block not found');
    return entry;
  }

  /** Median time of the last 11 blocks (BIP113). */
  medianTime(height = this.tip.height) {
    const times = this.entries
      .slice(Math.max(0, height - 10), height + 1)
      .map((e) => e.block.timestamp)
      .sort((a, b) => a - b);
    return times[Math.floor(times.length / 2)];
  }
}

/**
 * Verbose `getblockheader` / `getblock` fields.
 *
 * @param {RegtestChain} chain
 * @param {ChainEntry} entry
 */
function headerJson(chain, entry) {
  const { block, height } = entry;
  return {
    hash: entry.hash,
    confirmations: chain.tip.height - height + 1,
    height,
    version: block.version,
    versionHex: block.version.toString(16).padStart(8, '0'),
    merkleroot: Buffer.from(/** @type {Uint8Array} */ (block.merkleRoot)).reverse().toString('hex'),
    time: block.timestamp,
    mediantime: chain.medianTime(height),
    nonce: block.nonce,
    bits: block.bits.toString(16).padStart(8, '0'),
    difficulty: 4.656542373906925e-10,
    nTx: block.transactions?.length ?? 0,
    previousblockhash: height > 0 ? chain.entries[height - 1].hash : undefined,
    nextblockhash: chain.entries[height + 1]?.hash,
  };
}

/**
 * Bitcoin Core compatible JSON-RPC server backed by a {@link RegtestChain}.
 *
 * @param {object} options
 * @param {RegtestChain} options.chain
 * @param {string} options.user RPC user (Basic auth).
 * @param {string} options.password RPC password (Basic auth).
 * @param {(line: string) => void} [options.log]
 */
export function createBitcoinRpcServer({ chain, user, password, log }) {
  const expectedAuth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

  return createJsonRpcServer({
    name: 'bitcoin',
    version: '1.0',
    errorStatus: 500,
    log,
    authorize: (req) => req.headers.authorization === expectedAuth,
    methods: {
      getblockchaininfo: () => ({
        chain: 'regtest',
        blocks: chain.tip.height,
        headers: chain.tip.height,
        bestblockhash: chain.tip.hash,
        difficulty: 4.656542373906925e-10,
        time: chain.tip.block.timestamp,
        mediantime: chain.medianTime(),
        verificationprogress: 1,
        initialblockdownload: false,
        pruned: false,
        warnings: '',
      }),
      getblockcount: () => chain.tip.height,
      getbestblockhash: () => chain.tip.hash,
      getblockhash: ([height]) => {
        if (!Number.isInteger(height)) {
          throw new JsonRpcError(RPC_TYPE_ERROR, 'Expected type number for height');
        }
        if (height < 0 || height > chain.tip.height) {
          throw new JsonRpcError(RPC_INVALID_PARAMETER, 'Block height out of range');
        }
        return chain.entries[height].hash;
      },
      getblockheader: ([hash, verbose = true]) => {
        const entry = chain.entryByHash(hash);
        return verbose ? headerJson(chain, entry) : entry.headerHex;
      },
      getblock: ([hash, verbosity = 1]) => {
        const entry = chain.entryByHash(hash);
        if (verbosity === 0 || verbosity === false) return entry.hex;
        if (verbosity === 1 || verbosity === true) {
          return {
            ...headerJson(chain, entry),
            size: entry.hex.length / 2,
            weight: entry.block.weight(),
            tx: entry.block.transactions?.map((tx) => tx.getId()) ?? [],
          };
        }
        throw new JsonRpcError(
          RPC_INVALID_PARAMETER,
          `Verbosity ${verbosity} is not supported by the local mock (use 0 or 1)`,
        );
      },
    },
  });
}
