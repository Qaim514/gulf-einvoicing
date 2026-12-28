import { randomUUID } from 'node:crypto';
import { localDateTime } from '@gulf/core';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  Client,
  line,
  newCompany,
  PASSWORD,
  startApp,
  type TestApp,
  type TestCompany,
  untilStatus,
} from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
  app.worker();
});
afterAll(() => app.stop());

const DAYS = { from: '2026-01-01', to: '2026-12-31' };
const period = () => {
  const today = localDateTime('AE', new Date()).date;
  return DAYS.from <= today && today <= DAYS.to
    ? DAYS
    : { from: `${today.slice(0, 4)}-01-01`, to: `${today.slice(0, 4)}-12-31` };
};

async function accepted(company: TestCompany, change: object = {}): Promise<{ id: string; number: string }> {
  const id = await company.draft(change);
  const { number } = (await company.client.issue(id)).body;
  await untilStatus(company, id, 'accepted');
  return { id, number };
}

describe('advanced 1: comparing with the other side', () => {
  const mistake = async (company: TestCompany, kind: string) => {
    const seller = (await company.client.get('/company')).body.taxNumber;
    const answer = await fetch(`${app.config.FAKE_PROVIDER_URL}/control/mistake`, {
      method: 'POST',
      body: JSON.stringify({ kind, seller }),
    });
    expect(answer.status).toBe(200);
  };
  const compare = async (company: TestCompany) =>
    (await company.client.post('/reconciliations', period())).body;

  test('finds a lost, a doubled and a changed invoice at the UAE provider', async () => {
    const company = await newCompany(app, 'AE');
    const sent = [];
    for (let count = 0; count < 4; count += 1) sent.push(await accepted(company));
    expect(await compare(company)).toMatchObject({ ours: 4, theirs: 4, matching: 4, differences: [] });

    await mistake(company, 'lose');
    await mistake(company, 'change');
    const result = await compare(company);
    expect(result.differences.map((one: any) => [one.kind, one.number, one.field])).toEqual([
      ['different', sent[2]!.number, 'total'],
      ['missing_there', sent[3]!.number, null],
    ]);
    await mistake(company, 'double');
    expect((await compare(company)).differences.map((one: any) => one.kind)).toContain('doubled');
    expect((await company.client.get('/reconciliations')).body).toHaveLength(3);
  });

  test('in Saudi Arabia it reads the accepted files, and a changed total does not stay hidden', async () => {
    const company = await newCompany(app, 'SA');
    await accepted(company);
    const consumer = await accepted(company, { buyerType: 'consumer', customerId: null });
    expect(await compare(company)).toMatchObject({ source: 'replies', matching: 2, differences: [] });
    // Someone with full access to the database changes a saved total and switches off the lock first.
    await app.db.transaction().execute(async (trx) => {
      await sql`alter table invoices disable trigger invoices_guard`.execute(trx);
      await trx
        .updateTable('invoices')
        .set({ lineTotal: '1.00', taxableTotal: '1.00', grandTotal: '31.00' })
        .where('id', '=', consumer.id)
        .execute();
      await sql`alter table invoices enable trigger invoices_guard`.execute(trx);
    });
    expect((await compare(company)).differences).toEqual([
      expect.objectContaining({ kind: 'different', field: 'total', ours: '31.00', theirs: '230.00' }),
    ]);
  });

  test('a CSV list from somewhere else works too, and a bad one is refused', async () => {
    const company = await newCompany(app, 'AE');
    const { number } = await accepted(company);
    const query = new URLSearchParams(period());
    const file = (csv: string) => company.client.post(`/reconciliations/file?${query}`, csv);
    expect((await file(`Number,Total\n${number},210\nX-1,5.00\n`)).body).toMatchObject({
      source: 'file',
      matching: 1,
      differences: [{ kind: 'missing_here', number: 'X-1' }],
    });
    for (const bad of ['', 'number\nA', 'number,total\nA,ten', 'number,total\n,5'])
      expect((await file(bad)).status).toBe(400);
    expect(
      (await company.client.post('/reconciliations', { from: '2026-02-01', to: '2026-01-01' })).status,
    ).toBe(400);
  });

  test('says so when the provider is out of order, and saves nothing', async () => {
    const company = await newCompany(app, 'AE');
    const url = app.config.FAKE_PROVIDER_URL;
    app.config.FAKE_PROVIDER_URL = 'http://localhost:1';
    try {
      expect((await company.client.post('/reconciliations', period())).status).toBe(502);
    } finally {
      app.config.FAKE_PROVIDER_URL = url;
    }
    expect((await company.client.get('/reconciliations')).body).toEqual([]);
  });
});

describe('advanced 3: the fix helper', () => {
  const ask = async (company: TestCompany, id: string) =>
    (await company.client.post(`/invoices/${id}/fixes`)).body;

  test('suggests, waits for a person, and then the invoice can go', async () => {
    const company = await newCompany(app, 'AE');
    const id = await company.draft({ dueDate: null, lines: [{ ...line, description: '' }] });
    expect((await company.client.issue(id)).status).toBe(422);
    const { suggestions, unknown } = await ask(company, id);
    expect(unknown).toEqual([]);
    expect(suggestions.map((one: any) => [one.ruleCode, one.changes[0].field])).toEqual([
      ['ibr-127-ae', 'dueDate'],
      ['ibr-125-ae', 'lines.0.description'],
    ]);
    // Asking changed nothing.
    expect((await company.client.get(`/invoices/${id}`)).body.invoice.dueDate).toBeNull();
    for (const one of suggestions)
      expect((await company.client.post(`/fixes/${one.id}/approve`)).status).toBe(200);
    expect((await company.client.post(`/fixes/${suggestions[0].id}/approve`)).status).toBe(409);
    const { invoice, timeline } = (await company.client.get(`/invoices/${id}`)).body;
    expect(invoice.grandTotal).toBe('210.00');
    expect(timeline.map((event: any) => event.title)).toContain('Suggestion approved');
    expect((await company.client.issue(id)).status).toBe(200);
  });

  test('corrects the customer behind a rejected invoice, and the number stays', async () => {
    const company = await newCompany(app, 'SA');
    const customer = (await company.client.get('/customers')).body[0];
    await company.client.put(`/customers/${customer.id}`, { ...customer, taxNumber: '٣٩٩٩٩٩٩٩٩٩٠٠٠٠٣' });
    const id = await company.draft();
    const { suggestions } = await ask(company, id);
    expect(suggestions).toEqual([
      expect.objectContaining({
        target: 'customer',
        changes: [expect.objectContaining({ field: 'taxNumber', to: '399999999900003' })],
      }),
    ]);
    // The value changes while the person is still reading.
    await company.client.put(`/customers/${customer.id}`, { ...customer, taxNumber: '3 99' });
    expect((await company.client.post(`/fixes/${suggestions[0].id}/approve`)).status).toBe(409);
    await company.client.put(`/customers/${customer.id}`, { ...customer, taxNumber: '٣٩٩٩٩٩٩٩٩٩٠٠٠٠٣' });
    expect((await company.client.post(`/fixes/${suggestions[0].id}/approve`)).status).toBe(200);
    expect((await company.client.issue(id)).status).toBe(200);
  });

  test('a suggestion that would touch money is refused, even when it is already saved', async () => {
    const company = await newCompany(app, 'SA');
    const id = await company.draft({ supplyDate: null });
    const { companyId } = (await company.client.get('/auth/me')).body;
    const save = async (changes: object[]) =>
      (
        await app.db
          .insertInto('fixSuggestions')
          .values({
            companyId,
            invoiceId: id,
            ruleCode: 'X',
            source: 'ai',
            explanation: 'x',
            target: 'invoice',
            changes: JSON.stringify(changes),
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
    const before = (await company.client.get(`/invoices/${id}`)).body;
    for (const change of [
      { field: 'lines.0.unitPrice', from: '100', to: '1' },
      { field: 'currency', from: 'SAR', to: 'USD' },
      { field: 'grandTotal', from: '230.00', to: '1.00' },
      // In June 2020 the Saudi rate was 5%, so this date would change the tax.
      { field: 'supplyDate', from: null, to: '2020-06-01' },
    ])
      expect((await company.client.post(`/fixes/${await save([change])}/approve`)).status).toBe(409);
    const after = (await company.client.get(`/invoices/${id}`)).body;
    expect([after.invoice, after.lines]).toEqual([before.invoice, before.lines]);
  });

  test('only an owner approves a change to the company, and another company sees nothing', async () => {
    const [company, other] = await Promise.all([newCompany(app, 'SA'), newCompany(app, 'SA')]);
    const profile = (await company.client.get('/company')).body;
    await company.client.put('/company', { ...profile, postalCode: '23 333' });
    const id = await company.draft();
    const { suggestions } = await ask(company, id);
    const email = `${randomUUID()}@example.com`;
    const person = { fullName: 'A', email, password: PASSWORD, role: 'accountant' };
    await company.client.post('/users', person);
    const accountant = new Client(app.url);
    await accountant.post('/auth/login', { email, password: PASSWORD });
    const path = `/fixes/${suggestions[0].id}/approve`;
    expect((await accountant.post(path)).status).toBe(403);
    expect((await other.client.post(path)).status).toBe(404);
    expect((await company.client.post(path)).status).toBe(200);
    expect((await company.client.get('/company')).body.postalCode).toBe('23333');
  });

  test('a suggestion can be dismissed, and an unknown code is named instead of guessed', async () => {
    const company = await newCompany(app, 'SA');
    const id = await company.draft();
    app.provider.settings.zatca.mode = 'reject';
    try {
      await company.client.issue(id);
      await untilStatus(company, id, 'rejected');
    } finally {
      app.provider.settings.zatca.mode = 'accept';
    }
    const { suggestions } = await ask(company, id);
    expect(suggestions).toEqual([expect.objectContaining({ ruleCode: 'TEST-REJECT', changes: [] })]);
    expect((await company.client.post(`/fixes/${suggestions[0].id}/approve`)).status).toBe(409);
    expect((await company.client.post(`/fixes/${suggestions[0].id}/dismiss`)).status).toBe(200);
    expect((await company.client.get(`/invoices/${id}/fixes`)).body).toEqual([]);
    await app.db
      .updateTable('ruleResults')
      .set({ ruleCode: 'BR-NEW-1' })
      .where('invoiceId', '=', id)
      .where('source', '=', 'authority')
      .execute();
    expect(await ask(company, id)).toMatchObject({ suggestions: [], unknown: ['BR-NEW-1'], isAiOn: false });
  });
});

describe('advanced 5: sending many at once', () => {
  test('one bad draft does not stop the others, and the same request twice sends once', async () => {
    const company = await newCompany(app, 'SA');
    const good = [];
    for (let count = 0; count < 30; count += 1) good.push(await company.draft());
    const bad = await company.draft({ lines: [] });
    const key = { 'idempotency-key': randomUUID() };
    const body = { ids: [...good, bad, good[0], randomUUID()] };
    const first = await company.client.post('/invoices/issue-many', body, key);
    expect(first.body).toHaveLength(32);
    expect(
      first.body
        .filter((one: any) => one.number)
        .map((one: any) => one.id)
        .sort(),
    ).toEqual([...good].sort());
    expect(first.body[30]).toEqual({ id: bad, number: null, message: 'Add at least one line.' });
    expect(first.body[31].message).toBe('The invoice was not found.');
    const again = await company.client.post('/invoices/issue-many', body, key);
    expect(again.body).toEqual(first.body);
    for (const id of good) await untilStatus(company, id, 'accepted');
    const unit = (await company.client.get('/units')).body[0];
    expect((await company.client.get(`/units/${unit.id}/chain`)).body).toMatchObject({
      ok: true,
      checked: 30,
    });
  });
});
