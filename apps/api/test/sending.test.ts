import { inspectSaudiXml, readInvoiceXml } from '@gulf/core';
import { sql } from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { waitAfter } from '../src/common/wait.js';
import { line, newCompany, startApp, type TestApp, type TestCompany, until, untilStatus } from './helpers.js';

let app: TestApp;
let saudi: TestCompany;
let uae: TestCompany;
beforeAll(async () => {
  app = await startApp();
  [saudi, uae] = await Promise.all([newCompany(app, 'SA'), newCompany(app, 'AE')]);
  app.worker();
});
afterAll(() => app.stop());
afterEach(() => {
  app.provider.settings.ae.mode = 'accept';
  app.provider.settings.zatca.mode = 'accept';
});

const details = async (company: TestCompany, id: string) =>
  (await company.client.get(`/invoices/${id}`)).body;
const mails = async (to: string): Promise<{ Subject: string; ID: string }[]> => {
  const answer = await fetch(`http://localhost:8025/api/v1/search?query=${encodeURIComponent(`to:${to}`)}`);
  return ((await answer.json()) as { messages: { Subject: string; ID: string }[] }).messages;
};
/** Changes a locked row the way somebody with full database access could. */
const tamper = (run: (trx: any) => Promise<unknown>) =>
  app.db.transaction().execute(async (trx) => {
    await sql`set local session_replication_role = replica`.execute(trx);
    await run(trx);
  });

describe('sending', () => {
  test('a Saudi business invoice is cleared, and a consumer invoice is reported', async () => {
    const business = await saudi.draft();
    const consumer = await saudi.draft({ customerId: null, buyerType: 'consumer' });
    for (const id of [business, consumer]) expect((await saudi.client.issue(id)).status).toBe(200);
    await untilStatus(saudi, business, 'accepted');
    await untilStatus(saudi, consumer, 'accepted');
    expect((await details(saudi, business)).submissions[0].channel).toBe('sa_clearance');
    const reported = await details(saudi, consumer);
    expect(reported.submissions[0].channel).toBe('sa_reporting');
    const hours =
      (Date.parse(reported.invoice.sendDeadlineAt) - Date.parse(reported.invoice.issuedAt)) / 3_600_000;
    expect(hours).toBe(24);
    const cleared = await saudi.client.get(
      `/documents/${(await details(saudi, business)).documents[0].id}/cleared-xml`,
    );
    expect(cleared.text).toContain('<Invoice');
  });

  test('a UAE invoice is accepted by a call back', async () => {
    const id = await uae.draft();
    await uae.client.issue(id);
    await untilStatus(uae, id, 'accepted');
  });

  test('an accepted invoice can never go back or change', async () => {
    const id = await saudi.draft();
    await saudi.client.issue(id);
    await untilStatus(saudi, id, 'accepted');
    expect((await saudi.client.put(`/invoices/${id}`, { lines: [line] })).status).toBe(409);
    expect((await saudi.client.delete(`/invoices/${id}`)).status).toBe(409);
    expect((await saudi.client.issue(id)).status).toBe(409);
    await expect(
      app.db.updateTable('invoices').set({ status: 'draft' }).where('id', '=', id).execute(),
    ).rejects.toThrow(/cannot go from accepted to draft/);
  });

  test('waits get longer after each failure, up to a limit', () => {
    expect([1, 2, 3, 4, 5].map((tries) => waitAfter(tries, 5_000, 60_000))).toEqual([
      5_000, 10_000, 20_000, 40_000, 60_000,
    ]);
  });
});

describe('module 15: getting a certificate', () => {
  test('a unit gets its certificate in three steps, then clears and reports with it', async () => {
    // The sandbox gives everyone a certificate for this tax number.
    const company = await newCompany(app, 'SA', { taxNumber: '399999999900003' });
    const made = await company.client.post('/units/sandbox', { name: 'Riyadh shop', otp: '123345' });
    expect(made.body).toMatchObject({ name: 'Riyadh shop', mode: 'sandbox', lastCounter: '0' });
    for (const change of [{}, { customerId: null, buyerType: 'consumer' }]) {
      const id = await company.draft(change);
      await company.client.issue(id);
      await untilStatus(company, id, 'accepted');
    }
    expect((await company.client.get(`/units/${made.body.id}/chain`)).body).toMatchObject({
      ok: true,
      checked: 2,
    });
    expect((await company.client.post('/units/sandbox', { name: 'Riyadh shop', otp: '123345' })).status).toBe(
      409,
    );
  });

  test('no private key ever reaches the database', async () => {
    const { rows } = await sql<{
      text: string;
    }>`select string_agg(u::text, ' ') || (select string_agg(a::text, ' ') from audit_log a) as text from units u`.execute(
      app.db,
    );
    expect(rows[0]!.text).not.toMatch(/PRIVATE KEY/);
  });
});

describe('failure tests', () => {
  test('the provider goes silent: the same document is sent again, with longer waits', async () => {
    app.provider.settings.ae.mode = 'silent';
    const id = await uae.draft();
    const { uuid } = (await uae.client.issue(id)).body;
    await until(
      'three tries',
      async () =>
        (await details(uae, id)).submissions.filter((one: any) => one.result === 'no_reply').length >= 3,
    );
    const silent = await details(uae, id);
    expect(silent.invoice.status).toBe('issued');
    expect(silent.documents).toHaveLength(1);
    const waits = silent.submissions
      .slice(1, 4)
      .map(
        (one: any, index: number) =>
          Date.parse(one.sendAfter) - Date.parse(silent.submissions[index].finishedAt),
      );
    expect(waits.map((wait: number) => Math.round(wait / 100))).toEqual([1, 2, 4]);
    expect((await uae.client.get('/reports/attention')).body).toEqual([
      expect.objectContaining({ id, problem: 'silent' }),
    ]);

    app.provider.settings.ae.mode = 'accept';
    await uae.client.post(`/documents/${silent.documents[0].id}/retry`);
    await untilStatus(uae, id, 'accepted');
    expect(app.provider.received.get(uuid)!.copies).toBeGreaterThanOrEqual(4);
    expect((await details(uae, id)).documents).toHaveLength(1);
  });

  test('the provider is out of order: the Saudi file stays the same and the chain keeps its order', async () => {
    app.provider.settings.zatca.mode = 'broken';
    const ids = [await saudi.draft(), await saudi.draft()];
    for (const id of ids) await saudi.client.issue(id);
    await until('two failed tries', async () => (await details(saudi, ids[0]!)).submissions.length >= 3);
    // The second invoice waits for the first one.
    expect((await details(saudi, ids[1]!)).submissions).toEqual([
      expect.objectContaining({ result: 'queued', tryNumber: 1 }),
    ]);
    app.provider.settings.zatca.mode = 'accept';
    for (const id of ids) await untilStatus(saudi, id, 'accepted');
    const [first, second] = [await details(saudi, ids[0]!), await details(saudi, ids[1]!)];
    expect(first.documents).toHaveLength(1);
    expect(Date.parse(first.submissions.at(-1).finishedAt)).toBeLessThanOrEqual(
      Date.parse(second.submissions[0].sentAt),
    );
  });

  test('Redis is gone: invoices can still be issued, and a worker finds them later', async () => {
    // The same database, but no Redis.
    const broken = await startApp({
      REDIS_URL: 'redis://localhost:1',
      DATABASE_URL: app.config.DATABASE_URL,
      SECRETS_DIR: app.config.SECRETS_DIR,
    });
    try {
      const company = await newCompany(broken, 'SA');
      const id = await company.draft();
      expect((await company.client.issue(id)).status).toBe(200);
      // The worker of the first app has a working Redis.
      await untilStatus(company, id, 'accepted');
    } finally {
      await broken.stop();
    }
  });

  test('the provider answers twice: the second answer changes nothing', async () => {
    app.provider.settings.ae.mode = 'answer_twice';
    const id = await uae.draft();
    await uae.client.issue(id);
    await untilStatus(uae, id, 'accepted');
    const before = await details(uae, id);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await details(uae, id)).toEqual(before);
  });

  test('a call back with a wrong signature is refused', async () => {
    const answer = await uae.client.post(
      '/provider-callbacks/ae',
      { uuid: crypto.randomUUID(), result: 'accepted' },
      { 'x-signature': 't=1,v1=00' },
    );
    expect(answer.status).toBe(401);
  });

  test('an invoice is rejected: the new try has a new ID, counter and hash, and the same number', async () => {
    app.provider.settings.zatca.mode = 'reject';
    const id = await saudi.draft();
    await saudi.client.issue(id);
    await untilStatus(saudi, id, 'rejected');
    const rejected = await details(saudi, id);
    expect(rejected.problems).toEqual([
      expect.objectContaining({ ruleCode: 'TEST-REJECT', source: 'authority' }),
    ]);
    expect(rejected.timeline.at(-1)).toMatchObject({
      title: 'Rejected',
      detail: expect.stringContaining('reject this invoice'),
    });
    expect((await saudi.client.post(`/documents/${rejected.documents[0].id}/retry`)).status).toBe(409);

    app.provider.settings.zatca.mode = 'accept';
    await saudi.client.put(`/invoices/${id}`, {
      customerId: saudi.customerId,
      paymentMeansCode: '10',
      lines: [{ ...line, quantity: '3' }],
    });
    await saudi.client.issue(id);
    await untilStatus(saudi, id, 'accepted');
    const fixed = await details(saudi, id);
    const [old, fresh] = fixed.documents;
    expect(fixed.invoice.number).toBe(rejected.invoice.number);
    expect(fixed.invoice.issueDate).toBe(rejected.invoice.issueDate);
    expect(Number(fresh.counter)).toBeGreaterThan(Number(old.counter));
    expect(fresh.uuid).not.toBe(old.uuid);
    expect(fresh.hash).not.toBe(old.hash);
    // The chain goes on from the rejected file.
    expect(fresh.previousHash).toBe(old.hash);
  });

  test('one rejection sends one email to the accountant', async () => {
    app.provider.settings.ae.mode = 'reject';
    const company = await newCompany(app, 'AE');
    const id = await company.draft();
    await company.client.issue(id);
    await untilStatus(company, id, 'rejected');
    await until('the email', async () => (await mails(company.email)).length > 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await mails(company.email)).map((mail) => mail.Subject)).toEqual(['An invoice was rejected']);
  });

  test('a 24-hour limit is close: an alert goes out before it passes, and only once', async () => {
    const company = await newCompany(app, 'SA');
    app.provider.settings.zatca.mode = 'broken';
    const id = await company.draft({ customerId: null, buyerType: 'consumer' });
    await company.client.issue(id);
    expect(
      (await company.client.get('/reports/attention')).body.map((one: any) => one.problem),
    ).not.toContain('nearly_late');
    await tamper((trx) =>
      trx
        .updateTable('invoices')
        .set({ sendDeadlineAt: new Date(Date.now() + 3 * 3_600_000) })
        .where('id', '=', id)
        .execute(),
    );
    await until('the email', async () => (await mails(company.email)).length > 0);
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect((await mails(company.email)).map((mail) => mail.Subject)).toEqual([
      'An invoice is close to its time limit',
    ]);
    expect((await company.client.get('/reports/attention')).body[0]).toMatchObject({
      id,
      problem: 'nearly_late',
    });
    await tamper((trx) =>
      trx
        .updateTable('invoices')
        .set({ sendDeadlineAt: new Date(Date.now() - 60_000) })
        .where('id', '=', id)
        .execute(),
    );
    expect((await company.client.get('/reports/dashboard')).body.attention[0]).toMatchObject({
      id,
      problem: 'late',
    });
  });

  test('someone edits an old XML file: the chain check finds it', async () => {
    const company = await newCompany(app, 'SA');
    const ids: string[] = [];
    for (let count = 0; count < 3; count += 1) {
      ids.push(await company.draft());
      await company.client.issue(ids.at(-1)!);
    }
    const unit = (await company.client.get('/units')).body[0];
    expect((await company.client.get(`/units/${unit.id}/chain`)).body).toMatchObject({
      ok: true,
      checked: 3,
    });
    const { id } = (await details(company, ids[1]!)).documents[0];
    await expect(
      app.db
        .updateTable('documents')
        .set({ xml: Buffer.from('x') })
        .where('id', '=', id)
        .execute(),
    ).rejects.toThrow(/cannot be changed/);
    await expect(app.db.deleteFrom('documents').where('id', '=', id).execute()).rejects.toThrow(
      /cannot be changed/,
    );
    const { text } = await company.client.get(`/documents/${id}/xml`);
    await tamper((trx) =>
      trx
        .updateTable('documents')
        .set({ xml: Buffer.from(text.replaceAll('230.00', '130.00')) })
        .where('id', '=', id)
        .execute(),
    );
    const report = (await company.client.get(`/units/${unit.id}/chain`)).body;
    expect(report.ok).toBe(false);
    expect(report.problems[0]).toMatchObject({
      documentId: id,
      message: 'The file was changed after it was signed.',
    });
  });
});

describe('modules 8, 20 and 21: credit notes, PDF and original files', () => {
  test('a part or all of an invoice is corrected, but never more than the original', async () => {
    const id = await saudi.draft({ lines: [{ ...line, quantity: '4', discountAmount: '40' }] });
    expect((await saudi.client.post(`/invoices/${id}/credit-notes`, { reason: 'Too early' })).status).toBe(
      409,
    );
    await saudi.client.issue(id);
    await untilStatus(saudi, id, 'accepted');
    const part = await saudi.client.post(`/invoices/${id}/credit-notes`, {
      reason: 'One hour less',
      lines: [{ position: 1, quantity: '1' }],
    });
    const note = await details(saudi, part.body.id);
    expect(note.invoice).toMatchObject({ type: 'credit_note', grandTotal: '103.50', originalInvoiceId: id });
    expect((await saudi.client.issue(part.body.id)).body.number).toMatch(/^CN-/);
    await untilStatus(saudi, part.body.id, 'accepted');

    const all = await saudi.client.post(`/invoices/${id}/credit-notes`, { reason: 'All of it' });
    const refused = await saudi.client.issue(all.body.id);
    expect(refused.status).toBe(409);
    expect(refused.body.message).toContain('only 310.50 SAR');
    const tooMany = await saudi.client.post(`/invoices/${id}/credit-notes`, {
      reason: 'x',
      lines: [{ position: 1, quantity: '5' }],
    });
    expect(tooMany.status).toBe(400);
  });

  test('two credit notes at the same moment cannot pass the original together', async () => {
    const id = await uae.draft();
    await uae.client.issue(id);
    await untilStatus(uae, id, 'accepted');
    const notes = await Promise.all(
      [1, 2, 3].map(
        async () =>
          (
            await uae.client.post(`/invoices/${id}/credit-notes`, {
              reason: 'Cancelled',
              reasonCode: 'DL8.61.1.A',
            })
          ).body.id,
      ),
    );
    const answers = await Promise.all(notes.map((note) => uae.client.issue(note)));
    expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409, 409]);
  });

  test('the PDF is made from the XML, and the QR code in it is the signed one', async () => {
    const id = await saudi.draft({ customerId: null, buyerType: 'consumer' });
    await saudi.client.issue(id);
    await untilStatus(saudi, id, 'accepted');
    const { documents, invoice } = await details(saudi, id);
    const { text } = await saudi.client.get(`/documents/${documents[0].id}/xml`);
    const shown = readInvoiceXml(text);
    expect(shown).toMatchObject({
      number: invoice.number,
      taxable: '200.00',
      tax: '30.00',
      total: '230.00',
      qr: inspectSaudiXml(text).qr,
    });
    expect(shown.total).toBe(invoice.grandTotal);
    const pdf = await saudi.client.get(`/documents/${documents[0].id}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.text.startsWith('%PDF')).toBe(true);
  });
});

describe('module 9: CSV import', () => {
  test('bad rows are listed and good rows continue', async () => {
    const company = await newCompany(app, 'SA');
    const csv = [
      'invoice_ref,customer,buyer_type,payment_means,item,quantity,unit_price,discount,tax_type',
      'A,Hijaz Trading,business,10,Desk,2,100,0,S',
      'A,,,,Chair,1,50,5,S',
      'B,Nobody Ltd,business,10,Desk,1,100,0,S',
      'C,,consumer,10,Lamp,two,30,0,S',
      'C,,,,Bulb,1,3,0,S',
      'D,,consumer,10,Pen,1,2.50,0,S',
      'E,,consumer,10,,1,2.50,0,S',
      'F,,consumer,10,Pen,1,2.50,9,S',
    ].join('\n');
    const { body } = await company.client.post('/imports', csv);
    expect(body.created.map((one: any) => one.ref)).toEqual(['A', 'D']);
    expect(body.badRows.map((bad: any) => [bad.row, bad.column])).toEqual([
      [4, 'customer'],
      [5, 'quantity'],
      [6, null],
      [8, 'item'],
      [9, 'discount'],
    ]);
    expect((await details(company, body.created[0].id)).invoice).toMatchObject({
      status: 'draft',
      grandTotal: '281.75',
    });

    const again = (await company.client.post('/imports', csv)).body;
    expect(again.created).toEqual([]);
    expect(again.alreadyImported).toEqual(['A', 'D']);
    expect((await company.client.get('/invoices')).body.total).toBe(2);
  });

  test('a file without the needed columns is refused', async () => {
    const answer = await saudi.client.post('/imports', 'name,price\nPen,2');
    expect(answer.status).toBe(400);
    expect(answer.body.message).toContain('invoice_ref');
  });
});
