import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { networks } from 'bitcoinjs-lib';
import { CONFIG_OPTIONS, ServerStatus } from '../sdk/sdk.common';
import { RpcProviderPool, RpcUnavailableError } from '../sdk/rpc-provider-pool';
import {
  BITCOIN_POLLING_DEFAULTS,
  BitcoinSdkService,
  isRetryableBitcoinError,
} from './bitcoin.sdk.service';
import { BitcoinSdkConfig } from './bitcoinSdkConfig';
import {
  BitcoinRpcClient,
  BitcoinRpcError,
  RPC_INVALID_PARAMETER,
} from './bitcoin.rpc.client';
import {
  GENESIS_BLOCK_HEX,
  GENESIS_DATE_ISO,
  GENESIS_HASH,
  GENESIS_HEADER_HEX,
  GENESIS_NONCE,
  jsonRpcResponse,
  TAMPERED_GENESIS_BLOCK_HEX,
} from './__testutil__/bitcoin.testhelper';

const API_KEY = 'fakebitcoinapikey';

const defaultConfig: BitcoinSdkConfig = {
  rpcServerUrl: 'https://btc.example.com/',
  network: 'bitcoin',
  apiKey: API_KEY,
  // Single attempt: these tests exercise the SDK; failover is tested below.
  resilience: { maxRetries: 0 },
};

const createService = async (
  config: Partial<BitcoinSdkConfig> = {},
): Promise<BitcoinSdkService> => {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      BitcoinSdkService,
      { provide: CONFIG_OPTIONS, useValue: { ...defaultConfig, ...config } },
    ],
  }).compile();
  return module.get<BitcoinSdkService>(BitcoinSdkService);
};

const outOfRange = () =>
  new BitcoinRpcError(
    'Bitcoin RPC getblockhash error -8: Block height out of range',
    'getblockhash',
    RPC_INVALID_PARAMETER,
  );

describe('BitcoinSdkService', () => {
  let service: BitcoinSdkService;
  let logSpy: jest.SpiedFunction<Logger['log']>;
  let warnSpy: jest.SpiedFunction<Logger['warn']>;
  let getBlockCount: jest.SpiedFunction<BitcoinRpcClient['getBlockCount']>;
  let getBlockHash: jest.SpiedFunction<BitcoinRpcClient['getBlockHash']>;
  let getBlockHeaderHex: jest.SpiedFunction<
    BitcoinRpcClient['getBlockHeaderHex']
  >;
  let getBlockHex: jest.SpiedFunction<BitcoinRpcClient['getBlockHex']>;
  let getBlockchainInfo: jest.SpiedFunction<
    BitcoinRpcClient['getBlockchainInfo']
  >;

  beforeEach(async () => {
    logSpy = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    // Guard: no test in this suite should hit the network.
    jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('Unexpected network call'));

    getBlockCount = jest.spyOn(BitcoinRpcClient.prototype, 'getBlockCount');
    getBlockHash = jest.spyOn(BitcoinRpcClient.prototype, 'getBlockHash');
    getBlockHeaderHex = jest.spyOn(
      BitcoinRpcClient.prototype,
      'getBlockHeaderHex',
    );
    getBlockHex = jest.spyOn(BitcoinRpcClient.prototype, 'getBlockHex');
    getBlockchainInfo = jest.spyOn(
      BitcoinRpcClient.prototype,
      'getBlockchainInfo',
    );

    service = await createService();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  describe('configuration', () => {
    it.each([
      ['bitcoin', networks.bitcoin],
      ['testnet', networks.testnet],
      ['regtest', networks.regtest],
    ] as const)(
      'should map network %p to bitcoinjs-lib params',
      async (network, expected) => {
        const svc = await createService({ network });
        expect(svc.network).toBe(expected);
      },
    );

    it.each([undefined, ''])(
      'should default to bitcoin mainnet when network is %p',
      async (network) => {
        const svc = await createService({ network: network as never });
        expect(svc.network).toBe(networks.bitcoin);
      },
    );

    it('should reject unsupported networks', async () => {
      await expect(
        createService({ network: 'dogecoin' as never }),
      ).rejects.toThrow(
        'Unsupported Bitcoin network: dogecoin. Expected one of: bitcoin, testnet, regtest',
      );
    });

    it('should default to 6 finality confirmations', () => {
      expect(service.finalityConfirmations).toBe(6);
    });

    it.each([0, -1, 1.5, NaN])(
      'should reject finalityConfirmations=%p',
      async (finalityConfirmations) => {
        await expect(createService({ finalityConfirmations })).rejects.toThrow(
          'Bitcoin SDK finalityConfirmations must be a positive integer.',
        );
      },
    );

    it('should fail fast when the RPC url is not configured', async () => {
      await expect(
        createService({ rpcServerUrl: undefined, apiKey: undefined }),
      ).rejects.toThrow('Set BITCOIN_RPC_SERVER_URL');
    });
  });

  describe('getBlockNumber()', () => {
    it('should return the chain tip height', async () => {
      getBlockCount.mockResolvedValue(840000);
      await expect(service.getBlockNumber()).resolves.toBe(840000);
    });
  });

  describe('getFinalizedBlockNumber()', () => {
    it('should return the height with 6 confirmations', async () => {
      getBlockCount.mockResolvedValue(840000);
      // tip (840000) has 1 confirmation, 839995 has 6.
      await expect(service.getFinalizedBlockNumber()).resolves.toBe(839995);
    });

    it('should honour finalityConfirmations', async () => {
      getBlockCount.mockResolvedValue(840000);
      const svc = await createService({ finalityConfirmations: 1 });
      await expect(svc.getFinalizedBlockNumber()).resolves.toBe(840000);
    });

    it('should return genesis when the chain has exactly 6 blocks', async () => {
      getBlockCount.mockResolvedValue(5);
      await expect(service.getFinalizedBlockNumber()).resolves.toBe(0);
    });

    it('should return null when the chain is too short', async () => {
      getBlockCount.mockResolvedValue(4);
      await expect(service.getFinalizedBlockNumber()).resolves.toBeNull();
    });
  });

  describe('getBlockHeader()', () => {
    it('should decode the header with bitcoinjs-lib', async () => {
      getBlockHash.mockResolvedValue(GENESIS_HASH);
      getBlockHeaderHex.mockResolvedValue(GENESIS_HEADER_HEX);

      const result = await service.getBlockHeader(0);

      expect(getBlockHash).toHaveBeenCalledWith(0, expect.any(AbortSignal));
      expect(getBlockHeaderHex).toHaveBeenCalledWith(
        GENESIS_HASH,
        expect.any(AbortSignal),
      );
      expect(getBlockHex).not.toHaveBeenCalled();
      expect(result?.height).toBe(0);
      expect(result?.hash).toBe(GENESIS_HASH);
      expect(result?.block.getId()).toBe(GENESIS_HASH);
      expect(result?.block.getUTCDate().toISOString()).toBe(GENESIS_DATE_ISO);
      expect(result?.block.nonce).toBe(GENESIS_NONCE);
      expect(result?.block.transactions).toBeUndefined();
    });

    it('should accept an upper-case hash from the RPC node', async () => {
      getBlockHash.mockResolvedValue(GENESIS_HASH.toUpperCase());
      getBlockHeaderHex.mockResolvedValue(GENESIS_HEADER_HEX);

      const result = await service.getBlockHeader(0);
      expect(result?.hash).toBe(GENESIS_HASH);
    });

    it('should reject a header that does not hash to the requested block', async () => {
      const otherHash = '00'.repeat(32);
      getBlockHash.mockResolvedValue(otherHash);
      getBlockHeaderHex.mockResolvedValue(GENESIS_HEADER_HEX);

      await expect(service.getBlockHeader(1)).rejects.toThrow(
        `Bitcoin block hash mismatch: expected ${otherHash}, decoded ${GENESIS_HASH}.`,
      );
    });

    it('should return null when the height is above the tip', async () => {
      getBlockHash.mockRejectedValue(outOfRange());

      await expect(service.getBlockHeader(99999999)).resolves.toBeNull();
      expect(getBlockHeaderHex).not.toHaveBeenCalled();
    });
  });

  describe('getBlock()', () => {
    it('should decode the full block with transactions', async () => {
      getBlockHash.mockResolvedValue(GENESIS_HASH);
      getBlockHex.mockResolvedValue(GENESIS_BLOCK_HEX);

      const result = await service.getBlock(0);

      expect(getBlockHex).toHaveBeenCalledWith(
        GENESIS_HASH,
        expect.any(AbortSignal),
      );
      expect(result?.height).toBe(0);
      expect(result?.hash).toBe(GENESIS_HASH);
      expect(result?.block.transactions).toHaveLength(1);
      expect(result?.block.transactions?.[0].getId()).toBe(
        '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b',
      );
    });

    it('should reject a block whose transactions do not match the merkle root', async () => {
      getBlockHash.mockResolvedValue(GENESIS_HASH);
      getBlockHex.mockResolvedValue(TAMPERED_GENESIS_BLOCK_HEX);

      await expect(service.getBlock(0)).rejects.toThrow(
        `Bitcoin block ${GENESIS_HASH} transactions do not match the merkle root.`,
      );
    });

    it('should reject a block that does not hash to the requested block', async () => {
      getBlockHash.mockResolvedValue('ff'.repeat(32));
      getBlockHex.mockResolvedValue(GENESIS_BLOCK_HEX);

      await expect(service.getBlock(0)).rejects.toThrow(
        'Bitcoin block hash mismatch',
      );
    });

    it('should return null when the height is above the tip', async () => {
      getBlockHash.mockRejectedValue(outOfRange());

      await expect(service.getBlock(99999999)).resolves.toBeNull();
      expect(getBlockHex).not.toHaveBeenCalled();
    });

    it('should propagate other RPC errors', async () => {
      const err = new BitcoinRpcError('boom', 'getblockhash', -1);
      getBlockHash.mockRejectedValue(err);

      await expect(service.getBlock(1)).rejects.toBe(err);
    });

    it.each([-1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1])(
      'should reject invalid height %p without calling the RPC node',
      async (height) => {
        await expect(service.getBlock(height)).rejects.toThrow(RangeError);
        expect(getBlockHash).not.toHaveBeenCalled();
      },
    );
  });

  describe('getFinalizedBlock()', () => {
    it('should return the header of the block with 6 confirmations', async () => {
      getBlockCount.mockResolvedValue(5);
      getBlockHash.mockResolvedValue(GENESIS_HASH);
      getBlockHeaderHex.mockResolvedValue(GENESIS_HEADER_HEX);

      const result = await service.getFinalizedBlock();

      expect(getBlockHash).toHaveBeenCalledWith(0, expect.any(AbortSignal));
      expect(getBlockHex).not.toHaveBeenCalled();
      expect(result?.height).toBe(0);
      expect(result?.hash).toBe(GENESIS_HASH);
    });

    it('should return null when the chain is too short', async () => {
      getBlockCount.mockResolvedValue(2);

      await expect(service.getFinalizedBlock()).resolves.toBeNull();
      expect(getBlockHash).not.toHaveBeenCalled();
    });
  });

  describe('lifecycle', () => {
    it('should not be connected before onModuleInit', () => {
      expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
      expect(() => service.rpcServer).toThrow(
        'Bitcoin SDK Rpc Server is not initialized.',
      );
      expect(() => service.onApplicationBootstrap()).toThrow(
        'Bitcoin SDK Rpc Server is not initialized.',
      );
    });

    it('onModuleInit should connect when the RPC node is reachable', async () => {
      getBlockchainInfo.mockResolvedValue({
        chain: 'main',
        blocks: 840000,
        bestblockhash: GENESIS_HASH,
      });

      await service.onModuleInit();

      expect(service.rpcServerStatus).toBe(ServerStatus.Connected);
      expect(service.rpcServer).toBeInstanceOf(RpcProviderPool);
      expect(() => service.onApplicationBootstrap()).not.toThrow();
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('onModuleInit should log, without the API key, the RPC origin', async () => {
      getBlockchainInfo.mockResolvedValue({
        chain: 'main',
        blocks: 1,
        bestblockhash: GENESIS_HASH,
      });

      await service.onModuleInit();

      const logged = logSpy.mock.calls.map(([msg]) => String(msg)).join('\n');
      expect(logged).toContain('RPC Server: primary (https://btc.example.com)');
      expect(logged).not.toContain(API_KEY);
    });

    it.each([
      ['testnet', 'testnet4'],
      ['testnet', 'signet'],
      ['regtest', 'regtest'],
    ] as const)(
      'onModuleInit should accept network %p on chain %p',
      async (network, chain) => {
        getBlockchainInfo.mockResolvedValue({
          chain,
          blocks: 1,
          bestblockhash: GENESIS_HASH,
        });
        const svc = await createService({ network });

        await svc.onModuleInit();

        expect(svc.rpcServerStatus).toBe(ServerStatus.Connected);
        expect(warnSpy).not.toHaveBeenCalled();
      },
    );

    it('onModuleInit should warn when the RPC chain does not match the network', async () => {
      getBlockchainInfo.mockResolvedValue({
        chain: 'test',
        blocks: 1,
        bestblockhash: GENESIS_HASH,
      });

      await service.onModuleInit();

      expect(service.rpcServerStatus).toBe(ServerStatus.Connected);
      expect(warnSpy).toHaveBeenCalledWith(
        "Bitcoin SDK network 'bitcoin' does not match RPC Server chain 'test'.",
      );
    });

    it('onModuleInit should fail fast, without leaking the API key, when the RPC node is unreachable', async () => {
      getBlockchainInfo.mockRejectedValue(
        new BitcoinRpcError(
          'Bitcoin RPC getblockchaininfo request failed: fetch failed',
          'getblockchaininfo',
        ),
      );

      const err = (await service
        .onModuleInit()
        .catch((e: unknown) => e)) as Error;

      expect(err.message).toBe(
        'Bitcoin SDK failed to connect to RPC Server primary (https://btc.example.com): getblockchaininfo failed after 1 attempt(s): Bitcoin RPC getblockchaininfo request failed: fetch failed',
      );
      expect(err.message).not.toContain(API_KEY);
      expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
    });

    it('onApplicationShutdown should disconnect', async () => {
      getBlockchainInfo.mockResolvedValue({
        chain: 'main',
        blocks: 1,
        bestblockhash: GENESIS_HASH,
      });
      await service.onModuleInit();

      service.onApplicationShutdown('SIGTERM');

      expect(service.rpcServerStatus).toBe(ServerStatus.NotConnected);
    });
  });

  describe('failover (real RPC client)', () => {
    const PRIMARY = 'https://primary.example/';
    const FALLBACK = 'https://fallback.example/';

    type Node = (
      method: string,
      params: unknown[],
      signal: AbortSignal,
    ) => Promise<Response>;
    const ok = (result: unknown) =>
      Promise.resolve(jsonRpcResponse({ result, error: null }));
    const rpcError = (code: number, message: string) =>
      Promise.resolve(
        jsonRpcResponse({ result: null, error: { code, message } }, 500),
      );
    const refused = () => Promise.reject(new TypeError('fetch failed'));
    const hangs: Node = (_m, _p, signal) =>
      new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason as Error)),
      );
    /** Healthy node whose chain is the mainnet genesis block at every height. */
    const honest: Node = (method) => {
      switch (method) {
        case 'getblockcount':
          return ok(840000);
        case 'getblockhash':
          return ok(GENESIS_HASH);
        case 'getblockheader':
          return ok(GENESIS_HEADER_HEX);
        default:
          return ok(GENESIS_BLOCK_HEX);
      }
    };

    let nodes: Record<string, Node>;
    let calls: string[];

    beforeEach(() => {
      calls = [];
      nodes = { [PRIMARY]: honest, [FALLBACK]: honest };
      jest.spyOn(global, 'fetch').mockImplementation((input, init) => {
        const url = input instanceof Request ? input.url : input.toString();
        const { method, params } = JSON.parse(init?.body as string) as {
          method: string;
          params: unknown[];
        };
        calls.push(`${url === PRIMARY ? 'primary' : 'fallback'}:${method}`);
        return nodes[url](method, params, init?.signal as AbortSignal);
      });
    });

    const createPooledService = (
      resilience: BitcoinSdkConfig['resilience'] = {},
    ) =>
      createService({
        rpcServerUrl: PRIMARY,
        apiKey: undefined,
        fallbackRpcServerUrls: [FALLBACK],
        resilience: {
          maxRetries: 3,
          timeoutMs: 50,
          backoffInitialMs: 1,
          backoffJitter: 0,
          ...resilience,
        },
      });

    it('should fail over to the fallback when the primary is down', async () => {
      nodes[PRIMARY] = refused;
      const svc = await createPooledService();

      await expect(svc.getBlockNumber()).resolves.toBe(840000);
      expect(calls).toEqual([
        'primary:getblockcount',
        'fallback:getblockcount',
      ]);
      expect(svc.activeRpcProvider).toBe(
        'fallback-1 (https://fallback.example)',
      );
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining(
          'RPC failover: primary (https://primary.example) failed getblockcount',
        ),
      );
    });

    it('should time out a hanging primary and fail over', async () => {
      nodes[PRIMARY] = hangs;
      const svc = await createPooledService({ timeoutMs: 50 });

      await expect(svc.getBlockNumber()).resolves.toBe(840000);
      expect(calls).toEqual([
        'primary:getblockcount',
        'fallback:getblockcount',
      ]);
    });

    it('should fail over when a provider serves a block that fails verification', async () => {
      // Lying node: claims a different hash for the genesis header.
      nodes[PRIMARY] = (method) =>
        method === 'getblockhash'
          ? ok('11'.repeat(32))
          : honest(method, [], null!);
      const svc = await createPooledService();

      const header = await svc.getBlockHeader(0);

      expect(header?.hash).toBe(GENESIS_HASH);
      expect(calls).toEqual([
        'primary:getblockhash',
        'primary:getblockheader',
        'fallback:getblockhash',
        'fallback:getblockheader',
      ]);
    });

    it('should not fail over on node answers such as "height out of range"', async () => {
      nodes[PRIMARY] = (method) =>
        method === 'getblockhash'
          ? rpcError(-8, 'Block height out of range')
          : honest(method, [], null!);
      const svc = await createPooledService();

      await expect(svc.getBlock(99999999)).resolves.toBeNull();
      expect(calls).toEqual(['primary:getblockhash']);
      expect(svc.activeRpcProvider).toBe('primary (https://primary.example)');
    });

    it('should report RpcUnavailableError when every provider keeps failing', async () => {
      nodes[PRIMARY] = refused;
      nodes[FALLBACK] = refused;
      const svc = await createPooledService({ maxRetries: 3 });

      const err = (await svc
        .getBlockNumber()
        .catch((e: unknown) => e)) as Error;

      expect(err).toBeInstanceOf(RpcUnavailableError);
      expect(err.message).toBe(
        'getblockcount failed after 4 attempt(s): Bitcoin RPC getblockcount request failed: fetch failed',
      );
      expect(calls).toHaveLength(4);
    });

    it('should reject an invalid fallback URL', async () => {
      await expect(
        createService({ fallbackRpcServerUrls: ['not a url'] }),
      ).rejects.toThrow(
        'Bitcoin RPC fallback URL #1 is invalid. Check BITCOIN_RPC_FALLBACK_URLS.',
      );
    });
  });

  describe('isRetryableBitcoinError()', () => {
    it.each([
      [
        'transport error',
        new BitcoinRpcError('fetch failed', 'getblockcount'),
        true,
      ],
      ['HTTP error', new BitcoinRpcError('HTTP 503', 'getblockcount'), true],
      ['verification failure', new Error('Bitcoin block hash mismatch'), true],
      [
        'warming up (-28)',
        new BitcoinRpcError('Loading', 'getblockcount', -28),
        true,
      ],
      [
        'out of range (-8)',
        new BitcoinRpcError('out of range', 'getblockhash', -8),
        false,
      ],
      ['invalid height', new RangeError('negative'), false],
    ] as const)('%s -> %p', (_label, error, expected) => {
      expect(isRetryableBitcoinError(error)).toBe(expected);
    });
  });

  describe('polling', () => {
    it('should default to Bitcoin block-time polling', () => {
      expect(service.polling).toEqual(BITCOIN_POLLING_DEFAULTS);
      expect(BITCOIN_POLLING_DEFAULTS).toMatchObject({
        blockTimeMs: 600_000,
        minPollMs: 5_000,
        maxPollMs: 30_000,
      });
    });

    it('should apply overrides', async () => {
      const svc = await createService({
        polling: { blockTimeMs: 15_000, maxPollMs: 15_000 },
      });
      expect(svc.polling).toMatchObject({
        blockTimeMs: 15_000,
        maxPollMs: 15_000,
      });
    });

    it('should reject invalid polling settings', async () => {
      await expect(
        createService({ polling: { minPollMs: 60_000, maxPollMs: 1_000 } }),
      ).rejects.toThrow('Block polling minPollMs must be <= maxPollMs.');
    });
  });
});
