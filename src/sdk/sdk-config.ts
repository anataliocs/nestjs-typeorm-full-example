import { NetworkPollingConfig } from './block-polling';
import { RpcResilienceConfig } from './rpc-resilience';

/** Provider failover, resilience and stream polling settings shared by the chain SDKs. */
export interface StreamingSdkConfig {
  /** Complete fallback provider URLs (incl. API key), tried in order. Env: `<PREFIX>_RPC_FALLBACK_URLS`. */
  fallbackRpcServerUrls?: string[];
  /** Timeout, retries, backoff and failback. Env: `<PREFIX>_RPC_*`. */
  resilience?: Partial<RpcResilienceConfig>;
  /** Block-time aware stream polling. Env: `<PREFIX>_*_POLL_MS`, `<PREFIX>_BLOCK_TIME_MS`, ... */
  polling?: Partial<NetworkPollingConfig>;
}
