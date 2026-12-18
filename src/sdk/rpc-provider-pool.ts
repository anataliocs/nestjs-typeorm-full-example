import { Logger } from '@nestjs/common';
import {
  catchError,
  defer,
  finalize,
  lastValueFrom,
  Observable,
  of,
  retry,
  throwError,
  timeout,
  timer,
} from 'rxjs';
import { backoffDelayMs, RpcResilienceConfig } from './rpc-resilience';

export interface RpcProvider<TClient> {
  /** Log-safe label, e.g. `primary (https://host)`. Never contains secrets. */
  name: string;
  client: TClient;
}

/** A single attempt exceeded `timeoutMs` and was aborted. */
export class RpcTimeoutError extends Error {
  constructor(operation: string, provider: string, timeoutMs: number) {
    super(`${operation} timed out after ${timeoutMs}ms on ${provider}`);
    this.name = RpcTimeoutError.name;
  }
}

/** Every attempt failed; `cause` is the last error. */
export class RpcUnavailableError extends Error {
  constructor(
    operation: string,
    readonly attempts: number,
    cause: unknown,
  ) {
    super(
      `${operation} failed after ${attempts} attempt(s): ${errorMessage(cause)}`,
      { cause },
    );
    this.name = RpcUnavailableError.name;
  }
}

export interface RpcProviderPoolOptions {
  logger: Logger;
  /** `false` for node answers (e.g. "height out of range"): returned without retry. Default: retry all. */
  isRetryable?: (error: unknown) => boolean;
  /** Clock, for tests. */
  now?: () => number;
  /** Randomness for backoff jitter, for tests. */
  random?: () => number;
}

export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * Interchangeable RPC providers (primary, then fallbacks) with timeouts,
 * hotswap failover and exponential backoff.
 *
 * - Each attempt runs on the active provider and is aborted after `timeoutMs`.
 * - A retryable failure switches the (shared) active provider to the next one
 *   and retries there immediately; once every provider failed, retries back
 *   off exponentially with jitter.
 * - The primary is tried again `failbackMs` after failing over.
 */
export class RpcProviderPool<TClient> {
  private readonly providers: RpcProvider<TClient>[];
  private readonly isRetryable: (error: unknown) => boolean;
  private readonly now: () => number;
  private readonly random: () => number;
  private activeIndex = 0;
  private failedOverAt = 0;

  constructor(
    providers: RpcProvider<TClient>[],
    private readonly config: RpcResilienceConfig,
    private readonly options: RpcProviderPoolOptions,
  ) {
    if (providers.length === 0) {
      throw new Error('RpcProviderPool requires at least one provider.');
    }
    this.providers = [...providers];
    this.isRetryable = options.isRetryable ?? (() => true);
    this.now = options.now ?? Date.now;
    this.random = options.random ?? Math.random;
  }

  /** Provider that the next request will use. */
  get active(): RpcProvider<TClient> {
    return this.providers[this.activeIndex];
  }

  get all(): readonly RpcProvider<TClient>[] {
    return this.providers;
  }

  /** Remove a fallback (e.g. one serving another chain); the primary is kept. */
  remove(provider: RpcProvider<TClient>): void {
    const index = this.providers.indexOf(provider);
    if (index <= 0) return;
    this.providers.splice(index, 1);
    if (this.activeIndex >= index) {
      this.activeIndex = Math.max(0, this.activeIndex - 1);
    }
  }

  /** Promise form of {@link execute$}. */
  execute<R>(
    operation: string,
    request: (client: TClient, signal: AbortSignal) => Promise<R>,
  ): Promise<R> {
    return lastValueFrom(this.execute$(operation, request));
  }

  /**
   * Run `request` with timeout, failover and backoff (cold: sent on subscribe).
   *
   * @param operation Name used in logs and errors.
   * @param request Gets the client and an `AbortSignal` fired on timeout/unsubscribe.
   */
  execute$<R>(
    operation: string,
    request: (client: TClient, signal: AbortSignal) => Promise<R>,
  ): Observable<R> {
    return defer(() => {
      const tried = new Set<number>();
      let backoffRound = 0;
      let attempts = 0;

      const attempt$ = defer(() => {
        this.failBackIfDue();
        const index = this.activeIndex;
        const provider = this.providers[index];
        const controller = new AbortController();
        tried.add(index);
        attempts++;

        return defer(() => request(provider.client, controller.signal)).pipe(
          timeout({
            first: this.config.timeoutMs,
            with: () =>
              throwError(
                () =>
                  new RpcTimeoutError(
                    operation,
                    provider.name,
                    this.config.timeoutMs,
                  ),
              ),
          }),
          // Cancel the underlying request on timeout or unsubscribe.
          finalize(() => controller.abort()),
          catchError((error: unknown) => {
            if (this.isRetryable(error)) {
              this.failover(index, operation, error);
            }
            return throwError(() => error);
          }),
        );
      });

      return attempt$.pipe(
        retry({
          count: this.config.maxRetries,
          delay: (error: unknown) => {
            if (!this.isRetryable(error)) return throwError(() => error);
            const delayMs = tried.has(this.activeIndex)
              ? backoffDelayMs(++backoffRound, this.config, this.random)
              : 0;
            this.options.logger.warn(
              `${operation} attempt ${attempts} failed: ${errorMessage(error)}; retrying on ${this.active.name} in ${delayMs}ms`,
            );
            // Hotswap to an untried provider resubscribes synchronously.
            return delayMs === 0 ? of(null) : timer(delayMs);
          },
        }),
        catchError((error: unknown) =>
          throwError(() =>
            this.isRetryable(error)
              ? new RpcUnavailableError(operation, attempts, error)
              : error,
          ),
        ),
      );
    });
  }

  /** Hot-swap to the next provider if `index` is still the active one. */
  private failover(index: number, operation: string, error: unknown): void {
    if (this.providers.length < 2 || index !== this.activeIndex) return;
    const failed = this.providers[index];
    this.activeIndex = (index + 1) % this.providers.length;
    this.failedOverAt = this.now();
    this.options.logger.warn(
      `RPC failover: ${failed.name} failed ${operation} (${errorMessage(error)}); switched to ${this.active.name}`,
    );
  }

  private failBackIfDue(): void {
    if (
      this.activeIndex !== 0 &&
      this.now() - this.failedOverAt >= this.config.failbackMs
    ) {
      this.activeIndex = 0;
      this.options.logger.log(
        `RPC failback: retrying primary ${this.active.name}`,
      );
    }
  }
}
