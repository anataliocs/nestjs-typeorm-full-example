import { Inject, Injectable, Logger } from '@nestjs/common';
import { Block, Network, networks } from 'bitcoinjs-lib';
import * as bitcoinSdkConfig from './bitcoinSdkConfig';
import { CONFIG_OPTIONS, SdkService, SdkServiceBase } from '../sdk/sdk.common';
import {
  BitcoinRpcClient,
  BitcoinRpcError,
  RPC_IN_WARMUP,
  RPC_INVALID_PARAMETER,
} from './bitcoin.rpc.client';
import { RpcProvider, RpcProviderPool } from '../sdk/rpc-provider-pool';
import {
  providerLabel,
  redactUrl,
  resolveRpcResilience,
} from '../sdk/rpc-resilience';
import {
  NetworkPollingConfig,
  resolveNetworkPolling,
} from '../sdk/block-polling';

export const DEFAULT_FINALITY_CONFIRMATIONS = 6;

/** Blocks arrive randomly (~10 min average): poll at least every 30s. */
export const BITCOIN_POLLING_DEFAULTS: NetworkPollingConfig = {
  blockTimeMs: 600_000,
  finalizedBlockTimeMs: 600_000,
  minPollMs: 5_000,
  maxPollMs: 30_000,
  maxCatchUpBlocks: 6,
  maxBlockFailures: 3,
};

/** `getblockchaininfo.chain` values per network (testnet4/signet share testnet params). */
const EXPECTED_CHAINS: Record<bitcoinSdkConfig.BitcoinNetworkName, string[]> = {
  bitcoin: ['main'],
  testnet: ['test', 'testnet4', 'signet'],
  regtest: ['regtest'],
};

/** A decoded `bitcoinjs-lib` block with its height (not part of the serialized block). */
export type BitcoinBlockAtHeight = {
  height: number;
  hash: string;
  block: Block;
};

export type BitcoinBlockOrNull = BitcoinBlockAtHeight | null;

/** RPC data failed `bitcoinjs-lib` verification: a provider failure (fails over). */
export class BitcoinBlockVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = BitcoinBlockVerificationError.name;
  }
}

/**
 * Coded RPC errors are node answers (e.g. "height out of range"): not retried,
 * except -28 "warming up". Transport/HTTP errors, timeouts and verification
 * failures are retried with failover.
 */
export function isRetryableBitcoinError(error: unknown): boolean {
  if (error instanceof RangeError) return false;
  if (error instanceof BitcoinRpcError && error.code !== undefined) {
    return error.code === RPC_IN_WARMUP;
  }
  return true;
}

@Injectable()
export class BitcoinSdkService
  extends SdkServiceBase<RpcProviderPool<BitcoinRpcClient>>
  implements SdkService
{
  private readonly logger: Logger = new Logger(BitcoinSdkService.name);

  private readonly _networkName: bitcoinSdkConfig.BitcoinNetworkName;
  private readonly _network: Network;
  private readonly _finalityConfirmations: number;
  private readonly _polling: NetworkPollingConfig;

  constructor(
    @Inject(CONFIG_OPTIONS)
    private options: bitcoinSdkConfig.BitcoinSdkConfig,
  ) {
    super(`Bitcoin SDK Rpc Server is not initialized.`);

    this._networkName = options.network || 'bitcoin';
    if (!Object.hasOwn(EXPECTED_CHAINS, this._networkName)) {
      throw new Error(
        `Unsupported Bitcoin network: ${String(this._networkName)}. Expected one of: ${Object.keys(EXPECTED_CHAINS).join(', ')}`,
      );
    }
    this._network = networks[this._networkName];

    this._finalityConfirmations =
      options.finalityConfirmations ?? DEFAULT_FINALITY_CONFIRMATIONS;
    if (
      !Number.isSafeInteger(this._finalityConfirmations) ||
      this._finalityConfirmations < 1
    ) {
      throw new Error(
        `Bitcoin SDK finalityConfirmations must be a positive integer.`,
      );
    }

    const resilience = resolveRpcResilience(options.resilience);
    const urls = [
      (options.rpcServerUrl || '') + (options.apiKey || ''),
      ...(options.fallbackRpcServerUrls ?? []),
    ];
    const providers: RpcProvider<BitcoinRpcClient>[] = urls.map((url, i) => {
      if (i > 0 && !URL.canParse(url)) {
        throw new Error(
          `Bitcoin RPC fallback URL #${i} is invalid. Check BITCOIN_RPC_FALLBACK_URLS.`,
        );
      }
      return {
        // Only the origin is logged: path/query/credentials may contain secrets.
        name: `${providerLabel(i)} (${redactUrl(url)})`,
        client: new BitcoinRpcClient(url, resilience.timeoutMs),
      };
    });
    this._rpcServer = new RpcProviderPool(providers, resilience, {
      logger: this.logger,
      isRetryable: isRetryableBitcoinError,
    });
    this._polling = resolveNetworkPolling(
      BITCOIN_POLLING_DEFAULTS,
      options.polling,
    );

    this.logger.log(
      `Bitcoin SDK Rpc Server Type: ${this._networkName} - Providers: ${providers.map((p) => p.name).join(', ')}`,
    );
  }

  /** `bitcoinjs-lib` network params (address prefixes, bech32 HRP, ...). */
  get network(): Network {
    return this._network;
  }

  /** Confirmations after which a block is treated as finalized. */
  get finalityConfirmations(): number {
    return this._finalityConfirmations;
  }

  /** Log-safe name of the provider the next request will use. */
  get activeRpcProvider(): string {
    return this._rpcServer.active.name;
  }

  /** Block-time aware polling settings for the block streams. */
  get polling(): NetworkPollingConfig {
    return this._polling;
  }

  /**
   * Chain tip height.
   * @see https://developer.bitcoin.org/reference/rpc/getblockcount.html
   */
  getBlockNumber(): Promise<number> {
    return this._rpcServer.execute('getblockcount', (client, signal) =>
      client.getBlockCount(signal),
    );
  }

  /** Height with `finalityConfirmations` confirmations (tip = 1); `null` if the chain is shorter. */
  async getFinalizedBlockNumber(): Promise<number | null> {
    const tip = await this.getBlockNumber();
    const finalizedHeight = tip - (this._finalityConfirmations - 1);
    return finalizedHeight >= 0 ? finalizedHeight : null;
  }

  /** Header (80 bytes, no transactions) of the latest finalized block. */
  async getFinalizedBlock(): Promise<BitcoinBlockOrNull> {
    const height = await this.getFinalizedBlockNumber();
    return height === null ? null : this.getBlockHeader(height);
  }

  /**
   * Header by height, hash-verified by `bitcoinjs-lib`; `null` above the tip.
   * @see https://developer.bitcoin.org/reference/rpc/getblockheader.html
   */
  async getBlockHeader(height: number): Promise<BitcoinBlockOrNull> {
    assertHeight(height);
    // Hash lookup and header fetch run on the same provider.
    return this._rpcServer.execute('getBlockHeader', async (client, signal) => {
      const hash = await getBlockHashOrNull(client, height, signal);
      if (hash === null) return null;

      const headerHex = await client.getBlockHeaderHex(hash, signal);
      const block = decodeBlock(headerHex, hash);
      return { height, hash: block.getId(), block };
    });
  }

  /**
   * Full block by height, hash- and merkle-verified by `bitcoinjs-lib`; `null` above the tip.
   * @see https://developer.bitcoin.org/reference/rpc/getblock.html
   */
  async getBlock(height: number): Promise<BitcoinBlockOrNull> {
    assertHeight(height);
    return this._rpcServer.execute('getBlock', async (client, signal) => {
      const hash = await getBlockHashOrNull(client, height, signal);
      if (hash === null) return null;

      const blockHex = await client.getBlockHex(hash, signal);
      const block = decodeBlock(blockHex, hash);
      if (!block.checkTxRoots()) {
        throw new BitcoinBlockVerificationError(
          `Bitcoin block ${hash} transactions do not match the merkle root.`,
        );
      }
      return { height, hash: block.getId(), block };
    });
  }

  async onModuleInit() {
    let chain: string;
    try {
      ({ chain } = await this._rpcServer.execute(
        'getblockchaininfo',
        (client, signal) => client.getBlockchainInfo(signal),
      ));
    } catch (err) {
      throw new Error(
        `Bitcoin SDK failed to connect to RPC Server ${this._rpcServer.all.map((p) => p.name).join(', ')}: ${(err as Error).message}`,
        { cause: err },
      );
    }

    if (!EXPECTED_CHAINS[this._networkName].includes(chain)) {
      this.logger.warn(
        `Bitcoin SDK network '${this._networkName}' does not match RPC Server chain '${chain}'.`,
      );
    }

    this.connected();
    this.logger.log(
      `Bitcoin SDK Rpc Server Status: ${this._rpcServerStatus} - RPC Server: ${this._rpcServer.active.name} - Chain: ${chain}`,
    );
  }

  onApplicationShutdown(_signal?: string) {
    this.disconnected();
    this.logger.log(`Closing Bitcoin SDK Rpc Server Connection: ${_signal}`);
  }
}

function assertHeight(height: number): void {
  if (!Number.isSafeInteger(height) || height < 0) {
    throw new RangeError(
      `Bitcoin block height must be a non-negative integer, received: ${height}`,
    );
  }
}

async function getBlockHashOrNull(
  client: BitcoinRpcClient,
  height: number,
  signal: AbortSignal,
): Promise<string | null> {
  try {
    return await client.getBlockHash(height, signal);
  } catch (err) {
    if (err instanceof BitcoinRpcError && err.code === RPC_INVALID_PARAMETER)
      return null;
    throw err;
  }
}

/** Decode with `bitcoinjs-lib`; the header's double-SHA256 must match the RPC hash. */
function decodeBlock(hex: string, expectedHash: string): Block {
  const block = Block.fromHex(hex);
  const actualHash = block.getId();
  if (actualHash !== expectedHash.toLowerCase()) {
    throw new BitcoinBlockVerificationError(
      `Bitcoin block hash mismatch: expected ${expectedHash}, decoded ${actualHash}.`,
    );
  }
  return block;
}
