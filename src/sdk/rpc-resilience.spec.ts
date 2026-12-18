import { ConfigService } from '@nestjs/config';
import {
  backoffDelayMs,
  DEFAULT_RPC_RESILIENCE,
  readFallbackUrlsEnv,
  readNumberEnv,
  readRpcResilienceEnv,
  redactUrl,
  resolveRpcResilience,
} from './rpc-resilience';

const configServiceFrom = (env: Record<string, string>) =>
  ({ get: (key: string) => env[key] }) as unknown as ConfigService;

describe('rpc-resilience', () => {
  describe('resolveRpcResilience()', () => {
    it('should default every setting', () => {
      expect(resolveRpcResilience()).toEqual(DEFAULT_RPC_RESILIENCE);
    });

    it('should override only the provided settings', () => {
      expect(
        resolveRpcResilience({ timeoutMs: 2_000, maxRetries: undefined }),
      ).toEqual({ ...DEFAULT_RPC_RESILIENCE, timeoutMs: 2_000 });
    });

    it.each([
      [{ timeoutMs: 0 }, 'RPC timeoutMs must be a positive integer.'],
      [{ maxRetries: -1 }, 'RPC maxRetries must be a non-negative integer.'],
      [
        { backoffInitialMs: 1.5 },
        'RPC backoffInitialMs must be a non-negative integer.',
      ],
      [{ backoffMultiplier: 0.5 }, 'RPC backoffMultiplier must be >= 1.'],
      [{ backoffJitter: 2 }, 'RPC backoffJitter must be between 0 and 1.'],
      [{ failbackMs: NaN }, 'RPC failbackMs must be a non-negative integer.'],
    ])('should reject %p', (partial, message) => {
      expect(() => resolveRpcResilience(partial)).toThrow(message);
    });
  });

  describe('backoffDelayMs()', () => {
    const config = {
      backoffInitialMs: 250,
      backoffMaxMs: 8_000,
      backoffMultiplier: 2,
      backoffJitter: 0,
    };

    it('should grow exponentially and cap at backoffMaxMs', () => {
      expect(
        [1, 2, 3, 4, 5, 6, 7].map((r) => backoffDelayMs(r, config)),
      ).toEqual([250, 500, 1_000, 2_000, 4_000, 8_000, 8_000]);
    });

    it('should spread the delay by ±jitter', () => {
      const jittered = { ...config, backoffJitter: 0.2 };
      expect(backoffDelayMs(3, jittered, () => 0)).toBe(800);
      expect(backoffDelayMs(3, jittered, () => 0.5)).toBe(1_000);
      expect(backoffDelayMs(3, jittered, () => 0.999999)).toBe(1_200);
    });

    it('should never exceed backoffMaxMs with jitter', () => {
      expect(
        backoffDelayMs(10, { ...config, backoffJitter: 1 }, () => 0.999),
      ).toBe(8_000);
    });
  });

  describe('environment', () => {
    it('should read <PREFIX>_RPC_* settings', () => {
      const env = configServiceFrom({
        BITCOIN_RPC_TIMEOUT_MS: '2000',
        BITCOIN_RPC_MAX_RETRIES: '5',
        BITCOIN_RPC_BACKOFF_INITIAL_MS: '100',
        BITCOIN_RPC_BACKOFF_MAX_MS: '3000',
        BITCOIN_RPC_BACKOFF_MULTIPLIER: '3',
        BITCOIN_RPC_BACKOFF_JITTER: '0.1',
        BITCOIN_RPC_FAILBACK_MS: '30000',
        ETHERS_RPC_TIMEOUT_MS: '999',
      });

      expect(readRpcResilienceEnv(env, 'BITCOIN')).toEqual({
        timeoutMs: 2_000,
        maxRetries: 5,
        backoffInitialMs: 100,
        backoffMaxMs: 3_000,
        backoffMultiplier: 3,
        backoffJitter: 0.1,
        failbackMs: 30_000,
      });
    });

    it('should ignore unset and blank variables', () => {
      expect(
        readRpcResilienceEnv(
          configServiceFrom({ SOLKIT_RPC_TIMEOUT_MS: ' ' }),
          'SOLKIT',
        ),
      ).toEqual({});
    });

    it('should reject non-numeric values', () => {
      expect(() => readNumberEnv(configServiceFrom({ X: 'ten' }), 'X')).toThrow(
        'X must be a number, received: ten',
      );
    });

    it('should read comma separated fallback URLs', () => {
      expect(
        readFallbackUrlsEnv(
          configServiceFrom({
            ETHERS_RPC_FALLBACK_URLS:
              ' https://a.example/key1 ,, https://b.example/key2,',
          }),
          'ETHERS',
        ),
      ).toEqual(['https://a.example/key1', 'https://b.example/key2']);
      expect(readFallbackUrlsEnv(configServiceFrom({}), 'ETHERS')).toEqual([]);
    });
  });

  describe('redactUrl()', () => {
    it('should keep only the origin', () => {
      expect(
        redactUrl('https://user:pw@rpc.example.com:8443/v3/secretkey?k=1'),
      ).toBe('https://rpc.example.com:8443');
    });

    it('should not throw on invalid URLs', () => {
      expect(redactUrl('not a url')).toBe('<invalid url>');
    });
  });
});
