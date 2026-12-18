import { StreamingSdkConfig } from '../sdk/sdk-config';

/** `bitcoinjs-lib` networks. `testnet` also covers testnet4 and signet. */
export type BitcoinNetworkName = 'bitcoin' | 'testnet' | 'regtest';

export interface BitcoinSdkConfig extends StreamingSdkConfig {
  /**
   * Bitcoin Core compatible JSON-RPC URL (`bitcoind`, QuickNode, GetBlock, ...).
   * Basic auth may be embedded: `http://user:pass@127.0.0.1:8332`. Env: `BITCOIN_RPC_SERVER_URL`.
   */
  rpcServerUrl: string;
  /** Default `bitcoin` (mainnet). Env: `BITCOIN_NETWORK`. */
  network: BitcoinNetworkName;
  /** Appended to `rpcServerUrl`. Env: `BITCOIN_RPC_API_KEY`. */
  apiKey?: string;
  /** Confirmations after which a block is treated as finalized. Default 6. */
  finalityConfirmations?: number;
}
