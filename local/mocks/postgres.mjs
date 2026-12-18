// @ts-check
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

/**
 * PostgreSQL (PGlite, Postgres compiled to WASM) served over the Postgres wire
 * protocol, so TypeORM connects with the regular `pg` driver.
 *
 * @param {object} options
 * @param {number} options.port
 * @param {string} [options.host]
 * @param {string} [options.dataDir] Persist to this directory; in-memory when omitted.
 */
export async function startPostgres({ port, host = '127.0.0.1', dataDir }) {
  const db = await PGlite.create(dataDir);
  // TypeORM's `pg` pool opens up to 10 connections; queries are serialized by PGlite.
  const server = new PGLiteSocketServer({ db, port, host, maxConnections: 20 });
  try {
    await server.start();
  } catch (err) {
    await db.close();
    throw /** @type {NodeJS.ErrnoException} */ (err).code === 'EADDRINUSE'
      ? new Error(`Port ${host}:${port} is already in use`)
      : err;
  }
  const { rows } = await db.query('select version()');
  return {
    version: /** @type {{ version: string }} */ (rows[0]).version.split(' on ')[0],
    async stop() {
      await server.stop();
      await db.close();
    },
  };
}
