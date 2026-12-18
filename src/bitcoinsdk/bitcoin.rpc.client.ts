/**
 * Parameter out of range, e.g. `getblockhash` above the tip.
 * @see https://github.com/bitcoin/bitcoin/blob/master/src/rpc/protocol.h
 */
export const RPC_INVALID_PARAMETER = -8;

/** Bitcoin Core is starting up (loading blocks, etc.); worth retrying. */
export const RPC_IN_WARMUP = -28;

export const DEFAULT_RPC_TIMEOUT_MS = 10_000;

export class BitcoinRpcError extends Error {
  constructor(
    message: string,
    readonly method: string,
    readonly code?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = BitcoinRpcError.name;
  }
}

type JsonRpcResponse<T> = {
  result?: T | null;
  error?: { code: number; message: string } | null;
};

/**
 * Subset of the `getblockchaininfo` response used by the SDK.
 * @see https://developer.bitcoin.org/reference/rpc/getblockchaininfo.html
 */
export type BlockchainInfo = {
  chain: string;
  blocks: number;
  bestblockhash: string;
};

/**
 * Minimal Bitcoin Core JSON-RPC client. `bitcoinjs-lib` has no network client:
 * this fetches raw chain data that `bitcoinjs-lib` decodes and verifies.
 * @see https://developer.bitcoin.org/reference/rpc/
 */
export class BitcoinRpcClient {
  private readonly url: string;
  private readonly headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  private requestId = 0;

  constructor(
    rpcUrl: string,
    private readonly timeoutMs: number = DEFAULT_RPC_TIMEOUT_MS,
  ) {
    let parsed: URL;
    try {
      parsed = new URL(rpcUrl);
    } catch {
      // Do not echo the URL: it may contain an API key or credentials.
      throw new Error(
        'Bitcoin RPC URL is missing or invalid. Set BITCOIN_RPC_SERVER_URL.',
      );
    }

    // `fetch` rejects URLs with embedded credentials, so move
    // `http://user:pass@host` style auth (bitcoind rpcuser/rpcpassword) to a header.
    if (parsed.username || parsed.password) {
      const credentials = `${decodeURIComponent(parsed.username)}:${decodeURIComponent(parsed.password)}`;
      this.headers.Authorization = `Basic ${Buffer.from(credentials).toString('base64')}`;
      parsed.username = '';
      parsed.password = '';
    }
    this.url = parsed.toString();
  }

  /**
   * Execute a JSON-RPC call.
   * @param signal Aborts the request (in addition to the client timeout).
   * @throws `BitcoinRpcError` on transport, HTTP or RPC failures.
   */
  async call<T>(
    method: string,
    params: unknown[] = [],
    signal?: AbortSignal,
  ): Promise<T> {
    const timeoutSignal = AbortSignal.timeout(this.timeoutMs);
    let response: Response;
    try {
      response = await fetch(this.url, {
        method: 'POST',
        headers: this.headers,
        body: JSON.stringify({
          jsonrpc: '1.0',
          id: ++this.requestId,
          method,
          params,
        }),
        signal: signal
          ? AbortSignal.any([timeoutSignal, signal])
          : timeoutSignal,
      });
    } catch (err) {
      throw new BitcoinRpcError(
        `Bitcoin RPC ${method} request failed: ${(err as Error).message}`,
        method,
        undefined,
        { cause: err },
      );
    }

    // Bitcoin Core returns RPC errors with a JSON body and a non-2xx status,
    // while auth failures (401) have an empty body.
    let body: JsonRpcResponse<T> | undefined;
    try {
      body = (await response.json()) as JsonRpcResponse<T>;
    } catch {
      body = undefined;
    }

    if (body?.error) {
      throw new BitcoinRpcError(
        `Bitcoin RPC ${method} error ${body.error.code}: ${body.error.message}`,
        method,
        body.error.code,
      );
    }
    if (!response.ok || body === undefined) {
      throw new BitcoinRpcError(
        `Bitcoin RPC ${method} failed with HTTP ${response.status} ${response.statusText}`,
        method,
      );
    }
    return body.result as T;
  }

  /** @see https://developer.bitcoin.org/reference/rpc/getblockchaininfo.html */
  getBlockchainInfo(signal?: AbortSignal): Promise<BlockchainInfo> {
    return this.call<BlockchainInfo>('getblockchaininfo', [], signal);
  }

  /** @see https://developer.bitcoin.org/reference/rpc/getblockcount.html */
  getBlockCount(signal?: AbortSignal): Promise<number> {
    return this.call<number>('getblockcount', [], signal);
  }

  /** @see https://developer.bitcoin.org/reference/rpc/getblockhash.html */
  getBlockHash(height: number, signal?: AbortSignal): Promise<string> {
    return this.call<string>('getblockhash', [height], signal);
  }

  /**
   * Serialized, hex-encoded 80 byte block header (`verbose=false`).
   * @see https://developer.bitcoin.org/reference/rpc/getblockheader.html
   */
  getBlockHeaderHex(blockHash: string, signal?: AbortSignal): Promise<string> {
    return this.call<string>('getblockheader', [blockHash, false], signal);
  }

  /**
   * Serialized, hex-encoded block including transactions (`verbosity=0`).
   * @see https://developer.bitcoin.org/reference/rpc/getblock.html
   */
  getBlockHex(blockHash: string, signal?: AbortSignal): Promise<string> {
    return this.call<string>('getblock', [blockHash, 0], signal);
  }
}
