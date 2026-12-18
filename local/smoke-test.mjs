// @ts-check
/**
 * End-to-end smoke test against a running `pnpm start:local` app.
 * Run by `pnpm test:local`, or directly: `node local/smoke-test.mjs [baseUrl]`.
 */
import WebSocket from 'ws';

const TIMEOUT_MS = 20_000;

/**
 * @typedef {import('./mocks/json-rpc.mjs').JsonRpcServer} JsonRpcServer
 * @typedef {Record<'ethereum' | 'solana' | 'bitcoin', { primary: JsonRpcServer, fallback: JsonRpcServer }>} RpcNodes
 */

/**
 * @param {string} baseUrl e.g. http://127.0.0.1:3000
 * @param {{ rpcNodes?: RpcNodes }} [options] Mock RPC nodes for failover
 *   checks (only available when run by `pnpm test:local`).
 * @returns {Promise<boolean>} true when every check passed.
 */
export async function runSmokeTest(baseUrl, { rpcNodes } = {}) {
  const wsUrl = baseUrl.replace(/^http/, 'ws');
  /** @type {Array<[string, string | null]>} */
  const results = [];

  /**
   * @param {string} name
   * @param {() => Promise<string | void>} fn Returns a short detail string.
   */
  const check = async (name, fn) => {
    try {
      const detail = await withTimeout(fn(), TIMEOUT_MS, name);
      results.push([name, null]);
      console.log(`  \u2714 ${name}${detail ? `  ${detail}` : ''}`);
    } catch (err) {
      results.push([name, /** @type {Error} */ (err).message]);
      console.log(`  \u2718 ${name}  ${/** @type {Error} */ (err).message}`);
    }
  };

  const get = async (/** @type {string} */ path) => {
    const res = await fetch(baseUrl + path);
    const text = await res.text();
    if (!res.ok) throw new Error(`GET ${path} -> ${res.status} ${text}`);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  };
  const gql = async (/** @type {string} */ query) => {
    const res = await fetch(`${baseUrl}/graphql`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    const body = await res.json();
    if (body.errors) throw new Error(`GraphQL: ${body.errors[0].message}`);
    return body.data;
  };

  console.log('REST');
  for (const chain of ['ethers', 'solkit', 'bitcoin', 'peaq', 'wormhole']) {
    await check(`GET /v1/${chain}/server-status`, async () => {
      assert((await get(`/v1/${chain}/server-status`)) === 'Connected', 'not Connected');
    });
  }
  for (const chain of ['ethers', 'solkit', 'bitcoin']) {
    await check(`GET /v1/${chain}/block-number`, async () => {
      const { blockNumber } = await get(`/v1/${chain}/block-number`);
      assert(Number(blockNumber) > 0, `blockNumber=${blockNumber}`);
      return `blockNumber=${blockNumber}`;
    });
    await check(`GET /v1/${chain}/finalized-block`, async () => {
      const block = await get(`/v1/${chain}/finalized-block`);
      assert(block.hash && block.date, JSON.stringify(block));
      return `blockNumber=${block.blockNumber}`;
    });
  }
  await check('GET /v1/reap/balance', async () => {
    assert((await get('/v1/reap/balance')).availableBalance, 'no balance');
  });
  await check('User CRUD (PostgreSQL)', async () => {
    const res = await fetch(`${baseUrl}/user`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ firstName: 'Smoke', lastName: 'Test' }),
    });
    const { id } = await res.json();
    assert((await get(`/user/${id}`)).firstName === 'Smoke', 'user not persisted');
    await fetch(`${baseUrl}/user/${id}`, { method: 'DELETE' });
    return `id=${id}`;
  });

  console.log('GraphQL');
  await check('getBlockByNumber (ethers)', async () => {
    const { blockNumber } = await get('/v1/ethers/finalized-block');
    const data = await gql(`{ getBlockByNumber(blockNumber: ${blockNumber}) { hash } }`);
    assert(data.getBlockByNumber.hash, 'no hash');
  });
  await check('getSolanaBlockByNumber (solkit)', async () => {
    const data = await gql('{ getSolanaBlockByNumber(blockNumber: "380000000") { hash transactionCount } }');
    assert(data.getSolanaBlockByNumber.hash, 'no hash');
  });
  await check('getBitcoinBlockByNumber matches REST finalized block', async () => {
    const finalized = await get('/v1/bitcoin/finalized-block');
    const data = await gql(
      `{ getBitcoinBlockByNumber(blockNumber: ${finalized.blockNumber}) { blockNumber hash creationDate nonce transactionCount } }`,
    );
    const block = data.getBitcoinBlockByNumber;
    assert(block.hash === finalized.hash, `hash ${block.hash} != ${finalized.hash}`);
    assert(block.creationDate === finalized.date, 'date mismatch');
    assert(block.transactionCount >= 1, 'no coinbase transaction');
    return `height=${block.blockNumber} txs=${block.transactionCount}`;
  });
  await check('getBitcoinBlockByNumber returns null above the tip', async () => {
    const data = await gql('{ getBitcoinBlockByNumber(blockNumber: 99999999) { hash } }');
    assert(data.getBitcoinBlockByNumber === null, 'expected null');
  });

  console.log('SSE');
  await check('/bitcoin/sse/finalized-blocks matches REST', async () => {
    const finalized = await get('/v1/bitcoin/finalized-block');
    const [{ data: event }] = await readSse(`${baseUrl}/bitcoin/sse/finalized-blocks`, 1);
    // A block may be mined in between; the stream must be at least as recent.
    assert(event.blockNumber >= finalized.blockNumber && event.hash, JSON.stringify(event));
    return `blockNumber=${event.blockNumber}`;
  });
  await check('/bitcoin/sse/block-number streams a newly mined block', async () => {
    const events = await readSse(`${baseUrl}/bitcoin/sse/block-number`, 2);
    assertSequential(events);
    return events.map((e) => e.data.blockNumber).join(' -> ');
  });
  await check('/ethers/sse/block-number', async () => {
    const [{ data: event }] = await readSse(`${baseUrl}/ethers/sse/block-number`, 1);
    assert(event.blockNumber > 0, JSON.stringify(event));
  });
  await check('/solkit/sse/block-number indexes every height in order', async () => {
    const events = await readSse(`${baseUrl}/solkit/sse/block-number`, 6);
    assertSequential(events);
    return `ids ${events[0].id}..${events.at(-1)?.id}`;
  });
  await check('/solkit/sse/finalized-blocks indexes slots in order, skipping empty slots', async () => {
    // The mock skips every 20th slot: 21 consecutive blocks span at least one.
    const events = await readSse(`${baseUrl}/solkit/sse/finalized-blocks`, 21);
    const slots = events.map((e) => Number(e.id));
    assert(slots.every((slot, i) => i === 0 || slot > slots[i - 1]), `not ascending: ${slots}`);
    assert(slots.every((slot) => slot % 20 !== 7), `emitted a skipped slot: ${slots}`);
    const passedOver = slots.filter((slot, i) => i > 0 && slot !== slots[i - 1] + 1);
    assert(passedOver.length > 0, `no skipped slot in range: ${slots}`);
    const heights = events.map((e) => Number(e.data.blockNumber));
    assert(heights.every((h, i) => i === 0 || h === heights[i - 1] + 1), `heights not contiguous: ${heights}`);
    return `slots ${slots[0]}..${slots.at(-1)}`;
  });

  console.log('WebSocket');
  await check('bitcoin-subscribe-blocks finalized-blocks', async () => {
    const [msg] = await readWs(wsUrl, 'bitcoin-subscribe-blocks', 'finalized-blocks', 1);
    assert(msg.type === 'events' && msg.data.hash, JSON.stringify(msg));
    return `blockNumber=${msg.data.blockNumber}`;
  });
  await check('bitcoin-subscribe-blocks block-number streams a newly mined block', async () => {
    const msgs = await readWs(wsUrl, 'bitcoin-subscribe-blocks', 'block-number', 2);
    assert(msgs[1].data.blockNumber > msgs[0].data.blockNumber, JSON.stringify(msgs));
    return msgs.map((m) => m.data.blockNumber).join(' -> ');
  });
  await check('bitcoin-subscribe-blocks rejects an unknown topic', async () => {
    const [msg] = await readWs(wsUrl, 'bitcoin-subscribe-blocks', 'mempool', 1);
    assert(msg.event === 'error', JSON.stringify(msg));
  });

  if (rpcNodes) {
    console.log('Failover');
    /**
     * Run `fn` while the primary node of `chain` is in `mode`, and check the
     * fallback served requests meanwhile.
     *
     * @param {keyof RpcNodes} chain
     * @param {'down' | 'hang'} mode
     * @param {() => Promise<string | void>} fn
     */
    const withPrimary = async (chain, mode, fn) => {
      const { primary, fallback } = rpcNodes[chain];
      const before = fallback.requestCount;
      primary.setMode(mode);
      try {
        const detail = await fn();
        const served = fallback.requestCount - before;
        assert(served > 0, 'fallback provider was not used');
        return `${detail ?? ''} (fallback served ${served} request(s))`.trim();
      } finally {
        primary.setMode('ok');
      }
    };

    await check('bitcoin: primary down -> REST served by the fallback', () =>
      withPrimary('bitcoin', 'down', async () => {
        const { blockNumber } = await get('/v1/bitcoin/block-number');
        return `blockNumber=${blockNumber}`;
      }),
    );
    await check('bitcoin: SSE keeps indexing new blocks through a primary outage', () =>
      withPrimary('bitcoin', 'down', async () => {
        const events = await readSse(`${baseUrl}/bitcoin/sse/block-number`, 2);
        assertSequential(events);
        return events.map((e) => e.data.blockNumber).join(' -> ');
      }),
    );
    await check('ethereum: hanging primary -> timeout, then answered by the fallback', () =>
      withPrimary('ethereum', 'hang', async () => {
        const started = Date.now();
        const { blockNumber } = await get('/v1/ethers/block-number');
        return `blockNumber=${blockNumber} in ${Date.now() - started}ms`;
      }),
    );
    await check('solana: primary down -> WebSocket stream served by the fallback', () =>
      withPrimary('solana', 'down', async () => {
        const msgs = await readWs(wsUrl, 'solkit-subscribe-blocks', 'block-number', 3);
        const heights = msgs.map((m) => Number(m.data.blockNumber));
        assert(heights.every((h, i) => i === 0 || h === heights[i - 1] + 1), `not sequential: ${heights}`);
        return heights.join(' -> ');
      }),
    );
    await check('bitcoin: fails back to the primary after the failback window', async () => {
      const { primary } = rpcNodes.bitcoin;
      const before = primary.requestCount;
      const started = Date.now();
      // BITCOIN_RPC_FAILBACK_MS is 15s in local mode.
      while (primary.requestCount === before) {
        assert(Date.now() - started < 19_000, 'primary was not used again');
        await get('/v1/bitcoin/block-number');
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
      return `after ${Math.round((Date.now() - started) / 1000)}s`;
    });
  } else {
    console.log('Failover checks skipped (run `pnpm test:local` to include them)');
  }

  const failed = results.filter(([, error]) => error !== null);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  return failed.length === 0;
}

/**
 * Read `count` SSE events.
 *
 * @param {string} url
 * @param {number} count
 * @returns {Promise<Array<{ id: string, data: any }>>}
 */
async function readSse(url, count) {
  const controller = new AbortController();
  const res = await fetch(url, {
    headers: { Accept: 'text/event-stream' },
    signal: controller.signal,
  });
  assert(res.ok && res.body, `SSE ${url} -> ${res.status}`);
  const events = [];
  let buffer = '';
  const decoder = new TextDecoder();
  try {
    for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (
      /** @type {unknown} */ (res.body)
    )) {
      buffer += decoder.decode(chunk, { stream: true });
      let boundary;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const lines = buffer.slice(0, boundary).split('\n');
        const field = (/** @type {string} */ name) =>
          lines
            .filter((line) => line.startsWith(`${name}:`))
            .map((line) => line.slice(name.length + 1).trim())
            .join('\n');
        buffer = buffer.slice(boundary + 2);
        const data = field('data');
        if (data) events.push({ id: field('id'), data: JSON.parse(data) });
        if (events.length >= count) return events;
      }
    }
  } finally {
    controller.abort();
  }
  throw new Error(`SSE stream ended after ${events.length} events`);
}

/**
 * Subscribe over WebSocket and read `count` messages.
 *
 * @param {string} url
 * @param {string} event
 * @param {string} topic
 * @param {number} count
 * @returns {Promise<any[]>}
 */
function readWs(url, event, topic, count) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    /** @type {any[]} */
    const messages = [];
    ws.on('open', () => ws.send(JSON.stringify({ event, data: { client: 'smoke-test', topic } })));
    ws.on('message', (raw) => {
      messages.push(JSON.parse(String(raw)));
      if (messages.length >= count) {
        ws.close();
        resolve(messages);
      }
    });
    ws.on('error', reject);
  });
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @param {string} name
 * @returns {Promise<T>}
 */
function withTimeout(promise, ms, name) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms (${name})`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * SSE events must carry consecutive ids (block heights) matching the data.
 *
 * @param {Array<{ id: string, data: { blockNumber: number | string } }>} events
 */
function assertSequential(events) {
  events.forEach(({ id, data }, i) => {
    assert(Number(id) === Number(data.blockNumber), `id ${id} != blockNumber ${data.blockNumber}`);
    if (i > 0) {
      assert(Number(id) === Number(events[i - 1].id) + 1, `ids not consecutive: ${events.map((e) => e.id)}`);
    }
  });
}

/**
 * @param {unknown} condition
 * @param {string} message
 * @returns {asserts condition}
 */
function assert(condition, message) {
  if (!condition) throw new Error(message);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const ok = await runSmokeTest(process.argv[2] ?? 'http://127.0.0.1:3000');
  process.exit(ok ? 0 : 1);
}
