import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GulfClient, type GulfError, verifyWebhook } from '@gulf/client';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { isInsideAddress, safeRequest } from '../src/common/safe-http.js';
import {
  newCompany,
  saudiBuyer,
  startApp,
  type TestApp,
  type TestCompany,
  uaeBuyer,
  until,
} from './helpers.js';

let app: TestApp;
const stops: (() => void)[] = [];
beforeAll(async () => {
  app = await startApp();
  app.worker();
});
afterAll(async () => {
  stops.forEach((stop) => stop());
  await app.stop();
});

/** A customer's own server, which receives webhooks. */
async function listener() {
  const messages: { headers: IncomingMessage['headers']; raw: string; body: any }[] = [];
  const state = { status: 200, messages, url: '' };
  const server = createServer(async (request, response) => {
    let raw = '';
    for await (const part of request) raw += part;
    if (state.status === 200) messages.push({ headers: request.headers, raw, body: JSON.parse(raw) });
    response.writeHead(state.status).end();
  });
  await new Promise<void>((resolve) => server.listen(0, resolve));
  stops.push(() => server.close());
  state.url = `http://localhost:${(server.address() as AddressInfo).port}/hook`;
  return state;
}
async function withKey(company: TestCompany, input: object = {}) {
  const { body } = await company.client.post('/api-keys', { name: 'Shop', ...input });
  return { ...body, gulf: new GulfClient({ apiKey: body.key, baseUrl: app.url, retryWaitMs: 20 }) };
}
const line = {
  name: 'Consulting',
  description: 'One hour',
  unitCode: 'HUR',
  quantity: '1',
  unitPrice: '100',
} as const;

describe('advanced 6: the developer kit', () => {
  test.each([
    ['SA', saudiBuyer],
    ['AE', uaeBuyer],
  ] as const)('%s: the library sends an invoice from start to end', async (country, buyer) => {
    const company = await newCompany(app, country);
    const { gulf } = await withKey(company);
    const customer = await gulf.customers.create(buyer as never);
    const invoice = { customerId: customer.id, paymentMeansCode: '10', dueDate: '2030-01-01', lines: [line] };
    const [one, two] = await Promise.all([
      gulf.invoices.create(invoice, 'order 77'),
      gulf.invoices.create(invoice, 'order 77'),
    ]);
    expect(one).toEqual(two);
    expect((await gulf.invoices.check(one.id)).ok).toBe(true);
    const issued = await gulf.invoices.issue(one.id);
    const done = await gulf.invoices.waitUntilDone(one.id);
    expect(done.invoice).toMatchObject({ status: 'accepted', number: issued.number });
    expect(await gulf.documents.xml(issued.documentId)).toContain(issued.uuid);
    expect((await gulf.invoices.list({ status: 'accepted' })).total).toBe(1);
    // The history says that a program did it.
    const history = (await company.client.get('/audit')).body;
    expect(history.find((entry: any) => entry.action === 'invoice.issued')).toMatchObject({ apiKey: 'Shop' });
  });

  test('a key cannot do what a person must do, and stops when it is removed', async () => {
    const company = await newCompany(app, 'AE');
    const { gulf, key, id } = await withKey(company);
    const viewer = await withKey(company, { role: 'viewer' });
    const ask = async (method: string, path: string, body?: object) => {
      const response = await fetch(app.url + path, {
        method,
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: body && JSON.stringify(body),
      });
      return response.status;
    };
    expect(await ask('GET', '/auth/me')).toBe(200);
    expect(await ask('GET', '/api-keys')).toBe(403);
    expect(await ask('POST', '/api-keys', { name: 'More' })).toBe(403);
    expect(await ask('POST', '/test-company', {})).toBe(403);
    expect(await ask('POST', '/received/00000000-0000-0000-0000-000000000000/approve', {})).toBe(403);
    expect(await ask('POST', '/users', {})).toBe(403);
    const refused = await viewer.gulf.invoices.create({ lines: [line] }).catch((error: GulfError) => error);
    expect(refused).toMatchObject({ status: 403 });
    expect((await company.client.delete(`/api-keys/${id}`)).status).toBe(200);
    await expect(gulf.customers.list()).rejects.toMatchObject({ status: 401 });
    // The key itself is nowhere in the database.
    const saved = await app.db
      .selectFrom('apiKeys')
      .selectAll()
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    expect(JSON.stringify(saved)).not.toContain(key);
  });

  test('a person who loses access takes their keys along', async () => {
    const company = await newCompany(app, 'AE');
    const { gulf, id } = await withKey(company);
    const { createdBy } = await app.db
      .selectFrom('apiKeys')
      .select('createdBy')
      .where('id', '=', id)
      .executeTakeFirstOrThrow();
    await app.db
      .updateTable('memberships')
      .set({ disabledAt: new Date() })
      .where('userId', '=', createdBy)
      .execute();
    await expect(gulf.customers.list()).rejects.toMatchObject({ status: 401 });
  });

  test('a test company is separate, has an invented tax number and never reaches ZATCA', async () => {
    const company = await newCompany(app, 'SA');
    const { client } = company;
    const real = (await client.get('/company')).body;
    expect((await client.post('/test-company')).status).toBe(200);
    const session = (await client.get('/auth/me')).body;
    expect(session).toMatchObject({ isTest: true, role: 'owner', companyName: `${real.legalName} (test)` });
    const twin = (await client.get('/company')).body;
    expect(twin.taxNumber).toMatch(/^399\d{9}003$/);
    expect((await client.get('/customers')).body).toEqual([]);
    expect((await withKey(company)).key).toMatch(/^gk_test_/);
    expect((await client.post('/units/sandbox', { name: 'X', otp: '123456' })).body.message).toContain(
      'never connects',
    );
    expect((await client.post('/test-company')).status).toBe(409);
    await client.post(`/companies/${real.id}/open`);
    expect((await withKey(company)).key).toMatch(/^gk_live_/);
    await client.post('/test-company');
    expect((await client.get('/auth/me')).body.companyId).toBe(session.companyId);
  });
});

describe('webhooks', () => {
  test('each change arrives once, signed, also after the other side was down', async () => {
    const company = await newCompany(app, 'AE');
    const server = await listener();
    const events = ['invoice.issued', 'invoice.accepted'];
    const hook = (await company.client.post('/webhooks', { url: server.url, events })).body;
    expect(hook.secret).toMatch(/^whsec_/);
    server.status = 500;
    const id = await company.draft();
    const { number } = (await company.client.issue(id)).body;
    const list = async () => (await company.client.get(`/webhooks/${hook.id}/messages`)).body;
    await until('both messages failed once', async () => {
      const messages = await list();
      return (
        messages.length === 2 &&
        messages.every((message: any) => message.tries > 0 && message.lastStatus === 500)
      );
    });
    server.status = 200;
    await until('both messages arrived', () => server.messages.length === 2);
    await until('both are marked', async () => (await list()).every((message: any) => message.deliveredAt));
    expect(server.messages.map(({ body }) => body.event).sort()).toEqual(events.sort());
    for (const { headers, raw, body } of server.messages) {
      const signature = headers['x-gulf-signature'] as string;
      expect(await verifyWebhook(hook.secret, raw, signature)).toBe(true);
      expect(await verifyWebhook('whsec_other', raw, signature)).toBe(false);
      expect(body.data.invoice).toMatchObject({ id, number });
    }
    // Two workers and many rounds later there is still one of each.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(server.messages).toHaveLength(2);
  });

  test('a removed webhook gets nothing more, and a message can be sent again', async () => {
    const company = await newCompany(app, 'AE');
    const server = await listener();
    const hook = (await company.client.post('/webhooks', { url: server.url, events: ['invoice.rejected'] }))
      .body;
    await company.client.post(`/webhooks/${hook.id}/test`);
    await until('the test message arrived', () => server.messages.length === 1);
    await until(
      'it is marked',
      async () => (await company.client.get(`/webhooks/${hook.id}/messages`)).body[0].deliveredAt,
    );
    const [message] = (await company.client.get(`/webhooks/${hook.id}/messages`)).body;
    await company.client.post(`/webhook-messages/${message.id}/send-again`);
    await until('it arrived again', () => server.messages.length === 2);
    expect(server.messages[1]!.headers['x-gulf-message']).toBe(message.id);
    await company.client.delete(`/webhooks/${hook.id}`);
    expect((await company.client.post(`/webhooks/${hook.id}/test`)).status).toBe(404);
  });

  test('an address inside the network is refused, however it is written', async () => {
    const server = await listener();
    const port = new URL(server.url).port;
    const inside = [
      `https://localhost:${port}`,
      `https://127.0.0.1:${port}`,
      `https://2130706433:${port}`,
      `https://[::1]:${port}`,
      `https://[::ffff:127.0.0.1]:${port}`,
      'https://169.254.169.254/latest/meta-data',
      'https://10.0.0.1',
    ];
    for (const url of inside)
      await expect(safeRequest(url, { timeoutMs: 2_000 }), url).rejects.toThrow('private network');
    await expect(safeRequest(server.url, { timeoutMs: 2_000 })).rejects.toThrow('https://');
    expect(server.messages).toHaveLength(0);
    expect(['8.8.8.8', '2606:4700::1111', '172.32.0.1'].map(isInsideAddress)).toEqual([false, false, false]);
  });
});
