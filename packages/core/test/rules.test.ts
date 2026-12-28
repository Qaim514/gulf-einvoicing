import { describe, expect, test } from 'vitest';
import { allRules, checkInvoice, rulesFor, type InvoiceModel } from '../src/index.js';
import { line, saudiInvoice, uaeInvoice } from './fixtures.js';

const codes = (invoice: InvoiceModel): string[] => checkInvoice(invoice).map((finding) => finding.code);
const withSeller = (invoice: InvoiceModel, change: object): InvoiceModel => ({
  ...invoice,
  seller: { ...invoice.seller, ...change },
});
const withBuyer = (invoice: InvoiceModel, change: object): InvoiceModel => ({
  ...invoice,
  buyer: { ...invoice.buyer!, ...change },
});

test('good invoices have no findings', () => {
  expect(checkInvoice(saudiInvoice())).toEqual([]);
  expect(checkInvoice(uaeInvoice())).toEqual([]);
});

/** One broken invoice for every rule. The next test makes sure that no rule is left out. */
const broken: Record<string, InvoiceModel> = {
  'APP-LINES': saudiInvoice({}, []),
  'APP-TOTALS': { ...saudiInvoice(), totals: { ...saudiInvoice().totals, taxTotal: '1.00' } },
  'APP-RATE': saudiInvoice({}, [line({ taxRate: '5' })]),
  'APP-TAX-REASON': saudiInvoice({}, [line({ taxCategory: 'Z', taxRate: '0' })]),
  'APP-CREDIT': saudiInvoice({ type: 'credit_note' }),
  'APP-BUYER': saudiInvoice({ buyer: null }),
  'BR-KSA-40': withSeller(saudiInvoice(), { taxNumber: '310122393500004' }),
  'BR-KSA-08': withSeller(saudiInvoice(), { registrationNumber: null }),
  'BR-KSA-09': withSeller(saudiInvoice(), { district: null }),
  'BR-KSA-37': withSeller(saudiInvoice(), { buildingNumber: '12' }),
  'BR-KSA-66': withSeller(saudiInvoice(), { postalCode: '123' }),
  'BR-KSA-44': withBuyer(saudiInvoice(), { taxNumber: '100' }),
  'BR-CUSTOM-VALIDATION-01': withBuyer(saudiInvoice(), { taxNumber: saudiInvoice().seller.taxNumber }),
  'BR-KSA-81': withBuyer(saudiInvoice(), { taxNumber: null }),
  'BR-KSA-63': withBuyer(saudiInvoice(), { street: null }),
  'BR-KSA-67': withBuyer(saudiInvoice(), { postalCode: '1' }),
  'BR-KSA-15': saudiInvoice({ supplyDate: null }),
  'APP-AE-CONSUMER': uaeInvoice({ buyerType: 'consumer', buyer: null }),
  'ibr-132-ae': withSeller(uaeInvoice(), { taxNumber: '100123456700004' }),
  'ibr-143-ae': withSeller(uaeInvoice(), { street: null }),
  'ibr-144-ae': withBuyer(uaeInvoice(), { city: null }),
  'ibr-128-ae': withBuyer(uaeInvoice(), { regionCode: 'ABU' }),
  'ibr-173-ae': withSeller(uaeInvoice(), { registrationAuthority: null }),
  'ibr-148-ae': withSeller(uaeInvoice(), { taxNumber: '900123456700003' }),
  'APP-AE-ADDRESS': withBuyer(uaeInvoice(), { electronicAddress: '12' }),
  'ibr-154-ae': uaeInvoice({ transactionType: '0000000' }),
  'ibr-190-ae': uaeInvoice({}, [line({ taxRate: '15' })]),
  'ibr-159-ae': uaeInvoice({ currency: 'USD' }),
  'ibr-127-ae': uaeInvoice({ dueDate: null }),
  'ibr-191-ae': uaeInvoice({ paymentMeansCode: null }),
  'ibr-192-ae': withSeller(uaeInvoice(), { bankAccount: null }),
  'ibr-125-ae': uaeInvoice({}, [line({ taxRate: '5', description: '' })]),
  'ibr-184-ae': uaeInvoice({}, [line({ taxRate: '5', kind: 'goods' })]),
  'ibr-185-ae': uaeInvoice({ issueDate: '2026-11-01' }),
  'ibr-151-ae': uaeInvoice({}, [line({ taxCategory: 'E', taxRate: '0', taxReasonCode: 'DL8.46.1' })]),
  'ibr-158-ae': uaeInvoice({ type: 'credit_note', originalNumber: 'INV-1', creditReason: 'x' }),
};

describe('each rule finds its mistake', () => {
  test.each(allRules.map((rule) => [rule.code, rule.title]))('%s: %s', (code) => {
    const invoice = broken[code];
    expect(invoice, `add a broken invoice for ${code}`).toBeDefined();
    const finding = checkInvoice(invoice!).find((item) => item.code === code);
    expect(finding, `${code} found nothing`).toBeDefined();
    expect(finding!.field).not.toBe('');
    expect(finding!.message.length).toBeGreaterThan(10);
  });
});

test('every mistake is reported at once', () => {
  const invoice = withSeller(saudiInvoice({ supplyDate: null }), { taxNumber: '1', district: null });
  expect(codes(invoice)).toEqual(expect.arrayContaining(['BR-KSA-40', 'BR-KSA-09', 'BR-KSA-15']));
});

test('every rule has a source, a version and a check date', () => {
  expect(new Set(allRules.map((rule) => rule.code)).size).toBe(allRules.length);
  for (const rule of allRules) {
    expect(rule.source).not.toBe('');
    expect(rule.sourceVersion).not.toBe('');
    expect(rule.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  }
});

test('the rules of version 1.0.4 stay next to those of 1.0.5, and the issue date picks', () => {
  expect(codes(uaeInvoice({ issueDate: '2026-12-02' }))).toEqual(['ibr-185-ae']);
  expect(codes(uaeInvoice({ issueDate: '2026-12-03' }))).toEqual([]);
});

test('a rule only applies inside its dates', () => {
  const rule = { ...allRules[0]!, validFrom: '2027-01-01', validTo: '2027-12-31' };
  expect(rulesFor('SA', '2026-12-31', [rule])).toHaveLength(0);
  expect(rulesFor('SA', '2027-06-01', [rule])).toHaveLength(1);
  expect(rulesFor('SA', '2028-01-01', [rule])).toHaveLength(0);
});
