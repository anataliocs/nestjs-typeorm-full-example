import { Logger } from '@nestjs/common';
import {
  catchError,
  concatMap,
  defer,
  EMPTY,
  filter,
  from,
  map,
  MonoTypeOperatorFunction,
  Observable,
  of,
  repeat,
  ReplaySubject,
  share,
  tap,
  timer,
} from 'rxjs';
import { BlockPollingConfig } from '../sdk/block-polling';
import { errorMessage } from '../sdk/rpc-provider-pool';

/** A block and the height it was indexed at. */
export interface IndexedBlock<T> {
  height: number;
  block: T;
}

/** A block at or below the head is not available yet (e.g. a lagging fallback); retried next poll. */
export class BlockNotAvailableError extends Error {
  constructor(height: number) {
    super(`Block ${height} is not available yet`);
    this.name = BlockNotAvailableError.name;
  }
}

export interface BlockStreamOptions<T> {
  /** Used in logs, e.g. `bitcoin:finalized`. */
  name: string;
  logger: Logger;
  polling: BlockPollingConfig;
  /** Height of the newest block for this stream (tip or finalized). */
  fetchHead: () => Promise<number | null>;
  /** Block at a height; `null` if there is none (skipped slot), reject to retry next poll. */
  fetchBlock: (height: number) => Promise<T | null>;
  /** Clock, for tests. */
  now?: () => number;
}

/**
 * Polls a chain and emits every new block once, in height order. Never errors.
 *
 * - Sequential indexing: `concatMap` walks last indexed + 1 .. head, one block
 *   at a time (at most `maxCatchUpBlocks` per poll; older ones are skipped and
 *   logged). Starts at the current head and never goes backwards.
 * - Safe fallbacks (`catchError`): a failed head poll means "no new block"; a
 *   failed block stops the batch and is retried next poll (no gaps), then
 *   skipped after `maxBlockFailures` polls.
 * - Smart polling: the next poll is due `blockTimeMs` after the head last
 *   changed, clamped to `[minPollMs, maxPollMs]` (`maxPollMs` after a failed
 *   poll). Polls never overlap.
 *
 * Cold, per-subscription state; pipe through {@link shareLatest} to share it.
 */
export function createBlockStream<T>(
  options: BlockStreamOptions<T>,
): Observable<IndexedBlock<T>> {
  const { name, logger, polling } = options;
  const now = options.now ?? Date.now;

  return defer(() => {
    let lastIndexed: number | undefined;
    let lastHead: number | undefined;
    let lastHeadChangeAt = now();
    let headPollFailed = false;
    let failedHeight: number | undefined;
    let failedCount = 0;

    /** Heights to index for this poll, in order. */
    const plan = (head: number | null): number[] => {
      if (head === null) return [];
      if (lastIndexed === undefined) return [head];
      if (head <= lastIndexed) return [];

      const first = Math.max(
        lastIndexed + 1,
        head - polling.maxCatchUpBlocks + 1,
      );
      if (first > lastIndexed + 1) {
        logger.warn(
          `[${name}] ${first - lastIndexed - 1} block(s) behind the catch-up window; skipping ${lastIndexed + 1}-${first - 1}`,
        );
      }
      return Array.from({ length: head - first + 1 }, (_, i) => first + i);
    };

    const onBlockFailure = (height: number, error: unknown) => {
      failedCount = failedHeight === height ? failedCount + 1 : 1;
      failedHeight = height;
      if (failedCount >= polling.maxBlockFailures) {
        logger.error(
          `[${name}] skipping block ${height} after ${failedCount} failed attempts: ${errorMessage(error)}`,
        );
        lastIndexed = height;
        failedHeight = undefined;
        failedCount = 0;
      } else {
        logger.warn(
          `[${name}] block ${height} failed (${failedCount}/${polling.maxBlockFailures}), retrying next poll: ${errorMessage(error)}`,
        );
      }
    };

    const indexBlocks = (heights: number[]): Observable<IndexedBlock<T>> => {
      let current: number | undefined;
      return from(heights).pipe(
        concatMap((height) => {
          current = height;
          return defer(() => options.fetchBlock(height)).pipe(
            tap(() => {
              lastIndexed = height;
              if (failedHeight === height) failedHeight = undefined;
            }),
            // `null`: no block at this height (skipped slot); move on.
            filter((block): block is T => block !== null),
            map((block) => ({ height, block })),
          );
        }),
        // Safe fallback: stop this batch; the failed height is retried next poll.
        catchError((error: unknown) => {
          if (current !== undefined) onBlockFailure(current, error);
          return EMPTY;
        }),
      );
    };

    const poll$ = defer(() => options.fetchHead()).pipe(
      tap((head) => {
        if (head !== null && !Number.isSafeInteger(head)) {
          throw new Error(`invalid head height: ${String(head)}`);
        }
        headPollFailed = false;
        if (head !== null && (lastHead === undefined || head > lastHead)) {
          lastHead = head;
          lastHeadChangeAt = now();
        }
      }),
      // Safe fallback: a failed head poll means "no new block"; keep polling.
      catchError((error: unknown) => {
        headPollFailed = true;
        logger.error(`[${name}] head poll failed: ${errorMessage(error)}`);
        return of(null);
      }),
      concatMap((head) => indexBlocks(plan(head))),
    );

    const nextPollDelay = (): number => {
      if (headPollFailed) return polling.maxPollMs;
      const dueIn = polling.blockTimeMs - (now() - lastHeadChangeAt);
      return Math.min(polling.maxPollMs, Math.max(polling.minPollMs, dueIn));
    };

    // Self-scheduling loop: the next poll starts after the previous finished.
    return poll$.pipe(repeat({ delay: () => timer(nextPollDelay()) }));
  });
}

/** One poller for all subscribers; late ones get the latest block, polling stops with the last. */
export function shareLatest<T>(): MonoTypeOperatorFunction<T> {
  return share<T>({
    connector: () => new ReplaySubject<T>(1),
    resetOnError: true,
    resetOnComplete: true,
    resetOnRefCountZero: true,
  });
}
