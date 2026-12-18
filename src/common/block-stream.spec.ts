import { Logger } from '@nestjs/common';
import { Observable, Subscription } from 'rxjs';
import {
  BlockNotAvailableError,
  createBlockStream,
  IndexedBlock,
  shareLatest,
} from './block-stream';
import { BlockPollingConfig } from '../sdk/block-polling';

describe('createBlockStream', () => {
  let logger: Logger;
  let warn: jest.SpiedFunction<Logger['warn']>;
  let error: jest.SpiedFunction<Logger['error']>;
  let subscriptions: Subscription[];

  /** Fake chain: tests move `head` and control block fetches. */
  let head: number | null;
  let headCalls: number[];
  let blockCalls: number[];
  let fetchHead: jest.Mock<Promise<number | null>, []>;
  let fetchBlock: jest.Mock<Promise<string | null>, [number]>;

  const polling: BlockPollingConfig = {
    blockTimeMs: 10_000,
    minPollMs: 1_000,
    maxPollMs: 10_000,
    maxCatchUpBlocks: 5,
    maxBlockFailures: 3,
  };

  const stream = (overrides: Partial<BlockPollingConfig> = {}) =>
    createBlockStream<string>({
      name: 'test:blocks',
      logger,
      polling: { ...polling, ...overrides },
      fetchHead,
      fetchBlock,
    });

  const collect = <T>(source: Observable<T>): T[] => {
    const values: T[] = [];
    subscriptions.push(source.subscribe((v) => values.push(v)));
    return values;
  };

  const heights = (values: IndexedBlock<string>[]) =>
    values.map((v) => v.height);

  beforeEach(() => {
    jest.useFakeTimers();
    logger = new Logger('test');
    warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    error = jest.spyOn(logger, 'error').mockImplementation(() => undefined);
    subscriptions = [];
    head = 100;
    headCalls = [];
    blockCalls = [];
    const start = Date.now();
    fetchHead = jest.fn(() => {
      headCalls.push(Date.now() - start);
      return Promise.resolve(head);
    });
    fetchBlock = jest.fn((height: number) => {
      blockCalls.push(height);
      return Promise.resolve(`block-${height}`);
    });
  });

  afterEach(() => {
    subscriptions.forEach((s) => s.unsubscribe());
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should emit the current head immediately, without backfill', async () => {
    const values = collect(stream());
    await jest.advanceTimersByTimeAsync(0);

    expect(values).toEqual([{ height: 100, block: 'block-100' }]);
    expect(blockCalls).toEqual([100]);
  });

  it('should index every new block sequentially, in height order', async () => {
    const values = collect(stream());
    await jest.advanceTimersByTimeAsync(0);

    head = 103;
    await jest.advanceTimersByTimeAsync(10_000);

    expect(heights(values)).toEqual([100, 101, 102, 103]);
    expect(blockCalls).toEqual([100, 101, 102, 103]);
  });

  it('should fetch one block at a time and keep order with uneven latency', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    fetchBlock.mockImplementation(async (height: number) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      // Earlier blocks are slower: mergeMap would emit out of order.
      await new Promise((r) => setTimeout(r, (104 - height) * 100));
      inFlight--;
      return `block-${height}`;
    });
    const values = collect(stream());
    await jest.advanceTimersByTimeAsync(500);

    head = 103;
    await jest.advanceTimersByTimeAsync(11_000);

    expect(heights(values)).toEqual([100, 101, 102, 103]);
    expect(maxInFlight).toBe(1);
  });

  it('should skip blocks beyond the catch-up window and log it', async () => {
    const values = collect(stream({ maxCatchUpBlocks: 3 }));
    await jest.advanceTimersByTimeAsync(0);

    head = 110;
    await jest.advanceTimersByTimeAsync(10_000);

    expect(heights(values)).toEqual([100, 108, 109, 110]);
    expect(warn).toHaveBeenCalledWith(
      '[test:blocks] 7 block(s) behind the catch-up window; skipping 101-107',
    );
  });

  it('should never go backwards when a provider is behind', async () => {
    head = 105;
    const values = collect(stream());
    await jest.advanceTimersByTimeAsync(0);

    head = 103; // e.g. failed over to a lagging fallback
    await jest.advanceTimersByTimeAsync(10_000);
    head = 106;
    await jest.advanceTimersByTimeAsync(10_000);

    expect(heights(values)).toEqual([105, 106]);
  });

  it('should log a failed head poll, emit nothing and keep polling', async () => {
    fetchHead
      .mockImplementationOnce(() => Promise.resolve(100))
      .mockImplementationOnce(() => Promise.reject(new Error('RPC down')))
      .mockImplementation(() => Promise.resolve(101));
    const values = collect(stream());

    await jest.advanceTimersByTimeAsync(20_000);

    expect(heights(values)).toEqual([100, 101]);
    expect(error).toHaveBeenCalledWith(
      '[test:blocks] head poll failed: RPC down',
    );
  });

  it('should treat an invalid head as a failed poll', async () => {
    fetchHead.mockImplementation(() => Promise.resolve(NaN));
    const values = collect(stream());

    await jest.advanceTimersByTimeAsync(0);

    expect(values).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      '[test:blocks] head poll failed: invalid head height: NaN',
    );
  });

  it('should retry a failed block on the next poll without gaps or duplicates', async () => {
    const values = collect(stream());
    await jest.advanceTimersByTimeAsync(0);
    fetchBlock.mockImplementationOnce(() => Promise.resolve('block-101'));
    fetchBlock.mockImplementationOnce(() =>
      Promise.reject(new BlockNotAvailableError(102)),
    );

    head = 104;
    await jest.advanceTimersByTimeAsync(10_000);
    expect(heights(values)).toEqual([100, 101]);
    expect(warn).toHaveBeenCalledWith(
      '[test:blocks] block 102 failed (1/3), retrying next poll: Block 102 is not available yet',
    );

    await jest.advanceTimersByTimeAsync(10_000);
    expect(heights(values)).toEqual([100, 101, 102, 103, 104]);
  });

  it('should skip a block that keeps failing after maxBlockFailures', async () => {
    fetchBlock.mockImplementation((height: number) =>
      height === 101
        ? Promise.reject(new Error('hash mismatch'))
        : Promise.resolve(`block-${height}`),
    );
    const values = collect(stream({ maxBlockFailures: 2 }));
    await jest.advanceTimersByTimeAsync(0);

    head = 102;
    await jest.advanceTimersByTimeAsync(1_000); // failure 1
    await jest.advanceTimersByTimeAsync(10_000); // failure 2 -> skipped
    await jest.advanceTimersByTimeAsync(10_000);

    expect(heights(values)).toEqual([100, 102]);
    expect(error).toHaveBeenCalledWith(
      '[test:blocks] skipping block 101 after 2 failed attempts: hash mismatch',
    );
  });

  it('should index past heights without a block (skipped slots)', async () => {
    fetchBlock.mockImplementation((height: number) =>
      Promise.resolve(height === 101 ? null : `block-${height}`),
    );
    const values = collect(stream());
    await jest.advanceTimersByTimeAsync(0);

    head = 102;
    await jest.advanceTimersByTimeAsync(10_000);

    expect(heights(values)).toEqual([100, 102]);
    expect(fetchBlock.mock.calls.map(([h]) => h)).toEqual([100, 101, 102]);
  });

  it('should emit nothing while the head is null', async () => {
    head = null;
    const values = collect(stream());
    await jest.advanceTimersByTimeAsync(20_000);

    expect(values).toEqual([]);
    expect(fetchBlock).not.toHaveBeenCalled();
  });

  describe('smart polling', () => {
    it('should poll when the next block is due, then every minPollMs while overdue', async () => {
      // Ethereum-like: 12s blocks, 2s minimum poll.
      collect(
        stream({ blockTimeMs: 12_000, minPollMs: 2_000, maxPollMs: 12_000 }),
      );

      await jest.advanceTimersByTimeAsync(12_000); // head changed at t=0
      await jest.advanceTimersByTimeAsync(4_000); // overdue: 2s polls
      head = 101;
      await jest.advanceTimersByTimeAsync(2_000); // new block seen at t=18s
      await jest.advanceTimersByTimeAsync(12_000); // due again at t=30s

      expect(headCalls).toEqual([0, 12_000, 14_000, 16_000, 18_000, 30_000]);
    });

    it('should cap the wait at maxPollMs for slow chains', async () => {
      // Bitcoin-like: 10 minute blocks, polled at least every 30s.
      collect(
        stream({ blockTimeMs: 600_000, minPollMs: 5_000, maxPollMs: 30_000 }),
      );

      await jest.advanceTimersByTimeAsync(90_000);

      expect(headCalls).toEqual([0, 30_000, 60_000, 90_000]);
    });

    it('should poll every minPollMs when blocks are faster than minPollMs', async () => {
      // Solana-like: 400ms slots, polled every second.
      collect(stream({ blockTimeMs: 400, minPollMs: 1_000, maxPollMs: 5_000 }));

      await jest.advanceTimersByTimeAsync(3_000);

      expect(headCalls).toEqual([0, 1_000, 2_000, 3_000]);
    });

    it('should wait maxPollMs after a failed head poll', async () => {
      fetchHead.mockImplementation(() => {
        headCalls.push(Date.now());
        return Promise.reject(new Error('down'));
      });
      collect(
        stream({ blockTimeMs: 1_000, minPollMs: 1_000, maxPollMs: 7_000 }),
      );

      await jest.advanceTimersByTimeAsync(14_000);

      expect(fetchHead).toHaveBeenCalledTimes(3); // t=0, 7s, 14s
    });

    it('should never overlap polls', async () => {
      let inFlight = 0;
      let maxInFlight = 0;
      fetchHead.mockImplementation(async () => {
        inFlight++;
        maxInFlight = Math.max(maxInFlight, inFlight);
        await new Promise((r) => setTimeout(r, 5_000)); // slow provider
        inFlight--;
        return 100;
      });
      collect(stream({ minPollMs: 1_000 }));

      await jest.advanceTimersByTimeAsync(30_000);

      expect(maxInFlight).toBe(1);
    });

    it('should stop polling when unsubscribed', async () => {
      collect(stream());
      await jest.advanceTimersByTimeAsync(0);
      subscriptions[0].unsubscribe();

      await jest.advanceTimersByTimeAsync(60_000);

      expect(fetchHead).toHaveBeenCalledTimes(1);
    });
  });

  describe('shareLatest()', () => {
    it('should share one poller and replay the latest block to late subscribers', async () => {
      const shared = stream().pipe(shareLatest());
      const first = collect(shared);
      await jest.advanceTimersByTimeAsync(0);

      const late = collect(shared);
      head = 101;
      await jest.advanceTimersByTimeAsync(10_000);

      expect(heights(first)).toEqual([100, 101]);
      expect(heights(late)).toEqual([100, 101]);
      expect(fetchHead).toHaveBeenCalledTimes(2);
    });

    it('should stop polling and reset when the last subscriber leaves', async () => {
      const shared = stream().pipe(shareLatest());
      collect(shared);
      collect(shared);
      await jest.advanceTimersByTimeAsync(0);

      subscriptions.forEach((s) => s.unsubscribe());
      await jest.advanceTimersByTimeAsync(60_000);
      expect(fetchHead).toHaveBeenCalledTimes(1);

      // A new subscriber starts a fresh poller at the current head.
      head = 150;
      const values = collect(shared);
      await jest.advanceTimersByTimeAsync(0);
      expect(heights(values)).toEqual([150]);
    });
  });
});
