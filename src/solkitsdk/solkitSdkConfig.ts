import { StreamingSdkConfig } from '../sdk/sdk-config';

export interface SolkitSdkConfig extends StreamingSdkConfig {
  /** JSON-RPC URL. Env: `SOLKIT_RPC_SERVER_URL`. @see https://www.solanakit.com/docs/getting-started/setup */
  rpcServerUrl: string;
  /** PubSub WebSocket URL. Env: `SOLKIT_WS_SERVER_URL`. */
  wsServerUrl: string;
  /** Label for logs. */
  network: string;
  /** Prefix for the API key (`SOLKIT_RPC_API_KEY`), e.g. `?api-key=`. Env: `SOLKIT_RPC_PROVIDER_KEY_PREFIX`. */
  providerKeyPrefix: string;
}
