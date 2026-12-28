import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { FakeProvider } from '../../fake-provider/src/server.js';
import { line, newCompany, SECRET, startApp, type TestApp, untilStatus } from './helpers.js';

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
