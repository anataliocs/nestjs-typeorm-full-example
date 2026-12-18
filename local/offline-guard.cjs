// @ts-check
/**
 * Preloaded into the app by `pnpm start:local` (`node --require`).
 *
 * Blocks every outbound TCP connection that is not to a loopback address, so
 * local mode can never silently reach a real RPC node or API (for example
 * because of a key left in `.env`). Blocked attempts are logged once per host
 * and fail like a refused connection.
 *
 * Disable with LOCAL_OFFLINE_GUARD=0. When LOCAL_OFFLINE_GUARD_REPORT is set,
 * blocked targets are also appended to that file (used by `pnpm test:local`).
 */
'use strict';

const fs = require('node:fs');
const net = require('node:net');

if (process.env.LOCAL_OFFLINE_GUARD !== '0') {
  const LOOPBACK = new Set(['localhost', '::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1']);
  /** @param {string} host */
  const isLoopback = (host) =>
    LOOPBACK.has(host.toLowerCase()) || /^127\.\d+\.\d+\.\d+$/.test(host);

  const reported = new Set();
  const originalConnect = net.Socket.prototype.connect;

  /** @this {import('node:net').Socket} */
  net.Socket.prototype.connect = function guardedConnect(...args) {
    // `net.connect()` passes normalized `[options, callback]` arrays.
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const options =
      first !== null && typeof first === 'object'
        ? first
        : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined };

    // Unix domain sockets / named pipes are local by definition.
    if (options.path) return originalConnect.apply(this, args);

    const host = String(options.host ?? 'localhost');
    if (isLoopback(host)) return originalConnect.apply(this, args);

    const target = `${host}:${options.port}`;
    if (!reported.has(target)) {
      reported.add(target);
      if (process.env.LOCAL_OFFLINE_GUARD_REPORT) {
        fs.appendFileSync(process.env.LOCAL_OFFLINE_GUARD_REPORT, `${target}\n`);
      }
      process.emitWarning(
        `Blocked outbound connection to ${target} (local mode is offline; set LOCAL_OFFLINE_GUARD=0 to allow)`,
        { code: 'LOCAL_OFFLINE_GUARD' },
      );
    }
    const error = Object.assign(
      new Error(`connect ECONNREFUSED ${target} (blocked by local offline guard)`),
      { code: 'ECONNREFUSED', address: host, port: options.port },
    );
    process.nextTick(() => this.destroy(error));
    return this;
  };
}
