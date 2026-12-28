import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { calculate, dec, groupTax, money, sum, taxRateFor } from '../src/index.js';
import { line } from './fixtures.js';

describe('totals worked out by hand', () => {
  test('two hours at 100 with 15% tax', () => {
    expect(calculate([line()]).totals).toMatchObject({
      taxableTotal: '200.00',
      taxTotal: '30.00',
      grandTotal: '230.00',
    });
  });
  test('3 x 33.333 less 5.00 is 95.00, and 15% of that is 14.25', () => {
    const { lines, totals } = calculate([line({ quantity: '3', unitPrice: '33.333', discountAmount: '5' })]);
    expect(lines[0]!.netAmount).toBe('95.00');
    expect(totals).toMatchObject({ taxTotal: '14.25', grandTotal: '109.25' });
  });
  test('half a cent rounds up: 0.05 x 0.10 is 0.01', () => {
    expect(money('0.005')).toBe('0.01');
    expect(money('1.005')).toBe('1.01');
    expect(calculate([line({ quantity: '0.05', unitPrice: '0.1' })]).totals.taxableTotal).toBe('0.01');
  });
  test('tax is worked out on the sum of the lines, not line by line', () => {
    // Each 0.10 line gives 0.015, which rounds to 0.02. The sum 0.30 gives 0.045, which rounds to 0.05.
    const lines = Array.from({ length: 3 }, () => line({ quantity: '1', unitPrice: '0.1' }));
    const result = calculate(lines);
    expect(sum(result.lines.map((item) => item.taxAmount)).toFixed(2)).toBe('0.06');
    expect(result.totals.taxTotal).toBe('0.05');
  });
  test('1,000 USD with 5% tax at 3.6725 is 3,856.13 AED', () => {
    const { totals } = calculate([line({ quantity: '1', unitPrice: '1000', taxRate: '5' })], '3.6725');
    expect(totals).toMatchObject({ taxTotal: '50.00', taxTotalLocal: '183.63', grandTotalLocal: '3856.13' });
  });
});

test('tax rates follow the date', () => {
  expect(taxRateFor('SA', 'S', '2020-06-30')).toBe('5.00');
  expect(taxRateFor('SA', 'S', '2020-07-01')).toBe('15.00');
  expect(taxRateFor('AE', 'S', '2026-12-28')).toBe('5.00');
  expect(taxRateFor('AE', 'Z', '2026-12-28')).toBe('0.00');
});

test('totals always add up, whatever the lines are', () => {
  const cents = (max: number) => fc.integer({ min: 1, max }).map((value) => dec(value).div(100).toFixed());
  const anyLine = fc.record({
    quantity: cents(100_000),
    unitPrice: cents(10_000_000),
    standard: fc.boolean(),
  });
  fc.assert(
    fc.property(fc.array(anyLine, { minLength: 1, maxLength: 20 }), (items) => {
      const { lines, totals } = calculate(
        items.map(({ standard, ...item }) =>
          line({ ...item, taxCategory: standard ? 'S' : 'Z', taxRate: standard ? '15' : '0' }),
        ),
      );
      expect(sum(lines.map((item) => item.netAmount)).toFixed(2)).toBe(totals.taxableTotal);
      expect(sum(groupTax(lines).map((group) => group.tax)).toFixed(2)).toBe(totals.taxTotal);
      expect(dec(totals.taxableTotal).plus(totals.taxTotal).toFixed(2)).toBe(totals.grandTotal);
    }),
  );
});
