import { ConfigService } from '@nestjs/config';
import {
  NetworkPollingConfig,
  readNetworkPollingEnv,
  resolveNetworkPolling,
  streamPolling,
} from './block-polling';

const defaults: NetworkPollingConfig = {
  blockTimeMs: 12_000,
  finalizedBlockTimeMs: 384_000,
  minPollMs: 2_000,
  maxPollMs: 12_000,
  maxCatchUpBlocks: 64,
  maxBlockFailures: 3,
};

describe('block-polling', () => {
  it('resolveNetworkPolling should apply overrides over the defaults', () => {
    expect(
      resolveNetworkPolling(defaults, {
        maxPollMs: 6_000,
        minPollMs: undefined,
      }),
    ).toEqual({ ...defaults, maxPollMs: 6_000 });
  });

  it.each([
    [
      { blockTimeMs: 0 },
      'Block polling blockTimeMs must be a positive integer.',
    ],
    [
      { maxCatchUpBlocks: 1.5 },
      'Block polling maxCatchUpBlocks must be a positive integer.',
    ],
    [{ minPollMs: 20_000 }, 'Block polling minPollMs must be <= maxPollMs.'],
  ])('resolveNetworkPolling should reject %p', (partial, message) => {
    expect(() => resolveNetworkPolling(defaults, partial)).toThrow(message);
  });

  it('streamPolling should use the finalized block time for the finalized stream', () => {
    expect(streamPolling(defaults, 'blocks')).toEqual({
      blockTimeMs: 12_000,
      minPollMs: 2_000,
      maxPollMs: 12_000,
      maxCatchUpBlocks: 64,
      maxBlockFailures: 3,
    });
    expect(streamPolling(defaults, 'finalized').blockTimeMs).toBe(384_000);
  });

  it('readNetworkPollingEnv should read <PREFIX>_* variables', () => {
    const env: Record<string, string> = {
      BITCOIN_BLOCK_TIME_MS: '15000',
      BITCOIN_FINALIZED_BLOCK_TIME_MS: '15000',
      BITCOIN_MIN_POLL_MS: '1000',
      BITCOIN_MAX_POLL_MS: '15000',
      BITCOIN_MAX_CATCH_UP_BLOCKS: '10',
      BITCOIN_MAX_BLOCK_FAILURES: '5',
    };
    const configService = {
      get: (key: string) => env[key],
    } as unknown as ConfigService;

    expect(readNetworkPollingEnv(configService, 'BITCOIN')).toEqual({
      blockTimeMs: 15_000,
      finalizedBlockTimeMs: 15_000,
      minPollMs: 1_000,
      maxPollMs: 15_000,
      maxCatchUpBlocks: 10,
      maxBlockFailures: 5,
    });
  });
});
