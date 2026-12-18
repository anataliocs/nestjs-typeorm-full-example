import { Logger, RequestMethod } from '@nestjs/common';
import {
  METHOD_METADATA,
  PATH_METADATA,
  SSE_METADATA,
} from '@nestjs/common/constants';
import { Observable, Subscription } from 'rxjs';
import BitcoinSseController from './bitcoin.sse.controller';
import { BitcoinSdkService } from '../bitcoinsdk/bitcoin.sdk.service';
import { createBitcoinTestingModule } from './__testutil__/bitcoin.testing-module';
import {
  GENESIS_DATE_ISO,
  GENESIS_HASH,
  mockGenesisHeader,
} from '../bitcoinsdk/__testutil__/bitcoin.testhelper';

describe('BitcoinSseController', () => {
  let controller: BitcoinSseController;
  let bitcoinSdkService: BitcoinSdkService;
  let subscription: Subscription | undefined;

  beforeEach(async () => {
    jest.useFakeTimers();
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const module = await createBitcoinTestingModule({
      controllers: [BitcoinSseController],
    });
    controller = module.get(BitcoinSseController);
    bitcoinSdkService = module.get(BitcoinSdkService);
  });

  afterEach(() => {
    subscription?.unsubscribe();
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const collect = <T>(source: Observable<T>): T[] => {
    const values: T[] = [];
    subscription = source.subscribe((v) => values.push(v));
    return values;
  };

  describe('routes', () => {
    it('should be mounted at /bitcoin/sse', () => {
      expect(Reflect.getMetadata(PATH_METADATA, BitcoinSseController)).toBe(
        '/bitcoin/sse',
      );
    });

    it.each([
      ['newBlocks', '/block-number'],
      ['finalizedBlocks', '/finalized-blocks'],
    ] as const)('%s should be an SSE GET route at %s', (method, path) => {
      const handler = BitcoinSseController.prototype[method];
      expect(Reflect.getMetadata(PATH_METADATA, handler)).toBe(path);
      expect(Reflect.getMetadata(SSE_METADATA, handler)).toBe(true);
      expect(Reflect.getMetadata(METHOD_METADATA, handler)).toBe(
        RequestMethod.GET,
      );
    });
  });

  describe('newBlocks()', () => {
    it('should emit the current height immediately, then every new height in order', async () => {
      const sdkMock = jest
        .spyOn(bitcoinSdkService, 'getBlockNumber')
        .mockResolvedValueOnce(200)
        .mockResolvedValueOnce(200)
        .mockResolvedValue(202);

      const events = collect(controller.newBlocks());

      await jest.advanceTimersByTimeAsync(0);
      expect(events).toEqual([
        { type: 'message', id: 200, data: { blockNumber: 200 }, retry: 0 },
      ]);

      // Bitcoin polls at least every 30s; two blocks arrived meanwhile.
      await jest.advanceTimersByTimeAsync(60_000);
      expect(sdkMock).toHaveBeenCalledTimes(3);
      expect(events).toEqual([
        { type: 'message', id: 200, data: { blockNumber: 200 }, retry: 0 },
        { type: 'message', id: 201, data: { blockNumber: 201 }, retry: 0 },
        { type: 'message', id: 202, data: { blockNumber: 202 }, retry: 0 },
      ]);
    });

    it('should keep streaming after a failed RPC poll', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getBlockNumber')
        .mockResolvedValueOnce(200)
        .mockRejectedValueOnce(new Error('RPC down'))
        .mockResolvedValueOnce(201);

      const events = collect(controller.newBlocks());
      await jest.advanceTimersByTimeAsync(60_000);

      expect(events.map((e) => e.data.blockNumber)).toEqual([200, 201]);
    });
  });

  describe('finalizedBlocks()', () => {
    it('should emit finalized block details with the height as event id', async () => {
      jest
        .spyOn(bitcoinSdkService, 'getFinalizedBlockNumber')
        .mockResolvedValue(194);
      jest
        .spyOn(bitcoinSdkService, 'getBlockHeader')
        .mockResolvedValue(mockGenesisHeader(194));

      const events = collect(controller.finalizedBlocks());
      await jest.advanceTimersByTimeAsync(30_000);

      // Polled twice, but the finalized block did not change.
      expect(events).toEqual([
        {
          type: 'message',
          id: 194,
          data: {
            blockNumber: 194,
            date: GENESIS_DATE_ISO,
            hash: GENESIS_HASH,
          },
          retry: 0,
        },
      ]);
    });
  });
});
