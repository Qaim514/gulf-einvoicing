import { describe, expect, test } from 'vitest';
import {
  allRules,
  checkInvoice,
  currentValue,
  FIX_LIBRARY,
  FIXABLE,
  fixLabel,
  type InvoiceModel,
  suggestFix,
} from '../src/index.js';
import { line, saudiInvoice, uaeInvoice } from './fixtures.js';

/** Finds the first mistake, asks for help and applies the suggestion, like the app does. */
function solve(invoice: InvoiceModel) {
  const [finding] = checkInvoice(invoice);
  const fix = suggestFix(invoice, finding!)!;
  const fixed = structuredClone(invoice) as any;
  for (const { field, to } of fix.changes) {
    const inLine = /^lines\.(\d+)\.(\w+)$/.exec(field);
    const owner = inLine
      ? fixed.lines[Number(inLine[1])]
      : { invoice: fixed, customer: fixed.buyer, company: fixed.seller }[fix.target];
    owner[inLine ? inLine[2]! : field] = to;
  }
  return { fix, left: checkInvoice(fixed).map((one) => one.code) };
}

describe('the fix library', () => {
  test('explains every rule of this app', () => {
    expect(allRules.filter((rule) => !FIX_LIBRARY[rule.code]).map((rule) => rule.code)).toEqual([]);
  });

  test.each<[string, InvoiceModel, string]>([
    [
      'Arabic digits and spaces in a tax number',
      {
        ...saudiInvoice(),
        buyer: { ...saudiInvoice().buyer!, taxNumber: '٣٩٩٩٩٩٩٩٩٩ ٠٠٠٠٣' },
      },
      'customer',
    ],
    [
      'a postal code with a space',
      {
        ...saudiInvoice(),
        seller: { ...saudiInvoice().seller, postalCode: '233 33' },
      },
      'company',
    ],
    ['no supply date', saudiInvoice({ supplyDate: null }), 'invoice'],
    ['no due date', uaeInvoice({ dueDate: null }), 'invoice'],
    ['no payment method', uaeInvoice({ paymentMeansCode: null }), 'invoice'],
    ['a short transaction type', uaeInvoice({ transactionType: '0' }), 'invoice'],
    ['a line without a description', uaeInvoice({}, [line({ taxRate: '5', description: '' })]), 'invoice'],
    ['no emirate', { ...uaeInvoice(), buyer: { ...uaeInvoice().buyer!, regionCode: null } }, 'customer'],
    [
      'no electronic address',
      {
        ...uaeInvoice(),
        buyer: { ...uaeInvoice().buyer!, electronicAddress: null },
      },
      'customer',
    ],
  ])('solves %s', (_, invoice, target) => {
    const { fix, left } = solve(invoice);
    expect(fix.target).toBe(target);
    expect(fix.changes.length).toBeGreaterThan(0);
    expect(left).toEqual([]);
  });

  test('gives no value when it can only guess', () => {
    for (const invoice of [
      { ...saudiInvoice(), buyer: { ...saudiInvoice().buyer!, taxNumber: '3111' } },
      { ...saudiInvoice(), buyer: { ...saudiInvoice().buyer!, street: null } },
      uaeInvoice({}, [line({ taxRate: '5', kind: 'goods' })]),
    ])
      expect(solve(invoice).fix.changes).toEqual([]);
  });

  test('does not know every code, and is not fooled by a strange one', () => {
    expect(suggestFix(saudiInvoice(), { code: 'BR-99', field: '', message: '' })).toBeNull();
    expect(suggestFix(saudiInvoice(), { code: 'constructor', field: '', message: '' })).toBeNull();
  });

  test('no suggestion can name a field that changes money or a bank account', () => {
    const allowed = Object.values(FIXABLE).flatMap((fields) => Object.keys(fields));
    for (const field of ['currency', 'exchangeRate', 'bankAccount', 'totals', 'number', 'lines', 'legalName'])
      expect(allowed).not.toContain(field);
    for (const field of ['quantity', 'unitPrice', 'discountAmount', 'taxCategory', 'taxRate', 'netAmount'])
      expect(fixLabel('invoice', `lines.0.${field}`)).toBeNull();
    expect(fixLabel('company', '__proto__')).toBeNull();
    expect(fixLabel('customer', 'lines.0.description')).toBeNull();
    expect(currentValue(saudiInvoice(), 'invoice', 'lines.99.description')).toBeNull();
  });
});
