import { ConfigService } from '@nestjs/config';
import { readNumberEnv } from './rpc-resilience';

/** Block-time aware polling for one network: SDK defaults, overridable with `<PREFIX>_*`. */
export interface NetworkPollingConfig {
  /** Expected time between new chain tip blocks. */
  blockTimeMs: number;
  /** Expected time between finalized block updates. */
  finalizedBlockTimeMs: number;
  /** Never poll more often than this (protects provider rate limits). */
  minPollMs: number;
  /** Never wait longer than this between polls (bounds latency). */
  maxPollMs: number;
  /** Max missed blocks indexed per poll; older ones are skipped (logged) to stay real-time. */
  maxCatchUpBlocks: number;
  /** Skip a block after this many consecutive failed fetches. */
  maxBlockFailures: number;
}

/** Polling settings for one stream (chain tip or finalized). */
export type BlockPollingConfig = Omit<
  NetworkPollingConfig,
  'finalizedBlockTimeMs'
>;

export function resolveNetworkPolling(
  defaults: NetworkPollingConfig,
  partial: Partial<NetworkPollingConfig> = {},
): NetworkPollingConfig {
  const config = { ...defaults };
  for (const [key, value] of Object.entries(partial)) {
    if (value !== undefined) config[key as keyof NetworkPollingConfig] = value;
  }
  for (const [key, value] of Object.entries(config)) {
    if (!Number.isSafeInteger(value) || value < 1) {
      throw new Error(`Block polling ${key} must be a positive integer.`);
    }
  }
  if (config.minPollMs > config.maxPollMs) {
    throw new Error('Block polling minPollMs must be <= maxPollMs.');
  }
  return config;
}

/** Polling settings for the chain tip (`blocks`) or `finalized` stream. */
export function streamPolling(
  network: NetworkPollingConfig,
  stream: 'blocks' | 'finalized',
): BlockPollingConfig {
  const { finalizedBlockTimeMs, ...shared } = network;
  return stream === 'finalized'
    ? { ...shared, blockTimeMs: finalizedBlockTimeMs }
    : shared;
}

const ENV_KEYS: Record<keyof NetworkPollingConfig, string> = {
  blockTimeMs: 'BLOCK_TIME_MS',
  finalizedBlockTimeMs: 'FINALIZED_BLOCK_TIME_MS',
  minPollMs: 'MIN_POLL_MS',
  maxPollMs: 'MAX_POLL_MS',
  maxCatchUpBlocks: 'MAX_CATCH_UP_BLOCKS',
  maxBlockFailures: 'MAX_BLOCK_FAILURES',
};

/** Read `<prefix>_{BLOCK_TIME_MS,FINALIZED_BLOCK_TIME_MS,MIN_POLL_MS,MAX_POLL_MS,MAX_CATCH_UP_BLOCKS,MAX_BLOCK_FAILURES}`. */
export function readNetworkPollingEnv(
  configService: ConfigService,
  prefix: string,
): Partial<NetworkPollingConfig> {
  const config: Partial<NetworkPollingConfig> = {};
  for (const [key, suffix] of Object.entries(ENV_KEYS)) {
    const value = readNumberEnv(configService, `${prefix}_${suffix}`);
    if (value !== undefined) config[key as keyof NetworkPollingConfig] = value;
  }
  return config;
}
