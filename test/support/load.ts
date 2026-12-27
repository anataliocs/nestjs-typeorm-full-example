import {
  ContenderContainer,
  Scenario,
  SpamOptions,
  type RpcTarget,
  type SpamResult,
} from '@hellaweb3/contender-testcontainers-nodejs';

/**
 * Background load on anvil from flashbots/contender.
 *
 *   contender ──JSON-RPC spam──▶ anvil:8545 ◀── app under test
 *
 * contender runs in its own container on anvil's Docker network and sends real
 * transfers. The load node mines on an interval (LOAD_BLOCK_TIME), so the
 * burst lands as a few blocks holding several transactions each.
 */

/** Short burst: 3 s at 10 tx/s. */
export const LOAD_SECONDS = 3;
export const LOAD_TPS = 10;

/** anvil `--block-time` for the load node, in seconds. */
export const LOAD_BLOCK_TIME = 1;

/**
 * Balance contender tops each of its spam accounts up to. Its 0.01 ETH default
 * is below what anvil's fees cost, and contender refuses to start.
 */
export const LOAD_MIN_BALANCE = '1 eth';

/**
 * Per-test budget: container start, funding, the burst, and confirmation of
 * the last transactions a block or two later.
 */
export const LOAD_TEST_TIMEOUT_MS = 90_000;

/** Runs one contender burst against `target` and resolves with its totals. */
export function runLoad(
  target: RpcTarget,
  privateKey: string,
): Promise<SpamResult> {
  return new ContenderContainer(
    new SpamOptions()
      .withScenario(Scenario.Transfers)
      .withPrivateKeys(privateKey)
      .withMinBalance(LOAD_MIN_BALANCE)
      .burst({ seconds: LOAD_SECONDS, tps: LOAD_TPS }),
  )
    .withTarget(target)
    .run();
}
