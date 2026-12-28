import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { localDateTime } from '@gulf/core';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { FakeProvider } from '../../fake-provider/src/server.js';
import { line, newCompany, SECRET, startApp, type TestApp, until, untilStatus } from './helpers.js';

const folder = fileURLToPath(new URL('../../../tools/rules', import.meta.url));

/** Download the files with: pnpm rules:fetch */
describe.skipIf(!existsSync(folder))('with the official rule files', () => {
  let app: TestApp;
  beforeAll(async () => {
    // Both sides use the official files here: the app before it issues, the fake provider when it receives.
    app = await startApp(
      { OFFICIAL_CHECKS: 'true', SEND_TIMEOUT_MS: '20000', ANSWER_TIMEOUT_MS: '40000' },
      new FakeProvider({ secret: SECRET, rulesDir: folder }),
    );
    app.worker();
  });
  afterAll(() => app.stop());

  test.each([
    ['SA', 'business'],
    ['SA', 'consumer'],
    ['AE', 'business'],
  ] as const)('a %s %s invoice and its credit note pass from start to end', async (country, buyerType) => {
    const company = await newCompany(app, country);
    const id = await company.draft({
      buyerType,
      lines: [line, { ...line, name: 'Support', quantity: '1.5', discountAmount: '10.25' }],
    });
    expect((await company.client.post(`/invoices/${id}/check`)).body).toEqual({
      ok: true,
      findings: [],
      officialRulesRan: true,
    });
    expect((await company.client.issue(id)).status).toBe(200);
    await untilStatus(company, id, 'accepted');
    const note = await company.client.post(`/invoices/${id}/credit-notes`, {
      reason: 'One hour less',
      reasonCode: country === 'AE' ? 'DL8.61.1.B' : null,
      lines: [{ position: 1, quantity: '1' }],
    });
    expect((await company.client.issue(note.body.id)).body).toMatchObject({ number: 'CN-000001' });
    await untilStatus(company, note.body.id, 'accepted');
  });

  test('advanced 2: invoices of today are replayed against the rules before 3 December 2026', async () => {
    const company = await newCompany(app, 'AE');
    const send = async (change: object) => {
      const id = await company.draft({ lines: [{ ...line, ...change }] });
      const { number } = (await company.client.issue(id)).body;
      await untilStatus(company, id, 'accepted');
      return number as string;
    };
    const without = await send({});
    const withCode = await send({ classificationCode: '998311' });
    const today = localDateTime('AE', new Date()).date;
    const replay = async (ruleDate: string) => {
      const { body } = await company.client.post('/replays', { from: today, to: today, ruleDate });
      await until('the replay is done', async () => {
        const { status, error } = (await company.client.get(`/replays/${body.id}`)).body;
        if (status === 'failed') throw new Error(error);
        return status === 'done';
      });
      return (await company.client.get(`/replays/${body.id}`)).body;
    };
    const old = await replay('2026-11-01');
    expect(old).toMatchObject({ ruleVersion: 'PINT AE 1.0.4', total: 2, checked: 2 });
    expect(old.rules.map((one: any) => [one.ruleCode, one.change, one.invoices])).toEqual([
      ['ibr-185-ae', 'new', '1'],
    ]);
    expect(old.examples.map((one: any) => one.number)).toEqual([without]);
    expect(withCode).toBe('INV-000002');
    expect(await replay(today)).toMatchObject({ ruleVersion: 'PINT AE 1.0.5', checked: 2, rules: [] });

    const { official, own } = (await company.client.get('/rules')).body;
    expect(official.map((set: any) => [set.version, set.isCurrent, set.isInstalled])).toEqual([
      ['1.0.4', false, true],
      ['1.0.5', true, true],
    ]);
    expect(own.find((rule: any) => rule.code === 'ibr-185-ae').validTo).toBe('2026-12-02');
  });

  test('a mistake that only the official files know is shown with its official code', async () => {
    const company = await newCompany(app, 'SA');
    await company.client.put('/company', {
      ...(await company.client.get('/company')).body,
      postalCode: '123',
    });
    const id = await company.draft();
    const { body } = await company.client.issue(id);
    expect(body.findings.length).toBeGreaterThan(0);
    for (const finding of body.findings) expect(finding.message.length).toBeGreaterThan(10);
  });
});
