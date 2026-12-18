import {
  createServer,
  IncomingMessage,
  Server,
  ServerResponse,
} from 'node:http';
import { AddressInfo } from 'node:net';

export type JsonRpcRequest = { id: unknown; method: string; params: unknown[] };

/**
 * Returns the JSON-RPC `result`, or `{ error: { code, message } }` for a
 * JSON-RPC error response.
 */
export type JsonRpcHandler = (method: string, params: unknown[]) => unknown;

export type TestNodeMode = 'ok' | 'down' | 'hang';

export interface JsonRpcTestServer {
  url: string;
  /** Every request received, in order (batches flattened). */
  requests: JsonRpcRequest[];
  /** `down`: HTTP 503, `hang`: never respond. */
  setMode(mode: TestNodeMode): void;
  close(): Promise<void>;
}

/**
 * Local JSON-RPC 2.0 node for SDK tests (supports batches). Runs on an
 * ephemeral 127.0.0.1 port: no external network access.
 */
export async function startJsonRpcTestServer(
  handler: JsonRpcHandler,
): Promise<JsonRpcTestServer> {
  let mode: TestNodeMode = 'ok';
  const requests: JsonRpcRequest[] = [];

  const server: Server = createServer(
    (req: IncomingMessage, res: ServerResponse) => {
      let body = '';
      req.on('data', (chunk: Buffer) => (body += chunk.toString()));
      req.on('end', () => {
        if (mode === 'hang') return;
        if (mode === 'down') {
          res.writeHead(503).end('Service Unavailable');
          return;
        }
        const parsed = JSON.parse(body) as JsonRpcRequest | JsonRpcRequest[];
        const batch = Array.isArray(parsed) ? parsed : [parsed];
        requests.push(...batch);
        const replies = batch.map(({ id, method, params }) => {
          const result = handler(method, params ?? []);
          return result !== null &&
            typeof result === 'object' &&
            'error' in result
            ? { jsonrpc: '2.0', id, error: result.error }
            : { jsonrpc: '2.0', id, result };
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(Array.isArray(parsed) ? replies : replies[0]));
      });
    },
  );

  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}/`,
    requests,
    setMode: (next) => (mode = next),
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/** URL of a port with nothing listening (connection refused). */
export async function unusedUrl(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}/`;
}
