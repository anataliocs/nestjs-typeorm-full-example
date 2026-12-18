import { Test, TestingModule } from '@nestjs/testing';
import { EthersService } from './ethers.service';
import { EthersSdkService } from '../etherssdk/ethers.sdk.service';
import { ConfigService } from '@nestjs/config';
import { EthersSdkConfig } from '../etherssdk/ethersSdkConfig';
import { firstValueFrom, Observable, Subscription } from 'rxjs';
import { Logger } from '@nestjs/common';
import { BlockNumber } from './dto/block-number';
import {
  mockBlock,
  mockFinalizedBlock,
} from './__testutil__/ethers.testhelper';
import { CONFIG_OPTIONS } from '../sdk/sdk.common';

describe('EthersService', () => {
  let service: EthersService;
  let ethersSdkService: EthersSdkService;
  let configService: ConfigService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EthersService,
        EthersSdkService,
        {
          provide: CONFIG_OPTIONS,
          useValue: {
            rpcServerUrl: 'https://mainnet.infura.io/v3/', // note trailing slash
            network: 'mainnet',
            apiKey: 'fake0e041bf23121eef2131f2321abf',
          } as EthersSdkConfig,
        },
        {
          provide: ConfigService,
          useValue: {
            get: jest.fn((key: string) => {
              if (key === 'ETHERS_RPC_SERVER_URL')
                return 'https://mainnet.infura.io/v3/';
              if (key === 'ETHERS_RPC_API_KEY')
                return 'fake0e041bf23121eef2131f2321abf';
            }),
          },
        },
      ],
    }).compile();

    service = module.get<EthersService>(EthersService);
    ethersSdkService = module.get<EthersSdkService>(EthersSdkService);
    configService = module.get<ConfigService>(ConfigService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
    expect(ethersSdkService).toBeDefined();
    expect(configService).toBeDefined();
  });

  it('serverStatus() response should be defined', () => {
    const ethersSdkMock = jest
      .spyOn(ethersSdkService, 'rpcServerStatus', 'get')
      .mockReturnValue('Connected');

    const status: string = service.serverStatusForApi();
    expect(status).toBeDefined();
    expect(ethersSdkMock).toHaveBeenCalledTimes(1);
    expect(status).toBe('Connected');
  });

  it('blockNumber() response should be defined', async () => {
    const ethersSdkMock = jest
      .spyOn(ethersSdkService, 'getBlockNumber')
      .mockReturnValue(Promise.resolve(123456789));

    const blockNumber: BlockNumber = await firstValueFrom(
      service.blockNumberForApi(),
    );
    expect(blockNumber).toBeDefined();
    expect(ethersSdkMock).toHaveBeenCalledTimes(1);
    expect(blockNumber).toHaveProperty('blockNumber', 123456789);
  });

  describe('finalizedBlockForApi() response should be defined', () => {
    it('should emit FinalizedBlock DTO when SDK returns a block', async () => {
      const ethersSdkMock = jest
        .spyOn(ethersSdkService, 'getFinalizedBlock')
        .mockResolvedValue(mockFinalizedBlock as never);

      const block = await firstValueFrom(service.finalizedBlockForApi());
      expect(ethersSdkMock).toHaveBeenCalledTimes(1);
      expect(block).toEqual({
        blockNumber: 24198546,
        date: '2025-12-31T23:59:59Z',
        hash: '0x79834bd5e82e7fe3547bfb7721e3d3c3cf44718b26d724c5def08c23b8ab9f6a',
      });
    });

    it('should emit an empty object when SDK returns null', async () => {
      const ethersSdkMock = jest
        .spyOn(ethersSdkService, 'getFinalizedBlock')
        .mockResolvedValue(null as never);

      const dto = await firstValueFrom(service.finalizedBlockForApi());
      expect(ethersSdkMock).toHaveBeenCalledTimes(1);
      expect(dto).toEqual({});
    });
  });

  describe('getBlockByNumberForGraphQL()', () => {
    it('should emit mapped Block model when SDK returns a block', async () => {
      const ethersSdkMock = jest
        .spyOn(ethersSdkService, 'getBlock')
        .mockResolvedValue(mockBlock as never);

      const model = await firstValueFrom(
        service.getBlockByNumberForGraphQL(24198547),
      );
      expect(ethersSdkMock).toHaveBeenCalledWith(24198547);
      expect(model).toEqual({
        creationDate: '2026-01-01T00:00:00Z',
        blockNumber: 24198547,
        hash: '0x79834bd5e82e7fe3547bfb7721e3d3c3cf44718b26d724c5def08c23b8ab9f6a',
        transactionCount: 480,
        nonce: '0x0000000000000000',
      });
    });

    it('should emit an empty object when SDK returns null', async () => {
      const ethersSdkMock = jest
        .spyOn(ethersSdkService, 'getBlock')
        .mockResolvedValue(null as never);

      const model = await firstValueFrom(
        service.getBlockByNumberForGraphQL(12345),
      );
      expect(ethersSdkMock).toHaveBeenCalledWith(12345);
      expect(model).toEqual({});
    });
  });

  describe('internal wrappers', () => {
    it('_getBlockNumberJson should map number to DTO', async () => {
      const ethersSdkMock = jest
        .spyOn(ethersSdkService, 'getBlockNumber')
        .mockResolvedValue(24198547);

      const dto = await service._getBlockNumberJson();
      expect(ethersSdkMock).toHaveBeenCalledTimes(1);
      expect(dto).toEqual({ blockNumber: 24198547 });
    });

    it('_getFinalizedBlocksJson should map block to DTO', async () => {
      jest
        .spyOn(ethersSdkService, 'getFinalizedBlock')
        .mockResolvedValue(mockFinalizedBlock as never);

      const dto = await service._getFinalizedBlocksJson();
      expect(dto).toEqual({
        blockNumber: 24198546,
        date: '2025-12-31T23:59:59Z',
        hash: '0x79834bd5e82e7fe3547bfb7721e3d3c3cf44718b26d724c5def08c23b8ab9f6a',
      });
    });

    it('_getFinalizedBlocksJson should return empty object on null', async () => {
      jest
        .spyOn(ethersSdkService, 'getFinalizedBlock')
        .mockResolvedValue(null as never);

      const dto = await service._getFinalizedBlocksJson();
      expect(dto).toEqual({});
    });

    it('_getBlockByNumberGraphQL should map block to model', async () => {
      jest
        .spyOn(ethersSdkService, 'getBlock')
        .mockResolvedValue(mockBlock as never);

      const model = await service._getBlockByNumberGraphQL(42);
      expect(model).toEqual({
        creationDate: '2026-01-01T00:00:00Z',
        blockNumber: 24198547,
        hash: '0x79834bd5e82e7fe3547bfb7721e3d3c3cf44718b26d724c5def08c23b8ab9f6a',
        transactionCount: 480,
        nonce: '0x0000000000000000',
      });
    });

    it('_getBlockByNumberGraphQL should return empty object on null', async () => {
      jest.spyOn(ethersSdkService, 'getBlock').mockResolvedValue(null as never);

      const model = await service._getBlockByNumberGraphQL(99);
      expect(model).toEqual({});
    });
  });

  it('should default missing block fields to empty strings', async () => {
    const partial = { number: 5, date: null, hash: null } as never;
    jest
      .spyOn(ethersSdkService, 'getFinalizedBlock')
      .mockResolvedValue(partial);
    jest.spyOn(ethersSdkService, 'getBlock').mockResolvedValue(partial);

    await expect(
      firstValueFrom(service.finalizedBlockForApi()),
    ).resolves.toEqual({ blockNumber: 5, date: '', hash: '' });
    await expect(
      firstValueFrom(service.getBlockByNumberForGraphQL(5)),
    ).resolves.toEqual({
      blockNumber: 5,
      creationDate: '',
      hash: '',
      nonce: '',
      transactionCount: 0,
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

    const block = (number: number) =>
      ({ ...(mockFinalizedBlock as object), number }) as never;

    it('newBlocksStream should emit every block number in order', async () => {
      jest
        .spyOn(ethersSdkService, 'getBlockNumber')
        .mockResolvedValueOnce(100)
        .mockResolvedValue(102);

      const values = collect(service.newBlocksStream());
      // 12s block time: the next poll is due after 12s.
      await jest.advanceTimersByTimeAsync(12_000);

      expect(values).toEqual([
        { height: 100, block: { blockNumber: 100 } },
        { height: 101, block: { blockNumber: 101 } },
        { height: 102, block: { blockNumber: 102 } },
      ]);
    });

    it('finalizedBlocksStream should index each newly finalized block in order', async () => {
      jest
        .spyOn(ethersSdkService, 'getFinalizedBlock')
        .mockResolvedValueOnce(block(24198546))
        .mockResolvedValue(block(24198548));
      const getBlock = jest
        .spyOn(ethersSdkService, 'getBlock')
        .mockImplementation((n) => Promise.resolve(block(Number(n))));

      const values = collect(service.finalizedBlocksStream());
      await jest.advanceTimersByTimeAsync(12_000);

      expect(values.map((v) => v.block)).toEqual(
        [24198546, 24198547, 24198548].map((blockNumber) => ({
          blockNumber,
          date: '2025-12-31T23:59:59Z',
          hash: '0x79834bd5e82e7fe3547bfb7721e3d3c3cf44718b26d724c5def08c23b8ab9f6a',
        })),
      );
      // The finalized head itself is reused, only the gap is fetched.
      expect(getBlock.mock.calls.map(([n]) => n)).toEqual([24198547]);
    });

    it('finalizedBlocksStream should retry a block the provider does not have yet', async () => {
      jest
        .spyOn(ethersSdkService, 'getFinalizedBlock')
        .mockResolvedValueOnce(block(100))
        .mockResolvedValue(block(102));
      // Block 101 (between finalized heads) is missing on the first attempt.
      const getBlock = jest
        .spyOn(ethersSdkService, 'getBlock')
        .mockResolvedValueOnce(null)
        .mockResolvedValue(block(101));

      const values = collect(service.finalizedBlocksStream());
      await jest.advanceTimersByTimeAsync(24_000);

      expect(values.map((v) => v.height)).toEqual([100, 101, 102]);
      expect(getBlock.mock.calls.map(([n]) => n)).toEqual([101, 101]);
    });

    it('finalizedBlocksStream should emit nothing when there is no finalized block', async () => {
      jest.spyOn(ethersSdkService, 'getFinalizedBlock').mockResolvedValue(null);

      const values = collect(service.finalizedBlocksStream());
      await jest.advanceTimersByTimeAsync(60_000);

      expect(values).toEqual([]);
    });

    it('should keep streaming after a failed RPC poll', async () => {
      jest
        .spyOn(ethersSdkService, 'getBlockNumber')
        .mockResolvedValueOnce(100)
        .mockRejectedValueOnce(new Error('all providers down'))
        .mockResolvedValue(101);

      const values = collect(service.newBlocksStream());
      await jest.advanceTimersByTimeAsync(30_000);

      expect(values.map((v) => v.height)).toEqual([100, 101]);
      expect(errorSpy).toHaveBeenCalledWith(
        '[ethers:blocks] head poll failed: all providers down',
      );
    });
  });
});
