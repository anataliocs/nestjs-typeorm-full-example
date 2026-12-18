import {
  BitcoinRpcClient,
  BitcoinRpcError,
  RPC_INVALID_PARAMETER,
} from './bitcoin.rpc.client';
import {
  GENESIS_HASH,
  jsonRpcResponse,
} from './__testutil__/bitcoin.testhelper';

const RPC_URL = 'https://btc.example.com/rpc/';
const API_KEY = 'secretapikey123';

describe('BitcoinRpcClient', () => {
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  const lastRequest = () => {
    const [url, init] = fetchMock.mock.calls[0];
    return {
      url: url as string,
      init: init as RequestInit,
      headers: init?.headers as Record<string, string>,
      body: JSON.parse(init?.body as string) as {
        jsonrpc: string;
        id: number;
        method: string;
        params: unknown[];
      },
    };
  };

  describe('constructor', () => {
    it.each(['', 'not a url', '/relative/path'])(
      'should reject invalid url %p',
      (url) => {
        expect(() => new BitcoinRpcClient(url)).toThrow(
          'Bitcoin RPC URL is missing or invalid. Set BITCOIN_RPC_SERVER_URL.',
        );
      },
    );

    it('should not echo the url (which may contain an API key) on error', () => {
      let err: Error | undefined;
      try {
        new BitcoinRpcClient(`${API_KEY} invalid`);
      } catch (e) {
        err = e as Error;
      }
      expect(err).toBeInstanceOf(Error);
      expect(err?.message).not.toContain(API_KEY);
    });
  });

  describe('call()', () => {
    it('should POST a JSON-RPC request and return the result', async () => {
      fetchMock.mockResolvedValue(
        jsonRpcResponse({ result: 840000, error: null, id: 1 }),
      );
      const client = new BitcoinRpcClient(RPC_URL + API_KEY);

      await expect(client.call('getblockcount')).resolves.toBe(840000);

      const { url, init, headers, body } = lastRequest();
      expect(url).toBe(RPC_URL + API_KEY);
      expect(init.method).toBe('POST');
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers.Authorization).toBeUndefined();
      expect(body).toEqual({
        jsonrpc: '1.0',
        id: 1,
        method: 'getblockcount',
        params: [],
      });
    });

    it('should increment the request id', async () => {
      fetchMock.mockImplementation(() =>
        Promise.resolve(jsonRpcResponse({ result: 1, error: null })),
      );
      const client = new BitcoinRpcClient(RPC_URL);

      await client.call('getblockcount');
      await client.call('getblockcount');

      const ids = fetchMock.mock.calls.map(
        ([, init]) => (JSON.parse(init?.body as string) as { id: number }).id,
      );
      expect(ids).toEqual([1, 2]);
    });

    it('should move url credentials to a Basic Authorization header', async () => {
      fetchMock.mockResolvedValue(jsonRpcResponse({ result: 1, error: null }));
      const client = new BitcoinRpcClient(
        'http://rpcuser:p%40ss%3Aword@127.0.0.1:18443/',
      );

      await client.call('getblockcount');

      const { url, headers } = lastRequest();
      expect(url).toBe('http://127.0.0.1:18443/');
      expect(headers.Authorization).toBe(
        `Basic ${Buffer.from('rpcuser:p@ss:word').toString('base64')}`,
      );
    });

    it('should throw BitcoinRpcError with code for Bitcoin Core RPC errors (HTTP 500)', async () => {
      fetchMock.mockResolvedValue(
        jsonRpcResponse(
          {
            result: null,
            error: {
              code: RPC_INVALID_PARAMETER,
              message: 'Block height out of range',
            },
            id: 1,
          },
          500,
        ),
      );
      const client = new BitcoinRpcClient(RPC_URL);

      const err = (await client
        .call('getblockhash', [99999999])
        .catch((e: unknown) => e)) as BitcoinRpcError;
      expect(err).toBeInstanceOf(BitcoinRpcError);
      expect(err.code).toBe(RPC_INVALID_PARAMETER);
      expect(err.method).toBe('getblockhash');
      expect(err.message).toBe(
        'Bitcoin RPC getblockhash error -8: Block height out of range',
      );
    });

    it('should throw BitcoinRpcError for RPC errors returned with HTTP 200', async () => {
      fetchMock.mockResolvedValue(
        jsonRpcResponse({
          result: null,
          error: { code: -32601, message: 'Method not found' },
        }),
      );
      const client = new BitcoinRpcClient(RPC_URL);

      await expect(client.call('nosuchmethod')).rejects.toMatchObject({
        name: 'BitcoinRpcError',
        code: -32601,
      });
    });

    it('should throw BitcoinRpcError for HTTP errors without a JSON body', async () => {
      fetchMock.mockResolvedValue(
        new Response('', { status: 401, statusText: 'Unauthorized' }),
      );
      const client = new BitcoinRpcClient(RPC_URL);

      await expect(client.call('getblockcount')).rejects.toThrow(
        new BitcoinRpcError(
          'Bitcoin RPC getblockcount failed with HTTP 401 Unauthorized',
          'getblockcount',
        ),
      );
    });

    it('should wrap transport errors without leaking the url', async () => {
      const cause = new TypeError('fetch failed');
      fetchMock.mockRejectedValue(cause);
      const client = new BitcoinRpcClient(RPC_URL + API_KEY);

      const err = (await client
        .call('getblockcount')
        .catch((e: unknown) => e)) as BitcoinRpcError;
      expect(err).toBeInstanceOf(BitcoinRpcError);
      expect(err.message).toBe(
        'Bitcoin RPC getblockcount request failed: fetch failed',
      );
      expect(err.message).not.toContain(API_KEY);
      expect(err.cause).toBe(cause);
    });

    it('should abort requests that exceed the timeout', async () => {
      // Simulate a server that never responds until the request is aborted.
      fetchMock.mockImplementation(
        (_url, init) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () =>
              reject(init.signal?.reason as Error),
            );
          }),
      );
      const client = new BitcoinRpcClient(RPC_URL, 20);

      await expect(client.call('getblockcount')).rejects.toThrow(
        /^Bitcoin RPC getblockcount request failed: .*(timeout|timed out)/i,
      );
    });
  });

  describe('RPC methods', () => {
    let client: BitcoinRpcClient;

    beforeEach(() => {
      fetchMock.mockResolvedValue(
        jsonRpcResponse({ result: 'ok', error: null }),
      );
      client = new BitcoinRpcClient(RPC_URL);
    });

    it.each([
      ['getBlockchainInfo', [], 'getblockchaininfo', []],
      ['getBlockCount', [], 'getblockcount', []],
      ['getBlockHash', [840000], 'getblockhash', [840000]],
      [
        'getBlockHeaderHex',
        [GENESIS_HASH],
        'getblockheader',
        [GENESIS_HASH, false],
      ],
      ['getBlockHex', [GENESIS_HASH], 'getblock', [GENESIS_HASH, 0]],
    ] as const)(
      '%s() should send the expected RPC method and params',
      async (fn, args, method, params) => {
        await (client[fn] as (...a: unknown[]) => Promise<unknown>)(...args);

        const { body } = lastRequest();
        expect(body.method).toBe(method);
        expect(body.params).toEqual(params);
      },
    );
  });
});
