import { StreamingSdkConfig } from '../sdk/sdk-config';

export interface EthersSdkConfig extends StreamingSdkConfig {
  /** JSON-RPC URL. Env: `ETHERS_RPC_SERVER_URL`. @see https://docs.ethers.org/v6/getting-started/#starting-connecting */
  rpcServerUrl: string;
  /** Label for logs; the chain id is detected from the node. */
  network: string;
  /** Appended to `rpcServerUrl`, e.g. `https://mainnet.infura.io/v3/` + key. Env: `ETHERS_RPC_API_KEY`. */
  apiKey?: string;
}
