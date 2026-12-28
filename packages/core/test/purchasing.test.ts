import { describe, expect, test } from 'vitest';
import {
  buildUaeXml,
  type EarlierInvoice,
  findSignals,
  isIban,
  matchOrder,
  type ReadInvoice,
  readInvoiceXml,
} from '../src/index.js';
import { line, uaeInvoice } from './fixtures.js';

const order = {
  currency: 'AED',
  lines: [
    { position: 1, name: 'A4 paper, 500 sheets', quantity: '100', unitPrice: '12.50' },
    { position: 2, name: 'Blue pens', quantity: '40', unitPrice: '2' },
  ],
};
const invoice = (lines: { name: string; quantity: string; net: string }[], change = {}) => ({
  currency: 'AED',
  isCreditNote: false,
  lines,
  ...change,
});
const kinds = (result: { differences: { kind: string }[] }) => result.differences.map((one) => one.kind);

describe('comparing with a purchase order', () => {
  test('an invoice for a part of the order is fine, however the name is typed', () => {
    const result = matchOrder(
      order,
      invoice([
        { name: 'a4 PAPER 500 sheets', quantity: '60', net: '750.00' },
        { name: 'Blue-pens', quantity: '40', net: '80.00' },
      ]),
    );
    expect(result).toEqual({ orderLines: [1, 2], differences: [] });
  });

  test('more pieces than are left is a difference', () => {
    const lines = [{ name: 'A4 paper, 500 sheets', quantity: '60', net: '750.00' }];
    expect(kinds(matchOrder(order, invoice(lines), new Map([[1, '40']])))).toEqual([]);
    const late = matchOrder(order, invoice(lines), new Map([[1, '60']]));
    expect(late.differences).toMatchObject([{ kind: 'quantity', ours: '40', theirs: '60' }]);
  });

  test('two lines for one item count together', () => {
    const half = { name: 'Blue pens', quantity: '25', net: '50.00' };
    expect(kinds(matchOrder(order, invoice([half, half])))).toEqual(['quantity']);
  });

  test('another price, an unknown item and another currency are differences', () => {
    const result = matchOrder(
      order,
      invoice(
        [
          { name: 'Blue pens', quantity: '10', net: '25.00' },
          { name: 'Stapler', quantity: '1', net: '30.00' },
        ],
        { currency: 'USD' },
      ),
    );
    expect(kinds(result)).toEqual(['currency', 'not_ordered']);
    expect(kinds(matchOrder(order, invoice([{ name: 'Blue pens', quantity: '10', net: '25.00' }])))).toEqual([
      'price',
    ]);
  });

  test('another name still fits when exactly one line has this price', () => {
    const result = matchOrder(order, invoice([{ name: 'Copy paper', quantity: '10', net: '125.00' }]));
    expect(result.orderLines).toEqual([1]);
  });
});

describe('fraud warnings', () => {
  const read = (change = {}, lines = [line({ taxRate: '5' })]): ReadInvoice => {
    const model = uaeInvoice(change, lines);
    return readInvoiceXml(
      buildUaeXml({
        ...model,
        paymentMeansCode: '30',
        seller: { ...model.seller, bankAccount: 'AE070331234567890123456' },
      }),
    );
  };
  const codes = (invoice: ReadInvoice, earlier: EarlierInvoice[] = [], bankAccount: string | null = null) =>
    findSignals({ country: 'AE', invoice, earlier, bankAccount }).map((signal) => signal.code);
  const before = (change: Partial<EarlierInvoice> = {}): EarlierInvoice => ({
    id: 'first',
    number: 'A-77',
    issueDate: '2026-12-20',
    currency: 'AED',
    total: '999.00',
    isCreditNote: false,
    hasTax: true,
    ...change,
  });

  test('a normal invoice gives no warning', () => {
    expect(codes(read(), [before()], 'AE07 0331 2345 6789 0123 456')).toEqual([]);
  });

  test('the same number typed another way, or the same total close by, is a possible duplicate', () => {
    expect(codes(read(), [before({ number: 'inv 1' })])).toEqual(['same-number']);
    expect(codes(read(), [before({ total: '210' })])).toEqual(['same-total']);
    expect(codes(read(), [before({ total: '210', issueDate: '2026-11-20' })])).toEqual([]);
  });

  test('a new or impossible bank account is reported', () => {
    expect(codes(read(), [], 'AE460090000000123456789')).toEqual(['bank-changed']);
    expect(codes({ ...read(), bankAccount: 'AE080331234567890123456' }, [])).toEqual(['bank-invalid']);
    expect(isIban('SA03 8000 0000 6080 1016 7519')).toBe(true);
    expect(isIban('SA03 8000 0000 6080 1016 7591')).toBe(false);
  });

  test('a wrong rate, a wrong amount and tax without a number are reported', () => {
    expect(codes(read({}, [line({ taxRate: '15' })]))).toEqual(['tax-rate']);
    expect(codes({ ...read(), tax: '20.00', total: '220.00' })).toEqual(['tax-amount']);
    expect(codes({ ...read(), total: '215.00' })).toEqual(['total-wrong']);
    const invoice = read();
    expect(codes({ ...invoice, seller: { ...invoice.seller, taxNumber: null } })).toEqual([
      'tax-without-number',
    ]);
  });

  test('a supplier who suddenly charges no tax is reported', () => {
    const free = { ...read(), tax: '0.00', total: '200.00' };
    const zero = { ...free, lines: free.lines.map((one) => ({ ...one, taxCategory: 'Z', taxRate: '0' })) };
    expect(codes(zero, [before(), before({ number: 'A-78' })])).toEqual(['tax-stopped']);
    expect(codes(zero, [before({ hasTax: false }), before()])).toEqual([]);
  });

  test('a file with a document type is refused', () => {
    expect(() => readInvoiceXml('<!DOCTYPE x [<!ENTITY a "b">]><Invoice/>')).toThrow('not allowed');
  });
});
