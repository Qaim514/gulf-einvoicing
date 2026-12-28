import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { signMessage } from '@gulf/core';
import { Client, newCompany, PASSWORD, SECRET, startApp, type TestApp } from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.stop());

type Kind = 'matching' | 'price' | 'quantity' | 'bank' | 'tax' | 'again';
const LINES = [
  { name: 'A4 paper', quantity: '10', unitPrice: '12.5' },
  { name: 'Blue pens', quantity: '40', unitPrice: '2' },
];

/** A company with one supplier and one order, and a supplier that sends invoices for it. */
async function buyer(country: 'SA' | 'AE') {
  const company = await newCompany(app, country);
  const { client } = company;
  const taxNumber = country === 'SA' ? '300555666700003' : '100555666700003';
  const supplier = (await client.post('/suppliers', { legalName: 'Paper Trading', taxNumber })).body;
  const order = async (lines: object[] = LINES) => {
    const number = `PO-${randomUUID().slice(0, 6)}`;
    const { id } = (await client.post('/purchase-orders', { supplierId: supplier.id, number, lines })).body;
    return { id: id as string, number, lines };
  };
  const send = async (kind: Kind, to: { number: string; lines: object[] }): Promise<any> => {
    const [own, now] = await Promise.all([client.get('/company'), client.get(`/suppliers/${supplier.id}`)]);
    const response = await fetch(`${app.config.FAKE_PROVIDER_URL}/control/supplier-invoice`, {
      method: 'POST',
      body: JSON.stringify({ country, kind, buyer: own.body, seller: now.body, order: to }),
    });
    const answer: any = await response.json();
    expect(answer.message).toBeUndefined();
    if (country === 'SA') expect((await client.post('/received', answer.xml)).status).toBe(200);
    const [newest] = (await client.get('/received')).body;
    return (await client.get(`/received/${newest.id}`)).body;
  };
  return { company, client, supplier, order, send };
}
const decide = (company: { client: Client }, details: any, isFine = true) =>
  company.client.post(`/signals/${details.signals[0].id}/decide`, { isFine, note: 'I called them' });

describe('advanced 7: received invoices', () => {
  test.each(['SA', 'AE'] as const)(
    '%s: a matching invoice finds its order and can be approved',
    async (country) => {
      const mine = await buyer(country);
      const details = await mine.send('matching', await mine.order());
      expect(details.received).toMatchObject({
        status: 'waiting',
        differences: [],
        source: country === 'SA' ? 'upload' : 'provider',
      });
      expect(details.lines.map((line: any) => line.orderLine)).toEqual([1, 2]);
      expect(details.signals).toEqual([]);
      const id = details.received.id;
      expect((await mine.client.post(`/received/${id}/approve`)).status).toBe(200);
      expect((await mine.client.get(`/suppliers/${mine.supplier.id}`)).body.bankAccount).toBe(
        details.received.bankAccount,
      );
      expect((await mine.client.post(`/received/${id}/refuse`, { note: 'Changed my mind' })).status).toBe(
        409,
      );
      expect((await mine.client.get(`/received/${id}/file`)).text).toContain(details.received.number);
    },
  );

  test('a higher price needs a reason, and a second full invoice is more than the order', async () => {
    const mine = await buyer('AE');
    const order = await mine.order();
    const dear = await mine.send('price', order);
    expect(dear.received.differences).toMatchObject([{ kind: 'price', ours: '12.50', theirs: '13.75' }]);
    const path = `/received/${dear.received.id}/approve`;
    expect((await mine.client.post(path)).body.message).toContain('Write why');
    const second = await mine.send('matching', order);
    expect(second.received.differences).toEqual([]);
    expect((await mine.client.post(path, { note: 'We agreed on it by phone' })).status).toBe(200);
    // The first approval used up the order, so the waiting invoice changes too.
    const now = (await mine.client.get(`/received/${second.received.id}`)).body;
    expect(now.received.differences.map((one: any) => one.kind)).toEqual(['quantity', 'quantity']);
    const shown = (await mine.client.get(`/purchase-orders/${order.id}`)).body;
    expect(shown.lines.map((line: any) => Number(line.billed))).toEqual([10, 40]);
    expect(
      (await mine.client.put(`/purchase-orders/${order.id}`, { ...order, supplierId: mine.supplier.id }))
        .status,
    ).toBe(409);
  });

  test('two approvals at the same moment cannot use one order twice', async () => {
    const mine = await buyer('AE');
    const order = await mine.order();
    const [one, two] = [await mine.send('matching', order), await mine.send('matching', order)];
    // The second one also looks like a duplicate, so a person clears that first.
    expect((await decide(mine, two)).status).toBe(200);
    const answers = await Promise.all(
      [one, two].map((each) => mine.client.post(`/received/${each.received.id}/approve`)),
    );
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409]);
  });

  test('refuses files for someone else, broken files and the same file twice', async () => {
    const mine = await buyer('SA');
    const other = await newCompany(app, 'SA');
    const details = await mine.send('matching', await mine.order());
    const xml = (await mine.client.get(`/received/${details.received.id}/file`)).text;
    expect((await mine.client.post('/received', xml)).body).toEqual({
      id: details.received.id,
      isNew: false,
    });
    expect((await other.client.post('/received', xml)).body.message).toContain('not for');
    expect((await mine.client.post('/received', '<Invoice>')).status).toBe(400);
    expect((await mine.client.post('/received', '<!DOCTYPE a><Invoice/>')).status).toBe(400);
    const changed = xml.replace('Paper Trading', 'Paper Traders');
    expect((await mine.client.post('/received', changed)).body.message).toContain('same invoice ID');
  });

  test('only a signed delivery from the provider is believed', async () => {
    const send = (signature: string, body: string) =>
      fetch(`${app.url}/provider-callbacks/ae/received`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-signature': signature },
        body,
      });
    const body = JSON.stringify({ xml: Buffer.from('<Invoice/>').toString('base64') });
    expect((await send('t=1,v1=00', body)).status).toBe(401);
    expect((await send(signMessage(SECRET, body), body)).status).toBe(400);
  });
});

describe('advanced 9: fraud warnings', () => {
  const approved = async (mine: Awaited<ReturnType<typeof buyer>>) => {
    const first = await mine.send('matching', await mine.order());
    expect((await mine.client.post(`/received/${first.received.id}/approve`)).status).toBe(200);
    return first;
  };

  test('a new bank account stops the approval until an owner decides', async () => {
    const mine = await buyer('AE');
    const first = await approved(mine);
    const details = await mine.send(
      'bank',
      await mine.order([{ name: 'Chairs', quantity: '4', unitPrice: '300' }]),
    );
    expect(details.signals).toMatchObject([{ kind: 'bank', code: 'bank-changed', status: 'open' }]);
    const approve = () => mine.client.post(`/received/${details.received.id}/approve`);
    expect((await approve()).body.message).toContain('each warning');

    const email = `${randomUUID()}@example.com`;
    await mine.client.post('/users', { fullName: 'Aya', email, password: PASSWORD, role: 'accountant' });
    const accountant = new Client(app.url);
    await accountant.post('/auth/login', { email, password: PASSWORD });
    expect((await decide({ client: accountant }, details)).status).toBe(403);
    const change = { legalName: 'Paper Trading', bankAccount: 'AE460090000000123456789' };
    expect((await accountant.put(`/suppliers/${mine.supplier.id}`, change)).status).toBe(403);

    expect((await decide(mine, details, false)).status).toBe(200);
    expect((await approve()).body.message).toContain('real problem');
    // Also straight in the database.
    await expect(
      app.db
        .updateTable('receivedInvoices')
        .set({ status: 'approved', decidedBy: first.received.decidedBy })
        .where('id', '=', details.received.id)
        .execute(),
    ).rejects.toThrow('open warning');
    expect(
      (await mine.client.post(`/received/${details.received.id}/refuse`, { note: 'Fraud' })).status,
    ).toBe(200);
    expect((await mine.client.get(`/suppliers/${mine.supplier.id}`)).body.bankAccount).toBe(
      first.received.bankAccount,
    );
  });

  test('a repeated invoice, wrong tax and a changed Saudi file give a warning', async () => {
    const mine = await buyer('SA');
    const first = await approved(mine);
    const again = await mine.send('again', await mine.order());
    expect(again.signals).toMatchObject([{ code: 'same-number', otherNumber: first.received.number }]);
    const cheap = await mine.send(
      'tax',
      await mine.order([{ name: 'Lamp', quantity: '1', unitPrice: '80' }]),
    );
    expect(cheap.signals.map((one: any) => one.code)).toEqual(['tax-rate']);
    const xml = (await mine.client.get(`/received/${cheap.received.id}/file`)).text;
    const changed = xml.replace(cheap.received.uuid, randomUUID()).replace(cheap.received.number, 'S-1');
    const { id } = (await mine.client.post('/received', changed)).body;
    const codes = (await mine.client.get(`/received/${id}`)).body.signals.map((one: any) => one.code);
    expect(codes).toContain('stamp-invalid');
  });
});
