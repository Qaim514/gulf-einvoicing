/// <reference lib="dom" />
import 'fake-indexeddb/auto';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { FakeProvider } from '../../fake-provider/src/server.js';
// The same code that runs in the browser of the shop. Only the browser's database is a stand-in.
import { type CartItem, type Sale, Till } from '../../web/src/shop/till.js';
import {
  newCompany,
  SECRET,
  startApp,
  type TestApp,
  type TestCompany,
  until,
  untilStatus,
} from './helpers.js';

const folder = fileURLToPath(new URL('../../../tools/rules', import.meta.url));
/** Nobody listens here, so this is a shop without internet. */
const NOWHERE = 'http://localhost:9';

let app: TestApp;
beforeAll(async () => {
  app = await startApp(
    { SEND_TIMEOUT_MS: '20000', ANSWER_TIMEOUT_MS: '40000' },
    new FakeProvider({ secret: SECRET, ...(existsSync(folder) && { rulesDir: folder }) }),
  );
  app.worker();
});
afterAll(() => app.stop());

const tills: Till[] = [];
beforeEach(() => tills.splice(0).forEach((till) => till.close()));
/** The browser of a shop computer. The same name opens the same database again, as after a restart. */
async function browser(name: string, isOnline: boolean): Promise<Till> {
  const till = await Till.open(isOnline ? app.url : NOWHERE, name);
  tills.push(till);
  return till;
}

interface ShopTest {
  company: TestCompany;
  deviceId: string;
  name: string;
  online: Till;
  offline: Till;
  basket: CartItem[];
}
async function newShop(): Promise<ShopTest> {
  const company = await newCompany(app, 'SA');
  const products = [
    { kind: 'goods', name: 'قهوة عربية', unitCode: 'H87', unitPrice: '12.17', taxCategory: 'S' },
    {
      kind: 'goods',
      name: 'Medicine',
      unitCode: 'H87',
      unitPrice: '30',
      taxCategory: 'Z',
      taxReasonCode: 'VATEX-SA-35',
    },
  ];
  for (const product of products) {
    const made = await company.client.post('/products', product);
    if (made.status !== 201) throw new Error(made.text);
  }
  const added = await company.client.post('/shop-devices', { name: 'Front counter' });
  const name = randomUUID();
  const online = await browser(name, true);
  await online.pair(added.body.code.toLowerCase());
  const { shop } = await online.view();
  return {
    company,
    deviceId: added.body.id,
    name,
    online,
    offline: await browser(name, false),
    basket: shop!.server.products.map((product, index) => ({ product, quantity: index + 1 })),
  };
}
const sellMany = async (till: Till, basket: CartItem[], count: number): Promise<Sale[]> => {
  const sales: Sale[] = [];
  for (let index = 0; index < count; index += 1) sales.push(await till.sell(basket, '10'));
  return sales;
};
const invoicesOf = async (company: TestCompany) =>
  (await company.client.get('/invoices?pageSize=100')).body.items as {
    id: string;
    number: string;
    status: string;
  }[];
const device = async ({ company, deviceId }: ShopTest) =>
  (await company.client.get('/shop-devices')).body.find((one: { id: string }) => one.id === deviceId);
const post = (token: string | undefined, files: string[]) =>
  fetch(`${app.url}/shop/sales`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ files }),
  }).then(async (response) => ({ status: response.status, body: (await response.json()) as any }));

describe('advanced 8: a shop without internet', () => {
  test('25 invoices wait on the shop computer, then all are reported in order', async () => {
    const shop = await newShop();
    const sales = await sellMany(shop.offline, shop.basket, 25);
    await expect(shop.offline.sync()).rejects.toThrow('No internet');
    expect(await invoicesOf(shop.company)).toHaveLength(0);

    // The computer starts again, and the internet is back.
    const again = await browser(shop.name, true);
    const before = await again.view();
    expect(before).toMatchObject({ waiting: 25, shop: { lastCounter: 25 } });
    expect(before.sendBefore!.getTime()).toBe(Date.parse(sales[0]!.soldAt) + 24 * 3_600_000);
    await again.sync();
    expect((await again.view()).waiting).toBe(0);

    await until('all are accepted', async () =>
      (await invoicesOf(shop.company)).every(({ status }) => status === 'accepted'),
    );
    const invoices = await invoicesOf(shop.company);
    expect(invoices.map(({ number }) => number).sort()).toEqual(sales.map(({ number }) => number));
    expect(sales[0]!.number).toBe('POS1-000001');
    const units = (await shop.company.client.get('/units')).body;
    const unit = units.find((one: { name: string }) => one.name === 'POS1-Front counter');
    expect((await shop.company.client.get(`/units/${unit.id}/chain`)).body).toMatchObject({
      ok: true,
      checked: 25,
    });
    // The authority got them in the order of the counter.
    const sent = await app.db
      .selectFrom('submissions')
      .select('counter')
      .where('unitId', '=', unit.id)
      .orderBy('sentAt')
      .execute();
    expect(sent.map(({ counter }) => Number(counter))).toEqual(sales.map(({ counter }) => counter));

    const { invoice, lines } = (await shop.company.client.get(`/invoices/${invoices.at(-1)!.id}`)).body;
    expect(invoice).toMatchObject({
      grandTotal: sales[0]!.total,
      buyerType: 'consumer',
      paymentMeansCode: '10',
      sendDeadlineAt: before.sendBefore!.toISOString(),
    });
    expect(lines.map(({ name }: { name: string }) => name)).toEqual(['Medicine', 'قهوة عربية']);
  });

  test('two windows sell at once: every counter is used one time', async () => {
    const { offline, name, basket } = await newShop();
    const other = await browser(name, false);
    const sales = await Promise.all(
      Array.from({ length: 20 }, (_, index) => (index % 2 ? offline : other).sell(basket, '48')),
    );
    expect(sales.map(({ counter }) => counter).sort((a, b) => a - b)).toEqual(
      Array.from({ length: 20 }, (_, index) => index + 1),
    );
  });

  test('the answer gets lost: the same invoices sent again change nothing', async () => {
    const { offline, online, basket, company } = await newShop();
    const sales = await sellMany(offline, basket, 3);
    const { token } = (await offline.view()).shop!;
    const files = sales.map(({ xml }) => xml);
    // The server took them in, but the shop computer does not know that.
    const answers = await Promise.all([post(token, files), post(token, files)]);
    expect(answers.map(({ body }) => [body.nextCounter, body.problem])).toEqual([
      [4, null],
      [4, null],
    ]);
    await online.sync();
    await online.sync();
    expect((await online.view()).waiting).toBe(0);
    expect(await invoicesOf(company)).toHaveLength(3);
    await offline.sell(basket, '10');
    await online.sync();
    expect((await invoicesOf(company)).map(({ number }) => number)).toContain('POS1-000004');
  });

  test('a changed, skipped or foreign file is refused, and the ones before it stay', async () => {
    const shop = await newShop();
    const sales = await sellMany(shop.offline, shop.basket, 3);
    const { token } = (await shop.offline.view()).shop!;
    const [one, two, three] = sales.map(({ xml }) => xml) as [string, string, string];
    const cheaper = two.replaceAll(sales[1]!.total, '1.00');
    expect(cheaper).not.toBe(two);
    const problem = async (files: string[]) => (await post(token, files)).body;
    expect(await problem([one, cheaper])).toMatchObject({
      nextCounter: 2,
      problem: 'Invoice POS1-000002 was changed after it was signed.',
    });
    expect((await device(shop)).problem).toContain('was changed');
    expect((await problem([three])).problem).toBe('Invoice POS1-000002 is missing.');
    expect((await problem(['<Invoice/>'])).problem).toContain('This invoice has no');
    const stranger = await newShop();
    const [foreign] = await sellMany(stranger.offline, stranger.basket, 2);
    expect((await problem([foreign!.xml])).problem).toContain('different from the one we already have');
    expect(await problem([two, three])).toMatchObject({ nextCounter: 4, problem: null });
    expect((await device(shop)).problem).toBeNull();
    expect((await post('gd_wrong', [])).status).toBe(401);
  });

  test('a copy of a shop computer is found and stops selling', async () => {
    const { offline, online, basket } = await newShop();
    const { shop } = await offline.view();
    const copyName = randomUUID();
    const copy = await browser(copyName, true);
    await new Promise<void>((resolve) => {
      const request = indexedDB.open(copyName);
      request.onsuccess = () => {
        const work = request.result.transaction('shop', 'readwrite');
        work.objectStore('shop').put(shop, 'shop');
        work.oncomplete = () => {
          request.result.close();
          resolve();
        };
      };
    });
    await offline.sell(basket, '10');
    await online.sync();
    await copy.sell(basket, '10');
    await copy.sync();
    expect((await copy.view()).shop!.server.problem).toContain('Is there a copy of this shop computer?');
    await expect(copy.sell(basket, '10')).rejects.toThrow('did not take an invoice in');
  });

  test('a stopped computer still delivers old sales, but cannot sell', async () => {
    const shop = await newShop();
    await sellMany(shop.offline, shop.basket, 2);
    expect((await shop.company.client.post(`/shop-devices/${shop.deviceId}/stop`)).status).toBe(200);
    // The shop computer does not know it yet, so it sells once more.
    await shop.offline.sell(shop.basket, '10', new Date(Date.now() + 60_000));
    await shop.online.sync();
    const { shop: record, waiting } = await shop.online.view();
    expect(waiting).toBe(1);
    expect(record!.server).toMatchObject({
      isStopped: true,
      problem: expect.stringContaining('was stopped'),
    });
    expect(await invoicesOf(shop.company)).toHaveLength(2);
    await expect(shop.offline.sell(shop.basket, '10')).rejects.toThrow('stopped this shop computer');
  });

  test('a wrong clock stops the sale before a wrong invoice exists', async () => {
    const { offline, basket } = await newShop();
    await offline.sell(basket, '10');
    await expect(offline.sell(basket, '10', new Date(Date.now() - 3_600_000))).rejects.toThrow('went back');
    expect((await offline.view()).waiting).toBe(1);
  });

  test('a rejected shop invoice is corrected and signed by the server', async () => {
    const shop = await newShop();
    app.provider.settings.zatca.mode = 'reject';
    await shop.offline.sell(shop.basket, '10');
    await shop.online.sync();
    const { id, number } = (await invoicesOf(shop.company))[0]!;
    await untilStatus(shop.company, id, 'rejected');
    app.provider.settings.zatca.mode = 'accept';
    expect((await shop.company.client.issue(id)).body).toMatchObject({ number, counter: 1 });
    await untilStatus(shop.company, id, 'accepted');
    const units = (await shop.company.client.get('/units')).body;
    expect(units.map((unit: { lastCounter: string }) => unit.lastCounter)).toEqual(['1', '1']);
    await shop.offline.sell(shop.basket, '10');
    await shop.online.sync();
    expect((await shop.online.view()).waiting).toBe(0);
  });

  test('a code works once, for a short time, and only for a computer with the key', async () => {
    const { company, name } = await newShop();
    const { code, id } = (await company.client.post('/shop-devices', { name: 'Back counter' })).body;
    const wrong = 'wrong or too old';
    await expect((await browser(randomUUID(), true)).pair('ABCDE-23456')).rejects.toThrow(wrong);
    await expect((await browser(name, true)).pair(code)).rejects.toThrow('already connected');
    await (await browser(randomUUID(), true)).pair(code);
    await expect((await browser(randomUUID(), true)).pair(code)).rejects.toThrow(wrong);
    expect((await company.client.get('/shop-devices')).body.at(-1)).toMatchObject({
      id,
      isConnected: true,
      numberPrefix: 'POS2-',
    });

    const late = (await company.client.post('/shop-devices', { name: 'Late counter' })).body;
    await app.db
      .updateTable('shopDevices')
      .set({ codeExpiresAt: new Date(0) })
      .where('id', '=', late.id)
      .execute();
    await expect((await browser(randomUUID(), true)).pair(late.code)).rejects.toThrow(wrong);

    const fresh = (await company.client.post('/shop-devices', { name: 'New counter' })).body;
    const { shop } = await (await browser(name, true)).view();
    const stolen = await fetch(`${app.url}/shop/pair`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        code: fresh.code,
        publicKey: shop!.certificate.publicKey.slice(-88),
        proof: 'AAAA',
      }),
    });
    expect(stolen.status).toBe(400);
    const uae = await newCompany(app, 'AE');
    expect((await uae.client.post('/shop-devices', { name: 'Dubai' })).status).toBe(409);
  });
});
