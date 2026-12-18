import { Test, TestingModule } from '@nestjs/testing';
import { Logger } from '@nestjs/common';
import { firstValueFrom, Observable, Subscription } from 'rxjs';
import { BitcoinService } from './bitcoin.service';
import { BitcoinSdkService } from '../bitcoinsdk/bitcoin.sdk.service';
import { BitcoinSdkConfig } from '../bitcoinsdk/bitcoinSdkConfig';
import { CONFIG_OPTIONS } from '../sdk/sdk.common';
import { BitcoinBlockNumber } from './dto/bitcoin-block-number';
import {
  GENESIS_DATE_ISO,
  GENESIS_HASH,
  GENESIS_NONCE,
  mockGenesisBlock,
  mockGenesisHeader,
} from '../bitcoinsdk/__testutil__/bitcoin.testhelper';

const genesisDetails = { date: GENESIS_DATE_ISO, hash: GENESIS_HASH };

const expectedFinalizedBlock = { blockNumber: 0, ...genesisDetails };

describe('BitcoinService', () => {
  let service: BitcoinService;
  let bitcoinSdkService: BitcoinSdkService;

  beforeEach(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        BitcoinService,
        BitcoinSdkService,
        {
          provide: CONFIG_OPTIONS,
          useValue: {
            rpcServerUrl: 'https://btc.example.com/',
            network: 'bitcoin',
            apiKey: 'fakebitcoinapikey',
          } as BitcoinSdkConfig,
        },
      ],
    }).compile();

    service = module.get<BitcoinService>(BitcoinService);
    bitcoinSdkService = module.get<BitcoinSdkService>(BitcoinSdkService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
    expect(bitcoinSdkService).toBeDefined();
  });

  it('serverStatusForApi() should return the SDK status', () => {
    const sdkMock = jest
      .spyOn(bitcoinSdkService, 'rpcServerStatus', 'get')
      .mockReturnValue('Connected');

    expect(service.serverStatusForApi()).toBe('Connected');
    expect(sdkMock).toHaveBeenCalledTimes(1);
  });

  it('blockNumberForApi() should emit the BitcoinBlockNumber DTO', async () => {
    const sdkMock = jest
      .spyOn(bitcoinSdkService, 'getBlockNumber')
      .mockResolvedValue(840000);

    const dto: BitcoinBlockNumber = await firstValueFrom(
      service.blockNumberForApi(),
    );
    expect(sdkMock).toHaveBeenCalledTimes(1);
    expect(dto).toEqual({ blockNumber: 840000 });
  });

  it('blockNumberForApi() should propagate SDK errors to subscribers', async () => {
    jest
      .spyOn(bitcoinSdkService, 'getBlockNumber')
      .mockRejectedValue(new Error('RPC down'));

    await expect(firstValueFrom(service.blockNumberForApi())).rejects.toThrow(
      'RPC down',
    );
  });

  describe('finalizedBlockForApi()', () => {
    it('should emit the BitcoinFinalizedBlock DTO', async () => {
      const sdkMock = jest
        .spyOn(bitcoinSdkService, 'getFinalizedBlock')
        .mockResolvedValue(mockGenesisHeader());

      const dto = await firstValueFrom(service.finalizedBlockForApi());
      expect(sdkMock).toHaveBeenCalledTimes(1);
      expect(dto).toEqual(expectedFinalizedBlock);
    });

    it('should emit an empty object when there is no finalized block', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getFinalizedBlock')
        .mockResolvedValue(null);

      await expect(
        firstValueFrom(service.finalizedBlockForApi()),
      ).resolves.toEqual({});
    });
  });

  describe('getBlockByNumberForGraphQL()', () => {
    it('should emit the mapped BitcoinBlock model', async () => {
      const sdkMock = jest
        .spyOn(bitcoinSdkService, 'getBlock')
        .mockResolvedValue(mockGenesisBlock());

      const model = await firstValueFrom(service.getBlockByNumberForGraphQL(0));
      expect(sdkMock).toHaveBeenCalledWith(0);
      expect(model).toEqual({
        blockNumber: 0,
        creationDate: GENESIS_DATE_ISO,
        hash: GENESIS_HASH,
        nonce: GENESIS_NONCE,
        transactionCount: 1,
      });
    });

    it('should report 0 transactions for a header-only block', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getBlock')
        .mockResolvedValue(mockGenesisHeader());

      const model = await firstValueFrom(service.getBlockByNumberForGraphQL(0));
      expect(model?.transactionCount).toBe(0);
    });

    it('should emit null when the block does not exist', async () => {
      const sdkMock = jest
        .spyOn(bitcoinSdkService, 'getBlock')
        .mockResolvedValue(null);

      const model = await firstValueFrom(
        service.getBlockByNumberForGraphQL(99999999),
      );
      expect(sdkMock).toHaveBeenCalledWith(99999999);
      expect(model).toBeNull();
    });
  });

  describe('block streams', () => {
    let subscriptions: Subscription[];
    let warnSpy: jest.SpiedFunction<Logger['warn']>;
    let errorSpy: jest.SpiedFunction<Logger['error']>;

    beforeEach(() => {
      jest.useFakeTimers();
      subscriptions = [];
      warnSpy = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      subscriptions.forEach((s) => s.unsubscribe());
      jest.useRealTimers();
    });

    const collect = <T>(source: Observable<T>): T[] => {
      const values: T[] = [];
      subscriptions.push(source.subscribe((v) => values.push(v)));
      return values;
    };

    it('newBlocksStream should emit every new height in order', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getBlockNumber')
        .mockResolvedValueOnce(200)
        .mockResolvedValue(203);

      const values = collect(service.newBlocksStream());
      await jest.advanceTimersByTimeAsync(30_000);

      expect(values).toEqual([
        { height: 200, block: { blockNumber: 200 } },
        { height: 201, block: { blockNumber: 201 } },
        { height: 202, block: { blockNumber: 202 } },
        { height: 203, block: { blockNumber: 203 } },
      ]);
    });

    it('newBlocksStream should share one poller between subscribers', async () => {
      const sdkMock = jest
        .spyOn(bitcoinSdkService, 'getBlockNumber')
        .mockResolvedValue(200);

      const first = collect(service.newBlocksStream());
      const second = collect(service.newBlocksStream());
      await jest.advanceTimersByTimeAsync(0);

      expect(first).toEqual(second);
      expect(sdkMock).toHaveBeenCalledTimes(1);
    });

    it('newBlocksStream should keep streaming after a failed RPC poll', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getBlockNumber')
        .mockResolvedValueOnce(200)
        .mockRejectedValueOnce(new Error('all providers down'))
        .mockResolvedValue(201);

      const values = collect(service.newBlocksStream());
      await jest.advanceTimersByTimeAsync(60_000);

      expect(values.map((v) => v.height)).toEqual([200, 201]);
      expect(errorSpy).toHaveBeenCalledWith(
        '[bitcoin:blocks] head poll failed: all providers down',
      );
    });

    it('finalizedBlocksStream should emit finalized block details in order', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getFinalizedBlockNumber')
        .mockResolvedValueOnce(194)
        .mockResolvedValue(195);
      const headerMock = jest
        .spyOn(bitcoinSdkService, 'getBlockHeader')
        .mockImplementation((height) =>
          Promise.resolve(mockGenesisHeader(height)),
        );

      const values = collect(service.finalizedBlocksStream());
      await jest.advanceTimersByTimeAsync(30_000);

      expect(values).toEqual([
        { height: 194, block: { blockNumber: 194, ...genesisDetails } },
        { height: 195, block: { blockNumber: 195, ...genesisDetails } },
      ]);
      expect(headerMock.mock.calls.map(([h]) => h)).toEqual([194, 195]);
    });

    it('finalizedBlocksStream should retry a block the provider does not have yet', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getFinalizedBlockNumber')
        .mockResolvedValue(194);
      jest
        .spyOn(bitcoinSdkService, 'getBlockHeader')
        .mockResolvedValueOnce(null)
        .mockResolvedValue(mockGenesisHeader(194));

      const values = collect(service.finalizedBlocksStream());
      await jest.advanceTimersByTimeAsync(30_000);

      expect(values.map((v) => v.height)).toEqual([194]);
      expect(warnSpy).toHaveBeenCalledWith(
        '[bitcoin:finalized] block 194 failed (1/3), retrying next poll: Block 194 is not available yet',
      );
    });

    it('finalizedBlocksStream should emit nothing while the chain is too short', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getFinalizedBlockNumber')
        .mockResolvedValue(null);
      const headerMock = jest.spyOn(bitcoinSdkService, 'getBlockHeader');

      const values = collect(service.finalizedBlocksStream());
      await jest.advanceTimersByTimeAsync(60_000);

      expect(values).toEqual([]);
      expect(headerMock).not.toHaveBeenCalled();
    });
  });
});
