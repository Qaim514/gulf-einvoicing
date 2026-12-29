import { inspectSaudiXml } from '@gulf/core';
import { describe, expect, test } from 'vitest';
import { line, newCompany, startApp, untilStatus } from './helpers.js';

const URL = 'https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal';

/**
 * The whole app against ZATCA's real sandbox, with invented invoices. It needs the internet,
 * so it only runs with `pnpm sandbox`. The other tests use the fake ZATCA.
 */
describe.runIf(process.env['ZATCA_SANDBOX'])("ZATCA's sandbox", () => {
  test('a company with another tax number is told why it cannot connect', { timeout: 60_000 }, async () => {
    const app = await startApp({ ZATCA_SANDBOX_URL: URL, SEND_TIMEOUT_MS: '30000' });
    try {
      const { client } = await newCompany(app, 'SA');
      const answer = await client.post('/units/sandbox', { name: 'Riyadh shop', otp: '123345' });
      expect(answer.status).toBe(409);
      expect(answer.body.message).toContain('only takes invoices from the tax number 399999999900003');
      expect((await client.get('/units')).body.map((one: any) => one.mode)).not.toContain('sandbox');
    } finally {
      await app.stop();
    }
  });

  test('the app gets a certificate and sends every kind of invoice', { timeout: 120_000 }, async () => {
    const app = await startApp({
      ZATCA_SANDBOX_URL: URL,
      SEND_TIMEOUT_MS: '30000',
      WORKER_LOCK_MS: '40000',
    });
    try {
      app.worker();
      // The sandbox gives everyone a certificate for this tax number.
      const company = await newCompany(app, 'SA', { taxNumber: '399999999900003' });
      const unit = await company.client.post('/units/sandbox', { name: 'Riyadh shop', otp: '123345' });
      expect(unit.body).toMatchObject({ mode: 'sandbox', lastCounter: '0' });

      const consumer = { customerId: null, buyerType: 'consumer' };
      const discount = { lines: [{ ...line, discountAmount: '25' }] };
      const ids: string[] = [];
      for (const change of [{}, consumer, discount, { ...consumer, ...discount }]) {
        const id = await company.draft(change);
        expect((await company.client.issue(id)).status).toBe(200);
        await untilStatus(company, id, 'accepted');
        const credit = await company.client.post(`/invoices/${id}/credit-notes`, { reason: 'Wrong price' });
        expect(credit.status).toBe(201);
        expect((await company.client.issue(credit.body.id)).status).toBe(200);
        await untilStatus(company, credit.body.id, 'accepted');
        ids.push(id, credit.body.id);
      }
      for (const id of ids) {
        const { documents, submissions } = (await company.client.get(`/invoices/${id}`)).body;
        // One file, sent once, accepted at once.
        expect(documents).toHaveLength(1);
        expect(submissions.map((one: any) => one.result)).toEqual(['accepted']);
      }
      expect((await company.client.get(`/units/${unit.body.id}/chain`)).body).toMatchObject({
        ok: true,
        checked: ids.length,
        problems: [],
      });

      const first = (await company.client.get(`/invoices/${ids[0]}`)).body.documents[0].id;
      const cleared = (await company.client.get(`/documents/${first}/cleared-xml`)).text;
      const own = (await company.client.get(`/documents/${first}/xml`)).text;
      expect(inspectSaudiXml(cleared).hash).toBe(inspectSaudiXml(own).hash);
      expect(inspectSaudiXml(cleared).qr).toBeTruthy();
    } finally {
      await app.stop();
    }
  });
});
