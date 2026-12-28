import { type ChildProcess, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { newCompany, startApp, type TestApp, until } from './helpers.js';

let app: TestApp;
beforeAll(async () => {
  app = await startApp();
});
afterAll(() => app.stop());

const chainIsWhole = async (company: Awaited<ReturnType<typeof newCompany>>, count: number) => {
  const unit = (await company.client.get('/units')).body[0];
  expect((await company.client.get(`/units/${unit.id}/chain`)).body).toMatchObject({
    ok: true,
    checked: count,
    problems: [],
  });
};
const all = (count: number, job: (index: number) => Promise<any>) =>
  Promise.all(Array.from({ length: count }, (_, index) => job(index)));

test('the same request 1,000 times makes one invoice', async () => {
  const company = await newCompany(app, 'SA');
  const [createKey, issueKey] = [randomUUID(), randomUUID()];
  const body = {
    customerId: company.customerId,
    paymentMeansCode: '10',
    lines: [{ name: 'Consulting', unitCode: 'HUR', quantity: '1', unitPrice: '10' }],
  };
  const made = await all(1000, () =>
    company.client.post('/invoices', body, { 'idempotency-key': createKey }),
  );
  expect(new Set(made.map((answer) => answer.body.id)).size).toBe(1);
  const issued = await all(1000, () => company.client.issue(made[0].body.id, issueKey));
  // A saved answer can have its fields in another order, and that order means nothing in JSON.
  const others = issued.filter((answer) => !isDeepStrictEqual(answer.body, issued[0].body));
  expect(others.map((answer) => [answer.status, answer.body])).toEqual([]);
  expect(issued[0].status).toBe(200);
  expect((await company.client.get('/invoices')).body.total).toBe(1);
  await chainIsWhole(company, 1);
  const other = await company.draft();
  expect((await company.client.issue(other, issueKey)).status).toBe(422);
});

test('1,000 invoices issued at once give no gap, no repeat and one unbroken chain', async () => {
  const company = await newCompany(app, 'SA');
  const drafts = await all(1000, () => company.draft());
  const answers = await all(1000, (index) => company.client.issue(drafts[index]!));
  const numbers = answers.map((answer) => answer.body.number).sort();
  expect(numbers).toEqual(
    Array.from({ length: 1000 }, (_, index) => `INV-${String(index + 1).padStart(6, '0')}`),
  );
  await chainIsWhole(company, 1000);
});

test('50 people issue invoices at the same moment, and refused ones leave no gap', async () => {
  const company = await newCompany(app, 'SA');
  const drafts = await all(50, (index) => company.draft(index % 5 === 0 ? { lines: [] } : {}));
  const answers = await all(50, (index) => company.client.issue(drafts[index]!));
  expect(answers.filter((answer) => answer.status === 422)).toHaveLength(10);
  const numbers = answers
    .filter((answer) => answer.status === 200)
    .map((answer) => Number(answer.body.number.slice(4)));
  expect(numbers.sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, index) => index + 1));
  await chainIsWhole(company, 40);
});

test('the worker is killed in the middle of sending: nothing is lost or sent as a second invoice', async () => {
  // Its own app, so the killed worker has only this work.
  const app = await startApp({ ANSWER_TIMEOUT_MS: '1500' });
  const [saudi, uae] = await Promise.all([newCompany(app, 'SA'), newCompany(app, 'AE')]);
  app.provider.settings.zatca = { mode: 'delay', delayMs: 40 };
  app.provider.settings.ae = { mode: 'delay', delayMs: 40 };
  const ids = await all(60, async (index) => {
    const company = index % 2 ? saudi : uae;
    const id = await company.draft();
    return { company, id, uuid: (await company.client.issue(id)).body.uuid as string };
  });
  const start = (): ChildProcess => {
    const settings = Object.fromEntries(
      Object.entries(app.config).map(([name, value]) => [name, String(value)]),
    );
    return spawn(process.execPath, [fileURLToPath(new URL('../dist/worker.js', import.meta.url))], {
      env: { ...process.env, ...settings },
      stdio: 'ignore',
    });
  };
  const count = async (result: 'sending' | 'accepted') => {
    const { rows } = await sql<{
      count: number;
    }>`select count(*)::int as count from submissions s join documents d on d.id = s.document_id
      where s.result = ${result} and d.uuid = any(${ids.map((one) => one.uuid)}::uuid[])`.execute(app.db);
    return rows[0]!.count;
  };
  let worker = start();
  for (const target of [5, 15, 25]) {
    await until(
      'some files are on their way',
      async () => (await count('accepted')) >= target && (await count('sending')) > 0,
    );
    worker.kill('SIGKILL');
    await new Promise((resolve) => worker.once('exit', resolve));
    worker = start();
  }
  await until('all are accepted', async () => (await count('accepted')) === ids.length, 60_000);
  worker.kill('SIGTERM');
  // One file for each invoice, and the provider knows no others.
  expect([...app.provider.received.keys()].sort()).toEqual(ids.map((one) => one.uuid).sort());
  for (const { company, id } of ids) {
    const { documents, invoice } = (await company.client.get(`/invoices/${id}`)).body;
    expect(invoice.status).toBe('accepted');
    expect(documents).toHaveLength(1);
  }
  await chainIsWhole(saudi, 30);
  await app.stop();
});
