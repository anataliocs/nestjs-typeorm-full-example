import type { Network, PlatformLoader } from '@wormhole-foundation/sdk';

export interface WormholeSdkConfig {
  /** `Mainnet`, `Testnet` or `Devnet`. @see https://wormhole.com/docs/tools/typescript-sdk/get-started/ */
  wormholeNetwork: Network;
  /** Platforms to load, e.g. `[evm, solana]`. @see https://wormhole.com/docs/products/reference/chain-ids/ */
  platformArray: PlatformLoader<any>[];
}
