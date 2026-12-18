// @ts-check
import http from 'node:http';

/** JSON-RPC error thrown by mock method handlers. */
export class JsonRpcError extends Error {
  /**
   * @param {number} code JSON-RPC error code.
   * @param {string} message Error message.
   */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export const METHOD_NOT_FOUND = -32601;
export const INTERNAL_ERROR = -32603;

/**
 * @typedef {(params: any) => unknown | Promise<unknown>} JsonRpcMethod
 *
 * @typedef {object} JsonRpcServerOptions
 * @property {string} name Used in log lines.
 * @property {Record<string, JsonRpcMethod>} methods Handlers by method name.
 * @property {'1.0' | '2.0'} [version] JSON-RPC version echoed in responses.
 * @property {number} [errorStatus] HTTP status for single (non-batch) error
 *   responses. Bitcoin Core uses 500, most other nodes use 200.
 * @property {(req: http.IncomingMessage) => boolean} [authorize] Return false to reply 401.
 * @property {(line: string) => void} [log]
 */

/**
 * Fault injection for failover tests:
 * `ok` serves requests, `down` replies HTTP 503, `hang` never replies.
 *
 * @typedef {'ok' | 'down' | 'hang'} NodeMode
 *
 * @typedef {http.Server & {
 *   setMode: (mode: NodeMode) => void,
 *   readonly mode: NodeMode,
 *   readonly requestCount: number,
 * }} JsonRpcServer
 */

/**
 * Minimal JSON-RPC over HTTP server supporting single and batch requests,
 * with fault injection (`setMode`).
 *
 * @param {JsonRpcServerOptions} options
 * @returns {JsonRpcServer}
 */
export function createJsonRpcServer({
  name,
  methods,
  version = '2.0',
  errorStatus = 200,
  authorize = () => true,
  log = () => {},
}) {
  /** @param {any} request */
  const handle = async (request) => {
    const id = request?.id ?? null;
    const reply = (/** @type {object} */ body) =>
      version === '2.0' ? { jsonrpc: '2.0', id, ...body } : { id, ...body };

    const method = methods[request?.method];
    if (!method) {
      log(`${name} <- ${request?.method} (method not found)`);
      return reply({
        result: null,
        error: { code: METHOD_NOT_FOUND, message: 'Method not found' },
      });
    }
    try {
      const result = await method(request.params ?? []);
      return reply(version === '2.0' ? { result } : { result, error: null });
    } catch (err) {
      const code = err instanceof JsonRpcError ? err.code : INTERNAL_ERROR;
      return reply({
        result: null,
        error: { code, message: /** @type {Error} */ (err).message },
      });
    }
  };

  /** @type {NodeMode} */
  let mode = 'ok';
  let requestCount = 0;

  const server = http.createServer((req, res) => {
    if (mode === 'hang') return; // never answer; closed on shutdown
    if (mode === 'down') {
      res.writeHead(503, { 'Content-Type': 'text/plain' }).end('Service Unavailable');
      return;
    }
    requestCount++;
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }
    if (!authorize(req)) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="jsonrpc"' }).end();
      return;
    }

    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => (body += chunk));
    req.on('end', async () => {
      let parsed;
      try {
        parsed = JSON.parse(body);
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ id: null, error: { code: -32700, message: 'Parse error' } }),
        );
        return;
      }

      const isBatch = Array.isArray(parsed);
      const responses = await Promise.all(
        (isBatch ? parsed : [parsed]).map(handle),
      );
      const status =
        !isBatch && responses[0].error ? errorStatus : 200;
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(isBatch ? responses : responses[0]));
    });
  });

  return Object.defineProperties(server, {
    setMode: {
      value: (/** @type {NodeMode} */ next) => {
        mode = next;
        log(`${name} mode: ${next}`);
      },
    },
    mode: { get: () => mode },
    requestCount: { get: () => requestCount },
  });
}

/**
 * Listen on `host:port`, rejecting with a clear message if the port is taken.
 *
 * @param {import('node:net').Server} server
 * @param {number} port
 * @param {string} [host]
 * @returns {Promise<void>}
 */
export function listen(server, port, host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const onError = (/** @type {NodeJS.ErrnoException} */ err) =>
      reject(
        err.code === 'EADDRINUSE'
          ? new Error(`Port ${host}:${port} is already in use`)
          : err,
      );
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      resolve();
    });
  });
}

/**
 * Close a server, resolving once all connections are closed.
 *
 * @param {import('node:net').Server} server
 * @returns {Promise<void>}
 */
export function close(server) {
  return new Promise((resolve) => {
    if (!server.listening) return resolve();
    if ('closeAllConnections' in server) {
      /** @type {http.Server} */ (server).closeAllConnections();
    }
    server.close(() => resolve());
  });
}
