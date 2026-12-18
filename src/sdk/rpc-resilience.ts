import { ConfigService } from '@nestjs/config';

/** Protection against slow or failing providers, shared by every chain SDK (`<PREFIX>_RPC_*`). */
export interface RpcResilienceConfig {
  /** Per-attempt timeout. The request is aborted when it expires. */
  timeoutMs: number;
  /** Retries after the first attempt (total attempts = maxRetries + 1). */
  maxRetries: number;
  /** First backoff delay once every provider has failed. */
  backoffInitialMs: number;
  /** Upper bound for a single backoff delay. */
  backoffMaxMs: number;
  /** Growth factor between consecutive backoff delays. */
  backoffMultiplier: number;
  /** Random spread applied to each delay, as a fraction (0.2 = ±20%). */
  backoffJitter: number;
  /** After failing over, switch back to the primary provider after this long. */
  failbackMs: number;
}

export const DEFAULT_RPC_RESILIENCE: RpcResilienceConfig = {
  timeoutMs: 10_000,
  maxRetries: 3,
  backoffInitialMs: 250,
  backoffMaxMs: 8_000,
  backoffMultiplier: 2,
  backoffJitter: 0.2,
  failbackMs: 60_000,
};

/** Merge `partial` over the defaults; throws on out-of-range values. */
export function resolveRpcResilience(
  partial: Partial<RpcResilienceConfig> = {},
): RpcResilienceConfig {
  const config = { ...DEFAULT_RPC_RESILIENCE };
  for (const [key, value] of Object.entries(partial)) {
    if (value !== undefined) config[key as keyof RpcResilienceConfig] = value;
  }

  const nonNegativeInts: (keyof RpcResilienceConfig)[] = [
    'maxRetries',
    'backoffInitialMs',
    'backoffMaxMs',
    'failbackMs',
  ];
  for (const key of nonNegativeInts) {
    if (!Number.isSafeInteger(config[key]) || config[key] < 0) {
      throw new Error(`RPC ${key} must be a non-negative integer.`);
    }
  }
  if (!Number.isSafeInteger(config.timeoutMs) || config.timeoutMs <= 0) {
    throw new Error('RPC timeoutMs must be a positive integer.');
  }
  // Negated on purpose so NaN is rejected too.
  // eslint-disable-next-line sonarjs/no-inverted-boolean-check
  if (!(config.backoffMultiplier >= 1)) {
    throw new Error('RPC backoffMultiplier must be >= 1.');
  }
  if (!(config.backoffJitter >= 0 && config.backoffJitter <= 1)) {
    throw new Error('RPC backoffJitter must be between 0 and 1.');
  }
  return config;
}

/**
 * `initial * multiplier^(round - 1)`, spread by ±`jitter`, capped at `max`.
 * @param round 1-based backoff round.
 * @param random Randomness in [0, 1), for tests.
 */
export function backoffDelayMs(
  round: number,
  config: Pick<
    RpcResilienceConfig,
    'backoffInitialMs' | 'backoffMaxMs' | 'backoffMultiplier' | 'backoffJitter'
  >,
  random: () => number = Math.random,
): number {
  const base = Math.min(
    config.backoffMaxMs,
    config.backoffInitialMs * config.backoffMultiplier ** (round - 1),
  );
  const spread = 1 + config.backoffJitter * (2 * random() - 1);
  return Math.round(Math.min(config.backoffMaxMs, base * spread));
}

const ENV_KEYS: Record<keyof RpcResilienceConfig, string> = {
  timeoutMs: 'RPC_TIMEOUT_MS',
  maxRetries: 'RPC_MAX_RETRIES',
  backoffInitialMs: 'RPC_BACKOFF_INITIAL_MS',
  backoffMaxMs: 'RPC_BACKOFF_MAX_MS',
  backoffMultiplier: 'RPC_BACKOFF_MULTIPLIER',
  backoffJitter: 'RPC_BACKOFF_JITTER',
  failbackMs: 'RPC_FAILBACK_MS',
};

/** Read a numeric env var; blank/unset is `undefined`, invalid throws. */
export function readNumberEnv(
  configService: ConfigService,
  key: string,
): number | undefined {
  const raw = configService.get<string | number>(key);
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    throw new Error(`${key} must be a number, received: ${String(raw)}`);
  }
  return value;
}

/** Read `<prefix>_RPC_{TIMEOUT_MS,MAX_RETRIES,BACKOFF_*,FAILBACK_MS}`; unset keeps the default. */
export function readRpcResilienceEnv(
  configService: ConfigService,
  prefix: string,
): Partial<RpcResilienceConfig> {
  const config: Partial<RpcResilienceConfig> = {};
  for (const [key, suffix] of Object.entries(ENV_KEYS)) {
    const value = readNumberEnv(configService, `${prefix}_${suffix}`);
    if (value !== undefined) config[key as keyof RpcResilienceConfig] = value;
  }
  return config;
}

/** Read `<prefix>_RPC_FALLBACK_URLS`: comma separated, complete URLs (incl. API key). */
export function readFallbackUrlsEnv(
  configService: ConfigService,
  prefix: string,
): string[] {
  return (configService.get<string>(`${prefix}_RPC_FALLBACK_URLS`) ?? '')
    .split(',')
    .map((url) => url.trim())
    .filter(Boolean);
}

/** Log-safe provider label: the origin only (paths, queries and credentials hold secrets). */
export function redactUrl(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '<invalid url>';
  }
}

/** Provider name by pool position: `primary`, then `fallback-1`, `fallback-2`, ... */
export function providerLabel(index: number): string {
  return index === 0 ? 'primary' : `fallback-${index}`;
}
