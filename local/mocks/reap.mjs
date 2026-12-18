// @ts-check
import { randomUUID } from 'node:crypto';
import http from 'node:http';

/** @param {string} id @param {string} cardName @param {string} last4 */
const card = (id, cardName, last4) => ({
  id,
  cardName,
  secondaryCardName: 'Local',
  last4,
  cardType: 'virtual',
  availableCredit: '1000.00',
  status: 'ACTIVE',
  physicalCardStatus: 'NOT_PHYSICAL_CARD',
  shippingAddress: null,
  spendControl: {
    spendControlAmount: {
      dailySpent: '0.00',
      weeklySpent: '0.00',
      monthlySpent: '0.00',
      yearlySpent: '0.00',
      allTimeSpent: '0.00',
    },
    spendControlCap: {
      transactionLimit: '500.00',
      dailyLimit: '1000.00',
      weeklyLimit: '5000.00',
      monthlyLimit: '20000.00',
      yearlyLimit: '100000.00',
      allTimeLimit: '1000000.00',
    },
    atmControl: {
      dailyFrequency: '2',
      monthlyFrequency: '20',
      dailyWithdrawal: '200.00',
      monthlyWithdrawal: '2000.00',
    },
  },
  cardDesign: '11111111-1111-1111-1111-111111111111',
  threeDSForwarding: false,
  shippingInformation: { bulkShippingID: null, sku: null },
  bulkShippingID: null,
  meta: {
    id: randomUUID(),
    email: 'local@example.com',
    otpPhoneNumber: { dialCode: 1, phoneNumber: '5555550100' },
  },
});

/**
 * Reap card issuing API mock (`account/balance`, `cards`).
 * Requires the `x-reap-api-key` header, like the sandbox API.
 *
 * @param {object} [options]
 * @param {(line: string) => void} [options.log]
 */
export function createReapServer({ log = () => {} } = {}) {
  const cards = [card('00000000-0000-4000-8000-000000000001', 'Local User', '4242')];

  return http.createServer((req, res) => {
    const json = (/** @type {number} */ status, /** @type {unknown} */ body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };

    if (!req.headers['x-reap-api-key']) {
      return json(401, { message: 'Missing x-reap-api-key header' });
    }

    const path = new URL(req.url ?? '/', 'http://localhost').pathname.replace(/\/+$/, '');
    log(`reap <- ${req.method} ${path}`);

    if (req.method === 'GET' && path === '/account/balance') {
      return json(200, { availableBalance: '100000.00', availableToAllocate: '25000.00' });
    }
    if (req.method === 'GET' && path === '/cards') {
      return json(200, {
        items: cards,
        meta: {
          totalItems: cards.length,
          itemCount: cards.length,
          itemsPerPage: cards.length,
          totalPages: 1,
          currentPage: 1,
        },
      });
    }
    if (req.method === 'POST' && path === '/cards') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      req.on('end', () => {
        let input = {};
        try {
          input = JSON.parse(body || '{}');
        } catch {
          return json(400, { message: 'Invalid JSON body' });
        }
        const created = card(
          randomUUID(),
          /** @type {{ cardName?: string }} */ (input).cardName ?? 'Local Card',
          String(1000 + cards.length).slice(-4),
        );
        cards.push(created);
        json(201, { id: created.id });
      });
      return;
    }
    json(404, { message: `No mock for ${req.method} ${path}` });
  });
}
