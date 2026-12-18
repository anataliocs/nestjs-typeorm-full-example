import { Inject, Injectable, Logger } from '@nestjs/common';
import * as ethersSdkConfig from './ethersSdkConfig';
import { CONFIG_OPTIONS, SdkService, SdkServiceBase } from '../sdk/sdk.common';
import { Block, ethers, FetchRequest, JsonRpcProvider, Network } from 'ethers';
import {
  errorMessage,
  RpcProvider,
  RpcProviderPool,
} from '../sdk/rpc-provider-pool';
import {
  providerLabel,
  redactUrl,
  resolveRpcResilience,
} from '../sdk/rpc-resilience';
import {
  NetworkPollingConfig,
  resolveNetworkPolling,
} from '../sdk/block-polling';

export type BlockOrNull = Block | null;

/** A block every 12s slot; finality advances once per 32-slot epoch (6.4 min). */
export const ETHEREUM_POLLING_DEFAULTS: NetworkPollingConfig = {
  blockTimeMs: 12_000,
  finalizedBlockTimeMs: 32 * 12_000,
  minPollMs: 2_000,
  maxPollMs: 12_000,
  maxCatchUpBlocks: 64,
  maxBlockFailures: 3,
};

/**
 * One JSON-RPC endpoint. The provider is bound to a static network once the
 * chain id is known, so a dead node fails fast (and fails over) instead of
 * ethers retrying network detection forever.
 */
export class EthersRpcEndpoint {
  private _provider?: JsonRpcProvider;

  constructor(
    readonly url: string,
    private readonly timeoutMs: number,
  ) {}

  /** `eth_chainId` with a single HTTP request. */
  async fetchChainId(signal?: AbortSignal): Promise<bigint> {
    const request = this.fetchRequest();
    request.body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: 'eth_chainId',
      params: [],
    });
    request.setHeader('content-type', 'application/json');
    signal?.addEventListener('abort', () => request.cancel(), { once: true });

    const response = await request.send();
    response.assertOk();
    const body = response.bodyJson as {
      result?: string;
      error?: { message: string };
    };
    if (body.error || body.result === undefined) {
      throw new Error(
        `eth_chainId failed: ${body.error?.message ?? 'no result'}`,
      );
    }
    return BigInt(body.result);
  }

  /** Create the provider for a known network. */
  bind(network: Network): void {
    this._provider?.destroy();
    this._provider = new JsonRpcProvider(this.fetchRequest(), network, {
      staticNetwork: network,
    });
  }

  get provider(): JsonRpcProvider {
    if (!this._provider) {
      throw new Error('Ethers RPC endpoint is not initialized.');
    }
    return this._provider;
  }

  destroy(): void {
    this._provider?.destroy();
  }

  private fetchRequest(): FetchRequest {
    const request = new FetchRequest(this.url);
    request.timeout = this.timeoutMs;
    return request;
  }
}

@Injectable()
export class EthersSdkService
  extends SdkServiceBase<RpcProviderPool<EthersRpcEndpoint>>
  implements SdkService
{
  private readonly logger: Logger = new Logger(EthersSdkService.name);

  private readonly _rpcServerUrl: string;
  private readonly _timeoutMs: number;
  private readonly _polling: NetworkPollingConfig;
  private network: string | ethers.Network;

  constructor(
    @Inject(CONFIG_OPTIONS)
    private options: ethersSdkConfig.EthersSdkConfig,
  ) {
    super(`Ethers SDK Rpc Server is not initialized.`);
    this._rpcServerUrl = options.rpcServerUrl;
    this.network = options.network;

    const resilience = resolveRpcResilience(options.resilience);
    this._timeoutMs = resilience.timeoutMs;
    // https://docs.ethers.org/v6/api/providers/jsonrpc/#JsonRpcProvider
    const urls = [
      (options.rpcServerUrl || '') + (options.apiKey || ''),
      ...(options.fallbackRpcServerUrls ?? []),
    ];
    const providers: RpcProvider<EthersRpcEndpoint>[] = urls.map((url, i) => ({
      name: `${providerLabel(i)} (${redactUrl(url)})`,
      client: new EthersRpcEndpoint(url, resilience.timeoutMs),
    }));
    this._rpcServer = new RpcProviderPool(providers, resilience, {
      logger: this.logger,
    });
    this._polling = resolveNetworkPolling(
      ETHEREUM_POLLING_DEFAULTS,
      options.polling,
    );

    this.logger.log(
      `Ethers SDK Rpc Server Type: ${this.network} - Providers: ${providers.map((p) => p.name).join(', ')}`,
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

  /**
   * Latest block number.
   * @see https://docs.ethers.org/v6/api/providers/#Provider-getBlockNumber
   */
  getBlockNumber(): Promise<number> {
    return this._rpcServer.execute('eth_blockNumber', (endpoint) =>
      endpoint.provider.getBlockNumber(),
    );
  }

  /**
   * Latest finalized block.
   * @see https://docs.ethers.org/v6/api/providers/#Provider-getBlock
   */
  getFinalizedBlock(): Promise<BlockOrNull> {
    return this._rpcServer.execute('getBlock(finalized)', (endpoint) =>
      endpoint.provider.getBlock('finalized'),
    );
  }

  /**
   * Block by number, hash or tag.
   * @see https://docs.ethers.org/v6/api/providers/#Provider-getBlock
   */
  getBlock(blockHashOrBlockTag: ethers.BlockTag): Promise<BlockOrNull> {
    return this._rpcServer.execute(
      `getBlock(${String(blockHashOrBlockTag)})`,
      (endpoint) => endpoint.provider.getBlock(blockHashOrBlockTag),
    );
  }

  /** Detect the chain id (with failover), bind providers to it, drop wrong-chain fallbacks. */
  async onModuleInit() {
    let chainId: bigint;
    try {
      chainId = await this._rpcServer.execute(
        'eth_chainId',
        (endpoint, signal) => endpoint.fetchChainId(signal),
      );
    } catch (err) {
      throw new Error(
        `Ethers SDK failed to connect to RPC Server ${this._rpcServer.all.map((p) => p.name).join(', ')}: ${errorMessage(err)}`,
        { cause: err },
      );
    }
    const network = Network.from(chainId);

    await Promise.all(
      this._rpcServer.all.map(async (provider) => {
        try {
          const id = await provider.client.fetchChainId(
            AbortSignal.timeout(this._timeoutMs),
          );
          if (id !== chainId) {
            this.logger.error(
              `Removing ${provider.name}: chain id ${id} does not match ${chainId}`,
            );
            this._rpcServer.remove(provider);
          }
        } catch (err) {
          this.logger.warn(
            `${provider.name} is unreachable (${errorMessage(err)}); kept as a fallback`,
          );
        }
      }),
    );
    for (const provider of this._rpcServer.all) provider.client.bind(network);

    this.network = network;
    this.connected();
    this.logger.log(
      `Ethers SDK Rpc Server Status: ${this._rpcServerStatus} - RPC Server URL: ${this._rpcServerUrl} - Chain id: ${chainId}`,
    );
  }

  onApplicationShutdown(_signal?: string) {
    for (const provider of this._rpcServer.all) provider.client.destroy();
    this.disconnected();
    this.logger.log(`Closing Ethers SDK Rpc Server Connection: ${_signal}`);
  }
}
