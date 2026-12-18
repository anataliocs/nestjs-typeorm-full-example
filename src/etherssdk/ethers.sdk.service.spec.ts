import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  ETHEREUM_POLLING_DEFAULTS,
  EthersSdkService,
} from './ethers.sdk.service';
import { EthersSdkConfig } from './ethersSdkConfig';
import { CONFIG_OPTIONS, ServerStatus } from '../sdk/sdk.common';
import {
  JsonRpcTestServer,
  startJsonRpcTestServer,
  unusedUrl,
} from '../sdk/__testutil__/json-rpc-test-server';

const HASH = `0x${'ab'.repeat(32)}`;

/** Minimal EVM node: chain id 31337, head 24000000. */
const evmNode =
  (chainId = '0x7a69', head = 24_000_000) =>
  (method: string, params: unknown[]) => {
    switch (method) {
      case 'eth_chainId':
        return chainId;
      case 'eth_blockNumber':
        return `0x${head.toString(16)}`;
      case 'eth_getBlockByNumber': {
        const tag = params[0] as string;
        const number = tag === 'finalized' ? head - 64 : Number(tag);
        return {
          number: `0x${number.toString(16)}`,
          hash: HASH,
          parentHash: HASH,
          timestamp: '0x67000000',
          nonce: '0x0000000000000000',
          difficulty: '0x0',
          gasLimit: '0x1c9c380',
          gasUsed: '0x0',
          miner: '0x4838b106fce9647bdf1e7877bf73ce8b0bad5f97',
          extraData: '0x',
          baseFeePerGas: '0x3b9aca00',
          transactions: [],
        };
      }
      default:
        return { error: { code: -32601, message: 'Method not found' } };
    }
  };

describe('EthersSdkService', () => {
  let servers: JsonRpcTestServer[];
  let warn: jest.SpiedFunction<Logger['warn']>;
  let error: jest.SpiedFunction<Logger['error']>;
  let services: EthersSdkService[];

  const node = async (handler = evmNode()) => {
    const server = await startJsonRpcTestServer(handler);
    servers.push(server);
    return server;
  };

  const createService = async (config: Partial<EthersSdkConfig>) => {
    const module = await Test.createTestingModule({
      providers: [
        EthersSdkService,
        { provide: ConfigService, useValue: { get: jest.fn() } },
        {
          provide: CONFIG_OPTIONS,
          useValue: {
            network: 'Mainnet',
            rpcServerUrl: 'http://127.0.0.1:1/',
            ...config,
            resilience: {
              timeoutMs: 500,
              maxRetries: 1,
              backoffInitialMs: 1,
              backoffJitter: 0,
              ...config.resilience,
            },
          } as EthersSdkConfig,
        },
      ],
    }).compile();
    const service = module.get(EthersSdkService);
    services.push(service);
    return service;
  };

  beforeEach(() => {
    servers = [];
    services = [];
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    error = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
  });

  afterEach(async () => {
    services.forEach((s) => s.onApplicationShutdown('test'));
    await Promise.all(servers.map((s) => s.close()));
    jest.restoreAllMocks();
  });

  it('should detect the chain id, bind providers and serve requests', async () => {
    const primary = await node();
    const service = await createService({ rpcServerUrl: primary.url });

    await service.onModuleInit();

    expect(service.rpcServerStatus).toBe(ServerStatus.Connected);
    await expect(service.getBlockNumber()).resolves.toBe(24_000_000);
    await expect(service.getFinalizedBlock()).resolves.toMatchObject({
      number: 23_999_936,
      hash: HASH,
    });
    await expect(service.getBlock(23_999_999)).resolves.toMatchObject({
      number: 23_999_999,
    });
  });

  it('should append the API key to the primary URL', async () => {
    const primary = await node();
    const service = await createService({
      rpcServerUrl: primary.url,
      apiKey: 'v3/key',
    });

    expect(service.activeRpcProvider).toBe(
      `primary (${primary.url.slice(0, -1)})`,
    );
  });

  it('should connect through a fallback when the primary is down at startup', async () => {
    const fallback = await node();
    const service = await createService({
      rpcServerUrl: await unusedUrl(),
      fallbackRpcServerUrls: [fallback.url],
    });

    await service.onModuleInit();

    expect(service.rpcServerStatus).toBe(ServerStatus.Connected);
    await expect(service.getBlockNumber()).resolves.toBe(24_000_000);
    expect(service.activeRpcProvider).toMatch(/^fallback-1 /);
  });

  it('should fail over at runtime when the primary goes down', async () => {
    const primary = await node(evmNode('0x7a69', 100));
    const fallback = await node(evmNode('0x7a69', 101));
    const service = await createService({
      rpcServerUrl: primary.url,
      fallbackRpcServerUrls: [fallback.url],
    });
    await service.onModuleInit();
    await expect(service.getBlockNumber()).resolves.toBe(100);

    primary.setMode('down');
    // ethers caches identical requests for 250ms (cacheTimeout).
    await new Promise((resolve) => setTimeout(resolve, 300));

    await expect(service.getBlockNumber()).resolves.toBe(101);
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/^RPC failover: primary .* failed eth_blockNumber/),
    );
  });

  it('should time out a hanging primary and fail over', async () => {
    const primary = await node(evmNode('0x7a69', 100));
    const fallback = await node(evmNode('0x7a69', 101));
    const service = await createService({
      rpcServerUrl: primary.url,
      fallbackRpcServerUrls: [fallback.url],
      resilience: { timeoutMs: 200 },
    });
    await service.onModuleInit();

    primary.setMode('hang');
    const started = Date.now();

    await expect(service.getBlockNumber()).resolves.toBe(101);
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('eth_blockNumber timed out after 200ms'),
    );
  });

  it('should remove a fallback that serves a different chain', async () => {
    const primary = await node(evmNode('0x1'));
    const wrongChain = await node(evmNode('0xaa36a7')); // sepolia
    const service = await createService({
      rpcServerUrl: primary.url,
      fallbackRpcServerUrls: [wrongChain.url],
    });

    await service.onModuleInit();
    primary.setMode('down');

    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(
        /^Removing fallback-1 .*: chain id 11155111 does not match 1$/,
      ),
    );
    // No fallback left: the request fails instead of reading another chain.
    await expect(service.getBlockNumber()).rejects.toThrow(
      'eth_blockNumber failed after 2 attempt(s)',
    );
    expect(wrongChain.requests.map((r) => r.method)).toEqual(['eth_chainId']);
  });

  it('should fail fast at startup when no provider is reachable', async () => {
    const service = await createService({
      rpcServerUrl: await unusedUrl(),
      fallbackRpcServerUrls: [await unusedUrl()],
    });

    await expect(service.onModuleInit()).rejects.toThrow(
      /^Ethers SDK failed to connect to RPC Server primary .*, fallback-1 .*: eth_chainId failed after 2 attempt\(s\)/,
    );
    expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
  });

  it('should not start the ethers network detection retry loop', async () => {
    const consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {});
    const primary = await node();
    const service = await createService({
      rpcServerUrl: primary.url,
      fallbackRpcServerUrls: [await unusedUrl()],
    });
    await service.onModuleInit();

    await new Promise((resolve) => setTimeout(resolve, 1_200));

    expect(consoleLog).not.toHaveBeenCalledWith(
      expect.stringContaining('failed to detect network'),
    );
  });

  it('should report JSON-RPC errors from eth_chainId', async () => {
    const primary = await node(() => ({
      error: { code: -32000, message: 'rate limited' },
    }));
    const service = await createService({
      rpcServerUrl: primary.url,
      resilience: { maxRetries: 0 },
    });

    await expect(service.onModuleInit()).rejects.toThrow(
      'eth_chainId failed: rate limited',
    );
  });

  it('should not send requests before the chain id is known', async () => {
    const primary = await node();
    const service = await createService({
      rpcServerUrl: primary.url,
      resilience: { maxRetries: 0 },
    });

    await expect(service.getBlockNumber()).rejects.toThrow(
      'Ethers RPC endpoint is not initialized.',
    );
    expect(primary.requests).toHaveLength(0);
  });

  it('onApplicationShutdown should disconnect', async () => {
    const primary = await node();
    const service = await createService({ rpcServerUrl: primary.url });
    await service.onModuleInit();

    service.onApplicationShutdown('SIGTERM');

    expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
  });

  it('should default to Ethereum block-time polling', async () => {
    const service = await createService({});

    expect(service.polling).toEqual(ETHEREUM_POLLING_DEFAULTS);
    expect(ETHEREUM_POLLING_DEFAULTS).toMatchObject({
      blockTimeMs: 12_000,
      finalizedBlockTimeMs: 384_000,
    });
  });
});
