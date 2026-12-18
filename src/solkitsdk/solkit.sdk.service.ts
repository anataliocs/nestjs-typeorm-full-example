import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as solkitSdkConfig from './solkitSdkConfig';
import { CONFIG_OPTIONS, SdkService, SdkServiceBase } from '../sdk/sdk.common';
import {
  createSolanaRpc,
  createSolanaRpcSubscriptions,
  isSolanaError,
  Rpc,
  RpcSubscriptions,
  SOLANA_ERROR__JSON_RPC__INVALID_PARAMS,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_BLOCK_NOT_AVAILABLE,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_BLOCK_STATUS_NOT_AVAILABLE_YET,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_LONG_TERM_STORAGE_SLOT_SKIPPED,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SLOT_SKIPPED,
  SolanaRpcApi,
  SolanaRpcSubscriptionsApi,
  UnixTimestamp,
} from '@solana/kit';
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

/** A slot every ~400ms: poll every second and index the slots in between. */
export const SOLANA_POLLING_DEFAULTS: NetworkPollingConfig = {
  blockTimeMs: 400,
  finalizedBlockTimeMs: 400,
  minPollMs: 1_000,
  maxPollMs: 5_000,
  maxCatchUpBlocks: 20,
  maxBlockFailures: 3,
};

const SKIPPED_SLOT_CODES = [
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SLOT_SKIPPED,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_LONG_TERM_STORAGE_SLOT_SKIPPED,
] as const;

/** Node answers about the requested block/params: no retry or failover. */
const NON_RETRYABLE_CODES = [
  ...SKIPPED_SLOT_CODES,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_BLOCK_NOT_AVAILABLE,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_BLOCK_STATUS_NOT_AVAILABLE_YET,
  SOLANA_ERROR__JSON_RPC__INVALID_PARAMS,
] as const;

export function isRetryableSolanaError(error: unknown): boolean {
  return !NON_RETRYABLE_CODES.some((code) => isSolanaError(error, code));
}

const isSkippedSlot = (error: unknown): boolean =>
  SKIPPED_SLOT_CODES.some((code) => isSolanaError(error, code));

/** Block metadata without transactions. */
export type SolanaBlockSummary = {
  slot: bigint;
  blockHeight: bigint | null;
  blockTime: UnixTimestamp | null;
  blockhash: string;
};

@Injectable()
export class SolkitSdkService
  extends SdkServiceBase<RpcProviderPool<Rpc<SolanaRpcApi>>>
  implements SdkService
{
  private readonly logger: Logger = new Logger(SolkitSdkService.name);

  private readonly rpcServerUrl: string;
  private readonly wsServerUrl: string;
  private readonly providerKeyPrefix: string;
  private readonly network: string;
  private readonly _rpcSubscriptions: RpcSubscriptions<SolanaRpcSubscriptionsApi>;
  private readonly _polling: NetworkPollingConfig;

  constructor(
    private configService: ConfigService,
    @Inject(CONFIG_OPTIONS)
    private options: solkitSdkConfig.SolkitSdkConfig,
  ) {
    super(`Solana Kit SDK Rpc Server is not initialized.`);
    this.rpcServerUrl = options.rpcServerUrl || '';
    this.wsServerUrl = options.wsServerUrl || '';
    this.providerKeyPrefix = options.providerKeyPrefix || '';
    this.network = options.network;

    const resilience = resolveRpcResilience(options.resilience);
    const urls = [
      this.rpcServerUrl + this.apiKeyString(),
      ...(options.fallbackRpcServerUrls ?? []),
    ];
    const providers: RpcProvider<Rpc<SolanaRpcApi>>[] = urls.map((url, i) => ({
      name: `${providerLabel(i)} (${redactUrl(url)})`,
      client: createSolanaRpc(url),
    }));
    this._rpcServer = new RpcProviderPool(providers, resilience, {
      logger: this.logger,
      isRetryable: isRetryableSolanaError,
    });
    this._rpcSubscriptions = createSolanaRpcSubscriptions(
      this.wsServerUrl + this.apiKeyString(),
    );
    this._polling = resolveNetworkPolling(
      SOLANA_POLLING_DEFAULTS,
      options.polling,
    );

    this.logger.log(
      `Solana Kit SDK Rpc Server Type: ${this.network} - Providers: ${providers.map((p) => p.name).join(', ')}`,
    );
  }

  private apiKeyString() {
    return (
      (this.providerKeyPrefix || '') +
      (this.configService.get<string>('SOLKIT_RPC_API_KEY') || '')
    );
  }

  /** Log-safe name of the provider the next request will use. */
  get activeRpcProvider(): string {
    return this._rpcServer.active.name;
  }

  /** Block-time aware polling settings for the block streams. */
  get polling(): NetworkPollingConfig {
    return this._polling;
  }

  /** PubSub client for the primary WebSocket endpoint. */
  get rpcSubscriptions(): RpcSubscriptions<SolanaRpcSubscriptionsApi> {
    return this._rpcSubscriptions;
  }

  /**
   * Latest finalized block height.
   * @see https://www.solanakit.com/api/type-aliases/GetBlockHeightApi
   */
  getBlockNumber(): Promise<bigint> {
    return this._rpcServer.execute('getBlockHeight', (rpc, abortSignal) =>
      rpc.getBlockHeight({ commitment: 'finalized' }).send({ abortSignal }),
    );
  }

  /**
   * Latest finalized slot.
   * @see https://www.solanakit.com/api/type-aliases/GetSlotApi
   */
  getFinalizedSlot(): Promise<bigint> {
    return this._rpcServer.execute('getSlot', (rpc, abortSignal) =>
      rpc.getSlot({ commitment: 'finalized' }).send({ abortSignal }),
    );
  }

  /**
   * Finalized block metadata (no transactions); `null` for a skipped slot.
   * @see https://www.solanakit.com/api/type-aliases/GetBlockApi
   */
  getBlockSummary(slot: bigint): Promise<SolanaBlockSummary | null> {
    return this._rpcServer.execute('getBlock', async (rpc, abortSignal) => {
      try {
        const block = await rpc
          .getBlock(slot, {
            commitment: 'finalized',
            transactionDetails: 'none',
            rewards: false,
          })
          .send({ abortSignal });
        return block === null
          ? null
          : {
              slot,
              blockHeight: block.blockHeight,
              blockTime: block.blockTime,
              blockhash: String(block.blockhash),
            };
      } catch (error) {
        if (isSkippedSlot(error)) return null;
        throw error;
      }
    });
  }

  /** Latest finalized block metadata (no transactions). */
  async getFinalizedBlock(): Promise<SolanaBlockSummary | null> {
    return this.getBlockSummary(await this.getFinalizedSlot());
  }

  /**
   * Block at a slot, with transactions (`maxSupportedTransactionVersion: 0`).
   * @see https://www.solanakit.com/api/type-aliases/GetBlockApi
   */
  getBlockByNumber(blockNumber: string) {
    return this._rpcServer.execute('getBlock', (rpc, abortSignal) =>
      rpc
        .getBlock(BigInt(blockNumber), {
          maxSupportedTransactionVersion: 0,
        })
        .send({ abortSignal }),
    );
  }

  onModuleInit() {
    // Connections are made per request; failures fail over to fallbacks.
    this.connected();
    this.logger.log(
      `Solana Kit SDK Rpc Server Status: ${this._rpcServerStatus} - RPC Server URL: ${this.rpcServerUrl}`,
    );
  }

  onApplicationShutdown(_signal?: string) {
    this.disconnected();
    this.logger.log(`Closing Solana Kit SDK Rpc Server Connection: ${_signal}`);
  }
}
