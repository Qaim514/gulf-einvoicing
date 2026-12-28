import { addDays, dec, localDateTime, money } from '@gulf/core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ODOO_KEY, OdooDatabase } from '../../fake-provider/src/odoo.js';
import { SHOPIFY_SECRET, ShopifyShop } from '../../fake-provider/src/shopify.js';
import { priceOf } from '../src/modules/links/source.js';
import { newCompany, startApp, type TestApp, type TestCompany } from './helpers.js';

let app: TestApp;
let nextName = 1;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.stop());

const today = localDateTime('SA', new Date()).date;
const base = { paymentMeansCode: '30', importFrom: addDays(today, -7) };

/** An empty Odoo database or shop of its own for each test. */
function newOdoo(country: 'SA' | 'AE') {
  const databaseName = `odoo-${nextName++}`;
  const odoo = new OdooDatabase(country);
  app.provider.odoo.databases[databaseName] = odoo;
  const address = `${app.config.FAKE_PROVIDER_URL}/odoo`;
  return { odoo, input: { ...base, system: 'odoo', address, databaseName, apiKey: ODOO_KEY } };
}
function newShop(country: 'SA' | 'AE') {
  const clientId = `shop-${nextName++}`;
  const shop = new ShopifyShop(country);
  app.provider.shopify.shops[clientId] = shop;
  const address = `${app.config.FAKE_PROVIDER_URL}/shopify`;
  return { shop, input: { ...base, system: 'shopify', address, clientId, clientSecret: SHOPIFY_SECRET } };
}
async function connect(company: TestCompany, input: object) {
  const { status, body } = await company.client.post('/links', input);
  expect(status, JSON.stringify(body)).toBe(201);
  const id = body.id as string;
  return {
    id,
    run: async () => {
      const answer = await company.client.post(`/links/${id}/run`);
      expect(answer.status, answer.text).toBe(200);
      return answer.body as {
        created: number;
        hasMore: boolean;
        toCheck: { number: string; invoiceId: string | null; message: string }[];
      };
    },
    items: async () => (await company.client.get(`/links/${id}/items`)).body as any[],
  };
}
const invoiceOf = async (company: TestCompany, id: string) => {
  const { invoice, lines } = (await company.client.get(`/invoices/${id}`)).body;
  return { ...invoice, lines };
};
const countInvoices = async (company: TestCompany) =>
  (await company.client.get('/invoices')).body.total as number;

test('our price and discount always give the amount of the other system', () => {
  for (let index = 0; index < 5_000; index++) {
    const quantity = String(1 + (index % 97) / (index % 3 ? 1 : 4));
    const unitPrice = String((index * 7919) % 100_003) + `.${String(index % 1000).padStart(3, '0')}`;
    const net = money(
      dec(quantity)
        .times(unitPrice)
        .times(100 - (index % 40))
        .div(100),
    );
    for (const price of [unitPrice, null, '0.01']) {
      const line = priceOf({ quantity, net, unitPrice: price });
      expect(money(dec(money(dec(line.unitPrice).times(quantity))).minus(line.discountAmount))).toBe(net);
    }
  }
});

describe('advanced 10: Odoo', () => {
  test('posted invoices come in once, as drafts with the same amounts', async () => {
    const company = await newCompany(app, 'SA');
    const { odoo, input } = newOdoo('SA');
    const line = { name: '[CHAIR] Office chair\nBlack', product: 1, quantity: 3, price: 99.99 };
    odoo.addInvoice({ partner: 10, date: addDays(today, -8), lines: [line] });
    odoo.addInvoice({ partner: 10, date: today, state: 'draft', lines: [line] });
    odoo.addInvoice({ partner: 10, date: today, type: 'out_refund', lines: [line] });
    const move = odoo.addInvoice({
      partner: 10,
      date: addDays(today, -1),
      dueDate: addDays(today, 29),
      ref: 'PO-7781',
      lines: [
        { ...line, discount: 12.5 },
        { name: 'Consulting', product: 2, quantity: 2.5, price: 300, unit: 'Hours' },
        { name: 'Export', quantity: 1, price: 10, tax: 3 },
      ],
    });
    const link = await connect(company, input);
    const first = await link.run();
    expect(first).toEqual({ created: 1, toCheck: [], hasMore: false });

    const [item] = await link.items();
    expect(item).toMatchObject({ number: move['name'], state: 'imported', status: 'draft' });
    const invoice = await invoiceOf(company, item.invoiceId);
    expect(invoice).toMatchObject({
      status: 'draft',
      buyerType: 'business',
      supplyDate: addDays(today, -1),
      dueDate: addDays(today, 29),
      orderReference: 'PO-7781',
      note: `Odoo ${move['name']}`,
      grandTotal: money(move['amount_total'] as number),
    });
    expect(invoice.lines).toMatchObject([
      { name: 'Office chair', description: 'Black', kind: 'goods', unitCode: 'H87', netAmount: '262.47' },
      { name: 'Consulting', kind: 'service', unitCode: 'HUR', unitPrice: '300.000000', netAmount: '750.00' },
      { name: 'Export', taxCategory: 'Z', taxAmount: '0.00' },
    ]);
    const customers = (await company.client.get('/customers')).body;
    expect(customers.filter((one: any) => one.legalName === 'Najd Trading Company')).toMatchObject([
      { taxNumber: '310122393500003', city: 'Riyadh', district: 'Al Olaya', country: 'SA' },
    ]);

    // Nothing new, then one new invoice for the same customer.
    expect((await link.run()).created).toBe(0);
    odoo.addInvoice({ partner: 10, date: today, lines: [line] });
    expect((await link.run()).created).toBe(1);
    expect(await countInvoices(company)).toBe(2);
    expect((await company.client.get('/customers')).body).toHaveLength(customers.length);
  });

  test('a price with tax, other units, other money and strange taxes', async () => {
    const company = await newCompany(app, 'SA');
    const { odoo, input } = newOdoo('SA');
    odoo.tables['account.tax']!.push({
      id: 9,
      name: '10%',
      amount: 10,
      amount_type: 'percent',
      price_include: false,
    });
    const line = { name: 'Paper', quantity: 1, price: 517.5 };
    odoo.addInvoice({ partner: 11, date: today, lines: [{ ...line, tax: 2 }] });
    odoo.addInvoice({ partner: 10, date: today, lines: [{ ...line, unit: 'Dozens' }] });
    odoo.addInvoice({ partner: 10, date: today, currency: 'USD', lines: [line] });
    odoo.addInvoice({ partner: 10, date: today, lines: [{ ...line, tax: 9 }] });
    odoo.addInvoice({ partner: 10, date: today, lines: [line, { ...line, quantity: -1 }] });
    const link = await connect(company, input);
    const { created, toCheck } = await link.run();
    expect(created).toBe(4);
    expect(toCheck.map((one) => one.message)).toEqual([
      'Odoo counts "Paper" in Dozens. Check the unit.',
      'It is in USD. Enter the exchange rate.',
      'The total is 569.25 there and 595.13 here. Check the lines and the tax.',
      'It has a line below zero. Make this invoice by hand, with a discount on a line.',
    ]);
    const items = await link.items();
    const withTax = await invoiceOf(company, items.find((one) => one.state === 'imported').invoiceId);
    expect(withTax).toMatchObject({ buyerType: 'consumer', taxableTotal: '450.00', grandTotal: '517.50' });
  });

  test('a skipped invoice comes in after it was corrected in Odoo', async () => {
    const company = await newCompany(app, 'AE');
    const { odoo, input } = newOdoo('AE');
    const line = { name: 'Desk', quantity: 1, price: 100 };
    const move = odoo.addInvoice({ partner: 11, date: today, lines: [line] });
    const link = await connect(company, input);
    const { created, toCheck } = await link.run();
    expect(created).toBe(0);
    expect(toCheck[0]!.message).toContain('does not cover consumers');
    // Without a change it is not reported again.
    expect((await link.run()).toCheck).toEqual([]);
    move['partner_id'] = 10;
    move['write_date'] = new Date(Date.now() + 5_000).toISOString().slice(0, 19).replace('T', ' ');
    expect((await link.run()).created).toBe(1);
    expect(await link.items()).toMatchObject([{ state: 'imported' }]);
  });

  test('500 invoices that changed in the same second all come in, over several runs', async () => {
    const company = await newCompany(app, 'SA');
    const { odoo, input } = newOdoo('SA');
    const writeDate = `${today} 00:00:00`;
    for (let index = 0; index < 500; index++)
      odoo.addInvoice({
        partner: index % 5 ? 10 : 11,
        date: today,
        writeDate,
        // Some can never come in, and they must not stand in the way of the others.
        lines: [{ name: 'Paper', quantity: index < 210 ? -1 : 1, price: 10 }],
      });
    const link = await connect(company, input);
    const created: number[] = [];
    for (let hasMore = true; hasMore;) {
      // Two people press the button at once. The second one hears that an import is running.
      const answers = await Promise.all([1, 2].map(() => company.client.post(`/links/${link.id}/run`)));
      expect(answers.map((answer) => answer.status)).toContain(200);
      const good = answers.filter((answer) => answer.status === 200);
      created.push(...good.map((answer) => answer.body.created));
      hasMore = good.every((answer) => answer.body.hasMore);
    }
    expect(created.reduce((total, one) => total + one)).toBe(290);
    expect(await countInvoices(company)).toBe(290);
  });

  test('when Odoo fails in the middle, the next run brings everything', async () => {
    const company = await newCompany(app, 'SA');
    const { odoo, input } = newOdoo('SA');
    odoo.addInvoice({ partner: 10, date: today, lines: [{ name: 'Desk', quantity: 1, price: 100 }] });
    const link = await connect(company, input);
    const taxes = odoo.tables['account.tax']!;
    odoo.tables['account.tax'] = [];
    const failed = await company.client.post(`/links/${link.id}/run`);
    expect(failed.status).toBe(502);
    expect(failed.body.message).toBe('Odoo answered 404. Record does not exist or has been deleted.');
    expect((await company.client.get('/links')).body[0].lastProblem).toBe(failed.body.message);
    odoo.tables['account.tax'] = taxes;
    expect((await link.run()).created).toBe(1);
    expect((await company.client.get('/links')).body[0]).toMatchObject({ lastProblem: null, imported: 1 });
  });
});

describe('advanced 10: Shopify', () => {
  test('orders come in with discounts, returned pieces and delivery', async () => {
    const company = await newCompany(app, 'SA');
    const { shop, input } = newShop('SA');
    const line = { name: 'Coffee', quantity: 10, price: '89.00', discount: '50.00' };
    shop.addOrder({
      company: 'Hijaz Coffee Company',
      shipping: '25.00',
      lines: [line, { name: 'Cups', quantity: 5, price: '19.99', returned: 2 }],
    });
    shop.addOrder({ buyer: 'Sara Ali', taxesIncluded: false, lines: [line] });
    shop.addOrder({ lines: [line] });
    shop.addOrder({ test: true, lines: [line] });
    shop.addOrder({ cancelled: true, lines: [line] });
    shop.addOrder({ buyer: 'Sara Ali', lines: [{ ...line, returned: 10 }] });
    shop.addOrder({ at: `${addDays(today, -20)}T10:00:00Z`, lines: [line] });
    const link = await connect(company, input);
    const { created, toCheck } = await link.run();
    expect(created).toBe(3);
    expect(toCheck).toMatchObject([{ number: '#1006', message: 'Nothing is left on this order.' }]);
    const byNumber = Object.fromEntries((await link.items()).map((item) => [item.number, item]));
    const business = await invoiceOf(company, byNumber['#1001'].invoiceId);
    // 890 − 50, then 3 of 5 cups, then the delivery. All three with the tax inside.
    expect(business).toMatchObject({ buyerType: 'business', orderReference: '#1001', grandTotal: '924.97' });
    expect(business.lines).toMatchObject([
      { name: 'Coffee', quantity: '10.000000', netAmount: '730.43' },
      { name: 'Cups', quantity: '3.000000', netAmount: '52.15' },
      { name: 'Delivery', kind: 'service', netAmount: '21.74' },
    ]);
    expect(await invoiceOf(company, byNumber['#1002'].invoiceId)).toMatchObject({
      buyerType: 'consumer',
      taxableTotal: '840.00',
      grandTotal: '966.00',
    });
    expect((await invoiceOf(company, byNumber['#1003'].invoiceId)).customerId).toBeNull();
    expect((await link.run()).created).toBe(0);
  });

  test('60 orders come in page by page, and a product of ours adds what Shopify does not know', async () => {
    const company = await newCompany(app, 'SA');
    const { shop, input } = newShop('SA');
    await company.client.post('/products', {
      kind: 'service',
      name: 'Lesson',
      unitCode: 'HUR',
      unitPrice: '10',
      taxCategory: 'E',
      taxReasonCode: 'VATEX-SA-EDU',
    });
    for (let index = 0; index < 60; index++)
      shop.addOrder({ buyer: 'Sara Ali', lines: [{ name: 'lesson', quantity: 1, price: '10.00', rate: 0 }] });
    const link = await connect(company, input);
    expect(await link.run()).toMatchObject({ created: 60, hasMore: false, toCheck: [] });
    const [item] = await link.items();
    expect((await invoiceOf(company, item.invoiceId)).lines).toMatchObject([
      { kind: 'service', unitCode: 'HUR', taxCategory: 'E', taxReasonCode: 'VATEX-SA-EDU' },
    ]);
  });
});

describe('advanced 10: the link itself', () => {
  test('a wrong key or address is refused before anything is saved', async () => {
    const company = await newCompany(app, 'SA');
    const odoo = newOdoo('SA').input;
    const shop = newShop('SA').input;
    const refused = async (input: object) => {
      const { status, body } = await company.client.post('/links', input);
      return [status, body.message];
    };
    expect(await refused({ ...odoo, apiKey: 'wrong' })).toEqual([
      502,
      'Odoo refused the API key, or its user may not read invoices.',
    ]);
    expect(await refused({ ...odoo, address: app.config.FAKE_PROVIDER_URL })).toEqual([
      502,
      'This address has no Odoo with the JSON-2 API. It needs Odoo 19 or newer.',
    ]);
    expect((await refused({ ...shop, clientSecret: 'wrong' }))[1]).toContain(
      'refused the client ID and secret',
    );
    expect((await refused({ ...odoo, address: 'http://localhost:9' }))[1]).toContain('does not answer');
    expect((await refused({ ...odoo, address: 'a b' }))[0]).toBe(400);
    expect((await company.client.get('/links')).body).toEqual([]);
  });

  test('outside of development it only talks to public addresses, and gives a Shopify key to Shopify only', async () => {
    const strict = await startApp({ ALLOW_LOCAL_LINKS: 'false' });
    try {
      const { client } = await newCompany(strict, 'SA');
      const odoo = { ...base, system: 'odoo', apiKey: 'x' };
      const shopify = { ...base, system: 'shopify', clientId: 'x', clientSecret: 'x' };
      const message = async (input: object) => (await client.post('/links', input)).body.message;
      expect(await message({ ...odoo, address: 'http://company.odoo.com' })).toContain('https://');
      expect(await message({ ...odoo, address: 'https://127.0.0.1:4000' })).toContain('private network');
      for (const address of ['https://evil.example', 'https://evil.example/a.myshopify.com', 'myshopify.com'])
        expect(await message({ ...shopify, address })).toContain('.myshopify.com');
    } finally {
      await strict.stop();
    }
  });

  test('the key is never shown or stored in the database, and a removed link does not import twice', async () => {
    const company = await newCompany(app, 'SA');
    const { odoo, input } = newOdoo('SA');
    const line = { name: 'Desk', quantity: 1, price: 100 };
    odoo.addInvoice({ partner: 10, date: today, lines: [line] });
    odoo.addInvoice({ partner: 10, date: today, lines: [line] });
    const link = await connect(company, input);
    expect((await company.client.post('/links', input)).status).toBe(409);
    expect((await link.run()).created).toBe(2);
    const seen = [
      (await company.client.get('/links')).text,
      (await company.client.get('/audit')).text,
      JSON.stringify(await app.db.selectFrom('links').selectAll().execute()),
    ].join();
    expect(seen).not.toContain(ODOO_KEY);

    // A deleted draft stays deleted, also after connecting again.
    const [item] = await link.items();
    await company.client.delete(`/invoices/${item.invoiceId}`);
    expect((await link.run()).created).toBe(0);
    expect((await company.client.delete(`/links/${link.id}`)).status).toBe(200);
    expect((await company.client.post(`/links/${link.id}/run`)).status).toBe(404);
    const again = await connect(company, input);
    expect(again.id).toBe(link.id);
    expect((await again.run()).created).toBe(0);
    expect(await countInvoices(company)).toBe(1);
  });

  test('only an owner connects a system, but an API key may start an import', async () => {
    const company = await newCompany(app, 'SA');
    const { odoo, input } = newOdoo('SA');
    odoo.addInvoice({ partner: 10, date: today, lines: [{ name: 'Desk', quantity: 1, price: 100 }] });
    const { id } = await connect(company, input);
    const { key } = (await company.client.post('/api-keys', { name: 'Timer' })).body;
    const ask = (path: string, body = {}) =>
      fetch(app.url + path, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    expect((await ask('/links', input)).status).toBe(403);
    expect(await (await ask(`/links/${id}/run`)).json()).toMatchObject({ created: 1 });
    const other = await newCompany(app, 'SA');
    expect((await other.client.post(`/links/${id}/run`)).status).toBe(404);
  });
});
