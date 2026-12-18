import { firstValueFrom, Observable, Subscription } from 'rxjs';
import { Logger } from '@nestjs/common';
import { UnixTimestamp } from '@solana/kit';
import { Test, TestingModule } from '@nestjs/testing';
import { SolkitService } from './solkit.service';
import { SolkitSdkService } from '../solkitsdk/solkit.sdk.service';
import { ConfigService } from '@nestjs/config';
import { SolkitSdkConfig } from '../solkitsdk/solkitSdkConfig';
import { CONFIG_OPTIONS } from '../sdk/sdk.common';

describe('SolkitService', () => {
  let service: SolkitService;
  let solkitSdkService: SolkitSdkService;
  let configService: ConfigService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SolkitService,
        SolkitSdkService,
        {
          provide: CONFIG_OPTIONS,
          useValue: {
            rpcServerUrl: 'https://devnet.helius-rpc.com',
            wsServerUrl: 'wss://devnet.helius-rpc.com/',
            providerKeyPrefix: '?api-key=',
            network: 'Devnet',
          } as SolkitSdkConfig,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'SOLKIT_RPC_SERVER_URL')
                return 'https://mainnet.helius-rpc.com';
              if (key === 'SOLKIT_WS_SERVER_URL')
                return 'wss://devnet.helius-rpc.com/';
              if (key === 'SOLKIT_RPC_PROVIDER_KEY_PREFIX') return '?api-key=';
              return null;
            }),
          },
        },
      ],
    }).compile();

    service = module.get<SolkitService>(SolkitService);
    solkitSdkService = module.get<SolkitSdkService>(SolkitSdkService);
    configService = module.get<ConfigService>(ConfigService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
    expect(solkitSdkService).toBeDefined();
    expect(configService).toBeDefined();
  });

  describe('REST', () => {
    it('blockNumberForApi should emit the finalized block height as a string', async () => {
      jest
        .spyOn(solkitSdkService, 'getBlockNumber')
        .mockResolvedValue(360_000_010n);

      await expect(
        firstValueFrom(service.blockNumberForApi()),
      ).resolves.toEqual({ blockNumber: '360000010' });
    });

    it('finalizedBlockForApi should map the finalized block', async () => {
      jest.spyOn(solkitSdkService, 'getFinalizedBlock').mockResolvedValue({
        slot: 380_000_010n,
        blockHeight: 360_000_010n,
        blockTime: 1_767_225_600n as UnixTimestamp,
        blockhash: 'DNZVyTW8FJAcBNQXRBUPhzGuByAiCYjihqePxNg3BYWC',
      });

      await expect(
        firstValueFrom(service.finalizedBlockForApi()),
      ).resolves.toEqual({
        blockNumber: '360000010',
        date: '2026-01-01T00:00:00.000Z',
        hash: 'DNZVyTW8FJAcBNQXRBUPhzGuByAiCYjihqePxNg3BYWC',
      });
    });

    it('finalizedBlockForApi should throw NotFound when there is no block', async () => {
      jest.spyOn(solkitSdkService, 'getFinalizedBlock').mockResolvedValue(null);

      await expect(
        firstValueFrom(service.finalizedBlockForApi()),
      ).rejects.toThrow('Latest finalized block not found.');
    });
  });

  describe('GraphQL', () => {
    it('getBlockByNumberForGraphQL should map the block', async () => {
      jest.spyOn(solkitSdkService, 'getBlockByNumber').mockResolvedValue({
        blockHeight: 361_000_000n,
        blockTime: 1_767_225_600n,
        blockhash: 'DNZV',
        transactions: [{}, {}, {}],
      } as never);

      await expect(
        firstValueFrom(service.getBlockByNumberForGraphQL('380000000')),
      ).resolves.toEqual({
        blockNumber: '361000000',
        creationDate: '2026-01-01T00:00:00.000Z',
        hash: 'DNZV',
        transactionCount: 3,
      });
    });

    it('getBlockByNumberForGraphQL should throw NotFound for a missing block', async () => {
      jest.spyOn(solkitSdkService, 'getBlockByNumber').mockResolvedValue(null);

      await expect(
        firstValueFrom(service.getBlockByNumberForGraphQL('1')),
      ).rejects.toThrow('Solana block not found for blockNumber=1');
    });

    it('serverStatusForApi should return the SDK status', () => {
      jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      jest
        .spyOn(solkitSdkService, 'rpcServerStatus', 'get')
        .mockReturnValue('Connected');

      expect(service.serverStatusForApi()).toBe('Connected');
    });
  });

  describe('block streams', () => {
    let subscriptions: Subscription[];
    let errorSpy: jest.SpiedFunction<Logger['error']>;

    beforeEach(() => {
      jest.useFakeTimers();
      subscriptions = [];
      jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      subscriptions.forEach((s) => s.unsubscribe());
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    const collect = <T>(source: Observable<T>): T[] => {
      const values: T[] = [];
      subscriptions.push(source.subscribe((v) => values.push(v)));
      return values;
    };

    it('newBlocksStream should emit every block height in order', async () => {
      jest
        .spyOn(solkitSdkService, 'getBlockNumber')
        .mockResolvedValueOnce(360_000_000n)
        .mockResolvedValue(360_000_002n);

      const values = collect(service.newBlocksStream());
      // 400ms slots, polled every second.
      await jest.advanceTimersByTimeAsync(1_000);

      expect(values).toEqual([
        { height: 360_000_000, block: { blockNumber: '360000000' } },
        { height: 360_000_001, block: { blockNumber: '360000001' } },
        { height: 360_000_002, block: { blockNumber: '360000002' } },
      ]);
    });

    it('finalizedBlocksStream should index every slot in order and pass over skipped slots', async () => {
      jest
        .spyOn(solkitSdkService, 'getFinalizedSlot')
        .mockResolvedValueOnce(380_000_000n)
        .mockResolvedValue(380_000_003n);
      const summary = jest
        .spyOn(solkitSdkService, 'getBlockSummary')
        .mockImplementation((slot) =>
          Promise.resolve(
            slot === 380_000_002n
              ? null // skipped slot
              : {
                  slot,
                  blockHeight: slot - 20_000_000n,
                  blockTime: 1_767_225_600n as UnixTimestamp,
                  blockhash: `hash-${slot}`,
                },
          ),
        );

      const values = collect(service.finalizedBlocksStream());
      await jest.advanceTimersByTimeAsync(1_000);

      expect(summary.mock.calls.map(([slot]) => slot)).toEqual([
        380_000_000n,
        380_000_001n,
        380_000_002n,
        380_000_003n,
      ]);
      expect(values.map((v) => [v.height, v.block.blockNumber])).toEqual([
        [380_000_000, '360000000'],
        [380_000_001, '360000001'],
        [380_000_003, '360000003'],
      ]);
    });

    it('should keep streaming after a failed RPC poll', async () => {
      jest
        .spyOn(solkitSdkService, 'getBlockNumber')
        .mockResolvedValueOnce(360_000_000n)
        .mockRejectedValueOnce(new Error('all providers down'))
        .mockResolvedValue(360_000_001n);

      const values = collect(service.newBlocksStream());
      await jest.advanceTimersByTimeAsync(10_000);

      expect(values.map((v) => v.height)).toEqual([360_000_000, 360_000_001]);
      expect(errorSpy).toHaveBeenCalledWith(
        '[solkit:blocks] head poll failed: all providers down',
      );
    });
  });
});
