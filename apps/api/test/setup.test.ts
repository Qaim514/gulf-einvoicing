import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  Client,
  line,
  newCompany,
  PASSWORD,
  saudiBuyer,
  saudiCompany,
  startApp,
  type TestApp,
  type TestCompany,
  uaeBuyer,
} from './helpers.js';

let app: TestApp;
let saudi: TestCompany;
let uae: TestCompany;
beforeAll(async () => {
  app = await startApp();
  [saudi, uae] = await Promise.all([newCompany(app, 'SA'), newCompany(app, 'AE')]);
});
afterAll(() => app.stop());

async function addUser(role: string): Promise<{ client: Client; id: string; email: string }> {
  const email = `${role}-${randomUUID()}@example.com`;
  const made = await saudi.client.post('/users', {
    fullName: `Test ${role}`,
    email,
    password: PASSWORD,
    role,
  });
  const client = new Client(app.url);
  await client.post('/auth/login', { email, password: PASSWORD });
  return { client, id: made.body.id, email };
}

describe('module 1: login and roles', () => {
  test('nobody reads anything without a login', async () => {
    const stranger = new Client(app.url);
    for (const path of [
      '/company',
      '/customers',
      '/products',
      '/invoices',
      '/reports/dashboard',
      '/audit',
      '/users',
    ])
      expect((await stranger.get(path)).status, path).toBe(401);
  });

  test('a viewer can read but cannot make, change or send an invoice', async () => {
    const { client: viewer } = await addUser('viewer');
    const id = await saudi.draft();
    expect((await viewer.get(`/invoices/${id}`)).status).toBe(200);
    expect((await viewer.issue(id)).status).toBe(403);
    expect((await viewer.post('/invoices', { lines: [] })).status).toBe(403);
    expect((await viewer.post('/imports', 'a,b')).status).toBe(403);
    expect((await saudi.client.get(`/invoices/${id}`)).body.invoice.status).toBe('draft');
  });

  test('an accountant can work on invoices but cannot change the company or its people', async () => {
    const { client: accountant } = await addUser('accountant');
    expect((await accountant.post('/invoices', { lines: [line] })).status).toBe(201);
    expect((await accountant.put('/company', saudiCompany())).status).toBe(403);
    expect((await accountant.post('/users', {})).status).toBe(403);
  });

  test('a person whose access is removed is out at once', async () => {
    const { client, id } = await addUser('accountant');
    expect((await client.get('/invoices')).status).toBe(200);
    await saudi.client.patch(`/users/${id}`, { disabled: true });
    expect((await client.get('/invoices')).status).toBe(401);
  });

  test('five wrong passwords lock the account for a while', async () => {
    const { email } = await addUser('viewer');
    const guest = new Client(app.url);
    for (let count = 0; count < 5; count += 1)
      expect((await guest.post('/auth/login', { email, password: 'wrong' })).status).toBe(401);
    expect((await guest.post('/auth/login', { email, password: PASSWORD })).status).toBe(429);
  });

  test('an altered cookie is refused', async () => {
    const forged = new Client(app.url);
    const answer = await forged.call('GET', '/company', undefined, {
      cookie: 'session=eyJhbGciOiJub25lIn0.eyJzdWIiOiIxIn0.',
    });
    expect(answer.status).toBe(401);
  });
});

describe('module 2: company profile', () => {
  test.each(['123', '110122393500003', '310122393500009'])(
    'the wrong Saudi tax number %s is refused',
    async (taxNumber) => {
      const answer = await saudi.client.put('/company', { ...saudiCompany(), taxNumber });
      expect(answer.status).toBe(400);
      expect(answer.body.problems[0].field).toBe('taxNumber');
    },
  );

  test('a UAE number does not fit a Saudi company', async () => {
    const answer = await new Client(app.url).post('/auth/register', {
      company: { ...saudiCompany(), taxNumber: '100123456700003' },
      fullName: 'A',
      email: `${randomUUID()}@example.com`,
      password: PASSWORD,
    });
    expect(answer.status).toBe(400);
  });
});

describe('modules 3 and 4: customers and products', () => {
  test('a business without a tax number is saved with a warning', async () => {
    const answer = await saudi.client.post('/customers', { ...saudiBuyer, taxNumber: '' });
    expect(answer.status).toBe(201);
    expect(answer.body.warnings).toEqual([expect.objectContaining({ field: 'taxNumber' })]);
    const person = await saudi.client.post('/customers', { ...saudiBuyer, type: 'consumer', taxNumber: '' });
    expect(person.body.warnings).toEqual([]);
  });

  test('the network address of a UAE customer is filled in from the tax number', async () => {
    const { body } = await uae.client.post('/customers', uaeBuyer);
    expect([body.electronicAddressScheme, body.electronicAddress]).toEqual(['0235', '1007654321']);
  });

  test('goods and services are kept apart', async () => {
    const product = { unitCode: 'H87', unitPrice: '10', taxCategory: 'S' };
    await saudi.client.post('/products', { ...product, kind: 'goods', name: 'Chair' });
    await saudi.client.post('/products', { ...product, kind: 'service', name: 'Repair' });
    const names = async (kind: string) =>
      (await saudi.client.get(`/products?kind=${kind}`)).body.map((one: any) => one.name);
    expect(await names('goods')).toEqual(['Chair']);
    expect(await names('service')).toEqual(['Repair']);
  });

  test('a company never sees or changes the records of another company', async () => {
    const customer = (await saudi.client.get('/customers')).body[0];
    const invoice = await saudi.draft();
    expect((await uae.client.get(`/customers/${customer.id}`)).status).toBe(404);
    expect((await uae.client.put(`/customers/${customer.id}`, uaeBuyer)).status).toBe(404);
    expect((await uae.client.get(`/invoices/${invoice}`)).status).toBe(404);
    expect((await uae.client.issue(invoice)).status).toBe(404);
    expect((await uae.client.post('/invoices', { customerId: customer.id })).status).toBe(409);
    expect((await uae.client.get('/invoices')).body.total).toBe(0);
  });
});

describe('module 5: invoice form', () => {
  test('a draft can be saved half finished and completed later', async () => {
    const { body } = await saudi.client.post('/invoices', {});
    expect((await saudi.client.get(`/invoices/${body.id}`)).body.invoice).toMatchObject({
      status: 'draft',
      number: null,
      grandTotal: '0.00',
    });
    const missing = (await saudi.client.post(`/invoices/${body.id}/check`)).body;
    expect(missing.ok).toBe(false);
    expect(missing.findings.map((one: any) => one.field)).toEqual(
      expect.arrayContaining(['lines', 'customerId']),
    );
    await saudi.client.put(`/invoices/${body.id}`, {
      customerId: saudi.customerId,
      paymentMeansCode: '10',
      lines: [line],
    });
    const done = (await saudi.client.post(`/invoices/${body.id}/check`)).body;
    expect(done).toMatchObject({ ok: true, findings: [] });
  });

  test('empty boxes from the web form mean "no value"', async () => {
    const empty = {
      customerId: '',
      supplyDate: '',
      dueDate: '',
      paymentMeansCode: '',
      note: '',
      lines: [{ ...line, productId: '', taxReasonCode: '' }],
    };
    const { status, body } = await saudi.client.post('/invoices', empty);
    expect(status).toBe(201);
    expect((await saudi.client.get(`/invoices/${body.id}`)).body.invoice).toMatchObject({
      customerId: null,
      dueDate: null,
      note: null,
    });
  });

  test('totals sent by the browser are ignored', async () => {
    const id = await saudi.draft({ grandTotal: '1.00', lines: [{ ...line, taxRate: '0', netAmount: '1' }] });
    expect((await saudi.client.get(`/invoices/${id}`)).body.invoice.grandTotal).toBe('230.00');
  });

  test('a wrong field is named', async () => {
    const answer = await saudi.client.post('/invoices', { lines: [{ ...line, quantity: 'two' }] });
    expect(answer.status).toBe(400);
    expect(answer.body.problems[0].field).toBe('lines.0.quantity');
  });
});

describe('module 22: audit log', () => {
  test('every change has a person and a time', async () => {
    const entries = (await saudi.client.get('/audit')).body;
    expect(entries.length).toBeGreaterThan(5);
    for (const entry of entries) {
      expect(entry.person, entry.action).toBeTruthy();
      expect(Date.parse(entry.createdAt)).toBeGreaterThan(0);
    }
  });
});
