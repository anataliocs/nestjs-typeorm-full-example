import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import {
  isRetryableSolanaError,
  SOLANA_POLLING_DEFAULTS,
  SolkitSdkService,
} from './solkit.sdk.service';
import { SolkitSdkConfig } from './solkitSdkConfig';
import { CONFIG_OPTIONS, ServerStatus } from '../sdk/sdk.common';
import {
  JsonRpcTestServer,
  startJsonRpcTestServer,
  unusedUrl,
} from '../sdk/__testutil__/json-rpc-test-server';

const BLOCKHASH = 'DNZVyTW8FJAcBNQXRBUPhzGuByAiCYjihqePxNg3BYWC';
const SKIPPED_SLOT = 380_000_005;

/** Minimal Solana node: finalized slot 380000010, height = slot - 20000000. */
const solanaNode =
  (slot = 380_000_010) =>
  (method: string, params: unknown[]) => {
    switch (method) {
      case 'getSlot':
        return slot;
      case 'getBlockHeight':
        return slot - 20_000_000;
      case 'getBlock': {
        const requested = params[0] as number;
        if (requested === SKIPPED_SLOT) {
          return {
            error: {
              code: -32007,
              message: `Slot ${requested} was skipped, or missing due to ledger jump to recent snapshot`,
            },
          };
        }
        if (requested > slot) {
          return {
            error: {
              code: -32004,
              message: `Block not available for slot ${requested}`,
            },
          };
        }
        return {
          blockHeight: requested - 20_000_000,
          blockTime: 1_767_225_600,
          blockhash: BLOCKHASH,
          parentSlot: requested - 1,
          previousBlockhash: BLOCKHASH,
        };
      }
      default:
        return { error: { code: -32601, message: 'Method not found' } };
    }
  };

describe('SolkitSdkService', () => {
  let servers: JsonRpcTestServer[];
  let warn: jest.SpiedFunction<Logger['warn']>;

  const node = async (handler = solanaNode()) => {
    const server = await startJsonRpcTestServer(handler);
    servers.push(server);
    return server;
  };

  const createService = async (config: Partial<SolkitSdkConfig>) => {
    const module = await Test.createTestingModule({
      providers: [
        SolkitSdkService,
        { provide: ConfigService, useValue: { get: jest.fn() } },
        {
          provide: CONFIG_OPTIONS,
          useValue: {
            network: 'Mainnet',
            rpcServerUrl: 'http://127.0.0.1:1/',
            wsServerUrl: 'ws://127.0.0.1:1/',
            providerKeyPrefix: '',
            ...config,
            resilience: {
              timeoutMs: 500,
              maxRetries: 1,
              backoffInitialMs: 1,
              backoffJitter: 0,
              ...config.resilience,
            },
          } as SolkitSdkConfig,
        },
      ],
    }).compile();
    return module.get(SolkitSdkService);
  };

  beforeEach(() => {
    servers = [];
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(async () => {
    await Promise.all(servers.map((s) => s.close()));
    jest.restoreAllMocks();
  });

  it('should read the finalized block height and slot', async () => {
    const primary = await node();
    const service = await createService({ rpcServerUrl: primary.url });

    await expect(service.getBlockNumber()).resolves.toBe(360_000_010n);
    await expect(service.getFinalizedSlot()).resolves.toBe(380_000_010n);
    // Kit omits `commitment: 'finalized'`: it is the RPC server default.
    expect(primary.requests.map((r) => [r.method, r.params])).toEqual([
      ['getBlockHeight', []],
      ['getSlot', []],
    ]);
  });

  it('getBlockSummary should fetch the block without transactions', async () => {
    const primary = await node();
    const service = await createService({ rpcServerUrl: primary.url });

    await expect(service.getBlockSummary(380_000_009n)).resolves.toEqual({
      slot: 380_000_009n,
      blockHeight: 360_000_009n,
      blockTime: 1_767_225_600n,
      blockhash: BLOCKHASH,
    });
    expect(primary.requests[0].params).toEqual([
      380_000_009,
      { transactionDetails: 'none', rewards: false },
    ]);
  });

  it('getFinalizedBlock should fetch the block at the finalized slot', async () => {
    const primary = await node();
    const service = await createService({ rpcServerUrl: primary.url });

    await expect(service.getFinalizedBlock()).resolves.toMatchObject({
      slot: 380_000_010n,
      blockHeight: 360_000_010n,
    });
  });

  it('should return null for a skipped slot without failing over', async () => {
    const primary = await node();
    const fallback = await node();
    const service = await createService({
      rpcServerUrl: primary.url,
      fallbackRpcServerUrls: [fallback.url],
    });

    await expect(service.getBlockSummary(BigInt(SKIPPED_SLOT))).resolves.toBe(
      null,
    );
    expect(fallback.requests).toHaveLength(0);
  });

  it('should pass "block not available" answers through without failing over', async () => {
    const primary = await node();
    const fallback = await node();
    const service = await createService({
      rpcServerUrl: primary.url,
      fallbackRpcServerUrls: [fallback.url],
    });

    await expect(service.getBlockSummary(390_000_000n)).rejects.toThrow(
      'Block not available for slot 390000000',
    );
    expect(fallback.requests).toHaveLength(0);
    expect(service.activeRpcProvider).toMatch(/^primary /);
  });

  it.each([
    ['down (HTTP 503)', 'down'],
    ['hanging', 'hang'],
  ] as const)(
    'should fail over when the primary is %s',
    async (_label, mode) => {
      const primary = await node(solanaNode(100));
      const fallback = await node(solanaNode(200));
      const service = await createService({
        rpcServerUrl: primary.url,
        fallbackRpcServerUrls: [fallback.url],
        resilience: { timeoutMs: 200 },
      });
      primary.setMode(mode);

      await expect(service.getFinalizedSlot()).resolves.toBe(200n);
      expect(service.activeRpcProvider).toMatch(/^fallback-1 /);
      expect(warn).toHaveBeenCalledWith(
        expect.stringMatching(/^RPC failover: primary .* failed getSlot/),
      );
    },
  );

  it('should fail over when the primary reports it is unhealthy', async () => {
    const primary = await node(() => ({
      error: { code: -32005, message: 'Node is behind by 1000 slots' },
    }));
    const fallback = await node(solanaNode(200));
    const service = await createService({
      rpcServerUrl: primary.url,
      fallbackRpcServerUrls: [fallback.url],
    });

    await expect(service.getFinalizedSlot()).resolves.toBe(200n);
  });

  it('should fail over when the primary is unreachable', async () => {
    const fallback = await node();
    const service = await createService({
      rpcServerUrl: await unusedUrl(),
      fallbackRpcServerUrls: [fallback.url],
    });

    await expect(service.getBlockNumber()).resolves.toBe(360_000_010n);
  });

  it('getBlockByNumber should fetch the full block by slot', async () => {
    const primary = await node();
    const service = await createService({ rpcServerUrl: primary.url });

    await expect(service.getBlockByNumber('380000009')).resolves.toMatchObject({
      blockHeight: 360_000_009n,
      blockhash: BLOCKHASH,
    });
    // No commitment given: kit applies its default, 'confirmed'.
    expect(primary.requests[0].params).toEqual([
      380_000_009,
      { commitment: 'confirmed', maxSupportedTransactionVersion: 0 },
    ]);
  });

  it('should create the PubSub client and manage the connection status', async () => {
    const service = await createService({});

    expect(typeof service.rpcSubscriptions.slotNotifications).toBe('function');
    service.onModuleInit();
    expect(service.rpcServerStatus).toBe(ServerStatus.Connected);
    service.onApplicationShutdown('SIGTERM');
    expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
  });

  it('should treat transport errors as retryable', () => {
    expect(isRetryableSolanaError(new Error('fetch failed'))).toBe(true);
  });

  it('should default to Solana block-time polling', async () => {
    const service = await createService({});

    expect(service.polling).toEqual(SOLANA_POLLING_DEFAULTS);
    expect(SOLANA_POLLING_DEFAULTS).toMatchObject({
      blockTimeMs: 400,
      minPollMs: 1_000,
    });
  });
});
