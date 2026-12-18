import { Logger } from '@nestjs/common';
import {
  RpcProvider,
  RpcProviderPool,
  RpcTimeoutError,
  RpcUnavailableError,
} from './rpc-provider-pool';
import { resolveRpcResilience, RpcResilienceConfig } from './rpc-resilience';

type Client = { id: string };

const providers = (...ids: string[]): RpcProvider<Client>[] =>
  ids.map((id) => ({ name: id, client: { id } }));

class NodeAnswerError extends Error {}

describe('RpcProviderPool', () => {
  let logger: Logger;
  let warn: jest.SpiedFunction<Logger['warn']>;
  let clock: number;

  const createPool = (
    ids: string[],
    config: Partial<RpcResilienceConfig> = {},
  ) =>
    new RpcProviderPool<Client>(
      providers(...ids),
      resolveRpcResilience({
        timeoutMs: 1_000,
        maxRetries: 3,
        backoffInitialMs: 100,
        backoffMultiplier: 2,
        backoffMaxMs: 10_000,
        backoffJitter: 0,
        failbackMs: 60_000,
        ...config,
      }),
      {
        logger,
        now: () => clock,
        isRetryable: (error) => !(error instanceof NodeAnswerError),
      },
    );

  /** Start a request and record when it settles (fake time). */
  const run = <R>(promise: Promise<R>) => {
    const outcome: { value?: R; error?: unknown; settled: boolean } = {
      settled: false,
    };
    promise.then(
      (value) => Object.assign(outcome, { value, settled: true }),
      (error: unknown) => Object.assign(outcome, { error, settled: true }),
    );
    return outcome;
  };

  beforeEach(() => {
    jest.useFakeTimers();
    clock = 0;
    logger = new Logger('test');
    warn = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    jest.spyOn(logger, 'log').mockImplementation(() => undefined);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('should require at least one provider', () => {
    expect(() => createPool([])).toThrow(
      'RpcProviderPool requires at least one provider.',
    );
  });

  it('should run the request on the primary provider', async () => {
    const pool = createPool(['primary', 'fallback']);
    const request = jest.fn((client: Client) =>
      Promise.resolve(`ok from ${client.id}`),
    );

    await expect(pool.execute('getblockcount', request)).resolves.toBe(
      'ok from primary',
    );
    expect(request).toHaveBeenCalledTimes(1);
    expect(pool.active.name).toBe('primary');
  });

  it('should be cold until subscribed', () => {
    const pool = createPool(['primary']);
    const request = jest.fn(() => Promise.resolve(1));

    pool.execute$('getblockcount', request);

    expect(request).not.toHaveBeenCalled();
  });

  it('should hot-swap to the fallback immediately when the primary fails', async () => {
    const pool = createPool(['primary', 'fallback']);
    const request = jest.fn((client: Client) =>
      client.id === 'primary'
        ? Promise.reject(new Error('ECONNREFUSED'))
        : Promise.resolve('ok from fallback'),
    );

    const outcome = run(pool.execute('getblockcount', request));
    await jest.advanceTimersByTimeAsync(0);

    expect(outcome).toEqual({ value: 'ok from fallback', settled: true });
    expect(pool.active.name).toBe('fallback');
    expect(warn).toHaveBeenCalledWith(
      'RPC failover: primary failed getblockcount (ECONNREFUSED); switched to fallback',
    );
  });

  it('should time out a hanging provider, abort it and fail over', async () => {
    const pool = createPool(['primary', 'fallback'], { timeoutMs: 1_000 });
    const signals: AbortSignal[] = [];
    const request = jest.fn((client: Client, signal: AbortSignal) => {
      signals.push(signal);
      return client.id === 'primary'
        ? new Promise<string>(() => undefined) // never answers
        : Promise.resolve('ok from fallback');
    });

    const outcome = run(pool.execute('getblock', request));
    await jest.advanceTimersByTimeAsync(999);
    expect(outcome.settled).toBe(false);

    await jest.advanceTimersByTimeAsync(1);
    expect(outcome).toEqual({ value: 'ok from fallback', settled: true });
    expect(signals[0].aborted).toBe(true);
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('getblock timed out after 1000ms on primary'),
    );
  });

  it('should back off exponentially once every provider has failed', async () => {
    const pool = createPool(['primary', 'fallback'], { maxRetries: 4 });
    const calls: Array<[string, number]> = [];
    const request = jest.fn((client: Client) => {
      calls.push([client.id, Date.now()]);
      return calls.length < 5
        ? Promise.reject(new Error('503'))
        : Promise.resolve('recovered');
    });
    const start = Date.now();

    const outcome = run(pool.execute('getblockcount', request));
    await jest.advanceTimersByTimeAsync(10_000);

    expect(outcome).toEqual({ value: 'recovered', settled: true });
    // primary, fallback (immediate hotswap), then 100ms, 200ms, 400ms backoff.
    expect(calls.map(([id, at]) => [id, at - start])).toEqual([
      ['primary', 0],
      ['fallback', 0],
      ['primary', 100],
      ['fallback', 300],
      ['primary', 700],
    ]);
  });

  it('should back off on a single provider and cap the delay', async () => {
    const pool = createPool(['only'], {
      maxRetries: 3,
      backoffInitialMs: 1_000,
      backoffMaxMs: 1_500,
    });
    const times: number[] = [];
    const start = Date.now();
    const request = jest.fn(() => {
      times.push(Date.now() - start);
      return Promise.reject(new Error('down'));
    });

    const outcome = run(pool.execute('getblockcount', request));
    await jest.advanceTimersByTimeAsync(10_000);

    expect(times).toEqual([0, 1_000, 2_500, 4_000]);
    expect(outcome.error).toBeInstanceOf(RpcUnavailableError);
    expect((outcome.error as Error).message).toBe(
      'getblockcount failed after 4 attempt(s): down',
    );
    expect((outcome.error as Error).cause).toEqual(new Error('down'));
  });

  it('should return node answers without retry or failover', async () => {
    const pool = createPool(['primary', 'fallback']);
    const answer = new NodeAnswerError('Block height out of range');
    const request = jest.fn(() => Promise.reject(answer));

    const outcome = run(pool.execute('getblockhash', request));
    await jest.advanceTimersByTimeAsync(0);

    expect(outcome.error).toBe(answer);
    expect(request).toHaveBeenCalledTimes(1);
    expect(pool.active.name).toBe('primary');
  });

  it('should report timeouts after all retries as RpcUnavailableError', async () => {
    const pool = createPool(['only'], { maxRetries: 0, timeoutMs: 500 });

    const outcome = run(
      pool.execute('getblock', () => new Promise<never>(() => undefined)),
    );
    await jest.advanceTimersByTimeAsync(500);

    expect(outcome.error).toBeInstanceOf(RpcUnavailableError);
    expect((outcome.error as Error).cause).toBeInstanceOf(RpcTimeoutError);
  });

  it('should share the active provider between requests', async () => {
    const pool = createPool(['primary', 'fallback']);
    await pool.execute('a', (c) =>
      c.id === 'primary'
        ? Promise.reject(new Error('down'))
        : Promise.resolve(1),
    );
    const request = jest.fn((c: Client) => Promise.resolve(c.id));

    await expect(pool.execute('b', request)).resolves.toBe('fallback');
  });

  it('should fail back to the primary after failbackMs', async () => {
    const pool = createPool(['primary', 'fallback'], { failbackMs: 60_000 });
    await pool.execute('a', (c) =>
      c.id === 'primary'
        ? Promise.reject(new Error('down'))
        : Promise.resolve(1),
    );

    clock += 59_999;
    await expect(pool.execute('b', (c) => Promise.resolve(c.id))).resolves.toBe(
      'fallback',
    );

    clock += 1;
    await expect(pool.execute('c', (c) => Promise.resolve(c.id))).resolves.toBe(
      'primary',
    );
  });

  it('should abort the request when the subscriber unsubscribes', () => {
    const pool = createPool(['primary']);
    let signal: AbortSignal | undefined;

    const subscription = pool
      .execute$('getblock', (_c, s) => {
        signal = s;
        return new Promise<never>(() => undefined);
      })
      .subscribe();
    subscription.unsubscribe();

    expect(signal?.aborted).toBe(true);
  });

  describe('remove()', () => {
    it('should remove a fallback and keep the active provider valid', async () => {
      const pool = createPool(['primary', 'a', 'b']);
      await pool.execute('x', (c) =>
        c.id === 'primary'
          ? Promise.reject(new Error('down'))
          : Promise.resolve(1),
      );
      expect(pool.active.name).toBe('a');

      pool.remove(pool.all[1]);

      expect(pool.all.map((p) => p.name)).toEqual(['primary', 'b']);
      expect(pool.active.name).toBe('primary');
    });

    it('should never remove the primary', () => {
      const pool = createPool(['primary', 'a']);
      pool.remove(pool.all[0]);
      expect(pool.all).toHaveLength(2);
    });
  });
});
