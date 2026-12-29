import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { buildSaudiXml, buildUaeXml, localDateTime, signSaudiXml, type InvoiceModel } from '@gulf/core';
import { line, saudiInvoice, testKey, uaeInvoice } from '../../core/test/fixtures.js';
import { officialRulesFor, OfficialValidator } from '../src/index.js';

const validator = new OfficialValidator(fileURLToPath(new URL('../../../tools/rules', import.meta.url)));
const ready = officialRulesFor('SA', '2026-12-28')!;
const key = testKey();

const saudi = (invoice: InvoiceModel): string => signSaudiXml(buildSaudiXml(invoice), invoice, key).xml;
const check = (invoice: InvoiceModel, date = '2026-12-28') =>
  validator.validate(
    invoice.country === 'SA' ? saudi(invoice) : buildUaeXml(invoice),
    officialRulesFor(invoice.country, date)!,
  );
// ZATCA warns about a consumer invoice that is older than 24 hours, so this one is from now.
const now = localDateTime('SA', new Date());
const fresh = { issueDate: now.date, issueTime: now.time, supplyDate: now.date };
const mixed = (rate: string, zero: string | null, exempt: string) => [
  line({
    taxRate: rate,
    kind: 'goods',
    classificationCode: '847130',
    quantity: '3',
    unitPrice: '33.333',
    discountAmount: '5',
  }),
  line({ taxRate: rate, quantity: '0.333333', unitPrice: '19.99' }),
  line({ taxCategory: 'Z', taxRate: '0', taxReasonCode: zero }),
  line({ taxCategory: 'E', taxRate: '0', taxReasonCode: exempt }),
];

test('the official rule files are installed', () => {
  expect(validator.isReady(ready), 'run "pnpm rules:fetch" first').toBe(true);
});

describe('ZATCA rule files accept', () => {
  test.each<[string, InvoiceModel]>([
    ['a business invoice', saudiInvoice()],
    ['a consumer invoice', saudiInvoice({ buyerType: 'consumer', buyer: null, ...fresh })],
    [
      'a credit note',
      saudiInvoice({ type: 'credit_note', originalNumber: 'INV-000001', creditReason: 'Goods returned' }),
    ],
    ['discounts and mixed tax types', saudiInvoice({}, mixed('15', 'VATEX-SA-35', 'VATEX-SA-30'))],
    ['another currency', saudiInvoice({ currency: 'USD', exchangeRate: '3.75' })],
    [
      'a bank transfer for a purchase order',
      saudiInvoice({
        orderReference: 'PO-1',
        paymentMeansCode: '30',
        seller: { ...saudiInvoice().seller, bankAccount: 'SA0380000000608010167519' },
      }),
    ],
    ['special characters', saudiInvoice({ note: 'Tom & "Jerry" <test> شكرا' })],
  ])('%s', async (_, invoice) => {
    expect(await check(invoice)).toEqual([]);
  });
});

describe('ZATCA rule files refuse', () => {
  test('a wrong seller tax number', async () => {
    const invoice = saudiInvoice();
    invoice.seller.taxNumber = '123456789012345';
    expect((await check(invoice)).map((finding) => finding.code)).toContain('BR-KSA-40');
  });
  test('totals that do not add up', async () => {
    const invoice = saudiInvoice();
    invoice.totals.grandTotal = '231.00';
    expect((await check(invoice)).map((finding) => finding.code)).toContain('BR-CO-15');
  });
  test('a credit note without its original', async () => {
    const codes = (await check(saudiInvoice({ type: 'credit_note', creditReason: 'x' }))).map(
      (finding) => finding.code,
    );
    expect(codes).toContain('BR-KSA-56');
  });
});

describe('PINT AE 1.0.5 rule files accept', () => {
  test.each<[string, InvoiceModel]>([
    ['an invoice in AED', uaeInvoice()],
    [
      'another currency and mixed tax types',
      uaeInvoice({ currency: 'USD', exchangeRate: '3.6725' }, mixed('5', null, 'DL8.46.1')),
    ],
    [
      'a credit note',
      uaeInvoice({
        type: 'credit_note',
        originalNumber: 'INV-000001',
        originalIssueDate: '2026-12-01',
        creditReasonCode: 'DL8.61.1.A',
        creditReason: 'Goods returned',
      }),
    ],
    ['an invoice for a purchase order', uaeInvoice({ orderReference: 'PO-1' })],
    ['a cash invoice', uaeInvoice({ paymentMeansCode: '10' })],
  ])('%s', async (_, invoice) => {
    expect(await check(invoice)).toEqual([]);
  });
});

describe('PINT AE rule files refuse', () => {
  test('a wrong tax number, a missing emirate and a 7-digit transaction type', async () => {
    const invoice = uaeInvoice({ transactionType: '0000000' });
    invoice.seller.taxNumber = '200123456700003';
    invoice.seller.regionCode = 'XXX';
    const codes = (await check(invoice)).map((finding) => finding.code.toLowerCase());
    expect(codes).toEqual(expect.arrayContaining(['ibr-132-ae', 'ibr-128-ae', 'ibr-154-ae']));
  });
  test('a missing due date', async () => {
    const codes = (await check(uaeInvoice({ dueDate: null }))).map((finding) => finding.code.toLowerCase());
    expect(codes).toContain('ibr-127-ae');
  });
  test('the issue date decides the version: 1.0.4 still wanted a service code', async () => {
    const invoice = uaeInvoice({ issueDate: '2026-11-30' });
    expect(officialRulesFor('AE', '2026-11-30')?.version).toBe('1.0.4');
    const old = (await check(invoice, '2026-11-30')).map((finding) => finding.code.toLowerCase());
    expect(old).toEqual(['ibr-185-ae']);
    expect(await check(invoice, '2026-12-28')).toEqual([]);
  });
});
