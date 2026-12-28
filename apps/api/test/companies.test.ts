import { randomUUID } from 'node:crypto';
import { readInvoiceXml } from '@gulf/core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { ODOO_KEY } from '../../fake-provider/src/odoo.js';
import {
  Client,
  newCompany,
  PASSWORD,
  startApp,
  type TestApp,
  type TestCompany,
  uaeCompany,
  untilStatus,
} from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
  app.worker();
});
afterAll(() => app.stop());

const addPerson = async (company: TestCompany, values: object) => {
  const email = `person-${randomUUID()}@example.com`;
  const added = await company.client.post('/users', {
    fullName: 'New Person',
    email,
    password: PASSWORD,
    role: 'accountant',
    ...values,
  });
  if (added.status !== 201) throw new Error(added.text);
  const client = new Client(app.url);
  await client.post('/auth/login', { email, password: PASSWORD });
  return { client, email, id: added.body.id as string };
};

describe('advanced 4: many companies', () => {
  test('one person has two companies, and nothing is shared between them', async () => {
    const saudi = await newCompany(app, 'SA');
    const first = await saudi.client.issue(await saudi.draft());
    expect(first.body.number).toBe('INV-000001');
    expect((await saudi.client.post('/companies', uaeCompany())).status).toBe(201);
    const me = (await saudi.client.get('/auth/me')).body;
    expect(me).toMatchObject({ country: 'AE', role: 'owner' });
    expect((await saudi.client.get('/invoices')).body.total).toBe(0);
    expect((await saudi.client.get('/customers')).body).toEqual([]);
    expect((await saudi.client.get(`/invoices/${first.body.id}`)).status).toBe(404);

    const companies = (await saudi.client.get('/companies')).body as { id: string; country: string }[];
    expect(companies.map((one) => one.country).sort()).toEqual(['AE', 'SA']);
    const back = companies.find((one) => one.country === 'SA')!;
    expect((await saudi.client.post(`/companies/${back.id}/open`)).status).toBe(200);
    expect((await saudi.client.get('/invoices')).body.total).toBe(1);
    // The next login opens the company that was used last.
    const again = new Client(app.url);
    await again.post('/auth/login', { email: saudi.email, password: PASSWORD });
    expect((await again.get('/auth/me')).body.companyId).toBe(back.id);
  });

  test('a person can have another role in each company, and loses one without losing the other', async () => {
    const [one, two] = await Promise.all([newCompany(app, 'SA'), newCompany(app, 'SA')]);
    const joined = await two.client.post('/users', {
      fullName: 'Ignored',
      email: one.email,
      password: 'another long password',
      role: 'viewer',
    });
    expect(joined.body).toMatchObject({ hadAccount: true, role: 'viewer', fullName: 'Test Owner' });
    const { companyId } = (await two.client.get('/auth/me')).body;
    await one.client.post(`/companies/${companyId}/open`);
    expect((await one.client.post('/customers', {})).status).toBe(403);
    expect((await two.client.patch(`/users/${joined.body.id}`, { disabled: true })).status).toBe(200);
    expect((await one.client.get('/auth/me')).status).toBe(401);
    const again = new Client(app.url);
    expect((await again.post('/auth/login', { email: one.email, password: PASSWORD })).status).toBe(200);
    expect((await again.get('/auth/me')).body.role).toBe('owner');
  });

  test('every address with an ID answers "not found" to another company', async () => {
    const [mine, other] = await Promise.all([newCompany(app, 'SA'), newCompany(app, 'SA')]);
    const invoiceId = await mine.draft();
    const { documentId } = (await mine.client.issue(invoiceId)).body;
    await untilStatus(mine, invoiceId, 'accepted');
    const product = await mine.client.post('/products', {
      kind: 'service',
      name: 'Secret product',
      unitCode: 'HUR',
      unitPrice: '1',
      taxCategory: 'S',
    });
    const broken = await mine.draft({ lines: [] });
    const compared = await mine.client.post('/reconciliations', { from: '2026-01-01', to: '2026-01-31' });
    const me = (await mine.client.get('/auth/me')).body;
    const { id: replays } = await app.db
      .insertInto('replays')
      .values({
        companyId: me.companyId,
        fromDate: '2026-01-01',
        toDate: '2026-01-31',
        ruleDate: '2026-01-31',
        ruleVersion: 'Secret',
        total: 0,
        createdBy: me.userId,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const supplier = (await mine.client.post('/suppliers', { legalName: 'Secret supplier' })).body.id;
    const orders = (
      await mine.client.post('/purchase-orders', {
        supplierId: supplier,
        number: 'PO-1',
        lines: [{ name: 'Secret thing', quantity: '1', unitPrice: '1' }],
      })
    ).body.id;
    const owner = { companyId: me.companyId as string };
    const key = await mine.client.post('/api-keys', { name: 'Secret key' });
    const hook = await mine.client.post('/webhooks', {
      url: 'http://localhost:9/secret',
      events: ['invoice.issued'],
    });
    await mine.client.post(`/webhooks/${hook.body.id}/test`);
    const message = (await mine.client.get(`/webhooks/${hook.body.id}/messages`)).body[0];
    const { id: received } = await app.db
      .insertInto('receivedInvoices')
      .values({
        ...owner,
        supplierId: supplier,
        source: 'upload',
        type: 'invoice',
        number: 'Secret 1',
        uuid: randomUUID(),
        issueDate: '2026-12-01',
        currency: 'SAR',
        taxableTotal: '1',
        taxTotal: '0',
        grandTotal: '1',
        xml: '<Secret/>',
        sha256: 'x',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    const { id: signals } = await app.db
      .insertInto('signals')
      .values({ ...owner, receivedId: received, kind: 'tax', code: 'tax-rate', message: 'Secret' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const shop = await mine.client.post('/shop-devices', { name: 'Secret counter' });
    const link = await mine.client.post('/links', {
      system: 'odoo',
      address: `${app.config.FAKE_PROVIDER_URL}/odoo`,
      databaseName: 'demo-sa',
      apiKey: ODOO_KEY,
      paymentMeansCode: '30',
      importFrom: '2026-01-01',
    });
    const ids: Record<string, string> = {
      invoices: invoiceId,
      documents: documentId,
      customers: mine.customerId,
      products: product.body.id,
      branches: (await mine.client.get('/branches')).body[0].id,
      units: (await mine.client.get('/units')).body[0].id,
      companies: me.companyId,
      users: me.userId,
      fixes: (await mine.client.post(`/invoices/${broken}/fixes`)).body.suggestions[0].id,
      reconciliations: compared.body.id,
      replays,
      suppliers: supplier,
      'purchase-orders': orders,
      received,
      signals,
      'api-keys': key.body.id,
      webhooks: hook.body.id,
      'webhook-messages': message.id,
      'shop-devices': shop.body.id,
      links: link.body.id,
    };
    // The list comes from the running app, so a new route cannot be forgotten here.
    const router = app.app.getHttpAdapter().getInstance().router as {
      stack: { route?: { path: string; methods: Record<string, boolean> } }[];
    };
    const routes = router.stack.flatMap(({ route }) =>
      route?.path.includes('/:')
        ? Object.keys(route.methods).map((method) => ({ method: method.toUpperCase(), path: route.path }))
        : [],
    );
    expect(routes.length).toBeGreaterThan(15);
    const bodies: Record<string, object> = {
      'PUT /customers/:id': { type: 'business', legalName: 'Changed', country: 'SA' },
      'PUT /products/:id': { kind: 'service', name: 'X', unitCode: 'HUR', unitPrice: '1', taxCategory: 'S' },
      'PUT /branches/:id': { name: 'Changed' },
      'POST /invoices/:id/credit-notes': { reason: 'Changed' },
      'PUT /suppliers/:id': { legalName: 'Changed' },
      'PUT /purchase-orders/:id': {
        supplierId: supplier,
        number: 'X',
        lines: [{ name: 'X', quantity: '1', unitPrice: '1' }],
      },
      'POST /received/:id/refuse': { note: 'Changed' },
      'POST /signals/:id/decide': { isFine: true, note: 'Changed' },
    };
    for (const { method, path } of routes) {
      const id = ids[path.split('/')[1]!];
      if (!id) throw new Error(`Add an ID for ${path} to this test`);
      const answer = await other.client.call(
        method,
        path.replace(':id', id),
        method === 'GET' ? undefined : (bodies[`${method} ${path}`] ?? {}),
        { 'idempotency-key': randomUUID() },
      );
      expect(`${method} ${path} ${answer.status}`).toBe(`${method} ${path} 404`);
      expect(answer.text).not.toContain('Secret');
    }
  });
});

describe('advanced 4: branches', () => {
  const jeddah = {
    name: 'Jeddah shop',
    code: 'jed',
    registrationNumber: '4030010000',
    street: 'Palestine Street',
    buildingNumber: '7700',
    district: 'Al Hamra',
    city: 'Jeddah',
    postalCode: '23323',
  };

  test('each branch has its own numbers, unit, chain and address', async () => {
    const company = await newCompany(app, 'SA');
    const branch = await company.client.post('/branches', jeddah);
    expect(branch.body.code).toBe('JED');
    const issued = [];
    for (const branchId of [null, branch.body.id, branch.body.id])
      issued.push((await company.client.issue(await company.draft({ branchId }))).body);
    expect(issued.map((one) => [one.number, one.counter])).toEqual([
      ['INV-000001', 1],
      ['JED-INV-000001', 1],
      ['JED-INV-000002', 2],
    ]);
    const units = (await company.client.get('/units')).body as { id: string; branchId: string }[];
    expect(new Set(units.map((unit) => unit.branchId)).size).toBe(2);
    for (const unit of units)
      expect((await company.client.get(`/units/${unit.id}/chain`)).body.ok).toBe(true);
    const xml = (await company.client.get(`/documents/${issued[1].documentId}/xml`)).text;
    expect(readInvoiceXml(xml).seller.address).toContain('Palestine Street, Al Hamra, Jeddah');
    expect(xml).toContain('4030010000');
  });

  test('a person of one branch sees and does nothing in another', async () => {
    const company = await newCompany(app, 'SA');
    const branchId = (await company.client.post('/branches', jeddah)).body.id as string;
    const { client } = await addPerson(company, { branchId });
    const main = await company.draft();
    const { documentId } = (await company.client.issue(main)).body;
    expect((await client.get('/invoices')).body.total).toBe(0);
    expect((await client.get(`/invoices/${main}`)).status).toBe(404);
    expect((await client.issue(await company.draft())).status).toBe(404);
    for (const path of ['xml', 'pdf'])
      expect((await client.get(`/documents/${documentId}/${path}`)).status).toBe(404);
    expect((await client.post(`/documents/${documentId}/retry`)).status).toBe(404);
    expect((await client.get('/reports/dashboard')).body.counts.issued).toBe(0);
    const mainId = (await company.client.get('/branches')).body[0].id;
    expect((await client.post('/invoices', { branchId: mainId })).status).toBe(404);
    // Pages about the whole company are closed.
    for (const path of ['/audit', '/users', '/units']) expect((await client.get(path)).status).toBe(403);

    const own = (await client.post('/invoices', { customerId: company.customerId })).body.id;
    expect((await client.get(`/invoices/${own}`)).body.branch.id).toBe(branchId);
    expect((await company.client.get(`/invoices?branchId=${branchId}`)).body.total).toBe(1);
  });

  test('half an address is refused, and a code cannot be used twice', async () => {
    const company = await newCompany(app, 'SA');
    const half = await company.client.post('/branches', { name: 'Half', code: 'HALF', city: 'Jeddah' });
    expect(half.body.problems[0].field).toBe('street');
    expect((await company.client.post('/branches', { name: 'One', code: 'ONE' })).status).toBe(201);
    expect((await company.client.post('/branches', { name: 'Two', code: 'ONE' })).status).toBe(409);
  });
});
