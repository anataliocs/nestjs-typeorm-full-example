export interface PeaqSdkConfig {
  /**
   * Substrate node WebSocket URL (`ws://` or `wss://`; the SDK uses Polkadot's
   * `WsProvider`). Env `PEAQ_WSS_SERVER_URL` overrides it.
   * @see https://docs.peaq.xyz/build/getting-started/connecting-to-peaq
   */
  wssServerUrl: string;
}
